import { analysisTrace } from '../vision/analysisTrace';
import type { Group } from '../vision/loadPolicy';
import { clearModelCache, hasLite, type PoseProfile } from '../vision/nativeVision';
import { PlanPicker } from '../overlay/PlanPicker';
import { repairEmbeddings, discardSessionReference, cleanSessionFiles } from '../import/processPhoto';
import { OverheadLevel } from '../overlay/OverheadLevel';
import { Paths } from 'expo-file-system';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState, Alert,
  BackHandler,
  Image,
  Linking,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  usePhotoOutput,
  type CameraController,
  type CameraRef,
  type MeteringMode,
} from 'react-native-vision-camera';

import { LANDSCAPE_TEMPLATES, type LandscapeTemplateId } from '../engine/landscape';
import { supportLevelForTemplate } from '../engine/mirror';
import { observePerson } from '../engine/portrait';
import {
  INITIAL_SMART_ROUTE_STATE,
  freshPose,
  stableSmartRoute,
  tappedSubject,
  type SmartRouteState,
} from '../engine/smartRoute';
import { useLandscapeGuidance } from '../engine/useLandscapeGuidance';
import { usePortraitGuidance } from '../engine/usePortraitGuidance';
import { useSharedLevel } from '../engine/useSharedLevel';
import { useUnifiedVision } from '../engine/useUnifiedVision';
import { useFrameSource } from '../vision/useFrameSource';
import {
  DiagnosticsHud,
  GhostOverlay,
  ImportFlow,
  LandscapeOverlay,
  LevelMeter,
  PermissionGate,
  PortraitHud,
  PortraitOverlay,
  RecentShotsModal,
  ScoreRing,
  SettingsModal,
  usePortraitHudState,
} from '../overlay';
import { useTemplateLibrary } from '../storage';
import { thumbSourceFor } from '../storage/builtinTemplates';
import { sceneIdFromTags, sceneLabel } from '../storage/scenes';
import type {
  CaptureIntent,
  FramingKind,
  PoseKeypoint,
  ReferenceOverlayState,
  ResolvedScene,
  TemplateSpec,
} from '../types';
import { SCENE_SAMPLE_MS, SCENE_SEEK_SAMPLE_MS } from '../vision/sceneChange';
import { routeLandscapeScene } from '../vision/subjectRoute';
import {
  ASPECT_RATIOS,
  DEFAULT_ASPECT_RATIO,
  photoResolutionFor,
  previewAspectValue,
  type AspectRatioId,
} from './aspect';
import {
  getCaptureQueueController,
  resolveQueuedShotUri,
  stageCapturedPhoto,
} from './captureQueue';
import {
  activeQueueCount,
  canReserveSlot,
  type CaptureQueueController,
  type CaptureShotRecord,
} from './captureQueueCore';
import {
  INITIAL_COUNTDOWN_STATE,
  cancelCountdown,
  captureBlockReason,
  countdownLabel,
  nextCountdownSetting,
  startCountdown,
  tickCountdown,
  type CountdownState,
} from './countdown';
import { isTransientCameraError, toUserCameraMessage } from './errors';
import { normalizeExposureBias } from './exposure';
import { focusLockStatusAfterNative, resolveLockCapabilities } from './focusLock';
import {
  loadAspectRatio,
  loadCaptureIntent,
  loadGuideVisibility,
  loadHapticsEnabled,
  loadLandscapeTemplate,
  saveAspectRatio,
  saveCaptureIntent,
  saveGuideVisibility,
  saveHapticsEnabled,
  saveLandscapeTemplate,
} from './persist';
import {
  guideVisibilityLabel,
  nextGuideVisibility,
  overlayOpacityFor,
  resolveLongPressAction,
  type GuideVisibility,
} from './previewGesture';
import type { FocusIndicatorState, LockedSubjectPoint } from './types';
import { useHorizonFeed } from './useHorizon';
import {
  clamp,
  displayZoomRange,
  formatZoomLabel,
  nativeZoomForDisplay,
  supportedZoomPresets,
} from './zoom';

const LONG_PRESS_MS = 420;
const TAP_SLOP = 14;
const EV_HIT_RADIUS = 96;
const FOCUS_BOX = 72;
const BANNER_MS = 2800;
const GHOST_OPACITY_PRESETS = [0.15, 0.28, 0.45, 0.6];

interface ViewSize {
  width: number;
  height: number;
}

interface TouchSession {
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  startedAt: number;
  moved: boolean;
  longPressFired: boolean;
  adjustingExposure: boolean;
  startExposure: number;
}

function meteringModesFor(controller: CameraController | undefined): MeteringMode[] | undefined {
  if (!controller) {
    return undefined;
  }
  const modes: MeteringMode[] = [];
  if (controller.device.supportsExposureMetering) {
    modes.push('AE');
  }
  if (controller.device.supportsFocusMetering) {
    modes.push('AF');
  }
  return modes.length > 0 ? modes : undefined;
}

function clampPoint(value: number): number {
  return clamp(value, 0, 1);
}

function framingLabel(framing: FramingKind): string {
  switch (framing) {
    case 'env':
      return '环境';
    case 'full':
      return '全身';
    case 'half':
      return '半身';
    case 'closeup':
      return '特写';
  }
}

function formatPlanLabel(template: TemplateSpec | null, recommendMode: 'auto' | 'manual'): string {
  if (!template) {
    return '自动匹配参考';
  }
  const scene = template.mode === 'landscape' ? '风景参考' : sceneLabel(sceneIdFromTags(template.tags, template.id));
  const framing = framingLabel(template.framing);
  const sourceTag = template.source === 'user' ? '自导' : recommendMode === 'auto' ? '推荐' : '预设';
  return `${scene} · ${framing} (${sourceTag})`;
}

function poseContainsTap(pose: PoseKeypoint[], nx: number, ny: number): boolean {
  const visible = pose.filter((point) => point.visibility >= 0.3);
  if (visible.length < 6) {
    return false;
  }
  const xs = visible.map((point) => point.x);
  const ys = visible.map((point) => point.y);
  const pad = 0.06;
  return (
    nx >= Math.min(...xs) - pad &&
    nx <= Math.max(...xs) + pad &&
    ny >= Math.min(...ys) - pad &&
    ny <= Math.max(...ys) + pad
  );
}

export function CameraScreen() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const cameraRef = useRef<CameraRef>(null);
  const previewSizeRef = useRef<ViewSize>({ width: 1, height: 1 });
  const [previewSize, setPreviewSize] = useState<ViewSize>({ width: 1, height: 1 });
  const [previewBounds, setPreviewBounds] = useState<ViewSize>({ width: 1, height: 1 });
  const touchRef = useRef<TouchSession | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const capturingRef = useRef(false);
  const cameraReadyRef = useRef(false);
  useEffect(() => { cleanSessionFiles(); }, []);
  const [openedAt] = useState(() => performance.now());
  const [previewMs, setPreviewMs] = useState<number | null>(null);
  const onPreviewStarted = useCallback(() => {
    const elapsed = Math.round(performance.now() - openedAt);
    setPreviewMs(previous => previous ?? elapsed);
  }, [openedAt]);
  const focusSeqRef = useRef(0);
  const pendingExposureRef = useRef<number | null>(null);
  const exposureInFlightRef = useRef(false);
  const queueControllerRef = useRef<CaptureQueueController | null>(null);
  const [queueAttempt, setQueueAttempt] = useState(0);
  const queueFailed = useRef(false);

  const { hasPermission, requestPermission, canRequestPermission, status } = useCameraPermission();
  const preferredDevice = useCameraDevice('back', {
    physicalDevices: ['ultra-wide-angle', 'wide-angle', 'telephoto'],
  });
  const fallbackDevice = useCameraDevice('back');
  const device = preferredDevice ?? fallbackDevice;
  const [aspectRatio, setAspectRatio] = useState<AspectRatioId>(DEFAULT_ASPECT_RATIO);
  const photoOutput = usePhotoOutput({
    targetResolution: photoResolutionFor(aspectRatio, isLandscape),
    qualityPrioritization: 'balanced',
    quality: 0.95,
  });

  const [appActive, setAppActive] = useState(AppState.currentState === 'active');
  const [intent, setIntent] = useState<CaptureIntent>('smart');
  const [prefsReady, setPrefsReady] = useState(false);
  const [landscapeTemplate, setLandscapeTemplate] = useState<LandscapeTemplateId>('thirds');
  const [guideVisibility, setGuideVisibility] = useState<GuideVisibility>('full');
  const [hapticsEnabled, setHapticsEnabled] = useState(true);
  const [cleanPreviewHeld, setCleanPreviewHeld] = useState(false);

  const library = useTemplateLibrary();
  const portraitHud = usePortraitHudState();
  const [sessionItem, setSessionItem] = useState<TemplateSpec | null>(null);
  const [plans, setPlans] = useState<TemplateSpec[] | null>(null);
  const portraitPool = useMemo(() => sessionItem?.mode === 'portrait'
    ? [sessionItem, ...library.portraitTemplates] : library.portraitTemplates,
    [sessionItem, library.portraitTemplates]);
  const [importOpen, setImportOpen] = useState(false);
  const [recentModalOpen, setRecentModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [profile, setProfile] = useState<PoseProfile>('full');
  const [lite, setLite] = useState(false);
  useEffect(() => { if (settingsModalOpen) void hasLite().then(setLite).catch(() => setLite(false)); }, [settingsModalOpen]);
  const [group, setGroup] = useState<Group>('G');
  const [retry, setRetry] = useState(0);
  const [diagnosticsVisible, setDiagnosticsVisible] = useState(false);
  useEffect(() => {
    analysisTrace.setEnabled(diagnosticsVisible);
    return () => analysisTrace.setEnabled(false);
  }, [diagnosticsVisible]);

  const [smartRoute, setSmartRoute] = useState<SmartRouteState>(INITIAL_SMART_ROUTE_STATE);
  const [tappedSmartScene, setTappedSmartScene] = useState<Exclude<ResolvedScene, 'unknown'> | null>(null);
  const [referenceOverlay, setReferenceOverlay] = useState<ReferenceOverlayState | null>(null);
  const [flippedHorizontal, setFlippedHorizontal] = useState(false);
  const [comparingOriginal, setComparingOriginal] = useState(false);
  const [adjustingGhost, setAdjustingGhost] = useState(false);
  const [manualPortraitTemplateId, setManualPortraitTemplateId] = useState<string | null>(null);

  const [countdown, renderCountdown] = useState<CountdownState>(INITIAL_COUNTDOWN_STATE);
  // 取消和触发共用即时状态，避免 React 重放更新函数时重复拍摄。
  const countdownRef = useRef(INITIAL_COUNTDOWN_STATE);
  const setCountdown = useCallback((update: (current: CountdownState) => CountdownState) => {
    const next = update(countdownRef.current);
    countdownRef.current = next;
    renderCountdown(next);
  }, []);
  const [queueRecords, setQueueRecords] = useState<CaptureShotRecord[]>([]);

  const [nativeZoom, setNativeZoom] = useState(1);
  const [displayZoom, setDisplayZoom] = useState(1);
  const [availableZooms, setAvailableZooms] = useState<number[]>([1]);
  const [exposureBias, setExposureBias] = useState(0);
  const [exposureRange, setExposureRange] = useState({ min: 0, max: 0, supported: false });
  const [focus, setFocus] = useState<FocusIndicatorState | null>(null);
  const [lockedSubject, setLockedSubject] = useState<LockedSubjectPoint | null>(null);
  const [thumbnailUri, setThumbnailUri] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [capturing, setCapturing] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);

  const resolvedScene: ResolvedScene = referenceOverlay
    ? referenceOverlay.scene
    : intent === 'smart'
      ? smartRoute.scene
      : intent;
  const isGhostOnly = referenceOverlay?.displayMode === 'ghost';
  const modalBlocking =
    plans !== null || importOpen || recentModalOpen || settingsModalOpen || portraitHud.pickerOpen || portraitHud.inspecting;
  const guidesEnabled = group !== 'A' && guideVisibility !== 'hidden' && !modalBlocking;
  const overlayOpacity = overlayOpacityFor(guideVisibility);
  const overlaysVisible = guidesEnabled && !cleanPreviewHeld;

  const intentRef = useRef(intent);
  const validPoseAtRef = useRef<number | null>(null);
  const referenceOverlayRef = useRef(referenceOverlay);
  const posesRef = useRef<PoseKeypoint[][]>([]);
  const exposureBiasRef = useRef(exposureBias);
  const exposureRangeRef = useRef(exposureRange);
  const focusRef = useRef(focus);
  const aspectRatioRef = useRef(aspectRatio);
  const isLandscapeRef = useRef(isLandscape);
  const displayZoomRef = useRef(displayZoom);
  const queueRecordsRef = useRef(queueRecords);

  intentRef.current = intent;
  referenceOverlayRef.current = referenceOverlay;
  exposureBiasRef.current = exposureBias;
  exposureRangeRef.current = exposureRange;
  focusRef.current = focus;
  aspectRatioRef.current = aspectRatio;
  isLandscapeRef.current = isLandscape;
  displayZoomRef.current = displayZoom;
  queueRecordsRef.current = queueRecords;

  const previewAspect = previewAspectValue(aspectRatio, isLandscape);
  const { frameOutput, takeSample, cancelSample } = useFrameSource(cameraRef, previewAspect);
  const [disableFrameOutput, setDisableFrameOutput] = useState(false);
  const visionEngineEnabled = hasPermission && appActive && guideVisibility !== 'hidden' && !importOpen;
  const cameraOutputs = useMemo(() => group !== 'A' && group !== 'B' && frameOutput && !disableFrameOutput
    ? [photoOutput, frameOutput] : [photoOutput], [photoOutput, frameOutput, disableFrameOutput, group]);
  const visionSamplingPaused = modalBlocking || countdown.active || isGhostOnly || disableFrameOutput;
  const sensorActive = group !== 'A' && visionEngineEnabled && !modalBlocking && !countdown.active && !isGhostOnly;
  const horizonFeed = useHorizonFeed(sensorActive);

  const onProfileFallback = useCallback((active: PoseProfile) => {
    setProfile(active);
    Alert.alert('姿态模型切换失败', '已恢复可用配置 ' + active);
  }, []);
  const unifiedVision = useUnifiedVision({
    onProfileFallback,
    horizonFeed,
    enabled: group >= 'C' && visionEngineEnabled && !disableFrameOutput,
    group, retry, profile, capturing,
    revision: JSON.stringify([intent, aspectRatio, isLandscape, nativeZoom, referenceOverlay?.templateId,
      manualPortraitTemplateId, flippedHorizontal, lockedSubject?.x, lockedSubject?.y, lockedSubject?.selection]),
    paused: visionSamplingPaused,
    takeSample, cancelSample,
    cameraReady,
    resolvedScene,
    wantPose:
      !isGhostOnly &&
      !countdown.active &&
      (intent === 'smart' || resolvedScene === 'portrait'),
    wantSceneEmbedding:
      !isGhostOnly &&
      !countdown.active &&
      !referenceOverlay &&
      !manualPortraitTemplateId &&
      resolvedScene === 'portrait',
    sceneIntervalMs: manualPortraitTemplateId ? SCENE_SAMPLE_MS : SCENE_SEEK_SAMPLE_MS,
    // v1.0 风景构图固定走规则，调试目录残留的评分头也不能触发场景推理。
    wantCompositionScore: false,
    lockedSubject,
  });
  posesRef.current = unifiedVision.poses;
  validPoseAtRef.current = unifiedVision.poseReady ? unifiedVision.validPoseAt : null;

  const portraitActive =
    hasPermission &&
    resolvedScene === 'portrait' &&
    guidesEnabled &&
    appActive &&
    !importOpen &&
    !isGhostOnly;
  const landscapeActive =
    hasPermission &&
    resolvedScene === 'landscape' &&
    guidesEnabled &&
    appActive &&
    !importOpen &&
    !isGhostOnly;
  const effectivePortraitFlip = referenceOverlay
    ? referenceOverlay.flippedHorizontal
    : flippedHorizontal;

  const portraitGuidance = usePortraitGuidance({
    active: portraitActive,
    vision: unifiedVision,
    horizonFeed,
    currentZoom: displayZoom,
    lockedSubject,
    manualTemplateId:
      referenceOverlay?.scene === 'portrait' ? referenceOverlay.templateId : manualPortraitTemplateId,
    templates: portraitPool,
    adjustment: referenceOverlay, previewSize,
    flippedHorizontal: effectivePortraitFlip,
    hapticsEnabled: hapticsEnabled && !adjustingGhost,
    paused: countdown.active,
  });

  const landscapeGuidance = useLandscapeGuidance({
    active: landscapeActive,
    horizonFeed,
    lockedSubject,
    template: landscapeTemplate,
    currentZoom: displayZoom,
    tooDark: unifiedVision.tooDark,
    trainedCompositionScore: unifiedVision.trainedCompositionScore,
    hapticsEnabled,
    paused: countdown.active,
  });

  const sharedLevelActive =
    sensorActive &&
    overlaysVisible &&
    !unifiedVision.tooDark &&
    !(portraitActive && (portraitGuidance.showSilhouette || portraitGuidance.state.phase === 'pose_unavailable')) &&
    !(portraitActive && !portraitGuidance.guidesVisible) &&
    !(landscapeActive && !landscapeGuidance.guidesVisible);
  const rotationRequested =
    (portraitActive &&
      (portraitGuidance.step1?.step.id === 'horizon' ||
        portraitGuidance.snapshot.step?.id === 'horizon')) ||
    (landscapeActive && (landscapeGuidance.evalResult?.step.id.startsWith('horizon-') ?? false));
  const suppressLevelHaptic =
    countdown.active ||
    Boolean(portraitActive && portraitGuidance.step1?.aligned) ||
    Boolean(landscapeActive && landscapeGuidance.evalResult?.aligned);
  const sharedLevel = useSharedLevel({
    enabled: sharedLevelActive,
    horizonFeed,
    rotationRequested,
    suppressHaptic: suppressLevelHaptic,
    hapticsEnabled,
  });

  const landscapeScene = routeLandscapeScene(
    resolvedScene === 'landscape' ? 'landscape' : 'portrait',
    lockedSubject,
  );
  useEffect(() => {
    if (sessionItem && referenceOverlay?.templateId !== sessionItem.id) setSessionItem(null);
  }, [sessionItem, referenceOverlay]);
  useEffect(() => () => {
    if (sessionItem) discardSessionReference(sessionItem);
  }, [sessionItem]);

  const referenceTemplate = referenceOverlay
    ? sessionItem?.id === referenceOverlay.templateId ? sessionItem : (library.allTemplates.find((item) => item.id === referenceOverlay.templateId) ?? null)
    : null;
  const activePortraitThumb = portraitGuidance.template
    ? thumbSourceFor(portraitGuidance.template)
    : null;
  const activeReferenceThumb = referenceTemplate ? thumbSourceFor(referenceTemplate) : null;

  // 智能模式自动分流：单人明确入画 → 人像，无人 → 风景，多人或未识别时保守等待点选。
  useEffect(() => {
    const syncSmartRoute = () => {
      if (countdown.active || modalBlocking) return;
      const sampledAt = unifiedVision.validPoseAt;
      const now = Date.now();
      const validPoses = unifiedVision.poses.filter((pose) => observePerson(pose) != null);
      const primaryHeight = observePerson(unifiedVision.keypoints)?.heightRatio ?? 0;
      setSmartRoute((current) =>
        stableSmartRoute(current, {
          intent,
          // 只有新样本才能推进切换计时，重复轮询同一帧只检查过期。
          now: sampledAt ?? now,
          shaking: horizonFeed.get().shaking,
          detectorReady: cameraReady && freshPose(unifiedVision.poseReady, sampledAt, now),
          referenceScene: referenceOverlay?.scene ?? null,
          tappedScene: intent === 'smart' ? tappedSmartScene : null,
          personCount: validPoses.length,
          primaryHeightRatio: primaryHeight,
        }),
      );
    };

    syncSmartRoute();
    if (intent !== 'smart' || group < 'E' || referenceOverlay || tappedSmartScene) {
      return;
    }
    const timer = setInterval(syncSmartRoute, 250);
    return () => clearInterval(timer);
  }, [
    horizonFeed,
    intent,
    group,
    modalBlocking,
    referenceOverlay,
    tappedSmartScene,
    unifiedVision.keypoints,
    countdown.active,
    cameraReady,
    unifiedVision.validPoseAt,
    unifiedVision.poseReady,
    unifiedVision.poses,
  ]);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const showBanner = useCallback((message: string) => {
    setBanner(message);
    if (hideBannerTimerRef.current) {
      clearTimeout(hideBannerTimerRef.current);
    }
    hideBannerTimerRef.current = setTimeout(() => {
      setBanner(null);
      hideBannerTimerRef.current = null;
    }, BANNER_MS);
  }, []);

  const [repairing, setRepairing] = useState(false);
  const repairToken = useRef(0);
  const repair = useCallback(async () => {
    const id = ++repairToken.current;
    setRepairing(true);
    try {
      const count = await repairEmbeddings(() => id !== repairToken.current);
      if (count) await library.reload();
      if (id === repairToken.current) Alert.alert(count ? `已补算 ${count} 张参考` : '没有可补算的参考，或场景模型暂不可用');
    } catch { if (id === repairToken.current) Alert.alert('补算未完成，请检查参考副本和模型'); }
    finally { setRepairing(false); }
  }, [library.reload]);

  useEffect(() => {
    if (!appActive || !settingsModalOpen) repairToken.current++;
  }, [appActive, settingsModalOpen]);

  useEffect(() => {
    if (library.indexError) showBanner('私人库读取异常，已保留本地副本');
  }, [library.indexError, showBanner]);

  const handleCameraError = useCallback(
    (error: Error) => {
      if (isTransientCameraError(error)) {
        return;
      }
      if (frameOutput && !disableFrameOutput && !cameraReadyRef.current) {
        setDisableFrameOutput(true);
        showBanner('实时分析启动失败，已切换到普通拍照');
        return;
      }
      showBanner(toUserCameraMessage(error, '相机暂时无法完成这次操作，请再试一次'));
    },
    [disableFrameOutput, frameOutput, showBanner],
  );

  const scheduleHideFocus = (locked: boolean) => {
    if (hideFocusTimerRef.current) {
      clearTimeout(hideFocusTimerRef.current);
      hideFocusTimerRef.current = null;
    }
    if (locked) {
      return;
    }
    hideFocusTimerRef.current = setTimeout(() => {
      setFocus((current) => (current?.locked ? current : null));
    }, 3500);
  };

  const refreshControllerState = useCallback((controller: CameraController | undefined) => {
    if (!controller) {
      return;
    }
    const range = displayZoomRange(controller);
    const presets = supportedZoomPresets(range.min, range.max);
    setAvailableZooms(presets.length > 0 ? presets : [clamp(1, range.min, range.max)]);
    const nextExposureRange = {
      min: controller.device.minExposureBias,
      max: controller.device.maxExposureBias,
      supported: controller.device.supportsExposureBias,
    };
    exposureRangeRef.current = nextExposureRange;
    setExposureRange(nextExposureRange);
  }, []);

  const applyDisplayZoom = useCallback(async (nextDisplayZoom: number) => {
    const controller = cameraRef.current?.controller;
    if (!controller) {
      setDisplayZoom(nextDisplayZoom);
      return;
    }
    const nextNative = nativeZoomForDisplay(controller, nextDisplayZoom);
    setNativeZoom(nextNative);
    setDisplayZoom(nextDisplayZoom);
  }, []);

  const flushExposure = useCallback(async () => {
    if (exposureInFlightRef.current) {
      return;
    }
    const controller = cameraRef.current?.controller;
    if (!controller || !cameraReadyRef.current) {
      return;
    }

    exposureInFlightRef.current = true;
    try {
      while (pendingExposureRef.current != null) {
        const nextBias = pendingExposureRef.current;
        pendingExposureRef.current = null;
        try {
          await controller.setExposureBias(nextBias);
        } catch (error) {
          if (!isTransientCameraError(error)) {
            showBanner(toUserCameraMessage(error, '曝光补偿调节失败'));
          }
        }
      }
    } finally {
      exposureInFlightRef.current = false;
    }
  }, [showBanner]);

  const applyExposure = useCallback(
    (nextBias: number) => {
      const range = exposureRangeRef.current;
      if (!range.supported) {
        return;
      }
      const normalized = normalizeExposureBias(nextBias, range);
      setExposureBias(normalized);
      pendingExposureRef.current = normalized;
      void flushExposure();
    },
    [flushExposure],
  );

  const focusAt = useCallback(
    async (viewX: number, viewY: number, locked: boolean) => {
      const camera = cameraRef.current;
      const size = previewSizeRef.current;
      if (!camera || size.width <= 0 || size.height <= 0) {
        return;
      }

      const seq = ++focusSeqRef.current;
      const nx = clampPoint(viewX / size.width);
      const ny = clampPoint(viewY / size.height);
      const hitPose = freshPose(cameraReadyRef.current, validPoseAtRef.current, Date.now()) &&
        posesRef.current.some((pose) => observePerson(pose) != null && poseContainsTap(pose, nx, ny));
      const subjectMode = tappedSubject(
        referenceOverlayRef.current?.scene ?? intentRef.current, hitPose, locked,
      );
      if (subjectMode) {
        if (intentRef.current === 'smart' && !referenceOverlayRef.current) {
          setTappedSmartScene(subjectMode);
        }
        setLockedSubject({ x: nx, y: ny, mode: subjectMode, selection: seq });
      }
      // G03：原生锁定未确认前不预先显示已锁定，避免虚假状态残留。
      setFocus({ viewX, viewY, locked: false, lockLabel: null });
      scheduleHideFocus(false);

      const caps = resolveLockCapabilities(camera.controller?.device);
      let focusToOk = false;
      let exposureLockOk = false;
      let focusLockOk = false;

      try {
        const modes = meteringModesFor(camera.controller);
        await camera.focusTo(
          { x: viewX, y: viewY },
          {
            responsiveness: 'snappy',
            adaptiveness: locked && caps.canLockAny ? 'locked' : 'continuous',
            autoResetAfter: null,
            ...(modes ? { modes } : {}),
          },
        );
        focusToOk = true;
      } catch (error) {
        if (seq !== focusSeqRef.current) {
          return;
        }
        if (!isTransientCameraError(error)) {
          showBanner(toUserCameraMessage(error, locked ? '锁定失败，请再试一次' : '对焦失败，请再点一次画面'));
        }
        setFocus((current) => (current ? { ...current, locked: false, lockLabel: null } : null));
        return;
      }

      if (seq !== focusSeqRef.current) {
        return;
      }

      if (locked && camera.controller) {
        if (caps.canLockExposure) {
          try {
            await camera.controller.lockCurrentExposure();
            exposureLockOk = true;
          } catch {
            exposureLockOk = false;
          }
        }
        if (seq !== focusSeqRef.current) {
          return;
        }
        if (caps.canLockFocus) {
          try {
            await camera.controller.lockCurrentFocus();
            focusLockOk = true;
          } catch {
            focusLockOk = false;
          }
        }
      }

      if (seq !== focusSeqRef.current) {
        return;
      }

      const outcome = focusLockStatusAfterNative({
        requestedLock: locked,
        canLockExposure: caps.canLockExposure,
        canLockFocus: caps.canLockFocus,
        focusToOk,
        exposureLockOk,
        focusLockOk,
      });
      setFocus({
        viewX,
        viewY,
        locked: outcome.locked,
        lockLabel: outcome.lockLabel,
      });
      scheduleHideFocus(outcome.locked);
      if (outcome.bannerMessage) {
        showBanner(outcome.bannerMessage);
      }
    },
    [showBanner],
  );

  // 取景窗长按永远用于锁定 AE/AF，不承载预览隐藏等歧义手势。
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event: GestureResponderEvent) => {
          const { locationX, locationY } = event.nativeEvent;
          touchRef.current = {
            startX: locationX,
            startY: locationY,
            lastX: locationX,
            lastY: locationY,
            startedAt: Date.now(),
            moved: false,
            longPressFired: false,
            adjustingExposure: false,
            startExposure: exposureBiasRef.current,
          };
          clearLongPressTimer();
          longPressTimerRef.current = setTimeout(() => {
            const session = touchRef.current;
            if (!session || session.moved) {
              return;
            }
            session.longPressFired = true;
            const currentFocus = focusRef.current;
            const nearFocus =
              currentFocus != null &&
              Math.hypot(session.startX - currentFocus.viewX, session.startY - currentFocus.viewY) <=
                EV_HIT_RADIUS;
            const action = resolveLongPressAction({
              hasFocusReticle: currentFocus != null,
              nearFocusReticle: nearFocus,
            });
            if (action === 'lock-ae-af') {
              void focusAt(session.startX, session.startY, true);
            }
          }, LONG_PRESS_MS);
        },
        onPanResponderMove: (event: GestureResponderEvent) => {
          const session = touchRef.current;
          if (!session) {
            return;
          }
          const { locationX, locationY } = event.nativeEvent;
          session.lastX = locationX;
          session.lastY = locationY;
          const dx = locationX - session.startX;
          const dy = locationY - session.startY;
          if (Math.hypot(dx, dy) > TAP_SLOP) {
            session.moved = true;
            clearLongPressTimer();
          }

          const currentFocus = focusRef.current;
          const range = exposureRangeRef.current;
          if (!currentFocus || !range.supported) {
            return;
          }
          const nearFocus =
            Math.hypot(session.startX - currentFocus.viewX, session.startY - currentFocus.viewY) <=
            EV_HIT_RADIUS;
          if (!nearFocus || Math.abs(dy) < Math.abs(dx)) {
            return;
          }
          session.adjustingExposure = true;
          const span = Math.max(range.max - range.min, 1);
          const nextBias = session.startExposure + (-dy / 180) * span;
          applyExposure(nextBias);
        },
        onPanResponderRelease: () => {
          const session = touchRef.current;
          clearLongPressTimer();
          touchRef.current = null;
          if (!session || session.longPressFired || session.adjustingExposure) {
            return;
          }
          if (!session.moved && Date.now() - session.startedAt < LONG_PRESS_MS) {
            void focusAt(session.startX, session.startY, false);
          }
        },
        onPanResponderTerminate: () => {
          clearLongPressTimer();
          touchRef.current = null;
        },
      }),
    [applyExposure, focusAt],
  );

  // 启动加载偏好与有界保存队列。
  useEffect(() => {
    void Promise.all([
      loadCaptureIntent(),
      loadLandscapeTemplate(),
      loadAspectRatio(),
      loadGuideVisibility(),
      loadHapticsEnabled(),
    ]).then(([storedIntent, storedTemplate, storedAspect, storedGuides, storedHaptics]) => {
      setIntent(storedIntent);
      setLandscapeTemplate(storedTemplate);
      setAspectRatio(storedAspect);
      setGuideVisibility(storedGuides);
      setHapticsEnabled(storedHaptics);
      setPrefsReady(true);
    });
  }, []);

  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;
    void getCaptureQueueController().then((controller) => {
      if (!active) {
        return;
      }
      queueControllerRef.current = controller;
      unsubscribe = controller.subscribe((records) => {
        setQueueRecords(records);
      });
      return controller.drain();
    }).catch(() => {
      if (!active) return;
      queueFailed.current = !queueControllerRef.current;
      showBanner('保存队列读取失败，请检查存储空间后按快门重试');
    });

    return () => {
      active = false;
      unsubscribe?.();
      queueControllerRef.current = null;
    };
  }, [queueAttempt, showBanner]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const nextActive = nextState === 'active';
      setAppActive(nextActive);
      if (!nextActive) {
        setCleanPreviewHeld(false);
        setComparingOriginal(false);
        setCountdown((current) => cancelCountdown(current));
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (countdown.active) {
        setCountdown((current) => cancelCountdown(current));
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [countdown.active]);

  useEffect(() => {
    if (modalBlocking) {
      setCountdown((current) => cancelCountdown(current));
    }
  }, [modalBlocking]);

  useEffect(() => {
    return () => {
      clearLongPressTimer();
      if (hideFocusTimerRef.current) {
        clearTimeout(hideFocusTimerRef.current);
      }
      if (hideBannerTimerRef.current) {
        clearTimeout(hideBannerTimerRef.current);
      }
    };
  }, []);

  const executeCapture = useCallback(async () => {
    if (capturingRef.current) {
      return;
    }
    capturingRef.current = true;
    setCapturing(true);
    setBanner(null);
    if (hideBannerTimerRef.current) {
      clearTimeout(hideBannerTimerRef.current);
      hideBannerTimerRef.current = null;
    }

    const frozenAspect = aspectRatioRef.current;
    const frozenLandscape = isLandscapeRef.current;
    const frozenTargetAspect = previewAspectValue(frozenAspect, frozenLandscape);
    const frozenZoom = displayZoomRef.current;

    try {
      const controller = queueControllerRef.current;
      if (!controller) {
        if (queueFailed.current) {
          queueFailed.current = false;
          setQueueAttempt((value) => value + 1);
        }
        showBanner('保存队列正在准备，请稍后再试');
        return;
      }
      const reason = captureBlockReason({
        active: appActive && AppState.currentState === 'active' && !modalBlocking,
        cameraReady: hasPermission && cameraReadyRef.current && !!cameraRef.current,
        hasSlot: canReserveSlot(controller.snapshot()),
        availableBytes: Paths.availableDiskSpace,
      });
      if (reason) {
        showBanner(reason);
        return;
      }
      const photo = await photoOutput.capturePhotoToFile({ flashMode: 'off' }, {});
      const shotId = `shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const relativePath = await stageCapturedPhoto(shotId, photo.filePath);
      const record: CaptureShotRecord = {
        shotId,
        status: 'queued',
        relativePath,
        aspectRatio: frozenAspect,
        isLandscape: frozenLandscape,
        targetAspect: frozenTargetAspect,
        zoom: frozenZoom,
        createdAtMs: Date.now(),
        cropFallback: false,
      };
      try {
        await controller.enqueue(record);
      } catch {
        showBanner('照片登记失败，请检查空间并重启，在最近拍摄中核对');
        return;
      }
      setThumbnailUri(resolveQueuedShotUri(relativePath));
      void controller.drain().catch(() => showBanner('保存中断，请查看最近拍摄'));
    } catch (error) {
      showBanner(toUserCameraMessage(error, '拍照或暂存失败，请再试一次'));
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  }, [appActive, hasPermission, modalBlocking, photoOutput, showBanner]);

  const executeCaptureRef = useRef(executeCapture);
  executeCaptureRef.current = executeCapture;

  useEffect(() => {
    if (!countdown.active) {
      return;
    }
    const timer = setInterval(() => {
      const current = countdownRef.current;
      if (!current.active) return;
      const next = tickCountdown(current, Date.now());
      if (next.state.remainingSec !== current.remainingSec || next.fire) {
        setCountdown(() => next.state);
      }
      if (next.fire) void executeCaptureRef.current();
    }, 100);
    return () => clearInterval(timer);
  }, [countdown.active]);

  const onShutterPress = () => {
    if (countdown.active) {
      setCountdown((current) => cancelCountdown(current));
      return;
    }
    if (countdown.setting > 0) {
      if (!canReserveSlot(queueRecordsRef.current)) {
        showBanner('正在保存，请稍候');
        return;
      }
      setCountdown((current) => startCountdown(current, Date.now()));
      return;
    }
    void executeCapture();
  };

  const onPreviewLayout = (event: LayoutChangeEvent) => {
    const nextSize = {
      width: event.nativeEvent.layout.width,
      height: event.nativeEvent.layout.height,
    };
    previewSizeRef.current = nextSize;
    setPreviewSize(nextSize);
  };

  const onCameraStarted = () => {
    cameraReadyRef.current = true;
    setCameraReady(true);
    const controller = cameraRef.current?.controller;
    refreshControllerState(controller);
    if (!controller) {
      return;
    }
    const range = displayZoomRange(controller);
    const startZoom = clamp(1, range.min, range.max);
    void applyDisplayZoom(startZoom);
    void flushExposure();
  };

  const onCameraStopped = () => {
    cameraReadyRef.current = false;
    // 停止会话后，旧镜头迟到的对焦结果不能恢复锁定标记。
    focusSeqRef.current++;
    setFocus(null);
    setCountdown(cancelCountdown);
    setCameraReady(false);
  };

  const onSelectIntent = (nextIntent: CaptureIntent) => {
    setCountdown((current) => cancelCountdown(current));
    setIntent(nextIntent);
    if (nextIntent === 'landscape') setManualPortraitTemplateId(null);
    void saveCaptureIntent(nextIntent);
    setTappedSmartScene(null);
    setLockedSubject(null);
    if (referenceOverlay && nextIntent !== 'smart' && referenceOverlay.scene !== nextIntent) {
      setReferenceOverlay(null);
      setAdjustingGhost(false);
      setManualPortraitTemplateId(null);
    }
  };

  const onSelectLandscapeTemplate = (nextTemplate: LandscapeTemplateId) => {
    setLandscapeTemplate(nextTemplate);
    void saveLandscapeTemplate(nextTemplate);
  };

  const onCycleLandscapeTemplate = (delta: 1 | -1) => {
    const index = LANDSCAPE_TEMPLATES.findIndex((item) => item.id === landscapeTemplate);
    const nextIndex = (index + delta + LANDSCAPE_TEMPLATES.length) % LANDSCAPE_TEMPLATES.length;
    onSelectLandscapeTemplate(LANDSCAPE_TEMPLATES[nextIndex]!.id);
  };

  const onClearLockedSubject = () => {
    setLockedSubject(null);
    setTappedSmartScene(null);
  };

  const onSelectAspectRatio = (nextRatio: AspectRatioId) => {
    setAspectRatio(nextRatio);
    void saveAspectRatio(nextRatio);
  };

  const onCycleAspectRatio = () => {
    const index = ASPECT_RATIOS.indexOf(aspectRatio);
    const next = ASPECT_RATIOS[(index + 1) % ASPECT_RATIOS.length] ?? DEFAULT_ASPECT_RATIO;
    onSelectAspectRatio(next);
  };

  const onToggleFlip = () => {
    if (referenceOverlay) {
      setReferenceOverlay((current) =>
        current ? { ...current, flippedHorizontal: !current.flippedHorizontal } : null,
      );
      return;
    }
    setFlippedHorizontal((current) => !current);
  };

  const onEnterReference = (item: TemplateSpec) => {
    setCountdown((current) => cancelCountdown(current));
    setComparingOriginal(false);
    setAdjustingGhost(false);
    setLockedSubject(null);
    setTappedSmartScene(null);

    if (item.mode === 'portrait') {
      setReferenceOverlay({
        templateId: item.id,
        scene: 'portrait',
        support: supportLevelForTemplate(item),
        displayMode: 'outline',
        ghostOpacity: item.source === 'builtin' ? 0.6 : 0.28,
        flippedHorizontal: false,
        offsetX: 0,
        offsetY: 0,
        scale: 1,
      });
      setManualPortraitTemplateId(item.id);
      portraitGuidance.selectTemplate(item.id);
      return;
    }

    setReferenceOverlay({
      templateId: item.id,
      scene: 'landscape',
      support: 'overlayOnly',
      displayMode: 'ghost',
      ghostOpacity: 0.28,
      flippedHorizontal: false,
      offsetX: 0,
      offsetY: 0,
      scale: 1,
    });
    setManualPortraitTemplateId(null);
  };

  const onExitReference = () => {
    setReferenceOverlay(null);
    setComparingOriginal(false);
    setAdjustingGhost(false);
    setTappedSmartScene(null);
    setLockedSubject(null);
    setManualPortraitTemplateId(null);
    portraitGuidance.reRecommend();
  };

  const planItems = () => {
    const seen = new Set<string>();
    return [portraitGuidance.template, ...portraitGuidance.candidates, ...library.portraitTemplates]
      .flatMap(item => {
        if (!item || seen.has(item.id) || item.isHidden || item.id.startsWith('session-')) return [];
        seen.add(item.id);
        const original = library.portraitTemplates.find(t => t.id === item.id);
        return original ? [original] : [];
      });
  };

  const selectPlan = (item: TemplateSpec, offerZoom: boolean) => {
    setPlans(null);
    setManualPortraitTemplateId(item.id);
    portraitGuidance.selectTemplate(item.id);
    const zoom = item.framingSpec.recommendedZoom;
    if (offerZoom && availableZooms.some(value => value === zoom) && Math.abs(displayZoom - zoom) > .1) {
      Alert.alert('调整焦段', `此方案建议使用 ${zoom}×`, [
        {text:'保持当前'}, {text:`切到 ${zoom}×`, onPress: () => void applyDisplayZoom(zoom)},
      ]);
    }
  };
  const stepPlan = (direction: number) => {
    if (referenceOverlay) { portraitHud.openPicker(); return; }
    const items = library.portraitTemplates;
    const index = items.findIndex(t => t.id === portraitGuidance.template?.id);
    const next = items[index < 0 ? 0 : index + direction];
    if (next) selectPlan(next, false);
    else showBanner('没有更多方案');
  };
  const restoreAuto = () => {
    setPlans(null);
    setManualPortraitTemplateId(null);
    portraitGuidance.reRecommend();
  };

  const stepPlanRef = useRef(stepPlan);
  stepPlanRef.current = stepPlan;
  const planPan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_, g) => !referenceOverlayRef.current &&
      Math.abs(g.dx) > 14 && Math.abs(g.dx) > Math.abs(g.dy),
    onPanResponderRelease: (_, g) => {
      if (Math.abs(g.dx) > 36) stepPlanRef.current(g.dx < 0 ? 1 : -1);
    },
  }), []);

  const referenceModal = (
    <PortraitHud
      template={referenceTemplate ?? portraitGuidance.template}
      templates={library.allTemplates}
      collapsed={portraitHud.collapsed}
      inspecting={portraitHud.inspecting}
      pickerOpen={portraitHud.pickerOpen}
      onToggleCollapsed={portraitHud.toggleCollapsed}
      onInspect={portraitHud.inspect}
      onCloseInspect={portraitHud.closeInspect}
      onOpenPicker={() => {
        setCountdown((current) => cancelCountdown(current));
        portraitHud.openPicker();
      }}
      onClosePicker={portraitHud.closePicker}
      recommendMode={portraitGuidance.recommendMode}
      sceneToast={portraitGuidance.sceneToast}
      onCycle={portraitGuidance.cycleTemplate}
      onSelect={(id) => {
        const found = library.allTemplates.find((item) => item.id === id);
        if (found) {
          onEnterReference(found);
        }
      }}
      onReRecommend={() => {
        onExitReference();
        portraitHud.closePicker();
      }}
      onPin={(id) => {
        void library.pinTemplate(id).catch(() => showBanner('无法保存收藏偏好'));
      }}
      onHide={(id) => {
        if (referenceOverlay?.templateId === id) onExitReference();
        else if (manualPortraitTemplateId === id) restoreAuto();
        void library.hideTemplate(id).catch(() => showBanner('无法保存屏蔽偏好'));
      }}
      onDelete={(id) => {
        void library.deleteTemplate(id).then((removed) => {
          if (removed) {
            if (manualPortraitTemplateId === id) restoreAuto();
            if (referenceOverlay?.templateId === id) {
              onExitReference();
            }
            showBanner('已删除个人参考图');
          } else showBanner('该参考来自模板包，可使用屏蔽');
        }).catch(() => showBanner('删除失败，请检查私人参考库'));
      }}
      onImport={() => {
        portraitHud.closePicker();
        setImportOpen(true);
      }}
      onSelectLandscape={(id) => {
        const found = library.allTemplates.find((item) => item.id === id);
        if (found) {
          onEnterReference(found);
        }
      }}
      selectedLandscapeId={referenceOverlay?.scene === 'landscape' ? referenceOverlay.templateId : null}
      showFloatingThumb={false}
    />
  );

  if (!prefsReady) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color="#F5F5F5" />
        <StatusBar style="light" />
      </View>
    );
  }

  if (!hasPermission) {
    const denied = status === 'denied' || status === 'restricted' || !canRequestPermission;
    return (
      <View style={styles.root}>
        <PermissionGate
          denied={denied}
          onRequestPermission={() => void requestPermission()}
          onOpenSettings={() => void Linking.openSettings()}
          onBrowseLibrary={portraitHud.openPicker}
        />
        {referenceModal}
        <ImportFlow
          visible={importOpen}
          onClose={() => setImportOpen(false)}
          onImported={(summary) => {
            void library.reload();
            showBanner(summary);
          }}
        />
      </View>
    );
  }

  if (!device) {
    return (
      <View style={styles.centered}>
        <Text style={styles.permissionTitle}>找不到可用相机</Text>
        <Text style={styles.permissionBody}>这台设备没有可用的后置相机，暂时无法预览。</Text>
        <StatusBar style="light" />
      </View>
    );
  }

  const pendingCount = activeQueueCount(queueRecords);
  const attentionCount = queueRecords.filter(
    (item) => item.status === 'retryable' || item.status === 'needsCheck',
  ).length;
  const fittedPreview = fitPreviewFrame(previewBounds, previewAspect);
  const landscapeHint =
    landscapeGuidance.snapshot.step?.satisfied && landscapeGuidance.shotAdvice
      ? landscapeGuidance.shotAdvice
      : (landscapeGuidance.snapshot.step?.message ?? null);
  const lostSubject = unifiedVision.tracking === 'missing' || unifiedVision.tracking === 'reselect';
  const needsSelection = unifiedVision.tracking === 'multiple' || (intent === 'smart' && smartRoute.ambiguousMultiPerson);
  const portraitHint = lostSubject
    ? unifiedVision.tracking === 'missing' ? '等待主角回到画面' : '请重新点选主角'
    : needsSelection
      ? '画面有多人，请点选要拍的主体'
      : (portraitGuidance.snapshot.step?.message ?? portraitGuidance.statusText);
  const currentLandscapeTemplateLabel =
    LANDSCAPE_TEMPLATES.find((item) => item.id === landscapeTemplate)?.label ?? '三分线';

  const smartStatusLabel =
    intent === 'smart'
      ? resolvedScene === 'portrait'
        ? '智能·人像'
        : resolvedScene === 'landscape'
          ? '智能·风景'
          : '智能识别'
      : null;

  const showFloatingThumb =
    overlaysVisible && (Boolean(referenceOverlay && activeReferenceThumb) || (portraitActive && Boolean(activePortraitThumb)));
  const previewThumb = referenceOverlay ? activeReferenceThumb : activePortraitThumb;

  const preview = (
    <View
      style={styles.preview}
      onLayout={(event) => {
        setPreviewBounds({
          width: event.nativeEvent.layout.width,
          height: event.nativeEvent.layout.height,
        });
      }}
    >
      <View
        style={[styles.previewFrame, { width: fittedPreview.width, height: fittedPreview.height }]}
        onLayout={onPreviewLayout}
      >
        <Camera
          ref={cameraRef}
          style={StyleSheet.absoluteFill}
          device={device}
          isActive={appActive && !importOpen}
          outputs={cameraOutputs}
          orientationSource={frameOutput ? 'interface' : 'device'}
          zoom={nativeZoom}
          resizeMode="cover"
          onStarted={onCameraStarted}
          onPreviewStarted={onPreviewStarted}
          onStopped={onCameraStopped}
          onError={handleCameraError}
        />
        <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers} />

        {referenceOverlay && referenceTemplate && (isGhostOnly || adjustingGhost) ? (
          <GhostOverlay
            template={referenceTemplate}
            state={referenceOverlay}
            currentAspectRatio={aspectRatio}
            isLandscape={isLandscape}
            visible={overlaysVisible}
            comparingOriginal={comparingOriginal}
            adjusting={adjustingGhost}
            onChangeTransform={(patch) =>
              setReferenceOverlay((current) => (current ? { ...current, ...patch } : null))
            }
            onSwitchAspect={onSelectAspectRatio}
          />
        ) : null}

        {landscapeActive ? (
          <LandscapeOverlay
            width={previewSize.width}
            height={previewSize.height}
            level={sharedLevel}
            evalResult={landscapeGuidance.evalResult}
            visible={landscapeGuidance.guidesVisible && overlaysVisible}
            alignedVisual={landscapeGuidance.alignedVisual}
            fading={landscapeGuidance.fading}
            hint={landscapeHint}
            direction={
              landscapeGuidance.snapshot.step?.satisfied
                ? null
                : (landscapeGuidance.snapshot.step?.direction ?? null)
            }
            guideOpacity={overlayOpacity}
          />
        ) : null}

        {portraitActive ? (
          <PortraitOverlay
            width={previewSize.width}
            height={previewSize.height}
            level={sharedLevel}
            template={portraitGuidance.template}
            step2={portraitGuidance.step2}
            suppressPose={adjustingGhost || portraitGuidance.shaking || lostSubject || needsSelection}
            visible={(adjustingGhost || portraitGuidance.guidesVisible) && overlaysVisible}
            alignedVisual={portraitGuidance.alignedVisual}
            fading={!adjustingGhost && portraitGuidance.fading}
            showSilhouette={adjustingGhost || portraitGuidance.showSilhouette}
            hint={adjustingGhost ? null : portraitHint}
            direction={
              portraitGuidance.snapshot.step?.satisfied
                ? null
                : (portraitGuidance.snapshot.step?.direction ?? null)
            }
            guideOpacity={overlayOpacity}
            adjustment={referenceOverlay}
            flippedHorizontal={effectivePortraitFlip}
            onSkipPose={adjustingGhost ? undefined : portraitGuidance.skipPose}
          />
        ) : null}

        {sensorActive && overlaysVisible && !portraitActive && !adjustingGhost && <OverheadLevel feed={horizonFeed} haptics={hapticsEnabled} />}
        {overlaysVisible ? (
          <LevelMeter
            level={sharedLevel}
            horizonFeed={horizonFeed}
            landscape={landscapeActive}
          />
        ) : null}

        {intent === 'smart' &&
        resolvedScene === 'unknown' && group >= 'E' &&
        overlaysVisible &&
        !referenceOverlay ? (
          <View pointerEvents="none" style={styles.smartSeekingWrap}>
            <Text style={styles.smartSeekingText}>
              {disableFrameOutput || unifiedVision.waitingTooLong || unifiedVision.consecutiveFailures >= 3
                ? '实时分析暂不可用，仍可拍照或手选参考'
                : smartRoute.ambiguousMultiPerson
                  ? '画面有多人，请点选要拍的主体'
                  : unifiedVision.tooDark
                    ? '光线偏暗，可手动选择拍摄模式'
                    : '正在识别画面，点人物可锁定主角…'}
            </Text>
          </View>
        ) : null}

        {showFloatingThumb ? (
          <View pointerEvents="box-none" style={styles.refOverlayHeader}>
            {previewThumb ? (
              <Pressable onPress={portraitHud.inspect} style={styles.refThumbWrap}>
                <Image source={previewThumb} style={styles.refThumbImage} />
              </Pressable>
            ) : null}

            {referenceOverlay ? (
              <View style={styles.refControlsColumn}>
                <View style={styles.refControlsRow}>
                  {referenceOverlay.scene === 'portrait' ? (
                    <Pressable
                      onPress={() => {
                        setAdjustingGhost(false);
                        setComparingOriginal(false);
                        setReferenceOverlay((current) =>
                          current
                            ? {
                                ...current,
                                displayMode: current.displayMode === 'outline' ? 'ghost' : 'outline',
                              }
                            : null,
                        );
                      }}
                      style={styles.refChip}
                    >
                      <Text style={styles.refChipText}>
                        {referenceOverlay.displayMode === 'outline' ? '切到叠影' : '切到轮廓'}
                      </Text>
                    </Pressable>
                  ) : null}
                  <Pressable onPress={onToggleFlip} style={styles.refChip}>
                    <Text
                      style={[
                        styles.refChipText,
                        referenceOverlay.flippedHorizontal && styles.refChipTextActive,
                      ]}
                    >
                      ⇄ 翻转
                    </Text>
                  </Pressable>
                  <Pressable onPress={onExitReference} style={styles.refChip}>
                    <Text style={styles.refChipText}>退出参考</Text>
                  </Pressable>
                </View>

                {referenceOverlay.displayMode === 'outline' ? (
                  <Pressable style={styles.refChip} onPress={() => setAdjustingGhost(value => !value)}>
                    <Text style={styles.refChipText}>{adjustingGhost ? '完成微调' : '微调轮廓'}</Text>
                  </Pressable>
                ) : (
                  <View style={styles.refControlsRow}>
                    {GHOST_OPACITY_PRESETS.map((preset) => {
                      const active = Math.abs(referenceOverlay.ghostOpacity - preset) < 0.03;
                      return (
                        <Pressable
                          key={preset}
                          onPress={() =>
                            setReferenceOverlay((current) =>
                              current ? { ...current, ghostOpacity: preset } : null,
                            )
                          }
                          style={[styles.opacityChip, active && styles.opacityChipActive]}
                        >
                          <Text
                            style={[
                              styles.opacityChipText,
                              active && styles.opacityChipTextActive,
                            ]}
                          >
                            {Math.round(preset * 100)}%
                          </Text>
                        </Pressable>
                      );
                    })}
                    <Pressable
                      onPressIn={() => setComparingOriginal(true)}
                      onPressOut={() => setComparingOriginal(false)}
                      style={styles.refChip}
                    >
                      <Text style={styles.refChipText}>按住对比</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => setAdjustingGhost((current) => !current)}
                      style={[styles.refChip, adjustingGhost && styles.refChipActive]}
                    >
                      <Text
                        style={[styles.refChipText, adjustingGhost && styles.refChipTextActive]}
                      >
                        {adjustingGhost ? '完成微调' : '微调'}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>
            ) : portraitGuidance.sceneToast ? (
              <View pointerEvents="none" style={styles.sceneToastPill}>
                <Text style={styles.sceneToastText}>{portraitGuidance.sceneToast}</Text>
              </View>
            ) : null}
          </View>
        ) : null}

        {focus ? (
          <FocusReticle
            focus={focus}
            exposureBias={exposureBias}
            exposureSupported={exposureRange.supported}
          />
        ) : null}

        {banner ? (
          <View pointerEvents="none" style={styles.banner}>
            <Text style={styles.bannerText} numberOfLines={3}>
              {banner}
            </Text>
          </View>
        ) : null}

        {countdown.active ? (
          <Pressable
            onPress={() => setCountdown((current) => cancelCountdown(current))}
            style={[StyleSheet.absoluteFill, styles.countdownOverlay]}
          >
            <Text style={styles.countdownNumber}>{countdown.remainingSec}</Text>
            <Text style={styles.countdownCancel}>轻点画面取消倒计时</Text>
          </Pressable>
        ) : null}

        <DiagnosticsHud
          visible={diagnosticsVisible}
          diagnostics={{ ...unifiedVision.diagnostics, group }}
          previewMs={previewMs}
          visionActive={group >= 'C' && visionEngineEnabled && !visionSamplingPaused}
          sampleHz={unifiedVision.sampleHz}
          failures={unifiedVision.consecutiveFailures}
        />

        {landscapeActive ? (
          <ScoreRing
            score={landscapeGuidance.snapshot.compositionScore}
            visible={overlaysVisible && landscapeGuidance.guidesVisible}
          />
        ) : null}

        <View pointerEvents="box-none" style={styles.zoomOverlayBar}>
          {availableZooms.map((preset) => {
            const selected = Math.abs(displayZoom - preset) < 0.08;
            return (
              <Pressable
                key={preset}
                onPress={() => void applyDisplayZoom(preset)}
                style={[styles.zoomChip, selected && styles.zoomChipSelected]}
              >
                <Text style={[styles.zoomChipText, selected && styles.zoomChipTextSelected]}>
                  {formatZoomLabel(preset)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );

  const toolbar = (
    <View
      style={[
        styles.toolbar,
        isLandscape ? styles.toolbarLandscape : styles.toolbarPortrait,
        {
          paddingTop: isLandscape ? 8 : Math.max(insets.top, 8),
          paddingLeft: Math.max(insets.left, 12),
          paddingRight: Math.max(insets.right, 12),
        },
      ]}
    >
      <View style={styles.toolbarGroup}>
        <Pressable
          onPress={() =>
            setCountdown((current) => ({
              ...cancelCountdown(current),
              setting: nextCountdownSetting(current.setting),
            }))
          }
          style={[styles.toolChip, countdown.setting > 0 && styles.toolChipActive]}
        >
          <Text style={[styles.toolChipText, countdown.setting > 0 && styles.toolChipTextActive]}>
            {countdownLabel(countdown.setting)}
          </Text>
        </Pressable>

        <Pressable onPress={onCycleAspectRatio} style={styles.toolChip}>
          <Text style={styles.toolChipText}>画幅 {aspectRatio}</Text>
        </Pressable>
      </View>

      <View style={styles.statusCenter}>
        {smartStatusLabel ? <Text style={styles.smartBadge}>{smartStatusLabel}</Text> : null}
        {focus?.locked ? (
          <Text style={styles.lockBadge}>{focus.lockLabel ?? 'AE/AF 锁定'}</Text>
        ) : null}
      </View>

      <View style={styles.toolbarGroup}>
        <Pressable
          onPress={() => {
            const next = nextGuideVisibility(guideVisibility);
            setGuideVisibility(next);
            void saveGuideVisibility(next);
          }}
          onLongPress={() => setCleanPreviewHeld(true)}
          onPressOut={() => setCleanPreviewHeld(false)}
          delayLongPress={240}
          style={[styles.toolChip, cleanPreviewHeld && styles.toolChipActive]}
        >
          <Text style={[styles.toolChipText, cleanPreviewHeld && styles.toolChipTextActive]}>
            {cleanPreviewHeld ? '纯净预览' : guideVisibilityLabel(guideVisibility)}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => {
            setCountdown((current) => cancelCountdown(current));
            setSettingsModalOpen(true);
          }}
          style={styles.toolChip}
        >
          <Text style={styles.toolChipText}>更多</Text>
        </Pressable>
      </View>
    </View>
  );

  const planStrip = (
    <View style={[styles.planRow, isLandscape && styles.planColumn]}>
      {resolvedScene === 'portrait' || referenceOverlay?.scene === 'portrait' ? (
        <>
          <Pressable
            onPress={() => stepPlan(-1)}
            style={styles.arrowBtn}
          >
            <Text style={styles.arrowBtnText}>‹</Text>
          </Pressable>
          <View {...planPan.panHandlers} style={styles.planPill}>
          <Pressable hitSlop={8} onPress={() => referenceOverlay ? portraitHud.openPicker() : setPlans(planItems())}>
            <Text style={styles.planPillText} numberOfLines={1}>
              {formatPlanLabel(
                referenceTemplate ?? portraitGuidance.template,
                referenceOverlay ? 'manual' : portraitGuidance.recommendMode,
              )}
            </Text>
          </Pressable>
          </View>
          <Pressable
            onPress={() => stepPlan(1)}
            style={styles.arrowBtn}
          >
            <Text style={styles.arrowBtnText}>›</Text>
          </Pressable>
          {!referenceOverlay ? (
            <Pressable onPress={onToggleFlip} style={styles.miniActionChip}>
              <Text
                style={[styles.miniActionText, effectivePortraitFlip && styles.miniActionTextActive]}
              >
                ⇄ 翻转
              </Text>
            </Pressable>
          ) : null}
          {!referenceOverlay && portraitGuidance.recommendMode === 'manual' ? (
            <Pressable onPress={restoreAuto} style={styles.miniActionChip}>
              <Text style={styles.miniActionText}>自动</Text>
            </Pressable>
          ) : null}
        </>
      ) : landscapeScene === 'subject' && !referenceOverlay ? (
        <>
          <Pressable onPress={() => onCycleLandscapeTemplate(-1)} style={styles.arrowBtn}>
            <Text style={styles.arrowBtnText}>‹</Text>
          </Pressable>
          <View style={styles.planPill}>
            <Text style={styles.planPillText}>{currentLandscapeTemplateLabel}</Text>
          </View>
          <Pressable onPress={() => onCycleLandscapeTemplate(1)} style={styles.arrowBtn}>
            <Text style={styles.arrowBtnText}>›</Text>
          </Pressable>
        </>
      ) : (
        <View style={styles.planPillMuted}>
          <Text style={styles.planPillMutedText} numberOfLines={1}>
            {referenceOverlay
              ? '风景叠影参考中'
              : resolvedScene === 'landscape'
                ? '纯风光构图 · 点击画面可锁定主体'
                : group < 'E' ? '诊断中 · 姿态已暂停' : unifiedVision.waitingTooLong ? '可手动切换模式' : '智能构图判断中'}
          </Text>
        </View>
      )}

      {lockedSubject || tappedSmartScene ? (
        <Pressable onPress={onClearLockedSubject} style={styles.miniActionChip}>
          <Text style={styles.miniActionText}>取消锁定</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const controls = (
    <View
      style={[
        styles.controls,
        isLandscape ? styles.controlsLandscape : styles.controlsPortrait,
        {
          paddingBottom: isLandscape ? Math.max(insets.bottom, 12) : Math.max(insets.bottom, 16),
          paddingRight: isLandscape ? Math.max(insets.right, 12) : 16,
          paddingLeft: isLandscape ? 12 : 16,
        },
      ]}
    >
      {planStrip}

      <View style={[styles.modeRow, isLandscape && styles.modeColumn]}>
        {(
          [
            { id: 'smart', label: '智能' },
            { id: 'portrait', label: '人像' },
            { id: 'landscape', label: '风景' },
          ] as const
        ).map((item) => {
          const selected = intent === item.id;
          return (
            <Pressable
              key={item.id}
              onPress={() => onSelectIntent(item.id)}
              style={[styles.modeBtn, selected && styles.modeBtnSelected]}
            >
              <Text style={[styles.modeBtnText, selected && styles.modeBtnTextSelected]}>
                {item.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={[styles.shutterRow, isLandscape && styles.shutterColumn]}>
        <Pressable
          onPress={() => {
            setCountdown((current) => cancelCountdown(current));
            setRecentModalOpen(true);
          }}
          style={styles.thumbSlot}
        >
          {thumbnailUri ? (
            <Image source={{ uri: thumbnailUri }} style={styles.thumbnail} />
          ) : (
            <View style={styles.thumbnailPlaceholder} />
          )}
          {pendingCount > 0 || attentionCount > 0 ? (
            <View
              style={[
                styles.queueBadge,
                attentionCount > 0 ? styles.queueBadgeWarn : styles.queueBadgeActive,
              ]}
            >
              <Text style={styles.queueBadgeText}>
                {attentionCount > 0 ? '!' : pendingCount}
              </Text>
            </View>
          ) : null}
        </Pressable>

        <Pressable
          onPress={onShutterPress}
          disabled={capturing}
          style={[styles.shutter, capturing && styles.shutterBusy]}
        >
          <View
            style={[
              styles.shutterInner,
              countdown.active && styles.shutterCountdownInner,
            ]}
          />
        </Pressable>

        <Pressable
          onPress={() => {
            setCountdown((current) => cancelCountdown(current));
            portraitHud.openPicker();
          }}
          style={styles.libraryBtn}
        >
          <Text style={styles.libraryBtnText}>参考库</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <View style={[styles.root, isLandscape && styles.rootLandscape]}>
      <StatusBar style="light" hidden={false} />
      {isLandscape ? (
        <>
          <View style={styles.landscapeMain}>
            {toolbar}
            {preview}
          </View>
          {controls}
        </>
      ) : (
        <>
          {toolbar}
          {preview}
          {controls}
        </>
      )}

      {referenceModal}

      {plans && <PlanPicker items={plans} onClose={() => setPlans(null)} onAuto={restoreAuto}
        onPick={item => selectPlan(item, true)} />}

      <RecentShotsModal
        visible={recentModalOpen}
        records={queueRecords}
        resolveUri={resolveQueuedShotUri}
        onRetry={(shotId) => {
          const controller = queueControllerRef.current;
          if (!controller) {
            return;
          }
          void controller.retry(shotId).then(() => controller.drain())
            .catch(() => showBanner('重试失败，请检查存储空间'));
        }}
        onDiscard={(shotId) => {
          const controller = queueControllerRef.current;
          if (!controller) {
            return;
          }
          void controller.discard(shotId).catch(() => showBanner('清理失败，请检查存储空间'));
        }}
        onOpenSettings={() => void Linking.openSettings()}
        onClose={() => setRecentModalOpen(false)}
      />

      <SettingsModal
        visible={settingsModalOpen}
        guideVisibility={guideVisibility}
        onSelectGuideVisibility={(next) => {
          setGuideVisibility(next);
          void saveGuideVisibility(next);
        }}
        hapticsEnabled={hapticsEnabled}
        onToggleHaptics={(next) => {
          setHapticsEnabled(next);
          void saveHapticsEnabled(next);
        }}
        landscapeTemplate={landscapeTemplate}
        onSelectLandscapeTemplate={onSelectLandscapeTemplate}
        diagnosticsVisible={diagnosticsVisible}
        onToggleDiagnostics={enabled => { setDiagnosticsVisible(enabled); if (!enabled) { setGroup('G'); setProfile('full'); } }}
        group={group}
        onClear={(library.indexError || library.allTemplates.some(t => t.id.startsWith('import-'))) ? () =>
          Alert.alert('清空私人参考？', '删除全部导入的本地副本、缩略图、场景特征和关联偏好。相册原图会保留。', [
            {text:'取消',style:'cancel'},
            {text:'清空',style:'destructive',onPress: () => {
              repairToken.current++;
              void library.clearImported().then(() => {
                if (referenceOverlay?.templateId.startsWith('import-')) onExitReference();
                else if (manualPortraitTemplateId?.startsWith('import-')) restoreAuto();
                Alert.alert('已清空私人参考');
              }).catch(() => Alert.alert('清空未完成，请检查私人库'));
            }},
          ]) : undefined}
        mode={intent} aspect={aspectRatio} repairing={repairing} onRepair={repair}
        pendingCount={library.allTemplates.filter(t => t.embeddingPending && t.overlayUri && t.id.startsWith('import-')).length}
        onGroup={setGroup}
        lite={lite} profile={profile} onProfile={setProfile}
        diagnostics={unifiedVision.diagnostics}
        onRetry={async clear => {
          if (clear) {
            const ok = await clearModelCache().catch(() => false);
            Alert.alert(ok ? '已释放模型缓存' : '暂时无法清理，请稍后再试');
          }
          setDisableFrameOutput(false);
          setRetry(v => v + 1);
          if (!clear) setSettingsModalOpen(false);
        }}
        engineEnabled={visionEngineEnabled}
        paused={visionSamplingPaused}
        ready={unifiedVision.ready}
        poseChecked={unifiedVision.poseChecked}
        sceneChecked={unifiedVision.sceneChecked}
        poseReady={unifiedVision.poseReady}
        sceneReady={unifiedVision.sceneReady}
        degraded={disableFrameOutput}
        consecutiveFailures={unifiedVision.consecutiveFailures}
        onClose={() => setSettingsModalOpen(false)}
      />

      <ImportFlow
        onSession={item => { setSessionItem(item); onEnterReference(item); }}
        visible={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={(summary) => {
          void library.reload();
          showBanner(summary);
        }}
      />
    </View>
  );
}

function fitPreviewFrame(bounds: ViewSize, aspect: number): ViewSize {
  if (bounds.width <= 1 || bounds.height <= 1 || aspect <= 0) {
    return bounds;
  }
  if (bounds.width / bounds.height > aspect) {
    const height = bounds.height;
    return { width: height * aspect, height };
  }
  const width = bounds.width;
  return { width, height: width / aspect };
}

function FocusReticle({
  focus,
  exposureBias,
  exposureSupported,
}: {
  focus: FocusIndicatorState;
  exposureBias: number;
  exposureSupported: boolean;
}) {
  return (
    <View
      pointerEvents="none"
      style={[
        styles.focusWrap,
        {
          left: focus.viewX - FOCUS_BOX / 2,
          top: focus.viewY - FOCUS_BOX / 2,
        },
      ]}
    >
      <View style={[styles.focusBox, focus.locked && styles.focusBoxLocked]} />
      {exposureSupported ? (
        <View style={styles.evBadge}>
          <Text style={styles.evText}>
            {exposureBias > 0 ? '+' : ''}
            {exposureBias.toFixed(1)}
          </Text>
        </View>
      ) : null}
      {focus.locked ? (
        <Text style={styles.focusLockText}>{focus.lockLabel ?? '锁定'}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  rootLandscape: {
    flexDirection: 'row',
  },
  landscapeMain: {
    flex: 1,
  },
  centered: {
    flex: 1,
    backgroundColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
  },
  toolbar: {
    minHeight: 44,
    backgroundColor: '#000000',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  toolbarPortrait: {
    paddingBottom: 8,
  },
  toolbarLandscape: {
    paddingBottom: 6,
  },
  toolbarGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusCenter: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  smartBadge: {
    color: '#D8D8D8',
    fontSize: 11,
    fontWeight: '600',
  },
  lockBadge: {
    color: '#7DDC8A',
    fontSize: 11,
    fontWeight: '600',
  },
  toolChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: '#1C1C1C',
  },
  toolChipActive: {
    backgroundColor: '#F2C14E',
  },
  toolChipText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
  },
  toolChipTextActive: {
    color: '#111111',
    fontWeight: '700',
  },
  preview: {
    flex: 1,
    backgroundColor: '#000000',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewFrame: {
    width: '100%',
    maxHeight: '100%',
    backgroundColor: '#000000',
    overflow: 'hidden',
  },
  refOverlayHeader: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  refThumbWrap: {
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(245,245,245,0.55)',
  },
  refThumbImage: {
    width: 46,
    height: 62,
  },
  refControlsColumn: {
    flex: 1,
    gap: 6,
  },
  refControlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  refChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderWidth: 1,
    borderColor: 'rgba(245,245,245,0.22)',
  },
  refChipActive: {
    backgroundColor: '#F2C14E',
    borderColor: '#F2C14E',
  },
  refChipText: {
    color: '#F5F5F5',
    fontSize: 11,
    fontWeight: '600',
  },
  refChipTextActive: {
    color: '#111111',
  },
  opacityChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.58)',
  },
  opacityChipActive: {
    backgroundColor: '#F2C14E',
  },
  opacityChipText: {
    color: '#D8D8D8',
    fontSize: 11,
    fontWeight: '600',
  },
  opacityChipTextActive: {
    color: '#111111',
    fontWeight: '700',
  },
  sceneToastPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  sceneToastText: {
    color: '#F5F5F5',
    fontSize: 11,
    fontWeight: '600',
  },
  smartSeekingWrap: {
    position: 'absolute',
    bottom: 56,
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  smartSeekingText: {
    color: '#F5F5F5',
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  countdownOverlay: {
    backgroundColor: 'rgba(0,0,0,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  countdownNumber: {
    color: '#F5F5F5',
    fontSize: 78,
    fontWeight: '700',
  },
  countdownCancel: {
    color: '#F2C14E',
    fontSize: 13,
    fontWeight: '600',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  zoomOverlayBar: {
    position: 'absolute',
    bottom: 10,
    left: 12,
    right: 12,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  zoomChip: {
    minWidth: 44,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.58)',
    alignItems: 'center',
  },
  zoomChipSelected: {
    backgroundColor: '#F2C14E',
  },
  zoomChipText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
  },
  zoomChipTextSelected: {
    color: '#111111',
    fontWeight: '700',
  },
  controls: {
    backgroundColor: '#000000',
  },
  controlsPortrait: {
    paddingTop: 10,
    gap: 12,
  },
  controlsLandscape: {
    width: 176,
    justifyContent: 'center',
    paddingVertical: 12,
    gap: 14,
  },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  planColumn: {
    flexDirection: 'row',
  },
  arrowBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: '#1C1C1C',
  },
  arrowBtnText: {
    color: '#F5F5F5',
    fontSize: 15,
    fontWeight: '700',
  },
  planPill: {
    maxWidth: 190,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: '#1C1C1C',
  },
  planPillText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
  },
  planPillMuted: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: '#141414',
  },
  planPillMutedText: {
    color: '#B8B8B8',
    fontSize: 12,
  },
  miniActionChip: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: '#1C1C1C',
  },
  miniActionText: {
    color: '#D8D8D8',
    fontSize: 11,
    fontWeight: '600',
  },
  miniActionTextActive: {
    color: '#F2C14E',
  },
  modeRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 14,
  },
  modeColumn: {
    flexDirection: 'row',
    gap: 6,
  },
  modeBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
  },
  modeBtnSelected: {
    backgroundColor: '#1F1F1F',
  },
  modeBtnText: {
    color: '#9A9A9A',
    fontSize: 14,
    fontWeight: '600',
  },
  modeBtnTextSelected: {
    color: '#F2C14E',
  },
  shutterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shutterColumn: {
    flexDirection: 'column',
    gap: 14,
  },
  thumbSlot: {
    width: 52,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbnail: {
    width: 52,
    height: 52,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#3A3A3A',
  },
  thumbnailPlaceholder: {
    width: 52,
    height: 52,
    borderRadius: 8,
    backgroundColor: '#1A1A1A',
  },
  queueBadge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  queueBadgeActive: {
    backgroundColor: '#F2C14E',
  },
  queueBadgeWarn: {
    backgroundColor: '#E07A7A',
  },
  queueBadgeText: {
    color: '#111111',
    fontSize: 10,
    fontWeight: '700',
  },
  shutter: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 4,
    borderColor: '#F5F5F5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterBusy: {
    opacity: 0.5,
  },
  shutterInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#F5F5F5',
  },
  shutterCountdownInner: {
    backgroundColor: '#F2C14E',
  },
  libraryBtn: {
    minWidth: 58,
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: '#1C1C1C',
    alignItems: 'center',
  },
  libraryBtnText: {
    color: '#F5F5F5',
    fontSize: 13,
    fontWeight: '600',
  },
  focusWrap: {
    position: 'absolute',
    width: FOCUS_BOX,
    alignItems: 'center',
  },
  focusBox: {
    width: FOCUS_BOX,
    height: FOCUS_BOX,
    borderWidth: 1.5,
    borderColor: '#F2C14E',
  },
  focusBoxLocked: {
    borderColor: '#7DDC8A',
  },
  evBadge: {
    marginTop: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  evText: {
    color: '#F2C14E',
    fontSize: 12,
    fontWeight: '600',
  },
  focusLockText: {
    marginTop: 4,
    color: '#7DDC8A',
    fontSize: 11,
  },
  banner: {
    position: 'absolute',
    left: 16,
    right: 16,
    top: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.68)',
  },
  bannerText: {
    color: '#F5F5F5',
    fontSize: 13,
    textAlign: 'center',
  },
  permissionTitle: {
    color: '#F5F5F5',
    fontSize: 22,
    fontWeight: '600',
    marginBottom: 10,
  },
  permissionBody: {
    color: '#C8C8C8',
    fontSize: 15,
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 20,
  },
});
