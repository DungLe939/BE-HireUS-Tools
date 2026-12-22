import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { AuthenticatedRequest } from './auth.types';

// Bảo vệ route bằng access token Supabase gửi trong Authorization Bearer.
@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  // Guard chỉ gắn identity sau khi AuthService đã xác minh token với Supabase.
  constructor(private readonly authService: AuthService) {}

  // Từ chối thiếu/sai header và không bao giờ ghi token vào log.
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    const match =
      typeof authorization === 'string'
        ? /^Bearer\s+([^\s]+)$/i.exec(authorization.trim())
        : null;

    if (!match) {
      throw new UnauthorizedException({
        code: 'UNAUTHENTICATED',
        message: 'Cần gửi access token bằng Authorization Bearer.',
      });
    }

    request.currentUser = await this.authService.verifyAccessToken(match[1]);
    return true;
  }
}
