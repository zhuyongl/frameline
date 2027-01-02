export interface FrameSchedulePlan {
  runBrightness: boolean;
  runPose: boolean;
  runScene: boolean;
  runCompositionScore: boolean;
}

export interface FrameScheduleInput {
  enabled: boolean;
  inFlight: boolean;
  nowMs: number;
  wantBrightness: boolean;
  wantPose: boolean;
  wantScene: boolean;
  wantCompositionScore: boolean;
  lastBrightnessAtMs: number;
  lastPoseAtMs: number;
  lastSceneAtMs: number;
  lastScoreAtMs: number;
  brightnessIntervalMs?: number;
  poseIntervalMs?: number;
  sceneIntervalMs?: number;
  scoreIntervalMs?: number;
}

/**
 * 每轮只请求一帧。亮度可复用同一帧，姿态和场景编码分帧。
 * 场景推理即使慢于其调度周期，也必须给下一次姿态观测留出机会。
 */
export function planFrameTasks(input: FrameScheduleInput): FrameSchedulePlan | null {
  if (!input.enabled || input.inFlight) {
    return null;
  }

  const brightnessInterval = input.brightnessIntervalMs ?? 280;
  const poseInterval = input.poseIntervalMs ?? 280;
  const sceneInterval = input.sceneIntervalMs ?? 1800;
  const scoreInterval = input.scoreIntervalMs ?? 1600;

  const runBrightness =
    input.wantBrightness &&
    (input.lastBrightnessAtMs <= 0 || input.nowMs - input.lastBrightnessAtMs >= brightnessInterval);
  const runPose =
    input.wantPose && (input.lastPoseAtMs <= 0 || input.nowMs - input.lastPoseAtMs >= poseInterval);
  const runScene =
    input.wantScene && (input.lastSceneAtMs <= 0 || input.nowMs - input.lastSceneAtMs >= sceneInterval);
  const runCompositionScore =
    input.wantCompositionScore &&
    (input.lastScoreAtMs <= 0 || input.nowMs - input.lastScoreAtMs >= scoreInterval);

  if (!runBrightness && !runPose && !runScene && !runCompositionScore) {
    return null;
  }

  const sceneDue = runScene || runCompositionScore;
  const poseFirst = runPose && (!sceneDue ||
    input.lastPoseAtMs <= Math.max(input.lastSceneAtMs, input.lastScoreAtMs));
  return {
    runBrightness,
    runPose: poseFirst,
    runScene: !poseFirst && runScene,
    runCompositionScore: !poseFirst && runCompositionScore,
  };
}

/** 场景任务单独占一个槽。取消只废弃结果，不提前复用仍在推理的模型。 */
export function createSceneSlot() {
  let active = false;
  let revision = 0;
  return {
    get busy() { return active; },
    invalidate() { revision++; },
    start(task: (valid: () => boolean) => Promise<void>) {
      if (active) return false;
      active = true;
      const stamp = revision;
      void task(() => revision === stamp).finally(() => { active = false; });
      return true;
    },
  };
}
