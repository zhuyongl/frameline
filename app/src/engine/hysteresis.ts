export interface HysteresisConfig {
  /** 误差低于该值并保持 enterHoldMs 后进入对齐。 */
  enterThreshold: number;
  /** 对齐后，误差高于该值并保持 exitHoldMs 才重新引导。 */
  exitThreshold: number;
  enterHoldMs: number;
  exitHoldMs: number;
}

export interface HysteresisState {
  aligned: boolean;
  pendingSince: number | null;
}

export const INITIAL_HYSTERESIS_STATE: HysteresisState = {
  aligned: false,
  pendingSince: null,
};

/**
 * 进严出宽滞回：进入对齐用更严阈值，离开对齐用更宽阈值，并要求持续一段时间。
 */
export function stepHysteresis(
  state: HysteresisState,
  error: number,
  now: number,
  config: HysteresisConfig,
): HysteresisState {
  if (!state.aligned) {
    if (error <= config.enterThreshold) {
      const pendingSince = state.pendingSince ?? now;
      if (now - pendingSince >= config.enterHoldMs) {
        return { aligned: true, pendingSince: null };
      }
      return { aligned: false, pendingSince };
    }
    return { aligned: false, pendingSince: null };
  }

  if (error >= config.exitThreshold) {
    const pendingSince = state.pendingSince ?? now;
    if (now - pendingSince >= config.exitHoldMs) {
      return { aligned: false, pendingSince: null };
    }
    return { aligned: true, pendingSince };
  }
  return { aligned: true, pendingSince: null };
}
