import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { evaluateLandscape, intersectionTargets } from './landscape';
import { INITIAL_LANDSCAPE_FSM, stepLandscapeFsm } from './landscapeFsm';
import { routeLandscapeScene } from '../vision/subjectRoute';

describe('landscape routing and evaluation', () => {
  it('stays quiet while flat, then resumes leveling from fresh readings', () => {
    const base = {
      enabled: true, now: 0, rollDeg: 0, horizonReliable: false,
      shaking: false, scene: 'wide' as const, template: 'thirds' as const, subject: null,
    };
    let state = INITIAL_LANDSCAPE_FSM;
    for (const now of [0, 500, 2000]) {
      const output = stepLandscapeFsm(state, { ...base, now });
      state = output.state;
      assert.equal(output.snapshot.step, null);
      assert.equal(output.snapshot.compositionScore, null);
      assert.equal(output.alignedVisual || output.haptic, false);
    }
    const tilted = stepLandscapeFsm(state, { ...base, now: 2100, horizonReliable: true, rollDeg: 8 });
    assert.equal(tilted.snapshot.step?.id, 'horizon-ccw');
    assert.equal(evaluateLandscape({ ...base, horizonReliable: true, rollDeg: NaN }).aligned, false);
  });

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
