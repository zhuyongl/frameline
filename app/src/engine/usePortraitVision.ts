import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CameraRef } from 'react-native-vision-camera';

import type { PoseKeypoint } from '../types';
import {
  detectPoseFromImage,
  encodeSceneFromImage,
  prepareNativeVision,
  releaseNativeVision,
} from '../vision/nativeVision';

const SAMPLE_MS = 280;
const DEFAULT_SCENE_INTERVAL_MS = 1800;

export interface PortraitVisionState {
  ready: boolean;
  poseReady: boolean;
  sceneReady: boolean;
  statusText: string | null;
  keypoints: PoseKeypoint[] | null;
  sceneEmbedding: Float32Array | null;
  lastSampleAt: number;
  lastSceneAt: number;
}

const IDLE_VISION: PortraitVisionState = {
  ready: false,
  poseReady: false,
  sceneReady: false,
  statusText: null,
  keypoints: null,
  sceneEmbedding: null,
  lastSampleAt: 0,
  lastSceneAt: 0,
};

export function usePortraitVision({
  enabled,
  cameraRef,
  cameraReady,
  wantSceneEmbedding,
  sceneIntervalMs = DEFAULT_SCENE_INTERVAL_MS,
}: {
  enabled: boolean;
  cameraRef: RefObject<CameraRef | null>;
  cameraReady: boolean;
  wantSceneEmbedding: boolean;
  sceneIntervalMs?: number;
}): PortraitVisionState {
  const [state, setState] = useState<PortraitVisionState>(IDLE_VISION);
  const inFlightRef = useRef(false);
  const embeddingRef = useRef<Float32Array | null>(null);
  const wantSceneRef = useRef(wantSceneEmbedding);
  const sceneIntervalRef = useRef(sceneIntervalMs);
  const lastSceneEncodeAtRef = useRef(0);
  wantSceneRef.current = wantSceneEmbedding;
  sceneIntervalRef.current = sceneIntervalMs;

  useEffect(() => {
    if (!enabled) {
      embeddingRef.current = null;
      lastSceneEncodeAtRef.current = 0;
      setState(IDLE_VISION);
      void releaseNativeVision();
      return;
    }

    let cancelled = false;
    setState((current) => ({
      ...current,
      statusText: '正在准备姿势识别…',
    }));
    void prepareNativeVision().then((result) => {
      if (cancelled) {
        return;
      }
      setState((current) => ({
        ...current,
        ready: true,
        poseReady: result.poseReady,
        sceneReady: result.sceneReady,
        statusText: result.poseReady && result.sceneReady ? null : result.message,
      }));
    });

    return () => {
      cancelled = true;
      void releaseNativeVision();
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !cameraReady) {
      return;
    }

    const timer = setInterval(() => {
      if (inFlightRef.current) {
        return;
      }
      const camera = cameraRef.current;
      if (!camera) {
        return;
      }
      inFlightRef.current = true;
      void (async () => {
        try {
          const snapshot = await camera.takeSnapshot();
          const path = await snapshot.saveToTemporaryFileAsync('jpg', 62);
          const pose = await detectPoseFromImage(path);
          let embedding = embeddingRef.current;
          let lastSceneAt = lastSceneEncodeAtRef.current;
          const now = Date.now();
          const sceneDue =
            wantSceneRef.current &&
            (!embeddingRef.current || now - lastSceneEncodeAtRef.current >= sceneIntervalRef.current);
          if (sceneDue) {
            const scene = await encodeSceneFromImage(path);
            if (scene.embedding) {
              embedding = scene.embedding;
              embeddingRef.current = scene.embedding;
              lastSceneEncodeAtRef.current = now;
              lastSceneAt = now;
            }
          }
          setState((current) => ({
            ...current,
            keypoints: pose.keypoints,
            sceneEmbedding: embedding,
            lastSceneAt,
            statusText:
              current.poseReady || current.sceneReady
                ? pose.keypoints
                  ? current.statusText && current.statusText.includes('手动')
                    ? current.statusText
                    : null
                  : pose.message || current.statusText
                : current.statusText,
            lastSampleAt: Date.now(),
          }));
        } catch {
          setState((current) => ({
            ...current,
            statusText: current.statusText ?? '取景识别暂时中断，请稍后再试',
          }));
        } finally {
          inFlightRef.current = false;
        }
      })();
    }, SAMPLE_MS);

    return () => clearInterval(timer);
  }, [cameraReady, cameraRef, enabled]);

  return state;
}
