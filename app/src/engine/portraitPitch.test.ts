import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { portraitPitchAdvice } from './portraitPitch';

describe('portrait pitch advice', () => {
  it('asks for eye-level framing on a half-body shot that is tilted down', () => {
    const advice = portraitPitchAdvice('half', -16, true);
    assert.equal(advice?.message, '手机抬到平视对方');
  });

  it('allows a slight upward angle for environmental portraits', () => {
    assert.equal(portraitPitchAdvice('env', 10, true), null);
    assert.match(portraitPitchAdvice('env', -14, true)?.message ?? '', /仰拍|平视/);
  });

  it('stays quiet when the horizon reading is unreliable', () => {
    assert.equal(portraitPitchAdvice('full', -20, false), null);
  });
});
