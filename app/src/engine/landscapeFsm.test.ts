import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  ALIGN_FLASH_MS,
  ALIGN_HOLD_MS,
  INITIAL_LANDSCAPE_FSM,
  REALIGN_HOLD_MS,
  stepLandscapeFsm,
} from './landscapeFsm';

const alignedWide = {
  enabled: true,
  rollDeg: 0.2,
  horizonReliable: true,
  shaking: false,
  scene: 'wide' as const,
  template: 'thirds' as const,
  subject: null,
};

describe('landscape guidance state machine', () => {
  it('stays hidden outside landscape mode', () => {
    const output = stepLandscapeFsm(INITIAL_LANDSCAPE_FSM, {
      ...alignedWide,
      enabled: false,
      now: 0,
    });
    assert.equal(output.guidesVisible, false);
    assert.equal(output.snapshot.state, 'IDLE');
  });

  it('turns green, then fades to a clean viewfinder after alignment holds', () => {
    let state = INITIAL_LANDSCAPE_FSM;
    let output = stepLandscapeFsm(state, { ...alignedWide, now: 0 });
    state = output.state;
    output = stepLandscapeFsm(state, { ...alignedWide, now: ALIGN_HOLD_MS });
    assert.equal(output.haptic, true);
    assert.equal(output.alignedVisual, true);
    assert.equal(output.guidesVisible, true);
    state = output.state;
    output = stepLandscapeFsm(state, { ...alignedWide, now: ALIGN_HOLD_MS + ALIGN_FLASH_MS });
    assert.equal(output.state.phase, 'clean');
    assert.equal(output.guidesVisible, false);
    assert.equal(output.snapshot.state, 'CLEAN_CAPTURE');
  });

  it('does not flicker back for a small error, and returns after a large sustained move', () => {
    let state = INITIAL_LANDSCAPE_FSM;
    let output = stepLandscapeFsm(state, { ...alignedWide, now: 0 });
    output = stepLandscapeFsm(output.state, { ...alignedWide, now: ALIGN_HOLD_MS });
    output = stepLandscapeFsm(output.state, {
      ...alignedWide,
      now: ALIGN_HOLD_MS + ALIGN_FLASH_MS,
    });
    assert.equal(output.state.phase, 'clean');

    output = stepLandscapeFsm(output.state, { ...alignedWide, rollDeg: 1.8, now: 2000 });
    assert.equal(output.state.phase, 'clean');

    output = stepLandscapeFsm(output.state, { ...alignedWide, rollDeg: 4.2, now: 2100 });
    assert.equal(output.state.phase, 'clean');
    output = stepLandscapeFsm(output.state, {
      ...alignedWide,
      rollDeg: 4.2,
      now: 2100 + REALIGN_HOLD_MS,
    });
    assert.equal(output.state.phase, 'guiding');
    assert.equal(output.guidesVisible, true);
  });

  it('brings horizon and composition guides back as soon as the scene is too dark', () => {
    let output = stepLandscapeFsm(INITIAL_LANDSCAPE_FSM, { ...alignedWide, now: 0 });
    output = stepLandscapeFsm(output.state, { ...alignedWide, now: ALIGN_HOLD_MS });
    output = stepLandscapeFsm(output.state, {
      ...alignedWide,
      now: ALIGN_HOLD_MS + ALIGN_FLASH_MS,
    });
    assert.equal(output.state.phase, 'clean');

    output = stepLandscapeFsm(output.state, { ...alignedWide, tooDark: true, now: 3000 });
    assert.equal(output.state.phase, 'guiding');
    assert.equal(output.guidesVisible, true);
    assert.equal(output.snapshot.step?.id, 'dark');
  });
});
