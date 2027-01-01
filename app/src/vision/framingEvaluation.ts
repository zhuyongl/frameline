/** 仅供离线回放与候选模型验收。未批准的模型没有进入实时取景的入口。 */
export type Box = readonly [number, number, number, number];
type Stamp = { sessionId: string; revision: number; frameId: number };
export type FramingRequest = Stamp & {
  frameRef: string;
  targetAspect: [number, number];
};
export type FramingEvaluationResult = Stamp & {
  decision: 'keep' | 'refine' | 'unknown' | 'reframe';
  bestCropBox?: Box;
  reason?: 'unsupported' | 'timeout' | 'invalid' | 'subjectCut' | 'lowConfidence' | 'aspectMismatch';
};
export interface IFramingEvaluator {
  evaluate(request: FramingRequest): Promise<FramingEvaluationResult>;
}

type Crop = Stamp & {
  source: 'CACNet' | 'GAIC';
  bestCropBox: Box;
  fullFrameScore?: number;
  bestCropScore?: number;
};
type Context = Stamp & {
  approved: Crop['source'] | null;
  referenceLocked: boolean;
  subject?: Box;
  ageMs: number;
  stable: boolean;
  margin?: number;
};

function valid(box: Box) {
  return box.length === 4 && box.every(v => Number.isFinite(v) && v >= 0 && v <= 1)
    && box[2] > box[0] && box[3] > box[1];
}

// 坐标先按有效画面宽高分别归一化，同画幅的建议框在归一化空间是正方形。
export function matchAspect(box: Box): Box | null {
  if (!valid(box)) return null;
  const [x1,y1,x2,y2] = box;
  const size = Math.max(x2-x1, y2-y1);
  const start = (center: number) => Math.max(0, Math.min(1-size, center - size/2));
  const x = start((x1+x2)/2), y = start((y1+y2)/2);
  return [x, y, x+size, y+size];
}

/** null 代表迟到的结果，调用方应直接丢弃，保留更新帧的结论。 */
export function evaluateCrop(c: Context, candidate: Crop): FramingEvaluationResult | null {
  const { sessionId, revision, frameId } = candidate;
  if (c.sessionId !== sessionId || c.revision !== revision || c.frameId !== frameId) return null;
  const stamp = {sessionId, revision, frameId};
  const reject = (reason: FramingEvaluationResult['reason']): FramingEvaluationResult =>
    ({ ...stamp, decision: 'unknown', reason });
  if (!c.approved || candidate.source !== c.approved || c.referenceLocked) return reject('unsupported');
  if (!Number.isFinite(c.ageMs) || c.ageMs < 0 || c.ageMs > 1500) return reject('timeout');
  const raw = candidate.bestCropBox;
  if (!raw || !valid(raw)) return reject('invalid');
  const box = matchAspect(raw)!;
  const [x,y,r,b] = box;
  const s = c.subject;
  if (s && (!valid(s) || x > s[0] || y > s[1] || r < s[2] || b < s[3])) return reject('subjectCut');
  if (!c.stable) return reject('lowConfidence');
  let improved = true;
  if (candidate.source === 'GAIC') {
    const { fullFrameScore: full, bestCropScore: best } = candidate;
    if (![full,best,c.margin].every(Number.isFinite) || c.margin! < 0) return reject('invalid');
    improved = best! - full! > c.margin!;
  }
  const shift = Math.max(Math.abs((x+r)/2-.5), Math.abs((y+b)/2-.5));
  const changed = (r-x)*(b-y) < .72 || shift > .05;
  return changed && improved ? { ...stamp, decision:'refine', bestCropBox: box } : { ...stamp, decision:'keep' };
}
