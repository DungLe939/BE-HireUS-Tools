export interface SupabaseConfiguration {
  projectUrl: string;
  publishableKey: string;
  issuer: string;
  audience: string;
}

// Đọc tên biến cấu hình được phép dùng, không đưa giá trị key vào lỗi hoặc log.
export function loadSupabaseConfiguration(
  values: Record<string, string | undefined>,
): SupabaseConfiguration {
  const rawProjectUrl = values.SUPABASE_URL?.trim();
  const publishableKey =
    values.SUPABASE_PUBLISHABLE_KEY?.trim() || values.SUPABASE_ANON_KEY?.trim();

  if (!rawProjectUrl) {
    throw new Error('Thiếu biến cấu hình SUPABASE_URL.');
  }
  if (!publishableKey) {
    throw new Error(
      'Thiếu SUPABASE_PUBLISHABLE_KEY (hoặc SUPABASE_ANON_KEY tương thích cũ).',
    );
  }

  let projectUrl: URL;
  try {
    projectUrl = new URL(rawProjectUrl);
  } catch {
    throw new Error('SUPABASE_URL phải là URL tuyệt đối hợp lệ.');
  }

  if (
    !['https:', 'http:'].includes(projectUrl.protocol) ||
    (projectUrl.protocol === 'http:' &&
      !['localhost', '127.0.0.1'].includes(projectUrl.hostname)) ||
    (projectUrl.pathname !== '/' && projectUrl.pathname !== '')
  ) {
    throw new Error('SUPABASE_URL phải là origin HTTPS của project.');
  }

  const normalizedProjectUrl = projectUrl.origin;

  return {
    projectUrl: normalizedProjectUrl,
    publishableKey,
    issuer: `${normalizedProjectUrl}/auth/v1`,
    audience: values.SUPABASE_JWT_AUDIENCE?.trim() || 'authenticated',
  };
}
