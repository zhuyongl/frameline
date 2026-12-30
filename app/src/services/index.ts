/**
 * 可选云端服务入口。
 * P1：OpenAI 兼容协议，按需上传单帧做深度点评。
 */
export {
  extractReviewText,
  missingKeyMessage,
  requestDeepReview,
  ReviewError,
} from './reviewClient';
export {
  DEFAULT_REVIEW_CONFIG,
  hasReviewApiKey,
  loadReviewConfig,
  saveReviewConfig,
  type ReviewConfig,
} from './reviewConfig';

export const SERVICES_MODULE = 'services' as const;
