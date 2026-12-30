import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { CameraRef } from 'react-native-vision-camera';

import { useHorizon } from '../camera/useHorizon';
import type { LockedSubjectPoint } from '../camera/types';
import type { CaptureMode, IPoseRetriever, PoseRetrievalHit, TemplateSpec } from '../types';
import { resolvePoseRetriever } from '../vision/trainedPoseRetriever';
import { loadTrainedModelStatus, encodePoseTowerNative, projectSceneNative } from '../vision/nativeVision';
import {
  INITIAL_SCENE_CHANGE_STATE,
  SCENE_SAMPLE_MS,
  SCENE_SEEK_SAMPLE_MS,
  canRefreshRecommendation,
  cosineSimilarity,
  stepSceneChange,
  type RecommendMode,
} from '../vision/sceneChange';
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
import { usePortraitVision, type VisionDiagnostics } from './usePortraitVision';
import { shouldRunPortraitVision } from '../vision/sampling';

const STABLE_MS = 600;

export interface PortraitGuidanceView extends PortraitFsmOutput {
  rollDeg: number;
  template: TemplateSpec | null;
  candidates: TemplateSpec[];
  lock: TemplateLockState;
  recommendMode: RecommendMode;
  sceneToast: string | null;
  statusText: string | null;
  poseReady: boolean;
  sceneReady: boolean;
  diagnostics: VisionDiagnostics;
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
  recommendMode: 'auto',
  sceneToast: null,
  statusText: null,
  poseReady: false,
  sceneReady: false,
  diagnostics: {
    poseLatencyMs: 0,
    sceneLatencyMs: 0,
    frameLatencyMs: 0,
    sampleIntervalMs: 280,
    droppedFrames: 0,
    skippedFrames: 0,
    processedFrames: 0,
  },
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
  templates,
}: {
  mode: CaptureMode;
  guidesEnabled: boolean;
  appActive: boolean;
  cameraRef: RefObject<CameraRef | null>;
  cameraReady: boolean;
  currentZoom: number;
  lockedSubject: LockedSubjectPoint | null;
  manualTemplateId: string | null;
  templates: TemplateSpec[];
}): PortraitGuidanceView & {
  cycleTemplate: () => void;
  selectTemplate: (id: string) => void;
  reRecommend: () => void;
} {
  const enabled = shouldRunPortraitVision({ mode, guidesEnabled, appActive });
  const [retriever, setRetriever] = useState<IPoseRetriever>(() =>
    resolvePoseRetriever({ templates, trainedReady: false, native: null }),
  );

  useEffect(() => {
    if (!enabled) {
      setRetriever(resolvePoseRetriever({ templates, trainedReady: false, native: null }));
      return;
    }
    let cancelled = false;
    void loadTrainedModelStatus().then((status) => {
      if (cancelled) {
        return;
      }
      setRetriever(
        resolvePoseRetriever({
          templates,
          trainedReady: status.poseTowerReady,
          native: status.poseTowerReady
            ? {
                encodePoseTower: encodePoseTowerNative,
                projectScene: projectSceneNative,
              }
            : null,
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, templates]);
  const templateById = useMemo(() => {
    const map = new Map<string, TemplateSpec>();
    for (const template of templates) {
      map.set(template.id, template);
    }
    return map;
  }, [templates]);
  const horizon = useHorizon(enabled);
  const [lock, setLock] = useState<TemplateLockState>(INITIAL_TEMPLATE_LOCK);
  const lockRef = useRef(lock);
  lockRef.current = lock;
  const fsmRef = useRef<PortraitFsmState>(INITIAL_PORTRAIT_FSM);
  const stableSinceRef = useRef<number | null>(null);
  const recommendingRef = useRef(false);
  const baselineEmbeddingRef = useRef<Float32Array | null>(null);
  const sceneChangeRef = useRef(INITIAL_SCENE_CHANGE_STATE);
  const lastHandledSceneAtRef = useRef(0);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [view, setView] = useState<PortraitGuidanceView>(HIDDEN_VIEW);
  const [manualId, setManualId] = useState<string | null>(manualTemplateId);
  const [recommendMode, setRecommendMode] = useState<RecommendMode>('auto');
  const recommendModeRef = useRef(recommendMode);
  recommendModeRef.current = recommendMode;
  const [sceneToast, setSceneToast] = useState<string | null>(null);

  const vision = usePortraitVision({
    enabled,
    cameraRef,
    cameraReady,
    wantSceneEmbedding: enabled && recommendMode === 'auto',
    sceneIntervalMs: lock.lockedTemplateId ? SCENE_SAMPLE_MS : SCENE_SEEK_SAMPLE_MS,
    lockedSubject,
  });

  const showSceneToast = (message: string) => {
    setSceneToast(message);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setSceneToast(null);
      toastTimerRef.current = null;
    }, 1800);
  };

  const captureBaseline = (embedding: Float32Array | null) => {
    baselineEmbeddingRef.current = embedding ? Float32Array.from(embedding) : null;
    sceneChangeRef.current = {
      ...sceneChangeRef.current,
      pendingSince: null,
    };
  };

  useEffect(() => {
    if (manualTemplateId) {
      setManualId(manualTemplateId);
    }
  }, [manualTemplateId]);

  useEffect(() => {
    if (!enabled) {
      fsmRef.current = INITIAL_PORTRAIT_FSM;
      stableSinceRef.current = null;
      baselineEmbeddingRef.current = null;
      sceneChangeRef.current = INITIAL_SCENE_CHANGE_STATE;
      lastHandledSceneAtRef.current = 0;
      setRecommendMode('auto');
      setLock(INITIAL_TEMPLATE_LOCK);
      setSceneToast(null);
      setView(HIDDEN_VIEW);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !manualId) {
      return;
    }
    const template = templateById.get(manualId);
    if (!template) {
      return;
    }
    setRecommendMode('manual');
    setLock((current) => lockTemplate(current, template.id, [template.id], 'manual'));
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  }, [enabled, manualId, templateById]);

  const cycleTemplate = () => {
    setLock((current) => cycleLockedTemplate(current));
    captureBaseline(vision.sceneEmbedding);
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  };

  const selectTemplate = (id: string) => {
    setManualId(id);
    setRecommendMode('manual');
  };

  const reRecommend = () => {
    setManualId(null);
    setRecommendMode('auto');
    setLock(unlockTemplate());
    baselineEmbeddingRef.current = null;
    sceneChangeRef.current = INITIAL_SCENE_CHANGE_STATE;
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const applyHits = (hits: PoseRetrievalHit[], embedding: Float32Array, announce: boolean) => {
      const top = hits[0];
      if (!top) {
        return;
      }
      const previousId = lockRef.current.lockedTemplateId;
      const nextLock = lockTemplate(
        lockRef.current,
        top.templateId,
        hits.map((hit) => hit.templateId),
        'auto',
      );
      lockRef.current = nextLock;
      setLock(nextLock);
      captureBaseline(embedding);
      if (announce && previousId && previousId !== top.templateId) {
        fsmRef.current = INITIAL_PORTRAIT_FSM;
        showSceneToast('已更新场景推荐');
      }
    };

    const tick = () => {
      const now = Date.now();
      const keypoints = vision.keypoints;
      const person =
        observePerson(keypoints) ??
        (lockedSubject?.mode === 'portrait'
          ? observeFromTap(lockedSubject.x, lockedSubject.y)
          : null);

      let nextLock = noteSubjectPresence(lockRef.current, Boolean(person), now);
      if (!nextLock.lockedTemplateId && lockRef.current.lockedTemplateId) {
        baselineEmbeddingRef.current = null;
        sceneChangeRef.current = {
          ...sceneChangeRef.current,
          pendingSince: null,
        };
      }

      if (!horizon.shaking) {
        stableSinceRef.current = stableSinceRef.current ?? now;
      } else {
        stableSinceRef.current = null;
      }
      const stable = stableSinceRef.current != null && now - stableSinceRef.current >= STABLE_MS;

      if (
        recommendModeRef.current === 'auto' &&
        !nextLock.lockedTemplateId &&
        stable &&
        vision.sceneEmbedding &&
        !recommendingRef.current
      ) {
        recommendingRef.current = true;
        const embedding = vision.sceneEmbedding;
        void retriever
          .retrieve({
            sceneEmbedding: embedding,
            topK: 3,
            currentKeypoints: keypoints ?? undefined,
          })
          .then((hits: PoseRetrievalHit[]) => {
            if (lockRef.current.lockedTemplateId || recommendModeRef.current !== 'auto') {
              return;
            }
            applyHits(hits, embedding, false);
          })
          .finally(() => {
            recommendingRef.current = false;
          });
      } else if (
        recommendModeRef.current === 'auto' &&
        !nextLock.lockedTemplateId &&
        stable &&
        !vision.sceneReady &&
        templates[0]
      ) {
        nextLock = lockTemplate(
          nextLock,
          templates[0].id,
          templates.slice(0, 3).map((item) => item.id),
          'auto',
        );
      }

      if (
        recommendModeRef.current === 'auto' &&
        nextLock.lockedTemplateId &&
        vision.sceneEmbedding &&
        vision.lastSceneAt > lastHandledSceneAtRef.current
      ) {
        lastHandledSceneAtRef.current = vision.lastSceneAt;
        if (!baselineEmbeddingRef.current) {
          captureBaseline(vision.sceneEmbedding);
        } else {
          const similarity = cosineSimilarity(baselineEmbeddingRef.current, vision.sceneEmbedding);
          const change = stepSceneChange(sceneChangeRef.current, {
            mode: 'auto',
            now,
            similarity,
            shaking: horizon.shaking,
            interruptible: canRefreshRecommendation(fsmRef.current.phase),
          });
          sceneChangeRef.current = change.state;
          if (change.refresh && !recommendingRef.current) {
            recommendingRef.current = true;
            const embedding = vision.sceneEmbedding;
            void retriever
              .retrieve({
                sceneEmbedding: embedding,
                topK: 3,
                currentKeypoints: keypoints ?? undefined,
              })
              .then((hits: PoseRetrievalHit[]) => {
                if (recommendModeRef.current !== 'auto') {
                  return;
                }
                applyHits(hits, embedding, true);
              })
              .finally(() => {
                recommendingRef.current = false;
              });
          }
        }
      }

      if (nextLock !== lockRef.current) {
        lockRef.current = nextLock;
        setLock(nextLock);
      }

      const template = nextLock.lockedTemplateId
        ? (templateById.get(nextLock.lockedTemplateId) ?? null)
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
        pitchDeg: horizon.pitchDeg,
        tooDark: vision.tooDark,
        headIntrusion: vision.headIntrusion,
      });
      fsmRef.current = output.state;
      if (output.haptic) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      const candidates = nextLock.candidateIds
        .map((id) => templateById.get(id) ?? null)
        .filter((item): item is TemplateSpec => item != null);
      setView({
        ...output,
        rollDeg: horizon.rollDeg,
        template,
        candidates,
        lock: nextLock,
        recommendMode: recommendModeRef.current,
        sceneToast,
        statusText: vision.statusText,
        poseReady: vision.poseReady,
        sceneReady: vision.sceneReady,
        diagnostics: vision.diagnostics,
      });
    };

    tick();
    const timer = setInterval(tick, 80);
    return () => clearInterval(timer);
  }, [
    currentZoom,
    enabled,
    horizon.pitchDeg,
    horizon.reliable,
    horizon.rollDeg,
    horizon.shaking,
    lockedSubject,
    recommendMode,
    retriever,
    sceneToast,
    templateById,
    templates,
    vision.keypoints,
    vision.lastSceneAt,
    vision.poseReady,
    vision.sceneEmbedding,
    vision.sceneReady,
    vision.statusText,
    vision.tooDark,
    vision.headIntrusion,
    vision.lastSampleAt,
  ]);

  return {
    ...view,
    recommendMode,
    sceneToast,
    cycleTemplate,
    selectTemplate,
    reRecommend,
  };
}
