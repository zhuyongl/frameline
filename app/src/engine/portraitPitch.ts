import type { FramingKind } from '../types';

export interface PitchAdvice {
  id: string;
  message: string;
}

/** 人像 P1：按景别提示平视或轻微仰拍。pitchDeg 正值表示镜头朝上。 */
export function portraitPitchAdvice(
  framing: FramingKind,
  pitchDeg: number | null | undefined,
  reliable: boolean,
): PitchAdvice | null {
  if (!reliable || pitchDeg == null || !Number.isFinite(pitchDeg)) {
    return null;
  }
  if (framing === 'half' || framing === 'closeup') {
    if (pitchDeg <= -10) {
      return { id: 'pitch-up', message: '手机抬到平视对方' };
    }
    if (pitchDeg >= 14) {
      return { id: 'pitch-down', message: '手机降到平视，不要仰太多' };
    }
    return null;
  }
  if (framing === 'env') {
    if (pitchDeg <= -8) {
      return { id: 'pitch-env-up', message: '镜头略微上抬，改成平视或轻微仰拍' };
    }
    if (pitchDeg >= 24) {
      return { id: 'pitch-env-down', message: '手机放平一点，少仰一些' };
    }
    return null;
  }
  if (pitchDeg <= -12) {
    return { id: 'pitch-full-up', message: '手机拿到眼睛高度平视' };
  }
  if (pitchDeg >= 16) {
    return { id: 'pitch-full-down', message: '手机降到平视对方' };
  }
  return null;
}
