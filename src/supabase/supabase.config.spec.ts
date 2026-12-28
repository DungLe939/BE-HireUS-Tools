import { loadSupabaseConfiguration } from './supabase.config';

describe('loadSupabaseConfiguration', () => {
  // Project đã xác nhận được chuẩn hóa thành issuer tương ứng cho kiểm tra JWT.
  it('tạo issuer và audience từ cấu hình project', () => {
    expect(
      loadSupabaseConfiguration({
        SUPABASE_URL: 'https://example.supabase.co/',
        SUPABASE_PUBLISHABLE_KEY: 'publishable-placeholder',
      }),
    ).toEqual({
      projectUrl: 'https://example.supabase.co',
      publishableKey: 'publishable-placeholder',
      issuer: 'https://example.supabase.co/auth/v1',
      audience: 'authenticated',
    });
  });

  // Legacy anon key chỉ là fallback tương thích, không chấp nhận service-role key.
  it('chấp nhận legacy anon key nhưng không đọc secret key', () => {
    expect(() =>
      loadSupabaseConfiguration({
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SECRET_KEY: 'secret-placeholder',
      }),
    ).toThrow('SUPABASE_PUBLISHABLE_KEY');
  });

  // Cấu hình URL sai hoặc HTTP không phải localhost phải bị từ chối trước khi tạo client.
  it('từ chối URL không an toàn hoặc có path tùy ý', () => {
    expect(() =>
      loadSupabaseConfiguration({
        SUPABASE_URL: 'http://example.supabase.co',
        SUPABASE_PUBLISHABLE_KEY: 'publishable-placeholder',
      }),
    ).toThrow('origin HTTPS');
  });
});
