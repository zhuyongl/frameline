import * as ImagePicker from 'expo-image-picker';

export interface PickedPhoto {
  uri: string;
  width: number;
  height: number;
}

export async function requestGalleryReadPermission(): Promise<boolean> {
  const current = await ImagePicker.getMediaLibraryPermissionsAsync();
  if (current.granted || current.accessPrivileges === 'limited') {
    return true;
  }
  const requested = await ImagePicker.requestMediaLibraryPermissionsAsync();
  return requested.granted || requested.accessPrivileges === 'limited';
}

export async function pickGalleryPhotos(): Promise<PickedPhoto[]> {
  const allowed = await requestGalleryReadPermission();
  if (!allowed) {
    throw new Error('没有相册权限，无法导入照片');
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
