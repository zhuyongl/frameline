import { Canvas, Circle, Group, Skia } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { lineSourceFor } from '../storage/builtinTemplates';
import { referenceScale } from '../engine/referenceTransform';
import type { LevelState } from '../engine/level';
import type { PortraitStep2Result } from '../engine/portrait';
import type { GuidanceDirection, TemplateSpec } from '../types';
import { framingCorners, poseMarker } from './geometry';
import { GOLD, GuidePath, guideSymbol, MINT, SHADOW, useGuideOpacity, WHITE } from './GuidePrimitives';

function TargetRing({ x, y }: { x: number; y: number }) {
  const scale = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const pulse = Animated.loop(Animated.sequence([1.12, 1].map(toValue =>
      Animated.timing(scale, { toValue, duration: 800, useNativeDriver: true, isInteraction: false }),
    )));
    pulse.start();
    return () => pulse.stop();
  }, [scale]);
  return (
    <Animated.View pointerEvents="none" style={[styles.ring, {
      left: x - 11, top: y - 11, transform: [{ scale }],
    }]}>
      <View style={styles.ringInner} />
    </Animated.View>
  );
}

export function PortraitOverlay({
  width, height, level, template, step2, visible, alignedVisual, fading,
  showSilhouette, suppressPose, hint, direction, guideOpacity = 1,
  adjustment, flippedHorizontal = false, onSkipPose,
}: {
  width: number;
  height: number;
  level: LevelState;
  template: TemplateSpec | null;
  step2: PortraitStep2Result | null;
  visible: boolean;
  alignedVisual: boolean;
  fading: boolean;
  showSilhouette: boolean;
  suppressPose: boolean;
  hint: string | null;
  direction: GuidanceDirection | null;
  guideOpacity?: number;
  adjustment: import('../types').ReferenceOverlayState | null;
  flippedHorizontal?: boolean;
  onSkipPose?: () => void;
}) {
  const opacity = useGuideOpacity(visible, fading, guideOpacity);
  const line = template && lineSourceFor(template);
  const svg = template?.poseSpec?.contourSvgPath;
  const contour = useMemo(() => {
    if (!svg || width <= 1 || height <= 1) return null;
    const path = Skia.Path.MakeFromSVGString(svg);
    if (!path) return null;
    // 先投影到取景坐标，再用固定 dp 描边，避免横竖线与不同画幅的虚线疏密失衡。
    const matrix = Skia.Matrix();
    if (adjustment || line) {
      const { scale, offsetX, offsetY } = adjustment ?? { scale: 1, offsetX: 0, offsetY: 0 };
      const {sx, sy} = referenceScale(template?.overlayWidth, template?.overlayHeight, width, height, scale);
      matrix.translate(offsetX + width * (1 - sx) / 2, offsetY + height * (1 - sy) / 2);
      matrix.scale(sx, sy);
    }
    if (flippedHorizontal) matrix.translate(width, 0);
    matrix.scale(flippedHorizontal ? -width : width, height);
    const builder = Skia.PathBuilder.MakeFromPath(path);
    builder.transform(matrix);
    return builder.build();
  }, [svg, line, width, height, flippedHorizontal, adjustment, template?.overlayWidth, template?.overlayHeight]);

  if (!visible || width <= 1 || height <= 1) return null;
  const corners = !showSilhouette && template
    ? framingCorners(width, height, template.framingSpec, contour?.getBounds()) : '';
  const showSkipButton = showSilhouette && !alignedVisual && !fading && Boolean(onSkipPose);
  const focus = showSilhouette && !suppressPose && !fading ? step2?.arrows[0] : null;
  const marker = focus ? poseMarker(width, height, focus) : null;
  const done = showSilhouette && !suppressPose && fading && step2?.confirmed
    ? poseMarker(width, height, step2.confirmed) : null;

  return (
    <Animated.View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { opacity }]}>
      {line && (
        <Image pointerEvents="none" source={line} resizeMode="contain" fadeDuration={0}
          style={{
            width, height, position: 'absolute', tintColor: WHITE,
            opacity: showSilhouette ? (alignedVisual ? .24 : .82) : .44,
            transform: [
              { translateX: adjustment?.offsetX ?? 0 }, { translateY: adjustment?.offsetY ?? 0 },
              { scaleX: (flippedHorizontal ? -1 : 1) * (adjustment?.scale ?? 1) },
              { scaleY: adjustment?.scale ?? 1 },
            ],
          }} />
      )}
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        {!line && contour && (
          <Group opacity={showSilhouette ? (alignedVisual ? 0.2 : 0.46) : 0.24}>
            <GuidePath path={contour} dotted />
          </Group>
        )}
        {corners ? (
          <Group opacity={level.mode === 'tilted' ? 0.45 : 0.86}>
            <GuidePath path={corners} weight={2} color={fading ? MINT : WHITE} />
          </Group>
        ) : null}
        {marker && (
          <Group>
            <Circle cx={marker.x} cy={marker.y} r={5} color={SHADOW} />
            <Circle cx={marker.x} cy={marker.y} r={3.6} color={WHITE} />
            {marker.path ? <GuidePath path={marker.path} color={GOLD} weight={2.4} /> : null}
          </Group>
        )}
        {done && (
          <Group>
            <Circle cx={done.x} cy={done.y} r={11} color="rgba(12,40,32,0.66)" />
            <Circle cx={done.x} cy={done.y} r={11} color={MINT} style="stroke" strokeWidth={2} />
            <GuidePath path={`M${done.x - 5} ${done.y} l3.5 3.5 l7 -7`} color={MINT} weight={2.2} />
          </Group>
        )}
      </Canvas>
      {marker && <TargetRing key={focus?.id} x={marker.tx} y={marker.ty} />}
      {hint || showSkipButton ? (
        <View pointerEvents="box-none" style={styles.hintWrap}>
          <View pointerEvents="box-none" style={styles.hintRow}>
            {hint ? (
              <View pointerEvents="none" style={styles.hintPill}>
                <Text style={[styles.hintText, alignedVisual && !suppressPose && styles.hintAligned]}>
                  {showSilhouette || suppressPose ? '' : guideSymbol(direction)}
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

const styles = StyleSheet.create({
  ring: {
    position: 'absolute', width: 22, height: 22, borderRadius: 11, borderColor: SHADOW, borderWidth: 1,
  },
  ringInner: {
    flex: 1, borderRadius: 10, borderColor: GOLD, borderWidth: 2.2, backgroundColor: 'rgba(48,33,0,0.16)',
  },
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
    color: MINT,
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
