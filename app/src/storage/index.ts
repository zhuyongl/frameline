/**
 * 本地存储层入口。
 * 从内置包加载人像模板、512 维场景向量、漫画和透明线稿。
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
