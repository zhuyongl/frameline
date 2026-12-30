import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  BASE_SAMPLE_MS,
  HIGH_LATENCY_MS,
  INITIAL_SAMPLING_STATE,
  MAX_SAMPLE_MS,
  RECOVER_STREAK,
  adaptSamplingInterval,
  noteDroppedFrame,
  noteSkippedFrame,
  resetSamplingState,
  shouldRunMotionSensors,
  shouldRunPortraitVision,
} from './sampling';

describe('shouldRunPortraitVision', () => {
  it('runs only in foreground portrait mode with guides visible', () => {
    assert.equal(
      shouldRunPortraitVision({ mode: 'portrait', guidesEnabled: true, appActive: true }),
      true,
    );
  });

  it('stays idle in landscape, when guides are hidden, or in background', () => {
    assert.equal(
      shouldRunPortraitVision({ mode: 'landscape', guidesEnabled: true, appActive: true }),
      false,
    );
    assert.equal(
      shouldRunPortraitVision({ mode: 'portrait', guidesEnabled: false, appActive: true }),
      false,
    );
    assert.equal(
      shouldRunPortraitVision({ mode: 'portrait', guidesEnabled: true, appActive: false }),
      false,
    );
  });
});

describe('shouldRunMotionSensors', () => {
  it('pauses immediately when guides are hidden or the app backgrounds', () => {
    assert.equal(shouldRunMotionSensors({ guidesEnabled: true, appActive: true }), true);
    assert.equal(shouldRunMotionSensors({ guidesEnabled: false, appActive: true }), false);
    assert.equal(shouldRunMotionSensors({ guidesEnabled: true, appActive: false }), false);
  });
});

describe('adaptSamplingInterval', () => {
  it('widens the interval when a frame is slower than the high-latency budget', () => {
    const next = adaptSamplingInterval(INITIAL_SAMPLING_STATE, HIGH_LATENCY_MS + 20);
    assert.ok(next.intervalMs > BASE_SAMPLE_MS);
    assert.equal(next.processedFrames, 1);
  });

  it('widens when a single frame already exceeds the current interval', () => {
    const next = adaptSamplingInterval(
      { ...INITIAL_SAMPLING_STATE, intervalMs: 280, latencyEmaMs: 40 },
      300,
    );
    assert.ok(next.intervalMs > 280);
  });

  it('does not exceed the maximum interval under sustained load', () => {
    let state = INITIAL_SAMPLING_STATE;
    for (let i = 0; i < 40; i += 1) {
      state = adaptSamplingInterval(state, 420);
    }
    assert.equal(state.intervalMs, MAX_SAMPLE_MS);
  });

  it('recovers toward the base interval only after several fast frames', () => {
    let state = adaptSamplingInterval(INITIAL_SAMPLING_STATE, 240);
    assert.ok(state.intervalMs > BASE_SAMPLE_MS);
    for (let i = 0; i < 12; i += 1) {
      state = adaptSamplingInterval(state, 40);
    }
    const cooled = state.intervalMs;
    assert.ok(cooled > BASE_SAMPLE_MS);
    for (let i = 0; i < RECOVER_STREAK; i += 1) {
      state = adaptSamplingInterval(state, 40);
    }
    assert.ok(state.intervalMs < cooled);
    assert.ok(state.intervalMs >= BASE_SAMPLE_MS);
  });

  it('counts dropped and skipped frames without changing the interval by itself', () => {
    const dropped = noteDroppedFrame(INITIAL_SAMPLING_STATE);
    const skipped = noteSkippedFrame(dropped);
    assert.equal(skipped.droppedFrames, 1);
    assert.equal(skipped.skippedFrames, 1);
    assert.equal(skipped.intervalMs, BASE_SAMPLE_MS);
    assert.deepEqual(resetSamplingState(), INITIAL_SAMPLING_STATE);
  });
});
