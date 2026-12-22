import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { PoolClient, QueryResultRow } from 'pg';
import { DatabaseService } from '../../database/database.service';
import type {
  AlignmentStatus,
  AnalysisStatus,
  CapabilityStatus,
  ClassificationLevel,
  CvProfile,
  DbLogicOperator,
  EvidenceType,
  FulfillmentLevel,
  GenerationStatus,
  ImportanceLevel,
  ProfileEvidenceSource,
  RequirementCategory,
} from '../domain/types';

// Biểu thức kiểm tra URL khớp đúng ràng buộc CHECK của bảng public.recommended_links.
const VALID_HTTP_URL_REGEX = /^https?:\/\/[^\s/?#]+([/?#]\S*)?$/i;

// Biểu thức kiểm tra chuỗi SHA-256 gồm đúng 64 ký tự hex.
const SHA256_HEX_REGEX = /^[0-9A-Fa-f]{64}$/;

// Chuẩn hóa thời gian trả về từ PostgreSQL sang chuỗi ISO-8601.
function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

// Chuyển đổi cột `numeric` do thư viện `pg` trả về dạng chuỗi sang `number | null`.
function coerceNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

// Cắt gọn chuỗi tùy chọn theo độ dài tối đa của cột varchar và chuyển chuỗi rỗng thành null.
function clampNullableText(
  value: string | null | undefined,
  maxLength: number,
): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, maxLength);
}

// Cắt gọn chuỗi bắt buộc khác rỗng theo độ dài tối đa và dùng fallback nếu sau khi trim bị rỗng.
function clampRequiredText(
  value: string | null | undefined,
  maxLength: number,
  fallback: string,
): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return (trimmed || fallback).slice(0, maxLength);
}

// Đảm bảo cặp chỉ số span (start, end) cùng hợp lệ (0 <= start <= end) hoặc cùng trả về null để thỏa CHECK DB.
function normalizeSpanPair(
  start: number | null | undefined,
  end: number | null | undefined,
): [number | null, number | null] {
  if (
    typeof start === 'number' &&
    typeof end === 'number' &&
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start >= 0 &&
    end >= start
  ) {
    return [start, end];
  }
  return [null, null];
}

// Chuẩn hóa mức đáp ứng về đúng tập 4 giá trị {0, 0.25, 0.5, 1} hoặc null.
function normalizeNullableFulfillment(value: unknown): FulfillmentLevel | null {
  if (value === null || value === undefined) {
    return null;
  }
  const num = Number(value);
  if (num === 0 || num === 0.25 || num === 0.5 || num === 1) {
    return num;
  }
  return null;
}

// Chuẩn hóa tên loại bằng chứng hợp lệ với CHECK của public.cv_evidences.
function normalizeEvidenceType(value: string | null | undefined): EvidenceType {
  if (
    value === 'keyword_only' ||
    value === 'practical_contribution' ||
    value === 'formal_credential'
  ) {
    return value;
  }
  if (value === 'skills_list_only') {
    return 'keyword_only';
  }
  if (value === 'practical_evidence') {
    return 'practical_contribution';
  }
  return 'keyword_only';
}

// ============================================================================
// CÁC KIỂU DỮ LIỆU VÀO / RA CỦA REPOSITORY (ĐỘC LẬP, KHỚP OPENAPI & SCHEMA 11 BẢNG)
// ============================================================================

export interface UploadedCvRecord {
  id: string;
  userId: string;
  filename: string;
  storagePath: string;
  fileSizeBytes: number;
  fileSha256: string;
  createdAt: string;
}

export interface UploadedJdRecord {
  id: string;
  userId: string;
  fileType: 'pdf' | 'image';
  mimeType: string;
  filename: string;
  storagePath: string;
  fileSizeBytes: number;
  fileSha256: string;
  createdAt: string;
}

export interface CreateAnalysisWithInputsParams {
  userId: string;
  cvSourceType: 'system_cv' | 'uploaded_pdf';
  sourceCvId?: string | null;
  uploadedCvId?: string | null;
  cvTitle: string;
  cvSpecialization?: string | null;
  cvRawText: string;
  jdSourceType: 'text' | 'pdf' | 'image';
  uploadedJdId?: string | null;
  jdTitle?: string | null;
  jdCompany?: string | null;
  jdSpecialization?: string | null;
  jdRawText: string;
  jdTextSha256: string;
  kbVersion: string;
}

export interface CreatedAnalysisIds {
  analysisId: string;
  cvSnapshotId: string;
  jdId: string;
}

export interface ExtractionEvidenceInput {
  cvSection: string;
  evidenceType: EvidenceType;
  cvQuote: string;
  spanStart: number | null;
  spanEnd: number | null;
}

export interface ExtractionConditionInput {
  featureKey: string;
  canonicalCode: string | null;
  conditionLabel: string;
  targetValueText: string | null;
  fulfillment?: FulfillmentLevel | null;
  sortOrder: number;
  preliminaryEvidences?: ExtractionEvidenceInput[];
}

export interface ExtractionRequirementInput {
  category: RequirementCategory;
  displayLabel: string;
  requirementDescription?: string | null;
  logicOperator: DbLogicOperator;
  importance: ImportanceLevel;
  jdSection: string | null;
  jdQuote: string | null;
  jdSpanStart: number | null;
  jdSpanEnd: number | null;
  userEdited?: boolean;
  fulfillment?: FulfillmentLevel | null;
  assessmentExplanation?: string | null;
  sortOrder: number;
  conditions: ExtractionConditionInput[];
}

export interface SaveExtractionOutputParams {
  analysisId: string;
  userId: string;
  cvSpecialization: string | null;
  cvRawText: string;
  cvProfile: CvProfile | null;
  jdTitle?: string | null;
  jdCompany?: string | null;
  jdSpecialization: string | null;
  alignmentStatus: AlignmentStatus;
  alignmentExplanation: string | null;
  status: 'matching' | 'incompatible_domain' | 'extraction_failed';
  requirements: ExtractionRequirementInput[];
}

export interface AlignmentEvaluationOutput {
  alignmentStatus: AlignmentStatus;
  alignmentExplanation: string | null;
}

export interface ConditionMatchOutcomeInput {
  conditionId: string;
  fulfillment: FulfillmentLevel | null;
  evidences: ExtractionEvidenceInput[];
}

export interface RequirementMatchOutcomeInput {
  requirementId: string;
  fulfillment: FulfillmentLevel;
  assessmentExplanation: string | null;
  conditionOutcomes: ConditionMatchOutcomeInput[];
}

export interface SaveConfirmedMatchResultParams {
  analysisId: string;
  userId: string;
  confirmedInputHash: string;
  rawScore: number;
  finalScore: number;
  hasRequiredGap: boolean;
  classification: ClassificationLevel;
  overallExplanation: string;
  scoringVersion: string;
  requirementOutcomes: RequirementMatchOutcomeInput[];
}

export interface RecommendedLinkInput {
  title: string;
  providerName: string;
  url: string;
  relevanceNote: string | null;
  displayOrder: number;
}

export interface UpsertSkillGapRecommendationInput {
  requirementItemId: string;
  capabilityStatus: CapabilityStatus;
  profileEvidenceSource: ProfileEvidenceSource;
  profileEvidenceNote: string | null;
  userConfirmedContext: string | null;
  cvPresentationAdvice: string | null;
  learningPlanAdvice: string | null;
  generationStatus: GenerationStatus;
  errorMessage: string | null;
  links: RecommendedLinkInput[];
}

export interface CvEvidenceDto {
  id: string;
  cvSection: string;
  evidenceType: EvidenceType;
  cvQuote: string;
  spanStart: number | null;
  spanEnd: number | null;
}

export interface RequirementConditionDto {
  id: string;
  featureKey: string;
  canonicalCode: string | null;
  conditionLabel: string;
  targetValueText: string | null;
  fulfillment: FulfillmentLevel | null;
  sortOrder: number;
  evidences: CvEvidenceDto[];
}

export interface MatchingRequirementDto {
  id: string;
  category: RequirementCategory;
  displayLabel: string;
  requirementDescription?: string | null;
  logicOperator: DbLogicOperator;
  importance: ImportanceLevel;
  jdSection: string | null;
  jdQuote: string | null;
  jdSpanStart: number | null;
  jdSpanEnd: number | null;
  userEdited: boolean;
  fulfillment: FulfillmentLevel | null;
  assessmentExplanation: string | null;
  sortOrder: number;
  conditions: RequirementConditionDto[];
}

export interface MatchingResultDto {
  rawScore: number;
  finalScore: number;
  hasRequiredGap: boolean;
  classification: ClassificationLevel;
  overallExplanation: string;
  scoringVersion: string;
  scoredAt: string;
}

export interface RecommendedLinkDto {
  id: string;
  title: string;
  providerName: string;
  url: string;
  relevanceNote: string | null;
  displayOrder: number;
}

export interface SkillGapRecommendationDto {
  id: string;
  requirementItemId: string;
  capabilityStatus: CapabilityStatus;
  profileEvidenceSource: ProfileEvidenceSource;
  profileEvidenceNote: string | null;
  userConfirmedContext: string | null;
  cvPresentationAdvice: string | null;
  learningPlanAdvice: string | null;
  generationStatus: GenerationStatus;
  errorMessage: string | null;
  links: RecommendedLinkDto[];
}

export interface AnalysisSummaryDto {
  id: string;
  status: AnalysisStatus;
  alignmentStatus: AlignmentStatus;
  cvTitle: string;
  jdTitle: string | null;
  jdCompany: string | null;
  finalScore: number | null;
  classification: ClassificationLevel | null;
  createdAt: string;
  updatedAt: string;
}

export interface AnalysisDetailDto {
  id: string;
  // Đánh dấu false khi phiên chạy ở chế độ riêng tư ('none'), không được ghi vào DB.
  persisted?: boolean;
  status: AnalysisStatus;
  alignmentStatus: AlignmentStatus;
  alignmentExplanation: string | null;
  extractionRevision: number;
  confirmedRevision: number | null;
  confirmedAt: string | null;
  kbVersion: string;
  cvSnapshot: {
    id: string;
    sourceType: 'system_cv' | 'uploaded_pdf';
    // ID tệp CV PDF gốc trong bảng uploaded_cvs (nếu có) để xem trước PDF trực tiếp.
    uploadedCvId: string | null;
    title: string;
    specialization: string | null;
    // Toàn văn CV trích xuất tại thời điểm phân tích để giao diện đối chiếu vị trí bằng chứng.
    rawText: string;
    createdAt: string;
  };
  jobDescription: {
    id: string;
    sourceType: 'text' | 'pdf' | 'image';
    title: string | null;
    company: string | null;
    specialization: string | null;
    rawText: string;
    createdAt: string;
  };
  result: MatchingResultDto | null;
  requirements: MatchingRequirementDto[];
  recommendations: SkillGapRecommendationDto[];
  createdAt: string;
  updatedAt: string;
}

// Gói dữ liệu nội bộ cho tầng Service: tách bạch DTO trả HTTP (`detail`) với văn bản CV gốc và hồ sơ CV.
export interface AnalysisDetailInternal {
  userId: string;
  rawCvText: string;
  cvProfile: CvProfile | null;
  confirmedRevision: number | null;
  detail: AnalysisDetailDto;
}

export interface ProfileEvidenceSummary {
  source: ProfileEvidenceSource;
  note: string | null;
}

// ============================================================================
// CÁC KIỂU ROW TRUY VẤN NỘI BỘ TỪ POSTGRESQL
// ============================================================================

interface UploadedCvRow extends QueryResultRow {
  id: string;
  user_id: string;
  filename: string;
  storage_path: string;
  file_size_bytes: number;
  file_sha256: string;
  created_at: Date | string;
}

interface UploadedJdRow extends QueryResultRow {
  id: string;
  user_id: string;
  file_type: 'pdf' | 'image';
  mime_type: string;
  filename: string;
  storage_path: string;
  file_size_bytes: number;
  file_sha256: string;
  created_at: Date | string;
}

interface AnalysisHeaderRow extends QueryResultRow {
  id: string;
  user_id: string;
  alignment_status: AlignmentStatus;
  alignment_explanation: string | null;
  status: AnalysisStatus;
  extraction_revision: number;
  confirmed_revision: number | null;
  confirmed_at: Date | string | null;
  kb_version: string;
  created_at: Date | string;
  updated_at: Date | string;
  cv_snapshot_id: string;
  cv_source_type: 'system_cv' | 'uploaded_pdf';
  cv_uploaded_cv_id: string | null;
  cv_title: string;
  cv_specialization: string | null;
  cv_content: { rawText?: unknown; profile?: unknown } | null;
  cv_created_at: Date | string;
  jd_id: string;
  jd_source_type: 'text' | 'pdf' | 'image';
  jd_title: string | null;
  jd_company: string | null;
  jd_specialization: string | null;
  jd_raw_text: string;
  jd_created_at: Date | string;
  mr_raw_score: string | number | null;
  mr_final_score: string | number | null;
  mr_has_required_gap: boolean | null;
  mr_classification: ClassificationLevel | null;
  mr_overall_explanation: string | null;
  mr_scoring_version: string | null;
  mr_scored_at: Date | string | null;
}

interface RequirementRow extends QueryResultRow {
  id: string;
  category: RequirementCategory;
  display_label: string;
  requirement_description?: string | null;
  logic_operator: DbLogicOperator;
  importance: ImportanceLevel;
  jd_section: string | null;
  jd_quote: string | null;
  jd_span_start: number | null;
  jd_span_end: number | null;
  user_edited: boolean;
  fulfillment: string | number | null;
  assessment_explanation: string | null;
  sort_order: number;
}

interface ConditionRow extends QueryResultRow {
  id: string;
  requirement_id: string;
  feature_key: string;
  canonical_code: string | null;
  condition_label: string;
  target_value_text: string | null;
  fulfillment: string | number | null;
  sort_order: number;
}

interface EvidenceRow extends QueryResultRow {
  id: string;
  condition_id: string;
  cv_section: string;
  evidence_type: EvidenceType;
  cv_quote: string;
  span_start: number | null;
  span_end: number | null;
}

interface RecommendationRow extends QueryResultRow {
  id: string;
  requirement_item_id: string;
  capability_status: CapabilityStatus;
  profile_evidence_source: ProfileEvidenceSource;
  profile_evidence_note: string | null;
  user_confirmed_context: string | null;
  cv_presentation_advice: string | null;
  learning_plan_advice: string | null;
  generation_status: GenerationStatus;
  error_message: string | null;
}

interface RecommendedLinkRow extends QueryResultRow {
  id: string;
  recommendation_id: string;
  title: string;
  provider_name: string;
  url: string;
  relevance_note: string | null;
  display_order: number;
}

/**
 * Tầng Repository truy xuất PostgreSQL thuần (dùng SQL tham số hóa `$1, $2...`)
 * cho toàn bộ 11 bảng Cụm 2 của phân hệ Job Matching & Skill Gap.
 *
 * Bảo đảm các bất biến:
 * - Mọi thao tác đọc/ghi theo phiên đều ràng buộc `user_id` để chống truy cập chéo tài khoản.
 * - Các bước ghi đa bảng dùng `DatabaseService.transaction` nguyên tử.
 * - Ép kiểu số (`Number(...)`) cho mọi cột `numeric` của PostgreSQL khi hydrate DTO.
 * - Không bao giờ chạm vào `matching_results` hoặc trạng thái `matched` khi cập nhật Skill Gap (`FR-JM-30`).
 */
@Injectable()
export class JobMatchingRepository {
  // Bộ nhớ đệm kiểm tra tồn tại cột requirement_description để tương thích ngược nếu DB remote chưa chạy migration 004.
  private requirementDescColumnPromise: Promise<boolean> | null = null;

  constructor(private readonly databaseService: DatabaseService) {}

  // Kiểm tra 1 lần trong schema PostgreSQL hiện tại xem bảng `matching_requirements` đã có cột
  // `requirement_description` (migration 004) hay chưa. Kết quả được cache vào Promise dùng chung
  // để tránh truy vấn `information_schema.columns` lặp lại và vẫn chạy an toàn nếu DB remote chưa migrate.
  private async hasRequirementDescriptionColumn(
    client?: PoolClient,
  ): Promise<boolean> {
    if (!this.requirementDescColumnPromise) {
      const sql = `SELECT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'matching_requirements'
          AND column_name = 'requirement_description'
      ) AS present`;
      const runner = client
        ? client.query<{ present: boolean }>(sql)
        : this.databaseService.query<{ present: boolean }>(sql);
      this.requirementDescColumnPromise = runner
        .then((res) => Boolean(res.rows[0]?.present))
        // Nếu truy vấn kiểm tra bị lỗi quyền/kết nối, coi như chưa có cột để lùi về schema cũ an toàn.
        .catch(() => false);
    }
    return this.requirementDescColumnPromise;
  }

  // Chuyển bản ghi `uploaded_cvs` từ PostgreSQL sang DTO camelCase.
  private mapUploadedCvRow(row: UploadedCvRow): UploadedCvRecord {
    return {
      id: row.id,
      userId: row.user_id,
      filename: row.filename,
      storagePath: row.storage_path,
      fileSizeBytes: Number(row.file_size_bytes),
      fileSha256: row.file_sha256,
      createdAt: toIsoString(row.created_at),
    };
  }

  // Chuyển bản ghi `uploaded_jds` từ PostgreSQL sang DTO camelCase.
  private mapUploadedJdRow(row: UploadedJdRow): UploadedJdRecord {
    return {
      id: row.id,
      userId: row.user_id,
      fileType: row.file_type,
      mimeType: row.mime_type,
      filename: row.filename,
      storagePath: row.storage_path,
      fileSizeBytes: Number(row.file_size_bytes),
      fileSha256: row.file_sha256,
      createdAt: toIsoString(row.created_at),
    };
  }

  // Lưu metadata tệp CV PDF đã tải lên Storage vào bảng `public.uploaded_cvs`.
  async insertUploadedCv(input: {
    userId: string;
    filename: string;
    storagePath: string;
    fileSizeBytes: number;
    fileSha256: string;
  }): Promise<UploadedCvRecord> {
    const filename = clampRequiredText(input.filename, 255, 'cv.pdf');
    const storagePath = input.storagePath.trim();
    if (!storagePath) {
      throw new BadRequestException('Đường dẫn lưu trữ CV không được rỗng.');
    }
    if (!SHA256_HEX_REGEX.test(input.fileSha256)) {
      throw new BadRequestException('Mã băm fileSha256 của CV không hợp lệ.');
    }

    const res = await this.databaseService.query<UploadedCvRow>(
      `INSERT INTO public.uploaded_cvs (
         user_id, filename, storage_path, file_size_bytes, file_sha256
       ) VALUES ($1, $2, $3, $4, $5)
       RETURNING id, user_id, filename, storage_path, file_size_bytes, file_sha256, created_at`,
      [
        input.userId,
        filename,
        storagePath,
        Math.max(1, Math.floor(input.fileSizeBytes)),
        input.fileSha256.toLowerCase(),
      ],
    );

    return this.mapUploadedCvRow(res.rows[0]);
  }

  // Tìm một tệp CV đã tải lên theo ID và đúng chủ sở hữu `userId`.
  async findUploadedCvByIdAndUser(
    id: string,
    userId: string,
  ): Promise<UploadedCvRecord | null> {
    const res = await this.databaseService.query<UploadedCvRow>(
      `SELECT id, user_id, filename, storage_path, file_size_bytes, file_sha256, created_at
       FROM public.uploaded_cvs
       WHERE id = $1 AND user_id = $2`,
      [id, userId],
    );

    return res.rows[0] ? this.mapUploadedCvRow(res.rows[0]) : null;
  }

  // Liệt kê toàn bộ tệp CV PDF đã tải lên của tài khoản hiện tại, mới nhất trước.
  async listUploadedCvsByUser(userId: string): Promise<UploadedCvRecord[]> {
    const res = await this.databaseService.query<UploadedCvRow>(
      `SELECT id, user_id, filename, storage_path, file_size_bytes, file_sha256, created_at
       FROM public.uploaded_cvs
       WHERE user_id = $1
       ORDER BY created_at DESC`,
      [userId],
    );

    return res.rows.map((row) => this.mapUploadedCvRow(row));
  }

  // Lưu metadata tệp JD tải lên Storage vào bảng `public.uploaded_jds`.
  async insertUploadedJd(input: {
    userId: string;
    fileType: 'pdf' | 'image';
    mimeType: string;
    filename: string;
    storagePath: string;
    fileSizeBytes: number;
    fileSha256: string;
  }): Promise<UploadedJdRecord> {
    const mimeType = clampRequiredText(input.mimeType, 100, 'application/pdf');
    const filename = clampRequiredText(input.filename, 255, 'jd.pdf');
    const storagePath = input.storagePath.trim();
    if (!storagePath) {
      throw new BadRequestException('Đường dẫn lưu trữ JD không được rỗng.');
    }
    if (!SHA256_HEX_REGEX.test(input.fileSha256)) {
      throw new BadRequestException('Mã băm fileSha256 của JD không hợp lệ.');
    }

    const res = await this.databaseService.query<UploadedJdRow>(
      `INSERT INTO public.uploaded_jds (
         user_id, file_type, mime_type, filename, storage_path, file_size_bytes, file_sha256
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, user_id, file_type, mime_type, filename, storage_path, file_size_bytes, file_sha256, created_at`,
      [
        input.userId,
        input.fileType,
        mimeType,
        filename,
        storagePath,
        Math.max(1, Math.floor(input.fileSizeBytes)),
        input.fileSha256.toLowerCase(),
      ],
    );

    return this.mapUploadedJdRow(res.rows[0]);
  }

  // Tạo đồng thời bản chụp CV bất biến (`cv_snapshots`), JD (`job_descriptions`) và phiên `matching_analyses` ở trạng thái `extracting`.
  async createAnalysisWithInputs(
    input: CreateAnalysisWithInputsParams,
  ): Promise<CreatedAnalysisIds> {
    const cvTitle = clampRequiredText(input.cvTitle, 255, 'CV PDF');
    const cvSpec = clampNullableText(input.cvSpecialization, 64);
    const jdTitle = clampNullableText(input.jdTitle, 500);
    const jdCompany = clampNullableText(input.jdCompany, 255);
    const jdSpec = clampNullableText(input.jdSpecialization, 64);
    const kbVersion = clampRequiredText(input.kbVersion, 32, '0.3.0-draft');

    if (!input.jdRawText.trim()) {
      throw new BadRequestException('Nội dung JD không được rỗng.');
    }
    if (!SHA256_HEX_REGEX.test(input.jdTextSha256)) {
      throw new BadRequestException('Mã băm textSha256 của JD không hợp lệ.');
    }

    return this.databaseService.transaction(async (client) => {
      const snapshotRes = await client.query<{ id: string }>(
        `INSERT INTO public.cv_snapshots (
           user_id, source_type, source_cv_id, uploaded_cv_id, title, specialization, content
         ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
         RETURNING id`,
        [
          input.userId,
          input.cvSourceType,
          input.sourceCvId ?? null,
          input.uploadedCvId ?? null,
          cvTitle,
          cvSpec,
          JSON.stringify({
            rawText: input.cvRawText,
            profile: null,
          }),
        ],
      );
      const cvSnapshotId = snapshotRes.rows[0].id;

      const jdRes = await client.query<{ id: string }>(
        `INSERT INTO public.job_descriptions (
           user_id, source_type, uploaded_jd_id, title, company, specialization, raw_text, text_sha256
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [
          input.userId,
          input.jdSourceType,
          input.uploadedJdId ?? null,
          jdTitle,
          jdCompany,
          jdSpec,
          input.jdRawText,
          input.jdTextSha256.toLowerCase(),
        ],
      );
      const jdId = jdRes.rows[0].id;

      const analysisRes = await client.query<{ id: string }>(
        `INSERT INTO public.matching_analyses (
           user_id, cv_snapshot_id, jd_id, alignment_status, status, kb_version
         ) VALUES ($1, $2, $3, 'unknown', 'extracting', $4)
         RETURNING id`,
        [input.userId, cvSnapshotId, jdId, kbVersion],
      );

      return {
        analysisId: analysisRes.rows[0].id,
        cvSnapshotId,
        jdId,
      };
    });
  }

  // Lưu kết quả bóc tách CV/JD, cập nhật trạng thái tương thích chuyên môn, ghi yêu cầu + điều kiện con và trả về chi tiết phiên.
  // Nếu chuyên môn tương thích (`input.status === 'matching'`), máy chủ tự chốt luôn `confirmed_revision`/`confirmed_at` để đi thẳng bước chấm điểm.
  async saveExtractionOutput(
    input: SaveExtractionOutputParams,
  ): Promise<AnalysisDetailInternal> {
    return this.databaseService.transaction(async (client) => {
      const lockRes = await client.query<{
        id: string;
        cv_snapshot_id: string;
        jd_id: string;
      }>(
        `SELECT id, cv_snapshot_id, jd_id
         FROM public.matching_analyses
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [input.analysisId, input.userId],
      );

      if (lockRes.rowCount === 0) {
        throw new NotFoundException(
          'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
        );
      }

      const { cv_snapshot_id: cvSnapshotId, jd_id: jdId } = lockRes.rows[0];

      await client.query(
        `UPDATE public.cv_snapshots
         SET specialization = $1,
             content = $2::jsonb
         WHERE id = $3 AND user_id = $4`,
        [
          clampNullableText(input.cvSpecialization, 64),
          JSON.stringify({
            rawText: input.cvRawText,
            profile: input.cvProfile,
          }),
          cvSnapshotId,
          input.userId,
        ],
      );

      // Giữ lại title/company người dùng đã nhập tay lúc tạo phiên nếu có; chỉ điền từ AI khi trường đang trống.
      await client.query(
        `UPDATE public.job_descriptions
         SET specialization = $1,
             title = COALESCE(NULLIF(BTRIM(title), ''), $2),
             company = COALESCE(NULLIF(BTRIM(company), ''), $3)
         WHERE id = $4 AND user_id = $5`,
        [
          clampNullableText(input.jdSpecialization, 64),
          clampNullableText(input.jdTitle, 500),
          clampNullableText(input.jdCompany, 255),
          jdId,
          input.userId,
        ],
      );

      if (input.status === 'matching') {
        await client.query(
          `UPDATE public.matching_analyses
           SET alignment_status = $1,
               alignment_explanation = $2,
               status = 'matching',
               confirmed_revision = extraction_revision,
               confirmed_at = NOW()
           WHERE id = $3 AND user_id = $4`,
          [
            input.alignmentStatus,
            input.alignmentExplanation ?? null,
            input.analysisId,
            input.userId,
          ],
        );
      } else {
        await client.query(
          `UPDATE public.matching_analyses
           SET alignment_status = $1,
               alignment_explanation = $2,
               status = $3,
               confirmed_revision = NULL,
               confirmed_at = NULL
           WHERE id = $4 AND user_id = $5`,
          [
            input.alignmentStatus,
            input.alignmentExplanation ?? null,
            input.status,
            input.analysisId,
            input.userId,
          ],
        );
      }

      // Xóa tập yêu cầu cũ (nếu là lượt retry extraction) để bảo đảm tính idempotent.
      await client.query(
        `DELETE FROM public.matching_requirements WHERE analysis_id = $1`,
        [input.analysisId],
      );

      const includeReqDesc = await this.hasRequirementDescriptionColumn(client);

      for (const reqItem of input.requirements) {
        const [jdSpanStart, jdSpanEnd] = normalizeSpanPair(
          reqItem.jdSpanStart,
          reqItem.jdSpanEnd,
        );
        const reqRes = includeReqDesc
          ? await client.query<{ id: string }>(
              `INSERT INTO public.matching_requirements (
                 analysis_id, category, display_label, requirement_description, logic_operator, importance,
                 jd_section, jd_quote, jd_span_start, jd_span_end,
                 user_edited, fulfillment, assessment_explanation, sort_order
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
               RETURNING id`,
              [
                input.analysisId,
                reqItem.category,
                clampRequiredText(reqItem.displayLabel, 2000, 'Yêu cầu tuyển dụng'),
                clampNullableText(reqItem.requirementDescription, 2000),
                reqItem.logicOperator,
                reqItem.importance,
                clampNullableText(reqItem.jdSection, 60),
                reqItem.jdQuote ?? null,
                jdSpanStart,
                jdSpanEnd,
                Boolean(reqItem.userEdited),
                normalizeNullableFulfillment(reqItem.fulfillment),
                reqItem.assessmentExplanation ?? null,
                Math.floor(reqItem.sortOrder),
              ],
            )
          : await client.query<{ id: string }>(
              `INSERT INTO public.matching_requirements (
                 analysis_id, category, display_label, logic_operator, importance,
                 jd_section, jd_quote, jd_span_start, jd_span_end,
                 user_edited, fulfillment, assessment_explanation, sort_order
               ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
               RETURNING id`,
              [
                input.analysisId,
                reqItem.category,
                clampRequiredText(reqItem.displayLabel, 2000, 'Yêu cầu tuyển dụng'),
                reqItem.logicOperator,
                reqItem.importance,
                clampNullableText(reqItem.jdSection, 60),
                reqItem.jdQuote ?? null,
                jdSpanStart,
                jdSpanEnd,
                Boolean(reqItem.userEdited),
                normalizeNullableFulfillment(reqItem.fulfillment),
                reqItem.assessmentExplanation ?? null,
                Math.floor(reqItem.sortOrder),
              ],
            );
        const requirementId = reqRes.rows[0].id;

        for (const condItem of reqItem.conditions) {
          const condRes = await client.query<{ id: string }>(
            `INSERT INTO public.requirement_conditions (
               requirement_id, feature_key, canonical_code, condition_label,
               target_value_text, fulfillment, sort_order
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id`,
            [
              requirementId,
              clampRequiredText(condItem.featureKey, 80, 'other'),
              clampNullableText(condItem.canonicalCode, 100),
              clampRequiredText(condItem.conditionLabel, 2000, 'Điều kiện'),
              clampNullableText(condItem.targetValueText, 150),
              normalizeNullableFulfillment(condItem.fulfillment),
              Math.floor(condItem.sortOrder),
            ],
          );
          const conditionId = condRes.rows[0].id;

          for (const ev of condItem.preliminaryEvidences ?? []) {
            const quote = (ev.cvQuote ?? '').trim();
            if (!quote) {
              continue;
            }
            const [spanStart, spanEnd] = normalizeSpanPair(
              ev.spanStart,
              ev.spanEnd,
            );
            await client.query(
              `INSERT INTO public.cv_evidences (
                 condition_id, cv_section, evidence_type, cv_quote, span_start, span_end
               ) VALUES ($1, $2, $3, $4, $5, $6)`,
              [
                conditionId,
                clampRequiredText(ev.cvSection, 40, 'other'),
                normalizeEvidenceType(ev.evidenceType),
                quote,
                spanStart,
                spanEnd,
              ],
            );
          }
        }
      }

      const hydrated = await this.hydrateAnalysisDetail(
        client,
        input.analysisId,
        input.userId,
      );
      if (!hydrated) {
        throw new NotFoundException(
          'Không tìm thấy phiên phân tích sau khi lưu kết quả bóc tách.',
        );
      }
      return hydrated;
    });
  }

  // Chuyển phiên từ `matching_failed` sang `matching` để thử lại bước đối chiếu và chấm điểm đã gặp lỗi (FR-JM-30).
  async beginRetryMatching(
    analysisId: string,
    userId: string,
  ): Promise<AnalysisDetailInternal> {
    return this.databaseService.transaction(async (client) => {
      const lockRes = await client.query<{
        status: AnalysisStatus;
      }>(
        `SELECT status
         FROM public.matching_analyses
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [analysisId, userId],
      );

      if (lockRes.rowCount === 0) {
        throw new NotFoundException(
          'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
        );
      }

      const row = lockRes.rows[0];
      if (row.status !== 'matching_failed') {
        throw new ConflictException(
          `Không thể thử lại chấm điểm từ trạng thái '${row.status}'.`,
        );
      }

      // Đồng bộ cặp (confirmed_revision, confirmed_at) nếu thiếu để luôn thỏa CHECK của bảng matching_analyses.
      await client.query(
        `UPDATE public.matching_analyses
         SET status = 'matching',
             confirmed_revision = COALESCE(confirmed_revision, extraction_revision),
             confirmed_at = COALESCE(confirmed_at, NOW())
         WHERE id = $1 AND user_id = $2`,
        [analysisId, userId],
      );

      const hydrated = await this.hydrateAnalysisDetail(
        client,
        analysisId,
        userId,
      );
      if (!hydrated) {
        throw new NotFoundException(
          'Không tìm thấy phiên phân tích sau khi chuyển trạng thái thử lại.',
        );
      }
      return hydrated;
    });
  }

  // Cập nhật trực tiếp trạng thái vòng đời (giữ nguyên `confirmed_revision` và `confirmed_at`).
  async markAnalysisStatus(
    analysisId: string,
    userId: string,
    status: AnalysisStatus,
  ): Promise<void> {
    const res = await this.databaseService.query(
      `UPDATE public.matching_analyses
       SET status = $1
       WHERE id = $2 AND user_id = $3`,
      [status, analysisId, userId],
    );

    if (res.rowCount === 0) {
      throw new NotFoundException(
        'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
      );
    }
  }

  // Tự động chuyển các phiên bị treo ở 'extracting' / 'matching' quá ngưỡng cutoffIso sang trạng thái lỗi để cho phép Thử lại.
  async recoverStaleProcessingAnalyses(
    cutoffIso: string,
    userId?: string,
  ): Promise<number> {
    const res = await this.databaseService.query(
      `UPDATE public.matching_analyses
       SET status = CASE
             WHEN status = 'extracting' THEN 'extraction_failed'
             WHEN status = 'matching' THEN 'matching_failed'
             ELSE status
           END,
           alignment_explanation = COALESCE(
             alignment_explanation,
             'Phiên xử lý bị gián đoạn hoặc quá thời gian chờ trên máy chủ. Bạn có thể bấm Thử lại mà không cần tải lại tệp.'
           ),
           updated_at = now()
       WHERE status IN ('extracting', 'matching')
         AND updated_at < $1::timestamptz
         AND ($2::uuid IS NULL OR user_id = $2::uuid)`,
      [cutoffIso, userId ?? null],
    );
    return res.rowCount ?? 0;
  }

  // Lưu kết quả chấm điểm chính thức vào `matching_results`, cập nhật fulfillment và thay thế `cv_evidences` đã xác minh span.
  async saveConfirmedMatchResult(
    input: SaveConfirmedMatchResultParams,
  ): Promise<void> {
    if (!SHA256_HEX_REGEX.test(input.confirmedInputHash)) {
      throw new BadRequestException(
        'Mã băm confirmedInputHash không hợp lệ.',
      );
    }

    await this.databaseService.transaction(async (client) => {
      const lockRes = await client.query<{ status: AnalysisStatus }>(
        `SELECT status
         FROM public.matching_analyses
         WHERE id = $1 AND user_id = $2
         FOR UPDATE`,
        [input.analysisId, input.userId],
      );

      if (lockRes.rowCount === 0) {
        throw new NotFoundException(
          'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
        );
      }

      if (lockRes.rows[0].status !== 'matching') {
        throw new ConflictException(
          `Chỉ được lưu kết quả chấm điểm khi phiên đang ở trạng thái 'matching' (hiện tại: '${lockRes.rows[0].status}').`,
        );
      }

      // Kiểm tra toàn bộ requirementId và conditionId đều thuộc đúng phiên phân tích này.
      const validReqsRes = await client.query<{ id: string }>(
        `SELECT id FROM public.matching_requirements WHERE analysis_id = $1`,
        [input.analysisId],
      );
      const validReqIds = new Set(validReqsRes.rows.map((r) => r.id));

      const validCondsRes = await client.query<{
        id: string;
        requirement_id: string;
      }>(
        `SELECT c.id, c.requirement_id
         FROM public.requirement_conditions c
         JOIN public.matching_requirements r ON r.id = c.requirement_id
         WHERE r.analysis_id = $1`,
        [input.analysisId],
      );
      const condOwnerMap = new Map<string, string>(
        validCondsRes.rows.map((c) => [c.id, c.requirement_id]),
      );

      for (const reqOutcome of input.requirementOutcomes) {
        if (!validReqIds.has(reqOutcome.requirementId)) {
          throw new BadRequestException(
            `Yêu cầu '${reqOutcome.requirementId}' không thuộc phiên phân tích.`,
          );
        }

        const reqFulfillment = normalizeNullableFulfillment(
          reqOutcome.fulfillment,
        );
        if (reqFulfillment === null) {
          throw new BadRequestException(
            `Mức fulfillment của yêu cầu '${reqOutcome.requirementId}' không hợp lệ.`,
          );
        }

        await client.query(
          `UPDATE public.matching_requirements
           SET fulfillment = $1,
               assessment_explanation = $2
           WHERE id = $3 AND analysis_id = $4`,
          [
            reqFulfillment,
            reqOutcome.assessmentExplanation ?? null,
            reqOutcome.requirementId,
            input.analysisId,
          ],
        );

        for (const condOutcome of reqOutcome.conditionOutcomes) {
          if (condOwnerMap.get(condOutcome.conditionId) !== reqOutcome.requirementId) {
            throw new BadRequestException(
              `Điều kiện '${condOutcome.conditionId}' không thuộc yêu cầu '${reqOutcome.requirementId}'.`,
            );
          }

          await client.query(
            `UPDATE public.requirement_conditions
             SET fulfillment = $1
             WHERE id = $2 AND requirement_id = $3`,
            [
              normalizeNullableFulfillment(condOutcome.fulfillment),
              condOutcome.conditionId,
              reqOutcome.requirementId,
            ],
          );

          await client.query(
            `DELETE FROM public.cv_evidences WHERE condition_id = $1`,
            [condOutcome.conditionId],
          );

          // Chỉ lưu bằng chứng CV có trích dẫn đã xác minh vị trí ký tự spanStart/spanEnd trong văn bản CV gốc.
          for (const ev of condOutcome.evidences) {
            const quote = (ev.cvQuote ?? '').trim();
            const [spanStart, spanEnd] = normalizeSpanPair(
              ev.spanStart,
              ev.spanEnd,
            );
            if (!quote || spanStart === null || spanEnd === null) {
              continue;
            }

            await client.query(
              `INSERT INTO public.cv_evidences (
                 condition_id, cv_section, evidence_type, cv_quote, span_start, span_end
               ) VALUES ($1, $2, $3, $4, $5, $6)`,
              [
                condOutcome.conditionId,
                clampRequiredText(ev.cvSection, 40, 'other'),
                normalizeEvidenceType(ev.evidenceType),
                quote,
                spanStart,
                spanEnd,
              ],
            );
          }
        }
      }

      const clampedRawScore = Math.max(
        0,
        Math.min(100, Number(input.rawScore.toFixed(2))),
      );
      // Công thức 2.0.0 đã bỏ trần 79%, giữ đúng finalScore từ engine chấm điểm (0..100).
      const clampedFinalScore = Math.max(
        0,
        Math.min(100, Number(input.finalScore.toFixed(2))),
      );

      await client.query(
        `INSERT INTO public.matching_results (
           analysis_id, confirmed_input_hash, raw_score, final_score,
           has_required_gap, classification, overall_explanation, scoring_version, scored_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
         ON CONFLICT (analysis_id) DO UPDATE SET
           confirmed_input_hash = EXCLUDED.confirmed_input_hash,
           raw_score = EXCLUDED.raw_score,
           final_score = EXCLUDED.final_score,
           has_required_gap = EXCLUDED.has_required_gap,
           classification = EXCLUDED.classification,
           overall_explanation = EXCLUDED.overall_explanation,
           scoring_version = EXCLUDED.scoring_version,
           scored_at = NOW()`,
        [
          input.analysisId,
          input.confirmedInputHash.toLowerCase(),
          clampedRawScore,
          clampedFinalScore,
          Boolean(input.hasRequiredGap),
          input.classification,
          input.overallExplanation,
          clampRequiredText(input.scoringVersion, 32, '1.0.0'),
        ],
      );

      await client.query(
        `UPDATE public.matching_analyses
         SET status = 'matched'
         WHERE id = $1 AND user_id = $2`,
        [input.analysisId, input.userId],
      );
    });
  }

  // Liệt kê lịch sử các phiên phân tích thuộc `userId` có phân trang (`created_at DESC`).
  async listAnalysesByUser(
    userId: string,
    limit: number,
    offset: number,
  ): Promise<{
    items: AnalysisSummaryDto[];
    total: number;
    limit: number;
    offset: number;
  }> {
    const safeLimit = Math.max(1, Math.min(Math.floor(limit), 50));
    const safeOffset = Math.max(0, Math.floor(offset));

    // Chạy song song truy vấn đếm tổng và truy vấn trang hiện tại để cắt một nửa thời gian round-trip DB.
    const [countRes, listRes] = await Promise.all([
      this.databaseService.query<{ total: string }>(
        `SELECT COUNT(*)::text AS total
         FROM public.matching_analyses
         WHERE user_id = $1`,
        [userId],
      ),
      this.databaseService.query<{
        id: string;
        status: AnalysisStatus;
        alignment_status: AlignmentStatus;
        cv_title: string;
        jd_title: string | null;
        jd_company: string | null;
        final_score: string | number | null;
        classification: ClassificationLevel | null;
        created_at: Date | string;
        updated_at: Date | string;
      }>(
        `SELECT a.id, a.status, a.alignment_status,
                cs.title AS cv_title,
                jd.title AS jd_title,
                jd.company AS jd_company,
                mr.final_score,
                mr.classification,
                a.created_at,
                a.updated_at
         FROM public.matching_analyses a
         JOIN public.cv_snapshots cs ON cs.id = a.cv_snapshot_id
         JOIN public.job_descriptions jd ON jd.id = a.jd_id
         LEFT JOIN public.matching_results mr ON mr.analysis_id = a.id
         WHERE a.user_id = $1
         ORDER BY a.created_at DESC
         LIMIT $2 OFFSET $3`,
        [userId, safeLimit, safeOffset],
      ),
    ]);
    const total = Number(countRes.rows[0]?.total ?? 0);

    const items: AnalysisSummaryDto[] = listRes.rows.map((row) => ({
      id: row.id,
      status: row.status,
      alignmentStatus: row.alignment_status,
      cvTitle: row.cv_title,
      jdTitle: row.jd_title,
      jdCompany: row.jd_company,
      finalScore: coerceNullableNumber(row.final_score),
      classification: row.classification ?? null,
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    }));

    return {
      items,
      total,
      limit: safeLimit,
      offset: safeOffset,
    };
  }

  // Đọc chi tiết đầy đủ một phiên phân tích thuộc `userId` (trả null nếu không tồn tại hoặc khác tài khoản).
  async getAnalysisDetailByUser(
    analysisId: string,
    userId: string,
  ): Promise<AnalysisDetailInternal | null> {
    return this.hydrateAnalysisDetail(null, analysisId, userId);
  }

  // Kiểm tra sự tồn tại của bảng Cụm 1 (`user_profiles`, `user_achievements`) qua `to_regclass` trước khi truy vấn bằng chứng hồ sơ.
  async findProfileEvidenceSummary(
    userId: string,
  ): Promise<ProfileEvidenceSummary> {
    const regRes = await this.databaseService.query<{
      profiles_tbl: string | null;
      achievements_tbl: string | null;
    }>(
      `SELECT to_regclass('public.user_profiles')::text AS profiles_tbl,
              to_regclass('public.user_achievements')::text AS achievements_tbl`,
    );

    const hasProfilesTable = Boolean(regRes.rows[0]?.profiles_tbl);
    const hasAchievementsTable = Boolean(regRes.rows[0]?.achievements_tbl);

    if (!hasProfilesTable && !hasAchievementsTable) {
      return { source: 'none', note: null };
    }

    let hasProfileData = false;
    let hasAchievementData = false;
    const notes: string[] = [];

    if (hasProfilesTable) {
      try {
        const profileRes = await this.databaseService.query<QueryResultRow>(
          `SELECT * FROM public.user_profiles WHERE user_id = $1 LIMIT 1`,
          [userId],
        );
        if ((profileRes.rowCount ?? 0) > 0) {
          hasProfileData = true;
          notes.push('Có dữ liệu hồ sơ năng lực trong user_profiles.');
        }
      } catch {
        // Bỏ qua an toàn nếu bảng Cụm 1 dùng cấu trúc cột khác biệt ở môi trường chuyển tiếp.
      }
    }

    if (hasAchievementsTable) {
      try {
        const achRes = await this.databaseService.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM public.user_achievements WHERE user_id = $1`,
          [userId],
        );
        const count = Number(achRes.rows[0]?.cnt ?? 0);
        if (count > 0) {
          hasAchievementData = true;
          notes.push(`Có ${count} bản ghi thành tích trong user_achievements.`);
        }
      } catch {
        // Bỏ qua an toàn nếu bảng Cụm 1 dùng cấu trúc cột khác biệt ở môi trường chuyển tiếp.
      }
    }

    let source: ProfileEvidenceSource = 'none';
    if (hasProfileData && hasAchievementData) {
      source = 'both';
    } else if (hasProfileData) {
      source = 'user_profile';
    } else if (hasAchievementData) {
      source = 'user_achievement';
    }

    return {
      source,
      note: notes.length > 0 ? notes.join(' ') : null,
    };
  }

  /**
   * Lưu hoặc cập nhật danh sách gợi ý Skill Gap kèm các liên kết tài liệu tham khảo (UC-JM-03).
   * Tuyệt đối KHÔNG sửa đổi `matching_results` hay `matching_analyses.status` để bảo toàn tính tách lỗi `FR-JM-30`.
   */
  async upsertSkillGapRecommendationsWithLinks(
    analysisId: string,
    userId: string,
    items: UpsertSkillGapRecommendationInput[],
  ): Promise<SkillGapRecommendationDto[]> {
    return this.databaseService.transaction(async (client) => {
      const ownerRes = await client.query<{ id: string }>(
        `SELECT id FROM public.matching_analyses WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [analysisId, userId],
      );
      if (ownerRes.rowCount === 0) {
        throw new NotFoundException(
          'Không tìm thấy phiên phân tích thuộc tài khoản hiện tại.',
        );
      }

      const validReqsRes = await client.query<{ id: string }>(
        `SELECT id FROM public.matching_requirements WHERE analysis_id = $1`,
        [analysisId],
      );
      const validReqIds = new Set(validReqsRes.rows.map((r) => r.id));

      for (const item of items) {
        if (!validReqIds.has(item.requirementItemId)) {
          throw new BadRequestException(
            `Yêu cầu '${item.requirementItemId}' không thuộc phiên phân tích này.`,
          );
        }

        const recRes = await client.query<{ id: string }>(
          `INSERT INTO public.skill_gap_recommendations (
             requirement_item_id, capability_status, profile_evidence_source,
             profile_evidence_note, user_confirmed_context,
             cv_presentation_advice, learning_plan_advice,
             generation_status, error_message
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (requirement_item_id) DO UPDATE SET
             capability_status = EXCLUDED.capability_status,
             profile_evidence_source = EXCLUDED.profile_evidence_source,
             profile_evidence_note = EXCLUDED.profile_evidence_note,
             user_confirmed_context = EXCLUDED.user_confirmed_context,
             cv_presentation_advice = EXCLUDED.cv_presentation_advice,
             learning_plan_advice = EXCLUDED.learning_plan_advice,
             generation_status = EXCLUDED.generation_status,
             error_message = EXCLUDED.error_message
           RETURNING id`,
          [
            item.requirementItemId,
            item.capabilityStatus,
            item.profileEvidenceSource,
            item.profileEvidenceNote ?? null,
            item.userConfirmedContext ?? null,
            item.cvPresentationAdvice ?? null,
            item.learningPlanAdvice ?? null,
            item.generationStatus,
            item.errorMessage ?? null,
          ],
        );
        const recommendationId = recRes.rows[0].id;

        await client.query(
          `DELETE FROM public.recommended_links WHERE recommendation_id = $1`,
          [recommendationId],
        );

        for (const link of item.links) {
          const url = (link.url ?? '').trim();
          if (!VALID_HTTP_URL_REGEX.test(url)) {
            continue;
          }

          await client.query(
            `INSERT INTO public.recommended_links (
               recommendation_id, title, provider_name, url, relevance_note, display_order
             ) VALUES ($1, $2, $3, $4, $5, $6)`,
            [
              recommendationId,
              clampRequiredText(link.title, 300, 'Tài liệu tham khảo'),
              clampRequiredText(link.providerName, 150, 'Tài liệu chính thống'),
              url,
              link.relevanceNote ?? null,
              Math.floor(link.displayOrder),
            ],
          );
        }
      }

      return this.loadRecommendationsForAnalysis(client, analysisId);
    });
  }

  // Nạp toàn bộ danh sách `skill_gap_recommendations` kèm `recommended_links` theo đúng thứ tự yêu cầu.
  private async loadRecommendationsForAnalysis(
    client: PoolClient | null,
    analysisId: string,
  ): Promise<SkillGapRecommendationDto[]> {
    const exec = <T extends QueryResultRow>(sql: string, params: unknown[]) =>
      client
        ? client.query<T>(sql, params)
        : this.databaseService.query<T>(sql, params);

    const recRes = await exec<RecommendationRow>(
      `SELECT s.id, s.requirement_item_id, s.capability_status,
              s.profile_evidence_source, s.profile_evidence_note,
              s.user_confirmed_context, s.cv_presentation_advice,
              s.learning_plan_advice, s.generation_status, s.error_message
       FROM public.skill_gap_recommendations s
       JOIN public.matching_requirements r ON r.id = s.requirement_item_id
       WHERE r.analysis_id = $1
       ORDER BY r.sort_order ASC, s.created_at ASC`,
      [analysisId],
    );

    if (recRes.rows.length === 0) {
      return [];
    }

    const recIds = recRes.rows.map((r) => r.id);
    const linkRes = await exec<RecommendedLinkRow>(
      `SELECT id, recommendation_id, title, provider_name, url, relevance_note, display_order
       FROM public.recommended_links
       WHERE recommendation_id = ANY($1::uuid[])
       ORDER BY display_order ASC, id ASC`,
      [recIds],
    );

    const linksByRecId = new Map<string, RecommendedLinkDto[]>();
    for (const linkRow of linkRes.rows) {
      const bucket = linksByRecId.get(linkRow.recommendation_id) ?? [];
      bucket.push({
        id: linkRow.id,
        title: linkRow.title,
        providerName: linkRow.provider_name,
        url: linkRow.url,
        relevanceNote: linkRow.relevance_note,
        displayOrder: Number(linkRow.display_order),
      });
      linksByRecId.set(linkRow.recommendation_id, bucket);
    }

    return recRes.rows.map((row) => ({
      id: row.id,
      requirementItemId: row.requirement_item_id,
      capabilityStatus: row.capability_status,
      profileEvidenceSource: row.profile_evidence_source,
      profileEvidenceNote: row.profile_evidence_note,
      userConfirmedContext: row.user_confirmed_context,
      cvPresentationAdvice: row.cv_presentation_advice,
      learningPlanAdvice: row.learning_plan_advice,
      generationStatus: row.generation_status,
      errorMessage: row.error_message,
      links: linksByRecId.get(row.id) ?? [],
    }));
  }

  // Đọc và lắp ghép trọn cây `AnalysisDetailInternal` từ 11 bảng, dùng chung cho Pool (song song) và Transaction Client.
  private async hydrateAnalysisDetail(
    client: PoolClient | null,
    analysisId: string,
    userId: string,
  ): Promise<AnalysisDetailInternal | null> {
    const headerSql = `SELECT a.id, a.user_id, a.alignment_status, a.alignment_explanation,
              a.status, a.extraction_revision, a.confirmed_revision, a.confirmed_at,
              a.kb_version, a.created_at, a.updated_at,
              cs.id AS cv_snapshot_id, cs.source_type AS cv_source_type,
              cs.uploaded_cv_id AS cv_uploaded_cv_id,
              cs.title AS cv_title, cs.specialization AS cv_specialization,
              cs.content AS cv_content, cs.created_at AS cv_created_at,
              jd.id AS jd_id, jd.source_type AS jd_source_type,
              jd.title AS jd_title, jd.company AS jd_company,
              jd.specialization AS jd_specialization, jd.raw_text AS jd_raw_text,
              jd.created_at AS jd_created_at,
              mr.raw_score AS mr_raw_score, mr.final_score AS mr_final_score,
              mr.has_required_gap AS mr_has_required_gap,
              mr.classification AS mr_classification,
              mr.overall_explanation AS mr_overall_explanation,
              mr.scoring_version AS mr_scoring_version,
              mr.scored_at AS mr_scored_at
       FROM public.matching_analyses a
       JOIN public.cv_snapshots cs ON cs.id = a.cv_snapshot_id
       JOIN public.job_descriptions jd ON jd.id = a.jd_id
       LEFT JOIN public.matching_results mr ON mr.analysis_id = a.id
       WHERE a.id = $1 AND a.user_id = $2`;

    // Khi đọc ngoài transaction (client === null), bắn song song toàn bộ 6 truy vấn qua Pool
    // để gom 6-7 vòng mạng thành đúng 1 round-trip duy nhất tới PostgreSQL / Supabase Cloud.
    if (!client) {
      const includeReqDesc = await this.hasRequirementDescriptionColumn();
      const reqDescSelect = includeReqDesc
        ? 'r.requirement_description,'
        : 'NULL::text AS requirement_description,';
      const [headerRes, reqRes, condRes, evRes, recRes, linkRes] =
        await Promise.all([
          this.databaseService.query<AnalysisHeaderRow>(headerSql, [
            analysisId,
            userId,
          ]),
          this.databaseService.query<RequirementRow>(
            `SELECT r.id, r.category, r.display_label, ${reqDescSelect} r.logic_operator, r.importance,
                    r.jd_section, r.jd_quote, r.jd_span_start, r.jd_span_end,
                    r.user_edited, r.fulfillment, r.assessment_explanation, r.sort_order
             FROM public.matching_requirements r
             JOIN public.matching_analyses a ON a.id = r.analysis_id
             WHERE a.id = $1 AND a.user_id = $2
             ORDER BY r.sort_order ASC, r.id ASC`,
            [analysisId, userId],
          ),
          this.databaseService.query<ConditionRow>(
            `SELECT c.id, c.requirement_id, c.feature_key, c.canonical_code, c.condition_label,
                    c.target_value_text, c.fulfillment, c.sort_order
             FROM public.requirement_conditions c
             JOIN public.matching_requirements r ON r.id = c.requirement_id
             JOIN public.matching_analyses a ON a.id = r.analysis_id
             WHERE a.id = $1 AND a.user_id = $2
             ORDER BY c.sort_order ASC, c.id ASC`,
            [analysisId, userId],
          ),
          this.databaseService.query<EvidenceRow>(
            `SELECT e.id, e.condition_id, e.cv_section, e.evidence_type, e.cv_quote, e.span_start, e.span_end
             FROM public.cv_evidences e
             JOIN public.requirement_conditions c ON c.id = e.condition_id
             JOIN public.matching_requirements r ON r.id = c.requirement_id
             JOIN public.matching_analyses a ON a.id = r.analysis_id
             WHERE a.id = $1 AND a.user_id = $2
             ORDER BY e.span_start ASC NULLS LAST, e.id ASC`,
            [analysisId, userId],
          ),
          this.databaseService.query<RecommendationRow>(
            `SELECT s.id, s.requirement_item_id, s.capability_status,
                    s.profile_evidence_source, s.profile_evidence_note,
                    s.user_confirmed_context, s.cv_presentation_advice,
                    s.learning_plan_advice, s.generation_status, s.error_message
             FROM public.skill_gap_recommendations s
             JOIN public.matching_requirements r ON r.id = s.requirement_item_id
             JOIN public.matching_analyses a ON a.id = r.analysis_id
             WHERE a.id = $1 AND a.user_id = $2
             ORDER BY r.sort_order ASC, s.created_at ASC`,
            [analysisId, userId],
          ),
          this.databaseService.query<RecommendedLinkRow>(
            `SELECT l.id, l.recommendation_id, l.title, l.provider_name, l.url, l.relevance_note, l.display_order
             FROM public.recommended_links l
             JOIN public.skill_gap_recommendations s ON s.id = l.recommendation_id
             JOIN public.matching_requirements r ON r.id = s.requirement_item_id
             JOIN public.matching_analyses a ON a.id = r.analysis_id
             WHERE a.id = $1 AND a.user_id = $2
             ORDER BY l.display_order ASC, l.id ASC`,
            [analysisId, userId],
          ),
        ]);

      if (headerRes.rows.length === 0) {
        return null;
      }

      const evidencesByCondId = new Map<string, CvEvidenceDto[]>();
      for (const evRow of evRes.rows) {
        const bucket = evidencesByCondId.get(evRow.condition_id) ?? [];
        bucket.push({
          id: evRow.id,
          cvSection: evRow.cv_section,
          evidenceType: evRow.evidence_type,
          cvQuote: evRow.cv_quote,
          spanStart: evRow.span_start,
          spanEnd: evRow.span_end,
        });
        evidencesByCondId.set(evRow.condition_id, bucket);
      }

      const conditionsByReqId = new Map<string, RequirementConditionDto[]>();
      for (const condRow of condRes.rows) {
        const bucket = conditionsByReqId.get(condRow.requirement_id) ?? [];
        bucket.push({
          id: condRow.id,
          featureKey: condRow.feature_key,
          canonicalCode: condRow.canonical_code,
          conditionLabel: condRow.condition_label,
          targetValueText: condRow.target_value_text,
          fulfillment: normalizeNullableFulfillment(condRow.fulfillment),
          sortOrder: Number(condRow.sort_order),
          evidences: evidencesByCondId.get(condRow.id) ?? [],
        });
        conditionsByReqId.set(condRow.requirement_id, bucket);
      }

      const linksByRecId = new Map<string, RecommendedLinkDto[]>();
      for (const linkRow of linkRes.rows) {
        const bucket = linksByRecId.get(linkRow.recommendation_id) ?? [];
        bucket.push({
          id: linkRow.id,
          title: linkRow.title,
          providerName: linkRow.provider_name,
          url: linkRow.url,
          relevanceNote: linkRow.relevance_note,
          displayOrder: Number(linkRow.display_order),
        });
        linksByRecId.set(linkRow.recommendation_id, bucket);
      }

      const recommendations: SkillGapRecommendationDto[] = recRes.rows.map(
        (row) => ({
          id: row.id,
          requirementItemId: row.requirement_item_id,
          capabilityStatus: row.capability_status,
          profileEvidenceSource: row.profile_evidence_source,
          profileEvidenceNote: row.profile_evidence_note,
          userConfirmedContext: row.user_confirmed_context,
          cvPresentationAdvice: row.cv_presentation_advice,
          learningPlanAdvice: row.learning_plan_advice,
          generationStatus: row.generation_status,
          errorMessage: row.error_message,
          links: linksByRecId.get(row.id) ?? [],
        }),
      );

      const requirements: MatchingRequirementDto[] = reqRes.rows.map(
        (reqRow) => ({
          id: reqRow.id,
          category: reqRow.category,
          displayLabel: reqRow.display_label,
          requirementDescription: reqRow.requirement_description ?? null,
          logicOperator: reqRow.logic_operator,
          importance: reqRow.importance,
          jdSection: reqRow.jd_section,
          jdQuote: reqRow.jd_quote,
          jdSpanStart: reqRow.jd_span_start,
          jdSpanEnd: reqRow.jd_span_end,
          userEdited: Boolean(reqRow.user_edited),
          fulfillment: normalizeNullableFulfillment(reqRow.fulfillment),
          assessmentExplanation: reqRow.assessment_explanation,
          sortOrder: Number(reqRow.sort_order),
          conditions: conditionsByReqId.get(reqRow.id) ?? [],
        }),
      );

      return this.buildAnalysisDetailInternal(
        headerRes.rows[0],
        requirements,
        recommendations,
      );
    }

    // Khi inside transaction (`client !== null`), giữ truy vấn tuần tự trên cùng `PoolClient`
    // để bảo toàn tính nhất quán giao dịch (PostgreSQL không cho chạy song song 2 query trên 1 kết nối).
    const headerRes = await client.query<AnalysisHeaderRow>(headerSql, [
      analysisId,
      userId,
    ]);

    if (headerRes.rows.length === 0) {
      return null;
    }
    const header = headerRes.rows[0];

    // Chọn động cột `requirement_description` hoặc `NULL::text` để cùng một câu SELECT chạy được cả trước và sau migration 004.
    const includeReqDescTx = await this.hasRequirementDescriptionColumn(client);
    const reqDescSelectTx = includeReqDescTx
      ? 'requirement_description,'
      : 'NULL::text AS requirement_description,';

    const reqRes = await client.query<RequirementRow>(
      `SELECT id, category, display_label, ${reqDescSelectTx} logic_operator, importance,
              jd_section, jd_quote, jd_span_start, jd_span_end,
              user_edited, fulfillment, assessment_explanation, sort_order
       FROM public.matching_requirements
       WHERE analysis_id = $1
       ORDER BY sort_order ASC, id ASC`,
      [analysisId],
    );

    const reqIds = reqRes.rows.map((r) => r.id);
    const conditionsByReqId = new Map<string, RequirementConditionDto[]>();

    if (reqIds.length > 0) {
      const condRes = await client.query<ConditionRow>(
        `SELECT id, requirement_id, feature_key, canonical_code, condition_label,
                target_value_text, fulfillment, sort_order
         FROM public.requirement_conditions
         WHERE requirement_id = ANY($1::uuid[])
         ORDER BY sort_order ASC, id ASC`,
        [reqIds],
      );

      const condIds = condRes.rows.map((c) => c.id);
      const evidencesByCondId = new Map<string, CvEvidenceDto[]>();

      if (condIds.length > 0) {
        const evRes = await client.query<EvidenceRow>(
          `SELECT id, condition_id, cv_section, evidence_type, cv_quote, span_start, span_end
           FROM public.cv_evidences
           WHERE condition_id = ANY($1::uuid[])
           ORDER BY span_start ASC NULLS LAST, id ASC`,
          [condIds],
        );

        for (const evRow of evRes.rows) {
          const bucket = evidencesByCondId.get(evRow.condition_id) ?? [];
          bucket.push({
            id: evRow.id,
            cvSection: evRow.cv_section,
            evidenceType: evRow.evidence_type,
            cvQuote: evRow.cv_quote,
            spanStart: evRow.span_start,
            spanEnd: evRow.span_end,
          });
          evidencesByCondId.set(evRow.condition_id, bucket);
        }
      }

      for (const condRow of condRes.rows) {
        const bucket = conditionsByReqId.get(condRow.requirement_id) ?? [];
        bucket.push({
          id: condRow.id,
          featureKey: condRow.feature_key,
          canonicalCode: condRow.canonical_code,
          conditionLabel: condRow.condition_label,
          targetValueText: condRow.target_value_text,
          fulfillment: normalizeNullableFulfillment(condRow.fulfillment),
          sortOrder: Number(condRow.sort_order),
          evidences: evidencesByCondId.get(condRow.id) ?? [],
        });
        conditionsByReqId.set(condRow.requirement_id, bucket);
      }
    }

    const requirements: MatchingRequirementDto[] = reqRes.rows.map((reqRow) => ({
      id: reqRow.id,
      category: reqRow.category,
      displayLabel: reqRow.display_label,
      requirementDescription: reqRow.requirement_description ?? null,
      logicOperator: reqRow.logic_operator,
      importance: reqRow.importance,
      jdSection: reqRow.jd_section,
      jdQuote: reqRow.jd_quote,
      jdSpanStart: reqRow.jd_span_start,
      jdSpanEnd: reqRow.jd_span_end,
      userEdited: Boolean(reqRow.user_edited),
      fulfillment: normalizeNullableFulfillment(reqRow.fulfillment),
      assessmentExplanation: reqRow.assessment_explanation,
      sortOrder: Number(reqRow.sort_order),
      conditions: conditionsByReqId.get(reqRow.id) ?? [],
    }));

    const recommendations = await this.loadRecommendationsForAnalysis(
      client,
      analysisId,
    );

    return this.buildAnalysisDetailInternal(
      header,
      requirements,
      recommendations,
    );
  }

  // Lắp ghép `AnalysisDetailInternal` từ bản ghi header và danh sách yêu cầu / gợi ý đã chuẩn bị.
  private buildAnalysisDetailInternal(
    header: AnalysisHeaderRow,
    requirements: MatchingRequirementDto[],
    recommendations: SkillGapRecommendationDto[],
  ): AnalysisDetailInternal {
    const hasResult =
      header.mr_raw_score !== null &&
      header.mr_final_score !== null &&
      header.mr_classification !== null &&
      header.mr_scored_at !== null;

    const result: MatchingResultDto | null = hasResult
      ? {
          rawScore: Number(header.mr_raw_score),
          finalScore: Number(header.mr_final_score),
          hasRequiredGap: Boolean(header.mr_has_required_gap),
          classification: header.mr_classification!,
          overallExplanation: header.mr_overall_explanation ?? '',
          scoringVersion: header.mr_scoring_version ?? '1.0.0',
          scoredAt: toIsoString(header.mr_scored_at!),
        }
      : null;

    const rawCvText =
      header.cv_content && typeof header.cv_content.rawText === 'string'
        ? header.cv_content.rawText
        : '';
    const cvProfile =
      header.cv_content &&
      header.cv_content.profile &&
      typeof header.cv_content.profile === 'object'
        ? (header.cv_content.profile as CvProfile)
        : null;

    const detail: AnalysisDetailDto = {
      id: header.id,
      status: header.status,
      alignmentStatus: header.alignment_status,
      alignmentExplanation: header.alignment_explanation,
      extractionRevision: Number(header.extraction_revision),
      confirmedRevision:
        header.confirmed_revision !== null
          ? Number(header.confirmed_revision)
          : null,
      confirmedAt: header.confirmed_at
        ? toIsoString(header.confirmed_at)
        : null,
      kbVersion: header.kb_version,
      cvSnapshot: {
        id: header.cv_snapshot_id,
        sourceType: header.cv_source_type,
        uploadedCvId: header.cv_uploaded_cv_id,
        title: header.cv_title,
        specialization: header.cv_specialization,
        rawText: rawCvText,
        createdAt: toIsoString(header.cv_created_at),
      },
      jobDescription: {
        id: header.jd_id,
        sourceType: header.jd_source_type,
        title: header.jd_title,
        company: header.jd_company,
        specialization: header.jd_specialization,
        rawText: header.jd_raw_text,
        createdAt: toIsoString(header.jd_created_at),
      },
      result,
      requirements,
      recommendations,
      createdAt: toIsoString(header.created_at),
      updatedAt: toIsoString(header.updated_at),
    };

    return {
      userId: header.user_id,
      rawCvText,
      cvProfile,
      confirmedRevision: detail.confirmedRevision,
      detail,
    };
  }
}
