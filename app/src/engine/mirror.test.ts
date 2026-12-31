import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from '../storage/parseTemplates';
import { evaluatePortraitStep2 } from './portrait';
import { mirrorKeypointsHorizontal, mirrorTemplateHorizontal } from './mirror';

const templates = parseTemplateBundle(
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../assets/templates/templates.json'),
      'utf8',
    ),
  ),
);

describe('horizontal pose and template mirror', () => {
  it('is an involution on 33 keypoints and swaps left/right landmarks', () => {
    const template = templates.find((item) => item.id === 'street-01');
    assert.ok(template?.poseSpec);
    const original = template.poseSpec.keypoints;
    const once = mirrorKeypointsHorizontal(original);
    const twice = mirrorKeypointsHorizontal(once);

    assert.equal(once.length, 33);
    assert.ok(Math.abs(once[11]!.x - (1 - original[12]!.x)) < 1e-6);
    assert.ok(Math.abs(once[13]!.x - (1 - original[14]!.x)) < 1e-6);
    assert.ok(Math.abs(once[0]!.x - (1 - original[0]!.x)) < 1e-6);

    for (let i = 0; i < 33; i += 1) {
      assert.ok(Math.abs(twice[i]!.x - original[i]!.x) < 1e-6);
      assert.equal(twice[i]!.y, original[i]!.y);
      assert.equal(twice[i]!.visibility, original[i]!.visibility);
    }
  });

  it('mirrors framingSpec.cx and preserves internal joint angles when live pose is also mirrored', () => {
    const template = templates.find((item) => item.id === 'cafe-01');
    assert.ok(template?.poseSpec);
    const mirroredTemplate = mirrorTemplateHorizontal(template);
    assert.ok(Math.abs(mirroredTemplate.framingSpec.cx - (1 - template.framingSpec.cx)) < 1e-6);

    const step2 = evaluatePortraitStep2(mirroredTemplate.poseSpec!.keypoints, mirroredTemplate);
    assert.equal(step2.aligned, true);
    assert.equal(step2.arrows.length, 0);
  });
});
