import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { SupabaseAuthGuard } from './supabase-auth.guard';
import { TempAuthGuard } from './temp-auth.guard';
import type { VmiAuthenticatedRequest } from './temp-auth.guard';

// Tạo ExecutionContext giả lập tối giản chỉ chứa HTTP request.
function mockContext(headers: Record<string, string | undefined>): {
  context: ExecutionContext;
  request: VmiAuthenticatedRequest;
} {
  const request = { headers } as unknown as VmiAuthenticatedRequest;
  const context = {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
  return { context, request };
}

// Kiểm thử SupabaseAuthGuard cho cả chế độ temp mặc định và chế độ supabase JWT thật.
describe('SupabaseAuthGuard', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
  let guard: SupabaseAuthGuard;

  beforeEach(() => {
    guard = new SupabaseAuthGuard(new TempAuthGuard());
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  // Mặc định VMI_AUTH_MODE=temp giữ nguyên hành vi TempAuthGuard cho testbed và test cũ.
  it('delegates to TempAuthGuard when VMI_AUTH_MODE is temp or unset', async () => {
    delete process.env.VMI_AUTH_MODE;
    process.env.NODE_ENV = 'test';
    const { context, request } = mockContext({ 'x-mock-user-id': 'tester-1' });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.userId).toBe('tester-1');
  });

  // Từ chối 401 khi bật chế độ supabase nhưng thiếu Authorization Bearer header.
  it('throws 401 when bearer token is missing in supabase mode', async () => {
    process.env.VMI_AUTH_MODE = 'supabase';
    const { context } = mockContext({});

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  // Xác thực thành công token hợp lệ từ Supabase Auth và gắn userId thật vào request.
  it('attaches verified Supabase user id on valid bearer token', async () => {
    process.env.VMI_AUTH_MODE = 'supabase';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';

    const fetchMock = jest.fn().mockResolvedValue(
      new Response(JSON.stringify({ id: '99999999-9999-4999-8999-999999999999' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    global.fetch = fetchMock as typeof fetch;

    const { context, request } = mockContext({ authorization: 'Bearer valid-jwt-token' });
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.userId).toBe('99999999-9999-4999-8999-999999999999');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // Từ chối 401 khi Supabase Auth báo token không hợp lệ hoặc hết hạn.
  it('throws 401 when Supabase Auth rejects token', async () => {
    process.env.VMI_AUTH_MODE = 'supabase';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    global.fetch = jest.fn().mockResolvedValue(new Response('', { status: 401 })) as typeof fetch;

    const { context } = mockContext({ authorization: 'Bearer expired-token' });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  // Trả 503 khi dịch vụ Supabase Auth gặp lỗi mạng.
  it('throws 503 when Supabase Auth is unreachable', async () => {
    process.env.VMI_AUTH_MODE = 'supabase';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
    global.fetch = jest.fn().mockRejectedValue(new Error('network error')) as typeof fetch;

    const { context } = mockContext({ authorization: 'Bearer some-token' });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
