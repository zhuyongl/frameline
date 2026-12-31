import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { personBox } from '../import/geometry';
import { GalleryPermissionError, pickGalleryPhotos } from '../import/pickPhotos';
import {
  analyzeGalleryPhoto,
  commitLandscapeImport,
  commitPortraitImport,
  type AnalyzedPhoto,
} from '../import/processPhoto';
import type { PoseKeypoint } from '../types';

interface ImportFlowProps {
  visible: boolean;
  onClose: () => void;
  onImported: (summary: string) => void;
}

export function ImportFlow({ visible, onClose, onImported }: ImportFlowProps) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('从相册选择照片，导入到本地参考库');
  const [pending, setPending] = useState<AnalyzedPhoto | null>(null);
  const [queue, setQueue] = useState<AnalyzedPhoto[]>([]);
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
    setPending(null);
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
      parts.push(`${landscapeAdded} 张风景`);
    }
    onImported(parts.length > 0 ? `已导入 ${parts.join('、')}` : '没有导入新照片');
    reset();
    onClose();
  };

  const continueQueue = async (
    remaining: AnalyzedPhoto[],
    portraitAdded: number,
    landscapeAdded: number,
  ) => {
    for (let i = 0; i < remaining.length; i += 1) {
      const photo = remaining[i]!;
      if (photo.poses.length === 0) {
        await commitLandscapeImport(photo);
        landscapeAdded += 1;
        setLandscapeCount(landscapeAdded);
        continue;
      }
      if (photo.poses.length === 1 && photo.poses[0]) {
        await commitPortraitImport(photo, photo.poses[0]);
        portraitAdded += 1;
        setImportedCount(portraitAdded);
        continue;
      }
      setImportedCount(portraitAdded);
      setLandscapeCount(landscapeAdded);
      setPending(photo);
      setQueue(remaining.slice(i + 1));
      setBusy(false);
      setStatus('这张是合照，请点选要提取的人');
      return;
    }
    finish(portraitAdded, landscapeAdded);
  };

  const startImport = async () => {
    setBusy(true);
    setNeedsSettings(false);
    setStatus('正在打开相册…');
    try {
      const photos = await pickGalleryPhotos();
      if (photos.length === 0) {
        setBusy(false);
        setStatus('没有选择照片');
        return;
      }
      setStatus(`正在识别 ${photos.length} 张照片…`);
      const analyzed: AnalyzedPhoto[] = [];
      for (let i = 0; i < photos.length; i += 1) {
        setStatus(`正在识别第 ${i + 1} / ${photos.length} 张`);
        analyzed.push(await analyzeGalleryPhoto(photos[i]!, i));
      }
      await continueQueue(analyzed, 0, 0);
    } catch (error) {
      setBusy(false);
      setNeedsSettings(error instanceof GalleryPermissionError && error.needsSettings);
      setStatus(error instanceof Error ? error.message : '导入失败，请再试一次');
    }
  };

  const choosePerson = async (keypoints: PoseKeypoint[]) => {
    if (!pending) {
      return;
    }
    setBusy(true);
    setStatus('正在保存选中的人…');
    try {
      await commitPortraitImport(pending, keypoints);
      const nextPortrait = importedCount + 1;
      setPending(null);
      await continueQueue(queue, nextPortrait, landscapeCount);
    } catch (error) {
      setBusy(false);
      setStatus(error instanceof Error ? error.message : '保存失败，请再试一次');
    }
  };

  const skipAsLandscape = async () => {
    if (!pending) {
      return;
    }
    setBusy(true);
    setStatus('正在存成风景参考…');
    try {
      await commitLandscapeImport(pending);
      const nextLandscape = landscapeCount + 1;
      setPending(null);
      await continueQueue(queue, importedCount, nextLandscape);
    } catch (error) {
      setBusy(false);
      setStatus(error instanceof Error ? error.message : '保存失败，请再试一次');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.mask}>
        <View style={styles.card}>
          <Text style={styles.title}>导入相册照片</Text>
          <Text style={styles.body}>{status}</Text>
          <Text style={styles.hint}>照片只留在这台手机上，不会上传。</Text>

          {pending ? (
            <View style={styles.previewWrap}>
              <Image source={{ uri: pending.workingUri }} style={styles.preview} />
              {boxes.map((item) => {
                const box = item.box!;
                return (
                  <Pressable
                    key={`person-${item.index}`}
                    onPress={() => void choosePerson(item.pose)}
                    style={[
                      styles.personHit,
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
            <Pressable onPress={() => void skipAsLandscape()} style={styles.secondary}>
              <Text style={styles.secondaryText}>不选人，存成风景参考</Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => {
              reset();
              onClose();
            }}
            style={styles.close}
          >
            <Text style={styles.closeText}>关闭</Text>
          </Pressable>
        </View>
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
