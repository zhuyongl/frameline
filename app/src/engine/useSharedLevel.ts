import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';

import type { HorizonFeed } from '../camera/useHorizon';
import { LEVEL_OFF, stepLevel, type LevelState } from './level';

/**
 * 跨模式共享三段式水平仪状态：
 * - 在智能（含 unknown）/ 人像 / 风景之间切换不重置水平状态与消抖计时；
 * - 仅在 mode（hidden / tilted / settling / locked）变化时更新 React 状态，
 *   旋转过程中的角度变化交由 LevelMeter 直接订阅 horizonFeed 驱动，避免拖累全屏刷新。
 */
export function useSharedLevel({
  enabled,
  horizonFeed,
  rotationRequested,
  suppressHaptic,
  hapticsEnabled,
}: {
  enabled: boolean;
  horizonFeed: HorizonFeed;
  rotationRequested: boolean;
  suppressHaptic: boolean;
  hapticsEnabled: boolean;
}): LevelState {
  const levelRef = useRef<LevelState>(LEVEL_OFF);
  const [level, setLevel] = useState<LevelState>(LEVEL_OFF);
  const rotationReqRef = useRef(rotationRequested);
  const suppressHapticRef = useRef(suppressHaptic);
  const hapticsEnabledRef = useRef(hapticsEnabled);

  rotationReqRef.current = rotationRequested;
  suppressHapticRef.current = suppressHaptic;
  hapticsEnabledRef.current = hapticsEnabled;

  useEffect(() => {
    if (!enabled) {
      levelRef.current = LEVEL_OFF;
      setLevel(LEVEL_OFF);
      return;
    }

    let hold = horizonFeed.get().hold;
    const sync = () => {
      const h = horizonFeed.get();
      if (h.hold !== hold) {
        hold = h.hold;
        levelRef.current = LEVEL_OFF;
        setLevel(LEVEL_OFF);
      }
      const next = stepLevel(
        levelRef.current,
        Date.now(),
        h.rollDeg,
        h.reliable && !h.shaking,
        rotationReqRef.current,
      );
      const prevMode = levelRef.current.mode;
      levelRef.current = next;
      if (next.haptic && hapticsEnabledRef.current && !suppressHapticRef.current) {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      }
      if (next.mode !== prevMode) {
        setLevel(next);
      }
    };

    sync();
    const timer = setInterval(sync, 80);
    return () => clearInterval(timer);
  }, [enabled, horizonFeed]);

  // 当主引导立刻要求或解除水平旋转口令时同步检查一次模式切换
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const h = horizonFeed.get();
    const next = stepLevel(
      levelRef.current,
      Date.now(),
      h.rollDeg,
      h.reliable && !h.shaking,
      rotationRequested,
    );
    const prevMode = levelRef.current.mode;
    levelRef.current = next;
    if (next.mode !== prevMode) {
      setLevel(next);
    }
  }, [enabled, horizonFeed, rotationRequested]);

  return level;
}
