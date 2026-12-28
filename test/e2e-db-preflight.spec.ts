import { createHash } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import {
  assertIsolatedE2eDatabaseIdentity,
  resolveIsolatedE2eDatabaseConfig,
  type IsolatedE2eDatabaseIdentity,
} from './e2e-db-preflight';

const validEnv: NodeJS.ProcessEnv = {
  E2E_RLS_ACL_SHA256: createHash('sha256').update('approved-acl').digest('hex'),
  E2E_CLUSTER_SYSTEM_IDENTIFIER: '1234567890123456789',
  E2E_CLUSTER_NAME: 'hireus-gr04a6-' + 'a'.repeat(32),
  E2E_AUTH_UID_SHA256: createHash('sha256').update('approved-auth-definition').digest('hex'),
  DB_TARGET: 'local',
  LOCAL_DB_HOST: '127.0.0.1',
  LOCAL_DB_PORT: '55432',
  LOCAL_DB_USER: 'hireus_gr04a6_test_runner',
  LOCAL_DB_PASSWORD: 'x',
  LOCAL_DB_NAME: 'hireus_gr04a6_test',
};

const validIdentity: IsolatedE2eDatabaseIdentity = {
  acl_definition: 'approved-acl',
  system_identifier: '1234567890123456789',
  cluster_name: 'hireus-gr04a6-' + 'a'.repeat(32),
  role_creates_db: false, role_creates_role: false, has_memberships: false,
  owns_objects: false, can_create_schema: false, can_connect_other_database: false,
  auth_definition: 'approved-auth-definition', auth_subject: null, rls_complete: true,
  database_name: 'hireus_gr04a6_test',
  user_name: 'hireus_gr04a6_test_runner',
  server_host: '127.0.0.1',
  server_port: 55432,
  role_is_superuser: false,
  role_bypasses_rls: false,
  owns_public_tables: false,
  can_connect: true,
  public_schema_usage: true,
  auth_schema_usage: true,
  auth_users_present: true,
  auth_uid_present: true,
  anon_role_present: true,
  authenticated_role_present: true,
  service_role_present: true,
};

describe('cách ly PostgreSQL cho E2E', () => {
  // Chấp nhận cấu hình rõ ràng duy nhất cho database test cục bộ và role riêng.
  it('chấp nhận đúng đích local được cấu hình tường minh', () => {
    const config = resolveIsolatedE2eDatabaseConfig(validEnv);
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(55432);
    expect(config.user).toBe('hireus_gr04a6_test_runner');
    expect(config.database).toBe('hireus_gr04a6_test');
    expect(Boolean(config.password)).toBe(true);
  });

  // Chặn Cloud target hoặc cấu hình thiếu trước khi tạo connection.
  it('từ chối Supabase và DB_TARGET chưa được đặt', () => {
    expect(() => resolveIsolatedE2eDatabaseConfig({ ...validEnv, DB_TARGET: 'supabase' })).toThrow(
      'DB_TARGET phải được đặt tường minh là local',
    );
    expect(() => resolveIsolatedE2eDatabaseConfig({ ...validEnv, DB_TARGET: undefined })).toThrow();
  });

  // Chặn mọi host ngoài loopback để test không kết nối database từ xa.
  it('từ chối host không phải loopback', () => {
    expect(() => resolveIsolatedE2eDatabaseConfig({ ...validEnv, LOCAL_DB_HOST: 'db.example.test' })).toThrow(
      'LOCAL_DB_HOST phải là 127.0.0.1',
    );
  });

  // Chặn fallback về database chia sẻ hireus hoặc tên bất kỳ ngoài test database.
  it('từ chối database hireus mặc định', () => {
    expect(() => resolveIsolatedE2eDatabaseConfig({ ...validEnv, LOCAL_DB_NAME: 'hireus' })).toThrow(
      'không cho phép fallback',
    );
  });

  // Thiếu role hoặc credential phải dừng; thông báo không chứa giá trị mật khẩu.
  it('từ chối role mặc định và credential vắng mặt', () => {
    expect(() => resolveIsolatedE2eDatabaseConfig({ ...validEnv, LOCAL_DB_USER: 'postgres' })).toThrow(
      'role riêng',
    );
    const missingPassword = { ...validEnv, LOCAL_DB_PASSWORD: undefined };
    expect(() => resolveIsolatedE2eDatabaseConfig(missingPassword)).toThrow('LOCAL_DB_PASSWORD');
  });

  // Chấp nhận identity chỉ khi database/user/endpoint đúng và role không bypass RLS hay sở hữu bảng.
  it('chấp nhận identity least-privilege đã xác minh', () => {
    const config = resolveIsolatedE2eDatabaseConfig(validEnv);
    expect(() => assertIsolatedE2eDatabaseIdentity(config, validIdentity)).not.toThrow();
  });

  // Dừng trước suite nếu kết nối đến database khác, role mạnh hoặc auth schema không đủ.
  it.each([
    { field: 'database_name', value: 'hireus' },
    { field: 'server_host', value: '192.0.2.1' },
    { field: 'role_is_superuser', value: true },
    { field: 'role_bypasses_rls', value: true },
    { field: 'owns_public_tables', value: true },
    { field: 'auth_uid_present', value: false },
    { field: 'anon_role_present', value: false },
    { field: 'system_identifier', value: '9876543210987654321' },
    { field: 'server_port', value: 5432 },
    { field: 'cluster_name', value: 'unapproved-cluster' },
    { field: 'role_creates_db', value: true },
    { field: 'role_creates_role', value: true },
    { field: 'has_memberships', value: true },
    { field: 'owns_objects', value: true },
    { field: 'can_create_schema', value: true },
    { field: 'can_connect_other_database', value: true },
    { field: 'auth_definition', value: 'stub-auth-function' },
    { field: 'auth_subject', value: 'unexpected-cached-user' },
    { field: 'rls_complete', value: false },
    { field: 'acl_definition', value: 'blanket-policy-added' },
  ])('từ chối identity không an toàn ở $field', ({ field, value }) => {
    const config = resolveIsolatedE2eDatabaseConfig(validEnv);
    const badIdentity = { ...validIdentity, [field]: value } as IsolatedE2eDatabaseIdentity;
    expect(() => assertIsolatedE2eDatabaseIdentity(config, badIdentity)).toThrow(
      'identity/privilege/schema check failed',
    );
  });
});

// Bảo vệ config và metadata thiếu trước khi khởi tạo connection.
describe('điều kiện fail-closed bổ sung', () => {
  // Row vắng mặt không được coi là identity hợp lệ.
  it('từ chối null identity', () => {
    expect(() => assertIsolatedE2eDatabaseIdentity(resolveIsolatedE2eDatabaseConfig(validEnv), null)).toThrow();
  });
  // Cấm port của service hiện có.
  it('từ chối port 5432 trong config', () => {
    expect(() => resolveIsolatedE2eDatabaseConfig({ ...validEnv, LOCAL_DB_PORT: '5432' })).toThrow();
  });
  // Thiếu nonce provenance phải dừng trước khi kết nối.
  it('từ chối cluster chưa khai báo', () => {
    expect(() => resolveIsolatedE2eDatabaseConfig({ ...validEnv, E2E_CLUSTER_NAME: undefined })).toThrow();
  });
});
