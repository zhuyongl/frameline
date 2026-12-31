import {
  Asset,
  getPermissionsAsync,
  requestPermissionsAsync,
  type PermissionResponse,
} from 'expo-media-library';

import { isPermissionGranted } from './libraryPermission';

const PHOTO_PERMISSION = {
  writeOnly: true,
  granularPermissions: ['photo'] as const,
};

export function toFileUri(path: string): string {
  if (path.startsWith('file://') || path.startsWith('content://')) {
    return path;
  }
  return `file://${path}`;
}

export function isMediaLibraryGranted(permission: PermissionResponse | null): boolean {
  return isPermissionGranted(permission);
}

export async function getPhotoLibraryPermission(): Promise<PermissionResponse> {
  return getPermissionsAsync(PHOTO_PERMISSION.writeOnly, [...PHOTO_PERMISSION.granularPermissions]);
}

export async function requestPhotoLibraryPermission(): Promise<PermissionResponse> {
  return requestPermissionsAsync(PHOTO_PERMISSION.writeOnly, [...PHOTO_PERMISSION.granularPermissions]);
}

export async function savePhotoToLibrary(fileUri: string): Promise<void> {
  await Asset.create(fileUri);
}
