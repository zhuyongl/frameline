import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { CameraRef } from 'react-native-vision-camera';

import { useHorizon } from '../camera/useHorizon';
import type { LockedSubjectPoint } from '../camera/types';
import { builtinTemplateById, loadBuiltinPortraitTemplates } from '../storage/builtinTemplates';
import type { CaptureMode, PoseRetrievalHit, TemplateSpec } from '../types';
import { ScenePoseRetriever } from '../vision/poseRetriever';
import {
  INITIAL_TEMPLATE_LOCK,
  cycleLockedTemplate,
  lockTemplate,
  noteSubjectPresence,
  unlockTemplate,
  type TemplateLockState,
} from '../vision/templateLock';
import { observeFromTap, observePerson } from './portrait';
import {
  INITIAL_PORTRAIT_FSM,
  stepPortraitFsm,
  type PortraitFsmOutput,
  type PortraitFsmState,
} from './portraitFsm';
import { usePortraitVision } from './usePortraitVision';

const STABLE_MS = 600;

export interface PortraitGuidanceView extends PortraitFsmOutput {
  rollDeg: number;
  template: TemplateSpec | null;
  candidates: TemplateSpec[];
  lock: TemplateLockState;
  statusText: string | null;
  poseReady: boolean;
  sceneReady: boolean;
}

const HIDDEN_VIEW: PortraitGuidanceView = {
  state: INITIAL_PORTRAIT_FSM,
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
  rollDeg: 0,
  template: null,
  candidates: [],
  lock: INITIAL_TEMPLATE_LOCK,
  statusText: null,
  poseReady: false,
  sceneReady: false,
};

export function usePortraitGuidance({
  mode,
  guidesEnabled,
  appActive,
  cameraRef,
  cameraReady,
  currentZoom,
  lockedSubject,
  manualTemplateId,
}: {
  mode: CaptureMode;
  guidesEnabled: boolean;
  appActive: boolean;
  cameraRef: RefObject<CameraRef | null>;
  cameraReady: boolean;
  currentZoom: number;
  lockedSubject: LockedSubjectPoint | null;
  manualTemplateId: string | null;
}): PortraitGuidanceView & {
  cycleTemplate: () => void;
  selectTemplate: (id: string) => void;
  reRecommend: () => void;
} {
  const enabled = mode === 'portrait' && guidesEnabled && appActive;
  const templates = useMemo(() => loadBuiltinPortraitTemplates(), []);
  const retriever = useMemo(() => new ScenePoseRetriever(templates), [templates]);
  const horizon = useHorizon(enabled);
  const [lock, setLock] = useState<TemplateLockState>(INITIAL_TEMPLATE_LOCK);
  const lockRef = useRef(lock);
  lockRef.current = lock;
  const fsmRef = useRef<PortraitFsmState>(INITIAL_PORTRAIT_FSM);
  const stableSinceRef = useRef<number | null>(null);
  const recommendingRef = useRef(false);
  const [view, setView] = useState<PortraitGuidanceView>(HIDDEN_VIEW);
  const [manualId, setManualId] = useState<string | null>(manualTemplateId);

  const vision = usePortraitVision({
    enabled,
    cameraRef,
    cameraReady,
    wantSceneEmbedding: enabled && !lock.lockedTemplateId,
  });

  useEffect(() => {
    if (manualTemplateId) {
      setManualId(manualTemplateId);
    }
  }, [manualTemplateId]);

  useEffect(() => {
    if (!enabled) {
      fsmRef.current = INITIAL_PORTRAIT_FSM;
      stableSinceRef.current = null;
      setLock(INITIAL_TEMPLATE_LOCK);
      setView(HIDDEN_VIEW);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !manualId) {
      return;
    }
    const template = builtinTemplateById(manualId);
    if (!template) {
      return;
    }
    setLock((current) => lockTemplate(current, template.id, [template.id], 'manual'));
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  }, [enabled, manualId]);

  const cycleTemplate = () => {
    setLock((current) => cycleLockedTemplate(current));
    setManualId(null);
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  };

  const selectTemplate = (id: string) => {
    setManualId(id);
  };

  const reRecommend = () => {
    setManualId(null);
    setLock(unlockTemplate());
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  };

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const tick = () => {
      const now = Date.now();
      const keypoints = vision.keypoints;
      const person =
        observePerson(keypoints) ??
        (lockedSubject?.mode === 'portrait'
          ? observeFromTap(lockedSubject.x, lockedSubject.y)
          : null);

      let nextLock = noteSubjectPresence(lockRef.current, Boolean(person), now);

      if (!horizon.shaking) {
        stableSinceRef.current = stableSinceRef.current ?? now;
      } else {
        stableSinceRef.current = null;
      }
      const stable = stableSinceRef.current != null && now - stableSinceRef.current >= STABLE_MS;

      if (
        !nextLock.lockedTemplateId &&
        stable &&
        vision.sceneEmbedding &&
        !recommendingRef.current
      ) {
        recommendingRef.current = true;
        void retriever
          .retrieve({ sceneEmbedding: vision.sceneEmbedding, topK: 3, currentKeypoints: keypoints ?? undefined })
          .then((hits: PoseRetrievalHit[]) => {
            const top = hits[0];
            if (!top || lockRef.current.lockedTemplateId) {
              return;
            }
            setLock(lockTemplate(lockRef.current, top.templateId, hits.map((hit) => hit.templateId), 'auto'));
          })
          .finally(() => {
            recommendingRef.current = false;
          });
      } else if (!nextLock.lockedTemplateId && stable && !vision.sceneReady && templates[0]) {
        nextLock = lockTemplate(nextLock, templates[0].id, templates.slice(0, 3).map((item) => item.id), 'auto');
      }

      if (nextLock !== lockRef.current) {
        lockRef.current = nextLock;
        setLock(nextLock);
      }

      const template = nextLock.lockedTemplateId
        ? builtinTemplateById(nextLock.lockedTemplateId)
        : null;
      const output = stepPortraitFsm(fsmRef.current, {
        enabled: true,
        now,
        shaking: horizon.shaking,
        rollDeg: horizon.rollDeg,
        horizonReliable: horizon.reliable,
        person,
        keypoints,
        template,
        currentZoom,
      });
      fsmRef.current = output.state;
      if (output.haptic) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      const candidates = nextLock.candidateIds
        .map((id) => builtinTemplateById(id))
        .filter((item): item is TemplateSpec => item != null);
      setView({
        ...output,
        rollDeg: horizon.rollDeg,
        template,
        candidates,
        lock: nextLock,
        statusText: vision.statusText,
        poseReady: vision.poseReady,
        sceneReady: vision.sceneReady,
      });
    };

    tick();
    const timer = setInterval(tick, 80);
    return () => clearInterval(timer);
  }, [
    currentZoom,
    enabled,
    horizon.reliable,
    horizon.rollDeg,
    horizon.shaking,
    lockedSubject,
    retriever,
    templates,
    vision.keypoints,
    vision.poseReady,
    vision.sceneEmbedding,
    vision.sceneReady,
    vision.statusText,
  ]);

  return {
    ...view,
    cycleTemplate,
    selectTemplate,
    reRecommend,
  };
}
