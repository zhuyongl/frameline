import type {
  IPoseRetriever,
  PoseRetrievalHit,
  PoseRetrievalQuery,
  PoseSpec,
  TemplateSpec,
} from '../types';

export function dotProduct(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    sum += (a[i] ?? 0) * (b[i] ?? 0);
  }
  return sum;
}

export function rankTemplatesByScene(
  templates: TemplateSpec[],
  sceneEmbedding: Float32Array,
  topK: number,
): Array<{ template: TemplateSpec; score: number }> {
  const scored = templates
    .filter((item): item is TemplateSpec & { bgEmbedding: Float32Array } =>
      item.mode === 'portrait' && !!item.poseSpec && !item.isHidden &&
      !item.embeddingPending && !!item.bgEmbedding)
    .map((template) => ({
      template,
      score: dotProduct(sceneEmbedding, template.bgEmbedding),
    }))
    .sort((left, right) => right.score - left.score);
  return scored.slice(0, Math.max(1, topK));
}

/** v1：MobileCLIP 场景向量点积召回 Top-K 姿势模板。 */
export class ScenePoseRetriever implements IPoseRetriever {
  readonly modelId = 'mobileclip-s0-dot-v1';

  constructor(private readonly templates: TemplateSpec[]) {}

  async retrieve(query: PoseRetrievalQuery): Promise<PoseRetrievalHit[]> {
    const ranked = rankTemplatesByScene(this.templates, query.sceneEmbedding, query.topK);
    const hits: PoseRetrievalHit[] = [];
    for (const item of ranked) {
      const poseSpec = item.template.poseSpec;
      if (!poseSpec) {
        continue;
      }
      hits.push({
        templateId: item.template.id,
        score: item.score,
        poseSpec,
      });
    }
    return hits;
  }
}

export function poseSpecOrEmpty(poseSpec: PoseSpec | null): PoseSpec | null {
  return poseSpec;
}
