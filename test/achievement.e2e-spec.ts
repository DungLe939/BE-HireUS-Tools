import { INestApplication, UnauthorizedException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { App } from 'supertest/types';
import { AchievementController } from '../src/achievement/achievement.controller';
import {
  ACHIEVEMENT_REPOSITORY,
  type AchievementRepository,
} from '../src/achievement/achievement.repository';
import { AchievementService } from '../src/achievement/achievement.service';
import type {
  AchievementRecordResponse,
  CreateAchievementPersistenceInput,
  ListAchievementsFilter,
  UpdateAchievementPersistenceInput,
} from '../src/achievement/achievement.types';
import { AuthService } from '../src/auth/auth.service';
import type { AuthenticatedUser } from '../src/auth/auth.types';
import { SupabaseAuthGuard } from '../src/auth/supabase-auth.guard';
import { configureHttp } from '../src/common/configure-http';
import { CvController } from '../src/cv/cv.controller';
import { CV_REPOSITORY, type CvRepository } from '../src/cv/cv.repository';
import { CvService } from '../src/cv/cv.service';
import type {
  CvRecordResponse,
  CvTemplateSummary,
  SaveCvInput,
} from '../src/cv/cv.types';

interface StoredAchievement extends AchievementRecordResponse {
  userId: string;
}

interface StoredCv extends CvRecordResponse {
  userId: string;
}

// Repository giả lập in-memory tách bạch dữ liệu giữa User A và User B.
class InMemoryAchievementRepository implements AchievementRepository {
  private readonly records = new Map<string, StoredAchievement>();
  private clock = 0;

  private nextTimestamp(): string {
    this.clock += 1;
    const microsecond = String(this.clock).padStart(6, '0');
    return `2026-12-14T10:00:00.${microsecond}Z`;
  }

  private toPublic(record: StoredAchievement): AchievementRecordResponse {
    const { userId: _userId, ...publicRecord } = record;
    void _userId;
    return {
      ...publicRecord,
      techStack: [...publicRecord.techStack],
    };
  }

  async listOwnedAchievements(
    userId: string,
    _accessToken: string,
    filter?: ListAchievementsFilter,
  ): Promise<AchievementRecordResponse[]> {
    return Array.from(this.records.values())
      .filter((item) => {
        if (item.userId !== userId) return false;
        if (filter?.itemType && item.itemType !== filter.itemType) return false;
        if (filter?.sourceType && item.sourceType !== filter.sourceType) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((item) => this.toPublic(item));
  }

  async findOwnedAchievementById(
    userId: string,
    _accessToken: string,
    achievementId: string,
  ): Promise<AchievementRecordResponse | null> {
    const item = this.records.get(achievementId);
    if (!item || item.userId !== userId) {
      return null;
    }
    return this.toPublic(item);
  }

  async createOwnedAchievement(
    userId: string,
    _accessToken: string,
    input: CreateAchievementPersistenceInput,
  ): Promise<AchievementRecordResponse> {
    const timestamp = this.nextTimestamp();
    const record: StoredAchievement = {
      id: randomUUID(),
      userId,
      ...input,
      techStack: [...input.techStack],
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.records.set(record.id, record);
    return this.toPublic(record);
  }

  async updateOwnedAchievement(
    userId: string,
    _accessToken: string,
    achievementId: string,
    changes: UpdateAchievementPersistenceInput,
  ): Promise<AchievementRecordResponse | null> {
    const existing = this.records.get(achievementId);
    if (!existing || existing.userId !== userId) {
      return null;
    }
    const updated: StoredAchievement = {
      ...existing,
      ...changes,
      techStack:
        changes.techStack !== undefined
          ? [...changes.techStack]
          : [...existing.techStack],
      updatedAt: this.nextTimestamp(),
    };
    this.records.set(achievementId, updated);
    return this.toPublic(updated);
  }

  async deleteOwnedAchievement(
    userId: string,
    _accessToken: string,
    achievementId: string,
  ): Promise<boolean> {
    const existing = this.records.get(achievementId);
    if (!existing || existing.userId !== userId) {
      return false;
    }
    return this.records.delete(achievementId);
  }
}

// Repository CV tối thiểu dùng để xác minh bản sao thành tựu trong CV độc lập với thư viện gốc.
class InMemoryCvSnapshotCheckRepository implements CvRepository {
  private readonly records = new Map<string, StoredCv>();

  async listTemplates(): Promise<CvTemplateSummary[]> {
    return [
      {
        code: 'modern-clean',
        name: 'Modern Professional',
        isAtsFriendly: null,
        isActive: true,
      },
    ];
  }

  async listOwnedCvs(userId: string): Promise<CvRecordResponse[]> {
    return Array.from(this.records.values())
      .filter((cv) => cv.userId === userId)
      .map(({ userId: _owner, ...rest }) => {
        void _owner;
        return rest;
      });
  }

  async findOwnedCvById(
    userId: string,
    _accessToken: string,
    cvId: string,
  ): Promise<CvRecordResponse | null> {
    const cv = this.records.get(cvId);
    if (!cv || cv.userId !== userId) return null;
    const { userId: _owner, ...rest } = cv;
    void _owner;
    return JSON.parse(JSON.stringify(rest)) as CvRecordResponse;
  }

  async createOwnedCv(
    userId: string,
    _accessToken: string,
    input: SaveCvInput,
  ): Promise<CvRecordResponse> {
    const now = new Date().toISOString();
    const stored: StoredCv = {
      id: randomUUID(),
      userId,
      title: input.title,
      selectedTemplate: input.selectedTemplate,
      schemaVersion: input.schemaVersion,
      document: JSON.parse(JSON.stringify(input.document)),
      createdAt: now,
      updatedAt: now,
    };
    this.records.set(stored.id, stored);
    const { userId: _owner, ...rest } = stored;
    void _owner;
    return rest;
  }

  async updateOwnedCv(): Promise<CvRecordResponse | null> {
    return null;
  }

  async deleteOwnedCv(): Promise<boolean> {
    return false;
  }
}

describe('AchievementController (E2E HTTP)', () => {
  let app: INestApplication<App>;
  const userA: AuthenticatedUser = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    email: 'usera@example.test',
    accessToken: 'token-user-a',
  };
  const userB: AuthenticatedUser = {
    id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    email: 'userb@example.test',
    accessToken: 'token-user-b',
  };

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [AchievementController, CvController],
      providers: [
        AchievementService,
        {
          provide: ACHIEVEMENT_REPOSITORY,
          useClass: InMemoryAchievementRepository,
        },
        CvService,
        {
          provide: CV_REPOSITORY,
          useClass: InMemoryCvSnapshotCheckRepository,
        },
        SupabaseAuthGuard,
        {
          provide: AuthService,
          useValue: {
            verifyAccessToken: jest.fn(async (token: string) => {
              if (token === userA.accessToken) return userA;
              if (token === userB.accessToken) return userB;
              throw new UnauthorizedException({
                code: 'UNAUTHENTICATED',
                message: 'Token không hợp lệ.',
              });
            }),
          },
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureHttp(app);
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  // Kiểm tra bắt buộc Bearer token cho mọi endpoint Achievement.
  it('từ chối HTTP 401 khi thiếu hoặc sai access token', async () => {
    const missingRes = await request(app.getHttpServer()).get(
      '/api/v1/achievements',
    );
    expect(missingRes.status).toBe(401);
    expect(missingRes.body.code).toBe('UNAUTHENTICATED');

    const invalidRes = await request(app.getHttpServer())
      .post('/api/v1/achievements')
      .set('Authorization', 'Bearer token-sai')
      .send({ title: 'Unauthorized' });
    expect(invalidRes.status).toBe(401);
  });

  // Kiểm tra CRUD đầy đủ, lọc query, biên Unicode và từ chối dữ liệu sai DTO/ràng buộc chéo.
  it('hỗ trợ CRUD Achievement đầy đủ, lọc query và kiểm tra validation biên', async () => {
    // 1. Tạo tối giản tương thích form FE (title + description).
    const minimalRes = await request(app.getHttpServer())
      .post('/api/v1/achievements')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        title: 'Giải Nhất Cuộc Thi Sinh Viên NCKH',
        description: 'Nghiên cứu phân tích văn bản.',
      });
    expect(minimalRes.status).toBe(201);
    expect(minimalRes.body.itemType).toBeNull();
    expect(minimalRes.body.sourceType).toBe('manual');
    expect(minimalRes.body.personalContribution).toBeNull();
    expect(minimalRes.body.techStack).toEqual([]);
    expect(minimalRes.body).not.toHaveProperty('user_id');

    // 2. Tạo mục GitHub đầy đủ và biên title 255 code points ngoài BMP.
    const emojiTitle = '🚀'.repeat(255);
    const githubRes = await request(app.getHttpServer())
      .post('/api/v1/achievements')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        title: emojiTitle,
        description: 'Dự án tuyển dụng sinh viên.',
        itemType: 'project',
        sourceType: 'github',
        githubRepoUrl: 'https://github.com/example/hireus-tools',
        repoDescriptionRaw: 'README gốc của repository.',
        role: 'Backend Developer',
        techStack: ['NestJS', 'TypeScript', 'NestJS'],
        startDate: '2026-09-01',
        endDate: '2026-12-14',
      });
    expect(githubRes.status).toBe(201);
    expect(githubRes.body.title).toBe(emojiTitle);
    expect(githubRes.body.techStack).toEqual(['NestJS', 'TypeScript']);
    expect(githubRes.body.personalContribution).toBeNull();

    // 3. Lọc theo itemType & sourceType.
    const filteredList = await request(app.getHttpServer())
      .get('/api/v1/achievements?itemType=project&sourceType=github')
      .set('Authorization', `Bearer ${userA.accessToken}`);
    expect(filteredList.status).toBe(200);
    expect(filteredList.body.items).toHaveLength(1);
    expect(filteredList.body.items[0].id).toBe(githubRes.body.id);

    // 4. PATCH từng phần và xóa trường nullable bằng null.
    const patchRes = await request(app.getHttpServer())
      .patch(`/api/v1/achievements/${minimalRes.body.id}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        itemType: 'award',
        personalContribution: 'Phụ trách thiết kế thực nghiệm.',
      });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.itemType).toBe('award');
    expect(patchRes.body.personalContribution).toBe(
      'Phụ trách thiết kế thực nghiệm.',
    );

    const clearRes = await request(app.getHttpServer())
      .patch(`/api/v1/achievements/${minimalRes.body.id}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ personalContribution: null, itemType: null });
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.personalContribution).toBeNull();
    expect(clearRes.body.itemType).toBeNull();

    // 5. Từ chối các payload vi phạm boundary / schema.
    const tooLongTitle = await request(app.getHttpServer())
      .post('/api/v1/achievements')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ title: '🚀'.repeat(256) });
    expect(tooLongTitle.status).toBe(400);
    expect(tooLongTitle.body.code).toBe('VALIDATION_ERROR');

    const extraUserId = await request(app.getHttpServer())
      .post('/api/v1/achievements')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ title: 'Hack Owner', userId: userB.id });
    expect(extraUserId.status).toBe(400);

    const nullNonNullable = await request(app.getHttpServer())
      .patch(`/api/v1/achievements/${minimalRes.body.id}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ title: null });
    expect(nullNonNullable.status).toBe(400);

    const badCalendarDate = await request(app.getHttpServer())
      .post('/api/v1/achievements')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({ title: 'Bad Date', startDate: '2026-02-30' });
    expect(badCalendarDate.status).toBe(400);

    const badDateOrder = await request(app.getHttpServer())
      .post('/api/v1/achievements')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        title: 'Reverse Date',
        startDate: '2026-12-01',
        endDate: '2026-11-01',
      });
    expect(badDateOrder.status).toBe(400);

    const invalidUuid = await request(app.getHttpServer())
      .get('/api/v1/achievements/not-a-uuid')
      .set('Authorization', `Bearer ${userA.accessToken}`);
    expect(invalidUuid.status).toBe(400);
    expect(invalidUuid.body.code).toBe('VALIDATION_ERROR');
  });

  // Kiểm tra cô lập hai tài khoản và bất biến bản sao thành tựu đã lưu trong CV (BR-CV-05).
  it('cô lập hoàn toàn giữa User A và User B, và giữ nguyên snapshot trong CV khi sửa hoặc xóa Achievement gốc', async () => {
    const createAch = await request(app.getHttpServer())
      .post('/api/v1/achievements')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        title: 'Thành tựu gốc A',
        description: 'Mô tả gốc tại thời điểm chèn vào CV.',
      });
    expect(createAch.status).toBe(201);
    const achId = createAch.body.id as string;

    // Tạo CV chứa bản sao snapshot từ thành tựu gốc.
    const createCv = await request(app.getHttpServer())
      .post('/api/v1/cvs')
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        title: 'CV Kiểm Thử Độc Lập Snapshot',
        selectedTemplate: 'modern-clean',
        document: {
          personalInfo: {
            fullName: 'User A',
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
          achievements: [
            {
              id: 'cv-ach-snapshot-1',
              title: createAch.body.title,
              description: createAch.body.description,
            },
          ],
        },
      });
    expect(createCv.status).toBe(201);

    // User B không thấy và không đọc/sửa/xóa được achievement của User A.
    const listB = await request(app.getHttpServer())
      .get('/api/v1/achievements')
      .set('Authorization', `Bearer ${userB.accessToken}`);
    expect(listB.status).toBe(200);
    expect(listB.body.items).toEqual([]);

    expect(
      (
        await request(app.getHttpServer())
          .get(`/api/v1/achievements/${achId}`)
          .set('Authorization', `Bearer ${userB.accessToken}`)
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app.getHttpServer())
          .patch(`/api/v1/achievements/${achId}`)
          .set('Authorization', `Bearer ${userB.accessToken}`)
          .send({ title: 'Sửa chéo' })
      ).status,
    ).toBe(404);
    expect(
      (
        await request(app.getHttpServer())
          .delete(`/api/v1/achievements/${achId}`)
          .set('Authorization', `Bearer ${userB.accessToken}`)
      ).status,
    ).toBe(404);

    // User A sửa rồi xóa Achievement gốc -> bản sao trong CV vẫn nguyên vẹn 100%.
    const patchAch = await request(app.getHttpServer())
      .patch(`/api/v1/achievements/${achId}`)
      .set('Authorization', `Bearer ${userA.accessToken}`)
      .send({
        title: 'Thành tựu đã đổi tên',
        description: 'Mô tả mới trong thư viện.',
      });
    expect(patchAch.status).toBe(200);

    const deleteAch = await request(app.getHttpServer())
      .delete(`/api/v1/achievements/${achId}`)
      .set('Authorization', `Bearer ${userA.accessToken}`);
    expect(deleteAch.status).toBe(204);

    const getCvAfter = await request(app.getHttpServer())
      .get(`/api/v1/cvs/${createCv.body.id}`)
      .set('Authorization', `Bearer ${userA.accessToken}`);
    expect(getCvAfter.status).toBe(200);
    expect(getCvAfter.body.document.achievements).toEqual([
      {
        id: 'cv-ach-snapshot-1',
        title: 'Thành tựu gốc A',
        description: 'Mô tả gốc tại thời điểm chèn vào CV.',
      },
    ]);
  });
});
