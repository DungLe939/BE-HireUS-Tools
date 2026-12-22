import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { LlmMessage } from '../domain/types';
import { DeepSeekProvider } from './deepseek.provider';
import { GeminiProvider } from './gemini.provider';
import {
  LlmProviderError,
  MultiLlmProvider,
  sanitizeLlmErrorMessage,
} from './llm.provider';

/**
 * Tạo ConfigService giả lập từ bản đồ key-value để kiểm thử độc lập từng cấu hình môi trường.
 */
function createMockConfig(env: Record<string, string | undefined>): ConfigService {
  return {
    get: jest.fn((key: string) => env[key]),
  } as unknown as ConfigService;
}

/**
 * Tạo đối tượng Response giả lập cho `globalThis.fetch`.
 */
function createFetchResponse(
  status: number,
  body: unknown,
  ok = status >= 200 && status < 300,
): Response {
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok,
    status,
    json: jest.fn(async () =>
      typeof body === 'string' ? JSON.parse(body) : body,
    ),
    text: jest.fn(async () => textBody),
  } as unknown as Response;
}

/**
 * Bộ kiểm thử đơn vị cho tầng đa nhà cung cấp AI (`llm.provider.ts`, `gemini.provider.ts`, `deepseek.provider.ts`).
 *
 * Mục tiêu:
 * - Xác minh `DeepSeekProvider` gọi đúng `POST ${DEEPSEEK_BASE_URL}/chat/completions` kèm
 *   `Authorization: Bearer ...` và `response_format: { type: 'json_object' }`.
 * - Xác minh lọc ẩn API key và URL tùy chỉnh khỏi mọi thông báo lỗi/log (`sanitizeLlmErrorMessage`).
 * - Xác minh `MultiLlmProvider` định tuyến đúng `LLM_PROVIDER=deepseek|gemini|auto` (mặc định `deepseek`) và tự động fallback
 *   từ DeepSeek sang Gemini ở chế độ `auto` (xóa `options.model` của DeepSeek để Gemini dùng `GEMINI_MODEL`).
 */
describe('Tầng Multi-Provider LLM (Gemini / DeepSeek / Auto Fallback)', () => {
  const originalFetch = globalThis.fetch;
  const sampleMessages: LlmMessage[] = [
    { role: 'system', content: 'Chỉ trả về JSON hợp lệ.' },
    { role: 'user', content: 'Phân tích yêu cầu TypeScript.' },
  ];

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  describe('DeepSeekProvider', () => {
    // Kiểm tra chuẩn request gửi tới DeepSeek Chat Completions ở chế độ non-thinking mặc định và bóc tách phản hồi JSON.
    it('gọi POST ${DEEPSEEK_BASE_URL}/chat/completions với thinking disabled, temperature=0 và response_format json_object', async () => {
      const fetchMock = jest.fn().mockResolvedValue(
        createFetchResponse(200, {
          model: 'deepseek-v4-pro',
          choices: [
            { finish_reason: 'stop', message: { content: '{"facts":[]}' } },
          ],
          usage: {
            prompt_tokens: 120,
            completion_tokens: 35,
            total_tokens: 155,
          },
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: '  sk-test-deepseek-secret-123456  ',
          DEEPSEEK_BASE_URL: 'https://api.deepseek.example/v1/',
          DEEPSEEK_MODEL: 'deepseek-v4-pro',
          LLM_TIMEOUT_MS: '15000',
        }),
      );

      const res = await provider.generateJson(sampleMessages, { maxTokens: 2048 });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(calledUrl).toBe('https://api.deepseek.example/v1/chat/completions');
      expect(init.method).toBe('POST');
      expect(init.headers).toEqual({
        'Content-Type': 'application/json',
        Authorization: 'Bearer sk-test-deepseek-secret-123456',
      });

      const parsedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(parsedBody).toEqual({
        model: 'deepseek-v4-pro',
        messages: sampleMessages,
        thinking: { type: 'disabled' },
        temperature: 0,
        max_tokens: 2048,
        response_format: { type: 'json_object' },
      });
      expect(parsedBody).not.toHaveProperty('reasoning_effort');

      expect(res.provider).toBe('deepseek');
      expect(res.model).toBe('deepseek-v4-pro');
      expect(res.rawText).toBe('{"facts":[]}');
      expect(res.usage).toEqual({
        promptTokens: 120,
        completionTokens: 35,
        totalTokens: 155,
      });
    });

    // Kiểm tra giá trị mặc định: model deepseek-flash, thinking disabled, temperature=0 và max_tokens=8192.
    it('dùng mặc định model deepseek-flash và tắt thinking (max_tokens 8192) khi chỉ cấu hình DEEPSEEK_API_KEY', async () => {
      const fetchMock = jest.fn().mockResolvedValue(
        createFetchResponse(200, {
          model: 'deepseek-flash',
          choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: 'sk-deepseek-default-model-123456',
        }),
      );

      const res = await provider.generateJson(sampleMessages);
      expect(res.model).toBe('deepseek-flash');

      const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(calledUrl).toBe('https://api.deepseek.com/chat/completions');
      const parsedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(parsedBody).toEqual({
        model: 'deepseek-flash',
        messages: sampleMessages,
        thinking: { type: 'disabled' },
        temperature: 0,
        max_tokens: 8192,
        response_format: { type: 'json_object' },
      });
      expect(parsedBody).not.toHaveProperty('reasoning_effort');
    });

    // Kiểm tra khi bật DEEPSEEK_THINKING=enabled: gửi thinking enabled, mặc định reasoning_effort='low',
    // không gửi temperature và tự nâng max_tokens tối thiểu lên 16384.
    it('bật Thinking Mode gửi reasoning_effort mặc định low, bỏ temperature và nâng max_tokens >= 16384', async () => {
      const fetchMock = jest.fn().mockResolvedValue(
        createFetchResponse(200, {
          model: 'deepseek-flash',
          choices: [
            {
              finish_reason: 'stop',
              message: {
                reasoning_content: 'Đang phân tích kỹ năng...',
                content: '{"ok":true}',
              },
            },
          ],
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: 'sk-deepseek-thinking-low-123456',
          DEEPSEEK_THINKING: 'enabled',
        }),
      );

      await provider.generateJson(sampleMessages, { maxTokens: 4096 });

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const parsedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(parsedBody).toEqual({
        model: 'deepseek-flash',
        messages: sampleMessages,
        thinking: { type: 'enabled' },
        reasoning_effort: 'low',
        max_tokens: 16384,
        response_format: { type: 'json_object' },
      });
      expect(parsedBody).not.toHaveProperty('temperature');
    });

    // Kiểm tra tôn trọng DEEPSEEK_REASONING_EFFORT và giữ nguyên max_tokens khi truyền > 16384.
    it('giữ nguyên max_tokens > 16384 và dùng đúng DEEPSEEK_REASONING_EFFORT=high khi bật thinking', async () => {
      const fetchMock = jest.fn().mockResolvedValue(
        createFetchResponse(200, {
          model: 'deepseek-flash',
          choices: [{ finish_reason: 'stop', message: { content: '{"ok":true}' } }],
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: 'sk-deepseek-thinking-high-123456',
          DEEPSEEK_THINKING: 'enabled',
          DEEPSEEK_REASONING_EFFORT: 'high',
        }),
      );

      await provider.generateJson(sampleMessages, { maxTokens: 32768 });

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      const parsedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(parsedBody.thinking).toEqual({ type: 'enabled' });
      expect(parsedBody.reasoning_effort).toBe('high');
      expect(parsedBody.max_tokens).toBe(32768);
      expect(parsedBody).not.toHaveProperty('temperature');
    });

    // Kiểm tra chặn cấu hình sai cho DEEPSEEK_THINKING hoặc DEEPSEEK_REASONING_EFFORT trước khi gọi HTTP.
    it('ném LlmProviderError và không gọi fetch khi DEEPSEEK_THINKING hoặc DEEPSEEK_REASONING_EFFORT không hợp lệ', async () => {
      const fetchMock = jest.fn();
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const badThinking = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: 'sk-deepseek-bad-thinking-123456',
          DEEPSEEK_THINKING: 'auto',
        }),
      );
      await expect(badThinking.generateJson(sampleMessages)).rejects.toThrow(
        LlmProviderError,
      );

      const badEffort = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: 'sk-deepseek-bad-effort-123456',
          DEEPSEEK_THINKING: 'enabled',
          DEEPSEEK_REASONING_EFFORT: 'turbo',
        }),
      );
      await expect(badEffort.generateJson(sampleMessages)).rejects.toThrow(
        LlmProviderError,
      );

      expect(fetchMock).not.toHaveBeenCalled();
    });

    // Kiểm tra phát hiện sớm phản hồi bị cắt cụt do chạm giới hạn max_tokens (finish_reason === 'length').
    it('ném LlmProviderError báo cắt cụt max_tokens khi choices[0].finish_reason === length', async () => {
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(
          createFetchResponse(200, {
            choices: [
              { finish_reason: 'length', message: { content: '{"facts":[' } },
            ],
          }),
        )
        .mockResolvedValueOnce(
          createFetchResponse(200, {
            choices: [{ finish_reason: 'length', message: { content: '' } }],
          }),
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({ DEEPSEEK_API_KEY: 'sk-deepseek-length-test-1234' }),
      );

      await expect(provider.generateJson(sampleMessages)).rejects.toThrow(
        /cắt cụt.*max_tokens/,
      );
      await expect(provider.generateJson(sampleMessages)).rejects.toThrow(
        /cắt cụt.*max_tokens/,
      );
    });

    // Kiểm tra che giấu tuyệt đối API key và custom URL khi HTTP lỗi hoặc đứt kết nối mạng.
    it('lọc ẩn DEEPSEEK_API_KEY và DEEPSEEK_BASE_URL trong lỗi HTTP và log mạng', async () => {
      const secretKey = 'sk-deepseek-ultra-secret-999999';
      const customUrl = 'https://proxy.noi-bo.example/deepseek';
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      // Tình huống 1: HTTP 401 phản hồi lộ secret key và URL trong body.
      globalThis.fetch = jest.fn().mockResolvedValue(
        createFetchResponse(
          401,
          `Invalid token Bearer ${secretKey} at ${customUrl}/chat/completions`,
          false,
        ),
      ) as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: secretKey,
          DEEPSEEK_BASE_URL: customUrl,
        }),
      );

      let thrownHttp: unknown;
      try {
        await provider.generateJson(sampleMessages);
      } catch (err) {
        thrownHttp = err;
      }
      expect(thrownHttp).toBeInstanceOf(LlmProviderError);
      expect((thrownHttp as LlmProviderError).statusCode).toBe(401);
      expect((thrownHttp as LlmProviderError).message).not.toContain(secretKey);
      expect((thrownHttp as LlmProviderError).message).not.toContain(customUrl);
      expect((thrownHttp as LlmProviderError).message).toContain('***REDACTED***');

      // Tình huống 2: Ngoại lệ fetch mang theo khóa bí mật và URL.
      globalThis.fetch = jest
        .fn()
        .mockRejectedValue(
          new Error(`connect ECONNREFUSED ${customUrl} using ${secretKey}`),
        ) as unknown as typeof fetch;

      let thrownNet: unknown;
      try {
        await provider.generateJson(sampleMessages);
      } catch (err) {
        thrownNet = err;
      }
      expect(thrownNet).toBeInstanceOf(LlmProviderError);
      expect((thrownNet as LlmProviderError).message).not.toContain(secretKey);
      expect((thrownNet as LlmProviderError).message).not.toContain(customUrl);
      expect(warnSpy).toHaveBeenCalled();
      const loggedWarn = String(warnSpy.mock.calls[0][0]);
      expect(loggedWarn).not.toContain(secretKey);
      expect(loggedWarn).not.toContain(customUrl);
    });

    // Kiểm tra từ chối khi DeepSeek trả về choices[0].message.content rỗng hoặc thiếu cấu hình key.
    it('ném LlmProviderError khi phản hồi DeepSeek rỗng hoặc chưa cấu hình API key', async () => {
      const unconfigured = new DeepSeekProvider(createMockConfig({}));
      await expect(unconfigured.generateJson(sampleMessages)).rejects.toThrow(
        LlmProviderError,
      );

      globalThis.fetch = jest.fn().mockResolvedValue(
        createFetchResponse(200, {
          choices: [{ finish_reason: 'stop', message: { content: '   ' } }],
        }),
      ) as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({ DEEPSEEK_API_KEY: 'sk-deepseek-empty-test-1234' }),
      );
      await expect(provider.generateJson(sampleMessages)).rejects.toThrow(
        /rỗng hoặc thiếu choices/,
      );
    });

    // Kiểm tra chuẩn hóa dấu `/` cuối của DEEPSEEK_BASE_URL khi che giấu URL trong lỗi HTTP.
    it('lọc ẩn DEEPSEEK_BASE_URL kể cả khi cấu hình có nhiều dấu / ở cuối nhưng lỗi trả về URL không có / cuối', async () => {
      const configuredUrl = 'https://proxy.internal/v1///';
      const normalizedUrl = 'https://proxy.internal/v1';

      globalThis.fetch = jest.fn().mockResolvedValue(
        createFetchResponse(
          502,
          `Upstream error at ${normalizedUrl}/chat/completions`,
          false,
        ),
      ) as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: 'sk-deepseek-trailing-slash-1234',
          DEEPSEEK_BASE_URL: configuredUrl,
        }),
      );

      let thrown: unknown;
      try {
        await provider.generateJson(sampleMessages);
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(LlmProviderError);
      expect((thrown as LlmProviderError).message).not.toContain(normalizedUrl);
      expect((thrown as LlmProviderError).message).toContain('***REDACTED***');
    });

    // Kiểm tra fallback tầng DeepSeek: ScaleRouter (nguồn chính) trả 429 -> tự chuyển sang DeepSeek gốc
    // với model của fallback (`deepseek-flash`), không gửi nhầm slug `deepseek-v4.1-flash` sang api.deepseek.com.
    it('tự động fallback từ nguồn chính (ScaleRouter) sang DEEPSEEK_FALLBACK_* và đổi đúng model dự phòng', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const primaryKey = 'sk-sr-primary-secret-111111';
      const fallbackKey = 'sk-deepseek-fallback-secret-222222';
      const fetchMock = jest
        .fn()
        .mockResolvedValueOnce(
          createFetchResponse(429, 'Rate limit exceeded', false),
        )
        .mockResolvedValueOnce(
          createFetchResponse(200, {
            model: 'deepseek-flash',
            choices: [
              {
                finish_reason: 'stop',
                message: { content: '{"via":"deepseek-fallback"}' },
              },
            ],
          }),
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: primaryKey,
          DEEPSEEK_BASE_URL: 'https://api.scalerouter.net/api/v1/v1',
          DEEPSEEK_MODEL: 'deepseek-v4.1-flash',
          DEEPSEEK_FALLBACK_API_KEY: fallbackKey,
          DEEPSEEK_FALLBACK_BASE_URL: 'https://api.deepseek.com',
          DEEPSEEK_FALLBACK_MODEL: 'deepseek-flash',
        }),
      );

      const res = await provider.generateJson(sampleMessages);
      expect(res.provider).toBe('deepseek');
      expect(res.model).toBe('deepseek-flash');
      expect(res.rawText).toBe('{"via":"deepseek-fallback"}');
      expect(fetchMock).toHaveBeenCalledTimes(2);

      // Lần 1 gọi ScaleRouter với slug `deepseek-v4.1-flash`.
      const [firstUrl, firstInit] = fetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(firstUrl).toBe(
        'https://api.scalerouter.net/api/v1/v1/chat/completions',
      );
      expect(JSON.parse(String(firstInit.body)).model).toBe(
        'deepseek-v4.1-flash',
      );

      // Lần 2 gọi DeepSeek gốc với key dự phòng và đúng model `deepseek-flash`.
      const [secondUrl, secondInit] = fetchMock.mock.calls[1] as [
        string,
        RequestInit,
      ];
      expect(secondUrl).toBe('https://api.deepseek.com/chat/completions');
      expect(secondInit.headers).toEqual({
        'Content-Type': 'application/json',
        Authorization: `Bearer ${fallbackKey}`,
      });
      expect(JSON.parse(String(secondInit.body)).model).toBe('deepseek-flash');
    });

    // Kiểm tra khi cả primary lẫn fallback đều lỗi -> che ẩn cả 2 khóa & 2 URL, và MultiLlmProvider tiếp tục sang Gemini.
    it('lọc ẩn cả hai khóa/URL khi cả nguồn chính lẫn dự phòng DeepSeek đều lỗi và cho phép auto chuyển sang Gemini', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();
      const primaryKey = 'sk-sr-leak-primary-111111';
      const fallbackKey = 'sk-leak-fallback-222222';
      const primaryUrl = 'https://primary.proxy.example/api/v1/v1';
      const fallbackUrl = 'https://fallback.deepseek.example/v1';

      const autoConfig = createMockConfig({
        LLM_PROVIDER: 'auto',
        DEEPSEEK_API_KEY: primaryKey,
        DEEPSEEK_BASE_URL: primaryUrl,
        DEEPSEEK_MODEL: 'deepseek-v4.1-flash',
        DEEPSEEK_FALLBACK_API_KEY: fallbackKey,
        DEEPSEEK_FALLBACK_BASE_URL: fallbackUrl,
        DEEPSEEK_FALLBACK_MODEL: 'deepseek-flash',
        GEMINI_API_KEY: 'AIzaTestGeminiTier3Key123',
        GEMINI_MODEL: 'gemini-2.5-flash',
      });

      // Ca A: kiểm tra trực tiếp DeepSeekProvider che sạch cả 2 secret và cả 2 URL.
      globalThis.fetch = jest
        .fn()
        .mockResolvedValueOnce(
          createFetchResponse(402, `Fail ${primaryKey} at ${primaryUrl}`, false),
        )
        .mockResolvedValueOnce(
          createFetchResponse(
            401,
            `Fail ${fallbackKey} at ${fallbackUrl}`,
            false,
          ),
        ) as unknown as typeof fetch;

      const dsProvider = new DeepSeekProvider(autoConfig);
      let thrownDs: unknown;
      try {
        await dsProvider.generateJson(sampleMessages);
      } catch (err) {
        thrownDs = err;
      }
      expect(thrownDs).toBeInstanceOf(LlmProviderError);
      const msg = (thrownDs as LlmProviderError).message;
      expect(msg).not.toContain(primaryKey);
      expect(msg).not.toContain(fallbackKey);
      expect(msg).not.toContain(primaryUrl);
      expect(msg).not.toContain(fallbackUrl);

      // Ca B: qua MultiLlmProvider (`auto`), khi cả 2 đầu cuối DeepSeek lỗi -> tiếp tục fallback sang Gemini.
      const fetchTier3 = jest
        .fn()
        .mockResolvedValueOnce(createFetchResponse(429, 'Quota 1', false))
        .mockResolvedValueOnce(createFetchResponse(503, 'Down 2', false))
        .mockResolvedValueOnce(
          createFetchResponse(200, {
            candidates: [
              { content: { parts: [{ text: '{"via":"gemini-tier3"}' }] } },
            ],
          }),
        );
      globalThis.fetch = fetchTier3 as unknown as typeof fetch;

      const multi = new MultiLlmProvider(
        autoConfig,
        new GeminiProvider(autoConfig),
        new DeepSeekProvider(autoConfig),
      );
      const res = await multi.generateJson(sampleMessages);
      expect(res.provider).toBe('gemini');
      expect(res.rawText).toBe('{"via":"gemini-tier3"}');
      expect(fetchTier3).toHaveBeenCalledTimes(3);
    });

    // Kiểm tra khi DEEPSEEK_API_KEY để trống nhưng đã cấu hình DEEPSEEK_FALLBACK_API_KEY -> gọi thẳng dự phòng.
    it('coi là đã cấu hình và gọi thẳng DEEPSEEK_FALLBACK_* khi DEEPSEEK_API_KEY rỗng', async () => {
      const fetchMock = jest.fn().mockResolvedValue(
        createFetchResponse(200, {
          model: 'deepseek-flash',
          choices: [
            { finish_reason: 'stop', message: { content: '{"direct":"fb"}' } },
          ],
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const provider = new DeepSeekProvider(
        createMockConfig({
          DEEPSEEK_API_KEY: '',
          DEEPSEEK_FALLBACK_API_KEY: 'sk-deepseek-only-fallback-123456',
          DEEPSEEK_FALLBACK_BASE_URL: 'https://api.deepseek.com',
          DEEPSEEK_FALLBACK_MODEL: 'deepseek-flash',
        }),
      );

      expect(provider.isConfigured()).toBe(true);
      const res = await provider.generateJson(sampleMessages);
      expect(res.provider).toBe('deepseek');
      expect(res.rawText).toBe('{"direct":"fb"}');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('sanitizeLlmErrorMessage', () => {
    // Kiểm tra làm sạch các dạng khóa API phổ biến (sk-, AIza, AQ., Bearer, user:pass@url).
    it('ẩn các mẫu khóa sk-, AIza, AQ., Bearer và thông tin xác thực trong URL', () => {
      const raw =
        'Lỗi tại https://user:pass@api.example.com với key sk-abcdefgh123456, AIzaSyTestKey12345, AQ.AbcDefGh1234 và Bearer tokensecret123';
      const cleaned = sanitizeLlmErrorMessage(raw);

      expect(cleaned).not.toContain('user:pass@');
      expect(cleaned).not.toContain('sk-abcdefgh123456');
      expect(cleaned).not.toContain('AIzaSyTestKey12345');
      expect(cleaned).not.toContain('AQ.AbcDefGh1234');
      expect(cleaned).not.toContain('tokensecret123');
    });

    // Kiểm tra che Bearer Base64 (+/=/), tham số query nhạy cảm (?key=..., &access_token=...) và secret có dấu \/ escape trong JSON.
    it('ẩn Bearer Base64, query param nhạy cảm và chuỗi bí mật escape slash trong JSON', () => {
      const proxyUrl = 'https://proxy.noi-bo.example/v1';
      const escapedProxyUrl = proxyUrl.replace(/\//g, '\\/');
      const raw = `{"err":"Bearer AbCd+Ef/123== at ${escapedProxyUrl}/chat?key=gemSecret123&access_token=tok999"}`;
      const cleaned = sanitizeLlmErrorMessage(raw, [proxyUrl]);

      expect(cleaned).not.toContain('AbCd+Ef/123==');
      expect(cleaned).not.toContain('gemSecret123');
      expect(cleaned).not.toContain('tok999');
      expect(cleaned).not.toContain(escapedProxyUrl);
      expect(cleaned).toContain('?key=[REDACTED]');
      expect(cleaned).toContain('&access_token=[REDACTED]');
    });
  });

  describe('MultiLlmProvider (deepseek | gemini | auto)', () => {
    // Kiểm tra định tuyến trực tiếp theo giá trị công tắc LLM_PROVIDER (mặc định dùng DeepSeek khi rỗng).
    it('chọn đúng provider theo LLM_PROVIDER=deepseek hoặc gemini (và mặc định deepseek khi rỗng)', async () => {
      const fetchMock = jest.fn().mockImplementation(async (url: string) => {
        if (url.includes(':generateContent')) {
          return createFetchResponse(200, {
            candidates: [{ content: { parts: [{ text: '{"via":"gemini"}' }] } }],
          });
        }
        return createFetchResponse(200, {
          choices: [{ message: { content: '{"via":"deepseek"}' } }],
        });
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      // Mặc định (rỗng) -> gọi DeepSeek.
      const defaultMulti = new MultiLlmProvider(
        createMockConfig({
          LLM_PROVIDER: '',
          GEMINI_API_KEY: 'AIzaTestGeminiKey12345',
          DEEPSEEK_API_KEY: 'sk-deepseek-key-123456',
        }),
        new GeminiProvider(
          createMockConfig({ GEMINI_API_KEY: 'AIzaTestGeminiKey12345' }),
        ),
        new DeepSeekProvider(
          createMockConfig({ DEEPSEEK_API_KEY: 'sk-deepseek-key-123456' }),
        ),
      );
      const defaultRes = await defaultMulti.generateJson(sampleMessages);
      expect(defaultRes.provider).toBe('deepseek');
      expect(defaultRes.rawText).toBe('{"via":"deepseek"}');

      // Chế độ gemini -> gọi thẳng Gemini.
      const gemConfig = createMockConfig({
        LLM_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'AIzaTestGeminiKey12345',
        DEEPSEEK_API_KEY: 'sk-deepseek-key-123456',
      });
      const gemMulti = new MultiLlmProvider(
        gemConfig,
        new GeminiProvider(gemConfig),
        new DeepSeekProvider(gemConfig),
      );
      const gemRes = await gemMulti.generateJson(sampleMessages);
      expect(gemRes.provider).toBe('gemini');
      expect(gemRes.rawText).toBe('{"via":"gemini"}');

      // Chế độ deepseek -> gọi thẳng DeepSeek.
      const dsConfig = createMockConfig({
        LLM_PROVIDER: 'deepseek',
        GEMINI_API_KEY: 'AIzaTestGeminiKey12345',
        DEEPSEEK_API_KEY: 'sk-deepseek-key-123456',
      });
      const dsMulti = new MultiLlmProvider(
        dsConfig,
        new GeminiProvider(dsConfig),
        new DeepSeekProvider(dsConfig),
      );
      const dsRes = await dsMulti.generateJson(sampleMessages);
      expect(dsRes.provider).toBe('deepseek');
      expect(dsRes.rawText).toBe('{"via":"deepseek"}');
    });

    // Kiểm tra giá trị LLM_PROVIDER không hợp lệ bị chặn ngay lập tức.
    it('ném LlmProviderError nếu LLM_PROVIDER có giá trị không hợp lệ', async () => {
      const badConfig = createMockConfig({ LLM_PROVIDER: 'anthropic' });
      const multi = new MultiLlmProvider(
        badConfig,
        new GeminiProvider(badConfig),
        new DeepSeekProvider(badConfig),
      );

      await expect(multi.generateJson(sampleMessages)).rejects.toThrow(
        LlmProviderError,
      );
    });

    // Kiểm tra chế độ auto khi DeepSeek thành công -> chỉ gọi đúng 1 lần DeepSeek, không gọi Gemini.
    it('ưu tiên gọi DeepSeek trước ở chế độ auto và không gọi Gemini nếu DeepSeek thành công', async () => {
      const fetchMock = jest.fn().mockResolvedValue(
        createFetchResponse(200, {
          model: 'deepseek-flash',
          choices: [
            { finish_reason: 'stop', message: { content: '{"primary":"deepseek"}' } },
          ],
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const autoConfig = createMockConfig({
        LLM_PROVIDER: 'auto',
        DEEPSEEK_API_KEY: 'sk-deepseek-key-123456',
        GEMINI_API_KEY: 'AIzaTestGeminiKey12345',
      });

      const multi = new MultiLlmProvider(
        autoConfig,
        new GeminiProvider(autoConfig),
        new DeepSeekProvider(autoConfig),
      );
      const res = await multi.generateJson(sampleMessages);

      expect(res.provider).toBe('deepseek');
      expect(res.rawText).toBe('{"primary":"deepseek"}');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(calledUrl).toBe('https://api.deepseek.com/chat/completions');
    });

    // Kiểm tra chế độ auto: DeepSeek lỗi (429/500) -> tự chuyển sang Gemini với model = undefined để dùng GEMINI_MODEL.
    it('tự động fallback từ DeepSeek sang Gemini ở chế độ auto và không truyền nhầm model DeepSeek sang Gemini', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      const autoConfig = createMockConfig({
        LLM_PROVIDER: 'auto',
        GEMINI_API_KEY: 'AIzaTestGeminiKey12345',
        GEMINI_MODEL: 'gemini-2.5-flash',
        DEEPSEEK_API_KEY: 'sk-deepseek-key-123456',
        DEEPSEEK_MODEL: 'deepseek-flash',
      });

      const fetchMock = jest.fn().mockImplementation(async (url: string) => {
        if (url.includes('/chat/completions')) {
          return createFetchResponse(429, 'Quota exceeded', false);
        }
        return createFetchResponse(200, {
          candidates: [
            { content: { parts: [{ text: '{"fallback":"gemini"}' }] } },
          ],
        });
      });
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const multi = new MultiLlmProvider(
        autoConfig,
        new GeminiProvider(autoConfig),
        new DeepSeekProvider(autoConfig),
      );

      // Truyền options.model của DeepSeek; khi fallback sang Gemini phải xóa để dùng GEMINI_MODEL ('gemini-2.5-flash').
      const res = await multi.generateJson(sampleMessages, {
        model: 'deepseek-v4-pro',
        maxTokens: 1024,
      });

      expect(res.provider).toBe('gemini');
      expect(res.rawText).toBe('{"fallback":"gemini"}');
      expect(fetchMock).toHaveBeenCalledTimes(2);

      const [deepseekUrl, deepseekInit] = fetchMock.mock.calls[0] as [
        string,
        RequestInit,
      ];
      expect(deepseekUrl).toBe('https://api.deepseek.com/chat/completions');
      const deepseekBody = JSON.parse(String(deepseekInit.body)) as Record<
        string,
        unknown
      >;
      expect(deepseekBody.model).toBe('deepseek-v4-pro');

      const [geminiUrl, geminiInit] = fetchMock.mock.calls[1] as [
        string,
        RequestInit,
      ];
      expect(geminiUrl).toContain('/gemini-2.5-flash:generateContent');
      const geminiBody = JSON.parse(String(geminiInit.body)) as {
        generationConfig?: { maxOutputTokens?: number };
      };
      expect(geminiBody.generationConfig?.maxOutputTokens).toBe(1024);
    });

    // Kiểm tra chế độ auto khi cả DeepSeek lẫn Gemini đều lỗi -> ném LlmProviderError đã làm sạch bí mật.
    it('ném LlmProviderError tổng hợp đã lọc bí mật khi cả hai provider đều thất bại ở chế độ auto', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      const gemKey = 'AIzaFailGeminiKey9999';
      const dsKey = 'sk-fail-deepseek-888888';
      const autoConfig = createMockConfig({
        LLM_PROVIDER: 'auto',
        GEMINI_API_KEY: gemKey,
        DEEPSEEK_API_KEY: dsKey,
      });

      globalThis.fetch = jest.fn().mockResolvedValue(
        createFetchResponse(500, `Server error ${gemKey} ${dsKey}`, false),
      ) as unknown as typeof fetch;

      const multi = new MultiLlmProvider(
        autoConfig,
        new GeminiProvider(autoConfig),
        new DeepSeekProvider(autoConfig),
      );

      let thrown: unknown;
      try {
        await multi.generateJson(sampleMessages);
      } catch (err) {
        thrown = err;
      }

      expect(thrown).toBeInstanceOf(LlmProviderError);
      expect((thrown as LlmProviderError).provider).toBe('auto');
      expect((thrown as LlmProviderError).message).not.toContain(gemKey);
      expect((thrown as LlmProviderError).message).not.toContain(dsKey);
    });

    // Kiểm tra chế độ auto khi DeepSeek chưa được cấu hình -> tự động dùng Gemini dự phòng.
    it('dùng Gemini dự phòng ở chế độ auto khi chưa cấu hình DeepSeek', async () => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation();

      const autoConfig = createMockConfig({
        LLM_PROVIDER: 'auto',
        GEMINI_API_KEY: 'AIzaTestGeminiOnly12345',
        GEMINI_MODEL: 'gemini-2.5-flash',
        DEEPSEEK_API_KEY: '',
      });

      const fetchMock = jest.fn().mockResolvedValue(
        createFetchResponse(200, {
          candidates: [
            { content: { parts: [{ text: '{"via":"gemini-fallback"}' }] } },
          ],
        }),
      );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const multi = new MultiLlmProvider(
        autoConfig,
        new GeminiProvider(autoConfig),
        new DeepSeekProvider(autoConfig),
      );
      const res = await multi.generateJson(sampleMessages, {
        model: 'deepseek-flash',
      });

      expect(res.provider).toBe('gemini');
      expect(res.rawText).toBe('{"via":"gemini-fallback"}');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
