import type { FramingKind, FramingSpec, PoseKeypoint, PostureKind } from '../types';
import { POSE } from '../vision/poseLandmarks';

const VISIBILITY_MIN = 0.3;

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function pointAt(keypoints: PoseKeypoint[], index: number): PoseKeypoint | null {
  const point = keypoints[index];
  if (!point || point.visibility < VISIBILITY_MIN) {
    return null;
  }
  return point;
}

function avgY(points: PoseKeypoint[]): number {
  return points.reduce((sum, point) => sum + point.y, 0) / points.length;
}

export function visibleKeypoints(keypoints: PoseKeypoint[]): PoseKeypoint[] {
  return keypoints.filter((point) => point.visibility >= VISIBILITY_MIN);
}

export function poseIsPlausible(keypoints: PoseKeypoint[]): boolean {
  const nose = pointAt(keypoints, POSE.nose);
  const shoulders = [pointAt(keypoints, POSE.leftShoulder), pointAt(keypoints, POSE.rightShoulder)].filter(
    (item): item is PoseKeypoint => item != null,
  );
  const hips = [pointAt(keypoints, POSE.leftHip), pointAt(keypoints, POSE.rightHip)].filter(
    (item): item is PoseKeypoint => item != null,
  );
  if (shoulders.length > 0 && hips.length > 0 && avgY(hips) + 0.02 < avgY(shoulders)) {
    return false;
  }
  if (nose && shoulders.length > 0 && nose.y > avgY(shoulders) + 0.08) {
    return false;
  }
  const visible = visibleKeypoints(keypoints);
  if (visible.length < 8) {
    return false;
  }
  const xs = visible.map((point) => point.x);
  return Math.max(...xs) - Math.min(...xs) >= 0.04;
}

export function inferPosture(keypoints: PoseKeypoint[]): PostureKind {
  const shoulders = [pointAt(keypoints, POSE.leftShoulder), pointAt(keypoints, POSE.rightShoulder)].filter(
    (item): item is PoseKeypoint => item != null,
  );
  const hips = [pointAt(keypoints, POSE.leftHip), pointAt(keypoints, POSE.rightHip)].filter(
    (item): item is PoseKeypoint => item != null,
  );
  const knees = [pointAt(keypoints, POSE.leftKnee), pointAt(keypoints, POSE.rightKnee)].filter(
    (item): item is PoseKeypoint => item != null,
  );
  const ankles = [pointAt(keypoints, POSE.leftAnkle), pointAt(keypoints, POSE.rightAnkle)].filter(
    (item): item is PoseKeypoint => item != null,
  );
  const torso =
    shoulders.length > 0 && hips.length > 0 ? Math.max(0.04, avgY(hips) - avgY(shoulders)) : null;
  if (hips.length > 0 && knees.length > 0 && torso != null) {
    const thigh = Math.abs(avgY(knees) - avgY(hips));
    if (thigh < 0.55 * torso) {
      return 'sit';
    }
  }
  if (hips.length > 0 && knees.length === 0 && ankles.length === 0) {
    return 'sit';
  }
  return 'stand';
}

export function inferFraming(
  keypoints: PoseKeypoint[] | null,
  mode: 'portrait' | 'landscape',
): { framing: FramingKind; framingSpec: FramingSpec } {
  if (!keypoints) {
    if (mode === 'landscape') {
      return {
        framing: 'env',
        framingSpec: { cx: 0.5, cy: 0.5, heightRatio: 0.4, headroom: 0, recommendedZoom: 1 },
      };
    }
    return {
      framing: 'half',
      framingSpec: { cx: 0.5, cy: 0.45, heightRatio: 0.5, headroom: 0.12, recommendedZoom: 2 },
    };
  }

  const visible = visibleKeypoints(keypoints);
  if (visible.length === 0) {
    return {
      framing: 'half',
      framingSpec: { cx: 0.5, cy: 0.45, heightRatio: 0.5, headroom: 0.12, recommendedZoom: 2 },
    };
  }

  const xs = visible.map((point) => point.x);
  const ys = visible.map((point) => point.y);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  const heightRatio = Math.max(0.05, Math.min(1, bottom - top));
  const cx = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const cy = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  const face = keypoints.slice(0, 11).filter((point) => point.visibility >= VISIBILITY_MIN);
  const headTop = (face.length > 0 ? Math.min(...face.map((point) => point.y)) : top) - 0.03;
  const headroom = clamp01(headTop);

  const anklesVisible = Boolean(pointAt(keypoints, POSE.leftAnkle) || pointAt(keypoints, POSE.rightAnkle));
  const kneesVisible = Boolean(pointAt(keypoints, POSE.leftKnee) || pointAt(keypoints, POSE.rightKnee));
  const hipsVisible = Boolean(pointAt(keypoints, POSE.leftHip) || pointAt(keypoints, POSE.rightHip));
  const shouldersVisible = Boolean(
    pointAt(keypoints, POSE.leftShoulder) || pointAt(keypoints, POSE.rightShoulder),
  );

  let framing: FramingKind;
  let zoom: number;
  if (heightRatio < 0.34) {
    framing = 'env';
    zoom = 1;
  } else if (anklesVisible && heightRatio >= 0.55) {
    framing = 'full';
    zoom = 1;
  } else if (hipsVisible || kneesVisible) {
    framing = heightRatio < 0.82 ? 'half' : 'full';
    zoom = framing === 'half' ? 2 : 1;
  } else if (shouldersVisible) {
    framing = heightRatio >= 0.38 ? 'half' : 'closeup';
    zoom = 2;
  } else {
    framing = 'closeup';
    zoom = 3;
  }

  return {
    framing,
    framingSpec: { cx, cy, heightRatio, headroom, recommendedZoom: zoom },
  };
}

function closedSvgPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) {
    return 'M 0.5000 0.5000 Z';
  }
  const commands = [`M ${points[0]!.x.toFixed(4)} ${points[0]!.y.toFixed(4)}`];
  for (const point of points.slice(1)) {
    commands.push(`L ${point.x.toFixed(4)} ${point.y.toFixed(4)}`);
  }
  commands.push('Z');
  return commands.join(' ');
}

function chaikinSmooth(
  points: Array<{ x: number; y: number }>,
  iterations = 2,
): Array<{ x: number; y: number }> {
  if (points.length < 3) {
    return points;
  }
  let current = points;
  for (let step = 0; step < iterations; step += 1) {
    const next: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < current.length; i += 1) {
      const a = current[i]!;
      const b = current[(i + 1) % current.length]!;
      next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    current = next;
  }
  return current;
}

function cross(
  origin: { x: number; y: number },
  a: { x: number; y: number },
  b: { x: number; y: number },
): number {
  return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x);
}

/** 单调链凸包，给导入模板生成柔滑轮廓。 */
export function convexHull(points: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const unique = [...points].sort((left, right) => (left.x === right.x ? left.y - right.y : left.x - right.x));
  if (unique.length <= 2) {
    return unique;
  }
  const lower: Array<{ x: number; y: number }> = [];
  for (const point of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper: Array<{ x: number; y: number }> = [];
  for (let i = unique.length - 1; i >= 0; i -= 1) {
    const point = unique[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function contourFromKeypoints(keypoints: PoseKeypoint[]): string {
  const visible = visibleKeypoints(keypoints).map((point) => ({ x: point.x, y: point.y }));
  if (visible.length >= 3) {
    return closedSvgPath(chaikinSmooth(convexHull(visible), 2));
  }
  return closedSvgPath(visible);
}

export function personBox(keypoints: PoseKeypoint[]): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
} | null {
  const visible = visibleKeypoints(keypoints);
  if (visible.length < 4) {
    return null;
  }
  const xs = visible.map((point) => point.x);
  const ys = visible.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}
