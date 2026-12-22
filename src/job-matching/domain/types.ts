/**
 * Tập hợp toàn bộ kiểu dữ liệu (types & interfaces) dùng chung cho phân hệ Job Matching & Skill Gap.
 *
 * Mọi giá trị union ở đây được đối chiếu trực tiếp với:
 * - Yêu cầu PA02 (BR-JM-01..06, FR-JM-01..30, UC-JM-01..04)
 * - Ràng buộc CHECK của 11 bảng trong backend/database/migrations/002_job_matching_skill_gap.sql
 * - Hợp đồng HTTP trong backend/contracts/job-matching.openapi.yaml
 */

// ============================================================================
// 1. CÁC KIỂU ENUM NGHIỆP VỤ & RÀNG BUỘC CƠ SỞ DỮ LIỆU (PA02 / PA03)
// ============================================================================

// Vai trò chấm điểm của từng nhóm đặc trưng trong Knowledge Base.
export type ScoringRole =
  | 'job_context_only'
  | 'requirement'
  | 'source_record_only'
  | 'unknown';

// Mức độ quan trọng của một yêu cầu JD (giữ nhãn phân loại Bắt buộc/Ưu tiên; công thức 2.0.0 chấm đồng trọng số 1:1).
export type ImportanceLevel = 'required' | 'preferred' | 'unspecified';

// Công thức mới (2.0.0) chỉ sinh 2 mức nhị phân {0, 1} (Chưa đạt / Đạt);
// vẫn giữ `0.25 | 0.5` ở mức kiểu dữ liệu để đọc lại an toàn các phiên 1.0.0 cũ đã lưu trong DB.
export type FulfillmentLevel = 0 | 0.25 | 0.5 | 1;

// Mức phân loại độ phù hợp theo BR-JM-06 (được tính trước khi làm tròn điểm).
export type ClassificationLevel = 'red' | 'yellow' | 'green';

// Mức tương thích hướng chuyên môn giữa CV và JD theo BR-JM-01.
export type AlignmentStatus = 'unknown' | 'same' | 'overlap' | 'different';

// Vòng đời trạng thái của phiên phân tích trong bảng public.matching_analyses.
export type AnalysisStatus =
  | 'extracting'
  | 'awaiting_confirmation'
  | 'incompatible_domain'
  | 'matching'
  | 'matched'
  | 'extraction_failed'
  | 'matching_failed';

// 8 danh mục yêu cầu chuẩn của cột public.matching_requirements.category.
export type RequirementCategory =
  | 'technical_skill'
  | 'soft_skill'
  | 'experience'
  | 'project'
  | 'education'
  | 'foreign_language'
  | 'evidence_link'
  | 'other';

// Toán tử logic ở tầng bóc tách LLM (giữ đầy đủ EXAMPLE và EQUIVALENCE_UNRESOLVED để hậu kiểm).
export type GroupOperator = 'AND' | 'OR' | 'EXAMPLE' | 'EQUIVALENCE_UNRESOLVED';

// Toán tử logic lưu trong cột public.matching_requirements.logic_operator (EXAMPLE ánh xạ sang OR).
export type DbLogicOperator = 'SINGLE' | 'AND' | 'OR';

// Trạng thái nhận diện của một fact sau bước bóc tách JD.
export type FactState = 'extracted' | 'unresolved' | 'ambiguous';

// Phân vùng trong CV nơi tìm thấy bằng chứng trích dẫn.
export type CvSection =
  | 'projects_experience'
  | 'education'
  | 'certifications'
  | 'activities'
  | 'skills'
  | 'header'
  | 'other';

// Loại bằng chứng lưu trong cột public.cv_evidences.evidence_type (FR-JM-13 / BR-JM-04).
export type EvidenceType =
  | 'keyword_only'
  | 'practical_contribution'
  | 'formal_credential';

// Trạng thái năng lực thực tế của người dùng ở phân hệ Skill Gap (UC-JM-03).
export type CapabilityStatus =
  | 'cv_presentation_gap'
  | 'skill_deficit'
  | 'undetermined';

// Nguồn đối chiếu hồ sơ cá nhân trong bảng public.skill_gap_recommendations.
export type ProfileEvidenceSource =
  | 'none'
  | 'user_profile'
  | 'user_achievement'
  | 'both';

// Trạng thái sinh gợi ý Skill Gap (tách riêng với kết quả matching theo FR-JM-30).
export type GenerationStatus = 'pending' | 'completed' | 'failed';

// ============================================================================
// 2. KIỂU DỮ LIỆU CHO KNOWLEDGE BASE (src/job-matching/data/kb/)
// ============================================================================

// Mô tả một nhóm trong tệp kb-manifest.json.
export interface KbManifestGroupMeta {
  group_id: string;
  group_number: number;
  group_key: string;
  title_vi: string;
  feature_count: number;
  scoring_role: ScoringRole;
  file: string;
}

// Cấu trúc tệp kb-manifest.json đã tinh gọn.
export interface KbManifest {
  kb_version: string;
  schema_version: string;
  date: string;
  total_groups: number;
  total_features: number;
  compact_prompt_file: string;
  groups: KbManifestGroupMeta[];
}

// Dữ liệu thô của một mục taxonomy khi đọc từ các file JSON nhóm.
export interface RawKbTaxonomyItem {
  canonical_id: string;
  category?: string;
  label_vi?: string;
  label_en?: string;
  aliases?: string[];
  related_ids?: string[];
  overlap_with?: string[];
}

// Dữ liệu thô của một feature trong file JSON nhóm.
export interface RawKbFeature {
  key: string;
  label_vi?: string;
  label_en?: string;
  value_type?: string;
  allowed_values?: string[] | null;
  value_fields?: Record<string, string> | null;
  definition_vi?: string;
  taxonomy?: RawKbTaxonomyItem[];
}

// Cấu trúc một file JSON nhóm (ví dụ groups/01-job-context.json).
export interface RawKbGroupFile {
  group_number: number;
  group_key: string;
  title_vi: string;
  title_en: string;
  purpose_vi?: string;
  scoring_role?: ScoringRole;
  features: RawKbFeature[];
}

// Bản ghi chuẩn hóa của một mục taxonomy sau khi nạp vào chỉ mục bộ nhớ.
export interface TaxonomyEntry {
  readonly canonicalId: string;
  readonly featureKey: string;
  readonly groupKey: string;
  readonly category: string;
  readonly labelVi: string;
  readonly labelEn: string;
  readonly aliases: readonly string[];
  readonly relatedIds: readonly string[];
  readonly overlapWith: readonly string[];
}

// Bản ghi chuẩn hóa của một feature sau khi nạp vào chỉ mục bộ nhớ.
export interface FeatureDefinition {
  readonly key: string;
  readonly groupKey: string;
  readonly scoringRole: ScoringRole;
  readonly labelVi: string;
  readonly labelEn: string;
  readonly valueType: string;
  readonly allowedValues: readonly string[] | null;
  readonly valueFields: Record<string, string> | null;
  readonly definitionVi: string;
  readonly taxonomy: readonly TaxonomyEntry[];
}

// ============================================================================
// 3. KIỂU DỮ LIỆU BÓC TÁCH JD, HỒ SƠ CV & HẬU KIỂM
// ============================================================================

// Dấu vết trích dẫn nguyên văn trong JD hoặc metadata gốc (kèm vị trí ký tự start/end).
export interface QuoteSource {
  field: string;
  section: string;
  quote: string;
  start: number;
  end: number;
}

// Một đơn vị sự kiện/yêu cầu nguyên tử sau khi hậu kiểm từ JSON của LLM.
export interface ExtractedFact {
  id: string;
  featureKey: string;
  scoringRole: ScoringRole;
  value: unknown;
  canonicalId: string | null;
  operator: string;
  importance: ImportanceLevel;
  state: FactState;
  parentGroupId: string | null;
  // Tiêu đề ngắn (<= ~45 ký tự) và mô tả tiếng Việt do LLM sinh/dịch kèm lúc bóc tách JD.
  titleVi?: string | null;
  descVi?: string | null;
  qualifiers: Record<string, unknown> | null;
  source: QuoteSource;
}

// Nhóm gom nhiều fact theo quan hệ AND / OR / EXAMPLE / EQUIVALENCE_UNRESOLVED.
export interface ExtractedGroup {
  id: string;
  parentGroupId: string | null;
  operator: GroupOperator | string;
  memberIds: string[];
  notes?: string;
}

// Mô tả một phân mục tìm thấy trong JD.
export interface JdSectionInfo {
  id: string;
  kind: string;
  heading: string;
}

// Bản ghi một mục bị hậu kiểm loại bỏ vì vi phạm nguyên tắc chống bịa (hallucination).
export interface RejectedHallucination {
  factId: string;
  reason: string;
  detail?: string;
  rawFact: unknown;
}

// Kết quả toàn diện sau khi hậu kiểm phản hồi bóc tách JD từ LLM.
export interface JdExtractionResult {
  status: 'ok' | 'extraction_failed';
  errorCode?: string;
  errorMessage?: string;
  metadata: Record<string, unknown>;
  sections: JdSectionInfo[];
  facts: ExtractedFact[];
  groups: ExtractedGroup[];
  rejectedHallucinations: RejectedHallucination[];
  warnings: string[];
}

// Một mục thông tin bóc tách từ CV kèm đoạn trích nguồn và vị trí ký tự (nếu có).
export interface CvQuotedItem {
  canonicalId: string | null;
  labelVi: string;
  labelEn?: string;
  quote: string;
  section?: CvSection;
  spanStart: number | null;
  spanEnd: number | null;
}

// Thông tin GPA đọc từ mục Học vấn của CV (không tự quy đổi thang điểm).
export interface CvGpaInfo {
  score: number;
  scale: number;
  quote: string;
  spanStart: number | null;
  spanEnd: number | null;
}

// Chứng chỉ ngoại ngữ bóc tách từ CV.
export interface CvLanguageCert {
  canonicalId: string | null;
  name: string;
  score: number | null;
  level: string | null;
  quote: string;
  spanStart: number | null;
  spanEnd: number | null;
}

// Kỹ năng kỹ thuật bóc tách từ CV, phân tách rạch ròi bằng chứng thực hành vs chỉ liệt kê (FR-JM-13).
export interface CvSkillEntry {
  canonicalId: string | null;
  featureKey: string;
  labelVi: string;
  labelEn: string;
  evidenceType: EvidenceType;
  quotes: Array<{
    quote: string;
    section: CvSection;
    spanStart: number | null;
    spanEnd: number | null;
  }>;
}

// Hồ sơ CV có cấu trúc dùng làm bản chụp lưu vào cv_snapshots.content.
export interface CvProfile {
  specializations: CvQuotedItem[];
  gpa: CvGpaInfo | null;
  institutions: CvQuotedItem[];
  majors: CvQuotedItem[];
  degreeTypes: CvQuotedItem[];
  studyStatuses: CvQuotedItem[];
  languageCerts: CvLanguageCert[];
  englishSignal: boolean;
  skills: CvSkillEntry[];
  githubUrls: string[];
  urls: string[];
  achievementsAndCerts: string[];
}

// Kết quả kiểm tra tương thích hướng chuyên môn CV-JD theo BR-JM-01.
export interface SpecializationCheckResult {
  alignmentStatus: AlignmentStatus;
  cvSpecializations: string[];
  jdSpecializations: string[];
  explanationVi: string;
}

// ============================================================================
// 4. KIỂU DỮ LIỆU CHẤM ĐIỂM PHÂN SỐ CHÍNH XÁC (domain/scorer.ts)
// ============================================================================

// Một tiêu chí đầu vào đưa vào bộ chấm điểm sau khi người dùng đã xác nhận (UC-JM-02).
export interface ScoringAssessmentInput {
  id?: string;
  featureKey?: string | null;
  scoringRole?: ScoringRole;
  label?: string;
  importance: ImportanceLevel | string;
  fulfillment: unknown;
  value?: unknown;
}

// Chi tiết một yêu cầu bắt buộc chưa đạt 100% (nguyên nhân kích hoạt trần 79% theo BR-JM-05).
export interface RequiredGapItem {
  id: string;
  featureKey: string | null;
  label: string;
  fulfillmentFraction: string;
}

// Dòng phân rã đóng góp điểm của từng tiêu chí để minh bạch hóa kết quả chấm.
export interface ScoringBreakdownItem {
  id: string;
  featureKey: string | null;
  importance: ImportanceLevel;
  weight: number;
  fulfillmentFraction: string;
  weightedContribution: string;
  isRequiredGap: boolean;
}

// Kết quả chấm điểm cuối cùng trả về từ bộ chấm điểm BigInt.
export interface ScoreComputationResult {
  confirmed: true;
  itemCount: number;
  totalWeight: number;
  weightedSumFraction: string;
  rawScoreFraction: string;
  finalScoreFraction: string;
  rawScorePercent: number;
  finalScorePercent: number;
  classification: ClassificationLevel;
  hasRequiredGap: boolean;
  capApplied: boolean;
  capReasons: string[];
  requiredGaps: RequiredGapItem[];
  breakdown: ScoringBreakdownItem[];
}

// ============================================================================
// 5. KIỂU GIAO TIẾP CHUNG VỚI NHÀ CUNG CẤP AI (GEMINI / DEEPSEEK ADAPTER)
// ============================================================================

// Vai trò thông điệp theo chuẩn ChatML dùng chung cho cả GeminiProvider và DeepSeekProvider.
export type LlmMessageRole = 'system' | 'user' | 'assistant';

// Một thông điệp trong danh sách prompt gửi sang mô hình ngôn ngữ lớn.
export interface LlmMessage {
  role: LlmMessageRole;
  content: string;
}

// Tùy chọn gọi sinh JSON từ LLM.
export interface LlmGenerateOptions {
  model?: string;
  maxTokens?: number;
  timeoutMs?: number;
}

// Kết quả chuẩn hóa trả về từ bất kỳ LLM provider nào (Gemini hoặc DeepSeek).
export interface LlmGenerateResult {
  rawText: string;
  provider: 'gemini' | 'deepseek' | 'mock';
  model: string;
  latencyMs: number;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}
