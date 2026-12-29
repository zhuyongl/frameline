/**
 * 端侧视觉推理层入口。
 * v1：MediaPipe Pose + 轻量主体检测 + MobileCLIP-S0。
 * v1.5：通过 ICompositionScorer / IPoseRetriever 热替换自训练模型。
 */
export type { ICompositionScorer, IPoseRetriever } from '../types';

export const VISION_MODULE = 'vision' as const;
