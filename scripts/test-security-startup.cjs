// Chạy sau nest build. Tiến trình con chỉ nhận cấu hình tổng hợp trong thư mục riêng.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

if (require.main !== module) {
  // Dừng ngay nếu bootstrap chạm mạng, mở cổng hoặc khởi tạo DI trước khi từ chối.
  const net = require('node:net');
  const stop = () => {
    process.stderr.write('UNEXPECTED_IO_OR_DI');
    process.exit(91);
  };
  net.Socket.prototype.connect = net.Server.prototype.listen = global.fetch = stop;
  require('node:dns').lookup = stop;
  require('pg').Pool.prototype.connect = stop;
  require('@nestjs/core').NestFactory.create = stop;
} else {
  // Cấu hình file hợp lệ để kiểm tra biến tiến trình ghi đè, chỉ dùng dữ liệu thử.
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'vmi-check-'));
  const file = path.join(dir, '.env');
  try {
    for (const key of ['VMI_AUTH_MODE', 'VMI_STORAGE_MODE']) {
      for (const value of [undefined, '', ' ', 'bad-sensitive-marker', 'temp', 'memory']) {
        const other = key === 'VMI_AUTH_MODE' ? 'VMI_STORAGE_MODE' : 'VMI_AUTH_MODE';
        fs.writeFileSync(file, other + '= SUPABASE \n' + (value === undefined ? '' : key + '=supabase\n'));
        // Không sao chép môi trường cha, thông tin kết nối hay NODE_OPTIONS.
        const env = {
          SystemRoot: process.env.SystemRoot, NODE_ENV: ' Production ',
          SUPABASE_SECRET_KEY: 'sensitive-marker', HOST: '127.0.0.1',
          ...(value === undefined ? {} : { [key]: value }),
        };
        const result = spawnSync(process.execPath, ['--require', __filename,
          path.resolve(__dirname, '../dist/main.js')], { cwd: dir, env, encoding: 'utf8', timeout: 20000 });
        const output = result.stdout + result.stderr;
        assert.equal(result.status, 1, key + ' exit=' + result.status);
        assert.ok(output.includes(key + ' phải là supabase'), key);
        assert.ok(!/sensitive-marker|UNEXPECTED_IO_OR_DI/.test(output));
        console.log(key, value === undefined ? 'missing' : 'invalid', 'PASS');
      }
    }
  } finally {
    // Chỉ dọn file thử do tiến trình vừa tạo.
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(dir);
  }
}
