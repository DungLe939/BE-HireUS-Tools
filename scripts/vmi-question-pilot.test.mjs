import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSample, reviewBulkRow, validateBatch } from './vmi-question-pilot.mjs';

// Dữ liệu thử mô phỏng các cột thực tế trong REST và nguồn theo danh mục VMI.
const providers = [
  { id: 'open', name: 'h5bp', url: 'https://github.com/h5bp/Front-end-Developer-Interview-Questions', license: 'MIT' },
  { id: 'private', name: 'Nguồn riêng', url: 'https://example.test/questions', license: 'MIT' },
];
const taxonomy = { version: 1, topics: { 'web.javascript': { positions: ['FRONTEND', 'FULLSTACK'] } } };

// Giữ cặp gốc nguyên vẹn, bao gồm dữ liệu NULL và chuỗi chỉ có khoảng trắng.
const questions = [
  { id: 'a', source_id: 'open', content_eng: '  What does `let` do?\n', content_vie: ' ', question_tag: null },
  { id: 'b', source_id: 'open', content_eng: null, content_vie: 'Closure là gì?', question_tag: null },
  { id: 'c', source_id: 'private', content_eng: 'Unlisted source', content_vie: null, question_tag: null },
  { id: 'd', source_id: 'open', content_eng: 'What does `let` do?', content_vie: null, question_tag: null },
  { id: 'e', source_id: 'open', content_eng: 'What is the DOM?', content_vie: 'DOM là gì?', question_tag: null },
];

// Tạo một đề xuất hợp lệ để mỗi ca thử có thể thay đổi đúng thuộc tính cần kiểm tra.
function proposal(id, translation) {
  return { id, translation, topics: ['web.javascript'], positions: ['FRONTEND'], level: 'INTERN', kind: 'TECHNICAL', issues: [], duplicateIds: [] };
}

// Pilot phải có hai hướng dịch và loại nguồn ngoài danh mục kể cả khi tự ghi MIT.
test('chọn mẫu theo hướng dịch và giữ lại nguồn chưa xác minh', () => {
  const { selected, inventory } = buildSample(questions, providers, 3);
  assert.deepEqual(selected.map(({ original }) => original.id), ['b', 'a', 'e']);
  assert.equal(inventory.rows, 5);
  assert.equal(inventory.held.unverified_source, 1);
  assert.equal(inventory.blankContentVie, 1);
  assert.equal(selected[1].source.license, 'MIT');
  assert.equal(selected[1].duplicateGroup, 'exact:a');
  assert.deepEqual(inventory.exactDuplicateGroups, [['a', 'd']]);
});

// Kết quả chỉ được bổ sung trường thiếu và liên kết bằng ID, kể cả khi Gemini đảo thứ tự.
test('điền đúng cột thiếu và giữ nguyên nội dung gốc', () => {
  const { selected } = buildSample(questions, providers, 3);
  const output = validateBatch([
    proposal('e', ''), proposal('a', 'Từ khóa `let` có tác dụng gì?'), proposal('b', 'What is a closure?'),
  ], selected, taxonomy);
  assert.equal(output[0].proposedPatch.content_eng, 'What is a closure?');
  assert.equal(Object.hasOwn(output[0].proposedPatch, 'content_vie'), false);
  assert.equal(output[1].original.content_eng, '  What does `let` do?\n');
  assert.equal(output[1].original.content_vie, ' ');
  assert.equal(output[1].proposedPatch.content_vie, 'Từ khóa `let` có tác dụng gì?');
  assert.equal(output[1].proposedPatch.question_tag.duplicateGroup, 'exact:a');
  assert.deepEqual(Object.keys(output[2].proposedPatch), ['question_tag']);
});

// ID thiếu, thừa hoặc lặp có thể gán nhầm bản dịch giữa các câu, nên loại toàn bộ phản hồi đó.
test('từ chối phản hồi không tương ứng một-một với ID yêu cầu', () => {
  const { selected } = buildSample(questions, providers, 2);
  assert.throws(() => validateBatch([proposal('b', 'Closure?')], selected, taxonomy), /ID/);
  assert.throws(() => validateBatch([proposal('b', 'Closure?'), proposal('b', 'Closure?')], selected, taxonomy), /ID/);
  assert.throws(() => validateBatch([proposal('b', 'Closure?'), proposal('c', 'Wrong row')], selected, taxonomy), /ID/);
});

// Các hàng lỗi cấu trúc/ngữ cảnh được ghi riêng để người rà thấy các lý do giữ lại.
test('giữ lại câu mất mã, sai vị trí hoặc cần ngữ cảnh', () => {
  const { selected } = buildSample(questions, providers, 3);
  const output = validateBatch([
    { ...proposal('b', 'What is a closure?'), issues: ['needs_context'] },
    proposal('a', 'Từ khóa có tác dụng gì?'),
    { ...proposal('e', ''), positions: ['MOBILE'] },
  ], selected, taxonomy);
  assert.deepEqual(output.map(({ issues }) => issues), [['needs_context'], ['code_changed'], ['invalid_tag']]);
  assert.ok(output.every(({ proposedPatch }) => proposedPatch === null));
});

// Lô toàn bảng vẫn lưu bản dịch, đồng thời chặn câu thiếu ngữ cảnh hoặc ngoài danh mục khỏi phỏng vấn.
test('giữ bản dịch của câu cần loại khỏi phiên phỏng vấn', () => {
  const { selected } = buildSample(questions, providers, 2);
  const output = validateBatch([
    { ...proposal('b', 'What is a closure?'), issues: ['needs_context'] },
    { ...proposal('a', 'Từ khóa `let` có tác dụng gì?'), issues: ['outside_taxonomy'], topics: [], positions: [] },
  ], selected, taxonomy, true);
  assert.equal(output[0].proposedPatch.content_eng, 'What is a closure?');
  assert.deepEqual(output[0].proposedPatch.question_tag.topics, ['web.javascript']);
  assert.equal(output[0].proposedPatch.question_tag.eligibleForInterview, false);
  assert.equal(output[1].proposedPatch.content_vie, 'Từ khóa `let` có tác dụng gì?');
  assert.deepEqual(output[1].proposedPatch.question_tag.topics, []);
  assert.equal(output[1].proposedPatch.question_tag.eligibleForInterview, false);
});

// Chặn câu thiếu phần nội dung đằng sau dấu hai chấm mà vẫn giữ bản dịch đã xác thực.
test('đánh dấu câu thiếu ngữ cảnh khi chuẩn bị file ghi', () => {
  const row = {
    original: { id: 'a', content_eng: 'Explain the following headers:', content_vie: null },
    proposedPatch: { content_vie: 'Giải thích các header sau:', question_tag: { topics: ['web.javascript'] } },
    issues: [],
  };
  const reviewed = reviewBulkRow(row);
  assert.equal(reviewed.proposedPatch.content_vie, row.proposedPatch.content_vie);
  assert.equal(reviewed.proposedPatch.question_tag.eligibleForInterview, false);
  assert.deepEqual(reviewed.issues, ['manual_review']);
  assert.equal(row.proposedPatch.question_tag.eligibleForInterview, undefined);
});

// Cho phép thêm định dạng identifier, nhưng mọi span mã nguồn ban đầu vẫn phải nguyên vẹn.
test('lô toàn bảng chấp nhận định dạng mã bổ sung và loại gợi ý trùng chứa ID lạ', () => {
  const { selected } = buildSample(questions, providers, 2);
  const [first, second] = validateBatch([
    { ...proposal('b', 'What is a `closure`?'), duplicateIds: ['outside-batch'] },
    proposal('a', '`Từ khóa` `let` có tác dụng gì?'),
  ], selected, taxonomy, true);
  assert.equal(first.proposedPatch.content_eng, 'What is a `closure`?');
  assert.deepEqual(first.duplicateIds, []);
  assert.equal(second.proposedPatch.content_vie, '`Từ khóa` `let` có tác dụng gì?');
});
