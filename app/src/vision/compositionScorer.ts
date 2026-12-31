import type {
  CompositionScoreInput,
  CompositionScoreResult,
  ICompositionScorer,
} from '../types';

export const RULE_COMPOSITION_MODEL_ID = 'rule-composition-v1';
export const TRAINED_COMPOSITION_MODEL_ID = 'composition-head-v15';

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** v1 规则构图分。没有自训练权重时继续走这条路径。 */
export class RuleCompositionScorer implements ICompositionScorer {
  readonly modelId = RULE_COMPOSITION_MODEL_ID;

  constructor(private readonly fallbackScore: () => number | null) {}

  async score(_input: CompositionScoreInput): Promise<CompositionScoreResult> {
    const score = this.fallbackScore();
    return {
      score: score == null ? 0.5 : clamp01(score),
      suggestedDirection: null,
    };
  }
}

export interface NativeCompositionBridge {
  scoreComposition(embedding: number[]): Promise<{
    ok: boolean;
    score: number;
    message: string;
  }>;
}

/** 路线 A：用已导出的构图打分头替换规则分。 */
export class TrainedCompositionScorer implements ICompositionScorer {
  readonly modelId = TRAINED_COMPOSITION_MODEL_ID;

  constructor(
    private readonly native: NativeCompositionBridge,
    private readonly fallback: ICompositionScorer,
  ) {}

  async score(input: CompositionScoreInput): Promise<CompositionScoreResult> {
    if (!input.sceneEmbedding || input.sceneEmbedding.length !== 512) {
      return this.fallback.score(input);
    }
    try {
      const result = await this.native.scoreComposition(Array.from(input.sceneEmbedding));
      if (!result.ok || !Number.isFinite(result.score)) {
        return this.fallback.score(input);
      }
      return {
        score: clamp01(result.score),
        suggestedDirection: null,
      };
    } catch {
      return this.fallback.score(input);
    }
  }
}

export function resolveCompositionScorer(input: {
  trainedReady: boolean;
  native: NativeCompositionBridge | null;
  fallbackScore: () => number | null;
}): ICompositionScorer {
  const rule = new RuleCompositionScorer(input.fallbackScore);
  if (!input.trainedReady || !input.native) {
    return rule;
  }
  return new TrainedCompositionScorer(input.native, rule);
}
