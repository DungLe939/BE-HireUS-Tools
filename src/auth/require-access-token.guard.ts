import {
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import {
  type AuthenticatedRequest,
  requireVerifiedAccessToken,
} from './auth.types';

// Guard bổ sung cho các route dùng RLS (Profile, CV, Achievement): từ chối request thiếu accessToken thật hoặc đi qua dev_header.
@Injectable()
export class RequireAccessTokenGuard implements CanActivate {
  // Kiểm tra identity đã được SupabaseAuthGuard gắn trước đó phải mang access token JWT hợp lệ.
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const identity = request.currentUser ?? request.user;
    if (!identity) {
      requireVerifiedAccessToken({ id: '', email: null });
    }

    requireVerifiedAccessToken(identity!);
    return true;
  }
}
