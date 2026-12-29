/**
 * 引导状态机与规则引擎入口。
 * 状态流转：IDLE → STEP1_FRAMING → STEP2_POSE → CLEAN_CAPTURE。
 * M2 风景模式只走 STEP1 构图与 CLEAN 淡出。
 */
export type { GuidanceSnapshot, GuidanceState, GuidanceStep } from '../types';
export {
  evaluateLandscape,
  LANDSCAPE_TEMPLATES,
  type LandscapeTemplateId,
} from './landscape';
export { INITIAL_LANDSCAPE_FSM, stepLandscapeFsm } from './landscapeFsm';
export { useLandscapeGuidance } from './useLandscapeGuidance';
export { INITIAL_HYSTERESIS_STATE, stepHysteresis } from './hysteresis';

export const ENGINE_MODULE = 'engine' as const;

export const INITIAL_GUIDANCE_STATE = 'IDLE' as const;
