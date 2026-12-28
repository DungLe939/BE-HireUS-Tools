import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { SupabaseConfiguration } from '../supabase/supabase.config';
import { SupabaseService } from '../supabase/supabase.service';
import { AuthService } from './auth.service';

const TEST_CONFIGURATION: SupabaseConfiguration = {
  projectUrl: 'https://example.supabase.co',
  publishableKey: 'publishable-placeholder',
  issuer: 'https://example.supabase.co/auth/v1',
  audience: 'authenticated',
};

// Tạo payload đã được Supabase verifier trả về để kiểm tra claim độc lập với mạng.
function createClaims(overrides: Record<string, unknown> = {}) {
  return {
    iss: TEST_CONFIGURATION.issuer,
    aud: TEST_CONFIGURATION.audience,
    exp: Math.floor(Date.now() / 1000) + 300,
    sub: 'user-123',
    role: 'authenticated',
    email: 'candidate@example.test',
    ...overrides,
  };
}

describe('AuthService', () => {
  let authService: AuthService;
  let supabaseService: { getVerifiedClaims: jest.Mock };

  // Mỗi test dùng verifier giả để không phát request ra Supabase.
  beforeEach(() => {
    supabaseService = {
      getVerifiedClaims: jest.fn(),
    };
    authService = new AuthService(
      supabaseService as unknown as SupabaseService,
      TEST_CONFIGURATION,
    );
  });

  // Chỉ trả identity sau khi verifier thành công và mọi claim bắt buộc khớp.
  it('trả current user từ claim đã xác minh', async () => {
    supabaseService.getVerifiedClaims.mockResolvedValue({
      data: { claims: createClaims() },
      error: null,
    });

    await expect(authService.verifyAccessToken('signed-test-token')).resolves.toEqual({
      id: 'user-123',
      email: 'candidate@example.test',
      accessToken: 'signed-test-token',
      authSource: 'supabase_jwt',
    });
  });

  // Supabase verifier báo signature/token không hợp lệ thì API trả 401 chung.
  it('từ chối chữ ký hoặc token không hợp lệ', async () => {
    supabaseService.getVerifiedClaims.mockResolvedValue({
      data: null,
      error: { status: 401, message: 'invalid token' },
    });

    await expect(authService.verifyAccessToken('invalid-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  // Expiration được kiểm tra tường minh sau bước xác minh chữ ký của SDK.
  it('từ chối token hết hạn', async () => {
    supabaseService.getVerifiedClaims.mockResolvedValue({
      data: { claims: createClaims({ exp: Math.floor(Date.now() / 1000) - 1 }) },
      error: null,
    });

    await expect(authService.verifyAccessToken('expired-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  // Issuer, audience, role và subject phải thuộc project/tài khoản được cấu hình.
  it.each([
    ['issuer sai', { iss: 'https://other.supabase.co/auth/v1' }],
    ['audience sai', { aud: 'anon' }],
    ['role không authenticated', { role: 'anon' }],
    ['subject trống', { sub: '' }],
  ])('từ chối claim không phù hợp: %s', async (_caseName, overrides) => {
    supabaseService.getVerifiedClaims.mockResolvedValue({
      data: { claims: createClaims(overrides) },
      error: null,
    });

    await expect(authService.verifyAccessToken('wrong-claims-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  // Lỗi mạng/JWKS/Auth server không bị trình bày nhầm thành token sai.
  it('trả 503 khi verifier không thể kết nối Supabase', async () => {
    supabaseService.getVerifiedClaims.mockRejectedValue(new TypeError('network failure'));

    await expect(authService.verifyAccessToken('unverified-token')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
