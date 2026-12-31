import { Canvas, Circle, Group } from '@shopify/react-native-skia';
import { Animated, StyleSheet, Text, View } from 'react-native';

import type { LandscapeEvalResult } from '../engine/landscape';
import type { LevelState } from '../engine/level';
import type { GuidanceDirection } from '../types';
import { compositionGuideLines } from './geometry';
import { GuidePath, guideSymbol, LevelMeter, MINT, SHADOW, useGuideOpacity, WHITE } from './GuidePrimitives';

export function LandscapeOverlay({
  width, height, level, evalResult, visible, alignedVisual, fading, hint, direction, guideOpacity = 1,
}: {
  width: number;
  height: number;
  level: LevelState;
  evalResult: LandscapeEvalResult | null;
  visible: boolean;
  alignedVisual: boolean;
  fading: boolean;
  hint: string | null;
  direction: GuidanceDirection | null;
  guideOpacity?: number;
}) {
  const opacity = useGuideOpacity(visible, fading, guideOpacity);
  if (!visible || !evalResult || width <= 1 || height <= 1) return null;
  const lines = compositionGuideLines(width, height, evalResult.scene, evalResult.template, evalResult.target);
  const grid = lines.map(({ x1, y1, x2, y2 }) => `M${x1} ${y1} L${x2} ${y2}`).join(' ');
  const target = evalResult.target;

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity }]}>
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        <Group opacity={level.mode === 'tilted' ? 0.2 : 0.38}>
          <GuidePath path={grid} weight={1} />
        </Group>
        {target && (
          <Group opacity={level.mode === 'tilted' ? 0.4 : 1}>
            <Circle cx={target.x * width} cy={target.y * height} r={10} color={SHADOW}
              style="stroke" strokeWidth={3.6} />
            <Circle cx={target.x * width} cy={target.y * height} r={10}
              color={alignedVisual ? MINT : WHITE} style="stroke" strokeWidth={1.8} />
          </Group>
        )}
      </Canvas>
      <LevelMeter level={level} landscape />
      {hint ? (
        <View style={styles.hintWrap}>
          <Text style={[styles.hintText, alignedVisual && styles.hintAligned]}>
            {guideSymbol(direction)}
            {hint}
          </Text>
        </View>
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  hintWrap: {
    position: 'absolute',
    bottom: 56,
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  hintText: {
    color: '#F5F5F5',
    fontSize: 14,
    fontWeight: '600',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.58)',
  },
  hintAligned: {
    color: MINT,
  },
});
