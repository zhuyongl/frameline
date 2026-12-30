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
  importedThumbFile,
  importedThumbRelativePath,
} from './persistImported';
import type { PickedPhoto } from './pickPhotos';

export interface AnalyzedPhoto {
  id: string;
  sourceUri: string;
  workingUri: string;
  poses: PoseKeypoint[][];
  embedding: Float32Array;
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

async function writeThumbnail(sourceUri: string, id: string): Promise<string> {
  await ensureImportedDirectories();
  const thumb = await manipulateAsync(sourceUri, [{ resize: { width: 192 } }], {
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
  if (!prepared.sceneReady) {
    throw new Error('场景匹配暂不可用，导入需要先准备好场景模型');
  }

  const working = await manipulateAsync(photo.uri, [{ resize: { width: 960 } }], {
    compress: 0.86,
    format: SaveFormat.JPEG,
  });
  const pose = await retryBusy(() => detectPoseFromImage(working.uri));
  if (!pose.ok) {
    throw new Error(pose.message || '这张照片暂时看不清');
  }
  const scene = await retryBusy(() => encodeSceneFromImage(working.uri));
  if (!scene.ok || !scene.embedding) {
    throw new Error(scene.message || '这张照片的场景向量提取失败');
  }
  return {
    id: nextImportId(Date.now(), index),
    sourceUri: photo.uri,
    workingUri: working.uri,
    poses: plausiblePoses(pose.poses),
    embedding: scene.embedding,
  };
}

export async function commitPortraitImport(
  photo: AnalyzedPhoto,
  keypoints: PoseKeypoint[],
): Promise<TemplateSpec> {
  const thumbUri = await writeThumbnail(photo.workingUri, photo.id);
  const template = buildPortraitTemplate({
    id: photo.id,
    thumbUri,
    keypoints,
    embedding: photo.embedding,
  });
  await appendImportedTemplates([
    {
      ...template,
      thumbUri: importedThumbRelativePath(photo.id),
    },
  ]);
  return { ...template, thumbUri };
}

export async function commitLandscapeImport(photo: AnalyzedPhoto): Promise<TemplateSpec> {
  const thumbUri = await writeThumbnail(photo.workingUri, photo.id);
  const template = buildLandscapeTemplate({
    id: photo.id,
    thumbUri,
    embedding: photo.embedding,
  });
  await appendImportedTemplates([
    {
      ...template,
      thumbUri: importedThumbRelativePath(photo.id),
    },
  ]);
  return { ...template, thumbUri };
}
