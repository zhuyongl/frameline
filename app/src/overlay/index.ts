/**
 * 取景辅助层入口。
 * 人像与风景共用三段式水平仪，人像使用四角站位标记和单关节引导。
 * Phase 1 新增 Ghost Overlay、首次权限说明（M01）、最近拍摄队列（M06）和设置页（M07）。
 */
export { LandscapeOverlay } from './LandscapeOverlay';
export { PortraitOverlay } from './PortraitOverlay';
export { LevelMeter } from './GuidePrimitives';
export { PortraitHud, usePortraitHudState } from './PortraitHud';
export { GhostOverlay } from './GhostOverlay';
export { PermissionGate } from './PermissionGate';
export { RecentShotsModal } from './RecentShotsModal';
export { SettingsModal } from './SettingsModal';
export { DiagnosticsHud } from './DiagnosticsHud';
export { ScoreRing } from './ScoreRing';
export { ImportFlow } from './ImportFlow';

export const OVERLAY_MODULE = 'overlay' as const;
