import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluateLandscape, intersectionTargets } from './landscape';
import { routeLandscapeScene } from '../vision/subjectRoute';

describe('landscape routing and evaluation', () => {
  it('treats an unlocked landscape frame as wide scenery', () => {
    assert.equal(routeLandscapeScene('landscape', null), 'wide');
    assert.equal(
      routeLandscapeScene('landscape', { x: 0.4, y: 0.4, mode: 'portrait' }),
      'wide',
    );
  });

  it('uses a landscape tap lock as a clear subject', () => {
    assert.equal(
      routeLandscapeScene('landscape', { x: 0.33, y: 0.33, mode: 'landscape' }),
      'subject',
    );
  });

  it('does not invent a subject target for wide scenery', () => {
    const result = evaluateLandscape({
      rollDeg: 0.2,
      horizonReliable: true,
      shaking: false,
      scene: 'wide',
      template: 'thirds',
      subject: null,
    });
    assert.equal(result.target, null);
    assert.equal(result.aligned, true);
  });

  it('asks the photographer to pan in screen space when the subject is off target', () => {
    const result = evaluateLandscape({
      rollDeg: 0.1,
      horizonReliable: true,
      shaking: false,
      scene: 'subject',
      template: 'thirds',
      subject: { x: 0.82, y: 0.34 },
    });
    assert.equal(result.aligned, false);
    assert.equal(result.step.direction, 'right');
    assert.match(result.step.message, /右转/);
  });

  it('places symmetry on the center and golden ratio off the thirds', () => {
    assert.deepEqual(intersectionTargets('symmetry'), [{ x: 0.5, y: 0.5 }]);
    const golden = intersectionTargets('golden')[0];
    assert.ok(golden);
    assert.ok(Math.abs(golden.x - 1 / 3) > 0.02);
  });

  it('keeps a dark-scene hint instead of treating the frame as aligned', () => {
    const result = evaluateLandscape({
      rollDeg: 0.2,
      horizonReliable: true,
      shaking: false,
      scene: 'wide',
      template: 'thirds',
      subject: null,
      tooDark: true,
    });
    assert.equal(result.aligned, false);
    assert.equal(result.step.id, 'dark');
    assert.match(result.step.message, /曝光|调亮|滑动/);
  });

  it('asks to rotate left when the right side of the phone is down', () => {
    const result = evaluateLandscape({
      rollDeg: 4,
      horizonReliable: true,
      shaking: false,
      scene: 'wide',
      template: 'thirds',
      subject: null,
    });
    assert.equal(result.step.direction, 'rotate_ccw');
    assert.match(result.step.message, /向左旋转/);
  });
});
