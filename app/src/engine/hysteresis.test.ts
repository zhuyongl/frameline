import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { INITIAL_HYSTERESIS_STATE, stepHysteresis } from './hysteresis';

const config = {
  enterThreshold: 1.2,
  exitThreshold: 2.6,
  enterHoldMs: 500,
  exitHoldMs: 600,
};

describe('stepHysteresis', () => {
  it('enters alignment only after the stricter threshold holds', () => {
    let state = INITIAL_HYSTERESIS_STATE;
    state = stepHysteresis(state, 1.0, 0, config);
    assert.equal(state.aligned, false);
    state = stepHysteresis(state, 1.0, 499, config);
    assert.equal(state.aligned, false);
    state = stepHysteresis(state, 1.0, 500, config);
    assert.equal(state.aligned, true);
  });

  it('does not leave alignment for a brief spike inside the wide band', () => {
    let state = { aligned: true, pendingSince: null };
    state = stepHysteresis(state, 2.0, 0, config);
    assert.equal(state.aligned, true);
    state = stepHysteresis(state, 2.8, 10, config);
    assert.equal(state.aligned, true);
    state = stepHysteresis(state, 2.0, 200, config);
    assert.equal(state.aligned, true);
  });

  it('reopens guidance after a sustained large error', () => {
    let state = { aligned: true, pendingSince: null };
    state = stepHysteresis(state, 3.0, 0, config);
    state = stepHysteresis(state, 3.0, 600, config);
    assert.equal(state.aligned, false);
  });
});
