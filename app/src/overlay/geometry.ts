import { gridStops, type LandscapeTemplateId } from '../engine/landscape';
import type { LandscapeSceneKind } from '../vision/subjectRoute';

export interface OverlayLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** 四角按取景尺寸绘制，边缘内缩，镜像后的中心由模板提供。 */
export function framingCorners(width: number, height: number, spec: {
  cx: number; heightRatio: number; headroom: number;
}, bounds?: { x: number; width: number }) {
  const top = Math.max(6, spec.headroom * height);
  const bottom = Math.min(height - 6, (spec.headroom + Math.max(0.18, spec.heightRatio)) * height);
  const half = width * Math.max(0.08, spec.heightRatio * 0.21);
  const left = Math.max(6, bounds ? bounds.x - 5 : spec.cx * width - half);
  const right = Math.min(width - 6, bounds ? bounds.x + bounds.width + 5 : spec.cx * width + half);
  const arm = Math.min(20, (right - left) / 3, (bottom - top) / 3);
  if (arm < 4) return '';
  const radius = arm * 0.38;
  return ([[left, top, 1, 1], [right, top, -1, 1], [left, bottom, 1, -1], [right, bottom, -1, -1]] as const)
    .map(([x, y, dx, dy]) => {
      const r = dx * radius;
      const h = dy * radius;
      return `M${x + dx * arm} ${y} H${x + r} Q${x} ${y} ${x} ${y + h} V${y + dy * arm}`;
    }).join(' ');
}

export function poseMarker(width: number, height: number, arrow: {
  fromX: number; fromY: number; toX: number; toY: number;
}) {
  const clamp = (v: number, size: number) => Math.min(size - 13, Math.max(13, v * size));
  const x = clamp(arrow.fromX, width);
  const y = clamp(arrow.fromY, height);
  const tx = clamp(arrow.toX, width);
  const ty = clamp(arrow.toY, height);
  const distance = Math.hypot(tx - x, ty - y);
  // 太短时只画点和圈，避免箭头翻转或盖住关节。
  if (distance < 32) return { x, y, tx, ty, path: '' };
  const dx = (tx - x) / distance;
  const dy = (ty - y) / distance;
  const bend = Math.min(18, distance * 0.2);
  const sign = ((width - x - tx) * -dy + (height - y - ty) * dx) < 0 ? -1 : 1;
  const cx = (x + tx) / 2 - sign * dy * bend;
  const cy = (y + ty) / 2 + sign * dx * bend;
  const angle = Math.atan2(ty - cy, tx - cx);
  const endX = tx - 14 * Math.cos(angle);
  const endY = ty - 14 * Math.sin(angle);
  const head = (a: number) => `${endX - 7 * Math.cos(a)} ${endY - 7 * Math.sin(a)}`;
  const path = `M${x + dx * 7} ${y + dy * 7} Q${cx} ${cy} ${endX} ${endY} ` +
    `M${head(angle - 0.56)} L${endX} ${endY} L${head(angle + 0.56)}`;
  return { x, y, tx, ty, path };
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
