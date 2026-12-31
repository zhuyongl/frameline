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

function resolveThumbUri(thumbUri: string, packDir: Directory): string {
  if (thumbUri.startsWith('file://') || thumbUri.startsWith('content://')) {
    return thumbUri;
  }
  const relative = thumbUri.replace(/^\.\//, '');
  const parts = relative.split('/').filter(Boolean);
  return new File(packDir, ...parts).uri;
}

export function importedThumbRelativePath(id: string): string {
  return `thumbs/${id}.jpg`;
}

export async function ensureImportedDirectories(): Promise<{ packDir: Directory; thumbsDir: Directory }> {
  const packDir = importedDirectory();
  const thumbsDir = thumbsDirectory();
  if (!packDir.exists) {
    packDir.create({ intermediates: true, idempotent: true });
  }
  if (!thumbsDir.exists) {
    thumbsDir.create({ intermediates: true, idempotent: true });
  }
  return { packDir, thumbsDir };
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
      thumbUri: resolveThumbUri(template.thumbUri, packDir),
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

export function importedThumbFile(id: string): File {
  return new File(thumbsDirectory(), `${id}.jpg`);
}
