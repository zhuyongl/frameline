import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';

import type { CaptureMode } from '../types';
import type { LockedSubjectPoint } from '../camera/types';
import { useHorizon } from '../camera/useHorizon';
import { shouldRunMotionSensors } from '../vision/sampling';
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
  mode,
  lockedSubject,
  template,
  guidesEnabled,
  appActive,
  currentZoom,
  tooDark,
}: {
  mode: CaptureMode;
  lockedSubject: LockedSubjectPoint | null;
  template: LandscapeTemplateId;
  guidesEnabled: boolean;
  appActive: boolean;
  currentZoom: number;
  tooDark: boolean;
}): LandscapeGuidanceView & { shotAdvice: string | null } {
  const enabled = mode === 'landscape' && shouldRunMotionSensors({ guidesEnabled, appActive });
  const horizon = useHorizon(enabled);
  const fsmRef = useRef<LandscapeFsmState>(INITIAL_LANDSCAPE_FSM);
  const [view, setView] = useState<LandscapeGuidanceView>(HIDDEN_VIEW);

  useEffect(() => {
    if (!enabled) {
      fsmRef.current = INITIAL_LANDSCAPE_FSM;
      setView(HIDDEN_VIEW);
      return;
    }

    const output = stepLandscapeFsm(fsmRef.current, {
      enabled: true,
      now: Date.now(),
      rollDeg: horizon.rollDeg,
      horizonReliable: horizon.reliable,
      shaking: horizon.shaking,
      scene: routeLandscapeScene(mode, lockedSubject),
      template,
      subject: subjectSignalFromLock(mode, lockedSubject),
      tooDark,
    });
    fsmRef.current = output.state;
    if (output.haptic) {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
    setView({ ...output, rollDeg: horizon.rollDeg });
  }, [
    enabled,
    horizon.reliable,
    horizon.rollDeg,
    horizon.shaking,
    lockedSubject,
    mode,
    template,
    tooDark,
  ]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const timer = setInterval(() => {
      const output = stepLandscapeFsm(fsmRef.current, {
        enabled: true,
        now: Date.now(),
        rollDeg: horizon.rollDeg,
        horizonReliable: horizon.reliable,
        shaking: horizon.shaking,
        scene: routeLandscapeScene(mode, lockedSubject),
        template,
        subject: subjectSignalFromLock(mode, lockedSubject),
        tooDark,
      });
      fsmRef.current = output.state;
      if (output.haptic) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      setView({ ...output, rollDeg: horizon.rollDeg });
    }, 80);
    return () => clearInterval(timer);
  }, [
    enabled,
    horizon.reliable,
    horizon.rollDeg,
    horizon.shaking,
    lockedSubject,
    mode,
    template,
    tooDark,
  ]);

  const scene = routeLandscapeScene(mode, lockedSubject);
  const shotAdvice =
    enabled && view.evalResult?.aligned ? landscapeShotAdvice(scene, currentZoom)?.message ?? null : null;

  return { ...view, shotAdvice };
}
