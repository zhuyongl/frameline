import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { LEVEL_OFF, stepLevel } from '../engine/level';
import { framingCorners, poseMarker } from './geometry';

describe('three-part level', () => {
  it('rotates against gravity and coalesces even on the entry boundary', () => {
    for (const sign of [-1, 1]) {
      const tilted = stepLevel(LEVEL_OFF, 0, sign * 8, true, true);
      assert.equal(tilted.angle, -sign * 8);
      const steady = stepLevel(tilted, 100, sign * 1.2, true, false);
      assert.equal(steady.angle, 0);
      assert.equal(stepLevel(steady, 599, 0, true, false).haptic, false);
      const locked = stepLevel(steady, 600, 0, true, false);
      assert.equal(locked.mode, 'locked');
      assert.equal(locked.haptic, true);
      assert.equal(stepLevel(locked, 700, 0, true, false).haptic, false);
      assert.equal(stepLevel(locked, 800, 2.5, true, false).mode, 'locked');
      assert.equal(stepLevel(locked, 900, 2.6, true, false).mode, 'tilted');
      assert.equal(stepLevel(locked, 900, 1.5, true, true).mode, 'tilted');
    }
  });

  it('never buzzes on a flat start, unreliable measurement or interrupted hold', () => {
    const start = stepLevel(LEVEL_OFF, 0, 0, true, false);
    assert.equal(stepLevel(start, 600, 0, true, false).haptic, false);
    const tilted = stepLevel(start, 650, 5, true, true);
    const settling = stepLevel(tilted, 800, 0, true, false);
    assert.equal(stepLevel(settling, 1200, NaN, true, false), LEVEL_OFF);
    const lost = stepLevel(settling, 1300, 0, false, false);
    assert.equal(lost, LEVEL_OFF);
    assert.equal(stepLevel(lost, 1500, 0, true, false).mode, 'settling');
  });

  it('holds settling through a minor tremor up to 1.8° without flickering back to tilted', () => {
    const tilted = stepLevel(LEVEL_OFF, 0, 5, true, true);
    const settling = stepLevel(tilted, 100, 1.0, true, false);
    assert.equal(settling.mode, 'settling');
    const tremor = stepLevel(settling, 300, 1.5, true, false);
    assert.equal(tremor.mode, 'settling');
    assert.equal(tremor.since, 100);
    // 超过 1.8° 退出滞回时退回 tilted
    assert.equal(stepLevel(tremor, 400, 1.9, true, false).mode, 'tilted');
    // 回到 1.2° 内且稳住累计满 500ms 后锁定
    const locked = stepLevel(tremor, 600, 0.8, true, false);
    assert.equal(locked.mode, 'locked');
    assert.equal(locked.haptic, true);
  });
});

describe('portrait screen geometry', () => {
  it('draws four separate rounded corners inside the preview for either orientation', () => {
    for (const [w, h] of [[320, 480], [480, 320], [360, 360], [320, 569]] as const) {
      const path = framingCorners(w, h, { cx: 0.2, heightRatio: 1, headroom: 0 }, { x: -4, width: w + 8 });
      assert.equal(path.match(/M/g)?.length, 4);
      assert.equal(path.match(/Q/g)?.length, 4);
      const points = [...path.matchAll(/M(\S+) (\S+) H(\S+) Q(\S+) (\S+) (\S+) (\S+) V(\S+)/g)];
      assert.equal(points.length, 4);
      for (const p of points) {
        for (const x of [p[1], p[3], p[4], p[6]].map(Number)) assert.ok(x >= 6 && x <= w - 6);
        for (const y of [p[2], p[5], p[7], p[8]].map(Number)) assert.ok(y >= 6 && y <= h - 6);
      }
      assert.deepEqual(points.map(p => Number(p[4])), [6, w - 6, 6, w - 6]);
    }
  });

  it('avoids short reversed arrows, bounds edge targets and draws a curved shaft and head', () => {
    const start = { fromX: 0.5, fromY: 0.5, toX: 0.5, toY: 0.5 };
    assert.equal(poseMarker(320, 480, start).path, '');
    assert.equal(poseMarker(320, 480, { ...start, toY: 0.54 }).path, '');
    const left = poseMarker(320, 480, { ...start, toX: -0.01 });
    const right = poseMarker(320, 480, { ...start, toX: 1.01 });
    assert.equal(left.tx, 13);
    assert.equal(right.tx, 307);
    for (const { path } of [left, right]) assert.match(path, /^M.+Q.+M.+L.+L/);
  });
});
