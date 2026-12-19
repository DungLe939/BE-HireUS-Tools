import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  LlmGenerateOptions,
  LlmGenerateResult,
  LlmMessage,
} from '../domain/types';
import {
  type LlmProvider,
  LlmProviderError,
  sanitizeLlmErrorMessage,
} from './llm.provider';

// Giá trị mặc định cho DeepSeek API tương thích chuẩn OpenAI Chat Completions (đối chiếu 17/12/2026).
const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';
const DEFAULT_LLM_TIMEOUT_MS = 90_000;
const DEFAULT_MAX_TOKENS = 8_192;
// Khi bật Thinking Mode, reasoning_content dùng chung hạn mức max_tokens với content nên cần tối thiểu 16.384 token.
const MIN_THINKING_MAX_TOKENS = 16_384;

// Các chế độ Thinking Mode và mức suy luận hỗ trợ bởi DeepSeek V4.1.
export type DeepSeekThinkingMode = 'disabled' | 'enabled';
export type DeepSeekReasoningEffort = 'none' | 'low' | 'high' | 'max';

const VALID_THINKING_MODES = new Set<string>(['disabled', 'enabled']);
const VALID_REASONING_EFFORTS = new Set<string>(['none', 'low', 'high', 'max']);

// Cấu trúc tối thiểu phản hồi của DeepSeek `/chat/completions`.
interface DeepSeekChatCompletionResponse {
  model?: string;
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | null;
      reasoning_content?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

/**
 * Adapter gọi DeepSeek REST API (`POST ${DEEPSEEK_BASE_URL}/chat/completions`) phía máy chủ.
 *
 * Quy ước triển khai (theo tài liệu DeepSeek 17/12/2026):
 * - Mặc định dùng model `deepseek-flash` và `DEEPSEEK_THINKING=disabled` để bóc tách JSON nhanh, giữ hiệu lực `temperature: 0`.
 * - Khi `DEEPSEEK_THINKING=enabled`: gửi `thinking: { type: 'enabled' }` kèm `DEEPSEEK_REASONING_EFFORT` (mặc định `'low'`),
 *   không gửi `temperature` và tự nâng `max_tokens` lên tối thiểu `16384` để tránh `reasoning_content` chiếm hết chỗ của JSON.
 * - Kiểm tra `choices[0].finish_reason === 'length'` trước khi đọc `content` để phát hiện sớm phản hồi bị cắt cụt.
 * - Luôn lọc ẩn `DEEPSEEK_API_KEY` và `DEEPSEEK_BASE_URL` trong toàn bộ log và ngoại lệ ném ra.
 */
@Injectable()
export class DeepSeekProvider implements LlmProvider {
  private readonly logger = new Logger(DeepSeekProvider.name);

  constructor(private readonly configService: ConfigService) {}

  // Đọc cấu hình DeepSeek từ biến môi trường và cắt khoảng trắng thừa.
  private readSettings(): {
    apiKey: string;
    baseUrl: string;
    model: string;
    timeoutMs: number;
  } {
    const apiKey = (
      this.configService.get<string>('DEEPSEEK_API_KEY') ?? ''
    ).trim();
    const rawBaseUrl = (
      this.configService.get<string>('DEEPSEEK_BASE_URL') ?? ''
    ).trim();
    const rawModel = (
      this.configService.get<string>('DEEPSEEK_MODEL') ?? ''
    ).trim();
    const rawTimeout = (
      this.configService.get<string>('LLM_TIMEOUT_MS') ?? ''
    ).trim();

    const parsedTimeout = Number(rawTimeout);
    const timeoutMs =
      Number.isFinite(parsedTimeout) && parsedTimeout > 0
        ? Math.floor(parsedTimeout)
        : DEFAULT_LLM_TIMEOUT_MS;

    return {
      apiKey,
      baseUrl: rawBaseUrl || DEFAULT_DEEPSEEK_BASE_URL,
      model: rawModel || DEFAULT_DEEPSEEK_MODEL,
      timeoutMs,
    };
  }

  // Kiểm tra đã có DEEPSEEK_API_KEY và URL http(s) hợp lệ hay chưa.
  isConfigured(): boolean {
    const { apiKey, baseUrl } = this.readSettings();
    if (!apiKey) {
      return false;
    }

    try {
      const parsed = new URL(baseUrl);
      return (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        Boolean(parsed.hostname)
      );
    } catch {
      return false;
    }
  }

  // Đọc và kiểm tra cấu hình Thinking Mode (`DEEPSEEK_THINKING`, `DEEPSEEK_REASONING_EFFORT`).
  // Mặc định tắt Thinking Mode (`disabled`) để bóc tách JSON nhanh và giữ nguyên tác dụng của `temperature: 0`.
  private readThinkingConfig(): {
    thinking: DeepSeekThinkingMode;
    reasoningEffort?: DeepSeekReasoningEffort;
  } {
    const rawThinking = (
      this.configService.get<string>('DEEPSEEK_THINKING') ?? ''
    )
      .trim()
      .toLowerCase();
    const rawEffort = (
      this.configService.get<string>('DEEPSEEK_REASONING_EFFORT') ?? ''
    )
      .trim()
      .toLowerCase();

    let thinking: DeepSeekThinkingMode = 'disabled';
    if (rawThinking) {
      if (!VALID_THINKING_MODES.has(rawThinking)) {
        throw new LlmProviderError(
          'deepseek',
          `Giá trị DEEPSEEK_THINKING '${rawThinking}' không hợp lệ (chỉ chấp nhận 'disabled' hoặc 'enabled').`,
        );
      }
      thinking = rawThinking as DeepSeekThinkingMode;
    }

    let reasoningEffort: DeepSeekReasoningEffort | undefined;
    if (rawEffort) {
      if (!VALID_REASONING_EFFORTS.has(rawEffort)) {
        throw new LlmProviderError(
          'deepseek',
          `Giá trị DEEPSEEK_REASONING_EFFORT '${rawEffort}' không hợp lệ (chỉ chấp nhận 'none', 'low', 'high' hoặc 'max').`,
        );
      }
      reasoningEffort = rawEffort as DeepSeekReasoningEffort;
    }

    return { thinking, reasoningEffort };
  }

  // Gọi `/chat/completions` của DeepSeek ở chế độ JSON object và chuẩn hóa kết quả trả về.
  async generateJson(
    messages: LlmMessage[],
    options?: LlmGenerateOptions,
  ): Promise<LlmGenerateResult> {
    const settings = this.readSettings();
    const normalizedBaseUrl = settings.baseUrl.replace(/\/+$/, '');
    const secretsToMask = [settings.apiKey, settings.baseUrl];
    if (normalizedBaseUrl !== settings.baseUrl) {
      secretsToMask.push(normalizedBaseUrl);
    }

    if (!this.isConfigured()) {
      throw new LlmProviderError(
        'deepseek',
        'Chưa cấu hình DEEPSEEK_API_KEY hoặc DEEPSEEK_BASE_URL hợp lệ.',
      );
    }

    if (!messages || messages.length === 0) {
      throw new LlmProviderError(
        'deepseek',
        'Danh sách thông điệp gửi tới DeepSeek không được rỗng.',
      );
    }

    const model = (options?.model ?? '').trim() || settings.model;
    const timeoutMs =
      options?.timeoutMs && options.timeoutMs > 0
        ? options.timeoutMs
        : settings.timeoutMs;
    const requestedMaxTokens =
      options?.maxTokens && options.maxTokens > 0
        ? options.maxTokens
        : DEFAULT_MAX_TOKENS;

    // Kiểm tra Thinking Mode trước khi gửi request để tránh gọi API với cấu hình sai.
    const { thinking, reasoningEffort } = this.readThinkingConfig();
    const isThinkingEnabled = thinking === 'enabled';
    const effectiveMaxTokens = isThinkingEnabled
      ? Math.max(requestedMaxTokens, MIN_THINKING_MAX_TOKENS)
      : requestedMaxTokens;

    // Khi bật Thinking Mode: không gửi `temperature` (API bỏ qua) và gắn `reasoning_effort` (mặc định `'low'`).
    // Khi tắt Thinking Mode: gửi `thinking: { type: 'disabled' }` cùng `temperature: 0` để JSON ổn định.
    const requestPayload: Record<string, unknown> = isThinkingEnabled
      ? {
          model,
          messages,
          thinking: { type: 'enabled' },
          reasoning_effort: reasoningEffort ?? 'low',
          max_tokens: effectiveMaxTokens,
          response_format: { type: 'json_object' },
        }
      : {
          model,
          messages,
          thinking: { type: 'disabled' },
          temperature: 0,
          max_tokens: effectiveMaxTokens,
          response_format: { type: 'json_object' },
        };

    const endpoint = `${settings.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const startedAt = Date.now();

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey}`,
        },
        body: JSON.stringify(requestPayload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        const sanitizedBody = sanitizeLlmErrorMessage(errorBody, secretsToMask);
        const detail = sanitizedBody
          ? ` — ${sanitizedBody.slice(0, 300)}`
          : '';
        throw new LlmProviderError(
          'deepseek',
          `DeepSeek trả về mã lỗi HTTP ${response.status}${detail}`,
          response.status,
        );
      }

      const json = (await response.json()) as DeepSeekChatCompletionResponse;
      const firstChoice = json.choices?.[0];

      // Kiểm tra finish_reason === 'length' trước để báo lỗi thiếu max_tokens thay vì cố parse JSON bị cắt cụt.
      if (firstChoice?.finish_reason === 'length') {
        throw new LlmProviderError(
          'deepseek',
          `Phản hồi JSON từ DeepSeek bị cắt cụt do chạm giới hạn max_tokens (${effectiveMaxTokens}). Hãy tắt DEEPSEEK_THINKING, giảm DEEPSEEK_REASONING_EFFORT hoặc tăng max_tokens.`,
        );
      }

      const content = firstChoice?.message?.content;
      const rawText = typeof content === 'string' ? content.trim() : '';

      // DeepSeek có thể thay thế nội dung không phải JSON bằng các khoảng trắng U+0020 dù finish_reason === 'stop'.
      if (!rawText) {
        throw new LlmProviderError(
          'deepseek',
          'Phản hồi từ DeepSeek bị rỗng hoặc thiếu choices[0].message.content.',
        );
      }

      const latencyMs = Date.now() - startedAt;

      return {
        rawText,
        provider: 'deepseek',
        model: json.model || model,
        latencyMs,
        usage: json.usage
          ? {
              promptTokens: json.usage.prompt_tokens,
              completionTokens: json.usage.completion_tokens,
              totalTokens: json.usage.total_tokens,
            }
          : undefined,
      };
    } catch (error) {
      if (error instanceof LlmProviderError) {
        throw error;
      }

      const rawMessage = error instanceof Error ? error.message : String(error);
      const sanitized = sanitizeLlmErrorMessage(rawMessage, secretsToMask);
      this.logger.warn(`Lỗi kết nối DeepSeek: ${sanitized}`);
      throw new LlmProviderError(
        'deepseek',
        `Lỗi gọi DeepSeek API: ${sanitized}`,
      );
    }
  }
}
