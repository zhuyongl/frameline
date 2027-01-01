import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { focusLockStatusAfterNative, resolveLockCapabilities } from './focusLock';

describe('focus and exposure lock resolution (G03)', () => {
  it('resolves exact device lock labels', () => {
    assert.equal(resolveLockCapabilities(null).canLockAny, false);
    assert.equal(
      resolveLockCapabilities({ supportsExposureLocking: true, supportsFocusLocking: true }).badgeLabel,
      'AE/AF 锁定',
    );
    assert.equal(
      resolveLockCapabilities({ supportsExposureLocking: true, supportsFocusLocking: false }).badgeLabel,
      'AE 锁定',
    );
    assert.equal(
      resolveLockCapabilities({ supportsExposureLocking: false, supportsFocusLocking: true }).badgeLabel,
      'AF 锁定',
    );
  });

  it('never leaves a fake lock badge when unsupported or when native lock calls fail', () => {
    const unsupported = focusLockStatusAfterNative({
      requestedLock: true,
      canLockExposure: false,
      canLockFocus: false,
      focusToOk: true,
      exposureLockOk: false,
      focusLockOk: false,
    });
    assert.equal(unsupported.locked, false);
    assert.equal(unsupported.lockLabel, null);
    assert.match(unsupported.bannerMessage ?? '', /不支持/);

    const partial = focusLockStatusAfterNative({
      requestedLock: true,
      canLockExposure: true,
      canLockFocus: true,
      focusToOk: true,
      exposureLockOk: true,
      focusLockOk: false,
    });
    assert.equal(partial.locked, true);
    assert.equal(partial.lockLabel, 'AE 锁定');
    assert.match(partial.bannerMessage ?? '', /AE 锁定/);

    const failedAll = focusLockStatusAfterNative({
      requestedLock: true,
      canLockExposure: true,
      canLockFocus: true,
      focusToOk: true,
      exposureLockOk: false,
      focusLockOk: false,
    });
    assert.equal(failedAll.locked, false);
    assert.equal(failedAll.lockLabel, null);
    assert.doesNotMatch(failedAll.bannerMessage ?? '', /已恢复/);

    const focusFailed = focusLockStatusAfterNative({
      requestedLock: true,
      canLockExposure: true,
      canLockFocus: true,
      focusToOk: false,
      exposureLockOk: false,
      focusLockOk: false,
    });
    assert.equal(focusFailed.locked, false);
  });
});
