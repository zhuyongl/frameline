import type { PoseKeypoint, TemplateSpec } from '../types';
import { contourFromKeypoints, inferFraming, inferPosture, poseIsPlausible } from './geometry';

export interface ImportDraft {
  id: string;
  imageUri: string;
  thumbUri: string;
  poses: PoseKeypoint[][];
  embedding: Float32Array;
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
  keypoints: PoseKeypoint[];
  embedding: Float32Array;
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
    bgEmbedding: input.embedding,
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
  embedding: Float32Array;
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
    bgEmbedding: input.embedding,
    framingSpec,
    poseSpec: null,
  };
}

export function serializeTemplateSpec(template: TemplateSpec): Record<string, unknown> {
  return {
    id: template.id,
    source: template.source,
    mode: template.mode,
    framing: template.framing,
    posture: template.posture,
    tags: template.tags,
    isPinned: template.isPinned,
    isHidden: template.isHidden,
    thumbUri: template.thumbUri,
    bgEmbedding: Array.from(template.bgEmbedding),
    framingSpec: template.framingSpec,
    poseSpec: template.poseSpec,
  };
}
