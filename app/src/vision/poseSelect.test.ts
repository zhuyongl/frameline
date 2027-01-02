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
  it('requires a new selection after an ambiguous tap or a backward clock jump', () => {
    const tap = { x: .5, y: .5 };
    const first = personAt(.49, .5, .5);
    const second = personAt(.51, .5, .5);
    const ambiguous = selectPose({ poses: [first, second], tap, previous: null, tapChanged: true, now: 10 });
    assert.equal(ambiguous.status, 'reselect');
    assert.equal(ambiguous.keypoints, null);
    const selected = selectPose({ poses: [first], tap, previous: ambiguous.track, tapChanged: true, now: 20 });
    assert.equal(selected.status, 'locked');
    assert.equal(selectPose({ poses: [first], tap, previous: selected.track, tapChanged: false, now: 9 }).status, 'reselect');
  });

  it('never substitutes a distant passerby or reuses an expired track', () => {
    const tap = { x: 0.25, y: 0.5 };
    const person = personAt(tap.x, tap.y, 0.6);
    const start = selectPose({ poses: [person], tap, previous: null, tapChanged: true, now: 0 });
    const follow = (poses: PoseKeypoint[][], now: number) =>
      selectPose({ poses, tap, previous: start.track, tapChanged: false, now });
    const lost = follow([personAt(0.8, 0.5, 0.6)], 300);
    assert.equal(lost.status, 'missing');
    assert.equal(lost.keypoints, null);
    assert.equal(follow([person], 2999).status, 'locked');
    assert.equal(follow([person], 3000).status, 'reselect');
    assert.equal(follow([person, person], 900).status, 'reselect');
    assert.equal(selectPose({ poses: [person, person], tap: null, previous: null, tapChanged: false }).status, 'multiple');
  });
});
