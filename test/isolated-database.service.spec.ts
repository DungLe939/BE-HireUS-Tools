import { Pool, type PoolClient } from 'pg';
import { IsolatedDatabaseService } from './isolated-database.service';
import * as preflight from './e2e-db-preflight';

// Mock socket và metadata để kiểm tra thứ tự guard, không mở PostgreSQL connection.
describe('IsolatedDatabaseService test adapter', () => {
  const savedEnv = { ...process.env };
  let service: IsolatedDatabaseService | undefined;
  const query = jest.fn<Promise<unknown>, unknown[]>();
  const release = jest.fn();
  const fakeClient = { query, release } as unknown as PoolClient;
  let verify: jest.SpiedFunction<typeof preflight.verifyActualE2eConnection>;

  // Mỗi test nhận cấu hình synthetic độc lập, không cần credential thật hoặc chạy SQL.
  beforeEach(() => {
    Object.assign(process.env, {
      DB_TARGET: 'local', LOCAL_DB_HOST: '127.0.0.1', LOCAL_DB_PORT: '55432',
      LOCAL_DB_NAME: 'hireus_gr04a6_test', LOCAL_DB_USER: 'hireus_gr04a6_test_runner',
      LOCAL_DB_PASSWORD: 'x', E2E_RLS_ACL_SHA256: 'a'.repeat(64), E2E_CLUSTER_SYSTEM_IDENTIFIER: '1234567890123456789', E2E_CLUSTER_NAME: 'hireus-gr04a6-' + 'a'.repeat(32),
      E2E_AUTH_UID_SHA256: 'a'.repeat(64),
    });
    query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
    release.mockClear();
    jest.spyOn(Pool.prototype, 'connect').mockResolvedValue(fakeClient as never);
    verify = jest.spyOn(preflight, 'verifyActualE2eConnection').mockResolvedValue();
    service = undefined;
  });

  // Đóng pool không có socket và khôi phục env để tránh nhiễm chéo unit suites.
  afterEach(async () => {
    if (service) await service.onModuleDestroy();
    process.env = { ...savedEnv };
    jest.restoreAllMocks();
  });

  // Provider tự kiểm tra guard ngay cả khi Jest globalSetup không chạy.
  it('alternate Jest config không bỏ qua missing env guard', () => {
    delete process.env.LOCAL_DB_PASSWORD;
    expect(() => new IsolatedDatabaseService()).toThrow('LOCAL_DB_PASSWORD');
    expect(Pool.prototype.connect).not.toHaveBeenCalled();
  });

  // PoolClient được xác minh phải chính là client chạy query của app và fixture.
  it('xác minh actual pool client trước query', async () => {
    service = new IsolatedDatabaseService();
    await service.query('SELECT 1');
    expect(verify).toHaveBeenCalledWith(fakeClient, expect.objectContaining({ port: 55432 }));
    expect(verify.mock.invocationCallOrder[0]).toBeLessThan(query.mock.invocationCallOrder[0]);
    expect(release).toHaveBeenCalledTimes(1);
  });

  // Dừng query fixture khi identity thực tế không hợp lệ.
  it('fail-closed trước write khi connection identity thất bại', async () => {
    verify.mockRejectedValue(new Error('wrong cluster'));
    service = new IsolatedDatabaseService();
    await expect(service.query('INSERT fixture')).rejects.toThrow('wrong cluster');
    expect(query).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  // Chặn env thay đổi sau constructor làm lệch database hoặc password đã pin.
  it.each(['LOCAL_DB_NAME', 'LOCAL_DB_PASSWORD', 'E2E_CLUSTER_NAME'])(
    'chặn environment mutation ở %s trước checkout', async (key) => {
      service = new IsolatedDatabaseService();
      process.env[key] = 'changed';
      await expect(service.query('INSERT fixture')).rejects.toThrow();
      expect(Pool.prototype.connect).not.toHaveBeenCalled();
    },
  );

  // Chặn mutation trong lúc await metadata trước thao tác write.
  it('kiểm tra env lần nữa sau await metadata', async () => {
    service = new IsolatedDatabaseService();
    verify.mockImplementation(async () => { process.env.LOCAL_DB_PASSWORD = 'changed'; });
    await expect(service.query('INSERT fixture')).rejects.toThrow('environment mutation');
    expect(query).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledTimes(1);
  });

  // Giữ rollback và release khi callback transaction báo lỗi.
  it('rollback và release khi transaction callback thất bại', async () => {
    service = new IsolatedDatabaseService();
    await expect(service.transaction(async () => { throw new Error('fixture failure'); })).rejects.toThrow('fixture failure');
    expect(query.mock.calls.map((call) => call[0])).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  // onModuleInit cũng đi qua actual pool verifier trước query startup.
  it('startup module sử dụng cùng guard', async () => {
    service = new IsolatedDatabaseService();
    await service.onModuleInit();
    expect(verify).toHaveBeenCalledTimes(1);
  });
});
