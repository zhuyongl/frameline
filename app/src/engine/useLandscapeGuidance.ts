import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CameraRef } from 'react-native-vision-camera';

import type { CaptureMode } from '../types';
import type { LockedSubjectPoint } from '../camera/types';
import { useHorizon } from '../camera/useHorizon';
import { shouldRunMotionSensors } from '../vision/sampling';
import { routeLandscapeScene, subjectSignalFromLock } from '../vision/subjectRoute';
import { resolveCompositionScorer } from '../vision/compositionScorer';
import {
  cleanupSnapshot,
  encodeSceneFromImage,
  loadTrainedModelStatus,
  scoreCompositionNative,
} from '../vision/nativeVision';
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
  cameraRef,
  cameraReady,
}: {
  mode: CaptureMode;
  lockedSubject: LockedSubjectPoint | null;
  template: LandscapeTemplateId;
  guidesEnabled: boolean;
  appActive: boolean;
  currentZoom: number;
  tooDark: boolean;
  cameraRef?: RefObject<CameraRef | null>;
  cameraReady?: boolean;
}): LandscapeGuidanceView & { shotAdvice: string | null } {
  const enabled = mode === 'landscape' && shouldRunMotionSensors({ guidesEnabled, appActive });
  const horizon = useHorizon(enabled);
  const fsmRef = useRef<LandscapeFsmState>(INITIAL_LANDSCAPE_FSM);
  const [view, setView] = useState<LandscapeGuidanceView>(HIDDEN_VIEW);
  const [trainedScore, setTrainedScore] = useState<number | null>(null);
  const ruleScoreRef = useRef<number | null>(null);
  ruleScoreRef.current = view.snapshot.compositionScore;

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

  useEffect(() => {
    if (!enabled || !cameraReady || !cameraRef?.current) {
      setTrainedScore(null);
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const sample = async () => {
      const status = await loadTrainedModelStatus();
      if (!status.compositionReady || cancelled) {
        if (!cancelled) {
          setTrainedScore(null);
        }
        return;
      }
      const camera = cameraRef.current;
      if (!camera) {
        return;
      }
      try {
        const snapshot = await camera.takeSnapshot();
        const path = await snapshot.saveToTemporaryFileAsync('jpg', 62);
        const scene = await encodeSceneFromImage(path);
        await cleanupSnapshot(path);
        if (!scene.embedding || cancelled) {
          return;
        }
        const scorer = resolveCompositionScorer({
          trainedReady: true,
          native: { scoreComposition: scoreCompositionNative },
          fallbackScore: () => ruleScoreRef.current,
        });
        const result = await scorer.score({
          frame: scene.embedding,
          width: 1,
          height: 1,
          sceneEmbedding: scene.embedding,
        });
        if (!cancelled) {
          setTrainedScore(result.score);
        }
      } catch {
        if (!cancelled) {
          setTrainedScore(null);
        }
      }
    };

    const loop = () => {
      void sample().finally(() => {
        if (!cancelled) {
          timer = setTimeout(loop, 1600);
        }
      });
    };
    loop();
    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [cameraReady, cameraRef, enabled]);

  const scene = routeLandscapeScene(mode, lockedSubject);
  const shotAdvice =
    enabled && view.evalResult?.aligned ? landscapeShotAdvice(scene, currentZoom)?.message ?? null : null;
  const compositionScore = trainedScore ?? view.snapshot.compositionScore;

  return {
    ...view,
    snapshot: { ...view.snapshot, compositionScore },
    shotAdvice,
  };
}
