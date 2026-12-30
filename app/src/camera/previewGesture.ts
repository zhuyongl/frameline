export type LongPressAction = 'lock-ae-af' | 'clean-preview';

/**
 * 长按对焦框附近仍锁定 AE/AF。
 * 已经出现对焦框后，长按空白处改为临时纯取景，避免悄悄拿掉原来的锁定能力。
 */
export function resolveLongPressAction(input: {
  hasFocusReticle: boolean;
  nearFocusReticle: boolean;
}): LongPressAction {
  if (!input.hasFocusReticle || input.nearFocusReticle) {
    return 'lock-ae-af';
  }
  return 'clean-preview';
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
