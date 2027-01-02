import { SCENE_VERSION } from '../storage/parseTemplates';
import type {
  IPoseRetriever,
  PoseRetrievalHit,
  PoseRetrievalQuery,
  PoseSpec, PoseKeypoint,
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

function visible(point?: PoseKeypoint) {
  return !!point && point.visibility >= .55 && point.y >= 0 && point.y <= 1 && point.x >= 0 && point.x <= 1;
}

export function refineFraming(item: TemplateSpec): TemplateSpec {
  if (item.source === 'builtin' && item.overlayUri) return item;
  const k = item.poseSpec?.keypoints;
  if (!k) return item;
  const shoulders = visible(k[11]) && visible(k[12]) ? Math.abs(k[11]!.x - k[12]!.x) : 0;
  const framing = item.framing === 'full' && item.framingSpec.heightRatio <= .60 ? 'env'
    : item.framing === 'half' && shoulders >= .45 && !visible(k[25]) && !visible(k[26]) ? 'closeup' : item.framing;
  return { ...item, framing };
}

export function compatibleTemplates<T extends TemplateSpec>(items: T[], points?: PoseKeypoint[]) {
  if (!points || !visible(points[11]) || !visible(points[12])) return items;
  const joints = [13,14,15,16,25,26,27,28].filter(i => visible(points[i]));
  const close = Math.abs(points[11]!.x - points[12]!.x) > .42;
  const legs = joints.some(i => i >= 25);
  const matches = items.filter(t => {
    if (close && !legs && t.framing !== 'closeup') return false;
    if (!legs && (t.framing === 'full' || t.framing === 'env')) return false;
    if (legs && t.framing === 'closeup') return false;
    return !joints.length || joints.some(i => visible(t.poseSpec?.keypoints[i]));
  });
  if (matches.length) return matches;
  const half = items.filter(t => t.framing === 'half');
  return half.length ? half : items;
}

export function rankTemplatesByScene(
  templates: TemplateSpec[],
  sceneEmbedding: Float32Array,
  topK: number,
  points?: PoseKeypoint[],
): Array<{ template: TemplateSpec; score: number }> {
  const pool = templates
    .filter((item): item is TemplateSpec & { bgEmbedding: Float32Array } =>
      item.mode === 'portrait' && !!item.poseSpec && !item.isHidden &&
      item.embeddingVersion === SCENE_VERSION && !item.embeddingPending && !!item.bgEmbedding && item.bgEmbedding.length === sceneEmbedding.length);
  const scored = compatibleTemplates(pool, points)
    .map((template) => ({
      template,
      score: dotProduct(sceneEmbedding, template.bgEmbedding),
    }))
    .sort((left, right) => right.score - left.score);
  return scored.slice(0, Math.max(1, topK));
}

/** v1：TinyCLIP 场景向量点积召回 Top-K 姿势模板。 */
export class ScenePoseRetriever implements IPoseRetriever {
  readonly modelId = 'tinyclip-8m-int8-dot-v1';

  constructor(private readonly templates: TemplateSpec[]) {}

  async retrieve(query: PoseRetrievalQuery): Promise<PoseRetrievalHit[]> {
    const ranked = rankTemplatesByScene(this.templates, query.sceneEmbedding, query.topK, query.currentKeypoints);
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
