import { Platform } from 'react-native';

import { clamp } from './zoom';

export interface ExposureRange {
  min: number;
  max: number;
  supported: boolean;
}

/**
 * Android 上 VisionCamera 把 exposureBias 直接当作 CameraX 的
 * exposureCompensationIndex，必须是范围内的整数档位。
 * iOS 使用 EV 浮点值。
 */
export function normalizeExposureBias(value: number, range: ExposureRange): number {
  const clamped = clamp(value, range.min, range.max);
  if (Platform.OS === 'android') {
    return Math.round(clamped);
  }
  return clamped;
}
