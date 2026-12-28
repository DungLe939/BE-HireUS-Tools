import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import { DatabaseService } from './database.service';
import { cloudTls } from './cloud-tls';

// Chỉ kiểm tra tham số truyền cho pg, không tạo kết nối thật.
jest.mock('pg', () => ({ Pool: jest.fn(() => ({ on: jest.fn() })) }));
describe('TLS PostgreSQL', () => {
  // Mô phỏng cấu hình môi trường với URI trái chính sách để kiểm tra thứ tự ưu tiên.
  function options(target: string) {
    new DatabaseService(new ConfigService({
      DB_TARGET: target, SUPABASE_DB_HOST: 'db.qa.invalid', PGSSLMODE: 'verify-full',
      DATABASE_URL: 'postgres://qa.invalid/db?sslmode=disable',
      LOCAL_DB_HOST: '127.0.0.1', LOCAL_DB_PORT: '55432',
    }));
    return (Pool as unknown as jest.Mock).mock.calls.at(-1)[0];
  }
  it('giữ kết nối local riêng', () => {
    expect(options('local')).toMatchObject({ host: '127.0.0.1', port: 55432 });
    expect(options('local')).not.toHaveProperty('ssl');
  });
  it('giữ xác minh TLS dù có URI khác', () => {
    const config = options(' Supabase ');
    expect(config).toMatchObject({ host: 'db.qa.invalid', ssl: { rejectUnauthorized: true } });
    expect(config).not.toHaveProperty('connectionString');
    expect(() => options('cloud-typo')).toThrow(/DB_TARGET/);
  });
  it.each(['disable', 'prefer', 'no-verify', 'require'])('từ chối %s', mode => {
    expect(() => cloudTls('qa.invalid', undefined, mode)).toThrow(/verify-full/);
  });
  it.each([undefined, '', 'postgres://sensitive@qa.invalid/db?sslmode=disable', '/tmp/socket'])(
    'chặn host sai và che giá trị', host => {
      expect(() => cloudTls(host)).toThrow(/^SUPABASE_DB_HOST phải là tên máy chủ riêng, không dùng URI\.$/);
    });
  it('dừng nếu CA chỉ định không tồn tại hoặc sai', () => {
    for (const file of [__filename, __filename + '.missing', 'relative.pem']) {
      expect(() => cloudTls('qa.invalid', file)).toThrow(/^Không đọc được chứng chỉ CA từ SUPABASE_DB_CA_FILE\.$/);
    }
  });
});
