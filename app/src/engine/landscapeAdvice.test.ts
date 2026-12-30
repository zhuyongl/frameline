import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { landscapeShotAdvice, scorePercent } from './landscapeAdvice';

describe('landscape shot advice and score', () => {
  it('asks to widen for a zoomed-in grand landscape', () => {
    const advice = landscapeShotAdvice('wide', 2);
    assert.ok(advice);
    assert.match(advice?.message ?? '', /0\.5x/);
  });

  it('asks to move closer or use 2x when a subject is framed too wide', () => {
    const advice = landscapeShotAdvice('subject', 0.5);
    assert.ok(advice);
    assert.match(advice?.message ?? '', /2x/);
  });

  it('turns a 0-1 composition score into a corner percentage', () => {
    assert.equal(scorePercent(0.876), 88);
    assert.equal(scorePercent(null), null);
  });
});
