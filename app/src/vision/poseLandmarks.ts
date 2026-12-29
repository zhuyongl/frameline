/** MediaPipe Pose Landmarker 33 点索引。 */
export const POSE = {
  nose: 0,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
} as const;

export const VISIBILITY_MIN = 0.35;

export interface JointAngleSpec {
  id: string;
  label: string;
  a: number;
  b: number;
  c: number;
}

/** 第二步只比对 8 组大关节角度，容差宽松。 */
export const CORE_JOINT_ANGLES: JointAngleSpec[] = [
  { id: 'left-elbow', label: '左臂', a: POSE.leftShoulder, b: POSE.leftElbow, c: POSE.leftWrist },
  { id: 'right-elbow', label: '右臂', a: POSE.rightShoulder, b: POSE.rightElbow, c: POSE.rightWrist },
  { id: 'left-shoulder', label: '左肩', a: POSE.leftElbow, b: POSE.leftShoulder, c: POSE.leftHip },
  { id: 'right-shoulder', label: '右肩', a: POSE.rightElbow, b: POSE.rightShoulder, c: POSE.rightHip },
  { id: 'left-hip', label: '左髋', a: POSE.leftShoulder, b: POSE.leftHip, c: POSE.leftKnee },
  { id: 'right-hip', label: '右髋', a: POSE.rightShoulder, b: POSE.rightHip, c: POSE.rightKnee },
  { id: 'left-knee', label: '左腿', a: POSE.leftHip, b: POSE.leftKnee, c: POSE.leftAnkle },
  { id: 'right-knee', label: '右腿', a: POSE.rightHip, b: POSE.rightKnee, c: POSE.rightAnkle },
];
