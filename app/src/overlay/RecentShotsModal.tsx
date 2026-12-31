import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import type { CaptureShotRecord, CaptureShotStatus } from '../camera/captureQueueCore';

function statusMeta(status: CaptureShotStatus): { label: string; color: string } {
  switch (status) {
    case 'queued':
      return { label: '排队中', color: '#F2C14E' };
    case 'processing':
      return { label: '保存中', color: '#F2C14E' };
    case 'saved':
      return { label: '已保存', color: '#7DDC8A' };
    case 'needsCheck':
      return { label: '待核对', color: '#F29F4E' };
    case 'retryable':
      return { label: '待重试', color: '#E07A7A' };
  }
}

function formatTime(ms: number): string {
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function RecentShotsModal({
  visible,
  records,
  resolveUri,
  onRetry,
  onDiscard,
  onOpenSettings,
  onClose,
}: {
  visible: boolean;
  records: CaptureShotRecord[];
  resolveUri: (relativePath: string) => string;
  onRetry: (shotId: string) => void;
  onDiscard: (shotId: string) => void;
  onOpenSettings: () => void;
  onClose: () => void;
}) {
  const ordered = [...records].reverse();

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.mask}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={styles.title}>最近拍摄与保存状态</Text>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnText}>继续拍</Text>
            </Pressable>
          </View>

          {ordered.length === 0 ? (
            <View style={styles.emptyWrap}>
              <Text style={styles.emptyText}>本次拍摄还没有待保存或已完成的记录。</Text>
            </View>
          ) : (
            <ScrollView style={styles.list}>
              {ordered.map((item) => {
                const meta = statusMeta(item.status);
                const canRetry = item.status === 'retryable' || item.status === 'needsCheck';
                const canDiscard = item.status !== 'saved' && item.status !== 'processing';
                const needsSettings = Boolean(item.errorMessage?.includes('系统设置'));
                const uri = item.status === 'saved' ? null : resolveUri(item.relativePath);

                return (
                  <View key={item.shotId} style={styles.row}>
                    {uri ? (
                      <Image source={{ uri }} style={styles.thumb} />
                    ) : (
                      <View style={[styles.thumb, styles.thumbPlaceholder]}>
                        <Text style={styles.thumbDoneText}>OK</Text>
                      </View>
                    )}

                    <View style={styles.info}>
                      <View style={styles.infoTop}>
                        <Text style={styles.timeText}>{item.createdAtMs ? formatTime(item.createdAtMs) : '时间未知'}</Text>
                        <Text style={styles.metaChip}>{item.originalOnly ? '原图' : item.aspectRatio}</Text>
                        <View style={[styles.statusBadge, { borderColor: meta.color }]}>
                          <Text style={[styles.statusText, { color: meta.color }]}>{meta.label}</Text>
                        </View>
                      </View>

                      {item.cropFallback ? (
                        <Text style={styles.fallbackText}>裁剪未生效，按原画幅保存</Text>
                      ) : null}
                      {item.errorMessage ? (
                        <Text style={styles.errorText}>{item.errorMessage}</Text>
                      ) : null}

                      {canRetry || canDiscard || needsSettings ? (
                        <View style={styles.actions}>
                          {canRetry ? (
                            <Pressable onPress={() => onRetry(item.shotId)} style={styles.retryBtn}>
                              <Text style={styles.retryBtnText}>
                                {item.status === 'needsCheck' ? '确认后重试' : '重试保存'}
                              </Text>
                            </Pressable>
                          ) : null}
                          {needsSettings ? (
                            <Pressable onPress={onOpenSettings} style={styles.secondaryActionBtn}>
                              <Text style={styles.secondaryActionText}>打开系统设置</Text>
                            </Pressable>
                          ) : null}
                          {canDiscard ? (
                            <Pressable
                              onPress={() => onDiscard(item.shotId)}
                              style={styles.discardBtn}
                            >
                              <Text style={styles.discardText}>放弃</Text>
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.58)',
    justifyContent: 'flex-end',
  },
  card: {
    maxHeight: '76%',
    backgroundColor: '#111111',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  title: {
    color: '#F5F5F5',
    fontSize: 16,
    fontWeight: '600',
  },
  closeBtn: {
    backgroundColor: '#F2C14E',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
  },
  closeBtnText: {
    color: '#111111',
    fontSize: 13,
    fontWeight: '700',
  },
  emptyWrap: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyText: {
    color: '#A8A8A8',
    fontSize: 13,
  },
  list: {
    flexGrow: 0,
  },
  row: {
    flexDirection: 'row',
    gap: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#222222',
  },
  thumb: {
    width: 56,
    height: 74,
    borderRadius: 8,
    backgroundColor: '#1E1E1E',
  },
  thumbPlaceholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbDoneText: {
    color: '#7DDC8A',
    fontSize: 12,
    fontWeight: '700',
  },
  info: {
    flex: 1,
    gap: 4,
    justifyContent: 'center',
  },
  infoTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timeText: {
    color: '#F5F5F5',
    fontSize: 13,
    fontWeight: '600',
  },
  metaChip: {
    color: '#C8C8C8',
    fontSize: 11,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#1C1C1C',
  },
  statusBadge: {
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 10,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '600',
  },
  fallbackText: {
    color: '#F2C14E',
    fontSize: 11,
  },
  errorText: {
    color: '#E0A0A0',
    fontSize: 12,
    lineHeight: 17,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  retryBtn: {
    backgroundColor: '#F2C14E',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  retryBtnText: {
    color: '#111111',
    fontSize: 12,
    fontWeight: '700',
  },
  secondaryActionBtn: {
    borderWidth: 1,
    borderColor: '#F2C14E',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  secondaryActionText: {
    color: '#F2C14E',
    fontSize: 12,
    fontWeight: '600',
  },
  discardBtn: {
    backgroundColor: '#232323',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  discardText: {
    color: '#D8D8D8',
    fontSize: 12,
    fontWeight: '600',
  },
});
