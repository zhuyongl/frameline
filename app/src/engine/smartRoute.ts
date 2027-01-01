import type { CaptureIntent, ResolvedScene } from '../types';

export const SMART_ENTER_PORTRAIT_MS = 500;
export const SMART_SWITCH_TO_PORTRAIT_MS = 1500;
export const SMART_ENTER_LANDSCAPE_MS = 800;
export const SMART_SWITCH_TO_LANDSCAPE_MS = 1800;
export const SMART_MIN_PRIMARY_HEIGHT = 0.12;

// 容纳自适应降频，超时后旧画面不能再用于分流或人物点选。
export const POSE_FRESH_MS = 1500;

export function freshPose(ready: boolean, sampledAt: number | null, now: number): boolean {
  return ready && sampledAt != null && now >= sampledAt && now - sampledAt < POSE_FRESH_MS;
}

/** 智能模式缺少可靠静物框时，空白点击只对焦。手动风景模式可显式指定落点。 */
export function tappedSubject(
  intent: CaptureIntent,
  hitPerson: boolean,
  longPress: boolean,
): 'portrait' | 'landscape' | null {
  if (longPress) return null;
  if (intent === 'landscape') return 'landscape';
  return hitPerson ? 'portrait' : null;
}

export interface SmartRouteState {
  scene: ResolvedScene;
  pendingScene: Exclude<ResolvedScene, 'unknown'> | null;
  pendingSince: number | null;
  ambiguousMultiPerson: boolean;
}

export const INITIAL_SMART_ROUTE_STATE: SmartRouteState = {
  scene: 'unknown',
  pendingScene: null,
  pendingSince: null,
  ambiguousMultiPerson: false,
};

export interface SmartRouteInput {
  intent: CaptureIntent;
  now: number;
  shaking: boolean;
  /** 姿态/人物检测模块是否可用。检测失败不能当作无人。 */
  detectorReady: boolean;
  /** 参考复刻时按参考图类别锁定底层场景。 */
  referenceScene?: Exclude<ResolvedScene, 'unknown'> | null;
  /** 用户在智能模式下点选确认的主体场景（人像/静物落点）。 */
  tappedScene?: Exclude<ResolvedScene, 'unknown'> | null;
  /** 当前可见可信人数。 */
  personCount: number;
  /** 主人物占画高比例（personCount >= 1 时有效）。 */
  primaryHeightRatio?: number;
}

/**
 * 智能分流的判定顺序和切换时长见 docs/ARCHITECTURE.md#smart-route。
 * 自动分流只更新内部 ResolvedScene，不改写用户的 CaptureIntent。
 */
export function stepSmartRoute(
  state: SmartRouteState,
  input: SmartRouteInput,
): SmartRouteState {
  if (input.referenceScene) {
    return {
      scene: input.referenceScene,
      pendingScene: null,
      pendingSince: null,
      ambiguousMultiPerson: false,
    };
  }

  if (input.intent === 'portrait' || input.intent === 'landscape') {
    return {
      scene: input.intent,
      pendingScene: null,
      pendingSince: null,
      ambiguousMultiPerson: false,
    };
  }

  if (input.tappedScene) {
    return {
      scene: input.tappedScene,
      pendingScene: null,
      pendingSince: null,
      ambiguousMultiPerson: false,
    };
  }

  if (input.shaking || !input.detectorReady) {
    return INITIAL_SMART_ROUTE_STATE;
  }

  const height = input.primaryHeightRatio ?? 0;
  const hasClearSinglePortrait = input.personCount === 1 && height >= SMART_MIN_PRIMARY_HEIGHT;
  const multiAmbiguous = input.personCount >= 2;

  if (multiAmbiguous) {
    // 多人未点选时不追随最大框切换场景，保持当前稳定判断并标记需要点选。
    return {
      ...state,
      pendingScene: null,
      pendingSince: null,
      ambiguousMultiPerson: true,
    };
  }

  if (hasClearSinglePortrait) {
    const holdMs =
      state.scene === 'landscape' ? SMART_SWITCH_TO_PORTRAIT_MS : SMART_ENTER_PORTRAIT_MS;
    if (state.scene === 'portrait') {
      return {
        scene: 'portrait',
        pendingScene: null,
        pendingSince: null,
        ambiguousMultiPerson: false,
      };
    }
    const since =
      state.pendingScene === 'portrait' && state.pendingSince != null ? state.pendingSince : input.now;
    if (input.now - since >= holdMs) {
      return {
        scene: 'portrait',
        pendingScene: null,
        pendingSince: null,
        ambiguousMultiPerson: false,
      };
    }
    return {
      scene: state.scene,
      pendingScene: 'portrait',
      pendingSince: since,
      ambiguousMultiPerson: false,
    };
  }

  // 无明确单人主角（personCount === 0 或过远小人物）
  if (input.personCount === 0) {
    const holdMs =
      state.scene === 'portrait' ? SMART_SWITCH_TO_LANDSCAPE_MS : SMART_ENTER_LANDSCAPE_MS;
    if (state.scene === 'landscape') {
      return {
        scene: 'landscape',
        pendingScene: null,
        pendingSince: null,
        ambiguousMultiPerson: false,
      };
    }
    const since =
      state.pendingScene === 'landscape' && state.pendingSince != null
        ? state.pendingSince
        : input.now;
    if (input.now - since >= holdMs) {
      return {
        scene: 'landscape',
        pendingScene: null,
        pendingSince: null,
        ambiguousMultiPerson: false,
      };
    }
    return {
      scene: state.scene,
      pendingScene: 'landscape',
      pendingSince: since,
      ambiguousMultiPerson: false,
    };
  }

  // 远景小人物（personCount === 1 但占比太小）：不自动切走，等待点选或持续变化。
  return {
    ...state,
    pendingScene: null,
    pendingSince: null,
    ambiguousMultiPerson: false,
  };
}

/** 轮询同一帧只检查过期，不让等价的分流结果重复触发取景页渲染。 */
export function stableSmartRoute(current: SmartRouteState, input: SmartRouteInput) {
  const next = stepSmartRoute(current, input);
  return current.scene === next.scene && current.pendingScene === next.pendingScene &&
    current.pendingSince === next.pendingSince && current.ambiguousMultiPerson === next.ambiguousMultiPerson
    ? current : next;
}
