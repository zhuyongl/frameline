import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  INITIAL_SMART_ROUTE_STATE,
  POSE_FRESH_MS,
  freshPose,
  tappedSubject,
  SMART_ENTER_LANDSCAPE_MS,
  SMART_ENTER_PORTRAIT_MS,
  SMART_SWITCH_TO_LANDSCAPE_MS,
  SMART_SWITCH_TO_PORTRAIT_MS,
  stepSmartRoute,
  stableSmartRoute,
} from './smartRoute';

const base = {
  intent: 'smart' as const,
  shaking: false,
  detectorReady: true,
  personCount: 0,
  primaryHeightRatio: 0,
};

describe('smart mode routing state machine', () => {
  it('requires a successful fresh frame and resets the empty scene timer after failure', () => {
    assert.equal(freshPose(true, null, 2000), false);
    assert.equal(freshPose(false, 1000, 1000), false);
    assert.equal(freshPose(true, 1000, 1000 + POSE_FRESH_MS), false);
    assert.equal(freshPose(true, 1000, 1001), true);
    let state = stepSmartRoute(INITIAL_SMART_ROUTE_STATE, { ...base, now: 100 });
    for (let now = 200; now <= 3000; now += 100) {
      state = stepSmartRoute(state, { ...base, now, detectorReady: freshPose(true, null, now) });
      assert.equal(state.scene, 'unknown');
      assert.equal(state.pendingSince, null);
    }
    state = stepSmartRoute(state, { ...base, now: 3100 });
    assert.equal(state.scene, 'unknown');
    assert.equal(state.pendingSince, 3100);
  });

  it('does not reinterpret a missed tap or exposure lock as a subject', () => {
    assert.equal(tappedSubject('smart', false, false), null);
    assert.equal(tappedSubject('portrait', false, false), null);
    assert.equal(tappedSubject('smart', true, false), 'portrait');
    assert.equal(tappedSubject('landscape', false, false), 'landscape');
    assert.equal(tappedSubject('smart', true, true), null);
    assert.equal(tappedSubject('landscape', false, true), null);
  });

  it('honors reference overlay and explicit portrait/landscape intents immediately', () => {
    const refState = stepSmartRoute(INITIAL_SMART_ROUTE_STATE, {
      ...base,
      now: 0,
      referenceScene: 'landscape',
    });
    assert.equal(refState.scene, 'landscape');

    const explicit = stepSmartRoute(INITIAL_SMART_ROUTE_STATE, {
      ...base,
      intent: 'portrait',
      now: 0,
    });
    assert.equal(explicit.scene, 'portrait');
  });

  it('requires sustained detection to enter portrait and resists brief passerby in landscape', () => {
    let state = stepSmartRoute(INITIAL_SMART_ROUTE_STATE, {
      ...base,
      now: 0,
      personCount: 1,
      primaryHeightRatio: 0.45,
    });
    assert.equal(state.scene, 'unknown');

    state = stepSmartRoute(state, {
      ...base,
      now: SMART_ENTER_PORTRAIT_MS,
      personCount: 1,
      primaryHeightRatio: 0.45,
    });
    assert.equal(state.scene, 'portrait');

    // 切到稳定风景
    state = stepSmartRoute(state, { ...base, now: 1000, personCount: 0 });
    state = stepSmartRoute(state, {
      ...base,
      now: 1000 + SMART_SWITCH_TO_LANDSCAPE_MS,
      personCount: 0,
    });
    assert.equal(state.scene, 'landscape');

    // 路人短时穿过（1000 ms < 1500 ms）不切换风景
    state = stepSmartRoute(state, {
      ...base,
      now: 3000,
      personCount: 1,
      primaryHeightRatio: 0.5,
    });
    state = stepSmartRoute(state, {
      ...base,
      now: 4000,
      personCount: 1,
      primaryHeightRatio: 0.5,
    });
    assert.equal(state.scene, 'landscape');

    // 持续 1500 ms 以上才切人像
    state = stepSmartRoute(state, {
      ...base,
      now: 3000 + SMART_SWITCH_TO_PORTRAIT_MS,
      personCount: 1,
      primaryHeightRatio: 0.5,
    });
    assert.equal(state.scene, 'portrait');
  });

  it('flags multi-person ambiguity without switching and pauses timers when detector fails or shaking', () => {
    let state = { ...INITIAL_SMART_ROUTE_STATE, scene: 'landscape' as const };
    state = stepSmartRoute(state, { ...base, now: 100, personCount: 3 });
    assert.equal(state.scene, 'landscape');
    assert.equal(state.ambiguousMultiPerson, true);

    const detectorDown = stepSmartRoute(INITIAL_SMART_ROUTE_STATE, {
      ...base,
      now: 100,
      detectorReady: false,
      personCount: 0,
    });
    assert.equal(detectorDown.scene, 'unknown');
    assert.equal(detectorDown.pendingSince, null);

    // 正常空镜进入风景需达到 SMART_ENTER_LANDSCAPE_MS
    let landscapeState = stepSmartRoute(INITIAL_SMART_ROUTE_STATE, { ...base, now: 200, personCount: 0 });
    assert.equal(landscapeState.scene, 'unknown');
    landscapeState = stepSmartRoute(landscapeState, {
      ...base,
      now: 200 + SMART_ENTER_LANDSCAPE_MS,
      personCount: 0,
    });
    assert.equal(landscapeState.scene, 'landscape');
  });
});

it('does not renew equivalent smart route objects when polling one sample', () => {
  const input = { ...base, now: 100 };
  const pending = stableSmartRoute(INITIAL_SMART_ROUTE_STATE, input);
  assert.equal(stableSmartRoute(pending, input), pending);
  assert.equal(stableSmartRoute(pending, { ...input, now: 1000 }).scene, 'landscape');
});
