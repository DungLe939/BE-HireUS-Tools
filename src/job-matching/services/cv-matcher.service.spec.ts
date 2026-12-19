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

  // Kiểm tra bước bóc tách JD truyền maxTokens = 16384 và tự suy luận SPEC_DATA từ tiêu đề khi LLM thiếu job.specializations.
  it('truyền maxTokens=16384 khi bóc tách JD và tự suy luận SPEC_DATA từ tiêu đề tiếng Việt', async () => {
    const jdText =
      'Vị trí: Nhân Viên Quản Trị Dữ Liệu\nYêu cầu thành thạo SQL và PostgreSQL.';
    const cvText = 'Kinh nghiệm Quản trị dữ liệu PostgreSQL và SQL.';

    const mockLlm: LlmProvider = {
      generateJson: jest
        .fn()
        .mockResolvedValueOnce({
          provider: 'mock',
          model: 'mock-jd',
          latencyMs: 2,
          rawText: JSON.stringify({
            facts: [
              {
                id: 'f_title',
                feature_key: 'job.title',
                value: 'Nhân Viên Quản Trị Dữ Liệu',
                importance: 'unspecified',
                source: { quote: 'Nhân Viên Quản Trị Dữ Liệu', section: 'header' },
              },
              {
                id: 'f_sql',
                feature_key: 'skills.databases',
                value: 'PostgreSQL',
                canonical_id: 'DB_POSTGRESQL',
                importance: 'required',
                source: { quote: 'PostgreSQL', section: 'requirements' },
              },
            ],
            groups: [],
          }),
        })
        .mockResolvedValueOnce({
          provider: 'mock',
          model: 'mock-cv',
          latencyMs: 2,
          rawText: JSON.stringify({
            specializations: [
              {
                canonical_id: 'SPEC_DATA',
                label_vi: 'Kỹ sư & Phân tích Dữ liệu',
                quote: 'Quản trị dữ liệu',
              },
            ],
            education: { institutions: [], majors: [], degree_types: [], study_statuses: [], gpa: null },
            languages: { certs: [] },
            skills: [],
            soft_skills: [],
            experience_months_estimate: 12,
            achievement_and_cert_list: [],
          }),
        }),
    };

    const service = new CvMatcherService(mockLlm, kbLoader);
    const result = await service.extractInputsInParallel(cvText, jdText);

    expect(result.ok).toBe(true);
    expect(result.jdSpecialization).toBe('SPEC_DATA');
    expect(result.alignment.alignmentStatus).toBe('same');
    expect((mockLlm.generateJson as jest.Mock).mock.calls[0]?.[1]).toEqual({
      maxTokens: 16384,
    });
  });

  // Kiểm tra hậu kiểm 0.25: hạ về 0% khi quote là tên riêng ở header hoặc đánh đồng công nghệ khác tên,
  // nhưng vẫn giữ nguyên 0.25 hợp lệ và không động vào 0.5 hợp lệ.
  it('hạ mức 0.25 sai quote/lệch kỹ năng về 0% và giữ nguyên 0.25 hoặc 0.5 hợp lệ', async () => {
    const cvText = [
      'Linh',
      'Languages: JavaScript, SQL',
      'Other Languages: Python, TypeScript',
      'Pure Java: Java, SQL',
      'Cloud & DevOps: GCP, Docker',
      'Frameworks: React Native, Flutter',
      'Experience: Built realtime WebSocket server in NodeJS.',
    ].join('\n');

    const makeReq = (
      id: string,
      featureKey: string,
      displayLabel: string,
      canonicalCode: string | null,
      extraLabels?: Array<{ label: string; canonicalCode: string | null }>,
    ): MatchingRequirementDto => ({
      id,
      category: featureKey.startsWith('languages.') ? 'foreign_language' : 'technical_skill',
      displayLabel,
      logicOperator: extraLabels ? 'OR' : 'SINGLE',
      importance: 'required',
      jdSection: 'requirements',
      jdQuote: displayLabel,
      jdSpanStart: 0,
      jdSpanEnd: displayLabel.length,
      userEdited: false,
      fulfillment: null,
      assessmentExplanation: null,
      sortOrder: 0,
      conditions: (extraLabels
        ? extraLabels
        : [{ label: displayLabel, canonicalCode }]
      ).map((item, idx) => ({
        id: `${id}-c${idx}`,
        featureKey,
        canonicalCode: item.canonicalCode,
        conditionLabel: item.label,
        targetValueText: item.label,
        fulfillment: null,
        sortOrder: idx,
        evidences: [],
      })),
    });

    const reqs: MatchingRequirementDto[] = [
      makeReq('req-en', 'languages.names', 'English', 'LANG_EN'),
      makeReq('req-ts-bad', 'skills.programming_languages', 'TypeScript', 'PL_TYPESCRIPT'),
      makeReq('req-js-bad', 'skills.programming_languages', 'JavaScript', 'PL_JAVASCRIPT'),
      makeReq('req-or-cloud', 'skills.cloud_platforms', '[Hoặc] AWS HOẶC Azure', null, [
        { label: 'AWS', canonicalCode: 'CLD_AWS' },
        { label: 'Azure', canonicalCode: 'CLD_AZURE' },
      ]),
      makeReq('req-react-bad', 'skills.frameworks', 'React.js', 'FW_REACT'),
      makeReq('req-ts-ok', 'skills.programming_languages', 'TypeScript', 'PL_TYPESCRIPT'),
      makeReq('req-java-bad', 'skills.programming_languages', 'Java', 'PL_JAVA'),
      makeReq('req-java-ok', 'skills.programming_languages', 'Java', 'PL_JAVA'),
      makeReq('req-socketio-50', 'skills.frameworks', 'Socket.IO', null),
    ];

    const mockLlm: LlmProvider = {
      generateJson: jest.fn().mockResolvedValue({
        provider: 'mock',
        model: 'mock-matcher',
        latencyMs: 3,
        rawText: JSON.stringify({
          items: [
            {
              unit_id: 'req-en',
              fulfillment: 0.25,
              cv_section: 'header',
              cv_quote: 'Linh',
              reason_vi: 'CV không nêu trình độ tiếng Anh; chỉ có tên ứng viên, chưa có bằng chứng năng lực tiếng Anh.',
            },
            {
              unit_id: 'req-ts-bad',
              fulfillment: 0.25,
              cv_section: 'skills',
              cv_quote: 'Languages: JavaScript, SQL',
              reason_vi: 'TypeScript không được nêu trong CV; chỉ có JavaScript ở mục Skills.',
            },
            {
              unit_id: 'req-js-bad',
              fulfillment: 0.25,
              cv_section: 'skills',
              cv_quote: 'Other Languages: Python, TypeScript',
              reason_vi: 'JavaScript không được liệt kê; chỉ có TypeScript ở mục kỹ năng.',
            },
            {
              unit_id: 'req-or-cloud',
              fulfillment: 0.25,
              cv_section: 'skills',
              cv_quote: 'Cloud & DevOps: GCP, Docker',
              reason_vi: 'Chỉ liệt kê GCP, chưa có AWS hay Azure.',
            },
            {
              unit_id: 'req-react-bad',
              fulfillment: 0.25,
              cv_section: 'skills',
              cv_quote: 'Frameworks: React Native, Flutter',
              reason_vi: 'Chỉ nhắc React Native, chưa có React.js.',
            },
            {
              unit_id: 'req-ts-ok',
              fulfillment: 0.25,
              cv_section: 'skills',
              cv_quote: 'Other Languages: Python, TypeScript',
              reason_vi: 'TypeScript chỉ được nhắc ở mục kỹ năng, chưa có dự án thực hành.',
            },
            {
              unit_id: 'req-java-bad',
              fulfillment: 0.25,
              cv_section: 'skills',
              cv_quote: 'Languages: JavaScript, SQL',
              reason_vi: 'Chỉ liệt kê kỹ năng liên quan.',
            },
            {
              unit_id: 'req-java-ok',
              fulfillment: 0.25,
              cv_section: 'skills',
              cv_quote: 'Pure Java: Java, SQL',
              reason_vi: 'Java chỉ được liệt kê ở mục kỹ năng.',
            },
            {
              unit_id: 'req-socketio-50',
              fulfillment: 0.5,
              cv_section: 'projects_experience',
              cv_quote: 'Built realtime WebSocket server in NodeJS.',
              reason_vi: 'Có kinh nghiệm WebSocket thực tế nhưng không nêu rõ Socket.IO.',
            },
          ],
        }),
      }),
    };

    const service = new CvMatcherService(mockLlm, kbLoader);
    const outcome = await service.matchAndScore(
      reqs,
      null,
      cvText,
      '33333333-3333-4333-8333-333333333333',
      1,
    );

    const byId = new Map(outcome.requirementOutcomes.map((o) => [o.requirementId, o]));
    // 6 ca chấm 0.25 sai bị hạ về 0% và xóa bằng chứng.
    for (const badId of ['req-en', 'req-ts-bad', 'req-js-bad', 'req-or-cloud', 'req-react-bad', 'req-java-bad']) {
      expect(byId.get(badId)?.fulfillment).toBe(0);
      expect(byId.get(badId)?.assessmentExplanation).toContain('hạ về 0%');
      expect(byId.get(badId)?.conditionOutcomes.flatMap((c) => c.evidences)).toEqual([]);
    }
    // 2 ca 0.25 hợp lệ (TypeScript thật, Java tách biệt JavaScript) được giữ nguyên 0.25.
    expect(byId.get('req-ts-ok')?.fulfillment).toBe(0.25);
    expect(byId.get('req-java-ok')?.fulfillment).toBe(0.25);
    // Ca 0.5 hợp lệ không bị hạ oan.
    expect(byId.get('req-socketio-50')?.fulfillment).toBe(0.5);
  });
});
