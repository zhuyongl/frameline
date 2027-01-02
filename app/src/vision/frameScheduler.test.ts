import { createAnalysisTrace } from './analysisTrace';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { ASPECT_RATIOS, cropRectForAspect, previewAspectValue } from '../camera/aspect';
import { createSceneSlot, planFrameTasks } from './frameScheduler';
import { analysisSize, createFrameRequest, sampleYPlane, visibleFrameRect } from './frameRequest';

describe('camera frame handoff', () => {
  it('bounds Android analysis memory without upscaling or distorting the image', () => {
    assert.deepEqual(analysisSize(640, 480), { width: 480, height: 360 });
    assert.deepEqual(analysisSize(1080, 1920), { width: 270, height: 480 });
    assert.deepEqual(analysisSize(320, 240), { width: 320, height: 240 });
    assert.throws(() => analysisSize(0, 480));
  });
  it('permits a single request and drops late copies after cancellation', async () => {
    let id = 0;
    let released = 0;
    const image = { dispose() { released++; } };
    const request = createFrameRequest<typeof image>((value) => { id = value; });
    const first = request.take();
    const oldId = id;
    await assert.rejects(request.take(), /已有采样/);
    request.cancel();
    await assert.rejects(first, /中断/);
    assert.equal(id, 0);
    const next = request.take();
    request.accept(oldId, image);
    assert.equal(released, 1);
    request.accept(id, image);
    assert.equal(await next, image);
    assert.equal(released, 1);
  });

  it('can request another frame after a timeout or camera conversion failure', async () => {
    let id = 0;
    const request = createFrameRequest((value) => { id = value; }, 5);
    await assert.rejects(request.take(), /超时/);
    const failed = request.take();
    request.accept(id, null);
    await assert.rejects(failed, /转换/);
    const good = request.take();
    const image = { dispose() {} };
    request.accept(id, image);
    assert.equal(await good, image);
  });

  it('aligns analysis and saved photo centers for every aspect and orientation', () => {
    for (const ratio of ASPECT_RATIOS) {
      for (const landscape of [true, false]) {
        const aspect = previewAspectValue(ratio, landscape);
        const [w, h] = landscape ? [640, 480] as const : [480, 640] as const;
        const rect = visibleFrameRect(w, h, aspect);
        const saved = cropRectForAspect(w * 6, h * 6, aspect);
        assert.ok(Math.abs(rect.w - (saved?.width ?? w * 6) / 6) <= 1);
        assert.ok(Math.abs(rect.h - (saved?.height ?? h * 6) / 6) <= 1);
        assert.ok(Math.abs(rect.x * 2 + rect.w - w) <= 1);
        assert.ok(Math.abs(rect.y * 2 + rect.h - h) <= 1);
      }
    }
  });

  it('matches cover preview for portrait, landscape and square frames', () => {
    assert.deepEqual(visibleFrameRect(480, 640, 3 / 4), { x: 0, y: 0, w: 480, h: 640 });
    assert.deepEqual(visibleFrameRect(640, 480, 16 / 9), { x: 0, y: 60, w: 640, h: 360 });
    assert.deepEqual(visibleFrameRect(480, 640, 1), { x: 0, y: 80, w: 480, h: 480 });
    assert.throws(() => visibleFrameRect(0, 0, 1));
  });
});

describe('unified frame scheduler', () => {
  it('skips scheduling when disabled or another frame is in flight', () => {
    assert.equal(
      planFrameTasks({
        enabled: false,
        inFlight: false,
        nowMs: 1000,
        wantBrightness: true,
        wantPose: true,
        wantScene: true,
        wantCompositionScore: false,
        lastBrightnessAtMs: 0,
        lastPoseAtMs: 0,
        lastSceneAtMs: 0,
        lastScoreAtMs: 0,
      }),
      null,
    );

    assert.equal(
      planFrameTasks({
        enabled: true,
        inFlight: true,
        nowMs: 1000,
        wantBrightness: true,
        wantPose: true,
        wantScene: true,
        wantCompositionScore: false,
        lastBrightnessAtMs: 0,
        lastPoseAtMs: 0,
        lastSceneAtMs: 0,
        lastScoreAtMs: 0,
      }),
      null,
    );
  });

  it('reserves the next pose frame after slow scene work and still lets landscape run alone', () => {
    const input = {
      enabled: true, inFlight: false, nowMs: 5000,
      wantBrightness: false, wantPose: true, wantScene: true, wantCompositionScore: true,
      lastBrightnessAtMs: 0, lastPoseAtMs: 2500, lastSceneAtMs: 2000, lastScoreAtMs: 0,
    };
    assert.deepEqual(planFrameTasks(input), {
      runPose: false, runScene: true, runCompositionScore: true, runBrightness: false,
    });
    const afterSlowScene = { ...input, nowMs: 8200, lastSceneAtMs: 5000, lastScoreAtMs: 5000 };
    assert.deepEqual(planFrameTasks(afterSlowScene), {
      runPose: true, runScene: false, runCompositionScore: false, runBrightness: false,
    });
    assert.equal(planFrameTasks({ ...afterSlowScene, wantPose: false })?.runCompositionScore, true);
  });

  it('dispatches only analyzers whose intervals have elapsed and stays quiet otherwise', () => {
    const first = planFrameTasks({
      enabled: true,
      inFlight: false,
      nowMs: 1000,
      wantBrightness: true,
      wantPose: true,
      wantScene: true,
      wantCompositionScore: false,
      lastBrightnessAtMs: 0,
      lastPoseAtMs: 0,
      lastSceneAtMs: 0,
      lastScoreAtMs: 0,
    });
    assert.deepEqual(first, {
      runBrightness: true,
      runPose: true,
      runScene: false,
      runCompositionScore: false,
    });

    const tooSoon = planFrameTasks({
      enabled: true,
      inFlight: false,
      nowMs: 1100,
      wantBrightness: true,
      wantPose: true,
      wantScene: true,
      wantCompositionScore: false,
      lastBrightnessAtMs: 1000,
      lastPoseAtMs: 1000,
      lastSceneAtMs: 1000,
      lastScoreAtMs: 0,
    });
    assert.equal(tooSoon, null);

    const poseDueSceneNotDue = planFrameTasks({
      enabled: true,
      inFlight: false,
      nowMs: 1300,
      wantBrightness: true,
      wantPose: true,
      wantScene: true,
      wantCompositionScore: false,
      lastBrightnessAtMs: 1000,
      lastPoseAtMs: 1000,
      lastSceneAtMs: 1000,
      lastScoreAtMs: 0,
    });
    assert.deepEqual(poseDueSceneNotDue, {
      runBrightness: true,
      runPose: true,
      runScene: false,
      runCompositionScore: false,
    });
  });
});

it('samples the visible Y plane with row padding and limited range', () => {
  const bytes = new Uint8Array(40 * 16).fill(235);
  for (let y = 0; y < 16; y++) bytes.fill(16, y * 40 + 8, y * 40 + 24);
  assert.equal(sampleYPlane(bytes, 40, 32, 16, 1, true), 0);
  assert.equal(sampleYPlane(bytes, 40, 32, 16, 1, false), 16);
  assert.equal(sampleYPlane(bytes, 40, 32, 16, 2, true), 127.5);
  assert.equal(sampleYPlane(bytes.slice(0, 300), 40, 32, 16, 2, false), null);
});

it('keeps pose scheduling available while slow or cancelled scenes finish', async () => {
  const slot = createSceneSlot();
  let resolve!: () => void;
  let published = false;
  const work = new Promise<void>(done => { resolve = done; });
  assert.ok(slot.start(async valid => { await work; published = valid(); }));
  assert.equal(slot.busy, true);
  slot.invalidate();
  assert.equal(slot.start(async () => {}), false);
  resolve();
  await new Promise<void>(done => setImmediate(done));
  assert.equal(published, false);
  assert.equal(slot.busy, false);
});

it('keeps pending and failed work separate from valid latency percentiles', () => {
  let time = 0;
  const log = createAnalysisTrace(() => time);
  const start = () => log.begin('pose', 'G', 0, 'normal');
  assert.equal(start(), undefined);
  log.setEnabled(true);
  const first = start()!;
  time += 7;
  first.frame();
  time += 9;
  first.preprocessed();
  time += 12;
  first.finish('ok', 12);
  const late = start()!;
  time += 5000;
  late.finish('expired');
  late.finish('ok');
  const pending = start()!;
  const result = log.snapshot();
  assert.equal(result.entries[0]?.preprocessMs, 9);
  assert.deepEqual(result.summary, [{ key: 'G/pose', counts: { ok: 1, expired: 1, pending: 1 }, p50Ms: 28, p95Ms: 28 }]);
  log.clear();
  pending.finish('ok');
  assert.equal(log.snapshot().entries.length, 0);
  for (let i = 0; i < 250; i++) start()?.finish('frameError');
  assert.equal(log.snapshot().discarded, 10);
  assert.equal(log.snapshot().summary[0]?.p95Ms, null);
  log.setEnabled(false);
  assert.equal(log.snapshot().entries.length, 0);
});

it('recovers after a broken camera signal and ignores failed late disposal', async () => {
  let broken = true;
  const request = createFrameRequest(() => { if (broken) throw Error(); });
  await assert.rejects(request.take());
  broken = false;
  const next = request.take();
  request.accept(1, { dispose() { throw Error(); } });
  request.accept(2, { dispose() {} });
  await next;
});
