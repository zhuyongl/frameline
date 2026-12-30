import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  cropRectForAspect,
  photoResolutionFor,
  previewAspectValue,
} from './aspect';

describe('camera aspect ratios', () => {
  it('keeps 4:3 and 3:4 as labeled, and orients 16:9 with the phone', () => {
    assert.equal(previewAspectValue('4:3', false), 4 / 3);
    assert.equal(previewAspectValue('3:4', true), 3 / 4);
    assert.equal(previewAspectValue('1:1', true), 1);
    assert.equal(previewAspectValue('16:9', false), 9 / 16);
    assert.equal(previewAspectValue('16:9', true), 16 / 9);
  });

  it('asks the photo output for a matching pixel size', () => {
    const portrait = photoResolutionFor('3:4', false);
    assert.ok(portrait.height > portrait.width);
    const square = photoResolutionFor('1:1', false);
    assert.equal(square.width, square.height);
    const wide = photoResolutionFor('16:9', true);
    assert.ok(wide.width > wide.height);
  });

  it('center-crops a 4:3 frame down to 1:1 and leaves a matching frame alone', () => {
    const crop = cropRectForAspect(4000, 3000, 1);
    assert.ok(crop);
    assert.equal(crop?.width, 3000);
    assert.equal(crop?.height, 3000);
    assert.equal(crop?.originX, 500);
    assert.equal(cropRectForAspect(3000, 4000, 3 / 4), null);
  });
});
