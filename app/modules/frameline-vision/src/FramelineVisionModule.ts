import { NativeModule, requireNativeModule } from 'expo';

export interface NativePrepareResult {
  poseReady: boolean;
  sceneReady: boolean;
  message: string;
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

declare class FramelineVisionModule extends NativeModule<{}> {
  prepare(): Promise<NativePrepareResult>;
  detectPose(imagePath: string): Promise<NativePoseResult>;
  encodeScene(imagePath: string): Promise<NativeSceneResult>;
  release(): Promise<boolean>;
  cleanupSnapshot(imagePath: string): Promise<boolean>;
}

export default requireNativeModule<FramelineVisionModule>('FramelineVision');
