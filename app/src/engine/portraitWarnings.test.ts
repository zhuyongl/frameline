import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { PoseKeypoint } from '../types';
import { POSE } from '../vision/poseLandmarks';
import { detectPortraitWarnings, portraitZoomAdvice } from './portraitWarnings';

function blankPose(): PoseKeypoint[] {
  return Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.9 }));
}

describe('portrait crop and background warnings', () => {
  it('warns about lamps or branches when headroom is almost gone', () => {
    const warning = detectPortraitWarnings(blankPose(), 0.01);
    assert.equal(warning?.id, 'bg-intrusion');
    assert.match(warning?.message ?? '', /路灯|树枝/);
  });

  it('prefers a detected object above the head over the headroom fallback', () => {
    const warning = detectPortraitWarnings(blankPose(), 0.12, null, true);
    assert.equal(warning?.id, 'bg-intrusion');
    assert.match(warning?.message ?? '', /往旁边移/);
  });

  it('warns when the frame cuts through a knee', () => {
    const pose = blankPose();
    pose[POSE.leftKnee] = { x: 0.46, y: 0.98, z: 0, visibility: 0.95 };
    pose[POSE.leftAnkle] = { x: 0.46, y: 1.05, z: 0, visibility: 0.1 };
    const warning = detectPortraitWarnings(pose, 0.12);
    assert.equal(warning?.id, 'crop-knee');
    assert.match(warning?.message ?? '', /膝盖/);
  });

  it('suggests the template zoom for a half-body shot', () => {
    assert.equal(portraitZoomAdvice('half', 2, 1), '切到 2x 拍半身');
    assert.equal(portraitZoomAdvice('half', 2, 2), null);
  });
});
