import {
  type ExecutionContext,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { AuthService } from './auth.service';
import {
  type AuthenticatedRequest,
  type AuthenticatedUser,
  requireVerifiedAccessToken,
} from './auth.types';
import { CurrentUser } from './current-user.decorator';
import { RequireAccessTokenGuard } from './require-access-token.guard';
import {
  SupabaseAuthGuard,
  type SupabaseTokenVerifier,
} from './supabase-auth.guard';

// Tạo ExecutionContext tối thiểu cho unit test guard và decorator mà không khởi tạo HTTP server.
function createContext(request: AuthenticatedRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

// Tạo ConfigService giả lập từ object biến môi trường cố định.
function createMockConfig(
  envMap: Record<string, string | undefined>,
): ConfigService {
  return {
    get: <T = string>(key: string): T | undefined => envMap[key] as T | undefined,
  } as ConfigService;
}

// Trích callback của custom parameter decorator @CurrentUser để kiểm thử trực tiếp offline.
function getCurrentUserFactory() {
  class TestHost {
    handle(@CurrentUser() _user: AuthenticatedUser) {}
  }
  const metadata = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    TestHost,
    'handle',
  ) as Record<string, { factory: (data: unknown, ctx: ExecutionContext) => AuthenticatedUser }>;
  const entry = Object.values(metadata)[0];
  return entry.factory;
}

describe('SupabaseAuthGuard & Shared Auth Contract', () => {
  const sampleUuid = '11111111-2222-4333-8444-555555555555';

  // Nhóm 1: Tương thích chữ ký AuthService (Khoa) và truyền accessToken cho RLS.
  describe('AuthService verification & accessToken propagation', () => {
    let authService: { verifyAccessToken: jest.Mock };
    let guard: SupabaseAuthGuard;

    beforeEach(() => {
      authService = { verifyAccessToken: jest.fn() };
      guard = new SupabaseAuthGuard(authService as unknown as AuthService);
    });

    it('từ chối 401 khi thiếu Authorization và không bật dev header', async () => {
      const request: AuthenticatedRequest = { headers: {} };

      await expect(
        guard.canActivate(createContext(request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(authService.verifyAccessToken).not.toHaveBeenCalled();
    });

    it('từ chối 401 khi header Authorization rỗng hoặc sai định dạng Bearer', async () => {
      for (const badAuth of ['', '   ', 'Basic abc', 'Bearer']) {
        const request: AuthenticatedRequest = {
          headers: { authorization: badAuth },
        };
        await expect(
          guard.canActivate(createContext(request)),
        ).rejects.toBeInstanceOf(UnauthorizedException);
      }
      expect(authService.verifyAccessToken).not.toHaveBeenCalled();
    });

    it('xác minh JWT qua AuthService và gắn cả request.currentUser lẫn request.user kèm accessToken', async () => {
      const request: AuthenticatedRequest = {
        headers: { authorization: 'Bearer signed-token' },
      };
      const verifiedUser: AuthenticatedUser = {
        id: 'user-123',
        email: 'candidate@example.test',
        accessToken: 'signed-token',
        authSource: 'supabase_jwt',
      };
      authService.verifyAccessToken.mockResolvedValue(verifiedUser);

      await expect(guard.canActivate(createContext(request))).resolves.toBe(true);
      expect(authService.verifyAccessToken).toHaveBeenCalledWith('signed-token');
      expect(request.currentUser).toEqual(verifiedUser);
      expect(request.user).toEqual(verifiedUser);
    });

    it('không gắn identity khi AuthService từ chối token sai hoặc hết hạn', async () => {
      const request: AuthenticatedRequest = {
        headers: { authorization: 'Bearer invalid-token' },
      };
      authService.verifyAccessToken.mockRejectedValue(new UnauthorizedException());

      await expect(
        guard.canActivate(createContext(request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(request.currentUser).toBeUndefined();
      expect(request.user).toBeUndefined();
    });
  });

  // Nhóm 2: Tương thích Job Matching (ConfigService + SUPABASE_TOKEN_VERIFIER + dev header cách ly).
  describe('Dev header isolation & Job Matching verifier compatibility', () => {
    it('từ chối 401 khi gửi x-dev-user-id nhưng chưa bật ALLOW_DEV_AUTH_HEADER', async () => {
      const guard = new SupabaseAuthGuard(
        createMockConfig({ NODE_ENV: 'development' }),
      );
      const request: AuthenticatedRequest = {
        headers: { 'x-dev-user-id': sampleUuid },
      };

      await expect(
        guard.canActivate(createContext(request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('chặn 401 khi NODE_ENV=production dù bật ALLOW_DEV_AUTH_HEADER=true', async () => {
      const guard = new SupabaseAuthGuard(
        createMockConfig({
          NODE_ENV: 'production',
          ALLOW_DEV_AUTH_HEADER: 'true',
        }),
      );
      const request: AuthenticatedRequest = {
        headers: { 'x-dev-user-id': sampleUuid },
      };

      await expect(
        guard.canActivate(createContext(request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    // Không cho phép dev bypass khi NODE_ENV không phải 'development' (kể cả staging, test hoặc chuỗi rỗng).
    it.each(['', 'test', 'staging'])('chặn 401 khi NODE_ENV=%p dù bật ALLOW_DEV_AUTH_HEADER=true', async (envValue) => {
      const guard = new SupabaseAuthGuard(
        createMockConfig({
          NODE_ENV: envValue,
          ALLOW_DEV_AUTH_HEADER: 'true',
        }),
      );
      const request: AuthenticatedRequest = {
        headers: { 'x-dev-user-id': sampleUuid },
      };

      await expect(
        guard.canActivate(createContext(request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('từ chối 401 khi bật dev header nhưng x-dev-user-id không phải UUID hợp lệ', async () => {
      const guard = new SupabaseAuthGuard(
        createMockConfig({
          NODE_ENV: 'development',
          ALLOW_DEV_AUTH_HEADER: 'true',
        }),
      );
      const request: AuthenticatedRequest = {
        headers: { 'x-dev-user-id': 'not-a-uuid' },
      };

      await expect(
        guard.canActivate(createContext(request)),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('cho phép dev header ở development trên SupabaseAuthGuard (không gắn accessToken) và tương thích request.user/currentUser', async () => {
      const guard = new SupabaseAuthGuard(
        createMockConfig({
          NODE_ENV: 'development',
          ALLOW_DEV_AUTH_HEADER: 'true',
        }),
      );
      const request: AuthenticatedRequest = {
        headers: { 'x-dev-user-id': sampleUuid },
      };

      await expect(guard.canActivate(createContext(request))).resolves.toBe(true);
      expect(request.user).toEqual<AuthenticatedUser>({
        id: sampleUuid,
        email: null,
        authSource: 'dev_header',
      });
      expect(request.currentUser).toEqual(request.user);
      expect(request.user?.accessToken).toBeUndefined();
    });

    it('không fallback sang x-dev-user-id khi Authorization Bearer không hợp lệ hoặc rỗng', async () => {
      const mockVerifier: SupabaseTokenVerifier = {
        verifyToken: async (token: string) =>
          token === 'valid-jwt-token'
            ? {
                id: sampleUuid,
                email: 'dung@example.com',
                authSource: 'supabase_jwt',
              }
            : null,
      };
      const guard = new SupabaseAuthGuard(
        createMockConfig({
          NODE_ENV: 'development',
          ALLOW_DEV_AUTH_HEADER: 'true',
        }),
        mockVerifier,
      );

      // Token hợp lệ qua mockVerifier giữ nguyên contract cho Job Matching.
      const validRequest: AuthenticatedRequest = {
        headers: { authorization: 'Bearer valid-jwt-token' },
      };
      await expect(
        guard.canActivate(createContext(validRequest)),
      ).resolves.toBe(true);
      expect(validRequest.user).toEqual<AuthenticatedUser>({
        id: sampleUuid,
        email: 'dung@example.com',
        authSource: 'supabase_jwt',
      });
      expect(validRequest.currentUser).toEqual(validRequest.user);

      // Bearer sai hoặc rỗng vẫn bị chặn 401 dù gửi kèm x-dev-user-id hợp lệ.
      for (const badAuth of ['Bearer invalid-token', '', 'Basic xyz']) {
        const badRequest: AuthenticatedRequest = {
          headers: {
            authorization: badAuth,
            'x-dev-user-id': sampleUuid,
          },
        };
        await expect(
          guard.canActivate(createContext(badRequest)),
        ).rejects.toBeInstanceOf(UnauthorizedException);
      }
    });

    it('trả 503 khi gửi Bearer token nhưng guard chưa có AuthService hay tokenVerifier', async () => {
      const guard = new SupabaseAuthGuard(createMockConfig({}));
      const request: AuthenticatedRequest = {
        headers: { authorization: 'Bearer some-jwt' },
      };

      await expect(
        guard.canActivate(createContext(request)),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });
  });

  // Nhóm 3: Từ chối mọi luồng RLS (Profile/CV/Achievement) nếu thiếu accessToken thật hoặc đến từ dev_header.
  describe('RequireAccessTokenGuard & RLS token enforcement', () => {
    const rlsGuard = new RequireAccessTokenGuard();

    it('cho qua khi identity có accessToken thật và authSource=supabase_jwt', () => {
      const request: AuthenticatedRequest = {
        headers: {},
        currentUser: {
          id: sampleUuid,
          email: 'khoa@example.test',
          accessToken: 'jwt-for-rls',
          authSource: 'supabase_jwt',
        },
      };

      expect(rlsGuard.canActivate(createContext(request))).toBe(true);
      expect(requireVerifiedAccessToken(request.currentUser!)).toBe('jwt-for-rls');
    });

    it('từ chối 401 đối với dev_header hoặc identity thiếu accessToken', () => {
      const devHeaderReq: AuthenticatedRequest = {
        headers: {},
        user: {
          id: sampleUuid,
          email: null,
          authSource: 'dev_header',
        },
      };
      const missingTokenReq: AuthenticatedRequest = {
        headers: {},
        user: {
          id: sampleUuid,
          email: 'user@example.test',
          authSource: 'supabase_jwt',
        },
      };
      const spoofedDevWithToken: AuthenticatedUser = {
        id: sampleUuid,
        email: null,
        accessToken: 'should-not-bypass',
        authSource: 'dev_header',
      };

      expect(() => rlsGuard.canActivate(createContext(devHeaderReq))).toThrow(
        UnauthorizedException,
      );
      expect(() => rlsGuard.canActivate(createContext(missingTokenReq))).toThrow(
        UnauthorizedException,
      );
      expect(() => requireVerifiedAccessToken(spoofedDevWithToken)).toThrow(
        UnauthorizedException,
      );
    });

    it('decorator @CurrentUser đọc được cả request.currentUser lẫn request.user và ném 401 khi thiếu', () => {
      const extractCurrentUser = getCurrentUserFactory();
      const userFromCurrent: AuthenticatedUser = {
        id: sampleUuid,
        email: 'a@example.test',
        accessToken: 'tok-a',
      };
      const userFromFallback: AuthenticatedUser = {
        id: sampleUuid,
        email: 'b@example.test',
        authSource: 'dev_header',
      };

      expect(
        extractCurrentUser(undefined, createContext({ headers: {}, currentUser: userFromCurrent })),
      ).toEqual(userFromCurrent);
      expect(
        extractCurrentUser(undefined, createContext({ headers: {}, user: userFromFallback })),
      ).toEqual(userFromFallback);
      expect(() =>
        extractCurrentUser(undefined, createContext({ headers: {} })),
      ).toThrow(UnauthorizedException);
    });
  });
});
