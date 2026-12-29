import AsyncStorage from '@react-native-async-storage/async-storage';

import type { CaptureMode } from '../types';

const CAPTURE_MODE_KEY = 'frameline.captureMode';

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
