import AsyncStorage from '@react-native-async-storage/async-storage';

import type { LandscapeTemplateId } from '../engine/landscape';
import type { CaptureMode } from '../types';

const CAPTURE_MODE_KEY = 'frameline.captureMode';
const LANDSCAPE_TEMPLATE_KEY = 'frameline.landscapeTemplate';
const LANDSCAPE_TEMPLATES: LandscapeTemplateId[] = ['thirds', 'symmetry', 'golden', 'leading'];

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
