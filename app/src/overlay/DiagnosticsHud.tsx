import { StyleSheet, Text, View } from 'react-native';

import type { VisionDiagnostics } from '../engine/usePortraitVision';

export function DiagnosticsHud({
  visible,
  diagnostics,
  visionActive,
}: {
  visible: boolean;
  diagnostics: VisionDiagnostics | null;
  visionActive: boolean;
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
      <Text style={styles.line}>压测 {visionActive ? '识别中' : '已暂停'}</Text>
      <Text style={styles.line}>
        姿势 {pose} ms · 场景 {scene} ms
      </Text>
      <Text style={styles.line}>
        间隔 {interval} ms · 丢帧 {dropped} · 跳过 {skipped}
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
