import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CameraRef } from 'react-native-vision-camera';

import { statsFromSnapshot } from '../vision/snapshotStats';

const SAMPLE_MS = 900;

/** 风景模式低频抽帧，只判断画面是否过暗。 */
export function usePreviewBrightness({
  enabled,
  cameraRef,
  cameraReady,
}: {
  enabled: boolean;
  cameraRef: RefObject<CameraRef | null>;
  cameraReady: boolean;
}): boolean {
  const [tooDark, setTooDark] = useState(false);
  const tooDarkRef = useRef(false);

  useEffect(() => {
    if (!enabled || !cameraReady) {
      tooDarkRef.current = false;
      setTooDark(false);
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;

    const schedule = () => {
      if (cancelled) {
        return;
      }
      timer = setTimeout(() => {
        void sample();
      }, SAMPLE_MS);
    };

    const sample = async () => {
      if (cancelled || inFlight) {
        schedule();
        return;
      }
      const camera = cameraRef.current;
      if (!camera) {
        schedule();
        return;
      }
      inFlight = true;
      try {
        const snapshot = await camera.takeSnapshot();
        const stats = statsFromSnapshot(snapshot, null, tooDarkRef.current);
        if (!cancelled && stats) {
          tooDarkRef.current = stats.tooDark;
          setTooDark(stats.tooDark);
        }
      } catch {
        // 亮度采样失败时保持上一次判断。
      } finally {
        inFlight = false;
        schedule();
      }
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [cameraReady, cameraRef, enabled]);

  return tooDark;
}
