import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CameraRef } from 'react-native-vision-camera';

import type { LockedSubjectPoint } from '../camera/types';
import type { PoseKeypoint } from '../types';
import { selectPose, type PoseTrack } from '../vision/poseSelect';
import { statsFromSnapshot } from '../vision/snapshotStats';
import {
  cleanupSnapshot,
  detectPoseFromImage,
  encodeSceneFromImage,
  prepareNativeVision,
  releaseNativeVision,
} from '../vision/nativeVision';
import {
  INITIAL_SAMPLING_STATE,
  adaptSamplingInterval,
  noteDroppedFrame,
  noteSkippedFrame,
  resetSamplingState,
  type SamplingState,
} from '../vision/sampling';

const DEFAULT_SCENE_INTERVAL_MS = 1800;

export interface VisionDiagnostics {
  poseLatencyMs: number;
  sceneLatencyMs: number;
  frameLatencyMs: number;
  validPoseHz?: number;
  analysisP95Ms?: number;
  latencySamples?: number;
  sampleIntervalMs: number;
  droppedFrames: number;
  skippedFrames: number;
  processedFrames: number;
}

export interface PortraitVisionState {
  ready: boolean;
  poseReady: boolean;
  sceneReady: boolean;
  statusText: string | null;
  keypoints: PoseKeypoint[] | null;
  poses: PoseKeypoint[][];
  sceneEmbedding: Float32Array | null;
  lastSampleAt: number;
  lastSceneAt: number;
  tooDark: boolean;
  headIntrusion: boolean;
  diagnostics: VisionDiagnostics;
}

const IDLE_DIAGNOSTICS: VisionDiagnostics = {
  poseLatencyMs: 0,
  sceneLatencyMs: 0,
  frameLatencyMs: 0,
  sampleIntervalMs: INITIAL_SAMPLING_STATE.intervalMs,
  droppedFrames: 0,
  skippedFrames: 0,
  processedFrames: 0,
};

const IDLE_VISION: PortraitVisionState = {
  ready: false,
  poseReady: false,
  sceneReady: false,
  statusText: null,
  keypoints: null,
  poses: [],
  sceneEmbedding: null,
  lastSampleAt: 0,
  lastSceneAt: 0,
  tooDark: false,
  headIntrusion: false,
  diagnostics: IDLE_DIAGNOSTICS,
};

function diagnosticsFrom(sampling: SamplingState, poseLatencyMs: number, sceneLatencyMs: number, frameLatencyMs: number): VisionDiagnostics {
  return {
    poseLatencyMs,
    sceneLatencyMs,
    frameLatencyMs,
    sampleIntervalMs: sampling.intervalMs,
    droppedFrames: sampling.droppedFrames,
    skippedFrames: sampling.skippedFrames,
    processedFrames: sampling.processedFrames,
  };
}

export function usePortraitVision({
  enabled,
  cameraRef,
  cameraReady,
  wantSceneEmbedding,
  sceneIntervalMs = DEFAULT_SCENE_INTERVAL_MS,
  lockedSubject,
}: {
  enabled: boolean;
  cameraRef: RefObject<CameraRef | null>;
  cameraReady: boolean;
  wantSceneEmbedding: boolean;
  sceneIntervalMs?: number;
  lockedSubject?: LockedSubjectPoint | null;
}): PortraitVisionState {
  const [state, setState] = useState<PortraitVisionState>(IDLE_VISION);
  const inFlightRef = useRef(false);
  const embeddingRef = useRef<Float32Array | null>(null);
  const wantSceneRef = useRef(wantSceneEmbedding);
  const sceneIntervalRef = useRef(sceneIntervalMs);
  const lastSceneEncodeAtRef = useRef(0);
  const samplingRef = useRef<SamplingState>(resetSamplingState());
  const tooDarkRef = useRef(false);
  const generationRef = useRef(0);
  const enabledRef = useRef(enabled);
  const tapRef = useRef<LockedSubjectPoint | null>(lockedSubject ?? null);
  const tapKeyRef = useRef<string | null>(null);
  const trackRef = useRef<PoseTrack | null>(null);
  wantSceneRef.current = wantSceneEmbedding;
  sceneIntervalRef.current = sceneIntervalMs;
  enabledRef.current = enabled;
  tapRef.current = lockedSubject ?? null;

  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;
    samplingRef.current = resetSamplingState();
    tooDarkRef.current = false;
    tapKeyRef.current = null;
    trackRef.current = null;
    embeddingRef.current = null;
    lastSceneEncodeAtRef.current = 0;

    if (!enabled) {
      inFlightRef.current = false;
      setState(IDLE_VISION);
      void releaseNativeVision();
      return;
    }

    let cancelled = false;
    setState((current) => ({
      ...current,
      statusText: '正在准备姿势识别…',
      diagnostics: IDLE_DIAGNOSTICS,
    }));
    void prepareNativeVision().then((result) => {
      if (cancelled || generation !== generationRef.current) {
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
      generationRef.current += 1;
      inFlightRef.current = false;
      void releaseNativeVision();
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !cameraReady) {
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const generation = generationRef.current;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) {
        return;
      }
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        void runSample();
      }, delayMs);
    };

    const runSample = async () => {
      if (cancelled || generation !== generationRef.current || !enabledRef.current) {
        return;
      }
      if (inFlightRef.current) {
        samplingRef.current = noteDroppedFrame(samplingRef.current);
        setState((current) => ({
          ...current,
          diagnostics: diagnosticsFrom(
            samplingRef.current,
            current.diagnostics.poseLatencyMs,
            current.diagnostics.sceneLatencyMs,
            current.diagnostics.frameLatencyMs,
          ),
        }));
        return;
      }

      const camera = cameraRef.current;
      if (!camera) {
        samplingRef.current = noteSkippedFrame(samplingRef.current);
        scheduleNext(samplingRef.current.intervalMs);
        return;
      }

      inFlightRef.current = true;
      const startedAt = Date.now();
      let snapshotPath: string | null = null;
      try {
        const snapshot = await camera.takeSnapshot();
        const earlyStats = statsFromSnapshot(snapshot, null, tooDarkRef.current);
        if (earlyStats) {
          tooDarkRef.current = earlyStats.tooDark;
        }
        snapshotPath = await snapshot.saveToTemporaryFileAsync('jpg', 62);
        if (cancelled || generation !== generationRef.current || !enabledRef.current) {
          samplingRef.current = noteSkippedFrame(samplingRef.current);
          return;
        }

        const poseStarted = Date.now();
        const pose = await detectPoseFromImage(snapshotPath);
        const poseLatencyMs = Date.now() - poseStarted;
        const tap = tapRef.current?.mode === 'portrait' ? tapRef.current : null;
        const tapKey = tap ? `${tap.x.toFixed(3)},${tap.y.toFixed(3)}` : null;
        const tapChanged = tapKey !== tapKeyRef.current;
        tapKeyRef.current = tapKey;
        const selected = selectPose({
          poses: pose.poses,
          tap: tap ? { x: tap.x, y: tap.y } : null,
          previous: trackRef.current,
          tapChanged,
        });
        trackRef.current = selected.track;
        const selectedKeypoints = selected.keypoints;
        const frameStats =
          statsFromSnapshot(snapshot, selectedKeypoints, tooDarkRef.current) ?? earlyStats;
        if (frameStats) {
          tooDarkRef.current = frameStats.tooDark;
        }

        let embedding = embeddingRef.current;
        let lastSceneAt = lastSceneEncodeAtRef.current;
        let sceneLatencyMs = 0;
        const now = Date.now();
        const sceneDue =
          wantSceneRef.current &&
          (!embeddingRef.current || now - lastSceneEncodeAtRef.current >= sceneIntervalRef.current);
        if (sceneDue) {
          const sceneStarted = Date.now();
          const scene = await encodeSceneFromImage(snapshotPath);
          sceneLatencyMs = Date.now() - sceneStarted;
          if (scene.embedding) {
            embedding = scene.embedding;
            embeddingRef.current = scene.embedding;
            lastSceneEncodeAtRef.current = now;
            lastSceneAt = now;
          }
        }

        const frameLatencyMs = Date.now() - startedAt;
        samplingRef.current = adaptSamplingInterval(samplingRef.current, frameLatencyMs);

        if (cancelled || generation !== generationRef.current || !enabledRef.current) {
          return;
        }

        setState((current) => ({
          ...current,
          keypoints: selectedKeypoints,
          poses: pose.poses,
          sceneEmbedding: embedding,
          lastSceneAt,
          tooDark: frameStats?.tooDark ?? current.tooDark,
          headIntrusion: frameStats?.headIntrusion ?? false,
          statusText:
            current.poseReady || current.sceneReady
              ? selectedKeypoints
                ? current.statusText && current.statusText.includes('手动')
                  ? current.statusText
                  : null
                : pose.message || current.statusText
              : current.statusText,
          lastSampleAt: Date.now(),
          diagnostics: diagnosticsFrom(
            samplingRef.current,
            poseLatencyMs,
            sceneLatencyMs,
            frameLatencyMs,
          ),
        }));
      } catch {
        samplingRef.current = noteSkippedFrame(samplingRef.current);
        if (!cancelled && generation === generationRef.current && enabledRef.current) {
          setState((current) => ({
            ...current,
            statusText: current.statusText ?? '取景识别暂时中断，请稍后再试',
            diagnostics: diagnosticsFrom(
              samplingRef.current,
              current.diagnostics.poseLatencyMs,
              current.diagnostics.sceneLatencyMs,
              current.diagnostics.frameLatencyMs,
            ),
          }));
        }
      } finally {
        if (snapshotPath) {
          void cleanupSnapshot(snapshotPath);
        }
        inFlightRef.current = false;
        if (!cancelled && generation === generationRef.current && enabledRef.current) {
          scheduleNext(samplingRef.current.intervalMs);
        }
      }
    };

    scheduleNext(samplingRef.current.intervalMs);

    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [cameraReady, cameraRef, enabled]);

  return state;
}
