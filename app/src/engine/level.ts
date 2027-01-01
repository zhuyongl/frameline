import { horizonLineAngleDeg, isHorizonLevel } from '../camera/horizon';

export const HORIZON_ENTER_DEG = 1.2;
export const HORIZON_SETTLE_EXIT_DEG = 1.8;
export const HORIZON_EXIT_DEG = 2.6;
export const LEVEL_HOLD_MS = 500;

export interface LevelState {
  mode: 'hidden' | 'tilted' | 'settling' | 'locked';
  angle: number;
  since: number;
  correcting: boolean;
  haptic: boolean;
}

export const LEVEL_OFF: LevelState = {
  mode: 'hidden', angle: 0, since: 0, correcting: false, haptic: false,
};

/** 校平独立于人物站位、构图落点。退出容差内若仍有旋转口令，保留可见参照。 */
export function stepLevel(
  previous: LevelState,
  now: number,
  roll: number,
  reliable: boolean,
  rotationRequested: boolean,
): LevelState {
  if (!reliable || !Number.isFinite(roll)) return LEVEL_OFF;
  const error = Math.abs(roll);
  if (previous.mode === 'locked' && error < HORIZON_EXIT_DEG && !rotationRequested) {
    return previous.haptic ? { ...previous, haptic: false } : previous;
  }
  const entered = isHorizonLevel(roll, HORIZON_ENTER_DEG);
  const settlingHold =
    previous.mode === 'settling' && error <= HORIZON_SETTLE_EXIT_DEG && !rotationRequested;

  if (!entered && !settlingHold) {
    return {
      mode: 'tilted', angle: horizonLineAngleDeg(roll), since: now, haptic: false,
      correcting: previous.correcting || error >= HORIZON_EXIT_DEG,
    };
  }
  const since = previous.mode === 'settling' ? previous.since : now;
  if (!entered || now - since < LEVEL_HOLD_MS) {
    return { mode: 'settling', angle: 0, since, correcting: previous.correcting, haptic: false };
  }
  return { mode: 'locked', angle: 0, since: now, correcting: false, haptic: previous.correcting };
}
