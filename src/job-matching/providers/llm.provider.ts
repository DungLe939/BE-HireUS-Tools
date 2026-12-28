import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  LlmGenerateOptions,
  LlmGenerateResult,
  LlmMessage,
} from '../domain/types';
import { DeepSeekProvider } from './deepseek.provider';
import { GeminiProvider } from './gemini.provider';

// Token DI cho tầng LLM dùng chung (có thể thay thế bằng mock trong E2E test).
export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

// Các chế độ định tuyến nhà cung cấp AI hợp lệ qua biến môi trường LLM_PROVIDER.
export type LlmProviderMode = 'gemini' | 'deepseek' | 'auto';

// Hợp đồng tối thiểu mà mọi LLM provider (Gemini, DeepSeek, MultiLlm, Mock) phải đáp ứng.
export interface LlmProvider {
  generateJson(
    messages: LlmMessage[],
    options?: LlmGenerateOptions,
  ): Promise<LlmGenerateResult>;
}

// Ngoại lệ chuẩn hóa khi gọi dịch vụ AI bên ngoài; lưu tên provider và mã HTTP (nếu có).
export class LlmProviderError extends Error {
  readonly provider: string;
  readonly statusCode?: number;

  constructor(provider: string, message: string, statusCode?: number) {
    super(message);
    this.name = 'LlmProviderError';
    this.provider = provider;
    this.statusCode = statusCode;
  }
}

/**
 * Lọc ẩn toàn bộ khóa bí mật (API key, token, thông tin xác thực trong URL và URL tùy chỉnh)
 * trước khi ghi log hoặc trả thông báo lỗi ra ngoài.
 */
export function sanitizeLlmErrorMessage(
  message: string,
  secretsToMask?: string[],
): string {
  let cleaned = message || '';

  // Thay thế các chuỗi bí mật tường minh có độ dài >= 4 ký tự (gồm cả dạng escape `\/` trong JSON, ưu tiên chuỗi dài trước).
  const rawSecrets = (secretsToMask ?? [])
    .map((item) => item.trim())
    .filter((item) => item.length >= 4);
  const expandedSecrets = new Set<string>();
  for (const secret of rawSecrets) {
    expandedSecrets.add(secret);
    if (secret.includes('/')) {
      expandedSecrets.add(secret.replace(/\//g, '\\/'));
    }
  }
  const orderedSecrets = [...expandedSecrets].sort(
    (a, b) => b.length - a.length,
  );

  for (const secret of orderedSecrets) {
    cleaned = cleaned.split(secret).join('***REDACTED***');
  }

  // Che thông tin user:pass@ hoặc token@ nhúng trực tiếp trong URL nếu có.
  cleaned = cleaned.replace(
    /(https?:\/\/)([^:@/\s]+:[^@/\s]+@)/gi,
    '$1***REDACTED***@',
  );
  cleaned = cleaned.replace(/(https?:\/\/)([^@/\s]+@)/gi, '$1***REDACTED***@');

  // Che các tham số query chứa khóa/token nhạy cảm trong URL (ví dụ ?key=..., &access_token=...).
  cleaned = cleaned.replace(
    /([?&](?:key|api_key|apikey|token|access_token|secret|auth)=)[^&\s"']+/gi,
    '$1[REDACTED]',
  );

  // Che các mẫu khóa API phổ biến của OpenAI/DeepSeek, Google Gemini/Vertex và Authorization Bearer (kể cả Base64 +, /, =).
  cleaned = cleaned.replace(/sk-[A-Za-z0-9_\-]{8,}/g, '***REDACTED_KEY***');
  cleaned = cleaned.replace(/AIza[A-Za-z0-9_\-]{8,}/g, '***REDACTED_KEY***');
  cleaned = cleaned.replace(/AQ\.[A-Za-z0-9._\-]{8,}/g, '***REDACTED_KEY***');
  cleaned = cleaned.replace(
    /Bearer\s+[^\s"']+/gi,
    'Bearer ***REDACTED_KEY***',
  );

  return cleaned;
}

/**
 * Bộ định tuyến đa nhà cung cấp AI theo biến môi trường `LLM_PROVIDER`:
 * - `deepseek` (mặc định nếu biến rỗng hoặc chưa đặt): gọi trực tiếp `DeepSeekProvider`.
 * - `gemini`: gọi trực tiếp `GeminiProvider`.
 * - `auto`: ưu tiên `DeepSeekProvider` nếu đã cấu hình; khi gặp lỗi hoặc chưa cấu hình
 *   sẽ tự động fallback sang `GeminiProvider` (xóa `options.model` riêng của DeepSeek
 *   để Gemini dùng `GEMINI_MODEL` mặc định của mình).
 */
@Injectable()
export class MultiLlmProvider implements LlmProvider {
  private readonly logger = new Logger(MultiLlmProvider.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly geminiProvider: GeminiProvider,
    private readonly deepseekProvider: DeepSeekProvider,
  ) {}

  // Đọc và kiểm tra tính hợp lệ của công tắc LLM_PROVIDER.
  getMode(): LlmProviderMode {
    const raw = (this.configService.get<string>('LLM_PROVIDER') ?? '')
      .trim()
      .toLowerCase();

    if (!raw) {
      return 'deepseek';
    }
    if (raw === 'gemini' || raw === 'deepseek' || raw === 'auto') {
      return raw;
    }

    throw new LlmProviderError(
      'multi',
      `Giá trị LLM_PROVIDER '${raw}' không hợp lệ (chỉ chấp nhận gemini, deepseek hoặc auto).`,
    );
  }

  // Điều phối sinh phản hồi JSON từ nhà cung cấp đã chọn hoặc fallback tự động trong chế độ auto.
  async generateJson(
    messages: LlmMessage[],
    options?: LlmGenerateOptions,
  ): Promise<LlmGenerateResult> {
    const mode = this.getMode();

    if (mode === 'gemini') {
      return this.geminiProvider.generateJson(messages, options);
    }

    if (mode === 'deepseek') {
      return this.deepseekProvider.generateJson(messages, options);
    }

    // Chế độ auto: ưu tiên DeepSeek trước; nếu chưa cấu hình hoặc gọi thất bại thì chuyển sang Gemini.
    const deepseekConfigured = this.deepseekProvider.isConfigured();
    const geminiConfigured = this.geminiProvider.isConfigured();
    let deepseekErrorMessage: string | null = null;
    let deepseekStatusCode: number | undefined;

    if (deepseekConfigured) {
      try {
        return await this.deepseekProvider.generateJson(messages, options);
      } catch (error) {
        const rawMessage =
          error instanceof Error ? error.message : String(error);
        deepseekErrorMessage = sanitizeLlmErrorMessage(rawMessage);
        deepseekStatusCode =
          error instanceof LlmProviderError ? error.statusCode : undefined;

        this.logger.warn(
          `DeepSeek thất bại ở chế độ auto (${deepseekErrorMessage}). Đang thử chuyển sang Gemini.`,
        );

        if (!geminiConfigured) {
          throw error instanceof LlmProviderError
            ? error
            : new LlmProviderError('deepseek', deepseekErrorMessage);
        }
      }
    } else if (!geminiConfigured) {
      throw new LlmProviderError(
        'auto',
        'Chế độ LLM_PROVIDER=auto nhưng chưa cấu hình đầy đủ DeepSeek lẫn Gemini.',
      );
    } else {
      this.logger.warn(
        'DeepSeek chưa được cấu hình ở chế độ auto. Đang sử dụng Gemini dự phòng.',
      );
    }

    // Không chuyển tiếp options.model của DeepSeek sang Gemini để tránh gửi sai tên mô hình.
    const fallbackOptions: LlmGenerateOptions = {
      ...options,
      model: undefined,
    };

    try {
      return await this.geminiProvider.generateJson(messages, fallbackOptions);
    } catch (fallbackError) {
      const fallbackRawMessage =
        fallbackError instanceof Error
          ? fallbackError.message
          : String(fallbackError);
      const cleanFallbackMessage = sanitizeLlmErrorMessage(fallbackRawMessage);
      const fallbackStatusCode =
        fallbackError instanceof LlmProviderError
          ? fallbackError.statusCode
          : deepseekStatusCode;

      const combinedMessage = deepseekErrorMessage
        ? `Cả DeepSeek (${deepseekErrorMessage}) và Gemini (${cleanFallbackMessage}) đều thất bại.`
        : `Gemini dự phòng thất bại: ${cleanFallbackMessage}`;

      throw new LlmProviderError('auto', combinedMessage, fallbackStatusCode);
    }
  }
}
