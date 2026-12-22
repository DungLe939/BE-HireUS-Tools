// Script kiểm thử tích hợp thật cho Stage 9.4 Achievement Library theo contract achievements-v1.md.
// Yêu cầu: đã áp dụng migration 003 và 004 trên Supabase remote, Backend chạy local, và 2 tài khoản test chuyên dụng.
import assert from 'node:assert/strict';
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

// Nhập email tài khoản test từ terminal tương tác.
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

// Che ký tự password khi nhập qua terminal và xóa khỏi biến ngay sau khi đăng nhập.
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

// Đăng nhập tài khoản test qua Supabase Auth password grant, tuyệt đối không in JWT.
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
        'Content-Type': 'application/json',
      },
      body: requestBody,
    });
  } finally {
    requestBody = '';
  }

  const payload = await response.json().catch(() => null);
  const accessToken = payload?.access_token;
  const userId = payload?.user?.id;
  if (!response.ok || typeof accessToken !== 'string' || typeof userId !== 'string') {
    throw new Error(`${label}: đăng nhập thất bại (HTTP ${response.status}).`);
  }
  return { accessToken, userId };
}

// Gửi request HTTP tới NestJS Backend và parse JSON an toàn.
async function requestApi(baseUrl, path, accessToken, method = 'GET', body) {
  const headers = { Accept: 'application/json' };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const parsedBody = await response.json().catch(() => null);
  return { status: response.status, body: parsedBody };
}

// Gọi PostgREST trực tiếp để kiểm tra RLS và column-level grants trên bảng user_achievements.
async function requestPostgrest(projectUrl, publishableKey, path, accessToken, method = 'GET', body) {
  const headers = {
    apikey: publishableKey,
    Authorization: `Bearer ${accessToken}`,
    Accept: 'application/json',
    Prefer: 'return=representation',
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${projectUrl}/rest/v1/${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const parsedBody = await response.json().catch(() => null);
  return { status: response.status, body: parsedBody };
}

// Khẳng định status HTTP và mã code trả về từ Backend.
function expectStatus(label, response, expectedStatus, expectedCode) {
  assert.equal(
    response.status,
    expectedStatus,
    `${label}: mong đợi HTTP ${expectedStatus} nhưng nhận HTTP ${response.status} (code=${response.body?.code ?? 'none'})`,
  );
  if (expectedCode) {
    assert.equal(response.body?.code, expectedCode, `${label}: sai mã code`);
  }
}

async function main() {
  if (process.env.SUPABASE_ACHIEVEMENT_TEST_ALLOW_MUTATION !== 'true') {
    throw new Error(
      'Script chỉ chạy khi bật SUPABASE_ACHIEVEMENT_TEST_ALLOW_MUTATION=true sau khi migration 003/004 đã áp dụng.',
    );
  }

  const projectUrl = readRequiredEnvironment('SUPABASE_URL').replace(/\/+$/, '');
  const publishableKey = readRequiredEnvironment('SUPABASE_PUBLISHABLE_KEY');
  const rawApiBase =
    process.env.API_BASE_URL?.trim() ||
    process.env.BACKEND_BASE_URL?.trim() ||
    'http://localhost:3001';
  const apiBaseUrl = rawApiBase.replace(/\/+$/, '');
  const parsedApiUrl = new URL(apiBaseUrl);
  if (
    parsedApiUrl.hostname !== 'localhost' &&
    parsedApiUrl.hostname !== '127.0.0.1' &&
    parsedApiUrl.hostname !== '::1'
  ) {
    throw new Error('API_BASE_URL chỉ được trỏ tới Backend local trong script kiểm thử này.');
  }

  assert.equal(
    projectUrl,
    EXPECTED_PROJECT_URL,
    `SUPABASE_URL phải trỏ tới project hiện hành (${EXPECTED_PROJECT_URL}).`,
  );

  const accountA = await signInTestUser(projectUrl, publishableKey, 'tài khoản test A');
  const accountB = await signInTestUser(projectUrl, publishableKey, 'tài khoản test B');
  assert.notEqual(accountA.userId, accountB.userId, 'Hai tài khoản test phải khác nhau.');

  const createdAchievementIds = [];
  const createdCvIds = [];

  try {
    // 1. Không token bị chặn 401.
    expectStatus('GET không token trả 401', await requestApi(apiBaseUrl, '/api/v1/achievements', null), 401, 'UNAUTHENTICATED');

    // 2. Tạo tối giản (chỉ title + description) & tạo từ GitHub đầy đủ.
    const minimalRes = await requestApi(apiBaseUrl, '/api/v1/achievements', accountA.accessToken, 'POST', {
      title: 'Giải Nhì Hackathon QA',
      description: 'Nguyên mẫu ứng dụng tuyển dụng.',
    });
    expectStatus('POST tối giản', minimalRes, 201);
    createdAchievementIds.push(minimalRes.body.id);
    console.log(`Đã tạo Achievement tối giản test: ${minimalRes.body.id}`);
    assert.equal(minimalRes.body.itemType, null);
    assert.equal(minimalRes.body.personalContribution, null);
    assert.equal(minimalRes.body.sourceType, 'manual');

    const githubRes = await requestApi(apiBaseUrl, '/api/v1/achievements', accountA.accessToken, 'POST', {
      title: 'HireUS Achievement QA GitHub',
      description: 'Dự án nhập từ GitHub.',
      itemType: 'project',
      sourceType: 'github',
      githubRepoUrl: 'https://github.com/example/hireus-qa',
      repoDescriptionRaw: 'README nguyên bản từ GitHub.',
      role: 'Backend Developer',
      techStack: ['NestJS', 'Supabase', 'NestJS'],
      startDate: '2026-09-01',
      endDate: '2026-12-14',
    });
    expectStatus('POST GitHub đầy đủ', githubRes, 201);
    createdAchievementIds.push(githubRes.body.id);
    console.log(`Đã tạo Achievement GitHub test: ${githubRes.body.id}`);
    assert.deepEqual(githubRes.body.techStack, ['NestJS', 'Supabase']);
    assert.equal(githubRes.body.personalContribution, null);

    // 3. Liệt kê + lọc + đọc chi tiết + PATCH partial bảo toàn metadata + kiểm tra 400 validation.
    const listFiltered = await requestApi(
      apiBaseUrl,
      '/api/v1/achievements?itemType=project&sourceType=github',
      accountA.accessToken,
    );
    expectStatus('GET lọc GitHub project', listFiltered, 200);
    assert.ok(listFiltered.body.items.some((item) => item.id === githubRes.body.id));

    const getDetail = await requestApi(
      apiBaseUrl,
      `/api/v1/achievements/${githubRes.body.id}`,
      accountA.accessToken,
    );
    expectStatus('GET chi tiết GitHub achievement', getDetail, 200);
    assert.equal(getDetail.body.repoDescriptionRaw, 'README nguyên bản từ GitHub.');

    const patchPreserveRes = await requestApi(
      apiBaseUrl,
      `/api/v1/achievements/${githubRes.body.id}`,
      accountA.accessToken,
      'PATCH',
      { title: 'HireUS Achievement QA GitHub Updated' },
    );
    expectStatus('PATCH partial phải giữ nguyên metadata còn lại', patchPreserveRes, 200);
    assert.deepEqual(patchPreserveRes.body.techStack, ['NestJS', 'Supabase']);
    assert.equal(patchPreserveRes.body.githubRepoUrl, 'https://github.com/example/hireus-qa');
    assert.equal(patchPreserveRes.body.repoDescriptionRaw, 'README nguyên bản từ GitHub.');
    assert.equal(patchPreserveRes.body.startDate, '2026-09-01');
    assert.equal(patchPreserveRes.body.endDate, '2026-12-14');

    const patchRes = await requestApi(
      apiBaseUrl,
      `/api/v1/achievements/${minimalRes.body.id}`,
      accountA.accessToken,
      'PATCH',
      { personalContribution: 'Thiết kế luồng dữ liệu.', itemType: 'award' },
    );
    expectStatus('PATCH bổ sung trường', patchRes, 200);
    assert.equal(patchRes.body.personalContribution, 'Thiết kế luồng dữ liệu.');
    assert.equal(patchRes.body.itemType, 'award');

    const invalidDate = await requestApi(
      apiBaseUrl,
      `/api/v1/achievements/${minimalRes.body.id}`,
      accountA.accessToken,
      'PATCH',
      { startDate: '2026-12-10', endDate: '2026-11-01' },
    );
    expectStatus('PATCH ngày ngược trả 400', invalidDate, 400, 'VALIDATION_ERROR');

    // 4. Kiểm tra User B không đọc/sửa/xóa được qua API và PostgREST trực tiếp.
    expectStatus(
      'User B GET chéo trả 404',
      await requestApi(apiBaseUrl, `/api/v1/achievements/${minimalRes.body.id}`, accountB.accessToken),
      404,
      'ACHIEVEMENT_NOT_FOUND',
    );
    expectStatus(
      'User B PATCH chéo trả 404',
      await requestApi(apiBaseUrl, `/api/v1/achievements/${minimalRes.body.id}`, accountB.accessToken, 'PATCH', {
        title: 'Hack Cross User',
      }),
      404,
      'ACHIEVEMENT_NOT_FOUND',
    );
    expectStatus(
      'User B DELETE chéo trả 404',
      await requestApi(apiBaseUrl, `/api/v1/achievements/${minimalRes.body.id}`, accountB.accessToken, 'DELETE'),
      404,
      'ACHIEVEMENT_NOT_FOUND',
    );

    const directPostgrestB = await requestPostgrest(
      projectUrl,
      publishableKey,
      `user_achievements?id=eq.${minimalRes.body.id}&select=id`,
      accountB.accessToken,
    );
    assert.equal(directPostgrestB.status, 200);
    assert.deepEqual(directPostgrestB.body, [], 'RLS phải chặn User B đọc trực tiếp từ PostgREST');

    // Kiểm tra column-level GRANT chặn sửa updated_at trực tiếp và RLS chặn User B sửa/xóa trực tiếp.
    const directUpdatedAtPatch = await requestPostgrest(
      projectUrl,
      publishableKey,
      `user_achievements?id=eq.${minimalRes.body.id}`,
      accountA.accessToken,
      'PATCH',
      { updated_at: '2020-01-01T00:00:00Z' },
    );
    assert.ok(
      [401, 403].includes(directUpdatedAtPatch.status),
      `Column grant user_achievements.updated_at phải bị chặn (HTTP ${directUpdatedAtPatch.status}).`,
    );

    const directCrossPatch = await requestPostgrest(
      projectUrl,
      publishableKey,
      `user_achievements?id=eq.${minimalRes.body.id}`,
      accountB.accessToken,
      'PATCH',
      { title: 'Hack Direct' },
    );
    assert.ok(
      directCrossPatch.status !== 200 || (Array.isArray(directCrossPatch.body) && directCrossPatch.body.length === 0),
      'RLS phải chặn User B PATCH trực tiếp user_achievements của User A.',
    );

    const directCrossDelete = await requestPostgrest(
      projectUrl,
      publishableKey,
      `user_achievements?id=eq.${minimalRes.body.id}`,
      accountB.accessToken,
      'DELETE',
    );
    assert.ok(
      directCrossDelete.status !== 200 || (Array.isArray(directCrossDelete.body) && directCrossDelete.body.length === 0),
      'RLS phải chặn User B DELETE trực tiếp user_achievements của User A.',
    );

    // 5. Độc lập snapshot với CV: tạo CV có bản sao achievement -> sửa rồi xóa achievement gốc -> CV giữ nguyên.
    const cvCreate = await requestApi(apiBaseUrl, '/api/v1/cvs', accountA.accessToken, 'POST', {
      title: 'CV Kiểm Tra Độc Lập Snapshot',
      selectedTemplate: 'modern-clean',
      document: {
        personalInfo: { fullName: 'QA User A', headline: '', email: '', phone: '', location: '' },
        summary: '',
        education: [],
        experience: [],
        projects: [],
        skills: [],
        links: [],
        achievements: [
          {
            id: 'snapshot-qa-1',
            title: minimalRes.body.title,
            description: minimalRes.body.description,
          },
        ],
      },
    });
    expectStatus('POST CV kèm snapshot achievement', cvCreate, 201);
    createdCvIds.push(cvCreate.body.id);
    console.log(`Đã tạo CV snapshot test: ${cvCreate.body.id}`);

    expectStatus(
      'Sửa achievement gốc sau khi tạo CV',
      await requestApi(apiBaseUrl, `/api/v1/achievements/${minimalRes.body.id}`, accountA.accessToken, 'PATCH', {
        title: 'Tiêu đề mới không làm đổi CV',
      }),
      200,
    );
    expectStatus(
      'Xóa achievement gốc sau khi tạo CV',
      await requestApi(apiBaseUrl, `/api/v1/achievements/${minimalRes.body.id}`, accountA.accessToken, 'DELETE'),
      204,
    );
    createdAchievementIds.shift();

    const cvAfter = await requestApi(apiBaseUrl, `/api/v1/cvs/${cvCreate.body.id}`, accountA.accessToken);
    expectStatus('GET CV sau khi sửa và xóa achievement gốc', cvAfter, 200);
    assert.deepEqual(cvAfter.body.document.achievements, [
      {
        id: 'snapshot-qa-1',
        title: 'Giải Nhì Hackathon QA',
        description: 'Nguyên mẫu ứng dụng tuyển dụng.',
      },
    ]);
    console.log('PASS toàn bộ kiểm thử Achievement API, RLS 2 tài khoản và độc lập snapshot CV.');
  } finally {
    for (const achId of createdAchievementIds) {
      try {
        const delRes = await requestApi(apiBaseUrl, `/api/v1/achievements/${achId}`, accountA.accessToken, 'DELETE');
        if (delRes.status !== 204 && delRes.status !== 404) {
          console.error(`FAIL dọn Achievement test ${achId}: HTTP ${delRes.status}`);
          process.exitCode = 1;
        } else {
          const checkGone = await requestApi(apiBaseUrl, `/api/v1/achievements/${achId}`, accountA.accessToken);
          if (checkGone.status !== 404) {
            console.error(`FAIL xác nhận xóa Achievement test ${achId}: HTTP ${checkGone.status}`);
            process.exitCode = 1;
          } else {
            console.log(`PASS xóa và xác nhận sạch Achievement test ${achId}`);
          }
        }
      } catch (err) {
        process.exitCode = 1;
        console.error(`FAIL dọn Achievement test ${achId}:`, err instanceof Error ? err.message : 'lỗi');
      }
    }
    for (const cvId of createdCvIds) {
      try {
        const delRes = await requestApi(apiBaseUrl, `/api/v1/cvs/${cvId}`, accountA.accessToken, 'DELETE');
        if (delRes.status !== 204 && delRes.status !== 404) {
          console.error(`FAIL dọn CV snapshot test ${cvId}: HTTP ${delRes.status}`);
          process.exitCode = 1;
        } else {
          const checkGone = await requestApi(apiBaseUrl, `/api/v1/cvs/${cvId}`, accountA.accessToken);
          if (checkGone.status !== 404) {
            console.error(`FAIL xác nhận xóa CV snapshot test ${cvId}: HTTP ${checkGone.status}`);
            process.exitCode = 1;
          } else {
            console.log(`PASS xóa và xác nhận sạch CV snapshot test ${cvId}`);
          }
        }
      } catch (err) {
        process.exitCode = 1;
        console.error(`FAIL dọn CV snapshot test ${cvId}:`, err instanceof Error ? err.message : 'lỗi');
      }
    }
  }
}

main().catch((error) => {
  process.exitCode = 1;
  const message = error instanceof Error ? error.message : 'lỗi không xác định';
  console.error(`FAIL Achievement integration verification: ${message}`);
});
