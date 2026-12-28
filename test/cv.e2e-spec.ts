import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AuthService } from '../src/auth/auth.service';
import type { AuthenticatedUser } from '../src/auth/auth.types';
import { SupabaseAuthGuard } from '../src/auth/supabase-auth.guard';
import { configureHttp } from '../src/common/configure-http';
import { CvController, CvTemplateController } from '../src/cv/cv.controller';
import {
  CV_REPOSITORY,
  type CvRepository,
} from '../src/cv/cv.repository';
import { CvService } from '../src/cv/cv.service';
import {
  CvRevisionConflictError,
  CvTemplateInvalidError,
  type CvDocumentV1,
  type CvRecordResponse,
  type CvTemplateSummary,
  type SaveCvInput,
} from '../src/cv/cv.types';

// Tạo Empty CV hợp lệ theo quy tắc BR-CV-04 / FR-CV-04.
function createEmptyDocument(): CvDocumentV1 {
  return {
    personalInfo: {
      fullName: '',
      headline: '',
      email: '',
      phone: '',
      location: '',
    },
    summary: '',
    education: [],
    experience: [],
    projects: [],
    skills: [],
    links: [],
    achievements: [],
  };
}

// Tạo CV mẫu tiếng Việt đầy đủ để kiểm tra JSONB round-trip qua HTTP boundary.
function createSampleDocument(): CvDocumentV1 {
  return {
    personalInfo: {
      fullName: 'Nguyễn Minh An',
      headline: 'Frontend Intern',
      email: 'minhan@example.test',
      phone: '0900 111 222',
      location: 'TP. Hồ Chí Minh',
    },
    summary: 'Ứng tuyển thực tập Frontend với React và TypeScript.',
    education: [
      {
        id: 'edu-1',
        school: 'ĐH Khoa học Tự nhiên',
        program: 'Kỹ thuật Phần mềm',
        period: '2022 - 2026',
        details: 'GPA 3.6/4.0',
      },
    ],
    experience: [
      {
        id: 'exp-1',
        organization: 'CLB Dev',
        role: 'Cộng tác viên',
        period: '2024',
        description: 'Phát triển giao diện web.',
      },
    ],
    projects: [
      {
        id: 'proj-1',
        name: 'Website đặt sân cầu lông',
        technologies: 'React, TypeScript',
        description: 'Thiết kế biểu mẫu đặt sân và hiển thị phản hồi lỗi rõ ràng.',
      },
    ],
    skills: [
      { id: 'skill-1', name: 'TypeScript' },
      { id: 'skill-2', name: 'Next.js' },
    ],
    links: [{ id: 'link-1', label: 'GitHub', url: 'https://github.com/example/app' }],
    achievements: [{ id: 'ach-1', title: 'Giải Nhì', description: 'Cuộc thi Hackathon' }],
  };
}

describe('CV Builder API (e2e mock)', () => {
  let app: INestApplication<App>;
  let store: Map<string, CvRecordResponse & { userId: string }>;
  let templates: CvTemplateSummary[];
  let tick: number;
  let cvRepository: CvRepository;
  let authService: { verifyAccessToken: jest.Mock };

  // Tạo Nest HTTP app cô lập với mock AuthService và in-memory store mô phỏng RLS + RPC revision.
  beforeEach(async () => {
    tick = 1;
    store = new Map();
    templates = [
      {
        code: 'modern-clean',
        name: 'Modern Professional',
        isAtsFriendly: null,
        isActive: true,
      },
      {
        code: 'engineering-project-focused',
        name: 'Engineering & Projects',
        isAtsFriendly: null,
        isActive: true,
      },
      {
        code: 'harvard-classic',
        name: 'Classic Professional',
        isAtsFriendly: null,
        isActive: true,
      },
      {
        code: 'legacy-retired',
        name: 'Mẫu cũ đã ngừng chọn mới',
        isAtsFriendly: null,
        isActive: false,
      },
    ];

    cvRepository = {
      async listTemplates(_accessToken: string, activeOnly: boolean) {
        return activeOnly
          ? templates.filter((item) => item.isActive)
          : templates;
      },
      async listOwnedCvs(userId: string) {
        return Array.from(store.values())
          .filter((item) => item.userId === userId)
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(({ userId: _owner, ...record }) => record);
      },
      async findOwnedCvById(userId: string, _accessToken: string, cvId: string) {
        const found = store.get(cvId);
        if (!found || found.userId !== userId) {
          return null;
        }
        const { userId: _owner, ...record } = found;
        return record;
      },
      async createOwnedCv(userId: string, _accessToken: string, input: SaveCvInput) {
        const tpl = templates.find((item) => item.code === input.selectedTemplate);
        if (!tpl || !tpl.isActive) {
          throw new CvTemplateInvalidError();
        }
        // Bảo toàn độ chính xác microsecond khi tạo revision mới trong bộ nhớ giả lập.
        const now = `2026-12-14T00:00:00.${String(tick++).padStart(6, '0')}+00:00`;
        const record: CvRecordResponse = {
          id: randomUUID(),
          title: input.title,
          selectedTemplate: input.selectedTemplate,
          schemaVersion: input.schemaVersion,
          document: JSON.parse(JSON.stringify(input.document)) as CvDocumentV1,
          createdAt: now,
          updatedAt: now,
        };
        store.set(record.id, { ...record, userId });
        return record;
      },
      async updateOwnedCv(
        userId: string,
        _accessToken: string,
        cvId: string,
        expectedUpdatedAt: string,
        input: SaveCvInput,
      ) {
        const existing = store.get(cvId);
        if (!existing || existing.userId !== userId) {
          return null;
        }
        if (existing.updatedAt !== expectedUpdatedAt) {
          throw new CvRevisionConflictError();
        }
        if (input.selectedTemplate !== existing.selectedTemplate) {
          const tpl = templates.find((item) => item.code === input.selectedTemplate);
          if (!tpl || !tpl.isActive) {
            throw new CvTemplateInvalidError();
          }
        }
        const nextUpdatedAt = `2026-12-14T00:00:00.${String(tick++).padStart(6, '0')}+00:00`;
        const updated: CvRecordResponse = {
          id: existing.id,
          title: input.title,
          selectedTemplate: input.selectedTemplate,
          schemaVersion: input.schemaVersion,
          document: JSON.parse(JSON.stringify(input.document)) as CvDocumentV1,
          createdAt: existing.createdAt,
          updatedAt: nextUpdatedAt,
        };
        store.set(cvId, { ...updated, userId });
        return updated;
      },
      async deleteOwnedCv(userId: string, _accessToken: string, cvId: string) {
        const existing = store.get(cvId);
        if (!existing || existing.userId !== userId) {
          return false;
        }
        store.delete(cvId);
        return true;
      },
    };

    authService = {
      verifyAccessToken: jest.fn(async (accessToken: string): Promise<AuthenticatedUser> => {
        if (accessToken === 'invalid-token') {
          throw new UnauthorizedException({
            code: 'UNAUTHENTICATED',
            message: 'Access token không hợp lệ hoặc đã hết hạn.',
          });
        }
        const id = accessToken === 'token-user-b' ? 'user-b' : 'user-a';
        return { id, email: `${id}@example.test`, accessToken };
      }),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [CvController, CvTemplateController],
      providers: [
        CvService,
        SupabaseAuthGuard,
        { provide: AuthService, useValue: authService },
        { provide: CV_REPOSITORY, useValue: cvRepository },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureHttp(app);
    await app.init();
  });

  // Đóng HTTP server sau mỗi test case để giải phóng cổng và listener.
  afterEach(async () => {
    await app.close();
  });

  // Mọi route CV và Template đều bắt buộc access token hợp lệ.
  it('trả 401 UNAUTHENTICATED khi thiếu hoặc sai token', async () => {
    await request(app.getHttpServer()).get('/api/v1/cv-templates').expect(401);
    await request(app.getHttpServer()).get('/api/v1/cvs').expect(401);
    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer invalid-token')
      .send({
        title: 'CV',
        selectedTemplate: 'modern-clean',
        document: createEmptyDocument(),
      })
      .expect(401);
  });

  // Catalog trả cả mẫu inactive mặc định, lọc khi ?activeOnly=true và từ chối query không hợp lệ.
  it('trả danh sách cv-templates và lọc activeOnly đúng chuẩn', async () => {
    const allRes = await request(app.getHttpServer())
      .get('/api/v1/cv-templates')
      .set('Authorization', 'Bearer token-user-a')
      .expect(200);
    expect(allRes.body.items).toHaveLength(4);

    const activeRes = await request(app.getHttpServer())
      .get('/api/v1/cv-templates?activeOnly=true')
      .set('Authorization', 'Bearer token-user-a')
      .expect(200);
    expect(activeRes.body.items).toHaveLength(3);

    await request(app.getHttpServer())
      .get('/api/v1/cv-templates?activeOnly=yes')
      .set('Authorization', 'Bearer token-user-a')
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION_ERROR'));
  });

  // Tạo Empty CV và Sample CV thành công; round-trip giữ nguyên toàn bộ 8 section, tiếng Việt và thứ tự.
  it('tạo mới, đọc lại và giữ nguyên Empty CV lẫn Sample CV qua round-trip', async () => {
    const emptyRes = await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV trống',
        selectedTemplate: 'modern-clean',
        document: createEmptyDocument(),
      })
      .expect(201);

    expect(emptyRes.body.schemaVersion).toBe(1);
    expect(emptyRes.body.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    const sampleDoc = createSampleDocument();
    const sampleRes = await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'Nguyễn Minh An — Frontend',
        selectedTemplate: 'engineering-project-focused',
        schemaVersion: 1,
        document: sampleDoc,
      })
      .expect(201);

    const fetched = await request(app.getHttpServer())
      .get(`/api/v1/cvs/${sampleRes.body.id}`)
      .set('Authorization', 'Bearer token-user-a')
      .expect(200);

    expect(fetched.body.document).toEqual(sampleDoc);
    expect(fetched.body.selectedTemplate).toBe('engineering-project-focused');

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .expect(200);
    expect(listRes.body.items.map((item: CvRecordResponse) => item.id)).toEqual([
      sampleRes.body.id,
      emptyRes.body.id,
    ]);
  });

  // Từ chối DTO lạ (forbidNonWhitelisted), version tương lai, title rỗng, UUID sai và template inactive khi tạo mới.
  it('từ chối dữ liệu không hợp lệ và template inactive hoặc không tồn tại', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV',
        selectedTemplate: 'modern-clean',
        userId: 'user-b',
        document: createEmptyDocument(),
      })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION_ERROR'));

    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV',
        selectedTemplate: 'modern-clean',
        schemaVersion: 2,
        document: createEmptyDocument(),
      })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION_ERROR'));

    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: '   ',
        selectedTemplate: 'modern-clean',
        document: createEmptyDocument(),
      })
      .expect(400);

    // Từ chối item ID chỉ gồm khoảng trắng để đồng bộ với ràng buộc SQL và contract.
    const whitespaceIdDoc = createEmptyDocument();
    whitespaceIdDoc.skills = [{ id: '   ', name: 'TypeScript' }];
    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV ID khoảng trắng',
        selectedTemplate: 'modern-clean',
        document: whitespaceIdDoc,
      })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION_ERROR'));

    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV',
        selectedTemplate: 'legacy-retired',
        document: createEmptyDocument(),
      })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('CV_TEMPLATE_INVALID'));

    await request(app.getHttpServer())
      .get('/api/v1/cvs/cv-not-uuid')
      .set('Authorization', 'Bearer token-user-a')
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION_ERROR'));

    // Kiểm tra biên Unicode ngoài BMP cho item ID: đúng 128 emoji PASS (201), 129 emoji FAIL (400).
    const validEmojiIdDoc = createEmptyDocument();
    validEmojiIdDoc.skills = [{ id: '🚀'.repeat(128), name: 'Unicode 128' }];
    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV Emoji 128',
        selectedTemplate: 'modern-clean',
        document: validEmojiIdDoc,
      })
      .expect(201);

    const invalidEmojiIdDoc = createEmptyDocument();
    invalidEmojiIdDoc.skills = [{ id: '🚀'.repeat(129), name: 'Unicode 129' }];
    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV Emoji 129',
        selectedTemplate: 'modern-clean',
        document: invalidEmojiIdDoc,
      })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION_ERROR'));

    // Kiểm tra biên kích thước 200.000 bytes (201) vs 200.001 bytes (400).
    const buildSizedDoc = (targetBytes: number) => {
      const sized = createEmptyDocument();
      sized.projects = Array.from({ length: 50 }, (_, index) => ({
        id: `size-${index}`,
        name: `Project ${index}`,
        technologies: 'TypeScript, PostgreSQL',
        description: 'x'.repeat(3850),
      }));
      const baseBytes = Buffer.byteLength(JSON.stringify(sized), 'utf8');
      sized.summary = 's'.repeat(targetBytes - baseBytes);
      return sized;
    };

    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV Đúng 200000 bytes',
        selectedTemplate: 'modern-clean',
        document: buildSizedDoc(200_000),
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV Vượt 200001 bytes',
        selectedTemplate: 'modern-clean',
        document: buildSizedDoc(200_001),
      })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION_ERROR'));

    // Kiểm tra biên 200.000 vs 200.001 UTF-8 bytes với Unicode tiếng Việt có dấu (JS .length nhỏ hơn UTF-8 byte length).
    const buildVietnameseSizedDoc = (targetBytes: number) => {
      const sized = createEmptyDocument();
      sized.personalInfo.fullName = 'Nguyễn Minh Khôi';
      sized.personalInfo.location = 'TP. Hồ Chí Minh, Việt Nam';
      sized.projects = Array.from({ length: 50 }, (_, index) => ({
        id: `vn-size-${index}`,
        name: `Dự án Việt Nam ${index}`,
        technologies: 'TypeScript, NestJS, PostgreSQL',
        description:
          'Phát triển hệ thống tuyển dụng Việt Nam với NestJS và PostgreSQL. '.repeat(
            46,
          ),
      }));
      const baseBytes = Buffer.byteLength(JSON.stringify(sized), 'utf8');
      const remaining = targetBytes - baseBytes;
      sized.summary =
        'ệ'.repeat(Math.floor(remaining / 3)) + 'a'.repeat(remaining % 3);
      return sized;
    };

    const vnDoc200k = buildVietnameseSizedDoc(200_000);
    const vnDoc200001 = buildVietnameseSizedDoc(200_001);
    expect(JSON.stringify(vnDoc200k).length).toBeLessThan(200_000);
    expect(Buffer.byteLength(JSON.stringify(vnDoc200k), 'utf8')).toBe(200_000);
    expect(JSON.stringify(vnDoc200001).length).toBeLessThan(200_000);
    expect(Buffer.byteLength(JSON.stringify(vnDoc200001), 'utf8')).toBe(200_001);

    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV Tiếng Việt Đúng 200000 bytes',
        selectedTemplate: 'modern-clean',
        document: vnDoc200k,
      })
      .expect(201);

    await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV Tiếng Việt Vượt 200001 bytes',
        selectedTemplate: 'modern-clean',
        document: vnDoc200001,
      })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe('VALIDATION_ERROR'));
  });

  // Kiểm tra cách ly ownership giữa User A và User B, revision conflict 409 khi sửa đồng thời và xóa 204.
  it('bảo vệ ownership chéo tài khoản, chống ghi đè 409 và hỗ trợ xóa CV', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-a')
      .send({
        title: 'CV của User A',
        selectedTemplate: 'modern-clean',
        document: createSampleDocument(),
      })
      .expect(201);

    const cvId = createRes.body.id as string;
    const firstUpdatedAt = createRes.body.updatedAt as string;

    // User B không được liệt kê, đọc, sửa hoặc xóa CV của User A.
    const listB = await request(app.getHttpServer())
      .get('/api/v1/cvs')
      .set('Authorization', 'Bearer token-user-b')
      .expect(200);
    expect(listB.body.items).toEqual([]);

    await request(app.getHttpServer())
      .get(`/api/v1/cvs/${cvId}`)
      .set('Authorization', 'Bearer token-user-b')
      .expect(404)
      .expect(({ body }) => expect(body.code).toBe('CV_NOT_FOUND'));

    await request(app.getHttpServer())
      .patch(`/api/v1/cvs/${cvId}`)
      .set('Authorization', 'Bearer token-user-b')
      .send({
        expectedUpdatedAt: firstUpdatedAt,
        title: 'Đổi trái phép',
        selectedTemplate: 'modern-clean',
        document: createEmptyDocument(),
      })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/v1/cvs/${cvId}`)
      .set('Authorization', 'Bearer token-user-b')
      .expect(404);

    // Tab 1 của User A lưu thành công và nhận updatedAt mới.
    const updatedDoc = createSampleDocument();
    updatedDoc.summary = 'Đã cập nhật tóm tắt.';
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/cvs/${cvId}`)
      .set('Authorization', 'Bearer token-user-a')
      .send({
        expectedUpdatedAt: firstUpdatedAt,
        title: 'CV của User A (v2)',
        selectedTemplate: 'harvard-classic',
        document: updatedDoc,
      })
      .expect(200);
    expect(patchRes.body.updatedAt).not.toBe(firstUpdatedAt);
    expect(patchRes.body.selectedTemplate).toBe('harvard-classic');

    // Tab 2 vẫn giữ firstUpdatedAt cũ (chỉ khác đúng mức microsecond) phải bị từ chối với 409 CV_REVISION_CONFLICT.
    await request(app.getHttpServer())
      .patch(`/api/v1/cvs/${cvId}`)
      .set('Authorization', 'Bearer token-user-a')
      .send({
        expectedUpdatedAt: firstUpdatedAt,
        title: 'Ghi đè cũ',
        selectedTemplate: 'modern-clean',
        document: createEmptyDocument(),
      })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe('CV_REVISION_CONFLICT'));

    // Kiểm tra dữ liệu của Tab 1 không bị Tab 2 ghi đè sau phản hồi 409.
    const verifyAfterConflict = await request(app.getHttpServer())
      .get(`/api/v1/cvs/${cvId}`)
      .set('Authorization', 'Bearer token-user-a')
      .expect(200);
    expect(verifyAfterConflict.body.title).toBe('CV của User A (v2)');
    expect(verifyAfterConflict.body.document.summary).toBe(
      'Đã cập nhật tóm tắt.',
    );

    // Xóa hợp lệ bởi chủ sở hữu trả 204, sau đó đọc lại trả 404.
    await request(app.getHttpServer())
      .delete(`/api/v1/cvs/${cvId}`)
      .set('Authorization', 'Bearer token-user-a')
      .expect(204);

    await request(app.getHttpServer())
      .get(`/api/v1/cvs/${cvId}`)
      .set('Authorization', 'Bearer token-user-a')
      .expect(404);
  });
});
