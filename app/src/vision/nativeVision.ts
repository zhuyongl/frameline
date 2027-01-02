import { SCENE_VERSION } from '../storage/parseTemplates';
import { prepareDiagnosticProfile, type PoseProfile } from './poseProfile';
import { Platform } from 'react-native';
import type { NativeRealtimeResult, NativeTrainedModelsResult } from '../../modules/frameline-vision/src/FramelineVisionModule';

import type { PoseKeypoint } from '../types';
import { POSE_KEYPOINT_COUNT } from '../types';
import { parsePoseList } from './poseSelect';

export interface VisionPrepareResult {
  retainedProfile?: PoseProfile;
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

export type { PoseProfile } from './poseProfile';
interface NativeVisionModule {
  sceneVersion?(): string;
  hasLite?(): Promise<boolean>;
  prepareProfile?(pose: boolean, scene: boolean, profile: PoseProfile): Promise<VisionPrepareResult & NativeTrainedModelsResult>;
  resourcePressure?(): Promise<import('./loadPolicy').Pressure>;
  clearModelCache?(): Promise<boolean>;
  prepareRealtime?(pose: boolean, scene: boolean): Promise<VisionPrepareResult & NativeTrainedModelsResult>;
  prepareScene?(): Promise<boolean>;
  analyzeSceneRgba?(pixels: Uint8Array, width: number, height: number): Promise<NativeRealtimeResult>;
  analyzeRgba?(pixels: Uint8Array, width: number, height: number, pose: boolean, scene: boolean): Promise<NativeRealtimeResult>;
  prepare(): Promise<{ poseReady: boolean; sceneReady: boolean; message: string }>;
  detectPose(imagePath: string): Promise<{
    ok: boolean;
    keypoints: Array<{ x: number; y: number; z: number; visibility: number }>;
    poses?: Array<Array<{ x: number; y: number; z: number; visibility: number }>>;
    message: string;
  }>;
  encodeScene(imagePath: string): Promise<{ ok: boolean; embedding: number[]; message: string }>;
  trainedModels?(): Promise<{ compositionReady: boolean; poseTowerReady: boolean; message: string }>;
  scoreComposition?(embedding: number[]): Promise<{ ok: boolean; score: number; message: string }>;
  encodePoseTower?(features: number[]): Promise<{ ok: boolean; embedding: number[]; message: string }>;
  projectScene?(embedding: number[]): Promise<{ ok: boolean; embedding: number[]; message: string }>;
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
// JS 更新后旧 Dev Client 仍能使用姿态，但不能给新索引写入旧空间的向量。
const sceneCompatible = (() => {
  try { return nativeModule?.sceneVersion?.() === SCENE_VERSION; }
  catch { return false; }
})();

export async function readPressure() {
  try { return (await nativeModule?.resourcePressure?.()) ?? 'unknown'; }
  catch { return 'unknown' as const; }
}

export async function clearModelCache() {
  return await nativeModule?.clearModelCache?.() ?? false;
}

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
      sceneReady: sceneCompatible && Boolean(result.sceneReady),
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

export async function hasLite() {
  return await nativeModule?.hasLite?.() ?? false;
}

export async function prepareRealtime(pose: boolean, scene: boolean, profile: PoseProfile = 'full') {
  if (!sceneCompatible) {
    const base = await prepareModules(pose, profile);
    return { ...base, sceneReady: false, compositionReady: false, poseTowerReady: false };
  }
  return prepareModules(pose, profile, scene);
}

async function prepareModules(pose: boolean, profile: PoseProfile, scene = false) {
  if (Platform.OS === 'android') {
    if (!nativeModule?.prepareRealtime || !nativeModule.analyzeRgba) {
      throw new Error('当前原生包不支持内存帧，请更新安装包');
    }
    if (pose && profile !== 'full') {
      const adapter = nativeModule;
      return prepareDiagnosticProfile(
        () => adapter.prepareProfile?.(pose, scene, profile) ?? Promise.resolve(undefined),
        () => adapter.prepareRealtime!(pose, scene),
      );
    }
    return nativeModule.prepareRealtime(pose, scene);
  }
  if (nativeModule?.prepareRealtime) return nativeModule.prepareRealtime(pose, scene);
  const ready = await prepareNativeVision();
  return { ...ready, compositionReady: false, poseTowerReady: false };
}

export async function prepareScene() {
  if (!sceneCompatible) return false;
  if (nativeModule?.prepareScene) return nativeModule.prepareScene();
  return (await prepareRealtime(false, true)).sceneReady;
}

function validScene(values?: number[]) {
  return values?.length === 512 && values.every(Number.isFinite) && values.some(v => Math.abs(v) > 1e-8);
}

export async function analyzeRgba(
  pixels: Uint8Array, width: number, height: number, pose: boolean, scene: boolean,
) {
  if (!nativeModule?.analyzeRgba) throw new Error('当前设备不支持内存帧');
  scene = scene && sceneCompatible;
  const result = scene && !pose && nativeModule.analyzeSceneRgba
    ? await nativeModule.analyzeSceneRgba(pixels, width, height)
    : await nativeModule.analyzeRgba(pixels, width, height, pose, scene);
  const raw = result.pose;
  const poses = raw?.ok ? parsePoseList(raw.poses, raw.keypoints) : [];
  const vector = result.scene?.embedding;
  return {
    pose: { ok: raw?.ok === true, poses, message: raw?.message ?? '' },
    embedding: scene && result.scene?.ok && vector && validScene(vector) ? Float32Array.from(vector) : null,
    poseMs: result.poseMs,
    sceneMs: result.sceneMs,
  };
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
  if (!sceneCompatible || !nativeModule) {
    return { ok: false, embedding: null, message: '场景匹配暂不可用，可手动选模板' };
  }
  try {
    const result = await nativeModule.encodeScene(imagePath);
    if (!result.ok || !result.embedding || !validScene(result.embedding)) {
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

export async function loadTrainedModelStatus(): Promise<{
  compositionReady: boolean;
  poseTowerReady: boolean;
  message: string;
}> {
  if (!sceneCompatible || !nativeModule?.trainedModels) {
    return {
      compositionReady: false,
      poseTowerReady: false,
      message: '未找到自训练模型，继续使用现成模型',
    };
  }
  try {
    const result = await nativeModule.trainedModels();
    return {
      compositionReady: Boolean(result.compositionReady),
      poseTowerReady: Boolean(result.poseTowerReady),
      message: result.message || '未找到自训练模型，继续使用现成模型',
    };
  } catch {
    return {
      compositionReady: false,
      poseTowerReady: false,
      message: '未找到自训练模型，继续使用现成模型',
    };
  }
}

export async function scoreCompositionNative(embedding: number[]): Promise<{
  ok: boolean;
  score: number;
  message: string;
}> {
  if (!nativeModule?.scoreComposition) {
    return { ok: false, score: 0, message: '构图打分头未加载' };
  }
  try {
    return await nativeModule.scoreComposition(embedding);
  } catch {
    return { ok: false, score: 0, message: '构图打分失败' };
  }
}

export async function encodePoseTowerNative(features: number[]): Promise<{
  ok: boolean;
  embedding: number[];
  message: string;
}> {
  if (!nativeModule?.encodePoseTower) {
    return { ok: false, embedding: [], message: '姿势塔未加载' };
  }
  try {
    return await nativeModule.encodePoseTower(features);
  } catch {
    return { ok: false, embedding: [], message: '姿势编码失败' };
  }
}

export async function projectSceneNative(embedding: number[]): Promise<{
  ok: boolean;
  embedding: number[];
  message: string;
}> {
  if (!nativeModule?.projectScene) {
    return { ok: embedding.length > 0, embedding, message: '' };
  }
  try {
    return await nativeModule.projectScene(embedding);
  } catch {
    return { ok: false, embedding: [], message: '场景投影失败' };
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
