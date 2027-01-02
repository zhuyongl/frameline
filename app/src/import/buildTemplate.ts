import type { PoseKeypoint, TemplateSpec } from '../types';
import { SCENE_VERSION } from '../storage/parseTemplates';
import { contourFromKeypoints, inferFraming, inferPosture, poseIsPlausible } from './geometry';

export interface ImportDraft {
  id: string;
  imageUri: string;
  thumbUri: string;
  poses: PoseKeypoint[][];
  embedding: Float32Array | null;
}

export function nextImportId(now = Date.now(), index = 0): string {
  return `import-${now}-${index}`;
}

export function plausiblePoses(poses: PoseKeypoint[][]): PoseKeypoint[][] {
  return poses.filter((pose) => poseIsPlausible(pose));
}

export function buildPortraitTemplate(input: {
  id: string;
  thumbUri: string;
  overlayUri?: string;
  overlayWidth?: number;
  overlayHeight?: number;
  keypoints: PoseKeypoint[];
  embedding: Float32Array | null;
}): TemplateSpec {
  const { framing, framingSpec } = inferFraming(input.keypoints, 'portrait');
  return {
    id: input.id,
    source: 'user',
    mode: 'portrait',
    framing,
    posture: inferPosture(input.keypoints),
    tags: ['portrait', 'user', 'imported'],
    isPinned: false,
    isHidden: false,
    thumbUri: input.thumbUri,
    ...(input.overlayUri ? { overlayUri: input.overlayUri } : {}),
    ...(input.overlayWidth ? { overlayWidth: input.overlayWidth } : {}),
    ...(input.overlayHeight ? { overlayHeight: input.overlayHeight } : {}),
    bgEmbedding: input.embedding,
    ...(input.embedding ? { embeddingVersion: SCENE_VERSION } : { embeddingPending: true }),
    framingSpec,
    poseSpec: {
      keypoints: input.keypoints,
      contourSvgPath: contourFromKeypoints(input.keypoints),
    },
  };
}

export function buildLandscapeTemplate(input: {
  id: string;
  thumbUri: string;
  overlayUri?: string;
  overlayWidth?: number;
  overlayHeight?: number;
  embedding: Float32Array | null;
}): TemplateSpec {
  const { framing, framingSpec } = inferFraming(null, 'landscape');
  return {
    id: input.id,
    source: 'user',
    mode: 'landscape',
    framing,
    posture: null,
    tags: ['landscape', 'user', 'imported'],
    isPinned: false,
    isHidden: false,
    thumbUri: input.thumbUri,
    ...(input.overlayUri ? { overlayUri: input.overlayUri } : {}),
    ...(input.overlayWidth ? { overlayWidth: input.overlayWidth } : {}),
    ...(input.overlayHeight ? { overlayHeight: input.overlayHeight } : {}),
    bgEmbedding: input.embedding,
    ...(input.embedding ? { embeddingVersion: SCENE_VERSION } : { embeddingPending: true }),
    framingSpec,
    poseSpec: null,
  };
}

export function serializeTemplateSpec(template: TemplateSpec): Record<string, unknown> {
  return {
    id: template.id,
    importRevision: template.importRevision,
    embeddingVersion: template.embeddingVersion,
    source: template.source,
    mode: template.mode,
    framing: template.framing,
    posture: template.posture,
    tags: template.tags,
    isPinned: template.isPinned,
    isHidden: template.isHidden,
    thumbUri: template.thumbUri,
    ...(template.overlayUri ? { overlayUri: template.overlayUri } : {}),
    ...(template.overlayWidth ? { overlayWidth: template.overlayWidth } : {}),
    ...(template.overlayHeight ? { overlayHeight: template.overlayHeight } : {}),
    ...(template.bgEmbedding
      ? { bgEmbedding: Array.from(template.bgEmbedding) }
      : { embeddingPending: true }),
    framingSpec: template.framingSpec,
    poseSpec: template.poseSpec,
  };
}
