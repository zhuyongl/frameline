import AsyncStorage from '@react-native-async-storage/async-storage';

export interface TemplatePrefs {
  pinnedIds: string[];
  hiddenIds: string[];
}

const STORAGE_KEY = 'frameline.templatePrefs';

export const EMPTY_TEMPLATE_PREFS: TemplatePrefs = {
  pinnedIds: [],
  hiddenIds: [],
};

function uniqueIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) {
    return [];
  }
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0))];
}

export function normalizeTemplatePrefs(raw: unknown): TemplatePrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...EMPTY_TEMPLATE_PREFS };
  }
  const record = raw as Record<string, unknown>;
  return {
    pinnedIds: uniqueIds(record.pinnedIds),
    hiddenIds: uniqueIds(record.hiddenIds),
  };
}

export async function loadTemplatePrefs(): Promise<TemplatePrefs> {
  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEY);
    return stored ? normalizeTemplatePrefs(JSON.parse(stored)) : { ...EMPTY_TEMPLATE_PREFS };
  } catch {
    return { ...EMPTY_TEMPLATE_PREFS };
  }
}

export async function saveTemplatePrefs(prefs: TemplatePrefs): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeTemplatePrefs(prefs)));
  } catch {
    // 偏好保存失败时不影响拍摄。
  }
}

export function togglePinned(prefs: TemplatePrefs, id: string): TemplatePrefs {
  const pinned = new Set(prefs.pinnedIds);
  if (pinned.has(id)) {
    pinned.delete(id);
  } else {
    pinned.add(id);
  }
  return { ...prefs, pinnedIds: [...pinned] };
}

export function toggleHidden(prefs: TemplatePrefs, id: string): TemplatePrefs {
  const hidden = new Set(prefs.hiddenIds);
  if (hidden.has(id)) {
    hidden.delete(id);
  } else {
    hidden.add(id);
  }
  return {
    pinnedIds: prefs.pinnedIds.filter((item) => item !== id || hidden.has(id) === false),
    hiddenIds: [...hidden],
  };
}

export function removeTemplateFromPrefs(prefs: TemplatePrefs, id: string): TemplatePrefs {
  return {
    pinnedIds: prefs.pinnedIds.filter((item) => item !== id),
    hiddenIds: prefs.hiddenIds.filter((item) => item !== id),
  };
}
