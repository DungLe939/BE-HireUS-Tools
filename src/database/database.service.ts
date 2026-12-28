import { cloudTls } from './cloud-tls';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Pool,
  type PoolClient,
  type QueryResult,
  type QueryResultRow,
} from 'pg';

/**
 * Dịch vụ quản lý kết nối PostgreSQL dùng chung cho toàn bộ Backend (NestJS).
 *
 * - `@Injectable()`: đánh dấu class này là một Service để NestJS tự tạo duy nhất
 *   1 thực thể dùng chung và "tiêm" (Dependency Injection) vào các service khác
 *   qua `constructor`, không cần tự `new DatabaseService()` ở nhiều nơi.
 * - `implements OnModuleInit, OnModuleDestroy`: đăng ký 2 hàm vòng đời của NestJS:
 *   + `onModuleInit()` tự chạy 1 lần ngay khi server khởi động xong module.
 *   + `onModuleDestroy()` tự chạy khi server tắt để đóng hồ kết nối gọn gàng.
 */
@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  // Bộ ghi log chuẩn của NestJS; tên class được in kèm đầu dòng log để dễ truy vết.
  private readonly logger = new Logger(DatabaseService.name);

  // `Pool` là hồ kết nối của thư viện `pg`: giữ sẵn các kết nối PostgreSQL để tái sử dụng qua nhiều request.
  private readonly pool: Pool;

  // NestJS tự truyền `ConfigService` (đã đọc file backend/.env) vào đây.
  // Từ khóa `private readonly` tự động tạo thuộc tính `this.configService` cho class.
  constructor(private readonly configService: ConfigService) {
    // Công tắc chọn nguồn CSDL: mặc định luôn dùng PostgreSQL local ('local') để dev an toàn;
    // khi cần nối trực tiếp lên Cloud thì đặt DB_TARGET=supabase trong backend/.env.
    const dbTarget = (
      this.configService.get<string>('DB_TARGET') || 'local'
    ).trim().toLowerCase();
    // Không chuyển nhầm sang local khi sai tên đích.
    if (!['local', 'supabase'].includes(dbTarget)) throw new Error('DB_TARGET chỉ nhận local hoặc supabase.');

    if (dbTarget === 'supabase') {
      // Dùng bộ biến SUPABASE_DB_* có sẵn trong backend/.env để nối PostgreSQL trên Supabase Cloud (bật SSL).
      // Cố định tên máy chủ để pg xác minh TLS, không nhận URI.
      const host = this.configService.get<string>('SUPABASE_DB_HOST')?.trim();
      this.pool = new Pool({
        host,
        port: Number(this.configService.get<string>('SUPABASE_DB_PORT') || '5432'),
        user: this.configService.get<string>('SUPABASE_DB_USER'),
        password: this.configService.get<string>('SUPABASE_DB_PASSWORD') ?? '',
        database: this.configService.get<string>('SUPABASE_DB_NAME') || 'postgres',
        ssl: cloudTls(host, this.configService.get<string>('SUPABASE_DB_CA_FILE'),
          this.configService.get<string>('PGSSLMODE')),
      });
    } else {
      // Dùng bộ biến LOCAL_DB_* để nối vào database local (mặc định là hireus trên 127.0.0.1:5432).
      // Dùng `||` cho host/port/user/database để tránh trường hợp chuỗi rỗng "" trong .env thành port 0.
      this.pool = new Pool({
        host: this.configService.get<string>('LOCAL_DB_HOST') || '127.0.0.1',
        port: Number(this.configService.get<string>('LOCAL_DB_PORT') || '5432'),
        user: this.configService.get<string>('LOCAL_DB_USER') || 'postgres',
        password: this.configService.get<string>('LOCAL_DB_PASSWORD') ?? '',
        database: this.configService.get<string>('LOCAL_DB_NAME') || 'hireus',
      });
    }

    // Bắt lỗi từ các kết nối đang nhàn rỗi trong pool (ví dụ DB restart hoặc rớt mạng)
    // để ghi log cảnh báo thay vì làm tiến trình Node.js bị tắt đột ngột.
    this.pool.on('error', (err) => {
      this.logger.error(
        `Lỗi kết nối nhàn rỗi trên PostgreSQL pool: ${err.message}`,
      );
    });
  }

  // Chạy 1 lần lúc bật server để kiểm tra kết nối DB ngay từ đầu (sai cấu hình sẽ báo lỗi sớm).
  async onModuleInit(): Promise<void> {
    const res = await this.pool.query<{ db: string; table_count: string }>(
      `SELECT current_database() AS db,
              count(*)::text AS table_count
       FROM information_schema.tables
       WHERE table_schema = 'public'`,
    );
    const row = res.rows[0];
    this.logger.log(
      `Đã kết nối PostgreSQL (${row.db}) — hiện có ${row.table_count} bảng trong schema public.`,
    );
  }

  // Thực thi câu lệnh SQL có tham số hóa ($1, $2...) tách biệt dữ liệu khỏi câu lệnh để chống SQL Injection.
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> {
    return this.pool.query<T>(text, params);
  }

  // Thực thi nhiều câu lệnh SQL trong cùng một transaction nguyên tử trên 1 kết nối cố định.
  // Nếu bất kỳ bước nào ném lỗi, toàn bộ thay đổi sẽ tự động ROLLBACK để tránh dữ liệu dở dang.
  async transaction<T>(
    callback: (client: PoolClient) => Promise<T>,
  ): Promise<T> {
    // Mượn riêng 1 kết nối từ hồ (Pool) để mọi câu lệnh trong callback chạy cùng phiên giao dịch.
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      // Hoàn tác toàn bộ thay đổi trong transaction trước khi ném tiếp lỗi ra ngoài.
      await client.query('ROLLBACK');
      throw error;
    } finally {
      // Bắt buộc trả kết nối về lại Pool trong mọi tình huống để không bị cạn connection.
      client.release();
    }
  }

  // Đóng toàn bộ kết nối trong `pool` khi server dừng để tránh rò rỉ kết nối.
  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
