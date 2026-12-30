import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  analyzeRawFrame,
  detectHeadIntrusion,
  nextTooDark,
  type RawFrame,
} from './frameStats';

function solidFrame(width: number, height: number, luma: number): RawFrame {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = luma;
    data[i * 4 + 1] = luma;
    data[i * 4 + 2] = luma;
    data[i * 4 + 3] = 255;
  }
  return { data, width, height, pixelFormat: 'RGBA' };
}

describe('preview frame stats', () => {
  it('marks a very dark frame as too dark and keeps hysteresis', () => {
    const dark = analyzeRawFrame(solidFrame(32, 32, 18));
    assert.equal(dark.tooDark, true);
    assert.equal(nextTooDark(false, 30), true);
    assert.equal(nextTooDark(true, 50), true);
    assert.equal(nextTooDark(true, 70), false);
  });

  it('detects a thin vertical object above the head', () => {
    const frame = solidFrame(40, 40, 180);
    for (let y = 0; y < 16; y += 1) {
      const index = (y * 40 + 20) * 4;
      frame.data[index] = 20;
      frame.data[index + 1] = 20;
      frame.data[index + 2] = 20;
    }
    assert.equal(detectHeadIntrusion(frame, 0.5, 0.4), true);
    assert.equal(detectHeadIntrusion(solidFrame(40, 40, 180), 0.5, 0.4), false);
  });
});
