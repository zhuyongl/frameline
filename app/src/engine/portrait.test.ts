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
  isStep1ExitMisaligned,
  isStep2ExitMisaligned,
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
  it('keeps person framing independent of an unmeasurable tilt', () => {
    const template = templateById('street-ink-04');
    const person = observePerson(clonePose(template))!;
    const base = { template, person, currentZoom: 1, shaking: false, horizonReliable: false, rollDeg: NaN };
    const result = evaluatePortraitStep1(base);
    assert.equal(result.errors?.rollDeg, null);
    assert.equal(result.step.id, 'framing-ok');
    const off = evaluatePortraitStep1({ ...base, person: { ...person, cx: person.cx + 0.22 } });
    assert.equal(off.step.id, 'pan-right');
  });

  it('asks the photographer to pan in screen space when the person is off center', () => {
    const template = templateById('street-ink-04');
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
    const template = templateById('cafe-ink-01');
    const result = evaluatePortraitStep2(clonePose(template), template);
    assert.equal(result.aligned, true);
    assert.equal(result.arrows.length, 0);
    assert.ok(POSE_ANGLE_ENTER_DEG >= 20);
  });

  it('only flags clearly misaligned limbs and keeps small natural offsets quiet', () => {
    const template = templateById('street-ink-09');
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
    assert.equal(result.arrows.length, 1);
    assert.ok(result.arrows.every((arrow) => arrow.id.includes('elbow') || arrow.id.includes('shoulder') || arrow.id.includes('hip') || arrow.id.includes('knee')));
  });

  it('warns in plain Chinese when a live knee is cropped and keeps a matching template quiet', () => {
    const template = templateById('street-ink-04');
    const person = observePerson(clonePose(template));
    assert.ok(person?.keypoints);
    const live = clonePose(template);
    // 迈步图左膝被前腿遮挡，使用清晰可见的右膝模拟裁切。
    const knee = live[26];
    const ankle = live[28];
    assert.ok(knee && ankle);
    assert.ok(knee.visibility >= .35 && ankle.visibility >= .35);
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
    const template = templateById('street-ink-04');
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
    const template = templateById('street-ink-04');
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
  it('uses separate physical enter and exit limits, including exact boundaries', () => {
    const template = templateById('street-ink-04');
    const person = observePerson(clonePose(template));
    assert.ok(person);
    for (const [key, enter, exit] of [
      ['cx', 0.06, 0.14],
      ['heightRatio', 0.12, 0.20],
      ['headroom', 0.04, 0.08],
      ['rollDeg', 1.2, 2.6],
    ] as const) {
      for (const offset of [enter, enter + 0.001, exit, exit + 0.001]) {
        const result = evaluatePortraitStep1({
          template,
          currentZoom: template.framingSpec.recommendedZoom,
          horizonReliable: true,
          shaking: false,
          rollDeg: key === 'rollDeg' ? offset : 0,
          person: key === 'rollDeg' ? person : { ...person, [key]: person[key] + offset },
        });
        assert.equal(result.aligned, offset <= enter, key);
        assert.equal(isStep1ExitMisaligned(result, false), offset > exit, key);
      }
    }
    const mixed = evaluatePortraitStep1({
      template, currentZoom: 1, horizonReliable: true, shaking: false,
      rollDeg: 1.5, person: { ...person, cx: person.cx + 0.15 },
    });
    assert.equal(mixed.step.id, 'horizon');
    assert.equal(isStep1ExitMisaligned(mixed, false), true);
  });

  it('shows one actionable joint, stabilizes a close tie and releases a hidden joint', () => {
    const template = templateById('street-ink-04');
    function pose(left: number, right: number) {
      const points = clonePose(template).map(p => ({ ...p, visibility: 0 }));
      for (const side of [0, 1]) {
        const x = side ? 0.7 : 0.3;
        const rad = (side ? right : left) * Math.PI / 180;
        Object.assign(points[11 + side]!, { x: x + 0.2, y: 0.5, visibility: 1 });
        Object.assign(points[13 + side]!, { x, y: 0.5, visibility: 1 });
        Object.assign(points[15 + side]!, { x: x + 0.2 * Math.cos(rad), y: 0.5 + 0.2 * Math.sin(rad), visibility: 1 });
      }
      return points;
    }
    const target = { ...template, poseSpec: { ...template.poseSpec!, keypoints: pose(90, 90) } };
    const first = evaluatePortraitStep2(pose(130, 122), target);
    assert.deepEqual(first.arrows.map(a => a.id), ['left-elbow']);
    assert.equal(first.step.message, '左肘再弯一点');
    assert.equal(first.step.direction, null);
    const close = evaluatePortraitStep2(pose(130, 133), target, first.arrows[0]);
    assert.equal(close.arrows[0]?.id, 'left-elbow');
    assert.ok(Math.abs(close.maxAngleDeg! - 43) < 0.01);
    const switchSide = evaluatePortraitStep2(pose(130, 140), target, first.arrows[0]);
    assert.equal(switchSide.arrows[0]?.id, 'right-elbow');
    assert.match(switchSide.step.message, /右肘/);
    const hidden = pose(130, 122);
    hidden[13]!.visibility = 0;
    assert.equal(evaluatePortraitStep2(hidden, target, first.arrows[0]).arrows[0]?.id, 'right-elbow');
    const done = evaluatePortraitStep2(pose(90, 90), target, first.arrows[0]);
    assert.equal(done.confirmed?.id, 'left-elbow');
    assert.equal(done.arrows.length, 0);
    assert.equal(evaluatePortraitStep2(null, target, first.arrows[0]).confirmed, null);
  });

  it('measures raw elbow degrees and ignores coincident keypoints', () => {
    const template = templateById('street-ink-04');
    const poseAt = (deg: number) => {
      const pose = clonePose(template).map(p => ({ ...p, visibility: 0 }));
      const angle = deg * Math.PI / 180;
      Object.assign(pose[11]!, { x: 0.8, y: 0.5, visibility: 1 });
      Object.assign(pose[13]!, { x: 0.5, y: 0.5, visibility: 1 });
      Object.assign(pose[15]!, { x: 0.5 + 0.2 * Math.cos(angle), y: 0.5 + 0.2 * Math.sin(angle), visibility: 1 });
      return pose;
    };
    const target = { ...template, poseSpec: { ...template.poseSpec!, keypoints: poseAt(90) } };
    for (const delta of [0, 22, 23, 32, 33]) {
      const result = evaluatePortraitStep2(poseAt(90 + delta), target);
      assert.equal(result.comparedGroups, 1);
      assert.equal(result.aligned, delta <= 22);
      assert.equal(isStep2ExitMisaligned(result), delta > 32);
    }
    const collapsed = poseAt(90);
    collapsed[15] = collapsed[13]!;
    assert.equal(evaluatePortraitStep2(collapsed, target).maxAngleDeg, null);
  });
});
