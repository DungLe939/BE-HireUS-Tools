// Nhóm import decorator/logger từ NestJS và dịch vụ đọc biến môi trường.
import { Injectable, Logger } from '@nestjs/common'; // Đánh dấu DI provider và ghi cảnh báo khi chuyển sang fallback.
import { ConfigService } from '@nestjs/config'; // Đọc các biến DEEPSEEK_* và DEEPSEEK_FALLBACK_* từ .env.

// Nhóm import kiểu dữ liệu hợp đồng LLM và ngoại lệ dùng chung trong phân hệ Job Matching.
import type {
  LlmGenerateOptions, // Tùy chọn model, maxTokens, timeoutMs cho từng lời gọi AI.
  LlmGenerateResult, // Kết quả chuẩn hóa trả về cho tầng nghiệp vụ.
  LlmMessage, // Cấu trúc tin nhắn system/user/assistant gửi tới API.
} from '../domain/types';
import {
  type LlmProvider, // Hợp đồng provider dùng chung giữa Gemini, DeepSeek và Mock.
  LlmProviderError, // Ngoại lệ chuẩn kèm tên provider và mã HTTP (nếu có).
  sanitizeLlmErrorMessage, // Hàm lọc ẩn khóa API và URL tùy chỉnh khỏi log/error.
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

// Cấu hình một đầu cuối DeepSeek / OpenAI-compatible (dùng chung cho cả nguồn chính lẫn dự phòng).
interface DeepSeekEndpointConfig {
  // Khóa xác thực gửi qua header `Authorization: Bearer ...`.
  apiKey: string;
  // Địa chỉ gốc API (ví dụ ScaleRouter `https://api.scalerouter.net/api/v1/v1` hoặc `https://api.deepseek.com`).
  baseUrl: string;
  // Slug model mặc định của đầu cuối này (ví dụ `deepseek-v4.1-flash` hoặc `deepseek-flash`).
  model: string;
  // Nhãn tiếng Việt phục vụ ghi log/thông báo lỗi phân biệt rõ nguồn chính hay dự phòng.
  label: 'chính' | 'dự phòng';
}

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

// Kiểm tra URL có giao thức http/https và tên miền hợp lệ trước khi dùng để gọi fetch.
function isValidHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

// Thu thập danh sách các chuỗi bí mật cần che ẩn (API key và URL gốc/bỏ dấu `/` cuối của mọi endpoint).
function collectSecretsToMask(
  endpoints: Array<DeepSeekEndpointConfig | null>,
): string[] {
  const secrets: string[] = [];
  for (const endpoint of endpoints) {
    if (!endpoint) {
      continue;
    }
    secrets.push(endpoint.apiKey, endpoint.baseUrl);
    const normalizedBaseUrl = endpoint.baseUrl.replace(/\/+$/, '');
    if (normalizedBaseUrl !== endpoint.baseUrl) {
      secrets.push(normalizedBaseUrl);
    }
  }
  return secrets;
}

/**
 * Adapter gọi DeepSeek REST API (`POST ${baseUrl}/chat/completions`) phía máy chủ,
 * hỗ trợ 2 tầng endpoint:
 * - **Chính (`DEEPSEEK_*`)**: ví dụ gateway ScaleRouter (`deepseek-v4.1-flash`).
 * - **Dự phòng (`DEEPSEEK_FALLBACK_*`)**: ví dụ DeepSeek gốc (`deepseek-flash`) khi nguồn chính
 *   gặp `402`/`429`/lỗi mạng/timeout. Không chuyển tiếp slug model của nguồn chính sang nguồn dự phòng.
 *
 * Quy ước triển khai (theo tài liệu DeepSeek 17/12/2026):
 * - Mặc định `DEEPSEEK_THINKING=disabled` để bóc tách JSON nhanh, giữ hiệu lực `temperature: 0`.
 * - Khi `DEEPSEEK_THINKING=enabled`: gửi `thinking: { type: 'enabled' }` kèm `DEEPSEEK_REASONING_EFFORT` (mặc định `'low'`),
 *   không gửi `temperature` và tự nâng `max_tokens` lên tối thiểu `16384`.
 * - Kiểm tra `choices[0].finish_reason === 'length'` trước khi đọc `content` để phát hiện sớm JSON bị cắt cụt.
 * - Luôn lọc ẩn toàn bộ API key và URL của cả nguồn chính lẫn nguồn dự phòng trong mọi log và ngoại lệ.
 */
@Injectable()
export class DeepSeekProvider implements LlmProvider {
  private readonly logger = new Logger(DeepSeekProvider.name);

  constructor(private readonly configService: ConfigService) {}

  // Đọc cấu hình hai đầu cuối DeepSeek (chính và dự phòng) cùng timeout chung từ biến môi trường.
  private readEndpoints(): {
    primary: DeepSeekEndpointConfig | null;
    fallback: DeepSeekEndpointConfig | null;
    timeoutMs: number;
  } {
    const rawTimeout = (
      this.configService.get<string>('LLM_TIMEOUT_MS') ?? ''
    ).trim();
    const parsedTimeout = Number(rawTimeout);
    const timeoutMs =
      Number.isFinite(parsedTimeout) && parsedTimeout > 0
        ? Math.floor(parsedTimeout)
        : DEFAULT_LLM_TIMEOUT_MS;

    // Đọc cấu hình đầu cuối chính (`DEEPSEEK_*`).
    const primaryKey = (
      this.configService.get<string>('DEEPSEEK_API_KEY') ?? ''
    ).trim();
    const primaryBaseUrl =
      (this.configService.get<string>('DEEPSEEK_BASE_URL') ?? '').trim() ||
      DEFAULT_DEEPSEEK_BASE_URL;
    const primaryModel =
      (this.configService.get<string>('DEEPSEEK_MODEL') ?? '').trim() ||
      DEFAULT_DEEPSEEK_MODEL;

    // Chỉ coi nguồn chính hợp lệ khi có đủ khóa API và URL http/https.
    const primary: DeepSeekEndpointConfig | null =
      primaryKey && isValidHttpUrl(primaryBaseUrl)
        ? {
            apiKey: primaryKey,
            baseUrl: primaryBaseUrl,
            model: primaryModel,
            label: 'chính',
          }
        : null;

    // Đọc cấu hình đầu cuối dự phòng (`DEEPSEEK_FALLBACK_*`).
    const fallbackKey = (
      this.configService.get<string>('DEEPSEEK_FALLBACK_API_KEY') ?? ''
    ).trim();
    const fallbackBaseUrl =
      (
        this.configService.get<string>('DEEPSEEK_FALLBACK_BASE_URL') ?? ''
      ).trim() || DEFAULT_DEEPSEEK_BASE_URL;
    const fallbackModel =
      (this.configService.get<string>('DEEPSEEK_FALLBACK_MODEL') ?? '').trim() ||
      DEFAULT_DEEPSEEK_MODEL;

    // Tương tự, chỉ kích hoạt nguồn dự phòng khi có cả khóa lẫn URL hợp lệ.
    const fallback: DeepSeekEndpointConfig | null =
      fallbackKey && isValidHttpUrl(fallbackBaseUrl)
        ? {
            apiKey: fallbackKey,
            baseUrl: fallbackBaseUrl,
            model: fallbackModel,
            label: 'dự phòng',
          }
        : null;

    return { primary, fallback, timeoutMs };
  }

  // Trả `true` nếu ít nhất một trong hai đầu cuối (chính hoặc dự phòng) đã cấu hình hợp lệ.
  isConfigured(): boolean {
    const { primary, fallback } = this.readEndpoints();
    return Boolean(primary || fallback);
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

  // Gửi một request `POST ${endpoint.baseUrl}/chat/completions`, kiểm chứng phản hồi và chuẩn hóa đầu ra.
  private async invokeEndpoint(params: {
    endpoint: DeepSeekEndpointConfig; // Đầu cuối cần gọi (chính hoặc dự phòng).
    model: string; // Tên model đúng với đầu cuối đang gọi.
    messages: LlmMessage[]; // Hội thoại system/user gửi tới AI.
    isThinkingEnabled: boolean; // True khi bật chế độ suy luận chuỗi.
    reasoningEffort?: DeepSeekReasoningEffort; // Mức độ suy luận khi thinking bật.
    effectiveMaxTokens: number; // Hạn mức token đầu ra đã tính toán.
    timeoutMs: number; // Thời gian chờ tối đa (ms) trước khi AbortSignal hủy request.
    secretsToMask: string[]; // Toàn bộ API key và URL của cả 2 đầu cuối cần che ẩn trong lỗi/log.
  }): Promise<LlmGenerateResult> {
    const {
      endpoint,
      model,
      messages,
      isThinkingEnabled,
      reasoningEffort,
      effectiveMaxTokens,
      timeoutMs,
      secretsToMask,
    } = params;

    // Khi bật Thinking Mode: bỏ `temperature` (API bỏ qua) và gắn `reasoning_effort` (mặc định `'low'`).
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

    const targetUrl = `${endpoint.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const startedAt = Date.now();

    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${endpoint.apiKey}`,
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
      this.logger.warn(
        `Lỗi kết nối DeepSeek (${endpoint.label}): ${sanitized}`,
      );
      throw new LlmProviderError(
        'deepseek',
        `Lỗi gọi DeepSeek API: ${sanitized}`,
      );
    }
  }

  // Gọi `/chat/completions` của DeepSeek ở chế độ JSON object; tự động chuyển sang nguồn dự phòng nếu nguồn chính lỗi.
  async generateJson(
    messages: LlmMessage[],
    options?: LlmGenerateOptions,
  ): Promise<LlmGenerateResult> {
    const { primary, fallback, timeoutMs } = this.readEndpoints();
    const secretsToMask = collectSecretsToMask([primary, fallback]);

    // Kiểm tra có ít nhất 1 đầu cuối hợp lệ trước khi xử lý tiếp.
    if (!primary && !fallback) {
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

    const effectiveTimeoutMs =
      options?.timeoutMs && options.timeoutMs > 0
        ? options.timeoutMs
        : timeoutMs;
    const requestedMaxTokens =
      options?.maxTokens && options.maxTokens > 0
        ? options.maxTokens
        : DEFAULT_MAX_TOKENS;

    // Kiểm tra Thinking Mode trước khi gửi bất kỳ request HTTP nào để tránh tốn lượt gọi với cấu hình sai.
    const { thinking, reasoningEffort } = this.readThinkingConfig();
    const isThinkingEnabled = thinking === 'enabled';
    const effectiveMaxTokens = isThinkingEnabled
      ? Math.max(requestedMaxTokens, MIN_THINKING_MAX_TOKENS)
      : requestedMaxTokens;

    // Nếu không có nguồn chính (chỉ cấu hình `DEEPSEEK_FALLBACK_*`), gọi thẳng nguồn dự phòng.
    if (!primary && fallback) {
      const fallbackModel = (options?.model ?? '').trim() || fallback.model;
      return this.invokeEndpoint({
        endpoint: fallback,
        model: fallbackModel,
        messages,
        isThinkingEnabled,
        reasoningEffort,
        effectiveMaxTokens,
        timeoutMs: effectiveTimeoutMs,
        secretsToMask,
      });
    }

    // Đến đây chắc chắn `primary` khác null.
    const activePrimary = primary as DeepSeekEndpointConfig;
    const primaryModel = (options?.model ?? '').trim() || activePrimary.model;

    try {
      return await this.invokeEndpoint({
        endpoint: activePrimary,
        model: primaryModel,
        messages,
        isThinkingEnabled,
        reasoningEffort,
        effectiveMaxTokens,
        timeoutMs: effectiveTimeoutMs,
        secretsToMask,
      });
    } catch (primaryError) {
      // Nếu không cấu hình nguồn dự phòng, giữ nguyên hành vi cũ là ném lại lỗi nguồn chính.
      if (!fallback) {
        throw primaryError;
      }

      const rawPrimaryMsg =
        primaryError instanceof Error
          ? primaryError.message
          : String(primaryError);
      const cleanPrimaryMsg = sanitizeLlmErrorMessage(
        rawPrimaryMsg,
        secretsToMask,
      );
      const primaryStatusCode =
        primaryError instanceof LlmProviderError
          ? primaryError.statusCode
          : undefined;

      this.logger.warn(
        `DeepSeek chính thất bại (${cleanPrimaryMsg}). Đang tự động chuyển sang đầu cuối DeepSeek dự phòng.`,
      );

      // Quan trọng: KHÔNG truyền `options.model` hay slug của nguồn chính (ví dụ `deepseek-v4.1-flash`)
      // sang đầu cuối dự phòng vì mỗi gateway/API dùng slug riêng (ví dụ `deepseek-flash`).
      try {
        return await this.invokeEndpoint({
          endpoint: fallback,
          model: fallback.model,
          messages,
          isThinkingEnabled,
          reasoningEffort,
          effectiveMaxTokens,
          timeoutMs: effectiveTimeoutMs,
          secretsToMask,
        });
      } catch (fallbackError) {
        const rawFallbackMsg =
          fallbackError instanceof Error
            ? fallbackError.message
            : String(fallbackError);
        const cleanFallbackMsg = sanitizeLlmErrorMessage(
          rawFallbackMsg,
          secretsToMask,
        );
        const fallbackStatusCode =
          fallbackError instanceof LlmProviderError
            ? fallbackError.statusCode
            : primaryStatusCode;

        // Gộp lỗi đã lọc sạch bí mật của cả hai đầu cuối để tiện chẩn đoán (hoặc để MultiLlmProvider ghi nhận trước khi gọi Gemini).
        throw new LlmProviderError(
          'deepseek',
          `Cả DeepSeek chính (${cleanPrimaryMsg}) và dự phòng (${cleanFallbackMsg}) đều thất bại.`,
          fallbackStatusCode,
        );
      }
    }
  }
}
