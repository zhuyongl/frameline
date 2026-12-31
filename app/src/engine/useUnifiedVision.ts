import { useEffect, useRef, useState } from 'react';
import type { Image } from 'react-native-nitro-image';

import type { LockedSubjectPoint } from '../camera/types';
import type { PoseKeypoint, ResolvedScene } from '../types';
import { resolveCompositionScorer } from '../vision/compositionScorer';
import { planFrameTasks } from '../vision/frameScheduler';
import {
  cleanupSnapshot,
  detectPoseFromImage,
  encodeSceneFromImage,
  loadTrainedModelStatus,
  prepareNativeVision,
  releaseNativeVision,
  scoreCompositionNative,
} from '../vision/nativeVision';
import { selectPose, type PoseTrack } from '../vision/poseSelect';
import {
  INITIAL_SAMPLING_STATE,
  adaptSamplingInterval,
  noteDroppedFrame,
  noteSkippedFrame,
  resetSamplingState,
  type SamplingState,
} from '../vision/sampling';
import { statsFromSnapshot } from '../vision/snapshotStats';
import type { VisionDiagnostics } from './usePortraitVision';

export interface UnifiedVisionState {
  ready: boolean;
  poseReady: boolean;
  /** 正常空镜也有时间戳，检测失败则清空。 */
  validPoseAt: number | null;
  sceneReady: boolean;
  statusText: string | null;
  keypoints: PoseKeypoint[] | null;
  poses: PoseKeypoint[][];
  sceneEmbedding: Float32Array | null;
  trainedCompositionScore: number | null;
  lastSampleAt: number;
  sampleHz: number;
  consecutiveFailures: number;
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

const IDLE_UNIFIED: UnifiedVisionState = {
  ready: false,
  poseReady: false,
  validPoseAt: null,
  sceneReady: false,
  statusText: null,
  keypoints: null,
  poses: [],
  sceneEmbedding: null,
  trainedCompositionScore: null,
  lastSampleAt: 0,
  sampleHz: 0,
  consecutiveFailures: 0,
  lastSceneAt: 0,
  tooDark: false,
  headIntrusion: false,
  diagnostics: IDLE_DIAGNOSTICS,
};

function diagnosticsFrom(
  sampling: SamplingState,
  poseLatencyMs: number,
  sceneLatencyMs: number,
  frameLatencyMs: number,
): VisionDiagnostics {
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

/**
 * 统一快照帧调度 Hook（Phase 1.3）：
 * Android 预览快照和 iOS 帧副本共用调度与分析，一次只请求一张。
 */
export function useUnifiedVision({
  enabled,
  takeSample,
  cameraReady,
  resolvedScene,
  wantPose,
  wantSceneEmbedding,
  sceneIntervalMs = 1800,
  wantCompositionScore = false,
  lockedSubject,
  fallbackScore,
}: {
  enabled: boolean;
  takeSample: () => Promise<Image>;
  cameraReady: boolean;
  resolvedScene: ResolvedScene;
  wantPose: boolean;
  wantSceneEmbedding: boolean;
  sceneIntervalMs?: number;
  wantCompositionScore?: boolean;
  lockedSubject?: LockedSubjectPoint | null;
  fallbackScore?: () => number | null;
}): UnifiedVisionState {
  const [state, setState] = useState<UnifiedVisionState>(IDLE_UNIFIED);
  const inFlightRef = useRef(false);
  const generationRef = useRef(0);
  const enabledRef = useRef(enabled);
  const samplingRef = useRef<SamplingState>(resetSamplingState());
  const tooDarkRef = useRef(false);
  const embeddingRef = useRef<Float32Array | null>(null);
  const lastBrightnessAtRef = useRef(0);
  const lastPoseAtRef = useRef(0);
  const lastSceneAtRef = useRef(0);
  const lastScoreAtRef = useRef(0);
  const wantPoseRef = useRef(wantPose);
  const wantSceneRef = useRef(false);
  const sceneIntervalRef = useRef(sceneIntervalMs);
  const wantScoreRef = useRef(wantCompositionScore);
  const sceneRef = useRef(resolvedScene);
  const tapRef = useRef<LockedSubjectPoint | null>(lockedSubject ?? null);
  const tapKeyRef = useRef<string | null>(null);
  const trackRef = useRef<PoseTrack | null>(null);
  const fallbackScoreRef = useRef(fallbackScore);

  enabledRef.current = enabled;
  wantPoseRef.current = wantPose;
  wantSceneRef.current = state.sceneReady && wantSceneEmbedding;
  sceneIntervalRef.current = sceneIntervalMs;
  wantScoreRef.current = state.sceneReady && wantCompositionScore;
  sceneRef.current = resolvedScene;
  tapRef.current = lockedSubject ?? null;
  fallbackScoreRef.current = fallbackScore;

  useEffect(() => {
    generationRef.current += 1;
    const generation = generationRef.current;
    samplingRef.current = resetSamplingState();
    tooDarkRef.current = false;
    embeddingRef.current = null;
    lastBrightnessAtRef.current = 0;
    lastPoseAtRef.current = 0;
    lastSceneAtRef.current = 0;
    lastScoreAtRef.current = 0;
    tapKeyRef.current = null;
    trackRef.current = null;

    if (!enabled) {
      inFlightRef.current = false;
      setState(IDLE_UNIFIED);
      void releaseNativeVision();
      return;
    }

    let cancelled = false;
    setState((current) => ({
      ...current,
      statusText: '正在准备识别…',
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
      setState((current) => ({ ...current, validPoseAt: null, poses: [], keypoints: null }));
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let windowStart = performance.now();
    let windowCount = 0;
    let sampleHz = 0;
    const generation = generationRef.current;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) {
        return;
      }
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        void runTick();
      }, delayMs);
    };

    const runTick = async () => {
      if (cancelled || generation !== generationRef.current || !enabledRef.current) {
        return;
      }
      if (inFlightRef.current) {
        samplingRef.current = noteDroppedFrame(samplingRef.current);
        scheduleNext(samplingRef.current.intervalMs);
        return;
      }

      const now = Date.now();
      const plan = planFrameTasks({
        enabled: enabledRef.current,
        inFlight: inFlightRef.current,
        nowMs: now,
        wantBrightness: true,
        wantPose: wantPoseRef.current,
        wantScene: wantSceneRef.current,
        wantCompositionScore: wantScoreRef.current,
        lastBrightnessAtMs: lastBrightnessAtRef.current,
        lastPoseAtMs: lastPoseAtRef.current,
        lastSceneAtMs: lastSceneAtRef.current,
        lastScoreAtMs: lastScoreAtRef.current,
        brightnessIntervalMs: sceneRef.current === 'landscape' ? 900 : samplingRef.current.intervalMs,
        poseIntervalMs: samplingRef.current.intervalMs,
        sceneIntervalMs: sceneIntervalRef.current,
        scoreIntervalMs: 1600,
      });

      if (!plan) {
        scheduleNext(samplingRef.current.intervalMs);
        return;
      }

      inFlightRef.current = true;
      const startedAt = Date.now();
      let snapshotPath: string | null = null;
      let snapshot: Image | null = null;

      try {
        snapshot = await takeSample();
        if (cancelled || generation !== generationRef.current || !enabledRef.current) return;
        const earlyStats = statsFromSnapshot(snapshot, null, tooDarkRef.current);
        if (earlyStats) {
          tooDarkRef.current = earlyStats.tooDark;
        }
        lastBrightnessAtRef.current = now;

        const needFile = plan.runPose || plan.runScene || plan.runCompositionScore;
        if (needFile) {
          snapshotPath = await snapshot.saveToTemporaryFileAsync('jpg', 62);
        }
        if (cancelled || generation !== generationRef.current || !enabledRef.current) {
          samplingRef.current = noteSkippedFrame(samplingRef.current);
          return;
        }

        let poseLatencyMs = 0;
        let selectedKeypoints: PoseKeypoint[] | null = null;
        let poses: PoseKeypoint[][] = [];
        let poseMessage = '';
        let poseOk = false;

        if (plan.runPose && snapshotPath) {
          const poseStarted = Date.now();
          const pose = await detectPoseFromImage(snapshotPath);
          if (cancelled || generation !== generationRef.current) return;
          poseLatencyMs = Date.now() - poseStarted;
          lastPoseAtRef.current = now;
          poseOk = pose.ok;
          poses = pose.ok ? pose.poses : [];
          poseMessage = pose.message;

          const tap = tapRef.current?.mode === 'portrait' ? tapRef.current : null;
          const tapKey = tap ? `${tap.x.toFixed(3)},${tap.y.toFixed(3)}` : null;
          const tapChanged = tapKey !== tapKeyRef.current;
          tapKeyRef.current = tapKey;
          const selected = selectPose({
            poses,
            tap: tap ? { x: tap.x, y: tap.y } : null,
            previous: trackRef.current,
            tapChanged,
          });
          trackRef.current = selected.track;
          selectedKeypoints = selected.keypoints;
        }

        const frameStats =
          statsFromSnapshot(snapshot, selectedKeypoints, tooDarkRef.current) ?? earlyStats;
        if (frameStats) {
          tooDarkRef.current = frameStats.tooDark;
        }

        let sceneLatencyMs = 0;
        let embedding = embeddingRef.current;
        let lastSceneAt = lastSceneAtRef.current;
        let trainedScore: number | null = null;

        if ((plan.runScene || plan.runCompositionScore) && snapshotPath) {
          const sceneStarted = Date.now();
          const scene = await encodeSceneFromImage(snapshotPath);
          sceneLatencyMs = Date.now() - sceneStarted;
          if (cancelled || generation !== generationRef.current) return;
          lastSceneAtRef.current = now;
          if (plan.runCompositionScore) lastScoreAtRef.current = now;
          if (scene.embedding) {
            embedding = scene.embedding;
            embeddingRef.current = scene.embedding;
            lastSceneAt = now;

            if (plan.runCompositionScore) {
              const trainedStatus = await loadTrainedModelStatus();
              if (trainedStatus.compositionReady) {
                const scorer = resolveCompositionScorer({
                  trainedReady: true,
                  native: { scoreComposition: scoreCompositionNative },
                  fallbackScore: () => fallbackScoreRef.current?.() ?? null,
                });
                const scored = await scorer.score({
                  frame: scene.embedding,
                  width: 1,
                  height: 1,
                  sceneEmbedding: scene.embedding,
                });
                trainedScore = scored.score;
              }
            }
          }
        }

        if (cancelled || generation !== generationRef.current || !enabledRef.current) return;
        const frameLatencyMs = Date.now() - startedAt;
        samplingRef.current = adaptSamplingInterval(samplingRef.current, frameLatencyMs);
        const end = performance.now();
        windowCount++;
        if (end - windowStart >= 2000) {
          sampleHz = 1000 * windowCount / (end - windowStart);
          windowStart = end;
          windowCount = 0;
        }
        const measuredHz = sampleHz;
        setState((current) => ({
          ...current,
          validPoseAt: plan.runPose ? (poseOk ? startedAt : null) : current.validPoseAt,
          keypoints: plan.runPose ? (poseOk ? selectedKeypoints : null) : current.keypoints,
          poses: plan.runPose ? poses : current.poses,
          sceneEmbedding: embedding,
          trainedCompositionScore: plan.runCompositionScore
            ? trainedScore
            : current.trainedCompositionScore,
          lastSceneAt,
          tooDark: frameStats?.tooDark ?? current.tooDark,
          headIntrusion: frameStats?.headIntrusion ?? false,
          statusText:
            current.poseReady || current.sceneReady
              ? selectedKeypoints
                ? current.statusText && current.statusText.includes('手动')
                  ? current.statusText
                  : null
                : poseMessage || current.statusText
              : current.statusText,
          lastSampleAt: Date.now(),
          sampleHz: measuredHz,
          consecutiveFailures: plan.runPose && !poseOk ? current.consecutiveFailures + 1 : 0,
          diagnostics: diagnosticsFrom(
            samplingRef.current,
            poseLatencyMs,
            sceneLatencyMs,
            frameLatencyMs,
          ),
        }));
      } catch {
        if (cancelled || generation !== generationRef.current) return;
        samplingRef.current = noteSkippedFrame(samplingRef.current);
        const diagnostics = diagnosticsFrom(samplingRef.current, 0, 0, Date.now() - startedAt);
        setState((current) => ({
          ...current,
          validPoseAt: null,
          poses: [],
          keypoints: null,
          diagnostics,
          sampleHz: 0,
          consecutiveFailures: current.consecutiveFailures + 1,
        }));
      } finally {
        snapshot?.dispose();
        if (snapshotPath) {
          void cleanupSnapshot(snapshotPath);
        }
        if (generation === generationRef.current) inFlightRef.current = false;
        if (!cancelled && generation === generationRef.current && enabledRef.current) {
          // 采样周期按请求起点计算，避免把等待帧和推理耗时再次叠加。
          scheduleNext(Math.max(16, samplingRef.current.intervalMs - (Date.now() - startedAt)));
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
  }, [cameraReady, takeSample, enabled]);

  return state;
}
