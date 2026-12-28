import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';

const EXPECTED_PROJECT_URL = 'https://vnweiekdhponsnfwgurk.supabase.co';

// Đọc biến môi trường bắt buộc mà không hiển thị giá trị chứa key hoặc access token.
function readRequiredEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Thiếu biến môi trường bắt buộc: ${name}.`);
  }
  return value;
}

// Nhập email trên terminal tương tác; không lấy email hoặc password từ tham số lệnh.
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

// Che từng ký tự password và chỉ giữ giá trị trong bộ nhớ của tiến trình kiểm thử.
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

    // Khôi phục trạng thái terminal và tạm dừng stdin để Node kết thúc sạch sau khi kiểm thử xong.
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

    // Chỉ in dấu sao; Backspace xóa đúng một ký tự đang nhập.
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

// Đăng nhập bằng Supabase password grant; dừng riêng khi credentials không hợp lệ.
async function signInTestUser(projectUrl, publishableKey, label) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Cần terminal tương tác để nhập hai tài khoản test.');
  }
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
  let session = null;
  try {
    session = await response.json();
  } catch {
    // Body lỗi không phải JSON không được đưa ra terminal.
  }
  if (response.status !== 200 || typeof session?.access_token !== 'string') {
    const code = session?.error_code ?? session?.code ?? session?.error;
    if (code === 'invalid_credentials') {
      throw new Error(`${label}: INVALID_CREDENTIALS; kiểm tra tài khoản, email confirmation hoặc password.`);
    }
    if (code === 'email_not_confirmed') {
      throw new Error(`${label}: EMAIL_NOT_CONFIRMED; xác nhận email test trước khi tiếp tục.`);
    }
    throw new Error(`${label}: đăng nhập Supabase thất bại, HTTP ${response.status}.`);
  }
  console.log(`PASS ${label}: đăng nhập Supabase Auth`);
  return session.access_token;
}

// Gửi request Profile và chỉ giữ status/body trong bộ nhớ để tránh in dữ liệu cá nhân.
async function requestProfile(apiBaseUrl, token, method = 'GET', payload) {
  const headers = { Accept: 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${apiBaseUrl}/api/v1/me/profile`, {
    method,
    headers,
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    signal: AbortSignal.timeout(15000),
  });
  let body = null;
  try {
    body = await response.json();
  } catch {
    // Không đưa response thô vào log nếu Backend trả lỗi không phải JSON.
  }
  return { status: response.status, body };
}

// Kiểm tra status mong đợi và chỉ in mã HTTP, không in header, token hoặc response body.
function expectStatus(label, response, expectedStatus) {
  if (response.status !== expectedStatus) {
    throw new Error(`${label}: cần HTTP ${expectedStatus}, nhận HTTP ${response.status}.`);
  }
  console.log(`PASS ${label}: HTTP ${response.status}`);
}

// Kiểm tra response đúng projection public, không chứa ID hay token.
function readProfile(label, response, expectedEmail) {
  const profile = response.body;
  const validText = (value) => value === null || typeof value === 'string';
  const exactFields =
    profile &&
    Object.keys(profile).sort().join(',') === 'email,fullName,phone';

  if (
    !exactFields ||
    !validText(profile.fullName) ||
    !validText(profile.email) ||
    !validText(profile.phone) ||
    profile.email !== expectedEmail
  ) {
    throw new Error(`${label}: response Profile không đúng contract.`);
  }

  console.log(`PASS ${label}: response đúng contract`);
  return { fullName: profile.fullName, phone: profile.phone };
}

// Lấy identity test qua Supabase Auth để xác nhận hai access token thuộc hai user khác nhau.
async function readSupabaseIdentity(projectUrl, publishableKey, token, label) {
  const response = await fetch(`${projectUrl}/auth/v1/user`, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200) {
    throw new Error(`${label}: Supabase Auth trả HTTP ${response.status}.`);
  }

  const user = await response.json();
  if (typeof user.id !== 'string' || !user.id) {
    throw new Error(`${label}: Supabase Auth không trả user identity hợp lệ.`);
  }
  console.log(`PASS ${label}: Supabase Auth xác nhận user`);
  return { id: user.id, email: typeof user.email === 'string' ? user.email : null };
}

// Dùng token người dùng thường để kiểm tra trực tiếp một hàng qua PostgREST/RLS.
async function readUsersRow(projectUrl, publishableKey, token, userId) {
  const url = new URL(`${projectUrl}/rest/v1/users`);
  url.searchParams.set('id', `eq.${userId}`);
  url.searchParams.set('select', 'id');
  const response = await fetch(url, {
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200) {
    throw new Error(`RLS users: PostgREST trả HTTP ${response.status}.`);
  }
  const rows = await response.json();
  if (!Array.isArray(rows)) {
    throw new Error('RLS users: phản hồi không phải danh sách hàng.');
  }
  return rows.map((row) => row?.id);
}

// Chỉ kết luận RLS khi mỗi user thấy hàng mình và không thấy hàng của người kia.
async function verifyUsersReadIsolation(projectUrl, publishableKey, tokenA, tokenB, idA, idB) {
  const [ownA, ownB, crossA, crossB] = await Promise.all([
    readUsersRow(projectUrl, publishableKey, tokenA, idA),
    readUsersRow(projectUrl, publishableKey, tokenB, idB),
    readUsersRow(projectUrl, publishableKey, tokenA, idB),
    readUsersRow(projectUrl, publishableKey, tokenB, idA),
  ]);
  if (ownA.length !== 1 || ownA[0] !== idA || ownB.length !== 1 || ownB[0] !== idB) {
    throw new Error('RLS users: chưa xác nhận được hàng của chính cả hai tài khoản.');
  }
  if (crossA.length !== 0 || crossB.length !== 0) {
    throw new Error('RLS users: một tài khoản đọc được hàng của tài khoản kia.');
  }
  console.log('PASS RLS users: mỗi user thấy hàng mình và không thấy hàng user kia');
}

// Kiểm tra trực tiếp bảng mở rộng user_profiles sau khi PATCH đã tạo/cập nhật hàng của User A.
async function verifyUserProfilesReadIsolation(projectUrl, publishableKey, tokenA, tokenB, idA) {
  const readRow = async (token, targetUserId) => {
    const url = new URL(`${projectUrl}/rest/v1/user_profiles`);
    url.searchParams.set('user_id', `eq.${targetUserId}`);
    url.searchParams.set('select', 'user_id');
    const response = await fetch(url, {
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15000),
    });
    if (response.status !== 200) {
      throw new Error(`RLS user_profiles: PostgREST trả HTTP ${response.status}.`);
    }
    const rows = await response.json();
    if (!Array.isArray(rows)) {
      throw new Error('RLS user_profiles: phản hồi không phải danh sách hàng.');
    }
    return rows.map((row) => row?.user_id);
  };

  const [ownA, crossB] = await Promise.all([readRow(tokenA, idA), readRow(tokenB, idA)]);
  if (ownA.length !== 1 || ownA[0] !== idA) {
    throw new Error('RLS user_profiles: User A không đọc được hàng mở rộng vừa cập nhật.');
  }
  if (crossB.length !== 0) {
    throw new Error('RLS user_profiles: User B đọc được hàng mở rộng của User A.');
  }
  console.log('PASS RLS user_profiles: User A thấy hàng mở rộng của mình, User B không thấy');
}

// Kiểm tra từ chối cập nhật trực tiếp cột cấm trên public.users (ví dụ job_preferences) qua PostgREST.
async function verifyDirectPostgrestSecurity(projectUrl, publishableKey, tokenA, tokenB, idA) {
  // 1. User A không được cập nhật job_preferences trực tiếp vì chỉ cấp GRANT UPDATE (full_name).
  const blockedColRes = await fetch(`${projectUrl}/rest/v1/users?id=eq.${idA}`, {
    method: 'PATCH',
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${tokenA}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ job_preferences: {} }),
    signal: AbortSignal.timeout(15000),
  });
  if (![401, 403].includes(blockedColRes.status)) {
    throw new Error(
      `Column grant users.job_preferences: cần HTTP 401/403, nhận HTTP ${blockedColRes.status}.`,
    );
  }
  console.log('PASS PostgREST: chặn User A tự PATCH public.users.job_preferences');

  // 2. User B không thể UPDATE chéo hàng public.users hoặc user_profiles của User A.
  const crossUsersPatch = await fetch(`${projectUrl}/rest/v1/users?id=eq.${idA}`, {
    method: 'PATCH',
    headers: {
      apikey: publishableKey,
      Authorization: `Bearer ${tokenB}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: JSON.stringify({ full_name: 'Cross User Tamper' }),
    signal: AbortSignal.timeout(15000),
  });
  if (crossUsersPatch.status === 200) {
    const rows = await crossUsersPatch.json();
    if (Array.isArray(rows) && rows.length > 0) {
      throw new Error('RLS users: User B cập nhật chéo được hàng của User A.');
    }
  } else if (![401, 403, 404].includes(crossUsersPatch.status)) {
    throw new Error(`RLS users cross-UPDATE trả HTTP ${crossUsersPatch.status}.`);
  }

  const crossProfilePatch = await fetch(
    `${projectUrl}/rest/v1/user_profiles?user_id=eq.${idA}`,
    {
      method: 'PATCH',
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${tokenB}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
      },
      body: JSON.stringify({ phone: '0999999999' }),
      signal: AbortSignal.timeout(15000),
    },
  );
  if (crossProfilePatch.status === 200) {
    const rows = await crossProfilePatch.json();
    if (Array.isArray(rows) && rows.length > 0) {
      throw new Error('RLS user_profiles: User B cập nhật chéo được hàng của User A.');
    }
  } else if (![401, 403, 404].includes(crossProfilePatch.status)) {
    throw new Error(`RLS user_profiles cross-UPDATE trả HTTP ${crossProfilePatch.status}.`);
  }
  console.log('PASS PostgREST: User B không thể PATCH chéo users hoặc user_profiles của User A');
}

// Chạy kiểm tra thật với hai tài khoản test; luôn khôi phục các trường Profile của User A.
async function main() {
  const projectUrl = readRequiredEnvironment('SUPABASE_URL').replace(/\/$/, '');
  const publishableKey = readRequiredEnvironment('SUPABASE_PUBLISHABLE_KEY');
  const apiBaseUrl = (process.env.API_BASE_URL || 'http://localhost:3001').replace(/\/$/, '');
  const parsedProjectUrl = new URL(projectUrl);
  const parsedApiBaseUrl = new URL(apiBaseUrl);

  if (process.env.SUPABASE_PROFILE_TEST_ALLOW_MUTATION !== 'true') {
    throw new Error(
      'Đặt SUPABASE_PROFILE_TEST_ALLOW_MUTATION=true chỉ khi đang dùng hai tài khoản test chuyên dụng.',
    );
  }
  if (
    parsedProjectUrl.origin !== EXPECTED_PROJECT_URL ||
    parsedProjectUrl.pathname !== '/' ||
    !publishableKey.startsWith('sb_publishable_')
  ) {
    throw new Error('Cần HTTPS SUPABASE_URL và Supabase Publishable Key hợp lệ.');
  }
  if (
    !['localhost', '127.0.0.1'].includes(parsedApiBaseUrl.hostname) ||
    !['http:', 'https:'].includes(parsedApiBaseUrl.protocol)
  ) {
    throw new Error('API_BASE_URL chỉ được trỏ tới Backend local trong script kiểm thử này.');
  }

  // Kiểm tra Backend/guard trước khi người dùng phải nhập password của hai tài khoản.
  expectStatus('GET không token trả 401', await requestProfile(apiBaseUrl, null), 401);
  expectStatus(
    'GET token sai trả 401',
    await requestProfile(apiBaseUrl, 'invalid.integration.token'),
    401,
  );

  // Hoàn tất đăng nhập của cả hai user trước khi gửi request Profile có token thật.
  const tokenA = await signInTestUser(projectUrl, publishableKey, 'User A');
  const tokenB = await signInTestUser(projectUrl, publishableKey, 'User B');
  if (tokenA === tokenB) {
    throw new Error('Hai phiên đăng nhập trỏ tới cùng một access token; dừng kiểm thử.');
  }

  let originalProfileA = null;
  let emailA = null;
  let mutationMayHaveStarted = false;
  try {
    const [identityA, identityB] = await Promise.all([
      readSupabaseIdentity(projectUrl, publishableKey, tokenA, 'User A'),
      readSupabaseIdentity(projectUrl, publishableKey, tokenB, 'User B'),
    ]);
    if (identityA.id === identityB.id) {
      throw new Error('Hai access token cùng trỏ tới một user; dừng trước khi cập nhật dữ liệu.');
    }
    emailA = identityA.email;

    await verifyUsersReadIsolation(
      projectUrl, publishableKey, tokenA, tokenB, identityA.id, identityB.id,
    );

    const [getA, getB] = await Promise.all([
      requestProfile(apiBaseUrl, tokenA),
      requestProfile(apiBaseUrl, tokenB),
    ]);
    expectStatus('GET hợp lệ User A', getA, 200);
    expectStatus('GET hợp lệ User B', getB, 200);
    originalProfileA = readProfile('Profile User A ban đầu', getA, identityA.email);
    const originalProfileB = readProfile('Profile User B ban đầu', getB, identityB.email);

    const invalidOwnerPatch = await requestProfile(apiBaseUrl, tokenA, 'PATCH', {
      ownerId: identityB.id,
      fullName: 'Dữ liệu phải bị từ chối',
    });
    expectStatus('PATCH ownerId bị từ chối', invalidOwnerPatch, 400);

    const invalidPhoneLengthPatch = await requestProfile(apiBaseUrl, tokenA, 'PATCH', {
      phone: '0'.repeat(31),
    });
    expectStatus('PATCH phone > 30 ký tự bị từ chối', invalidPhoneLengthPatch, 400);

    const probeNameOnly = `HireUS name ${randomUUID()}`;
    const probePhoneOnly = '0900000001';
    const probeNameBoth = `HireUS both ${randomUUID()}`;
    const probePhoneBoth = '0900000002';

    mutationMayHaveStarted = true;
    // Kiểm tra PATCH riêng fullName -> giữ nguyên phone ban đầu.
    const patchNameOnly = await requestProfile(apiBaseUrl, tokenA, 'PATCH', {
      fullName: probeNameOnly,
    });
    expectStatus('PATCH riêng fullName User A', patchNameOnly, 200);
    readProfile('Response PATCH riêng fullName User A', patchNameOnly, identityA.email);
    if (
      patchNameOnly.body.fullName !== probeNameOnly ||
      patchNameOnly.body.phone !== originalProfileA.phone
    ) {
      throw new Error('PATCH riêng fullName không giữ nguyên phone ban đầu.');
    }

    // Kiểm tra PATCH riêng phone -> giữ nguyên fullName mới cập nhật.
    const patchPhoneOnly = await requestProfile(apiBaseUrl, tokenA, 'PATCH', {
      phone: probePhoneOnly,
    });
    expectStatus('PATCH riêng phone User A', patchPhoneOnly, 200);
    readProfile('Response PATCH riêng phone User A', patchPhoneOnly, identityA.email);
    if (
      patchPhoneOnly.body.fullName !== probeNameOnly ||
      patchPhoneOnly.body.phone !== probePhoneOnly
    ) {
      throw new Error('PATCH riêng phone không giữ nguyên fullName hiện có.');
    }

    // Kiểm tra PATCH đồng thời cả fullName và phone trong một transaction.
    const patchBoth = await requestProfile(apiBaseUrl, tokenA, 'PATCH', {
      fullName: probeNameBoth,
      phone: probePhoneBoth,
    });
    expectStatus('PATCH đồng thời fullName + phone User A', patchBoth, 200);
    readProfile('Response PATCH cả hai trường User A', patchBoth, identityA.email);
    if (
      patchBoth.body.fullName !== probeNameBoth ||
      patchBoth.body.phone !== probePhoneBoth
    ) {
      throw new Error('PATCH cả hai trường User A không trả lại giá trị vừa gửi.');
    }

    // Kiểm tra RLS và phân quyền trực tiếp trên PostgREST ngay sau khi PATCH đã chắc chắn có hàng user_profiles.
    await verifyUserProfilesReadIsolation(
      projectUrl, publishableKey, tokenA, tokenB, identityA.id,
    );
    await verifyDirectPostgrestSecurity(
      projectUrl, publishableKey, tokenA, tokenB, identityA.id,
    );

    const [afterA, afterB] = await Promise.all([
      requestProfile(apiBaseUrl, tokenA),
      requestProfile(apiBaseUrl, tokenB),
    ]);
    expectStatus('GET sau PATCH User A', afterA, 200);
    expectStatus('GET isolation User B', afterB, 200);
    const profileAfterA = readProfile('Profile User A sau PATCH', afterA, identityA.email);
    const profileAfterB = readProfile('Profile User B sau PATCH User A', afterB, identityB.email);
    if (profileAfterA.fullName !== probeNameBoth || profileAfterA.phone !== probePhoneBoth) {
      throw new Error('GET User A không thấy thay đổi đã lưu.');
    }
    if (
      profileAfterB.fullName !== originalProfileB.fullName ||
      profileAfterB.phone !== originalProfileB.phone
    ) {
      throw new Error('PATCH User A làm thay đổi Profile User B.');
    }
    console.log('PASS isolation: cập nhật User A không làm đổi Profile User B');
  } finally {
    if (mutationMayHaveStarted && originalProfileA) {
      try {
        const restore = await requestProfile(apiBaseUrl, tokenA, 'PATCH', originalProfileA);
        expectStatus('Khôi phục Profile User A', restore, 200);
        const restored = await requestProfile(apiBaseUrl, tokenA);
        expectStatus('GET xác nhận khôi phục User A', restored, 200);
        const restoredFields = readProfile(
          'Profile User A sau khôi phục',
          restored,
          emailA,
        );
        if (
          restoredFields.fullName !== originalProfileA.fullName ||
          restoredFields.phone !== originalProfileA.phone
        ) {
          throw new Error('Giá trị Profile User A chưa được khôi phục.');
        }
      } catch (error) {
        process.exitCode = 1;
        const message = error instanceof Error ? error.message : 'lỗi không xác định';
        console.error(`FAIL khôi phục User A: ${message}`);
      }
    }
  }
}

// Báo lỗi tổng quát, không in access token, key hay nội dung Profile.
main().catch((error) => {
  process.exitCode = 1;
  const message = error instanceof Error ? error.message : 'lỗi không xác định';
  console.error(`FAIL integration verification: ${message}`);
});
