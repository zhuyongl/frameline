import { useMemo, useRef } from 'react';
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
import { overlaySourceFor } from '../storage/builtinTemplates';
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
    patch: Partial<Pick<ReferenceOverlayState, 'offsetX' | 'offsetY' | 'scale'>>,
  ) => void;
  onSwitchAspect?: (ratio: AspectRatioId) => void;
}) {
  const offsetRef = useRef({ x: state.offsetX, y: state.offsetY });
  offsetRef.current = { x: state.offsetX, y: state.offsetY };
  const onChangeRef = useRef(onChangeTransform);
  onChangeRef.current = onChangeTransform;
  const dragStartRef = useRef({ x: 0, y: 0 });

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          dragStartRef.current = { ...offsetRef.current };
        },
        onPanResponderMove: (_event: GestureResponderEvent, gesture) => {
          onChangeRef.current({
            offsetX: clamp(dragStartRef.current.x + gesture.dx, -220, 220),
            offsetY: clamp(dragStartRef.current.y + gesture.dy, -260, 260),
          });
        },
      }),
    [],
  );

  if (!visible) {
    return null;
  }

  const { source, isLowResFallback } = overlaySourceFor(template);
  if (!source) {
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
        pointerEvents={adjusting ? 'auto' : 'none'}
        style={[
          StyleSheet.absoluteFill,
          styles.layer,
          {
            opacity,
            transform: [
              { translateX: state.offsetX },
              { translateY: state.offsetY },
              { scaleX: state.flippedHorizontal ? -state.scale : state.scale },
              { scaleY: state.scale },
            ],
          },
        ]}
        {...(adjusting ? panResponder.panHandlers : {})}
      >
        <Image source={source} resizeMode="contain" style={styles.image} />
      </View>

      {!comparingOriginal ? (
        <View pointerEvents="box-none" style={styles.noticesWrap}>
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
          <Text style={styles.adjustHint}>拖动图片对齐</Text>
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
