import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from '../storage/parseTemplates';
import type { PoseKeypoint, TemplateSpec } from '../types';
import {
  evaluatePortraitStep1,
  evaluatePortraitStep2,
  observePerson,
  POSE_ANGLE_ENTER_DEG,
} from './portrait';

const templates = parseTemplateBundle(
  JSON.parse(
    readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../../assets/templates/templates.json'),
      'utf8',
    ),
  ),
);

function templateById(id: string): TemplateSpec {
  const template = templates.find((item) => item.id === id);
  assert.ok(template);
  return template;
}

function clonePose(template: TemplateSpec): PoseKeypoint[] {
  return (template.poseSpec?.keypoints ?? []).map((point) => ({ ...point }));
}

describe('portrait framing and pose tolerance', () => {
  it('asks the photographer to pan in screen space when the person is off center', () => {
    const template = templateById('street-01');
    const person = observePerson(clonePose(template));
    assert.ok(person);
    const matched = evaluatePortraitStep1({
      rollDeg: 0.2,
      horizonReliable: true,
      shaking: false,
      person,
      template,
      currentZoom: 1,
    });
    assert.equal(matched.aligned, true);
    const result = evaluatePortraitStep1({
      rollDeg: 0.2,
      horizonReliable: true,
      shaking: false,
      person: { ...person, cx: person.cx + 0.18 },
      template,
      currentZoom: 1,
    });
    assert.equal(result.aligned, false);
    assert.equal(result.step.direction, 'right');
    assert.match(result.step.message, /右转/);
  });

  it('treats a matching template pose as aligned under the loose limb tolerance', () => {
    const template = templateById('cafe-01');
    const result = evaluatePortraitStep2(clonePose(template), template);
    assert.equal(result.aligned, true);
    assert.equal(result.arrows.length, 0);
    assert.ok(POSE_ANGLE_ENTER_DEG >= 20);
  });

  it('only flags clearly misaligned limbs and keeps small natural offsets quiet', () => {
    const template = templateById('street-02');
    const live = clonePose(template);
    const mild = evaluatePortraitStep2(live, template);
    assert.equal(mild.aligned, true);

    const elbow = live[13];
    const wrist = live[15];
    assert.ok(elbow);
    assert.ok(wrist);
    elbow.x = Math.min(1, elbow.x + 0.22);
    elbow.y = Math.max(0, elbow.y - 0.18);
    wrist.x = Math.min(1, wrist.x + 0.3);
    wrist.y = Math.max(0, wrist.y - 0.24);
    const result = evaluatePortraitStep2(live, template);
    assert.equal(result.aligned, false);
    assert.ok(result.arrows.length >= 1);
    assert.ok(result.arrows.every((arrow) => arrow.id.includes('elbow') || arrow.id.includes('shoulder') || arrow.id.includes('hip') || arrow.id.includes('knee')));
  });

  it('warns in plain Chinese when a live knee is cropped and keeps a matching template quiet', () => {
    const template = templateById('street-01');
    const person = observePerson(clonePose(template));
    assert.ok(person?.keypoints);
    const live = clonePose(template);
    const knee = live[25];
    const ankle = live[27];
    assert.ok(knee && ankle);
    knee.y = 0.99;
    ankle.visibility = 0.05;
    const cropped = evaluatePortraitStep1({
      rollDeg: 0.2,
      horizonReliable: true,
      shaking: false,
      person: { ...person, keypoints: live, headroom: 0.12 },
      template,
      currentZoom: template.framingSpec.recommendedZoom,
    });
    assert.equal(cropped.aligned, false);
    assert.match(cropped.step.message, /膝盖/);
  });

  it('keeps a single dark-scene exposure hint when the preview is too dark', () => {
    const template = templateById('street-01');
    const person = observePerson(clonePose(template));
    assert.ok(person);
    const result = evaluatePortraitStep1({
      rollDeg: 0.2,
      horizonReliable: true,
      shaking: false,
      person,
      template,
      currentZoom: template.framingSpec.recommendedZoom,
      tooDark: true,
    });
    assert.equal(result.aligned, false);
    assert.equal(result.step.id, 'dark');
    assert.match(result.step.message, /调亮|滑动/);
  });

  it('asks for eye-level framing before zoom when the camera pitch misses the shot', () => {
    const template = templateById('street-01');
    const person = observePerson(clonePose(template));
    assert.ok(person);
    const result = evaluatePortraitStep1({
      rollDeg: 0.2,
      horizonReliable: true,
      shaking: false,
      person,
      template,
      currentZoom: 1,
      pitchDeg: -18,
    });
    assert.equal(result.aligned, false);
    assert.match(result.step.message, /平视/);
    assert.doesNotMatch(result.step.message, /切到/);
  });
});
