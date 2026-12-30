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

/** 深度点评只上传长边 768 的单帧 JPEG。 */
export async function compressFrameForReview(fileUri: string): Promise<{ uri: string; base64: string }> {
  const source = toFileUri(fileUri);
  const probe = await manipulateAsync(source, [], { compress: 1, format: SaveFormat.JPEG });
  const longEdge = Math.max(probe.width, probe.height);
  const actions =
    longEdge > 768
      ? [
          probe.width >= probe.height
            ? { resize: { width: 768 } }
            : { resize: { height: 768 } },
        ]
      : [];
  const result = await manipulateAsync(source, actions, {
    compress: 0.72,
    format: SaveFormat.JPEG,
    base64: true,
  });
  if (!result.base64) {
    throw new Error('压缩点评照片失败');
  }
  return { uri: result.uri, base64: result.base64 };
}
