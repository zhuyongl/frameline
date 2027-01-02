import { Platform } from 'react-native';
import type { Image } from 'react-native-nitro-image';

import type { PoseKeypoint } from '../types';
import { analysisSize } from './frameRequest';
import type { FrameSchedulePlan } from './frameScheduler';
import { analyzeRawFrame, nextTooDark, type RawFrame } from './frameStats';
import { analyzeRgba as inferPixels, cleanupSnapshot, detectPoseFromImage, encodeSceneFromImage } from './nativeVision';
import { headAnchor, rawFrameFromSnapshot } from './snapshotStats';

async function readAndroidPixels(image: Image, inference: boolean, limit: number): Promise<RawFrame> {
  const size = inference ? analysisSize(image.width, image.height, limit) : { width: 96, height: 128 };
  const resized = size.width === image.width && size.height === image.height
    ? image : await image.resizeAsync(size.width, size.height);
  try {
    const { buffer, width, height, pixelFormat } = await resized.toRawPixelDataAsync(false);
    if (pixelFormat !== 'RGBA' || buffer.byteLength !== width * height * 4) {
      throw new Error('分析帧像素格式不匹配');
    }
    return { data: new Uint8Array(buffer), width, height, pixelFormat };
  } finally {
    if (resized !== image) resized.dispose();
  }
}

/** 只消费一帧，Android 传递有尺寸上限的 RGBA，iOS 继续使用 Apple Vision 文件入口。 */
export async function analyzeLiveFrame(image: Image, plan: FrameSchedulePlan, stale: () => boolean, limit = 480,
  preprocessed?: () => void) {
  const scene = plan.runScene || plan.runCompositionScore;
  const inference = plan.runPose || scene;
  const android = Platform.OS === 'android';
  const frame = android ? await readAndroidPixels(image, inference, limit) : rawFrameFromSnapshot(image);
  const empty = { pose: null, embedding: null, poseMs: 0, sceneMs: 0, frame };
  if (android || !inference) preprocessed?.();
  if (stale() || !inference) return empty;
  if (android && frame) {
    return { ...await inferPixels(frame.data, frame.width, frame.height, plan.runPose, scene), frame };
  }

  const path = await image.saveToTemporaryFileAsync('jpg', 62);
  try {
    preprocessed?.();
    if (stale()) return empty;
    const start = performance.now();
    const pose = plan.runPose ? await detectPoseFromImage(path) : null;
    const poseMs = plan.runPose ? performance.now() - start : 0;
    const sceneStart = performance.now();
    const result = scene && !stale() ? await encodeSceneFromImage(path) : null;
    return { frame, pose, embedding: result?.embedding ?? null,
      poseMs, sceneMs: result ? performance.now() - sceneStart : 0 };
  } finally {
    await cleanupSnapshot(path);
  }
}

export function liveStats(frame: RawFrame | null, keypoints: PoseKeypoint[] | null, previousDark: boolean) {
  if (!frame) return null;
  const stats = analyzeRawFrame(frame, headAnchor(keypoints));
  return { ...stats, tooDark: nextTooDark(previousDark, stats.meanLuma) };
}
