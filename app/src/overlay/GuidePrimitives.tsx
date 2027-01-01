import { DashPathEffect, Path, type SkPath } from '@shopify/react-native-skia';
import { useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { horizonLineAngleDeg } from '../camera/horizon';
import type { HorizonFeed } from '../camera/useHorizon';
import type { LevelState } from '../engine/level';
import type { GuidanceDirection } from '../types';

export const WHITE = '#F5F5F5';
export const GOLD = '#FFDB78';
export const MINT = '#92F3C6';
export const SHADOW = 'rgba(0,0,0,0.36)';

function clampAngle(angle: number): number {
  if (!Number.isFinite(angle)) {
    return 0;
  }
  return Math.max(-45, Math.min(45, angle));
}

export function GuidePath({ path, color = WHITE, weight = 1.6, dotted = false }: {
  path: SkPath | string; color?: string; weight?: number; dotted?: boolean;
}) {
  return <>
    <Path path={path} style="stroke" strokeCap="round" strokeJoin="round"
      strokeWidth={weight + 1.8} color={SHADOW}>
      {dotted && <DashPathEffect intervals={[4.5, 6]} />}
    </Path>
    <Path path={path} style="stroke" strokeCap="round" strokeJoin="round"
      strokeWidth={weight} color={color}>
      {dotted && <DashPathEffect intervals={[4.5, 6]} />}
    </Path>
  </>;
}

export function useGuideOpacity(visible: boolean, fading: boolean, strength: number) {
  const opacity = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!visible) {
      opacity.setValue(0);
      return;
    }
    const animation = Animated.timing(opacity, {
      toValue: fading ? 0 : strength,
      duration: fading ? 650 : 150,
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [visible, fading, strength, opacity]);
  return opacity;
}

export function guideSymbol(direction: GuidanceDirection | null) {
  switch (direction) {
    case 'rotate_ccw': return '↶ ';
    case 'rotate_cw': return '↷ ';
    case 'left': return '← ';
    case 'right': return '→ ';
    case 'up':
    case 'forward': return '↑ ';
    case 'down':
    case 'back': return '↓ ';
    default: return '';
  }
}

/**
 * 两翼固定，只有中央短线随重力旋转。
 * 传入 `horizonFeed` 时由局部 `Animated.Value` 直接以最高 60fps 跟随转角，
 * 不触发父组件与 Skia 图层重渲染。
 */
export function LevelMeter({
  level,
  horizonFeed,
  landscape = false,
}: {
  level: LevelState;
  horizonFeed?: HorizonFeed;
  landscape?: boolean;
}) {
  const opacity = useRef(new Animated.Value(1)).current;
  const angleAnim = useRef(new Animated.Value(clampAngle(level.angle))).current;
  const rotate = useMemo(
    () =>
      angleAnim.interpolate({
        inputRange: [-45, 45],
        outputRange: ['-45deg', '45deg'],
      }),
    [angleAnim],
  );
  const locked = level.mode === 'locked';
  const tilted = level.mode === 'tilted';

  useEffect(() => {
    if (!locked) {
      opacity.setValue(1);
      return;
    }
    const fade = Animated.timing(opacity, {
      toValue: landscape ? 0.3 : 0, duration: 500, delay: 100, useNativeDriver: true,
    });
    fade.start();
    return () => fade.stop();
  }, [landscape, locked, opacity]);

  useEffect(() => {
    if (!tilted) {
      angleAnim.setValue(0);
      return;
    }
    if (!horizonFeed) {
      angleAnim.setValue(clampAngle(level.angle));
      return;
    }
    return horizonFeed.subscribe((reading) => {
      angleAnim.setValue(clampAngle(horizonLineAngleDeg(reading.rollDeg)));
    });
  }, [angleAnim, horizonFeed, level.angle, tilted]);

  if (level.mode === 'hidden') return null;
  const levelled = !tilted;
  return (
    <Animated.View pointerEvents="none" style={[styles.center, { opacity }]}>
      {!levelled && [-1, 1].map(side => (
        <View key={side} style={[styles.bar, {
          width: 30, transform: [{ translateX: side * 61 }], backgroundColor: WHITE,
        }]} />
      ))}
      <Animated.View style={[styles.bar, {
        width: levelled ? 152 : 86,
        backgroundColor: levelled ? MINT : GOLD,
        transform: [{ rotate }],
      }]} />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  bar: {
    position: 'absolute', height: 4.5, borderRadius: 3,
    borderWidth: 1, borderColor: SHADOW,
  },
});
