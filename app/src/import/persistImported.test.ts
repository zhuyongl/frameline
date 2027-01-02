import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createRequire } from 'node:module';
import { buildLandscapeTemplate } from './buildTemplate';

// 内存模拟 Expo 文件移动，覆盖写入中断、并发删除和损坏索引，无需手机或真实相册。
const files = new Map<string,string>();
let interrupt = false;
class Directory {
  uri: string;
  constructor(...parts: (Directory|string)[]) {
    this.uri = parts.map(part => typeof part === 'string' ? part : part.uri).join('/');
  }
  get exists() { return true; }
  list() {
    return [...files.keys()].filter(key => key.startsWith(this.uri + '/')).map(key => new File(key));
  }
}
class File extends Directory {
  get name() { return this.uri.split('/').at(-1)!; }
  get exists() { return files.has(this.uri); }
  create() { files.set(this.uri, ''); }
  write(text: string) { files.set(this.uri, text); }
  text() { return files.get(this.uri)!; }
  delete() { files.delete(this.uri); }
  async move(destination: File) {
    if (interrupt && this.name === 'templates.tmp') throw new Error('interrupted');
    destination.write(this.text());
    this.delete();
    this.uri = destination.uri;
  }
}
const local = createRequire(import.meta.url);
const key = local.resolve('expo-file-system');
const previous = local.cache[key];
local.cache[key] = { exports: { Directory, File, Paths: {document:'file:///test'} }, loaded:true } as NodeModule;
const storage: typeof import('./persistImported') = local('./persistImported.ts');
if (previous) local.cache[key] = previous;
else delete local.cache[key];

const index = 'file:///test/frameline-imported/templates.json';
function add(n: number) {
  const id = 'import-100-' + n;
  return storage.commitImported(id, async () => {
    const thumb = storage.importedThumbFile(id), overlay = storage.importedOverlayFile(id);
    thumb.create();
    overlay.create();
    return buildLandscapeTemplate({ id, thumbUri:thumb.uri, overlayUri:overlay.uri,
      overlayWidth:960, overlayHeight:1280, embedding:null });
  });
}

it('serializes concurrent imports and never resurrects deleted references', async () => {
  files.clear();
  const [first, second] = await Promise.all([add(1), add(2)]);
  assert.equal((await storage.loadImportedTemplates()).length, 2);
  const vector = new Float32Array(512).fill(.1);
  assert.equal(await storage.deleteImportedTemplate(first.id),true);
  assert.equal(await storage.completeEmbedding(first,vector),false);
  assert.equal(await storage.completeEmbedding(second,vector),true);
  const result = await storage.loadImportedTemplates();
  assert.equal(result.length,1);
  assert.equal(result[0]?.bgEmbedding?.length,512);
  await storage.clearImportedTemplates();
  assert.deepEqual([...files.keys()],[index]);
});

it('isolates legacy vectors, repairs offline and rejects old results after re-import', async () => {
  files.clear();
  const original = await add(9);
  const vector = new Float32Array(512).fill(.1);
  await storage.deleteImportedTemplate(original.id);
  const replacement = await add(9);
  assert.equal(await storage.completeEmbedding(original, vector), false);
  assert.equal(await storage.completeEmbedding(replacement, vector), true);
  const saved = JSON.parse(files.get(index)!);
  assert.ok(saved[0].embeddingVersion);
  for (const version of [undefined, 'mobileclip-s0:17d3c037b1d488c1:rgb256-v1', 'other-encoder']) {
    saved[0].embeddingVersion = version;
    files.set(index, JSON.stringify(saved));
    const [pending] = await storage.loadImportedTemplates();
    assert.equal(pending!.bgEmbedding, null);
    assert.equal(pending!.embeddingPending, true);
    assert.equal(pending!.overlayUri, replacement.overlayUri);
    assert.equal(await storage.completeEmbedding(pending!, vector, () => true), false);
    assert.equal(await storage.completeEmbedding(pending!, new Float32Array(512)), false);
    assert.equal((await storage.loadImportedTemplates())[0]!.embeddingPending, true);
    assert.equal(await storage.completeEmbedding(pending!, vector), true);
    assert.equal((await storage.loadImportedTemplates())[0]!.embeddingVersion, 'tinyclip-8m-int8:bbf8426b0e548881:rgb224-v1');
    assert.equal((await storage.loadImportedTemplates())[0]!.bgEmbedding!.length, 512);
  }
});

it('recovers the last committed index when switching files is interrupted', async () => {
  files.clear();
  const first = await add(1);
  interrupt = true;
  try { await assert.rejects(add(2), /interrupted/); }
  finally { interrupt = false; }
  assert.deepEqual((await storage.loadImportedTemplates()).map(t => t.id),[first.id]);
  assert.equal(storage.importedOverlayFile(first.id).exists,true);
  assert.equal(storage.importedThumbFile('import-100-2').exists,false);
});

it('stops cleanup and writes if an existing index cannot be parsed', async () => {
  files.clear();
  const item = await add(3);
  files.set(index,'{');
  await assert.rejects(storage.cleanupOrphanImportedFiles());
  await assert.rejects(add(4));
  assert.equal(storage.importedOverlayFile(item.id).exists,true);
  assert.equal(files.get(index),'{');
});

it('resets a corrupt index and deletes orphan files when explicitly cleared', async () => {
  files.clear();
  const item = await add(5);
  files.set(index, '{');
  await storage.clearImportedTemplates();
  assert.deepEqual(await storage.loadImportedTemplates(), []);
  assert.equal(storage.importedOverlayFile(item.id).exists, false);
  assert.equal(storage.importedThumbFile(item.id).exists, false);
});
