import { useCallback, type RefObject } from 'react';
import type { CameraFrameOutput, CameraRef } from 'react-native-vision-camera';

/** Android 继续使用预览快照。Metro 在 iOS 上选择同名 .ios.ts。 */
export function useFrameSource(camera: RefObject<CameraRef | null>, _aspect: number) {
  const takeSample = useCallback(async () => {
    if (!camera.current) throw new Error('相机未就绪');
    return camera.current.takeSnapshot();
  }, [camera]);
  return { frameOutput: null as CameraFrameOutput | null, takeSample };
}
