import { DeviceMotion } from 'expo-sensors';
import { useEffect, useMemo, useRef, useState } from 'react';

import {
  AdaptiveRollFilter,
  computeHorizonRoll,
  rotationRateMagnitude,
  type HorizonReading,
} from './horizon';

const UPDATE_MS = 32;
const STALE_MS = 800;
const UI_EMIT_MS = 32;
const ROLL_EMIT_DELTA = 0.08;
const SHAKE_DEG_PER_SEC = 85;

export interface HorizonState extends HorizonReading {
  shaking: boolean;
  overhead?: { x: number; y: number };
}

export interface HorizonFeed {
  get: () => HorizonState;
  subscribe: (listener: (state: HorizonState) => void) => () => void;
}

export const IDLE_HORIZON: HorizonState = {
  rollDeg: 0,
  pitchDeg: 0,
  hold: 'portrait',
  reliable: false,
  shaking: false,
};

/**
 * 零重渲染传感器订阅通道：
 * 使用自适应滤波跟手响应滚转角，并把实时值写入 ref 与局部订阅者，
 * 避免 30～60Hz 倾角微动触发 CameraScreen 整页重渲染。
 */
export function useHorizonFeed(enabled: boolean): HorizonFeed {
  const filterRef = useRef(new AdaptiveRollFilter());
  const currentRef = useRef<HorizonState>(IDLE_HORIZON);
  const listenersRef = useRef<Set<(state: HorizonState) => void>>(new Set());

  useEffect(() => {
    const notify = (state: HorizonState) => {
      currentRef.current = state;
      for (const listener of listenersRef.current) {
        listener(state);
      }
    };

    if (!enabled) {
      filterRef.current.reset();
      notify(IDLE_HORIZON);
      return;
    }

    let active = true;
    let lastEmitAt = 0;
    let lastRoll = 0;
    let lastShaking = false;
    let lastReliable = false;
    let reliableSamples = 0;
    DeviceMotion.setUpdateInterval(UPDATE_MS);
    // 传感器不可用或权限被拒绝时保留拍摄，不复用上一次有效倾角。
    let lastReadingAt = 0;
    const invalidate = () => {
      if (currentRef.current === IDLE_HORIZON) return;
      reliableSamples = 0;
      lastReliable = false;
      lastShaking = false;
      filterRef.current.reset();
      notify(IDLE_HORIZON);
    };
    const watchdog = setInterval(() => {
      if (active && Date.now() - lastReadingAt >= STALE_MS) invalidate();
    }, STALE_MS / 2);
    void DeviceMotion.requestPermissionsAsync().catch(() => {
      if (active) invalidate();
    });
    const subscription = DeviceMotion.addListener((measurement) => {
      if (!active) {
        return;
      }
      const gravity = measurement.accelerationIncludingGravity;
      if (!gravity || ![gravity.x, gravity.y, gravity.z].every(Number.isFinite)) {
        invalidate();
        return;
      }
      const magnitude = Math.hypot(gravity.x, gravity.y, gravity.z);
      if (magnitude < 7 || magnitude > 12.5) { invalidate(); return; }
      const reading = computeHorizonRoll(gravity, lastReliable);
      reliableSamples = reading.reliable ? Math.min(3, reliableSamples + 1) : 0;
      reading.reliable = reliableSamples === 3;
      lastReadingAt = Date.now();
      if (reading.reliable !== lastReliable || reading.hold !== currentRef.current.hold) filterRef.current.reset();
      const rollDeg = reading.reliable ? filterRef.current.next(reading.rollDeg) : 0;
      const shaking = rotationRateMagnitude(measurement.rotationRate) >= SHAKE_DEG_PER_SEC;
      const now = Date.now();
      const rollChanged = Math.abs(rollDeg - lastRoll) >= ROLL_EMIT_DELTA;
      const stateChanged = shaking !== lastShaking || reading.reliable !== lastReliable;
      if (!rollChanged && !stateChanged && now - lastEmitAt < UI_EMIT_MS) {
        return;
      }
      lastEmitAt = now;
      lastRoll = rollDeg;
      lastShaking = shaking;
      lastReliable = reading.reliable;
      notify({
        ...reading,
        ...(!reading.reliable && Math.hypot(gravity.x, gravity.y) < 2.4 && gravity.z < -8 ? { overhead: { x: gravity.x, y: -gravity.y } } : {}),
        rollDeg,
        shaking,
      });
    });

    return () => {
      active = false;
      clearInterval(watchdog);
      subscription.remove();
    };
  }, [enabled]);

  return useMemo<HorizonFeed>(
    () => ({
      get: () => currentRef.current,
      subscribe: (listener) => {
        listenersRef.current.add(listener);
        listener(currentRef.current);
        return () => {
          listenersRef.current.delete(listener);
        };
      },
    }),
    [],
  );
}

/** 兼容旧调用的响应式封装；高频路径请优先使用 `useHorizonFeed`。 */
export function useHorizon(enabled: boolean): HorizonState {
  const feed = useHorizonFeed(enabled);
  const [horizon, setHorizon] = useState<HorizonState>(() => feed.get());

  useEffect(() => {
    return feed.subscribe(setHorizon);
  }, [feed]);

  return horizon;
}
