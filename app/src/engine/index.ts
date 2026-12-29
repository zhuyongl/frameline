/**
 * 引导状态机与规则引擎入口。
 * 状态流转：IDLE → STEP1_FRAMING → STEP2_POSE → CLEAN_CAPTURE。
 */
export type { GuidanceSnapshot, GuidanceState, GuidanceStep } from '../types';

export const ENGINE_MODULE = 'engine' as const;

export const INITIAL_GUIDANCE_STATE = 'IDLE' as const;
