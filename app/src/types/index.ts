export type {
  CaptureIntent,
  CaptureMode,
  FramingKind,
  FramingSpec,
  PoseKeypoint,
  PoseSpec,
  PostureKind,
  ReferenceOverlayState,
  ResolvedScene,
  SupportLevel,
  TemplateMatch,
  TemplateSource,
  TemplateSpec,
} from './template';

export type {
  GuidanceDirection,
  GuidanceSnapshot,
  GuidanceState,
  GuidanceStep,
} from './guidance';

export type {
  CompositionScoreInput,
  CompositionScoreResult,
  ICompositionScorer,
  IPoseRetriever,
  PoseRetrievalHit,
  PoseRetrievalQuery,
} from './models';

/** TinyCLIP-8M INT8 场景向量维度。 */
export const SCENE_EMBEDDING_DIM = 512;

/** MediaPipe Pose Landmarker 关键点数量。 */
export const POSE_KEYPOINT_COUNT = 33;
