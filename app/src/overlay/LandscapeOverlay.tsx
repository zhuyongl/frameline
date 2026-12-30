import { Canvas, Circle, DashPathEffect, Line, vec } from '@shopify/react-native-skia';
import { useEffect, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';

import { horizonLineAngleDeg } from '../camera/horizon';
import type { LandscapeEvalResult } from '../engine/landscape';
import type { GuidanceDirection } from '../types';
import { compositionGuideLines, horizonGuideLine } from './geometry';

const GUIDE = 'rgba(245,245,245,0.78)';
const GUIDE_DIM = 'rgba(245,245,245,0.42)';
const ALIGNED = '#7DDC8A';

export function LandscapeOverlay({
  width,
  height,
  rollDeg,
  evalResult,
  visible,
  alignedVisual,
  fading,
  hint,
  direction,
  guideOpacity = 1,
}: {
  width: number;
  height: number;
  rollDeg: number;
  evalResult: LandscapeEvalResult | null;
  visible: boolean;
  alignedVisual: boolean;
  fading: boolean;
  hint: string | null;
  direction: GuidanceDirection | null;
  guideOpacity?: number;
}) {
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!visible) {
      opacity.setValue(0);
      return;
    }
    if (fading) {
      const animation = Animated.timing(opacity, {
        toValue: 0,
        duration: 650,
        useNativeDriver: true,
      });
      animation.start();
      return () => animation.stop();
    }
    opacity.setValue(guideOpacity);
    return undefined;
  }, [fading, guideOpacity, opacity, visible]);

  if (!visible || !evalResult || width <= 1 || height <= 1) {
    return null;
  }

  const color = alignedVisual ? ALIGNED : GUIDE;
  const horizon = horizonGuideLine(width, height, horizonLineAngleDeg(rollDeg));
  const lines = compositionGuideLines(
    width,
    height,
    evalResult.scene,
    evalResult.template,
    evalResult.target,
  );

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity }]}>
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        {lines.map((line, index) => (
          <Line
            key={`grid-${index}`}
            p1={vec(line.x1, line.y1)}
            p2={vec(line.x2, line.y2)}
            color={alignedVisual ? ALIGNED : GUIDE_DIM}
            style="stroke"
            strokeWidth={1.2}
          >
            {alignedVisual ? null : <DashPathEffect intervals={[7, 6]} />}
          </Line>
        ))}
        <Line
          p1={vec(horizon.x1, horizon.y1)}
          p2={vec(horizon.x2, horizon.y2)}
          color={color}
          style="stroke"
          strokeWidth={alignedVisual ? 2.2 : 1.6}
        >
          {alignedVisual ? null : <DashPathEffect intervals={[10, 7]} />}
        </Line>
        {evalResult.target ? (
          <Circle
            cx={evalResult.target.x * width}
            cy={evalResult.target.y * height}
            r={11}
            color={color}
            style="stroke"
            strokeWidth={1.4}
          >
            {alignedVisual ? null : <DashPathEffect intervals={[4, 4]} />}
          </Circle>
        ) : null}
      </Canvas>
      {hint ? (
        <View style={styles.hintWrap}>
          <Text style={[styles.hintText, alignedVisual && styles.hintAligned]}>
            {arrowFor(direction)}
            {hint}
          </Text>
        </View>
      ) : null}
    </Animated.View>
  );
}

function arrowFor(direction: GuidanceDirection | null): string {
  switch (direction) {
    case 'left':
    case 'rotate_ccw':
      return '← ';
    case 'right':
    case 'rotate_cw':
      return '→ ';
    case 'up':
      return '↑ ';
    case 'down':
      return '↓ ';
    default:
      return '';
  }
}

const styles = StyleSheet.create({
  hintWrap: {
    position: 'absolute',
    top: 12,
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  hintText: {
    color: '#F5F5F5',
    fontSize: 14,
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  hintAligned: {
    color: '#7DDC8A',
  },
});
