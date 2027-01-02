import { useMemo, useRef, useState } from 'react';
import {
  Image,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';

import { suggestAspectRatioForReference, type AspectRatioId } from '../camera/aspect';
import { clamp } from '../camera/zoom';
import { lineSourceFor, overlaySourceFor } from '../storage/builtinTemplates';
import type { ReferenceOverlayState, TemplateSpec } from '../types';

export function GhostOverlay({
  template,
  state,
  currentAspectRatio,
  isLandscape,
  visible,
  comparingOriginal,
  adjusting,
  onChangeTransform,
  onSwitchAspect,
}: {
  template: TemplateSpec;
  state: ReferenceOverlayState;
  currentAspectRatio: AspectRatioId;
  isLandscape: boolean;
  visible: boolean;
  comparingOriginal: boolean;
  adjusting: boolean;
  onChangeTransform: (
    patch: Partial<Pick<ReferenceOverlayState, 'offsetX' | 'offsetY' | 'scale' | 'ghostOpacity'>>,
  ) => void;
  onSwitchAspect?: (ratio: AspectRatioId) => void;
}) {
  const [whiteLine, setWhiteLine] = useState(true);
  const line = lineSourceFor(template);
  const current = useRef(state);
  current.current = state;
  const onChangeRef = useRef(onChangeTransform);
  onChangeRef.current = onChangeTransform;
  const origin = useRef({ x: 0, y: 0, scale: 1, span: 0, tx: 0, ty: 0 });
  const panResponder = useMemo(() => {
    const begin = (event: GestureResponderEvent) => {
      const [a,b] = event.nativeEvent.touches;
      if (!a) return;
      origin.current = {
        x: current.current.offsetX, y: current.current.offsetY, scale: current.current.scale,
        tx: a.pageX, ty: a.pageY,
        span: b ? Math.max(1, Math.hypot(a.pageX-b.pageX, a.pageY-b.pageY)) : 0,
      };
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true, onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: begin, onPanResponderStart: begin, onPanResponderEnd: begin,
      onPanResponderMove: event => {
        const [a,b] = event.nativeEvent.touches;
        const o = origin.current;
        if (!a || !!b !== !!o.span) return begin(event);
        if (b) onChangeRef.current({ scale: clamp(o.scale * Math.hypot(a.pageX-b.pageX, a.pageY-b.pageY) / o.span, .5, 2) });
        else onChangeRef.current({ offsetX: clamp(o.x + a.pageX - o.tx, -220, 220),
          offsetY: clamp(o.y + a.pageY - o.ty, -260, 260) });
      },
    });
  }, []);
  const ghost = state.displayMode === 'ghost';
  const sliderX = (state.ghostOpacity - .1) * 400;
  const slide = (event: GestureResponderEvent) =>
    onChangeTransform({ ghostOpacity: clamp(.1 + event.nativeEvent.locationX / 400, .1, .6) });

  if (!visible) {
    return null;
  }

  const { source, isLowResFallback } = overlaySourceFor(template);
  if (ghost && !source) {
    return null;
  }

  const suggestedAspect = suggestAspectRatioForReference(
    template.overlayWidth,
    template.overlayHeight,
    currentAspectRatio,
    isLandscape,
  );
  const opacity = comparingOriginal ? 1 : state.ghostOpacity;

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          styles.layer,
          {
            opacity: ghost ? opacity : 0,
            transform: [
              { translateX: state.offsetX },
              { translateY: state.offsetY },
              { scaleX: state.flippedHorizontal ? -state.scale : state.scale },
              { scaleY: state.scale },
            ],
          },
        ]}

      >
        {ghost && source && (line && !comparingOriginal
          ? <Image source={line} fadeDuration={0} resizeMode="contain"
              style={[styles.image, { tintColor: whiteLine ? '#fff' : '#111' }]} />
          : <Image source={source} fadeDuration={0} resizeMode="contain" style={styles.image} />)}
      </View>

      {adjusting && <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers} />}
      {ghost && !comparingOriginal ? (
        <View pointerEvents="box-none" style={styles.noticesWrap}>
          {line && !adjusting ? (
            <Pressable accessibilityRole="button" onPress={() => setWhiteLine(value => !value)}
              style={styles.aspectChip}>
              <Text style={styles.aspectChipText}>{whiteLine ? '切换黑线' : '切换白线'}</Text>
            </Pressable>
          ) : null}
          {isLowResFallback ? (
            <View pointerEvents="none" style={styles.noticePill}>
              <Text style={styles.noticeText}>仅有小图，叠影可能模糊</Text>
            </View>
          ) : null}
          {suggestedAspect && onSwitchAspect ? (
            <Pressable
              onPress={() => onSwitchAspect(suggestedAspect)}
              style={styles.aspectChip}
              hitSlop={6}
            >
              <Text style={styles.aspectChipText}>切到参考画幅 {suggestedAspect}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {adjusting ? (
        <View pointerEvents="box-none" style={styles.adjustBar}>
          <Text style={styles.adjustHint}>单指移动 · 双指缩放 {ghost ? ' · ' + Math.round(opacity * 100) + '%' : ''}</Text>
          {ghost && <View accessibilityRole="adjustable" accessibilityLabel="叠影透明度"
            accessibilityActions={[{name:'increment'}, {name:'decrement'}]}
            onAccessibilityAction={e => onChangeTransform({ ghostOpacity: clamp(opacity + (e.nativeEvent.actionName === 'increment' ? .05 : -.05), .1, .6) })}
            style={{ width: 200, height: 40, justifyContent: 'center' }}
            onStartShouldSetResponder={() => true} onResponderGrant={slide} onResponderMove={slide}>
            <View pointerEvents="none" style={{ backgroundColor: '#333c', height: 6, borderRadius: 4 }}>
              <View style={{ backgroundColor: '#F2C14E', width: sliderX, height: 6, borderRadius: 4 }} />
              <View style={{ backgroundColor: 'white', width: 18, height: 18, borderRadius: 9, top: -12, left: sliderX - 9 }} />
            </View>
          </View>}
          <View style={styles.adjustActions}>
            <Pressable
              onPress={() => onChangeTransform({ scale: clamp(state.scale - 0.1, 0.5, 2) })}
              style={styles.adjustBtn}
            >
              <Text style={styles.adjustBtnText}>缩小</Text>
            </Pressable>
            <Pressable
              onPress={() => onChangeTransform({ scale: clamp(state.scale + 0.1, 0.5, 2) })}
              style={styles.adjustBtn}
            >
              <Text style={styles.adjustBtnText}>放大</Text>
            </Pressable>
            <Pressable
              onPress={() => onChangeTransform({ offsetX: 0, offsetY: 0, scale: 1 })}
              style={styles.adjustBtn}
            >
              <Text style={styles.adjustBtnText}>重置</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  layer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  noticesWrap: {
    position: 'absolute',
    bottom: 56,
    left: 16,
    right: 16,
    alignItems: 'center',
    gap: 6,
  },
  noticePill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  noticeText: {
    color: '#D8D8D8',
    fontSize: 11,
    fontWeight: '600',
  },
  aspectChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: 'rgba(242,193,78,0.92)',
  },
  aspectChipText: {
    color: '#111111',
    fontSize: 12,
    fontWeight: '700',
  },
  adjustBar: {
    position: 'absolute',
    bottom: 94,
    left: 16,
    right: 16,
    alignItems: 'center',
    gap: 6,
  },
  adjustHint: {
    color: '#F2C14E',
    fontSize: 12,
    fontWeight: '600',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  adjustActions: {
    flexDirection: 'row',
    gap: 8,
  },
  adjustBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(17,17,17,0.85)',
    borderWidth: 1,
    borderColor: 'rgba(245,245,245,0.28)',
  },
  adjustBtnText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
  },
});
