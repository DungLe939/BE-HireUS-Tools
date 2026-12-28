import { UnauthorizedException } from '@nestjs/common';

// Nguồn xác thực của request: JWT Supabase hợp lệ hoặc header dev cục bộ (không dùng được cho Supabase RLS).
export type AuthSource = 'supabase_jwt' | 'dev_header';

// Identity hợp nhất cho toàn Backend: giữ id/email/authSource cho mọi phân hệ và accessToken khi đi qua JWT cho RLS.
export interface AuthenticatedUser {
  id: string;
  email: string | null;
  accessToken?: string;
  authSource?: AuthSource;
}

// Identity bắt buộc có access token Supabase hợp lệ để thực thi truy vấn và RPC theo RLS.
export interface AuthenticatedRlsUser extends AuthenticatedUser {
  accessToken: string;
}

// Request type hợp nhất hỗ trợ cả request.currentUser (CV/Profile/Achievement/SeekerBot) và request.user (Job Matching).
export interface AuthenticatedRequest {
  headers: {
    authorization?: string;
    'x-dev-user-id'?: string | string[];
    [key: string]: string | string[] | undefined;
  };
  currentUser?: AuthenticatedUser;
  user?: AuthenticatedUser;
}

// Bảo đảm luồng truy vấn RLS luôn nhận access token đã xác thực qua JWT; tuyệt đối chặn dev header hoặc token rỗng.
export function requireVerifiedAccessToken(user: AuthenticatedUser): string {
  if (
    user.authSource === 'dev_header' ||
    typeof user.accessToken !== 'string' ||
    user.accessToken.trim().length === 0
  ) {
    throw new UnauthorizedException({
      code: 'UNAUTHENTICATED',
      message: 'Thao tác này yêu cầu access token Supabase đã xác thực.',
    });
  }

  return user.accessToken;
}
