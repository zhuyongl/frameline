import type { GuidanceSnapshot, GuidanceState, PoseKeypoint, TemplateSpec } from '../types';
import { DARK_HINT } from '../vision/frameStats';
import {
  evaluatePortraitStep1,
  evaluatePortraitStep2,
  isStep1ExitMisaligned,
  type PersonObservation,
  type PortraitStep1Result,
  type PortraitStep2Result,
} from './portrait';

export type PortraitGuidePhase =
  | 'hidden'
  | 'idle'
  | 'step1'
  | 'step1_aligned'
  | 'step2'
  | 'step2_aligned'
  | 'clean';

export interface PortraitFsmState {
  phase: PortraitGuidePhase;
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
  const step2 = evaluatePortraitStep2(input.keypoints, input.template);

  let next =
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
  } else if (next.phase === 'step1_aligned') {
    if (isStep1ExitMisaligned(step1, input.shaking)) {
      next = { phase: 'step1', pendingSince: null, alignedAt: null };
    } else if (next.alignedAt != null && input.now - next.alignedAt >= ALIGN_FLASH_MS) {
      next = {
        phase: 'step2',
        pendingSince: step2.aligned ? input.now : null,
        alignedAt: next.alignedAt,
      };
    }
  } else if (next.phase === 'step2') {
    if (isStep1ExitMisaligned(step1, input.shaking) && step1.error >= 0.14) {
      next = { phase: 'step1', pendingSince: null, alignedAt: null };
    } else if (step2.aligned) {
      const pendingSince = next.pendingSince ?? input.now;
      if (input.now - pendingSince >= ALIGN_HOLD_MS) {
        next = { phase: 'step2_aligned', pendingSince: null, alignedAt: input.now };
        haptic = true;
      } else {
        next = { ...next, pendingSince };
      }
    } else {
      next = { ...next, pendingSince: null };
    }
  } else if (next.phase === 'step2_aligned') {
    if (!step2.aligned && step2.error >= 0.14) {
      next = { phase: 'step2', pendingSince: null, alignedAt: null };
    } else if (next.alignedAt != null && input.now - next.alignedAt >= ALIGN_FLASH_MS) {
      next = { phase: 'clean', pendingSince: null, alignedAt: next.alignedAt };
    }
  } else if (next.phase === 'clean') {
    const framingLost = isStep1ExitMisaligned(step1, input.shaking);
    const poseLost = !step2.aligned && step2.error >= 0.14;
    if (framingLost || poseLost) {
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
  }

  const guidesVisible =
    next.phase === 'step1' ||
    next.phase === 'step1_aligned' ||
    next.phase === 'step2' ||
    next.phase === 'step2_aligned';
  const fading = next.phase === 'step1_aligned' || next.phase === 'step2_aligned';
  const showSilhouette = next.phase === 'step2' || next.phase === 'step2_aligned';
  const guidanceState = toGuidanceState(next.phase);
  const activeStep =
    next.phase === 'step2' || next.phase === 'step2_aligned'
      ? step2.step
      : next.phase === 'clean'
        ? null
        : step1.step;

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
      step: guidesVisible ? activeStep : null,
      compositionScore: null,
    },
  };
}

function toGuidanceState(phase: PortraitGuidePhase): GuidanceState {
  if (phase === 'clean') {
    return 'CLEAN_CAPTURE';
  }
  if (phase === 'step2' || phase === 'step2_aligned') {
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
