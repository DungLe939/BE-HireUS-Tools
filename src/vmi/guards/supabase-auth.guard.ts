import {
  Injectable,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { isVmiProduction } from '../vmi-security';
import { TempAuthGuard } from './temp-auth.guard';
import type { VmiAuthenticatedRequest } from './temp-auth.guard';
import { requireSupabaseConnection } from '../utils/supabase-client.util';

// Guard xác thực cho VMI: hỗ trợ Supabase Bearer JWT khi VMI_AUTH_MODE=supabase,
// giữ nguyên TempAuthGuard cho chế độ thử nghiệm cục bộ và test tự động (VMI_AUTH_MODE=temp).
@Injectable()
export class SupabaseAuthGuard implements CanActivate {
  // Dùng @Optional để controller test độc lập không cần đăng ký thêm TempAuthGuard.
  constructor(@Optional() private readonly tempGuard: TempAuthGuard = new TempAuthGuard()) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const mode = (process.env.VMI_AUTH_MODE ?? 'temp').trim().toLowerCase();
    // Nếu cấu hình bị đổi sau startup, không cho phép quay lại danh tính tạm.
    if (mode === 'temp' && !isVmiProduction()) {
      return this.tempGuard.canActivate(context);
    }
    if (mode !== 'supabase') {
      throw new ServiceUnavailableException({
        code: 'VMI_AUTH_MISCONFIGURED',
        message: 'Authentication mode is invalid.',
      });
    }

    const request = context.switchToHttp().getRequest<VmiAuthenticatedRequest>();
    const rawHeader = request.headers.authorization;
    const match = typeof rawHeader === 'string' ? /^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i.exec(rawHeader.trim()) : null;
    if (!match) {
      throw new UnauthorizedException('Missing or invalid bearer token.');
    }

    const token = match[1];
    const { baseUrl, publishableKey, secretKey } = requireSupabaseConnection(false);
    const apiKey = publishableKey || secretKey;

    let response: Response;
    try {
      // Xác minh access token trực tiếp với Supabase Auth để bảo đảm token chưa hết hạn hoặc bị thu hồi.
      response = await fetch(new URL('/auth/v1/user', baseUrl), {
        method: 'GET',
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      throw new ServiceUnavailableException({
        code: 'VMI_AUTH_UNAVAILABLE',
        message: 'Authentication service is temporarily unavailable.',
      });
    }

    // Auth có thể trả 400 cho thông tin xác thực sai định dạng.
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      throw new UnauthorizedException('Invalid or expired access token.');
    }
    if (!response.ok) {
      throw new ServiceUnavailableException({
        code: 'VMI_AUTH_UNAVAILABLE',
        message: 'Authentication verification failed.',
      });
    }

    // Nội dung trả về lỗi hoặc bị ngắt giữa chừng cũng là lỗi dịch vụ xác thực.
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ServiceUnavailableException({
        code: 'VMI_AUTH_UNAVAILABLE',
        message: 'Authentication verification failed.',
      });
    }
    const userId = typeof body === 'object' && body !== null && typeof (body as { id?: unknown }).id === 'string'
      ? (body as { id: string }).id.trim()
      : '';
    // Chỉ nhận UUID từ Auth, không dùng định danh do trình duyệt gửi.
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(userId)) {
      throw new UnauthorizedException('Authenticated user identity is missing.');
    }

    request.userId = userId;
    return true;
  }
}
