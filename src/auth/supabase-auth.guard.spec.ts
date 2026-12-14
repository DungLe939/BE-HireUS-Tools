import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedRequest, AuthenticatedUser } from './current-user.decorator';
import {
  SupabaseAuthGuard,
  type SupabaseTokenVerifier,
} from './supabase-auth.guard';

// Bộ test đơn vị cho SupabaseAuthGuard (chạy 100% offline bằng mock tokenVerifier và ConfigService).
describe('SupabaseAuthGuard', () => {
  const sampleUuid = '11111111-2222-4333-8444-555555555555';

  // Tạo ExecutionContext giả lập HTTP request với các header cho trước.
  function createMockContext(
    headers: Record<string, string | string[] | undefined>,
  ): { context: ExecutionContext; request: AuthenticatedRequest } {
    const request = { headers } as unknown as AuthenticatedRequest;
    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
    return { context, request };
  }

  // Tạo ConfigService giả lập từ một object biến môi trường cố định.
  function createMockConfig(envMap: Record<string, string | undefined>): ConfigService {
    return {
      get: <T = string>(key: string): T | undefined => envMap[key] as T | undefined,
    } as ConfigService;
  }

  it('từ chối 401 khi request không gửi bất kỳ header xác thực nào', async () => {
    const guard = new SupabaseAuthGuard(createMockConfig({}));
    const { context } = createMockContext({});

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối 401 khi gửi x-dev-user-id nhưng chưa bật ALLOW_DEV_AUTH_HEADER', async () => {
    const guard = new SupabaseAuthGuard(
      createMockConfig({ NODE_ENV: 'development' }),
    );
    const { context } = createMockContext({ 'x-dev-user-id': sampleUuid });

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('vẫn chặn 401 khi NODE_ENV=production dù ALLOW_DEV_AUTH_HEADER=true', async () => {
    const guard = new SupabaseAuthGuard(
      createMockConfig({
        NODE_ENV: 'production',
        ALLOW_DEV_AUTH_HEADER: 'true',
      }),
    );
    const { context } = createMockContext({ 'x-dev-user-id': sampleUuid });

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('từ chối 401 khi bật cờ dev nhưng x-dev-user-id không phải UUID hợp lệ', async () => {
    const guard = new SupabaseAuthGuard(
      createMockConfig({
        NODE_ENV: 'development',
        ALLOW_DEV_AUTH_HEADER: 'true',
      }),
    );
    const { context } = createMockContext({ 'x-dev-user-id': 'not-a-uuid' });

    await expect(guard.canActivate(context)).rejects.toThrow(UnauthorizedException);
  });

  it('cho qua và gắn request.user khi bật cờ dev và x-dev-user-id đúng định dạng UUID', async () => {
    const guard = new SupabaseAuthGuard(
      createMockConfig({
        NODE_ENV: 'development',
        ALLOW_DEV_AUTH_HEADER: 'true',
      }),
    );
    const { context, request } = createMockContext({ 'x-dev-user-id': sampleUuid });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual<AuthenticatedUser>({
      id: sampleUuid,
      email: null,
      authSource: 'dev_header',
    });
  });

  it('cho qua khi Authorization Bearer JWT hợp lệ và từ chối nếu token sai (không rơi xuống dev header)', async () => {
    const mockVerifier: SupabaseTokenVerifier = {
      verifyToken: async (token: string) => {
        if (token === 'valid-jwt-token') {
          return {
            id: sampleUuid,
            email: 'dung@example.com',
            authSource: 'supabase_jwt',
          };
        }
        return null;
      },
    };
    const guard = new SupabaseAuthGuard(
      createMockConfig({
        NODE_ENV: 'development',
        ALLOW_DEV_AUTH_HEADER: 'true',
      }),
      mockVerifier,
    );

    // Trường hợp 1: Bearer token hợp lệ -> gắn authSource = 'supabase_jwt'.
    const validRun = createMockContext({
      authorization: 'Bearer valid-jwt-token',
    });
    await expect(guard.canActivate(validRun.context)).resolves.toBe(true);
    expect(validRun.request.user).toEqual<AuthenticatedUser>({
      id: sampleUuid,
      email: 'dung@example.com',
      authSource: 'supabase_jwt',
    });

    // Trường hợp 2: Bearer token sai -> chặn 401 ngay cả khi có kèm x-dev-user-id.
    const invalidRun = createMockContext({
      authorization: 'Bearer invalid-token',
      'x-dev-user-id': sampleUuid,
    });
    await expect(guard.canActivate(invalidRun.context)).rejects.toThrow(
      UnauthorizedException,
    );
  });
});
