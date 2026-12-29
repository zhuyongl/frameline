export type TemplateLockSource = 'auto' | 'manual' | 'cycle';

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
 * 已锁定后，短暂丢检不解锁。
 * 离开原场景超过 3 秒才允许重新匹配。
 */
export function noteSubjectPresence(
  state: TemplateLockState,
  hasSubject: boolean,
  now: number,
): TemplateLockState {
  if (!state.lockedTemplateId) {
    return { ...state, missingSince: null };
  }
  if (hasSubject) {
    return { ...state, missingSince: null };
  }
  const missingSince = state.missingSince ?? now;
  if (now - missingSince >= SCENE_LEAVE_MS) {
    return unlockTemplate();
  }
  return { ...state, missingSince };
}
