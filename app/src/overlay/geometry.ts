import { gridStops, type LandscapeTemplateId } from '../engine/landscape';
import type { LandscapeSceneKind } from '../vision/subjectRoute';

export interface OverlayLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export function horizonGuideLine(
  width: number,
  height: number,
  angleDeg: number,
): OverlayLine {
  const cx = width / 2;
  const cy = height / 2;
  const length = Math.hypot(width, height);
  const rad = (angleDeg * Math.PI) / 180;
  const dx = (Math.cos(rad) * length) / 2;
  const dy = (Math.sin(rad) * length) / 2;
  return {
    x1: cx - dx,
    y1: cy - dy,
    x2: cx + dx,
    y2: cy + dy,
  };
}

export function compositionGuideLines(
  width: number,
  height: number,
  scene: LandscapeSceneKind,
  template: LandscapeTemplateId,
  vanishing: { x: number; y: number } | null,
): OverlayLine[] {
  if (scene === 'wide') {
    return [
      { x1: 0, y1: height / 3, x2: width, y2: height / 3 },
      { x1: 0, y1: (height * 2) / 3, x2: width, y2: (height * 2) / 3 },
    ];
  }

  if (template === 'leading') {
    const vx = (vanishing?.x ?? 0.5) * width;
    const vy = (vanishing?.y ?? 0.5) * height;
    return [
      { x1: 0, y1: height, x2: vx, y2: vy },
      { x1: width, y1: height, x2: vx, y2: vy },
      { x1: 0, y1: 0, x2: vx, y2: vy },
      { x1: width, y1: 0, x2: vx, y2: vy },
    ];
  }

  const stops = gridStops(template);
  const lines: OverlayLine[] = [];
  for (const stop of stops) {
    lines.push({ x1: stop * width, y1: 0, x2: stop * width, y2: height });
    lines.push({ x1: 0, y1: stop * height, x2: width, y2: stop * height });
  }
  return lines;
}
