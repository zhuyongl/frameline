import type { GuidanceSnapshot, GuidanceState } from '../types';
import {
  combinedError,
  evaluateLandscape,
  isEnterAligned,
  isExitMisaligned,
  type LandscapeEvalInput,
  type LandscapeEvalResult,
} from './landscape';

export type LandscapeGuidePhase = 'hidden' | 'guiding' | 'aligned' | 'clean';

export interface LandscapeFsmState {
  phase: LandscapeGuidePhase;
  pendingSince: number | null;
  alignedAt: number | null;
}

export interface LandscapeFsmInput extends LandscapeEvalInput {
  enabled: boolean;
  now: number;
}

export interface LandscapeFsmOutput {
  state: LandscapeFsmState;
  snapshot: GuidanceSnapshot;
  evalResult: LandscapeEvalResult | null;
  haptic: boolean;
  guidesVisible: boolean;
  fading: boolean;
  alignedVisual: boolean;
}

export const ALIGN_HOLD_MS = 500;
export const ALIGN_FLASH_MS = 650;
export const REALIGN_HOLD_MS = 600;

export const INITIAL_LANDSCAPE_FSM: LandscapeFsmState = {
  phase: 'hidden',
  pendingSince: null,
  alignedAt: null,
};

export function stepLandscapeFsm(
  state: LandscapeFsmState,
  input: LandscapeFsmInput,
): LandscapeFsmOutput {
  if (!input.enabled) {
    return hiddenOutput(INITIAL_LANDSCAPE_FSM);
  }

  const evalResult = evaluateLandscape(input);
  let next = state.phase === 'hidden' ? { ...INITIAL_LANDSCAPE_FSM, phase: 'guiding' as const } : state;
  let haptic = false;

  if (next.phase === 'guiding') {
    if (isEnterAligned(evalResult)) {
      const pendingSince = next.pendingSince ?? input.now;
      if (input.now - pendingSince >= ALIGN_HOLD_MS) {
        next = { phase: 'aligned', pendingSince: null, alignedAt: input.now };
        haptic = true;
      } else {
        next = { ...next, pendingSince };
      }
    } else {
      next = { ...next, pendingSince: null };
    }
  } else if (next.phase === 'aligned') {
    if (isExitMisaligned(evalResult, input.shaking)) {
      next = { phase: 'guiding', pendingSince: null, alignedAt: null };
    } else if (next.alignedAt != null && input.now - next.alignedAt >= ALIGN_FLASH_MS) {
      next = { phase: 'clean', pendingSince: null, alignedAt: next.alignedAt };
    }
  } else if (next.phase === 'clean') {
    if (isExitMisaligned(evalResult, input.shaking)) {
      const pendingSince = next.pendingSince ?? input.now;
      const holdMs = evalResult.step.id === 'dark' ? 0 : REALIGN_HOLD_MS;
      if (input.now - pendingSince >= holdMs) {
        next = { phase: 'guiding', pendingSince: null, alignedAt: null };
      } else {
        next = { ...next, pendingSince };
      }
    } else {
      next = { ...next, pendingSince: null };
    }
  }

  const guidesVisible = next.phase === 'guiding' || next.phase === 'aligned';
  const fading = next.phase === 'aligned';
  const guidanceState: GuidanceState =
    next.phase === 'clean' ? 'CLEAN_CAPTURE' : next.phase === 'hidden' ? 'IDLE' : 'STEP1_FRAMING';

  return {
    state: next,
    evalResult,
    haptic,
    guidesVisible,
    fading,
    alignedVisual: next.phase === 'aligned' || (next.phase === 'guiding' && evalResult.aligned),
    snapshot: {
      state: guidanceState,
      lockedTemplateId: evalResult.scene === 'subject' ? evalResult.template : 'wide-thirds',
      step: guidesVisible && evalResult.step.message ? evalResult.step : null,
      compositionScore: input.horizonReliable && Number.isFinite(input.rollDeg)
        ? scoreFromError(combinedError(evalResult)) : null,
    },
  };
}

function hiddenOutput(state: LandscapeFsmState): LandscapeFsmOutput {
  return {
    state,
    evalResult: null,
    snapshot: {
      state: 'IDLE',
      lockedTemplateId: null,
      step: null,
      compositionScore: null,
    },
    haptic: false,
    guidesVisible: false,
    fading: false,
    alignedVisual: false,
  };
}

function scoreFromError(error: number): number {
  return Math.max(0, Math.min(1, 1 - error));
}
