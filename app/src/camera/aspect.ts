/** 取景与成片画幅。4:3 / 3:4 按标签固定方向，16:9 跟随当前握持方向。 */
export type AspectRatioId = '4:3' | '3:4' | '16:9' | '1:1';

export const ASPECT_RATIOS: AspectRatioId[] = ['4:3', '3:4', '16:9', '1:1'];

export const DEFAULT_ASPECT_RATIO: AspectRatioId = '3:4';

export function isAspectRatioId(value: string | null | undefined): value is AspectRatioId {
  return ASPECT_RATIOS.includes(value as AspectRatioId);
}

/** 预览框的宽 / 高。 */
export function previewAspectValue(ratio: AspectRatioId, isLandscape: boolean): number {
  if (ratio === '1:1') {
    return 1;
  }
  if (ratio === '4:3') {
    return 4 / 3;
  }
  if (ratio === '3:4') {
    return 3 / 4;
  }
  return isLandscape ? 16 / 9 : 9 / 16;
}

export function photoResolutionFor(
  ratio: AspectRatioId,
  isLandscape: boolean,
): { width: number; height: number } {
  const aspect = previewAspectValue(ratio, isLandscape);
  if (Math.abs(aspect - 1) < 0.001) {
    return { width: 3024, height: 3024 };
  }
  if (aspect > 1) {
    const height = ratio === '16:9' ? 2160 : 3024;
    return { width: Math.round(height * aspect), height };
  }
  const width = ratio === '16:9' ? 2160 : 3024;
  return { width, height: Math.round(width / aspect) };
}

export interface CropRect {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

/** 把已拍照片中心裁到目标画幅；已经吻合时返回 null。 */
export function cropRectForAspect(
  width: number,
  height: number,
  targetAspect: number,
): CropRect | null {
  if (width <= 1 || height <= 1 || targetAspect <= 0) {
    return null;
  }
  const current = width / height;
  if (Math.abs(current - targetAspect) < 0.012) {
    return null;
  }
  if (current > targetAspect) {
    const nextWidth = Math.max(1, Math.round(height * targetAspect));
    return {
      originX: Math.max(0, Math.round((width - nextWidth) / 2)),
      originY: 0,
      width: Math.min(width, nextWidth),
      height,
    };
  }
  const nextHeight = Math.max(1, Math.round(width / targetAspect));
  return {
    originX: 0,
    originY: Math.max(0, Math.round((height - nextHeight) / 2)),
    width,
    height: Math.min(height, nextHeight),
  };
}

/**
 * 判断当前取景画幅是否与参考图明显不一致（差异 ≥ 8%）；
 * 若不一致则推荐最接近参考图的可用画幅档位，便于 1-tap 对齐构图比例。
 */
export function suggestAspectRatioForReference(
  refWidth: number | undefined,
  refHeight: number | undefined,
  currentRatio: AspectRatioId,
  isLandscape: boolean,
): AspectRatioId | null {
  if (!refWidth || !refHeight || !Number.isFinite(refWidth) || !Number.isFinite(refHeight)) {
    return null;
  }
  if (refWidth <= 0 || refHeight <= 0) {
    return null;
  }
  const refAspect = refWidth / refHeight;
  const currentAspect = previewAspectValue(currentRatio, isLandscape);
  if (Math.abs(refAspect - currentAspect) / currentAspect < 0.08) {
    return null;
  }

  let bestCandidate: AspectRatioId = currentRatio;
  let bestDelta = Number.POSITIVE_INFINITY;
  for (const candidate of ASPECT_RATIOS) {
    const candidateAspect = previewAspectValue(candidate, isLandscape);
    const delta = Math.abs(candidateAspect - refAspect) / refAspect;
    if (delta < bestDelta) {
      bestDelta = delta;
      bestCandidate = candidate;
    }
  }

  return bestCandidate === currentRatio ? null : bestCandidate;
}
