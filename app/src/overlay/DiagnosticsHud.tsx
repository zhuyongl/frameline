import { StyleSheet, Text, View } from 'react-native';

import type { VisionDiagnostics } from '../engine/useUnifiedVision';

export function DiagnosticsHud({
  visible, previewMs,
  diagnostics,
  visionActive,
  sampleHz,
  failures,
}: {
  visible: boolean;
  previewMs: number | null;
  diagnostics: VisionDiagnostics | null;
  visionActive: boolean;
  sampleHz: number;
  failures: number;
}) {
  if (!visible) {
    return null;
  }

  const pose = diagnostics?.poseLatencyMs ?? 0;
  const scene = diagnostics?.sceneLatencyMs ?? 0;
  const interval = diagnostics?.sampleIntervalMs ?? 0;
  const dropped = diagnostics?.droppedFrames ?? 0;
  const skipped = diagnostics?.skippedFrames ?? 0;

  return (
    <View pointerEvents="none" style={styles.wrap}>
      <Text style={styles.line}>
        {diagnostics?.group} {diagnostics?.load} {diagnostics?.pressure} · {!visionActive ? '已暂停' : failures >= 3 ? '分析异常' : '运行中'}
      </Text>
      <Text style={styles.line}>
        预览回调 {previewMs ?? '—'} ms · 采样 {visionActive ? sampleHz.toFixed(1) : '0.0'} Hz · 已处理 {diagnostics?.processedFrames ?? 0} 帧
      </Text>
      <Text style={styles.line}>
        有效姿态 {visionActive ? (diagnostics?.validPoseHz ?? 0).toFixed(1) : '0.0'} Hz
      </Text>
      <Text style={styles.line}>
        P50 {diagnostics?.analysisP50Ms ?? 0} / P95 {diagnostics?.analysisP95Ms ?? 0} ms · {diagnostics?.latencySamples ?? 0} 帧
      </Text>
      <Text style={styles.line}>
        姿势 {pose} ms · 场景 {scene} ms
      </Text>
      <Text style={styles.line}>
        间隔 {interval} ms · 忙碌 {dropped} · 跳过 {skipped}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    right: 10,
    top: 10,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.55)',
    gap: 2,
  },
  line: {
    color: '#D8D8D8',
    fontSize: 11,
    fontWeight: '600',
  },
});
