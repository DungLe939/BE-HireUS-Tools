// Thử allowlist bằng dữ liệu giả. Không gọi Management API hoặc database.
const { validateQa, verifyQa } = require('./qa-runtime.cjs');
const projectRef = 'abcdefghijklmnopqrst';
function config() {
  return { projectRef, userConfirmed: true, allowedProjectRefs: [projectRef],
    origin: 'https://' + projectRef + '.supabase.co',
    issuer: 'https://' + projectRef + '.supabase.co/auth/v1', audience: 'authenticated',
    database: { host: 'db.' + projectRef + '.supabase.co', port: 5432,
      name: 'postgres', principal: 'qa_verify' }, expectedAuthUsers: 0, expectedStorageObjects: 0 };
}
describe('QA project gate', () => {
  // Metadata sai phải dừng trước khi tạo kết nối PostgreSQL.
  it('chặn sai project hoặc database binding từ nguồn độc lập', async () => {
    for (const body of [
      { ref: 'zzzzzzzzzzzzzzzzzzzz', database: { host: config().database.host } },
      { ref: projectRef, database: { host: 'other.invalid' } },
    ]) {
      const transport = jest.fn().mockResolvedValue({ status: 200, json: async () => body });
      await expect(verifyQa(config(), { managementToken: 'test', password: 'test' }, transport)).rejects.toThrow();
      expect(transport).toHaveBeenCalledTimes(1);
    }
  });
  it('nhận project được xác nhận đúng với lệnh approval', () => {
    expect(validateQa(config(), projectRef)).toEqual(config());
  });
  // Chặn từng thành phần độc lập để tránh fallback do cấu hình thiếu.
  it.each(['userConfirmed', 'allowedProjectRefs', 'origin', 'issuer', 'audience', 'database',
    'expectedAuthUsers', 'expectedStorageObjects'])('chặn thiếu %s', key => {
    const value = config();
    delete (value as Record<string, unknown>)[key];
    expect(() => validateQa(value, projectRef)).toThrow();
  });
  it('chặn project, endpoint và principal ngoài allowlist', () => {
    expect(() => validateQa(config(), 'zzzzzzzzzzzzzzzzzzzz')).toThrow();
    for (const key of ['host', 'port', 'name', 'principal']) {
      const value = config();
      (value.database as Record<string, unknown>)[key] = key === 'port' ? 6543 : 'unapproved.invalid';
      expect(() => validateQa(value, projectRef)).toThrow();
    }
  });
});
export {};
