import { File, Paths } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

import {
  detectPoseFromImage,
  encodeSceneFromImage,
  prepareRealtime,
} from '../vision/nativeVision';
import type { PoseKeypoint, TemplateSpec } from '../types';
import {
  buildLandscapeTemplate,
  buildPortraitTemplate,
  nextImportId,
  plausiblePoses,
} from './buildTemplate';
import {
  commitImported, completeEmbedding, loadImportedTemplates,
  ensureImportedDirectories,
  importedOverlayFile,
  importedThumbFile,
} from './persistImported';
import type { PickedPhoto } from './pickPhotos';

const OVERLAY_MAX_LONG_EDGE = 1280;

export interface AnalyzedPhoto {
  id: string;
  sourceUri: string;
  originalWidth: number;
  originalHeight: number;
  workingUri: string;
  width: number;
  height: number;
  poses: PoseKeypoint[][];
  embedding: Float32Array | null;
}

export interface PendingPersonChoice {
  photo: AnalyzedPhoto;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function retryBusy<T extends { message: string; ok: boolean }>(
  run: () => Promise<T>,
): Promise<T> {
  let last: T | null = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    last = await run();
    if (last.ok || !last.message.includes('正忙')) {
      return last;
    }
    await sleep(120);
  }
  return last as T;
}

function discardTemp(uri: string, source: string) {
  if (uri === source) return;
  try { const file = new File(uri); if (file.exists) file.delete(); } catch { /* 系统缓存可回收 */ }
}

export function discardWorkingPhoto(photo: Pick<AnalyzedPhoto, 'workingUri' | 'sourceUri'> | null | undefined): void {
  if (!photo) return;
  discardTemp(photo.workingUri, photo.sourceUri);
}

async function resize(uri: string, width: number, height: number, edge: number) {
  const actions = Math.max(width, height) > edge
    ? [{ resize: width >= height ? { width: edge } : { height: edge } }] : [];
  const image = await manipulateAsync(uri, actions, { compress: 0.86, format: SaveFormat.JPEG });
  // 有些相册方向已旋正，但宽高仍来自原始 EXIF。
  if (Math.max(image.width, image.height) <= edge) return image;
  discardTemp(image.uri, uri);
  return manipulateAsync(uri, [{ resize: image.width >= image.height ? { width: edge } : { height: edge } }],
    { compress: 0.86, format: SaveFormat.JPEG });
}

export async function analyzeGalleryPhoto(photo: PickedPhoto, index: number): Promise<AnalyzedPhoto> {
  const working = await resize(photo.uri, photo.width, photo.height, 960);
  try {
    const prepared = await prepareRealtime(true, true).catch(() => null);
    const pose = prepared?.poseReady
      ? await retryBusy(() => detectPoseFromImage(working.uri)).catch(() => null) : null;
    const scene = prepared?.sceneReady
      ? await retryBusy(() => encodeSceneFromImage(working.uri)).catch(() => null) : null;
    return {
      id: nextImportId(Date.now(), index), sourceUri: photo.uri, workingUri: working.uri,
      originalWidth: photo.width, originalHeight: photo.height,
      width: working.width, height: working.height,
      poses: pose?.ok ? plausiblePoses(pose.poses) : [],
      embedding: scene?.ok ? scene.embedding : null,
    };
  } catch (error) {
    discardTemp(working.uri, photo.uri);
    throw error;
  }
}

function commit(photo: AnalyzedPhoto, keypoints?: PoseKeypoint[]) {
  return commitImported(photo.id, async () => {
    await ensureImportedDirectories();
    const overlay = importedOverlayFile(photo.id);
    const dest = importedThumbFile(photo.id);
    const image = await resize(photo.sourceUri, photo.originalWidth, photo.originalHeight, OVERLAY_MAX_LONG_EDGE);
    try {
      await new File(image.uri).copy(overlay, { overwrite: true });
      const thumb = await manipulateAsync(image.uri, [{ resize: { width: Math.min(image.width, 192) } }],
        { compress: 0.72, format: SaveFormat.JPEG });
      try { await new File(thumb.uri).copy(dest, { overwrite: true }); }
      finally { discardTemp(thumb.uri, image.uri); }
      const fields = { id: photo.id, thumbUri: dest.uri, overlayUri: overlay.uri,
        overlayWidth: image.width, overlayHeight: image.height, embedding: photo.embedding };
      return keypoints ? buildPortraitTemplate({ ...fields, keypoints }) : buildLandscapeTemplate(fields);
    } finally { discardTemp(image.uri, photo.sourceUri); }
  });
}

// 临时参考只使用本应用重新编码的缓存，永远不删除相册传入的 URI。
export async function sessionReference(photo: AnalyzedPhoto, selected: number | null) {
  const image = await resize(photo.sourceUri, photo.originalWidth, photo.originalHeight, OVERLAY_MAX_LONG_EDGE);
  const temp = new File(Paths.cache, 'frameline-session-' + photo.id + '.jpg');
  try {
    await new File(image.uri).copy(temp, { overwrite: true });
    const fields = { id: 'session-' + photo.id, thumbUri: temp.uri, overlayUri: temp.uri,
      overlayWidth: image.width, overlayHeight: image.height, embedding: null };
    return selected === null ? buildLandscapeTemplate(fields)
      : buildPortraitTemplate({ ...fields, keypoints: photo.poses[selected]! });
  } finally { discardTemp(image.uri, photo.sourceUri); }
}

export function cleanSessionFiles() {
  try {
    for (const entry of Paths.cache.list()) {
      if (entry instanceof File && /^frameline-session-import-\d+-\d+\.jpg$/.test(entry.name)) entry.delete();
    }
  } catch { /* 仅清理上次异常退出留下的临时参考 */ }
}

export function discardSessionReference(item: TemplateSpec) {
  if (!/^session-import-\d+-\d+$/.test(item.id)) return;
  discardTemp(new File(Paths.cache, 'frameline-' + item.id + '.jpg').uri, '');
}

export function commitPortraitImport(photo: AnalyzedPhoto, keypoints: PoseKeypoint[]): Promise<TemplateSpec> {
  return commit(photo, keypoints);
}

export function commitLandscapeImport(photo: AnalyzedPhoto): Promise<TemplateSpec> {
  return commit(photo);
}

export async function repairEmbeddings(cancelled: () => boolean) {
  const pending = (await loadImportedTemplates()).filter(t => t.embeddingPending && t.overlayUri);
  if (!pending.length || cancelled() || !(await prepareRealtime(false, true)).sceneReady) return 0;
  let count = 0;
  for (const item of pending) {
    if (cancelled()) break;
    const result = await retryBusy(() => encodeSceneFromImage(item.overlayUri!)).catch(() => null);
    if (result?.ok && result.embedding && !cancelled() && await completeEmbedding(item, result.embedding, cancelled)) count++;
  }
  return count;
}
