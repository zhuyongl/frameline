import { File } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

import {
  detectPoseFromImage,
  encodeSceneFromImage,
  prepareNativeVision,
} from '../vision/nativeVision';
import type { PoseKeypoint, TemplateSpec } from '../types';
import {
  buildLandscapeTemplate,
  buildPortraitTemplate,
  nextImportId,
  plausiblePoses,
} from './buildTemplate';
import {
  appendImportedTemplates,
  ensureImportedDirectories,
  importedOverlayFile,
  importedOverlayRelativePath,
  importedThumbFile,
  importedThumbRelativePath,
} from './persistImported';
import type { PickedPhoto } from './pickPhotos';

const OVERLAY_MAX_LONG_EDGE = 1280;

export interface AnalyzedPhoto {
  id: string;
  sourceUri: string;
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

/**
 * 按方向旋正并重编码为去 EXIF/GPS 定位的本地中等分辨率副本（不放大低分辨率原图）。
 */
async function writeCleanOverlayCopy(
  sourceUri: string,
  id: string,
): Promise<{ uri: string; width: number; height: number }> {
  await ensureImportedDirectories();
  const probe = await manipulateAsync(sourceUri, [], { compress: 1, format: SaveFormat.JPEG });
  const longEdge = Math.max(probe.width, probe.height);
  const actions =
    longEdge > OVERLAY_MAX_LONG_EDGE
      ? [
          probe.width >= probe.height
            ? { resize: { width: OVERLAY_MAX_LONG_EDGE } }
            : { resize: { height: OVERLAY_MAX_LONG_EDGE } },
        ]
      : [];
  const encoded = await manipulateAsync(sourceUri, actions, {
    compress: 0.86,
    format: SaveFormat.JPEG,
  });
  const dest = importedOverlayFile(id);
  const source = new File(encoded.uri);
  if (dest.exists) {
    dest.delete();
  }
  await source.copy(dest, { overwrite: true });
  return { uri: dest.uri, width: encoded.width, height: encoded.height };
}

async function writeThumbnail(cleanOverlayUri: string, id: string): Promise<string> {
  await ensureImportedDirectories();
  const thumb = await manipulateAsync(cleanOverlayUri, [{ resize: { width: 192 } }], {
    compress: 0.72,
    format: SaveFormat.JPEG,
  });
  const dest = importedThumbFile(id);
  const source = new File(thumb.uri);
  if (dest.exists) {
    dest.delete();
  }
  await source.copy(dest, { overwrite: true });
  return dest.uri;
}

export async function analyzeGalleryPhoto(photo: PickedPhoto, index: number): Promise<AnalyzedPhoto> {
  const prepared = await prepareNativeVision();
  if (!prepared.poseReady) {
    throw new Error(prepared.message || '姿势识别暂不可用，请稍后再导入');
  }

  // 临时工作图保留 <= 960 供推理，但存入私人库时基于原图生成 <= 1280 去定位叠影副本。
  const working = await manipulateAsync(photo.uri, [{ resize: { width: 960 } }], {
    compress: 0.86,
    format: SaveFormat.JPEG,
  });
  const pose = await retryBusy(() => detectPoseFromImage(working.uri));
  if (!pose.ok) {
    throw new Error(pose.message || '这张照片暂时看不清');
  }
  // Apple Vision 姿态和私人参考叠影可独立于场景检索使用。
  const scene = prepared.sceneReady
    ? await retryBusy(() => encodeSceneFromImage(working.uri))
    : null;
  return {
    id: nextImportId(Date.now(), index),
    sourceUri: photo.uri,
    workingUri: working.uri,
    width: working.width,
    height: working.height,
    poses: plausiblePoses(pose.poses),
    embedding: scene?.ok ? scene.embedding : null,
  };
}

export async function commitPortraitImport(
  photo: AnalyzedPhoto,
  keypoints: PoseKeypoint[],
): Promise<TemplateSpec> {
  const overlay = await writeCleanOverlayCopy(photo.sourceUri, photo.id);
  const thumbUri = await writeThumbnail(overlay.uri, photo.id);
  const template = buildPortraitTemplate({
    id: photo.id,
    thumbUri,
    overlayUri: overlay.uri,
    overlayWidth: overlay.width,
    overlayHeight: overlay.height,
    keypoints,
    embedding: photo.embedding,
  });
  await appendImportedTemplates([
    {
      ...template,
      thumbUri: importedThumbRelativePath(photo.id),
      overlayUri: importedOverlayRelativePath(photo.id),
    },
  ]);
  return { ...template, thumbUri, overlayUri: overlay.uri };
}

export async function commitLandscapeImport(photo: AnalyzedPhoto): Promise<TemplateSpec> {
  const overlay = await writeCleanOverlayCopy(photo.sourceUri, photo.id);
  const thumbUri = await writeThumbnail(overlay.uri, photo.id);
  const template = buildLandscapeTemplate({
    id: photo.id,
    thumbUri,
    overlayUri: overlay.uri,
    overlayWidth: overlay.width,
    overlayHeight: overlay.height,
    embedding: photo.embedding,
  });
  await appendImportedTemplates([
    {
      ...template,
      thumbUri: importedThumbRelativePath(photo.id),
      overlayUri: importedOverlayRelativePath(photo.id),
    },
  ]);
  return { ...template, thumbUri, overlayUri: overlay.uri };
}
