import type { PoseKeypoint, SupportLevel, TemplateSpec } from '../types';

/** MediaPipe 33 点左右对称索引映射（0 为鼻尖保持不变）。 */
const MIRROR_INDEX_MAP: readonly number[] = [
  0, // 0 nose
  4, // 1 left_eye_inner <-> 4 right_eye_inner
  5, // 2 left_eye <-> 5 right_eye
  6, // 3 left_eye_outer <-> 6 right_eye_outer
  1, // 4
  2, // 5
  3, // 6
  8, // 7 left_ear <-> 8 right_ear
  7, // 8
  10, // 9 mouth_left <-> 10 mouth_right
  9, // 10
  12, // 11 left_shoulder <-> 12 right_shoulder
  11, // 12
  14, // 13 left_elbow <-> 14 right_elbow
  13, // 14
  16, // 15 left_wrist <-> 16 right_wrist
  15, // 16
  18, // 17 left_pinky <-> 18 right_pinky
  17, // 18
  20, // 19 left_index <-> 20 right_index
  19, // 20
  22, // 21 left_thumb <-> 22 right_thumb
  21, // 22
  24, // 23 left_hip <-> 24 right_hip
  23, // 24
  26, // 25 left_knee <-> 26 right_knee
  25, // 26
  28, // 27 left_ankle <-> 28 right_ankle
  27, // 28
  30, // 29 left_heel <-> 30 right_heel
  29, // 30
  32, // 31 left_foot_index <-> 32 right_foot_index
  31, // 32
];

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** 对 33 个关键点做水平镜像翻转，同时交换左右对称索引。 */
export function mirrorKeypointsHorizontal(keypoints: PoseKeypoint[]): PoseKeypoint[] {
  if (keypoints.length === 0) {
    return [];
  }
  return keypoints.map((_, index) => {
    const sourceIndex = MIRROR_INDEX_MAP[index] ?? index;
    const source = keypoints[sourceIndex] ?? keypoints[index]!;
    return {
      ...source,
      x: clamp01(1 - source.x),
    };
  });
}

/** 对人像/参考模板应用水平镜像翻转（SVG 轮廓由绘制层按 flippedHorizontal 变换）。 */
export function mirrorTemplateHorizontal(template: TemplateSpec): TemplateSpec {
  return {
    ...template,
    framingSpec: {
      ...template.framingSpec,
      cx: clamp01(1 - template.framingSpec.cx),
    },
    poseSpec: template.poseSpec
      ? {
          ...template.poseSpec,
          keypoints: mirrorKeypointsHorizontal(template.poseSpec.keypoints),
        }
      : null,
  };
}

/** 计算参考模板在当前实现中支持的最高引导级别。 */
export function supportLevelForTemplate(template: TemplateSpec): SupportLevel {
  if (template.mode === 'portrait' && template.poseSpec && template.poseSpec.keypoints.length >= 33) {
    return 'framingAndPose';
  }
  if (template.mode === 'portrait') {
    return 'framing';
  }
  return 'overlayOnly';
}
