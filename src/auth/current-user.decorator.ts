import {
  createParamDecorator,
  type ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

// Thông tin người dùng đã qua xác thực do SupabaseAuthGuard gắn vào request.
export interface AuthenticatedUser {
  id: string;
  email?: string | null;
  authSource: 'supabase_jwt' | 'dev_header';
}

// Mở rộng kiểu Request của Express để Controller/Decorator truy cập request.user an toàn kiểu.
export interface AuthenticatedRequest extends Request {
  user?: AuthenticatedUser;
}

/**
 * Custom Parameter Decorator `@CurrentUser()` của NestJS.
 *
 * Dùng trực tiếp trong tham số của hàm Controller (sau khi đã gắn `@UseGuards(SupabaseAuthGuard)`),
 * ví dụ: `create(@CurrentUser() user: AuthenticatedUser)`.
 * Nếu request chưa qua Guard hoặc thiếu `request.user`, decorator sẽ ném lỗi 401 Unauthorized.
 */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedUser => {
    const request = ctx.switchToHttp().getRequest<AuthenticatedRequest>();
    if (!request.user) {
      throw new UnauthorizedException('Chưa xác thực người dùng cho yêu cầu này.');
    }
    return request.user;
  },
);
