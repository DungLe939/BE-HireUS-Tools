// Script kiểm thử tích hợp thật cho Stage 9.3 CV Persistence theo contract cv-v1.md.
// Yêu cầu đã áp dụng migration 003 và 004 trên Supabase, Backend chạy local, và hai tài khoản test chuyên dụng.
import { randomUUID } from 'node:crypto';
import https from 'node:https';
import { createInterface } from 'node:readline/promises';

const EXPECTED_PROJECT_URL = 'https://vnweiekdhponsnfwgurk.supabase.co';

// Đọc biến môi trường bắt buộc mà không in giá trị chứa key hoặc token.
function readRequiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Thiếu biến môi trường bắt buộc: ${name}.`);
  }
  return value;
}

// Nhập email từ terminal tương tác; không nhận qua tham số dòng lệnh để tránh lộ trong lịch sử shell.
async function readTestEmail(label) {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const email = (await terminal.question(`Email ${label}: `)).trim();
    if (!email) {
      throw new Error(`${label}: cần nhập email tài khoản test.`);
    }
    return email;
  } finally {
    terminal.close();
  }
}

// Che ký tự password khi nhập qua terminal và chỉ giữ trong RAM của tiến trình kiểm thử.
function readTestPassword(label) {
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stdin.setRawMode) {
    throw new Error('Cần terminal tương tác để nhập password dạng che ký tự.');
  }
  return new Promise((resolve, reject) => {
    const previousRawMode = process.stdin.isRaw;
    let password = '';
    process.stdout.write(`Password ${label}: `);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    // Khôi phục trạng thái terminal và tạm dừng stdin để tiến trình thoát ngay khi xong.
    const finish = (error) => {
      process.stdin.off('data', onData);
      process.stdin.setRawMode(previousRawMode);
      process.stdin.pause();
      process.stdout.write('\n');
      if (error) {
        password = '';
        reject(error);
      } else {
        resolve(password);
      }
    };

    const onData = (chunk) => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\r' || character === '\n') {
          finish(password ? null : new Error(`${label}: password không được rỗng.`));
          return;
        }
        if (character === '\u0003') {
          finish(new Error('Đã hủy nhập tài khoản test.'));
          return;
        }
        if (character === '\u0008' || character === '\u007f') {
          if (password) {
            password = Array.from(password).slice(0, -1).join('');
            process.stdout.write('\b \b');
          }
        } else if (character >= ' ' && character !== '\u007f') {
          password += character;
          process.stdout.write('*');
        }
      }
    };
    process.stdin.on('data', onData);
  });
}

// Đăng nhập tài khoản test qua Supabase password grant.
async function signInTestUser(projectUrl, publishableKey, label) {
  const email = await readTestEmail(label);
  let password = await readTestPassword(label);
  let requestBody = JSON.stringify({ email, password });
  password = '';
  let response;
  try {
    response = await fetch(`${projectUrl}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: publishableKey,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: requestBody,
      signal: AbortSignal.timeout(15000),
    });
  } finally {
    requestBody = '';
  }
  const session = await response.json().catch(() => null);
  if (response.status !== 200 || typeof session?.access_token !== 'string') {
    throw new Error(`${label}: đăng nhập Supabase thất bại, HTTP ${response.status}.`);
  }
  console.log(`PASS ${label}: đăng nhập Supabase Auth`);
  return session.access_token;
}

// Xác minh danh tính từ Supabase Auth để chắc chắn hai phiên thuộc hai tài khoản riêng biệt.
async function readSupabaseUserId(projectUrl, publishableKey, token, label) {
  const response = await fetch(`${projectUrl}/auth/v1/user`, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200) {
    throw new Error(`${label}: /auth/v1/user trả HTTP ${response.status}.`);
  }
  const user = await response.json();
  if (typeof user?.id !== 'string' || !user.id) {
    throw new Error(`${label}: thiếu user id hợp lệ.`);
  }
  return user.id;
}

// Gọi HTTP tới Backend API local và trả về mã trạng thái cùng JSON nếu có.
async function requestApi(
  apiBaseUrl,
  path,
  token,
  method = 'GET',
  payload,
  timeoutMs = 15000,
) {
  const headers = { Accept: 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${apiBaseUrl}${path}`, {
    method,
    headers,
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

// Gửi JSON lớn trực tiếp tới Supabase qua node:https (IPv4, không tái sử dụng socket keep-alive)
// để tránh lỗi ECONNRESET / UND_ERR_SOCKET của undici khi upload payload 200 KB trên Windows.
function postSupabaseJson(targetUrl, headers, payload, timeoutMs = 60000) {
  const bodyBuffer = Buffer.from(JSON.stringify(payload), 'utf8');
  return new Promise((resolve, reject) => {
    const req = https.request(
      targetUrl,
      {
        method: 'POST',
        family: 4,
        agent: false,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Content-Length': bodyBuffer.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let body = null;
          try {
            body = text ? JSON.parse(text) : null;
          } catch {
            body = null;
          }
          resolve({ status: res.statusCode ?? 0, body });
        });
      },
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Quá thời gian ${timeoutMs} ms khi gọi trực tiếp Supabase RPC.`));
    });
    req.on('error', reject);
    req.write(bodyBuffer);
    req.end();
  });
}

function expectStatus(label, response, expectedStatus, expectedCode) {
  if (response.status !== expectedStatus) {
    throw new Error(`${label}: cần HTTP ${expectedStatus}, nhận HTTP ${response.status}.`);
  }
  if (expectedCode && response.body?.code !== expectedCode) {
    throw new Error(`${label}: cần code ${expectedCode}, nhận ${response.body?.code}.`);
  }
  console.log(`PASS ${label}: HTTP ${response.status}`);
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

// Dựng fixture có nội dung Unicode tiếng Việt đa byte đạt chính xác targetBytes khi serialize JSON.stringify gọn (UTF-8),
// đồng thời đảm bảo độ dài UTF-16 của JS nhỏ hơn targetBytes và dự án < 4000 ký tự, summary <= 5000 ký tự.
function createVietnameseExactSizedDocument(targetBytes) {
  const doc = {
    personalInfo: {
      fullName: 'Nguyễn Minh Khôi',
      headline: 'Kỹ sư Phần mềm Full-stack',
      email: 'khoi.cv@example.test',
      phone: '0909123456',
      location: 'TP. Hồ Chí Minh, Việt Nam',
    },
    summary: '',
    education: [],
    experience: [],
    projects: Array.from({ length: 50 }, (_, index) => ({
      id: `vn-proj-${index}`,
      name: `Dự án tuyển dụng Việt Nam ${index}`,
      technologies: 'TypeScript, NestJS, PostgreSQL',
      description: 'Phát triển hệ thống tuyển dụng Việt Nam với NestJS và PostgreSQL. '.repeat(46),
    })),
    skills: [],
    links: [],
    achievements: [],
  };

  const baseBytes = Buffer.byteLength(JSON.stringify(doc), 'utf8');
  const remainingBytes = targetBytes - baseBytes;
  if (remainingBytes < 0) {
    throw new Error(`Fixture tiếng Việt cơ sở đã vượt ${targetBytes} bytes (${baseBytes} bytes).`);
  }

  // Mỗi ký tự 'ệ' chiếm 3 bytes UTF-8 nhưng chỉ 1 ký tự Unicode/UTF-16; bù thêm tối đa 2 byte 'a'.
  const threeByteCount = Math.floor(remainingBytes / 3);
  const tailAsciiCount = remainingBytes % 3;
  const summaryCodePoints = threeByteCount + tailAsciiCount;
  if (summaryCodePoints > 5000) {
    throw new Error(`Phần bù summary (${summaryCodePoints} ký tự) vượt giới hạn DTO 5000 ký tự.`);
  }

  doc.summary = 'ệ'.repeat(threeByteCount) + 'a'.repeat(tailAsciiCount);
  const compactJson = JSON.stringify(doc);
  const actualUtf8Bytes = Buffer.byteLength(compactJson, 'utf8');
  if (actualUtf8Bytes !== targetBytes) {
    throw new Error(`Kích thước UTF-8 kỳ vọng ${targetBytes} bytes nhưng nhận ${actualUtf8Bytes} bytes.`);
  }

  // Số byte khoảng trắng cấu trúc jsonb::text của PostgreSQL chèn sau ':' và ',' cho fixture 50 projects này (15 + 9 + 50*8 - 1 = 423).
  const expectedPostgresPrettySpaces = 15 + 9 + (doc.projects.length * 8 - 1);
  return {
    document: doc,
    compactUtf8Bytes: actualUtf8Bytes,
    jsStringLength: compactJson.length,
    expectedPostgresPrettySpaces,
    expectedPostgresJsonbTextBytes: actualUtf8Bytes + expectedPostgresPrettySpaces,
  };
}

function createFullDocument(marker) {
  return {
    personalInfo: {
      fullName: 'Nguyễn Minh An',
      headline: 'Backend Developer Intern',
      email: 'cv-test@example.test',
      phone: '0901234567',
      location: 'TP.HCM',
    },
    summary: `Kiểm thử lưu trữ JSONB ${marker} tiếng Việt có dấu.`,
    education: [
      {
        id: 'edu-1',
        school: 'ĐH KHTN',
        program: 'Kỹ thuật phần mềm',
        period: '2022-2026',
        details: 'GPA 3.7',
      },
    ],
    experience: [
      {
        id: 'exp-1',
        organization: 'HireUS Lab',
        role: 'Intern',
        period: '2025',
        description: 'Phát triển REST API.',
      },
    ],
    projects: [
      {
        id: 'proj-1',
        name: 'CV Builder',
        technologies: 'NestJS, PostgreSQL',
        description: 'Đồng bộ dữ liệu nhiều tab.',
      },
    ],
    skills: [{ id: 'skill-1', name: 'TypeScript' }],
    links: [{ id: 'link-1', label: 'GitHub', url: 'https://github.com/example/cv' }],
    achievements: [
      { id: 'ach-1', title: 'Giải Ba OLP', description: 'Thuật toán.' },
    ],
  };
}

// So sánh tương đương ngữ nghĩa sâu không phụ thuộc thứ tự khóa object JSONB.
function assertDeepSemanticEqual(actual, expected, path = 'root') {
  if (Object.is(actual, expected)) {
    return;
  }
  if (
    typeof actual !== typeof expected ||
    actual === null ||
    expected === null
  ) {
    throw new Error(`Sai khác dữ liệu tại ${path}.`);
  }
  if (Array.isArray(actual) || Array.isArray(expected)) {
    if (!Array.isArray(actual) || !Array.isArray(expected)) {
      throw new Error(`Sai kiểu mảng tại ${path}.`);
    }
    if (actual.length !== expected.length) {
      throw new Error(
        `Sai độ dài mảng tại ${path}: nhận ${actual.length}, kỳ vọng ${expected.length}.`,
      );
    }
    for (let i = 0; i < expected.length; i += 1) {
      assertDeepSemanticEqual(actual[i], expected[i], `${path}[${i}]`);
    }
    return;
  }
  if (typeof actual === 'object') {
    const actualKeys = Object.keys(actual).sort();
    const expectedKeys = Object.keys(expected).sort();
    if (actualKeys.length !== expectedKeys.length) {
      throw new Error(`Sai số lượng khóa tại ${path}.`);
    }
    for (let i = 0; i < expectedKeys.length; i += 1) {
      const key = expectedKeys[i];
      if (actualKeys[i] !== key) {
        throw new Error(`Sai khóa tại ${path}: thiếu hoặc thừa ${key}.`);
      }
      assertDeepSemanticEqual(actual[key], expected[key], `${path}.${key}`);
    }
    return;
  }
  throw new Error(`Sai giá trị tại ${path}.`);
}

// Đối chiếu toàn bộ trạng thái CV hiện hành (tiêu đề, mẫu, revision, nội dung) sau conflict hoặc kiểm tra cross-user.
function assertCvStateMatches(actual, expected, label) {
  if (
    !actual ||
    actual.id !== expected.id ||
    actual.title !== expected.title ||
    actual.selectedTemplate !== expected.selectedTemplate ||
    actual.updatedAt !== expected.updatedAt
  ) {
    throw new Error(`${label}: metadata hoặc revision của CV không khớp lần lưu hợp lệ trước đó.`);
  }
  assertDeepSemanticEqual(actual.document, expected.document, `${label}.document`);
}

// Kiểm tra PostgREST không thể ghi/xóa tắt bảng cvs/cv_documents, không gọi chéo RPC và RPC tự chặn document sai contract.
async function verifyDirectPostgrestSecurity(
  projectUrl,
  publishableKey,
  tokenA,
  tokenB,
  cvRecordA,
  userAId,
  createdIds,
) {
  const cvId = cvRecordA.id;
  const checkDenied = async (label, path, method, body) => {
    const res = await fetch(`${projectUrl}${path}`, {
      method,
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${tokenA}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(15000),
    });
    if (![401, 403].includes(res.status)) {
      throw new Error(`${label}: cần HTTP 401/403, nhận HTTP ${res.status}.`);
    }
    console.log(`PASS ${label}: HTTP ${res.status}`);
  };

  await checkDenied('PostgREST chặn INSERT trực tiếp vào cvs', '/rest/v1/cvs', 'POST', {
    user_id: userAId,
    title: 'Direct bypass',
  });
  await checkDenied(
    'PostgREST chặn PATCH trực tiếp vào cvs',
    `/rest/v1/cvs?id=eq.${cvId}`,
    'PATCH',
    { title: 'Direct patch cvs' },
  );
  await checkDenied(
    'PostgREST chặn DELETE trực tiếp trên cvs',
    `/rest/v1/cvs?id=eq.${cvId}`,
    'DELETE',
  );
  await checkDenied(
    'PostgREST chặn PATCH trực tiếp cv_documents',
    `/rest/v1/cv_documents?cv_id=eq.${cvId}`,
    'PATCH',
    { schema_version: 2 },
  );
  await checkDenied(
    'PostgREST chặn DELETE trực tiếp cv_documents',
    `/rest/v1/cv_documents?cv_id=eq.${cvId}`,
    'DELETE',
  );

  const crossSelect = await fetch(`${projectUrl}/rest/v1/cvs?id=eq.${cvId}&select=id`, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${tokenB}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (crossSelect.status !== 200) {
    throw new Error(`RLS cvs cross-SELECT trả HTTP ${crossSelect.status}.`);
  }
  const rows = await crossSelect.json();
  if (!Array.isArray(rows) || rows.length !== 0) {
    throw new Error('RLS cvs: User B đọc được CV của User A qua PostgREST.');
  }
  console.log('PASS PostgREST RLS: User B không đọc được CV của User A');

  // Kiểm tra gọi RPC trực tiếp qua /rest/v1/rpc với token User B nhắm vào CV của User A.
  const crossRpcUpdate = await fetch(`${projectUrl}/rest/v1/rpc/update_cv_with_document`, {
    method: 'POST',
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${tokenB}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      p_cv_id: cvId,
      p_expected_updated_at: cvRecordA.updatedAt,
      p_title: 'Direct RPC Cross Hack',
      p_template_code: 'modern-clean',
      p_schema_version: 1,
      p_content: createEmptyDocument(),
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (crossRpcUpdate.status !== 200) {
    throw new Error(`Direct RPC cross-update trả HTTP ${crossRpcUpdate.status}.`);
  }
  const crossUpdateBody = await crossRpcUpdate.json();
  if (!Array.isArray(crossUpdateBody) || crossUpdateBody.length !== 0) {
    throw new Error('Direct RPC update_cv_with_document: User B sửa được CV của User A.');
  }
  console.log('PASS Direct RPC: User B không sửa được CV của User A');

  const crossRpcDelete = await fetch(`${projectUrl}/rest/v1/rpc/delete_owned_cv`, {
    method: 'POST',
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${tokenB}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_cv_id: cvId }),
    signal: AbortSignal.timeout(15000),
  });
  if (crossRpcDelete.status !== 200) {
    throw new Error(`Direct RPC cross-delete trả HTTP ${crossRpcDelete.status}.`);
  }
  const crossDeleteBody = await crossRpcDelete.json();
  if (crossDeleteBody !== false) {
    throw new Error('Direct RPC delete_owned_cv: User B xóa được CV của User A.');
  }
  console.log('PASS Direct RPC: User B không xóa được CV của User A');

  // Kiểm tra RPC create_cv_with_document trực tiếp từ chối các payload vi phạm contract (bỏ qua Nest DTO).
  const dupIdDoc = createEmptyDocument();
  dupIdDoc.skills = [
    { id: 'dup-1', name: 'TypeScript' },
    { id: 'dup-1', name: 'NestJS' },
  ];
  const longIdDoc = createEmptyDocument();
  longIdDoc.skills = [{ id: 'a'.repeat(129), name: 'Too long' }];
  const wsIdDoc = createEmptyDocument();
  wsIdDoc.skills = [{ id: '   ', name: 'Whitespace ID' }];
  const extraPropDoc = createEmptyDocument();
  extraPropDoc.personalInfo = { ...extraPropDoc.personalInfo, unexpectedProp: 'bad' };

  const invalidDirectCases = [
    { label: 'ID trùng trong cùng section', doc: dupIdDoc },
    { label: 'ID dài 129 ký tự', doc: longIdDoc },
    { label: 'ID chỉ chứa khoảng trắng', doc: wsIdDoc },
    { label: 'thuộc tính thừa trong personalInfo', doc: extraPropDoc },
  ];

  for (const testCase of invalidDirectCases) {
    const rpcRes = await fetch(`${projectUrl}/rest/v1/rpc/create_cv_with_document`, {
      method: 'POST',
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${tokenA}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        p_title: 'Invalid Direct RPC Payload',
        p_template_code: 'modern-clean',
        p_schema_version: 1,
        p_content: testCase.doc,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (rpcRes.status === 200 || rpcRes.status === 201) {
      const unexpected = await rpcRes.json().catch(() => null);
      const row = Array.isArray(unexpected) ? unexpected[0] : unexpected;
      if (row && typeof row.id === 'string') {
        createdIds.push(row.id);
      }
      throw new Error(`Direct RPC create_cv_with_document lại chấp nhận ${testCase.label}.`);
    }
    if (rpcRes.status !== 400) {
      throw new Error(`Direct RPC ${testCase.label}: cần HTTP 400, nhận HTTP ${rpcRes.status}.`);
    }
    console.log(`PASS Direct RPC từ chối ${testCase.label}: HTTP ${rpcRes.status}`);
  }
}

async function main() {
  const projectUrl = readRequiredEnvironment('SUPABASE_URL').replace(/\/$/, '');
  const publishableKey = readRequiredEnvironment('SUPABASE_PUBLISHABLE_KEY');
  const apiBaseUrl = (process.env.API_BASE_URL || 'http://localhost:3001').replace(/\/$/, '');

  if (process.env.SUPABASE_CV_TEST_ALLOW_MUTATION !== 'true') {
    throw new Error(
      'Đặt SUPABASE_CV_TEST_ALLOW_MUTATION=true chỉ khi đang dùng hai tài khoản test chuyên dụng.',
    );
  }
  if (new URL(projectUrl).origin !== EXPECTED_PROJECT_URL || !publishableKey.startsWith('sb_publishable_')) {
    throw new Error('Cần SUPABASE_URL và SUPABASE_PUBLISHABLE_KEY khớp project vnweiekdhponsnfwgurk.');
  }
  if (!['localhost', '127.0.0.1'].includes(new URL(apiBaseUrl).hostname)) {
    throw new Error('API_BASE_URL chỉ được trỏ tới Backend local trong script kiểm thử này.');
  }

  expectStatus('GET /api/v1/cv-templates không token trả 401', await requestApi(apiBaseUrl, '/api/v1/cv-templates', null), 401);
  expectStatus('GET /api/v1/cvs không token trả 401', await requestApi(apiBaseUrl, '/api/v1/cvs', null), 401);

  const tokenA = await signInTestUser(projectUrl, publishableKey, 'User A');
  const tokenB = await signInTestUser(projectUrl, publishableKey, 'User B');
  const [idA, idB] = await Promise.all([
    readSupabaseUserId(projectUrl, publishableKey, tokenA, 'User A'),
    readSupabaseUserId(projectUrl, publishableKey, tokenB, 'User B'),
  ]);
  if (idA === idB) {
    throw new Error('Hai tài khoản test phải khác nhau.');
  }

  const createdIds = [];
  try {
    // 1. Kiểm tra đủ 3 template trong catalog: mọi mẫu chuẩn đều isActive = true và isAtsFriendly = null.
    const tplRes = await requestApi(apiBaseUrl, '/api/v1/cv-templates', tokenA);
    expectStatus('GET /api/v1/cv-templates', tplRes, 200);
    const items = tplRes.body?.items || [];
    for (const requiredCode of ['modern-clean', 'engineering-project-focused', 'harvard-classic']) {
      const tpl = items.find((item) => item.code === requiredCode);
      if (!tpl) {
        throw new Error(`Thiếu template chuẩn ${requiredCode} trong catalog.`);
      }
      if (tpl.isActive !== true) {
        throw new Error(`Kỳ vọng ${requiredCode} đang isActive = true.`);
      }
      if (tpl.isAtsFriendly !== null) {
        throw new Error(
          `Kỳ vọng isAtsFriendly = null cho ${requiredCode} khi chưa kiểm chứng ATS, nhận ${tpl.isAtsFriendly}.`,
        );
      }
    }
    console.log('PASS catalog: đủ 3 template active với isAtsFriendly = null');

    // 2. Tạo Empty CV và Full CV cho User A.
    const emptyDoc = createEmptyDocument();
    const emptyRes = await requestApi(apiBaseUrl, '/api/v1/cvs', tokenA, 'POST', {
      title: `Empty CV ${randomUUID().slice(0, 8)}`,
      selectedTemplate: 'harvard-classic',
      document: emptyDoc,
    });
    expectStatus('POST Empty CV', emptyRes, 201);
    createdIds.push(emptyRes.body.id);

    const marker = randomUUID().slice(0, 8);
    const fullDoc = createFullDocument(marker);
    const fullRes = await requestApi(apiBaseUrl, '/api/v1/cvs', tokenA, 'POST', {
      title: `Full CV ${marker}`,
      selectedTemplate: 'modern-clean',
      document: fullDoc,
    });
    expectStatus('POST Full CV', fullRes, 201);
    const fullCvId = fullRes.body.id;
    createdIds.push(fullCvId);

    // 3. Mở lại và đối chiếu JSONB round-trip bằng deep semantic equality không phụ thuộc thứ tự khóa.
    const getFull = await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenA);
    expectStatus('GET Full CV vừa tạo', getFull, 200);
    assertDeepSemanticEqual(getFull.body.document, fullDoc, 'fullCv.document');
    console.log('PASS JSONB round-trip đầy đủ (deep semantic equality)');

    const listA = await requestApi(apiBaseUrl, '/api/v1/cvs', tokenA);
    expectStatus('GET /api/v1/cvs User A', listA, 200);
    if (!listA.body?.items?.some((item) => item.id === fullCvId)) {
      throw new Error('Danh sách CV User A không chứa CV vừa tạo.');
    }

    // 4. Đổi mẫu và cập nhật hợp lệ.
    const updatedDoc = createFullDocument(`${marker}-v2`);
    const patchV2 = await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenA, 'PATCH', {
      expectedUpdatedAt: getFull.body.updatedAt,
      title: `Full CV ${marker} (v2)`,
      selectedTemplate: 'engineering-project-focused',
      document: updatedDoc,
    });
    expectStatus('PATCH Full CV đổi template + nội dung', patchV2, 200);

    // 5. Optimistic concurrency conflict (gửi lại updatedAt cũ) + đo thời gian phản hồi nhanh, không bị timeout, rồi kiểm tra CV giữ nguyên lần lưu v2.
    const conflictStartMs = Date.now();
    const conflictRes = await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenA, 'PATCH', {
      expectedUpdatedAt: getFull.body.updatedAt,
      title: 'Ghi đè cũ',
      selectedTemplate: 'modern-clean',
      document: createEmptyDocument(),
    });
    const conflictElapsedMs = Date.now() - conflictStartMs;
    expectStatus('PATCH revision cũ trả 409', conflictRes, 409, 'CV_REVISION_CONFLICT');
    console.log(`PASS PATCH 409 CV_REVISION_CONFLICT phản hồi sau ${conflictElapsedMs} ms (không timeout)`);
    const afterConflictGet = await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenA);
    expectStatus('GET sau 409 đối chiếu dữ liệu không bị ghi đè', afterConflictGet, 200);
    assertCvStateMatches(afterConflictGet.body, patchV2.body, 'postConflict');
    console.log('PASS kiểm tra sau 409: tiêu đề, mẫu, revision và nội dung giữ nguyên v2');

    // 6. Template không hợp lệ bị từ chối.
    const badTplRes = await requestApi(apiBaseUrl, '/api/v1/cvs', tokenA, 'POST', {
      title: 'Invalid tpl',
      selectedTemplate: 'nonexistent-template',
      document: createEmptyDocument(),
    });
    expectStatus('POST template không tồn tại trả 400', badTplRes, 400, 'CV_TEMPLATE_INVALID');

    // 7. User B không đọc/sửa/xóa được CV của User A, và sau đó CV của User A vẫn nguyên vẹn.
    expectStatus('User B GET CV của User A trả 404', await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenB), 404, 'CV_NOT_FOUND');
    expectStatus(
      'User B PATCH CV của User A trả 404',
      await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenB, 'PATCH', {
        expectedUpdatedAt: patchV2.body.updatedAt,
        title: 'Hack',
        selectedTemplate: 'modern-clean',
        document: createEmptyDocument(),
      }),
      404,
      'CV_NOT_FOUND',
    );
    expectStatus('User B DELETE CV của User A trả 404', await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenB, 'DELETE'), 404, 'CV_NOT_FOUND');

    const afterCrossGet = await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenA);
    expectStatus('GET sau khi User B thử sửa/xóa CV của A', afterCrossGet, 200);
    assertCvStateMatches(afterCrossGet.body, patchV2.body, 'postCrossUserAttempt');
    console.log('PASS kiểm tra sau User B tấn công: CV của User A vẫn nguyên vẹn');

    // 8. Kiểm tra bảo mật PostgREST & direct RPC trực tiếp, rồi xác nhận lại CV của User A vẫn nguyên vẹn.
    await verifyDirectPostgrestSecurity(
      projectUrl,
      publishableKey,
      tokenA,
      tokenB,
      patchV2.body,
      idA,
      createdIds,
    );
    const afterRpcAttackGet = await requestApi(apiBaseUrl, `/api/v1/cvs/${fullCvId}`, tokenA);
    expectStatus('GET sau direct RPC attack của User B', afterRpcAttackGet, 200);
    assertCvStateMatches(afterRpcAttackGet.body, patchV2.body, 'postDirectRpcAttempt');

    // 9. Kiểm thử biên dung lượng 200.000 và 200.001 UTF-8 bytes với Unicode tiếng Việt trên cả Backend API lẫn Direct PostgREST RPC.
    const vn200k = createVietnameseExactSizedDocument(200_000);
    const vn200001 = createVietnameseExactSizedDocument(200_001);
    if (vn200k.jsStringLength >= 200_000 || vn200001.jsStringLength >= 200_000) {
      throw new Error('Fixture tiếng Việt phải có jsStringLength < 200000 để phân biệt UTF-8 bytes vs UTF-16 length.');
    }
    console.log(
      `INFO Biên Unicode tiếng Việt 200k: JSON gọn=${vn200k.compactUtf8Bytes} UTF-8 bytes, JS .length=${vn200k.jsStringLength} UTF-16, PostgreSQL jsonb::text dự kiến=${vn200k.expectedPostgresJsonbTextBytes} bytes (gồm ${vn200k.expectedPostgresPrettySpaces} pretty spaces)`,
    );

    // Dùng timeout 60s riêng cho payload 200 KB qua mạng Supabase; các bước 1–8 giữ nguyên 15s để bắt sớm lỗi treo.
    const apiBoundaryOk = await requestApi(
      apiBaseUrl,
      '/api/v1/cvs',
      tokenA,
      'POST',
      {
        title: `VN Boundary 200k ${marker}`,
        selectedTemplate: 'modern-clean',
        document: vn200k.document,
      },
      60000,
    );
    expectStatus('POST Backend API tiếng Việt đúng 200.000 UTF-8 bytes trả 201', apiBoundaryOk, 201);
    createdIds.push(apiBoundaryOk.body.id);

    const getApiBoundaryOk = await requestApi(
      apiBaseUrl,
      `/api/v1/cvs/${apiBoundaryOk.body.id}`,
      tokenA,
      'GET',
      undefined,
      60000,
    );
    expectStatus('GET lại CV tiếng Việt 200.000 bytes', getApiBoundaryOk, 200);
    const reloadedBytes = Buffer.byteLength(JSON.stringify(getApiBoundaryOk.body.document), 'utf8');
    if (reloadedBytes !== 200_000) {
      throw new Error(`Kỳ vọng GET lại đúng 200.000 UTF-8 bytes, nhận ${reloadedBytes} bytes.`);
    }
    assertDeepSemanticEqual(getApiBoundaryOk.body.document, vn200k.document, 'vn200k.apiRoundTrip');
    console.log('PASS Round-trip API tiếng Việt đúng 200.000 UTF-8 bytes giữ nguyên dấu tiếng Việt');

    const apiBoundaryOver = await requestApi(
      apiBaseUrl,
      '/api/v1/cvs',
      tokenA,
      'POST',
      {
        title: `VN Boundary 200001 ${marker}`,
        selectedTemplate: 'modern-clean',
        document: vn200001.document,
      },
      60000,
    );
    expectStatus(
      'POST Backend API tiếng Việt 200.001 UTF-8 bytes trả 400 VALIDATION_ERROR',
      apiBoundaryOver,
      400,
      'VALIDATION_ERROR',
    );

    // Gọi thẳng PostgREST RPC (bỏ qua NestJS DTO): dù jsonb::text thô > 200.000 bytes (200.423), bản vá 004b trừ v_pretty_spaces phải chấp nhận 200.000 và chặn 200.001.
    const rpcBoundaryOk = await postSupabaseJson(
      `${projectUrl}/rest/v1/rpc/create_cv_with_document`,
      {
        apikey: publishableKey,
        Authorization: `Bearer ${tokenA}`,
        Accept: 'application/json',
      },
      {
        p_title: `VN Direct RPC 200k ${marker}`,
        p_template_code: 'modern-clean',
        p_schema_version: 1,
        p_content: vn200k.document,
      },
      60000,
    );
    const rpcOkRow = Array.isArray(rpcBoundaryOk.body)
      ? rpcBoundaryOk.body[0]
      : rpcBoundaryOk.body;
    if (rpcOkRow && typeof rpcOkRow.id === 'string') {
      createdIds.push(rpcOkRow.id);
    }
    if (rpcBoundaryOk.status !== 200 || !rpcOkRow?.id) {
      throw new Error(`Direct RPC tiếng Việt 200.000 bytes thất bại: HTTP ${rpcBoundaryOk.status}.`);
    }
    console.log('PASS Direct RPC create_cv_with_document chấp nhận 200.000 bytes JSON gọn tiếng Việt (HTTP 200)');

    // Mở và lưu lại qua Backend API cho CV vừa tạo qua Direct RPC để xác nhận tương thích hai chiều ở đúng biên 200.000 bytes.
    const getRpcCreated = await requestApi(
      apiBaseUrl,
      `/api/v1/cvs/${rpcOkRow.id}`,
      tokenA,
      'GET',
      undefined,
      60000,
    );
    expectStatus('GET Backend CV tiếng Việt 200.000 bytes tạo từ Direct RPC', getRpcCreated, 200);
    const patchRpcCreated = await requestApi(
      apiBaseUrl,
      `/api/v1/cvs/${rpcOkRow.id}`,
      tokenA,
      'PATCH',
      {
        expectedUpdatedAt: getRpcCreated.body.updatedAt,
        title: `VN Direct RPC 200k Edited ${marker}`,
        selectedTemplate: 'harvard-classic',
        document: getRpcCreated.body.document,
      },
      60000,
    );
    expectStatus('PATCH Backend lại CV 200.000 bytes tạo từ Direct RPC', patchRpcCreated, 200);

    const rpcBoundaryOver = await postSupabaseJson(
      `${projectUrl}/rest/v1/rpc/create_cv_with_document`,
      {
        apikey: publishableKey,
        Authorization: `Bearer ${tokenA}`,
        Accept: 'application/json',
      },
      {
        p_title: `VN Direct RPC 200001 ${marker}`,
        p_template_code: 'modern-clean',
        p_schema_version: 1,
        p_content: vn200001.document,
      },
      60000,
    );
    if (rpcBoundaryOver.status === 200 || rpcBoundaryOver.status === 201) {
      const row = Array.isArray(rpcBoundaryOver.body)
        ? rpcBoundaryOver.body[0]
        : rpcBoundaryOver.body;
      if (row && typeof row.id === 'string') {
        createdIds.push(row.id);
      }
      throw new Error(`Direct RPC tiếng Việt 200.001 bytes lại được chấp nhận (HTTP ${rpcBoundaryOver.status}).`);
    }
    if (rpcBoundaryOver.status !== 400) {
      throw new Error(`Direct RPC tiếng Việt 200.001 bytes: cần HTTP 400, nhận HTTP ${rpcBoundaryOver.status}.`);
    }
    console.log('PASS Direct RPC từ chối tiếng Việt 200.001 bytes JSON gọn: HTTP 400');
  } finally {
    // Dọn sạch mọi CV test đã tạo để không để lại dữ liệu rác.
    for (const id of createdIds) {
      try {
        const delRes = await requestApi(apiBaseUrl, `/api/v1/cvs/${id}`, tokenA, 'DELETE');
        if (delRes.status !== 204) {
          console.error(`FAIL dọn CV test ${id}: HTTP ${delRes.status}`);
          process.exitCode = 1;
        } else {
          const checkGone = await requestApi(apiBaseUrl, `/api/v1/cvs/${id}`, tokenA);
          if (checkGone.status !== 404) {
            console.error(`FAIL xác nhận xóa CV test ${id}: HTTP ${checkGone.status}`);
            process.exitCode = 1;
          } else {
            console.log(`PASS xóa và xác nhận sạch CV test ${id}`);
          }
        }
      } catch (err) {
        process.exitCode = 1;
        console.error(`FAIL dọn CV test ${id}:`, err instanceof Error ? err.message : 'lỗi');
      }
    }
  }
}

main().catch((error) => {
  process.exitCode = 1;
  const message = error instanceof Error ? error.message : 'lỗi không xác định';
  console.error(`FAIL CV integration verification: ${message}`);
});
