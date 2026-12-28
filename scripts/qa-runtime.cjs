// Harness chỉ đọc của candidate. Không dùng dotenv, DATABASE_URL hoặc guard local.
const fs = require('node:fs');
const assert = require('node:assert/strict');
let phase = 'approval-and-config';
const { Client } = require('pg');

function validateQa(config, approvedRef) {
  // Project do người dùng xác nhận và lệnh cấp phép phải trùng allowlist riêng.
  assert.match(config.projectRef, /^[a-z]{20}$/);
  assert.equal(config.userConfirmed, true);
  assert.equal(config.projectRef, approvedRef);
  assert.ok(Array.isArray(config.allowedProjectRefs) &&
    config.allowedProjectRefs.includes(config.projectRef));
  assert.equal(config.origin, 'https://' + config.projectRef + '.supabase.co');
  assert.equal(config.issuer, config.origin + '/auth/v1');
  assert.equal(config.audience, 'authenticated');
  // Phiên bản đầu chỉ nhận direct endpoint để đối chiếu độc lập với Management API.
  assert.equal(config.database.host, 'db.' + config.projectRef + '.supabase.co');
  assert.equal(config.database.port, 5432);
  assert.equal(config.database.name, 'postgres');
  assert.ok(/^[a-zA-Z0-9_]{1,63}$/.test(config.database.principal));
  assert.equal(config.expectedAuthUsers, 0);
  assert.equal(config.expectedStorageObjects, 0);
  return config;
}

// Không phản chiếu message của pg hoặc HTTP vì có thể chứa thông tin đăng nhập.
async function verifyQa(config, secret, transport = fetch) {
  const { cloudTls } = require('../dist/database/cloud-tls.js');
  assert.ok(secret.managementToken && secret.password, 'Thiếu local secret injection.');
  phase = 'management-project-identity';
  const response = await transport('https://api.supabase.com/v1/projects/' + config.projectRef, {
    headers: { Authorization: 'Bearer ' + secret.managementToken },
    redirect: 'error', signal: AbortSignal.timeout(10000),
  });
  assert.equal(response.status, 200, 'Không xác minh được project qua Management API.');
  const project = await response.json();
  assert.equal(project.ref, config.projectRef, 'Sai project identity.');
  assert.equal(project.database?.host, config.database.host, 'Sai database binding.');

  phase = 'postgres-tls-connection';
  const client = new Client({
    host: config.database.host, port: config.database.port,
    database: config.database.name, user: config.database.principal,
    password: secret.password, ssl: cloudTls(config.database.host, config.caFile),
    connectionTimeoutMillis: 10000,
    options: '-c default_transaction_read_only=on -c statement_timeout=10000 -c lock_timeout=3000',
  });
  try {
    await client.connect();
    // Xác minh socket TLS thực tế trước truy vấn đầu tiên.
    const stream = client.connection.stream;
    assert.equal(stream.encrypted, true);
    assert.equal(stream.authorized, true);
    assert.equal(stream.servername, config.database.host);
    phase = 'database-and-principal-identity';
    await client.query('BEGIN READ ONLY');
    const identity = await client.query(`SELECT current_database() AS database,
      current_user AS principal, session_user AS session_principal,
      current_setting('transaction_read_only') AS readonly,
      version() AS version`);
    const actual = identity.rows[0];
    assert.equal(actual.database, config.database.name);
    assert.equal(actual.principal, config.database.principal);
    assert.equal(actual.session_principal, config.database.principal);
    assert.equal(actual.readonly, 'on');

    // Chỉ lấy metadata và số lượng, không đọc hồ sơ hay định danh người dùng.
    phase = 'auth-schema-roles-and-state';
    const objects = await client.query(`SELECT to_regclass('auth.users')::text AS auth_users,
      to_regprocedure('auth.uid()')::text AS auth_uid`);
    assert.ok(objects.rows[0].auth_users && objects.rows[0].auth_uid);
    const roles = await client.query(`SELECT rolname,rolsuper,rolbypassrls,rolcreatedb,rolcreaterole
      FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role',current_user)`);
    const extensions = await client.query('SELECT extname,extversion FROM pg_extension ORDER BY extname');
    const tables = await client.query(`SELECT schemaname,tablename,rowsecurity FROM pg_tables
      WHERE schemaname IN ('public','auth','storage','supabase_migrations') ORDER BY 1,2`);
    const policies = await client.query(`SELECT schemaname,tablename,policyname,roles,cmd
      FROM pg_policies WHERE schemaname IN ('public','storage') ORDER BY 1,2,3`);
    const counts = await client.query(`SELECT (SELECT count(*)::int FROM auth.users) AS users,
      (SELECT count(*)::int FROM storage.objects) AS storage_objects`);
    phase = 'empty-project-state';
    assert.equal(counts.rows[0].users, 0, 'Target chưa được xác nhận trống.');
    assert.equal(counts.rows[0].storage_objects, 0, 'Storage chưa được xác nhận trống.');
    // Nếu có bảng public thì cần review nội dung tổng hợp độc lập trước mọi provisioning.
    assert.equal(tables.rows.filter(row => row.schemaname === 'public').length, 0,
      'Có bảng public. Dừng để review trạng thái migration và dữ liệu.');
    const buckets = await client.query('SELECT id,public FROM storage.buckets ORDER BY id');
    await client.query('ROLLBACK');
    return { classification: 'READ_ONLY_QA_CONNECTION_VERIFIED',
      projectRef: config.projectRef, origin: config.origin, identity: actual,
      tlsAuthorized: true, objects: objects.rows, roles: roles.rows,
      extensions: extensions.rows, tables: tables.rows, policies: policies.rows,
      counts: counts.rows, buckets: buckets.rows };
  } finally {
    await client.end();
  }
}

// Chỉ thực thi Cloud khi có flag phê duyệt tường minh. Không có chế độ ghi.
async function main() {
  try {
    assert.equal(process.argv.length, 5);
    assert.equal(process.argv[2], '--approved-readonly');
    const config = validateQa(JSON.parse(fs.readFileSync(process.argv[4], 'utf8')), process.argv[3]);
    const result = await verifyQa(config, {
      managementToken: process.env.QA_VERIFY_MANAGEMENT_TOKEN,
      password: process.env.QA_VERIFY_DB_PASSWORD,
    });
    console.log(JSON.stringify(result, null, 2));
  } catch {
    // Thất bại không in message nguồn. Chỉ báo phase tổng quát trong bản đầu.
    console.error('QA verification failed at ' + phase + '. No writes executed.');
    process.exitCode = 1;
  }
}
if (require.main === module) void main();
module.exports = { validateQa, verifyQa };
