import { ExecutionContext, HttpException } from '@nestjs/common';
import { SeekerBotRateLimitGuard } from './seekerbot-rate-limit.guard';

// Kiểm tra rate limit theo caller mà không cần chạy HTTP server thật.
describe('SeekerBotRateLimitGuard', () => {
  let guard: SeekerBotRateLimitGuard;

  // Tạo request giả với IP ổn định để mô phỏng một caller development.
  function createContext(ip: string): ExecutionContext {
    const request = { headers: {}, ip };
    return {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
  }

  // Mỗi test bắt đầu với cửa sổ rate limit trống.
  beforeEach(() => {
    guard = new SeekerBotRateLimitGuard();
  });

  // Tối đa năm lần gọi trong một phút được nhận; lần tiếp theo trả HTTP 429.
  it('giới hạn sáu request cùng IP trong một cửa sổ', () => {
    const context = createContext('127.0.0.1');
    for (let index = 0; index < 5; index += 1) {
      expect(guard.canActivate(context)).toBe(true);
    }

    try {
      guard.canActivate(context);
      throw new Error('Request thứ sáu phải bị giới hạn.');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
    }
  });

  // Caller khác có cửa sổ riêng để user test không làm chặn request của user khác.
  it('theo dõi caller khác biệt độc lập', () => {
    const first = createContext('127.0.0.1');
    const second = createContext('127.0.0.2');
    for (let index = 0; index < 5; index += 1) {
      guard.canActivate(first);
    }

    expect(guard.canActivate(second)).toBe(true);
  });
});
