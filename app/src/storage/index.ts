/**
 * 本地存储层入口。
 * M3 从内置 JSON 包装载 28 个人像模板、512d 场景向量与参考小图。
 */
export type { TemplateSpec } from '../types';
export {
  builtinTemplateById,
  groupedBuiltinTemplates,
  loadBuiltinPortraitTemplates,
  thumbSourceFor,
} from './builtinTemplates';
export { parseTemplateBundle, parseTemplateSpec, TemplateLoadError } from './parseTemplates';
export { PORTRAIT_SCENES, sceneIdFromTags, sceneLabel, type PortraitSceneId } from './scenes';
export { TEMPLATE_THUMBS } from './thumbs';
export {
  applyTemplatePrefs,
  DEFAULT_TEMPLATE_FILTER,
  filterTemplates,
  mergeTemplatePacks,
  visibleLandscapeTemplates,
  visiblePortraitTemplates,
  type TemplateFilter,
} from './templateLibrary';
export { useTemplateLibrary } from './useTemplateLibrary';
export { loadRuntimeUserPack } from './userPack';

export const STORAGE_MODULE = 'storage' as const;
