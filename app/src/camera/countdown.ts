export type CountdownSetting = 0 | 3 | 10;

export interface CountdownState {
  /** 本次拍摄会话选定的倒计时档位（拍后保留，冷启动归 0）。 */
  setting: CountdownSetting;
  active: boolean;
  endsAtMs: number | null;
  remainingSec: number;
}

export const INITIAL_COUNTDOWN_STATE: CountdownState = {
  setting: 0,
  active: false,
  endsAtMs: null,
  remainingSec: 0,
};

// 为相机输出和持久暂存预留最低空间，实际写入失败仍由交接逻辑处理。
export const MIN_CAPTURE_BYTES = 16 * 1024 * 1024;

export function captureBlockReason(input: {
  active: boolean;
  cameraReady: boolean;
  hasSlot: boolean;
  availableBytes: number;
}): string | null {
  if (!input.active) return '拍摄已中断';
  if (!input.cameraReady) return '相机还未就绪，请稍后再试';
  if (!input.hasSlot) return '正在保存，请稍候';
  if (!Number.isFinite(input.availableBytes) || input.availableBytes < MIN_CAPTURE_BYTES) {
    return '可用存储空间不足或无法读取，请检查后重试';
  }
  return null;
}

export function nextCountdownSetting(current: CountdownSetting): CountdownSetting {
  if (current === 0) {
    return 3;
  }
  if (current === 3) {
    return 10;
  }
  return 0;
}

export function countdownLabel(setting: CountdownSetting): string {
  return setting === 0 ? '定时关' : `${setting}s`;
}

export function startCountdown(state: CountdownState, nowMs: number): CountdownState {
  if (state.setting === 0) {
    return { ...state, active: false, endsAtMs: null, remainingSec: 0 };
  }
  return {
    setting: state.setting,
    active: true,
    endsAtMs: nowMs + state.setting * 1000,
    remainingSec: state.setting,
  };
}

export function tickCountdown(
  state: CountdownState,
  nowMs: number,
): { state: CountdownState; fire: boolean } {
  if (!state.active || state.endsAtMs == null) {
    return { state, fire: false };
  }
  const remainingMs = state.endsAtMs - nowMs;
  if (remainingMs <= 0) {
    // 读秒结束触发拍摄，同时保留本次会话的 setting 档位。
    return {
      state: { setting: state.setting, active: false, endsAtMs: null, remainingSec: 0 },
      fire: true,
    };
  }
  return {
    state: {
      ...state,
      remainingSec: Math.ceil(remainingMs / 1000),
    },
    fire: false,
  };
}

/** 任何中断（手动取消、切后台、换模式、打开参考库、系统返回）都只停止读秒，绝不触发拍摄。 */
export function cancelCountdown(state: CountdownState): CountdownState {
  if (!state.active) {
    return state;
  }
  return {
    setting: state.setting,
    active: false,
    endsAtMs: null,
    remainingSec: 0,
  };
}
