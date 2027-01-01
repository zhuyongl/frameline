import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';

import type { LockedSubjectPoint } from '../camera/types';
import type { HorizonFeed } from '../camera/useHorizon';
import { routeLandscapeScene, subjectSignalFromLock } from '../vision/subjectRoute';
import { landscapeShotAdvice } from './landscapeAdvice';
import type { LandscapeTemplateId } from './landscape';
import {
  INITIAL_LANDSCAPE_FSM,
  stepLandscapeFsm,
  type LandscapeFsmOutput,
  type LandscapeFsmState,
} from './landscapeFsm';

export type LandscapeGuidanceView = LandscapeFsmOutput;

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
};

function sameLandscapeView(prev: LandscapeGuidanceView, next: LandscapeGuidanceView): boolean {
  return (
    prev.state.phase === next.state.phase &&
    prev.guidesVisible === next.guidesVisible &&
    prev.fading === next.fading &&
    prev.alignedVisual === next.alignedVisual &&
    prev.evalResult?.aligned === next.evalResult?.aligned &&
    prev.evalResult?.scene === next.evalResult?.scene &&
    prev.evalResult?.template === next.evalResult?.template &&
    prev.evalResult?.step.id === next.evalResult?.step.id &&
    prev.evalResult?.step.message === next.evalResult?.step.message &&
    prev.evalResult?.step.direction === next.evalResult?.step.direction &&
    prev.snapshot.step?.id === next.snapshot.step?.id &&
    prev.snapshot.step?.message === next.snapshot.step?.message &&
    prev.snapshot.compositionScore === next.snapshot.compositionScore
  );
}

export function useLandscapeGuidance({
  active,
  horizonFeed,
  lockedSubject,
  template,
  currentZoom,
  tooDark,
  trainedCompositionScore,
  hapticsEnabled = true,
  paused = false,
}: {
  active: boolean;
  horizonFeed: HorizonFeed;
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
      const now = Date.now();
      const horizon = horizonFeed.get();
      const output = stepLandscapeFsm(fsmRef.current, {
        enabled: true,
        now,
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
      setView((current) => (sameLandscapeView(current, output) ? current : output));
    };

    tick();
    const timer = setInterval(tick, 80);
    return () => clearInterval(timer);
  }, [
    active,
    hapticsEnabled,
    horizonFeed,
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
