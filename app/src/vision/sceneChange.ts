import type { PortraitGuidePhase } from '../engine/portraitFsm';
import { dotProduct } from './poseRetriever';

export type RecommendMode = 'auto' | 'manual';

export interface SceneChangeState {
  pendingSince: number | null;
  lastRefreshAt: number | null;
}

export const INITIAL_SCENE_CHANGE_STATE: SceneChangeState = {
  pendingSince: null,
  lastRefreshAt: null,
};

/** 低于该相似度并持续一段时间，才视为真正换了场景。 */
// TinyCLIP 初值见 tools/verify_scene.py 的跨类别和同图扰动对照，待实拍校准。
export const SCENE_CHANGE_SIMILARITY = 0.85;
/** 相似度回到该值以上，取消尚未完成的换景判定。 */
export const SCENE_STABLE_SIMILARITY = 0.89;
export const SCENE_CHANGE_HOLD_MS = 1500;
export const SCENE_REFRESH_COOLDOWN_MS = 2500;
export const SCENE_SAMPLE_MS = 1800;
export const SCENE_SEEK_SAMPLE_MS = 600;

export interface SceneChangeInput {
  mode: RecommendMode;
  now: number;
  similarity: number | null;
  shaking: boolean;
  interruptible: boolean;
}

export interface SceneChangeOutput {
  state: SceneChangeState;
  refresh: boolean;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  return dotProduct(a, b);
}

/** 姿势对齐或即将拍摄时不打断用户。 */
export function canRefreshRecommendation(phase: PortraitGuidePhase): boolean {
  return phase === 'idle' || phase === 'step1' || phase === 'hidden';
}

export function stepSceneChange(
  state: SceneChangeState,
  input: SceneChangeInput,
): SceneChangeOutput {
  if (input.mode !== 'auto' || input.similarity == null || !Number.isFinite(input.similarity)) {
    return { state: { ...state, pendingSince: null }, refresh: false };
  }
  if (!input.interruptible) {
    return { state, refresh: false };
  }
  if (input.shaking) {
    return { state: { ...state, pendingSince: null }, refresh: false };
  }
  if (
    state.lastRefreshAt != null &&
    input.now - state.lastRefreshAt < SCENE_REFRESH_COOLDOWN_MS
  ) {
    return { state: { ...state, pendingSince: null }, refresh: false };
  }

  if (input.similarity >= SCENE_STABLE_SIMILARITY) {
    return { state: { ...state, pendingSince: null }, refresh: false };
  }
  if (input.similarity >= SCENE_CHANGE_SIMILARITY) {
    return { state, refresh: false };
  }

  const pendingSince = state.pendingSince ?? input.now;
  if (input.now - pendingSince >= SCENE_CHANGE_HOLD_MS) {
    return {
      state: { pendingSince: null, lastRefreshAt: input.now },
      refresh: true,
    };
  }
  return { state: { ...state, pendingSince }, refresh: false };
}
