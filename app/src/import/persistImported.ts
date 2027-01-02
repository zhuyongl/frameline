import { Directory, File, Paths } from 'expo-file-system';

import type { TemplateSpec } from '../types';
import { parseTemplateBundle, SCENE_VERSION } from '../storage/parseTemplates';
import { SCENE_EMBEDDING_DIM } from '../types';
import { serializeTemplateSpec } from './buildTemplate';

export const IMPORTED_PACK_DIRNAME = 'frameline-imported';

export interface LoadedImportedPack {
  templates: TemplateSpec[];
}

function importedDirectory(): Directory {
  return new Directory(Paths.document, IMPORTED_PACK_DIRNAME);
}

function thumbsDirectory(): Directory {
  return new Directory(importedDirectory(), 'thumbs');
}

function overlaysDirectory(): Directory {
  return new Directory(importedDirectory(), 'overlays');
}

function resolvePackAssetUri(assetUri: string, packDir: Directory): string {
  if (assetUri.startsWith('file://') || assetUri.startsWith('content://')) {
    return assetUri;
  }
  const relative = assetUri.replace(/^\.\//, '');
  const parts = relative.split('/').filter(Boolean);
  return new File(packDir, ...parts).uri;
}

export function importedThumbRelativePath(id: string): string {
  return `thumbs/${id}.jpg`;
}

export function importedOverlayRelativePath(id: string): string {
  return `overlays/${id}.jpg`;
}

export async function ensureImportedDirectories(): Promise<{
  packDir: Directory;
  thumbsDir: Directory;
  overlaysDir: Directory;
}> {
  const packDir = importedDirectory();
  const thumbsDir = thumbsDirectory();
  const overlaysDir = overlaysDirectory();
  if (!packDir.exists) {
    packDir.create({ intermediates: true, idempotent: true });
  }
  if (!thumbsDir.exists) {
    thumbsDir.create({ intermediates: true, idempotent: true });
  }
  if (!overlaysDir.exists) {
    overlaysDir.create({ intermediates: true, idempotent: true });
  }
  return { packDir, thumbsDir, overlaysDir };
}

let tail = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const result = tail.then(work);
  tail = result.then(() => {}, () => {});
  return result;
}

// 只在索引确实不存在时视为空库。损坏时保留所有文件供恢复。
async function readIndex(): Promise<TemplateSpec[]> {
  const dir = importedDirectory();
  const file = new File(dir, 'templates.json');
  const backup = new File(dir, 'templates.bak');
  if (!file.exists && backup.exists) await backup.move(file);
  if (!file.exists) return [];
  const entries = parseTemplateBundle(JSON.parse(await file.text()));
  const ids = new Set<string>();
  return entries.map(template => {
    if (!/^[\w-]+$/.test(template.id) || ids.has(template.id)) throw new Error('私人参考索引异常');
    ids.add(template.id);
    return {
      ...template, source: 'user' as const,
      thumbUri: resolvePackAssetUri(template.thumbUri, dir),
      overlayUri: template.overlayUri && importedOverlayFile(template.id).exists
        ? importedOverlayFile(template.id).uri : undefined,
    };
  });
}

export function loadImportedTemplates() {
  return exclusive(readIndex);
}

async function saveImportedTemplates(templates: TemplateSpec[]): Promise<void> {
  const { packDir } = await ensureImportedDirectories();
  const jsonFile = new File(packDir, 'templates.json');
  const payload = templates.map((template) =>
    serializeTemplateSpec({
      ...template,
      thumbUri: importedThumbRelativePath(template.id),
      ...(template.overlayUri ? { overlayUri: importedOverlayRelativePath(template.id) } : {}),
    }),
  );
  const staged = new File(packDir, 'templates.tmp');
  const backup = new File(packDir, 'templates.bak');
  staged.create({ overwrite: true });
  await staged.write(JSON.stringify(payload));
  parseTemplateBundle(JSON.parse(await staged.text()));
  if (jsonFile.exists) await jsonFile.move(backup, { overwrite: true });
  await staged.move(new File(packDir, 'templates.json'));
  try { if (backup.exists) backup.delete(); } catch { /* 下次写入时覆盖 */ }
}

export function appendImportedTemplates(incoming: TemplateSpec[]) {
  return exclusive(async () => {
    const current = await readIndex();
    await saveImportedTemplates([...current, ...incoming.filter(t => !current.some(c => c.id === t.id))]);
    return readIndex();
  });
}

// 副本写入和索引切换共享锁，避免与启动清理交叉。
export function commitImported(id: string, write: () => Promise<TemplateSpec>) {
  return exclusive(async () => {
    const current = await readIndex();
    if (current.some(t => t.id === id)) throw new Error('重复导入');
    try {
      const item = await write();
      item.importRevision = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await saveImportedTemplates([...current, item]);
      return item;
    } catch (error) {
      for (const file of [importedOverlayFile(id), importedThumbFile(id)]) {
        try { if (file.exists) file.delete(); } catch { /* 下次启动重试 */ }
      }
      throw error;
    }
  });
}

export function completeEmbedding(source: TemplateSpec, vector: Float32Array, cancelled = () => false) {
  return exclusive(async () => {
    if (cancelled() || vector.length !== SCENE_EMBEDDING_DIM || !vector.every(Number.isFinite) ||
        !vector.some(value => Math.abs(value) > 1e-8)) return false;
    const items = await readIndex();
    const item = items.find(t => t.id === source.id && t.importRevision === source.importRevision
      && t.embeddingPending && t.overlayUri === source.overlayUri
      && t.overlayWidth === source.overlayWidth && t.overlayHeight === source.overlayHeight);
    if (cancelled() || !item || !importedOverlayFile(source.id).exists) return false;
    item.bgEmbedding = vector;
    item.embeddingVersion = SCENE_VERSION;
    delete item.embeddingPending;
    await saveImportedTemplates(items);
    return true;
  });
}

export function clearImportedTemplates() {
  return exclusive(async () => {
    const current = await readIndex().catch(() => [] as TemplateSpec[]);
    await saveImportedTemplates([]);
    await cleanOrphans();
    return current.map(item => item.id);
  });
}

export function deleteImportedTemplate(id: string) {
  return exclusive(() => removeEntry(id));
}

async function removeEntry(id: string): Promise<boolean> {
  const current = await readIndex();
  const exists = current.some((item) => item.id === id);
  if (!exists) {
    return false;
  }
  const remaining = current.filter((item) => item.id !== id);
  await saveImportedTemplates(remaining);
  for (const file of [importedThumbFile(id), importedOverlayFile(id)]) {
    try {
      if (file.exists) {
        file.delete();
      }
    } catch {
      // 若删除文件失败，后续启动清理孤立文件兜底。
    }
  }
  return true;
}

export function cleanupOrphanImportedFiles() {
  return exclusive(cleanOrphans);
}

async function cleanOrphans(): Promise<void> {
  const packDir = importedDirectory();
  if (!packDir.exists) {
    return;
  }
  if (!new File(packDir, 'templates.json').exists) return;
  const templates = await readIndex();
  const activeIds = new Set(templates.map((item) => item.id));
  for (const dir of [thumbsDirectory(), overlaysDirectory()]) {
    if (!dir.exists) {
      continue;
    }
    for (const entry of dir.list()) {
      if (!(entry instanceof File)) {
        continue;
      }
      const stem = entry.name.replace(/\.jpg$/i, '');
      if (/^import-\d+-\d+\.jpg$/i.test(entry.name) && !activeIds.has(stem)) {
        try {
          entry.delete();
        } catch {
          // 忽略孤立文件清理失败。
        }
      }
    }
  }
}

export function importedThumbFile(id: string): File {
  return new File(thumbsDirectory(), `${id}.jpg`);
}

export function importedOverlayFile(id: string): File {
  return new File(overlaysDirectory(), `${id}.jpg`);
}
