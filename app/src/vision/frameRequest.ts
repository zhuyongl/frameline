/** 一次只向相机线程索取一帧。跨会话迟到的副本由接收端负责释放。 */
export function createFrameRequest<T extends { dispose(): void }>(
  signal: (id: number) => void,
  timeoutMs = 1200,
) {
  let sequence = 0;
  let pending: {
    id: number;
    timer: ReturnType<typeof setTimeout>;
    resolve: (image: T) => void;
    reject: (error: Error) => void;
  } | null = null;

  function cancel() {
    if (!pending) return;
    const request = pending;
    pending = null;
    clearTimeout(request.timer);
    signal(0);
    request.reject(new Error('相机采样已中断或超时'));
  }

  function take() {
    return new Promise<T>((resolve, reject) => {
      if (pending) {
        reject(new Error('已有采样请求'));
        return;
      }
      const id = ++sequence;
      pending = { id, resolve, reject, timer: setTimeout(cancel, timeoutMs) };
      signal(id);
    });
  }

  function accept(id: number, image: T | null) {
    if (!pending || pending.id !== id) {
      image?.dispose();
      return;
    }
    const request = pending;
    pending = null;
    clearTimeout(request.timer);
    if (image) request.resolve(image);
    else request.reject(new Error('相机帧转换失败'));
  }

  return { take, accept, cancel };
}

/** 对齐预览的 cover 居中裁剪，保持姿态坐标与可见画面一致。 */
export function visibleFrameRect(width: number, height: number, aspect: number) {
  if (width <= 0 || height <= 0 || !Number.isFinite(aspect) || aspect <= 0) {
    throw new Error('相机帧尺寸无效');
  }
  const w = Math.max(1, Math.min(width, Math.round(height * aspect)));
  const h = Math.max(1, Math.min(height, Math.round(width / aspect)));
  const x = Math.floor((width - w) / 2);
  const y = Math.floor((height - h) / 2);
  return { x, y, w, h };
}

/** 只将限尺寸的分析图交给 Android NativeModule，拒绝异常分辨率或格式。 */
export function analysisSize(width: number, height: number, limit = 480) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('相机帧尺寸无效');
  }
  const ratio = Math.min(1, Math.min(480, Math.max(1, limit)) / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * ratio)), height: Math.max(1, Math.round(height * ratio)) };
}
