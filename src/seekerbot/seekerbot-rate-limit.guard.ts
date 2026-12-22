import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { AuthenticatedRequest } from '../auth/auth.types';

interface RateLimitRequest extends AuthenticatedRequest {
  ip?: string;
}

interface RateLimitWindow {
  count: number;
  resetAt: number;
}

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 5;
const MAX_TRACKED_KEYS = 5000;

// Giới hạn endpoint SeekerBot theo user đã xác thực hoặc IP local khi bật dev bypass.
@Injectable()
export class SeekerBotRateLimitGuard implements CanActivate {
  private readonly windows = new Map<string, RateLimitWindow>();

  // Không cần lưu rate-limit state vào DB; giới hạn áp dụng riêng trong mỗi Backend process.
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RateLimitRequest>();
    const identity = request.currentUser?.id
      ? `user:${request.currentUser.id}`
      : `ip:${request.ip ?? 'unknown'}`;
    const now = Date.now();
    this.removeExpiredWindows(now);

    const current = this.windows.get(identity);
    if (!current || current.resetAt <= now) {
      this.windows.set(identity, { count: 1, resetAt: now + WINDOW_MS });
      return true;
    }
    if (current.count >= MAX_REQUESTS_PER_WINDOW) {
      throw new HttpException(
        {
          code: 'SEEKERBOT_RATE_LIMITED',
          message: 'Đã đạt giới hạn SeekerBot tạm thời. Hãy thử lại sau một phút.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    current.count += 1;
    return true;
  }

  // Xóa cửa sổ hết hạn và dọn entry cũ nếu nhiều địa chỉ tạo mới trong thời gian ngắn.
  private removeExpiredWindows(now: number): void {
    for (const [identity, window] of this.windows) {
      if (window.resetAt <= now) {
        this.windows.delete(identity);
      }
    }

    while (this.windows.size >= MAX_TRACKED_KEYS) {
      const oldestIdentity = this.windows.keys().next().value;
      if (!oldestIdentity) {
        return;
      }
      this.windows.delete(oldestIdentity);
    }
  }
}
