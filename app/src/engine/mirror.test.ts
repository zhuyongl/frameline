import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from '../storage/parseTemplates';
import { evaluatePortraitStep2 } from './portrait';
import { mirrorKeypointsHorizontal, mirrorTemplateHorizontal } from './mirror';
import { transformReference } from './referenceTransform';

const templates = parseTemplateBundle(
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../assets/templates/templates.json'),
      'utf8',
    ),
  ),
);

describe('horizontal pose and template mirror', () => {
  it('projects automatic and mirrored targets into the same centered image rectangle', () => {
    for (const raw of templates) {
      for (const [width, height] of [[900, 1600], [900, 1200], [900, 900], [1600, 900]] as const) {
        const ratio = Math.min(width / 640, height / 960);
        const normal = transformReference(raw, null, width, height);
        const flipped = transformReference(mirrorTemplateHorizontal(raw), null, width, height);
        const left = raw.poseSpec!.keypoints[11]!;
        const x = width / 2 + (left.x - .5) * 640 * ratio;
        const y = height / 2 + (left.y - .5) * 960 * ratio;
        const target = normal.poseSpec!.keypoints[11]!;
        const mirror = flipped.poseSpec!.keypoints[12]!;
        assert.ok(Math.abs(target.x * width - x) < .001 && Math.abs(target.y * height - y) < .001, raw.id);
        assert.ok(Math.abs(mirror.x * width - (width - x)) < .001 && Math.abs(mirror.y * height - y) < .001, raw.id);
      }
    }
  });

  it('is an involution on 33 keypoints and swaps left/right landmarks', () => {
    const template = templates.find((item) => item.id === 'street-ink-04');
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
    const template = templates.find((item) => item.id === 'cafe-ink-01');
    assert.ok(template?.poseSpec);
    const mirroredTemplate = mirrorTemplateHorizontal(template);
    assert.ok(Math.abs(mirroredTemplate.framingSpec.cx - (1 - template.framingSpec.cx)) < 1e-6);

    const step2 = evaluatePortraitStep2(mirroredTemplate.poseSpec!.keypoints, mirroredTemplate);
    assert.equal(step2.aligned, true);
    assert.equal(step2.arrows.length, 0);
  });
});
