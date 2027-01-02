/**
 * 端侧视觉推理层入口。
 * M3 接入 MediaPipe Pose Landmarker 与 TinyCLIP-8M INT8 场景检索。
 * v1.5：通过 ICompositionScorer / IPoseRetriever 热替换自训练模型。
 */
export type { ICompositionScorer, IPoseRetriever } from '../types';
export { routeLandscapeScene, subjectSignalFromLock } from './subjectRoute';
export { ScenePoseRetriever, rankTemplatesByScene, dotProduct } from './poseRetriever';
export {
  RuleCompositionScorer,
  TrainedCompositionScorer,
  resolveCompositionScorer,
} from './compositionScorer';
export { TwoTowerPoseRetriever, resolvePoseRetriever } from './trainedPoseRetriever';
export {
  INITIAL_TEMPLATE_LOCK,
  cycleLockedTemplate,
  lockTemplate,
  noteSubjectPresence,
  unlockTemplate,
  type TemplateLockState,
} from './templateLock';
export {
  detectPoseFromImage,
  encodeSceneFromImage,
  prepareNativeVision,
  releaseNativeVision,
} from './nativeVision';
export { CORE_JOINT_ANGLES, POSE } from './poseLandmarks';
export {
  INITIAL_SCENE_CHANGE_STATE,
  SCENE_SAMPLE_MS,
  SCENE_SEEK_SAMPLE_MS,
  canRefreshRecommendation,
  cosineSimilarity,
  stepSceneChange,
  type RecommendMode,
} from './sceneChange';
export {
  BASE_SAMPLE_MS,
  INITIAL_SAMPLING_STATE,
  adaptSamplingInterval,
  resetSamplingState,
  shouldRunMotionSensors,
  shouldRunPortraitVision,
  type SamplingState,
} from './sampling';

export const VISION_MODULE = 'vision' as const;
