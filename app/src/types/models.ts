import type { GuidanceDirection } from './guidance';
import type { PoseKeypoint, PoseSpec } from './template';

/** 构图打分输入。v1 可由规则引擎实现，v1.5 替换为自训练打分头。 */
export interface CompositionScoreInput {
  /** 当前取景帧的紧凑表示，具体像素格式由实现决定。 */
  frame: ArrayBuffer | Float32Array;
  width: number;
  height: number;
  /** 可选的 512d 场景向量，便于与检索共用编码器。 */
  sceneEmbedding?: Float32Array;
}

export interface CompositionScoreResult {
  /** 0~1，越高越好。 */
  score: number;
  /** 建议的单步纠偏方向；已足够好时为 null。 */
  suggestedDirection: GuidanceDirection | null;
}

/**
 * v1.5 解耦接口：构图美学打分。
 * 热替换 Colab 自训练模型时保持此签名不变。
 */
export interface ICompositionScorer {
  readonly modelId: string;
  score(input: CompositionScoreInput): Promise<CompositionScoreResult>;
}

/** 场景 → 姿势检索查询。 */
export interface PoseRetrievalQuery {
  /** 背景 / 场景 512d L2 归一化向量。 */
  sceneEmbedding: Float32Array;
  topK: number;
  /** 可选：当前检测到的 33 关键点，供个性化重排。 */
  currentKeypoints?: PoseKeypoint[];
}

export interface PoseRetrievalHit {
  templateId: string;
  score: number;
  poseSpec: PoseSpec;
}

/**
 * v1.5 解耦接口：按场景检索 Top-K 姿势。
 * v1 可用 MobileCLIP 向量点积实现；v1.5 替换为双塔检索模型。
 */
export interface IPoseRetriever {
  readonly modelId: string;
  retrieve(query: PoseRetrievalQuery): Promise<PoseRetrievalHit[]>;
}
