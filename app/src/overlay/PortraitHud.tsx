import { useState } from 'react';
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { groupedBuiltinTemplates, thumbSourceFor } from '../storage/builtinTemplates';
import { PORTRAIT_SCENES } from '../storage/scenes';
import type { TemplateSpec } from '../types';

export function PortraitHud({
  template,
  collapsed,
  inspecting,
  pickerOpen,
  recommendMode,
  sceneToast,
  onToggleCollapsed,
  onInspect,
  onCloseInspect,
  onOpenPicker,
  onClosePicker,
  onCycle,
  onSelect,
  onReRecommend,
}: {
  template: TemplateSpec | null;
  collapsed: boolean;
  inspecting: boolean;
  pickerOpen: boolean;
  recommendMode: 'auto' | 'manual';
  sceneToast: string | null;
  onToggleCollapsed: () => void;
  onInspect: () => void;
  onCloseInspect: () => void;
  onOpenPicker: () => void;
  onClosePicker: () => void;
  onCycle: () => void;
  onSelect: (id: string) => void;
  onReRecommend: () => void;
}) {
  const thumb = template ? thumbSourceFor(template) : null;
  const groups = groupedBuiltinTemplates();

  return (
    <>
      <View pointerEvents="box-none" style={styles.thumbAnchor}>
        {collapsed ? (
          <Pressable onPress={onToggleCollapsed} style={styles.collapsedChip}>
            <Text style={styles.collapsedText}>参考</Text>
          </Pressable>
        ) : (
          <View>
            <Pressable onPress={onInspect} onLongPress={onToggleCollapsed}>
              {thumb ? (
                <Image source={thumb} style={styles.thumb} />
              ) : (
                <View style={[styles.thumb, styles.thumbEmpty]} />
              )}
            </Pressable>
            <View style={styles.thumbActions}>
              <Text style={styles.modeChip}>{recommendMode === 'manual' ? '手动' : '自动'}</Text>
              <Pressable onPress={onCycle} style={styles.miniChip}>
                <Text style={styles.miniChipText}>换一个</Text>
              </Pressable>
              <Pressable onPress={onOpenPicker} style={styles.miniChip}>
                <Text style={styles.miniChipText}>模板</Text>
              </Pressable>
              {recommendMode === 'manual' ? (
                <Pressable onPress={onReRecommend} style={styles.miniChip}>
                  <Text style={styles.miniChipText}>自动推荐</Text>
                </Pressable>
              ) : null}
            </View>
            {sceneToast ? (
              <View style={styles.toast}>
                <Text style={styles.toastText}>{sceneToast}</Text>
              </View>
            ) : null}
          </View>
        )}
      </View>

      <Modal visible={inspecting} transparent animationType="fade" onRequestClose={onCloseInspect}>
        <Pressable style={styles.inspectMask} onPress={onCloseInspect}>
          {thumb ? <Image source={thumb} style={styles.inspectImage} /> : null}
          <Text style={styles.inspectHint}>给对方看这个姿势，点空白处返回</Text>
        </Pressable>
      </Modal>

      <Modal visible={pickerOpen} transparent animationType="slide" onRequestClose={onClosePicker}>
        <View style={styles.pickerMask}>
          <View style={styles.pickerCard}>
            <View style={styles.pickerHeader}>
              <Text style={styles.pickerTitle}>选择参考姿势</Text>
              <Pressable onPress={onReRecommend}>
                <Text style={styles.pickerLink}>
                  {recommendMode === 'manual' ? '自动推荐' : '重新推荐'}
                </Text>
              </Pressable>
            </View>
            <ScrollView>
              {PORTRAIT_SCENES.map((scene) => (
                <View key={scene.id} style={styles.sceneBlock}>
                  <Text style={styles.sceneTitle}>{scene.label}</Text>
                  <View style={styles.thumbGrid}>
                    {groups[scene.id].map((item) => {
                      const source = thumbSourceFor(item);
                      const selected = template?.id === item.id;
                      return (
                        <Pressable
                          key={item.id}
                          onPress={() => {
                            onSelect(item.id);
                            onClosePicker();
                          }}
                          style={[styles.pickItem, selected && styles.pickItemSelected]}
                        >
                          {source ? <Image source={source} style={styles.pickThumb} /> : null}
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
            </ScrollView>
            <Pressable onPress={onClosePicker} style={styles.closePicker}>
              <Text style={styles.closePickerText}>关闭</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

export function usePortraitHudState() {
  const [collapsed, setCollapsed] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  return {
    collapsed,
    inspecting,
    pickerOpen,
    toggleCollapsed: () => setCollapsed((current) => !current),
    inspect: () => setInspecting(true),
    closeInspect: () => setInspecting(false),
    openPicker: () => setPickerOpen(true),
    closePicker: () => setPickerOpen(false),
  };
}

const styles = StyleSheet.create({
  thumbAnchor: {
    position: 'absolute',
    top: 10,
    left: 10,
  },
  thumb: {
    width: 54,
    height: 72,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(245,245,245,0.55)',
  },
  thumbEmpty: {
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  thumbActions: {
    marginTop: 6,
    gap: 4,
  },
  miniChip: {
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  miniChipText: {
    color: '#F5F5F5',
    fontSize: 11,
    fontWeight: '600',
  },
  modeChip: {
    color: '#F2C14E',
    fontSize: 11,
    fontWeight: '600',
    paddingHorizontal: 2,
  },
  toast: {
    marginTop: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.62)',
    maxWidth: 120,
  },
  toastText: {
    color: '#F5F5F5',
    fontSize: 11,
    fontWeight: '600',
  },
  collapsedChip: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  collapsedText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
  },
  inspectMask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.82)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  inspectImage: {
    width: 240,
    height: 320,
    borderRadius: 16,
  },
  inspectHint: {
    marginTop: 16,
    color: '#F5F5F5',
    fontSize: 14,
  },
  pickerMask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  pickerCard: {
    maxHeight: '78%',
    backgroundColor: '#111111',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
  },
  pickerHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  pickerTitle: {
    color: '#F5F5F5',
    fontSize: 16,
    fontWeight: '600',
  },
  pickerLink: {
    color: '#F2C14E',
    fontSize: 13,
    fontWeight: '600',
  },
  sceneBlock: {
    marginBottom: 14,
  },
  sceneTitle: {
    color: '#C8C8C8',
    fontSize: 13,
    marginBottom: 8,
  },
  thumbGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pickItem: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2A2A2A',
    overflow: 'hidden',
  },
  pickItemSelected: {
    borderColor: '#F2C14E',
  },
  pickThumb: {
    width: 64,
    height: 86,
  },
  closePicker: {
    alignSelf: 'center',
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  closePickerText: {
    color: '#F5F5F5',
    fontSize: 14,
  },
});
