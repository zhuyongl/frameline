import { useCallback, useEffect, useMemo, type RefObject } from 'react';
import type { Image } from 'react-native-nitro-image';
import {
  CommonResolutions,
  HybridFrameConverter,
  useFrameOutput,
  type CameraRef,
  type Frame,
} from 'react-native-vision-camera';
import { createSynchronizable, scheduleOnRN } from 'react-native-worklets';

import { createFrameRequest, visibleFrameRect } from './frameRequest';

/** 双端按需消费独立分析帧，不从 UI 线程截取预览。 */
export function useFrameSource(_camera: RefObject<CameraRef | null>, aspect: number) {
  const signal = useMemo(() => createSynchronizable<number>(0), []);
  const request = useMemo(
    () => createFrameRequest<Image>((id) => signal.setBlocking(id)),
    [signal],
  );
  const accept = request.accept;
  const onFrame = useCallback((frame: Frame) => {
    'worklet';
    try {
      const id = signal.getBlocking();
      if (!id) return;
      // 清除本次请求，不覆盖另一线程在取消后发出的新请求。
      signal.setBlocking((current) => current === id ? 0 : current);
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
  }, [accept, signal]);
  const frameOutput = useFrameOutput({
    targetResolution: CommonResolutions.VGA_4_3,
    pixelFormat: 'yuv',
    enablePhysicalBufferRotation: true,
    dropFramesWhileBusy: true,
    onFrame,
  });

  useEffect(() => request.cancel, [request, aspect]);
  const takeSample = useCallback(async () => {
    const image = await request.take();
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
