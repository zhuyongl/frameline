import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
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
import { useLandscapeGuidance } from '../engine/useLandscapeGuidance';
import { usePortraitGuidance } from '../engine/usePortraitGuidance';
import {
  DiagnosticsHud,
  LandscapeOverlay,
  ImportFlow,
  PortraitHud,
  PortraitOverlay,
  ReviewConfigModal,
  ScoreRing,
  usePortraitHudState,
} from '../overlay';
import { thumbSourceFor } from '../storage/builtinTemplates';
import {
  DEFAULT_REVIEW_CONFIG,
  loadReviewConfig,
  missingKeyMessage,
  requestDeepReview,
  ReviewError,
  saveReviewConfig,
  type ReviewConfig,
} from '../services';
import { useTemplateLibrary } from '../storage';
import type { CaptureMode } from '../types';
import { cleanupSnapshot } from '../vision/nativeVision';
import { routeLandscapeScene } from '../vision/subjectRoute';
import {
  ASPECT_RATIOS,
  DEFAULT_ASPECT_RATIO,
  photoResolutionFor,
  previewAspectValue,
  type AspectRatioId,
} from './aspect';
import { compressFrameForReview, cropPhotoToAspect } from './crop';
import { isTransientCameraError, toUserCameraMessage } from './errors';
import { normalizeExposureBias } from './exposure';
import { ensureLibraryPermission } from './libraryPermission';
import {
  getPhotoLibraryPermission,
  requestPhotoLibraryPermission,
  savePhotoToLibrary,
  toFileUri,
} from './media';
import {
  loadAspectRatio,
  loadCaptureMode,
  loadGuideVisibility,
  loadLandscapeTemplate,
  saveAspectRatio,
  saveCaptureMode,
  saveGuideVisibility,
  saveLandscapeTemplate,
} from './persist';
import { usePreviewBrightness } from './usePreviewBrightness';
import {
  guideVisibilityLabel,
  nextGuideVisibility,
  overlayOpacityFor,
  resolveLongPressAction,
  type GuideVisibility,
} from './previewGesture';
import type { FocusIndicatorState, LockedSubjectPoint } from './types';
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
  const pendingExposureRef = useRef<number | null>(null);
  const exposureInFlightRef = useRef(false);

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
  const [mode, setMode] = useState<CaptureMode>('portrait');
  const [modeReady, setModeReady] = useState(false);
  const [landscapeTemplate, setLandscapeTemplate] = useState<LandscapeTemplateId>('thirds');
  const [guideVisibility, setGuideVisibility] = useState<GuideVisibility>('full');
  const [cleanPreviewHeld, setCleanPreviewHeld] = useState(false);
  const [reviewConfig, setReviewConfig] = useState<ReviewConfig>(DEFAULT_REVIEW_CONFIG);
  const [reviewConfigOpen, setReviewConfigOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const library = useTemplateLibrary();
  const [importOpen, setImportOpen] = useState(false);
  const [selectedLandscapeTemplateId, setSelectedLandscapeTemplateId] = useState<string | null>(null);
  const guidesEnabled = guideVisibility !== 'hidden' && !importOpen;
  const overlayOpacity = overlayOpacityFor(guideVisibility);
  const overlaysVisible = guidesEnabled && !cleanPreviewHeld;
  const [libraryDeniedMessage, setLibraryDeniedMessage] = useState<string | null>(null);
  const [libraryNeedsSettings, setLibraryNeedsSettings] = useState(false);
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
  const [manualPortraitTemplateId, setManualPortraitTemplateId] = useState<string | null>(null);
  const [diagnosticsVisible, setDiagnosticsVisible] = useState(false);
  const portraitHud = usePortraitHudState();

  const modeRef = useRef(mode);
  const exposureBiasRef = useRef(exposureBias);
  const exposureRangeRef = useRef(exposureRange);
  const focusRef = useRef(focus);
  modeRef.current = mode;
  exposureBiasRef.current = exposureBias;
  exposureRangeRef.current = exposureRange;
  focusRef.current = focus;

  const landscapeTooDark = usePreviewBrightness({
    enabled: mode === 'landscape' && guidesEnabled && appActive && cameraReady,
    cameraRef,
    cameraReady,
  });
  const landscapeGuidance = useLandscapeGuidance({
    mode,
    lockedSubject,
    template: landscapeTemplate,
    guidesEnabled,
    appActive,
    currentZoom: displayZoom,
    tooDark: landscapeTooDark,
    cameraRef,
    cameraReady,
  });
  const portraitGuidance = usePortraitGuidance({
    mode,
    guidesEnabled,
    appActive,
    cameraRef,
    cameraReady,
    currentZoom: displayZoom,
    lockedSubject,
    manualTemplateId: manualPortraitTemplateId,
    templates: library.portraitTemplates,
  });
  const landscapeScene = routeLandscapeScene(mode, lockedSubject);
  const selectedLandscapeTemplate =
    library.landscapeTemplates.find((item) => item.id === selectedLandscapeTemplateId) ?? null;
  const landscapeThumb = selectedLandscapeTemplate ? thumbSourceFor(selectedLandscapeTemplate) : null;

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

  const handleCameraError = useCallback(
    (error: Error) => {
      if (isTransientCameraError(error)) {
        return;
      }
      showBanner(toUserCameraMessage(error, '相机暂时无法完成这次操作，请再试一次'));
    },
    [showBanner],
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

  const applyDisplayZoom = useCallback(
    async (nextDisplayZoom: number) => {
      const controller = cameraRef.current?.controller;
      if (!controller) {
        setDisplayZoom(nextDisplayZoom);
        return;
      }
      const nextNative = nativeZoomForDisplay(controller, nextDisplayZoom);
      setNativeZoom(nextNative);
      setDisplayZoom(nextDisplayZoom);
    },
    [],
  );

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

      const normalized: LockedSubjectPoint = {
        x: clampPoint(viewX / size.width),
        y: clampPoint(viewY / size.height),
        mode: modeRef.current,
      };
      setLockedSubject(normalized);
      setFocus({ viewX, viewY, locked });
      scheduleHideFocus(locked);

      try {
        const modes = meteringModesFor(camera.controller);
        await camera.focusTo(
          { x: viewX, y: viewY },
          {
            responsiveness: 'snappy',
            adaptiveness: locked ? 'locked' : 'continuous',
            autoResetAfter: null,
            ...(modes ? { modes } : {}),
          },
        );

        if (locked && camera.controller) {
          if (camera.controller.device.supportsExposureLocking) {
            await camera.controller.lockCurrentExposure();
          }
          if (camera.controller.device.supportsFocusLocking) {
            await camera.controller.lockCurrentFocus();
          }
        }
      } catch (error) {
        if (!isTransientCameraError(error)) {
          showBanner(toUserCameraMessage(error, '对焦失败，请再点一次画面'));
        }
      }
    },
    [],
  );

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
            if (action === 'clean-preview') {
              setCleanPreviewHeld(true);
              return;
            }
            void focusAt(session.startX, session.startY, true);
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
          setCleanPreviewHeld(false);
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
          setCleanPreviewHeld(false);
        },
      }),
    [applyExposure, focusAt],
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      setAppActive(nextState === 'active');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    void Promise.all([
      loadCaptureMode(),
      loadLandscapeTemplate(),
      loadAspectRatio(),
      loadGuideVisibility(),
      loadReviewConfig(),
    ]).then(([storedMode, storedTemplate, storedAspect, storedGuides, storedReview]) => {
      setMode(storedMode);
      setLandscapeTemplate(storedTemplate);
      setAspectRatio(storedAspect);
      setGuideVisibility(storedGuides);
      setReviewConfig(storedReview);
      setModeReady(true);
    });
  }, []);

  useEffect(() => {
    if (!hasPermission && canRequestPermission) {
      void requestPermission();
    }
  }, [canRequestPermission, hasPermission, requestPermission]);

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
    setCameraReady(false);
  };

  const onSelectMode = (nextMode: CaptureMode) => {
    setMode(nextMode);
    void saveCaptureMode(nextMode);
    if (nextMode !== 'landscape') {
      setLockedSubject((current) => (current?.mode === 'landscape' ? null : current));
    }
    if (nextMode !== 'portrait') {
      setLockedSubject((current) => (current?.mode === 'portrait' ? null : current));
      setManualPortraitTemplateId(null);
    }
  };

  const onSelectLandscapeTemplate = (nextTemplate: LandscapeTemplateId) => {
    setLandscapeTemplate(nextTemplate);
    void saveLandscapeTemplate(nextTemplate);
  };

  const onClearLockedSubject = () => {
    setLockedSubject(null);
  };

  const onSelectAspectRatio = (nextRatio: AspectRatioId) => {
    setAspectRatio(nextRatio);
    void saveAspectRatio(nextRatio);
  };

  const onDeepReview = async () => {
    if (reviewing) {
      return;
    }
    const camera = cameraRef.current;
    if (!camera) {
      showBanner('相机还没准备好，请稍后再点评');
      return;
    }
    setReviewing(true);
    let snapshotPath: string | null = null;
    try {
      const snapshot = await camera.takeSnapshot();
      snapshotPath = await snapshot.saveToTemporaryFileAsync('jpg', 70);
      const compressed = await compressFrameForReview(snapshotPath);
      const text = await requestDeepReview({
        config: reviewConfig,
        imageBase64: compressed.base64,
        mode,
      });
      showBanner(text);
    } catch (error) {
      if (error instanceof ReviewError) {
        showBanner(error.message);
        if (error.message === missingKeyMessage()) {
          setReviewConfigOpen(true);
        }
        return;
      }
      showBanner('点评失败，请再试一次');
    } finally {
      if (snapshotPath) {
        void cleanupSnapshot(snapshotPath);
      }
      setReviewing(false);
    }
  };

  const onCapture = async () => {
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
    let captured = false;
    try {
      const photo = await photoOutput.capturePhotoToFile({ flashMode: 'off' }, {});
      captured = true;
      const capturedUri = toFileUri(photo.filePath);
      let fileUri = capturedUri;
      try {
        fileUri = await cropPhotoToAspect(capturedUri, previewAspectValue(aspectRatio, isLandscape));
      } catch {
        fileUri = capturedUri;
      }
      setThumbnailUri(fileUri);

      // 只在用户实际保存时检查，也覆盖在系统设置里撤销授权的情况。
      const permission = await ensureLibraryPermission(
        getPhotoLibraryPermission,
        requestPhotoLibraryPermission,
      );
      if (!permission.granted) {
        setLibraryNeedsSettings(permission.needsSettings);
        setLibraryDeniedMessage(
          permission.needsSettings
            ? '相册权限已关闭，请到系统设置中开启后再保存。'
            : '没有相册权限，这张照片还没保存到系统相册。',
        );
        showBanner(
          permission.needsSettings
            ? '相册权限已关闭，请在系统设置中允许保存。'
            : '照片已拍下，但需要相册权限才能保存。',
        );
        return;
      }

      await savePhotoToLibrary(fileUri);
      setLibraryDeniedMessage(null);
      setLibraryNeedsSettings(false);
      showBanner('已保存干净原图');
    } catch (error) {
      showBanner(captured ? '已拍摄，但未能确认相册保存结果。' : toUserCameraMessage(error, '拍照失败，请再试一次'));
    } finally {
      capturingRef.current = false;
      setCapturing(false);
    }
  };

  if (!modeReady) {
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
      <PermissionMessage
        title="需要相机权限"
        body={
          denied
            ? '定格线需要使用相机进行预览和拍照。请到系统设置中允许相机访问。'
            : '定格线需要使用相机进行预览和拍照。'
        }
        actionLabel={denied ? '打开系统设置' : '允许使用相机'}
        onPress={() => {
          if (denied) {
            void Linking.openSettings();
            return;
          }
          void requestPermission();
        }}
      />
    );
  }

  if (!device) {
    return (
      <PermissionMessage
        title="找不到可用相机"
        body="这台设备没有可用的后置相机，暂时无法预览。"
        actionLabel="重试"
        onPress={() => undefined}
      />
    );
  }

  const modeLabel = mode === 'portrait' ? '人像' : '风景';
  const previewAspect = previewAspectValue(aspectRatio, isLandscape);
  const fittedPreview = fitPreviewFrame(previewBounds, previewAspect);
  const landscapeHint =
    landscapeGuidance.snapshot.step?.satisfied && landscapeGuidance.shotAdvice
      ? landscapeGuidance.shotAdvice
      : (landscapeGuidance.snapshot.step?.message ?? null);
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
        outputs={[photoOutput]}
        zoom={nativeZoom}
        resizeMode="cover"
        onStarted={onCameraStarted}
        onStopped={onCameraStopped}
        onError={handleCameraError}
      />
      <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers} />
      {mode === 'landscape' ? (
        <LandscapeOverlay
          width={previewSize.width}
          height={previewSize.height}
          rollDeg={landscapeGuidance.rollDeg}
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
      {mode === 'portrait' ? (
        <>
          <PortraitOverlay
            width={previewSize.width}
            height={previewSize.height}
            rollDeg={portraitGuidance.rollDeg}
            template={portraitGuidance.template}
            step1={portraitGuidance.step1}
            step2={portraitGuidance.step2}
            visible={portraitGuidance.guidesVisible && overlaysVisible}
            alignedVisual={portraitGuidance.alignedVisual}
            fading={portraitGuidance.fading}
            showSilhouette={portraitGuidance.showSilhouette}
            hint={
              portraitGuidance.snapshot.step?.message ??
              portraitGuidance.statusText
            }
            direction={
              portraitGuidance.snapshot.step?.satisfied
                ? null
                : (portraitGuidance.snapshot.step?.direction ?? null)
            }
            guideOpacity={overlayOpacity}
          />
          {overlaysVisible ? (
          <PortraitHud
            template={portraitGuidance.template}
            templates={library.allTemplates}
            collapsed={portraitHud.collapsed}
            inspecting={portraitHud.inspecting}
            pickerOpen={portraitHud.pickerOpen}
            onToggleCollapsed={portraitHud.toggleCollapsed}
            onInspect={portraitHud.inspect}
            onCloseInspect={portraitHud.closeInspect}
            onOpenPicker={portraitHud.openPicker}
            onClosePicker={portraitHud.closePicker}
            recommendMode={portraitGuidance.recommendMode}
            sceneToast={portraitGuidance.sceneToast}
            onCycle={portraitGuidance.cycleTemplate}
            onSelect={(id) => {
              setManualPortraitTemplateId(id);
              portraitGuidance.selectTemplate(id);
            }}
            onReRecommend={() => {
              setManualPortraitTemplateId(null);
              portraitGuidance.reRecommend();
            }}
            onPin={(id) => {
              void library.pinTemplate(id);
            }}
            onHide={(id) => {
              void library.hideTemplate(id);
            }}
            onImport={() => {
              portraitHud.closePicker();
              setImportOpen(true);
            }}
            onSelectLandscape={(id) => {
              setSelectedLandscapeTemplateId(id);
              setMode('landscape');
              void saveCaptureMode('landscape');
            }}
            selectedLandscapeId={selectedLandscapeTemplateId}
          />
          ) : null}
        </>
      ) : (
        <>
          {selectedLandscapeTemplate && landscapeThumb && overlaysVisible ? (
            <View pointerEvents="box-none" style={styles.landscapeRefAnchor}>
              <Image source={landscapeThumb} style={styles.landscapeRefThumb} />
              <Pressable
                onPress={() => setSelectedLandscapeTemplateId(null)}
                style={styles.landscapeRefClear}
              >
                <Text style={styles.landscapeRefClearText}>清除参考</Text>
              </Pressable>
            </View>
          ) : null}
          {portraitHud.pickerOpen ? (
        <PortraitHud
          template={portraitGuidance.template}
          templates={library.allTemplates}
          collapsed
          inspecting={false}
          pickerOpen={portraitHud.pickerOpen}
          onToggleCollapsed={portraitHud.toggleCollapsed}
          onInspect={portraitHud.inspect}
          onCloseInspect={portraitHud.closeInspect}
          onOpenPicker={portraitHud.openPicker}
          onClosePicker={portraitHud.closePicker}
          recommendMode={portraitGuidance.recommendMode}
          sceneToast={null}
          onCycle={portraitGuidance.cycleTemplate}
          onSelect={(id) => {
            setManualPortraitTemplateId(id);
            portraitGuidance.selectTemplate(id);
            setMode('portrait');
            void saveCaptureMode('portrait');
          }}
          onReRecommend={() => {
            setManualPortraitTemplateId(null);
            portraitGuidance.reRecommend();
          }}
          onPin={(id) => {
            void library.pinTemplate(id);
          }}
          onHide={(id) => {
            void library.hideTemplate(id);
          }}
          onImport={() => {
            portraitHud.closePicker();
            setImportOpen(true);
          }}
          onSelectLandscape={(id) => {
            setSelectedLandscapeTemplateId(id);
          }}
          selectedLandscapeId={selectedLandscapeTemplateId}
        />
          ) : null}
        </>
      )}
      {focus ? (
        <FocusReticle
          focus={focus}
          exposureBias={exposureBias}
          exposureSupported={exposureRange.supported}
        />
      ) : null}
      {banner ? (
        <View style={styles.banner}>
          <Text style={styles.bannerText} numberOfLines={3}>
            {banner}
          </Text>
        </View>
      ) : null}
      <DiagnosticsHud
        visible={diagnosticsVisible}
        diagnostics={mode === 'portrait' ? portraitGuidance.diagnostics : null}
        visionActive={mode === 'portrait' && guidesEnabled && appActive}
      />
      {mode === 'landscape' ? (
        <ScoreRing
          score={landscapeGuidance.snapshot.compositionScore}
          visible={overlaysVisible && landscapeGuidance.guidesVisible}
        />
      ) : null}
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
      <Pressable
        onLongPress={() => setDiagnosticsVisible((current) => !current)}
        delayLongPress={520}
        hitSlop={8}
      >
        <Text style={styles.brand}>定格线</Text>
      </Pressable>
      <Text style={styles.modeBadge}>{modeLabel}</Text>
      <View style={styles.landscapeTools}>
        <Pressable
          onPress={() => {
            const next = nextGuideVisibility(guideVisibility);
            setGuideVisibility(next);
            void saveGuideVisibility(next);
          }}
          style={styles.toolChip}
        >
          <Text style={styles.toolChipText}>{guideVisibilityLabel(guideVisibility)}</Text>
        </Pressable>
        <Pressable
          onPress={() => void onDeepReview()}
          onLongPress={() => setReviewConfigOpen(true)}
          delayLongPress={420}
          style={styles.toolChip}
        >
          <Text style={styles.toolChipText}>{reviewing ? '点评中' : '点评'}</Text>
        </Pressable>
        {mode === 'landscape' && landscapeScene === 'subject' ? (
          <Pressable onPress={onClearLockedSubject} style={styles.toolChip}>
            <Text style={styles.toolChipText}>清除主体</Text>
          </Pressable>
        ) : null}
        {mode === 'landscape' ? (
          <Pressable onPress={portraitHud.openPicker} style={styles.toolChip}>
            <Text style={styles.toolChipText}>模板</Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={() => {
            portraitHud.closePicker();
            setImportOpen(true);
          }}
          style={styles.toolChip}
        >
          <Text style={styles.toolChipText}>导入</Text>
        </Pressable>
        {focus?.locked ? <Text style={styles.lockBadge}>AE/AF 锁定</Text> : null}
      </View>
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
      <View style={[styles.zoomRow, isLandscape && styles.zoomColumn]}>
        {ASPECT_RATIOS.map((ratio) => {
          const selected = aspectRatio === ratio;
          return (
            <Pressable
              key={ratio}
              onPress={() => onSelectAspectRatio(ratio)}
              style={[styles.zoomChip, selected && styles.zoomChipSelected]}
            >
              <Text style={[styles.zoomChipText, selected && styles.zoomChipTextSelected]}>{ratio}</Text>
            </Pressable>
          );
        })}
      </View>

      {mode === 'landscape' && landscapeScene === 'subject' ? (
        <View style={[styles.zoomRow, isLandscape && styles.zoomColumn]}>
          {LANDSCAPE_TEMPLATES.map((item) => {
            const selected = landscapeTemplate === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => onSelectLandscapeTemplate(item.id)}
                style={[styles.zoomChip, selected && styles.zoomChipSelected]}
              >
                <Text style={[styles.zoomChipText, selected && styles.zoomChipTextSelected]}>
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      <View style={[styles.zoomRow, isLandscape && styles.zoomColumn]}>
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

      <View style={[styles.shutterRow, isLandscape && styles.shutterColumn]}>
        <View style={styles.thumbSlot}>
          {thumbnailUri ? (
            <Image source={{ uri: thumbnailUri }} style={styles.thumbnail} />
          ) : (
            <View style={styles.thumbnailPlaceholder} />
          )}
        </View>
        <Pressable
          onPress={() => void onCapture()}
          disabled={capturing}
          style={[styles.shutter, capturing && styles.shutterBusy]}
        >
          <View style={styles.shutterInner} />
        </Pressable>
        <Pressable
          onPress={() => onSelectMode(mode === 'portrait' ? 'landscape' : 'portrait')}
          style={styles.modeSwitch}
        >
          <Text style={styles.modeSwitchText}>{mode === 'portrait' ? '风景' : '人像'}</Text>
        </Pressable>
      </View>
      {libraryDeniedMessage ? (
        <View style={styles.libraryHintRow}>
          <Text style={styles.libraryHint}>{libraryDeniedMessage}</Text>
          {libraryNeedsSettings ? (
            <Pressable
              onPress={() => void Linking.openSettings()}
              style={styles.librarySettingsBtn}
            >
              <Text style={styles.librarySettingsText}>打开系统设置</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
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
      <ReviewConfigModal
        visible={reviewConfigOpen}
        config={reviewConfig}
        onClose={() => setReviewConfigOpen(false)}
        onSave={(next) => {
          void saveReviewConfig(next).then(() => {
            setReviewConfig(next);
            setReviewConfigOpen(false);
            showBanner('点评设置已保存');
          });
        }}
      />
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
      {focus.locked ? <Text style={styles.focusLockText}>锁定</Text> : null}
    </View>
  );
}

function PermissionMessage({
  title,
  body,
  actionLabel,
  onPress,
}: {
  title: string;
  body: string;
  actionLabel: string;
  onPress: () => void;
}) {
  return (
    <View style={styles.centered}>
      <Text style={styles.permissionTitle}>{title}</Text>
      <Text style={styles.permissionBody}>{body}</Text>
      <Pressable onPress={onPress} style={styles.permissionButton}>
        <Text style={styles.permissionButtonText}>{actionLabel}</Text>
      </Pressable>
      <StatusBar style="light" />
    </View>
  );
}

const styles = StyleSheet.create({
  landscapeRefAnchor: {
    position: 'absolute',
    top: 10,
    left: 10,
  },
  landscapeRefThumb: {
    width: 54,
    height: 72,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(245,245,245,0.55)',
  },
  landscapeRefClear: {
    marginTop: 6,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  landscapeRefClearText: {
    color: '#F5F5F5',
    fontSize: 11,
    fontWeight: '600',
  },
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
  },
  toolbarPortrait: {
    paddingBottom: 8,
  },
  toolbarLandscape: {
    paddingBottom: 6,
  },
  brand: {
    color: '#F5F5F5',
    fontSize: 16,
    fontWeight: '600',
  },
  modeBadge: {
    color: '#F2C14E',
    fontSize: 14,
    fontWeight: '600',
  },
  lockBadge: {
    color: '#F2C14E',
    fontSize: 12,
  },
  landscapeTools: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toolChip: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: '#1C1C1C',
  },
  toolChipText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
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
  controls: {
    backgroundColor: '#000000',
  },
  controlsPortrait: {
    paddingTop: 12,
    gap: 14,
  },
  controlsLandscape: {
    width: 168,
    justifyContent: 'center',
    paddingVertical: 12,
    gap: 18,
  },
  zoomRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 10,
  },
  zoomColumn: {
    flexDirection: 'column',
    alignItems: 'center',
  },
  zoomChip: {
    minWidth: 48,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: '#1C1C1C',
    alignItems: 'center',
  },
  zoomChipSelected: {
    backgroundColor: '#F2C14E',
  },
  zoomChipText: {
    color: '#F5F5F5',
    fontSize: 13,
    fontWeight: '600',
  },
  zoomChipTextSelected: {
    color: '#111111',
  },
  shutterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  shutterColumn: {
    flexDirection: 'column',
    gap: 16,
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
  modeSwitch: {
    minWidth: 52,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 16,
    backgroundColor: '#1C1C1C',
    alignItems: 'center',
  },
  modeSwitchText: {
    color: '#F5F5F5',
    fontSize: 14,
    fontWeight: '600',
  },
  libraryHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 8,
  },
  libraryHint: {
    color: '#E0A0A0',
    fontSize: 12,
    textAlign: 'center',
  },
  librarySettingsBtn: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#F2C14E',
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  librarySettingsText: {
    color: '#F2C14E',
    fontSize: 12,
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
    bottom: 16,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.62)',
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
  permissionButton: {
    backgroundColor: '#F2C14E',
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 18,
  },
  permissionButtonText: {
    color: '#111111',
    fontSize: 15,
    fontWeight: '600',
  },
});
