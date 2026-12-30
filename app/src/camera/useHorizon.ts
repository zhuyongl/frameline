import { DeviceMotion } from 'expo-sensors';
import { useEffect, useRef, useState } from 'react';

import {
  computeHorizonRoll,
  EmaFilter,
  rotationRateMagnitude,
  type HorizonReading,
} from './horizon';

const UPDATE_MS = 16;
const UI_EMIT_MS = 32;
const ROLL_EMIT_DELTA = 0.12;
const SHAKE_DEG_PER_SEC = 85;

export interface HorizonState extends HorizonReading {
  shaking: boolean;
}

const IDLE_HORIZON: HorizonState = {
  rollDeg: 0,
  pitchDeg: 0,
  hold: 'portrait',
  reliable: false,
  shaking: false,
};

export function useHorizon(enabled: boolean): HorizonState {
  const [horizon, setHorizon] = useState<HorizonState>(IDLE_HORIZON);
  const emaRef = useRef(new EmaFilter(0.18));

  useEffect(() => {
    if (!enabled) {
      emaRef.current.reset();
      setHorizon(IDLE_HORIZON);
      return;
    }

    let active = true;
    let lastEmitAt = 0;
    let lastRoll = 0;
    let lastShaking = false;
    DeviceMotion.setUpdateInterval(UPDATE_MS);
    void DeviceMotion.requestPermissionsAsync();
    const subscription = DeviceMotion.addListener((measurement) => {
      if (!active) {
        return;
      }
      const gravity = measurement.accelerationIncludingGravity;
      if (!gravity) {
        return;
      }
      const reading = computeHorizonRoll(gravity);
      const rollDeg = emaRef.current.next(reading.rollDeg);
      const shaking = rotationRateMagnitude(measurement.rotationRate) >= SHAKE_DEG_PER_SEC;
      const now = Date.now();
      const rollChanged = Math.abs(rollDeg - lastRoll) >= ROLL_EMIT_DELTA;
      const shakingChanged = shaking !== lastShaking;
      if (!rollChanged && !shakingChanged && now - lastEmitAt < UI_EMIT_MS) {
        return;
      }
      lastEmitAt = now;
      lastRoll = rollDeg;
      lastShaking = shaking;
      setHorizon({
        ...reading,
        rollDeg,
        shaking,
      });
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, [enabled]);

  return horizon;
}
