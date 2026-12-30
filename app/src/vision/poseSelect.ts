import type { PoseKeypoint } from '../types';
import { POSE_KEYPOINT_COUNT } from '../types';

export interface PoseBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
  area: number;
}

export interface PoseTrack {
  cx: number;
  cy: number;
  area: number;
}

const TAP_PAD = 0.06;
const TRACK_MAX_DIST = 0.22;

export function parsePoseList(
  poses: Array<Array<{ x: number; y: number; z: number; visibility: number }>> | null | undefined,
  fallback: Array<{ x: number; y: number; z: number; visibility: number }> | null | undefined,
): PoseKeypoint[][] {
  const source = poses && poses.length > 0 ? poses : fallback && fallback.length >= POSE_KEYPOINT_COUNT ? [fallback] : [];
  const parsed: PoseKeypoint[][] = [];
  for (const pose of source) {
    if (!pose || pose.length < POSE_KEYPOINT_COUNT) {
      continue;
    }
    parsed.push(
      pose.slice(0, POSE_KEYPOINT_COUNT).map((point) => ({
        x: point.x,
        y: point.y,
        z: point.z,
        visibility: point.visibility,
      })),
    );
  }
  return parsed;
}

export function poseBounds(keypoints: PoseKeypoint[] | null | undefined): PoseBounds | null {
  if (!keypoints || keypoints.length < POSE_KEYPOINT_COUNT) {
    return null;
  }
  const visible = keypoints.filter((point) => point.visibility >= 0.3);
  if (visible.length < 6) {
    return null;
  }
  const xs = visible.map((point) => point.x);
  const ys = visible.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const width = Math.max(0.02, maxX - minX);
  const height = Math.max(0.02, maxY - minY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    width,
    height,
    area: width * height,
  };
}

function centerScore(bounds: PoseBounds): number {
  const dist = Math.hypot(bounds.cx - 0.5, bounds.cy - 0.5);
  return bounds.area * (1.15 - Math.min(1, dist));
}

function containsTap(bounds: PoseBounds, x: number, y: number): boolean {
  return (
    x >= bounds.minX - TAP_PAD &&
    x <= bounds.maxX + TAP_PAD &&
    y >= bounds.minY - TAP_PAD &&
    y <= bounds.maxY + TAP_PAD
  );
}

function iou(a: PoseBounds, b: PoseTrack): number {
  const halfW = Math.sqrt(Math.max(b.area, 0.0004)) / 2;
  const bMinX = b.cx - halfW;
  const bMaxX = b.cx + halfW;
  const bMinY = b.cy - halfW;
  const bMaxY = b.cy + halfW;
  const interW = Math.max(0, Math.min(a.maxX, bMaxX) - Math.max(a.minX, bMinX));
  const interH = Math.max(0, Math.min(a.maxY, bMaxY) - Math.max(a.minY, bMinY));
  const inter = interW * interH;
  const union = a.area + b.area - inter;
  return union > 0 ? inter / union : 0;
}

export function pickDefaultPose(poses: PoseKeypoint[][]): PoseKeypoint[] | null {
  let best: PoseKeypoint[] | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const pose of poses) {
    const bounds = poseBounds(pose);
    if (!bounds) {
      continue;
    }
    const score = centerScore(bounds);
    if (score > bestScore) {
      best = pose;
      bestScore = score;
    }
  }
  return best;
}

export function pickPoseAtTap(poses: PoseKeypoint[][], x: number, y: number): PoseKeypoint[] | null {
  let best: PoseKeypoint[] | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const pose of poses) {
    const bounds = poseBounds(pose);
    if (!bounds || !containsTap(bounds, x, y)) {
      continue;
    }
    const dist = Math.hypot(bounds.cx - x, bounds.cy - y);
    if (dist < bestDist) {
      best = pose;
      bestDist = dist;
    }
  }
  return best;
}

export function trackPose(poses: PoseKeypoint[][], previous: PoseTrack | null): PoseKeypoint[] | null {
  if (!previous) {
    return pickDefaultPose(poses);
  }
  let best: PoseKeypoint[] | null = null;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const pose of poses) {
    const bounds = poseBounds(pose);
    if (!bounds) {
      continue;
    }
    const dist = Math.hypot(bounds.cx - previous.cx, bounds.cy - previous.cy);
    const overlap = iou(bounds, previous);
    if (overlap < 0.08 && dist > TRACK_MAX_DIST) {
      continue;
    }
    const score = overlap * 2 + (1 - Math.min(1, dist));
    if (score > bestScore) {
      best = pose;
      bestScore = score;
    }
  }
  return best ?? pickDefaultPose(poses);
}

export function selectPose(input: {
  poses: PoseKeypoint[][];
  tap: { x: number; y: number } | null;
  previous: PoseTrack | null;
  tapChanged: boolean;
}): { keypoints: PoseKeypoint[] | null; track: PoseTrack | null } {
  const { poses, tap, previous, tapChanged } = input;
  if (poses.length === 0) {
    return { keypoints: null, track: tapChanged ? null : previous };
  }
  let chosen: PoseKeypoint[] | null = null;
  if (tap && tapChanged) {
    chosen = pickPoseAtTap(poses, tap.x, tap.y);
  }
  if (!chosen && previous && !tapChanged) {
    chosen = trackPose(poses, previous);
  }
  if (!chosen) {
    chosen = pickDefaultPose(poses);
  }
  const bounds = poseBounds(chosen);
  return {
    keypoints: chosen,
    track: bounds ? { cx: bounds.cx, cy: bounds.cy, area: bounds.area } : null,
  };
}
