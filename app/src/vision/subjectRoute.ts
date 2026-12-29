import type { CaptureMode } from '../types';
import type { LockedSubjectPoint } from '../camera/types';

export type LandscapeSceneKind = 'subject' | 'wide';

export interface SubjectSignal {
  x: number;
  y: number;
}

/**
 * M2 风景分流：用户点按锁定的落点视为明确主体。
 * 纯大风光不伪造主体框。后续可再接入轻量端侧检测，而不改构图引擎接口。
 */
export function routeLandscapeScene(
  captureMode: CaptureMode,
  lockedSubject: LockedSubjectPoint | null,
): LandscapeSceneKind {
  if (captureMode !== 'landscape') {
    return 'wide';
  }
  if (!lockedSubject || lockedSubject.mode !== 'landscape') {
    return 'wide';
  }
  if (!Number.isFinite(lockedSubject.x) || !Number.isFinite(lockedSubject.y)) {
    return 'wide';
  }
  return 'subject';
}

export function subjectSignalFromLock(
  captureMode: CaptureMode,
  lockedSubject: LockedSubjectPoint | null,
): SubjectSignal | null {
  if (routeLandscapeScene(captureMode, lockedSubject) !== 'subject' || !lockedSubject) {
    return null;
  }
  return { x: lockedSubject.x, y: lockedSubject.y };
}
