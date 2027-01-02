import {
  POSE_KEYPOINT_COUNT,
  SCENE_EMBEDDING_DIM,
  type FramingKind,
  type PoseKeypoint,
  type PoseSpec,
  type PostureKind,
  type TemplateSpec,
} from '../types';

const FRAMING_KINDS: FramingKind[] = ['env', 'full', 'half', 'closeup'];
const POSTURE_KINDS: PostureKind[] = ['stand', 'sit'];
export const SCENE_VERSION = 'mobileclip-s0:17d3c037b1d488c1:rgb256-v1';

export class TemplateLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TemplateLoadError';
  }
}

function asFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TemplateLoadError(`${field} 必须是有限数值`);
  }
  return value;
}

function parseKeypoint(raw: unknown, index: number): PoseKeypoint {
  if (!raw || typeof raw !== 'object') {
    throw new TemplateLoadError(`关键点 #${index} 无效`);
  }
  const point = raw as Record<string, unknown>;
  return {
    x: asFiniteNumber(point.x, `关键点 #${index}.x`),
    y: asFiniteNumber(point.y, `关键点 #${index}.y`),
    z: asFiniteNumber(point.z, `关键点 #${index}.z`),
    visibility: asFiniteNumber(point.visibility, `关键点 #${index}.visibility`),
  };
}

function parsePoseSpec(raw: unknown, templateId: string): PoseSpec {
  if (!raw || typeof raw !== 'object') {
    throw new TemplateLoadError(`${templateId} 缺少姿势层`);
  }
  const pose = raw as Record<string, unknown>;
  if (!Array.isArray(pose.keypoints) || pose.keypoints.length !== POSE_KEYPOINT_COUNT) {
    throw new TemplateLoadError(`${templateId} 必须包含 ${POSE_KEYPOINT_COUNT} 个关键点`);
  }
  if (typeof pose.contourSvgPath !== 'string' || !pose.contourSvgPath.startsWith('M ')) {
    throw new TemplateLoadError(`${templateId} 轮廓路径无效`);
  }
  return {
    keypoints: pose.keypoints.map((item, index) => parseKeypoint(item, index)),
    contourSvgPath: pose.contourSvgPath,
  };
}

function parseEmbedding(raw: unknown, templateId: string): Float32Array {
  if (!Array.isArray(raw) || raw.length !== SCENE_EMBEDDING_DIM) {
    throw new TemplateLoadError(`${templateId} 场景向量必须是 ${SCENE_EMBEDDING_DIM} 维`);
  }
  const embedding = new Float32Array(SCENE_EMBEDDING_DIM);
  let sumSquares = 0;
  for (let i = 0; i < SCENE_EMBEDDING_DIM; i += 1) {
    const value = asFiniteNumber(raw[i], `${templateId}.bgEmbedding[${i}]`);
    embedding[i] = value;
    sumSquares += value * value;
  }
  const norm = Math.sqrt(sumSquares);
  if (!Number.isFinite(norm) || embedding.some(v => !Number.isFinite(v)) || norm < 1e-6) {
    throw new TemplateLoadError(`${templateId} 场景向量不能是全零`);
  }
  if (Math.abs(norm - 1) > 1e-2) {
    for (let i = 0; i < SCENE_EMBEDDING_DIM; i += 1) {
      embedding[i] = (embedding[i] ?? 0) / norm;
    }
  }
  return embedding;
}

export function parseTemplateSpec(raw: unknown): TemplateSpec {
  if (!raw || typeof raw !== 'object') {
    throw new TemplateLoadError('模板记录无效');
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id) {
    throw new TemplateLoadError('模板缺少 id');
  }
  if (record.source !== 'builtin' && record.source !== 'user') {
    throw new TemplateLoadError(`${record.id} source 非法`);
  }
  if (record.mode !== 'portrait' && record.mode !== 'landscape') {
    throw new TemplateLoadError(`${record.id} mode 非法`);
  }
  if (!FRAMING_KINDS.includes(record.framing as FramingKind)) {
    throw new TemplateLoadError(`${record.id} framing 非法`);
  }
  if (record.posture !== null && !POSTURE_KINDS.includes(record.posture as PostureKind)) {
    throw new TemplateLoadError(`${record.id} posture 非法`);
  }
  if (!Array.isArray(record.tags) || !record.tags.every((tag) => typeof tag === 'string')) {
    throw new TemplateLoadError(`${record.id} tags 非法`);
  }
  if (typeof record.thumbUri !== 'string' || !record.thumbUri) {
    throw new TemplateLoadError(`${record.id} 缺少参考小图`);
  }
  const manual = record.source === 'user' && record.embeddingPending === true;
  if (record.embeddingPending === true && (!manual || record.bgEmbedding != null)) {
    throw new TemplateLoadError(`${record.id} 场景向量状态冲突`);
  }
  // 旧手机索引没有编码器版本，保留参考与姿势，等用户发起离线补算。
  const legacyImport = record.source === 'user' && record.id.startsWith('import-') && record.bgEmbedding != null;
  const incompatible = record.embeddingVersion !== SCENE_VERSION &&
    (legacyImport || record.embeddingVersion != null);
  if (incompatible && record.source !== 'user') throw new TemplateLoadError('内置模板与场景模型版本不匹配');
  const pending = manual || incompatible;
  const framingRaw = record.framingSpec;
  if (!framingRaw || typeof framingRaw !== 'object') {
    throw new TemplateLoadError(`${record.id} 缺少构图参数`);
  }
  const framing = framingRaw as Record<string, unknown>;
  const poseSpec =
    record.mode === 'landscape' ? null : parsePoseSpec(record.poseSpec, record.id);

  const overlayUri = typeof record.overlayUri === 'string' && record.overlayUri ? record.overlayUri : undefined;
  const overlayWidth =
    typeof record.overlayWidth === 'number' && Number.isFinite(record.overlayWidth) && record.overlayWidth > 0
      ? record.overlayWidth
      : undefined;
  const overlayHeight =
    typeof record.overlayHeight === 'number' && Number.isFinite(record.overlayHeight) && record.overlayHeight > 0
      ? record.overlayHeight
      : undefined;

  return {
    id: record.id,
    ...(typeof record.importRevision === 'string' ? { importRevision: record.importRevision } : {}),
    ...(!pending && record.embeddingVersion === SCENE_VERSION ? { embeddingVersion: SCENE_VERSION } : {}),
    source: record.source,
    mode: record.mode,
    framing: record.framing as FramingKind,
    posture: (record.posture as PostureKind | null) ?? null,
    tags: record.tags as string[],
    isPinned: Boolean(record.isPinned),
    isHidden: Boolean(record.isHidden),
    thumbUri: record.thumbUri,
    ...(overlayUri ? { overlayUri } : {}),
    ...(overlayWidth ? { overlayWidth } : {}),
    ...(overlayHeight ? { overlayHeight } : {}),
    bgEmbedding: pending ? null : parseEmbedding(record.bgEmbedding, record.id),
    ...(pending ? { embeddingPending: true } : {}),
    framingSpec: {
      cx: asFiniteNumber(framing.cx, `${record.id}.cx`),
      cy: asFiniteNumber(framing.cy, `${record.id}.cy`),
      heightRatio: asFiniteNumber(framing.heightRatio, `${record.id}.heightRatio`),
      headroom: asFiniteNumber(framing.headroom, `${record.id}.headroom`),
      recommendedZoom: asFiniteNumber(framing.recommendedZoom, `${record.id}.recommendedZoom`),
    },
    poseSpec,
  };
}

export function parseTemplateBundle(raw: unknown): TemplateSpec[] {
  if (!Array.isArray(raw)) {
    throw new TemplateLoadError('模板包必须是数组');
  }
  return raw.map((item) => parseTemplateSpec(item));
}
