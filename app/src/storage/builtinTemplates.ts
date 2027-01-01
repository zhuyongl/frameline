import templatesJson from '../../assets/templates/templates.json';
import type { TemplateSpec } from '../types';
import { refineFraming } from '../vision/poseRetriever';
import { parseTemplateBundle } from './parseTemplates';
import { sceneIdFromTags, type PortraitSceneId } from './scenes';
import { TEMPLATE_THUMBS } from './thumbs';
import { USER_TEMPLATE_THUMBS } from './userThumbs';

let cached: TemplateSpec[] | null = null;

/** 加载 28 个内置人像模板。向量转成 Float32Array，便于点积检索。 */
export function loadBuiltinPortraitTemplates(): TemplateSpec[] {
  if (cached) {
    return cached;
  }
  const parsed = parseTemplateBundle(templatesJson).filter(
    (item) => item.mode === 'portrait' && item.source === 'builtin' && item.poseSpec,
  );
  cached = parsed.map(refineFraming);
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
  const bundled = TEMPLATE_THUMBS[template.id] ?? USER_TEMPLATE_THUMBS[template.id];
  if (bundled) {
    return bundled;
  }
  if (template.thumbUri.startsWith('file://') || template.thumbUri.startsWith('content://')) {
    return { uri: template.thumbUri };
  }
  return null;
}

export function overlaySourceFor(template: TemplateSpec): {
  source: ReturnType<typeof thumbSourceFor>;
  isLowResFallback: boolean;
} {
  if (
    template.overlayUri &&
    (template.overlayUri.startsWith('file://') || template.overlayUri.startsWith('content://'))
  ) {
    return { source: { uri: template.overlayUri }, isLowResFallback: false };
  }
  return { source: thumbSourceFor(template), isLowResFallback: true };
}
