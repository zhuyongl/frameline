import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  INITIAL_COUNTDOWN_STATE,
  MIN_CAPTURE_BYTES,
  captureBlockReason,
  cancelCountdown,
  nextCountdownSetting,
  startCountdown,
  tickCountdown,
} from './countdown';

describe('countdown state machine', () => {
  it('rechecks session, camera, queue and free space at capture time', () => {
    const ready = { active: true, cameraReady: true, hasSlot: true, availableBytes: MIN_CAPTURE_BYTES };
    assert.equal(captureBlockReason(ready), null);
    for (const change of [
      { active: false }, { cameraReady: false }, { hasSlot: false },
      { availableBytes: MIN_CAPTURE_BYTES - 1 }, { availableBytes: Number.NaN },
    ]) {
      assert.ok(captureBlockReason({ ...ready, ...change }));
    }
  });

  it('cycles 0 -> 3 -> 10 -> 0', () => {
    assert.equal(nextCountdownSetting(0), 3);
    assert.equal(nextCountdownSetting(3), 10);
    assert.equal(nextCountdownSetting(10), 0);
  });

  it('counts down and fires once while preserving session setting', () => {
    let state = { ...INITIAL_COUNTDOWN_STATE, setting: 3 as const };
    state = startCountdown(state, 1000);
    assert.equal(state.active, true);
    assert.equal(state.remainingSec, 3);

    let tick = tickCountdown(state, 2100);
    assert.equal(tick.fire, false);
    assert.equal(tick.state.remainingSec, 2);

    tick = tickCountdown(tick.state, 4000);
    assert.equal(tick.fire, true);
    assert.equal(tick.state.active, false);
    assert.equal(tick.state.setting, 3);
  });

  it('cancels cleanly without firing and keeps setting', () => {
    const started = startCountdown({ ...INITIAL_COUNTDOWN_STATE, setting: 10 }, 500);
    const canceled = cancelCountdown(started);
    assert.equal(canceled.active, false);
    assert.equal(canceled.remainingSec, 0);
    assert.equal(canceled.setting, 10);

    const tickAfterCancel = tickCountdown(canceled, 20000);
    assert.equal(tickAfterCancel.fire, false);
  });
});
