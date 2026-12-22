// Nhóm import từ NestJS và các kiểu/dịch vụ nội bộ phục vụ kiểm thử đơn vị SkillGapService.
import { Logger } from '@nestjs/common'; // Dùng để tạm tắt log cảnh báo khi test nhánh lỗi cô lập FR-JM-30.
import type { LlmMessage } from '../domain/types'; // Kiểu tin nhắn system/user gửi sang mô hình LLM.
import type {
  LearningResourceItem, // Kiểu tài liệu học tập do provider RAG trả về.
  LearningResourceProvider, // Hợp đồng provider tìm tài liệu (sẽ được mock trong test).
  LearningResourceQuery, // Payload truy vấn gửi sang RAG (có jdQuote và targetRole).
} from '../providers/learning-resource.provider';
import type { LlmProvider } from '../providers/llm.provider'; // Hợp đồng gọi LLM sinh JSON (mock trong test).
import type {
  AnalysisDetailInternal, // Dữ liệu nội bộ đầy đủ của một phiên phân tích đã matched.
  JobMatchingRepository, // Repository thao tác DB (mock không cần PostgreSQL thật).
  MatchingRequirementDto, // DTO một yêu cầu JD kèm danh sách điều kiện con.
  SkillGapRecommendationDto, // DTO gợi ý Skill Gap trả ra cho API.
  UpsertSkillGapRecommendationInput, // Payload ghi gợi ý Skill Gap xuống DB.
} from '../repositories/job-matching.repository';
import { SkillGapService } from './skill-gap.service'; // Dịch vụ chính đang được kiểm thử.

/**
 * Tạo một requirement mẫu chưa đạt (mặc định là yêu cầu AND gồm Docker và Kubernetes)
 * dùng lặp lại trong các ca kiểm thử `SkillGapService`.
 * Người gọi truyền `overrides` để chỉ đổi các trường khác biệt (như `importance`, `sortOrder`).
 */
function makeGapRequirement(
  overrides: Partial<MatchingRequirementDto> = {},
): MatchingRequirementDto {
  return {
    id: overrides.id ?? 'req-1',
    category: overrides.category ?? 'technical_skill',
    displayLabel: overrides.displayLabel ?? 'Docker & Kubernetes',
    logicOperator: overrides.logicOperator ?? 'AND',
    importance: overrides.importance ?? 'required',
    jdSection: overrides.jdSection ?? null,
    jdQuote: overrides.jdQuote ?? 'Triển khai microservice với Docker và Kubernetes',
    jdSpanStart: overrides.jdSpanStart ?? null,
    jdSpanEnd: overrides.jdSpanEnd ?? null,
    userEdited: overrides.userEdited ?? false,
    fulfillment: overrides.fulfillment ?? 0,
    assessmentExplanation:
      overrides.assessmentExplanation ?? 'Chưa thấy bằng chứng triển khai Docker/K8s.',
    sortOrder: overrides.sortOrder ?? 1,
    // Mặc định có 2 condition chưa đạt (TOOL_DOCKER, TOOL_K8S) để kiểm thử gộp tài liệu & khử trùng URL.
    conditions: overrides.conditions ?? [
      {
        id: 'cond-1',
        featureKey: 'skills.tools',
        canonicalCode: 'TOOL_DOCKER',
        conditionLabel: 'Docker',
        targetValueText: null,
        fulfillment: 0,
        sortOrder: 1,
        evidences: [],
      },
      {
        id: 'cond-2',
        featureKey: 'skills.tools',
        canonicalCode: 'TOOL_K8S',
        conditionLabel: 'Kubernetes',
        targetValueText: null,
        fulfillment: 0,
        sortOrder: 2,
        evidences: [],
      },
    ],
  };
}

/**
 * Tạo bản ghi chi tiết phiên phân tích `matched` giả lập đầy đủ `cvProfile` và `specialization`
 * để `SkillGapService` có ngữ cảnh thật (dự án CV + vai trò JD) đưa vào prompt LLM và truy vấn RAG.
 */
function makeMatchedInternal(
  requirements: MatchingRequirementDto[],
): AnalysisDetailInternal {
  return {
    userId: 'user-1',
    rawCvText:
      'Kinh nghiệm: Dự án E-Commerce API — Xây dựng REST API bằng NestJS và PostgreSQL.',
    confirmedRevision: 1,
    // Hồ sơ CV có 1 bằng chứng thực hành thuộc mục projects_experience để kiểm tra trích xuất cvProjectsSummary.
    cvProfile: {
      specializations: [],
      gpa: null,
      institutions: [],
      majors: [],
      degreeTypes: [],
      studyStatuses: [],
      languageCerts: [],
      englishSignal: true,
      skills: [
        {
          canonicalId: 'FW_NESTJS',
          featureKey: 'skills.frameworks',
          labelVi: 'NestJS',
          labelEn: 'NestJS',
          evidenceType: 'practical_contribution',
          quotes: [
            {
              quote: 'Dự án E-Commerce API dùng NestJS và PostgreSQL xử lý đơn hàng',
              section: 'projects_experience',
              spanStart: 0,
              spanEnd: 50,
            },
          ],
        },
      ],
      githubUrls: [],
      urls: [],
      achievementsAndCerts: [],
    },
    detail: {
      id: 'analysis-1',
      status: 'matched',
      alignmentStatus: 'same',
      alignmentExplanation: null,
      extractionRevision: 1,
      confirmedRevision: 1,
      confirmedAt: '2026-12-18T00:00:00.000Z',
      kbVersion: '0.3.0-draft',
      cvSnapshot: {
        id: 'snap-1',
        sourceType: 'uploaded_pdf',
        uploadedCvId: 'cv-1',
        title: 'CV Backend',
        specialization: 'SPEC_BACKEND',
        rawText: 'Dự án E-Commerce API dùng NestJS và PostgreSQL',
        createdAt: '2026-12-18T00:00:00.000Z',
      },
      jobDescription: {
        id: 'jd-1',
        sourceType: 'text',
        title: 'DevOps & Backend Engineer',
        company: 'HireUS',
        // Vai trò đích SPEC_DEVOPS_CLOUD dùng kiểm chứng service tự chuyển targetRole xuống RAG.
        specialization: 'SPEC_DEVOPS_CLOUD',
        rawText: 'Triển khai microservice với Docker và Kubernetes',
        createdAt: '2026-12-18T00:00:00.000Z',
      },
      result: null,
      requirements,
      recommendations: [],
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
    },
  };
}

/**
 * Bộ kiểm thử đơn vị cho `SkillGapService` sau khi nâng cấp Combo 1+2+3+4:
 * - Gửi `jdQuote` & `targetRole` cho toàn bộ condition thiếu trong cùng 1 yêu cầu.
 * - Đưa `cvProjectsSummary` và `contentSummary` của tài liệu RAG vào prompt LLM.
 * - Giữ nguyên thứ tự khi chạy song song và cô lập lỗi từng mục theo `FR-JM-30`.
 */
describe('SkillGapService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Kiểm tra nối ngữ cảnh 2 chiều RAG <-> LLM và gom tài liệu cho nhiều condition thiếu.
  it('truyền jdQuote, targetRole, cvProjectsSummary, contentSummary và gộp nhiều condition thiếu', async () => {
    // Mảng gián điệp (spy arrays) lưu toàn bộ query gửi tới RAG và prompt gửi sang LLM để assert phía dưới.
    const ragQueries: LearningResourceQuery[] = [];
    const llmPrompts: LlmMessage[][] = [];
    let savedInputs: UpsertSkillGapRecommendationInput[] = [];

    // Mock repository: trả 1 phiên matched có yêu cầu Docker & Kubernetes, bắt lại payload trước khi ghi DB.
    const repository = {
      getAnalysisDetailByUser: jest
        .fn()
        .mockResolvedValue(makeMatchedInternal([makeGapRequirement()])),
      findProfileEvidenceSummary: jest.fn().mockResolvedValue({
        source: 'none',
        note: null,
      }),
      upsertSkillGapRecommendationsWithLinks: jest.fn(
        async (
          _analysisId: string,
          _userId: string,
          inputs: UpsertSkillGapRecommendationInput[],
        ): Promise<SkillGapRecommendationDto[]> => {
          savedInputs = inputs;
          return inputs.map((item) => ({
            id: `rec-${item.requirementItemId}`,
            requirementItemId: item.requirementItemId,
            capabilityStatus: item.capabilityStatus,
            profileEvidenceSource: item.profileEvidenceSource,
            profileEvidenceNote: item.profileEvidenceNote,
            userConfirmedContext: item.userConfirmedContext,
            cvPresentationAdvice: item.cvPresentationAdvice,
            learningPlanAdvice: item.learningPlanAdvice,
            generationStatus: item.generationStatus,
            errorMessage: item.errorMessage,
            links: item.links.map((l, idx) => ({
              id: `link-${idx}`,
              title: l.title,
              providerName: l.providerName,
              url: l.url,
              relevanceNote: l.relevanceNote,
              displayOrder: idx,
            })),
          }));
        },
      ),
    } as unknown as JobMatchingRepository;

    // Mock RAG trả tài liệu riêng cho từng mã công nghệ và cố ý chèn 1 URL trùng (khác hoa/thường) để thử bộ lọc.
    const learningResourceProvider: LearningResourceProvider = {
      findResources: jest.fn(
        async (query: LearningResourceQuery): Promise<LearningResourceItem[]> => {
          ragQueries.push(query);
          if (query.canonicalCode === 'TOOL_DOCKER') {
            return [
              {
                title: 'Docker Compose Guide',
                providerName: 'Docker',
                url: 'https://docs.docker.com/compose/gettingstarted/',
                relevanceNote: 'Thực hành Docker Compose.',
                resourceType: 'docs',
                level: 'beginner',
                contentSummary: 'Multi-container apps, compose.yaml, networks',
              },
            ];
          }
          return [
            {
              title: 'Kubernetes Deployments',
              providerName: 'Kubernetes',
              url: 'https://kubernetes.io/docs/concepts/workloads/controllers/deployment/',
              relevanceNote: 'Triển khai Deployment trên Kubernetes.',
              resourceType: 'docs',
              level: 'intermediate',
              contentSummary: 'Pod replicas, rolling updates, rollback',
            },
            // Link trùng Docker để kiểm tra khử trùng URL giữa các condition.
            {
              title: 'Docker Compose Duplicate',
              providerName: 'Docker',
              url: 'HTTPS://DOCS.DOCKER.COM/compose/gettingstarted/',
              relevanceNote: 'Bản trùng phải bị bỏ.',
            },
          ];
        },
      ),
    };

    const llmProvider: LlmProvider = {
      generateJson: jest.fn(async (messages: LlmMessage[]) => {
        llmPrompts.push(messages);
        return {
          provider: 'mock' as const,
          model: 'mock-llm',
          latencyMs: 10,
          rawText: JSON.stringify({
            cv_presentation_advice: null,
            learning_plan_advice: 'Học compose.yaml và rolling updates.',
            link_notes: [
              {
                url: 'https://docs.docker.com/compose/gettingstarted/',
                relevance_note: 'Đọc phần multi-container và compose.yaml.',
              },
            ],
          }),
        };
      }),
    };

    const service = new SkillGapService(
      repository,
      learningResourceProvider,
      llmProvider,
    );

    const response = await service.generateSkillGapRecommendations(
      'user-1',
      'analysis-1',
      {
        confirmations: [
          {
            requirementId: 'req-1',
            capabilityStatus: 'skill_deficit',
          },
        ],
      },
    );

    // Xác nhận gọi RAG cho cả TOOL_DOCKER lẫn TOOL_K8S kèm jdQuote & targetRole.
    expect(ragQueries).toHaveLength(2);
    expect(ragQueries[0].canonicalCode).toBe('TOOL_DOCKER');
    expect(ragQueries[1].canonicalCode).toBe('TOOL_K8S');
    expect(ragQueries[0].targetRole).toBe('SPEC_DEVOPS_CLOUD');
    expect(ragQueries[0].jdQuote).toContain('Docker và Kubernetes');

    // Xác nhận prompt gửi sang LLM có dự án thật trong CV và mục lục contentSummary từ RAG.
    const userPrompt = llmPrompts[0][1].content;
    expect(userPrompt).toContain('Dự án E-Commerce API dùng NestJS và PostgreSQL');
    expect(userPrompt).toContain('Multi-container apps, compose.yaml, networks');
    expect(userPrompt).toContain('Pod replicas, rolling updates, rollback');

    // Xác nhận kết quả khử trùng URL còn 2 link sạch và giữ ghi chú từ LLM.
    expect(savedInputs).toHaveLength(1);
    expect(savedInputs[0].links).toHaveLength(2);
    expect(response.recommendations[0].links[0].relevanceNote).toContain(
      'compose.yaml',
    );
  });

  // Kiểm tra chạy song song nhiều gap giữ đúng thứ tự ưu tiên và cô lập lỗi theo FR-JM-30.
  it('chạy song song giữ đúng thứ tự và cô lập lỗi FR-JM-30 khi một mục gặp sự cố', async () => {
    // Tắt tạm cảnh báo `Logger.warn` để output Jest gọn sạch khi test cố ý ném lỗi timeout Redis.
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    // Yêu cầu bắt buộc nhưng có sortOrder lớn hơn (2) -> vẫn phải được ưu tiên đứng trước mục preferred.
    const reqRequired = makeGapRequirement({
      id: 'req-required',
      importance: 'required',
      displayLabel: 'Docker',
      sortOrder: 2,
      conditions: [
        {
          id: 'c-1',
          featureKey: 'skills.tools',
          canonicalCode: 'TOOL_DOCKER',
          conditionLabel: 'Docker',
          targetValueText: null,
          fulfillment: 0,
          sortOrder: 1,
          evidences: [],
        },
      ],
    });
    const reqPreferred = makeGapRequirement({
      id: 'req-preferred',
      importance: 'preferred',
      displayLabel: 'Redis',
      sortOrder: 1,
      conditions: [
        {
          id: 'c-2',
          featureKey: 'skills.databases',
          canonicalCode: 'DB_REDIS',
          conditionLabel: 'Redis',
          targetValueText: null,
          fulfillment: 0,
          sortOrder: 1,
          evidences: [],
        },
      ],
    });

    let capturedOrder: string[] = [];
    const repository = {
      getAnalysisDetailByUser: jest
        .fn()
        // Đưa preferred lên trước trong mảng DB để kiểm tra service tự sắp required lên đầu.
        .mockResolvedValue(makeMatchedInternal([reqPreferred, reqRequired])),
      findProfileEvidenceSummary: jest.fn().mockResolvedValue({
        source: 'none',
        note: null,
      }),
      upsertSkillGapRecommendationsWithLinks: jest.fn(
        async (_a: string, _u: string, inputs: UpsertSkillGapRecommendationInput[]) => {
          capturedOrder = inputs.map((x) => `${x.requirementItemId}:${x.generationStatus}`);
          return [];
        },
      ),
    } as unknown as JobMatchingRepository;

    const learningResourceProvider: LearningResourceProvider = {
      findResources: jest.fn(async (q: LearningResourceQuery) => {
        if (q.canonicalCode === 'DB_REDIS') {
          throw new Error('RAG timeout cho Redis');
        }
        return [
          {
            title: 'Docker Docs',
            providerName: 'Docker',
            url: 'https://docs.docker.com/get-started/',
            relevanceNote: 'Tài liệu Docker.',
          },
        ];
      }),
    };

    const llmProvider: LlmProvider = {
      generateJson: jest.fn(async () => ({
        provider: 'mock' as const,
        model: 'mock',
        latencyMs: 5,
        rawText: JSON.stringify({
          cv_presentation_advice: null,
          learning_plan_advice: 'Thực hành Dockerfile.',
          link_notes: [],
        }),
      })),
    };

    const service = new SkillGapService(
      repository,
      learningResourceProvider,
      llmProvider,
    );

    await service.generateSkillGapRecommendations('user-1', 'analysis-1', {
      confirmations: [],
    });

    expect(capturedOrder).toEqual([
      'req-required:completed',
      'req-preferred:failed',
    ]);
  });
});
