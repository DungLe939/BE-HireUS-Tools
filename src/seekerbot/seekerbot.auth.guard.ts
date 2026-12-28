import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isIP } from 'node:net';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import type { AuthenticatedRequest } from '../auth/auth.types';

// Chỉ nhận địa chỉ loopback từ socket; không tin header IP do client tự gửi.
function isLoopbackAddress(address: string | undefined): boolean {
  if (!address) {
    return false;
  }

  const normalizedAddress = address.toLowerCase().replace(/^::ffff:/u, '');
  if (isIP(normalizedAddress) === 4) {
    return normalizedAddress.split('.')[0] === '127';
  }

  return normalizedAddress === '::1';
}

// Cho phép bỏ Auth riêng cho route SeekerBot ở non-production khi cờ dev được bật rõ ràng.
@Injectable()
export class SeekerBotAccessGuard implements CanActivate {
  // Route vẫn ủy quyền xác minh token cho guard Supabase dùng chung khi có token.
  constructor(
    private readonly configService: ConfigService,
    private readonly supabaseAuthGuard: SupabaseAuthGuard,
  ) {}

  // Không ảnh hưởng Auth/Profile; production hoặc token sai luôn đi qua SupabaseAuthGuard.
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest & { socket?: { remoteAddress?: string } }>();
    const hasAuthorization = Boolean(request.headers.authorization?.trim());
    const isLoopbackRequest = isLoopbackAddress(request.socket?.remoteAddress);
    const nodeEnvironment =
      this.configService.get<string>('NODE_ENV') ?? process.env.NODE_ENV ?? '';
    const allowUnauthenticated =
      nodeEnvironment === 'development' &&
      this.configService
        .get<string>('SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED')
        ?.trim()
        .toLowerCase() === 'true';

    if (!hasAuthorization && allowUnauthenticated && isLoopbackRequest) {
      return true;
    }

    return this.supabaseAuthGuard.canActivate(context);
  }
}
