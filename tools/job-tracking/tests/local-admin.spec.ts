import { isLocalRequest, localAdminEnabled } from '../src/app/job-tracking/local-admin';

// Kiểm tra quyền chạy tác vụ trên máy chủ trước khi gọi tiến trình Python.
describe('Quản trị Job Tracking', () => {
  // Chỉ yêu cầu ghi cùng nguồn mới có thể khởi động tác vụ.
  it.each([
    ['127.0.0.1:3000', 'http://127.0.0.1:3000', true],
    ['localhost:3000', 'http://localhost:3001', false],
    ['localhost', 'https://other.invalid', false],
    ['localhost.invalid', 'http://localhost.invalid', false],
  ] as const)('kiểm tra host %s và origin %s', (host, origin, allowed) => {
    const request = new Request('http://localhost/', { headers: { host, origin } });
    expect(isLocalRequest(request, true)).toBe(allowed);
  });

  // Trình duyệt có thể bỏ Origin khi đọc tiến độ.
  it('yêu cầu Origin khi ghi', () => {
    const request = new Request('http://localhost/', { headers: { host: 'localhost' } });
    expect(isLocalRequest(request)).toBe(true);
    expect(isLocalRequest(request, true)).toBe(false);
  });

  // Cờ quản trị không có hiệu lực khi chạy bản production.
  it('tắt quản trị trong production', () => {
    const original = process.env;
    try {
      process.env = { ...original, NODE_ENV: 'production', HIREUS_LOCAL_ADMIN: '1' };
      expect(localAdminEnabled()).toBe(false);
    } finally {
      process.env = original;
    }
  });
});
