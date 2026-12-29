import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdaptiveLearningResourceProvider } from './learning-resource.provider';

/**
 * Tạo ConfigService giả lập từ bản đồ key-value phục vụ kiểm thử độc lập cấu hình RAG.
 */
function createMockConfig(
  env: Record<string, string | undefined>,
): ConfigService {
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
 * Bộ kiểm thử đơn vị cho `AdaptiveLearningResourceProvider`:
 * - Fallback sang danh mục kiểm chứng cục bộ khi để trống `SKILL_GAP_RAG_URL`.
 * - Gọi `POST ${SKILL_GAP_RAG_URL}/resources/search` kèm `X-API-Key` và `ngrok-skip-browser-warning` khi cần.
 * - Chuẩn hóa phản hồi (`items`/`resources`, `providerName`/`provider_name`), lọc URL không hợp lệ.
 * - Lọc ẩn `SKILL_GAP_RAG_URL` và `SKILL_GAP_RAG_API_KEY` khi kết nối RAG gặp lỗi.
 */
describe('AdaptiveLearningResourceProvider', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  // Kiểm tra fallback danh mục cục bộ theo canonicalCode và tiền tố featureKey khi chưa cấu hình RAG URL.
  it('tra cứu danh mục kiểm chứng cục bộ khi SKILL_GAP_RAG_URL để trống', async () => {
    const fetchSpy = jest.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const provider = new AdaptiveLearningResourceProvider(
      createMockConfig({ SKILL_GAP_RAG_URL: '' }),
    );

    // Nhánh 1: Khớp chính xác canonicalCode (FW_NESTJS) trong CANONICAL_RESOURCE_CATALOG.
    const byCanonical = await provider.findResources({
      featureKey: 'skills.frameworks',
      canonicalCode: 'FW_NESTJS',
      label: 'NestJS',
      limit: 3,
    });
    expect(byCanonical).toHaveLength(1);
    expect(byCanonical[0].url).toBe('https://docs.nestjs.com/');

    // Nhánh 2: Không có canonicalCode -> lùi về đối chiếu tiền tố nhóm `languages.` trong FEATURE_PREFIX_CATALOG.
    const byPrefix = await provider.findResources({
      featureKey: 'languages.japanese',
      canonicalCode: null,
      label: 'Tiếng Nhật N2',
      limit: 2,
    });
    expect(byPrefix).toHaveLength(1);
    expect(byPrefix[0].url).toContain('britishcouncil');
    // Xác nhận hoàn toàn không gọi HTTP ra ngoài khi `SKILL_GAP_RAG_URL` rỗng.
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  // Kiểm tra gọi dịch vụ FastAPI qua ngrok tunnel kèm X-API-Key, lọc URL xấu và hỗ trợ snake_case.
  it('gửi POST /resources/search kèm X-API-Key, ngrok-skip-browser-warning và lọc URL không hợp lệ', async () => {
    const fetchMock = jest.fn().mockResolvedValue(
      createFetchResponse(200, {
        resources: [
          {
            title: 'Invalid XSS',
            provider_name: 'Bad',
            url: 'javascript:alert(1)',
            relevance_note: 'Phải bị loại bỏ.',
          },
          {
            title: 'Qdrant Vector Database Documentation',
            provider_name: 'Qdrant',
            url: 'https://qdrant.tech/documentation/',
            relevance_note: 'Tài liệu chuẩn về vector database.',
            level: 'intermediate',
            resource_type: 'docs',
            language: 'en',
            content_summary: 'Vector Search, Payload Filtering & HNSW Indexing',
          },
        ],
      }),
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const provider = new AdaptiveLearningResourceProvider(
      createMockConfig({
        SKILL_GAP_RAG_URL: 'https://hireus-demo.ngrok-free.app/',
        SKILL_GAP_RAG_API_KEY: 'rag-secret-key-123',
        SKILL_GAP_RAG_TIMEOUT_MS: '25000',
      }),
    );

    const result = await provider.findResources({
      featureKey: 'skills.databases',
      canonicalCode: 'DB_QDRANT',
      label: 'Qdrant',
      jdQuote: 'Thiết kế Qdrant vector search và payload filtering',
      targetRole: 'SPEC_AI_ML',
      limit: 3,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe(
      'https://hireus-demo.ngrok-free.app/resources/search',
    );
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      'X-API-Key': 'rag-secret-key-123',
      'ngrok-skip-browser-warning': 'true',
    });
    // Xác minh body POST gửi sang dịch vụ RAG giữ nguyên khóa camelCase gồm `jdQuote` và `targetRole`.
    expect(JSON.parse(String(init.body))).toEqual({
      featureKey: 'skills.databases',
      canonicalCode: 'DB_QDRANT',
      label: 'Qdrant',
      jdQuote: 'Thiết kế Qdrant vector search và payload filtering',
      targetRole: 'SPEC_AI_ML',
      limit: 3,
    });

    // Xác minh provider ánh xạ đầy đủ metadata làm giàu (`level`, `resourceType`, `language`, `contentSummary`)
    // từ snake_case của FastAPI sang camelCase cho `SkillGapService` đưa vào prompt LLM.
    expect(result).toEqual([
      {
        title: 'Qdrant Vector Database Documentation',
        providerName: 'Qdrant',
        url: 'https://qdrant.tech/documentation/',
        relevanceNote: 'Tài liệu chuẩn về vector database.',
        level: 'intermediate',
        resourceType: 'docs',
        language: 'en',
        contentSummary: 'Vector Search, Payload Filtering & HNSW Indexing',
      },
    ]);
  });

  // Kiểm tra lọc ẩn URL bí mật và API key khi fetch tới dịch vụ RAG thất bại hoặc trả mã lỗi HTTP.
  it('lọc ẩn SKILL_GAP_RAG_URL và SKILL_GAP_RAG_API_KEY trong thông báo lỗi khi kết nối thất bại', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const secretUrl = 'https://private-colab-tunnel.trycloudflare.com';
    const secretKey = 'super-secret-rag-key';

    globalThis.fetch = jest
      .fn()
      .mockRejectedValue(
        new Error(
          `connect ECONNREFUSED ${secretUrl}/resources/search with ${secretKey}`,
        ),
      ) as unknown as typeof fetch;

    const provider = new AdaptiveLearningResourceProvider(
      createMockConfig({
        SKILL_GAP_RAG_URL: secretUrl,
        SKILL_GAP_RAG_API_KEY: secretKey,
      }),
    );

    await expect(
      provider.findResources({
        featureKey: 'skills.frameworks',
        canonicalCode: 'FW_NESTJS',
        label: 'NestJS',
      }),
    ).rejects.toThrow(/Không thể kết nối dịch vụ tra cứu tài liệu RAG/);

    try {
      await provider.findResources({
        featureKey: 'skills.frameworks',
        canonicalCode: 'FW_NESTJS',
        label: 'NestJS',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      expect(msg).not.toContain(secretUrl);
      expect(msg).not.toContain(secretKey);
    }

    globalThis.fetch = jest
      .fn()
      .mockResolvedValue(
        createFetchResponse(503, { detail: 'Service Unavailable' }, false),
      ) as unknown as typeof fetch;

    await expect(
      provider.findResources({
        featureKey: 'skills.frameworks',
        canonicalCode: 'FW_NESTJS',
        label: 'NestJS',
      }),
    ).rejects.toThrow('Dịch vụ tra cứu tài liệu RAG trả về mã lỗi HTTP 503.');
  });
});
