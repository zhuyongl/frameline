import {
  Canvas,
  DashPathEffect,
  Group,
  Line,
  Path,
  Rect,
  Skia,
  vec,
} from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';

import { horizonLineAngleDeg } from '../camera/horizon';
import type { PortraitStep1Result, PortraitStep2Result } from '../engine/portrait';
import type { GuidanceDirection, TemplateSpec } from '../types';
import { horizonGuideLine } from './geometry';

const GUIDE = 'rgba(245,245,245,0.82)';
const GUIDE_DIM = 'rgba(245,245,245,0.45)';
const ALIGNED = '#7DDC8A';
const ARROW = '#F2C14E';

export function PortraitOverlay({
  width,
  height,
  rollDeg,
  template,
  step1,
  step2,
  visible,
  alignedVisual,
  fading,
  showSilhouette,
  hint,
  direction,
  guideOpacity = 1,
}: {
  width: number;
  height: number;
  rollDeg: number;
  template: TemplateSpec | null;
  step1: PortraitStep1Result | null;
  step2: PortraitStep2Result | null;
  visible: boolean;
  alignedVisual: boolean;
  fading: boolean;
  showSilhouette: boolean;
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

  const contour = useMemo(() => {
    const svg = template?.poseSpec?.contourSvgPath;
    if (!svg) {
      return null;
    }
    return Skia.Path.MakeFromSVGString(svg);
  }, [template]);

  if (!visible || width <= 1 || height <= 1) {
    return null;
  }

  const color = alignedVisual ? ALIGNED : GUIDE;
  const horizon = horizonGuideLine(width, height, horizonLineAngleDeg(rollDeg));
  const box = framingBox(template, width, height);

  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity }]}>
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        <Line
          p1={vec(horizon.x1, horizon.y1)}
          p2={vec(horizon.x2, horizon.y2)}
          color={color}
          style="stroke"
          strokeWidth={alignedVisual ? 2.2 : 1.6}
        >
          {alignedVisual ? null : <DashPathEffect intervals={[10, 7]} />}
        </Line>
        {!showSilhouette && box ? (
          <>
            <Rect
              x={box.x}
              y={box.y}
              width={box.width}
              height={box.height}
              color={alignedVisual ? ALIGNED : GUIDE_DIM}
              style="stroke"
              strokeWidth={1.5}
            >
              {alignedVisual ? null : <DashPathEffect intervals={[8, 6]} />}
            </Rect>
            <Line
              p1={vec(box.x, box.headroomY)}
              p2={vec(box.x + box.width, box.headroomY)}
              color={alignedVisual ? ALIGNED : GUIDE_DIM}
              style="stroke"
              strokeWidth={1.2}
            >
              {alignedVisual ? null : <DashPathEffect intervals={[5, 5]} />}
            </Line>
          </>
        ) : null}
        {showSilhouette && contour ? (
          <Group transform={[{ scaleX: width }, { scaleY: height }]}>
            <Path
              path={contour}
              color={color}
              style="stroke"
              strokeWidth={2.2 / Math.max(width, height)}
            >
              {alignedVisual ? null : <DashPathEffect intervals={[0.018, 0.014]} />}
            </Path>
          </Group>
        ) : null}
        {showSilhouette && step2
          ? step2.arrows.map((arrow) => (
              <Line
                key={arrow.id}
                p1={vec(arrow.fromX * width, arrow.fromY * height)}
                p2={vec(arrow.toX * width, arrow.toY * height)}
                color={ARROW}
                style="stroke"
                strokeWidth={3}
              />
            ))
          : null}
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

function framingBox(template: TemplateSpec | null, width: number, height: number) {
  if (!template) {
    return null;
  }
  const spec = template.framingSpec;
  const boxHeight = Math.max(0.18, spec.heightRatio) * height;
  const boxWidth = Math.max(0.16, spec.heightRatio * 0.42) * width;
  const cx = spec.cx * width;
  const top = spec.headroom * height;
  return {
    x: cx - boxWidth / 2,
    y: top,
    width: boxWidth,
    height: boxHeight,
    headroomY: spec.headroom * height,
  };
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
    case 'forward':
      return '↑ ';
    case 'back':
      return '↓ ';
    default:
      return '';
  }
}

const styles = StyleSheet.create({
  hintWrap: {
    position: 'absolute',
    top: 12,
    left: 72,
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
