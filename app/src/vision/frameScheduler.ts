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
 * 统一快照帧调度器决策：每次最多只有一帧在途；
 * 按各分析器各自到期时间决定本帧消费哪些模块，避免多路并发 takeSnapshot 竞争。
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

  return {
    runBrightness,
    runPose,
    runScene,
    runCompositionScore,
  };
}
