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
      'đánh dấu Chưa đạt',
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

  // Kiểm tra hậu kiểm nhị phân Chặt (công thức 2.0.0):
  // - LLM trả 0.25/0.5 bị ép về 0;
  // - LLM trả 1 nhưng kỹ năng chỉ liệt kê ở Skills/Header hoặc quote lệch công nghệ bị đánh dấu Chưa đạt (0);
  // - LLM trả 1 với bằng chứng thực hành đúng công nghệ hoặc link GitHub/IELTS ở header/skills vẫn giữ nguyên Đạt (1).
  it('chuẩn hóa 0.25/0.5 về 0, chặn kỹ năng chỉ ghi ở Skills/Header hoặc lệch công nghệ và giữ Đạt hợp lệ', async () => {
    const cvText = [
      'Linh - github.com/linh-dev',
      'Languages: JavaScript, SQL',
      'Other Languages: Python, TypeScript',
      'Pure Java: Java, SQL',
      'Cloud & DevOps: GCP, Docker',
      'Frameworks: React Native, Flutter',
      'Certificates: IELTS 7.0',
      'Projects:',
      '- 4.3 years of industry experience owning end-to-end features in agile teams.',
      '- Built TypeScript backend API and realtime WebSocket server in NodeJS.',
      '- Built Java Spring Boot microservice.',
    ].join('\n');

    const makeReq = (
      id: string,
      featureKey: string,
      displayLabel: string,
      canonicalCode: string | null,
      extraLabels?: Array<{ label: string; canonicalCode: string | null }>,
    ): MatchingRequirementDto => ({
      id,
      category: featureKey.startsWith('languages.')
        ? 'foreign_language'
        : featureKey.startsWith('evidence.')
          ? 'evidence_link'
          : 'technical_skill',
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
      makeReq('req-en-header-bad', 'languages.names', 'English', 'LANG_EN'),
      makeReq('req-ts-bad-quote', 'skills.programming_languages', 'TypeScript', 'PL_TYPESCRIPT'),
      makeReq('req-or-cloud-bad', 'skills.cloud_platforms', '[Hoặc] AWS HOẶC Azure', null, [
        { label: 'AWS', canonicalCode: 'CLD_AWS' },
        { label: 'Azure', canonicalCode: 'CLD_AZURE' },
      ]),
      makeReq('req-react-bad', 'skills.frameworks', 'React.js', 'FW_REACT'),
      makeReq('req-ts-skills-strict', 'skills.programming_languages', 'TypeScript', 'PL_TYPESCRIPT'),
      makeReq('req-exp-8y-fail', 'experience.years', '8+ years frontend experience', null),
      makeReq('req-socketio-half', 'skills.frameworks', 'Socket.IO', null),
      makeReq('req-ts-project-ok', 'skills.programming_languages', 'TypeScript', 'PL_TYPESCRIPT'),
      makeReq('req-java-project-ok', 'skills.programming_languages', 'Java', 'PL_JAVA'),
      makeReq('req-github-header-ok', 'evidence.github', 'GitHub', null),
      makeReq('req-ielts-ok', 'languages.names', 'English', 'LANG_EN'),
    ];

    const mockLlm: LlmProvider = {
      generateJson: jest.fn().mockResolvedValue({
        provider: 'mock',
        model: 'mock-matcher',
        latencyMs: 3,
        rawText: JSON.stringify({
          items: [
            {
              unit_id: 'req-en-header-bad',
              fulfillment: 1,
              cv_section: 'header',
              cv_quote: 'Linh',
              reason_vi: 'CV không nêu trình độ tiếng Anh; chỉ có tên ứng viên.',
            },
            {
              unit_id: 'req-ts-bad-quote',
              fulfillment: 1,
              cv_section: 'projects_experience',
              cv_quote: 'Languages: JavaScript, SQL',
              reason_vi: 'TypeScript không được nêu trong CV; chỉ có JavaScript.',
            },
            {
              unit_id: 'req-or-cloud-bad',
              fulfillment: 1,
              cv_section: 'projects_experience',
              cv_quote: 'Cloud & DevOps: GCP, Docker',
              reason_vi: 'Chỉ có GCP, chưa có AWS hay Azure.',
            },
            {
              unit_id: 'req-react-bad',
              fulfillment: 1,
              cv_section: 'projects_experience',
              cv_quote: 'Frameworks: React Native, Flutter',
              reason_vi: 'Chỉ có React Native.',
            },
            {
              unit_id: 'req-ts-skills-strict',
              fulfillment: 1,
              cv_section: 'skills',
              cv_quote: 'Other Languages: Python, TypeScript',
              reason_vi: 'TypeScript chỉ được liệt kê ở mục kỹ năng.',
            },
            {
              unit_id: 'req-exp-8y-fail',
              fulfillment: 0,
              cv_section: 'projects_experience',
              cv_quote: '4.3 years of industry experience owning end-to-end features in agile teams.',
              reason_vi: 'CV chỉ nêu 4.3 năm kinh nghiệm, thấp hơn yêu cầu 8+ năm.',
            },
            {
              unit_id: 'req-socketio-half',
              fulfillment: 0.5,
              cv_section: 'projects_experience',
              cv_quote: 'Built TypeScript backend API and realtime WebSocket server in NodeJS.',
              reason_vi: 'Có WebSocket nhưng chưa rõ Socket.IO.',
            },
            {
              unit_id: 'req-ts-project-ok',
              fulfillment: 1,
              cv_section: 'projects_experience',
              cv_quote: 'Built TypeScript backend API and realtime WebSocket server in NodeJS.',
              reason_vi: 'Có kinh nghiệm thực hành TypeScript trong dự án backend.',
            },
            {
              unit_id: 'req-java-project-ok',
              fulfillment: 1,
              cv_section: 'projects_experience',
              cv_quote: 'Built Java Spring Boot microservice.',
              reason_vi: 'Có kinh nghiệm thực hành Java Spring Boot trong dự án.',
            },
            {
              unit_id: 'req-github-header-ok',
              fulfillment: 1,
              cv_section: 'header',
              cv_quote: 'github.com/linh-dev',
              reason_vi: 'Có liên kết GitHub ở đầu CV.',
            },
            {
              unit_id: 'req-ielts-ok',
              fulfillment: 1,
              cv_section: 'certifications',
              cv_quote: 'Certificates: IELTS 7.0',
              reason_vi: 'Có chứng chỉ IELTS 7.0.',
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

    expect(outcome.scoringVersion).toBe('2.0.0');
    const byId = new Map(outcome.requirementOutcomes.map((o) => [o.requirementId, o]));

    // 4 ca chấm 1 sai (tên ở header hoặc trích dẫn lệch hẳn công nghệ) bị hạ về 0 và xóa bằng chứng lạc đề.
    for (const badId of [
      'req-en-header-bad',
      'req-ts-bad-quote',
      'req-or-cloud-bad',
      'req-react-bad',
    ]) {
      expect(byId.get(badId)?.fulfillment).toBe(0);
      expect(byId.get(badId)?.assessmentExplanation).toContain('đánh dấu Chưa đạt');
      expect(byId.get(badId)?.conditionOutcomes.flatMap((c) => c.evidences)).toEqual([]);
    }

    // Kỹ năng chỉ liệt kê ở mục Skills vẫn bị hạ về 0 theo quy tắc Chặt, nhưng giữ lại quote ở mục Skills để đối chứng cạnh JD.
    expect(byId.get('req-ts-skills-strict')?.fulfillment).toBe(0);
    expect(byId.get('req-ts-skills-strict')?.assessmentExplanation).toContain('đánh dấu Chưa đạt');
    expect(byId.get('req-ts-skills-strict')?.conditionOutcomes.flatMap((c) => c.evidences)).toEqual([
      expect.objectContaining({
        cvSection: 'skills',
        evidenceType: 'keyword_only',
        cvQuote: 'Other Languages: Python, TypeScript',
      }),
    ]);

    // Bằng chứng đối chứng của mục Chưa đạt (4.3 năm < 8+ năm) phải được giữ lại để UI hiển thị cạnh JD.
    expect(byId.get('req-exp-8y-fail')?.fulfillment).toBe(0);
    expect(byId.get('req-exp-8y-fail')?.conditionOutcomes.flatMap((c) => c.evidences)).toEqual([
      expect.objectContaining({
        cvSection: 'projects_experience',
        cvQuote: '4.3 years of industry experience owning end-to-end features in agile teams.',
      }),
    ]);

    // Mức trung gian 0.5 từ LLM với trích dẫn lệch thực thể (thiếu Socket.IO) tự chuẩn hóa về 0 và bỏ bằng chứng lạc đề.
    expect(byId.get('req-socketio-half')?.fulfillment).toBe(0);
    expect(byId.get('req-socketio-half')?.conditionOutcomes.flatMap((c) => c.evidences)).toEqual([]);

    // 4 ca Đạt hợp lệ (thực hành TypeScript/Java trong dự án, link GitHub ở header, chứng chỉ IELTS) giữ nguyên 1.
    for (const okId of [
      'req-ts-project-ok',
      'req-java-project-ok',
      'req-github-header-ok',
      'req-ielts-ok',
    ]) {
      expect(byId.get(okId)?.fulfillment).toBe(1);
      expect(byId.get(okId)?.conditionOutcomes.flatMap((c) => c.evidences).length).toBeGreaterThan(0);
    }
  });

  // Kiểm tra bộ đối chiếu GPA xác định quy đổi tự động giữa thang 10 và thang 4 (chống đánh oan hoặc chấm nhầm).
  it('tự động quy đổi thang điểm GPA (thang 10 <-> thang 4) để xác định Đạt hoặc Chưa đạt', async () => {
    const cv10High = [
      'Education:',
      'Cumulative GPA: 9.39 / 10.0 (Top 1-5% of cohort / Excellent Academic Standing)',
    ].join('\n');
    const cv10Low = ['Education:', 'Cumulative GPA: 6.5 / 10.0'].join('\n');
    const cv4Good = ['Education:', 'GPA: 3.5 / 4.0'].join('\n');

    const makeGpaReq = (
      id: string,
      displayLabel: string,
      jdQuote: string,
    ): MatchingRequirementDto => ({
      id,
      category: 'education',
      displayLabel,
      logicOperator: 'SINGLE',
      importance: 'required',
      jdSection: 'requirements',
      jdQuote,
      jdSpanStart: 0,
      jdSpanEnd: jdQuote.length,
      userEdited: false,
      fulfillment: null,
      assessmentExplanation: null,
      sortOrder: 0,
      conditions: [
        {
          id: `${id}-cond`,
          featureKey: 'education.gpa',
          canonicalCode: null,
          conditionLabel: displayLabel,
          targetValueText: displayLabel,
          fulfillment: null,
          sortOrder: 0,
          evidences: [],
        },
      ],
    });

    const reqGpa34 = makeGpaReq(
      'req-gpa-3-4',
      'GPA 3/4',
      'with GPA of 3.0/4.0 and above',
    );
    const reqGpa810 = makeGpaReq(
      'req-gpa-8-10',
      'GPA 8.0/10',
      'GPA từ 8.0/10 trở lên',
    );

    // 1. CV 9.39/10 vs JD 3.0/4: dù LLM trả 0 vì khác thang đo, hệ thống quy đổi sang 3.76/4 và chấm Đạt (1).
    const mockLlmRejectDiffScale: LlmProvider = {
      generateJson: jest.fn().mockResolvedValue({
        provider: 'mock',
        model: 'mock-matcher',
        latencyMs: 2,
        rawText: JSON.stringify({
          items: [
            {
              unit_id: 'req-gpa-3-4',
              fulfillment: 0,
              cv_section: 'education',
              cv_quote:
                'Cumulative GPA: 9.39 / 10.0 (Top 1-5% of cohort / Excellent Academic Standing)',
              reason_vi:
                'GPA 9.39/10.0 khác thang đo 3.0/4.0, cần người dùng xác nhận.',
            },
          ],
        }),
      }),
    };
    const matcher1 = new CvMatcherService(mockLlmRejectDiffScale, kbLoader);
    const res1 = await matcher1.matchAndScore(
      [reqGpa34],
      {
        specializations: [],
        majors: [],
        institutions: [],
        degreeTypes: [],
        studyStatuses: [],
        gpa: {
          score: 9.39,
          scale: 10,
          quote:
            'Cumulative GPA: 9.39 / 10.0 (Top 1-5% of cohort / Excellent Academic Standing)',
        },
        languageCerts: [],
        englishSignal: false,
        skills: [],
        githubUrls: [],
        urls: [],
        achievementsAndCerts: [],
      },
      cv10High,
      '44444444-4444-4444-8444-444444444444',
      1,
    );
    expect(res1.scoreResult.finalScorePercent).toBe(100);
    expect(res1.requirementOutcomes[0].fulfillment).toBe(1);
    expect(res1.requirementOutcomes[0].assessmentExplanation).toContain('3.76/4');
    expect(res1.requirementOutcomes[0].conditionOutcomes[0].evidences[0]).toMatchObject({
      cvSection: 'education',
      evidenceType: 'formal_credential',
    });

    // 2. CV 6.5/10 (= 2.6/4) vs JD 3.0/4: dù LLM lỡ chấm 1, bộ đối chiếu vẫn quy đổi ra 2.6/4 và hạ về Chưa đạt (0).
    const mockLlmFalsePass: LlmProvider = {
      generateJson: jest.fn().mockResolvedValue({
        provider: 'mock',
        model: 'mock-matcher',
        latencyMs: 2,
        rawText: JSON.stringify({
          items: [
            {
              unit_id: 'req-gpa-3-4',
              fulfillment: 1,
              cv_section: 'education',
              cv_quote: 'Cumulative GPA: 6.5 / 10.0',
              reason_vi: 'Có GPA trong CV.',
            },
          ],
        }),
      }),
    };
    const matcher2 = new CvMatcherService(mockLlmFalsePass, kbLoader);
    const res2 = await matcher2.matchAndScore(
      [reqGpa34],
      null,
      cv10Low,
      '55555555-5555-4555-8555-555555555555',
      1,
    );
    expect(res2.scoreResult.finalScorePercent).toBe(0);
    expect(res2.requirementOutcomes[0].fulfillment).toBe(0);
    expect(res2.requirementOutcomes[0].assessmentExplanation).toContain('2.6/4');
    // Vẫn giữ lại trích dẫn GPA dưới ngưỡng để người dùng đối chiếu trực tiếp cạnh yêu cầu 3.0/4.0 trên JD.
    expect(res2.requirementOutcomes[0].conditionOutcomes[0].evidences).toEqual([
      expect.objectContaining({
        cvSection: 'education',
        evidenceType: 'formal_credential',
        cvQuote: 'Cumulative GPA: 6.5 / 10.0',
      }),
    ]);

    // 3. Quy đổi ngược thang 4 -> thang 10: CV 3.5/4 (= 8.75/10) vs JD 8.0/10 -> chấm Đạt (1).
    const mockLlmRejectReverse: LlmProvider = {
      generateJson: jest.fn().mockResolvedValue({
        provider: 'mock',
        model: 'mock-matcher',
        latencyMs: 2,
        rawText: JSON.stringify({ items: [] }),
      }),
    };
    const matcher3 = new CvMatcherService(mockLlmRejectReverse, kbLoader);
    const res3 = await matcher3.matchAndScore(
      [reqGpa810],
      null,
      cv4Good,
      '66666666-6666-4666-8666-666666666666',
      1,
    );
    expect(res3.scoreResult.finalScorePercent).toBe(100);
    expect(res3.requirementOutcomes[0].fulfillment).toBe(1);
    expect(res3.requirementOutcomes[0].assessmentExplanation).toContain('8.75/10');
  });
});
