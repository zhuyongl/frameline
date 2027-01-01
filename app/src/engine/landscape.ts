import type { GuidanceDirection, GuidanceStep } from '../types';
import type { LandscapeSceneKind, SubjectSignal } from '../vision/subjectRoute';
import { isHorizonLevel } from '../camera/horizon';
import { DARK_HINT } from '../vision/frameStats';
import { HORIZON_ENTER_DEG, HORIZON_EXIT_DEG } from './level';

export type LandscapeTemplateId = 'thirds' | 'symmetry' | 'golden' | 'leading';

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface LandscapeTemplate {
  id: LandscapeTemplateId;
  label: string;
}

export const LANDSCAPE_TEMPLATES: LandscapeTemplate[] = [
  { id: 'thirds', label: '三分' },
  { id: 'symmetry', label: '对称' },
  { id: 'golden', label: '黄金' },
  { id: 'leading', label: '引导' },
];

export { HORIZON_ENTER_DEG, HORIZON_EXIT_DEG };
export const SUBJECT_ENTER_OFFSET = 0.06;
export const SUBJECT_EXIT_OFFSET = 0.14;

const THIRDS = [1 / 3, 2 / 3] as const;
const GOLDEN = [1 - 0.6180339887, 0.6180339887] as const;

export function templateLabel(id: LandscapeTemplateId): string {
  return LANDSCAPE_TEMPLATES.find((item) => item.id === id)?.label ?? '三分';
}

export function gridStops(template: LandscapeTemplateId): readonly number[] {
  if (template === 'golden') {
    return GOLDEN;
  }
  if (template === 'symmetry') {
    return [0.5];
  }
  return THIRDS;
}

export function intersectionTargets(template: LandscapeTemplateId): NormalizedPoint[] {
  if (template === 'symmetry') {
    return [{ x: 0.5, y: 0.5 }];
  }
  const stops = gridStops(template === 'leading' ? 'thirds' : template);
  const points: NormalizedPoint[] = [];
  for (const x of stops) {
    for (const y of stops) {
      points.push({ x, y });
    }
  }
  return points;
}

export function nearestTarget(point: NormalizedPoint, targets: NormalizedPoint[]): NormalizedPoint {
  let best = targets[0] ?? { x: 0.5, y: 0.5 };
  let bestDist = Number.POSITIVE_INFINITY;
  for (const target of targets) {
    const dist = Math.hypot(point.x - target.x, point.y - target.y);
    if (dist < bestDist) {
      best = target;
      bestDist = dist;
    }
  }
  return best;
}

export function subjectOffset(subject: SubjectSignal, target: NormalizedPoint): number {
  return Math.hypot(subject.x - target.x, subject.y - target.y);
}

export interface LandscapeEvalInput {
  rollDeg: number;
  horizonReliable: boolean;
  shaking: boolean;
  scene: LandscapeSceneKind;
  template: LandscapeTemplateId;
  subject: SubjectSignal | null;
  tooDark?: boolean;
}

export interface LandscapeEvalResult {
  scene: LandscapeSceneKind;
  template: LandscapeTemplateId;
  target: NormalizedPoint | null;
  horizonErrorDeg: number;
  compositionError: number;
  aligned: boolean;
  step: GuidanceStep;
}

export function evaluateLandscape(input: LandscapeEvalInput): LandscapeEvalResult {
  // 平放、缺测时仍可调整已点选的主体，但不能据此宣布水平达标。
  const measured = input.horizonReliable && Number.isFinite(input.rollDeg);
  const horizonErrorDeg = measured ? Math.abs(input.rollDeg) : 90;
  const target =
    input.scene === 'subject' && input.subject
      ? nearestTarget(input.subject, intersectionTargets(input.template))
      : null;
  const compositionError =
    input.scene === 'subject' && input.subject && target ? subjectOffset(input.subject, target) : 0;

  const horizonOk = measured && isHorizonLevel(input.rollDeg, HORIZON_ENTER_DEG);
  const compositionOk = input.scene === 'wide' || compositionError <= SUBJECT_ENTER_OFFSET;
  const aligned = !input.shaking && !input.tooDark && horizonOk && compositionOk;

  return {
    scene: input.scene,
    template: input.template,
    target,
    horizonErrorDeg,
    compositionError,
    aligned,
    step: buildStep(input, target, aligned),
  };
}

function buildStep(
  input: LandscapeEvalInput,
  target: NormalizedPoint | null,
  aligned: boolean,
): GuidanceStep {
  if (input.shaking) {
    return step('shake', '请拿稳手机', null, false);
  }
  if (input.tooDark) {
    return step('dark', DARK_HINT, null, false);
  }
  const measured = input.horizonReliable && Number.isFinite(input.rollDeg);
  if (!measured && !target) return step('flat', '', null, false);
  if (measured && !isHorizonLevel(input.rollDeg, HORIZON_ENTER_DEG)) {
    if (input.rollDeg > 0) {
      return step('horizon-ccw', '向左旋转一点', 'rotate_ccw', false);
    }
    return step('horizon-cw', '向右旋转一点', 'rotate_cw', false);
  }
  if (input.scene === 'wide') {
    if (aligned) {
      return step('wide-ok', '水平已对齐', null, true);
    }
    return step('wide-thirds', '把地平线放到上三分线或下三分线', null, false);
  }
  if (input.subject && target) {
    const dx = input.subject.x - target.x;
    const dy = input.subject.y - target.y;
    if (Math.hypot(dx, dy) > SUBJECT_ENTER_OFFSET) {
      if (Math.abs(dx) >= Math.abs(dy)) {
        if (dx > 0) {
          return step('pan-right', '镜头往右转一点', 'right', false);
        }
        return step('pan-left', '镜头往左转一点', 'left', false);
      }
      if (dy < 0) {
        return step('tilt-up', '镜头往上抬一点', 'up', false);
      }
      return step('tilt-down', '镜头往下一点', 'down', false);
    }
  }
  if (!measured) return step('flat', '', null, false);
  return step('subject-ok', '构图已对齐', null, true);
}

function step(
  id: string,
  message: string,
  direction: GuidanceDirection | null,
  satisfied: boolean,
): GuidanceStep {
  return {
    id,
    state: satisfied ? 'CLEAN_CAPTURE' : 'STEP1_FRAMING',
    message,
    direction,
    satisfied,
  };
}

export function combinedError(result: LandscapeEvalResult): number {
  const horizonNorm = result.horizonErrorDeg / HORIZON_EXIT_DEG;
  const compositionNorm =
    result.scene === 'subject' ? result.compositionError / SUBJECT_EXIT_OFFSET : 0;
  return Math.max(horizonNorm, compositionNorm);
}

export function isEnterAligned(result: LandscapeEvalResult): boolean {
  return result.aligned;
}

export function isExitMisaligned(result: LandscapeEvalResult, shaking: boolean): boolean {
  if (shaking) {
    return false;
  }
  if (result.step.id === 'dark') {
    return true;
  }
  if (result.horizonErrorDeg >= HORIZON_EXIT_DEG) {
    return true;
  }
  if (result.scene === 'subject' && result.compositionError >= SUBJECT_EXIT_OFFSET) {
    return true;
  }
  return false;
}
