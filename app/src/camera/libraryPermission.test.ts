import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ensureLibraryPermission,
  isPermissionGranted,
  type PermissionLike,
} from './libraryPermission';

describe('library permission helper', () => {
  it('recognizes granted, status granted, and limited access privileges', () => {
    assert.equal(isPermissionGranted(null), false);
    assert.equal(isPermissionGranted({ granted: true }), true);
    assert.equal(isPermissionGranted({ granted: false, status: 'granted' }), true);
    assert.equal(isPermissionGranted({ granted: false, accessPrivileges: 'limited' }), true);
    assert.equal(isPermissionGranted({ granted: false, status: 'denied' }), false);
  });

  it('returns granted without calling request when already authorized', async () => {
    let requested = 0;
    const outcome = await ensureLibraryPermission(
      async () => ({ granted: false, accessPrivileges: 'limited', canAskAgain: true }),
      async () => {
        requested += 1;
        return { granted: true };
      },
    );
    assert.deepEqual(outcome, { granted: true, needsSettings: false });
    assert.equal(requested, 0);
  });

  it('requests once when askable and grants if accepted', async () => {
    let requested = 0;
    const outcome = await ensureLibraryPermission(
      async () => ({ granted: false, status: 'undetermined', canAskAgain: true }),
      async () => {
        requested += 1;
        return { granted: true, status: 'granted' };
      },
    );
    assert.deepEqual(outcome, { granted: true, needsSettings: false });
    assert.equal(requested, 1);
  });

  it('returns needsSettings false when denied with canAskAgain true', async () => {
    const outcome = await ensureLibraryPermission(
      async () => ({ granted: false, status: 'undetermined', canAskAgain: true }),
      async () => ({ granted: false, status: 'denied', canAskAgain: true }),
    );
    assert.deepEqual(outcome, { granted: false, needsSettings: false });
  });

  it('returns needsSettings true when first request is permanently denied', async () => {
    const outcome = await ensureLibraryPermission(
      async () => ({ granted: false, status: 'undetermined', canAskAgain: true }),
      async () => ({ granted: false, status: 'denied', canAskAgain: false }),
    );
    assert.deepEqual(outcome, { granted: false, needsSettings: true });
  });

  it('skips request and prompts settings when already permanently denied', async () => {
    let requested = 0;
    const current: PermissionLike = { granted: false, status: 'denied', canAskAgain: false };
    const outcome = await ensureLibraryPermission(
      async () => current,
      async () => {
        requested += 1;
        return { granted: true };
      },
    );
    assert.deepEqual(outcome, { granted: false, needsSettings: true });
    assert.equal(requested, 0);
  });
});
