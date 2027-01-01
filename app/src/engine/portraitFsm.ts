import type { GuidanceSnapshot, GuidanceState, PoseKeypoint, TemplateSpec } from '../types';
import { DARK_HINT } from '../vision/frameStats';
import {
  HORIZON_EXIT_DEG,
  evaluatePortraitStep1,
  evaluatePortraitStep2,
  isStep1ExitMisaligned,
  isStep2ExitMisaligned,
  type PersonObservation,
  type PoseArrow,
  type PortraitStep1Result,
  type PortraitStep2Result,
} from './portrait';

export type PortraitGuidePhase =
  | 'hidden'
  | 'idle'
  | 'step1'
  | 'step1_aligned'
  | 'step2'
  | 'pose_unavailable'
  | 'step2_aligned'
  | 'clean';

export interface PortraitFsmState {
  phase: PortraitGuidePhase;
  focus?: PoseArrow;
  pendingSince: number | null;
  alignedAt: number | null;
}

export interface PortraitFsmInput {
  enabled: boolean;
  now: number;
  shaking: boolean;
  rollDeg: number;
  horizonReliable: boolean;
  person: PersonObservation | null;
  keypoints: PoseKeypoint[] | null;
  template: TemplateSpec | null;
  currentZoom: number;
  pitchDeg?: number;
  tooDark?: boolean;
  headIntrusion?: boolean;
  /** 用户在 Step 2 主动点选“跳过姿势”，仅按构图落点引导并在构图达标后进入干净取景。 */
  skipPose?: boolean;
}

export interface PortraitFsmOutput {
  state: PortraitFsmState;
  snapshot: GuidanceSnapshot;
  step1: PortraitStep1Result | null;
  step2: PortraitStep2Result | null;
  haptic: boolean;
  guidesVisible: boolean;
  fading: boolean;
  alignedVisual: boolean;
  showSilhouette: boolean;
}

export const ALIGN_HOLD_MS = 500;
export const ALIGN_FLASH_MS = 650;
export const REALIGN_HOLD_MS = 600;
export const POSE_UNAVAILABLE_MS = 1200;

export const INITIAL_PORTRAIT_FSM: PortraitFsmState = {
  phase: 'hidden',
  pendingSince: null,
  alignedAt: null,
};

export function stepPortraitFsm(state: PortraitFsmState, input: PortraitFsmInput): PortraitFsmOutput {
  if (!input.enabled) {
    return hiddenOutput(INITIAL_PORTRAIT_FSM);
  }
  if (!input.template) {
    return idleOutput(input);
  }

  const step1 = evaluatePortraitStep1({
    rollDeg: input.rollDeg,
    horizonReliable: input.horizonReliable,
    shaking: input.shaking,
    person: input.person,
    template: input.template,
    currentZoom: input.currentZoom,
    pitchDeg: input.pitchDeg,
    tooDark: input.tooDark,
    headIntrusion: input.headIntrusion,
  });
  const step2 = evaluatePortraitStep2(input.keypoints, input.template, state.focus);

  const framingLost = isStep1ExitMisaligned(step1, input.shaking);
  const poseLost = isStep2ExitMisaligned(step2);
  let next: PortraitFsmState =
    state.phase === 'hidden' || state.phase === 'idle'
      ? { phase: 'step1' as const, pendingSince: step1.aligned ? input.now : null, alignedAt: null }
      : state;
  let haptic = false;

  if (input.tooDark && next.phase !== 'step1') {
    next = { phase: 'step1', pendingSince: null, alignedAt: null };
  }

  if (next.phase === 'step1') {
    if (step1.aligned) {
      const pendingSince = next.pendingSince ?? input.now;
      if (input.now - pendingSince >= ALIGN_HOLD_MS) {
        next = { phase: 'step1_aligned', pendingSince: null, alignedAt: input.now };
        haptic = true;
      } else {
        next = { ...next, pendingSince };
      }
    } else {
      next = { ...next, pendingSince: null };
    }
  } else if (input.shaking) {
    // 晃动期间不累积姿势达标、不可测或重新引导的等待时间。
    next = { ...next, pendingSince: null };
  } else if (next.phase === 'clean') {
    if (framingLost || (!input.skipPose && poseLost)) {
      const pendingSince = next.pendingSince ?? input.now;
      if (input.now - pendingSince >= REALIGN_HOLD_MS) {
        next = {
          phase: framingLost ? 'step1' : 'step2',
          pendingSince: null,
          alignedAt: null,
        };
      } else {
        next = { ...next, pendingSince };
      }
    } else {
      next = { ...next, pendingSince: null };
    }
  } else if (framingLost) {
    // 构图优先，姿势已对齐的淡出期间也要检查。
    next = { phase: 'step1', pendingSince: null, alignedAt: null };
  } else if (next.phase === 'step1_aligned') {
    if (next.alignedAt != null && input.now - next.alignedAt >= ALIGN_FLASH_MS) {
      if (step2.templateGroups === 0 || input.skipPose) {
        next = { phase: 'clean', pendingSince: null, alignedAt: next.alignedAt };
      } else {
        next = startPose(step2, input.now);
      }
    }
  } else if (next.phase === 'step2_aligned') {
    if (poseLost) {
      next = startPose(step2, input.now);
    } else if (next.alignedAt != null && input.now - next.alignedAt >= ALIGN_FLASH_MS) {
      next = { phase: 'clean', pendingSince: null, alignedAt: next.alignedAt };
    }
  } else if (input.skipPose) {
    next = { phase: 'clean', pendingSince: null, alignedAt: null };
  } else if (step2.comparedGroups === 0) {
    // 单独计时，短暂遮挡不能继承之前的姿势对齐时间。
    const since = next.phase === 'pose_unavailable' ? next.pendingSince ?? input.now : input.now;
    next = input.now - since >= POSE_UNAVAILABLE_MS
      ? { phase: 'clean', pendingSince: null, alignedAt: null }
      : { phase: 'pose_unavailable', pendingSince: since, alignedAt: null };
  } else if (step2.aligned) {
    const since = next.phase === 'step2' ? next.pendingSince ?? input.now : input.now;
    if (input.now - since >= ALIGN_HOLD_MS) {
      next = { phase: 'step2_aligned', pendingSince: null, alignedAt: input.now };
      haptic = true;
    } else {
      next = { phase: 'step2', pendingSince: since, alignedAt: null };
    }
  } else {
    next = startPose(step2, input.now);
  }

  const guidesVisible = next.phase !== 'clean';
  const fading = next.phase === 'step1_aligned' || next.phase === 'step2_aligned';
  const showSilhouette = next.phase === 'step2' || next.phase === 'step2_aligned';
  // 淡出期间可能落在 22°～32° 的滞回区间，此时黄圈已经隐藏，不能再下发移动口令。
  const hiddenAdjustment = next.phase === 'step2_aligned' && step2.arrows.length > 0;
  if (showSilhouette) {
    const focus = input.shaking || hiddenAdjustment ? undefined : step2.arrows[0] ?? step2.confirmed ?? undefined;
    next = { ...next, focus };
  }
  const guidanceState = toGuidanceState(next.phase);
  const framingOnly = (next.phase === 'pose_unavailable' && step2.comparedGroups === 0) ||
    (next.phase === 'step1_aligned' && step2.templateGroups === 0);
  const activeStep = input.shaking ? { ...step1.step, state: guidanceState } : framingOnly
    ? { ...step2.step, state: guidanceState }
    : showSilhouette ? step2.step : step1.step;

  return {
    state: next,
    step1,
    step2,
    haptic,
    guidesVisible,
    fading,
    alignedVisual:
      next.phase === 'step1_aligned' ||
      next.phase === 'step2_aligned' ||
      (next.phase === 'step1' && step1.aligned) ||
      (next.phase === 'step2' && step2.aligned),
    showSilhouette,
    snapshot: {
      state: guidanceState,
      lockedTemplateId: input.template.id,
      step: guidesVisible && !hiddenAdjustment ? activeStep : null,
      compositionScore: null,
    },
  };
}

function startPose(pose: PortraitStep2Result, now: number): PortraitFsmState {
  if (pose.comparedGroups === 0) {
    return { phase: 'pose_unavailable', pendingSince: now, alignedAt: null };
  }
  return { phase: 'step2', pendingSince: pose.aligned ? now : null, alignedAt: null };
}

function toGuidanceState(phase: PortraitGuidePhase): GuidanceState {
  if (phase === 'clean') {
    return 'CLEAN_CAPTURE';
  }
  if (phase === 'step2' || phase === 'step2_aligned' || phase === 'pose_unavailable') {
    return 'STEP2_POSE';
  }
  if (phase === 'hidden' || phase === 'idle') {
    return 'IDLE';
  }
  return 'STEP1_FRAMING';
}

function hiddenOutput(state: PortraitFsmState): PortraitFsmOutput {
  return {
    state,
    snapshot: {
      state: 'IDLE',
      lockedTemplateId: null,
      step: null,
      compositionScore: null,
    },
    step1: null,
    step2: null,
    haptic: false,
    guidesVisible: false,
    fading: false,
    alignedVisual: false,
    showSilhouette: false,
  };
}

function idleOutput(input: PortraitFsmInput): PortraitFsmOutput {
  const tilted =
    !input.tooDark &&
    !input.shaking &&
    input.horizonReliable &&
    Number.isFinite(input.rollDeg) &&
    Math.abs(input.rollDeg) > HORIZON_EXIT_DEG;

  if (tilted) {
    return {
      state: { phase: 'idle', pendingSince: null, alignedAt: null },
      snapshot: {
        state: 'IDLE',
        lockedTemplateId: null,
        step: {
          id: 'horizon',
          state: 'IDLE',
          message: input.rollDeg > 0 ? '向左旋转一点' : '向右旋转一点',
          direction: input.rollDeg > 0 ? 'rotate_ccw' : 'rotate_cw',
          satisfied: false,
        },
        compositionScore: null,
      },
      step1: null,
      step2: null,
      haptic: false,
      guidesVisible: true,
      fading: false,
      alignedVisual: false,
      showSilhouette: false,
    };
  }

  return {
    state: { phase: 'idle', pendingSince: null, alignedAt: null },
    snapshot: {
      state: 'IDLE',
      lockedTemplateId: null,
      step: {
        id: 'seek',
        state: 'IDLE',
        message: input.tooDark
          ? DARK_HINT
          : input.person
            ? '正在匹配参考姿势'
            : '请让对方站进取景框',
        direction: null,
        satisfied: false,
      },
      compositionScore: null,
    },
    step1: null,
    step2: null,
    haptic: false,
    guidesVisible: true,
    fading: false,
    alignedVisual: false,
    showSilhouette: false,
  };
}
