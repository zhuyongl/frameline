/**
 * 两步引导状态机。
 * IDLE 寻景 → STEP1 机位构图 → STEP2 姿势对齐（仅人像）→ CLEAN 淡出纯净抓拍。
 */
export type GuidanceState =
  | 'IDLE'
  | 'STEP1_FRAMING'
  | 'STEP2_POSE'
  | 'CLEAN_CAPTURE';

/** 拍摄者画面视角下的纠偏方向。 */
export type GuidanceDirection =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'forward'
  | 'back'
  | 'rotate_cw'
  | 'rotate_ccw'
  | 'zoom_in'
  | 'zoom_out';

/** 同一时刻只展示 1 条大白话指令。 */
export interface GuidanceStep {
  id: string;
  state: GuidanceState;
  /** 屏幕大白话，例如「退后一步」「手机降到胸口高度」。 */
  message: string;
  direction: GuidanceDirection | null;
  /** 当前步是否已达标（变绿、轻震、准备淡出）。 */
  satisfied: boolean;
}

/** 引擎对外输出的一帧引导快照。 */
export interface GuidanceSnapshot {
  state: GuidanceState;
  lockedTemplateId: string | null;
  step: GuidanceStep | null;
  /** 风景模式构图得分，0~1；人像模式可为 null。 */
  compositionScore: number | null;
}
