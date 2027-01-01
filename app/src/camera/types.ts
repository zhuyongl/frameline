import type { CaptureMode } from '../types';

/** 预览画面上的归一化坐标，范围 [0, 1]。 */
export interface NormalizedPoint {
  x: number;
  y: number;
}

/** 点按取景框后锁定的主体落点，供后续构图引导使用。 */
export interface LockedSubjectPoint extends NormalizedPoint {
  /** 点按发生时的拍摄模式。 */
  mode: CaptureMode;
  /** 同一位置重复点选也必须建立新轨迹。 */
  selection?: number;
}

export interface FocusIndicatorState {
  /** 对焦框在预览视图中的像素坐标。 */
  viewX: number;
  viewY: number;
  locked: boolean;
  lockLabel?: string | null;
}

export const ZOOM_PRESETS = [0.5, 1, 2, 3] as const;
export type ZoomPreset = (typeof ZOOM_PRESETS)[number];
