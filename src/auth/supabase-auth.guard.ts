import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AuthenticatedRequest,
  AuthenticatedUser,
} from './current-user.decorator';

// Token DI cho lớp xác thực Supabase JWT để dễ thay thế bằng bản giả (mock) khi viết unit test offline.
export const SUPABASE_TOKEN_VERIFIER = Symbol('SUPABASE_TOKEN_VERIFIER');

// Hợp đồng xác thực JWT access token; trả về thông tin người dùng nếu hợp lệ hoặc null nếu không hợp lệ.
export interface SupabaseTokenVerifier {
  verifyToken(accessToken: string): Promise<AuthenticatedUser | null>;
}

// Biểu thức chính quy kiểm tra định dạng UUID chuẩn cho header dev cục bộ.
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Biểu thức tách token sau tiền tố `Bearer ` (không phân biệt hoa/thường).
const BEARER_HEADER_REGEX = /^Bearer\s+(.+)$/i;

/**
 * Guard bảo vệ các endpoint cần đăng nhập (`@UseGuards(SupabaseAuthGuard)`).
 *
 * Luồng xử lý:
 * 1. Luồng chính: đọc `Authorization: Bearer <Supabase JWT>` và xác minh qua Supabase Auth (`auth.getUser`).
 * 2. Luồng phụ chỉ dành cho dev local: chỉ kích hoạt khi `NODE_ENV !== 'production'` và
 *    `ALLOW_DEV_AUTH_HEADER === 'true'`, cho phép truyền `x-dev-user-id: <uuid>` khi chưa có trang `/login`.
 * 3. Nếu đã gửi `Authorization: Bearer` mà token sai/hết hạn, luôn từ chối 401 (không rơi xuống dev header).
 */
@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  private readonly logger = new Logger(SupabaseAuthGuard.name);
  private readonly supabaseClient: SupabaseClient | null = null;

  constructor(
    private readonly configService: ConfigService,
    @Optional()
    @Inject(SUPABASE_TOKEN_VERIFIER)
    private readonly tokenVerifier?: SupabaseTokenVerifier,
  ) {
    // Nếu không truyền tokenVerifier riêng (chạy thật) và đã cấu hình đủ biến Supabase thì khởi tạo SDK client.
    if (!this.tokenVerifier) {
      const supabaseUrl = this.configService.get<string>('SUPABASE_URL');
      const supabaseKey =
        this.configService.get<string>('SUPABASE_SECRET_KEY') ||
        this.configService.get<string>('SUPABASE_PUBLISHABLE_KEY');

      if (supabaseUrl && supabaseKey) {
        this.supabaseClient = createClient(supabaseUrl, supabaseKey, {
          auth: {
            persistSession: false,
            autoRefreshToken: false,
          },
        });
      }
    }
  }

  // NestJS gọi hàm này trước khi đưa request vào Controller; trả true để cho đi tiếp, hoặc ném 401 để chặn.
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authHeader = this.readSingleHeader(request.headers.authorization);

    // Ưu tiên xác thực qua Authorization: Bearer <token> nếu client có gửi.
    if (authHeader) {
      const match = BEARER_HEADER_REGEX.exec(authHeader.trim());
      if (!match) {
        throw new UnauthorizedException(
          'Header Authorization không đúng định dạng Bearer token.',
        );
      }
      const token = match[1].trim();
      if (!token) {
        throw new UnauthorizedException('Thiếu access token sau tiền tố Bearer.');
      }

      const verifiedUser = await this.verifyBearerToken(token);
      if (!verifiedUser) {
        throw new UnauthorizedException(
          'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.',
        );
      }

      request.user = verifiedUser;
      return true;
    }

    // Luồng phụ cho dev local: chỉ cho phép khi không phải production và cờ ALLOW_DEV_AUTH_HEADER=true.
    const nodeEnv = (
      this.configService.get<string>('NODE_ENV') || 'development'
    ).toLowerCase();
    const allowDevHeader =
      (this.configService.get<string>('ALLOW_DEV_AUTH_HEADER') || '').toLowerCase() ===
      'true';

    if (nodeEnv !== 'production' && allowDevHeader) {
      const devUserId = this.readSingleHeader(request.headers['x-dev-user-id']);
      if (devUserId) {
        const trimmedId = devUserId.trim();
        if (!UUID_REGEX.test(trimmedId)) {
          throw new UnauthorizedException(
            'Header x-dev-user-id phải là một UUID hợp lệ.',
          );
        }

        request.user = {
          id: trimmedId,
          email: null,
          authSource: 'dev_header',
        };
        return true;
      }
    }

    throw new UnauthorizedException(
      'Vui lòng đăng nhập (thiếu header Authorization: Bearer).',
    );
  }

  // Chuẩn hóa giá trị header (Express có thể trả string hoặc string[] nếu client gửi lặp header).
  private readSingleHeader(value: string | string[] | undefined): string | null {
    if (typeof value === 'string') {
      return value;
    }
    if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string') {
      return value[0];
    }
    return null;
  }

  // Xác minh JWT bằng tokenVerifier được tiêm (khi test) hoặc qua Supabase Auth SDK (khi chạy thật).
  private async verifyBearerToken(
    accessToken: string,
  ): Promise<AuthenticatedUser | null> {
    if (this.tokenVerifier) {
      return this.tokenVerifier.verifyToken(accessToken);
    }

    if (!this.supabaseClient) {
      this.logger.warn(
        'Chưa cấu hình SUPABASE_URL / SUPABASE_*_KEY nên không thể xác minh JWT.',
      );
      return null;
    }

    try {
      const { data, error } = await this.supabaseClient.auth.getUser(accessToken);
      if (error || !data?.user) {
        return null;
      }
      return {
        id: data.user.id,
        email: data.user.email ?? null,
        authSource: 'supabase_jwt',
      };
    } catch {
      // Không log chi tiết token hay key ra console khi gọi mạng gặp lỗi.
      return null;
    }
  }
}
