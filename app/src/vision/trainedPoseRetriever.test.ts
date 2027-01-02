import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from '../storage/parseTemplates';
import { ScenePoseRetriever } from './poseRetriever';
import {
  TRAINED_POSE_MODEL_ID,
  flattenPoseFeatures,
  resolvePoseRetriever,
} from './trainedPoseRetriever';

const templates = parseTemplateBundle(
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../assets/templates/templates.json'),
      'utf8',
    ),
  ),
);

describe('IPoseRetriever trained fallback', () => {
  it('keeps TinyCLIP ranking when no two-tower weights are present', async () => {
    const retriever = resolvePoseRetriever({
      templates,
      trainedReady: false,
      native: null,
    });
    assert.equal(retriever instanceof ScenePoseRetriever, true);
    const target = templates.find((item) => item.id === 'cafe-ink-03');
    assert.ok(target?.bgEmbedding);
    const hits = await retriever.retrieve({ sceneEmbedding: target.bgEmbedding, topK: 3 });
    assert.equal(hits[0]?.templateId, 'cafe-ink-03');
  });

  it('ranks by two-tower cosine when native towers succeed', async () => {
    const cafe = templates.find((item) => item.id === 'cafe-ink-03');
    const street = templates.find((item) => item.id === 'street-ink-04');
    assert.ok(cafe?.poseSpec && street?.poseSpec);
    const retriever = resolvePoseRetriever({
      templates: [cafe, street],
      trainedReady: true,
      native: {
        projectScene: async () => ({ ok: true, embedding: [1, 0], message: '' }),
        encodePoseTower: async (features) => {
          const cafeFeatures = flattenPoseFeatures(cafe.poseSpec!.keypoints);
          const same = features.every((value, index) => value === cafeFeatures[index]);
          return { ok: true, embedding: same ? [1, 0] : [0, 1], message: '' };
        },
      },
    });
    assert.equal(retriever.modelId, TRAINED_POSE_MODEL_ID);
    const hits = await retriever.retrieve({
      sceneEmbedding: cafe.bgEmbedding!,
      topK: 2,
    });
    assert.equal(hits[0]?.templateId, 'cafe-ink-03');
    assert.ok((hits[0]?.score ?? 0) > (hits[1]?.score ?? 0));
  });

  it('falls back to v1 ranking if the pose tower fails', async () => {
    const retriever = resolvePoseRetriever({
      templates,
      trainedReady: true,
      native: {
        projectScene: async () => ({ ok: false, embedding: [], message: 'missing' }),
        encodePoseTower: async () => ({ ok: false, embedding: [], message: 'missing' }),
      },
    });
    const target = templates[0];
    assert.ok(target?.bgEmbedding);
    const hits = await retriever.retrieve({ sceneEmbedding: target.bgEmbedding, topK: 1 });
    assert.equal(hits[0]?.templateId, target.id);
  });
});
