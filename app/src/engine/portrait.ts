import { isHorizonLevel } from '../camera/horizon';
import type { GuidanceDirection, GuidanceStep, PoseKeypoint, TemplateSpec } from '../types';
import { CORE_JOINT_ANGLES, POSE, VISIBILITY_MIN } from '../vision/poseLandmarks';
import { DARK_HINT } from '../vision/frameStats';
import { portraitPitchAdvice } from './portraitPitch';
import { detectPortraitWarnings, portraitZoomAdvice } from './portraitWarnings';

export const HORIZON_ENTER_DEG = 1.2;
export const HORIZON_EXIT_DEG = 2.6;
export const CENTER_ENTER = 0.06;
export const CENTER_EXIT = 0.14;
export const HEIGHT_ENTER = 0.12;
export const HEIGHT_EXIT = 0.2;
export const HEADROOM_ENTER = 0.04;
export const HEADROOM_EXIT = 0.08;
export const POSE_ANGLE_ENTER_DEG = 22;
export const POSE_ANGLE_EXIT_DEG = 32;
export const STEP1_ENTER_ERROR = 0.06;
export const STEP1_EXIT_ERROR = 0.14;

export interface PersonObservation {
  cx: number;
  cy: number;
  heightRatio: number;
  headroom: number;
  keypoints: PoseKeypoint[] | null;
}

export interface PortraitStep1Input {
  rollDeg: number;
  horizonReliable: boolean;
  shaking: boolean;
  person: PersonObservation | null;
  template: TemplateSpec;
  currentZoom: number;
  pitchDeg?: number;
  tooDark?: boolean;
  headIntrusion?: boolean;
}

export interface PortraitStep1Result {
  aligned: boolean;
  error: number;
  person: PersonObservation | null;
  step: GuidanceStep;
}

export interface PoseArrow {
  id: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

export interface PortraitStep2Result {
  aligned: boolean;
  error: number;
  arrows: PoseArrow[];
  step: GuidanceStep;
}

function visible(point: PoseKeypoint | undefined): point is PoseKeypoint {
  return Boolean(point && point.visibility >= VISIBILITY_MIN);
}

export function observePerson(keypoints: PoseKeypoint[] | null): PersonObservation | null {
  if (!keypoints || keypoints.length < 33) {
    return null;
  }
  // 与离线建库的关键点回退路径保持一致，避免实时框和模板 framingSpec 口径不同。
  const visiblePoints = keypoints.filter((point) => point.visibility >= 0.3);
  if (visiblePoints.length < 6) {
    return null;
  }
  const xs = visiblePoints.map((point) => point.x);
  const ys = visiblePoints.map((point) => point.y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const face = keypoints.slice(0, 11).filter((point) => point.visibility >= 0.3);
  const headTop = (face.length > 0 ? Math.min(...face.map((point) => point.y)) : minY) - 0.03;
  return {
    cx: xs.reduce((sum, value) => sum + value, 0) / xs.length,
    cy: ys.reduce((sum, value) => sum + value, 0) / ys.length,
    heightRatio: Math.max(0.05, Math.min(1, maxY - minY)),
    headroom: Math.max(0, Math.min(1, headTop)),
    keypoints,
  };
}

export function targetObservation(template: TemplateSpec): PersonObservation {
  return (
    observePerson(template.poseSpec?.keypoints ?? null) ?? {
      cx: template.framingSpec.cx,
      cy: template.framingSpec.cy,
      heightRatio: template.framingSpec.heightRatio,
      headroom: template.framingSpec.headroom,
      keypoints: template.poseSpec?.keypoints ?? null,
    }
  );
}

export function observeFromTap(x: number, y: number): PersonObservation {
  return {
    cx: x,
    cy: y,
    heightRatio: 0.55,
    headroom: Math.max(0, y - 0.22),
    keypoints: null,
  };
}

export function evaluatePortraitStep1(input: PortraitStep1Input): PortraitStep1Result {
  const horizonError = input.horizonReliable ? Math.abs(input.rollDeg) / HORIZON_EXIT_DEG : 1;
  if (input.shaking) {
    return result(false, 1, input.person, step('shake', '请拿稳手机', null, false, 'STEP1_FRAMING'));
  }
  if (input.tooDark && !input.person) {
    return result(false, 1, input.person, step('dark', DARK_HINT, null, false, 'STEP1_FRAMING'));
  }
  if (!input.horizonReliable) {
    return result(false, 1, input.person, step('flat', '把手机立起来对准对方', null, false, 'STEP1_FRAMING'));
  }
  if (!isHorizonLevel(input.rollDeg, HORIZON_ENTER_DEG)) {
    const direction: GuidanceDirection = input.rollDeg > 0 ? 'rotate_ccw' : 'rotate_cw';
    const message = input.rollDeg > 0 ? '向左旋转一点' : '向右旋转一点';
    return result(false, Math.max(horizonError, 0.2), input.person, step('horizon', message, direction, false, 'STEP1_FRAMING'));
  }
  if (!input.person) {
    return result(false, 1, null, step('no-person', '请让对方站进取景框', null, false, 'STEP1_FRAMING'));
  }

  if (input.tooDark) {
    return result(false, 0.3, input.person, step('dark', DARK_HINT, null, false, 'STEP1_FRAMING'));
  }

  const warning = detectPortraitWarnings(
    input.person.keypoints,
    input.person.headroom,
    input.template.poseSpec?.keypoints ?? null,
    Boolean(input.headIntrusion),
  );
  if (warning) {
    return result(false, 0.2, input.person, step(warning.id, warning.message, null, false, 'STEP1_FRAMING'));
  }

  const target = targetObservation(input.template);
  const dx = input.person.cx - target.cx;
  const heightError = Math.abs(input.person.heightRatio - target.heightRatio);
  const headroomError = Math.abs(input.person.headroom - target.headroom);
  const centerError = Math.abs(dx);
  const error = Math.max(
    horizonError * 0.4,
    centerError / CENTER_EXIT,
    heightError / HEIGHT_EXIT,
    headroomError / HEADROOM_EXIT,
  );

  const pitchHint = portraitPitchAdvice(
    input.template.framing,
    input.pitchDeg,
    input.horizonReliable,
  );
  if (pitchHint) {
    return result(
      false,
      Math.max(error, STEP1_EXIT_ERROR),
      input.person,
      step(pitchHint.id, pitchHint.message, pitchHint.id.includes('down') ? 'down' : 'up', false, 'STEP1_FRAMING'),
    );
  }

  if (heightError <= HEIGHT_ENTER) {
    const zoomHint = portraitZoomAdvice(
      input.template.framing,
      input.template.framingSpec.recommendedZoom,
      input.currentZoom,
    );
    if (zoomHint) {
      return result(false, Math.max(error, 0.08), input.person, step('zoom', zoomHint, 'forward', false, 'STEP1_FRAMING'));
    }
  }

  if (heightError > HEIGHT_ENTER) {
    if (input.person.heightRatio < target.heightRatio) {
      const zoomHint =
        input.template.framingSpec.recommendedZoom >= 2 &&
        input.currentZoom < input.template.framingSpec.recommendedZoom - 0.2
          ? `切到 ${formatZoom(input.template.framingSpec.recommendedZoom)} 或走近一点`
          : '稍微走近一点';
      return result(false, error, input.person, step('closer', zoomHint, 'forward', false, 'STEP1_FRAMING'));
    }
    return result(false, error, input.person, step('back', '退后一步', 'back', false, 'STEP1_FRAMING'));
  }

  if (headroomError > HEADROOM_ENTER) {
    if (input.person.headroom < target.headroom) {
      return result(
        false,
        error,
        input.person,
        step('headroom-up', '镜头略微上抬留一点头顶空间', 'up', false, 'STEP1_FRAMING'),
      );
    }
    return result(false, error, input.person, step('headroom-down', '镜头往下一点', 'down', false, 'STEP1_FRAMING'));
  }

  if (centerError > CENTER_ENTER) {
    if (dx > 0) {
      return result(false, error, input.person, step('pan-right', '镜头往右转一点', 'right', false, 'STEP1_FRAMING'));
    }
    return result(false, error, input.person, step('pan-left', '镜头往左转一点', 'left', false, 'STEP1_FRAMING'));
  }

  return result(true, error, input.person, step('framing-ok', '机位已对齐', null, true, 'STEP1_FRAMING'));
}

export function isStep1ExitMisaligned(resultValue: PortraitStep1Result, shaking: boolean): boolean {
  if (shaking) {
    return false;
  }
  return resultValue.error >= STEP1_EXIT_ERROR || !resultValue.person;
}

function jointAngle(a: PoseKeypoint, b: PoseKeypoint, c: PoseKeypoint): number {
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const dot = abx * cbx + aby * cby;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (mag < 1e-6) {
    return 0;
  }
  const cosine = Math.min(1, Math.max(-1, dot / mag));
  return (Math.acos(cosine) * 180) / Math.PI;
}

export function evaluatePortraitStep2(
  live: PoseKeypoint[] | null,
  template: TemplateSpec,
): PortraitStep2Result {
  const targetPose = template.poseSpec;
  if (!targetPose) {
    return {
      aligned: true,
      error: 0,
      arrows: [],
      step: step('pose-skip', '可以拍了', null, true, 'STEP2_POSE'),
    };
  }
  if (!live || live.length < 33) {
    return {
      aligned: false,
      error: 1,
      arrows: [],
      step: step('pose-missing', '请让对方站进取景框', null, false, 'STEP2_POSE'),
    };
  }

  const arrows: PoseArrow[] = [];
  let compared = 0;
  let maxNorm = 0;
  let worstLabel = '姿势';
  let worstLive: PoseKeypoint | null = null;
  let worstTarget: PoseKeypoint | null = null;

  for (const joint of CORE_JOINT_ANGLES) {
    const liveA = live[joint.a];
    const liveB = live[joint.b];
    const liveC = live[joint.c];
    const targetA = targetPose.keypoints[joint.a];
    const targetB = targetPose.keypoints[joint.b];
    const targetC = targetPose.keypoints[joint.c];
    if (!visible(liveA) || !visible(liveB) || !visible(liveC)) {
      continue;
    }
    if (!visible(targetA) || !visible(targetB) || !visible(targetC)) {
      continue;
    }
    compared += 1;
    const delta = Math.abs(jointAngle(liveA, liveB, liveC) - jointAngle(targetA, targetB, targetC));
    const norm = delta / POSE_ANGLE_EXIT_DEG;
    if (delta > POSE_ANGLE_ENTER_DEG) {
      arrows.push({
        id: joint.id,
        fromX: liveB.x,
        fromY: liveB.y,
        toX: targetB.x,
        toY: targetB.y,
      });
    }
    if (norm > maxNorm) {
      maxNorm = norm;
      worstLabel = joint.label;
      worstLive = liveB;
      worstTarget = targetB;
    }
  }

  if (compared === 0) {
    return {
      aligned: false,
      error: 0.5,
      arrows: [],
      step: step('pose-partial', '请露出上半身，方便对姿势', null, false, 'STEP2_POSE'),
    };
  }

  if (arrows.length === 0) {
    return {
      aligned: true,
      error: maxNorm * (POSE_ANGLE_EXIT_DEG / POSE_ANGLE_ENTER_DEG) * 0.06,
      arrows: [],
      step: step('pose-ok', '姿势已对齐', null, true, 'STEP2_POSE'),
    };
  }

  const direction = arrowDirection(worstLive, worstTarget);
  return {
    aligned: false,
    error: Math.max(0.07, maxNorm),
    arrows,
    step: step('pose-adjust', `${worstLabel}再靠近虚线一点`, direction, false, 'STEP2_POSE'),
  };
}

export function isStep2ExitMisaligned(resultValue: PortraitStep2Result): boolean {
  return resultValue.error >= 0.14 || !resultValue.aligned && resultValue.error >= 0.14;
}

function arrowDirection(from: PoseKeypoint | null, to: PoseKeypoint | null): GuidanceDirection | null {
  if (!from || !to) {
    return null;
  }
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.hypot(dx, dy) < 0.02) {
    return null;
  }
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx > 0 ? 'right' : 'left';
  }
  return dy > 0 ? 'down' : 'up';
}

function formatZoom(zoom: number): string {
  return Number.isInteger(zoom) ? `${zoom}x` : `${zoom.toFixed(1)}x`;
}

function result(
  aligned: boolean,
  error: number,
  person: PersonObservation | null,
  stepValue: GuidanceStep,
): PortraitStep1Result {
  return { aligned, error, person, step: stepValue };
}

function step(
  id: string,
  message: string,
  direction: GuidanceDirection | null,
  satisfied: boolean,
  state: GuidanceStep['state'],
): GuidanceStep {
  return { id, state, message, direction, satisfied };
}
