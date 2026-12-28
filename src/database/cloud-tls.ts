import { X509Certificate } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { ConnectionOptions } from 'node:tls';

// Chỉ nhận hostname riêng để pg đặt SNI và Node kiểm tra đúng SAN của endpoint.
export function cloudTls(host: string | undefined, caFile?: string, sslMode?: string): ConnectionOptions {
  if (!host || host.length > 253 ||
      !host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) {
    throw new Error('SUPABASE_DB_HOST phải là tên máy chủ riêng, không dùng URI.');
  }
  // Không nhận chỉ dẫn SSL yếu hơn từ môi trường libpq.
  if (sslMode && sslMode !== 'verify-full') {
    throw new Error('Cloud chỉ hỗ trợ PGSSLMODE=verify-full.');
  }
  if (!caFile) return { rejectUnauthorized: true };

  // Khi chỉ định CA, chỉ tin CA đó. Không đưa đường dẫn hoặc nội dung file vào lỗi.
  try {
    if (!isAbsolute(caFile)) throw new Error();
    const ca = new X509Certificate(readFileSync(caFile));
    if (!ca.ca) throw new Error();
    return { rejectUnauthorized: true, ca: ca.toString() };
  } catch {
    throw new Error('Không đọc được chứng chỉ CA từ SUPABASE_DB_CA_FILE.');
  }
}
