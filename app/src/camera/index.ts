/**
 * 采集与传感层入口。
 * M1：VisionCamera v5 预览、多焦段、点按对焦 / EV、原图拍照。
 */
export { CameraScreen } from './CameraScreen';
export type { FocusIndicatorState, LockedSubjectPoint, NormalizedPoint, ZoomPreset } from './types';
export { ZOOM_PRESETS } from './types';
export { computeHorizonRoll, isHorizonLevel } from './horizon';

export const CAMERA_MODULE = 'camera' as const;
