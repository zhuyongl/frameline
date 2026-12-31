import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';

import type { LockedSubjectPoint } from '../camera/types';
import type { HorizonState } from '../camera/useHorizon';
import { routeLandscapeScene, subjectSignalFromLock } from '../vision/subjectRoute';
import { landscapeShotAdvice } from './landscapeAdvice';
import type { LandscapeTemplateId } from './landscape';
import {
  INITIAL_LANDSCAPE_FSM,
  stepLandscapeFsm,
  type LandscapeFsmOutput,
  type LandscapeFsmState,
} from './landscapeFsm';

export interface LandscapeGuidanceView extends LandscapeFsmOutput {
  rollDeg: number;
}

const HIDDEN_VIEW: LandscapeGuidanceView = {
  state: INITIAL_LANDSCAPE_FSM,
  snapshot: {
    state: 'IDLE',
    lockedTemplateId: null,
    step: null,
    compositionScore: null,
  },
  evalResult: null,
  haptic: false,
  guidesVisible: false,
  fading: false,
  alignedVisual: false,
  rollDeg: 0,
};

export function useLandscapeGuidance({
  active,
  horizon,
  lockedSubject,
  template,
  currentZoom,
  tooDark,
  trainedCompositionScore,
  hapticsEnabled = true,
  paused = false,
}: {
  active: boolean;
  horizon: HorizonState;
  lockedSubject: LockedSubjectPoint | null;
  template: LandscapeTemplateId;
  currentZoom: number;
  tooDark: boolean;
  trainedCompositionScore: number | null;
  hapticsEnabled?: boolean;
  paused?: boolean;
}): LandscapeGuidanceView & { shotAdvice: string | null } {
  const fsmRef = useRef<LandscapeFsmState>(INITIAL_LANDSCAPE_FSM);
  const [view, setView] = useState<LandscapeGuidanceView>(HIDDEN_VIEW);

  useEffect(() => {
    if (!active) {
      fsmRef.current = INITIAL_LANDSCAPE_FSM;
      setView(HIDDEN_VIEW);
      return;
    }

    const tick = () => {
      if (paused) {
        return;
      }
      const output = stepLandscapeFsm(fsmRef.current, {
        enabled: true,
        now: Date.now(),
        rollDeg: horizon.rollDeg,
        horizonReliable: horizon.reliable,
        shaking: horizon.shaking,
        scene: routeLandscapeScene('landscape', lockedSubject),
        template,
        subject: subjectSignalFromLock('landscape', lockedSubject),
        tooDark,
      });
      fsmRef.current = output.state;
      if (output.haptic && hapticsEnabled && !paused) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      setView({ ...output, rollDeg: horizon.rollDeg });
    };

    tick();
    const timer = setInterval(tick, 80);
    return () => clearInterval(timer);
  }, [
    active,
    hapticsEnabled,
    horizon.reliable,
    horizon.rollDeg,
    horizon.shaking,
    lockedSubject,
    paused,
    template,
    tooDark,
  ]);

  const scene = routeLandscapeScene('landscape', lockedSubject);
  const shotAdvice =
    active && view.evalResult?.aligned
      ? (landscapeShotAdvice(scene, currentZoom)?.message ?? null)
      : null;
  const compositionScore = active ? (trainedCompositionScore ?? view.snapshot.compositionScore) : null;

  return {
    ...view,
    snapshot: { ...view.snapshot, compositionScore },
    shotAdvice,
  };
}
