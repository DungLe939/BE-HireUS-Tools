import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { SupabaseAuthGuard } from '../src/auth/supabase-auth.guard';
import { configureHttp } from '../src/common/configure-http';
import { SEEKERBOT_CONFIG } from '../src/seekerbot/seekerbot.constants';
import { SeekerBotModule } from '../src/seekerbot/seekerbot.module';
import { SeekerBotProviderClient } from '../src/seekerbot/seekerbot-provider.client';
import { SeekerBotProviderError } from '../src/seekerbot/seekerbot.types';

const TEST_CONFIGURATION = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: 'server-only-test-key',
  model: 'deepseek-flash',
  timeoutMs: 30000,
};

const VALID_REQUEST = {
  mode: 'guidance',
  targetType: 'project',
  target: {
    section: 'project',
    itemId: 'project-id-1',
    field: 'description',
  },
  prompt: 'Viết lại mô tả dự án chuyên nghiệp, không bịa thành tích.',
  context: {
    name: 'Website đặt sân cầu lông',
    technologies: 'React, TypeScript',
    description: 'Đồ án môn học có giao diện đặt sân.',
  },
};

// Kiểm tra HTTP boundary, DTO, Auth routing và lỗi provider với provider mock.
describe('SeekerBotController (e2e)', () => {
  let app: INestApplication<App>;
  let providerClient: { createSuggestion: jest.Mock };
  const originalEnvironment = {
    NODE_ENV: process.env.NODE_ENV,
    SUPABASE_URL: process.env.SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
    SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED:
      process.env.SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED,
  };

  // Tạo app với biến giả để test không cần đọc .env hoặc kết nối provider/database.
  beforeEach(async () => {
    process.env.NODE_ENV = 'development';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'publishable-test-placeholder';
    process.env.SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED = 'true';
    providerClient = {
      createSuggestion: jest.fn().mockResolvedValue({
        message: 'Mô tả đã được rút gọn dựa trên dữ kiện hiện có.',
        suggestions: [
          {
            target: VALID_REQUEST.target,
            replacementText: 'Đồ án môn học xây dựng giao diện đặt sân.',
          },
        ],
      }),
    };

    const moduleFixture = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        SeekerBotModule,
      ],
    })
      .overrideProvider(SEEKERBOT_CONFIG)
      .useValue(TEST_CONFIGURATION)
      .overrideProvider(SeekerBotProviderClient)
      .useValue(providerClient)
      .overrideProvider(SupabaseAuthGuard)
      .useValue({
        canActivate: jest.fn((context) => {
          const requestContext = context.switchToHttp().getRequest();
          if (requestContext.headers.authorization === 'Bearer valid-test-token') {
            requestContext.currentUser = {
              id: 'test-user',
              email: 'test@example.test',
              accessToken: 'valid-test-token',
            };
            return true;
          }
          throw new UnauthorizedException({
            code: 'UNAUTHENTICATED',
            message: 'Access token không hợp lệ hoặc đã hết hạn.',
          });
        }),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    configureHttp(app);
    await app.init();
  });

  // Đóng app và khôi phục environment để các suite khác không dùng cấu hình giả.
  afterEach(async () => {
    await app.close();
    for (const [name, value] of Object.entries(originalEnvironment)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  // Dev bypass chỉ giúp chạy local; response tách lời giải thích và nội dung thay thế.
  it('trả contract có message và suggestions khi development bypass được bật', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .send(VALID_REQUEST)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          message: 'Mô tả đã được rút gọn dựa trên dữ kiện hiện có.',
          suggestions: [
            {
              target: VALID_REQUEST.target,
              replacementText: 'Đồ án môn học xây dựng giao diện đặt sân.',
            },
          ],
        });
        expect(response.body.suggestions[0].id).toEqual(expect.any(String));
      });
  });

  // Regression: contract cho summary dùng itemId null, khác với ID của section dạng danh sách.
  it('chấp nhận target summary với itemId null từ payload Frontend', async () => {
    providerClient.createSuggestion.mockResolvedValueOnce({
      message: 'Phần giới thiệu có thể được rút gọn dựa trên dữ kiện hiện có.',
      suggestions: [],
    });

    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .send({
        ...VALID_REQUEST,
        targetType: 'summary',
        target: { section: 'summary', itemId: null, field: 'summary' },
        context: { summary: 'Tóm tắt CV giả phục vụ kiểm thử.' },
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toEqual({
          message: 'Phần giới thiệu có thể được rút gọn dựa trên dữ kiện hiện có.',
          suggestions: [],
        });
      });
    expect(providerClient.createSuggestion).toHaveBeenCalledTimes(1);
  });

  // Tư vấn tổng thể dùng endpoint riêng, không cần target giả và không trả replacement.
  it('trả message tổng thể với suggestions rỗng', async () => {
    providerClient.createSuggestion.mockResolvedValueOnce({
      message: 'CV có cấu trúc rõ; nên làm nổi bật kết quả cụ thể ở phần dự án.',
      suggestions: [],
    });

    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/advice')
      .send({
        prompt: 'Nhận xét chung về CV của tôi.',
        context: { cvOverview: 'Tóm tắt, học vấn và dự án giả phục vụ kiểm thử.' },
      })
      .expect(200)
      .expect((response) => {
        expect(response.body).toEqual({
          message: 'CV có cấu trúc rõ; nên làm nổi bật kết quả cụ thể ở phần dự án.',
          suggestions: [],
        });
      });
    expect(providerClient.createSuggestion).toHaveBeenCalledTimes(1);
  });

  // Contract tư vấn chung không nhận target dù target đó là field hợp lệ của operation khác.
  it('từ chối target field trong request tư vấn tổng thể', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/advice')
      .send({
        prompt: 'Nhận xét chung về CV.',
        target: VALID_REQUEST.target,
        context: { cvOverview: 'CV giả phục vụ kiểm thử.' },
      })
      .expect(400);
    expect(providerClient.createSuggestion).not.toHaveBeenCalled();
  });

  // Backend từ chối mọi replacement từ operation tổng thể thay vì gắn nó vào một field bất kỳ.
  it('từ chối provider trả suggestion cho tư vấn tổng thể', async () => {
    providerClient.createSuggestion.mockResolvedValueOnce({
      message: 'Có nhận xét.',
      suggestions: [{
        target: VALID_REQUEST.target,
        replacementText: 'Nội dung thay thế không được chấp nhận.',
      }],
    });

    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/advice')
      .send({
        prompt: 'Nhận xét chung về CV.',
        context: { cvOverview: 'CV giả.' },
      })
      .expect(502)
      .expect((response) => {
        expect(response.body.code).toBe('SEEKERBOT_PROVIDER_INVALID_RESPONSE');
      });
  });

  // Header token có mặt luôn phải được xác minh thay vì đi qua dev bypass.
  it('từ chối token sai bằng HTTP 401 dù dev bypass đang bật', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .set('Authorization', 'Bearer invalid-test-token')
      .send(VALID_REQUEST)
      .expect(401);
  });

  // Bearer token hợp lệ tiếp tục đi qua Supabase Auth guard thay vì dùng dev bypass.
  it('chấp nhận request có Bearer token đã xác minh', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .set('Authorization', 'Bearer valid-test-token')
      .send(VALID_REQUEST)
      .expect(200);
  });

  // Whitelist toàn ứng dụng từ chối thuộc tính lạ và không gửi tới provider.
  it('trả HTTP 400 với field ngoài contract', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .send({ ...VALID_REQUEST, apiKey: 'client-key' })
      .expect(400);
    expect(providerClient.createSuggestion).not.toHaveBeenCalled();
  });

  // Lỗi nested DTO chỉ tiết lộ đường dẫn field và constraint, không phản hồi lại giá trị gửi lên.
  it('trả validation detail an toàn cho target.itemId có sai kiểu dữ liệu', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .send({
        ...VALID_REQUEST,
        target: { ...VALID_REQUEST.target, itemId: 42 },
      })
      .expect(400)
      .expect((response) => {
        expect(response.body.code).toBe('VALIDATION_ERROR');
        expect(response.body.details).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              field: 'target.itemId',
              constraints: expect.arrayContaining(['isString']),
            }),
          ]),
        );
        expect(JSON.stringify(response.body)).not.toContain('42');
      });
    expect(providerClient.createSuggestion).not.toHaveBeenCalled();
  });

  // Service kiểm tra key bên trong context theo loại mục để không chuyển PII ngoài ý muốn.
  it('trả HTTP 400 nếu context có email ngoài whitelist', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .send({
        ...VALID_REQUEST,
        context: { ...VALID_REQUEST.context, email: 'person@example.test' },
      })
      .expect(400);
    expect(providerClient.createSuggestion).not.toHaveBeenCalled();
  });

  // Target lệch section hoặc chỉ định path lạ bị chặn trước khi gọi provider.
  it.each([
    { ...VALID_REQUEST.target, itemId: null },
    { ...VALID_REQUEST.target, field: 'personalInfo.email' },
    { ...VALID_REQUEST.target, section: 'experience' },
  ])('trả HTTP 400 cho target không khớp schema CvDocument', async (target) => {
    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .send({ ...VALID_REQUEST, target })
      .expect(400);
    expect(providerClient.createSuggestion).not.toHaveBeenCalled();
  });

  // Rate limit trả lỗi chuẩn và request vượt giới hạn không gọi AI thêm.
  it('giới hạn năm request trong một phút theo IP', async () => {
    for (let index = 0; index < 5; index += 1) {
      await request(app.getHttpServer())
        .post('/api/v1/seekerbot/suggestions')
        .send(VALID_REQUEST)
        .expect(200);
    }

    await request(app.getHttpServer())
      .post('/api/v1/seekerbot/suggestions')
      .send(VALID_REQUEST)
      .expect(429)
      .expect((response) => {
        expect(response.body.code).toBe('SEEKERBOT_RATE_LIMITED');
      });
    expect(providerClient.createSuggestion).toHaveBeenCalledTimes(5);
  });

  // Trả mã lỗi ổn định cho lỗi provider mà không lộ body hoặc thông tin cấu hình.
  it.each([
    ['authentication', 502, 'SEEKERBOT_PROVIDER_AUTH_FAILED'],
    ['access-denied', 502, 'SEEKERBOT_PROVIDER_ACCESS_DENIED'],
    ['insufficient-balance', 503, 'SEEKERBOT_PROVIDER_INSUFFICIENT_BALANCE'],
    ['invalid-request', 502, 'SEEKERBOT_PROVIDER_INVALID_REQUEST'],
    ['rate-limit', 503, 'SEEKERBOT_PROVIDER_RATE_LIMITED'],
    ['invalid-response', 502, 'SEEKERBOT_PROVIDER_INVALID_RESPONSE'],
    ['timeout', 504, 'SEEKERBOT_PROVIDER_TIMEOUT'],
    ['provider', 502, 'SEEKERBOT_PROVIDER_UNAVAILABLE'],
  ] as const)(
    'ánh xạ lỗi provider %s sang HTTP %s và mã %s',
    async (failure, status, code) => {
      providerClient.createSuggestion.mockRejectedValue(
        new SeekerBotProviderError(failure),
      );

      await request(app.getHttpServer())
        .post('/api/v1/seekerbot/suggestions')
        .send(VALID_REQUEST)
        .expect(status)
        .expect((response) => {
          expect(response.body.code).toBe(code);
          expect(JSON.stringify(response.body)).not.toContain('server-only-test-key');
        });
    },
  );
});
