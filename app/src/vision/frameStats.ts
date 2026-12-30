export type PixelFormatName =
  | 'ARGB'
  | 'BGRA'
  | 'ABGR'
  | 'RGBA'
  | 'XRGB'
  | 'BGRX'
  | 'XBGR'
  | 'RGBX'
  | 'RGB'
  | 'BGR'
  | 'unknown';

export interface RawFrame {
  data: Uint8Array;
  width: number;
  height: number;
  pixelFormat: PixelFormatName;
}

export interface FrameStats {
  meanLuma: number;
  tooDark: boolean;
  headIntrusion: boolean;
}

export const DARK_ENTER_LUMA = 42;
export const DARK_EXIT_LUMA = 58;
export const DARK_HINT = '画面偏暗，在对焦框旁上下滑动调亮一点';

const SAMPLE_STRIDE = 8;

function channelOffsets(format: PixelFormatName): { r: number; g: number; b: number; stride: number } {
  switch (format) {
    case 'BGRA':
    case 'BGRX':
      return { r: 2, g: 1, b: 0, stride: 4 };
    case 'ABGR':
    case 'XBGR':
      return { r: 3, g: 2, b: 1, stride: 4 };
    case 'BGR':
      return { r: 2, g: 1, b: 0, stride: 3 };
    case 'RGB':
      return { r: 0, g: 1, b: 2, stride: 3 };
    case 'ARGB':
    case 'XRGB':
      return { r: 1, g: 2, b: 3, stride: 4 };
    default:
      return { r: 0, g: 1, b: 2, stride: 4 };
  }
}

function lumaAt(frame: RawFrame, x: number, y: number): number {
  const { r, g, b, stride } = channelOffsets(frame.pixelFormat);
  const px = Math.max(0, Math.min(frame.width - 1, x));
  const py = Math.max(0, Math.min(frame.height - 1, y));
  const index = (py * frame.width + px) * stride;
  const red = frame.data[index + r] ?? 0;
  const green = frame.data[index + g] ?? 0;
  const blue = frame.data[index + b] ?? 0;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function meanLuma(frame: RawFrame): number {
  if (frame.width <= 0 || frame.height <= 0 || frame.data.length === 0) {
    return 255;
  }
  let sum = 0;
  let count = 0;
  for (let y = 0; y < frame.height; y += SAMPLE_STRIDE) {
    for (let x = 0; x < frame.width; x += SAMPLE_STRIDE) {
      sum += lumaAt(frame, x, y);
      count += 1;
    }
  }
  return count > 0 ? sum / count : 255;
}

export function nextTooDark(previous: boolean, luma: number): boolean {
  if (!Number.isFinite(luma)) {
    return previous;
  }
  if (previous) {
    return luma < DARK_EXIT_LUMA;
  }
  return luma < DARK_ENTER_LUMA;
}

/**
 * 在头顶上方找一条细长竖线。现有预览像素 + 姿态点可以做这件事；
 * 没有像素时仍退回头顶留白判断。
 */
export function detectHeadIntrusion(
  frame: RawFrame,
  headX: number,
  headTop: number,
): boolean {
  if (frame.width < 16 || frame.height < 16 || headTop <= 0.04) {
    return false;
  }
  const top = 0;
  const bottom = Math.max(2, Math.floor(headTop * frame.height) - 1);
  if (bottom - top < 6) {
    return false;
  }
  const centerX = Math.round(headX * frame.width);
  const band = Math.max(6, Math.round(frame.width * 0.1));
  const startX = Math.max(1, centerX - band);
  const endX = Math.min(frame.width - 2, centerX + band);
  const columnMeans: number[] = [];
  for (let x = startX; x <= endX; x += 1) {
    let sum = 0;
    let count = 0;
    for (let y = top; y <= bottom; y += 2) {
      sum += lumaAt(frame, x, y);
      count += 1;
    }
    columnMeans.push(count > 0 ? sum / count : 0);
  }
  if (columnMeans.length < 5) {
    return false;
  }
  const sorted = [...columnMeans].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
  let bestIndex = 0;
  let bestDelta = 0;
  for (let i = 1; i < columnMeans.length - 1; i += 1) {
    const delta = Math.abs((columnMeans[i] ?? 0) - median);
    if (delta > bestDelta) {
      bestDelta = delta;
      bestIndex = i;
    }
  }
  if (bestDelta < 28) {
    return false;
  }
  const left = columnMeans[bestIndex - 1] ?? median;
  const right = columnMeans[bestIndex + 1] ?? median;
  const thin = Math.abs(left - median) < bestDelta * 0.55 && Math.abs(right - median) < bestDelta * 0.55;
  const nearHead = Math.abs(startX + bestIndex - centerX) <= Math.max(3, frame.width * 0.06);
  return thin && nearHead;
}

export function analyzeRawFrame(
  frame: RawFrame,
  head?: { x: number; top: number } | null,
): FrameStats {
  const luma = meanLuma(frame);
  return {
    meanLuma: luma,
    tooDark: luma < DARK_ENTER_LUMA,
    headIntrusion: head ? detectHeadIntrusion(frame, head.x, head.top) : false,
  };
}
