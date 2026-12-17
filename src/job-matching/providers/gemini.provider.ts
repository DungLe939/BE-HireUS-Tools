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

// Giá trị mặc định cho Gemini API khi biến môi trường tương ứng để trống.
const DEFAULT_GEMINI_BASE_URL =
  'https://generativelanguage.googleapis.com/v1beta/models';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_LLM_TIMEOUT_MS = 90_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 8_192;

// Cấu trúc tối thiểu phản hồi của Gemini `:generateContent`.
interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  modelVersion?: string;
}

/**
 * Adapter gọi Google Gemini / Vertex Express REST API (`:generateContent`) phía máy chủ.
 *
 * Quy ước an toàn:
 * - Luôn `.trim()` biến môi trường đọc từ `.env`; không tự ý retry khi gặp 429 hoặc timeout.
 * - Map vai trò `system` sang `systemInstruction`, `assistant` sang `model` và `user` sang `user`.
 * - Ép `temperature: 0` và `responseMimeType: 'application/json'`.
 * - Lọc ẩn `GEMINI_API_KEY` và `GEMINI_BASE_URL` trong mọi thông báo lỗi/log.
 */
@Injectable()
export class GeminiProvider implements LlmProvider {
  private readonly logger = new Logger(GeminiProvider.name);

  constructor(private readonly configService: ConfigService) {}

  // Đọc cấu hình hiện tại từ ConfigService và áp dụng fallback mặc định an toàn.
  private readSettings(): {
    apiKey: string;
    baseUrl: string;
    model: string;
    timeoutMs: number;
  } {
    const apiKey = (
      this.configService.get<string>('GEMINI_API_KEY') ?? ''
    ).trim();
    const rawBaseUrl = (
      this.configService.get<string>('GEMINI_BASE_URL') ?? ''
    ).trim();
    const rawModel = (
      this.configService.get<string>('GEMINI_MODEL') ?? ''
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
      baseUrl: rawBaseUrl || DEFAULT_GEMINI_BASE_URL,
      model: rawModel || DEFAULT_GEMINI_MODEL,
      timeoutMs,
    };
  }

  // Kiểm tra provider đã có đủ API key và URL http(s) hợp lệ để gọi mạng hay chưa.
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

  // Gọi endpoint `:generateContent` của Gemini để sinh chuỗi JSON hợp lệ.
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
        'gemini',
        'Chưa cấu hình GEMINI_API_KEY hoặc GEMINI_BASE_URL hợp lệ.',
      );
    }

    const model = (options?.model ?? '').trim() || settings.model;
    const timeoutMs =
      options?.timeoutMs && options.timeoutMs > 0
        ? options.timeoutMs
        : settings.timeoutMs;
    const maxOutputTokens =
      options?.maxTokens && options.maxTokens > 0
        ? options.maxTokens
        : DEFAULT_MAX_OUTPUT_TOKENS;

    // Tách thông điệp system đưa vào systemInstruction, giữ user/assistant theo thứ tự hội thoại.
    const systemTexts: string[] = [];
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

    for (const msg of messages) {
      if (msg.role === 'system') {
        if (msg.content.trim()) {
          systemTexts.push(msg.content);
        }
        continue;
      }

      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content }],
      });
    }

    if (contents.length === 0) {
      throw new LlmProviderError(
        'gemini',
        'Danh sách thông điệp gửi tới Gemini thiếu nội dung người dùng (user).',
      );
    }

    const endpoint = `${settings.baseUrl.replace(/\/+$/, '')}/${model}:generateContent`;
    const payload: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: 0,
        responseMimeType: 'application/json',
        maxOutputTokens,
      },
    };

    if (systemTexts.length > 0) {
      payload.systemInstruction = {
        parts: [{ text: systemTexts.join('\n\n') }],
      };
    }

    const startedAt = Date.now();

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': settings.apiKey,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        const sanitizedBody = sanitizeLlmErrorMessage(errorBody, secretsToMask);
        const detail = sanitizedBody
          ? ` — ${sanitizedBody.slice(0, 300)}`
          : '';
        throw new LlmProviderError(
          'gemini',
          `Gemini trả về mã lỗi HTTP ${response.status}${detail}`,
          response.status,
        );
      }

      const json = (await response.json()) as GeminiGenerateContentResponse;
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      const rawText = parts
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('')
        .trim();

      if (!rawText) {
        throw new LlmProviderError(
          'gemini',
          'Phản hồi từ Gemini không chứa văn bản đầu ra hợp lệ.',
        );
      }

      const latencyMs = Date.now() - startedAt;
      const usageMeta = json.usageMetadata;

      return {
        rawText,
        provider: 'gemini',
        model: json.modelVersion || model,
        latencyMs,
        usage: usageMeta
          ? {
              promptTokens: usageMeta.promptTokenCount,
              completionTokens: usageMeta.candidatesTokenCount,
              totalTokens: usageMeta.totalTokenCount,
            }
          : undefined,
      };
    } catch (error) {
      if (error instanceof LlmProviderError) {
        throw error;
      }

      const rawMessage = error instanceof Error ? error.message : String(error);
      const sanitized = sanitizeLlmErrorMessage(rawMessage, secretsToMask);
      this.logger.warn(`Lỗi kết nối Gemini: ${sanitized}`);
      throw new LlmProviderError(
        'gemini',
        `Lỗi gọi Gemini API: ${sanitized}`,
      );
    }
  }
}
