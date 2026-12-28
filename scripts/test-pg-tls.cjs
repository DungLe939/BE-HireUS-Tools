// Mô phỏng riêng SSLRequest và phản hồi khởi tạo PostgreSQL trên cổng loopback ngẫu nhiên.
const fs = require('node:fs');
const net = require('node:net');
const tls = require('node:tls');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { cloudTls } = require('../dist/database/cloud-tls');
const dir = fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'pg-check-'));

// Khóa và chứng chỉ dùng một lần, chỉ tạo trong thư mục tạm của phép thử.
function openssl(...args) {
  execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
}
async function verify(cert, trust, expected) {
  const context = tls.createSecureContext({ key: fs.readFileSync(dir + '/leaf.key'), cert: fs.readFileSync(dir + '/' + cert) });
  let startup = false;
  const server = net.createServer(socket => {
    // Chỉ tiếp nhận SSLRequest, không nhận mật khẩu hoặc truy vấn.
    socket.on('error', () => socket.destroy());
    socket.once('data', data => {
      assert.equal(data.toString('hex'), '0000000804d2162f');
      if (expected === 'plaintext') return socket.end('N');
      socket.write('S');
      const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: context });
      secure.on('error', () => secure.destroy());
      secure.once('data', () => {
        startup = true;
        secure.write(Buffer.from('5200000008000000005a0000000549', 'hex'));
      });
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const host = '127.0.0.1';
  const client = new Client({ host, port: server.address().port, database: 'synthetic', user: 'fixture',
    password: 'unused', connectionTimeoutMillis: 4000, ssl: cloudTls(host, trust ? dir + '/ca.pem' : undefined) });
  try {
    // Phải lỗi đúng nguyên nhân và không gửi StartupMessage nếu chứng chỉ sai.
    if (!expected) await client.connect();
    else if (expected === 'plaintext') await assert.rejects(client.connect(), /does not support SSL/i);
    else await assert.rejects(client.connect(), error => expected.test(error.code));
    assert.equal(startup, !expected);
    console.log(cert, expected || 'trusted', 'PASS');
  } finally {
    await client.end();
    server.close();
  }
}

// Tạo ba chứng chỉ có cùng CA, thay đổi SAN và hạn dùng độc lập.
async function run() {
  openssl('req','-x509','-newkey','rsa:2048','-nodes','-subj','/CN=FixtureCA','-addext','basicConstraints=critical,CA:TRUE','-days','2','-keyout','ca.key','-out','ca.pem');
  openssl('req','-new','-newkey','rsa:2048','-nodes','-subj','/CN=Fixture','-keyout','leaf.key','-out','leaf.csr');
  for (const name of ['valid','wrong','expired']) {
    fs.writeFileSync(dir + '/ext','subjectAltName=IP:' + (name === 'wrong' ? '127.0.0.2' : '127.0.0.1'));
    openssl('x509','-req','-in','leaf.csr','-CA','ca.pem','-CAkey','ca.key','-set_serial',String(['valid','wrong','expired'].indexOf(name)+1),
      '-extfile','ext','-out',name, ...(name === 'expired' ? ['-not_before','20200101000000Z','-not_after','20210101000000Z'] : ['-days','1']));
  }
  await verify('valid',true);
  await verify('valid',false,/UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER_CERT_LOCALLY|SELF_SIGNED_CERT_IN_CHAIN/);
  await verify('wrong',true,/ERR_TLS_CERT_ALTNAME_INVALID/);
  await verify('expired',true,/CERT_HAS_EXPIRED/);
  await verify('valid',true,'plaintext');
}

// Chỉ xóa các file do chính phép thử tạo ra.
run().finally(() => {
  for (const file of ['ca.key','ca.pem','leaf.key','leaf.csr','valid','expired','wrong','ext']) {
    if (fs.existsSync(dir + '/' + file)) fs.unlinkSync(dir + '/' + file);
  }
  fs.rmdirSync(dir);
});
