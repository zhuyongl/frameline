import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from './parseTemplates';
import { sceneIdFromTags } from './scenes';

const templatesPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../assets/templates/templates.json',
);

describe('builtin portrait templates', () => {
  const templates = parseTemplateBundle(JSON.parse(readFileSync(templatesPath, 'utf8')));

  it('loads 28 portrait templates with pose, thumbs and 512d embeddings', () => {
    assert.equal(templates.length, 28);
    for (const template of templates) {
      assert.equal(template.mode, 'portrait');
      assert.equal(template.bgEmbedding.length, 512);
      assert.equal(template.poseSpec?.keypoints.length, 33);
      assert.ok(template.poseSpec?.contourSvgPath.startsWith('M '));
      assert.match(template.thumbUri, /^thumbs\/.+\.jpg$/);
    }
  });

  it('groups templates into the four shooting scenes', () => {
    const counts = { street: 0, outdoor: 0, cafe: 0, night: 0 };
    for (const template of templates) {
      counts[sceneIdFromTags(template.tags, template.id)] += 1;
    }
    assert.deepEqual(counts, { street: 7, outdoor: 7, cafe: 7, night: 7 });
  });
});
