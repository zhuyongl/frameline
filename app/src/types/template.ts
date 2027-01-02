/** 模板来源：内置 20~30 个通用模板，或个人导入。 */
export type TemplateSource = 'builtin' | 'user';

/** 拍摄模式（模板归属类别，保持与离线建库一致）。 */
export type CaptureMode = 'portrait' | 'landscape';

/** 相机常驻拍摄意图。 */
export type CaptureIntent = 'smart' | 'portrait' | 'landscape';

/** 运行时解析出的现场场景。 */
export type ResolvedScene = 'portrait' | 'landscape' | 'unknown';

/** 参考模板当前可对齐级别。 */
export type SupportLevel = 'overlayOnly' | 'framing' | 'framingAndPose';

/** 参考图叠加会话状态。 */
export interface ReferenceOverlayState {
  templateId: string;
  scene: Exclude<ResolvedScene, 'unknown'>;
  support: SupportLevel;
  displayMode: 'outline' | 'ghost';
  ghostOpacity: number;
  flippedHorizontal: boolean;
  offsetX: number;
  offsetY: number;
  scale: number;
}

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
 * 离线模板与手机导入记录的字段差异见 docs/ARCHITECTURE.md#storage。
 */
export interface TemplateSpec {
  /** 私人副本版本，用于拒绝旧任务回写同名的新副本。 */
  importRevision?: string;
  embeddingVersion?: string;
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
  /** Phase 1 本地中等分辨率去定位参考副本（用于半透明原图叠影）。 */
  overlayUri?: string;
  overlayWidth?: number;
  overlayHeight?: number;
  /** TinyCLIP-8M INT8 512 维 L2 归一化场景向量。 */
  bgEmbedding: Float32Array | null;
  /** 缺少场景编码时仅手动使用，不参与任何自动召回。 */
  embeddingPending?: boolean;
  framingSpec: FramingSpec;
  poseSpec: PoseSpec | null;
}

/** 场景检索召回的一条候选。 */
export interface TemplateMatch {
  template: TemplateSpec;
  /** 与当前场景向量的点积相似度。 */
  score: number;
}
