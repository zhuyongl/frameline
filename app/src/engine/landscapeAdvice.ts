import type { LandscapeSceneKind } from '../vision/subjectRoute';

export interface LandscapeAdvice {
  id: string;
  message: string;
}

/** 风景 P1：按当前焦段和场景给一句景别 / 焦段建议。 */
export function landscapeShotAdvice(
  scene: LandscapeSceneKind,
  currentZoom: number,
): LandscapeAdvice | null {
  if (!Number.isFinite(currentZoom) || currentZoom <= 0) {
    return null;
  }
  if (scene === 'wide') {
    if (currentZoom >= 1.8) {
      return { id: 'wide-zoom-out', message: '大场面可以切到 0.5x 或 1x' };
    }
    return null;
  }
  if (currentZoom <= 0.7) {
    return { id: 'subject-too-small', message: '主体偏小，靠近一点或切到 2x' };
  }
  if (currentZoom >= 2.8) {
    return { id: 'subject-too-close', message: '主体太大，退后一步或切回 1x' };
  }
  return null;
}

export function scorePercent(score: number | null | undefined): number | null {
  if (score == null || !Number.isFinite(score)) {
    return null;
  }
  return Math.round(Math.max(0, Math.min(1, score)) * 100);
}
