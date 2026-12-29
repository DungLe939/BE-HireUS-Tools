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
import type {
  CapabilityStatus,
  CvProfile,
  ImportanceLevel,
} from '../domain/types';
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

// Số yêu cầu Skill Gap tối đa xử lý song song cùng lúc (cân bằng tốc độ với hạn mức API/Colab).
const SKILL_GAP_CONCURRENCY = 3;

// Số condition thiếu tối đa trong cùng 1 yêu cầu JD được gọi sang RAG để lấy đủ tài liệu.
const MAX_MISSING_CONDITIONS_PER_REQ = 3;

// Số tài liệu ứng viên tối đa gộp lại cho 1 yêu cầu Skill Gap sau khi khử trùng URL.
const MAX_CANDIDATE_LINKS_PER_REQ = 4;

// Độ dài tối đa (ký tự) của phần tóm tắt dự án/kinh nghiệm thật trong CV đưa vào prompt LLM.
const MAX_CV_PROJECTS_SUMMARY_CHARS = 1200;

// Danh sách quy tắc làm sạch tên khóa/thẻ XML nội bộ của prompt nếu LLM lỡ lặp lại trong văn bản trả về cho người dùng.
// Lưu ý thứ tự: luôn khớp cụm có giới từ ("trong cv_projects_summary") TRƯỚC cụm đứng lẻ ("cv_projects_summary")
// để câu sau thay thế tự nhiên ("trong CV của bạn"), không bị lặp thành "trong phần dự án trong CV".
const LEAKED_PROMPT_TOKEN_REPLACEMENTS: ReadonlyArray<
  readonly [RegExp, string]
> = [
  [/\b(trong|từ|ở)\s+`?cv_projects_summary`?/gi, '$1 CV của bạn'],
  [/`?cv_projects_summary`?/gi, 'phần dự án trong CV'],
  [/`?cv_evidences`?/gi, 'bằng chứng trong CV'],
  [/`?jd_quote`?/gi, 'yêu cầu trong tin tuyển dụng'],
  [/`?target_role`?/gi, 'vị trí mục tiêu'],
  [/`?content_summary`?/gi, 'nội dung tài liệu'],
  [/`?profile_evidence_note`?/gi, 'hồ sơ đã lưu'],
  [/`?user_confirmed_context`?/gi, 'ghi chú của bạn'],
  [/`?capability_status`?/gi, 'trạng thái năng lực'],
  [/<?`?CANDIDATE_LINKS`?>?/gi, 'tài liệu tham khảo'],
  [/<?`?GAP_CONTEXT_JSON`?>?/gi, 'thông tin đối chiếu'],
];

/**
 * Làm sạch chuỗi gợi ý Skill Gap (CV presentation, lộ trình học hoặc ghi chú tài liệu) trước khi lưu DB:
 * 1. Chuẩn hóa dấu xuống dòng Windows (`\r\n` -> `\n`) để giữ đúng cấu trúc tách mục nhiều dòng.
 * 2. Thay thế mọi tên biến nội bộ rò rỉ từ prompt (ví dụ `cv_projects_summary` -> `phần dự án trong CV`).
 * 3. Cắt khoảng trắng thừa ở cuối từng dòng và gom các dòng trống liên tiếp (>= 3 dòng -> 2 dòng `\n\n`).
 * Hàm giữ nguyên toàn bộ placeholder cần người dùng tự điền như `[số liệu/tác động thật của bạn]`.
 */
export function sanitizeSkillGapAdviceText(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }

  // Bước 1: Chuẩn hóa ký tự xuống dòng về `\n` để xử lý đồng nhất trên mọi môi trường.
  let cleaned = raw.replace(/\r\n?/g, '\n');

  // Bước 2: Chạy tuần tự bảng thay thế cụm rò rỉ biến nội bộ sang tiếng Việt tự nhiên.
  for (const [pattern, replacement] of LEAKED_PROMPT_TOKEN_REPLACEMENTS) {
    cleaned = cleaned.replace(pattern, replacement);
  }

  // Bước 3: Dọn khoảng trắng dư ở đầu/cuối mỗi dòng (bảo toàn thụt lề xuống dòng của các gạch đầu dòng).
  cleaned = cleaned
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, '').replace(/^[ \t]+/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return cleaned ? cleaned : null;
}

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

    // Đọc thông tin chuyên môn mục tiêu (SPEC_*), tiêu đề JD và tóm tắt dự án thật trong CV để cá nhân hóa gợi ý.
    const targetRole = internal.detail.jobDescription.specialization ?? null;
    const jdTitle = internal.detail.jobDescription.title ?? null;
    const cvProjectsSummary = this.buildCvProjectsSummary(
      internal.cvProfile,
      internal.rawCvText,
    );

    // Chạy song song theo lô (tối đa SKILL_GAP_CONCURRENCY = 3) nhưng giữ nguyên thứ tự mảng kết quả.
    const upsertInputs = new Array<UpsertSkillGapRecommendationInput>(
      gapRequirements.length,
    );
    let nextIndex = 0;

    const processRequirement = async (
      req: MatchingRequirementDto,
    ): Promise<UpsertSkillGapRecommendationInput> => {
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
      const missingConditions = this.extractMissingConditionLabels(req);

      try {
        // Tìm tài liệu cho toàn bộ condition chưa đạt trong cùng yêu cầu JD rồi gộp khử trùng URL.
        const candidateLinks = await this.fetchResourcesForRequirement(
          req,
          targetRole,
        );

        const prompt = buildSkillGapMessages({
          requirementLabel: req.displayLabel,
          featureKey,
          canonicalCode,
          missingConditions,
          importance: req.importance,
          fulfillment: req.fulfillment ?? 0,
          targetRole,
          jdTitle,
          jdQuote: req.jdQuote,
          assessmentExplanation: req.assessmentExplanation,
          capabilityStatus,
          profileEvidenceSource: profileEvidence.source,
          profileEvidenceNote: profileEvidence.note,
          userConfirmedContext,
          cvProjectsSummary,
          cvEvidences,
          candidateLinks: candidateLinks.map((item) => ({
            title: item.title,
            providerName: item.providerName,
            url: item.url,
            relevanceNote: item.relevanceNote,
            level: item.level ?? null,
            resourceType: item.resourceType ?? null,
            language: item.language ?? null,
            contentSummary: item.contentSummary ?? null,
          })),
        });

        const llmRes = await this.llmProvider.generateJson(prompt.messages);
        const parsed = parseLlmJsonPayload(llmRes.rawText);

        // Làm sạch tên biến nội bộ (nếu LLM lỡ lặp lại) và chuẩn hóa xuống dòng trước khi lưu DB.
        const cvPresentationAdvice = sanitizeSkillGapAdviceText(
          this.readNullableString(
            parsed.cv_presentation_advice ?? parsed.cvPresentationAdvice,
          ),
        );
        const learningPlanAdvice = sanitizeSkillGapAdviceText(
          this.readNullableString(
            parsed.learning_plan_advice ?? parsed.learningPlanAdvice,
          ),
        );
        const links = this.mergeVerifiedLinks(
          candidateLinks,
          parsed.link_notes ?? parsed.linkNotes,
        );

        return {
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
        };
      } catch (error) {
        // Cô lập lỗi theo FR-JM-30: ghi nhận trạng thái failed cho riêng mục này, bảo toàn điểm số đã chấm.
        const rawErr = error instanceof Error ? error.message : String(error);
        const sanitizedErr = sanitizeLlmErrorMessage(rawErr).slice(0, 500);
        this.logger.warn(
          `Sinh gợi ý Skill Gap thất bại cho requirement ${req.id}: ${sanitizedErr}`,
        );

        return {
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
        };
      }
    };

    // Tạo pool worker cố định tối đa `SKILL_GAP_CONCURRENCY = 3` để xử lý đồng thời nhiều mục thiếu
    // mà không làm quá tải API LLM hoặc tunnel Colab; ghi thẳng vào `upsertInputs[currentIdx]` để giữ nguyên thứ tự ưu tiên.
    const workerCount = Math.min(
      SKILL_GAP_CONCURRENCY,
      gapRequirements.length,
    );
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        // Mỗi worker tự lấy chỉ số tiếp theo cho tới khi hết mảng (JavaScript đơn luồng nên `nextIndex += 1` trước `await` là an toàn).
        while (nextIndex < gapRequirements.length) {
          const currentIdx = nextIndex;
          nextIndex += 1;
          upsertInputs[currentIdx] = await processRequirement(
            gapRequirements[currentIdx],
          );
        }
      }),
    );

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

  // Rút trích danh sách tên các điều kiện con chưa đạt 100% trong cùng một yêu cầu JD.
  private extractMissingConditionLabels(req: MatchingRequirementDto): string[] {
    const missing = req.conditions.filter(
      (cond) => cond.fulfillment === null || cond.fulfillment < 1,
    );
    const source = missing.length > 0 ? missing : req.conditions;
    const labels: string[] = [];
    const seen = new Set<string>();
    for (const cond of source) {
      const label = (cond.conditionLabel || '').trim();
      if (!label) {
        continue;
      }
      const key = label.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      labels.push(label);
    }
    return labels;
  }

  // Tìm tài liệu học tập cho tất cả điều kiện còn thiếu (tối đa 3 mã khác nhau) rồi gộp khử trùng URL.
  private async fetchResourcesForRequirement(
    req: MatchingRequirementDto,
    targetRole: string | null,
  ): Promise<LearningResourceItem[]> {
    const missing = req.conditions.filter(
      (cond) => cond.fulfillment === null || cond.fulfillment < 1,
    );
    const targets = missing.length > 0 ? missing : req.conditions;

    // Khử trùng condition theo cặp (canonicalCode, featureKey) để tránh gọi RAG trùng lặp.
    const uniqueTargets: typeof targets = [];
    const seenPairs = new Set<string>();
    for (const cond of targets) {
      const code = (cond.canonicalCode ?? '').trim().toUpperCase();
      const fkey = (cond.featureKey ?? 'other').trim().toLowerCase();
      const pairKey = `${code}::${fkey}`;
      if (seenPairs.has(pairKey)) {
        continue;
      }
      seenPairs.add(pairKey);
      uniqueTargets.push(cond);
      if (uniqueTargets.length >= MAX_MISSING_CONDITIONS_PER_REQ) {
        break;
      }
    }

    // Dự phòng khi yêu cầu không có condition nào gắn kèm.
    if (uniqueTargets.length === 0) {
      return this.learningResourceProvider.findResources({
        featureKey: 'other',
        canonicalCode: null,
        label: req.displayLabel,
        jdQuote: req.jdQuote,
        targetRole,
        limit: 3,
      });
    }

    // Khi chỉ có 1 condition thiếu thì lấy 3 tài liệu; khi có >= 2 condition thì mỗi nhánh lấy 2 rồi gộp tối đa 4 link.
    const perCondLimit = uniqueTargets.length > 1 ? 2 : 3;
    // Dùng `Promise.allSettled` thay vì `Promise.all` để nếu 1 nhánh timeout thì các nhánh khác vẫn có tài liệu trả về.
    const batches = await Promise.allSettled(
      uniqueTargets.map((cond) =>
        this.learningResourceProvider.findResources({
          featureKey: cond.featureKey ?? 'other',
          canonicalCode: cond.canonicalCode ?? null,
          label: cond.conditionLabel || req.displayLabel,
          jdQuote: req.jdQuote,
          targetRole,
          limit: perCondLimit,
        }),
      ),
    );

    const merged: LearningResourceItem[] = [];
    const seenUrls = new Set<string>();
    let firstError: unknown = null;
    let succeededCount = 0;

    for (const res of batches) {
      if (res.status === 'rejected') {
        firstError ??= res.reason;
        continue;
      }
      succeededCount += 1;
      for (const item of res.value) {
        const urlKey = item.url.trim().toLowerCase();
        if (!urlKey || seenUrls.has(urlKey)) {
          continue;
        }
        seenUrls.add(urlKey);
        merged.push(item);
        if (merged.length >= MAX_CANDIDATE_LINKS_PER_REQ) {
          return merged;
        }
      }
    }

    // Chỉ ném lỗi nếu tất cả các lượt gọi tìm tài liệu cho yêu cầu này đều thất bại (FR-JM-30).
    if (succeededCount === 0 && firstError !== null) {
      throw firstError instanceof Error
        ? firstError
        : new Error(String(firstError));
    }

    return merged;
  }

  // Tổng hợp tóm tắt ngắn các dự án/kinh nghiệm thật đang có trong CV để LLM chỉ đích danh vị trí bổ sung.
  private buildCvProjectsSummary(
    cvProfile: CvProfile | null,
    rawCvText: string,
  ): string | null {
    const snippets: string[] = [];
    const seen = new Set<string>();

    // Ưu tiên lấy các bằng chứng đã bóc tách thuộc mục `projects_experience` từ `cvProfile`.
    for (const skill of cvProfile?.skills ?? []) {
      for (const q of skill.quotes ?? []) {
        if (q.section !== 'projects_experience') {
          continue;
        }
        const cleaned = q.quote.replace(/\s+/g, ' ').trim();
        if (!cleaned) {
          continue;
        }
        const key = cleaned.toLowerCase();
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        snippets.push(cleaned);
      }
    }

    if (snippets.length > 0) {
      return snippets
        .join(' | ')
        .slice(0, MAX_CV_PROJECTS_SUMMARY_CHARS);
    }

    // Fallback: tìm đoạn mô tả dự án/kinh nghiệm trong `rawCvText` khi `cvProfile` chưa tách được quote.
    const raw = (rawCvText ?? '').trim();
    if (!raw) {
      return null;
    }
    const sectionMatch = raw.match(
      /(?:projects?|experience|kinh nghiệm|dự án)[\s\S]{0,1200}/i,
    );
    const excerpt = (sectionMatch ? sectionMatch[0] : raw)
      .replace(/\s+/g, ' ')
      .trim();
    return excerpt ? excerpt.slice(0, MAX_CV_PROJECTS_SUMMARY_CHARS) : null;
  }

  // Suy luận trạng thái năng lực mặc định khi người dùng chưa gửi xác nhận tường minh.
  private inferInitialCapabilityStatus(
    req: MatchingRequirementDto,
  ): CapabilityStatus {
    // Tương thích phiên cũ (0.25) hoặc phiên mới (2.0.0) bị đánh dấu Chưa đạt do kỹ năng chỉ liệt kê ở mục Skills/Header:
    // gợi ý sẵn hướng bổ sung cách trình bày CV vào dự án.
    if (
      req.fulfillment === 0.25 ||
      /(?:chỉ\s+(?:mới\s+)?liệt\s+kê|mục\s+skills)/i.test(
        req.assessmentExplanation ?? '',
      )
    ) {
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
      // Lọc sạch tên biến nội bộ (vd `content_summary`) nếu LLM lỡ đưa vào ghi chú tài liệu.
      relevanceNote:
        sanitizeSkillGapAdviceText(notesByUrl.get(link.url) ?? null) ??
        link.relevanceNote ??
        null,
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
