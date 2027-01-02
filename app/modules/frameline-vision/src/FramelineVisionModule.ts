import { NativeModule, requireNativeModule } from 'expo';

export interface NativePrepareResult {
  poseReady: boolean;
  sceneReady: boolean;
  message: string;
}

export interface NativeRealtimeResult {
  pose: NativePoseResult | null;
  scene: NativeSceneResult | null;
  poseMs: number;
  sceneMs: number;
}

export interface NativePoseResult {
  ok: boolean;
  keypoints: Array<{ x: number; y: number; z: number; visibility: number }>;
  poses?: Array<Array<{ x: number; y: number; z: number; visibility: number }>>;
  message: string;
}

export interface NativeSceneResult {
  ok: boolean;
  embedding: number[];
  message: string;
}

export interface NativeTrainedModelsResult {
  compositionReady: boolean;
  poseTowerReady: boolean;
  message: string;
}

export interface NativeScoreResult {
  ok: boolean;
  score: number;
  message: string;
}

declare class FramelineVisionModule extends NativeModule<{}> {
  sceneVersion(): string;
  prepare(): Promise<NativePrepareResult>;
  // 仅 Android 原生模块提供直接内存输入与诊断开关。
  hasLite?(): Promise<boolean>;
  prepareProfile?(pose: boolean, scene: boolean, profile: 'full' | 'lite' | 'full-video' | 'lite-video'): Promise<NativePrepareResult & NativeTrainedModelsResult>;
  resourcePressure?(): Promise<'normal' | 'unknown' | 'warm' | 'hot' | 'memory'>;
  clearModelCache?(): Promise<boolean>;
  prepareRealtime?(pose: boolean, scene: boolean): Promise<NativePrepareResult & NativeTrainedModelsResult>;
  prepareScene?(): Promise<boolean>;
  analyzeSceneRgba?(pixels: Uint8Array, width: number, height: number): Promise<NativeRealtimeResult>;
  analyzeRgba?(pixels: Uint8Array, width: number, height: number, pose: boolean, scene: boolean): Promise<NativeRealtimeResult>;
  detectPose(imagePath: string): Promise<NativePoseResult>;
  encodeScene(imagePath: string): Promise<NativeSceneResult>;
  trainedModels(): Promise<NativeTrainedModelsResult>;
  scoreComposition(embedding: number[]): Promise<NativeScoreResult>;
  encodePoseTower(features: number[]): Promise<NativeSceneResult>;
  projectScene(embedding: number[]): Promise<NativeSceneResult>;
  release(): Promise<boolean>;
  cleanupSnapshot(imagePath: string): Promise<boolean>;
}

export default requireNativeModule<FramelineVisionModule>('FramelineVision');
