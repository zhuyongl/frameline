import AsyncStorage from '@react-native-async-storage/async-storage';

export interface ReviewConfig {
  baseURL: string;
  apiKey: string;
  model: string;
}

const STORAGE_KEY = 'frameline.reviewConfig';

export const DEFAULT_REVIEW_CONFIG: ReviewConfig = {
  baseURL: 'https://api.openai.com/v1',
  apiKey: '',
  model: 'gpt-4o-mini',
};

function envValue(name: string): string {
  const value = process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

export function reviewConfigFromEnv(): ReviewConfig {
  return {
    baseURL: envValue('EXPO_PUBLIC_FRAMELINE_REVIEW_BASE_URL') || DEFAULT_REVIEW_CONFIG.baseURL,
    apiKey: envValue('EXPO_PUBLIC_FRAMELINE_REVIEW_API_KEY'),
    model: envValue('EXPO_PUBLIC_FRAMELINE_REVIEW_MODEL') || DEFAULT_REVIEW_CONFIG.model,
  };
}

export function normalizeReviewConfig(raw: Partial<ReviewConfig> | null | undefined): ReviewConfig {
  const fallback = reviewConfigFromEnv();
  const baseURL = (raw?.baseURL ?? fallback.baseURL).trim().replace(/\/+$/, '');
  const apiKey = (raw?.apiKey ?? fallback.apiKey).trim();
  const model = (raw?.model ?? fallback.model).trim();
  return {
    baseURL: baseURL || fallback.baseURL,
    apiKey,
    model: model || fallback.model,
  };
}

export async function loadReviewConfig(): Promise<ReviewConfig> {
  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEY);
    if (!stored) {
      return normalizeReviewConfig(reviewConfigFromEnv());
    }
    return normalizeReviewConfig(JSON.parse(stored) as Partial<ReviewConfig>);
  } catch {
    return normalizeReviewConfig(reviewConfigFromEnv());
  }
}

export async function saveReviewConfig(config: ReviewConfig): Promise<void> {
  const normalized = normalizeReviewConfig(config);
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // 点评配置保存失败时不影响拍摄。
  }
}

export function hasReviewApiKey(config: ReviewConfig): boolean {
  return config.apiKey.length > 0;
}
