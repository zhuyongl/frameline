import type { PoseKeypoint } from '../types';
import { POSE } from './poseLandmarks';
import {
  analyzeRawFrame,
  nextTooDark,
  type FrameStats,
  type PixelFormatName,
  type RawFrame,
} from './frameStats';

interface SnapshotLike {
  dispose?: () => void;
  resize?: (width: number, height: number) => SnapshotLike;
  toRawPixelData?: () => {
    buffer: ArrayBuffer;
    width: number;
    height: number;
    pixelFormat: string;
  };
}

function asPixelFormat(value: string): PixelFormatName {
  switch (value) {
    case 'ARGB':
    case 'BGRA':
    case 'ABGR':
    case 'RGBA':
    case 'XRGB':
    case 'BGRX':
    case 'XBGR':
    case 'RGBX':
    case 'RGB':
    case 'BGR':
      return value;
    default:
      return 'unknown';
  }
}

export function rawFrameFromSnapshot(snapshot: SnapshotLike): RawFrame | null {
  let source = snapshot;
  try {
    source =
      snapshot.resize && typeof snapshot.resize === 'function'
        ? snapshot.resize(96, 128)
        : snapshot;
    const raw = source.toRawPixelData?.();
    if (!raw?.buffer || raw.width <= 0 || raw.height <= 0) {
      return null;
    }
    return {
      data: new Uint8Array(raw.buffer),
      width: raw.width,
      height: raw.height,
      pixelFormat: asPixelFormat(raw.pixelFormat),
    };
  } catch {
    return null;
  } finally {
    if (source !== snapshot) source.dispose?.();
  }
}

export function headAnchor(keypoints: PoseKeypoint[] | null): { x: number; top: number } | null {
  if (!keypoints || keypoints.length < 33) {
    return null;
  }
  const nose = keypoints[POSE.nose];
  const face = keypoints.slice(0, 11).filter((point) => point.visibility >= 0.3);
  if (face.length === 0) {
    return null;
  }
  return {
    x: nose && nose.visibility >= 0.3 ? nose.x : face.reduce((sum, point) => sum + point.x, 0) / face.length,
    top: Math.max(0, Math.min(...face.map((point) => point.y)) - 0.03),
  };
}

export function statsFromSnapshot(
  snapshot: SnapshotLike,
  keypoints: PoseKeypoint[] | null,
  previousDark: boolean,
): FrameStats | null {
  const frame = rawFrameFromSnapshot(snapshot);
  if (!frame) {
    return null;
  }
  const stats = analyzeRawFrame(frame, headAnchor(keypoints));
  return {
    ...stats,
    tooDark: nextTooDark(previousDark, stats.meanLuma),
  };
}
