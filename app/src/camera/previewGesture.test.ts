import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  nextGuideVisibility,
  overlayOpacityFor,
  resolveLongPressAction,
} from './previewGesture';

describe('preview long-press and guide visibility', () => {
  it('always locks AE/AF on preview long-press regardless of focus reticle state', () => {
    assert.equal(
      resolveLongPressAction({ hasFocusReticle: false, nearFocusReticle: false }),
      'lock-ae-af',
    );
    assert.equal(
      resolveLongPressAction({ hasFocusReticle: true, nearFocusReticle: true }),
      'lock-ae-af',
    );
    assert.equal(
      resolveLongPressAction({ hasFocusReticle: true, nearFocusReticle: false }),
      'lock-ae-af',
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
