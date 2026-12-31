import AsyncStorage from '@react-native-async-storage/async-storage';

import type { LandscapeTemplateId } from '../engine/landscape';
import type { CaptureIntent, CaptureMode } from '../types';
import { DEFAULT_ASPECT_RATIO, isAspectRatioId, type AspectRatioId } from './aspect';
import { CAPTURE_INTENT_KEY, loadOrMigrateCaptureIntent } from './intentMigration';
import type { GuideVisibility } from './previewGesture';

const CAPTURE_MODE_KEY = 'frameline.captureMode';
const LANDSCAPE_TEMPLATE_KEY = 'frameline.landscapeTemplate';
const ASPECT_RATIO_KEY = 'frameline.aspectRatio';
const GUIDE_VISIBILITY_KEY = 'frameline.guideVisibility';
const HAPTICS_ENABLED_KEY = 'frameline.hapticsEnabled';
const LANDSCAPE_TEMPLATES: LandscapeTemplateId[] = ['thirds', 'symmetry', 'golden', 'leading'];
const GUIDE_VISIBILITIES: GuideVisibility[] = ['full', 'dim', 'hidden'];

export async function loadCaptureIntent(): Promise<CaptureIntent> {
  return loadOrMigrateCaptureIntent(AsyncStorage);
}

export async function saveCaptureIntent(intent: CaptureIntent): Promise<void> {
  try {
    await AsyncStorage.setItem(CAPTURE_INTENT_KEY, intent);
    if (intent === 'portrait' || intent === 'landscape') {
      await AsyncStorage.setItem(CAPTURE_MODE_KEY, intent);
    }
  } catch {
    // 记住拍摄意图失败时不影响拍摄。
  }
}

export async function loadHapticsEnabled(): Promise<boolean> {
  try {
    const value = await AsyncStorage.getItem(HAPTICS_ENABLED_KEY);
    return value !== '0';
  } catch {
    return true;
  }
}

export async function saveHapticsEnabled(enabled: boolean): Promise<void> {
  try {
    await AsyncStorage.setItem(HAPTICS_ENABLED_KEY, enabled ? '1' : '0');
  } catch {
    // 记住触感开关失败时不影响拍摄。
  }
}

export async function loadCaptureMode(): Promise<CaptureMode> {
  try {
    const value = await AsyncStorage.getItem(CAPTURE_MODE_KEY);
    return value === 'landscape' ? 'landscape' : 'portrait';
  } catch {
    return 'portrait';
  }
}

export async function saveCaptureMode(mode: CaptureMode): Promise<void> {
  try {
    await AsyncStorage.setItem(CAPTURE_MODE_KEY, mode);
  } catch {
    // 记住上次模式失败时不影响拍摄。
  }
}

export async function loadLandscapeTemplate(): Promise<LandscapeTemplateId> {
  try {
    const value = await AsyncStorage.getItem(LANDSCAPE_TEMPLATE_KEY);
    return LANDSCAPE_TEMPLATES.includes(value as LandscapeTemplateId)
      ? (value as LandscapeTemplateId)
      : 'thirds';
  } catch {
    return 'thirds';
  }
}

export async function saveLandscapeTemplate(template: LandscapeTemplateId): Promise<void> {
  try {
    await AsyncStorage.setItem(LANDSCAPE_TEMPLATE_KEY, template);
  } catch {
    // 记住上次构图失败时不影响拍摄。
  }
}

export async function loadAspectRatio(): Promise<AspectRatioId> {
  try {
    const value = await AsyncStorage.getItem(ASPECT_RATIO_KEY);
    return isAspectRatioId(value) ? value : DEFAULT_ASPECT_RATIO;
  } catch {
    return DEFAULT_ASPECT_RATIO;
  }
}

export async function saveAspectRatio(ratio: AspectRatioId): Promise<void> {
  try {
    await AsyncStorage.setItem(ASPECT_RATIO_KEY, ratio);
  } catch {
    // 记住上次画幅失败时不影响拍摄。
  }
}

export async function loadGuideVisibility(): Promise<GuideVisibility> {
  try {
    const value = await AsyncStorage.getItem(GUIDE_VISIBILITY_KEY);
    return GUIDE_VISIBILITIES.includes(value as GuideVisibility)
      ? (value as GuideVisibility)
      : 'full';
  } catch {
    return 'full';
  }
}

export async function saveGuideVisibility(visibility: GuideVisibility): Promise<void> {
  try {
    await AsyncStorage.setItem(GUIDE_VISIBILITY_KEY, visibility);
  } catch {
    // 记住辅助层状态失败时不影响拍摄。
  }
}
