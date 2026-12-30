import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { extractReviewText, missingKeyMessage, requestDeepReview, ReviewError } from './reviewClient';

describe('OpenAI-compatible deep review client', () => {
  it('fails with a short Chinese message when no API key is configured', async () => {
    await assert.rejects(
      () =>
        requestDeepReview({
          config: { baseURL: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini' },
          imageBase64: 'abc',
          mode: 'landscape',
        }),
      (error: unknown) => error instanceof ReviewError && error.message === missingKeyMessage(),
    );
  });

  it('reads a plain chat completion sentence', () => {
    assert.equal(
      extractReviewText({
        choices: [{ message: { content: '光线有点暗，手机再抬高一点。' } }],
      }),
      '光线有点暗，手机再抬高一点。',
    );
  });

  it('posts to the configured OpenAI-compatible endpoint', async () => {
    const calls: Array<{ url: string; auth: string | null }> = [];
    const fakeFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push({ url: String(input), auth: headers.get('Authorization') });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '主体可以再往三分线靠一点。' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const text = await requestDeepReview(
      {
        config: {
          baseURL: 'https://example.test/v1',
          apiKey: 'test-key',
          model: 'demo-vl',
        },
        imageBase64: 'ZmFrZQ==',
        mode: 'portrait',
      },
      fakeFetch,
    );
    assert.equal(text, '主体可以再往三分线靠一点。');
    assert.equal(calls[0]?.url, 'https://example.test/v1/chat/completions');
    assert.equal(calls[0]?.auth, 'Bearer test-key');
  });
});
