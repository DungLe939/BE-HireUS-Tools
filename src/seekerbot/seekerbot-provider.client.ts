import { Inject, Injectable } from '@nestjs/common';
import { SEEKERBOT_CONFIG } from './seekerbot.constants';
import type { SeekerBotConfiguration } from './seekerbot.config';
import { SeekerBotProviderError } from './seekerbot.types';

// Client gọi DeepSeek Chat Completions qua cấu hình giữ riêng ở phía Backend.
@Injectable()
export class SeekerBotProviderClient {
  // Giữ URL, API key và model ở Backend; request từ client không thể thay chúng.
  constructor(
    @Inject(SEEKERBOT_CONFIG)
    private readonly configuration: SeekerBotConfiguration,
  ) {}

  // Gửi một request JSON mode, không bật thinking, không retry và không dùng free-form làm gợi ý.
  async createSuggestion(
    input: {
      systemPrompt: string;
      userPrompt: string;
    },
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${this.configuration.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.configuration.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: this.configuration.model,
          messages: [
            { role: 'system', content: input.systemPrompt },
            { role: 'user', content: input.userPrompt },
          ],
          thinking: { type: 'disabled' },
          max_tokens: 600,
          stream: false,
          response_format: { type: 'json_object' },
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(this.configuration.timeoutMs),
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new SeekerBotProviderError(timedOut ? 'timeout' : 'network');
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      if (response.status === 401) {
        throw new SeekerBotProviderError('authentication');
      }
      if (response.status === 403) {
        throw new SeekerBotProviderError('access-denied');
      }
      if (response.status === 402) {
        throw new SeekerBotProviderError('insufficient-balance');
      }
      if (response.status === 400 || response.status === 422) {
        throw new SeekerBotProviderError('invalid-request');
      }
      if (response.status === 429) {
        throw new SeekerBotProviderError('rate-limit');
      }
      if (response.status === 408 || response.status === 504) {
        throw new SeekerBotProviderError('timeout');
      }
      throw new SeekerBotProviderError('provider');
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new SeekerBotProviderError('invalid-response');
    }

    const content = this.readCompletionText(body);
    if (!content || content.length > 8000) {
      throw new SeekerBotProviderError('invalid-response');
    }

    // JSON parse lỗi bị coi là invalid response; không chuyển plain text thành nội dung CV.
    try {
      return JSON.parse(content) as unknown;
    } catch {
      throw new SeekerBotProviderError('invalid-response');
    }
  }

  // Chỉ nhận content dạng string; không diễn giải tool call hoặc response lạ thành gợi ý.
  private readCompletionText(value: unknown): string | null {
    if (typeof value !== 'object' || value === null || !('choices' in value)) {
      return null;
    }

    const choices = (value as { choices?: unknown }).choices;
    if (!Array.isArray(choices) || choices.length === 0) {
      return null;
    }

    const firstChoice = choices[0];
    if (
      typeof firstChoice !== 'object' ||
      firstChoice === null ||
      !('message' in firstChoice) ||
      !('finish_reason' in firstChoice) ||
      (firstChoice as { finish_reason?: unknown }).finish_reason !== 'stop'
    ) {
      return null;
    }

    const message = (firstChoice as { message?: unknown }).message;
    if (typeof message !== 'object' || message === null || !('content' in message)) {
      return null;
    }

    const content = (message as { content?: unknown }).content;
    return typeof content === 'string' ? content.trim() : null;
  }
}
