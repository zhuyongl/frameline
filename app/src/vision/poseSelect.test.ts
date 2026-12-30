import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { PoseKeypoint } from '../types';
import { pickDefaultPose, pickPoseAtTap, selectPose } from './poseSelect';

function personAt(cx: number, cy: number, height: number): PoseKeypoint[] {
  return Array.from({ length: 33 }, (_, index) => ({
    x: cx,
    y: cy - height / 2 + (index / 32) * height,
    z: 0,
    visibility: 0.9,
  }));
}

describe('multi-person pose selection', () => {
  it('defaults to the larger person nearer the center', () => {
    const smallEdge = personAt(0.12, 0.5, 0.28);
    const largeCenter = personAt(0.52, 0.5, 0.62);
    const chosen = pickDefaultPose([smallEdge, largeCenter]);
    assert.equal(chosen, largeCenter);
  });

  it('selects the tapped person instead of the default subject', () => {
    const left = personAt(0.28, 0.5, 0.5);
    const right = personAt(0.74, 0.5, 0.5);
    const chosen = pickPoseAtTap([left, right], 0.74, 0.5);
    assert.equal(chosen, right);
  });

  it('keeps tracking the tapped person after they move', () => {
    const left = personAt(0.3, 0.5, 0.48);
    const right = personAt(0.7, 0.5, 0.48);
    const first = selectPose({
      poses: [left, right],
      tap: { x: 0.7, y: 0.5 },
      previous: null,
      tapChanged: true,
    });
    assert.equal(first.keypoints, right);

    const movedRight = personAt(0.66, 0.52, 0.48);
    const movedLeft = personAt(0.26, 0.5, 0.48);
    const next = selectPose({
      poses: [movedLeft, movedRight],
      tap: { x: 0.7, y: 0.5 },
      previous: first.track,
      tapChanged: false,
    });
    assert.equal(next.keypoints, movedRight);
  });
});
