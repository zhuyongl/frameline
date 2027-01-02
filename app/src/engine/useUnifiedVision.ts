import { analysisTrace, type TraceSpan } from '../vision/analysisTrace';
import { useEffect, useRef, useState } from 'react';
import type { LiveSample } from '../vision/useLiveFrame';
import { nextTooDark } from '../vision/frameStats';
import type { FrameSchedulePlan } from '../vision/frameScheduler';

import type { HorizonFeed } from '../camera/useHorizon';
import type { LockedSubjectPoint } from '../camera/types';
import type { PoseKeypoint, ResolvedScene } from '../types';
import { resolveCompositionScorer } from '../vision/compositionScorer';
import { createSceneSlot, planFrameTasks } from '../vision/frameScheduler';
import {
  prepareRealtime, prepareScene, readPressure,
  releaseNativeVision,
  scoreCompositionNative,
} from '../vision/nativeVision';
import { selectPose, type PoseTrack, type TrackingStatus } from '../vision/poseSelect';
import {
  INITIAL_SAMPLING_STATE,
  adaptSamplingInterval,
  noteDroppedFrame,
  noteSkippedFrame,
  neededModels,
  nextSampleDelay,
  latencyP95,
  poseInterval,
  resetSamplingState,
  type SamplingState,
} from '../vision/sampling';
import { analyzeLiveFrame, liveStats } from '../vision/liveAnalysis';
import { freshPose, POSE_FRESH_MS } from './smartRoute';

import { INITIAL_LOAD, LOAD_LABELS, pressureStep, workload, moduleRetryAt, type Group, type Pressure } from '../vision/loadPolicy';

export interface VisionDiagnostics {
  poseLatencyMs: number;
  sceneLatencyMs: number;
  frameLatencyMs: number;
  load?: string;
  pressure?: Pressure;
  group?: Group;
  analysisP50Ms?: number;
  validPoseHz?: number;
  analysisP95Ms?: number;
  latencySamples?: number;
  sampleIntervalMs: number;
  droppedFrames: number;
  skippedFrames: number;
  processedFrames: number;
}

export interface UnifiedVisionState {
  ready: boolean;
  poseChecked: boolean;
  poseReady: boolean;
  poseTowerReady: boolean;
  sceneChecked: boolean;
  waitingTooLong: boolean;
  /** 正常空镜也有时间戳，检测失败则清空。 */
  validPoseAt: number | null;
  tracking: TrackingStatus;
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
  poseChecked: false,
  poseReady: false,
  poseTowerReady: false,
  sceneChecked: false,
  waitingTooLong: false,
  validPoseAt: null,
  tracking: 'auto',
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

function emptyCapabilities() {
  return {
    checked: false, poseChecked: false, sceneChecked: false,
    poseReady: false, sceneReady: false, compositionReady: false,
  };
}

/** 相机开始预览后才按需准备分析模块。不可中断的原生调用结束前不放开在途锁。 */
export function useUnifiedVision({
  enabled,
  revision, group, retry, profile, capturing, onProfileFallback,
  paused = false,
  takeSample, cancelSample,
  horizonFeed,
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
  revision: string; capturing: boolean; group: Group; retry: number; profile: import('../vision/nativeVision').PoseProfile;
  onProfileFallback: (profile: import('../vision/nativeVision').PoseProfile) => void;
  paused?: boolean;
  horizonFeed: HorizonFeed;
  takeSample: (brightnessOnly?: boolean) => Promise<LiveSample>;
  cancelSample: () => void;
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
  const sceneSlot = useRef(createSceneSlot()).current;
  const capabilities = useRef(emptyCapabilities());
  const enabledRef = useRef(enabled);
  const pausedRef = useRef(paused);
  const capturingRef = useRef(capturing);
  capturingRef.current = capturing;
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
  pausedRef.current = paused;
  wantPoseRef.current = wantPose;
  wantSceneRef.current = wantSceneEmbedding;
  sceneIntervalRef.current = sceneIntervalMs;
  wantScoreRef.current = wantCompositionScore;
  sceneRef.current = resolvedScene;
  tapRef.current = lockedSubject ?? null;
  fallbackScoreRef.current = fallbackScore;

  useEffect(() => {
    capabilities.current = emptyCapabilities();
    setState(IDLE_UNIFIED);
  }, [enabled, retry, group, profile]);

  // 诊断配置切换时保留上一个可用会话，候选模型通过试跑后由原生层交换。
  useEffect(() => {
    if (enabled) return () => { void releaseNativeVision(); };
  }, [enabled, retry, group]);

  // 即便下一次原生调用卡住，也不让旧关键点留在画面上。
  useEffect(() => {
    const stamp = state.validPoseAt;
    if (stamp == null) return;
    const timer = setTimeout(() => {
      setState(current => current.validPoseAt === stamp
        ? { ...current, validPoseAt: null, poses: [], keypoints: null, headIntrusion: false,
            tracking: current.tracking === 'locked' ? 'missing' : current.tracking }
        : current);
    }, Math.max(0, stamp + POSE_FRESH_MS - Date.now()));
    return () => clearTimeout(timer);
  }, [state.validPoseAt]);

  // 新会话没有有效新帧时退出等待文案。超时不解锁仍在执行的原生调用。
  const waiting = group >= 'E' && enabled && cameraReady && !paused && wantPose && state.validPoseAt == null;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setState(current => current.validPoseAt == null ? { ...current, waitingTooLong: true } : current);
    }, 3000);
    return () => clearTimeout(timer);
  }, [waiting, revision, retry, group, profile]);

  useEffect(() => {
    samplingRef.current = resetSamplingState();
    tooDarkRef.current = false;
    embeddingRef.current = null;
    lastBrightnessAtRef.current = 0;
    lastPoseAtRef.current = 0;
    lastSceneAtRef.current = 0;
    lastScoreAtRef.current = 0;
    tapKeyRef.current = null;
    trackRef.current = null;
    setState(current => ({
      ...current, tracking: 'auto', validPoseAt: null, poses: [], keypoints: null, sampleHz: 0, waitingTooLong: false,
      sceneEmbedding: null, lastSceneAt: 0, lastSampleAt: 0, trainedCompositionScore: null,
      tooDark: false, headIntrusion: false, diagnostics: paused ? current.diagnostics : IDLE_DIAGNOSTICS,
      // 打开设置时暂停采样，仍需展示暂停前的降级原因。
      consecutiveFailures: enabled && paused ? current.consecutiveFailures : 0,
    }));
    if (!enabled || !cameraReady || paused) return;
    let cancelled = false;
    let failures = 0;
    let sceneFailures = 0;
    let poseRetry = 0, sceneRetry = 0, nextPressure = 0;
    let frameFailures = 0;
    let sceneLatency = 0;
    let load = INITIAL_LOAD;
    let pressure: Pressure = 'unknown';
    const windowCosts: number[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    let windowStart = performance.now();
    let windowCount = 0;
    let sampleHz = 0;
    let validCount = 0;
    let validPoseHz = 0;
    const latencies: number[] = [];
    const activeInterval = () => Math.max(workload(group, load.tier).minInterval,
      (group === 'C' || group === 'D' || (wantPoseRef.current && capabilities.current.poseReady && Date.now() >= poseRetry))
      ? poseInterval(samplingRef.current.intervalMs, sceneRef.current, !!trackRef.current, horizonFeed.get())
      : 900);
    const stale = () => cancelled || !enabledRef.current || pausedRef.current;

    const sceneFailed = () => {
      sceneRetry = moduleRetryAt(++sceneFailures, Date.now());
      embeddingRef.current = null;
      const sceneReady = capabilities.current.sceneReady && sceneFailures < 3;
      setState(current => ({ ...current, sceneEmbedding: null, sceneReady, trainedCompositionScore: null }));
    };

    function launchScene(plan: FrameSchedulePlan, image: Exclude<LiveSample, {meanLuma: number}>,
      startedAt: number, sampleStart: number, edge: number, span: TraceSpan) {
      return sceneSlot.start(async valid => {
        const obsolete = () => !valid() || stale() || capturingRef.current || load.tier !== 0 ||
          !(plan.runScene && wantSceneRef.current || plan.runCompositionScore && wantScoreRef.current);
        try {
          const result = await analyzeLiveFrame(image, plan, obsolete, edge, span?.preprocessed);
          if (obsolete()) return;
          sceneLatency = Math.round(result.sceneMs);
          const elapsed = performance.now() - sampleStart;
          windowCosts.push(elapsed);
          if (!result.embedding || !freshPose(true, startedAt, Date.now())) {
            span?.finish(result.embedding ? 'expired' : 'analysisError', sceneLatency);
            sceneFailed();
            return;
          }
          let score: number | null = null;
          if (plan.runCompositionScore && wantScoreRef.current) {
            const scorer = resolveCompositionScorer({
              trainedReady: true, native: { scoreComposition: scoreCompositionNative },
              fallbackScore: () => fallbackScoreRef.current?.() ?? null,
            });
            score = (await scorer.score({
              frame: result.embedding, width: 1, height: 1, sceneEmbedding: result.embedding,
            })).score;
          }
          if (obsolete() || !freshPose(true, startedAt, Date.now())) return;
          span?.finish('ok', sceneLatency);
          sceneFailures = sceneRetry = 0;
          const embedding = plan.runScene && wantSceneRef.current ? result.embedding : null;
          embeddingRef.current = embedding;
          setState(current => ({ ...current, sceneReady: true, sceneEmbedding: embedding,
            lastSceneAt: embedding ? startedAt : current.lastSceneAt, trainedCompositionScore: score,
            diagnostics: { ...current.diagnostics, sceneLatencyMs: sceneLatency } }));
        } catch {
          if (!obsolete()) {
            span?.finish('analysisError');
            sceneFailed();
          }
        } finally {
          span?.finish(obsolete() ? 'cancelled' : 'expired');
          try { image.dispose(); } catch { /* 已归还的帧不再复用 */ }
        }
      });
    }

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

    const trace = (task: Parameters<typeof analysisTrace.begin>[0]) => analysisTrace.begin(task, group, load.tier, pressure, profile);
    const runTick = async () => {
      if (stale()) return;
      if (capturingRef.current) { scheduleNext(150); return; }
      if (inFlightRef.current) {
        trace('scheduler')?.finish('busy');
        samplingRef.current = noteDroppedFrame(samplingRef.current);
        scheduleNext(samplingRef.current.intervalMs);
        return;
      }

      const caps = capabilities.current;
      const start = performance.now();
      let snapshot: LiveSample | null = null;
      let stage = 'prepare';
      let span: TraceSpan;
      let dispatchedScene = false;
      inFlightRef.current = true;
      try {
        // 先拿到第一轮姿态观测，再为自动推荐加载场景模型。
        if (Date.now() >= nextPressure || load.tier === 3) {
          pressure = await readPressure();
          if (stale()) return;
          load = pressureStep(load, pressure);
          nextPressure = Date.now() + 2000;
        }
        const work = workload(group, load.tier);
        if (!work.scene) sceneSlot.invalidate();
        if (!work.frames) {
          if (load.tier === 3) trace('scheduler')?.finish('pressure');
          embeddingRef.current = null;
          if (pressure === 'memory' && caps.checked) {
            capabilities.current = emptyCapabilities();
            await releaseNativeVision();
            if (stale()) return;
          }
          const diagnostics = { ...IDLE_DIAGNOSTICS, group, pressure, load: LOAD_LABELS[load.tier],
            sampleIntervalMs: work.minInterval };
          const released = !capabilities.current.checked;
          setState(current => ({ ...current, ...(released ? IDLE_UNIFIED : {}), diagnostics, sampleHz: 0, validPoseAt: null,
            keypoints: null, poses: [], sceneReady: false, sceneEmbedding: null, trainedCompositionScore: null }));
          return;
        }
        if (!work.scene) embeddingRef.current = null;
        const canPose = work.pose && wantPoseRef.current && Date.now() >= poseRetry;
        const canScene = work.scene && Date.now() >= sceneRetry;
        const recommend = !capturingRef.current && canScene && wantSceneRef.current &&
          (freshPose(true, lastPoseAtRef.current, Date.now()) && !failures || !caps.poseReady && caps.poseChecked);
        const need = neededModels(caps, canPose, recommend, canScene && wantScoreRef.current);
        if (need.scene && !need.pose && !sceneSlot.busy) {
          sceneSlot.start(async valid => {
            const loading = trace('prepareScene');
            try {
              const ready = await prepareScene();
              if (stale() || !valid()) return;
              loading?.finish(ready ? 'ok' : 'unavailable');
              caps.sceneReady = ready;
              if (!ready) sceneRetry = moduleRetryAt(++sceneFailures, Date.now());
              caps.sceneChecked = ready || sceneFailures >= 6;
              const sceneChecked = caps.sceneChecked;
              setState(current => ({ ...current, sceneChecked, sceneReady: ready }));
            } catch {
              if (!stale() && valid()) {
                loading?.finish('unavailable');
                sceneFailed();
                caps.sceneChecked = sceneFailures >= 6;
                if (caps.sceneChecked) setState(current => ({ ...current, sceneChecked: true }));
              }
            } finally {
              loading?.finish('cancelled');
            }
          });
        }
        if (need.prepare && work.pose && (need.pose || !caps.checked && canScene && wantScoreRef.current)) {
          span = trace('preparePose');
          const prepared = await prepareRealtime(need.pose, false, profile);
          if (stale()) return;
          if (prepared.retainedProfile && prepared.retainedProfile !== profile) {
            span?.finish('unavailable');
            onProfileFallback(prepared.retainedProfile);
            return;
          }
          span?.finish(prepared.poseReady ? 'ok' : 'unavailable');
          caps.checked = true;
          caps.poseChecked ||= need.pose;
          caps.sceneChecked ||= prepared.sceneReady;
          caps.poseReady = prepared.poseReady;
          caps.sceneReady ||= prepared.sceneReady;
          caps.compositionReady = prepared.compositionReady;
          const { poseChecked, sceneChecked } = caps;
          setState(current => ({
            ...current, ready: true, poseChecked, sceneChecked,
            poseReady: prepared.poseReady, sceneReady: caps.sceneReady,
            poseTowerReady: prepared.poseTowerReady,
            statusText: prepared.poseReady ? null : prepared.message,
          }));
        }

        const now = Date.now();
        const plan = planFrameTasks({
          enabled: true, inFlight: false, nowMs: now,
          wantBrightness: work.brightness || group === 'C',
          wantPose: canPose && caps.poseReady,
          wantScene: !sceneSlot.busy && recommend && caps.sceneReady,
          wantCompositionScore: !sceneSlot.busy && canScene && wantScoreRef.current && caps.sceneReady && caps.compositionReady,
          lastBrightnessAtMs: lastBrightnessAtRef.current,
          lastPoseAtMs: lastPoseAtRef.current,
          lastSceneAtMs: lastSceneAtRef.current,
          lastScoreAtMs: lastScoreAtRef.current,
          brightnessIntervalMs: group <= 'D' ? 0 : 900,
          // 姿态已由单次定时器限频，避免时钟取整导致整轮跳过。
          poseIntervalMs: 0,
          sceneIntervalMs: Math.max(2000, sceneIntervalRef.current),
          scoreIntervalMs: 2000,
        });
        if (!plan) return;

        if (capturingRef.current) return;
        stage = 'frame';
        span = trace(plan.runPose ? 'pose' : plan.runScene || plan.runCompositionScore ? 'scene'
          : work.brightness ? 'brightness' : 'frame');
        const startedAt = Date.now();
        const sampleStart = performance.now();
        snapshot = await takeSample(work.brightness && !plan.runPose && !plan.runScene && !plan.runCompositionScore);
        if (stale() || capturingRef.current) return;
        span?.frame();
        stage = 'analysis';
        if ((plan.runScene || plan.runCompositionScore) && !('meanLuma' in snapshot)) {
          dispatchedScene = launchScene(plan, snapshot, startedAt, sampleStart, work.edge, span);
          if (dispatchedScene) {
            snapshot = null; // 所有权已转交场景任务
            lastSceneAtRef.current = startedAt;
            if (plan.runCompositionScore) lastScoreAtRef.current = startedAt;
            frameFailures = 0;
          }
          return;
        }
        const result = work.brightness && !('meanLuma' in snapshot) ? await analyzeLiveFrame(snapshot, plan, stale, work.edge, span?.preprocessed)
          : { pose: null, embedding: null, poseMs: 0, sceneMs: 0, frame: null };
        if (stale()) return;
        frameFailures = 0;
        lastBrightnessAtRef.current = startedAt;
        const pose = result.pose;
        const poseOk = freshPose(pose?.ok === true, startedAt, Date.now());
        const poses = poseOk && pose ? pose.poses : [];
        let selectedKeypoints: PoseKeypoint[] | null = null;
        let tracking: TrackingStatus = 'auto';
        if (plan.runPose) {
          lastPoseAtRef.current = startedAt;
          const tap = tapRef.current?.mode === 'portrait' ? tapRef.current : null;
          const tapKey = tap ? `${tap.selection}/${tap.x.toFixed(3)},${tap.y.toFixed(3)}` : null;
          const selected = selectPose({
            poses, tap, now: startedAt, previous: trackRef.current, tapChanged: tapKey !== tapKeyRef.current,
          });
          tapKeyRef.current = tapKey;
          trackRef.current = selected.track;
          selectedKeypoints = selected.keypoints;
          tracking = selected.status;
        }

        const stats = 'meanLuma' in snapshot
          ? { tooDark: nextTooDark(tooDarkRef.current, snapshot.meanLuma), headIntrusion: false }
          : liveStats(result.frame, selectedKeypoints, tooDarkRef.current);
        if (stats) tooDarkRef.current = stats.tooDark;
        const end = performance.now();
        const elapsed = end - sampleStart;
        samplingRef.current = adaptSamplingInterval(samplingRef.current, elapsed);
        if (plan.runPose) failures = poseOk ? 0 : failures + 1;
        else if (!wantPoseRef.current) failures = 0;
        if (plan.runPose) poseRetry = moduleRetryAt(failures, Date.now());
        windowCosts.push(elapsed);
        latencies.push(Math.round(elapsed));
        if (latencies.length > 60) latencies.shift();
        if (poseOk) validCount++;
        windowCount++;
        if (end - windowStart >= 2000) {
          sampleHz = 1000 * windowCount / (end - windowStart);
          validPoseHz = 1000 * validCount / (end - windowStart);
          load = pressureStep(load, pressure, latencyP95(windowCosts));
          windowCosts.length = 0;
          validCount = 0;
          windowStart = end;
          windowCount = 0;
        }
        const diagnostics = diagnosticsFrom(samplingRef.current,
          Math.round(result.poseMs), sceneLatency, Math.round(elapsed));
        diagnostics.sampleIntervalMs = activeInterval();
        diagnostics.validPoseHz = validPoseHz;
        diagnostics.analysisP95Ms = latencyP95(latencies);
        diagnostics.analysisP50Ms = [...latencies].sort((a,b) => a-b)[Math.floor((latencies.length - 1) / 2)];
        diagnostics.group = group;
        diagnostics.load = LOAD_LABELS[load.tier];
        diagnostics.pressure = pressure;
        diagnostics.latencySamples = latencies.length;
        const embedding = canScene && wantSceneRef.current ? embeddingRef.current : null;
        span?.finish(!plan.runPose || poseOk ? 'ok' : pose?.ok ? 'expired' : 'analysisError',
          plan.runPose ? result.poseMs : undefined);
        const measuredHz = sampleHz;
        const consecutiveFailures = failures;
        const sceneReady = canScene && caps.sceneReady && sceneFailures < 3;
        setState(current => ({
          ...current, diagnostics, consecutiveFailures, sceneReady,
          waitingTooLong: poseOk ? false : current.waitingTooLong,
          validPoseAt: plan.runPose ? (poseOk ? startedAt : null) : current.validPoseAt,
          keypoints: plan.runPose ? selectedKeypoints : current.keypoints,
          tracking: plan.runPose ? tracking : current.tracking,
          poses: plan.runPose ? poses : current.poses,
          sceneEmbedding: embedding,
          trainedCompositionScore: sceneReady ? current.trainedCompositionScore : null,
          tooDark: stats?.tooDark ?? current.tooDark,
          headIntrusion: stats?.headIntrusion ?? false,
          statusText: plan.runPose ? (pose?.message || null) : current.statusText,
          lastSampleAt: startedAt,
          sampleHz: measuredHz,
        }));
      } catch (error) {
        if (stale()) return;
        span?.finish(stage === 'frame' ? 'frameError' : 'analysisError');
        frameFailures++;
        failures++;
        if (failures <= 3) console.warn('[FrameLineVision]', stage, failures,
          error instanceof Error ? error.name : 'unknown');
        samplingRef.current = noteSkippedFrame(samplingRef.current);
        const diagnostics = diagnosticsFrom(samplingRef.current, 0, 0, Math.round(performance.now() - start));
        const consecutiveFailures = failures;
        setState(current => ({
          ...current, validPoseAt: null, poses: [], keypoints: null, diagnostics,
          sampleHz: 0, consecutiveFailures,
        }));
      } finally {
        if (!dispatchedScene) span?.finish('cancelled');
        try { snapshot?.dispose(); } catch { /* 释放异常也必须解锁调度器 */ }
        inFlightRef.current = false;
        if (!stale()) {
          if (frameFailures < 6) scheduleNext(dispatchedScene ? 80 : nextSampleDelay(activeInterval(), performance.now() - start,
            frameFailures || (poseRetry ? 0 : failures)));
        }
      }
    };

    scheduleNext(350);
    return () => {
      cancelled = true;
      sceneSlot.invalidate();
      cancelSample();
      if (timer) clearTimeout(timer);
    };
  }, [cameraReady, takeSample, cancelSample, sceneSlot, enabled, paused, revision, horizonFeed, group, retry, profile, onProfileFallback]);

  return state;
}
