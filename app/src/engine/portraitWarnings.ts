import type { PoseKeypoint } from '../types';
import { POSE, VISIBILITY_MIN } from '../vision/poseLandmarks';

export interface PortraitWarning {
  id: string;
  message: string;
}

const EDGE = 0.045;
const HEADROOM_INTRUSION = 0.035;

function visible(point: PoseKeypoint | undefined): point is PoseKeypoint {
  return Boolean(point && point.visibility >= VISIBILITY_MIN);
}

function nearBottom(point: PoseKeypoint): boolean {
  return point.y >= 1 - EDGE;
}

function nearSide(point: PoseKeypoint): boolean {
  return point.x <= EDGE || point.x >= 1 - EDGE;
}

function croppedAtBottom(point: PoseKeypoint | undefined, templatePoint: PoseKeypoint | undefined): boolean {
  if (!visible(point) || !nearBottom(point)) {
    return false;
  }
  return !visible(templatePoint) || !nearBottom(templatePoint);
}

function croppedAtSide(point: PoseKeypoint | undefined, templatePoint: PoseKeypoint | undefined): boolean {
  if (!visible(point) || !nearSide(point)) {
    return false;
  }
  return !visible(templatePoint) || !nearSide(templatePoint);
}

/** 切关节与背景穿帮：同一时刻只返回一条大白话提醒。 */
export function detectPortraitWarnings(
  keypoints: PoseKeypoint[] | null,
  headroom: number | null,
  templateKeypoints: PoseKeypoint[] | null = null,
  headIntrusion = false,
): PortraitWarning | null {
  if (headIntrusion) {
    return { id: 'bg-intrusion', message: '往旁边移一点，避开头顶的路灯或树枝' };
  }
  if (headroom != null && headroom < HEADROOM_INTRUSION) {
    return { id: 'bg-intrusion', message: '头顶留白太少，留意别让路灯或树枝穿出来' };
  }
  if (!keypoints || keypoints.length < 33) {
    return null;
  }

  const leftKnee = keypoints[POSE.leftKnee];
  const rightKnee = keypoints[POSE.rightKnee];
  const leftAnkle = keypoints[POSE.leftAnkle];
  const rightAnkle = keypoints[POSE.rightAnkle];
  const templateLeftKnee = templateKeypoints?.[POSE.leftKnee];
  const templateRightKnee = templateKeypoints?.[POSE.rightKnee];
  const templateLeftAnkle = templateKeypoints?.[POSE.leftAnkle];
  const templateRightAnkle = templateKeypoints?.[POSE.rightAnkle];

  const kneeCropped =
    (croppedAtBottom(leftKnee, templateLeftKnee) && !visible(leftAnkle)) ||
    (croppedAtBottom(rightKnee, templateRightKnee) && !visible(rightAnkle));
  if (kneeCropped) {
    return { id: 'crop-knee', message: '画面别裁在膝盖上，往下一点或退后一步' };
  }

  const ankleCropped =
    croppedAtBottom(leftAnkle, templateLeftAnkle) || croppedAtBottom(rightAnkle, templateRightAnkle);
  if (ankleCropped) {
    return { id: 'crop-ankle', message: '画面别裁在脚踝上，稍微拉开一点' };
  }

  const leftWrist = keypoints[POSE.leftWrist];
  const rightWrist = keypoints[POSE.rightWrist];
  if (
    croppedAtSide(leftWrist, templateKeypoints?.[POSE.leftWrist]) ||
    croppedAtSide(rightWrist, templateKeypoints?.[POSE.rightWrist])
  ) {
    return { id: 'crop-wrist', message: '手部靠近画面边缘，稍微往中间收一点' };
  }

  return null;
}

export function portraitZoomAdvice(
  framing: 'env' | 'full' | 'half' | 'closeup',
  recommendedZoom: number,
  currentZoom: number,
): string | null {
  if (!Number.isFinite(currentZoom) || !Number.isFinite(recommendedZoom)) {
    return null;
  }
  if (Math.abs(currentZoom - recommendedZoom) < 0.45) {
    return null;
  }
  if (framing === 'half' || framing === 'closeup') {
    if (currentZoom + 0.2 < recommendedZoom) {
      return `切到 ${formatZoom(recommendedZoom)} 拍半身`;
    }
  }
  if ((framing === 'env' || framing === 'full') && currentZoom > recommendedZoom + 0.4) {
    return `切到 ${formatZoom(recommendedZoom)} 或退后一步`;
  }
  if (currentZoom + 0.2 < recommendedZoom) {
    return `切到 ${formatZoom(recommendedZoom)}`;
  }
  return null;
}

function formatZoom(zoom: number): string {
  return Number.isInteger(zoom) ? `${zoom}x` : `${zoom.toFixed(1)}x`;
}
