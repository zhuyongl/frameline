import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  CaptureQueueController,
  MAX_CAPTURE_QUEUE,
  canReserveSlot,
  parseQueueIndex,
  reconcileOnRestart,
  type CaptureQueueDeps,
  type CaptureShotRecord,
} from './captureQueueCore';

function makeRecord(id: string, overrides: Partial<CaptureShotRecord> = {}): CaptureShotRecord {
  return {
    shotId: id,
    status: 'queued',
    relativePath: `shots/${id}.jpg`,
    aspectRatio: '3:4',
    isLandscape: false,
    targetAspect: 0.75,
    zoom: 1,
    createdAtMs: 1000,
    cropFallback: false,
    ...overrides,
  };
}

function makeDeps(overrides: Partial<CaptureQueueDeps> = {}): {
  deps: CaptureQueueDeps;
  persisted: CaptureShotRecord[][];
  files: Set<string>;
  savedUris: string[];
} {
  const persisted: CaptureShotRecord[][] = [];
  const files = new Set<string>(['shots/s1.jpg', 'shots/s2.jpg']);
  const savedUris: string[] = [];
  const deps: CaptureQueueDeps = {
    async persistQueue(records) {
      persisted.push(records.map((r) => ({ ...r })));
    },
    resolveUri(rel) {
      return `file:///doc/${rel}`;
    },
    async fileExists(rel) {
      return files.has(rel);
    },
    async deleteFile(rel) {
      files.delete(rel);
    },
    async cropToAspect(uri) {
      return `${uri}?cropped`;
    },
    async ensurePermission() {
      return { granted: true, needsSettings: false };
    },
    async saveToLibrary(uri) {
      savedUris.push(uri);
    },
    ...overrides,
  };
  return { deps, persisted, files, savedUris };
}

describe('bounded capture save queue', () => {
  it('rejects corrupt, duplicate and unsafe index entries', () => {
    const one = makeRecord('s1');
    assert.deepEqual(parseQueueIndex(JSON.stringify([one])), [one]);
    assert.equal(parseQueueIndex('[{'), null);
    assert.equal(parseQueueIndex(JSON.stringify([one, one])), null);
    assert.equal(parseQueueIndex(JSON.stringify([{ ...one, relativePath: '../s1.jpg' }])), null);
    assert.equal(parseQueueIndex(JSON.stringify([{ ...one, status: 'bad' }])), null);
  });

  it('keeps orphan originals for confirmation and never crops them on retry', async () => {
    const { deps, savedUris } = makeDeps();
    const { next } = reconcileOnRestart([], new Set(['shots/s1.jpg', 'shots/s2.jpg.part', '../x.jpg']));
    assert.equal(next.length, 1);
    assert.equal(next[0]?.status, 'needsCheck');
    assert.deepEqual(parseQueueIndex(JSON.stringify(next)), next);
    const controller = new CaptureQueueController(deps, next);
    await controller.drain();
    assert.deepEqual(savedUris, []);
    await controller.retry('s1');
    await controller.drain();
    assert.deepEqual(savedUris, ['file:///doc/shots/s1.jpg']);
  });

  it('never publishes or automatically saves a failed enqueue during concurrent commits', async () => {
    let writes = 0;
    const { deps, savedUris } = makeDeps({
      async persistQueue() {
        if (++writes === 1) throw new Error('disk full');
      },
    });
    const controller = new CaptureQueueController(deps);
    const seen: string[] = [];
    controller.subscribe((items) => seen.push(...items.map((item) => item.shotId)));
    const first = controller.enqueue(makeRecord('s1'));
    const second = controller.enqueue(makeRecord('s2'));
    await assert.rejects(first, /disk full/);
    await second;
    await controller.drain();
    assert.equal(seen.includes('s1'), false);
    assert.deepEqual(savedUris, ['file:///doc/shots/s2.jpg?cropped']);
  });

  it('continues saving after a permission exception and allows manual retry', async () => {
    let calls = 0;
    const { deps, savedUris } = makeDeps({
      async ensurePermission() {
        if (++calls === 1) throw new Error('permission service unavailable');
        return { granted: true, needsSettings: false };
      },
    });
    const controller = new CaptureQueueController(deps, [makeRecord('s1'), makeRecord('s2')]);
    await controller.drain();
    assert.deepEqual(controller.snapshot().map((r) => r.status), ['retryable', 'saved']);
    await controller.retry('s1');
    await controller.drain();
    assert.deepEqual(savedUris, ['file:///doc/shots/s2.jpg?cropped', 'file:///doc/shots/s1.jpg?cropped']);
  });

  it('never writes to the gallery when the processing marker cannot be persisted', async () => {
    const { deps, savedUris } = makeDeps({
      async persistQueue() { throw new Error('disk full'); },
    });
    const controller = new CaptureQueueController(deps, [makeRecord('s1')]);
    await controller.drain();
    assert.equal(controller.snapshot()[0]?.status, 'retryable');
    await assert.rejects(controller.discard('s1'));
    assert.equal(controller.snapshot().length, 1);
    assert.deepEqual(savedUris, []);
  });

  it('retains originals and prevents duplicates when registration fails after gallery write', async () => {
    const { deps, files, savedUris } = makeDeps({
      async persistQueue(rows) {
        if (rows[0]?.status === 'saved') throw new Error('disk full');
      },
    });
    const controller = new CaptureQueueController(deps, [makeRecord('s1')]);
    await controller.drain();
    await controller.drain();
    assert.equal(controller.snapshot()[0]?.status, 'needsCheck');
    assert.equal(files.has('shots/s1.jpg'), true);
    assert.equal(savedUris.length, 1);
  });

  it('enforces bounded slot reservation excluding saved records', () => {
    const records: CaptureShotRecord[] = [
      makeRecord('1'),
      makeRecord('2'),
      makeRecord('3'),
      makeRecord('4'),
      makeRecord('5'),
      makeRecord('6', { status: 'saved' }),
    ];
    assert.equal(canReserveSlot(records, MAX_CAPTURE_QUEUE), true);
    records.push(makeRecord('7'));
    assert.equal(canReserveSlot(records, MAX_CAPTURE_QUEUE), false);
  });

  it('processes queued shots, preserves original on crop failure, and cleans temp file after save', async () => {
    const { deps, files, savedUris } = makeDeps({
      async cropToAspect() {
        throw new Error('crop failed');
      },
    });
    const controller = new CaptureQueueController(deps);
    await controller.enqueue(makeRecord('s1'));
    await controller.drain();

    const snap = controller.snapshot();
    assert.equal(snap[0]?.status, 'saved');
    assert.equal(snap[0]?.cropFallback, true);
    assert.deepEqual(savedUris, ['file:///doc/shots/s1.jpg']);
    assert.equal(files.has('shots/s1.jpg'), false);
  });

  it('marks denied permission as retryable and allows retry after granting', async () => {
    let allow = false;
    const { deps, savedUris } = makeDeps({
      async ensurePermission() {
        return allow
          ? { granted: true, needsSettings: false }
          : { granted: false, needsSettings: true };
      },
    });
    const controller = new CaptureQueueController(deps);
    await controller.enqueue(makeRecord('s1'));
    await controller.drain();

    assert.equal(controller.snapshot()[0]?.status, 'retryable');
    assert.equal(savedUris.length, 0);

    allow = true;
    await controller.retry('s1');
    await controller.drain();
    assert.equal(controller.snapshot()[0]?.status, 'saved');
    assert.equal(savedUris.length, 1);
  });

  it('marks unknown write failures as needsCheck and reconciles processing shots on restart without duplicating', async () => {
    const { deps } = makeDeps({
      async saveToLibrary() {
        throw new Error('media store timeout');
      },
    });
    const controller = new CaptureQueueController(deps);
    await controller.enqueue(makeRecord('s1'));
    await controller.drain();
    assert.equal(controller.snapshot()[0]?.status, 'needsCheck');

    const { next, cleanupPaths } = reconcileOnRestart(
      [
        makeRecord('a', { status: 'saved' }),
        makeRecord('b', { status: 'processing' }),
        makeRecord('c', { status: 'queued' }),
        makeRecord('d', { status: 'queued' }),
      ],
      new Set(['shots/a.jpg', 'shots/b.jpg', 'shots/c.jpg']),
    );
    assert.deepEqual(cleanupPaths, ['shots/a.jpg']);
    assert.equal(next.find((x) => x.shotId === 'b')?.status, 'needsCheck');
    assert.equal(next.find((x) => x.shotId === 'c')?.status, 'queued');
    assert.equal(next.find((x) => x.shotId === 'd')?.status, 'retryable');
  });
});

it('preserves the only original after storage fills up and permission is later revoked', async () => {
  let granted = true, writes = 0;
  const { deps, files } = makeDeps({
    async ensurePermission() { return { granted, needsSettings: !granted }; },
    async cropToAspect() { throw Error('ENOSPC'); },
    async saveToLibrary(uri) {
      assert.equal(uri, 'file:///doc/shots/s1.jpg');
      if (++writes === 1) throw Error('ENOSPC');
    },
  });
  const queue = new CaptureQueueController(deps);
  await queue.enqueue(makeRecord('s1'));
  await queue.drain();
  const recovered = reconcileOnRestart(queue.snapshot(), files);
  assert.equal(recovered.next[0]?.status, 'needsCheck');
  assert.ok(files.has('shots/s1.jpg'));
  granted = false;
  await queue.retry('s1');
  await queue.drain();
  assert.equal(writes, 1);
  assert.ok(files.has('shots/s1.jpg'));
  granted = true;
  await queue.retry('s1');
  await queue.drain();
  assert.equal(writes, 2);
  assert.equal(files.has('shots/s1.jpg'), false);
});
