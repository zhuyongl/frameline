import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  INITIAL_SCENE_CHANGE_STATE,
  SCENE_CHANGE_HOLD_MS,
  SCENE_CHANGE_SIMILARITY,
  SCENE_REFRESH_COOLDOWN_MS,
  SCENE_STABLE_SIMILARITY,
  canRefreshRecommendation,
  cosineSimilarity,
  stepSceneChange,
} from './sceneChange';

function unit(values: number[]): Float32Array {
  const vector = Float32Array.from(values);
  let sum = 0;
  for (const value of vector) {
    sum += value * value;
  }
  const norm = Math.sqrt(sum) || 1;
  for (let i = 0; i < vector.length; i += 1) {
    vector[i] = (vector[i] ?? 0) / norm;
  }
  return vector;
}

describe('scene-change auto refresh', () => {
  it('keeps a high-similarity framing tweak locked', () => {
    const baseline = unit([1, 0, 0]);
    const nearby = unit([0.98, 0.12, 0]);
    const similarity = cosineSimilarity(baseline, nearby);
    assert.ok(similarity > SCENE_STABLE_SIMILARITY);

    let state = INITIAL_SCENE_CHANGE_STATE;
    let output = stepSceneChange(state, {
      mode: 'auto',
      now: 0,
      similarity,
      shaking: false,
      interruptible: true,
    });
    state = output.state;
    output = stepSceneChange(state, {
      mode: 'auto',
      now: SCENE_CHANGE_HOLD_MS + 200,
      similarity,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.refresh, false);
    assert.equal(output.state.pendingSince, null);
  });

  it('refreshes only after a genuine scene change stays different', () => {
    let state = INITIAL_SCENE_CHANGE_STATE;
    let output = stepSceneChange(state, {
      mode: 'auto',
      now: 0,
      similarity: 0.61,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.refresh, false);
    assert.equal(output.state.pendingSince, 0);
    state = output.state;

    output = stepSceneChange(state, {
      mode: 'auto',
      now: SCENE_CHANGE_HOLD_MS - 1,
      similarity: 0.6,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.refresh, false);
    state = output.state;

    output = stepSceneChange(state, {
      mode: 'auto',
      now: SCENE_CHANGE_HOLD_MS,
      similarity: 0.59,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.refresh, true);
  });

  it('ignores a brief similarity dip from shake or a passerby', () => {
    let output = stepSceneChange(INITIAL_SCENE_CHANGE_STATE, {
      mode: 'auto',
      now: 0,
      similarity: 0.62,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.state.pendingSince, 0);

    output = stepSceneChange(output.state, {
      mode: 'auto',
      now: 400,
      similarity: 0.62,
      shaking: true,
      interruptible: true,
    });
    assert.equal(output.refresh, false);
    assert.equal(output.state.pendingSince, null);

    output = stepSceneChange(output.state, {
      mode: 'auto',
      now: 800,
      similarity: 0.91,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.refresh, false);
    assert.equal(output.state.pendingSince, null);
  });

  it('never auto-switches while a template is manually locked', () => {
    let output = stepSceneChange(INITIAL_SCENE_CHANGE_STATE, {
      mode: 'manual',
      now: 0,
      similarity: 0.4,
      shaking: false,
      interruptible: true,
    });
    output = stepSceneChange(output.state, {
      mode: 'manual',
      now: SCENE_CHANGE_HOLD_MS + 500,
      similarity: 0.35,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.refresh, false);
  });

  it('does not interrupt pose guidance or a green aligned lock', () => {
    assert.equal(canRefreshRecommendation('step1'), true);
    assert.equal(canRefreshRecommendation('idle'), true);
    assert.equal(canRefreshRecommendation('step2'), false);
    assert.equal(canRefreshRecommendation('step1_aligned'), false);
    assert.equal(canRefreshRecommendation('step2_aligned'), false);
    assert.equal(canRefreshRecommendation('clean'), false);

    let output = stepSceneChange(INITIAL_SCENE_CHANGE_STATE, {
      mode: 'auto',
      now: 0,
      similarity: SCENE_CHANGE_SIMILARITY - 0.1,
      shaking: false,
      interruptible: false,
    });
    output = stepSceneChange(output.state, {
      mode: 'auto',
      now: SCENE_CHANGE_HOLD_MS + 100,
      similarity: 0.5,
      shaking: false,
      interruptible: false,
    });
    assert.equal(output.refresh, false);
  });

  it('honors cooldown after a refresh', () => {
    let output = stepSceneChange(INITIAL_SCENE_CHANGE_STATE, {
      mode: 'auto',
      now: 0,
      similarity: 0.5,
      shaking: false,
      interruptible: true,
    });
    output = stepSceneChange(output.state, {
      mode: 'auto',
      now: SCENE_CHANGE_HOLD_MS,
      similarity: 0.5,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.refresh, true);

    output = stepSceneChange(output.state, {
      mode: 'auto',
      now: SCENE_CHANGE_HOLD_MS + 200,
      similarity: 0.4,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.refresh, false);

    output = stepSceneChange(output.state, {
      mode: 'auto',
      now: SCENE_CHANGE_HOLD_MS + SCENE_REFRESH_COOLDOWN_MS,
      similarity: 0.4,
      shaking: false,
      interruptible: true,
    });
    assert.equal(output.state.pendingSince, SCENE_CHANGE_HOLD_MS + SCENE_REFRESH_COOLDOWN_MS);
  });
});

it('applies TinyCLIP hysteresis without treating invalid data as a scene change', () => {
  const input = { mode: 'auto' as const, interruptible: true, shaking: false, now: 0 };
  const low = stepSceneChange(INITIAL_SCENE_CHANGE_STATE, { ...input, similarity: .8347 });
  assert.equal(low.state.pendingSince, 0);
  const band = stepSceneChange(low.state, { ...input, now: 1700, similarity: .87 });
  assert.equal(band.refresh, false);
  assert.equal(band.state.pendingSince, 0);
  for (const similarity of [.8984, Number.NaN]) {
    const stable = stepSceneChange(band.state, { ...input, now: 2000, similarity });
    assert.equal(stable.state.pendingSince, null);
    assert.equal(stable.refresh, false);
  }
});
