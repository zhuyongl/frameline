/**
 * 端侧视觉推理层入口。
 * M3 接入 MediaPipe Pose Landmarker 与 MobileCLIP-S0 场景检索。
 * v1.5：通过 ICompositionScorer / IPoseRetriever 热替换自训练模型。
 */
export type { ICompositionScorer, IPoseRetriever } from '../types';
export { routeLandscapeScene, subjectSignalFromLock } from './subjectRoute';
export { ScenePoseRetriever, rankTemplatesByScene, dotProduct } from './poseRetriever';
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

export const VISION_MODULE = 'vision' as const;
