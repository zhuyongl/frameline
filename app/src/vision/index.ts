/**
 * 端侧视觉推理层入口。
 * M2 先用点按锁定作为风景主体信号；YOLO / MediaPipe 检测可在后续替换。
 * v1.5：通过 ICompositionScorer / IPoseRetriever 热替换自训练模型。
 */
export type { ICompositionScorer, IPoseRetriever } from '../types';
export { routeLandscapeScene, subjectSignalFromLock } from './subjectRoute';

export const VISION_MODULE = 'vision' as const;
