/**
 * 由 DeviceMotion 重力向量计算画面滚转角。
 * 坐标系与 expo-sensors 一致：X 向右、Y 向上、Z 从屏幕指向拍摄者。
 * 静止竖握时 accelerationIncludingGravity ≈ (0, -g, 0)。
 */

export interface GravitySample {
  x: number;
  y: number;
  z: number;
}

export type DeviceHold = 'portrait' | 'landscape-left' | 'landscape-right' | 'portrait-upside-down';

export interface HorizonReading {
  /** 相对当前握持方向的残余倾角，单位度。正值表示屏幕右侧偏低（顺时针歪）。 */
  rollDeg: number;
  hold: DeviceHold;
  /** 手机接近平放时重力的 XY 分量太小，倾角不可靠。 */
  reliable: boolean;
}

const RAD_TO_DEG = 180 / Math.PI;
const MIN_PLANAR_GRAVITY = 2.4;

export function computeHorizonRoll(gravity: GravitySample): HorizonReading {
  const planar = Math.hypot(gravity.x, gravity.y);
  const reliable = planar >= MIN_PLANAR_GRAVITY;
  // 竖握水平时 atan2(0, g) = 0；右侧下沉时 x > 0，倾角为正。
  const gravityAngle = Math.atan2(gravity.x, -gravity.y);
  const snapped = Math.round(gravityAngle / (Math.PI / 2)) * (Math.PI / 2);
  const residual = gravityAngle - snapped;
  return {
    rollDeg: residual * RAD_TO_DEG,
    hold: holdFromSnap(snapped),
    reliable,
  };
}

function holdFromSnap(snapped: number): DeviceHold {
  const quarter = Math.round(snapped / (Math.PI / 2));
  const normalized = ((quarter % 4) + 4) % 4;
  if (normalized === 1) {
    return 'landscape-right';
  }
  if (normalized === 2) {
    return 'portrait-upside-down';
  }
  if (normalized === 3) {
    return 'landscape-left';
  }
  return 'portrait';
}

export class EmaFilter {
  private value: number | null = null;

  constructor(private readonly alpha: number) {}

  next(sample: number): number {
    if (this.value == null) {
      this.value = sample;
      return sample;
    }
    this.value = this.alpha * sample + (1 - this.alpha) * this.value;
    return this.value;
  }

  reset(): void {
    this.value = null;
  }
}

export function isHorizonLevel(rollDeg: number, toleranceDeg: number): boolean {
  return Math.abs(rollDeg) <= toleranceDeg;
}

export function rotationRateMagnitude(
  rate: { alpha: number; beta: number; gamma: number } | null | undefined,
): number {
  if (!rate) {
    return 0;
  }
  return Math.hypot(rate.alpha, rate.beta, rate.gamma);
}

/** 把真实地平线画到取景框上时，屏幕旋转方向与设备滚转相反。 */
export function horizonLineAngleDeg(rollDeg: number): number {
  return -rollDeg;
}
