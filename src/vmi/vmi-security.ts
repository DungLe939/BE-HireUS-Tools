import { requireSupabaseConnection } from './utils/supabase-client.util';

// Chuẩn hóa môi trường để khoảng trắng hoặc khác biệt chữ hoa không bỏ qua kiểm tra.
export function isVmiProduction(): boolean {
  return process.env.NODE_ENV?.trim().toLowerCase() === 'production';
}

// Kiểm tra trước khi Nest tạo provider AI và trước khi chọn kho dữ liệu.
export function assertVmiSecurity(): void {
  if (!isVmiProduction()) return;
  for (const key of ['VMI_AUTH_MODE', 'VMI_STORAGE_MODE']) {
    if (process.env[key]?.trim().toLowerCase() !== 'supabase') {
      throw new Error(key + ' phải là supabase trong production.');
    }
  }

  // Kho phiên cần khóa máy chủ. Chỉ báo tên cấu hình, không đưa giá trị vào lỗi.
  const connection = requireSupabaseConnection();
  if (!connection.baseUrl.startsWith('https://')) {
    throw new Error('SUPABASE_URL phải dùng HTTPS trong production.');
  }
}
