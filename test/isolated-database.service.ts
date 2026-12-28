import { ConfigService } from '@nestjs/config';
import { type Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { DatabaseService } from '../src/database/database.service';
import {
  assertE2eEnvironmentUnchanged, resolveIsolatedE2eDatabaseConfig,
  verifyActualE2eConnection, type IsolatedE2eDatabaseConfig,
} from './e2e-db-preflight';

// Test adapter dùng chính pool production và chặn mỗi lần checkout trước query hoặc fixture write.
export class IsolatedDatabaseService extends DatabaseService {
  private readonly isolatedConfig: IsolatedE2eDatabaseConfig;

  // Pin cấu hình trước constructor production, không phụ thuộc globalSetup hay file .env.
  constructor() {
    const config = resolveIsolatedE2eDatabaseConfig();
    const values: Record<string, string> = {
      DB_TARGET: 'local', LOCAL_DB_HOST: config.host, LOCAL_DB_PORT: String(config.port),
      LOCAL_DB_USER: config.user, LOCAL_DB_PASSWORD: config.password, LOCAL_DB_NAME: config.database,
    };
    super({ get: (name: string) => values[name] } as ConfigService);
    this.isolatedConfig = Object.freeze(config);
  }

  // Đọc pool nội bộ chỉ trong test adapter; dừng nếu production đổi tên hoặc cấu trúc pool.
  private actualPool(): Pool {
    const pool = (this as unknown as { pool?: Pool }).pool;
    if (!pool || typeof pool.connect !== 'function') throw new Error('E2E adapter: actual pool unavailable.');
    return pool;
  }

  // Xác minh đúng socket sẽ chạy SQL; trả client khi env thay đổi trước thao tác dữ liệu.
  private async checked<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    assertE2eEnvironmentUnchanged(this.isolatedConfig);
    const client = await this.actualPool().connect();
    try {
      await verifyActualE2eConnection(client, this.isolatedConfig);
      assertE2eEnvironmentUnchanged(this.isolatedConfig);
      return await operation(client);
    } finally {
      client.release();
    }
  }

  // onModuleInit đi qua cùng guard như fixture query để kiểm tra pool thực tế.
  override async onModuleInit(): Promise<void> {
    await this.query('SELECT current_database()');
  }

  // Mỗi query của app và fixture trong hai DB suites dùng client vừa được xác minh.
  override async query<T extends QueryResultRow = QueryResultRow>(
    text: string, params?: unknown[],
  ): Promise<QueryResult<T>> {
    return this.checked((client) => client.query<T>(text, params));
  }

  // Giữ transaction và rollback semantics; kiểm tra env trước commit để phát hiện mutation.
  override async transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
    return this.checked(async (client) => {
      await client.query('BEGIN');
      try {
        const result = await callback(client);
        assertE2eEnvironmentUnchanged(this.isolatedConfig);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    });
  }
}
