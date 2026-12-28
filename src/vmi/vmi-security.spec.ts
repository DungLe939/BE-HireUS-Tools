import { assertVmiSecurity } from './vmi-security';
import { TempAuthGuard, type VmiAuthenticatedRequest } from './guards/temp-auth.guard';
import type { ExecutionContext } from '@nestjs/common';

// Mỗi trường hợp chỉ dùng cấu hình giả và phục hồi môi trường sau kiểm tra.
describe('Cấu hình bảo mật VMI', () => {
  const original = process.env;
  beforeEach(() => {
    process.env = {
      NODE_ENV: 'production', VMI_AUTH_MODE: 'supabase', VMI_STORAGE_MODE: 'supabase',
      SUPABASE_URL: 'https://qa.invalid', SUPABASE_SECRET_KEY: 'synthetic-only',
    };
  });
  afterEach(() => { process.env = original; });

  // Thử từng biến độc lập khi biến còn lại đúng.
  for (const key of ['VMI_AUTH_MODE', 'VMI_STORAGE_MODE']) {
    it.each([undefined, '', ' ', 'temp', 'memory', 'unexpected'])('chặn ' + key + ' = %s', value => {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
      expect(assertVmiSecurity).toThrow(key);
    });
  }

  // Không khởi tạo AI hoặc gọi mạng để kiểm tra cấu hình.
  it('chấp nhận hai chế độ Supabase tường minh', () => {
    expect(assertVmiSecurity).not.toThrow();
  });
  it('chặn kho chưa cấu hình và không lộ khóa', () => {
    delete process.env.SUPABASE_URL;
    expect(assertVmiSecurity).toThrow(/not configured/);
    expect(assertVmiSecurity).not.toThrow(/synthetic-only/);
  });
  it('từ chối thiếu khóa kho', () => {
    delete process.env.SUPABASE_SECRET_KEY;
    expect(assertVmiSecurity).toThrow();
  });
  it('từ chối HTTP kể cả loopback trong production', () => {
    process.env.SUPABASE_URL = 'http://localhost';
    expect(assertVmiSecurity).toThrow(/HTTPS/);
  });

  // Header thử nghiệm chỉ có hiệu lực trong test.
  it.each(['development', 'test', 'production'])('kiểm tra guard tạm trong %s', mode => {
    process.env.NODE_ENV = mode;
    process.env.VMI_STORAGE_MODE = 'memory';
    process.env.VMI_AUTH_MODE = 'temp';
    const req = { headers: { 'x-mock-user-id': 'test-a' } } as unknown as VmiAuthenticatedRequest;
    const ctx = { switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
    if (mode === 'production') {
      expect(() => new TempAuthGuard().canActivate(ctx)).toThrow();
      return;
    }
    expect(assertVmiSecurity).not.toThrow();
    expect(new TempAuthGuard().canActivate(ctx)).toBe(true);
    expect(req.userId).toBe(mode === 'test' ? 'test-a' : 'vmi-mock-user');
  });
});
