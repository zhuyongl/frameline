import type { CaptureIntent } from '../types';

export const LEGACY_MODE_KEY = 'frameline.captureMode';
export const CAPTURE_INTENT_KEY = 'frameline.captureIntent';
export const INTENT_MIGRATED_KEY = 'frameline.captureIntentMigrated';

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export function isCaptureIntent(value: string | null | undefined): value is CaptureIntent {
  return value === 'smart' || value === 'portrait' || value === 'landscape';
}

/**
 * 读取常驻拍摄意图，并从旧版 `frameline.captureMode` 无损迁移：
 * - 已有新键直接返回；
 * - 无新键时先读原始旧键：已有 `'portrait'` / `'landscape'` 则保留老用户偏好，无记录的新装默认 `'smart'`；
 * - 读旧键失败时不覆盖旧值，安全回退 `'smart'`。
 */
export async function loadOrMigrateCaptureIntent(storage: KeyValueStorage): Promise<CaptureIntent> {
  let current: string | null = null;
  try {
    current = await storage.getItem(CAPTURE_INTENT_KEY);
  } catch {
    return 'smart';
  }

  if (isCaptureIntent(current)) {
    return current;
  }

  let legacy: string | null = null;
  try {
    legacy = await storage.getItem(LEGACY_MODE_KEY);
  } catch {
    return 'smart';
  }

  const migrated: CaptureIntent =
    legacy === 'portrait' || legacy === 'landscape' ? legacy : 'smart';

  try {
    await storage.setItem(CAPTURE_INTENT_KEY, migrated);
    await storage.setItem(INTENT_MIGRATED_KEY, '1');
  } catch {
    // 持久化失败不阻塞启动，也不篡改旧键。
  }

  return migrated;
}
