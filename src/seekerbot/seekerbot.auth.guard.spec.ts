import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { SeekerBotAccessGuard } from './seekerbot.auth.guard';

// Kiểm tra bypass dev riêng SeekerBot và đảm bảo token sai vẫn đi qua Auth guard.
describe('SeekerBotAccessGuard', () => {
  let values: Record<string, string | undefined>;
  let supabaseAuthGuard: { canActivate: jest.Mock };
  let guard: SeekerBotAccessGuard;

  // Tạo ExecutionContext giả chỉ chứa header cần thiết cho quyết định guard.
  function createContext(
    authorization?: string,
    remoteAddress = '127.0.0.1',
  ): ExecutionContext {
    const request = { headers: { authorization }, socket: { remoteAddress } };
    return {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  // Dùng cấu hình riêng để test không phụ thuộc .env local.
  beforeEach(() => {
    values = {
      NODE_ENV: 'development',
      SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED: 'true',
    };
    const configService = {
      get: (key: string) => values[key],
    } as unknown as ConfigService;
    supabaseAuthGuard = { canActivate: jest.fn().mockResolvedValue(true) };
    guard = new SeekerBotAccessGuard(
      configService,
      supabaseAuthGuard as unknown as SupabaseAuthGuard,
    );
  });

  // Chỉ route SeekerBot được bypass khi flag explicit và môi trường không production.
  it('cho phép thiếu token trong development khi bật cờ', async () => {
    await expect(guard.canActivate(createContext())).resolves.toBe(true);
    expect(supabaseAuthGuard.canActivate).not.toHaveBeenCalled();
  });

  // Bypass chỉ chấp nhận loopback IPv4; địa chỉ từ mạng khác phải xác thực.
  it('từ chối bypass với request không đến từ loopback', async () => {
    supabaseAuthGuard.canActivate.mockRejectedValue(new UnauthorizedException());

    await expect(guard.canActivate(createContext(undefined, '192.0.2.10'))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(supabaseAuthGuard.canActivate).toHaveBeenCalledTimes(1);
  });

  // Địa chỉ localhost IPv6 được nhận diện tương đương localhost IPv4.
  it('cho phép thiếu token từ IPv6 loopback trong development', async () => {
    await expect(guard.canActivate(createContext(undefined, '::1'))).resolves.toBe(true);
    expect(supabaseAuthGuard.canActivate).not.toHaveBeenCalled();
  });

  // Không suy đoán local khi request không có remote address từ socket.
  it('không bypass khi thiếu địa chỉ remote', async () => {
    supabaseAuthGuard.canActivate.mockRejectedValue(new UnauthorizedException());

    await expect(guard.canActivate(createContext(undefined, ''))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(supabaseAuthGuard.canActivate).toHaveBeenCalledTimes(1);
  });

  // Production luôn yêu cầu token dù flag development bị cấu hình nhầm là true.
  it('ủy quyền Auth trong production', async () => {
    values.NODE_ENV = 'production';
    supabaseAuthGuard.canActivate.mockRejectedValue(new UnauthorizedException());

    await expect(guard.canActivate(createContext())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(supabaseAuthGuard.canActivate).toHaveBeenCalledTimes(1);
  });

  // Môi trường không được nhận diện là development cũng không được dùng bypass.
  it('không bật bypass khi NODE_ENV chưa được xác định', async () => {
    delete values.NODE_ENV;
    supabaseAuthGuard.canActivate.mockRejectedValue(new UnauthorizedException());

    await expect(guard.canActivate(createContext())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  // Header có mặt nhưng không hợp lệ không được bỏ qua nhờ dev flag.
  it('ủy quyền token đã gửi để SupabaseAuthGuard xác minh', async () => {
    supabaseAuthGuard.canActivate.mockRejectedValue(new UnauthorizedException());

    await expect(
      guard.canActivate(createContext('Bearer invalid-token')),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(supabaseAuthGuard.canActivate).toHaveBeenCalledTimes(1);
  });

  // Thiếu token bị từ chối khi dev bypass không được bật.
  it('yêu cầu Auth nếu flag dev bị tắt', async () => {
    values.SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED = 'false';
    supabaseAuthGuard.canActivate.mockRejectedValue(new UnauthorizedException());

    await expect(guard.canActivate(createContext())).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
