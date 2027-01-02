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
  width?: number;
  height?: number;
  seenAt?: number;
  reselect?: boolean;
}

export const OCCLUSION_MS = 3000;
export type TrackingStatus = 'auto' | 'locked' | 'missing' | 'reselect' | 'multiple';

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
  const visible = keypoints.filter((point) => point.visibility >= 0.3 && Number.isFinite(point.x) && Number.isFinite(point.y));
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
  const halfW = (b.width ?? Math.sqrt(b.area)) / 2;
  const halfH = (b.height ?? Math.sqrt(b.area)) / 2;
  const bMinX = b.cx - halfW;
  const bMaxX = b.cx + halfW;
  const bMinY = b.cy - halfH;
  const bMaxY = b.cy + halfH;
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

/** 只跟踪几何连续且有唯一匹配的候选。不在失配后切到面积最大的人。 */
function matchTrack(poses: PoseKeypoint[][], previous: PoseTrack) {
  const candidates = poses.flatMap(pose => {
    const b = poseBounds(pose);
    if (!b) return [];
    const distance = Math.hypot(b.cx - previous.cx, b.cy - previous.cy);
    const ratio = Math.min(b.area, previous.area) / Math.max(b.area, previous.area);
    const overlap = iou(b, previous);
    if (ratio < 0.32 || distance > TRACK_MAX_DIST || (overlap < 0.05 && distance > 0.11)) return [];
    return [{ pose, score: overlap + ratio * 0.35 - 2 * distance }];
  }).sort((a, b) => b.score - a.score);
  const ambiguous = !!candidates[1] && candidates[0]!.score - candidates[1].score < 0.18;
  return { ambiguous, pose: ambiguous ? null : candidates[0]?.pose ?? null };
}

function matchTap(poses: PoseKeypoint[][], tap: { x: number; y: number }) {
  const hits = poses.filter(p => containsTap(poseBounds(p)!, tap.x, tap.y));
  const nearest = pickPoseAtTap(hits, tap.x, tap.y);
  if (!nearest) return { pose: null, ambiguous: false };
  const distance = (pose: PoseKeypoint[]) => {
    const b = poseBounds(pose)!;
    return Math.hypot(b.cx - tap.x, b.cy - tap.y);
  };
  const best = distance(nearest);
  const ambiguous = hits.some(p => p !== nearest && distance(p) - best < .025);
  return { pose: ambiguous ? null : nearest, ambiguous };
}

export function selectPose(input: {
  poses: PoseKeypoint[][];
  tap: { x: number; y: number } | null;
  previous: PoseTrack | null;
  tapChanged: boolean;
  now?: number;
}): { keypoints: PoseKeypoint[] | null; track: PoseTrack | null; status: TrackingStatus } {
  const { tap, previous, tapChanged, now = Date.now() } = input;
  const poses = input.poses.filter(pose => poseBounds(pose) != null);
  if (!tap) {
    // 多人需明确点选，空镜不延用旧人体。
    return { keypoints: poses.length === 1 ? poses[0]! : null, track: null,
      status: poses.length > 1 ? 'multiple' : 'auto' };
  }
  const seed = { cx: tap.x, cy: tap.y, area: 0, seenAt: now };
  const last: PoseTrack = tapChanged ? seed : previous ?? seed;
  const age = now - (last.seenAt ?? now);
  const expired = last.reselect || age < 0 || age >= OCCLUSION_MS;
  const match = expired ? null : last.area > 0
    ? matchTrack(poses, last)
    : matchTap(poses, tap);
  const chosen = match?.pose;
  const b = poseBounds(chosen);
  if (b && chosen) {
    return { keypoints: chosen, track: { ...b, seenAt: now }, status: 'locked' };
  }
  const reselect = !!expired || !!match?.ambiguous || (poses.length > 0 && last.area === 0);
  return { keypoints: null, track: { ...last, reselect }, status: reselect ? 'reselect' : 'missing' };
}
