import { ServiceUnavailableException } from '@nestjs/common';

// Thông tin kết nối Supabase đã kiểm tra giao thức HTTPS an toàn phía server.
export interface SupabaseConnection {
  baseUrl: string;
  secretKey: string;
  publishableKey?: string;
}

// Đọc và kiểm tra cấu hình Supabase từ biến môi trường; không dùng HTTP thường hoặc URL chứa credential.
export function requireSupabaseConnection(requireSecret = true): SupabaseConnection {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim() ?? '';
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();

  if (!rawUrl || (requireSecret && !secretKey) || (!requireSecret && !publishableKey && !secretKey)) {
    throw new ServiceUnavailableException({
      code: 'VMI_SUPABASE_NOT_CONFIGURED',
      message: 'Supabase service is not configured.',
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ServiceUnavailableException({
      code: 'VMI_SUPABASE_NOT_CONFIGURED',
      message: 'Supabase service configuration is invalid.',
    });
  }

  // Cho phép HTTPS ở môi trường thật và loopback HTTP khi thử nghiệm cục bộ.
  const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if ((parsed.protocol !== 'https:' && !isLocalHttp) || parsed.username || parsed.password) {
    throw new ServiceUnavailableException({
      code: 'VMI_SUPABASE_NOT_CONFIGURED',
      message: 'Supabase service configuration is invalid.',
    });
  }

  return {
    baseUrl: parsed.origin,
    secretKey,
    ...(publishableKey ? { publishableKey } : {}),
  };
}

// Gọi PostgREST với service_role key ở server, chặn chuyển hướng và giới hạn timeout.
export async function supabaseRestRequest(
  path: string,
  init: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    query?: Record<string, string>;
    body?: unknown;
    prefer?: string;
    timeoutMs?: number;
  } = {},
): Promise<Response> {
  const { baseUrl, secretKey } = requireSupabaseConnection(true);
  const url = new URL(`/rest/v1/${path.replace(/^\/+/, '')}`, baseUrl);
  if (init.query) {
    for (const [key, value] of Object.entries(init.query)) {
      url.searchParams.set(key, value);
    }
  }

  const headers: Record<string, string> = {
    apikey: secretKey,
    Authorization: `Bearer ${secretKey}`,
    Accept: 'application/json',
  };
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (init.prefer) {
    headers.Prefer = init.prefer;
  }

  try {
    return await fetch(url, {
      method: init.method ?? 'GET',
      headers,
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      redirect: 'error',
      signal: AbortSignal.timeout(init.timeoutMs ?? 8000),
    });
  } catch {
    // Không đẩy URL, khóa bí mật hay chi tiết mạng nội bộ ra client.
    throw new ServiceUnavailableException({
      code: 'VMI_STORAGE_UNAVAILABLE',
      message: 'Interview storage service is temporarily unavailable.',
    });
  }
}
