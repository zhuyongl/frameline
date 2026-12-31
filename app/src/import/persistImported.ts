import { Directory, File, Paths } from 'expo-file-system';

import type { TemplateSpec } from '../types';
import { parseTemplateBundle, TemplateLoadError } from '../storage/parseTemplates';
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

export async function loadImportedTemplates(): Promise<TemplateSpec[]> {
  const packDir = importedDirectory();
  const jsonFile = new File(packDir, 'templates.json');
  if (!jsonFile.exists) {
    return [];
  }
  try {
    const parsed = parseTemplateBundle(JSON.parse(await jsonFile.text()));
    return parsed.map((template) => ({
      ...template,
      source: 'user' as const,
      thumbUri: resolvePackAssetUri(template.thumbUri, packDir),
      ...(template.overlayUri ? { overlayUri: resolvePackAssetUri(template.overlayUri, packDir) } : {}),
    }));
  } catch (error) {
    if (error instanceof TemplateLoadError) {
      return [];
    }
    return [];
  }
}

export async function saveImportedTemplates(templates: TemplateSpec[]): Promise<void> {
  const { packDir } = await ensureImportedDirectories();
  const jsonFile = new File(packDir, 'templates.json');
  const payload = templates.map((template) =>
    serializeTemplateSpec({
      ...template,
      thumbUri: template.thumbUri.includes('/thumbs/')
        ? importedThumbRelativePath(template.id)
        : template.thumbUri.startsWith('thumbs/')
          ? template.thumbUri
          : importedThumbRelativePath(template.id),
      ...(template.overlayUri
        ? {
            overlayUri: template.overlayUri.includes('/overlays/')
              ? importedOverlayRelativePath(template.id)
              : template.overlayUri.startsWith('overlays/')
                ? template.overlayUri
                : importedOverlayRelativePath(template.id),
          }
        : {}),
    }),
  );
  if (!jsonFile.exists) {
    jsonFile.create({ intermediates: true, overwrite: true });
  }
  await jsonFile.write(JSON.stringify(payload));
}

export async function appendImportedTemplates(incoming: TemplateSpec[]): Promise<TemplateSpec[]> {
  const current = await loadImportedTemplates();
  const seen = new Set(current.map((item) => item.id));
  const merged = [...current];
  for (const template of incoming) {
    if (seen.has(template.id)) {
      continue;
    }
    seen.add(template.id);
    merged.push(template);
  }
  await saveImportedTemplates(merged);
  return loadImportedTemplates();
}

export async function deleteImportedTemplate(id: string): Promise<boolean> {
  const current = await loadImportedTemplates();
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

export async function cleanupOrphanImportedFiles(): Promise<void> {
  const packDir = importedDirectory();
  if (!packDir.exists) {
    return;
  }
  const templates = await loadImportedTemplates();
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
      if (!activeIds.has(stem)) {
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
