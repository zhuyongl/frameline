/**
 * 虚线视觉与触觉层入口。
 * M2 绘制风景水平线与构图虚线；M3 绘制人像站位框与柔滑人形轮廓；
 * Phase 1 新增 Ghost Overlay、首次权限说明（M01）、最近拍摄队列（M06）和设置页（M07）。
 */
export { LandscapeOverlay } from './LandscapeOverlay';
export { PortraitOverlay } from './PortraitOverlay';
export { PortraitHud, usePortraitHudState } from './PortraitHud';
export { GhostOverlay } from './GhostOverlay';
export { PermissionGate } from './PermissionGate';
export { RecentShotsModal } from './RecentShotsModal';
export { SettingsModal } from './SettingsModal';
export { DiagnosticsHud } from './DiagnosticsHud';
export { ScoreRing } from './ScoreRing';
export { ImportFlow } from './ImportFlow';

export const OVERLAY_MODULE = 'overlay' as const;
