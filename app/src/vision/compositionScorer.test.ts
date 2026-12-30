import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  RULE_COMPOSITION_MODEL_ID,
  TRAINED_COMPOSITION_MODEL_ID,
  RuleCompositionScorer,
  resolveCompositionScorer,
} from './compositionScorer';

describe('ICompositionScorer fallback', () => {
  it('keeps the v1 rule score when no trained head is present', async () => {
    const scorer = resolveCompositionScorer({
      trainedReady: false,
      native: null,
      fallbackScore: () => 0.82,
    });
    assert.equal(scorer.modelId, RULE_COMPOSITION_MODEL_ID);
    const result = await scorer.score({
      frame: new Float32Array([0]),
      width: 1,
      height: 1,
    });
    assert.equal(result.score, 0.82);
  });

  it('uses the trained head when native scoring succeeds', async () => {
    const scorer = resolveCompositionScorer({
      trainedReady: true,
      native: {
        scoreComposition: async () => ({ ok: true, score: 0.91, message: '' }),
      },
      fallbackScore: () => 0.2,
    });
    assert.equal(scorer.modelId, TRAINED_COMPOSITION_MODEL_ID);
    const embedding = new Float32Array(512);
    embedding[0] = 1;
    const result = await scorer.score({
      frame: embedding,
      width: 1,
      height: 1,
      sceneEmbedding: embedding,
    });
    assert.equal(result.score, 0.91);
  });

  it('falls back to the rule score if the trained head fails', async () => {
    const scorer = resolveCompositionScorer({
      trainedReady: true,
      native: {
        scoreComposition: async () => ({ ok: false, score: 0, message: 'missing' }),
      },
      fallbackScore: () => 0.44,
    });
    const embedding = new Float32Array(512);
    embedding[1] = 1;
    const result = await scorer.score({
      frame: embedding,
      width: 1,
      height: 1,
      sceneEmbedding: embedding,
    });
    assert.equal(result.score, 0.44);
  });

  it('clamps the rule scorer into 0~1', async () => {
    const scorer = new RuleCompositionScorer(() => 1.4);
    const result = await scorer.score({ frame: new Float32Array(), width: 0, height: 0 });
    assert.equal(result.score, 1);
  });
});
