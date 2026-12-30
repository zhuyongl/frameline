import { Platform } from 'react-native';

import type { PoseKeypoint } from '../types';
import { POSE_KEYPOINT_COUNT } from '../types';
import { parsePoseList } from './poseSelect';

export interface VisionPrepareResult {
  poseReady: boolean;
  sceneReady: boolean;
  message: string;
}

export interface VisionPoseResult {
  ok: boolean;
  keypoints: PoseKeypoint[] | null;
  poses: PoseKeypoint[][];
  message: string;
}

export interface VisionSceneResult {
  ok: boolean;
  embedding: Float32Array | null;
  message: string;
}

interface NativeVisionModule {
  prepare(): Promise<{ poseReady: boolean; sceneReady: boolean; message: string }>;
  detectPose(imagePath: string): Promise<{
    ok: boolean;
    keypoints: Array<{ x: number; y: number; z: number; visibility: number }>;
    poses?: Array<Array<{ x: number; y: number; z: number; visibility: number }>>;
    message: string;
  }>;
  encodeScene(imagePath: string): Promise<{ ok: boolean; embedding: number[]; message: string }>;
  release(): Promise<boolean>;
  cleanupSnapshot?(imagePath: string): Promise<boolean>;
}

function loadNativeModule(): NativeVisionModule | null {
  if (Platform.OS === 'web') {
    return null;
  }
  try {
    // 本地 Expo 模块；未重新编译 Dev Client 时会落到降级路径。
    return require('../../modules/frameline-vision').default as NativeVisionModule;
  } catch {
    return null;
  }
}

const nativeModule = loadNativeModule();

export function isNativeVisionAvailable(): boolean {
  return nativeModule != null;
}

export async function prepareNativeVision(): Promise<VisionPrepareResult> {
  if (!nativeModule) {
    return {
      poseReady: false,
      sceneReady: false,
      message: '姿势识别暂不可用，仍可手动选模板拍照',
    };
  }
  try {
    const result = await nativeModule.prepare();
    return {
      poseReady: Boolean(result.poseReady),
      sceneReady: Boolean(result.sceneReady),
      message: result.message || (result.poseReady ? '姿势识别已就绪' : '姿势识别暂不可用'),
    };
  } catch {
    return {
      poseReady: false,
      sceneReady: false,
      message: '姿势识别暂不可用，仍可手动选模板拍照',
    };
  }
}

export async function detectPoseFromImage(imagePath: string): Promise<VisionPoseResult> {
  if (!nativeModule) {
    return { ok: false, keypoints: null, poses: [], message: '姿势识别暂不可用' };
  }
  try {
    const result = await nativeModule.detectPose(imagePath);
    if (!result.ok) {
      return { ok: false, keypoints: null, poses: [], message: result.message || '姿势识别暂时失败' };
    }
    const poses = parsePoseList(result.poses, result.keypoints);
    const keypoints = poses[0] ?? null;
    if (!keypoints || keypoints.length < POSE_KEYPOINT_COUNT) {
      return { ok: true, keypoints: null, poses: [], message: result.message || '请让对方站进取景框' };
    }
    return {
      ok: true,
      keypoints,
      poses,
      message: '',
    };
  } catch {
    return { ok: false, keypoints: null, poses: [], message: '姿势识别暂时失败，请再试一次' };
  }
}

export async function encodeSceneFromImage(imagePath: string): Promise<VisionSceneResult> {
  if (!nativeModule) {
    return { ok: false, embedding: null, message: '场景匹配暂不可用，可手动选模板' };
  }
  try {
    const result = await nativeModule.encodeScene(imagePath);
    if (!result.ok || !result.embedding || result.embedding.length !== 512) {
      return {
        ok: false,
        embedding: null,
        message: result.message || '场景匹配暂不可用，可手动选模板',
      };
    }
    return {
      ok: true,
      embedding: Float32Array.from(result.embedding),
      message: '',
    };
  } catch {
    return { ok: false, embedding: null, message: '场景匹配暂时失败，可手动选模板' };
  }
}

export async function cleanupSnapshot(imagePath: string): Promise<void> {
  if (!imagePath) {
    return;
  }
  if (nativeModule?.cleanupSnapshot) {
    try {
      await nativeModule.cleanupSnapshot(imagePath);
      return;
    } catch {
      // 继续尝试通用文件删除。
    }
  }
}

export async function releaseNativeVision(): Promise<void> {
  if (!nativeModule) {
    return;
  }
  try {
    await nativeModule.release();
  } catch {
    // 释放失败不影响退出拍摄。
  }
}
