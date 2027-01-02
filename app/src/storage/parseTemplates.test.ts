import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle, parseTemplateSpec } from './parseTemplates';
import { buildLandscapeTemplate, serializeTemplateSpec } from '../import/buildTemplate';
import { rankTemplatesByScene } from '../vision/poseRetriever';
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
      assert.equal(template.bgEmbedding?.length, 512);
      assert.equal(template.poseSpec?.keypoints.length, 33);
      assert.ok(template.poseSpec?.contourSvgPath.startsWith('M '));
      assert.match(template.thumbUri, /^thumbs\/.+\.jpg$/);
    }
  });

  it('round-trips manual references without inventing a scene vector', () => {
    const photo = buildLandscapeTemplate({
      id: 'import-42', thumbUri: 'thumbs/42.jpg', overlayUri: 'overlays/42.jpg', embedding: null,
    });
    const record = serializeTemplateSpec(photo);
    assert.equal('bgEmbedding' in record, false);
    const loaded = parseTemplateSpec(JSON.parse(JSON.stringify(record)));
    assert.equal(loaded.embeddingPending, true);
    assert.equal(loaded.bgEmbedding, null);
    assert.equal(loaded.overlayUri, 'overlays/42.jpg');
    assert.throws(() => parseTemplateSpec({ ...record, source: 'builtin' }));
    assert.throws(() => parseTemplateSpec({ ...record, embeddingPending: false }));
    assert.throws(() => parseTemplateSpec({ ...record, bgEmbedding: [1] }));
  });

  it('excludes manually imported portraits from scene ranking', () => {
    const template = templates[0]!;
    assert.ok(template.bgEmbedding);
    const manual = parseTemplateSpec(serializeTemplateSpec({
      ...template, source: 'user', id: 'import-1', bgEmbedding: null, embeddingPending: true,
    }));
    assert.ok(manual.poseSpec);
    assert.deepEqual(rankTemplatesByScene([manual], template.bgEmbedding, 3), []);
  });

  it('never ranks unknown encoders even with a matching dimension', () => {
    const first = templates[0]!;
    const old = { ...first, embeddingVersion: undefined };
    assert.throws(() => parseTemplateSpec(serializeTemplateSpec(old)), /版本/);
    const legacy = parseTemplateSpec(serializeTemplateSpec({ ...old, source: 'user', id: 'offline-pack-01' }));
    assert.equal(legacy.bgEmbedding, null);
    assert.equal(legacy.embeddingPending, true);
    assert.ok(legacy.poseSpec);
    assert.deepEqual(rankTemplatesByScene([old, legacy], first.bgEmbedding!, 3), []);
  });

  it('groups templates into the four shooting scenes', () => {
    const counts = { street: 0, outdoor: 0, cafe: 0, night: 0 };
    for (const template of templates) {
      counts[sceneIdFromTags(template.tags, template.id)] += 1;
    }
    assert.deepEqual(counts, { street: 7, outdoor: 7, cafe: 7, night: 7 });
  });
});
