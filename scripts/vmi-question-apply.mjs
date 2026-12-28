import { isDeepStrictEqual, parseArgs } from 'node:util';
import { open, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const languageFields = ['content_eng', 'content_vie'];
const stateFields = ['id', 'source_id', ...languageFields, 'question_tag'];
const tagFields = new Set(['version', 'topics', 'positions', 'level', 'kind', 'duplicateGroup', 'eligibleForInterview']);
const levels = ['INTERN', 'FRESHER', 'ANY'];
const kinds = ['OPENING', 'TECHNICAL', 'CLOSING'];
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const maxTextLength = 2400;

// Phân biệt đối tượng JSON, mảng và NULL khi kiểm tra cả bản gốc lẫn đề xuất.
function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Kiểm tra tag theo taxonomy chính thức để script ghi cùng cấu trúc backend đọc.
function validTag(tag, taxonomy) {
  // Câu ngoài danh mục có thể giữ bản dịch để rà nhưng phải tắt và để rỗng cả hai danh sách.
  const minimumTopics = tag?.eligibleForInterview === false ? 0 : 1;
  if (!record(tag) || Object.keys(tag).some((key) => !tagFields.has(key)) ||
      tag.version !== taxonomy.version || !levels.includes(tag.level) || !kinds.includes(tag.kind) ||
      !Array.isArray(tag.topics) || tag.topics.length < minimumTopics || tag.topics.length > 3 ||
      new Set(tag.topics).size !== tag.topics.length ||
      !tag.topics.every((topic) => typeof topic === 'string' && Object.hasOwn(taxonomy.topics, topic)) ||
      !Array.isArray(tag.positions) || Boolean(tag.positions.length) !== Boolean(tag.topics.length) ||
      new Set(tag.positions).size !== tag.positions.length) return false;

  const allowedPositions = new Set(tag.topics.flatMap((topic) => taxonomy.topics[topic].positions));
  return tag.positions.every((position) => allowedPositions.has(position)) &&
    (!Object.hasOwn(tag, 'duplicateGroup') || (typeof tag.duplicateGroup === 'string' && !!tag.duplicateGroup.trim() && tag.duplicateGroup.length <= 128)) &&
    (!Object.hasOwn(tag, 'eligibleForInterview') || typeof tag.eligibleForInterview === 'boolean');
}

// Kiểm tra toàn bộ file trước khi cập nhật bất kỳ câu nào. Đề xuất rỗng được đếm riêng.
export function validatePlan(lines, taxonomy) {
  const entries = [];
  const seen = new Set();
  for (const [index, line] of lines.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let item;
    try {
      item = JSON.parse(line);
    } catch {
      throw new Error(`JSONL dòng ${index + 1} không hợp lệ.`);
    }
    const original = item?.original;
    const patch = item?.proposedPatch;
    const id = original?.id;
    if (!record(original) || !stateFields.every((key) => Object.hasOwn(original, key)) ||
        typeof id !== 'string' || !uuid.test(id) || seen.has(id) ||
        (original.source_id !== null && (typeof original.source_id !== 'string' || !uuid.test(original.source_id))) ||
        languageFields.some((field) => original[field] !== null && typeof original[field] !== 'string')) {
      throw new Error(`Bản gốc thiếu trường, có ID sai hoặc bị trùng ở dòng ${index + 1}.`);
    }
    seen.add(id);
    const before = Object.fromEntries(stateFields.map((field) => [field, original[field]]));
    if (patch === null) {
      entries.push({ before, after: before, patch: null });
      continue;
    }
    if (!record(patch) || Object.keys(patch).some((key) => ![...languageFields, 'question_tag'].includes(key)) ||
        !validTag(patch.question_tag, taxonomy)) {
      throw new Error(`Đề xuất tag hoặc cột không hợp lệ ở dòng ${index + 1}.`);
    }
    // Chỉ bổ sung bản dịch khi snapshot chưa có chữ, đồng thời cần đủ hai ngôn ngữ sau khi ghi.
    for (const field of languageFields) {
      if (Object.hasOwn(patch, field) &&
          (before[field]?.trim() || typeof patch[field] !== 'string' || !patch[field].trim() || patch[field].length > maxTextLength)) {
        throw new Error(`Bản dịch có thể đè nội dung gốc hoặc không hợp lệ ở dòng ${index + 1}.`);
      }
      if (!(patch[field] ?? before[field])?.trim()) {
        throw new Error(`Thiếu một ngôn ngữ sau khi cập nhật dòng ${index + 1}.`);
      }
    }
    entries.push({ before, after: { ...before, ...patch }, patch });
  }
  if (!entries.length) throw new Error('Tệp kế hoạch không có bản ghi.');
  return entries;
}

// Mỗi cột là một bộ lọc PostgREST riêng để chuỗi có dấu câu không đi qua cú pháp and/or.
export function compareAndSetUrl(endpoint, before) {
  const target = new URL(endpoint);
  target.searchParams.set('select', stateFields.join(','));
  for (const column of stateFields) {
    const value = before[column];
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    target.searchParams.set(column, value === null ? 'is.null' : `eq.${serialized}`);
  }
  return target;
}

// So theo từng trường, giữ nguyên nội dung Unicode, khoảng trắng và metadata JSON.
function sameState(actual, expected) {
  return actual !== undefined && stateFields.every((field) => isDeepStrictEqual(actual[field], expected[field]));
}

// Chỉ coi dữ liệu đã ghi khi mọi trường đúng với trạng thái sau cập nhật.
export function classifyEntry(actual, entry) {
  if (sameState(actual, entry.after)) return 'verified';
  if (sameState(actual, entry.before)) return 'pending';
  return 'conflict';
}

// Trả kết quả theo đúng thứ tự đầu vào và giới hạn số yêu cầu song song khi ghi Supabase.
async function mapConcurrent(items, concurrency, task) {
  let next = 0;
  const output = [];
  // Các worker dùng chỉ mục chung để không chạy cùng một ID hai lần trong một lượt.
  async function worker() {
    while (next < items.length) {
      const index = next++;
      output[index] = await task(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return output;
}

// Đọc JSON an toàn và chỉ giữ tên thao tác, mã HTTP trong lỗi, tránh lộ URL, khóa hoặc câu hỏi.
async function rest(target, secret, method = 'GET', patch) {
  const headers = { apikey: secret };
  if (patch !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'return=representation';
  }
  let response;
  try {
    response = await fetch(target, {
      method, headers, body: patch === undefined ? undefined : JSON.stringify(patch),
      redirect: 'error', signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new Error(`${method} không nhận được phản hồi.`, { cause: 'network' });
  }
  if (!response.ok) throw new Error(`${method} HTTP ${response.status}.`, { cause: response.status });
  const data = await response.json().catch(() => null);
  if (!Array.isArray(data)) throw new Error(`${method} không trả về danh sách bản ghi.`);
  return data;
}

// Đọc lại an toàn khi Supabase tạm giới hạn hoặc mất kết nối.
async function readWithRetry(url, secret) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await rest(url, secret);
    } catch (error) {
      if (attempt === 3 || (error.cause !== 'network' && error.cause !== 429 && !(error.cause >= 500))) throw error;
      await delay(attempt * 500);
    }
  }
}

// Đọc theo nhóm ID có kích thước URL nhỏ và giới hạn đọc để ít ảnh hưởng phỏng vấn.
async function readStates(endpoint, secret, entries) {
  const chunks = [];
  for (let index = 0; index < entries.length; index += 70) {
    chunks.push(entries.slice(index, index + 70));
  }
  const rows = await mapConcurrent(chunks, 4, async (chunk) => {
    const target = new URL(endpoint);
    target.searchParams.set('select', stateFields.join(','));
    target.searchParams.set('id', `in.(${chunk.map(({ before }) => before.id).join(',')})`);
    target.searchParams.set('limit', String(chunk.length));
    return readWithRetry(target, secret);
  });
  return new Map(rows.flat().map((row) => [row.id, row]));
}

// Sao lưu nguyên trạng và trạng thái mong muốn trước khi gửi PATCH đầu tiên.
async function createAudit(path, entries, endpoint) {
  const handle = await open(path, 'wx', 0o600);
  try {
    const header = { type: 'vmi-question-apply', startedAt: new Date().toISOString(), target: endpoint.origin, rows: entries.length };
    await handle.writeFile([header, ...entries].map((entry) => JSON.stringify(entry)).join('\n') + '\n', 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// Mỗi PATCH chỉ đúng một ID với snapshot còn nguyên. Lỗi mạng có thể đã ghi nên lần lặp phải giữ CAS.
async function writeEntry(endpoint, secret, entry) {
  const target = compareAndSetUrl(endpoint, entry.before);
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const rows = await rest(target, secret, 'PATCH', entry.patch);
      if (rows.length > 1 || (rows.length === 1 && !sameState(rows[0], entry.after))) {
        return { id: entry.before.id, error: 'PATCH trả trạng thái bất ngờ.' };
      }
      // Mảng rỗng có thể là xung đột hoặc kết quả lần ghi trước đã thành công.
      return { id: entry.before.id };
    } catch (error) {
      if (attempt === 3 || (error.cause !== 'network' && error.cause !== 429 && !(error.cause >= 500))) {
        return { id: entry.before.id, error: error.message };
      }
      await delay(attempt * 500);
    }
  }
}

// Phân loại trước và sau ghi. Từ chối cập nhật nếu snapshot ban đầu đã lệch.
export async function applyPlan({ endpoint, secret, entries, apply, audit, concurrency }) {
  const selected = entries.filter((entry) => entry.patch);
  const current = await readStates(endpoint, secret, selected);
  const before = Object.groupBy(selected, (entry) => classifyEntry(current.get(entry.before.id), entry));
  const pending = before.pending ?? [];
  const conflict = before.conflict ?? [];
  console.log(JSON.stringify({ stage: 'preflight', total: entries.length, selected: selected.length,
    noPatch: entries.length - selected.length, alreadyVerified: before.verified?.length ?? 0,
    pending: pending.length, conflicts: conflict.map((entry) => entry.before.id) }));
  if (conflict.length) throw new Error('Có câu hỏi đã thay đổi từ lúc tạo đề xuất. Dừng trước khi ghi.');
  if (!apply || !pending.length) return;

  // Bản đối chiếu chỉ chứa các câu cần ghi và không bao gồm thông tin xác thực.
  await createAudit(audit, pending, endpoint);
  console.log(`Đã lưu bản đối chiếu ${pending.length} dòng trước khi ghi.`);
  let attempted = 0;
  const result = await mapConcurrent(pending, concurrency, async (entry) => {
    // Báo tiến độ xử lý. Kết luận thành công chỉ được lấy từ lượt đọc lại sau ghi.
    const outcome = await writeEntry(endpoint, secret, entry);
    attempted++;
    if (attempted % 100 === 0 || attempted === pending.length) {
      console.log(`Đã gửi PATCH cho ${attempted}/${pending.length} dòng.`);
    }
    return outcome;
  });
  const verified = await readStates(endpoint, secret, selected);
  const after = Object.groupBy(selected, (entry) => classifyEntry(verified.get(entry.before.id), entry));
  const remaining = [...(after.pending ?? []), ...(after.conflict ?? [])];
  const failures = new Map(result.map((item) => [item.id, item.error]));
  console.log(JSON.stringify({ stage: 'verify', verified: after.verified?.length ?? 0,
    remaining: remaining.map((entry) => ({ id: entry.before.id, error: failures.get(entry.before.id) })) }));
  if (remaining.length) throw new Error('Còn câu chưa ghi hoặc bị xung đột. Rà kết quả đọc lại trước khi chạy tiếp.');
}

// Chỉ cho phép ghi khi có cả cờ thực thi và đường dẫn nhật ký mới.
async function main() {
  const { values } = parseArgs({ options: {
    input: { type: 'string' }, apply: { type: 'boolean' }, audit: { type: 'string' },
    concurrency: { type: 'string', default: '8' }, 'write-limit': { type: 'string' },
  } });
  if (!values.input || (values.apply && !values.audit)) throw new Error(
    'Dùng --input <jsonl>. Thêm --apply --audit <tệp mới> để ghi thật.',
  );
  const concurrency = Number(values.concurrency);
  const writeLimit = values['write-limit'] === undefined ? Infinity : Number(values['write-limit']);
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 24 ||
      (writeLimit !== Infinity && (!Number.isSafeInteger(writeLimit) || writeLimit < 1))) {
    throw new Error('Tham số --concurrency hoặc --write-limit không hợp lệ.');
  }

  const { SUPABASE_URL: projectUrl, SUPABASE_SECRET_KEY: secret } = process.env;
  if (!projectUrl || !secret) throw new Error('Thiếu cấu hình Supabase.');
  let endpoint;
  try {
    endpoint = new URL('/rest/v1/interview_questions', projectUrl);
  } catch {
    throw new Error('Cấu hình URL Supabase không hợp lệ.');
  }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('URL Supabase phải dùng HTTPS, không nhúng thông tin xác thực.');
  }
  const taxonomy = JSON.parse(await readFile(new URL('../src/vmi/data/question-taxonomy.json', import.meta.url), 'utf8'));
  const entries = validatePlan(await readFile(values.input, 'utf8'), taxonomy);
  // Khi chạy canary, vẫn kiểm tra cú pháp và bất biến trên toàn bộ tệp trước.
  let applicable = 0;
  const selected = entries.filter((entry) => !entry.patch || ++applicable <= writeLimit);
  await applyPlan({ endpoint, secret, entries: selected, apply: values.apply, audit: values.audit, concurrency });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : 'Không thể cập nhật ngân hàng câu hỏi.');
    process.exitCode = 1;
  });
}
