import type { CaptureMode } from '../types';
import { hasReviewApiKey, type ReviewConfig } from './reviewConfig';

export class ReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReviewError';
  }
}

export interface ReviewRequest {
  config: ReviewConfig;
  imageBase64: string;
  mode: CaptureMode;
}

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  error?: { message?: string };
}

export function missingKeyMessage(): string {
  return '还没配置点评密钥，请长按「点评」填写';
}

export function buildReviewPrompt(mode: CaptureMode): string {
  const scene = mode === 'portrait' ? '人像' : '风景';
  return [
    `你是摄影构图助手。请根据这张${scene}取景照片，用中文给出 1 到 2 句建议。`,
    '只谈光线、机位和构图，不要描述无关细节，不要使用专业术语堆砌。',
    '直接给出可执行的拍摄建议。',
  ].join('');
}

export function extractReviewText(payload: ChatCompletionResponse): string {
  const content = payload.choices?.[0]?.message?.content;
  if (typeof content === 'string' && content.trim()) {
    return content.trim();
  }
  if (Array.isArray(content)) {
    const text = content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
      .trim();
    if (text) {
      return text;
    }
  }
  throw new ReviewError('点评没有返回可用建议，请再试一次');
}

export async function requestDeepReview(
  request: ReviewRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  if (!hasReviewApiKey(request.config)) {
    throw new ReviewError(missingKeyMessage());
  }
  if (!request.imageBase64) {
    throw new ReviewError('没有拿到当前画面，请再试一次');
  }

  const endpoint = `${request.config.baseURL.replace(/\/+$/, '')}/chat/completions`;
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${request.config.apiKey}`,
      },
      body: JSON.stringify({
        model: request.config.model,
        max_tokens: 180,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: buildReviewPrompt(request.mode) },
              {
                type: 'image_url',
                image_url: { url: `data:image/jpeg;base64,${request.imageBase64}` },
              },
            ],
          },
        ],
      }),
    });
  } catch {
    throw new ReviewError('点评请求失败，请检查网络后重试');
  }

  let payload: ChatCompletionResponse = {};
  try {
    payload = (await response.json()) as ChatCompletionResponse;
  } catch {
    throw new ReviewError('点评服务返回了无法识别的内容');
  }

  if (!response.ok) {
    throw new ReviewError(payload.error?.message ? '点评服务暂时不可用' : '点评失败，请再试一次');
  }
  return extractReviewText(payload);
}
