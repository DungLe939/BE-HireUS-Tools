import {
  ConfirmationRequiredError,
  InvalidAssessmentError,
  Rational,
  buildOverallExplanationVi,
  classifyScoreRational,
  filterScorableFacts,
  scoreConfirmedAssessments,
  type ScoringRoleLookup,
} from './scorer';
import type { ExtractedFact, ScoringAssessmentInput } from './types';

/**
 * Bộ kiểm thử đơn vị cho bộ chấm điểm phân số chính xác `scorer.ts`.
 *
 * Mục tiêu:
 * - Xác minh cổng xác nhận `UC-JM-02` (`confirmed = false` phải bị chặn bằng `ConfirmationRequiredError`).
 * - Xác minh `NFR-JM-03` (mảng rỗng hoặc dữ liệu sai ném `InvalidAssessmentError`, không trả 0% giả tạo).
 * - Xác minh loại bỏ tuyệt đối các fact `job_context_only` và `source_record_only`.
 * - Xác minh trọng số `2 / 1 / 1` (`required / preferred / unspecified`), trần `79%` (`BR-JM-05`),
 *   phân loại màu trước khi làm tròn (`BR-JM-06`), quy ước `experience.duration` không bắt buộc,
 *   và câu giải thích tiếng Việt kèm lưu ý miễn trừ trách nhiệm.
 */
describe('scorer (BigInt Rational Scoring Engine)', () => {
  // Bộ tra cứu vai trò tối giản giả lập KbLoaderService cho unit test độc lập NestJS DI.
  const mockRoleLookup: ScoringRoleLookup = {
    getScoringRole(featureKey: string) {
      if (featureKey.startsWith('job.')) return 'job_context_only';
      if (featureKey.startsWith('conditions.')) return 'source_record_only';
      if (featureKey.startsWith('skills.') || featureKey.startsWith('experience.')) {
        return 'requirement';
      }
      return 'unknown';
    },
  };

  // Tạo nhanh một ExtractedFact hợp lệ để kiểm thử hàm `filterScorableFacts`.
  function makeFact(overrides: Partial<ExtractedFact>): ExtractedFact {
    return {
      id: 'fact-1',
      featureKey: 'skills.languages',
      scoringRole: 'requirement',
      value: 'TypeScript',
      canonicalId: 'LANG_TS',
      operator: 'SINGLE',
      importance: 'required',
      state: 'extracted',
      parentGroupId: null,
      qualifiers: null,
      source: {
        field: 'jdText',
        section: 'requirements',
        quote: 'TypeScript',
        start: 0,
        end: 10,
      },
      ...overrides,
    };
  }

  describe('Cổng xác nhận và kiểm tra đầu vào bắt buộc (UC-JM-02, NFR-JM-03)', () => {
    const sampleItem: ScoringAssessmentInput = {
      id: 'req-1',
      featureKey: 'skills.languages',
      label: 'TypeScript',
      importance: 'required',
      fulfillment: 1,
    };

    // Chặn chấm điểm nếu chưa xác nhận (`confirmed = false` hoặc bỏ trống tham số).
    it('ném ConfirmationRequiredError khi confirmed = false hoặc không truyền confirmed', () => {
      expect(() => scoreConfirmedAssessments([sampleItem], false)).toThrow(
        ConfirmationRequiredError,
      );
      expect(() => scoreConfirmedAssessments([sampleItem])).toThrow(
        ConfirmationRequiredError,
      );
    });

    // Từ chối mảng đánh giá rỗng để tránh trả về điểm 0% sai lệch theo NFR-JM-03.
    it('ném InvalidAssessmentError khi danh sách đánh giá rỗng', () => {
      expect(() => scoreConfirmedAssessments([], true)).toThrow(
        InvalidAssessmentError,
      );
    });

    // Chặn các giá trị fulfillment nằm ngoài tập chuẩn {0, 0.25, 0.5, 1} hoặc sai kiểu.
    it.each([0.33, 0.75, -0.5, 1.5, true, null, 'abc'])(
      'ném InvalidAssessmentError với fulfillment không hợp lệ: %p',
      (badFulfillment) => {
        expect(() =>
          scoreConfirmedAssessments(
            [{ ...sampleItem, fulfillment: badFulfillment }],
            true,
          ),
        ).toThrow(InvalidAssessmentError);
      },
    );
  });

  describe('Loại bỏ tiêu chí bối cảnh JD và điều kiện nguồn (job_context_only / source_record_only)', () => {
    // Kiểm tra `filterScorableFacts` tách đúng các nhóm không chấm điểm và trạng thái unresolved/ambiguous.
    it('filterScorableFacts loại job_context_only, source_record_only và fact chưa phân giải', () => {
      const facts: ExtractedFact[] = [
        makeFact({ id: 'f-req', featureKey: 'skills.languages', scoringRole: 'requirement' }),
        makeFact({
          id: 'f-ctx',
          featureKey: 'job.location',
          scoringRole: 'unknown', // Buộc rơi về tra cứu từ kbLookup -> job_context_only.
        }),
        makeFact({
          id: 'f-src',
          featureKey: 'conditions.age',
          scoringRole: 'source_record_only',
        }),
        makeFact({
          id: 'f-unres',
          featureKey: 'education.institution',
          scoringRole: 'requirement',
          state: 'unresolved',
        }),
        makeFact({
          id: 'f-ambig',
          featureKey: 'education.institution',
          scoringRole: 'requirement',
          state: 'ambiguous',
        }),
      ];

      const { scorable, excluded } = filterScorableFacts(facts, mockRoleLookup);

      expect(scorable.map((f) => f.id)).toEqual(['f-req']);
      expect(excluded.map((e) => e.fact.id)).toEqual([
        'f-ctx',
        'f-src',
        'f-unres',
        'f-ambig',
      ]);
    });

    // Chặn trực tiếp trong `scoreConfirmedAssessments` nếu vô tình truyền tiêu chí thuộc nhóm cấm chấm điểm.
    it('scoreConfirmedAssessments ném InvalidAssessmentError nếu nhận job_context_only hoặc source_record_only', () => {
      expect(() =>
        scoreConfirmedAssessments(
          [
            {
              id: 'ctx-1',
              featureKey: 'job.salary',
              importance: 'required',
              fulfillment: 1,
            },
          ],
          true,
          mockRoleLookup,
        ),
      ).toThrow(InvalidAssessmentError);

      expect(() =>
        scoreConfirmedAssessments(
          [
            {
              id: 'src-1',
              featureKey: 'conditions.gender',
              scoringRole: 'source_record_only',
              importance: 'unspecified',
              fulfillment: 0,
            },
          ],
          true,
          mockRoleLookup,
        ),
      ).toThrow(InvalidAssessmentError);
    });
  });

  describe('Trọng số 2 / 1 / 1 và trần 79% (BR-JM-03, BR-JM-05)', () => {
    // Kiểm tra công thức trọng số: required = 2, preferred = 1, unspecified = 1 (không tự nâng unspecified thành required).
    it('áp dụng đúng trọng số 2 / 1 / 1 cho required / preferred / unspecified', () => {
      const items: ScoringAssessmentInput[] = [
        { id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 1 }, // 2 * 1 = 2
        { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 0.5 }, // 1 * 0.5 = 0.5
        { id: 'u1', featureKey: 'skills.frameworks', importance: 'unspecified', fulfillment: 0 }, // 1 * 0 = 0
      ];

      const result = scoreConfirmedAssessments(items, true, mockRoleLookup);

      expect(result.totalWeight).toBe(4);
      expect(result.weightedSumFraction).toBe('5/2');
      expect(result.rawScoreFraction).toBe('125/2');
      expect(result.rawScorePercent).toBe(62.5);
      expect(result.finalScorePercent).toBe(62.5);
      expect(result.hasRequiredGap).toBe(false);
      expect(result.capApplied).toBe(false);
      expect(result.classification).toBe('yellow');
      expect(result.breakdown.map((b) => b.weight)).toEqual([2, 1, 1]);
    });

    // Khi có yêu cầu required chưa đạt 1 và điểm gốc > 79% thì phải ép trần còn đúng 79%.
    it('áp dụng trần 79% khi hasRequiredGap = true và rawScore > 79', () => {
      const items: ScoringAssessmentInput[] = [
        {
          id: 'r1',
          featureKey: 'skills.languages',
          label: 'Node.js',
          importance: 'required',
          fulfillment: 0.5, // weight 2 -> đóng góp 1 (tạo required gap)
        },
        { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        { id: 'p2', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        { id: 'p3', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        { id: 'p4', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
      ];
      // Điểm gốc = (1 + 4) / (2 + 4) * 100 = 500 / 6 = 250 / 3 = 83.33%.
      const result = scoreConfirmedAssessments(items, true, mockRoleLookup);

      expect(result.hasRequiredGap).toBe(true);
      expect(result.rawScoreFraction).toBe('250/3');
      expect(result.rawScorePercent).toBe(83.33);
      expect(result.capApplied).toBe(true);
      expect(result.finalScoreFraction).toBe('79');
      expect(result.finalScorePercent).toBe(79);
      expect(result.classification).toBe('yellow');
      expect(result.requiredGaps).toHaveLength(1);
      expect(result.capReasons[0]).toContain('Node.js');
    });

    // Khi hasRequiredGap = true nhưng rawScore <= 79 thì không kích hoạt trần (capApplied = false).
    it('không kích hoạt trần khi hasRequiredGap = true nhưng rawScore <= 79', () => {
      const items: ScoringAssessmentInput[] = [
        { id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 0.5 }, // 2 * 0.5 = 1
        { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 }, // 1 * 1 = 1
        { id: 'p2', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 }, // 1 * 1 = 1
      ];
      // Điểm gốc = 3 / 4 * 100 = 75%.
      const result = scoreConfirmedAssessments(items, true, mockRoleLookup);

      expect(result.hasRequiredGap).toBe(true);
      expect(result.capApplied).toBe(false);
      expect(result.rawScorePercent).toBe(75);
      expect(result.finalScorePercent).toBe(75);
      expect(result.classification).toBe('yellow');
    });

    // Khi mọi tiêu chí required đều đạt 1.00 (chỉ thiếu preferred) và rawScore > 79 thì đạt green, không bị trần.
    it('không áp trần và cho phép >= 80% (green) khi tất cả required đều đạt 1.00', () => {
      const items: ScoringAssessmentInput[] = [
        { id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 1 },
        { id: 'r2', featureKey: 'skills.databases', importance: 'required', fulfillment: 1 },
        { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 0 },
      ];
      // Điểm gốc = 4 / 5 * 100 = 80%.
      const result = scoreConfirmedAssessments(items, true, mockRoleLookup);

      expect(result.hasRequiredGap).toBe(false);
      expect(result.capApplied).toBe(false);
      expect(result.finalScorePercent).toBe(80);
      expect(result.classification).toBe('green');
    });
  });

  describe('Phân loại màu TRƯỚC khi làm tròn (BR-JM-06)', () => {
    // Kiểm tra các giá trị sát biên 50% và 80%: phân số gốc quyết định màu, không phải số đã làm tròn.
    it.each([
      { label: '49.995% (làm tròn thành 50.00 nhưng vẫn là red)', num: 9999n, den: 200n, rounded: 50, expected: 'red' },
      { label: '49.99% -> red', num: 4999n, den: 100n, rounded: 49.99, expected: 'red' },
      { label: '50% -> yellow', num: 50n, den: 1n, rounded: 50, expected: 'yellow' },
      { label: '79.995% (làm tròn thành 80.00 nhưng vẫn là yellow)', num: 15999n, den: 200n, rounded: 80, expected: 'yellow' },
      { label: '79.99% -> yellow', num: 7999n, den: 100n, rounded: 79.99, expected: 'yellow' },
      { label: '80% -> green', num: 80n, den: 1n, rounded: 80, expected: 'green' },
    ] as const)(
      'classifyScoreRational($label)',
      ({ num, den, rounded, expected }) => {
        const fraction = new Rational(num, den);
        expect(fraction.toRoundedNumber(2)).toBe(rounded);
        expect(classifyScoreRational(fraction)).toBe(expected);
      },
    );
  });

  describe('Quy ước experience.duration với requirement_mode = not_required', () => {
    // Nếu JD ghi rõ "không yêu cầu kinh nghiệm" (requirement_mode='not_required'), không tính trọng số required và không gây gap.
    it('ép importance của experience.duration (not_required) về unspecified', () => {
      const items: ScoringAssessmentInput[] = [
        {
          id: 'exp-1',
          featureKey: 'experience.duration',
          importance: 'required',
          fulfillment: 0,
          value: { min_years: 0, requirement_mode: 'not_required' },
        },
        {
          id: 'req-1',
          featureKey: 'skills.languages',
          importance: 'required',
          fulfillment: 1,
        },
      ];

      const result = scoreConfirmedAssessments(items, true, mockRoleLookup);

      expect(result.totalWeight).toBe(3); // 1 (unspecified) + 2 (required)
      expect(result.hasRequiredGap).toBe(false);
      expect(result.capApplied).toBe(false);
      expect(result.finalScoreFraction).toBe('200/3');
      expect(result.finalScorePercent).toBe(66.67);
      expect(result.breakdown[0].importance).toBe('unspecified');
      expect(result.breakdown[0].weight).toBe(1);
      expect(result.breakdown[0].isRequiredGap).toBe(false);
    });
  });

  describe('Giải thích tổng quan tiếng Việt và lưu ý BR-JM-06', () => {
    // Đảm bảo thông điệp giải thích luôn chứa lưu ý phản ánh bằng chứng CV, không đại diện xác suất trúng tuyển.
    it('buildOverallExplanationVi có đầy đủ thông tin trạng thái và lưu ý miễn trừ BR-JM-06', () => {
      const cappedResult = scoreConfirmedAssessments(
        [
          { id: 'r1', featureKey: 'skills.languages', label: 'Python', importance: 'required', fulfillment: 0.5 },
          { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
          { id: 'p2', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
          { id: 'p3', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
          { id: 'p4', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        ],
        true,
        mockRoleLookup,
      );
      const cappedText = buildOverallExplanationVi(cappedResult);
      expect(cappedText).toContain('giới hạn trần còn 79%');
      expect(cappedText).toContain('bằng chứng được ghi nhận trong CV');
      expect(cappedText).toContain('xác suất trúng tuyển');

      const redResult = scoreConfirmedAssessments(
        [{ id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 0.25 }],
        true,
        mockRoleLookup,
      );
      expect(buildOverallExplanationVi(redResult)).toContain('Đỏ');

      const greenResult = scoreConfirmedAssessments(
        [{ id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 1 }],
        true,
        mockRoleLookup,
      );
      expect(buildOverallExplanationVi(greenResult)).toContain('Xanh');
    });
  });
});
