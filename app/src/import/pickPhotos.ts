import * as ImagePicker from 'expo-image-picker';

import {
  ensureLibraryPermission,
  type LibraryPermissionOutcome,
} from '../camera/libraryPermission';

export interface PickedPhoto {
  uri: string;
  width: number;
  height: number;
}

export class GalleryPermissionError extends Error {
  readonly needsSettings: boolean;

  constructor(message: string, needsSettings: boolean) {
    super(message);
    this.name = 'GalleryPermissionError';
    this.needsSettings = needsSettings;
  }
}

export async function ensureGalleryReadPermission(): Promise<LibraryPermissionOutcome> {
  return ensureLibraryPermission(
    () => ImagePicker.getMediaLibraryPermissionsAsync(),
    () => ImagePicker.requestMediaLibraryPermissionsAsync(),
  );
}

export async function requestGalleryReadPermission(): Promise<boolean> {
  const outcome = await ensureGalleryReadPermission();
  return outcome.granted;
}

export async function pickGalleryPhotos(): Promise<PickedPhoto[]> {
  const outcome = await ensureGalleryReadPermission();
  if (!outcome.granted) {
    throw new GalleryPermissionError(
      outcome.needsSettings
        ? '相册权限已关闭，请到系统设置中允许访问照片。'
        : '没有相册权限，无法导入照片',
      outcome.needsSettings,
    );
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    quality: 1,
    selectionLimit: 20,
  });
  if (result.canceled) {
    return [];
  }
  return result.assets
    .filter((asset) => Boolean(asset.uri))
    .map((asset) => ({
      uri: asset.uri,
      width: asset.width ?? 0,
      height: asset.height ?? 0,
    }));
}
