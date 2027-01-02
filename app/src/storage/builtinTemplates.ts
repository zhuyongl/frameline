import templatesJson from '../../assets/templates/templates.json';
import type { TemplateSpec } from '../types';
import { parseTemplateBundle } from './parseTemplates';
import { sceneIdFromTags, type PortraitSceneId } from './scenes';
import { TEMPLATE_THUMBS, TEMPLATE_LINES } from './thumbs';
import { USER_TEMPLATE_THUMBS } from './userThumbs';

let cached: TemplateSpec[] | null = null;

/** 加载内置插画模板。向量转成 Float32Array，便于点积检索。 */
export function loadBuiltinPortraitTemplates(): TemplateSpec[] {
  if (cached) {
    return cached;
  }
  const parsed = parseTemplateBundle(templatesJson).filter(
    (item) => item.mode === 'portrait' && item.source === 'builtin' && item.poseSpec,
  );
  // 正式模板已逐套指定景别，不按肩宽重新分类。
  cached = parsed;
  return cached;
}

export function builtinTemplateById(id: string): TemplateSpec | null {
  return loadBuiltinPortraitTemplates().find((item) => item.id === id) ?? null;
}

export function groupedBuiltinTemplates(): Record<PortraitSceneId, TemplateSpec[]> {
  const groups: Record<PortraitSceneId, TemplateSpec[]> = {
    street: [],
    outdoor: [],
    cafe: [],
    night: [],
    other: [],
  };
  for (const template of loadBuiltinPortraitTemplates()) {
    groups[sceneIdFromTags(template.tags, template.id)].push(template);
  }
  return groups;
}

export function thumbSourceFor(template: TemplateSpec) {
  const bundled = template.source === 'builtin' ? TEMPLATE_THUMBS[template.id] : USER_TEMPLATE_THUMBS[template.id];
  if (bundled) {
    return bundled;
  }
  if (template.thumbUri.startsWith('file://') || template.thumbUri.startsWith('content://')) {
    return { uri: template.thumbUri };
  }
  return null;
}

/** 内置漫画用于查看，透明线稿用于取景。私人参考继续使用本机副本。 */
export function lineSourceFor(template: TemplateSpec) {
  return template.source === 'builtin' ? TEMPLATE_LINES[template.id] : undefined;
}

export function overlaySourceFor(template: TemplateSpec): {
  source: ReturnType<typeof thumbSourceFor>;
  isLowResFallback: boolean;
} {
  if (template.source === 'builtin') {
    return { source: thumbSourceFor(template), isLowResFallback: false };
  }
  if (
    template.overlayUri &&
    (template.overlayUri.startsWith('file://') || template.overlayUri.startsWith('content://'))
  ) {
    return { source: { uri: template.overlayUri }, isLowResFallback: false };
  }
  return { source: thumbSourceFor(template), isLowResFallback: true };
}
