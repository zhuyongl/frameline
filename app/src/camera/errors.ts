const STACK_MARKERS = [
  'invokeSuspend',
  'Unknown Source',
  '.kt:',
  '.java:',
  'Promise$Companion',
  'HybridCameraController',
];

export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name;
  }
  return String(error);
}

export function isTransientCameraError(error: unknown): boolean {
  const text = errorText(error);
  return (
    /cancel/i.test(text) ||
    /OperationCanceled/i.test(text) ||
    /not yet ready/i.test(text) ||
    /Camera is closed/i.test(text) ||
    /camera is closed/i.test(text)
  );
}

export function looksLikeNativeStack(message: string): boolean {
  if (message.includes('\n') || message.length > 80) {
    return true;
  }
  return STACK_MARKERS.some((marker) => message.includes(marker));
}

/** 把原生异常收成短中文，避免把堆栈铺到取景框上。 */
export function toUserCameraMessage(error: unknown, fallback: string): string {
  const text = errorText(error).trim();
  if (!text || looksLikeNativeStack(text) || isTransientCameraError(error)) {
    return fallback;
  }
  return fallback;
}
