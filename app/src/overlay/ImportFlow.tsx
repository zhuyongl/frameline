import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, ScrollView, useWindowDimensions,
  Image,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { personBox } from '../import/geometry';
import { GalleryPermissionError, pickGalleryPhotos, type PickedPhoto } from '../import/pickPhotos';
import {
  analyzeGalleryPhoto, discardWorkingPhoto, sessionReference,
  commitLandscapeImport,
  commitPortraitImport,
  type AnalyzedPhoto,
} from '../import/processPhoto';


interface ImportFlowProps {
  visible: boolean;
  onClose: () => void;
  onImported: (summary: string) => void;
  onSession?: (item: import('../types').TemplateSpec) => void;
}

export function ImportFlow({ visible, onClose, onImported, onSession }: ImportFlowProps) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('从相册选择照片，导入到本地参考库');
  const [pending, setPending] = useState<AnalyzedPhoto | null>(null);
  const { width, height } = useWindowDimensions();
  const [selected, setSelected] = useState<number | null>(null);
  const [queue, setQueue] = useState<PickedPhoto[]>([]);
  const guard = useRef(false);
  const token = useRef(0);
  const failures = useRef(0);
  const pendingRef = useRef<AnalyzedPhoto | null>(null);
  const replacePending = (next: AnalyzedPhoto | null) => {
    if (pendingRef.current && pendingRef.current !== next) {
      discardWorkingPhoto(pendingRef.current);
    }
    pendingRef.current = next;
    setPending(next);
  };
  useEffect(() => () => {
    token.current++;
    discardWorkingPhoto(pendingRef.current);
    pendingRef.current = null;
  }, []);
  const previewWidth = pending ? Math.min(width - 32, height * .38 * pending.width / pending.height) : 0;
  const [importedCount, setImportedCount] = useState(0);
  const [landscapeCount, setLandscapeCount] = useState(0);
  const [needsSettings, setNeedsSettings] = useState(false);

  const boxes = useMemo(() => {
    if (!pending) {
      return [];
    }
    return pending.poses
      .map((pose, index) => ({ index, box: personBox(pose), pose }))
      .filter((item) => item.box != null);
  }, [pending]);

  const reset = () => {
    setBusy(false);
    setStatus('从相册选择照片，导入到本地参考库');
    replacePending(null);
    setQueue([]);
    setImportedCount(0);
    setLandscapeCount(0);
    setNeedsSettings(false);
  };

  const finish = (portraitAdded: number, landscapeAdded: number) => {
    const parts: string[] = [];
    if (portraitAdded > 0) {
      parts.push(`${portraitAdded} 张人像`);
    }
    if (landscapeAdded > 0) {
      parts.push(`${landscapeAdded} 张叠影`);
    }
    if (failures.current) parts.push(`${failures.current} 张读取失败`);
    failures.current = 0;
    onImported(parts.length > 0 ? `本次导入 ${parts.join('、')}` : '没有导入新照片');
    reset();
    onClose();
  };

  const close = () => {
    if (guard.current) return;
    token.current++;
    finish(importedCount, landscapeCount);
  };

  const advance = async (remaining: PickedPhoto[], portraits: number, landscapes: number, generation: number) => {
    replacePending(null);
    setImportedCount(portraits);
    setLandscapeCount(landscapes);
    setBusy(true);
    for (let i = 0; i < remaining.length; i++) {
      if (generation !== token.current) return;
      setStatus(`正在识别，剩余 ${remaining.length - i} 张…`);
      try {
        const photo = await analyzeGalleryPhoto(remaining[i]!, i);
        if (generation !== token.current) {
          discardWorkingPhoto(photo);
          return;
        }
        replacePending(photo);
        setQueue(remaining.slice(i + 1));
        setSelected(photo.poses.length === 1 ? 0 : null);
        setStatus(!photo.poses.length ? '没有可靠姿态，可保存为叠影' :
          photo.poses.length > 1 ? '点选主角，再确认入库' : '确认要保存的参考');
        setBusy(false);
        return;
      } catch { if (generation === token.current) failures.current++; }
    }
    if (generation === token.current) finish(portraits, landscapes);
  };

  const startImport = async () => {
    const generation = ++token.current;
    setBusy(true);
    setNeedsSettings(false);
    setStatus('正在打开相册…');
    try {
      const photos = await pickGalleryPhotos();
      if (generation !== token.current) return;
      if (photos.length === 0) {
        setBusy(false);
        setStatus('没有选择照片');
        return;
      }
      await advance(photos.slice(0, 20), 0, 0, generation);
    } catch (error) {
      if (generation !== token.current) return;
      setBusy(false);
      setNeedsSettings(error instanceof GalleryPermissionError && error.needsSettings);
      setStatus(error instanceof Error ? error.message : '导入失败，请再试一次');
    }
  };

  const useOnce = async () => {
    if (!pending || !onSession || guard.current) return;
    setBusy(true);
    guard.current = true;
    try {
      const item = await sessionReference(pending, selected);
      if (importedCount || landscapeCount) onImported(`已保存 ${importedCount + landscapeCount} 张`);
      onSession(item);
      failures.current = 0;
      reset();
      onClose();
    } catch { setStatus('暂时无法使用这张照片'); setBusy(false); }
    finally { guard.current = false; }
  };

  const save = async (portrait: boolean) => {
    if (!pending || guard.current) return;
    guard.current = true;
    setBusy(true);
    setStatus('正在保存本地副本…');
    try {
      if (portrait && selected !== null) await commitPortraitImport(pending, pending.poses[selected]!);
      else await commitLandscapeImport(pending);
      guard.current = false;
      await advance(queue, importedCount + Number(portrait), landscapeCount + Number(!portrait), token.current);
    } catch {
      guard.current = false;
      setBusy(false);
      setStatus('保存失败，请检查可用空间和参考库后重试，或跳过这张');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close}>
      <View style={styles.mask}>
        <ScrollView style={{ maxHeight: '93%' }} contentContainerStyle={styles.card}>
          <Text style={styles.title}>导入相册照片</Text>
          <Text style={styles.body}>{status}</Text>
          <Text style={styles.hint}>照片只留在这台手机上，不会上传。</Text>

          {pending ? (
            <View style={[styles.previewWrap, { alignSelf: 'center', width: previewWidth, aspectRatio: pending.width / pending.height }]}>
              <Image source={{ uri: pending.workingUri }} style={styles.preview} />
              {boxes.map((item) => {
                const box = item.box!;
                return (
                  <Pressable
                    key={`person-${item.index}`}
                    disabled={busy} onPress={() => setSelected(item.index)}
                    style={[
                      styles.personHit, selected !== item.index && { borderColor: '#fff8' },
                      {
                        left: `${box.minX * 100}%`,
                        top: `${box.minY * 100}%`,
                        width: `${Math.max(12, (box.maxX - box.minX) * 100)}%`,
                        height: `${Math.max(12, (box.maxY - box.minY) * 100)}%`,
                      },
                    ]}
                  >
                    <Text style={styles.personLabel}>{item.index + 1}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {busy ? <ActivityIndicator color="#F2C14E" style={styles.spinner} /> : null}

          {needsSettings && !pending && !busy ? (
            <Pressable
              onPress={() => void Linking.openSettings()}
              style={styles.secondary}
            >
              <Text style={styles.secondaryText}>打开系统设置</Text>
            </Pressable>
          ) : null}

          {!pending && !busy ? (
            <Pressable onPress={() => void startImport()} style={styles.primary}>
              <Text style={styles.primaryText}>选择照片</Text>
            </Pressable>
          ) : null}

          {pending && !busy ? (
            <>
              <Text style={styles.hint}>去定位副本 · {pending.embedding ? '已提取场景特征' : '场景待补算，仍可手选'} · 后续 {queue.length} 张</Text>
              {boxes.length > 1 && <View style={{ flexDirection: 'row', justifyContent: 'center' }}>
                {boxes.map(({index}) => <Pressable style={styles.secondary} key={index} onPress={() => setSelected(index)}>
                  <Text style={styles.secondaryText}>{index === selected ? '✓ ' : ''}人物 {index + 1}</Text>
                </Pressable>)}
              </View>}
              {onSession && <Pressable onPress={() => void useOnce()} style={styles.secondary}>
                <Text style={styles.secondaryText}>仅本次使用{selected === null ? '叠影' : '所选人物'}{queue.length ? '并结束导入' : ''}</Text>
              </Pressable>}
              {selected !== null && <Pressable onPress={() => void save(true)} style={styles.primary}>
                <Text style={styles.primaryText}>确认保存人物 {selected + 1}</Text>
              </Pressable>}
              <Pressable onPress={() => void save(false)} style={styles.secondary}>
                <Text style={styles.secondaryText}>仅保存叠影</Text>
              </Pressable>
              <Pressable onPress={() => void advance(queue, importedCount, landscapeCount, token.current)} style={styles.secondary}>
                <Text style={styles.secondaryText}>跳过这张</Text>
              </Pressable>
            </>
          ) : null}

          <Pressable
            onPress={close}
            style={styles.close}
          >
            <Text style={styles.closeText}>{busy && pending ? '正在保存' : '结束导入'}</Text>
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: '#111111',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
    minHeight: 280,
  },
  title: {
    color: '#F5F5F5',
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 8,
  },
  body: {
    color: '#F5F5F5',
    fontSize: 14,
    marginBottom: 6,
  },
  hint: {
    color: '#C8C8C8',
    fontSize: 12,
    marginBottom: 12,
  },
  previewWrap: {
    width: '100%',
    aspectRatio: 3 / 4,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#000',
    marginBottom: 12,
  },
  preview: {
    width: '100%',
    height: '100%',
  },
  personHit: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: '#F2C14E',
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  personLabel: {
    color: '#111111',
    backgroundColor: '#F2C14E',
    fontSize: 12,
    fontWeight: '700',
    paddingHorizontal: 6,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  spinner: {
    marginVertical: 12,
  },
  primary: {
    alignSelf: 'center',
    backgroundColor: '#F2C14E',
    borderRadius: 16,
    paddingHorizontal: 18,
    paddingVertical: 10,
    marginTop: 8,
  },
  primaryText: {
    color: '#111111',
    fontSize: 14,
    fontWeight: '700',
  },
  secondary: {
    alignSelf: 'center',
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  secondaryText: {
    color: '#F2C14E',
    fontSize: 13,
    fontWeight: '600',
  },
  close: {
    alignSelf: 'center',
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  closeText: {
    color: '#F5F5F5',
    fontSize: 14,
  },
});
