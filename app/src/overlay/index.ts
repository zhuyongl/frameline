/**
 * 虚线视觉与触觉层入口。
 * M2 绘制风景水平线与构图虚线；M3 绘制人像站位框与柔滑人形轮廓。
 */
export { LandscapeOverlay } from './LandscapeOverlay';
export { PortraitOverlay } from './PortraitOverlay';
export { PortraitHud, usePortraitHudState } from './PortraitHud';
export { DiagnosticsHud } from './DiagnosticsHud';
export { ScoreRing } from './ScoreRing';
export { ReviewConfigModal } from './ReviewConfigModal';
export { ImportFlow } from './ImportFlow';

export const OVERLAY_MODULE = 'overlay' as const;
