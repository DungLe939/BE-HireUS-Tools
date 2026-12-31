import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import type { AuthenticatedUser } from '../src/auth/current-user.decorator';
import {
  SupabaseAuthGuard,
  type SupabaseTokenVerifier,
} from '../src/auth/supabase-auth.guard';
import { DatabaseService } from '../src/database/database.service';
import type { LlmGenerateResult, LlmMessage } from '../src/job-matching/domain/types';
import {
  LEARNING_RESOURCE_PROVIDER,
  type LearningResourceItem,
  type LearningResourceProvider,
  type LearningResourceQuery,
} from '../src/job-matching/providers/learning-resource.provider';
import {
  LLM_PROVIDER,
  type LlmProvider,
} from '../src/job-matching/providers/llm.provider';
import {
  STORAGE_PROVIDER,
  type StorageBucket,
  type StorageProvider,
  type UploadedPdfObject,
} from '../src/job-matching/providers/storage.provider';

// Ép dùng PostgreSQL local (`hireus`) cho toàn bộ ca kiểm thử tích hợp E2E.
process.env.DB_TARGET = 'local';

/**
 * Tạo buffer PDF 1.4 tối giản hợp lệ chứa nội dung văn bản CV (> 30 ký tự)
 * để đi qua toàn bộ quy trình `PdfReaderService` thật trong luồng E2E.
 */
function buildMinimalPdfBuffer(pageText: string): Buffer {
  const lines = pageText
    .split('\n')
    .map((line) => line.replace(/[()\\]/g, ' ').trim())
    .filter((line) => line.length > 0);
  const textOps = lines
    .map((line, idx) =>
      idx === 0
        ? `/F1 10 Tf\n36 750 Td\n(${line}) Tj`
        : `0 -16 Td\n(${line}) Tj`,
    )
    .join('\n');
  const stream = `BT\n${textOps}\nET\n`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }

  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

/**
 * Kho lưu trữ giả lập trên RAM thay cho Supabase Storage khi chạy E2E offline,
 * hỗ trợ lưu và đọc lại chính xác buffer PDF theo từng `storagePath`.
 */
class InMemoryStorageProvider implements StorageProvider {
  private readonly files = new Map<string, Buffer>();

  async uploadPdf(
    bucket: StorageBucket,
    userId: string,
    buffer: Buffer,
  ): Promise<UploadedPdfObject> {
    const storagePath = `${userId}/${randomUUID()}.pdf`;
    this.files.set(`${bucket}::${storagePath}`, Buffer.from(buffer));
    return { bucket, storagePath };
  }

  async downloadFile(bucket: StorageBucket, storagePath: string): Promise<Buffer> {
    const hit = this.files.get(`${bucket}::${storagePath}`);
    if (!hit) {
      throw new Error(`Không tìm thấy tệp giả lập tại ${bucket}/${storagePath}`);
    }
    return Buffer.from(hit);
  }

  async deleteFile(bucket: StorageBucket, storagePath: string): Promise<void> {
    this.files.delete(`${bucket}::${storagePath}`);
  }
}

/**
 * Bộ xác thực token giả lập ánh xạ token tĩnh của `userA` và `userB` sang `AuthenticatedUser`.
 */
class MockTokenVerifier implements SupabaseTokenVerifier {
  constructor(private readonly usersByToken: Map<string, AuthenticatedUser>) { }

  async verifyToken(accessToken: string): Promise<AuthenticatedUser | null> {
    return this.usersByToken.get(accessToken) ?? null;
  }
}

/**
 * Bộ AI giả lập tất định cho 4 bước: bóc tách JD, bóc tách CV, đối chiếu CV-JD
 * (cố tình để 1 tiêu chí required đạt 0.5 và rawScore = 87.5% > 79% để kích trần BR-JM-05),
 * và có công tắc mô phỏng lỗi ở bước đối chiếu (`matching_failed`) và bước Skill Gap (`FR-JM-30`).
 */
class DeterministicMockLlmProvider implements LlmProvider {
  shouldFailMatching = false;
  shouldFailSkillGap = false;

  async generateJson(messages: LlmMessage[]): Promise<LlmGenerateResult> {
    const systemPrompt = messages.find((m) => m.role === 'system')?.content ?? '';
    const userPrompt = messages.find((m) => m.role === 'user')?.content ?? '';

    // 1. Prompt bóc tách JD.
    if (systemPrompt.includes('bóc tách dữ liệu tuyển dụng')) {
      return {
        provider: 'mock',
        model: 'mock-jd-extractor',
        latencyMs: 5,
        rawText: JSON.stringify({
          job_id: 'e2e-jd-1',
          sections: [
            { id: 'sec_req', kind: 'requirements_must_have', heading: 'Yêu cầu' },
          ],
          facts: [
            {
              id: 'f_spec',
              feature_key: 'job.specializations',
              value: 'Backend Developer',
              canonical_id: 'SPEC_BACKEND',
              operator: 'eq',
              importance: 'required',
              state: 'extracted',
              parent_group_id: null,
              source: {
                field: 'full_text',
                section: 'header',
                quote: 'Backend Developer',
              },
            },
            {
              id: 'f_ts',
              feature_key: 'skills.programming_languages',
              value: 'TypeScript',
              canonical_id: 'PL_TYPESCRIPT',
              operator: 'eq',
              importance: 'required',
              state: 'extracted',
              parent_group_id: null,
              source: {
                field: 'full_text',
                section: 'sec_req',
                quote: 'TypeScript',
              },
            },
            {
              id: 'f_pg',
              feature_key: 'skills.databases',
              value: 'PostgreSQL',
              canonical_id: 'DB_POSTGRESQL',
              operator: 'eq',
              importance: 'required',
              state: 'extracted',
              parent_group_id: null,
              source: {
                field: 'full_text',
                section: 'sec_req',
                quote: 'PostgreSQL',
              },
            },
            {
              id: 'f_docker',
              feature_key: 'skills.tools',
              value: 'Docker',
              canonical_id: 'TOOL_DOCKER',
              operator: 'eq',
              importance: 'preferred',
              state: 'extracted',
              parent_group_id: null,
              source: {
                field: 'full_text',
                section: 'sec_req',
                quote: 'Docker',
              },
            },
            {
              id: 'f_git',
              feature_key: 'skills.tools',
              value: 'Git',
              canonical_id: 'TOOL_GIT',
              operator: 'eq',
              importance: 'preferred',
              state: 'extracted',
              parent_group_id: null,
              source: {
                field: 'full_text',
                section: 'sec_req',
                quote: 'Git',
              },
            },
            {
              id: 'f_redis',
              feature_key: 'skills.databases',
              value: 'Redis',
              canonical_id: 'DB_REDIS',
              operator: 'eq',
              importance: 'preferred',
              state: 'extracted',
              parent_group_id: null,
              source: {
                field: 'full_text',
                section: 'sec_req',
                quote: 'Redis',
              },
            },
            {
              id: 'f_k8s',
              feature_key: 'skills.tools',
              value: 'Kubernetes',
              canonical_id: null,
              operator: 'eq',
              importance: 'preferred',
              state: 'extracted',
              parent_group_id: null,
              source: {
                field: 'full_text',
                section: 'sec_req',
                quote: 'Kubernetes',
              },
            },
          ],
          groups: [],
        }),
      };
    }

    // 2. Prompt bóc tách hồ sơ CV (hỗ trợ cả nhánh SPEC_FRONTEND để kiểm thử incompatible_domain BR-JM-01).
    if (systemPrompt.includes('bóc tách hồ sơ CV')) {
      const isFrontendCv = userPrompt.includes('Frontend Developer');
      return {
        provider: 'mock',
        model: 'mock-cv-extractor',
        latencyMs: 5,
        rawText: JSON.stringify({
          specializations: [
            isFrontendCv
              ? {
                canonical_id: 'SPEC_FRONTEND',
                label_vi: 'Lập trình Frontend',
                label_en: 'Frontend Developer',
                quote: 'Frontend Developer',
              }
              : {
                canonical_id: 'SPEC_BACKEND',
                label_vi: 'Lập trình Backend',
                label_en: 'Backend Developer',
                quote: 'Backend Developer',
              },
          ],
          education: {
            institutions: [],
            majors: [],
            degree_types: [],
            study_statuses: [],
            gpa: null,
          },
          language_certs: [],
          english_signal: true,
          skills: [
            {
              canonical_id: 'PL_TYPESCRIPT',
              feature_key: 'skills.programming_languages',
              name: 'TypeScript',
              evidence_type: 'practical_evidence',
              quote: 'Kinh nghiem thuc te TypeScript',
            },
          ],
          github_urls: [],
          urls: [],
          achievements_and_certs: [],
        }),
      };
    }

    // 3. Prompt đối chiếu CV-JD: đọc danh sách `<UNITS_JSON>` để trả đúng unit_id và trích dẫn nguyên văn.
    if (systemPrompt.includes('đối chiếu bằng chứng CV–JD')) {
      if (this.shouldFailMatching) {
        throw new Error('Dịch vụ AI đối chiếu tạm thời gián đoạn (sk-secret-matching-masked).');
      }
      const unitsMatch = userPrompt.match(/<UNITS_JSON>\n([\s\S]*?)\n<\/UNITS_JSON>/);
      const units = unitsMatch
        ? (JSON.parse(unitsMatch[1]) as Array<{ unit_id: string; jd_label: string }>)
        : [];

      const items = units.map((unit) => {
        const label = unit.jd_label;
        if (label.includes('PostgreSQL')) {
          // Đánh dấu 0 (Chưa đạt) cho tiêu chí required PostgreSQL để kiểm tra tính điểm nhị phân 5/6 = 83.33% (không trần 79%).
          return {
            unit_id: unit.unit_id,
            fulfillment: 0,
            cv_section: null,
            cv_quote: null,
            reason_vi: 'CV chưa nêu bằng chứng thực hành tối ưu PostgreSQL trong dự án.',
          };
        }
        return {
          unit_id: unit.unit_id,
          fulfillment: 1,
          cv_section: 'projects_experience',
          cv_quote: label,
          reason_vi: `CV có bằng chứng đáp ứng đầy đủ ${label}.`,
        };
      });

      return {
        provider: 'mock',
        model: 'mock-matcher',
        latencyMs: 5,
        rawText: JSON.stringify({ items }),
      };
    }

    // 4. Prompt sinh tư vấn Skill Gap.
    if (this.shouldFailSkillGap) {
      throw new Error('Dịch vụ AI Skill Gap tạm thời gián đoạn (sk-secret-must-be-masked).');
    }

    return {
      provider: 'mock',
      model: 'mock-skill-gap',
      latencyMs: 5,
      rawText: JSON.stringify({
        cv_presentation_advice: 'Nêu rõ chỉ số truy vấn PostgreSQL đã tối ưu trong dự án.',
        learning_plan_advice: null,
        link_notes: [],
      }),
    };
  }
}

/**
 * Adapter tài nguyên học tập giả lập hỗ trợ bật cờ lỗi để kiểm thử cơ chế cô lập lỗi `FR-JM-30`.
 */
class MockLearningResourceProvider implements LearningResourceProvider {
  shouldThrow = false;

  async findResources(
    _query: LearningResourceQuery,
  ): Promise<LearningResourceItem[]> {
    if (this.shouldThrow) {
      throw new Error('RAG Qdrant không phản hồi (mô phỏng lỗi FR-JM-30).');
    }
    return [
      {
        title: 'PostgreSQL Official Documentation',
        providerName: 'PostgreSQL',
        url: 'https://www.postgresql.org/docs/',
        relevanceNote: 'Tài liệu chính thống về tối ưu truy vấn và chỉ mục.',
      },
    ];
  }
}

/**
 * Bộ kiểm thử tích hợp E2E cho toàn bộ API `/job-matching/*` trên PostgreSQL local (`hireus`).
 *
 * Mục tiêu kiểm chứng theo luồng 1 bước (cập nhật 17/12/2026):
 * 1. Thiếu JWT token trả về `401 Unauthorized`.
 * 2. `POST /job-matching/cvs` tải tệp PDF hợp lệ trả về `201` kèm metadata & preview.
 * 3. `POST /job-matching/analyses` (cùng chuyên môn) bóc tách và chấm điểm thẳng trả về `201`,
 *    `status: 'matched'`, tính điểm `BigInt`, áp trần `79%` (`BR-JM-05`) và ghi đúng 1 dòng `matching_results`.
 * 4. Endpoint cũ `PATCH /job-matching/analyses/:id/confirm` đã được gỡ bỏ (`404 Not Found`).
 * 5. Truy cập chéo tài khoản (`userB` đọc phiên của `userA`) bị từ chối `404 Not Found`.
 * 6. Lỗi sinh Skill Gap (`LEARNING_RESOURCE_PROVIDER` / `LLM_PROVIDER` ném lỗi) vẫn trả `200` với `generationStatus: 'failed'`
 *    và giữ nguyên vẹn hoàn toàn bản ghi `matching_results` (`FR-JM-30`).
 * 7. CV & JD lệch hẳn chuyên môn (`BR-JM-01`) dừng ở `incompatible_domain`, `result: null` và không ghi `matching_results`.
 * 8. Lỗi AI ở bước matching khi tạo mới trả `201` (`matching_failed`, giữ nguyên `requirements`), sau đó `POST /retry` thành công ra `matched`.
 */
describe('JobMatching E2E (/job-matching/*)', () => {
  let app: INestApplication<App>;
  let dbService: DatabaseService;
  let storageMock: InMemoryStorageProvider;
  let llmMock: DeterministicMockLlmProvider;
  let ragMock: MockLearningResourceProvider;

  const userAId = randomUUID();
  const userBId = randomUUID();
  const tokenA = `e2e-token-a-${userAId}`;
  const tokenB = `e2e-token-b-${userBId}`;

  const sampleCvText = [
    'Nguyen Van A - Backend Developer.',
    'Kinh nghiem thuc te TypeScript, PostgreSQL, Docker, Git, Redis, Kubernetes.',
  ].join('\n');
  const sampleJdText = [
    'Tuyển dụng Backend Developer.',
    'Yêu cầu bắt buộc: TypeScript, PostgreSQL.',
    'Ưu tiên: Docker, Git, Redis, Kubernetes.',
  ].join(' ');

  let uploadedCvId = '';
  let createdAnalysisId = '';

  // Khởi tạo NestJS AppModule với ValidationPipe chuẩn và seed 2 tài khoản thử nghiệm vào local PostgreSQL.
  beforeAll(async () => {
    storageMock = new InMemoryStorageProvider();
    llmMock = new DeterministicMockLlmProvider();
    ragMock = new MockLearningResourceProvider();
    const tokenVerifier = new MockTokenVerifier(
      new Map<string, AuthenticatedUser>([
        [tokenA, { id: userAId, email: 'user-a@hireus.local', authSource: 'supabase_jwt' }],
        [tokenB, { id: userBId, email: 'user-b@hireus.local', authSource: 'supabase_jwt' }],
      ]),
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(LLM_PROVIDER)
      .useValue(llmMock)
      .overrideProvider(STORAGE_PROVIDER)
      .useValue(storageMock)
      .overrideProvider(LEARNING_RESOURCE_PROVIDER)
      .useValue(ragMock)
      .overrideGuard(SupabaseAuthGuard)
      .useValue(
        new SupabaseAuthGuard(
          { get: () => undefined } as unknown as ConfigService,
          tokenVerifier,
        ),
      )
      .compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();

    dbService = moduleFixture.get(DatabaseService);

    // Tạo 2 người dùng trong auth.users (trigger tự tạo public.users; thêm ON CONFLICT cho chắc chắn).
    for (const uid of [userAId, userBId]) {
      await dbService.query(
        'INSERT INTO auth.users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING',
        [uid],
      );
      await dbService.query(
        'INSERT INTO public.users (id) VALUES ($1) ON CONFLICT (id) DO NOTHING',
        [uid],
      );
    }
  });

  // Dọn dẹp toàn bộ bản ghi E2E theo đúng thứ tự ngược khóa ngoại (ON DELETE RESTRICT) rồi đóng app.
  afterAll(async () => {
    const userIds = [userAId, userBId];
    try {
      if (dbService) {
        await dbService.query(
          'DELETE FROM public.matching_analyses WHERE user_id = ANY($1::uuid[])',
          [userIds],
        );
        await dbService.query(
          'DELETE FROM public.cv_snapshots WHERE user_id = ANY($1::uuid[])',
          [userIds],
        );
        await dbService.query(
          'DELETE FROM public.job_descriptions WHERE user_id = ANY($1::uuid[])',
          [userIds],
        );
        await dbService.query(
          'DELETE FROM public.uploaded_cvs WHERE user_id = ANY($1::uuid[])',
          [userIds],
        );
        await dbService.query(
          'DELETE FROM public.uploaded_jds WHERE user_id = ANY($1::uuid[])',
          [userIds],
        );
        await dbService.query(
          'DELETE FROM public.users WHERE id = ANY($1::uuid[])',
          [userIds],
        );
        await dbService.query(
          'DELETE FROM auth.users WHERE id = ANY($1::uuid[])',
          [userIds],
        );
      }
    } finally {
      if (app) {
        await app.close();
      }
    }
  });

  // 1. Chặn truy cập khi không gửi Bearer token.
  it('từ chối 401 khi thiếu Authorization Bearer token', async () => {
    await request(app.getHttpServer()).get('/job-matching/cvs').expect(401);
    await request(app.getHttpServer()).get('/job-matching/analyses').expect(401);
  });

  // 2. Tải lên tệp CV PDF hợp lệ (> 30 ký tự) và nhận metadata + văn bản xem trước.
  it('POST /job-matching/cvs tải CV PDF hợp lệ và trả về 201 kèm preview', async () => {
    const pdfBuffer = buildMinimalPdfBuffer(sampleCvText);

    const res = await request(app.getHttpServer())
      .post('/job-matching/cvs')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', pdfBuffer, {
        filename: 'cv-backend.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    expect(res.body.id).toBeDefined();
    expect(res.body.filename).toBe('cv-backend.pdf');
    expect(res.body.pageCount).toBe(1);
    expect(res.body.charCount).toBeGreaterThanOrEqual(30);
    expect(res.body.fileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(res.body.extractedTextPreview).toContain('Backend Developer');

    uploadedCvId = String(res.body.id);
  });

  // 2b. Trả tệp CV PDF gốc dạng inline cho đúng chủ sở hữu và chặn người dùng khác / UUID sai.
  it('GET /job-matching/cvs/:id/file trả PDF inline cho chủ sở hữu, chặn 404 với tài khoản khác và 400 với UUID lỗi', async () => {
    const res = await request(app.getHttpServer())
      .get(`/job-matching/cvs/${uploadedCvId}/file`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^inline;/);
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(res.body.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    await request(app.getHttpServer())
      .get(`/job-matching/cvs/${uploadedCvId}/file`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);

    await request(app.getHttpServer())
      .get('/job-matching/cvs/not-a-uuid/file')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(400);
  });

  // 3. Khởi tạo phiên đối chiếu khi cùng chuyên môn -> chạy thẳng bóc tách + chấm điểm nhị phân BigInt và không áp trần 79% (công thức 2.0.0).
  it('POST /job-matching/analyses cùng chuyên môn trả thẳng 201 matched và không áp trần 79% (công thức 2.0.0)', async () => {
    const res = await request(app.getHttpServer())
      .post('/job-matching/analyses')
      .set('Authorization', `Bearer ${tokenA}`)
      .send({
        uploadedCvId,
        jdText: sampleJdText,
        title: 'Backend Developer',
        company: 'HireUS Tech',
      })
      .expect(201);

    expect(res.body.id).toBeDefined();
    expect(res.body.status).toBe('matched');
    expect(res.body.alignmentStatus).toBe('same');
    expect(res.body.confirmedRevision).toBe(1);
    expect(res.body.confirmedAt).toBeTruthy();
    expect(Array.isArray(res.body.requirements)).toBe(true);
    expect(res.body.requirements).toHaveLength(6);
    expect(res.body.result).not.toBeNull();
    // Công thức nhị phân 2.0.0: 5 / 6 * 100 = 83.33%, giữ hasRequiredGap = true (thiếu PostgreSQL) và không áp trần 79%.
    expect(res.body.result.rawScore).toBe(83.33);
    expect(res.body.result.finalScore).toBe(83.33);
    expect(res.body.result.hasRequiredGap).toBe(true);
    expect(res.body.result.classification).toBe('green');
    expect(res.body.result.scoringVersion).toBe('2.0.0');
    expect(res.body.result.overallExplanation).toContain('5/6 tiêu chí đạt yêu cầu');

    createdAnalysisId = String(res.body.id);

    // Kiểm tra trực tiếp trong DB rằng bảng matching_results đã ghi đúng 1 dòng kết quả chấm điểm.
    const dbRes = await dbService.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM public.matching_results WHERE analysis_id = $1',
      [createdAnalysisId],
    );
    expect(Number(dbRes.rows[0].count)).toBe(1);
  });

  // Kiểm tra tải báo cáo khi phiên đã chấm.
  it('tải Markdown mặc định và JSON của phiên đã chấm', async () => {
    const exportPath = `/job-matching/analyses/${createdAnalysisId}/export`;
    const auth = `Bearer ${tokenA}`;

    // Kiểm tra tên tệp, điểm và nội dung Markdown.
    const markdown = await request(app.getHttpServer())
      .get(exportPath)
      .set('Authorization', auth)
      .expect(200)
      .expect('Content-Type', /text\/markdown; charset=utf-8/i)
      .expect('Cache-Control', 'private, no-store')
      .expect('X-Content-Type-Options', 'nosniff');

    expect(markdown.headers['content-disposition']).toMatch(
      /^attachment; filename="hireus-report-backend-developer-[a-z0-9]{8}\.md"; filename\*=UTF-8''/,
    );
    expect(markdown.text).toContain('**83.33%**');
    expect(markdown.text).toContain('Chưa tạo gợi ý Skill Gap cho phiên này.');
    expect(Number(markdown.headers['content-length'])).toBe(
      Buffer.byteLength(markdown.text, 'utf8'),
    );

    // Đối chiếu nội dung JSON chọn xuất raw CV/JD.
    const compact = await request(app.getHttpServer())
      .get(`${exportPath}?format=JSON&includeRawText=false`)
      .set('Authorization', auth)
      .expect(200)
      .expect('Content-Type', /application\/json; charset=utf-8/i);

    expect(compact.headers['content-disposition']).toMatch(
      /^attachment; filename="[^"\r\n]+\.json";/,
    );
    expect(compact.body.analysis.id).toBe(createdAnalysisId);
    expect(compact.body.result.finalScore).toBe(83.33);
    expect(compact.body.summary).toEqual({
      totalRequirements: 6,
      metCount: 5,
      missingCount: 1,
      missingRequiredCount: 1,
    });
    expect(compact.body.cv).not.toHaveProperty('rawText');
    expect(compact.body.jobDescription).not.toHaveProperty('rawText');

    const full = await request(app.getHttpServer())
      .get(`${exportPath}?format=json&includeRawText=true`)
      .set('Authorization', auth)
      .expect(200);

    expect(full.body.cv.rawText).toContain('Backend Developer');
    expect(full.body.jobDescription.rawText).toBe(sampleJdText);
  });

  // Kiểm tra quyền tải báo cáo và tham số không hợp lệ.
  it('kiểm tra xác thực, quyền sở hữu và tham số tải báo cáo', async () => {
    const exportPath = `/job-matching/analyses/${createdAnalysisId}/export`;

    // Kiểm tra khi thiếu xác thực, phiên không tồn tại.
    await request(app.getHttpServer()).get(exportPath).expect(401);
    await request(app.getHttpServer())
      .get(exportPath)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
    await request(app.getHttpServer())
      .get(`/job-matching/analyses/${randomUUID()}/export`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(404);

    // Kiểm tra ID sai định dạng và các tùy chọn xuất không hợp lệ.
    await request(app.getHttpServer())
      .get('/job-matching/analyses/not-a-uuid/export')
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(400);

    for (const query of [
      'format=pdf',
      'format=md&format=json',
      'includeRawText=khong-ro',
    ]) {
      await request(app.getHttpServer())
        .get(`${exportPath}?${query}`)
        .set('Authorization', `Bearer ${tokenA}`)
        .expect(400);
    }
  });

  // 4. Xác nhận endpoint cũ PATCH /job-matching/analyses/:id/confirm đã bị loại bỏ.
  it('PATCH /job-matching/analyses/:id/confirm trả về 404 sau khi bỏ cổng xác nhận', async () => {
    await request(app.getHttpServer())
      .patch(`/job-matching/analyses/${createdAnalysisId}/confirm`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ confirmed: true })
      .expect(404);
  });

  // 6. Cô lập quyền sở hữu theo user_id: userB không thể xem phiên phân tích của userA.
  it('từ chối 404 khi tài khoản khác (userB) truy cập phiên phân tích của userA', async () => {
    await request(app.getHttpServer())
      .get(`/job-matching/analyses/${createdAnalysisId}`)
      .set('Authorization', `Bearer ${tokenB}`)
      .expect(404);
  });

  // 7. Cô lập lỗi Skill Gap theo FR-JM-30: RAG/LLM lỗi vẫn trả 200 với generationStatus='failed' và không sửa matching_results.
  it('POST /job-matching/analyses/:id/skill-gap khi provider lỗi lưu failed và bảo toàn matching_results', async () => {
    const beforeDb = await dbService.query<{
      raw_score: string;
      final_score: string;
      has_required_gap: boolean;
      classification: string;
      overall_explanation: string;
      scored_at: Date;
    }>(
      `SELECT raw_score, final_score, has_required_gap, classification, overall_explanation, scored_at
       FROM public.matching_results
       WHERE analysis_id = $1`,
      [createdAnalysisId],
    );
    expect(beforeDb.rows).toHaveLength(1);

    ragMock.shouldThrow = true;
    llmMock.shouldFailSkillGap = true;

    try {
      const res = await request(app.getHttpServer())
        .post(`/job-matching/analyses/${createdAnalysisId}/skill-gap`)
        .set('Authorization', `Bearer ${tokenA}`)
        .send({})
        .expect(200);

      expect(res.body.analysisId).toBe(createdAnalysisId);
      expect(Array.isArray(res.body.recommendations)).toBe(true);
      expect(res.body.recommendations).toHaveLength(1);
      expect(res.body.recommendations[0].generationStatus).toBe('failed');
      expect(res.body.recommendations[0].errorMessage).toContain('RAG Qdrant');
    } finally {
      ragMock.shouldThrow = false;
      llmMock.shouldFailSkillGap = false;
    }

    // Xác minh bảng matching_results và trạng thái matching_analyses hoàn toàn không bị thay đổi.
    const afterDb = await dbService.query<{
      raw_score: string;
      final_score: string;
      has_required_gap: boolean;
      classification: string;
      overall_explanation: string;
      scored_at: Date;
    }>(
      `SELECT raw_score, final_score, has_required_gap, classification, overall_explanation, scored_at
       FROM public.matching_results
       WHERE analysis_id = $1`,
      [createdAnalysisId],
    );
    expect(afterDb.rows).toEqual(beforeDb.rows);

    const analysisRow = await dbService.query<{ status: string }>(
      'SELECT status FROM public.matching_analyses WHERE id = $1',
      [createdAnalysisId],
    );
    expect(analysisRow.rows[0].status).toBe('matched');
  });

  // 7. Quy tắc BR-JM-01: khi CV và JD lệch hẳn chuyên môn, dừng ở incompatible_domain và tuyệt đối không chấm điểm.
  it('POST /job-matching/analyses khi CV Frontend gặp JD Backend dừng ở incompatible_domain và không ghi matching_results', async () => {
    const frontendCvBuffer = buildMinimalPdfBuffer([
      'Tran Thi B - Frontend Developer.',
      'Kinh nghiem thuc te TypeScript, PostgreSQL, Docker, Git, Redis, Kubernetes.',
    ].join('\n'));

    const createRes = await request(app.getHttpServer())
      .post('/job-matching/analyses')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('jdText', sampleJdText)
      .field('title', 'Backend Developer')
      .field('company', 'HireUS Tech')
      .attach('cvFile', frontendCvBuffer, {
        filename: 'cv-frontend.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    expect(createRes.body.status).toBe('incompatible_domain');
    expect(createRes.body.alignmentStatus).toBe('different');
    expect(createRes.body.result).toBeNull();
    expect(createRes.body.confirmedAt).toBeNull();
    expect(Array.isArray(createRes.body.requirements)).toBe(true);
    expect(createRes.body.requirements.length).toBeGreaterThanOrEqual(2);

    // Phiên chưa có điểm trả về 409.
    await request(app.getHttpServer())
      .get(`/job-matching/analyses/${String(createRes.body.id)}/export`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(409);

    const dbRes = await dbService.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM public.matching_results WHERE analysis_id = $1',
      [String(createRes.body.id)],
    );
    expect(Number(dbRes.rows[0].count)).toBe(0);
  });

  // 8. Cô lập lỗi ở bước đối chiếu khi tạo mới (`matching_failed`) và phục hồi thành công qua `/retry` (`FR-JM-30`).
  it('cô lập lỗi AI bước matching về matching_failed khi tạo mới và cho phép retry ra matched', async () => {
    llmMock.shouldFailMatching = true;
    let failedAnalysisId = '';

    try {
      const failedRes = await request(app.getHttpServer())
        .post('/job-matching/analyses')
        .set('Authorization', `Bearer ${tokenA}`)
        .send({
          uploadedCvId,
          jdText: sampleJdText,
          title: 'Backend Developer Retry Test',
          company: 'HireUS Tech',
        })
        .expect(201);

      expect(failedRes.body.status).toBe('matching_failed');
      expect(failedRes.body.result).toBeNull();
      expect(Array.isArray(failedRes.body.requirements)).toBe(true);
      expect(failedRes.body.requirements).toHaveLength(6);
      failedAnalysisId = String(failedRes.body.id);
    } finally {
      llmMock.shouldFailMatching = false;
    }

    const retryRes = await request(app.getHttpServer())
      .post(`/job-matching/analyses/${failedAnalysisId}/retry`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(retryRes.body.status).toBe('matched');
    expect(retryRes.body.result).not.toBeNull();
    expect(retryRes.body.result.finalScore).toBe(83.33);
  });

  // 9. Chế độ 'result_only': lưu kết quả vào DB nhưng không đẩy tệp PDF lên Storage hay bảng uploaded_cvs.
  it('POST /job-matching/analyses với persistenceMode=result_only bỏ qua upload Storage và lưu snapshot không gắn uploaded_cv_id', async () => {
    const cvCountBefore = await dbService.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM public.uploaded_cvs WHERE user_id = $1',
      [userAId],
    );
    const cvBuffer = buildMinimalPdfBuffer(sampleCvText);

    const res = await request(app.getHttpServer())
      .post('/job-matching/analyses')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('jdText', sampleJdText)
      .field('title', 'Backend Developer Result Only')
      .field('company', 'HireUS Tech')
      .field('persistenceMode', 'result_only')
      .attach('cvFile', cvBuffer, {
        filename: 'cv-result-only.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    expect(res.body.status).toBe('matched');
    expect(res.body.persisted).not.toBe(false);

    const cvCountAfter = await dbService.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM public.uploaded_cvs WHERE user_id = $1',
      [userAId],
    );
    expect(Number(cvCountAfter.rows[0].count)).toBe(
      Number(cvCountBefore.rows[0].count),
    );

    const snapRes = await dbService.query<{ uploaded_cv_id: string | null }>(
      `SELECT cs.uploaded_cv_id
       FROM public.matching_analyses ma
       JOIN public.cv_snapshots cs ON cs.id = ma.cv_snapshot_id
       WHERE ma.id = $1`,
      [String(res.body.id)],
    );
    expect(snapRes.rows[0]?.uploaded_cv_id).toBeNull();

    await request(app.getHttpServer())
      .get(`/job-matching/analyses/${String(res.body.id)}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);
  });

  // 10. Chế độ 'none': xử lý hoàn toàn trong bộ nhớ, trả persisted=false và không lưu DB hay Storage.
  it('POST /job-matching/analyses với persistenceMode=none trả persisted=false và không ghi DB', async () => {
    const cvBefore = await dbService.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM public.uploaded_cvs WHERE user_id = $1',
      [userAId],
    );
    const analysesBefore = await dbService.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM public.matching_analyses WHERE user_id = $1',
      [userAId],
    );
    const cvBuffer = buildMinimalPdfBuffer(sampleCvText);

    const res = await request(app.getHttpServer())
      .post('/job-matching/analyses')
      .set('Authorization', `Bearer ${tokenA}`)
      .field('jdText', sampleJdText)
      .field('title', 'Backend Developer Ephemeral')
      .field('company', 'HireUS Tech')
      .field('persistenceMode', 'none')
      .attach('cvFile', cvBuffer, {
        filename: 'cv-ephemeral.pdf',
        contentType: 'application/pdf',
      })
      .expect(201);

    expect(res.body.persisted).toBe(false);
    expect(res.body.status).toBe('matched');
    expect(res.body.result?.finalScore).toBe(83.33);

    const cvAfter = await dbService.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM public.uploaded_cvs WHERE user_id = $1',
      [userAId],
    );
    const analysesAfter = await dbService.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM public.matching_analyses WHERE user_id = $1',
      [userAId],
    );
    expect(Number(cvAfter.rows[0].count)).toBe(Number(cvBefore.rows[0].count));
    expect(Number(analysesAfter.rows[0].count)).toBe(
      Number(analysesBefore.rows[0].count),
    );

    await request(app.getHttpServer())
      .get(`/job-matching/analyses/${String(res.body.id)}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(404);
  });

  // 11. Phiên bị treo ở 'extracting' quá 3 phút phải tự động phục hồi sang 'extraction_failed' khi truy vấn.
  it('tự động chuyển phiên extracting bị treo quá 3 phút sang extraction_failed khi GET chi tiết', async () => {
    // Dùng INSERT mới để không bị trigger BEFORE UPDATE ghi đè lại updated_at thành now().
    const insertedRes = await dbService.query<{ id: string }>(
      `INSERT INTO public.matching_analyses (
         user_id, cv_snapshot_id, jd_id, alignment_status, status, kb_version, created_at, updated_at
       )
       SELECT user_id, cv_snapshot_id, jd_id, 'unknown', 'extracting', kb_version,
              now() - interval '5 minutes', now() - interval '5 minutes'
       FROM public.matching_analyses
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [createdAnalysisId, userAId],
    );
    const staleId = String(insertedRes.rows[0].id);

    const detailRes = await request(app.getHttpServer())
      .get(`/job-matching/analyses/${staleId}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .expect(200);

    expect(detailRes.body.status).toBe('extraction_failed');
    expect(detailRes.body.alignmentExplanation).toContain('gián đoạn');
  });
});
