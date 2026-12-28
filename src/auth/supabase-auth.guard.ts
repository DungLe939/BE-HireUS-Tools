import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthService } from './auth.service';
import type {
  AuthenticatedRequest,
  AuthenticatedUser,
} from './auth.types';

// Token DI tùy chọn cho unit/E2E test của Job Matching khi cần thay verifier mà không nối Supabase.
export const SUPABASE_TOKEN_VERIFIER = Symbol('SUPABASE_TOKEN_VERIFIER');

// Hợp đồng verifier cho mock test; thực thi thật mặc định đi qua AuthService.verifyAccessToken().
export interface SupabaseTokenVerifier {
  verifyToken(accessToken: string): Promise<AuthenticatedUser | null>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BEARER_HEADER_REGEX = /^Bearer\s+([^\s]+)$/i;

/**
 * Guard xác thực dùng chung cho Backend:
 * 1. Luồng chính: mọi request có Authorization phải qua Bearer JWT (AuthService.getClaims hoặc tokenVerifier mock),
 *    tuyệt đối không fallback sang dev header khi Bearer header sai hoặc thiếu token.
 * 2. Luồng phụ cho dev local (tương thích Job Matching trên origin/main): chỉ bật khi NODE_ENV === 'development',
 *    ALLOW_DEV_AUTH_HEADER=true và không gửi header Authorization; gắn authSource='dev_header' (không có accessToken).
 */
@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  private readonly configService?: ConfigService;
  private readonly authService?: AuthService;

  // Hỗ trợ cả chữ ký DI đầy đủ (ConfigService, tokenVerifier?, AuthService) và unit test cũ truyền trực tiếp AuthService.
  constructor(
    @Optional()
    configOrAuthService?: ConfigService | AuthService,
    @Optional()
    @Inject(SUPABASE_TOKEN_VERIFIER)
    private readonly tokenVerifier?: SupabaseTokenVerifier,
    @Optional()
    authServiceParam?: AuthService,
  ) {
    if (
      configOrAuthService &&
      typeof (configOrAuthService as AuthService).verifyAccessToken === 'function'
    ) {
      this.authService = configOrAuthService as AuthService;
    } else {
      this.configService = configOrAuthService as ConfigService | undefined;
      this.authService = authServiceParam;
    }
  }

  // Từ chối token sai/hết hạn và không bao giờ ghi token hay key ra log.
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const rawAuthorization = this.readSingleHeader(request.headers.authorization);

    // Nếu client đã gửi Authorization header (kể cả chuỗi rỗng/sai định dạng), luôn đi nhánh Bearer và chặn fallback.
    if (rawAuthorization !== undefined) {
      const match = BEARER_HEADER_REGEX.exec(rawAuthorization.trim());
      if (!match) {
        throw new UnauthorizedException({
          code: 'UNAUTHENTICATED',
          message: 'Cần gửi access token bằng Authorization Bearer.',
        });
      }

      const identity = await this.verifyBearerToken(match[1]);
      request.currentUser = identity;
      request.user = identity;
      return true;
    }

    // Luồng dev local chỉ dành cho module không dùng Supabase RLS khi bật opt-in tường minh ở NODE_ENV === 'development'.
    // Không mặc định coi NODE_ENV rỗng là 'development' để tránh bỏ qua xác thực nếu thiếu cấu hình môi trường.
    const nodeEnv = (
      this.configService?.get<string>('NODE_ENV') ??
      process.env.NODE_ENV ??
      ''
    )
      .trim()
      .toLowerCase();
    const allowDevHeader =
      (this.configService?.get<string>('ALLOW_DEV_AUTH_HEADER') ?? '')
        .trim()
        .toLowerCase() === 'true';

    if (nodeEnv === 'development' && allowDevHeader) {
      const devUserId = this.readSingleHeader(request.headers['x-dev-user-id']);
      if (devUserId !== undefined) {
        const trimmedId = devUserId.trim();
        if (!UUID_REGEX.test(trimmedId)) {
          throw new UnauthorizedException({
            code: 'UNAUTHENTICATED',
            message: 'Header x-dev-user-id phải là một UUID hợp lệ.',
          });
        }

        const devIdentity: AuthenticatedUser = {
          id: trimmedId,
          email: null,
          authSource: 'dev_header',
        };
        request.currentUser = devIdentity;
        request.user = devIdentity;
        return true;
      }
    }

    throw new UnauthorizedException({
      code: 'UNAUTHENTICATED',
      message: 'Cần gửi access token bằng Authorization Bearer.',
    });
  }

  // Chuẩn hóa giá trị header đơn; trả undefined nếu header thực sự vắng mặt.
  private readSingleHeader(
    value: string | string[] | undefined,
  ): string | undefined {
    if (typeof value === 'string') {
      return value;
    }
    if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string') {
      return value[0];
    }
    return undefined;
  }

  // Ưu tiên tokenVerifier nếu được truyền trong test; thực tế chạy qua AuthService.verifyAccessToken() để lấy claims + accessToken RLS.
  private async verifyBearerToken(
    accessToken: string,
  ): Promise<AuthenticatedUser> {
    if (this.tokenVerifier) {
      const verified = await this.tokenVerifier.verifyToken(accessToken);
      if (!verified) {
        throw new UnauthorizedException({
          code: 'UNAUTHENTICATED',
          message: 'Access token không hợp lệ hoặc đã hết hạn.',
        });
      }

      return {
        ...verified,
        authSource: verified.authSource ?? 'supabase_jwt',
      };
    }

    if (!this.authService) {
      throw new ServiceUnavailableException({
        code: 'AUTH_PROVIDER_UNAVAILABLE',
        message: 'Không thể xác minh phiên đăng nhập lúc này.',
      });
    }

    const identity = await this.authService.verifyAccessToken(accessToken);
    return {
      ...identity,
      authSource: identity.authSource ?? 'supabase_jwt',
    };
  }
}
