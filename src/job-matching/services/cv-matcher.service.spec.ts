import { KbLoaderService } from './kb-loader.service';
import { CvMatcherService } from './cv-matcher.service';
import type { LlmProvider } from '../providers/llm.provider';
import type { MatchingRequirementDto } from '../repositories/job-matching.repository';

/**
 * Bộ kiểm thử đơn vị cho `CvMatcherService`.
 *
 * Mục tiêu:
 * - Xác minh quy tắc chọn nhánh trong nhóm `OR` / `EXAMPLE` dùng ranh giới từ (`containsBoundedTerm`):
 *   tránh lỗi từ `'go'` khớp nhầm vào `'good'` trong trích dẫn `'Good knowledge of Python backend services'`.
 * - Xác minh quy tắc `BR-JM-04`: mọi mức `fulfillment > 0` nhưng thiếu `cv_quote` nguyên văn trong `cvText`
 *   đều bị hạ xuống `0` và không sinh bản ghi `cv_evidences`.
 */
describe('CvMatcherService', () => {
  let kbLoader: KbLoaderService;

  beforeAll(() => {
    kbLoader = new KbLoaderService();
    kbLoader.onModuleInit();
  });

  // Kiểm tra nhóm OR gồm Go (PL_GO) và Python (PL_PYTHON): trích dẫn 'Good knowledge of Python...' phải khớp PL_PYTHON.
  it('chọn đúng nhánh PL_PYTHON (không khớp nhầm PL_GO vào "Good") trong nhóm OR', async () => {
    const cvText = 'Skills & Projects: Good knowledge of Python backend services.';
    const orUnit: MatchingRequirementDto = {
      id: 'req-or-go-python',
      category: 'technical_skill',
      displayLabel: '[Hoặc] Go HOẶC Python',
      logicOperator: 'OR',
      importance: 'required',
      jdSection: 'requirements',
      jdQuote: 'Go or Python',
      jdSpanStart: 0,
      jdSpanEnd: 12,
      userEdited: false,
      fulfillment: null,
      assessmentExplanation: null,
      sortOrder: 0,
      conditions: [
        {
          id: 'cond-go',
          featureKey: 'skills.programming_languages',
          canonicalCode: 'PL_GO',
          conditionLabel: 'Go',
          targetValueText: 'Go',
          fulfillment: null,
          sortOrder: 0,
          evidences: [],
        },
        {
          id: 'cond-python',
          featureKey: 'skills.programming_languages',
          canonicalCode: 'PL_PYTHON',
          conditionLabel: 'Python',
          targetValueText: 'Python',
          fulfillment: null,
          sortOrder: 1,
          evidences: [],
        },
      ],
    };

    const mockLlm: LlmProvider = {
      generateJson: jest.fn().mockResolvedValue({
        provider: 'mock',
        model: 'mock-matcher',
        latencyMs: 3,
        rawText: JSON.stringify({
          items: [
            {
              unit_id: 'req-or-go-python',
              fulfillment: 1,
              cv_section: 'projects_experience',
              cv_quote: 'Good knowledge of Python backend services',
              reason_vi: 'Ứng viên có kinh nghiệm thực tế với ngôn ngữ lập trình.',
            },
          ],
        }),
      }),
    };

    const service = new CvMatcherService(mockLlm, kbLoader);
    const outcome = await service.matchAndScore(
      [orUnit],
      null,
      cvText,
      '11111111-1111-4111-8111-111111111111',
      1,
    );

    expect(outcome.scoreResult.finalScorePercent).toBe(100);
    expect(outcome.requirementOutcomes).toHaveLength(1);

    const condGo = outcome.requirementOutcomes[0].conditionOutcomes.find(
      (c) => c.conditionId === 'cond-go',
    );
    const condPython = outcome.requirementOutcomes[0].conditionOutcomes.find(
      (c) => c.conditionId === 'cond-python',
    );

    // Nhánh Python được chấm 1 và nhận cv_evidences; nhánh Go không được chọn nên giữ null và không có evidence.
    expect(condPython?.fulfillment).toBe(1);
    expect(condPython?.evidences).toHaveLength(1);
    expect(condPython?.evidences[0].cvQuote).toBe(
      'Good knowledge of Python backend services',
    );
    expect(condGo?.fulfillment).toBeNull();
    expect(condGo?.evidences).toEqual([]);
  });

  // Kiểm tra BR-JM-04: nếu LLM đề xuất fulfillment > 0 nhưng cv_quote bịa không có trong cvText -> hạ về 0.
  it('hạ fulfillment > 0 về 0 và không lưu cv_evidences nếu cv_quote không tồn tại trong cvText', async () => {
    const cvText = 'Kinh nghiệm làm việc với Node.js và TypeScript.';
    const req: MatchingRequirementDto = {
      id: 'req-k8s',
      category: 'technical_skill',
      displayLabel: 'Kubernetes',
      logicOperator: 'SINGLE',
      importance: 'required',
      jdSection: 'requirements',
      jdQuote: 'Kubernetes',
      jdSpanStart: 0,
      jdSpanEnd: 10,
      userEdited: false,
      fulfillment: null,
      assessmentExplanation: null,
      sortOrder: 0,
      conditions: [
        {
          id: 'cond-k8s',
          featureKey: 'skills.tools',
          canonicalCode: null,
          conditionLabel: 'Kubernetes',
          targetValueText: 'Kubernetes',
          fulfillment: null,
          sortOrder: 0,
          evidences: [],
        },
      ],
    };

    const mockLlm: LlmProvider = {
      generateJson: jest.fn().mockResolvedValue({
        provider: 'mock',
        model: 'mock-matcher',
        latencyMs: 3,
        rawText: JSON.stringify({
          items: [
            {
              unit_id: 'req-k8s',
              fulfillment: 1,
              cv_section: 'projects_experience',
              cv_quote: 'Triển khai Kubernetes 3 năm', // Trích dẫn bịa, không có trong cvText.
              reason_vi: 'Có kinh nghiệm Kubernetes.',
            },
          ],
        }),
      }),
    };

    const service = new CvMatcherService(mockLlm, kbLoader);
    const outcome = await service.matchAndScore(
      [req],
      null,
      cvText,
      '22222222-2222-4222-8222-222222222222',
      1,
    );

    expect(outcome.scoreResult.finalScorePercent).toBe(0);
    expect(outcome.scoreResult.hasRequiredGap).toBe(true);
    expect(outcome.requirementOutcomes[0].fulfillment).toBe(0);
    expect(outcome.requirementOutcomes[0].assessmentExplanation).toContain(
      'hạ về 0%',
    );
    expect(outcome.requirementOutcomes[0].conditionOutcomes[0].fulfillment).toBe(0);
    expect(outcome.requirementOutcomes[0].conditionOutcomes[0].evidences).toEqual([]);
  });
});
