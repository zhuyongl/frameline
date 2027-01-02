import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from '../storage/parseTemplates';
import { rankTemplatesByScene, ScenePoseRetriever } from './poseRetriever';
import {
  INITIAL_TEMPLATE_LOCK,
  cycleLockedTemplate,
  lockTemplate,
  noteSubjectPresence, needsSceneRanking,
  SCENE_LEAVE_MS,
} from './templateLock';

const templates = parseTemplateBundle(
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../assets/templates/templates.json'),
      'utf8',
    ),
  ),
);

describe('IPoseRetriever ranking and lock', () => {
  it('ranks the source template first for its own scene embedding', async () => {
    const target = templates.find((item) => item.id === 'cafe-ink-03');
    assert.ok(target?.bgEmbedding);
    const retriever = new ScenePoseRetriever(templates);
    const hits = await retriever.retrieve({
      sceneEmbedding: target.bgEmbedding,
      topK: 3,
    });
    assert.equal(hits.length, 3);
    assert.equal(hits[0]?.templateId, 'cafe-ink-03');
    assert.ok((hits[0]?.score ?? 0) > (hits[1]?.score ?? 0));
  });

  it('returns a stable Top-3 without inventing extra templates', () => {
    const query = templates[0]?.bgEmbedding;
    assert.ok(query);
    const ranked = rankTemplatesByScene(templates, query, 3);
    assert.equal(ranked.length, 3);
    assert.equal(new Set(ranked.map((item) => item.template.id)).size, 3);
  });

  it('re-ranks a temporary fallback when the encoder recovers but preserves explicit choices', () => {
    const fallback = lockTemplate(INITIAL_TEMPLATE_LOCK, 'one', ['one','two'], 'fallback');
    assert.equal(needsSceneRanking(fallback), true);
    assert.equal(needsSceneRanking(cycleLockedTemplate(fallback)), false);
    assert.equal(needsSceneRanking(lockTemplate(fallback, 'two', [], 'manual')), false);
  });

  it('locks a template and cycles through Top-3 without jumping randomly', () => {
    let state = lockTemplate(INITIAL_TEMPLATE_LOCK, 'street-01', ['street-01', 'street-02', 'night-01'], 'auto');
    assert.equal(state.lockedTemplateId, 'street-01');
    state = cycleLockedTemplate(state);
    assert.equal(state.lockedTemplateId, 'street-02');
    state = cycleLockedTemplate(state);
    assert.equal(state.lockedTemplateId, 'night-01');
    state = cycleLockedTemplate(state);
    assert.equal(state.lockedTemplateId, 'street-01');
  });

  it('reuses the same lock until subject visibility actually changes', () => {
    assert.strictEqual(noteSubjectPresence(INITIAL_TEMPLATE_LOCK, false, 0), INITIAL_TEMPLATE_LOCK);
    const lock = lockTemplate(INITIAL_TEMPLATE_LOCK, 'street-01', ['street-01'], 'auto');
    assert.strictEqual(noteSubjectPresence(lock, true, 0), lock);
    const missing = noteSubjectPresence(lock, false, 80);
    assert.equal(missing.missingSince, 80);
    assert.strictEqual(noteSubjectPresence(missing, false, 160), missing);
    const restored = noteSubjectPresence(missing, true, 240);
    assert.equal(restored.missingSince, null);
    assert.strictEqual(noteSubjectPresence(restored, true, 320), restored);
  });

  it('keeps a manually chosen reference while the subject is out of frame', () => {
    const manual = lockTemplate(INITIAL_TEMPLATE_LOCK, 'street-01', ['street-01'], 'manual');
    const missing = noteSubjectPresence(manual, false, 0);
    assert.strictEqual(noteSubjectPresence(missing, false, SCENE_LEAVE_MS + 80), manual);
  });

  it('keeps the lock through a brief miss and reopens after leaving the scene', () => {
    let state = lockTemplate(INITIAL_TEMPLATE_LOCK, 'outdoor-02', ['outdoor-02'], 'auto');
    state = noteSubjectPresence(state, false, 0);
    assert.equal(state.lockedTemplateId, 'outdoor-02');
    state = noteSubjectPresence(state, false, SCENE_LEAVE_MS - 1);
    assert.equal(state.lockedTemplateId, 'outdoor-02');
    state = noteSubjectPresence(state, false, SCENE_LEAVE_MS);
    assert.equal(state.lockedTemplateId, null);
  });
});
