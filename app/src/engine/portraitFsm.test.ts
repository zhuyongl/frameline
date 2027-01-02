import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseTemplateBundle } from '../storage/parseTemplates';
import { observePerson, evaluatePortraitStep2 } from './portrait';
import {
  ALIGN_FLASH_MS,
  ALIGN_HOLD_MS,
  INITIAL_PORTRAIT_FSM,
  REALIGN_HOLD_MS,
  POSE_UNAVAILABLE_MS,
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
const template = templates.find((item) => item.id === 'street-ink-04');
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

  it('does not request a hidden target during the pose confirmation fade', () => {
    const elbowPose = (degrees: number, x: number) => {
      const points = keypoints.map(p => ({ ...p, visibility: 0 }));
      const rad = degrees * Math.PI / 180;
      Object.assign(points[11]!, { x: x + 0.2, y: 0.5, visibility: 1 });
      Object.assign(points[13]!, { x, y: 0.5, visibility: 1 });
      Object.assign(points[15]!, { x: x + 0.2 * Math.cos(rad), y: 0.5 + 0.2 * Math.sin(rad), visibility: 1 });
      return points;
    };
    const target = { ...alignedInput.template, poseSpec: {
      ...alignedInput.template.poseSpec!, keypoints: elbowPose(90, 0.5),
    } };
    const input = { ...alignedInput, template: target, now: 200 };
    const start = { phase: 'step2_aligned' as const, pendingSince: null, alignedAt: 0 };
    const drift = stepPortraitFsm(start, { ...input, keypoints: elbowPose(116, 0.6) });
    assert.equal(drift.fading, true);
    assert.equal(drift.snapshot.step, null);
    assert.equal(drift.state.focus, undefined);
    const lost = stepPortraitFsm(drift.state, { ...input, now: 300, keypoints: elbowPose(130, 0.6) });
    assert.equal(lost.fading, false);
    assert.equal(lost.snapshot.step?.id, 'pose-adjust');
    assert.equal(lost.state.focus?.id, 'left-elbow');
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
  it('replays the built-in templates without framing loops or false pose success', () => {
    assert.equal(templates.length, 48);
    for (const t of templates) {
      const pose = t.poseSpec?.keypoints ?? [];
      const observed = observePerson(pose);
      assert.ok(observed, t.id);
      for (const offset of [0, 0.019, 0.02, 0.03]) {
        let state = INITIAL_PORTRAIT_FSM;
        let skipped = false;
        let haptics = 0;
        for (let now = 0; now <= 4000; now += 100) {
          const output = stepPortraitFsm(state, {
            ...alignedInput, now, template: t, keypoints: pose,
            currentZoom: t.framingSpec.recommendedZoom,
            person: { ...observed, cx: observed.cx + offset },
          });
          if (output.snapshot.step?.message === '仅参考构图') skipped = true;
          if (output.haptic) haptics++;
          state = output.state;
        }
        assert.equal(state.phase, 'clean', t.id);
        assert.equal(skipped, evaluatePortraitStep2(pose, t).templateGroups === 0, t.id);
        assert.equal(haptics, skipped ? 1 : 2, t.id);
      }
    }
  });

  it('does not enter at 10%, holds at 10% and returns at a sustained 15%', () => {
    const shifted = (offset: number, now: number) => ({
      ...alignedInput, now, person: { ...alignedInput.person, cx: alignedInput.person.cx + offset },
    });
    assert.equal(stepPortraitFsm(INITIAL_PORTRAIT_FSM, shifted(0.10, 0)).step1?.aligned, false);
    let state = INITIAL_PORTRAIT_FSM;
    for (let now = 0; now <= 4000; now += 100) {
      state = stepPortraitFsm(state, shifted(now <= ALIGN_HOLD_MS ? 0 : 0.10, now)).state;
    }
    assert.equal(state.phase, 'clean');
    state = stepPortraitFsm(state, shifted(0.15, 4100)).state;
    assert.equal(state.phase, 'clean');
    assert.equal(stepPortraitFsm(state, shifted(0.15, 4100 + REALIGN_HOLD_MS)).state.phase, 'step1');
    const fading = { ...state, phase: 'step2_aligned' as const, alignedAt: 4100 };
    assert.equal(stepPortraitFsm(fading, shifted(0.15, 4200)).state.phase, 'step1');
  });

  it('resets the pose hold after occlusion and ends prolonged unmeasurable pose quietly', () => {
    const start = { ...INITIAL_PORTRAIT_FSM, phase: 'step2' as const, pendingSince: 0 };
    const hidden = { ...alignedInput, keypoints: null };
    const first = stepPortraitFsm(start, { ...hidden, now: 400 });
    assert.equal(first.showSilhouette, false);
    const recovered = stepPortraitFsm(first.state, { ...alignedInput, now: 800 });
    assert.equal(recovered.state.pendingSince, 800);
    assert.equal(recovered.haptic, false);
    const again = stepPortraitFsm(recovered.state, { ...hidden, now: 900 });
    assert.equal(again.snapshot.step?.message, '仅参考构图');
    const end = stepPortraitFsm(again.state, { ...hidden, now: 900 + POSE_UNAVAILABLE_MS });
    assert.equal(end.state.phase, 'clean');
    assert.equal(end.haptic, false);
    assert.equal(stepPortraitFsm(again.state, { ...hidden, person: null, now: 1200 }).state.phase, 'step1');
  });
  it('does not count a shaky interval toward pose alignment', () => {
    const start = { ...INITIAL_PORTRAIT_FSM, phase: 'step2' as const, pendingSince: 0 };
    const shaking = stepPortraitFsm(start, { ...alignedInput, now: 600, shaking: true });
    assert.equal(shaking.state.phase, 'step2');
    assert.equal(shaking.haptic, false);
    const steady = stepPortraitFsm(shaking.state, { ...alignedInput, now: 700 });
    assert.equal(steady.state.pendingSince, 700);
    assert.equal(steady.haptic, false);
  });

  it('skips step 2 quietly when skipPose is enabled and only re-enters on framing loss', () => {
    const start = { ...INITIAL_PORTRAIT_FSM, phase: 'step2' as const, pendingSince: null };
    const driftedPose = keypoints.map((pt, index) =>
      index === 15 ? { ...pt, x: Math.min(1, pt.x + 0.4), y: Math.max(0, pt.y - 0.35) } : pt,
    );
    const skipped = stepPortraitFsm(start, {
      ...alignedInput,
      keypoints: driftedPose,
      skipPose: true,
      now: 100,
    });
    assert.equal(skipped.state.phase, 'clean');
    assert.equal(skipped.haptic, false);
    assert.equal(skipped.guidesVisible, false);

    // 姿势继续变化不应拉回 step2。
    const stillClean = stepPortraitFsm(skipped.state, {
      ...alignedInput,
      keypoints: driftedPose,
      skipPose: true,
      now: 100 + REALIGN_HOLD_MS + 200,
    });
    assert.equal(stillClean.state.phase, 'clean');

    // 机位构图明显偏离时仍会回到 step1。
    const lostFraming = { ...person, cx: person.cx + 0.3 };
    const pendingBack = stepPortraitFsm(stillClean.state, {
      ...alignedInput,
      person: lostFraming,
      skipPose: true,
      now: 2000,
    });
    const backToStep1 = stepPortraitFsm(pendingBack.state, {
      ...alignedInput,
      person: lostFraming,
      skipPose: true,
      now: 2000 + REALIGN_HOLD_MS,
    });
    assert.equal(backToStep1.state.phase, 'step1');
  });

  it('gives horizon rotation prompts in idle while still matching a template', () => {
    const tiltedIdle = stepPortraitFsm(INITIAL_PORTRAIT_FSM, {
      ...alignedInput,
      template: null,
      rollDeg: 6,
      now: 0,
    });
    assert.equal(tiltedIdle.snapshot.state, 'IDLE');
    assert.equal(tiltedIdle.snapshot.step?.id, 'horizon');
    assert.equal(tiltedIdle.snapshot.step?.direction, 'rotate_ccw');

    const levelIdle = stepPortraitFsm(tiltedIdle.state, {
      ...alignedInput,
      template: null,
      rollDeg: 0.4,
      now: 100,
    });
    assert.equal(levelIdle.snapshot.step?.id, 'seek');
    assert.equal(levelIdle.snapshot.step?.message, '正在匹配参考姿势');
  });
});
