import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';

import { cropRectForAspect } from './aspect';
import { toFileUri } from './media';

/** 把成片中心裁到当前画幅，辅助线和虚线仍然不会写入照片。 */
export async function cropPhotoToAspect(fileUri: string, targetAspect: number): Promise<string> {
  const source = toFileUri(fileUri);
  const probe = await manipulateAsync(source, [], { compress: 1, format: SaveFormat.JPEG });
  const crop = cropRectForAspect(probe.width, probe.height, targetAspect);
  if (!crop) {
    return source;
  }
  const cropped = await manipulateAsync(source, [{ crop }], {
    compress: 0.95,
    format: SaveFormat.JPEG,
  });
  return cropped.uri;
}
