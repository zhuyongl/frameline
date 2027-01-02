import { useCallback, useEffect, useMemo, type RefObject } from 'react';
import { Platform } from 'react-native';
import type { Image } from 'react-native-nitro-image';
import {
  CommonResolutions,
  HybridFrameConverter,
  useFrameOutput,
  type CameraRef,
  type Frame,
} from 'react-native-vision-camera';
import { createSynchronizable, scheduleOnRN } from 'react-native-worklets';

import { createFrameRequest, sampleYPlane, visibleFrameRect } from './frameRequest';

export type LiveSample = Image | { meanLuma: number; dispose(): void };
const directY = Platform.OS === 'android';

/** 双端按需消费独立分析帧，不从 UI 线程截取预览。 */
export function useFrameSource(_camera: RefObject<CameraRef | null>, aspect: number) {
  const signal = useMemo(() => createSynchronizable<number>(0), []);
  const request = useMemo(
    () => createFrameRequest<LiveSample>((id) => signal.setBlocking(id)),
    [signal],
  );
  const accept = request.accept;
  const acceptLuma = useCallback((id: number, meanLuma: number) => {
    accept(id, { meanLuma, dispose() {} });
  }, [accept]);
  const onFrame = useCallback((frame: Frame) => {
    'worklet';
    try {
      const token = signal.getBlocking();
      if (!token) return;
      const id = Math.abs(token);
      // 清除本次请求，不覆盖另一线程在取消后发出的新请求。
      signal.setBlocking((current) => current === token ? 0 : current);
      if (token < 0) {
        try {
          const format = frame.pixelFormat;
          if (frame.isPlanar && (format === 'yuv-420-8-bit-full' || format === 'yuv-420-8-bit-video')) {
            const plane = frame.getPlanes()[0];
            const rotated = frame.orientation === 'left' || frame.orientation === 'right';
            if (plane?.isValid) {
              const value = sampleYPlane(new Uint8Array(plane.getPixelBuffer()), plane.bytesPerRow,
                frame.width, frame.height, rotated ? 1 / aspect : aspect, format === 'yuv-420-8-bit-video');
              if (value != null) {
                scheduleOnRN(acceptLuma, id, value);
                return;
              }
            }
          }
        } catch { /* 不支持平面访问时沿用转换器 */ }
      }
      let image: Image | null = null;
      try {
        // VisionCamera 的 iOS 转换器会渲染独立 CGImage。只跨线程传递副本。
        image = HybridFrameConverter.convertFrameToImage(frame);
        scheduleOnRN(accept, id, image);
      } catch {
        image?.dispose();
        scheduleOnRN(accept, id, null);
      }
    } finally {
      frame.dispose();
    }
  }, [accept, acceptLuma, aspect, signal]);
  const frameOutput = useFrameOutput({
    targetResolution: CommonResolutions.VGA_4_3,
    pixelFormat: 'yuv',
    enablePhysicalBufferRotation: true,
    dropFramesWhileBusy: true,
    onFrame,
  });

  useEffect(() => request.cancel, [request, aspect]);
  const takeSample = useCallback(async (brightnessOnly = false) => {
    const image = await request.take(directY && brightnessOnly);
    if ('meanLuma' in image) return image;
    let keepOriginal = false;
    try {
      const { x, y, w, h } = visibleFrameRect(image.width, image.height, aspect);
      keepOriginal = w === image.width && h === image.height;
      if (keepOriginal) return image;
      return await image.cropAsync(x, y, x + w, y + h);
    } finally {
      if (!keepOriginal) image.dispose();
    }
  }, [request, aspect]);
  return { frameOutput, takeSample, cancelSample: request.cancel };
}
