import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyPlan, classifyEntry, compareAndSetUrl, validatePlan } from './vmi-question-apply.mjs';

const taxonomy = { version: 1, topics: { 'web.javascript': { positions: ['FRONTEND'] } } };
const endpoint = new URL('https://demo.example/rest/v1/interview_questions');
const original = {
  id: '11111111-1111-1111-1111-111111111111', source_id: '22222222-2222-2222-2222-222222222222',
  content_eng: 'What does "let" do, and why? (Discuss.)\nKeep spaces.  ', content_vie: null, question_tag: null,
};
const questionTag = { version: 1, topics: ['web.javascript'], positions: ['FRONTEND'], level: 'ANY', kind: 'TECHNICAL' };
const proposal = { original, proposedPatch: { content_vie: 'let dùng làm gì?', question_tag: questionTag } };

// Mỗi ca lấy trạng thái trước và sau từ cùng một đường kiểm tra đầu vào như CLI.
function entry(item = proposal) {
  return validatePlan(JSON.stringify(item), taxonomy)[0];
}

// Cột gốc, cột ngoài phạm vi, ID trùng và tag không hợp lệ phải dừng cả kế hoạch.
test('chặn ghi đè nguồn hoặc tag sai trước khi kết nối', () => {
  assert.throws(() => entry({ ...proposal, proposedPatch: { ...proposal.proposedPatch, content_eng: 'other' } }), /đè nội dung/);
  assert.throws(() => entry({ ...proposal, proposedPatch: { ...proposal.proposedPatch, source_id: 'something' } }), /tag hoặc cột/);
  assert.throws(() => validatePlan([proposal, proposal].map((row) => JSON.stringify(row)).join('\n'), taxonomy), /bị trùng/);
  assert.throws(() => entry({ ...proposal, proposedPatch: { ...proposal.proposedPatch,
    question_tag: { ...questionTag, positions: ['MOBILE'] },
  } }), /tag hoặc cột/);
  assert.throws(() => entry({ ...proposal, proposedPatch: { ...proposal.proposedPatch,
    question_tag: { ...questionTag, positions: [], topics: [] },
  } }), /tag hoặc cột/);

  const disabled = { ...questionTag, positions: [], topics: [], eligibleForInterview: false };
  assert.equal(entry({ ...proposal, proposedPatch: { ...proposal.proposedPatch,
    question_tag: disabled,
  } }).after.question_tag.eligibleForInterview, false);
  assert.equal(entry({ ...proposal, proposedPatch: null }).patch, null);
});

// Bộ lọc lưu đúng dữ liệu gốc có dấu câu và phân biệt NULL với khoảng trắng.
test('CAS gắn đồng thời điều kiện cho ID, hai ngôn ngữ, nguồn và tag', () => {
  const target = compareAndSetUrl(endpoint, original);
  assert.equal(target.searchParams.get('id'), `eq.${original.id}`);
  assert.equal(target.searchParams.get('source_id'), `eq.${original.source_id}`);
  assert.equal(target.searchParams.get('content_eng'), `eq.${original.content_eng}`);
  assert.equal(target.searchParams.get('content_vie'), 'is.null');
  assert.equal(target.searchParams.get('question_tag'), 'is.null');
  assert.equal(compareAndSetUrl(endpoint, { ...original, content_vie: '' }).searchParams.get('content_vie'), 'eq.');
});

// Đọc lặp lại không sửa hàng đã đủ hoặc hàng bị người khác chỉnh.
test('phân biệt đang chờ, đã ghi và xung đột từ dữ liệu đọc lại', () => {
  const planned = entry();
  assert.equal(classifyEntry(original, planned), 'pending');
  assert.equal(classifyEntry(planned.after, planned), 'verified');
  assert.equal(classifyEntry({ ...original, content_vie: 'Một bản dịch khác' }, planned), 'conflict');
  assert.equal(classifyEntry(undefined, planned), 'conflict');
});

// Xác nhận đã sao lưu trước khi gửi PATCH, kiểm tra đọc lại và chạy lại không nhân đôi.
test('ghi có sao lưu, đọc lại trước khi báo hoàn tất và tiếp tục an toàn', async (t) => {
  const planned = entry();
  const directory = await mkdtemp(join(tmpdir(), 'vmi-apply-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const audit = join(directory, 'audit.jsonl');
  let stored = original;
  let wrote = 0;
  t.mock.method(console, 'log');
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (opts.method === 'GET') return Response.json([stored]);

    assert.equal(opts.method, 'PATCH');
    const backup = (await readFile(audit, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.deepEqual(backup[1], planned);
    assert.equal((await stat(audit)).mode & 0o777, 0o600);
    assert.equal(url.searchParams.get('content_eng'), `eq.${original.content_eng}`);
    assert.equal(opts.headers.Prefer, 'return=representation');
    stored = { ...stored, ...JSON.parse(opts.body) };
    wrote++;
    return Response.json([stored]);
  });
  const config = { endpoint, secret: 'test-only', entries: [planned], concurrency: 1, audit };
  await applyPlan(config);
  assert.equal(wrote, 0);
  await applyPlan({ ...config, apply: true });
  await applyPlan({ ...config, apply: true });
  assert.equal(wrote, 1);
  assert.deepEqual(stored, planned.after);
});

// Nếu snapshot đã lệch thì không gửi PATCH, kể cả khi CLI chạy ở chế độ áp dụng.
test('xung đột preflight không thay đổi dữ liệu', async (t) => {
  t.mock.method(console, 'log');
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    assert.equal(opts.method, 'GET');
    return Response.json([{ ...original, content_eng: 'A newer source' }]);
  });
  await assert.rejects(applyPlan({ endpoint, secret: 'test-only', entries: [entry()],
    concurrency: 1, apply: true, audit: 'unused.jsonl',
  }), /Dừng trước khi ghi/);
});

// Server ghi xong nhưng mất gói phản hồi. Điều kiện CAS khiến lần gửi lại không đè dữ liệu.
test('phục hồi khi phản hồi của PATCH đầu tiên bị mất', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'vmi-apply-retry-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const planned = entry();
  let stored = original;
  let writes = 0;
  t.mock.method(console, 'log');
  t.mock.method(globalThis, 'fetch', async (_url, opts) => {
    if (opts.method === 'GET') return Response.json([stored]);
    if (stored.question_tag !== null) return Response.json([]);
    stored = { ...stored, ...JSON.parse(opts.body) };
    writes++;
    throw new Error('Mất mạng sau khi ghi');
  });
  await applyPlan({ endpoint, secret: 'test-only', entries: [planned], concurrency: 1, apply: true,
    audit: join(directory, 'audit.jsonl') });
  assert.equal(writes, 1);
  assert.deepEqual(stored, planned.after);
});
