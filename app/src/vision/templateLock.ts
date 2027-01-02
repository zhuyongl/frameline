export type TemplateLockSource = 'auto' | 'manual' | 'cycle' | 'fallback';

export interface TemplateLockState {
  lockedTemplateId: string | null;
  candidateIds: string[];
  source: TemplateLockSource | null;
  missingSince: number | null;
}

export const INITIAL_TEMPLATE_LOCK: TemplateLockState = {
  lockedTemplateId: null,
  candidateIds: [],
  source: null,
  missingSince: null,
};

export const SCENE_LEAVE_MS = 3000;

export function lockTemplate(
  state: TemplateLockState,
  templateId: string,
  candidateIds: string[],
  source: TemplateLockSource,
): TemplateLockState {
  return {
    lockedTemplateId: templateId,
    candidateIds: candidateIds.length > 0 ? candidateIds : [templateId],
    source,
    missingSince: null,
  };
}

/** 恢复真实检索时只替换自动兜底，保留手选和换一个的结果。 */
export function needsSceneRanking(state: TemplateLockState): boolean {
  return !state.lockedTemplateId || state.source === 'fallback';
}

export function unlockTemplate(): TemplateLockState {
  return { ...INITIAL_TEMPLATE_LOCK };
}

/** 「换一个」：在当前 Top-3 里轮换；没有候选时保持原锁定。 */
export function cycleLockedTemplate(state: TemplateLockState): TemplateLockState {
  if (!state.lockedTemplateId || state.candidateIds.length === 0) {
    return state;
  }
  const index = state.candidateIds.indexOf(state.lockedTemplateId);
  const nextIndex = index < 0 ? 0 : (index + 1) % state.candidateIds.length;
  const nextId = state.candidateIds[nextIndex] ?? state.lockedTemplateId;
  return {
    ...state,
    lockedTemplateId: nextId,
    source: 'cycle',
    missingSince: null,
  };
}

/**
 * 手选参考只由用户切换或退出。自动候选连续丢失主体 3 秒后可重新匹配。
 * 引导每 80 ms 检查一次，状态不变时复用原对象，避免触发整页更新。
 */
export function noteSubjectPresence(
  state: TemplateLockState,
  hasSubject: boolean,
  now: number,
): TemplateLockState {
  if (!state.lockedTemplateId || state.source === 'manual' || hasSubject) {
    return state.missingSince == null ? state : { ...state, missingSince: null };
  }
  const missingSince = state.missingSince ?? now;
  if (now - missingSince >= SCENE_LEAVE_MS) {
    return unlockTemplate();
  }
  return state.missingSince == null ? { ...state, missingSince } : state;
}
