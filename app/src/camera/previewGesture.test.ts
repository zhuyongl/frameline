import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  nextGuideVisibility,
  overlayOpacityFor,
  resolveLongPressAction,
} from './previewGesture';

describe('preview long-press and guide visibility', () => {
  it('keeps AE/AF lock when there is no reticle or the press is on the reticle', () => {
    assert.equal(
      resolveLongPressAction({ hasFocusReticle: false, nearFocusReticle: false }),
      'lock-ae-af',
    );
    assert.equal(
      resolveLongPressAction({ hasFocusReticle: true, nearFocusReticle: true }),
      'lock-ae-af',
    );
  });

  it('uses a long-press on empty preview for a temporary clean viewfinder', () => {
    assert.equal(
      resolveLongPressAction({ hasFocusReticle: true, nearFocusReticle: false }),
      'clean-preview',
    );
  });

  it('cycles overlay visibility through full, dim and hidden', () => {
    assert.equal(nextGuideVisibility('full'), 'dim');
    assert.equal(nextGuideVisibility('dim'), 'hidden');
    assert.equal(nextGuideVisibility('hidden'), 'full');
    assert.equal(overlayOpacityFor('dim'), 0.38);
    assert.equal(overlayOpacityFor('hidden'), 0);
  });
});
