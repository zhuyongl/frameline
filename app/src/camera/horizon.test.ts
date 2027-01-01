import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  AdaptiveRollFilter,
  EmaFilter,
  computeHorizonRoll,
  computePitchDeg,
  horizonLineAngleDeg,
  isHorizonLevel,
} from './horizon';

describe('computeHorizonRoll', () => {
  it('does not oscillate near flat or accept invalid gravity', () => {
    const near = { x: 0, y: -2.6, z: -9.4 };
    assert.equal(computeHorizonRoll(near, false).reliable, false);
    assert.equal(computeHorizonRoll(near, true).reliable, true);
    assert.equal(computeHorizonRoll({ ...near, z: 0 }).reliable, false);
    assert.equal(computeHorizonRoll({ ...near, y: -3.1 }, false).reliable, true);
  });
  it('reports near-zero roll when held upright in portrait', () => {
    const reading = computeHorizonRoll({ x: 0, y: -9.8, z: 0 });
    assert.equal(reading.hold, 'portrait');
    assert.equal(reading.reliable, true);
    assert.ok(Math.abs(reading.rollDeg) < 0.2);
  });

  it('reports positive roll when the right side drops in portrait', () => {
    const reading = computeHorizonRoll({ x: 1.7, y: -9.65, z: 0 });
    assert.equal(reading.hold, 'portrait');
    assert.ok(reading.rollDeg > 5);
  });

  it('stays near zero in left and right landscape holds', () => {
    const left = computeHorizonRoll({ x: -9.8, y: 0, z: 0 });
    const right = computeHorizonRoll({ x: 9.8, y: 0, z: 0 });
    assert.equal(left.hold, 'landscape-left');
    assert.equal(right.hold, 'landscape-right');
    assert.ok(Math.abs(left.rollDeg) < 0.2);
    assert.ok(Math.abs(right.rollDeg) < 0.2);
  });

  it('marks a flat phone as unreliable', () => {
    const reading = computeHorizonRoll({ x: 0.2, y: 0.1, z: -9.8 });
    assert.equal(reading.reliable, false);
  });

  it('treats ±1.2° as level and draws the horizon opposite to roll', () => {
    assert.equal(isHorizonLevel(1.1, 1.2), true);
    assert.equal(isHorizonLevel(1.3, 1.2), false);
    assert.equal(horizonLineAngleDeg(4), -4);
  });

  it('reports near-zero pitch when held upright, and positive pitch when looking up', () => {
    assert.ok(Math.abs(computePitchDeg({ x: 0, y: -9.8, z: 0 })) < 0.2);
    assert.ok(computePitchDeg({ x: 0, y: -8.6, z: 4.6 }) > 20);
    assert.ok(computePitchDeg({ x: 0, y: -8.6, z: -4.6 }) < -20);
    assert.ok(computeHorizonRoll({ x: 0, y: -9.8, z: 0 }).pitchDeg === 0);
  });

  it('converges faster on large steps with AdaptiveRollFilter than EmaFilter(0.18)', () => {
    const legacy = new EmaFilter(0.18);
    const adaptive = new AdaptiveRollFilter();
    legacy.next(10);
    adaptive.next(10);
    let legacyVal = 10;
    let adaptiveVal = 10;
    for (let i = 0; i < 4; i += 1) {
      legacyVal = legacy.next(0);
      adaptiveVal = adaptive.next(0);
    }
    assert.ok(Math.abs(adaptiveVal) < Math.abs(legacyVal) * 0.5);
    adaptive.reset();
    assert.equal(adaptive.next(4), 4);
  });
});
