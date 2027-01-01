export interface VisionStatusInput {
  platform: 'ios' | 'android' | string;
  engineEnabled: boolean;
  paused: boolean;
  ready: boolean;
  poseChecked?: boolean;
  sceneChecked?: boolean;
  poseReady: boolean;
  sceneReady: boolean;
  degraded: boolean;
  consecutiveFailures: number;
}

export interface VisionStatusSummary {
  poseEngineName: string;
  poseStatusText: string;
  sceneEngineName: string;
  sceneStatusText: string;
  summaryState: 'disabled' | 'degraded' | 'initializing' | 'paused' | 'active';
}

/**
 * G02：区分“系统暂停采样”与“原生模型未加载/降级”，并按双端平台展示真实推理栈名称。
 */
export function describeVisionStatus(input: VisionStatusInput): VisionStatusSummary {
  const isIos = input.platform === 'ios';
  const poseEngineName = isIos ? 'Apple Vision' : 'MediaPipe';
  const sceneEngineName = isIos ? 'Core ML (MobileCLIP)' : 'MobileCLIP (ONNX)';

  if (!input.engineEnabled) {
    return {
      poseEngineName,
      poseStatusText: '已关闭（辅助线隐藏）',
      sceneEngineName,
      sceneStatusText: '已关闭（辅助线隐藏）',
      summaryState: 'disabled',
    };
  }

  if (input.degraded || input.consecutiveFailures >= 3) {
    return {
      poseEngineName,
      poseStatusText: '已降级（实时分析异常，可正常拍照）',
      sceneEngineName,
      sceneStatusText: input.sceneReady
        ? '已降级（实时分析异常，可正常拍照）'
        : isIos
          ? '未内置（支持手动选模板）'
          : '暂不可用（使用内置顺序推荐）',
      summaryState: 'degraded',
    };
  }

  if (!input.ready) {
    return {
      poseEngineName,
      poseStatusText: '正在初始化…',
      sceneEngineName,
      sceneStatusText: '正在初始化…',
      summaryState: 'initializing',
    };
  }

  const poseStatusText = input.poseReady
    ? input.paused
      ? '已就绪（当前已暂停采样）'
      : '已就绪'
    : !isIos && input.poseChecked === false
      ? '按需加载（尚未使用）'
      : '暂不可用（使用手动点选兜底）';

  const sceneStatusText = input.sceneReady
    ? input.paused
      ? '已就绪（当前已暂停采样）'
      : '已就绪'
    : isIos
      ? '未内置（支持手动选模板）'
      : input.sceneChecked === false
        ? '按需加载（尚未使用）'
        : '暂不可用（使用内置顺序推荐）';

  return {
    poseEngineName,
    poseStatusText,
    sceneEngineName,
    sceneStatusText,
    summaryState: input.paused ? 'paused' : 'active',
  };
}
