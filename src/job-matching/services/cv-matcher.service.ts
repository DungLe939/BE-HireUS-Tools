import { Inject, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  buildRequirementUnits,
  formatFactSummary,
  mapEvidenceTypeToDb,
  normalizeCvSection,
  parseLlmJsonPayload,
  postprocessCvExtraction,
  postprocessJdExtraction,
  type RequirementUnit,
  verifyQuoteInSource,
} from '../domain/postprocessor';
import {
  buildCvExtractionMessages,
  buildCvJdMatchingMessages,
  buildJdExtractionMessages,
} from '../domain/prompt-builder';
import {
  buildOverallExplanationVi,
  scoreConfirmedAssessments,
} from '../domain/scorer';
import type {
  AlignmentStatus,
  CvProfile,
  CvSection,
  EvidenceType,
  ExtractedFact,
  FulfillmentLevel,
  JdExtractionResult,
  ScoreComputationResult,
  ScoringAssessmentInput,
} from '../domain/types';
import { LLM_PROVIDER, type LlmProvider } from '../providers/llm.provider';
import type {
  AlignmentEvaluationOutput,
  ConditionMatchOutcomeInput,
  ExtractionRequirementInput,
  MatchingRequirementDto,
  RequirementConditionDto,
  RequirementMatchOutcomeInput,
} from '../repositories/job-matching.repository';
import { KbLoaderService, normalizeLookupText } from './kb-loader.service';

// Độ ưu tiên khi đánh giá tương thích nhiều cặp chuyên môn CV–JD theo BR-JM-01.
const ALIGNMENT_PRIORITY: Record<AlignmentStatus, number> = {
  same: 3,
  overlap: 2,
  different: 1,
  unknown: 0,
};

// Thứ tự ưu tiên chọn tiêu đề công việc / tên công ty từ facts bóc tách của JD.
const ALLOWED_FULFILLMENT_NUMBERS = new Set<number>([0, 0.25, 0.5, 1]);

// Hạn mức max_tokens riêng cho bước bóc tách JD dài nhằm tránh bị cắt JSON giữa chừng (finish_reason = 'length').
const JD_EXTRACTION_MAX_TOKENS = 16_384;

// Các nhóm kỹ năng/chứng chỉ định danh thực thể chặt: mức 0.25 bắt buộc quote chứa đúng tên công nghệ/alias chuẩn.
const STRICT_ENTITY_025_FEATURES = new Set<string>([
  'skills.programming_languages',
  'skills.frameworks',
  'skills.databases',
  'skills.cloud_platforms',
  'certifications.professional',
]);

// Ánh xạ nhóm từ khóa ngoại ngữ và chứng chỉ tương ứng dùng khi kiểm chứng trích dẫn 0.25 cho languages.*.
const LANGUAGE_KEYWORD_GROUPS: ReadonlyArray<{
  labelHints: readonly string[];
  quoteTerms: readonly string[];
}> = [
  {
    labelHints: ['english', 'tiếng anh', 'anh văn', 'lang_en'],
    quoteTerms: [
      'english',
      'tiếng anh',
      'anh văn',
      'toeic',
      'ielts',
      'toefl',
      'cefr',
      'vstep',
      'cambridge',
      'b1',
      'b2',
      'c1',
      'c2',
    ],
  },
  {
    labelHints: ['japanese', 'tiếng nhật', 'nhật ngữ', 'jlpt', 'lang_ja'],
    quoteTerms: [
      'japanese',
      'tiếng nhật',
      'nhật ngữ',
      'jlpt',
      'n1',
      'n2',
      'n3',
      'n4',
      'n5',
    ],
  },
  {
    labelHints: ['korean', 'tiếng hàn', 'hàn ngữ', 'topik', 'lang_ko'],
    quoteTerms: ['korean', 'tiếng hàn', 'hàn ngữ', 'topik'],
  },
  {
    labelHints: ['chinese', 'mandarin', 'tiếng trung', 'tiếng hoa', 'hsk', 'lang_zh'],
    quoteTerms: ['chinese', 'mandarin', 'tiếng trung', 'tiếng hoa', 'hsk'],
  },
  {
    labelHints: ['french', 'tiếng pháp', 'delf', 'dalf', 'lang_fr'],
    quoteTerms: ['french', 'tiếng pháp', 'delf', 'dalf', 'tcf'],
  },
  {
    labelHints: ['german', 'tiếng đức', 'goethe', 'testdaf', 'lang_de'],
    quoteTerms: ['german', 'tiếng đức', 'goethe', 'testdaf'],
  },
];

// Từ chung chung không dùng làm từ khóa đối chiếu đơn lẻ khi kiểm tra quote 0.25.
const GENERIC_LABEL_STOPWORDS = new Set<string>([
  'and',
  'or',
  'hoặc',
  'stack',
  'data',
  'cloud',
  'framework',
  'platform',
  'basic',
  'the',
  'for',
  'with',
]);

// Kết quả bóc tách song song CV và JD ở bước đầu (làm đầu vào cho kiểm tra BR-JM-01 và đối chiếu chấm điểm).
export interface ParallelExtractionResult {
  ok: boolean;
  errorCode?: string;
  errorMessage?: string;
  jdResult: JdExtractionResult | null;
  cvProfile: CvProfile | null;
  units: RequirementUnit[];
  requirements: ExtractionRequirementInput[];
  cvSpecialization: string | null;
  jdSpecialization: string | null;
  jdTitle: string | null;
  jdCompany: string | null;
  alignment: AlignmentEvaluationOutput;
}

// Kết quả đối chiếu bằng chứng và chấm điểm chính thức trên máy chủ (`BigInt` + trần 79%).
export interface MatchAndScoreResult {
  scoreResult: ScoreComputationResult;
  overallExplanation: string;
  confirmedInputHash: string;
  scoringVersion: string;
  requirementOutcomes: RequirementMatchOutcomeInput[];
}

/**
 * Dịch vụ điều phối AI bóc tách CV/JD và đối chiếu bằng chứng từng tiêu chí (JM-F02, JM-F03).
 *
 * Bảo đảm các nguyên tắc bất biến:
 * - LLM chỉ bóc tách thông tin, đề xuất mức đáp ứng `{0, 0.25, 0.5, 1}` và trích dẫn nguyên văn.
 * - Mọi trích dẫn > 0% phải vượt qua hậu kiểm `verifyQuoteInSource` trên văn bản CV gốc.
 * - Máy chủ tự tính điểm bằng phân số chính xác `BigInt` (`scoreConfirmedAssessments`) và áp trần 79% (`BR-JM-05`).
 */
@Injectable()
export class CvMatcherService {
  constructor(
    @Inject(LLM_PROVIDER) private readonly llmProvider: LlmProvider,
    private readonly kbLoader: KbLoaderService,
  ) {}

  /**
   * Đánh giá tương thích hướng chuyên môn giữa một cặp mã chuyên môn CV và JD (BR-JM-01).
   * Dùng lại cho cả lúc bóc tách ban đầu lẫn lúc người dùng chỉnh chuyên môn tại cổng xác nhận.
   */
  evaluateSpecializationAlignment(
    cvSpecialization: string | null,
    jdSpecialization: string | null,
  ): AlignmentEvaluationOutput {
    const cvSpecs = cvSpecialization?.trim() ? [cvSpecialization.trim()] : [];
    const jdSpecs = jdSpecialization?.trim() ? [jdSpecialization.trim()] : [];
    return this.evaluateSpecializationLists(cvSpecs, jdSpecs);
  }

  /**
   * Đánh giá tương thích chuyên môn trên danh sách mã `SPEC_*` của CV và JD theo thứ tự ưu tiên:
   * `same > overlap > different > unknown`.
   */
  evaluateSpecializationLists(
    cvSpecs: readonly string[],
    jdSpecs: readonly string[],
  ): AlignmentEvaluationOutput {
    if (cvSpecs.length === 0 || jdSpecs.length === 0) {
      return {
        alignmentStatus: 'unknown',
        alignmentExplanation:
          'Một bên chưa nhận diện rõ mã chuyên môn (SPEC_*); hệ thống vẫn cho phép rà soát tiêu chí chi tiết.',
      };
    }

    let bestStatus: AlignmentStatus = 'different';
    let bestPair: [string, string] = [jdSpecs[0], cvSpecs[0]];
    let foundAnyKnownPair = false;

    for (const jdSpec of jdSpecs) {
      for (const cvSpec of cvSpecs) {
        const rel = this.kbLoader.getSpecializationRelation(jdSpec, cvSpec);
        if (!foundAnyKnownPair || ALIGNMENT_PRIORITY[rel] > ALIGNMENT_PRIORITY[bestStatus]) {
          bestStatus = rel;
          bestPair = [jdSpec, cvSpec];
          foundAnyKnownPair = true;
        }
      }
    }

    switch (bestStatus) {
      case 'same':
        return {
          alignmentStatus: 'same',
          alignmentExplanation: `Cùng hướng chuyên môn '${bestPair[0]}' — đủ điều kiện đối chiếu trực tiếp (BR-JM-01).`,
        };
      case 'overlap':
        return {
          alignmentStatus: 'overlap',
          alignmentExplanation: `Chuyên môn JD '${bestPair[0]}' giao nhau với CV '${bestPair[1]}' — đánh giá đầy đủ cả phần giao và phần mở rộng (BR-JM-01).`,
        };
      case 'different':
        return {
          alignmentStatus: 'different',
          alignmentExplanation: `Cảnh báo lệch hướng: JD yêu cầu '${bestPair[0]}' trong khi CV thiên về '${bestPair[1]}' (BR-JM-01 / FR-JM-05).`,
        };
      default:
        return {
          alignmentStatus: 'unknown',
          alignmentExplanation: 'Chưa xác định được quan hệ chuyên môn trong Knowledge Base.',
        };
    }
  }

  /**
   * Chạy song song bóc tách JD và CV bằng `LLM_PROVIDER`, hậu kiểm chống bịa trích dẫn,
   * đánh giá tương thích chuyên môn `BR-JM-01` và gom đơn vị yêu cầu theo `BR-JM-02`.
   */
  async extractInputsInParallel(
    cvText: string,
    jdText: string,
    jobMetadata?: Record<string, unknown>,
  ): Promise<ParallelExtractionResult> {
    const jdPrompt = buildJdExtractionMessages(jdText, this.kbLoader, {
      jobMetadata,
    });
    const cvPrompt = buildCvExtractionMessages(cvText, this.kbLoader);

    const [jdLlmRes, cvLlmRes] = await Promise.all([
      this.llmProvider.generateJson(jdPrompt.messages, {
        maxTokens: JD_EXTRACTION_MAX_TOKENS,
      }),
      this.llmProvider.generateJson(cvPrompt.messages),
    ]);

    const jdResult = postprocessJdExtraction(
      jdLlmRes.rawText,
      jdText,
      this.kbLoader,
      jobMetadata,
    );

    const cvProfile = postprocessCvExtraction(
      cvLlmRes.rawText,
      cvText,
      this.kbLoader,
    );

    if (jdResult.status === 'extraction_failed') {
      return {
        ok: false,
        errorCode: jdResult.errorCode ?? 'extraction_failed',
        errorMessage:
          jdResult.errorMessage ?? 'Không thể bóc tách cấu trúc JD từ đầu ra AI.',
        jdResult,
        cvProfile,
        units: [],
        requirements: [],
        cvSpecialization: cvProfile.specializations[0]?.canonicalId ?? null,
        jdSpecialization: null,
        jdTitle: null,
        jdCompany: null,
        alignment: {
          alignmentStatus: 'unknown',
          alignmentExplanation: null,
        },
      };
    }

    const { units } = buildRequirementUnits(jdResult, this.kbLoader);

    // Rút tiêu đề vị trí và tên công ty (nếu có trong facts) để làm giàu bản ghi JD và fallback chuyên môn khi thiếu SPEC_*.
    const jdTitle = this.extractFirstFactSummary(jdResult.facts, ['job.title']);
    const jdCompany = this.extractFirstFactSummary(jdResult.facts, [
      'job.company',
      'job.company_name',
    ]);

    // Thu thập toàn bộ mã chuyên môn nhận diện được từ CV và JD để kiểm tra BR-JM-01.
    const cvSpecs = cvProfile.specializations
      .map((s) => s.canonicalId)
      .filter((cid): cid is string => Boolean(cid));
    const rawJdSpecs = jdResult.facts
      .filter(
        (fact) =>
          fact.featureKey === 'job.specializations' && Boolean(fact.canonicalId),
      )
      .map((fact) => fact.canonicalId as string);
    // Nếu LLM bỏ sót job.specializations nhưng tiêu đề JD khớp trực tiếp alias trong KB, tự suy luận an toàn để tránh BR-JM-01 bị 'unknown'.
    const jdSpecs =
      rawJdSpecs.length > 0
        ? rawJdSpecs
        : this.inferSpecializationsFromTitle([
            typeof jobMetadata?.title === 'string' ? jobMetadata.title : '',
            jdTitle ?? '',
            jdText.split(/\r?\n/)[0]?.replace(/^Vị trí:\s*/i, '') ?? '',
          ]);

    const alignment = this.evaluateSpecializationLists(cvSpecs, jdSpecs);

    const requirements = this.mapUnitsToExtractionRequirements(units);

    return {
      ok: units.length > 0,
      errorCode: units.length === 0 ? 'empty_requirements' : undefined,
      errorMessage:
        units.length === 0
          ? 'Không bóc tách được tiêu chí tuyển dụng nào có thể chấm điểm từ JD.'
          : undefined,
      jdResult,
      cvProfile,
      units,
      requirements,
      cvSpecialization: cvSpecs[0] ?? null,
      jdSpecialization: jdSpecs[0] ?? null,
      jdTitle,
      jdCompany,
      alignment,
    };
  }

  /**
   * Đối chiếu từng yêu cầu JD hợp lệ với hồ sơ và văn bản CV gốc,
   * hậu kiểm trích dẫn nguyên văn (`BR-JM-04`) và chấm điểm phân số chính xác `BigInt` (`BR-JM-03..06`).
   */
  async matchAndScore(
    confirmedRequirements: readonly MatchingRequirementDto[],
    cvProfile: CvProfile | null,
    cvText: string,
    analysisId: string,
    confirmedRevision: number,
  ): Promise<MatchAndScoreResult> {
    const unitsBrief = confirmedRequirements.map((req) => ({
      unit_id: req.id,
      unit_type: req.logicOperator === 'OR' ? 'group' : 'fact',
      group_operator: req.logicOperator === 'OR' ? 'OR' : null,
      feature_key: req.conditions[0]?.featureKey ?? 'other',
      jd_label: req.displayLabel,
      jd_quote: req.jdQuote,
      importance: req.importance,
      options: req.conditions.map((cond) => ({
        id: cond.id,
        feature_key: cond.featureKey,
        canonical_id: cond.canonicalCode,
        label: cond.conditionLabel,
      })),
    }));

    const cvSummary: Record<string, unknown> = cvProfile
      ? {
          specializations: cvProfile.specializations
            .map((s) => s.canonicalId)
            .filter(Boolean),
          gpa: cvProfile.gpa,
          majors: cvProfile.majors.map((m) => m.labelVi),
          institutions: cvProfile.institutions.map((i) => i.labelVi),
          degree_types: cvProfile.degreeTypes.map((d) => d.labelVi),
          study_statuses: cvProfile.studyStatuses.map((st) => st.labelVi),
          language_certs: cvProfile.languageCerts,
        }
      : {};

    const matchingPrompt = buildCvJdMatchingMessages(
      unitsBrief,
      cvSummary,
      cvText,
    );
    const llmRes = await this.llmProvider.generateJson(matchingPrompt.messages);

    // Nếu LLM trả JSON lỗi cú pháp hoặc thiếu object gốc, ném lỗi để tầng Service chuyển matching_failed (FR-JM-30).
    const parsed = parseLlmJsonPayload(llmRes.rawText);
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    const llmByUnitId = new Map<string, Record<string, unknown>>();
    for (const item of rawItems) {
      if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
        const record = item as Record<string, unknown>;
        if (record.unit_id !== undefined && record.unit_id !== null) {
          llmByUnitId.set(String(record.unit_id), record);
        }
      }
    }

    const requirementOutcomes: RequirementMatchOutcomeInput[] = [];
    const assessments: ScoringAssessmentInput[] = [];

    for (const req of confirmedRequirements) {
      const llmItem = llmByUnitId.get(req.id);
      const outcome = this.evaluateRequirementOutcome(req, llmItem, cvText);
      requirementOutcomes.push(outcome);

      assessments.push({
        id: req.id,
        featureKey: req.conditions[0]?.featureKey ?? null,
        label: req.displayLabel,
        importance: req.importance,
        fulfillment: outcome.fulfillment,
      });
    }

    // Gọi bộ chấm điểm phân số chính xác BigInt; máy chủ tự chốt đầu vào trong luồng 1 bước theo quyết định 17/12/2026.
    const scoreResult = scoreConfirmedAssessments(
      assessments,
      true,
      this.kbLoader,
    );
    const overallExplanation = buildOverallExplanationVi(scoreResult);
    const confirmedInputHash = this.computeConfirmedInputHash(
      analysisId,
      confirmedRevision,
      confirmedRequirements,
    );

    return {
      scoreResult,
      overallExplanation,
      confirmedInputHash,
      scoringVersion: '1.0.0',
      requirementOutcomes,
    };
  }

  // Chuyển từng `RequirementUnit` sang cấu trúc input lưu xuống 2 bảng `matching_requirements` và `requirement_conditions`.
  private mapUnitsToExtractionRequirements(
    units: readonly RequirementUnit[],
  ): ExtractionRequirementInput[] {
    return units.map((unit, idx) => ({
      category: unit.category,
      displayLabel: unit.displayLabel,
      logicOperator: unit.dbLogicOperator,
      importance: unit.importance,
      jdSection: unit.jdSection,
      jdQuote: unit.jdQuote,
      jdSpanStart: unit.jdSpanStart,
      jdSpanEnd: unit.jdSpanEnd,
      userEdited: false,
      fulfillment: null,
      assessmentExplanation: null,
      sortOrder: idx,
      conditions: unit.members.map((member, mIdx) => {
        const summary = formatFactSummary(member.value, member.featureKey);
        return {
          featureKey: member.featureKey,
          canonicalCode: member.canonicalId,
          conditionLabel: summary,
          targetValueText: summary.slice(0, 150) || null,
          fulfillment: null,
          sortOrder: mIdx,
          preliminaryEvidences: [],
        };
      }),
    }));
  }

  // Hậu kiểm mức đáp ứng và trích dẫn CV cho từng yêu cầu đã xác nhận; hạ về 0 nếu thiếu quote thật trong CV.
  private evaluateRequirementOutcome(
    req: MatchingRequirementDto,
    llmItem: Record<string, unknown> | undefined,
    cvText: string,
  ): RequirementMatchOutcomeInput {
    if (!llmItem) {
      return {
        requirementId: req.id,
        fulfillment: 0,
        assessmentExplanation:
          'AI chưa trả kết quả đối chiếu cho tiêu chí này; mặc định 0% để người dùng kiểm tra lại.',
        conditionOutcomes: req.conditions.map((cond) => ({
          conditionId: cond.id,
          fulfillment: 0,
          evidences: [],
        })),
      };
    }

    let safeFulfillment = this.normalizeFulfillmentValue(llmItem.fulfillment);
    const verified = verifyQuoteInSource(cvText, llmItem.cv_quote);
    let reason =
      typeof llmItem.reason_vi === 'string' ? llmItem.reason_vi.trim() : '';
    let cvSection: CvSection = verified
      ? normalizeCvSection(llmItem.cv_section, 'other')
      : 'other';

    // Bất biến BR-JM-04: mọi mức đáp ứng > 0 bắt buộc có trích dẫn nguyên văn tồn tại trong văn bản CV gốc.
    if (safeFulfillment > 0 && !verified) {
      safeFulfillment = 0;
      reason = reason
        ? `${reason} (Hệ thống hạ về 0% vì thiếu trích dẫn nguyên văn hợp lệ trong CV.)`
        : 'Chưa có trích dẫn nguyên văn hợp lệ từ CV để chứng minh mức đáp ứng > 0%.';
    } else if (safeFulfillment === 0.25 && verified) {
      // Hậu kiểm riêng cho mức 0.25: chặn dùng tên riêng ở header, lý do tự phủ nhận hoặc kỹ năng khác tên.
      const invalid025Reason = this.detectUnrelated025Evidence(
        req,
        verified.quote,
        cvSection,
        reason,
      );
      if (invalid025Reason) {
        safeFulfillment = 0;
        cvSection = 'other';
        reason = reason
          ? `${reason} (Hệ thống hạ về 0% vì ${invalid025Reason}.)`
          : `Chưa có bằng chứng hợp lệ trong CV (${invalid025Reason}).`;
      }
    } else if (!reason) {
      reason =
        safeFulfillment > 0
          ? 'Đã tìm thấy bằng chứng phù hợp trong nội dung CV.'
          : 'Chưa tìm thấy bằng chứng đáp ứng tiêu chí này trong CV.';
    }

    const primaryFeatureKey = req.conditions[0]?.featureKey ?? 'other';
    const evidenceType = this.resolveEvidenceType(
      llmItem.evidence_type,
      cvSection,
      primaryFeatureKey,
      safeFulfillment,
    );

    const evidenceList =
      safeFulfillment > 0 && verified
        ? [
            {
              cvSection,
              evidenceType,
              cvQuote: verified.quote,
              spanStart: verified.spanStart,
              spanEnd: verified.spanEnd,
            },
          ]
        : [];

    const conditionOutcomes: ConditionMatchOutcomeInput[] = [];

    if (req.conditions.length === 1) {
      conditionOutcomes.push({
        conditionId: req.conditions[0].id,
        fulfillment: safeFulfillment,
        evidences: evidenceList,
      });
    } else if (req.conditions.length > 1) {
      if (safeFulfillment === 0) {
        // Khi cả nhóm OR/EXAMPLE không đạt nhánh nào, đặt toàn bộ điều kiện nhánh về 0.
        for (const cond of req.conditions) {
          conditionOutcomes.push({
            conditionId: cond.id,
            fulfillment: 0,
            evidences: [],
          });
        }
      } else {
        // Với nhóm OR/EXAMPLE có bằng chứng đạt, gắn fulfillment và cv_evidences vào đúng nhánh khớp nhất;
        // các nhánh không chọn giữ nguyên null theo quy tắc BR-JM-02.
        const matchedCond = this.selectBestBranchCondition(
          req.conditions,
          llmItem,
          verified?.quote ?? '',
          reason,
        );
        for (const cond of req.conditions) {
          if (cond.id === matchedCond.id) {
            conditionOutcomes.push({
              conditionId: cond.id,
              fulfillment: safeFulfillment,
              evidences: evidenceList,
            });
          } else {
            conditionOutcomes.push({
              conditionId: cond.id,
              fulfillment: null,
              evidences: [],
            });
          }
        }
      }
    }

    return {
      requirementId: req.id,
      fulfillment: safeFulfillment,
      assessmentExplanation: reason,
      conditionOutcomes,
    };
  }

  // Suy luận mã chuyên môn (job.specializations) từ tiêu đề JD bằng cách khớp alias chuẩn trong Knowledge Base.
  // Dùng làm lớp dự phòng khi LLM không phát sinh fact SPEC_* dù tiêu đề nêu rõ vai trò (vd Data Analyst, Quản trị dữ liệu).
  private inferSpecializationsFromTitle(
    titleCandidates: readonly string[],
  ): string[] {
    const taxonomy = this.kbLoader.getTaxonomyForFeature('job.specializations');
    if (taxonomy.size === 0) {
      return [];
    }

    for (const rawTitle of titleCandidates) {
      const normTitle = normalizeLookupText(rawTitle);
      if (!normTitle) {
        continue;
      }

      let bestLen = 0;
      const bestMatches: string[] = [];

      for (const [cid, entry] of taxonomy.entries()) {
        if (cid === 'SPEC_NON_IT_OTHER') {
          continue;
        }
        const terms = [entry.labelVi, entry.labelEn, ...entry.aliases];
        let longestHitForEntry = 0;
        for (const term of terms) {
          const normTerm = normalizeLookupText(term);
          if (normTerm.length < 2) {
            continue;
          }
          if (this.containsBoundedTerm(normTitle, normTerm)) {
            if (normTerm.length > longestHitForEntry) {
              longestHitForEntry = normTerm.length;
            }
          }
        }
        if (longestHitForEntry > bestLen) {
          bestLen = longestHitForEntry;
          bestMatches.length = 0;
          bestMatches.push(cid);
        } else if (longestHitForEntry > 0 && longestHitForEntry === bestLen) {
          if (!bestMatches.includes(cid)) {
            bestMatches.push(cid);
          }
        }
      }

      if (bestMatches.length > 0) {
        return bestMatches;
      }
    }

    return [];
  }

  // Kiểm tra các trường hợp LLM chấm nhầm 0.25 với trích dẫn vô nghĩa (tên riêng ở header),
  // lý do tự phủ nhận hoàn toàn bằng chứng, hoặc đánh đồng công nghệ/ngoại ngữ không có trong quote.
  private detectUnrelated025Evidence(
    req: MatchingRequirementDto,
    quote: string,
    cvSection: CvSection,
    reason: string,
  ): string | null {
    const normQuote = normalizeLookupText(quote);
    const normReason = normalizeLookupText(reason);

    // 1. Chặn lấy tên ứng viên ở phần header làm bằng chứng cho kỹ năng hoặc ngoại ngữ.
    if (cvSection === 'header' && /chỉ có tên ứng viên/.test(normReason)) {
      return 'trích dẫn ở header chỉ là tên ứng viên, không phải bằng chứng kỹ năng/ngoại ngữ';
    }

    // 2. Chặn khi lý do tự khẳng định chưa nêu kỹ năng/bằng chứng nhưng vẫn ép điểm 0.25.
    if (
      /^(?:(?:cv|ứng viên|hồ sơ)\s+)?(?:hoàn toàn\s+)?không\s+(?:có bằng chứng|nêu(?:\s+(?:trình độ|rõ|thông tin))?|đề cập|nhắc đến)\b/i.test(
        normReason,
      ) &&
      !/chỉ liệt kê|chỉ được liệt kê|được liệt kê|chỉ nhắc|chỉ nêu/i.test(normReason)
    ) {
      return 'lý do đánh giá tự xác nhận CV chưa có bằng chứng cho tiêu chí này';
    }
    if (
      /không\s+(?:được\s+)?(?:nêu|liệt kê|xuất hiện)\s+trong\s+cv\s*[;,]\s*chỉ\s+có\b/i.test(
        normReason,
      )
    ) {
      return 'CV không nêu trực tiếp kỹ năng yêu cầu mà chỉ có kỹ năng khác';
    }

    // 3. Kiểm tra nhóm ngoại ngữ (languages.names / languages.usage): quote phải chứa tên ngoại ngữ hoặc chứng chỉ liên quan.
    const allLanguageConds =
      req.conditions.length > 0 &&
      req.conditions.every(
        (c) => c.featureKey === 'languages.names' || c.featureKey === 'languages.usage',
      );
    if (allLanguageConds) {
      const langTerms = new Set<string>();
      const combinedReqText = normalizeLookupText(
        [
          req.displayLabel,
          ...req.conditions.map((c) => `${c.conditionLabel} ${c.targetValueText} ${c.canonicalCode ?? ''}`),
        ].join(' '),
      );

      for (const grp of LANGUAGE_KEYWORD_GROUPS) {
        if (grp.labelHints.some((hint) => combinedReqText.includes(hint))) {
          for (const t of grp.quoteTerms) {
            langTerms.add(t);
          }
        }
      }

      for (const cond of req.conditions) {
        if (cond.canonicalCode) {
          const entry = this.kbLoader
            .getTaxonomyForFeature(cond.featureKey)
            .get(cond.canonicalCode);
          if (entry) {
            for (const alias of [entry.labelEn, entry.labelVi, ...entry.aliases]) {
              const normAlias = normalizeLookupText(alias);
              if (normAlias.length >= 2) {
                langTerms.add(normAlias);
              }
            }
          }
        }
      }

      if (langTerms.size > 0) {
        const hasAnyLangHit = Array.from(langTerms).some((term) =>
          this.containsBoundedTerm(normQuote, term),
        );
        if (!hasAnyLangHit) {
          return 'trích dẫn CV không chứa tên ngoại ngữ hoặc chứng chỉ liên quan';
        }
      }
      return null;
    }

    // 4. Kiểm tra nhóm kỹ năng/chứng chỉ thực thể chặt: quote 0.25 phải chứa đúng tên công nghệ/alias của ít nhất một nhánh.
    const allStrictEntityConds =
      req.conditions.length > 0 &&
      req.conditions.every((c) => STRICT_ENTITY_025_FEATURES.has(c.featureKey));
    if (allStrictEntityConds) {
      let checkedAnyTerm = false;

      for (const cond of req.conditions) {
        if (
          cond.canonicalCode === null &&
          normalizeLookupText(cond.conditionLabel).split(/\s+/).length > 2
        ) {
          return null;
        }

        const candidateTerms = new Set<string>();
        for (const rawSource of [cond.conditionLabel, cond.targetValueText]) {
          if (!rawSource) {
            continue;
          }
          const normFull = normalizeLookupText(rawSource);
          if (normFull.length >= 2 && !GENERIC_LABEL_STOPWORDS.has(normFull)) {
            candidateTerms.add(normFull);
          }
          for (const part of rawSource.split(/[,/()]/)) {
            const normPart = normalizeLookupText(part);
            if (normPart.length >= 2 && !GENERIC_LABEL_STOPWORDS.has(normPart)) {
              candidateTerms.add(normPart);
            }
          }
        }

        if (cond.canonicalCode) {
          const entry = this.kbLoader
            .getTaxonomyForFeature(cond.featureKey)
            .get(cond.canonicalCode);
          if (entry) {
            const normCondLabel = normalizeLookupText(cond.conditionLabel);
            // Tránh mở rộng toàn bộ alias của nhóm gộp đa công cụ (vd "Prisma / Zod / Joi") khi yêu cầu chỉ nêu một công cụ cụ thể.
            const isGroupedEntry = entry.labelEn.includes('/');
            const useEntryAliases =
              !isGroupedEntry ||
              normCondLabel === normalizeLookupText(entry.labelEn) ||
              normCondLabel === normalizeLookupText(entry.labelVi);
            if (useEntryAliases) {
              for (const alias of [entry.labelEn, entry.labelVi, ...entry.aliases]) {
                const normAlias = normalizeLookupText(alias);
                if (normAlias.length >= 2 && !GENERIC_LABEL_STOPWORDS.has(normAlias)) {
                  candidateTerms.add(normAlias);
                }
              }
            }
          }
        }

        if (candidateTerms.size === 0) {
          continue;
        }
        checkedAnyTerm = true;

        // Loại cụm "React Native" khi đang kiểm tra React.js (FW_REACT) để không khớp nhầm.
        const targetQuote =
          cond.canonicalCode === 'FW_REACT'
            ? normQuote.replace(/\breact\s+native\b/g, ' ')
            : normQuote;

        const matchedBranch = Array.from(candidateTerms).some((term) =>
          this.containsBoundedTerm(targetQuote, term),
        );
        if (matchedBranch) {
          return null;
        }
      }

      if (checkedAnyTerm) {
        return 'trích dẫn CV không nêu trực tiếp công nghệ/kỹ năng được yêu cầu';
      }
    }

    return null;
  }

  // Kiểm tra chuỗi chuẩn hóa có chứa từ/thuật ngữ với ranh giới từ Unicode (tránh 'go' khớp nhầm 'good').
  private containsBoundedTerm(
    normalizedText: string,
    normalizedTerm: string,
  ): boolean {
    if (!normalizedText || !normalizedTerm) {
      return false;
    }
    const escaped = normalizedTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const boundaryRegex = new RegExp(
      `(^|[^\\p{L}\\p{N}_#+])${escaped}([^\\p{L}\\p{N}_#+]|$)`,
      'u',
    );
    return boundaryRegex.test(normalizedText);
  }

  // Chọn nhánh phù hợp nhất trong nhóm OR / EXAMPLE để gắn bằng chứng và mức đáp ứng.
  // Ưu tiên khớp ranh giới từ trong `cvQuote` (trọng số cao hơn) trước `reasonVi` để tránh khớp nhầm chuỗi con.
  private selectBestBranchCondition(
    conditions: readonly RequirementConditionDto[],
    llmItem: Record<string, unknown>,
    verifiedQuote: string,
    reasonVi: string,
  ): RequirementConditionDto {
    const rawMatchedId =
      llmItem.matched_condition_id ??
      llmItem.condition_id ??
      llmItem.option_id;
    if (typeof rawMatchedId === 'string' && rawMatchedId.trim()) {
      const directHit = conditions.find((c) => c.id === rawMatchedId.trim());
      if (directHit) {
        return directHit;
      }
    }

    const normQuote = normalizeLookupText(verifiedQuote);
    const normReason = normalizeLookupText(reasonVi);
    let bestCond = conditions[0];
    let bestScore = -1;

    for (const cond of conditions) {
      let score = 0;
      const normLabel = normalizeLookupText(cond.conditionLabel);
      if (normLabel) {
        if (this.containsBoundedTerm(normQuote, normLabel)) {
          score += 6;
        } else if (this.containsBoundedTerm(normReason, normLabel)) {
          score += 3;
        }
      }

      if (cond.canonicalCode) {
        const normCode = normalizeLookupText(cond.canonicalCode);
        if (normCode) {
          if (this.containsBoundedTerm(normQuote, normCode)) {
            score += 6;
          } else if (this.containsBoundedTerm(normReason, normCode)) {
            score += 3;
          }
        }
        const entry = this.kbLoader.getTaxonomyEntry(cond.canonicalCode);
        if (entry) {
          const candidates = [entry.labelEn, entry.labelVi, ...entry.aliases];
          let matchedInQuote = false;
          let matchedInReason = false;
          for (const term of candidates) {
            const normTerm = normalizeLookupText(term);
            if (!normTerm || normTerm.length < 2) {
              continue;
            }
            if (!matchedInQuote && this.containsBoundedTerm(normQuote, normTerm)) {
              matchedInQuote = true;
              break;
            }
            if (!matchedInReason && this.containsBoundedTerm(normReason, normTerm)) {
              matchedInReason = true;
            }
          }
          if (matchedInQuote) {
            score += 4;
          } else if (matchedInReason) {
            score += 2;
          }
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestCond = cond;
      }
    }

    return bestCond;
  }

  // Ép giá trị fulfillment từ LLM về đúng 4 mức hợp lệ {0, 0.25, 0.5, 1}, chặn boolean và số ngoài tập chuẩn.
  private normalizeFulfillmentValue(raw: unknown): FulfillmentLevel {
    if (typeof raw === 'boolean' || raw === null || raw === undefined) {
      return 0;
    }
    const num = Number(raw);
    if (Number.isFinite(num) && ALLOWED_FULFILLMENT_NUMBERS.has(num)) {
      return num as FulfillmentLevel;
    }
    return 0;
  }

  // Suy luận loại bằng chứng `cv_evidences.evidence_type` dựa trên đầu ra LLM, phân vùng CV và loại feature.
  private resolveEvidenceType(
    rawEvidenceType: unknown,
    cvSection: CvSection,
    featureKey: string,
    fulfillment: FulfillmentLevel,
  ): EvidenceType {
    if (typeof rawEvidenceType === 'string' && rawEvidenceType.trim()) {
      return mapEvidenceTypeToDb(rawEvidenceType.trim());
    }
    if (
      cvSection === 'education' ||
      cvSection === 'certifications' ||
      featureKey.startsWith('education.') ||
      featureKey.startsWith('languages.') ||
      featureKey.startsWith('certifications.')
    ) {
      return 'formal_credential';
    }
    if (cvSection === 'skills' || cvSection === 'header' || fulfillment === 0.25) {
      return 'keyword_only';
    }
    return 'practical_contribution';
  }

  // Rút giá trị tóm tắt đầu tiên từ danh sách fact khớp theo tập feature_key ưu tiên.
  private extractFirstFactSummary(
    facts: readonly ExtractedFact[],
    candidateKeys: readonly string[],
  ): string | null {
    for (const key of candidateKeys) {
      const hit = facts.find((f) => f.featureKey === key);
      if (hit) {
        const text = formatFactSummary(hit.value, hit.featureKey).trim();
        if (text) {
          return text;
        }
      }
    }
    return null;
  }

  // Tính mã băm SHA-256 đại diện cho toàn bộ dữ liệu đầu vào đã xác nhận để lưu vào `matching_results.confirmed_input_hash`.
  private computeConfirmedInputHash(
    analysisId: string,
    confirmedRevision: number,
    requirements: readonly MatchingRequirementDto[],
  ): string {
    const canonicalPayload = {
      analysisId,
      confirmedRevision,
      requirements: requirements.map((req) => ({
        id: req.id,
        displayLabel: req.displayLabel,
        importance: req.importance,
        logicOperator: req.logicOperator,
        conditions: req.conditions.map((cond) => ({
          id: cond.id,
          featureKey: cond.featureKey,
          canonicalCode: cond.canonicalCode,
        })),
      })),
    };
    return createHash('sha256')
      .update(JSON.stringify(canonicalPayload), 'utf-8')
      .digest('hex');
  }
}
