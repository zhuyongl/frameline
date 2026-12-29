/** 模板来源：内置 20~30 个通用模板，或个人导入。 */
export type TemplateSource = 'builtin' | 'user';

/** 拍摄模式。 */
export type CaptureMode = 'portrait' | 'landscape';

/** 景别：环境人像 / 全身 / 半身 / 特写。 */
export type FramingKind = 'env' | 'full' | 'half' | 'closeup';

/** 人像姿态大类。风景模板可省略。 */
export type PostureKind = 'stand' | 'sit';

/** 机位与构图落点，对应 SQLite `framing_spec`。 */
export interface FramingSpec {
  /** 主体中心，归一化到 [0, 1]。 */
  cx: number;
  cy: number;
  /** 人物或主体身高 / 画面高度。 */
  heightRatio: number;
  /** 头顶留白占画面高度的比例，目标约 8%~15%。 */
  headroom: number;
  /** 推荐焦段倍率，例如 1 或 2。 */
  recommendedZoom: number;
}

/** MediaPipe Pose 单点，坐标归一化到图像宽高。 */
export interface PoseKeypoint {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

/** 人像姿势层，对应 SQLite `pose_spec`；风景模板为 `null`。 */
export interface PoseSpec {
  /** 归一化 33 关键点，顺序与 MediaPipe Pose Landmarker 一致。 */
  keypoints: PoseKeypoint[];
  /** 预平滑的柔滑人形 SVG 虚线路径。 */
  contourSvgPath: string;
}

/**
 * 本地模板库中的一条记录。
 * 字段对齐 docs/TECH_DESIGN.md 第四节 SQLite Schema。
 */
export interface TemplateSpec {
  id: string;
  source: TemplateSource;
  mode: CaptureMode;
  framing: FramingKind;
  posture: PostureKind | null;
  tags: string[];
  isPinned: boolean;
  isHidden: boolean;
  /** 左上角参考小图本地路径。 */
  thumbUri: string;
  /** MobileCLIP-S0 512 维 L2 归一化场景向量。 */
  bgEmbedding: Float32Array;
  framingSpec: FramingSpec;
  poseSpec: PoseSpec | null;
}

/** 场景检索召回的一条候选。 */
export interface TemplateMatch {
  template: TemplateSpec;
  /** 与当前场景向量的点积相似度。 */
  score: number;
}
