import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { HorizonFeed } from '../camera/useHorizon';
import type { LockedSubjectPoint } from '../camera/types';
import type { IPoseRetriever, PoseRetrievalHit, TemplateSpec } from '../types';
import { resolvePoseRetriever } from '../vision/trainedPoseRetriever';
import { encodePoseTowerNative, projectSceneNative } from '../vision/nativeVision';
import {
  INITIAL_SCENE_CHANGE_STATE,
  canRefreshRecommendation,
  cosineSimilarity,
  stepSceneChange,
  type RecommendMode,
} from '../vision/sceneChange';
import {
  INITIAL_TEMPLATE_LOCK,
  cycleLockedTemplate,
  lockTemplate,
  noteSubjectPresence, needsSceneRanking,
  unlockTemplate,
  type TemplateLockState,
} from '../vision/templateLock';
import { compatibleTemplates } from '../vision/poseRetriever';
import { transformReference } from './referenceTransform';
import { mirrorTemplateHorizontal } from './mirror';
import { observeFromTap, observePerson } from './portrait';
import {
  INITIAL_PORTRAIT_FSM,
  stepPortraitFsm,
  type PortraitFsmOutput,
  type PortraitFsmState,
} from './portraitFsm';
import type { UnifiedVisionState, VisionDiagnostics } from './useUnifiedVision';

const STABLE_MS = 600;

export interface PortraitGuidanceView extends PortraitFsmOutput {
  shaking: boolean;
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
  shaking: false,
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

function sameArrow(
  a: { id: string; fromX: number; fromY: number; toX: number; toY: number } | null | undefined,
  b: { id: string; fromX: number; fromY: number; toX: number; toY: number } | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    Math.abs(a.fromX - b.fromX) < 0.002 &&
    Math.abs(a.fromY - b.fromY) < 0.002 &&
    Math.abs(a.toX - b.toX) < 0.002 &&
    Math.abs(a.toY - b.toY) < 0.002
  );
}

function samePortraitView(prev: PortraitGuidanceView, next: PortraitGuidanceView): boolean {
  return (
    prev.state.phase === next.state.phase &&
    prev.guidesVisible === next.guidesVisible &&
    prev.fading === next.fading &&
    prev.alignedVisual === next.alignedVisual &&
    prev.showSilhouette === next.showSilhouette &&
    prev.shaking === next.shaking &&
    prev.template?.id === next.template?.id &&
    prev.template?.framingSpec.cx === next.template?.framingSpec.cx &&
    prev.template?.framingSpec.cy === next.template?.framingSpec.cy &&
    prev.template?.framingSpec.heightRatio === next.template?.framingSpec.heightRatio &&
    prev.step1?.aligned === next.step1?.aligned &&
    prev.step1?.step.id === next.step1?.step.id &&
    prev.step2?.aligned === next.step2?.aligned &&
    sameArrow(prev.step2?.arrows[0], next.step2?.arrows[0]) &&
    sameArrow(prev.step2?.confirmed, next.step2?.confirmed) &&
    prev.snapshot.state === next.snapshot.state &&
    prev.snapshot.step?.id === next.snapshot.step?.id &&
    prev.snapshot.step?.message === next.snapshot.step?.message &&
    prev.snapshot.step?.direction === next.snapshot.step?.direction &&
    prev.snapshot.step?.satisfied === next.snapshot.step?.satisfied &&
    prev.recommendMode === next.recommendMode &&
    prev.sceneToast === next.sceneToast &&
    prev.statusText === next.statusText &&
    prev.poseReady === next.poseReady &&
    prev.sceneReady === next.sceneReady &&
    prev.lock.lockedTemplateId === next.lock.lockedTemplateId &&
    prev.candidates.length === next.candidates.length &&
    prev.diagnostics.processedFrames === next.diagnostics.processedFrames &&
    prev.diagnostics.droppedFrames === next.diagnostics.droppedFrames &&
    prev.diagnostics.skippedFrames === next.diagnostics.skippedFrames
  );
}

export function usePortraitGuidance({
  active,
  vision,
  horizonFeed,
  currentZoom,
  lockedSubject,
  manualTemplateId,
  templates,
  adjustment, previewSize,
  flippedHorizontal = false,
  hapticsEnabled = true,
  paused = false,
}: {
  active: boolean;
  vision: UnifiedVisionState;
  horizonFeed: HorizonFeed;
  currentZoom: number;
  lockedSubject: LockedSubjectPoint | null;
  manualTemplateId: string | null;
  templates: TemplateSpec[];
  adjustment: import('../types').ReferenceOverlayState | null;
  previewSize: { width: number; height: number };
  flippedHorizontal?: boolean;
  hapticsEnabled?: boolean;
  paused?: boolean;
}): PortraitGuidanceView & {
  cycleTemplate: () => void;
  selectTemplate: (id: string) => void;
  reRecommend: () => void;
  skipPose: () => void;
} {
  const enabled = active;
  const retriever = useMemo<IPoseRetriever>(() =>
    resolvePoseRetriever({
      templates,
      trainedReady: vision.poseTowerReady,
      native: vision.poseTowerReady
        ? { encodePoseTower: encodePoseTowerNative, projectScene: projectSceneNative }
        : null,
    }), [templates, vision.poseTowerReady]);
  const autoTemplates = useMemo(
    () => compatibleTemplates(templates.filter((item) => !!item.bgEmbedding && !item.embeddingPending), vision.keypoints ?? undefined),
    [templates, vision.keypoints],
  );
  const templateById = useMemo(() => {
    const map = new Map<string, TemplateSpec>();
    for (const template of templates) {
      map.set(template.id, template);
    }
    return map;
  }, [templates]);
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
  const [skippedTemplateId, setSkippedTemplateId] = useState<string | null>(null);
  const skippedTemplateIdRef = useRef<string | null>(null);
  skippedTemplateIdRef.current = skippedTemplateId;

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
    // 切换到其他拍摄模式也会退出参考，不能在返回人像时恢复旧选择。
    setManualId(manualTemplateId);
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
      setSkippedTemplateId(null);
      skippedTemplateIdRef.current = null;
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
    recommendModeRef.current = 'manual';
    setRecommendMode('manual');
    lockRef.current = lockTemplate(lockRef.current, template.id, [template.id], 'manual');
    setLock(lockRef.current);
    setSkippedTemplateId(null);
    skippedTemplateIdRef.current = null;
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  }, [enabled, manualId, templateById]);

  const cycleTemplate = () => {
    setLock((current) => cycleLockedTemplate(current));
    captureBaseline(vision.sceneEmbedding);
    setSkippedTemplateId(null);
    skippedTemplateIdRef.current = null;
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  };

  const selectTemplate = (id: string) => {
    setManualId(id);
    setRecommendMode('manual');
    setSkippedTemplateId(null);
    skippedTemplateIdRef.current = null;
  };

  const reRecommend = () => {
    setManualId(null);
    setRecommendMode('auto');
    setLock(unlockTemplate());
    setSkippedTemplateId(null);
    skippedTemplateIdRef.current = null;
    baselineEmbeddingRef.current = null;
    sceneChangeRef.current = INITIAL_SCENE_CHANGE_STATE;
    fsmRef.current = INITIAL_PORTRAIT_FSM;
  };

  const skipPose = () => {
    const activeId = lockRef.current.lockedTemplateId;
    if (!activeId) {
      return;
    }
    skippedTemplateIdRef.current = activeId;
    setSkippedTemplateId(activeId);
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

    let obsolete = false;
    const applyHits = (hits: PoseRetrievalHit[], embedding: Float32Array, announce: boolean) => {
      const top = hits[0];
      if (obsolete || !top) {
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
      if (previousId && previousId !== top.templateId) {
        fsmRef.current = INITIAL_PORTRAIT_FSM;
        setSkippedTemplateId(null);
        skippedTemplateIdRef.current = null;
        if (announce) showSceneToast('已更新场景推荐');
      }
    };

    const tick = () => {
      if (paused) {
        return;
      }
      const now = Date.now();
      const horizon = horizonFeed.get();
      const keypoints = vision.keypoints;
      const person =
        observePerson(keypoints) ??
        (!vision.poseReady && lockedSubject?.mode === 'portrait'
          ? observeFromTap(lockedSubject.x, lockedSubject.y)
          : null);

      let nextLock = noteSubjectPresence(lockRef.current, Boolean(person), now);
      if (nextLock.lockedTemplateId && !templateById.has(nextLock.lockedTemplateId)) {
        nextLock = unlockTemplate();
      }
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
        needsSceneRanking(nextLock) &&
        person && stable &&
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
            if (!needsSceneRanking(lockRef.current) || recommendModeRef.current !== 'auto') {
              return;
            }
            applyHits(hits, embedding, false);
          })
          .catch(() => {})
          .finally(() => {
            recommendingRef.current = false;
          });
      } else if (
        recommendModeRef.current === 'auto' &&
        !nextLock.lockedTemplateId &&
        person && stable &&
        vision.sceneChecked && !vision.sceneReady &&
        autoTemplates[0]
      ) {
        nextLock = lockTemplate(
          nextLock,
          autoTemplates[0].id,
          autoTemplates.slice(0, 3).map((item) => item.id),
          'fallback',
        );
      }

      if (
        recommendModeRef.current === 'auto' &&
        nextLock.lockedTemplateId && nextLock.source !== 'fallback' &&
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
              .catch(() => {})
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

      const rawTemplate = nextLock.lockedTemplateId
        ? (templateById.get(nextLock.lockedTemplateId) ?? null)
        : null;
      const target = rawTemplate && flippedHorizontal ? mirrorTemplateHorizontal(rawTemplate) : rawTemplate;
      const template = target ? transformReference(target, adjustment, previewSize.width, previewSize.height) : null;
      const skipPoseActive =
        rawTemplate != null && skippedTemplateIdRef.current === rawTemplate.id;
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
        skipPose: skipPoseActive,
      });
      fsmRef.current = output.state;
      if (output.haptic && hapticsEnabled && !paused) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      const candidates = nextLock.candidateIds
        .map((id) => templateById.get(id) ?? null)
        .filter((item): item is TemplateSpec => item != null);
      const nextView: PortraitGuidanceView = {
        ...output,
        shaking: horizon.shaking,
        template,
        candidates,
        lock: nextLock,
        recommendMode: recommendModeRef.current,
        sceneToast,
        statusText: vision.statusText,
        poseReady: vision.poseReady,
        sceneReady: vision.sceneReady,
        diagnostics: vision.diagnostics,
      };
      setView((current) => (samePortraitView(current, nextView) ? current : nextView));
    };

    tick();
    const timer = setInterval(tick, 80);
    return () => { obsolete = true; clearInterval(timer); };
  }, [
    currentZoom,
    enabled,
    flippedHorizontal, adjustment, previewSize,
    hapticsEnabled,
    horizonFeed,
    lockedSubject,
    paused,
    recommendMode,
    retriever,
    sceneToast,
    skippedTemplateId,
    templateById,
    templates,
    vision.keypoints,
    vision.lastSceneAt,
    vision.poseReady,
    autoTemplates,
    vision.sceneEmbedding,
    vision.sceneReady,
    vision.sceneChecked,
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
    skipPose,
  };
}
