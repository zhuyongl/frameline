import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { PoseKeypoint } from '../types';
import { contourFromKeypoints, inferFraming, inferPosture, poseIsPlausible } from './geometry';
import { buildLandscapeTemplate, buildPortraitTemplate, plausiblePoses } from './buildTemplate';

function standingPose(): PoseKeypoint[] {
  const points: PoseKeypoint[] = Array.from({ length: 33 }, () => ({
    x: 0.5,
    y: 0.5,
    z: 0,
    visibility: 0.9,
  }));
  points[0] = { x: 0.5, y: 0.18, z: 0, visibility: 0.95 };
  points[11] = { x: 0.42, y: 0.3, z: 0, visibility: 0.95 };
  points[12] = { x: 0.58, y: 0.3, z: 0, visibility: 0.95 };
  points[23] = { x: 0.44, y: 0.52, z: 0, visibility: 0.95 };
  points[24] = { x: 0.56, y: 0.52, z: 0, visibility: 0.95 };
  points[25] = { x: 0.44, y: 0.72, z: 0, visibility: 0.9 };
  points[26] = { x: 0.56, y: 0.72, z: 0, visibility: 0.9 };
  points[27] = { x: 0.44, y: 0.9, z: 0, visibility: 0.9 };
  points[28] = { x: 0.56, y: 0.9, z: 0, visibility: 0.9 };
  return points;
}

function embedding(): Float32Array {
  const values = new Float32Array(512);
  values[0] = 1;
  return values;
}

describe('in-app import geometry', () => {
  it('treats a standing full-body pose as a portrait template', () => {
    const pose = standingPose();
    assert.equal(poseIsPlausible(pose), true);
    assert.equal(inferPosture(pose), 'stand');
    const framed = inferFraming(pose, 'portrait');
    assert.equal(framed.framing, 'full');
    const contour = contourFromKeypoints(pose);
    assert.equal(contour.startsWith('M '), true);
    const template = buildPortraitTemplate({
      id: 'import-1',
      thumbUri: 'file:///tmp/import-1.jpg',
      keypoints: pose,
      embedding: embedding(),
    });
    assert.equal(template.mode, 'portrait');
    assert.equal(template.source, 'user');
    assert.ok(template.poseSpec);
  });

  it('stores photos with no person as landscape references', () => {
    const template = buildLandscapeTemplate({
      id: 'import-land',
      thumbUri: 'file:///tmp/import-land.jpg',
      embedding: embedding(),
    });
    assert.equal(template.mode, 'landscape');
    assert.equal(template.poseSpec, null);
    assert.ok(template.tags.includes('landscape'));
  });

  it('drops implausible detections before asking the user to pick a person', () => {
    const collapsed = standingPose().map((point) => ({ ...point, x: 0.5, visibility: 0.9 }));
    assert.equal(plausiblePoses([collapsed, standingPose()]).length, 1);
  });
});
