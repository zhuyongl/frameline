export type Pressure = 'normal' | 'unknown' | 'warm' | 'hot' | 'memory';
export type LoadTier = 0 | 1 | 2 | 3;
export const LOAD_LABELS = ['完整分析', '暂停场景', '低频姿态', '资源保护'];
export const GROUPS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'] as const;
export type Group = typeof GROUPS[number];
export const GROUP_LABELS = ['仅相机', '辅助绘制', '取帧释放', '亮度预处理', '姿态', '场景检索', '完整拍摄'];
export function workload(group: Group, tier: LoadTier) {
  return {
    guides: group !== 'A', frames: group >= 'C' && tier < 3, brightness: group >= 'D' && tier < 3,
    pose: group >= 'E' && tier < 3, scene: group >= 'F' && tier === 0,
    minInterval: tier === 3 ? 2000 : tier === 2 ? 900 : 0,
    edge: tier >= 2 ? 320 : 480,
  };
}

export interface LoadState { tier: LoadTier; costly: number; healthy: number }
export const INITIAL_LOAD: LoadState = { tier: 0, costly: 0, healthy: 0 };

/** 每个有样本的两秒窗口只记一次。高温或低内存无须等待下个窗口。 */
export function pressureStep(state: LoadState, pressure: Pressure, p95?: number): LoadState {
  if (pressure === 'hot' || pressure === 'memory') return { tier: 3, costly: 0, healthy: 0 };
  const floor = pressure === 'warm' ? 1 : 0;
  if (state.tier < floor) return { tier: 1, costly: 0, healthy: 0 };
  // 资源保护时不取帧。连续三次收到明确的降温信号才恢复低频分析。
  if (state.tier === 3) {
    const healthy = pressure === 'unknown' ? 0 : state.healthy + 1;
    return healthy >= 3 ? { tier: 2, costly: 0, healthy: 0 } : { ...state, healthy };
  }
  if (p95 == null) return state;
  const costly = p95 > 280 ? state.costly + 1 : 0;
  const healthy = p95 < 160 ? state.healthy + 1 : 0;
  if (costly >= 2 && state.tier < 2) return { tier: state.tier === 0 ? 1 : 2, costly: 0, healthy: 0 };
  if (healthy >= 3 && state.tier > floor) return { tier: (state.tier - 1) as LoadTier, healthy: 0, costly: 0 };
  return { tier: state.tier, healthy, costly };
}

export function moduleRetryAt(failures: number, now: number) {
  if (failures >= 6) return Infinity;
  return failures < 3 ? 0 : now + 5000 * 2 ** (failures - 3);
}
