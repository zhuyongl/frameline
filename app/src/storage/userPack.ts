import { Directory, File, Paths } from 'expo-file-system';

import type { TemplateSpec } from '../types';
import { parseTemplateBundle, TemplateLoadError } from './parseTemplates';

export const USER_PACK_DIRNAME = 'frameline-user-pack';

export interface LoadedUserPack {
  templates: TemplateSpec[];
  thumbUris: Record<string, string>;
}

function userPackDirectory(): Directory {
  return new Directory(Paths.document, USER_PACK_DIRNAME);
}

function resolveThumbUri(thumbUri: string, packDir: Directory): string {
  if (thumbUri.startsWith('file://') || thumbUri.startsWith('content://')) {
    return thumbUri;
  }
  const relative = thumbUri.replace(/^\.\//, '');
  const parts = relative.split('/').filter(Boolean);
  return new File(packDir, ...parts).uri;
}

/** 从手机文档目录加载 tools/ 生成的个人离线模板包。 */
export async function loadRuntimeUserPack(): Promise<LoadedUserPack> {
  const packDir = userPackDirectory();
  const jsonFile = new File(packDir, 'templates.json');
  if (!jsonFile.exists) {
    return { templates: [], thumbUris: {} };
  }
  try {
    const parsed = parseTemplateBundle(JSON.parse(await jsonFile.text()));
    const templates = parsed.map((template) => ({
      ...template,
      source: 'user' as const,
      thumbUri: resolveThumbUri(template.thumbUri, packDir),
    }));
    const thumbUris: Record<string, string> = {};
    for (const template of templates) {
      thumbUris[template.id] = template.thumbUri;
    }
    return { templates, thumbUris };
  } catch (error) {
    if (error instanceof TemplateLoadError) {
      return { templates: [], thumbUris: {} };
    }
    return { templates: [], thumbUris: {} };
  }
}
