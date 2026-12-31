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
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';

import { horizonLineAngleDeg } from '../camera/horizon';
import type { PortraitStep1Result, PortraitStep2Result } from '../engine/portrait';
import type { GuidanceDirection, TemplateSpec } from '../types';
import { horizonGuideLine } from './geometry';

const GUIDE = 'rgba(245,245,245,0.88)';
const GUIDE_DIM = 'rgba(245,245,245,0.48)';
const GUIDE_SOFT = 'rgba(245,245,245,0.28)';
const HALO = 'rgba(0,0,0,0.58)';
const HALO_SOFT = 'rgba(0,0,0,0.24)';
const ALIGNED = '#7DDC8A';
const ARROW = '#F2C14E';

export function PortraitOverlay({
  width,
  height,
  rollDeg,
  template,
  step1: _step1,
  step2,
  visible,
  alignedVisual,
  fading,
  showSilhouette,
  hint,
  direction,
  guideOpacity = 1,
  flippedHorizontal = false,
  onSkipPose,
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
  flippedHorizontal?: boolean;
  onSkipPose?: () => void;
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
  const maxDim = Math.max(width, height);
  const contourTransform = flippedHorizontal
    ? [{ translateX: width }, { scaleX: -width }, { scaleY: height }]
    : [{ scaleX: width }, { scaleY: height }];
  const horizonStroke = alignedVisual ? 2.2 : 1.6;
  const showSkipButton = showSilhouette && !alignedVisual && !fading && Boolean(onSkipPose);

  return (
    <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { opacity }]}>
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        {/* 水平参考线双描边 */}
        <Line
          p1={vec(horizon.x1, horizon.y1)}
          p2={vec(horizon.x2, horizon.y2)}
          color={HALO}
          style="stroke"
          strokeWidth={horizonStroke + 2.2}
        >
          {alignedVisual ? null : <DashPathEffect intervals={[10, 7]} />}
        </Line>
        <Line
          p1={vec(horizon.x1, horizon.y1)}
          p2={vec(horizon.x2, horizon.y2)}
          color={color}
          style="stroke"
          strokeWidth={horizonStroke}
        >
          {alignedVisual ? null : <DashPathEffect intervals={[10, 7]} />}
        </Line>

        {/* Step 1 构图站位框与低透明度柔滑轮廓参考 */}
        {!showSilhouette && box ? (
          <>
            <Rect
              x={box.x}
              y={box.y}
              width={box.width}
              height={box.height}
              color={HALO}
              style="stroke"
              strokeWidth={3.5}
            >
              {alignedVisual ? null : <DashPathEffect intervals={[8, 6]} />}
            </Rect>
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
              color={HALO}
              style="stroke"
              strokeWidth={3.2}
            >
              {alignedVisual ? null : <DashPathEffect intervals={[5, 5]} />}
            </Line>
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

        {!showSilhouette && contour ? (
          <Group transform={contourTransform}>
            <Path
              path={contour}
              color={HALO_SOFT}
              style="stroke"
              strokeWidth={3.4 / maxDim}
            >
              <DashPathEffect intervals={[0.02, 0.016]} />
            </Path>
            <Path
              path={contour}
              color={GUIDE_SOFT}
              style="stroke"
              strokeWidth={1.5 / maxDim}
            >
              <DashPathEffect intervals={[0.02, 0.016]} />
            </Path>
          </Group>
        ) : null}

        {/* Step 2 全高亮人形轮廓 + 肢体引导箭头双描边 */}
        {showSilhouette && contour ? (
          <Group transform={contourTransform}>
            <Path
              path={contour}
              color={HALO}
              style="stroke"
              strokeWidth={4.6 / maxDim}
            >
              {alignedVisual ? null : <DashPathEffect intervals={[0.018, 0.014]} />}
            </Path>
            <Path
              path={contour}
              color={color}
              style="stroke"
              strokeWidth={2.2 / maxDim}
            >
              {alignedVisual ? null : <DashPathEffect intervals={[0.018, 0.014]} />}
            </Path>
          </Group>
        ) : null}
        {showSilhouette && step2
          ? step2.arrows.map((arrow) => (
              <Group key={arrow.id}>
                <Line
                  p1={vec(arrow.fromX * width, arrow.fromY * height)}
                  p2={vec(arrow.toX * width, arrow.toY * height)}
                  color={HALO}
                  style="stroke"
                  strokeWidth={5.4}
                />
                <Line
                  p1={vec(arrow.fromX * width, arrow.fromY * height)}
                  p2={vec(arrow.toX * width, arrow.toY * height)}
                  color={ARROW}
                  style="stroke"
                  strokeWidth={3}
                />
              </Group>
            ))
          : null}
      </Canvas>
      {hint || showSkipButton ? (
        <View pointerEvents="box-none" style={styles.hintWrap}>
          <View pointerEvents="box-none" style={styles.hintRow}>
            {hint ? (
              <View pointerEvents="none" style={styles.hintPill}>
                <Text style={[styles.hintText, alignedVisual && styles.hintAligned]}>
                  {arrowFor(direction)}
                  {hint}
                </Text>
              </View>
            ) : null}
            {showSkipButton ? (
              <Pressable onPress={onSkipPose} style={styles.skipPoseBtn} hitSlop={6}>
                <Text style={styles.skipPoseText}>跳过姿势</Text>
              </Pressable>
            ) : null}
          </View>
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
    bottom: 56,
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  hintPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.58)',
  },
  hintText: {
    color: '#F5F5F5',
    fontSize: 14,
    fontWeight: '600',
  },
  hintAligned: {
    color: '#7DDC8A',
  },
  skipPoseBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(28,28,28,0.82)',
    borderWidth: 1,
    borderColor: 'rgba(245,245,245,0.28)',
  },
  skipPoseText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
  },
});
