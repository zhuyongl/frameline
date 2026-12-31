export type LongPressAction = 'lock-ae-af' | 'clean-preview';

/**
 * 无歧义手势规则（Phase 1）：
 * 长按有效预览任意处始终锁定 AE/AF，避免对焦框 3.5 秒自动隐藏后导致手势含义漂移；
 * 临时纯取景改由顶栏 👁 辅助线图标长按触发。
 */
export function resolveLongPressAction(_input?: {
  hasFocusReticle?: boolean;
  nearFocusReticle?: boolean;
}): LongPressAction {
  return 'lock-ae-af';
}

export type GuideVisibility = 'full' | 'dim' | 'hidden';

export function nextGuideVisibility(current: GuideVisibility): GuideVisibility {
  if (current === 'full') {
    return 'dim';
  }
  if (current === 'dim') {
    return 'hidden';
  }
  return 'full';
}

export function guideVisibilityLabel(current: GuideVisibility): string {
  if (current === 'dim') {
    return '调淡辅助';
  }
  if (current === 'hidden') {
    return '显示辅助';
  }
  return '隐藏辅助';
}

export function overlayOpacityFor(current: GuideVisibility): number {
  if (current === 'dim') {
    return 0.38;
  }
  if (current === 'hidden') {
    return 0;
  }
  return 1;
}
