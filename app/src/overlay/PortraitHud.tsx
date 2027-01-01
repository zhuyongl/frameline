import { useMemo, useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { thumbSourceFor, overlaySourceFor } from '../storage/builtinTemplates';
import { PORTRAIT_SCENES, sceneIdFromTags } from '../storage/scenes';
import {
  DEFAULT_TEMPLATE_FILTER,
  filterTemplates,
  type TemplateFilter,
} from '../storage/templateLibrary';
import type { FramingKind, TemplateSpec } from '../types';

const FRAMING_FILTERS: Array<{ id: FramingKind | 'all'; label: string }> = [
  { id: 'all', label: '全部景别' },
  { id: 'env', label: '环境' },
  { id: 'full', label: '全身' },
  { id: 'half', label: '半身' },
  { id: 'closeup', label: '特写' },
];

export function PortraitHud({
  template,
  templates,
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
  onPin,
  onHide,
  onImport,
  onDelete,
  onSelectLandscape,
  selectedLandscapeId,
  showFloatingThumb = true,
}: {
  template: TemplateSpec | null;
  templates: TemplateSpec[];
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
  onPin: (id: string) => void;
  onHide: (id: string) => void;
  onImport?: () => void;
  onDelete?: (id: string) => void;
  onSelectLandscape?: (id: string) => void;
  selectedLandscapeId?: string | null;
  showFloatingThumb?: boolean;
}) {
  const thumb = template ? thumbSourceFor(template) : null;
  const [favorites, setFavorites] = useState(false);
  const [filter, setFilter] = useState<TemplateFilter>(DEFAULT_TEMPLATE_FILTER);
  const visible = useMemo(
    () =>
      filterTemplates(
        templates.filter(item => !favorites || item.isPinned).filter(
          (item) =>
            (item.mode === 'portrait' && item.poseSpec) || item.mode === 'landscape',
        ),
        filter,
      ),
    [filter, templates, favorites],
  );
  const grouped = useMemo(() => {
    const portraits = visible.filter((item) => item.mode === 'portrait');
    const landscapes = visible.filter((item) => item.mode === 'landscape');
    const groups = PORTRAIT_SCENES.map((scene) => ({
      ...scene,
      items: portraits.filter((item) => sceneIdFromTags(item.tags, item.id) === scene.id),
    })).filter((scene) => scene.items.length > 0);
    const known = new Set(PORTRAIT_SCENES.map((scene) => scene.id));
    const other = portraits.filter((item) => !known.has(sceneIdFromTags(item.tags, item.id)));
    const withOther = other.length > 0 ? [...groups, { id: 'other', label: '其他', items: other }] : groups;
    return landscapes.length > 0
      ? [...withOther, { id: 'landscape', label: '风景与叠影', items: landscapes }]
      : withOther;
  }, [visible]);

  return (
    <>
      {showFloatingThumb ? (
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
      ) : null}

      <Modal visible={inspecting} transparent animationType="fade" onRequestClose={onCloseInspect}>
        <Pressable style={styles.inspectMask} onPress={onCloseInspect}>
          {thumb && template ? <Image source={overlaySourceFor(template).source ?? thumb} style={styles.inspectImage} /> : null}
          <Text style={styles.inspectHint}>{template?.mode === 'landscape' ? '对齐主要轮廓，轻点返回' : template?.framing === 'full' || template?.framing === 'env' ? '先对齐双脚和肩线，再调整手臂' : '留意肩线和手臂方向，轻点返回'}</Text>
        </Pressable>
      </Modal>

      <Modal visible={pickerOpen} transparent animationType="slide" onRequestClose={onClosePicker}>
        <View style={styles.pickerMask}>
          <View style={styles.pickerCard}>
            <View style={styles.pickerHeader}>
              <Text style={styles.pickerTitle}>选择参考</Text>
              <View style={styles.pickerHeaderActions}>
                {onImport ? (
                  <Pressable onPress={onImport}>
                    <Text style={styles.pickerLink}>导入相册</Text>
                  </Pressable>
                ) : null}
                <Pressable onPress={onReRecommend}>
                  <Text style={styles.pickerLink}>
                    {recommendMode === 'manual' ? '自动推荐' : '重新推荐'}
                  </Text>
                </Pressable>
              </View>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.filterRow}>
              <Pressable onPress={() => setFavorites(value => !value)} style={[styles.filterChip, favorites && styles.filterChipSelected]}>
                <Text style={[styles.filterChipText, favorites && styles.filterChipTextSelected]}>仅收藏</Text>
              </Pressable>
              {(
                [
                  { id: 'all', label: '全部来源' },
                  { id: 'builtin', label: '内置' },
                  { id: 'user', label: '个人' },
                ] as const
              ).map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => setFilter((current) => ({ ...current, source: item.id }))}
                  style={[styles.filterChip, filter.source === item.id && styles.filterChipSelected]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      filter.source === item.id && styles.filterChipTextSelected,
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              ))}
              {(
                [
                  { id: 'all', label: '全部类型' },
                  { id: 'portrait', label: '人像' },
                  { id: 'landscape', label: '风景' },
                ] as const
              ).map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => setFilter((current) => ({ ...current, mode: item.id }))}
                  style={[styles.filterChip, filter.mode === item.id && styles.filterChipSelected]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      filter.mode === item.id && styles.filterChipTextSelected,
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              ))}
              <Pressable
                onPress={() => setFilter((current) => ({ ...current, scene: 'all' }))}
                style={[styles.filterChip, filter.scene === 'all' && styles.filterChipSelected]}
              >
                <Text
                  style={[styles.filterChipText, filter.scene === 'all' && styles.filterChipTextSelected]}
                >
                  全部场景
                </Text>
              </Pressable>
              {PORTRAIT_SCENES.map((scene) => (
                <Pressable
                  key={scene.id}
                  onPress={() => setFilter((current) => ({ ...current, scene: scene.id }))}
                  style={[styles.filterChip, filter.scene === scene.id && styles.filterChipSelected]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      filter.scene === scene.id && styles.filterChipTextSelected,
                    ]}
                  >
                    {scene.label}
                  </Text>
                </Pressable>
              ))}
              {FRAMING_FILTERS.map((item) => (
                <Pressable
                  key={item.id}
                  onPress={() => setFilter((current) => ({ ...current, framing: item.id }))}
                  style={[styles.filterChip, filter.framing === item.id && styles.filterChipSelected]}
                >
                  <Text
                    style={[
                      styles.filterChipText,
                      filter.framing === item.id && styles.filterChipTextSelected,
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              ))}
              <Pressable
                onPress={() =>
                  setFilter((current) => ({ ...current, includeHidden: !current.includeHidden }))
                }
                style={[styles.filterChip, filter.includeHidden && styles.filterChipSelected]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    filter.includeHidden && styles.filterChipTextSelected,
                  ]}
                >
                  {filter.includeHidden ? '隐藏已屏蔽' : '显示已屏蔽'}
                </Text>
              </Pressable>
            </ScrollView>
            <ScrollView>
              {visible.length === 0 ? (
                <Text style={styles.emptyText}>没有符合筛选的模板</Text>
              ) : (
                grouped.map((scene) => (
                  <View key={scene.id} style={styles.sceneBlock}>
                    <Text style={styles.sceneTitle}>{scene.label}</Text>
                    <View style={styles.thumbGrid}>
                      {scene.items.map((item) => {
                        const source = thumbSourceFor(item);
                        const selected =
                          item.mode === 'landscape'
                            ? selectedLandscapeId === item.id
                            : template?.id === item.id;
                        return (
                          <View key={item.id} style={styles.pickWrap}>
                            <Pressable
                              disabled={item.isHidden}
                              onPress={() => {
                                const label = item.mode === 'landscape' ? '仅原图叠影' : item.poseSpec ? '构图和姿势' : '构图';
                                const size = FRAMING_FILTERS.find(o => o.id === item.framing)?.label;
                                Alert.alert(label, item.mode === 'landscape' ? '用半透明参考对齐取景，不改变相册原图。'
                                  : `${size} · 建议 ${item.framingSpec.recommendedZoom}×，请保持人物关键部位可见。`, [
                                  { text: '返回', style: 'cancel' },
                                  { text: '照着拍', onPress: () => {
                                    if (item.mode === 'landscape') onSelectLandscape?.(item.id);
                                    else onSelect(item.id);
                                    onClosePicker();
                                  }},
                                ]);
                              }}
                              style={[styles.pickItem, selected && styles.pickItemSelected, item.isHidden && { opacity: 0.35 }]}
                            >
                              {source ? (
                                <Image source={source} style={styles.pickThumb} />
                              ) : (
                                <View style={[styles.pickThumb, styles.thumbEmpty]} />
                              )}
                            </Pressable>
                            {item.id.startsWith('import-') && !item.overlayUri && onImport &&
                              <Pressable onPress={onImport}><Text style={styles.pickActionText}>重新选图入库</Text></Pressable>}
                            {item.embeddingPending && <Text style={styles.pickActionText}>待补算 · 可手选</Text>}
                            <View style={styles.pickActions}>
                              <Pressable onPress={() => onPin(item.id)}>
                                <Text style={styles.pickActionText}>
                                  {item.isPinned ? '已收藏' : '收藏'}
                                </Text>
                              </Pressable>
                              <Pressable onPress={() => onHide(item.id)}>
                                <Text style={styles.pickActionText}>
                                  {item.isHidden ? '取消屏蔽' : '屏蔽'}
                                </Text>
                              </Pressable>
                              {item.source === 'user' && item.id.startsWith('import-') && onDelete ? (
                                <Pressable
                                  onPress={() => {
                                    Alert.alert(
                                      '删除参考图',
                                      '将同时清理本地参考副本与缩略图，确定删除吗？',
                                      [
                                        { text: '取消', style: 'cancel' },
                                        {
                                          text: '删除',
                                          style: 'destructive',
                                          onPress: () => onDelete(item.id),
                                        },
                                      ],
                                    );
                                  }}
                                >
                                  <Text style={styles.pickDeleteText}>删除</Text>
                                </Pressable>
                              ) : null}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ))
              )}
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
  pickerHeaderActions: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  pickerLink: {
    color: '#F2C14E',
    fontSize: 13,
    fontWeight: '600',
  },
  filterRow: {
    marginBottom: 12,
    maxHeight: 36,
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: '#1C1C1C',
    marginRight: 8,
  },
  filterChipSelected: {
    backgroundColor: '#F2C14E',
  },
  filterChipText: {
    color: '#F5F5F5',
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextSelected: {
    color: '#111111',
  },
  emptyText: {
    color: '#C8C8C8',
    fontSize: 13,
    textAlign: 'center',
    marginVertical: 24,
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
  pickWrap: {
    width: 72,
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
  pickActions: {
    marginTop: 4,
    gap: 2,
  },
  pickActionText: {
    color: '#C8C8C8',
    fontSize: 11,
  },
  pickDeleteText: {
    color: '#E07A7A',
    fontSize: 11,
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
