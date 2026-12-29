import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { computeHorizonRoll, horizonLineAngleDeg, isHorizonLevel } from './horizon';

describe('computeHorizonRoll', () => {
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
});
