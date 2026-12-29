import type { CameraController } from 'react-native-vision-camera';

import { ZOOM_PRESETS, type ZoomPreset } from './types';

const ZOOM_EPSILON = 0.05;

export interface DisplayZoomRange {
  min: number;
  max: number;
  /** displayableZoomFactor / native zoom，用于在 iOS 虚拟镜头坐标系与用户看到的倍率之间换算。 */
  scale: number;
}

export function zoomDisplayScale(controller: Pick<CameraController, 'zoom' | 'displayableZoomFactor'>): number {
  if (controller.zoom > 0 && controller.displayableZoomFactor > 0) {
    return controller.displayableZoomFactor / controller.zoom;
  }
  return 1;
}

export function displayZoomRange(
  controller: Pick<CameraController, 'minZoom' | 'maxZoom' | 'zoom' | 'displayableZoomFactor'>,
): DisplayZoomRange {
  const scale = zoomDisplayScale(controller);
  return {
    min: controller.minZoom * scale,
    max: controller.maxZoom * scale,
    scale,
  };
}

export function supportedZoomPresets(minDisplay: number, maxDisplay: number): ZoomPreset[] {
  return ZOOM_PRESETS.filter(
    (preset) => preset + ZOOM_EPSILON >= minDisplay && preset - ZOOM_EPSILON <= maxDisplay,
  );
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function nativeZoomForDisplay(
  controller: Pick<CameraController, 'minZoom' | 'maxZoom' | 'zoom' | 'displayableZoomFactor'>,
  displayZoom: number,
): number {
  const { min, max, scale } = displayZoomRange(controller);
  const clampedDisplay = clamp(displayZoom, min, max);
  const native = scale === 0 ? clampedDisplay : clampedDisplay / scale;
  return clamp(native, controller.minZoom, controller.maxZoom);
}

export function formatZoomLabel(zoom: number): string {
  return Number.isInteger(zoom) ? `${zoom}x` : `${zoom.toFixed(1)}x`;
}
