import {
  INestApplication,
  UnauthorizedException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { configureHttp } from '../src/common/configure-http';
import { AuthService } from '../src/auth/auth.service';
import { AuthenticatedUser } from '../src/auth/auth.types';
import { SupabaseAuthGuard } from '../src/auth/supabase-auth.guard';
import { PROFILE_REPOSITORY, ProfileRepository, StoredProfile } from '../src/profile/profile.repository';
import { ProfileController } from '../src/profile/profile.controller';
import { ProfileService } from '../src/profile/profile.service';

describe('Profile API (e2e mock)', () => {
  let app: INestApplication<App>;
  let profileRows: Map<string, StoredProfile>;
  let profileRepository: {
    findOwnedProfile: jest.Mock;
    updateOwnedProfile: jest.Mock;
  };
  let authService: { verifyAccessToken: jest.Mock };

  // Tạo HTTP app cô lập với verifier/repository giả; không kết nối project hoặc đổi dữ liệu thật.
  beforeEach(async () => {
    profileRows = new Map();
    profileRepository = {
      findOwnedProfile: jest.fn(async (userId: string) => profileRows.get(userId) ?? null),
      updateOwnedProfile: jest.fn(
        async (
          userId: string,
          _accessToken: string,
          changes: Partial<StoredProfile>,
        ) => {
          const existing = profileRows.get(userId);
          if (!existing) {
            return null;
          }
          const updated = {
            fullName: Object.prototype.hasOwnProperty.call(changes, 'fullName')
              ? changes.fullName ?? null
              : existing.fullName,
            phone: Object.prototype.hasOwnProperty.call(changes, 'phone')
              ? changes.phone ?? null
              : existing.phone,
          };
          profileRows.set(userId, updated);
          return updated;
        },
      ),
    };
    authService = {
      verifyAccessToken: jest.fn(async (accessToken: string): Promise<AuthenticatedUser> => {
        if (accessToken === 'invalid-token' || accessToken === 'expired-token') {
          throw new UnauthorizedException({
            code: 'UNAUTHENTICATED',
            message: 'Access token không hợp lệ hoặc đã hết hạn.',
          });
        }
        const id = accessToken === 'token-user-b' ? 'user-b' : 'user-a';
        return {
          id,
          email: `${id}@example.test`,
          accessToken,
        };
      }),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [ProfileController],
      providers: [
        ProfileService,
        SupabaseAuthGuard,
        { provide: AuthService, useValue: authService },
        {
          provide: PROFILE_REPOSITORY,
          useValue: profileRepository as unknown as ProfileRepository,
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    configureHttp(app);
    await app.init();
  });

  // Đóng HTTP app sau mỗi test để listener không rò sang suite khác.
  afterEach(async () => {
    await app.close();
  });

  // Route yêu cầu Bearer token; thiếu token không được gọi persistence.
  it('trả 401 khi thiếu token', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/me/profile')
      .expect(401)
      .expect(({ body }) => expect(body.code).toBe('UNAUTHENTICATED'));

    expect(profileRepository.findOwnedProfile).not.toHaveBeenCalled();
  });

  // Token sai và hết hạn đều không tạo request context hợp lệ.
  it.each(['invalid-token', 'expired-token'])('trả 401 với %s', async (token) => {
    await request(app.getHttpServer())
      .get('/api/v1/me/profile')
      .set('Authorization', `Bearer ${token}`)
      .expect(401);
    expect(profileRepository.findOwnedProfile).not.toHaveBeenCalled();
  });

  // Profile chưa có hàng vẫn trả projection có email lấy từ identity Supabase đã xác minh.
  it('trả Profile rỗng cho user mới', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-a')
      .expect(200)
      .expect({ fullName: null, email: 'user-a@example.test', phone: null });

    expect(profileRepository.findOwnedProfile).toHaveBeenCalledWith(
      'user-a',
      'token-user-a',
    );
  });

  // PATCH cập nhật đúng các trường được phép và không ghi đè email Auth.
  it('cập nhật Profile qua PATCH', async () => {
    profileRows.set('user-a', { fullName: 'Tên cũ', phone: null });

    await request(app.getHttpServer())
      .patch('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-a')
      .send({ fullName: '  Võ Minh Khoa  ', phone: ' 0900000000 ' })
      .expect(200)
      .expect({
        fullName: 'Võ Minh Khoa',
        email: 'user-a@example.test',
        phone: '0900000000',
      });
  });

  // Whitelist chặn email/ownerId để không có mass assignment hoặc giả danh người khác.
  it.each([
    { email: 'attacker@example.test' },
    { id: 'user-b', fullName: 'Tên giả' },
    { userId: 'user-b', fullName: 'Tên giả' },
    { ownerId: 'user-b', fullName: 'Tên giả' },
    { role: 'admin' },
    { fullName: 123 },
    { phone: '0'.repeat(31) },
    {},
  ])('trả 400 cho PATCH không hợp lệ: %j', async (body) => {
    await request(app.getHttpServer())
      .patch('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-a')
      .send(body)
      .expect(400)
      .expect(({ body: responseBody }) =>
        expect(responseBody.code).toBe('VALIDATION_ERROR'),
      );

    expect(profileRepository.updateOwnedProfile).not.toHaveBeenCalled();
  });

  // Kiểm thử biên phone 30 ký tự khớp PA03 user_profiles.phone varchar(30).
  it('chấp nhận phone đúng 30 ký tự', async () => {
    profileRows.set('user-a', { fullName: 'Nguyễn An', phone: null });
    const boundaryPhone = '+84-901-234-567-890-1234567890'.slice(0, 30);

    await request(app.getHttpServer())
      .patch('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-a')
      .send({ phone: boundaryPhone })
      .expect(200)
      .expect({
        fullName: 'Nguyễn An',
        email: 'user-a@example.test',
        phone: boundaryPhone,
      });
  });

  // Trigger đăng ký được kỳ vọng tạo users row; PATCH không tự INSERT nếu row bị thiếu.
  it('trả 404 khi user chưa có hàng public.users', async () => {
    await request(app.getHttpServer())
      .patch('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-a')
      .send({ fullName: 'Tên mới' })
      .expect(404)
      .expect(({ body }) => expect(body.code).toBe('PROFILE_NOT_FOUND'));

    expect(profileRepository.updateOwnedProfile).toHaveBeenCalledWith(
      'user-a',
      'token-user-a',
      { fullName: 'Tên mới' },
    );
  });

  // Hai access token khác nhau chỉ đọc hàng gắn với sub tương ứng.
  it('giữ dữ liệu tách biệt giữa hai user', async () => {
    profileRows.set('user-a', { fullName: 'A', phone: null });
    profileRows.set('user-b', { fullName: 'B', phone: null });

    await request(app.getHttpServer())
      .get('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-a')
      .expect(200)
      .expect({ fullName: 'A', email: 'user-a@example.test', phone: null });
    await request(app.getHttpServer())
      .get('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-b')
      .expect(200)
      .expect({ fullName: 'B', email: 'user-b@example.test', phone: null });

    expect(profileRepository.findOwnedProfile).toHaveBeenNthCalledWith(
      1,
      'user-a',
      'token-user-a',
    );
    expect(profileRepository.findOwnedProfile).toHaveBeenNthCalledWith(
      2,
      'user-b',
      'token-user-b',
    );
  });

  // Cập nhật riêng phone khi chưa có hàng user_profiles mở rộng vẫn trả 200 và giữ nguyên fullName.
  it('cập nhật riêng phone và giữ nguyên fullName hiện có', async () => {
    profileRows.set('user-a', { fullName: 'Nguyễn An', phone: null });

    await request(app.getHttpServer())
      .patch('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-a')
      .send({ phone: '0901234567' })
      .expect(200)
      .expect({
        fullName: 'Nguyễn An',
        email: 'user-a@example.test',
        phone: '0901234567',
      });
  });

  // Khi transaction cập nhật hai bảng lỗi/rollback ở repository, HTTP trả 503 chung không lộ chi tiết SQL.
  it('trả 503 khi transaction cập nhật hai bảng gặp lỗi storage', async () => {
    profileRows.set('user-a', { fullName: 'Nguyễn An', phone: null });
    profileRepository.updateOwnedProfile.mockRejectedValueOnce(
      new Error('rollback partial failure'),
    );

    await request(app.getHttpServer())
      .patch('/api/v1/me/profile')
      .set('Authorization', 'Bearer token-user-a')
      .send({ fullName: 'Tên mới', phone: '0900000000' })
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe('PROFILE_STORAGE_UNAVAILABLE'));
  });
});
