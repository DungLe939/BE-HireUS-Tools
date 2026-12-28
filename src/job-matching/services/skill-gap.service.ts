import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { parseLlmJsonPayload } from '../domain/postprocessor';
import { buildSkillGapMessages } from '../domain/prompt-builder';
import type { CapabilityStatus, ImportanceLevel } from '../domain/types';
import type { GenerateSkillGapDto, SkillGapConfirmationDto } from '../dto';
import {
  LEARNING_RESOURCE_PROVIDER,
  type LearningResourceItem,
  type LearningResourceProvider,
} from '../providers/learning-resource.provider';
import {
  LLM_PROVIDER,
  type LlmProvider,
  sanitizeLlmErrorMessage,
} from '../providers/llm.provider';
import {
  JobMatchingRepository,
  type MatchingRequirementDto,
  type RecommendedLinkInput,
  type SkillGapRecommendationDto,
  type UpsertSkillGapRecommendationInput,
} from '../repositories/job-matching.repository';

// Thứ tự ưu tiên các yêu cầu chưa đạt theo mức độ quan trọng (FR-JM-19): required -> preferred -> unspecified.
const IMPORTANCE_ORDER: Record<ImportanceLevel, number> = {
  required: 0,
  preferred: 1,
  unspecified: 2,
};

// Phản hồi chuẩn hóa từ dịch vụ tư vấn cải thiện CV và lộ trình học Skill Gap (UC-JM-03).
export interface GenerateSkillGapResponseDto {
  analysisId: string;
  recommendations: SkillGapRecommendationDto[];
}

/**
 * Dịch vụ tư vấn cải thiện CV và lộ trình học tập cho phân hệ Skill Gap (UC-JM-03 / JM-F04).
 *
 * Nguyên tắc bảo đảm tính đúng đắn:
 * - Chỉ chạy khi phiên phân tích đã hoàn tất chấm điểm (`status === 'matched'`).
 * - Nhận xác nhận từ người dùng (`cv_presentation_gap` vs `skill_deficit` vs `undetermined`)
 *   và đối chiếu an toàn với dữ liệu Cụm 1 (nếu bảng tồn tại).
 * - Tách lỗi theo `FR-JM-30`: khi tìm tài liệu RAG hoặc gọi LLM lỗi cho một mục,
 *   lưu `generationStatus = 'failed'` kèm `errorMessage` đã lọc ẩn secret, tuyệt đối
 *   KHÔNG làm thay đổi điểm trong `matching_results` hay trạng thái phiên `matched`.
 */
@Injectable()
export class SkillGapService {
  private readonly logger = new Logger(SkillGapService.name);

  constructor(
    private readonly repository: JobMatchingRepository,
    @Inject(LEARNING_RESOURCE_PROVIDER)
    private readonly learningResourceProvider: LearningResourceProvider,
    @Inject(LLM_PROVIDER)
    private readonly llmProvider: LlmProvider,
  ) {}

  /**
   * Sinh hoặc cập nhật gợi ý Skill Gap cho toàn bộ tiêu chí có `fulfillment < 1` trong phiên `matched`.
   */
  async generateSkillGapRecommendations(
    userId: string,
    analysisId: string,
    dto: GenerateSkillGapDto,
  ): Promise<GenerateSkillGapResponseDto> {
    const internal = await this.repository.getAnalysisDetailByUser(
      analysisId,
      userId,
    );
    if (!internal) {
      throw new NotFoundException(
        'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
      );
    }

    if (internal.detail.status !== 'matched') {
      throw new ConflictException(
        `Chỉ được sinh gợi ý Skill Gap khi phiên ở trạng thái 'matched' (hiện tại: '${internal.detail.status}').`,
      );
    }

    const reqById = new Map<string, MatchingRequirementDto>(
      internal.detail.requirements.map((req) => [req.id, req]),
    );

    const confirmationMap = new Map<string, SkillGapConfirmationDto>();
    for (const conf of dto.confirmations ?? []) {
      if (!reqById.has(conf.requirementId)) {
        throw new BadRequestException(
          `Yêu cầu '${conf.requirementId}' không thuộc phiên phân tích này.`,
        );
      }
      confirmationMap.set(conf.requirementId, conf);
    }

    // Lọc các tiêu chí chưa đạt 1.00 và sắp xếp ưu tiên theo importance -> sortOrder.
    const gapRequirements = internal.detail.requirements
      .filter((req) => req.fulfillment !== null && req.fulfillment < 1)
      .sort((a, b) => {
        const impDiff =
          IMPORTANCE_ORDER[a.importance] - IMPORTANCE_ORDER[b.importance];
        if (impDiff !== 0) {
          return impDiff;
        }
        return a.sortOrder - b.sortOrder;
      });

    if (gapRequirements.length === 0) {
      return {
        analysisId,
        recommendations: internal.detail.recommendations,
      };
    }

    const existingRecByReqId = new Map<string, SkillGapRecommendationDto>(
      internal.detail.recommendations.map((rec) => [rec.requirementItemId, rec]),
    );
    const profileEvidence =
      await this.repository.findProfileEvidenceSummary(userId);

    const upsertInputs: UpsertSkillGapRecommendationInput[] = [];

    for (const req of gapRequirements) {
      const userConf = confirmationMap.get(req.id);
      const prevRec = existingRecByReqId.get(req.id);

      const capabilityStatus: CapabilityStatus =
        userConf?.capabilityStatus ??
        prevRec?.capabilityStatus ??
        this.inferInitialCapabilityStatus(req);

      const userConfirmedContext =
        userConf !== undefined
          ? (userConf.userConfirmedContext ?? null)
          : (prevRec?.userConfirmedContext ?? null);

      const primaryCond = req.conditions[0];
      const featureKey = primaryCond?.featureKey ?? 'other';
      const canonicalCode = primaryCond?.canonicalCode ?? null;
      const cvEvidences = req.conditions.flatMap((cond) =>
        cond.evidences.map((ev) => ev.cvQuote),
      );

      try {
        const candidateLinks =
          await this.learningResourceProvider.findResources({
            featureKey,
            canonicalCode,
            label: req.displayLabel,
            limit: 3,
          });

        const prompt = buildSkillGapMessages({
          requirementLabel: req.displayLabel,
          featureKey,
          canonicalCode,
          importance: req.importance,
          fulfillment: req.fulfillment ?? 0,
          jdQuote: req.jdQuote,
          assessmentExplanation: req.assessmentExplanation,
          capabilityStatus,
          profileEvidenceSource: profileEvidence.source,
          profileEvidenceNote: profileEvidence.note,
          userConfirmedContext,
          cvEvidences,
          candidateLinks: candidateLinks.map((item) => ({
            title: item.title,
            providerName: item.providerName,
            url: item.url,
            relevanceNote: item.relevanceNote,
          })),
        });

        const llmRes = await this.llmProvider.generateJson(prompt.messages);
        const parsed = parseLlmJsonPayload(llmRes.rawText);

        const cvPresentationAdvice = this.readNullableString(
          parsed.cv_presentation_advice ?? parsed.cvPresentationAdvice,
        );
        const learningPlanAdvice = this.readNullableString(
          parsed.learning_plan_advice ?? parsed.learningPlanAdvice,
        );
        const links = this.mergeVerifiedLinks(
          candidateLinks,
          parsed.link_notes ?? parsed.linkNotes,
        );

        upsertInputs.push({
          requirementItemId: req.id,
          capabilityStatus,
          profileEvidenceSource: profileEvidence.source,
          profileEvidenceNote: profileEvidence.note,
          userConfirmedContext,
          cvPresentationAdvice,
          learningPlanAdvice,
          generationStatus: 'completed',
          errorMessage: null,
          links,
        });
      } catch (error) {
        // Cô lập lỗi theo FR-JM-30: ghi nhận trạng thái failed cho riêng mục này, bảo toàn điểm số đã chấm.
        const rawErr = error instanceof Error ? error.message : String(error);
        const sanitizedErr = sanitizeLlmErrorMessage(rawErr).slice(0, 500);
        this.logger.warn(
          `Sinh gợi ý Skill Gap thất bại cho requirement ${req.id}: ${sanitizedErr}`,
        );

        upsertInputs.push({
          requirementItemId: req.id,
          capabilityStatus,
          profileEvidenceSource: profileEvidence.source,
          profileEvidenceNote: profileEvidence.note,
          userConfirmedContext,
          cvPresentationAdvice: null,
          learningPlanAdvice: null,
          generationStatus: 'failed',
          errorMessage:
            sanitizedErr ||
            'Không thể sinh gợi ý Skill Gap do lỗi dịch vụ AI hoặc tìm tài liệu.',
          links: [],
        });
      }
    }

    const recommendations =
      await this.repository.upsertSkillGapRecommendationsWithLinks(
        analysisId,
        userId,
        upsertInputs,
      );

    return {
      analysisId,
      recommendations,
    };
  }

  // Suy luận trạng thái năng lực mặc định khi người dùng chưa gửi xác nhận tường minh.
  private inferInitialCapabilityStatus(
    req: MatchingRequirementDto,
  ): CapabilityStatus {
    // Mức 0.25 thường là kỹ năng chỉ liệt kê ở mục Skills, có khả năng là thiếu cách trình bày dự án trong CV.
    if (req.fulfillment === 0.25) {
      return 'cv_presentation_gap';
    }
    return 'undetermined';
  }

  // Gắn ghi chú liên quan từ LLM vào đúng các liên kết đã kiểm chứng từ LearningResourceProvider (không nhận URL bịa).
  private mergeVerifiedLinks(
    candidateLinks: readonly LearningResourceItem[],
    rawLinkNotes: unknown,
  ): RecommendedLinkInput[] {
    const notesByUrl = new Map<string, string>();
    if (Array.isArray(rawLinkNotes)) {
      for (const entry of rawLinkNotes) {
        if (entry === null || typeof entry !== 'object') {
          continue;
        }
        const record = entry as Record<string, unknown>;
        const url =
          typeof record.url === 'string' ? record.url.trim() : '';
        const note =
          typeof record.relevance_note === 'string'
            ? record.relevance_note.trim()
            : typeof record.relevanceNote === 'string'
              ? record.relevanceNote.trim()
              : '';
        if (url && note) {
          notesByUrl.set(url, note);
        }
      }
    }

    return candidateLinks.map((link, idx) => ({
      title: link.title,
      providerName: link.providerName,
      url: link.url,
      relevanceNote: notesByUrl.get(link.url) ?? link.relevanceNote ?? null,
      displayOrder: idx,
    }));
  }

  // Đọc chuỗi tùy chọn từ JSON LLM, chuyển chuỗi rỗng về null.
  private readNullableString(value: unknown): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
}
