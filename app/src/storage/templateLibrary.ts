import type { CaptureMode, FramingKind, TemplateSource, TemplateSpec } from '../types';
import { sceneIdFromTags, type PortraitSceneId } from './scenes';
import type { TemplatePrefs } from './templatePrefs';

export interface TemplateFilter {
  source: TemplateSource | 'all';
  scene: PortraitSceneId | 'all';
  framing: FramingKind | 'all';
  mode: CaptureMode | 'all';
  includeHidden: boolean;
}

export const DEFAULT_TEMPLATE_FILTER: TemplateFilter = {
  source: 'all',
  scene: 'all',
  framing: 'all',
  mode: 'all',
  includeHidden: false,
};

export function applyTemplatePrefs(templates: TemplateSpec[], prefs: TemplatePrefs): TemplateSpec[] {
  const pinned = new Set(prefs.pinnedIds);
  const hidden = new Set(prefs.hiddenIds);
  return templates.map((template) => ({
    ...template,
    isPinned: template.isPinned || pinned.has(template.id),
    isHidden: template.isHidden || hidden.has(template.id),
  }));
}

export function mergeTemplatePacks(builtin: TemplateSpec[], user: TemplateSpec[]): TemplateSpec[] {
  const seen = new Set(builtin.map((item) => item.id));
  const merged = [...builtin];
  for (const template of user) {
    if (seen.has(template.id)) {
      continue;
    }
    seen.add(template.id);
    merged.push(template);
  }
  return merged;
}

export function filterTemplates(templates: TemplateSpec[], filter: TemplateFilter): TemplateSpec[] {
  return templates
    .filter((template) => (filter.includeHidden ? true : !template.isHidden))
    .filter((template) => (filter.source === 'all' ? true : template.source === filter.source))
    .filter((template) =>
      filter.scene === 'all' ? true : sceneIdFromTags(template.tags, template.id) === filter.scene,
    )
    .filter((template) => (filter.framing === 'all' ? true : template.framing === filter.framing))
    .filter((template) => (filter.mode === 'all' ? true : template.mode === filter.mode))
    .sort((left, right) => Number(right.isPinned) - Number(left.isPinned));
}

export function visiblePortraitTemplates(templates: TemplateSpec[]): TemplateSpec[] {
  return templates.filter(
    (template) => template.mode === 'portrait' && template.poseSpec && !template.isHidden,
  );
}

export function visibleLandscapeTemplates(templates: TemplateSpec[]): TemplateSpec[] {
  return templates.filter((template) => template.mode === 'landscape' && !template.isHidden);
}
