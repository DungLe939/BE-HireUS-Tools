// Identity chỉ chứa claim đã xác minh; token chỉ được giữ trong request context để gọi RLS.
export interface AuthenticatedUser {
  id: string;
  email: string | null;
  accessToken: string;
}

// Request type gắn identity trong guard, không đọc userId từ query hoặc body.
export interface AuthenticatedRequest {
  headers: { authorization?: string };
  currentUser?: AuthenticatedUser;
}
