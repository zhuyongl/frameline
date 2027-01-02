export type PoseProfile = 'full' | 'lite' | 'full-video' | 'lite-video';

/** 原生层优先保留旧会话，冷启动且诊断模型不可用时只重试一次基础配置。 */
export async function prepareDiagnosticProfile<T extends { poseReady: boolean; retainedProfile?: PoseProfile }>(
  attempt: () => Promise<T | undefined>, baseline: () => Promise<T>,
): Promise<T & { retainedProfile?: PoseProfile }> {
  let requested: T | undefined;
  try { requested = await attempt(); } catch { /* 不让诊断模型故障阻断基础识别 */ }
  if (requested?.poseReady) return requested;
  const fallback = await baseline();
  return fallback.poseReady ? { ...fallback, retainedProfile: fallback.retainedProfile ?? 'full' } : fallback;
}
