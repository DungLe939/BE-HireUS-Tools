// Bộ kiểm thử PostgreSQL cục bộ có thể tái sử dụng bằng @electric-sql/pglite cho chuỗi migration 001 -> 002 -> 003 -> 004 -> 005.
// Xác minh đầy đủ RLS (anon/authenticated/service_role), RPC SECURITY DEFINER, constraint trigger deferred,
// đồng bộ validation giữa PostgreSQL (is_valid_cv_document_v1) với Backend (normalizeStoredCvDocument) và preflight schema-drift.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const BACKEND_ROOT = path.resolve(import.meta.dirname, '..', '..');
const MIGRATIONS_DIR = path.join(BACKEND_ROOT, 'database', 'migrations');
const DEFAULT_SCRATCH_PGLITE =
  'C:/Users/Khoa/.gemini/antigravity/brain/519464c3-06fb-4da4-a42b-f96a94800a6e/scratch/pg-tooling/node_modules/@electric-sql/pglite/dist/index.js';

// Nạp PGlite từ biến môi trường PGLITE_MODULE_PATH, gói cài trong node_modules hoặc đường dẫn scratch cục bộ.
async function loadPGlite() {
  const candidates = [
    process.env.PGLITE_MODULE_PATH,
    '@electric-sql/pglite',
    fs.existsSync(DEFAULT_SCRATCH_PGLITE) ? DEFAULT_SCRATCH_PGLITE : null,
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      const target =
        candidate.endsWith('.js') || candidate.endsWith('.mjs')
          ? pathToFileURL(path.resolve(candidate)).href
          : candidate;
      const mod = await import(target);
      if (mod?.PGlite) {
        return mod.PGlite;
      }
    } catch {
      // Thử nguồn nạp tiếp theo.
    }
  }
  throw new Error(
    'Không tìm thấy @electric-sql/pglite. Đặt PGLITE_MODULE_PATH trỏ tới dist/index.js trước khi chạy.',
  );
}

// Nạp helper chuẩn hóa và kiểm tra giới hạn payload đã biên dịch để xác minh hai chiều RPC trực tiếp <-> Backend.
function loadBackendNormalizerHelpers() {
  const normalizerPath = path.join(BACKEND_ROOT, 'dist', 'cv', 'cv.normalizer.js');
  if (!fs.existsSync(normalizerPath)) {
    throw new Error('Thiếu dist/cv/cv.normalizer.js — cần chạy `npm run build` trước khi chạy test SQL.');
  }
  const require = createRequire(import.meta.url);
  const {
    normalizeStoredCvDocument,
    assertCvDocumentPayloadConstraints,
  } = require(normalizerPath);
  if (
    typeof normalizeStoredCvDocument !== 'function' ||
    typeof assertCvDocumentPayloadConstraints !== 'function'
  ) {
    throw new Error('Không đọc được helpers từ dist/cv/cv.normalizer.js.');
  }
  return { normalizeStoredCvDocument, assertCvDocumentPayloadConstraints };
}

// Đọc file SQL trên đĩa nếu có hoặc trích nguyên văn từ git ref của nhóm khi nhánh local chưa merge 001/002.
function loadMigrationSql(filename, fallbackGitRef) {
  const fullPath = path.join(MIGRATIONS_DIR, filename);
  if (fs.existsSync(fullPath)) {
    return fs.readFileSync(fullPath, 'utf8');
  }
  if (!fallbackGitRef) {
    throw new Error(`Thiếu file migration ${fullPath}`);
  }
  return execFileSync('git', ['show', `${fallbackGitRef}:database/migrations/${filename}`], {
    cwd: BACKEND_ROOT,
    encoding: 'utf8',
  });
}

function createValidDocument() {
  return {
    personalInfo: {
      fullName: 'Nguyễn Minh An',
      headline: 'Kỹ sư Phần mềm',
      email: 'an@example.test',
      phone: '0901234567',
      location: 'TP.HCM',
    },
    summary: 'Kinh nghiệm NestJS, PostgreSQL và Next.js.',
    education: [
      {
        id: 'edu-1',
        school: 'ĐH Khoa học Tự nhiên',
        program: 'CNTT',
        period: '2022-2026',
        details: 'GPA 3.6/4.0',
      },
    ],
    experience: [
      {
        id: 'exp-1',
        organization: 'Acme Corp',
        role: 'Intern',
        period: '2025',
        description: 'Xây dựng API.',
      },
    ],
    projects: [
      {
        id: 'proj-1',
        name: 'HireUS',
        technologies: 'NestJS, PostgreSQL',
        description: 'Phân hệ CV Builder.',
      },
    ],
    skills: [{ id: 'skill-1', name: 'TypeScript' }],
    links: [{ id: 'link-1', label: 'GitHub', url: 'https://github.com/example/repo' }],
    achievements: [
      { id: 'ach-1', title: 'Giải Nhì Hackathon', description: 'Xây dựng MVP trong 24h.' },
    ],
  };
}

function createEmptyDocument() {
  return {
    personalInfo: { fullName: '', headline: '', email: '', phone: '', location: '' },
    summary: '',
    education: [],
    experience: [],
    projects: [],
    skills: [],
    links: [],
    achievements: [],
  };
}

async function expectSqlError(promiseOrFn, expectedCode, label) {
  let caught = null;
  try {
    const promise = typeof promiseOrFn === 'function' ? promiseOrFn() : promiseOrFn;
    await promise;
  } catch (err) {
    caught = err;
  }
  assert(caught, `Kỳ vọng lỗi SQL (${expectedCode}) nhưng lại thành công: ${label}`);
  if (expectedCode) {
    assert.equal(
      caught.code,
      expectedCode,
      `Sai SQLSTATE cho "${label}": nhận ${caught.code} (${caught.message})`,
    );
  }
  return caught;
}

async function withRole(db, roleName, userId, fn) {
  await db.exec('BEGIN');
  try {
    await db.exec(`SET LOCAL ROLE ${roleName}`);
    await db.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [userId || '']);
    const result = await fn();
    await db.exec('COMMIT');
    return result;
  } catch (err) {
    await db.exec('ROLLBACK').catch(() => {});
    throw err;
  }
}

const asUser = (db, userId, fn) => withRole(db, 'authenticated', userId, fn);
const asAnon = (db, fn) => withRole(db, 'anon', '', fn);
const asServiceRole = (db, fn) => withRole(db, 'service_role', '', fn);

// Khởi tạo môi trường auth.users, auth.uid() và roles chuẩn Supabase trên một instance PGlite.
async function initSupabaseStub(db) {
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS auth;
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN NOBYPASSRLS;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN NOBYPASSRLS;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN BYPASSRLS;
      END IF;
    END $$;

    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY,
      email text,
      raw_user_meta_data jsonb DEFAULT '{}'::jsonb
    );

    CREATE OR REPLACE FUNCTION auth.uid()
    RETURNS uuid
    LANGUAGE sql
    STABLE
    AS $$
      SELECT NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid;
    $$;

    GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
    GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;
  `);
}

async function main() {
  const PGlite = await loadPGlite();
  const { normalizeStoredCvDocument, assertCvDocumentPayloadConstraints } =
    loadBackendNormalizerHelpers();

  const sql001 = loadMigrationSql('001_core_job_tracking_vmi_bank.sql', 'origin/main');
  const sql002 = loadMigrationSql('002_job_matching_skill_gap.sql', 'origin/dung/job-matching-skill-gap');
  const sql003 = loadMigrationSql('003_user_profiles_auth_profile.sql');
  const sql004 = loadMigrationSql('004_cv_builder_cluster1.sql');
  const sql004b = loadMigrationSql('004b_patch_cv_rpc_postgrest_conflict_and_size.sql');
  const sql005 = loadMigrationSql('005_cross_module_cv_fks_optional.sql');

  const VALID_DOC = createValidDocument();
  const EMPTY_DOC = createEmptyDocument();
  const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const USER_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  const results = [];
  const recordPass = (name) => results.push({ name, status: 'PASS' });

  const db = new PGlite();
  await initSupabaseStub(db);

  // 1. Clean install: 001 -> 002 -> 003 -> 004 -> 005
  await db.exec(sql001);
  await db.exec(sql002);
  await db.exec(sql003);
  await db.exec(sql004);
  await db.exec(sql005);
  recordPass('1_clean_install_001_to_005');

  // 2. Xác nhận khối RLS và 4 RPC đã thực sự được cài (không bị bỏ qua).
  const procCheck = await db.query(`
    SELECT proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND proname IN ('update_own_profile', 'create_cv_with_document', 'update_cv_with_document', 'delete_owned_cv')
    ORDER BY proname
  `);
  assert.deepEqual(
    procCheck.rows.map((r) => r.proname),
    ['create_cv_with_document', 'delete_owned_cv', 'update_cv_with_document', 'update_own_profile'],
  );
  recordPass('2_rls_and_rpcs_verified_installed');

  // 3. Idempotent rerun: 003 -> 004 -> 005
  await db.exec(sql003);
  await db.exec(sql004);
  await db.exec(sql005);
  recordPass('3_idempotent_rerun_003_004_005');

  await db.query(
    `INSERT INTO auth.users (id, email, raw_user_meta_data)
     VALUES ($1, 'a@test.local', '{"full_name":"Nguyễn An"}'::jsonb),
            ($2, 'b@test.local', '{"full_name":"Trần Bình"}'::jsonb)`,
    [USER_A, USER_B],
  );
  await db.exec(`
    INSERT INTO public.job_sources (id, name, source, url)
    VALUES ('11111111-1111-4111-8111-111111111111', 'LinkedIn', 'linkedin', 'https://linkedin.com/jobs')
    ON CONFLICT DO NOTHING;
  `);

  // 4. Migration 003 tests: atomic update, rollback khi phone lỗi, column grants, varchar(30), giữ nguyên Job Tracking.
  await asUser(db, USER_A, async () => {
    const res = await db.query(
      `SELECT * FROM public.update_own_profile(true, '  Nguyễn An Updated  ', true, $1)`,
      ['012345678901234567890123456789'],
    );
    assert.equal(res.rows[0].full_name, '  Nguyễn An Updated  ');
    assert.equal(res.rows[0].phone, '012345678901234567890123456789');
  });

  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`SELECT * FROM public.update_own_profile(false, NULL, true, $1)`, ['0'.repeat(31)]),
    ),
    '22001',
    '003 reject phone > 30 chars',
  );
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`SELECT * FROM public.update_own_profile(false, NULL, false, NULL)`),
    ),
    '22023',
    '003 reject both update flags false',
  );
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`SELECT * FROM public.update_own_profile(true, 'Rollback Test Name', true, '   ')`),
    ),
    '23514',
    '003 atomic rollback on invalid phone check',
  );
  const checkA = await db.query(`SELECT full_name FROM public.users WHERE id = $1`, [USER_A]);
  assert.equal(checkA.rows[0].full_name, '  Nguyễn An Updated  ');

  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`UPDATE public.users SET job_preferences = '{"role":"hacker"}'::jsonb WHERE id = $1`, [USER_A]),
    ),
    '42501',
    '003 authenticated cannot update users.job_preferences',
  );
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`UPDATE public.user_profiles SET updated_at = '2000-01-01T00:00:00Z' WHERE user_id = $1`, [USER_A]),
    ),
    '42501',
    '003 authenticated cannot update user_profiles.updated_at',
  );
  const missingProfileRes = await asUser(db, USER_C, () =>
    db.query(`SELECT * FROM public.update_own_profile(true, 'No Row', false, NULL)`),
  );
  assert.equal(missingProfileRes.rows.length, 0);
  await asUser(db, USER_A, async () => {
    const jt = await db.query(`SELECT count(*)::int AS cnt FROM public.job_sources`);
    assert.equal(jt.rows[0].cnt, 1);
  });
  recordPass('4_migration_003_atomic_rls_grants_rollback');

  // 5. Template catalog & is_ats_friendly = NULL
  const tplRows = await asUser(db, USER_A, () =>
    db.query(`SELECT code, is_ats_friendly, is_active FROM public.cv_templates ORDER BY code`),
  );
  assert.deepEqual(
    tplRows.rows.map((r) => [r.code, r.is_ats_friendly, r.is_active]),
    [
      ['engineering-project-focused', null, true],
      ['harvard-classic', null, true],
      ['modern-clean', null, true],
    ],
  );
  recordPass('5_templates_codes_and_nullable_ats');

  // 6. CV atomic create + JSONB round-trip + invalid/inactive template
  const cvFull = await asUser(db, USER_A, async () => {
    const res = await db.query(
      `SELECT * FROM public.create_cv_with_document($1, $2, 1, $3::jsonb)`,
      ['  CV Kỹ sư Backend  ', 'modern-clean', JSON.stringify(VALID_DOC)],
    );
    return res.rows[0];
  });
  assert.equal(cvFull.title, 'CV Kỹ sư Backend');
  assert.deepEqual(normalizeStoredCvDocument(cvFull.schema_version, cvFull.content), VALID_DOC);

  const cvEmpty = await asUser(db, USER_A, async () => {
    const res = await db.query(
      `SELECT * FROM public.create_cv_with_document($1, $2, 1, $3::jsonb)`,
      ['Empty CV', 'harvard-classic', JSON.stringify(EMPTY_DOC)],
    );
    return res.rows[0];
  });
  assert.deepEqual(normalizeStoredCvDocument(cvEmpty.schema_version, cvEmpty.content), EMPTY_DOC);

  await db.exec(`
    INSERT INTO public.cv_templates (code, name, is_ats_friendly, is_active)
    VALUES ('retired-template', 'Mẫu cũ ngừng hỗ trợ', NULL, false)
    ON CONFLICT (code) DO NOTHING;
  `);
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`SELECT * FROM public.create_cv_with_document('CV bad', 'retired-template', 1, $1::jsonb)`, [JSON.stringify(EMPTY_DOC)]),
    ),
    '22023',
    '004 reject inactive template on create',
  );
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`SELECT * FROM public.create_cv_with_document('CV bad slug', 'Modern Clean!', 1, $1::jsonb)`, [JSON.stringify(EMPTY_DOC)]),
    ),
    '22023',
    '004 reject non-slug template code on create',
  );
  recordPass('6_cv_atomic_create_jsonb_roundtrip_and_template_guard');

  // 7. Toàn bộ 8 vector bypass mục 6 (direct table writes, deferred constraint triggers, inactive template keep vs switch, isolation)
  await expectSqlError(
    asUser(db, USER_A, () => db.query(`INSERT INTO public.cvs (user_id, title) VALUES ($1, 'Bypass')`, [USER_A])),
    '42501',
    'Vector 1a authenticated direct insert cvs',
  );
  await expectSqlError(
    db.exec(`BEGIN; INSERT INTO public.cvs (user_id, title) VALUES ('${USER_A}', 'Orphan parent'); COMMIT;`),
    '23514',
    'Vector 1b deferred constraint blocks orphan cvs on commit',
  );
  await expectSqlError(
    asUser(db, USER_A, () => db.query(`DELETE FROM public.cv_documents WHERE cv_id = $1`, [cvFull.id])),
    '42501',
    'Vector 2a authenticated direct delete cv_documents',
  );
  await expectSqlError(
    db.exec(`BEGIN; DELETE FROM public.cv_documents WHERE cv_id = '${cvFull.id}'; COMMIT;`),
    '23514',
    'Vector 2b deferred constraint blocks deleting cv_documents alone',
  );
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`UPDATE public.cv_documents SET content = $1::jsonb WHERE cv_id = $2`, [JSON.stringify(EMPTY_DOC), cvFull.id]),
    ),
    '42501',
    'Vector 3 authenticated direct update cv_documents content',
  );
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(`UPDATE public.cv_documents SET updated_at = '2020-01-01T00:00:00Z' WHERE cv_id = $1`, [cvFull.id]),
    ),
    '42501',
    'Vector 4 authenticated direct update updated_at',
  );
  await db.exec(`
    UPDATE public.cv_documents
    SET created_at = '1999-01-01T00:00:00Z', updated_at = '1999-01-01T00:00:00Z'
    WHERE cv_id = '${cvEmpty.id}';
  `);
  const protectedTs = await db.query(`SELECT created_at, updated_at FROM public.cv_documents WHERE cv_id = $1`, [cvEmpty.id]);
  assert(new Date(protectedTs.rows[0].created_at).getUTCFullYear() >= 2025, 'created_at immutable');
  assert(protectedTs.rows[0].updated_at > protectedTs.rows[0].created_at, 'updated_at monotonic');

  const cvRetired = await db.query(
    `WITH ins_c AS (
       INSERT INTO public.cvs (user_id, title) VALUES ($1, 'Legacy CV') RETURNING id
     )
     INSERT INTO public.cv_documents (cv_id, template_code, schema_version, content)
     SELECT id, 'engineering-project-focused', 1, $2::jsonb FROM ins_c
     RETURNING cv_id, updated_at`,
    [USER_A, JSON.stringify(EMPTY_DOC)],
  );
  await db.exec(`UPDATE public.cv_templates SET is_active = false WHERE code = 'engineering-project-focused'`);
  const sameTplUpdate = await asUser(db, USER_A, async () => {
    const res = await db.query(
      `SELECT * FROM public.update_cv_with_document($1, $2, 'Legacy CV Edited', 'engineering-project-focused', 1, $3::jsonb)`,
      [cvRetired.rows[0].cv_id, cvRetired.rows[0].updated_at, JSON.stringify(VALID_DOC)],
    );
    return res.rows[0];
  });
  assert.equal(sameTplUpdate.template_code, 'engineering-project-focused');
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(
        `SELECT * FROM public.update_cv_with_document($1, $2, 'Legacy Switch Bad', 'retired-template', 1, $3::jsonb)`,
        [cvRetired.rows[0].cv_id, sameTplUpdate.updated_at, JSON.stringify(VALID_DOC)],
      ),
    ),
    '22023',
    'Vector 7 switching to inactive template fails',
  );
  await db.exec(`UPDATE public.cv_templates SET is_active = true WHERE code = 'engineering-project-focused'`);
  recordPass('7_all_8_bypass_vectors_blocked');

  // 8. Đồng bộ validation RPC trực tiếp <-> Backend normalizer (hợp lệ đọc được qua Backend, vi phạm bị từ chối ở cả create/update)
  const docLegacyNoAchievements = { ...VALID_DOC };
  delete docLegacyNoAchievements.achievements;
  const doc128Id = createEmptyDocument();
  doc128Id.skills = [{ id: 's'.repeat(128), name: 'Exact 128' }];
  // Kiểm tra 128 Unicode code points ngoài BMP (tương đương 256 UTF-16 code units nhưng vẫn hợp lệ với 128 ký tự Unicode).
  const docEmoji128Id = createEmptyDocument();
  docEmoji128Id.skills = [{ id: '🚀'.repeat(128), name: 'Emoji 128' }];
  const docSameIdDifferentSections = createEmptyDocument();
  docSameIdDifferentSections.education = [
    { id: 'shared-1', school: 'UIT', program: 'SE', period: '2025', details: 'Ok' },
  ];
  docSameIdDifferentSections.projects = [
    { id: 'shared-1', name: 'Proj', technologies: 'TS', description: 'Same id in another section' },
  ];

  // Dựng fixture đúng chính xác 200.000 và 200.001 UTF-8 bytes khi stringify gọn (giữ summary <= 5000 ký tự).
  function createExactSizedDocument(targetBytes) {
    const doc = createEmptyDocument();
    doc.skills = Array.from({ length: 100 }, (_, i) => ({
      id: `sk-${i}`,
      name: `Skill-${i}-${'a'.repeat(100)}`,
    }));
    doc.projects = Array.from({ length: 50 }, (_, i) => ({
      id: `pr-${i}`,
      name: `Project ${i}`,
      technologies: 'TS, SQL',
      description: 'x'.repeat(3650),
    }));
    const baseBytes = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    const summaryLength = targetBytes - baseBytes;
    assert(
      summaryLength > 0 && summaryLength <= 5000,
      `summaryLength=${summaryLength} phải nằm trong (0..5000]`,
    );
    doc.summary = 's'.repeat(summaryLength);
    assert.equal(Buffer.byteLength(JSON.stringify(doc), 'utf8'), targetBytes);
    return doc;
  }

  const docExact200000Bytes = createExactSizedDocument(200_000);
  const docExact200001Bytes = createExactSizedDocument(200_001);

  for (const [label, validFixture] of [
    ['legacy_no_achievements', docLegacyNoAchievements],
    ['exact_128_char_id', doc128Id],
    ['exact_128_emoji_non_bmp_id', docEmoji128Id],
    ['same_id_across_sections', docSameIdDifferentSections],
    ['exact_200000_bytes_compact_doc', docExact200000Bytes],
  ]) {
    const saved = await asUser(db, USER_A, async () => {
      const res = await db.query(
        `SELECT * FROM public.create_cv_with_document($1, 'modern-clean', 1, $2::jsonb)`,
        [`Fixture ${label}`, JSON.stringify(validFixture)],
      );
      return res.rows[0];
    });
    const decoded = normalizeStoredCvDocument(saved.schema_version, saved.content);
    assert.equal(decoded.summary, validFixture.summary);
    // Mọi fixture lưu qua RPC trực tiếp đều phải vượt qua kiểm tra kích thước/trùng ID để lưu lại được qua Backend.
    assert.equal(assertCvDocumentPayloadConstraints(decoded), null);
    await asUser(db, USER_A, () => db.query(`SELECT public.delete_owned_cv($1)`, [saved.id]));
  }

  // Các payload sai contract phải bị từ chối ở cả create_cv_with_document lẫn update_cv_with_document và không để lại rác.
  const countBeforeInvalid = await db.query(`SELECT count(*)::int AS c FROM public.cvs`);
  const docsBeforeCount = await db.query(`SELECT count(*)::int AS c FROM public.cv_documents`);

  const badDupId = createEmptyDocument();
  badDupId.skills = [
    { id: 'dup', name: 'A' },
    { id: 'dup', name: 'B' },
  ];
  const bad129Id = createEmptyDocument();
  bad129Id.skills = [{ id: 'x'.repeat(129), name: 'Long' }];
  const badEmoji129Id = createEmptyDocument();
  badEmoji129Id.skills = [{ id: '🚀'.repeat(129), name: 'Emoji 129' }];
  const badWsId = createEmptyDocument();
  badWsId.skills = [{ id: '   \t  ', name: 'Whitespace' }];
  const badExtraTop = { ...EMPTY_DOC, extraTop: 1 };
  const badExtraPersonal = {
    ...EMPTY_DOC,
    personalInfo: { ...EMPTY_DOC.personalInfo, secret: 'x' },
  };
  const badExtraChild = createEmptyDocument();
  badExtraChild.skills = [{ id: 's1', name: 'TS', extra: true }];
  const badSummaryLen = { ...EMPTY_DOC, summary: 'a'.repeat(5001) };
  const badOver100Items = createEmptyDocument();
  badOver100Items.skills = Array.from({ length: 101 }, (_, i) => ({
    id: `s-${i}`,
    name: `Skill ${i}`,
  }));

  const invalidCases = [
    ['schema_version_2', 2, EMPTY_DOC],
    ['duplicate_id_same_section', 1, badDupId],
    ['id_length_129', 1, bad129Id],
    ['emoji_id_length_129', 1, badEmoji129Id],
    ['whitespace_only_id', 1, badWsId],
    ['extra_top_key', 1, badExtraTop],
    ['extra_personal_key', 1, badExtraPersonal],
    ['extra_child_key', 1, badExtraChild],
    ['summary_over_5000', 1, badSummaryLen],
    ['array_over_100_items', 1, badOver100Items],
    ['doc_200001_bytes_over_compact_limit', 1, docExact200001Bytes],
  ];

  for (const [label, ver, badContent] of invalidCases) {
    await expectSqlError(
      asUser(db, USER_A, () =>
        db.query(
          `SELECT * FROM public.create_cv_with_document('Invalid Create', 'modern-clean', $1, $2::jsonb)`,
          [ver, JSON.stringify(badContent)],
        ),
      ),
      '22023',
      `direct create_cv_with_document rejects ${label}`,
    );
    await expectSqlError(
      asUser(db, USER_A, () =>
        db.query(
          `SELECT * FROM public.update_cv_with_document($1, $2, 'Invalid Update', 'modern-clean', $3, $4::jsonb)`,
          [cvFull.id, cvFull.updated_at, ver, JSON.stringify(badContent)],
        ),
      ),
      '22023',
      `direct update_cv_with_document rejects ${label}`,
    );
  }

  const countAfterInvalid = await db.query(`SELECT count(*)::int AS c FROM public.cvs`);
  const docsAfterInvalid = await db.query(`SELECT count(*)::int AS c FROM public.cv_documents`);
  assert.equal(countAfterInvalid.rows[0].c, countBeforeInvalid.rows[0].c);
  assert.equal(docsAfterInvalid.rows[0].c, docsBeforeCount.rows[0].c);
  const fullAfterInvalid = await db.query(
    `SELECT c.title, d.content FROM public.cvs c JOIN public.cv_documents d ON d.cv_id = c.id WHERE c.id = $1`,
    [cvFull.id],
  );
  assert.equal(fullAfterInvalid.rows[0].title, 'CV Kỹ sư Backend');
  assert.deepEqual(fullAfterInvalid.rows[0].content, VALID_DOC);
  recordPass('8_direct_rpc_validation_sync_and_backend_roundtrip');

  // 9. Optimistic concurrency conflict (P0001 + CV_REVISION_CONFLICT) + chống retry vô hạn ở PostgREST
  const tab1Updated = await asUser(db, USER_A, async () => {
    const res = await db.query(
      `SELECT * FROM public.update_cv_with_document($1, $2, 'CV Tab 1', 'modern-clean', 1, $3::jsonb)`,
      [cvFull.id, cvFull.updated_at, JSON.stringify({ ...VALID_DOC, summary: 'Phiên 1 thắng' })],
    );
    return res.rows[0];
  });
  await expectSqlError(
    asUser(db, USER_A, () =>
      db.query(
        `SELECT * FROM public.update_cv_with_document($1, $2, 'CV Tab 2 Stale', 'harvard-classic', 1, $3::jsonb)`,
        [cvFull.id, cvFull.updated_at, JSON.stringify(EMPTY_DOC)],
      ),
    ),
    'P0001',
    '2-session optimistic concurrency raises P0001',
  );
  const checkPostConflict = await db.query(
    `SELECT c.title, d.content->>'summary' AS summary FROM public.cvs c JOIN public.cv_documents d ON d.cv_id = c.id WHERE c.id = $1`,
    [cvFull.id],
  );
  assert.equal(checkPostConflict.rows[0].title, 'CV Tab 1');
  assert.equal(checkPostConflict.rows[0].summary, 'Phiên 1 thắng');
  recordPass('9_optimistic_concurrency_P0001_no_overwrite');

  // 10. Final SECURITY DEFINER audit (owner, search_path, grants, anon/service_role/cross-user RPC restrictions)
  const secAudit = await db.query(`
    SELECT
      p.proname,
      pg_catalog.pg_get_userbyid(p.proowner) AS routine_owner,
      p.prosecdef,
      p.proconfig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'create_cv_with_document',
        'update_cv_with_document',
        'delete_owned_cv',
        'cv_documents_guard_write',
        'cv_enforce_document_on_parent_insert',
        'cv_prevent_orphan_parent_on_doc_delete'
      )
    ORDER BY p.proname
  `);
  assert.equal(secAudit.rows.length, 6);
  for (const row of secAudit.rows) {
    assert.equal(row.prosecdef, true, `${row.proname} phải là SECURITY DEFINER`);
    assert(
      Array.isArray(row.proconfig) && row.proconfig.some((c) => c === 'search_path=""' || c === 'search_path='),
      `${row.proname} phải cố định search_path = ''`,
    );
  }

  const rpcGrants = await db.query(`
    SELECT routine_name, grantee
    FROM information_schema.role_routine_grants
    WHERE specific_schema = 'public'
      AND privilege_type = 'EXECUTE'
      AND routine_name IN (
        'create_cv_with_document',
        'update_cv_with_document',
        'delete_owned_cv',
        'cv_documents_guard_write',
        'cv_enforce_document_on_parent_insert',
        'cv_prevent_orphan_parent_on_doc_delete'
      )
      AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
    ORDER BY routine_name, grantee
  `);
  assert.deepEqual(rpcGrants.rows, [
    { routine_name: 'create_cv_with_document', grantee: 'authenticated' },
    { routine_name: 'delete_owned_cv', grantee: 'authenticated' },
    { routine_name: 'update_cv_with_document', grantee: 'authenticated' },
  ]);

  await expectSqlError(
    asAnon(db, () =>
      db.query(`SELECT * FROM public.create_cv_with_document('Anon', 'modern-clean', 1, $1::jsonb)`, [JSON.stringify(EMPTY_DOC)]),
    ),
    '42501',
    'anon denied on create_cv_with_document',
  );
  await expectSqlError(
    asServiceRole(db, () =>
      db.query(`SELECT * FROM public.delete_owned_cv($1)`, [cvFull.id]),
    ),
    '42501',
    'service_role denied on delete_owned_cv',
  );
  await expectSqlError(
    db.query(`SELECT * FROM public.create_cv_with_document('No Auth Sub', 'modern-clean', 1, $1::jsonb)`, [JSON.stringify(EMPTY_DOC)]),
    '42501',
    'postgres with empty auth.uid() denied on create_cv_with_document',
  );

  // User B gọi trực tiếp cả SELECT lẫn 2 RPC update/delete lên CV User A -> 0 dòng / false và CV User A giữ nguyên.
  const crossB = await asUser(db, USER_B, async () => {
    const sel = await db.query(`SELECT id FROM public.cvs WHERE id = $1`, [cvFull.id]);
    const upd = await db.query(
      `SELECT * FROM public.update_cv_with_document($1, $2, 'Cross RPC Hack', 'modern-clean', 1, $3::jsonb)`,
      [cvFull.id, tab1Updated.updated_at, JSON.stringify(EMPTY_DOC)],
    );
    const del = await db.query(`SELECT public.delete_owned_cv($1) AS deleted`, [cvFull.id]);
    return { sel: sel.rows.length, upd: upd.rows.length, del: del.rows[0].deleted };
  });
  assert.deepEqual(crossB, { sel: 0, upd: 0, del: false });
  recordPass('10_security_definer_audit_and_cross_user_rpc_isolation');

  // 11. Xóa CV qua delete_owned_cv bảo toàn cv_snapshots + ON DELETE RESTRICT template đang dùng
  await db.query(
    `INSERT INTO public.cv_snapshots (id, user_id, source_type, source_cv_id, title, content)
     VALUES ('22222222-2222-4222-8222-222222222222', $1, 'system_cv', $2, 'Snapshot 1', $3::jsonb)`,
    [USER_A, cvFull.id, JSON.stringify(VALID_DOC)],
  );
  await expectSqlError(
    db.query(`DELETE FROM public.cv_templates WHERE code = 'modern-clean'`),
    '23001',
    'ON DELETE RESTRICT blocks deleting referenced template',
  );
  const delA = await asUser(db, USER_A, async () => {
    const res = await db.query(`SELECT public.delete_owned_cv($1) AS deleted`, [cvFull.id]);
    return res.rows[0].deleted;
  });
  assert.equal(delA, true);
  const snapAfter = await db.query(
    `SELECT source_cv_id, title FROM public.cv_snapshots WHERE id = '22222222-2222-4222-8222-222222222222'`,
  );
  assert.equal(snapAfter.rows[0].source_cv_id, null);
  assert.equal(snapAfter.rows[0].title, 'Snapshot 1');
  recordPass('11_delete_owned_cv_preserves_snapshots_and_template_restrict');

  // 12. Migration 005 chặn dữ liệu snapshot mồ côi khi áp dụng trên DB có sẵn orphan
  await expectSqlError(
    async () => {
      const dbOrphan = new PGlite();
      await initSupabaseStub(dbOrphan);
      await dbOrphan.exec(sql001);
      await dbOrphan.exec(sql002);
      await dbOrphan.exec(sql004);
      await dbOrphan.exec(`
        INSERT INTO auth.users (id) VALUES ('${USER_A}');
        INSERT INTO public.cv_snapshots (user_id, source_type, source_cv_id, title, content)
        VALUES ('${USER_A}', 'system_cv', '99999999-9999-4999-8999-999999999999', 'Orphan Snap', '{}'::jsonb);
      `);
      await dbOrphan.exec(sql005);
    },
    '23503',
    '005 detects orphan source_cv_id',
  );
  recordPass('12_migration_005_orphan_preflight_guard');

  // 13. Preflight schema-drift guards trong 003 và 004 (không ỷ lại CREATE TABLE IF NOT EXISTS)
  await expectSqlError(
    async () => {
      const dbDrift003 = new PGlite();
      await initSupabaseStub(dbDrift003);
      await dbDrift003.exec(sql001);
      await dbDrift003.exec(`ALTER TABLE public.users ADD COLUMN phone varchar(32);`);
      await dbDrift003.exec(sql003);
    },
    '42701',
    '003 preflight aborts when public.users unexpectedly has phone',
  );
  await expectSqlError(
    async () => {
      const dbDrift004 = new PGlite();
      await initSupabaseStub(dbDrift004);
      await dbDrift004.exec(sql001);
      await dbDrift004.exec(`
        CREATE TABLE public.cv_documents (cv_id uuid PRIMARY KEY, template_code varchar(64), schema_version text, content jsonb);
      `);
      await dbDrift004.exec(sql004);
    },
    '42804',
    '004 preflight aborts when pre-existing cv_documents schema drifts',
  );
  recordPass('13_preflight_schema_drift_guards');

  // 14. Stage 9.4: kiểm tra user_achievements (grants theo cột, trigger created_at, CHECK, RLS 2 user và độc lập snapshot với CV)
  const achPair = await asUser(db, USER_A, async () => {
    const minRes = await db.query(
      `INSERT INTO public.user_achievements (user_id, title, description)
       VALUES ($1, 'Giải Nhì Hackathon', 'Xây dựng nguyên mẫu trong 24h.')
       RETURNING id, item_type, source_type, tech_stack, personal_contribution, created_at, updated_at`,
      [USER_A],
    );
    const fullRes = await db.query(
      `INSERT INTO public.user_achievements (
         user_id, item_type, source_type, github_repo_url, repo_description_raw,
         title, description, role, tech_stack, personal_contribution, start_date, end_date
       )
       VALUES (
         $1, 'project', 'github', 'https://github.com/example/hireus', 'Raw README',
         'HireUS CV', 'Quản lý CV và AI gợi ý', 'Backend', '["NestJS","PostgreSQL"]'::jsonb,
         NULL, '2026-09-01', '2026-12-14'
       )
       RETURNING id, item_type, source_type, tech_stack, personal_contribution, start_date, end_date`,
      [USER_A],
    );
    return { minimal: minRes.rows[0], full: fullRes.rows[0] };
  });
  assert.equal(achPair.minimal.item_type, null);
  assert.equal(achPair.minimal.source_type, 'manual');
  assert.deepEqual(achPair.minimal.tech_stack, []);
  assert.equal(achPair.minimal.personal_contribution, null);
  assert.equal(achPair.full.source_type, 'github');
  assert.deepEqual(achPair.full.tech_stack, ['NestJS', 'PostgreSQL']);

  // Kiểm tra column-level GRANT: chặn ghi trực tiếp created_at/updated_at hoặc đổi id/user_id; trigger giữ created_at bất biến.
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(
          `INSERT INTO public.user_achievements (user_id, title, created_at) VALUES ($1, 'Fake Time', '2020-01-01T00:00:00Z')`,
          [USER_A],
        ),
      ),
    '42501',
    'authenticated denied inserting created_at directly on user_achievements',
  );
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(
          `UPDATE public.user_achievements SET updated_at = '2020-01-01T00:00:00Z' WHERE id = $1`,
          [achPair.minimal.id],
        ),
      ),
    '42501',
    'authenticated denied updating updated_at directly on user_achievements',
  );
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(
          `UPDATE public.user_achievements SET user_id = $1 WHERE id = $2`,
          [USER_B, achPair.minimal.id],
        ),
      ),
    '42501',
    'authenticated denied changing user_id on user_achievements',
  );

  // Kiểm tra ràng buộc CHECK trên user_achievements (title rỗng/trắng, enum sai, URL sai, tech_stack sai kiểu, ngày ngược).
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(`INSERT INTO public.user_achievements (user_id, title) VALUES ($1, '   ')`, [USER_A]),
      ),
    '23514',
    'user_achievements rejects blank title',
  );
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(`INSERT INTO public.user_achievements (user_id, item_type, title) VALUES ($1, 'hobby', 'Bad Type')`, [USER_A]),
      ),
    '23514',
    'user_achievements rejects unknown item_type',
  );
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(`INSERT INTO public.user_achievements (user_id, source_type, title) VALUES ($1, 'gitlab', 'Bad Source')`, [USER_A]),
      ),
    '23514',
    'user_achievements rejects unknown source_type',
  );
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(`INSERT INTO public.user_achievements (user_id, github_repo_url, title) VALUES ($1, 'javascript:alert(1)', 'Bad URL')`, [USER_A]),
      ),
    '23514',
    'user_achievements rejects invalid github_repo_url',
  );
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(`INSERT INTO public.user_achievements (user_id, title, tech_stack) VALUES ($1, 'Bad Stack', '{"a":1}'::jsonb)`, [USER_A]),
      ),
    '23514',
    'user_achievements rejects non-array tech_stack',
  );
  await expectSqlError(
    () =>
      asUser(db, USER_A, () =>
        db.query(`INSERT INTO public.user_achievements (user_id, title, start_date, end_date) VALUES ($1, 'Reverse', '2026-12-01', '2026-10-01')`, [USER_A]),
      ),
    '23514',
    'user_achievements rejects end_date earlier than start_date',
  );

  // Kiểm tra RLS User B không đọc/sửa/xóa được mục của User A và không chèn giả mạo user_id = USER_A.
  const crossAch = await asUser(db, USER_B, async () => {
    const sel = await db.query(`SELECT id FROM public.user_achievements WHERE id = $1`, [achPair.minimal.id]);
    const upd = await db.query(
      `UPDATE public.user_achievements SET title = 'Hacked' WHERE id = $1 RETURNING id`,
      [achPair.minimal.id],
    );
    const del = await db.query(
      `DELETE FROM public.user_achievements WHERE id = $1 RETURNING id`,
      [achPair.minimal.id],
    );
    return { sel: sel.rows.length, upd: upd.rows.length, del: del.rows.length };
  });
  assert.deepEqual(crossAch, { sel: 0, upd: 0, del: 0 });
  await expectSqlError(
    () =>
      asUser(db, USER_B, () =>
        db.query(`INSERT INTO public.user_achievements (user_id, title) VALUES ($1, 'Spoofed A')`, [USER_A]),
      ),
    '42501',
    'User B denied inserting user_achievements for User A',
  );

  // Kiểm tra độc lập snapshot trong CV: tạo CV mang bản sao của achievement -> sửa rồi xóa achievement gốc -> CV giữ nguyên.
  const docWithSnapshot = structuredClone(EMPTY_DOC);
  docWithSnapshot.achievements = [
    {
      id: 'snap-ach-1',
      title: 'Giải Nhì Hackathon',
      description: 'Xây dựng nguyên mẫu trong 24h.',
    },
  ];
  const cvSnapCheck = await asUser(db, USER_A, async () => {
    const createdCv = await db.query(
      `SELECT * FROM public.create_cv_with_document('CV Snapshot Test', 'modern-clean', 1, $1::jsonb)`,
      [JSON.stringify(docWithSnapshot)],
    );
    await db.query(
      `UPDATE public.user_achievements SET title = 'Đã sửa trong thư viện', description = 'Mô tả mới' WHERE id = $1`,
      [achPair.minimal.id],
    );
    await db.query(`DELETE FROM public.user_achievements WHERE id = $1`, [achPair.minimal.id]);
    const cvDocAfter = await db.query(
      `SELECT content->'achievements' AS achievements FROM public.cv_documents WHERE cv_id = $1`,
      [createdCv.rows[0].id],
    );
    await db.query(`SELECT public.delete_owned_cv($1)`, [createdCv.rows[0].id]);
    await db.query(`DELETE FROM public.user_achievements WHERE id = $1`, [achPair.full.id]);
    return cvDocAfter.rows[0].achievements;
  });
  assert.deepEqual(cvSnapCheck, docWithSnapshot.achievements);
  recordPass('14_user_achievements_crud_rls_constraints_and_cv_snapshot_independence');

  // 15. Kiểm tra áp dụng bản vá 004b đè lên 004: đổi ERRCODE 40001 -> P0001, giữ search_path/SECURITY DEFINER/grants và biên 200.000 bytes.
  await db.exec(sql004b);
  const patchedDef = await db.query(`
    SELECT
      p.prosecdef,
      p.proconfig,
      pg_catalog.pg_get_functiondef(p.oid) AS def
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'update_cv_with_document'
  `);
  assert.equal(patchedDef.rows.length, 1);
  assert.equal(patchedDef.rows[0].prosecdef, true);
  assert(
    Array.isArray(patchedDef.rows[0].proconfig) &&
      patchedDef.rows[0].proconfig.some((c) => c === 'search_path=""' || c === 'search_path='),
  );
  assert.equal(patchedDef.rows[0].def.includes('P0001'), true);
  assert.equal(patchedDef.rows[0].def.includes('40001'), false);

  const patchedGrants = await db.query(`
    SELECT grantee
    FROM information_schema.role_routine_grants
    WHERE specific_schema = 'public'
      AND routine_name = 'update_cv_with_document'
      AND privilege_type = 'EXECUTE'
      AND grantee IN ('PUBLIC', 'anon', 'authenticated', 'service_role')
  `);
  assert.deepEqual(
    patchedGrants.rows.map((r) => r.grantee),
    ['authenticated'],
  );

  // Xác minh 004b giữ đúng biên 200.000 bytes JSON gọn (kể cả Unicode tiếng Việt nơi octet_length(jsonb::text) > 200.000) và từ chối revision cũ bằng P0001 + CV_REVISION_CONFLICT.
  function createVietnameseExactSizedDocument(targetBytes) {
    const doc = createEmptyDocument();
    doc.personalInfo.fullName = 'Nguyễn Minh Khôi';
    doc.personalInfo.location = 'TP. Hồ Chí Minh, Việt Nam';
    doc.projects = Array.from({ length: 50 }, (_, i) => ({
      id: `vn-pr-${i}`,
      name: `Dự án Việt Nam ${i}`,
      technologies: 'TypeScript, NestJS, PostgreSQL',
      description: 'Phát triển hệ thống tuyển dụng Việt Nam với NestJS và PostgreSQL. '.repeat(46),
    }));
    const baseBytes = Buffer.byteLength(JSON.stringify(doc), 'utf8');
    const remaining = targetBytes - baseBytes;
    assert(remaining >= 0, `remaining=${remaining} phải không âm`);
    const summaryThreeByte = Math.floor(remaining / 3);
    const summaryTailAscii = remaining % 3;
    assert(summaryThreeByte + summaryTailAscii <= 5000);
    doc.summary = 'ệ'.repeat(summaryThreeByte) + 'a'.repeat(summaryTailAscii);
    const serialized = JSON.stringify(doc);
    assert.equal(Buffer.byteLength(serialized, 'utf8'), targetBytes);
    assert(serialized.length < targetBytes, 'JS UTF-16 length phải nhỏ hơn UTF-8 byte length với tiếng Việt đa byte');
    return doc;
  }

  const vn200k = createVietnameseExactSizedDocument(200_000);
  const vn200001 = createVietnameseExactSizedDocument(200_001);

  const patchBoundaryCheck = await db.query(
    `SELECT
       public.is_valid_cv_document_v1($1::jsonb) AS ok_at_200k,
       public.is_valid_cv_document_v1($2::jsonb) AS reject_at_200001,
       public.is_valid_cv_document_v1($3::jsonb) AS vn_ok_at_200k,
       public.is_valid_cv_document_v1($4::jsonb) AS vn_reject_at_200001,
       pg_catalog.octet_length(($3::jsonb)::text) AS vn_200k_jsonb_text_bytes`,
    [
      JSON.stringify(docExact200000Bytes),
      JSON.stringify(docExact200001Bytes),
      JSON.stringify(vn200k),
      JSON.stringify(vn200001),
    ],
  );
  assert.equal(patchBoundaryCheck.rows[0].ok_at_200k, true);
  assert.equal(patchBoundaryCheck.rows[0].reject_at_200001, false);
  assert.equal(patchBoundaryCheck.rows[0].vn_ok_at_200k, true);
  assert.equal(patchBoundaryCheck.rows[0].vn_reject_at_200001, false);
  // Chứng minh PostgreSQL jsonb::text dài hơn 200.000 bytes (chứa v_pretty_spaces) nhưng vẫn hợp lệ khi khớp 200.000 bytes JSON gọn.
  assert(Number(patchBoundaryCheck.rows[0].vn_200k_jsonb_text_bytes) > 200_000);

  const vnSaved = await asUser(db, USER_A, async () => {
    const r = await db.query(
      `SELECT * FROM public.create_cv_with_document('CV Tiếng Việt 200k', 'modern-clean', 1, $1::jsonb)`,
      [JSON.stringify(vn200k)],
    );
    return r.rows[0];
  });
  const vnDecoded = normalizeStoredCvDocument(vnSaved.schema_version, vnSaved.content);
  assert.equal(assertCvDocumentPayloadConstraints(vnDecoded), null);
  await asUser(db, USER_A, () => db.query(`SELECT public.delete_owned_cv($1)`, [vnSaved.id]));

  const cvFor004b = await asUser(db, USER_A, async () => {
    const r = await db.query(
      `SELECT * FROM public.create_cv_with_document('CV 004b Probe', 'modern-clean', 1, $1::jsonb)`,
      [JSON.stringify(EMPTY_DOC)],
    );
    return r.rows[0];
  });
  await asUser(db, USER_A, () =>
    db.query(
      `SELECT * FROM public.update_cv_with_document($1, $2, 'CV 004b v2', 'modern-clean', 1, $3::jsonb)`,
      [cvFor004b.id, cvFor004b.updated_at, JSON.stringify(VALID_DOC)],
    ),
  );
  await assert.rejects(
    asUser(db, USER_A, () =>
      db.query(
        `SELECT * FROM public.update_cv_with_document($1, $2, 'CV 004b Stale', 'modern-clean', 1, $3::jsonb)`,
        [cvFor004b.id, cvFor004b.updated_at, JSON.stringify(EMPTY_DOC)],
      ),
    ),
    (err) => err?.code === 'P0001' && String(err?.message ?? '').includes('CV_REVISION_CONFLICT'),
  );
  await asUser(db, USER_A, () => db.query(`SELECT public.delete_owned_cv($1)`, [cvFor004b.id]));
  recordPass('15_patch_004b_postgrest_p0001_and_document_size_sync');

  console.log('LOCAL_MIGRATION_SUITE_ALL_PASSED:', JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error('LOCAL_MIGRATION_SUITE_FAILED:', err);
  process.exitCode = 1;
});
