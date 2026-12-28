import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';

// Chạy launcher thật trong thư mục trống và chặn mạng/DI bằng preload đã kiểm chứng.
describe('Hợp đồng production launcher', () => {
  it.each([undefined, '', 'development', 'test', ' Production '])('thiết lập production từ %s', value => {
    const cwd = mkdtempSync(join(tmpdir(), 'production-launch-'));
    try {
      const env: NodeJS.ProcessEnv = { SystemRoot: process.env.SystemRoot };
      if (value !== undefined) env.NODE_ENV = value;
      const child = spawnSync(process.execPath, [
        '--require', resolve('scripts/test-security-startup.cjs'),
        resolve('scripts/start-production.cjs'),
      ], { cwd, env, encoding: 'utf8', timeout: 20000 });
      expect(child.status).toBe(1);
      expect(child.stderr).toContain('VMI_AUTH_MODE phải là supabase');
      expect(child.stderr).not.toContain('UNEXPECTED_IO_OR_DI');
    } finally {
      rmdirSync(cwd);
    }
  });
});
