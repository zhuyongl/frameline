import type { CaptureMode } from '../types';

/** 人像抽帧基准间隔，约 3.5 FPS。 */
export const BASE_SAMPLE_MS = 280;
export const MIN_SAMPLE_MS = 240;
export const MAX_SAMPLE_MS = 960;
/** 单帧耗时超过该值时拉长采样间隔，给预览和散热留余量。 */
export const HIGH_LATENCY_MS = 160;
/** 连续多帧都低于该值后，才逐步恢复基准间隔。 */
export const LOW_LATENCY_MS = 80;
export const LATENCY_WIDEN_STEP_MS = 80;
export const LATENCY_RECOVER_STEP_MS = 40;
export const RECOVER_STREAK = 4;
export const LATENCY_EMA_ALPHA = 0.3;

export interface SamplingState {
  intervalMs: number;
  latencyEmaMs: number;
  recoverStreak: number;
  droppedFrames: number;
  skippedFrames: number;
  processedFrames: number;
}

export const INITIAL_SAMPLING_STATE: SamplingState = {
  intervalMs: BASE_SAMPLE_MS,
  latencyEmaMs: 0,
  recoverStreak: 0,
  droppedFrames: 0,
  skippedFrames: 0,
  processedFrames: 0,
};

export interface PortraitVisionGate {
  mode: CaptureMode;
  guidesEnabled: boolean;
  appActive: boolean;
}

/** 人像姿态 / 场景推理只在前台、辅助开启且处于人像模式时运行。 */
export function shouldRunPortraitVision(gate: PortraitVisionGate): boolean {
  return gate.mode === 'portrait' && gate.guidesEnabled && gate.appActive;
}

/** 水平仪传感器在辅助隐藏或切后台时立即停掉。风景模式仍需要水平校正。 */
export function shouldRunMotionSensors(gate: {
  guidesEnabled: boolean;
  appActive: boolean;
}): boolean {
  return gate.guidesEnabled && gate.appActive;
}

export function resetSamplingState(): SamplingState {
  return { ...INITIAL_SAMPLING_STATE };
}

export function noteDroppedFrame(state: SamplingState): SamplingState {
  return { ...state, droppedFrames: state.droppedFrames + 1 };
}

export function noteSkippedFrame(state: SamplingState): SamplingState {
  return { ...state, skippedFrames: state.skippedFrames + 1 };
}

/**
 * 根据最近一帧耗时调整采样间隔。
 * 延迟升高或单帧已经超过当前间隔时拉长；延迟回落后再缓慢恢复。
 */
export function adaptSamplingInterval(state: SamplingState, latencyMs: number): SamplingState {
  const safeLatency = Number.isFinite(latencyMs) ? Math.max(0, latencyMs) : HIGH_LATENCY_MS;
  const latencyEmaMs =
    state.latencyEmaMs <= 0
      ? safeLatency
      : state.latencyEmaMs * (1 - LATENCY_EMA_ALPHA) + safeLatency * LATENCY_EMA_ALPHA;

  let intervalMs = state.intervalMs;
  let recoverStreak = 0;
  const overloaded = latencyEmaMs >= HIGH_LATENCY_MS || safeLatency >= state.intervalMs;

  if (overloaded) {
    intervalMs = Math.min(MAX_SAMPLE_MS, intervalMs + LATENCY_WIDEN_STEP_MS);
  } else if (latencyEmaMs <= LOW_LATENCY_MS && intervalMs > BASE_SAMPLE_MS) {
    recoverStreak = state.recoverStreak + 1;
    if (recoverStreak >= RECOVER_STREAK) {
      intervalMs = Math.max(BASE_SAMPLE_MS, intervalMs - LATENCY_RECOVER_STEP_MS);
      recoverStreak = 0;
    }
  }

  return {
    ...state,
    intervalMs,
    latencyEmaMs,
    recoverStreak,
    processedFrames: state.processedFrames + 1,
  };
}
