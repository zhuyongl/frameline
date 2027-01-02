import type { PoseProfile } from './poseProfile';
import type { Group, LoadTier, Pressure } from './loadPolicy';

type Task = 'frame' | 'brightness' | 'pose' | 'scene' | 'preparePose' | 'prepareScene' | 'scheduler';
type Outcome = 'ok' | 'expired' | 'cancelled' | 'busy' | 'pressure' | 'unavailable' | 'frameError' | 'analysisError';
interface Entry {
  id: number;
  atMs: number;
  group: Group;
  profile?: PoseProfile;
  tier: LoadTier;
  pressure: Pressure;
  task: Task;
  status: Outcome | 'pending';
  frameMs?: number;
  preprocessMs?: number;
  inferenceMs?: number;
  totalMs?: number;
}

const ms = (value: number) => Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

/** 只记录枚举和时长。清空后，即使旧任务仍在运行，也只能更新已经移除的条目。 */
export function createAnalysisTrace(now = () => performance.now()) {
  let enabled = false;
  let origin = 0;
  let sequence = 0;
  const entries: Entry[] = [];
  function clear() {
    origin = now();
    entries.length = sequence = 0;
  }
  function begin(task: Task, group: Group, tier: LoadTier, pressure: Pressure, profile?: PoseProfile) {
    if (!enabled) return;
    const start = now();
    const item: Entry = { id: ++sequence, atMs: ms(start - origin), group, profile, tier, pressure, task, status: 'pending' };
    if (entries.length >= 240) entries.shift();
    entries.push(item);
    return {
      frame() { item.frameMs = ms(now() - start); },
      preprocessed() { item.preprocessMs = ms(now() - start - (item.frameMs ?? 0)); },
      finish(status: Outcome, inferenceMs?: number) {
        if (item.status !== 'pending') return;
        item.status = status;
        item.totalMs = ms(now() - start);
        if (inferenceMs !== undefined) item.inferenceMs = ms(inferenceMs);
      },
    };
  }
  return {
    clear, begin,
    setEnabled(value: boolean) {
      if (value !== enabled) clear();
      enabled = value;
    },
    snapshot() {
      const groupKey = (e: Entry) => [e.group, e.profile, e.task].filter(Boolean).join('/');
      const summary = [...new Set(entries.map(groupKey))].map(key => {
        const rows = entries.filter(e => groupKey(e) === key);
        const times = rows.filter(e => e.status === 'ok').map(e => e.totalMs!).sort((a,b) => a-b);
        const counts: Record<string, number> = {};
        for (const { status } of rows) counts[status] = (counts[status] ?? 0) + 1;
        const percentile = (p: number) => times[Math.ceil(times.length * p) - 1] ?? null;
        return { key, counts, p50Ms: percentile(.5), p95Ms: percentile(.95) };
      });
      return { schema: 1, discarded: sequence - entries.length, summary, entries: entries.map(e => ({ ...e })) };
    },
  };
}

export const analysisTrace = createAnalysisTrace();
export type TraceSpan = ReturnType<typeof analysisTrace.begin>;
