import {
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { SUPABASE_CONFIG } from '../supabase/supabase.constants';
import type { SupabaseConfiguration } from '../supabase/supabase.config';
import { SupabaseService } from '../supabase/supabase.service';
import { AuthenticatedUser } from './auth.types';

// Kiểm tra các claim sau khi Supabase SDK đã xác minh chữ ký token.
@Injectable()
export class AuthService {
  // Nhận issuer/audience từ cấu hình project, không tin claim do client tự khai.
  constructor(
    private readonly supabaseService: SupabaseService,
    @Inject(SUPABASE_CONFIG)
    private readonly configuration: SupabaseConfiguration,
  ) {}

  // Trả identity chỉ khi token có chữ ký hợp lệ và đủ claim của tài khoản authenticated.
  async verifyAccessToken(accessToken: string): Promise<AuthenticatedUser> {
    let verification: Awaited<ReturnType<SupabaseService['getVerifiedClaims']>>;
    try {
      verification = await this.supabaseService.getVerifiedClaims(accessToken);
    } catch (error) {
      this.throwVerificationFailure(error);
    }

    if (verification.error) {
      this.throwVerificationFailure(verification.error);
    }

    const claims = verification.data?.claims as
      | Record<string, unknown>
      | undefined;
    const audience = claims?.aud;
    const hasExpectedAudience = Array.isArray(audience)
      ? audience.includes(this.configuration.audience)
      : audience === this.configuration.audience;
    const expiration = claims?.exp;
    const nowInSeconds = Math.floor(Date.now() / 1000);

    if (
      !claims ||
      claims.iss !== this.configuration.issuer ||
      !hasExpectedAudience ||
      typeof expiration !== 'number' ||
      expiration <= nowInSeconds ||
      claims.role !== 'authenticated' ||
      typeof claims.sub !== 'string' ||
      claims.sub.trim().length === 0
    ) {
      throw this.unauthorized();
    }

    return {
      id: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : null,
      accessToken,
      authSource: 'supabase_jwt',
    };
  }

  // Chỉ lỗi xác thực 4xx thành 401; lỗi mạng/JWKS/Auth server được báo 503 để không giả kết luận sai.
  private throwVerificationFailure(error: unknown): never {
    const status =
      typeof error === 'object' && error !== null && 'status' in error
        ? (error as { status?: unknown }).status
        : undefined;

    if (typeof status === 'number' && status >= 400 && status < 500 && status !== 429) {
      throw this.unauthorized();
    }

    throw new ServiceUnavailableException({
      code: 'AUTH_PROVIDER_UNAVAILABLE',
      message: 'Không thể xác minh phiên đăng nhập lúc này.',
    });
  }

  // Dùng một response chung để không tiết lộ claim nào khiến token bị từ chối.
  private unauthorized(): UnauthorizedException {
    return new UnauthorizedException({
      code: 'UNAUTHENTICATED',
      message: 'Access token không hợp lệ hoặc đã hết hạn.',
    });
  }
}
