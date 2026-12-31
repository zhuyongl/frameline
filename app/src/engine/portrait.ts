import { isHorizonLevel } from '../camera/horizon';
import type { GuidanceDirection, GuidanceStep, PoseKeypoint, TemplateSpec } from '../types';
import { CORE_JOINT_ANGLES, VISIBILITY_MIN } from '../vision/poseLandmarks';
import { DARK_HINT } from '../vision/frameStats';
import { portraitPitchAdvice } from './portraitPitch';
import { detectPortraitWarnings, portraitZoomAdvice } from './portraitWarnings';
import { HORIZON_ENTER_DEG, HORIZON_EXIT_DEG } from './level';

export { HORIZON_ENTER_DEG, HORIZON_EXIT_DEG };
export const CENTER_ENTER = 0.06;
export const CENTER_EXIT = 0.14;
export const HEIGHT_ENTER = 0.12;
export const HEIGHT_EXIT = 0.2;
export const HEADROOM_ENTER = 0.04;
export const HEADROOM_EXIT = 0.08;
export const POSE_ANGLE_ENTER_DEG = 22;
export const POSE_ANGLE_EXIT_DEG = 32;
// 归一化坐标相减、关节角反算会在边界上产生浮点尾差。
function exceeds(value: number, limit: number): boolean {
  return value > limit + 1e-9;
}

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
  errors: { center: number; height: number; headroom: number; rollDeg: number } | null;
  requiresReframe: boolean;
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
  templateGroups: number;
  comparedGroups: number;
  maxAngleDeg: number | null;
  arrows: PoseArrow[];
  confirmed: PoseArrow | null;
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
  const { person } = input;
  const target = targetObservation(input.template);
  const dx = person ? person.cx - target.cx : 0;
  const errors = person && input.horizonReliable && Number.isFinite(input.rollDeg)
    ? {
        center: Math.abs(dx),
        height: Math.abs(person.heightRatio - target.heightRatio),
        headroom: Math.abs(person.headroom - target.headroom),
        rollDeg: Math.abs(input.rollDeg),
      }
    : null;
  function result(hint: GuidanceStep, requiresReframe = false): PortraitStep1Result {
    return { aligned: hint.satisfied, errors, requiresReframe, person, step: hint };
  }

  if (input.shaking) {
    return result(step('shake', '请拿稳手机', null, false, 'STEP1_FRAMING'), true);
  }
  if (input.tooDark && !input.person) {
    return result(step('dark', DARK_HINT, null, false, 'STEP1_FRAMING'), true);
  }
  if (!input.horizonReliable || !Number.isFinite(input.rollDeg)) {
    return result(step('flat', '把手机立起来对准对方', null, false, 'STEP1_FRAMING'), true);
  }
  if (!isHorizonLevel(input.rollDeg, HORIZON_ENTER_DEG)) {
    const direction: GuidanceDirection = input.rollDeg > 0 ? 'rotate_ccw' : 'rotate_cw';
    const message = input.rollDeg > 0 ? '向左旋转一点' : '向右旋转一点';
    return result(step('horizon', message, direction, false, 'STEP1_FRAMING'));
  }
  if (!input.person || !errors || !Object.values(errors).every(Number.isFinite)) {
    return result(step('no-person', '请让对方站进取景框', null, false, 'STEP1_FRAMING'), true);
  }

  if (input.tooDark) {
    return result(step('dark', DARK_HINT, null, false, 'STEP1_FRAMING'), true);
  }

  const warning = detectPortraitWarnings(
    input.person.keypoints,
    input.person.headroom,
    input.template.poseSpec?.keypoints ?? null,
    Boolean(input.headIntrusion),
  );
  if (warning) {
    return result(step(warning.id, warning.message, null, false, 'STEP1_FRAMING'), true);
  }

  const { height: heightError, headroom: headroomError, center: centerError } = errors;

  const pitchHint = portraitPitchAdvice(
    input.template.framing,
    input.pitchDeg,
    input.horizonReliable,
  );
  if (pitchHint) {
    return result(
      step(pitchHint.id, pitchHint.message, pitchHint.id.includes('down') ? 'down' : 'up', false, 'STEP1_FRAMING'),
      true,
    );
  }

  if (!exceeds(heightError, HEIGHT_ENTER)) {
    const zoomHint = portraitZoomAdvice(
      input.template.framing,
      input.template.framingSpec.recommendedZoom,
      input.currentZoom,
    );
    if (zoomHint) {
      return result(step('zoom', zoomHint, 'forward', false, 'STEP1_FRAMING'));
    }
  }

  if (exceeds(heightError, HEIGHT_ENTER)) {
    if (input.person.heightRatio < target.heightRatio) {
      const zoomHint =
        input.template.framingSpec.recommendedZoom >= 2 &&
        input.currentZoom < input.template.framingSpec.recommendedZoom - 0.2
          ? `切到 ${formatZoom(input.template.framingSpec.recommendedZoom)} 或走近一点`
          : '稍微走近一点';
      return result(step('closer', zoomHint, 'forward', false, 'STEP1_FRAMING'));
    }
    return result(step('back', '退后一步', 'back', false, 'STEP1_FRAMING'));
  }

  if (exceeds(headroomError, HEADROOM_ENTER)) {
    if (input.person.headroom < target.headroom) {
      return result(
        step('headroom-up', '镜头略微上抬留一点头顶空间', 'up', false, 'STEP1_FRAMING'),
      );
    }
    return result(step('headroom-down', '镜头往下一点', 'down', false, 'STEP1_FRAMING'));
  }

  if (exceeds(centerError, CENTER_ENTER)) {
    if (dx > 0) {
      return result(step('pan-right', '镜头往右转一点', 'right', false, 'STEP1_FRAMING'));
    }
    return result(step('pan-left', '镜头往左转一点', 'left', false, 'STEP1_FRAMING'));
  }

  return result(step('framing-ok', '机位已对齐', null, true, 'STEP1_FRAMING'));
}

export function isStep1ExitMisaligned(resultValue: PortraitStep1Result, shaking: boolean): boolean {
  if (shaking) {
    return false;
  }
  const { errors, requiresReframe } = resultValue;
  return requiresReframe || !errors ||
    exceeds(errors.center, CENTER_EXIT) ||
    exceeds(errors.height, HEIGHT_EXIT) ||
    exceeds(errors.headroom, HEADROOM_EXIT) ||
    exceeds(errors.rollDeg, HORIZON_EXIT_DEG);
}

function jointAngle(a?: PoseKeypoint, b?: PoseKeypoint, c?: PoseKeypoint): number | null {
  if (!visible(a) || !visible(b) || !visible(c)) {
    return null;
  }
  const abx = a.x - b.x;
  const aby = a.y - b.y;
  const cbx = c.x - b.x;
  const cby = c.y - b.y;
  const dot = abx * cbx + aby * cby;
  const mag = Math.hypot(abx, aby) * Math.hypot(cbx, cby);
  if (!Number.isFinite(mag) || mag < 1e-6) {
    return null;
  }
  const cosine = Math.min(1, Math.max(-1, dot / mag));
  return (Math.acos(cosine) * 180) / Math.PI;
}

export function evaluatePortraitStep2(
  live: PoseKeypoint[] | null,
  template: TemplateSpec,
  previous?: PoseArrow,
): PortraitStep2Result {
  const target = template.poseSpec?.keypoints;
  let templateGroups = 0;
  let comparedGroups = 0;
  let maxAngleDeg = 0;
  let priority = 0;
  let focus: PoseArrow | null = null;
  let confirmed: PoseArrow | null = null;
  let message = '';
  let direction: GuidanceDirection | null = null;

  for (const joint of CORE_JOINT_ANGLES) {
    const targetB = target?.[joint.b];
    const targetAngle = jointAngle(target?.[joint.a], targetB, target?.[joint.c]);
    if (!targetB || targetAngle == null) continue;
    templateGroups += 1;
    const liveB = live?.[joint.b];
    const liveAngle = jointAngle(live?.[joint.a], liveB, live?.[joint.c]);
    if (!liveB || liveAngle == null) continue;
    comparedGroups += 1;
    const delta = Math.abs(liveAngle - targetAngle);
    maxAngleDeg = Math.max(maxAngleDeg, delta);
    const same = previous?.id === joint.id &&
      previous.toX === targetB.x && previous.toY === targetB.y;
    if (!exceeds(delta, POSE_ANGLE_ENTER_DEG)) {
      if (same) confirmed = { ...previous, fromX: liveB.x, fromY: liveB.y };
      continue;
    }
    // 只给当前可测且仍需调整的关节少量优先权，防止相近误差反复抢提示。
    const rank = delta + (same ? 5 : 0);
    if (rank <= priority) continue;
    priority = rank;
    focus = {
      id: joint.id,
      fromX: same ? previous.fromX * 0.35 + liveB.x * 0.65 : liveB.x,
      fromY: same ? previous.fromY * 0.35 + liveB.y * 0.65 : liveB.y,
      toX: targetB.x,
      toY: targetB.y,
    };
    const label = joint.label.replace('臂', '肘').replace('腿', '膝');
    direction = arrowDirection(liveB, targetB);
    // 顶点位置相同也可能有角度差，例如只移动了手腕。
    message = direction ? `${label}移到黄圈`
      : joint.id.endsWith('elbow') || joint.id.endsWith('knee')
        ? `${label}再${targetAngle < liveAngle ? '弯' : '伸直'}一点`
        : `${label}角度跟随轮廓`;
  }

  if (comparedGroups === 0) {
    return {
      aligned: false,
      templateGroups,
      comparedGroups,
      maxAngleDeg: null,
      arrows: [],
      confirmed: null,
      step: step('pose-skip', '仅参考构图', null, false, 'STEP2_POSE'),
    };
  }

  if (!focus) {
    return {
      aligned: true,
      templateGroups,
      comparedGroups,
      maxAngleDeg,
      arrows: [],
      confirmed,
      step: step('pose-ok', '姿势已对齐', null, true, 'STEP2_POSE'),
    };
  }

  return {
    aligned: false,
    templateGroups,
    comparedGroups,
    maxAngleDeg,
    arrows: [focus],
    confirmed: null,
    step: step('pose-adjust', message, direction, false, 'STEP2_POSE'),
  };
}

export function isStep2ExitMisaligned(resultValue: PortraitStep2Result): boolean {
  return resultValue.maxAngleDeg != null && exceeds(resultValue.maxAngleDeg, POSE_ANGLE_EXIT_DEG);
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

function step(
  id: string,
  message: string,
  direction: GuidanceDirection | null,
  satisfied: boolean,
  state: GuidanceStep['state'],
): GuidanceStep {
  return { id, state, message, direction, satisfied };
}
