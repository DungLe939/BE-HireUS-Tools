import {
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthenticatedRequest } from './auth.types';
import { SupabaseAuthGuard } from './supabase-auth.guard';

// Tạo execution context tối thiểu để kiểm thử guard mà không cần khởi tạo HTTP server.
function createContext(request: AuthenticatedRequest): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('SupabaseAuthGuard', () => {
  let authService: { verifyAccessToken: jest.Mock };
  let guard: SupabaseAuthGuard;

  // Dùng AuthService giả để tách parsing header khỏi việc xác minh chữ ký.
  beforeEach(() => {
    authService = { verifyAccessToken: jest.fn() };
    guard = new SupabaseAuthGuard(authService as unknown as AuthService);
  });

  // Thiếu Authorization phải bị từ chối trước khi gọi Supabase verifier.
  it('từ chối khi thiếu access token', async () => {
    const request: AuthenticatedRequest = { headers: {} };

    await expect(guard.canActivate(createContext(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(authService.verifyAccessToken).not.toHaveBeenCalled();
  });

  // Chỉ chấp nhận đúng dạng Bearer và gắn user đã xác minh vào request context.
  it('xác minh token Bearer và gắn current user vào request', async () => {
    const request: AuthenticatedRequest = {
      headers: { authorization: 'Bearer signed-token' },
    };
    const currentUser = {
      id: 'user-123',
      email: 'candidate@example.test',
      accessToken: 'signed-token',
    };
    authService.verifyAccessToken.mockResolvedValue(currentUser);

    await expect(guard.canActivate(createContext(request))).resolves.toBe(true);
    expect(authService.verifyAccessToken).toHaveBeenCalledWith('signed-token');
    expect(request.currentUser).toEqual(currentUser);
  });

  // Token sai bị AuthService từ chối và không tạo identity trong request.
  it('không gắn user khi token không hợp lệ', async () => {
    const request: AuthenticatedRequest = {
      headers: { authorization: 'Bearer invalid-token' },
    };
    authService.verifyAccessToken.mockRejectedValue(new UnauthorizedException());

    await expect(guard.canActivate(createContext(request))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(request.currentUser).toBeUndefined();
  });
});
