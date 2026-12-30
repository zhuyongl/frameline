import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from '../storage/parseTemplates';
import { observePerson } from './portrait';
import {
  ALIGN_FLASH_MS,
  ALIGN_HOLD_MS,
  INITIAL_PORTRAIT_FSM,
  REALIGN_HOLD_MS,
  stepPortraitFsm,
} from './portraitFsm';

const templates = parseTemplateBundle(
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../assets/templates/templates.json'),
      'utf8',
    ),
  ),
);
const template = templates.find((item) => item.id === 'street-01');
assert.ok(template);
const keypoints = template.poseSpec?.keypoints ?? [];
const person = observePerson(keypoints);
assert.ok(person);

const alignedInput = {
  enabled: true,
  shaking: false,
  rollDeg: 0.2,
  horizonReliable: true,
  person,
  keypoints,
  template,
  currentZoom: template.framingSpec.recommendedZoom,
};

describe('portrait two-step state machine', () => {
  it('stays hidden outside portrait guidance', () => {
    const output = stepPortraitFsm(INITIAL_PORTRAIT_FSM, {
      ...alignedInput,
      enabled: false,
      now: 0,
    });
    assert.equal(output.guidesVisible, false);
    assert.equal(output.snapshot.state, 'IDLE');
  });

  it('runs framing first, then pose, then fades to a clean viewfinder', () => {
    let output = stepPortraitFsm(INITIAL_PORTRAIT_FSM, { ...alignedInput, now: 0 });
    assert.equal(output.snapshot.state, 'STEP1_FRAMING');
    assert.equal(output.showSilhouette, false);

    output = stepPortraitFsm(output.state, { ...alignedInput, now: ALIGN_HOLD_MS });
    assert.equal(output.haptic, true);
    assert.equal(output.state.phase, 'step1_aligned');

    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS + ALIGN_FLASH_MS,
    });
    assert.equal(output.snapshot.state, 'STEP2_POSE');
    assert.equal(output.showSilhouette, true);

    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS + ALIGN_FLASH_MS + ALIGN_HOLD_MS,
    });
    assert.equal(output.haptic, true);
    assert.equal(output.state.phase, 'step2_aligned');

    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS + ALIGN_FLASH_MS + ALIGN_HOLD_MS + ALIGN_FLASH_MS,
    });
    assert.equal(output.state.phase, 'clean');
    assert.equal(output.guidesVisible, false);
    assert.equal(output.snapshot.state, 'CLEAN_CAPTURE');
  });

  it('does not flicker back for a small move, and returns after a large sustained miss', () => {
    let output = stepPortraitFsm(INITIAL_PORTRAIT_FSM, { ...alignedInput, now: 0 });
    output = stepPortraitFsm(output.state, { ...alignedInput, now: ALIGN_HOLD_MS });
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS + ALIGN_FLASH_MS,
    });
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS * 2 + ALIGN_FLASH_MS,
    });
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS * 2 + ALIGN_FLASH_MS * 2,
    });
    assert.equal(output.state.phase, 'clean');

    const nudged = person ? { ...person, cx: person.cx + 0.08 } : null;
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      person: nudged,
      now: 4000,
    });
    assert.equal(output.state.phase, 'clean');

    const lost = person ? { ...person, cx: person.cx + 0.28 } : null;
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      person: lost,
      now: 4100,
    });
    assert.equal(output.state.phase, 'clean');
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      person: lost,
      now: 4100 + REALIGN_HOLD_MS,
    });
    assert.equal(output.state.phase, 'step1');
    assert.equal(output.guidesVisible, true);
  });

  it('restores framing guides immediately when the scene becomes too dark', () => {
    let output = stepPortraitFsm(INITIAL_PORTRAIT_FSM, { ...alignedInput, now: 0 });
    output = stepPortraitFsm(output.state, { ...alignedInput, now: ALIGN_HOLD_MS });
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS + ALIGN_FLASH_MS,
    });
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS * 2 + ALIGN_FLASH_MS,
    });
    output = stepPortraitFsm(output.state, {
      ...alignedInput,
      now: ALIGN_HOLD_MS * 2 + ALIGN_FLASH_MS * 2,
    });
    assert.equal(output.state.phase, 'clean');

    output = stepPortraitFsm(output.state, { ...alignedInput, tooDark: true, now: 5000 });
    assert.equal(output.state.phase, 'step1');
    assert.equal(output.guidesVisible, true);
    assert.equal(output.snapshot.step?.id, 'dark');
  });
});
