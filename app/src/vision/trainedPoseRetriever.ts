import { SCENE_VERSION } from '../storage/parseTemplates';
import type {
  IPoseRetriever,
  PoseKeypoint,
  PoseRetrievalHit,
  PoseRetrievalQuery,
  TemplateSpec,
} from '../types';
import { POSE_KEYPOINT_COUNT } from '../types';
import { ScenePoseRetriever, rankTemplatesByScene } from './poseRetriever';

export const TRAINED_POSE_MODEL_ID = 'pose-two-tower-v15';

export function flattenPoseFeatures(keypoints: PoseKeypoint[]): number[] {
  const features: number[] = [];
  for (let i = 0; i < POSE_KEYPOINT_COUNT; i += 1) {
    const point = keypoints[i];
    features.push(point?.x ?? 0, point?.y ?? 0, point?.z ?? 0, point?.visibility ?? 0);
  }
  return features;
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < n; i += 1) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    dot += left * right;
    na += left * left;
    nb += right * right;
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 1e-8 ? dot / denom : 0;
}

export interface NativePoseTowerBridge {
  encodePoseTower(features: number[]): Promise<{ ok: boolean; embedding: number[]; message: string }>;
  projectScene(embedding: number[]): Promise<{ ok: boolean; embedding: number[]; message: string }>;
}

/** 路线 B：场景塔与姿势塔向量检索。失败时回退到 v1 点积。 */
export class TwoTowerPoseRetriever implements IPoseRetriever {
  readonly modelId = TRAINED_POSE_MODEL_ID;
  private readonly fallback: ScenePoseRetriever;
  private readonly poseCache = new Map<string, Float32Array>();

  constructor(
    private readonly templates: TemplateSpec[],
    private readonly native: NativePoseTowerBridge,
  ) {
    this.fallback = new ScenePoseRetriever(templates);
  }

  async retrieve(query: PoseRetrievalQuery): Promise<PoseRetrievalHit[]> {
    try {
      const projected = await this.native.projectScene(Array.from(query.sceneEmbedding));
      if (!projected.ok || projected.embedding.length === 0) {
        return this.fallback.retrieve(query);
      }
      const queryVec = Float32Array.from(projected.embedding);
      const hits: PoseRetrievalHit[] = [];
      for (const template of this.templates) {
        if (template.mode !== 'portrait' || !template.poseSpec || template.isHidden || template.embeddingVersion !== SCENE_VERSION || template.embeddingPending || !template.bgEmbedding) {
          continue;
        }
        const poseVec = await this.poseEmbedding(template);
        if (!poseVec) {
          continue;
        }
        hits.push({
          templateId: template.id,
          score: cosineSimilarity(queryVec, poseVec),
          poseSpec: template.poseSpec,
        });
      }
      hits.sort((left, right) => right.score - left.score);
      if (hits.length === 0) {
        return this.fallback.retrieve(query);
      }
      return hits.slice(0, Math.max(1, query.topK));
    } catch {
      return this.fallback.retrieve(query);
    }
  }

  private async poseEmbedding(template: TemplateSpec): Promise<Float32Array | null> {
    const cached = this.poseCache.get(template.id);
    if (cached) {
      return cached;
    }
    const keypoints = template.poseSpec?.keypoints;
    if (!keypoints) {
      return null;
    }
    const encoded = await this.native.encodePoseTower(flattenPoseFeatures(keypoints));
    if (!encoded.ok || encoded.embedding.length === 0) {
      return null;
    }
    const vector = Float32Array.from(encoded.embedding);
    this.poseCache.set(template.id, vector);
    return vector;
  }
}

export function resolvePoseRetriever(input: {
  templates: TemplateSpec[];
  trainedReady: boolean;
  native: NativePoseTowerBridge | null;
}): IPoseRetriever {
  if (!input.trainedReady || !input.native) {
    return new ScenePoseRetriever(input.templates);
  }
  return new TwoTowerPoseRetriever(input.templates, input.native);
}

export { rankTemplatesByScene };
