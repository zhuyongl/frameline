export interface LockCapabilities {
  canLockExposure: boolean;
  canLockFocus: boolean;
  canLockAny: boolean;
  badgeLabel: string | null;
}

export function resolveLockCapabilities(
  device:
    | {
        supportsExposureLocking?: boolean;
        supportsFocusLocking?: boolean;
      }
    | null
    | undefined,
): LockCapabilities {
  const canLockExposure = Boolean(device?.supportsExposureLocking);
  const canLockFocus = Boolean(device?.supportsFocusLocking);
  const canLockAny = canLockExposure || canLockFocus;
  const badgeLabel =
    canLockExposure && canLockFocus
      ? 'AE/AF 锁定'
      : canLockExposure
        ? 'AE 锁定'
        : canLockFocus
          ? 'AF 锁定'
          : null;
  return {
    canLockExposure,
    canLockFocus,
    canLockAny,
    badgeLabel,
  };
}

export interface FocusLockNativeOutcome {
  locked: boolean;
  lockLabel: string | null;
  bannerMessage: string | null;
}

/**
 * G03：按真实器件支持情况与原生调用结果返回锁定状态，不遗留虚假的 AE/AF 锁定。
 */
export function focusLockStatusAfterNative(input: {
  requestedLock: boolean;
  canLockExposure: boolean;
  canLockFocus: boolean;
  focusToOk: boolean;
  exposureLockOk: boolean;
  focusLockOk: boolean;
}): FocusLockNativeOutcome {
  if (!input.focusToOk) {
    return {
      locked: false,
      lockLabel: null,
      bannerMessage: input.requestedLock ? '锁定失败，请再试一次' : '对焦失败，请再点一次画面',
    };
  }

  if (!input.requestedLock) {
    return { locked: false, lockLabel: null, bannerMessage: null };
  }

  const canAny = input.canLockExposure || input.canLockFocus;
  if (!canAny) {
    return {
      locked: false,
      lockLabel: null,
      bannerMessage: '当前镜头不支持曝光/对焦锁定，仅完成单次对焦',
    };
  }

  const activeExposure = input.canLockExposure && input.exposureLockOk;
  const activeFocus = input.canLockFocus && input.focusLockOk;

  if (!activeExposure && !activeFocus) {
    return {
      locked: false,
      lockLabel: null,
      bannerMessage: 'AE/AF 锁定未生效，请重新点按对焦',
    };
  }

  const lockLabel =
    activeExposure && activeFocus ? 'AE/AF 锁定' : activeExposure ? 'AE 锁定' : 'AF 锁定';
  const partialFailure =
    (input.canLockExposure && !activeExposure) || (input.canLockFocus && !activeFocus);

  return {
    locked: true,
    lockLabel,
    bannerMessage: partialFailure ? `部分能力受限，当前仅${lockLabel}` : null,
  };
}
