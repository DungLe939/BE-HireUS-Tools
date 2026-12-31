// Hàm chấm điểm và kiểu đầu vào để kiểm tra các phiên đối chiếu mẫu.
import {
  ConfirmationRequiredError,
  InvalidAssessmentError,
  Rational,
  buildOverallExplanationVi,
  classifyScoreRational,
  filterScorableFacts,
  scoreConfirmedAssessments,
  type ScoringRoleLookup,
} from '../scorer';
import type { ExtractedFact, ScoringAssessmentInput } from '../types';

/**
 * Bộ kiểm thử đơn vị cho bộ chấm điểm phân số chính xác `scorer.ts` (công thức nhị phân 2.0.0).
 *
 * Mục tiêu:
 * - Xác minh cổng xác nhận `UC-JM-02` (`confirmed = false` phải bị chặn bằng `ConfirmationRequiredError`).
 * - Xác minh `NFR-JM-03` (mảng rỗng hoặc dữ liệu sai/ngoài tập nhị phân `{0, 1}` ném `InvalidAssessmentError`).
 * - Xác minh loại bỏ tuyệt đối các fact `job_context_only` và `source_record_only`.
 * - Xác minh đồng trọng số `1 / 1 / 1` (`required / preferred / unspecified`), bỏ trần `79%`,
 *   phân loại màu trước khi làm tròn (`BR-JM-06`), quy ước `experience.duration` không bắt buộc,
 *   và câu giải thích tiếng Việt kèm tỷ lệ đạt và lưu ý miễn trừ trách nhiệm.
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

    // Chặn các giá trị fulfillment nằm ngoài tập nhị phân {0, 1} (gồm 0.25, 0.5) hoặc sai kiểu.
    it.each([0.25, 0.5, 0.33, 0.75, -0.5, 1.5, true, null, 'abc'])(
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
        makeFact({
          id: 'f-exp-not-req',
          featureKey: 'experience.duration',
          scoringRole: 'requirement',
          value: { amount: null, unit: null, requirement_mode: 'not_required', scope_raw: 'We assess seniority rather than a fixed number of years.' },
        }),
      ];

      const { scorable, excluded } = filterScorableFacts(facts, mockRoleLookup);

      expect(scorable.map((f) => f.id)).toEqual(['f-req']);
      expect(excluded.map((e) => e.fact.id)).toEqual([
        'f-ctx',
        'f-src',
        'f-unres',
        'f-ambig',
        'f-exp-not-req',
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

  describe('Đồng trọng số 1 / 1 / 1 và bỏ trần 79% (công thức 2.0.0)', () => {
    // Kiểm tra công thức đồng trọng số: mọi required / preferred / unspecified đều có trọng số = 1.
    it('áp dụng đồng trọng số 1 / 1 / 1 cho required / preferred / unspecified', () => {
      const items: ScoringAssessmentInput[] = [
        { id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 1 }, // 1 * 1 = 1
        { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 }, // 1 * 1 = 1
        { id: 'u1', featureKey: 'skills.frameworks', importance: 'unspecified', fulfillment: 0 }, // 1 * 0 = 0
      ];

      const result = scoreConfirmedAssessments(items, true, mockRoleLookup);

      expect(result.totalWeight).toBe(3);
      expect(result.weightedSumFraction).toBe('2');
      expect(result.rawScoreFraction).toBe('200/3');
      expect(result.rawScorePercent).toBe(66.67);
      expect(result.finalScorePercent).toBe(66.67);
      expect(result.hasRequiredGap).toBe(false);
      expect(result.capApplied).toBe(false);
      expect(result.classification).toBe('yellow');
      expect(result.breakdown.map((b) => b.weight)).toEqual([1, 1, 1]);
    });

    // Dù còn yêu cầu required chưa đạt (0) và điểm > 79%, công thức 2.0.0 không áp trần 79%.
    it('không áp trần 79% ngay cả khi hasRequiredGap = true và tỷ lệ đạt > 79%', () => {
      const items: ScoringAssessmentInput[] = [
        {
          id: 'r1',
          featureKey: 'skills.languages',
          label: 'Node.js',
          importance: 'required',
          fulfillment: 0, // Chưa đạt (tạo required gap)
        },
        { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        { id: 'p2', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        { id: 'p3', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        { id: 'p4', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        { id: 'p5', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
      ];
      // Tỷ lệ đạt = 5 / 6 * 100 = 250 / 3 = 83.33%.
      const result = scoreConfirmedAssessments(items, true, mockRoleLookup);

      expect(result.hasRequiredGap).toBe(true);
      expect(result.rawScoreFraction).toBe('250/3');
      expect(result.rawScorePercent).toBe(83.33);
      expect(result.capApplied).toBe(false);
      expect(result.finalScoreFraction).toBe('250/3');
      expect(result.finalScorePercent).toBe(83.33);
      expect(result.classification).toBe('green');
      expect(result.requiredGaps).toHaveLength(1);
      expect(result.capReasons).toEqual([]);
    });

    // Khi hasRequiredGap = true và tỷ lệ đạt = 2/3 = 66.67%, trả về Vàng và capApplied = false.
    it('ghi nhận hasRequiredGap = true và giữ nguyên tỷ lệ đạt khi có required chưa đạt', () => {
      const items: ScoringAssessmentInput[] = [
        { id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 0 },
        { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        { id: 'p2', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
      ];
      // Điểm = 2 / 3 * 100 = 66.67%.
      const result = scoreConfirmedAssessments(items, true, mockRoleLookup);

      expect(result.hasRequiredGap).toBe(true);
      expect(result.capApplied).toBe(false);
      expect(result.rawScorePercent).toBe(66.67);
      expect(result.finalScorePercent).toBe(66.67);
      expect(result.classification).toBe('yellow');
    });

    // Khi mọi tiêu chí required đều đạt (1) và tỷ lệ tổng < 80% thì phân loại theo đúng tỷ lệ số mục đạt.
    it('tính đúng tỷ lệ đạt khi các mục required đều đạt nhưng thiếu preferred', () => {
      const items: ScoringAssessmentInput[] = [
        { id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 1 },
        { id: 'r2', featureKey: 'skills.databases', importance: 'required', fulfillment: 1 },
        { id: 'r3', featureKey: 'skills.frameworks', importance: 'required', fulfillment: 1 },
        { id: 'r4', featureKey: 'skills.cloud', importance: 'required', fulfillment: 1 },
        { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 0 },
      ];
      // Tỷ lệ đạt = 4 / 5 * 100 = 80%.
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

      expect(result.totalWeight).toBe(2); // 1 (unspecified) + 1 (required)
      expect(result.hasRequiredGap).toBe(false);
      expect(result.capApplied).toBe(false);
      expect(result.finalScoreFraction).toBe('50');
      expect(result.finalScorePercent).toBe(50);
      expect(result.breakdown[0].importance).toBe('unspecified');
      expect(result.breakdown[0].weight).toBe(1);
      expect(result.breakdown[0].isRequiredGap).toBe(false);
    });
  });

  describe('Giải thích tổng quan tiếng Việt và lưu ý BR-JM-06', () => {
    // Đảm bảo thông điệp giải thích luôn chứa tỷ lệ tiêu chí Đạt / Tổng và lưu ý miễn trừ trách nhiệm.
    it('buildOverallExplanationVi có đầy đủ tỷ lệ đạt, mức màu và lưu ý miễn trừ BR-JM-06', () => {
      const yellowResult = scoreConfirmedAssessments(
        [
          { id: 'r1', featureKey: 'skills.languages', label: 'Python', importance: 'required', fulfillment: 0 },
          { id: 'p1', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
          { id: 'p2', featureKey: 'skills.tools', importance: 'preferred', fulfillment: 1 },
        ],
        true,
        mockRoleLookup,
      );
      const yellowText = buildOverallExplanationVi(yellowResult);
      expect(yellowText).toContain('2/3 tiêu chí đạt yêu cầu');
      expect(yellowText).toContain('Vàng');
      expect(yellowText).toContain('bằng chứng được ghi nhận trong CV');
      expect(yellowText).toContain('xác suất trúng tuyển');

      const redResult = scoreConfirmedAssessments(
        [{ id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 0 }],
        true,
        mockRoleLookup,
      );
      const redText = buildOverallExplanationVi(redResult);
      expect(redText).toContain('0/1 tiêu chí đạt yêu cầu');
      expect(redText).toContain('Đỏ');

      const greenResult = scoreConfirmedAssessments(
        [{ id: 'r1', featureKey: 'skills.languages', importance: 'required', fulfillment: 1 }],
        true,
        mockRoleLookup,
      );
      const greenText = buildOverallExplanationVi(greenResult);
      expect(greenText).toContain('1/1 tiêu chí đạt yêu cầu');
      expect(greenText).toContain('Xanh');
    });
  });

  describe('Lọc mục ngoài trọng tâm và hạ trần kỹ năng mềm (quyết định 18/12/2026)', () => {
    // Đảm bảo filterScorableFacts loại 5 thái độ chung & khẩu hiệu "clean code", nhưng giữ Clean Architecture và Giao tiếp.
    it('filterScorableFacts loại thái độ chung và clean code nhưng giữ Clean Architecture và kỹ năng mềm quan trọng', () => {
      const facts = [
        makeFact({ id: 'f_growth', featureKey: 'soft_skills.core', canonicalId: 'SOFT_GROWTH_MINDSET', value: 'growth_mindset' }),
        makeFact({ id: 'f_owner', featureKey: 'soft_skills.core', canonicalId: 'SOFT_OWNERSHIP_PROACTIVE', value: 'ownership' }),
        makeFact({ id: 'f_clean', featureKey: 'skills.foundations', canonicalId: 'FOUND_CLEAN_CODE', value: { name: 'clean code' } }),
        makeFact({ id: 'f_arch', featureKey: 'skills.foundations', canonicalId: 'FOUND_CLEAN_CODE', value: { name: 'Clean Architecture' } }),
        makeFact({ id: 'f_di', featureKey: 'skills.foundations', canonicalId: 'FOUND_CLEAN_CODE', value: { name: 'Dependency Injection' } }),
        makeFact({ id: 'f_comm', featureKey: 'soft_skills.core', canonicalId: 'SOFT_COMMUNICATION', value: 'Giao tiếp tốt' }),
      ];

      const { scorable, excluded } = filterScorableFacts(facts, mockRoleLookup);

      expect(excluded.map((e) => e.fact.id)).toEqual(['f_growth', 'f_owner', 'f_clean']);
      expect(scorable.map((f) => f.id)).toEqual(['f_arch', 'f_di', 'f_comm']);
    });

    // Khi kỹ năng mềm quan trọng mang importance='required' từ đầu vào, hệ thống hạ về 'preferred' để không báo thiếu bắt buộc.
    it('scoreConfirmedAssessments hạ trần soft_skills.* xuống preferred và giữ đồng trọng số 1:1', () => {
      const result = scoreConfirmedAssessments(
        [
          { id: 't1', featureKey: 'skills.languages', importance: 'required', fulfillment: 1 },
          { id: 't2', featureKey: 'skills.frameworks', importance: 'required', fulfillment: 1 },
          { id: 't3', featureKey: 'skills.databases', importance: 'required', fulfillment: 1 },
          { id: 's1', featureKey: 'soft_skills.core', importance: 'required', fulfillment: 0 },
        ],
        true,
        mockRoleLookup,
      );

      expect(result.totalWeight).toBe(4); // Đồng trọng số 1 + 1 + 1 + 1 = 4 tiêu chí
      expect(result.hasRequiredGap).toBe(false);
      expect(result.capApplied).toBe(false);
      expect(result.finalScorePercent).toBe(75);
      expect(result.classification).toBe('yellow');
      expect(result.breakdown[3].importance).toBe('preferred');
      expect(result.breakdown[3].weight).toBe(1);
    });
  });
});
