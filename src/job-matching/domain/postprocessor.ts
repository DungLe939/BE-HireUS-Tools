/**
 * Bộ hậu kiểm kết quả JSON từ LLM và gom nhóm đơn vị yêu cầu cho phân hệ Job Matching & Skill Gap.
 *
 * Chức năng chính:
 * - Bóc vỏ Markdown fence, parse JSON an toàn và tìm vị trí trích dẫn nguyên văn (`findQuoteSpan`).
 * - Hậu kiểm phản hồi bóc tách JD (`postprocessJdExtraction`): chặn hallucination quote, chuẩn hóa
 *   feature_key lệch tên, xác minh enum/canonical_id trong Knowledge Base, gắn cờ unresolved/ambiguous
 *   và làm sạch đồ thị nhóm (tách EQUIVALENCE_UNRESOLVED hỗn hợp, cắt chu trình DFS 3 màu).
 * - Gom đơn vị yêu cầu theo BR-JM-02 (`buildRequirementUnits`) và ánh xạ enum sang schema PostgreSQL.
 * - Hậu kiểm hồ sơ CV (`postprocessCvExtraction`) kèm xác thực span trích dẫn nguyên văn.
 */

import { KbLoaderService, normalizeLookupText } from '../services/kb-loader.service';
import { filterScorableFacts } from './scorer';
import type {
  CvGpaInfo,
  CvLanguageCert,
  CvProfile,
  CvQuotedItem,
  CvSection,
  CvSkillEntry,
  DbLogicOperator,
  EvidenceType,
  ExtractedFact,
  ExtractedGroup,
  FactState,
  FulfillmentLevel,
  ImportanceLevel,
  JdExtractionResult,
  JdSectionInfo,
  RejectedHallucination,
  RequirementCategory,
} from './types';

// ============================================================================
// 1. CÁC HẰNG SỐ VÀ BIỂU THỨC CHÍNH QUY CHUẨN HÓA HẬU KIỂM
// ============================================================================

// Các toán tử logic hợp lệ cho cấu trúc nhóm điều kiện từ LLM.
export const VALID_GROUP_OPERATORS: ReadonlySet<string> = new Set([
  'AND',
  'OR',
  'EXAMPLE',
  'EQUIVALENCE_UNRESOLVED',
]);

// Các giá trị importance hợp lệ (BR-JM-03: mặc định giữ 'unspecified', không tự nâng thành 'required').
export const VALID_IMPORTANCE_VALUES: ReadonlySet<string> = new Set([
  'required',
  'preferred',
  'unspecified',
]);

// Các phân vùng CV hợp lệ khớp với union CvSection và bảng public.cv_evidences.
const VALID_CV_SECTIONS: ReadonlySet<string> = new Set([
  'projects_experience',
  'education',
  'certifications',
  'activities',
  'skills',
  'header',
  'other',
]);

// Các feature kỹ năng có taxonomy chuẩn dùng khi hậu kiểm CV.
const CV_SKILL_FEATURE_KEYS: ReadonlySet<string> = new Set([
  'skills.programming_languages',
  'skills.frameworks',
  'skills.databases',
  'skills.cloud_platforms',
  'skills.tools',
  'skills.foundations',
  'skills.domain_knowledge',
  'certifications.professional',
]);

// Ánh xạ bổ sung từ enum value chuẩn trong schema sang canonical_id tương ứng khi alias chưa ghi dạng snake_case.
const ENUM_TO_CANONICAL_HINTS: ReadonlyMap<string, string> = new Map([
  ['job.seniority::intern', 'SEN_INTERN'],
  ['job.seniority::trainee', 'SEN_TRAINEE'],
  ['job.seniority::fresher', 'SEN_FRESHER'],
  ['job.seniority::junior', 'SEN_JUNIOR'],
  ['job.seniority::mid', 'SEN_MID'],
  ['job.seniority::senior', 'SEN_SENIOR'],
  ['job.seniority::lead', 'SEN_LEAD'],
  ['job.seniority::manager', 'SEN_MANAGER'],
  ['education.qualification_level::university', 'QUAL_UNIVERSITY'],
  ['education.qualification_level::college', 'QUAL_COLLEGE'],
  ['education.qualification_level::postgraduate', 'QUAL_POSTGRADUATE'],
  ['education.study_status::studying', 'STAT_STUDYING'],
  ['education.study_status::final_year', 'STAT_FINAL_YEAR'],
  ['education.study_status::awaiting_degree', 'STAT_AWAITING_DEGREE'],
  ['education.study_status::fresh_graduate', 'STAT_FRESH_GRAD'],
  ['education.study_status::graduated', 'STAT_GRADUATED'],
  ['languages.names::english', 'LANG_EN'],
  ['languages.names::japanese', 'LANG_JA'],
  ['languages.names::korean', 'LANG_KO'],
  ['languages.names::chinese', 'LANG_ZH'],
  ['work.employment_type::full_time', 'EMP_FULL_TIME'],
  ['work.employment_type::part_time', 'EMP_PART_TIME'],
  ['work.arrangement::onsite', 'ARR_ONSITE'],
  ['work.arrangement::remote', 'ARR_REMOTE'],
  ['work.arrangement::hybrid', 'ARR_HYBRID'],
  ['work.contract_type::permanent', 'CONT_PERMANENT'],
  ['work.contract_type::fixed_term', 'CONT_FIXED_TERM'],
  ['work.contract_type::contractor', 'CONT_CONTRACTOR'],
  ['work.contract_type::freelance', 'CONT_FREELANCE'],
  ['work.contract_type::internship', 'CONT_INTERNSHIP'],
  ['work.contract_type::outsourced', 'CONT_OUTSOURCED'],
  ['work.contract_type::other', 'CONT_OTHER'],
]);

// Cụm trường top mơ hồ buộc chuyển sang trạng thái unresolved (không tự suy đoán danh sách trường).
const LEADING_UNI_RE =
  /(?<![\p{L}\p{N}_])(leading universities|top universities|prestigious universities|trường top|trường hàng đầu)(?![\p{L}\p{N}_])/iu;

// Tên trường đa cơ sở thiếu địa danh/mã trường cần gắn cờ ambiguous để người dùng xác nhận.
const AMBIGUOUS_UNI_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  campusPattern: RegExp;
  reason: string;
}> = [
  {
    pattern: /(đại học bách khoa|đh bách khoa)/i,
    campusPattern: /(hà nội|hust|tp\.?\s*hcm|hcmut|đà nẵng|dut|quốc gia tp\.?\s*hcm)/i,
    reason: "Tên 'Đại học Bách khoa' thiếu định danh cơ sở (Hà Nội / TP.HCM / Đà Nẵng).",
  },
  {
    pattern: /(đại học công nghiệp|đh công nghiệp)/i,
    campusPattern: /(tp\.?\s*hcm|iuh|hà nội|haui)/i,
    reason: "Tên 'Đại học Công nghiệp' thiếu định danh cơ sở (TP.HCM / Hà Nội).",
  },
  {
    pattern: /(đại học giao thông vận tải|đh gtvt)/i,
    campusPattern: /(tp\.?\s*hcm|uth|hà nội|utc)/i,
    reason: "Tên 'Đại học Giao thông Vận tải' thiếu định danh phân hiệu/trường (UTC Hà Nội / UTH TP.HCM).",
  },
];

// Các feature định danh thực thể chặt, tránh LLM gán nhầm canonical_id khác hãng (vd Maya -> TOOL_ADOBE).
const STRICT_ENTITY_FEATURES: ReadonlySet<string> = new Set([
  'skills.programming_languages',
  'skills.frameworks',
  'skills.databases',
  'skills.tools',
  'certifications.professional',
  'languages.certificates',
  'education.majors',
  'education.institutions',
]);

// Các mã nhóm tổng hợp 'OTHER' được phép khớp ngữ nghĩa rộng hơn tên alias đơn lẻ.
const ALLOW_BROAD_MATCH_CIDS: ReadonlySet<string> = new Set(['PCERT_OTHER_NON_IT']);

// Bảng quy đổi dấu câu typographic 1-1 sang ASCII để giữ nguyên chỉ số ký tự khi đối chiếu trích dẫn.
const TYPOGRAPHIC_CHAR_MAP: ReadonlyMap<string, string> = new Map([
  ['’', "'"],
  ['‘', "'"],
  ['“', '"'],
  ['”', '"'],
  ['–', '-'],
  ['—', '-'],
]);

// Mẫu tìm URL hợp lệ trong văn bản CV.
const URL_PATTERN = /https?:\/\/[^\s,;)>\]"']+/gi;

// ============================================================================
// 2. KIỂU DỮ LIỆU ĐƠN VỊ YÊU CẦU & ĐÁNH GIÁ (BR-JM-02)
// ============================================================================

// Một đơn vị yêu cầu tuyển dụng sau khi gom nhóm OR/EXAMPLE và tách độc lập SINGLE/AND theo BR-JM-02.
export interface RequirementUnit {
  unitId: string;
  unitType: 'group' | 'fact';
  groupOperator: 'OR' | 'EXAMPLE' | null;
  dbLogicOperator: DbLogicOperator;
  category: RequirementCategory;
  featureKey: string;
  displayLabel: string;
  requirementDescription?: string | null;
  jdSection: string | null;
  jdQuote: string | null;
  jdSpanStart: number | null;
  jdSpanEnd: number | null;
  importance: ImportanceLevel;
  members: ExtractedFact[];
  value: unknown;
}

// Kết quả đánh giá mức đáp ứng của từng điều kiện con bên trong một RequirementUnit.
export interface RequirementConditionEvaluation {
  conditionId?: string;
  factId?: string;
  featureKey: string;
  canonicalCode: string | null;
  conditionLabel: string;
  fulfillment: FulfillmentLevel | null;
  cvQuote: string | null;
  cvSection: CvSection | null;
  evidenceType: EvidenceType | null;
  spanStart: number | null;
  spanEnd: number | null;
}

// Kết quả đối chiếu hoàn chỉnh của một RequirementUnit sau bước LLM + kiểm chứng quote nguyên văn.
export interface RequirementUnitEvaluation {
  unitId: string;
  unitType: 'group' | 'fact';
  groupOperator: 'OR' | 'EXAMPLE' | null;
  dbLogicOperator: DbLogicOperator;
  featureKey: string;
  displayLabel: string;
  jdQuote: string | null;
  importance: ImportanceLevel;
  fulfillment: FulfillmentLevel;
  cvSection: CvSection | null;
  cvQuote: string | null;
  spanStart: number | null;
  spanEnd: number | null;
  evidenceType: EvidenceType | null;
  reasonVi: string;
  conditionEvaluations: RequirementConditionEvaluation[];
}

// ============================================================================
// 3. CÁC HÀM XỬ LÝ JSON VÀ ĐỐI CHIẾU TRÍCH DẪN NGUYÊN VĂN
// ============================================================================

// Loại bỏ lớp vỏ Markdown code block (```json ... ```) nếu LLM bọc quanh nội dung JSON.
export function stripMarkdownFences(rawText: string): string {
  const text = rawText.trim();
  const fenceMatch = text.match(/^```(?:json|JSON)?\s*\n?([\s\S]*?)\n?```\s*$/);
  if (fenceMatch) {
    return fenceMatch[1].trim();
  }
  return text;
}

// Chuyển chuỗi phản hồi LLM sang object JSON; tự thử cắt khung `{...}` ngoài cùng nếu có chữ thừa bao quanh.
export function parseLlmJsonPayload(rawText: string): Record<string, unknown> {
  const cleaned = stripMarkdownFences(rawText);
  if (!cleaned) {
    throw new Error('Phản hồi LLM rỗng.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      parsed = JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    } else {
      throw err;
    }
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const kind = parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed;
    throw new Error(`JSON gốc phải là object, nhận được ${kind}.`);
  }

  return parsed as Record<string, unknown>;
}

// Chuẩn hóa 1 ký tự dấu câu typographic 1-1 sang ASCII để không làm lệch bảng vị trí gốc.
function translateTypographicText(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    out += TYPOGRAPHIC_CHAR_MAP.get(ch) ?? ch;
  }
  return out;
}

// Chuyển chữ thường theo từng đơn vị ký tự, chỉ hạ hoa khi giữ nguyên độ dài 1-1 (tránh lệch chỉ số Unicode).
function safeSingleCharLowercase(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const low = ch.toLowerCase();
    out += low.length === 1 ? low : ch;
  }
  return out;
}

// Tập dấu câu cho phép bỏ khoảng trắng liền trước (do xuống dòng trong PDF, ví dụ "VXLAN\n, and").
const PUNCT_NO_SPACE_BEFORE = /^[.,;:!?)\]/]$/;
// Tập dấu câu cho phép bỏ khoảng trắng liền sau (do xuống dòng trong PDF, ví dụ "Fastlane\n/ GitHub").
const PUNCT_NO_SPACE_AFTER = /^[([/]$/;

// Trả về danh sách chỉ số ký tự được giữ lại sau khi lược bỏ khoảng trắng thừa liền kề dấu câu.
// Tuyệt đối không xóa chữ cái hay chữ số để bảo toàn nguyên tắc chống bịa trích dẫn (BR-JM-04).
function compactPunctuationIndices(norm: string): number[] {
  const kept: number[] = [];
  for (let k = 0; k < norm.length; k++) {
    if (norm[k] === ' ') {
      const nextCh = k + 1 < norm.length ? norm[k + 1] : '';
      const prevCh = k - 1 >= 0 ? norm[k - 1] : '';
      if (PUNCT_NO_SPACE_BEFORE.test(nextCh) || PUNCT_NO_SPACE_AFTER.test(prevCh)) {
        continue;
      }
    }
    kept.push(k);
  }
  return kept;
}

/**
 * Tìm vị trí `[start, end]` của `quote` trong `haystack` (chỉ số trên chuỗi gốc).
 *
 * Luồng đối chiếu:
 * 1. Ưu tiên khớp chính xác tuyệt đối bằng `indexOf`.
 * 2. Fallback: gộp chuỗi khoảng trắng liên tiếp thành 1 dấu `' '` (bỏ khoảng trắng dẫn đầu) và
 *    quy đổi dấu câu typographic 1-1 (`’`/`“`/`–` -> `'`/`"`/`-`), đồng thời lưu ánh xạ vị trí về chuỗi gốc.
 * 3. Nếu vẫn chưa khớp và `normQuote.length >= 20`, cho phép fallback không phân biệt hoa/thường
 *    với điều kiện giữ độ dài ký tự 1-1.
 * 4. Fallback cuối: lược bỏ khoảng trắng liền kề dấu câu (`.,;:!?()[]/`) khi PDF ngắt dòng ngay cạnh dấu câu.
 */
export function findQuoteSpan(haystack: string, quote: string): [number, number] | null {
  if (!quote || !haystack) {
    return null;
  }

  const directIdx = haystack.indexOf(quote);
  if (directIdx !== -1) {
    return [directIdx, directIdx + quote.length];
  }

  const normChars: string[] = [];
  const origStarts: number[] = [];
  const origEnds: number[] = [];
  const n = haystack.length;
  let i = 0;

  while (i < n) {
    const ch = haystack[i];
    if (/\s/.test(ch)) {
      const wsStart = i;
      while (i < n && /\s/.test(haystack[i])) {
        i += 1;
      }
      if (normChars.length > 0) {
        normChars.push(' ');
        origStarts.push(wsStart);
        origEnds.push(i);
      }
    } else {
      normChars.push(TYPOGRAPHIC_CHAR_MAP.get(ch) ?? ch);
      origStarts.push(i);
      origEnds.push(i + 1);
      i += 1;
    }
  }

  const normHaystack = normChars.join('').replace(/\s+$/, '');
  const normQuote = translateTypographicText(quote.trim().replace(/\s+/g, ' '));
  if (!normQuote) {
    return null;
  }

  let pos = normHaystack.indexOf(normQuote);
  if (pos === -1 && normQuote.length >= 20) {
    const lowerHaystack = safeSingleCharLowercase(normHaystack);
    const lowerQuote = safeSingleCharLowercase(normQuote);
    pos = lowerHaystack.indexOf(lowerQuote);
  }
  if (pos !== -1) {
    const spanStart = origStarts[pos];
    const spanEnd = origEnds[pos + normQuote.length - 1];
    if (spanStart === undefined || spanEnd === undefined || spanEnd < spanStart) {
      return null;
    }
    return [spanStart, spanEnd];
  }

  // Fallback xử lý trường hợp PDF xuống dòng khiến xuất hiện khoảng trắng ngay cạnh dấu phẩy, gạch chéo, ngoặc.
  const hIdx = compactPunctuationIndices(normHaystack);
  const qIdx = compactPunctuationIndices(normQuote);
  if (qIdx.length === 0) {
    return null;
  }
  const compactHaystack = hIdx.map((idx) => normHaystack[idx]).join('');
  const compactQuote = qIdx.map((idx) => normQuote[idx]).join('');
  let cPos = compactHaystack.indexOf(compactQuote);
  if (cPos === -1 && compactQuote.length >= 20) {
    const lowerCompactHaystack = safeSingleCharLowercase(compactHaystack);
    const lowerCompactQuote = safeSingleCharLowercase(compactQuote);
    cPos = lowerCompactHaystack.indexOf(lowerCompactQuote);
  }
  if (cPos === -1) {
    return null;
  }

  const origHStart = hIdx[cPos];
  const origHEnd = hIdx[cPos + compactQuote.length - 1];
  const spanStart = origStarts[origHStart];
  const spanEnd = origEnds[origHEnd];
  if (spanStart === undefined || spanEnd === undefined || spanEnd < spanStart) {
    return null;
  }
  return [spanStart, spanEnd];
}

// Kiểm chứng một trích dẫn bất kỳ có tồn tại nguyên văn trong `sourceText` và trả về chuỗi lát cắt chuẩn kèm span.
export function verifyQuoteInSource(
  sourceText: string,
  rawQuote: unknown,
): { quote: string; spanStart: number; spanEnd: number } | null {
  if (typeof rawQuote !== 'string' || !rawQuote.trim() || !sourceText) {
    return null;
  }
  const span = findQuoteSpan(sourceText, rawQuote.trim());
  if (!span) {
    return null;
  }
  return {
    quote: sourceText.slice(span[0], span[1]),
    spanStart: span[0],
    spanEnd: span[1],
  };
}

// ============================================================================
// 4. HÀM ÁNH XẠ CHUẨN HÓA GIÁ TRỊ & SCHEMA POSTGRESQL
// ============================================================================

// Biểu diễn ngắn gọn giá trị `fact.value` thành chuỗi dễ đọc cho nhãn hiển thị và prompt đối chiếu.
export function formatFactSummary(value: unknown, featureKey: string): string {
  if (value === null || value === undefined) {
    return featureKey;
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => formatFactSummary(item, featureKey))
      .filter((part) => Boolean(part))
      .join(', ');
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (featureKey === 'education.gpa' && 'score' in obj) {
      const scale = obj.scale ?? '?';
      return `GPA ${String(obj.score)}/${String(scale)}`;
    }
    if (featureKey === 'languages.usage') {
      const langDisplayMap: Record<string, string> = {
        english: 'Tiếng Anh',
        japanese: 'Tiếng Nhật',
        korean: 'Tiếng Hàn',
        chinese: 'Tiếng Trung',
        vietnamese: 'Tiếng Việt',
        french: 'Tiếng Pháp',
        german: 'Tiếng Đức',
      };
      const rawLang = typeof obj.language === 'string' ? obj.language.trim() : '';
      const langLabel = langDisplayMap[normalizeLookupText(rawLang)] ?? rawLang;
      const skillsText = Array.isArray(obj.skills)
        ? obj.skills.map((s) => String(s).trim()).filter(Boolean).join(', ')
        : typeof obj.skills === 'string'
          ? obj.skills.trim()
          : '';
      const levelRaw = typeof obj.level_raw === 'string' ? obj.level_raw.trim() : '';
      const detailParts: string[] = [];
      if (skillsText) {
        detailParts.push(skillsText);
      }
      if (
        levelRaw &&
        normalizeLookupText(levelRaw) !== normalizeLookupText(skillsText)
      ) {
        detailParts.push(levelRaw);
      }
      const combined = detailParts.join(' - ');
      if (langLabel && combined) {
        return `${langLabel} (${combined})`;
      }
      if (langLabel || combined) {
        return langLabel || combined;
      }
    }
    if (featureKey === 'work.on_call_shift') {
      const shiftType =
        typeof obj.shift_type_raw === 'string' ? obj.shift_type_raw.trim() : '';
      const frequency =
        typeof obj.frequency_raw === 'string' ? obj.frequency_raw.trim() : '';
      const required = obj.required;
      const mainText =
        shiftType &&
        frequency &&
        normalizeLookupText(frequency) !== normalizeLookupText(shiftType)
          ? `${shiftType} (${frequency})`
          : shiftType || frequency || 'Trực on-call / ngoài giờ';
      return required === false ? `Không bắt buộc ${mainText}` : mainText;
    }
    if (featureKey === 'evidence.portfolio' || featureKey === 'evidence.links') {
      const formatRaw =
        typeof obj.format_raw === 'string' ? obj.format_raw.trim() : '';
      const kind = typeof obj.kind === 'string' ? obj.kind.trim() : '';
      const qty =
        obj.quantity !== undefined && obj.quantity !== null && String(obj.quantity).trim() !== ''
          ? String(obj.quantity).trim()
          : '';
      const baseText =
        formatRaw && kind && !normalizeLookupText(formatRaw).includes(normalizeLookupText(kind))
          ? `${kind} (${formatRaw})`
          : formatRaw || kind;
      if (baseText) {
        return qty ? `${qty} ${baseText}` : baseText;
      }
    }
    if (
      featureKey === 'experience.duration' ||
      featureKey === 'experience.management_duration' ||
      featureKey === 'work.commitment'
    ) {
      const amt = obj.amount;
      const unit = typeof obj.unit === 'string' ? obj.unit : '';
      const mode = typeof obj.requirement_mode === 'string' ? obj.requirement_mode : '';
      const raw =
        (typeof obj.scope_raw === 'string' ? obj.scope_raw : '') ||
        (typeof obj.condition_raw === 'string' ? obj.condition_raw : '');
      if (amt !== undefined && amt !== null) {
        const prefix =
          mode === 'maximum'
            ? 'Tối đa '
            : mode === 'not_required'
              ? 'Không bắt buộc '
              : '';
        return `${prefix}${String(amt)} ${unit} ${raw}`.trim();
      }
      if (raw.trim()) {
        return raw.trim();
      }
    }
    for (const k of [
      'name',
      'kind_raw',
      'format_raw',
      'kind',
      'raw',
      'label',
      'scope_raw',
      'condition_raw',
      'equivalence_raw',
      'summary',
      'description',
    ]) {
      const val = obj[k];
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        const score = obj.score;
        const lvl = obj.level;
        const extra =
          score !== undefined && score !== null
            ? ` ${String(score)}`
            : lvl !== undefined && lvl !== null && String(lvl) !== ''
              ? ` ${String(lvl)}`
              : '';
        return `${String(val)}${extra}`.trim();
      }
    }
    return JSON.stringify(obj);
  }
  return String(value);
}

// Quy đổi bảng mã `canonical_code` sang tiêu đề ngắn tiếng Việt cho kỹ năng mềm và lãnh đạo.
// Lý do: trên JD thực tế các yêu cầu mềm thường viết cả câu dài (70–120 ký tự), nên tách tiêu đề ngắn
// (`displayLabel`) và đẩy câu gốc xuống `requirementDescription` để thẻ giao diện gọn dễ quét.
const CONCISE_SOFT_SKILL_TITLE_BY_CODE: Record<string, string> = {
  SOFT_COMMUNICATION: 'Giao tiếp & Trình bày',
  SOFT_TEAMWORK: 'Làm việc nhóm & Phối hợp',
  SOFT_PROBLEM_SOLVING: 'Tư duy logic & Giải quyết vấn đề',
  SOFT_STAKEHOLDER: 'Phối hợp các bên liên quan',
  SOFT_OWNERSHIP_PROACTIVE: 'Chủ động & Trách nhiệm',
  SOFT_GROWTH_MINDSET: 'Ham học hỏi & Tự nghiên cứu',
  SOFT_ATTENTION_PRESSURE: 'Cẩn thận & Chịu áp lực',
  SOFT_CREATIVITY: 'Tư duy sáng tạo',
  SOFT_WORK_ETHIC: 'Đạo đức nghề nghiệp',
  LEAD_TEAM_MGMT: 'Quản lý & Dẫn dắt đội nhóm',
  LEAD_DELEGATION: 'Giao việc & Quản lý tiến độ',
  LEAD_MENTORING: 'Hướng dẫn & Mentoring',
};

// Suy ra nhãn lĩnh vực ngắn gọn cho tiêu đề kinh nghiệm khi nguồn JD viết thành câu dài.
function detectExperienceDomainTag(text: string): string {
  const lower = text.toLowerCase();
  if (/\bfront[-\s]?end\b/.test(lower)) return 'Frontend';
  if (/\bback[-\s]?end\b/.test(lower)) return 'Backend';
  if (/\bfull[-\s]?stack\b/.test(lower)) return 'Fullstack';
  if (/\b(mobile|ios|android|flutter|react native)\b/.test(lower)) return 'Mobile';
  if (/\b(ai|machine learning|deep learning|nlp|llm|genai|generative ai)\b/.test(lower)) {
    return 'AI / ML';
  }
  if (/\b(data\s*(?:engineer|scientist|analytics|science|warehouse|pipeline)|business intelligence|bi)\b/.test(lower)) {
    return 'Dữ liệu / BI';
  }
  if (/\b(devops|cloud|sre|infrastructure)\b/.test(lower)) return 'DevOps / Cloud';
  if (/\b(qa|qc|tester|automated? .*testing|kiểm thử)\b/.test(lower)) return 'Kiểm thử';
  if (/\b(quản lý|dẫn dắt|management|leadership|leading|team lead)\b/.test(lower)) {
    return 'quản lý';
  }
  return '';
}

// Cắt chuỗi ngắn gọn theo ranh giới từ và dấu phẩy/chấm để không chẻ đôi một từ giữa chừng.
function truncateAtWordBoundary(text: string, maxLen = 48): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const commaIdx = slice.lastIndexOf(',');
  if (commaIdx >= 20) {
    return `${slice.slice(0, commaIdx).trim()}…`;
  }
  const spaceIdx = slice.lastIndexOf(' ');
  const cutIdx = spaceIdx >= 18 ? spaceIdx : maxLen - 1;
  return `${slice.slice(0, cutIdx).trim().replace(/[.,;:–—-]+$/, '')}…`;
}

// Kiểm tra chuỗi có chứa ký tự dấu tiếng Việt hay không (nhận diện đoạn mô tả tiếng Anh để dịch gọn).
function hasVietnameseDiacritics(text: string): boolean {
  return /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(
    text,
  );
}

/**
 * Rút gọn tiêu đề hiển thị (`title`, tối đa ~52 ký tự) và tách phần mô tả (`description`).
 * Thứ tự ưu tiên:
 * 1. `titleVi`/`descVi` tiếng Việt do LLM sinh trực tiếp khi bóc tách JD.
 * 2. Chuẩn hóa xác định cho số năm kinh nghiệm (`experience.duration` -> vd "Kinh nghiệm Frontend 8+ năm").
 * 3. Ánh xạ nhãn tiếng Việt cho `soft_skills.*` và rút gọn `languages.usage`.
 * 4. Cắt gọn theo ranh giới từ/danh sách dấu phẩy cho câu dài còn lại.
 * Cuối cùng xóa `description` nếu trùng hệt `title` để giao diện không lặp 2 dòng giống nhau.
 */
export function buildConciseTitleAndDescription(input: {
  rawSummary: string;
  value?: unknown;
  featureKey: string;
  canonicalId?: string | null;
  titleVi?: string | null;
  descVi?: string | null;
  kbService?: KbLoaderService | null;
}): { title: string; description: string | null } {
  const rawSummary = (input.rawSummary || '').trim().replace(/\s+/g, ' ');
  const explicitTitle =
    typeof input.titleVi === 'string'
      ? input.titleVi.trim().replace(/\s+/g, ' ')
      : '';
  const explicitDesc =
    typeof input.descVi === 'string'
      ? input.descVi.trim().replace(/\s+/g, ' ')
      : '';

  let title = '';
  let fallbackDesc: string | null = null;

  // 1. Ưu tiên dùng tiêu đề ngắn tiếng Việt do LLM sinh trong bước bóc tách JD nếu hợp lệ.
  if (explicitTitle.length >= 2 && explicitTitle.length <= 60) {
    title = explicitTitle;
    if (
      !explicitDesc &&
      rawSummary &&
      normalizeLookupText(rawSummary) !== normalizeLookupText(title)
    ) {
      fallbackDesc = rawSummary;
    }
  } else if (
    input.featureKey === 'experience.duration' ||
    input.featureKey === 'experience.management_duration'
  ) {
    // 2. Rút gọn yêu cầu số năm kinh nghiệm / thời gian quản lý thành nhãn ngắn (vd "Kinh nghiệm Frontend 8+ năm").
    const obj =
      input.value !== null &&
      input.value !== undefined &&
      typeof input.value === 'object' &&
      !Array.isArray(input.value)
        ? (input.value as Record<string, unknown>)
        : null;
    const rawWithoutMode = rawSummary.replace(/^\d+\+?\s*(?:years?|yrs?|năm|months?|tháng)\s*/i, '').trim();
    const numUnitMatch = rawSummary.match(
      /^(\d+(?:\.\d+)?\+?)\s*(years?|yrs?|năm|months?|tháng)\b\s*(.*)$/i,
    );
    const domainTag = detectExperienceDomainTag(rawSummary);

    if (numUnitMatch) {
      const numPart = numUnitMatch[1];
      const rawUnit = numUnitMatch[2].toLowerCase();
      const viUnit = rawUnit.startsWith('month') || rawUnit === 'tháng' ? 'tháng' : 'năm';
      const numDisplay = numPart.endsWith('+') ? numPart : `${numPart}+`;
      if (domainTag === 'quản lý' || input.featureKey === 'experience.management_duration') {
        title = `Kinh nghiệm quản lý ${numDisplay} ${viUnit}`;
      } else if (domainTag) {
        title = `Kinh nghiệm ${domainTag} ${numDisplay} ${viUnit}`;
      } else {
        title = `Kinh nghiệm tối thiểu ${numPart} ${viUnit}`;
      }
      const tailScope = (
        typeof obj?.scope_raw === 'string' && obj.scope_raw.trim()
          ? obj.scope_raw.trim()
          : numUnitMatch[3]?.trim() || rawWithoutMode
      ).replace(/^of\s+/i, '');
      if (tailScope && tailScope.length > 4) {
        fallbackDesc = hasVietnameseDiacritics(tailScope)
          ? `Yêu cầu từ ${numPart} ${viUnit}: ${tailScope}`
          : `Yêu cầu tối thiểu ${numPart} ${viUnit} kinh nghiệm thực tế (${tailScope}).`;
      }
    } else if (rawSummary.length > 42) {
      title =
        domainTag === 'quản lý' || input.featureKey === 'experience.management_duration'
          ? 'Kinh nghiệm dẫn dắt & quản lý'
          : domainTag
            ? `Kinh nghiệm chuyên môn ${domainTag}`
            : truncateAtWordBoundary(rawSummary, 46);
      fallbackDesc = rawSummary;
    } else {
      title = rawSummary;
    }
  } else if (input.featureKey.startsWith('soft_skills.')) {
    // 3. Nhóm kỹ năng mềm/lãnh đạo: ưu tiên nhãn chuẩn ngắn gọn tiếng Việt thay vì nguyên văn câu mô tả.
    const kbLabel =
      input.canonicalId && input.kbService
        ? input.kbService.getTaxonomyForFeature(input.featureKey).get(input.canonicalId)?.labelVi
        : null;
    const mappedLabel =
      (input.canonicalId && CONCISE_SOFT_SKILL_TITLE_BY_CODE[input.canonicalId]) ||
      (kbLabel ? kbLabel.split('/').slice(0, 2).join(' / ').trim() : null);

    if (mappedLabel && (rawSummary.length > 36 || mappedLabel.length <= rawSummary.length)) {
      title = truncateAtWordBoundary(mappedLabel, 48);
      fallbackDesc = rawSummary;
    } else if (rawSummary.length > 48) {
      title = truncateAtWordBoundary(rawSummary, 46);
      fallbackDesc = rawSummary;
    } else {
      title = rawSummary;
    }
  } else if (input.featureKey === 'languages.usage' && rawSummary.length > 34) {
    // 4. Rút gọn nhãn sử dụng ngoại ngữ dài (vd "Tiếng Anh (reading, writing, speaking - High proficiency)" -> "Tiếng Anh (thành thạo)").
    const langMatch = rawSummary.match(/^([^\s(]+(?:\s+[^\s(]+)?)\s*\((.+)\)$/);
    if (langMatch) {
      const langName = langMatch[1].trim();
      const detail = langMatch[2].trim();
      const lowerDetail = detail.toLowerCase();
      let shortQual = 'chuyên môn';
      if (/\b(fluent|high proficiency|proficient|advanced|c1|c2|thành thạo|lưu loát)\b/.test(lowerDetail)) {
        shortQual = 'thành thạo';
      } else if (/\b(reading|đọc hiểu)\b/.test(lowerDetail) && !/\b(speaking|giao tiếp)\b/.test(lowerDetail)) {
        shortQual = 'đọc hiểu kỹ thuật';
      } else if (/\b(speaking|verbal|communication|giao tiếp)\b/.test(lowerDetail)) {
        shortQual = 'giao tiếp';
      }
      title = `${langName} (${shortQual})`;
      fallbackDesc = rawSummary;
    } else {
      title = truncateAtWordBoundary(rawSummary, 46);
      fallbackDesc = rawSummary;
    }
  } else if (rawSummary.length > 52) {
    // 5. Fallback cho chuỗi/câu/danh sách phẩy dài: tách 2–3 mục đầu + (+N) nếu là danh sách, ngược lại cắt gọn đầu câu.
    const commaParts = rawSummary
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    const isCommaTagList =
      commaParts.length >= 4 && commaParts.every((p) => p.length <= 36);
    if (isCommaTagList) {
      const kept: string[] = [];
      for (const part of commaParts) {
        if (kept.length >= 3) break;
        const candidate = [...kept, part].join(', ');
        if (candidate.length > 40 && kept.length >= 1) break;
        kept.push(part);
      }
      const hiddenCount = commaParts.length - kept.length;
      title = hiddenCount > 0 ? `${kept.join(', ')} (+${hiddenCount})` : kept.join(', ');
      fallbackDesc = rawSummary;
    } else {
      title = truncateAtWordBoundary(rawSummary, 48);
      fallbackDesc = rawSummary;
    }
  } else {
    title = rawSummary;
  }

  let description: string | null = explicitDesc || fallbackDesc;
  if (
    description &&
    normalizeLookupText(description) === normalizeLookupText(title)
  ) {
    description = null;
  }

  return { title, description };
}

// Ánh xạ `featureKey` sang 8 nhóm chuẩn của cột `public.matching_requirements.category`.
export function mapFeatureKeyToCategory(featureKey: string): RequirementCategory {
  if (featureKey.startsWith('skills.') || featureKey.startsWith('certifications.')) {
    return 'technical_skill';
  }
  if (featureKey.startsWith('soft_skills.')) {
    return 'soft_skill';
  }
  if (featureKey.startsWith('experience.')) {
    return 'experience';
  }
  if (featureKey === 'evidence.projects') {
    return 'project';
  }
  if (featureKey.startsWith('education.')) {
    return 'education';
  }
  if (featureKey.startsWith('languages.')) {
    return 'foreign_language';
  }
  if (featureKey === 'evidence.links') {
    return 'evidence_link';
  }
  return 'other';
}

// Ánh xạ toán tử nhóm từ tầng bóc tách LLM sang cột `public.matching_requirements.logic_operator`.
export function mapGroupOperatorToDb(operator: string | null | undefined): DbLogicOperator {
  if (operator === 'AND') {
    return 'AND';
  }
  if (operator === 'OR' || operator === 'EXAMPLE') {
    return 'OR';
  }
  return 'SINGLE';
}

// Ánh xạ loại bằng chứng CV (từ prompt/offline) sang enum chuẩn `public.cv_evidences.evidence_type`.
export function mapEvidenceTypeToDb(rawType: string | null | undefined): EvidenceType {
  if (rawType === 'practical_evidence' || rawType === 'practical_contribution') {
    return 'practical_contribution';
  }
  if (rawType === 'formal_credential') {
    return 'formal_credential';
  }
  if (rawType === 'skills_list_only' || rawType === 'keyword_only') {
    return 'keyword_only';
  }
  return 'keyword_only';
}

// ============================================================================
// 5. HẬU KIỂM BÓC TÁCH JD (PORT TỪ postprocessor.py)
// ============================================================================

// Rút các tên ứng viên từ trường `value` để tra cứu `canonical_id` trong phạm vi `featureKey`.
function extractRawNamesForResolution(value: unknown): string[] {
  const candidates: string[] = [];
  if (typeof value === 'string') {
    candidates.push(value);
  } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const k of ['name', 'label', 'raw']) {
      if (typeof obj[k] === 'string') {
        candidates.push(obj[k]);
      }
    }
  } else if (Array.isArray(value) && value.length === 1) {
    const item: unknown = value[0];
    if (typeof item === 'string') {
      candidates.push(item);
    } else if (item !== null && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      for (const k of ['name', 'label', 'raw']) {
        if (typeof obj[k] === 'string') {
          candidates.push(obj[k]);
        }
      }
    }
  }
  return candidates;
}

// Nhận diện các cụm giá trị diễn đạt tương đương/chung chung cần giữ ở state='unresolved' thay vì bác bỏ enum.
function isEquivalentPlaceholderValue(value: unknown): boolean {
  const equivPattern =
    /(^(or\s+)?equivalent(\s|$)|tương\s+đương|thay\s+thế\s+cho\s+bằng\s+cấp|^all\s+levels$)/i;
  if (typeof value === 'string') {
    return equivPattern.test(value.trim());
  }
  if (Array.isArray(value) && value.length > 0 && value.every((x) => typeof x === 'string')) {
    return value.some((item) => equivPattern.test(String(item).trim()));
  }
  return false;
}

// Chuẩn hóa một số biến thể diễn đạt phổ biến từ LLM về đúng enum chuẩn trong Knowledge Base trước khi kiểm tra allowed_values.
function normalizeExtractedEnumValue(featureKey: string, value: unknown): unknown {
  const normalizeSingle = (raw: string): string => {
    // Đưa về chữ thường, gộp khoảng trắng, quy đổi gạch dưới và bỏ dấu tiếng Việt để khớp cả chuỗi có dấu lẫn không dấu (vd "Cao đẳng/Đại học").
    const cleaned = normalizeLookupText(translateTypographicText(raw))
      .replace(/_/g, ' ')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd');
    if (featureKey === 'education.qualification_level') {
      if (
        cleaned === "bachelor's degree" ||
        cleaned === 'bachelor degree' ||
        cleaned === 'bachelors degree' ||
        cleaned === 'dai hoc' ||
        cleaned === 'cu nhan' ||
        cleaned === 'university degree'
      ) {
        return 'university';
      }
      if (
        cleaned === "master's degree" ||
        cleaned === 'master degree' ||
        cleaned === 'phd' ||
        cleaned === 'doctorate' ||
        cleaned === 'thac si' ||
        cleaned === 'tien si' ||
        cleaned === 'sau dai hoc'
      ) {
        return 'postgraduate';
      }
      if (
        cleaned === 'cao dang/dai hoc' ||
        cleaned === 'cao dang / dai hoc' ||
        cleaned === 'college or university' ||
        cleaned === 'associate degree' ||
        cleaned === 'cao dang'
      ) {
        return 'college';
      }
    }
    if (featureKey === 'experience.accepted_contexts') {
      if (
        cleaned.includes('completed product') ||
        cleaned.includes('san pham hoan chinh') ||
        cleaned === 'personal project' ||
        cleaned === 'side project' ||
        cleaned === 'du an ca nhan'
      ) {
        return 'personal_project';
      }
    }
    return raw;
  };

  if (typeof value === 'string') {
    return normalizeSingle(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? normalizeSingle(item) : item));
  }
  return value;
}

// Phân giải các mã trường đa cơ sở (INST_AMBIG_*) về mã cơ sở chính xác nếu văn bản nguồn nêu rõ TP.HCM / Hà Nội / Đà Nẵng.
function disambiguateAmbiguousInstitution(
  canonicalId: string | null,
  contextText: string,
  kbService: KbLoaderService,
): string | null {
  if (!canonicalId) {
    return null;
  }
  let target: string | null = null;
  if (canonicalId === 'INST_AMBIG_BACH_KHOA') {
    if (/(tp\.?\s*hcm|hcmut|đhqg[\s-]*hcm|quốc gia tp\.?\s*hcm|bách khoa tp)/i.test(contextText)) {
      target = 'INST_HCMUT';
    } else if (/(hà nội|hust|bách khoa hà nội)/i.test(contextText)) {
      target = 'INST_HUST';
    } else if (/(đà nẵng|dut|đh đà nẵng|bách khoa đà nẵng)/i.test(contextText)) {
      target = 'INST_DUT';
    }
  } else if (canonicalId === 'INST_AMBIG_CONG_NGHIEP') {
    if (/(tp\.?\s*hcm|iuh|công nghiệp tp)/i.test(contextText)) {
      target = 'INST_IUH';
    } else if (/(hà nội|haui|công nghiệp hà nội)/i.test(contextText)) {
      target = 'INST_HAUI';
    }
  } else if (canonicalId === 'INST_AMBIG_GTVT') {
    if (/(tp\.?\s*hcm|uth|gtvt tp)/i.test(contextText)) {
      target = 'INST_UTH';
    } else if (/(hà nội|utc|gtvt hà nội)/i.test(contextText)) {
      target = 'INST_UTC';
    }
  }

  if (target && kbService.validateCanonicalIdForFeature('education.institutions', target)) {
    return target;
  }
  return canonicalId;
}

// Kiểm tra giá trị `allowedValues` khi feature có tập enum cố định trong Knowledge Base.
function checkEnumValueValid(
  kbService: KbLoaderService,
  featureKey: string,
  value: unknown,
): boolean {
  const fdef = kbService.getFeature(featureKey);
  if (!fdef || !fdef.allowedValues) {
    return true;
  }
  if (kbService.isAllowedValue(featureKey, value)) {
    return true;
  }
  if (typeof value === 'string' && kbService.resolveCanonicalId(featureKey, value) !== null) {
    return true;
  }
  const allowedSet = new Set(fdef.allowedValues);
  if (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
      (item) =>
        typeof item === 'string' &&
        (allowedSet.has(item) || kbService.resolveCanonicalId(featureKey, item) !== null),
    )
  ) {
    return true;
  }
  return false;
}

// Tách từ chữ/số dài >= 2 ký tự để so khớp tên thực thể với alias trong Knowledge Base.
function tokenizeAlnum(text: string): Set<string> {
  const norm = normalizeLookupText(text);
  const tokens = norm.match(/[0-9a-zA-Z\u00C0-\u1EF9]+/g) ?? [];
  return new Set(tokens.filter((tok) => tok.length >= 2));
}

// Xác minh `canonicalId` do LLM gán thực sự phù hợp với giá trị trích xuất, chặn gán nhầm hãng/công cụ.
function isCanonicalIdConsistentWithValue(
  kbService: KbLoaderService,
  featureKey: string,
  canonicalId: string,
  value: unknown,
): boolean {
  if (!STRICT_ENTITY_FEATURES.has(featureKey) || ALLOW_BROAD_MATCH_CIDS.has(canonicalId)) {
    return true;
  }
  const entry = kbService.getTaxonomyForFeature(featureKey).get(canonicalId);
  if (!entry) {
    return false;
  }
  const rawNames = extractRawNamesForResolution(value);
  if (rawNames.length === 0) {
    return true;
  }

  const knownForms = [entry.labelVi, entry.labelEn, ...entry.aliases];
  const knownTokens = new Set<string>();
  const normForms: string[] = [];
  for (const form of knownForms) {
    const nf = normalizeLookupText(form);
    if (nf) {
      normForms.push(nf);
      for (const tok of tokenizeAlnum(nf)) {
        knownTokens.add(tok);
      }
    }
  }

  for (const rawName of rawNames) {
    if (kbService.resolveCanonicalId(featureKey, rawName) === canonicalId) {
      return true;
    }
    const normRaw = normalizeLookupText(rawName);
    // Chấp nhận viết tắt 'AI' (Adobe Illustrator) khi LLM đã chủ động gán TOOL_ADOBE.
    if (canonicalId === 'TOOL_ADOBE' && normRaw === 'ai') {
      return true;
    }
    if (normForms.some((nf) => nf.includes(normRaw) || normRaw.includes(nf))) {
      return true;
    }
    const rawTokens = tokenizeAlnum(rawName);
    for (const rt of rawTokens) {
      if (knownTokens.has(rt)) {
        return true;
      }
      // Hỗ trợ khớp gốc từ tiếng Anh tương đồng (ví dụ Electronic <-> Electronics).
      if (rt.length >= 5) {
        const prefix = rt.slice(0, 5);
        for (const kt of knownTokens) {
          if (kt.length >= 5 && (kt.startsWith(prefix) || rt.startsWith(kt.slice(0, 5)))) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

// Nhận diện fact đại diện cho nhánh 'tương đương' / 'or equivalent' trong một nhóm lựa chọn.
function isEquivPlaceholderFact(fact: ExtractedFact): boolean {
  if (fact.state === 'unresolved') {
    return true;
  }
  const q = normalizeLookupText(fact.source.quote);
  if (q === 'or equivalent' || q === 'hoặc tương đương' || q === 'tương đương' || q === 'equivalent') {
    return true;
  }
  for (const rn of extractRawNamesForResolution(fact.value)) {
    const normRn = normalizeLookupText(rn);
    if (
      normRn === 'or equivalent' ||
      normRn === 'hoặc tương đương' ||
      normRn === 'tương đương' ||
      normRn === 'equivalent' ||
      normRn === 'scripting tương đương'
    ) {
      return true;
    }
  }
  return false;
}

// Làm sạch đồ thị nhóm: tách nhóm tương đương hỗn hợp, cắt chu trình DFS 3 màu, loại nhóm rỗng và đồng bộ parentGroupId.
function cleanGroupGraph(
  rawGroups: unknown[],
  validFactIds: Set<string>,
  warnings: string[],
  factsById: Map<string, ExtractedFact>,
): { cleanedGroups: ExtractedGroup[]; parentMap: Map<string, string> } {
  const groupsMap = new Map<string, ExtractedGroup>();
  const orderedIds: string[] = [];

  for (const rawGrp of rawGroups) {
    if (rawGrp === null || typeof rawGrp !== 'object' || Array.isArray(rawGrp)) {
      warnings.push("Bỏ qua một phần tử group thiếu trường 'id' hợp lệ.");
      continue;
    }
    const obj = rawGrp as Record<string, unknown>;
    if (!obj.id) {
      warnings.push("Bỏ qua một phần tử group thiếu trường 'id' hợp lệ.");
      continue;
    }
    const gid = String(obj.id);
    const op = String(obj.operator ?? 'AND');
    if (!VALID_GROUP_OPERATORS.has(op)) {
      warnings.push(
        `Group '${gid}' có operator '${op}' không hợp lệ; giữ nguyên để người dùng rà soát.`,
      );
    }
    const rawMembers = obj.member_ids ?? obj.memberIds;
    const memberIds = Array.isArray(rawMembers)
      ? rawMembers.filter((m) => m !== null && m !== undefined).map((m) => String(m))
      : [];
    const rawParent = obj.parent_group_id ?? obj.parentGroupId;
    const notes = typeof obj.notes === 'string' ? obj.notes : undefined;

    groupsMap.set(gid, {
      id: gid,
      parentGroupId: rawParent ? String(rawParent) : null,
      operator: op,
      memberIds,
      ...(notes !== undefined ? { notes } : {}),
    });
    orderedIds.push(gid);
  }

  // Tách tự động nếu LLM đặt nhầm cả phương án cụ thể lẫn nhánh tương đương trực tiếp dưới EQUIVALENCE_UNRESOLVED.
  for (const gid of [...orderedIds]) {
    const grp = groupsMap.get(gid);
    if (!grp || grp.operator !== 'EQUIVALENCE_UNRESOLVED') {
      continue;
    }
    const concreteMembers: string[] = [];
    const equivMembers: string[] = [];
    for (const mid of grp.memberIds) {
      const fobj = factsById.get(mid);
      if (fobj && isEquivPlaceholderFact(fobj)) {
        equivMembers.push(mid);
      } else {
        concreteMembers.push(mid);
      }
    }
    if (concreteMembers.length > 0 && equivMembers.length > 0) {
      let subId = `${gid}_equiv`;
      while (groupsMap.has(subId)) {
        subId = `${subId}_sub`;
      }
      grp.operator = 'OR';
      grp.memberIds = [...concreteMembers, subId];
      groupsMap.set(subId, {
        id: subId,
        parentGroupId: gid,
        operator: 'EQUIVALENCE_UNRESOLVED',
        memberIds: equivMembers,
        notes: 'Nhánh tương đương được tách tự động từ nhóm hỗn hợp.',
      });
      orderedIds.push(subId);
      warnings.push(
        `Group '${gid}': tự tách nhánh tương đương [${equivMembers.join(', ')}] vào nhóm con '${subId}' (EQUIVALENCE_UNRESOLVED) dưới nhóm cha OR.`,
      );
    } else if (concreteMembers.length >= 2 && equivMembers.length === 0) {
      grp.operator = 'OR';
      warnings.push(
        `Group '${gid}': chỉ chứa các lựa chọn cụ thể [${concreteMembers.join(', ')}] không có nhánh unresolved, chuyển toán tử về 'OR'.`,
      );
    }
  }

  // Cắt vòng lặp (cycle) giữa các group bằng DFS 3 màu (0: chưa thăm, 1: đang thăm, 2: xong).
  const color = new Map<string, number>();
  for (const gid of orderedIds) {
    color.set(gid, 0);
  }

  const dfsBreak = (gid: string): void => {
    color.set(gid, 1);
    const grp = groupsMap.get(gid);
    if (!grp) {
      color.set(gid, 2);
      return;
    }
    const cleanMembers: string[] = [];
    for (const mid of grp.memberIds) {
      if (groupsMap.has(mid)) {
        const midColor = color.get(mid) ?? 0;
        if (midColor === 1) {
          warnings.push(
            `Phát hiện và cắt cạnh tạo chu trình trong cây nhóm: '${gid}' -> '${mid}'.`,
          );
          continue;
        }
        if (midColor === 0) {
          dfsBreak(mid);
        }
      }
      cleanMembers.push(mid);
    }
    grp.memberIds = cleanMembers;
    color.set(gid, 2);
  };

  for (const gid of orderedIds) {
    if (color.get(gid) === 0) {
      dfsBreak(gid);
    }
  }

  // Lặp loại bỏ tham chiếu không tồn tại và các nhóm trở thành rỗng cho tới khi đồ thị ổn định.
  let changed = true;
  while (changed) {
    changed = false;
    const survivingIds = new Set<string>([...validFactIds, ...groupsMap.keys()]);
    for (const gid of [...groupsMap.keys()]) {
      const grp = groupsMap.get(gid);
      if (!grp) {
        continue;
      }
      const oldMembers = grp.memberIds;
      const newMembers = oldMembers.filter((m) => survivingIds.has(m));
      if (newMembers.length !== oldMembers.length) {
        const removed = oldMembers.filter((m) => !survivingIds.has(m)).sort();
        warnings.push(
          `Group '${gid}' đã bỏ tham chiếu không còn hợp lệ: [${removed.join(', ')}].`,
        );
        grp.memberIds = newMembers;
        changed = true;
      }
      if (grp.memberIds.length === 0) {
        warnings.push(
          `Loại bỏ group rỗng '${gid}' sau khi lọc hallucination/tham chiếu gãy.`,
        );
        groupsMap.delete(gid);
        changed = true;
      }
    }
  }

  // Khôi phục đối xứng parentGroupId cho từng thành viên còn sống.
  const parentMap = new Map<string, string>();
  for (const gid of orderedIds) {
    const grp = groupsMap.get(gid);
    if (!grp) {
      continue;
    }
    for (const mid of grp.memberIds) {
      parentMap.set(mid, gid);
    }
  }

  const cleanedGroups: ExtractedGroup[] = [];
  for (const gid of orderedIds) {
    const grp = groupsMap.get(gid);
    if (!grp) {
      continue;
    }
    grp.parentGroupId = parentMap.get(gid) ?? null;
    cleanedGroups.push(grp);
  }

  return { cleanedGroups, parentMap };
}

/**
 * Hậu kiểm toàn diện phản hồi bóc tách JD từ LLM theo Knowledge Base, schema và quy tắc nghiệp vụ.
 *
 * Bảo đảm không có fact nào bịa trích dẫn (chặn qua `findQuoteSpan`), quy chuẩn `feature_key`
 * lệch tên, xác minh enum/canonical_id, gắn cờ `unresolved`/`ambiguous` và làm sạch cây nhóm.
 */
export function postprocessJdExtraction(
  rawLlmOutput: string,
  jdText: string,
  kbService: KbLoaderService,
  jobMetadata?: Record<string, unknown>,
  metaInfo?: Record<string, unknown>,
): JdExtractionResult {
  const warnings: string[] = [];
  const rejectedHallucinations: RejectedHallucination[] = [];
  const baseMeta: Record<string, unknown> = { ...(metaInfo ?? {}) };
  if (baseMeta.kb_version === undefined) {
    baseMeta.kb_version = kbService.getKbVersion();
  }

  let payload: Record<string, unknown>;
  try {
    payload = parseLlmJsonPayload(rawLlmOutput);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      status: 'extraction_failed',
      errorCode: 'invalid_json',
      errorMessage: `Không parse được JSON từ đầu ra LLM: ${msg}`,
      metadata: baseMeta,
      sections: [],
      facts: [],
      groups: [],
      rejectedHallucinations: [],
      warnings,
    };
  }

  const rawFacts = payload.facts;
  const rawGroups =
    payload.groups === undefined || payload.groups === null ? [] : payload.groups;
  if (!Array.isArray(rawFacts) || !Array.isArray(rawGroups)) {
    return {
      status: 'extraction_failed',
      errorCode: 'invalid_payload_schema',
      errorMessage: "JSON bóc tách thiếu mảng 'facts' hoặc 'groups' hợp lệ.",
      metadata: baseMeta,
      sections: [],
      facts: [],
      groups: [],
      rejectedHallucinations: [],
      warnings,
    };
  }

  if (payload.job_id && !baseMeta.job_id) {
    baseMeta.job_id = payload.job_id;
  }

  // Xây dựng bảng nguồn văn bản cho phép đối chiếu trích dẫn (full_text + các trường metadata gốc).
  const sourceTexts = new Map<string, string>([['full_text', jdText]]);
  if (jobMetadata) {
    for (const [mkey, mval] of Object.entries(jobMetadata)) {
      if (typeof mval === 'string' && mval) {
        sourceTexts.set(mkey, mval);
      } else if (Array.isArray(mval)) {
        const joined = mval
          .filter((x) => x !== null && x !== undefined)
          .map((x) => String(x))
          .join(', ');
        if (joined) {
          sourceTexts.set(mkey, joined);
        }
      }
    }
  }

  const verifiedFacts: ExtractedFact[] = [];
  const seenFactIds = new Set<string>();

  for (let idx = 0; idx < rawFacts.length; idx++) {
    const rawFact = rawFacts[idx];
    if (rawFact === null || typeof rawFact !== 'object' || Array.isArray(rawFact)) {
      rejectedHallucinations.push({
        factId: `idx_${idx}`,
        reason: 'invalid_fact_object',
        rawFact,
      });
      continue;
    }

    const rf = rawFact as Record<string, unknown>;
    let fid = String(rf.id || `f_auto_${idx}`);
    if (seenFactIds.has(fid)) {
      fid = `${fid}_${idx}`;
    }
    seenFactIds.add(fid);

    let fkey = String(rf.feature_key ?? rf.featureKey ?? '');
    let presetCid: string | null = null;
    if (fkey === 'soft_skills.growth' || fkey === 'soft_skills.growth_mindset') {
      // Quy đổi feature_key lệch tên thường gặp về soft_skills.core thay vì loại bỏ ý hợp lệ.
      warnings.push(
        `Fact '${fid}': quy đổi feature_key '${fkey}' -> 'soft_skills.core' (SOFT_GROWTH_MINDSET).`,
      );
      fkey = 'soft_skills.core';
      presetCid = 'SOFT_GROWTH_MINDSET';
    } else if (fkey === 'experience.projects') {
      // Quy đổi feature_key lệch tên thường gặp về evidence.projects để giữ thông tin dự án.
      warnings.push(
        `Fact '${fid}': quy đổi feature_key 'experience.projects' -> 'evidence.projects'.`,
      );
      fkey = 'evidence.projects';
    }

    if (!kbService.isValidFeatureKey(fkey)) {
      rejectedHallucinations.push({
        factId: fid,
        reason: 'unknown_feature_key',
        detail: `feature_key '${fkey}' không tồn tại trong ${kbService.getFeatureCount()} features.`,
        rawFact,
      });
      continue;
    }

    const src =
      rf.source !== null && typeof rf.source === 'object' && !Array.isArray(rf.source)
        ? (rf.source as Record<string, unknown>)
        : {};
    let quote = String(src.quote ?? '');
    const fieldName = String(src.field ?? 'full_text');

    // Chuẩn hóa quote dạng JSON '"deadline_at": "2026-..."' thành chuỗi thời gian trần để đối chiếu metadata.
    if (fkey === 'job.deadline') {
      const mDl = quote.trim().match(/^"?deadline_at"?\s*:\s*"([^"]+)"\s*$/);
      if (mDl) {
        quote = mDl[1];
      }
    }

    // Ưu tiên khớp trên jdText đầy đủ, sau đó mới thử field metadata đích nếu có.
    let span = findQuoteSpan(jdText, quote);
    let resolvedField = 'full_text';
    let matchedHaystack = jdText;

    const targetFieldText = sourceTexts.get(fieldName);
    if (span === null && targetFieldText && fieldName !== 'full_text') {
      span = findQuoteSpan(targetFieldText, quote);
      resolvedField = fieldName;
      matchedHaystack = targetFieldText;
    }
    if (span === null) {
      for (const [altField, altText] of sourceTexts.entries()) {
        if (altField === 'full_text') {
          continue;
        }
        const altSpan = findQuoteSpan(altText, quote);
        if (altSpan !== null) {
          span = altSpan;
          resolvedField = altField;
          matchedHaystack = altText;
          break;
        }
      }
    }

    if (span === null) {
      rejectedHallucinations.push({
        factId: fid,
        reason: 'quote_not_found_in_source',
        detail: 'Trích dẫn không tồn tại nguyên văn trong văn bản JD/metadata.',
        rawFact,
      });
      continue;
    }

    quote = matchedHaystack.slice(span[0], span[1]);

    // Xác định state trước khi kiểm tra enum để không bác bỏ oan các fact 'unresolved'/'ambiguous' hoặc cụm 'equivalent'.
    const rawState = String(rf.state || 'extracted');
    let state: FactState =
      rawState === 'extracted' || rawState === 'unresolved' || rawState === 'ambiguous'
        ? rawState
        : 'extracted';

    let val = rf.value;
    if (state === 'extracted' && isEquivalentPlaceholderValue(val)) {
      state = 'unresolved';
    }
    if (state === 'extracted') {
      val = normalizeExtractedEnumValue(fkey, val);
      if (!checkEnumValueValid(kbService, fkey, val)) {
        rejectedHallucinations.push({
          factId: fid,
          reason: 'invalid_enum_value',
          detail: `Giá trị ${JSON.stringify(val)} không hợp lệ với enum của '${fkey}'.`,
          rawFact,
        });
        continue;
      }
    }

    // Chuẩn hóa canonicalId chỉ trong phạm vi đúng featureKey và khớp tên thực thể.
    const rawCidVal = rf.canonical_id ?? rf.canonicalId;
    let candCid: string | null =
      rawCidVal !== undefined && rawCidVal !== null && String(rawCidVal) !== ''
        ? String(rawCidVal)
        : presetCid;

    if (candCid !== null && !kbService.validateCanonicalIdForFeature(fkey, candCid)) {
      // Không ghi cảnh báo thừa khi LLM gắn LANG_* lên languages.usage (vốn dùng taxonomy ở languages.names).
      if (!(fkey === 'languages.usage' && candCid.startsWith('LANG_'))) {
        warnings.push(
          `Fact '${fid}': canonical_id '${candCid}' không thuộc '${fkey}', tự tra cứu lại từ value.`,
        );
      }
      candCid = null;
    } else if (candCid !== null && !isCanonicalIdConsistentWithValue(kbService, fkey, candCid, val)) {
      warnings.push(
        `Fact '${fid}': tên ${JSON.stringify(val)} không khớp alias của '${candCid}', tự tra cứu lại hoặc đặt về null.`,
      );
      candCid = null;
    }

    let resolvedCid: string | null = candCid;
    if (resolvedCid === null) {
      for (const rawName of extractRawNamesForResolution(val)) {
        const hit = kbService.resolveCanonicalId(fkey, rawName);
        if (hit !== null) {
          resolvedCid = hit;
          break;
        }
        const enumHit = ENUM_TO_CANONICAL_HINTS.get(
          `${fkey}::${normalizeLookupText(rawName)}`,
        );
        if (enumHit && kbService.validateCanonicalIdForFeature(fkey, enumHit)) {
          resolvedCid = enumHit;
          break;
        }
      }
    }

    const combinedText = `${quote} ${typeof val === 'string' ? val : ''}`;
    if (fkey === 'education.institutions') {
      resolvedCid = disambiguateAmbiguousInstitution(resolvedCid, combinedText, kbService);
    }

    const scoringRole = kbService.getScoringRole(fkey);
    let importanceStr = String(rf.importance || 'unspecified');
    if (!VALID_IMPORTANCE_VALUES.has(importanceStr)) {
      warnings.push(
        `Fact '${fid}' có importance '${importanceStr}' không hợp lệ -> đưa về 'unspecified'.`,
      );
      importanceStr = 'unspecified';
    }
    let importance = importanceStr as ImportanceLevel;

    // Nhóm không chấm điểm (job_context_only / source_record_only) và kinh nghiệm not_required luôn đưa về unspecified.
    if (
      (scoringRole === 'job_context_only' || scoringRole === 'source_record_only') &&
      importance !== 'unspecified'
    ) {
      importance = 'unspecified';
    }
    if (
      fkey === 'experience.duration' &&
      val !== null &&
      typeof val === 'object' &&
      !Array.isArray(val) &&
      (val as Record<string, unknown>).requirement_mode === 'not_required'
    ) {
      importance = 'unspecified';
    }
    // Hạ trần kỹ năng mềm giữ lại xuống tối đa 'preferred' (×1) để đồng bộ nhãn DB/UI với công thức chấm điểm mới.
    if (fkey.startsWith('soft_skills.') && importance === 'required') {
      importance = 'preferred';
    }

    const qualifiers: Record<string, unknown> =
      rf.qualifiers !== null && typeof rf.qualifiers === 'object' && !Array.isArray(rf.qualifiers)
        ? { ...(rf.qualifiers as Record<string, unknown>) }
        : {};

    // Quy tắc cứng bảo toàn ngữ nghĩa: chặn tự suy diễn trường top / trường mơ hồ / quy đổi chứng chỉ.
    if (LEADING_UNI_RE.test(combinedText)) {
      state = 'unresolved';
      if (qualifiers.reason === undefined) {
        qualifiers.reason =
          "JD dùng khái niệm xếp hạng trường mơ hồ ('leading/top universities') nhưng không liệt kê tên trường.";
      }
      if (fkey === 'education.institution_group' && resolvedCid === null) {
        resolvedCid = 'INST_GRP_PRESTIGE';
      }
    }

    if (fkey === 'education.institutions') {
      for (const { pattern, campusPattern, reason } of AMBIGUOUS_UNI_PATTERNS) {
        if (pattern.test(combinedText) && !campusPattern.test(combinedText)) {
          state = 'ambiguous';
          if (qualifiers.reason === undefined) {
            qualifiers.reason = reason;
          }
          break;
        }
      }
    }

    if (/\b(or equivalent|hoặc tương đương)\b/i.test(quote.trim())) {
      const normQuote = normalizeLookupText(quote);
      const isSingleEquivObj =
        Array.isArray(val) &&
        val.length === 1 &&
        val[0] !== null &&
        typeof val[0] === 'object' &&
        ['or equivalent', 'hoặc tương đương'].includes(
          normalizeLookupText(String((val[0] as Record<string, unknown>).name ?? '')),
        );
      if (normQuote === 'or equivalent' || normQuote === 'hoặc tương đương' || isSingleEquivObj) {
        state = 'unresolved';
        if (qualifiers.reason === undefined) {
          qualifiers.reason =
            "Nhánh 'or equivalent' cần bảng quy đổi chính thức hoặc xác nhận từ người dùng.";
        }
      }
    }

    // Kiểm tra và làm sạch hai trường tùy chọn `title_vi`/`desc_vi` từ LLM (chấp nhận cả snake_case lẫn camelCase).
    // Cắt giới hạn 80/320 ký tự để tránh câu quá dài làm phình thẻ yêu cầu hoặc tràn cột hiển thị.
    const rawParent = rf.parent_group_id ?? rf.parentGroupId;
    const rawTitleVi = rf.title_vi ?? rf.titleVi;
    const rawDescVi = rf.desc_vi ?? rf.descVi;
    const titleVi =
      typeof rawTitleVi === 'string' && rawTitleVi.trim()
        ? rawTitleVi.trim().slice(0, 80)
        : null;
    const descVi =
      typeof rawDescVi === 'string' && rawDescVi.trim()
        ? rawDescVi.trim().slice(0, 320)
        : null;

    verifiedFacts.push({
      id: fid,
      featureKey: fkey,
      scoringRole,
      value: val,
      canonicalId: resolvedCid,
      operator: String(rf.operator || 'unspecified'),
      importance,
      state,
      parentGroupId: rawParent ? String(rawParent) : null,
      titleVi,
      descVi,
      qualifiers: Object.keys(qualifiers).length > 0 ? qualifiers : null,
      source: {
        field: resolvedField,
        section: String(src.section || 'unspecified'),
        quote,
        start: span[0],
        end: span[1],
      },
    });
  }

  const validFactIds = new Set(verifiedFacts.map((f) => f.id));
  const factsById = new Map(verifiedFacts.map((f) => [f.id, f]));
  const { cleanedGroups, parentMap } = cleanGroupGraph(
    rawGroups,
    validFactIds,
    warnings,
    factsById,
  );

  // Đồng bộ lại parentGroupId trên facts theo danh sách groups đã lọc sạch.
  for (const fact of verifiedFacts) {
    const parentGid = parentMap.get(fact.id);
    if (parentGid !== undefined) {
      fact.parentGroupId = parentGid;
    } else if (fact.parentGroupId !== null) {
      warnings.push(
        `Fact '${fact.id}' từng trỏ tới group '${fact.parentGroupId}' nhưng group này không tồn tại/đã bị loại.`,
      );
      fact.parentGroupId = null;
    }
  }

  const sections: JdSectionInfo[] = Array.isArray(payload.sections)
    ? payload.sections
        .filter((s): s is Record<string, unknown> => s !== null && typeof s === 'object' && !Array.isArray(s))
        .map((s) => ({
          id: String(s.id ?? ''),
          kind: String(s.kind ?? ''),
          heading: String(s.heading ?? ''),
        }))
    : [];

  return {
    status: 'ok',
    metadata: baseMeta,
    sections,
    facts: verifiedFacts,
    groups: cleanedGroups,
    rejectedHallucinations,
    warnings,
  };
}

// ============================================================================
// 6. GOM NHÓM ĐƠN VỊ YÊU CẦU THEO BR-JM-02 (OR / EXAMPLE / AND / SINGLE)
// ============================================================================

/**
 * Gom `scorable` facts thành danh sách `RequirementUnit` chuẩn bị lưu vào DB và chấm điểm (BR-JM-02).
 *
 * Quy tắc:
 * - Các fact có `scoringRole` là `job_context_only`/`source_record_only` hoặc `state` là `unresolved`/`ambiguous`
 *   được tách sang `excluded` (không đưa vào công thức tính điểm).
 * - Nhóm `OR` và `EXAMPLE` cấp ngoài gom toàn bộ nhánh con thành 1 `RequirementUnit` (`dbLogicOperator = 'OR'`,
 *   `members.length >= 1`), tính theo nhánh đáp ứng tốt nhất trong CV.
 * - Các fact độc lập hoặc thuộc nhóm `AND` tách thành từng `RequirementUnit` riêng (`dbLogicOperator = 'SINGLE'`
 *   hoặc `'AND'`).
 */
export function buildRequirementUnits(
  jdResult: JdExtractionResult,
  kbService: KbLoaderService,
): {
  units: RequirementUnit[];
  excluded: Array<{ fact: ExtractedFact; excludeReason: string }>;
} {
  const facts = Array.isArray(jdResult.facts) ? jdResult.facts : [];
  const groups = Array.isArray(jdResult.groups) ? jdResult.groups : [];
  const { scorable, excluded } = filterScorableFacts(facts, kbService);

  const scorableById = new Map<string, ExtractedFact>();
  for (const fact of scorable) {
    if (fact.id) {
      scorableById.set(fact.id, fact);
    }
  }

  const groupById = new Map<string, ExtractedGroup>();
  for (const grp of groups) {
    if (grp.id) {
      groupById.set(grp.id, grp);
    }
  }

  // Đệ quy thu thập toàn bộ fact chấm điểm được bên dưới một nhóm OR/EXAMPLE (có chống lặp vô hạn).
  const collectGroupFacts = (groupId: string, visited: Set<string>): ExtractedFact[] => {
    if (visited.has(groupId)) {
      return [];
    }
    const grp = groupById.get(groupId);
    if (!grp) {
      return [];
    }
    visited.add(groupId);
    const collected: ExtractedFact[] = [];
    for (const mid of grp.memberIds) {
      const factHit = scorableById.get(mid);
      if (factHit) {
        collected.push(factHit);
      } else if (groupById.has(mid)) {
        collected.push(...collectGroupFacts(mid, visited));
      }
    }
    return collected;
  };

  const units: RequirementUnit[] = [];
  const consumedFactIds = new Set<string>();

  // Ưu tiên gom nhóm OR / EXAMPLE cấp ngoài trước để không tách trùng các nhánh thành viên.
  for (const g of groups) {
    const op = String(g.operator ?? '');
    if (op !== 'OR' && op !== 'EXAMPLE') {
      continue;
    }
    const parentOp = g.parentGroupId
      ? String(groupById.get(g.parentGroupId)?.operator ?? '')
      : '';
    if (parentOp === 'OR' || parentOp === 'EXAMPLE') {
      continue;
    }

    const memberFacts = collectGroupFacts(g.id, new Set());
    let freshMembers = memberFacts.filter((f) => !consumedFactIds.has(f.id));
    if (freshMembers.length < 2 && op === 'OR') {
      freshMembers = memberFacts;
    }
    if (freshMembers.length === 0) {
      continue;
    }

    for (const f of freshMembers) {
      consumedFactIds.add(f.id);
    }

    // Importance giữ mức cao nhất có mặt ở thành viên nhưng không tự nâng unspecified thành required.
    const impSet = new Set(freshMembers.map((f) => f.importance));
    const groupImp: ImportanceLevel = impSet.has('required')
      ? 'required'
      : impSet.has('preferred')
        ? 'preferred'
        : 'unspecified';

    const firstFact = freshMembers[0];
    const firstSrc = firstFact.source;
    const memberConcise = freshMembers.map((f) =>
      buildConciseTitleAndDescription({
        rawSummary: formatFactSummary(f.value, f.featureKey),
        value: f.value,
        featureKey: f.featureKey,
        canonicalId: f.canonicalId,
        titleVi: f.titleVi,
        descVi: f.descVi,
        kbService,
      }),
    );
    // Với nhóm OR/EXAMPLE, chỉ hiển thị tối đa 3 nhánh tiêu đề ngắn rồi gom phần còn lại thành `(+N)`.
    // Gộp tối đa 2 mô tả khác nhau làm `groupDesc` để giữ ngữ cảnh mà không kéo dài thẻ.
    const maxVisibleBranches = 3;
    const labelParts = memberConcise.slice(0, maxVisibleBranches).map((c) => c.title);
    const suffix =
      freshMembers.length > maxVisibleBranches
        ? ` (+${freshMembers.length - maxVisibleBranches})`
        : '';
    const joiner = op === 'OR' ? ' HOẶC ' : ' · ';
    const prefix = op === 'EXAMPLE' ? '[Ví dụ] ' : '[Hoặc] ';
    const distinctDescs = Array.from(
      new Set(
        memberConcise
          .map((c) => c.description)
          .filter((d): d is string => Boolean(d && d.trim())),
      ),
    );
    const groupDesc =
      distinctDescs.length > 0 ? distinctDescs.slice(0, 2).join(' ') : null;

    // Ưu tiên trích dẫn nguyên văn của nhánh đầu tiên để span khớp với JD gốc; chỉ fallback notes khi thiếu quote.
    const hasVerbatimQuote = Boolean(firstSrc?.quote);
    const jdQuote = hasVerbatimQuote ? firstSrc.quote : g.notes || null;
    const jdSpanStart =
      hasVerbatimQuote && Number.isInteger(firstSrc.start) && firstSrc.start >= 0
        ? firstSrc.start
        : null;
    const jdSpanEnd =
      hasVerbatimQuote &&
      jdSpanStart !== null &&
      Number.isInteger(firstSrc.end) &&
      firstSrc.end >= jdSpanStart
        ? firstSrc.end
        : null;

    units.push({
      unitId: g.id,
      unitType: 'group',
      groupOperator: op,
      dbLogicOperator: 'OR',
      category: mapFeatureKeyToCategory(firstFact.featureKey),
      featureKey: firstFact.featureKey,
      displayLabel: `${prefix}${labelParts.join(joiner)}${suffix}`,
      requirementDescription: groupDesc,
      jdSection: firstSrc?.section || null,
      jdQuote,
      jdSpanStart,
      jdSpanEnd,
      importance: groupImp,
      members: freshMembers,
      value: firstFact.value,
    });
  }

  // Các scorable fact còn lại (độc lập hoặc thành viên AND) đánh giá từng mục.
  for (const fact of scorable) {
    if (consumedFactIds.has(fact.id)) {
      continue;
    }
    const parentGrp = fact.parentGroupId ? groupById.get(fact.parentGroupId) : undefined;
    const dbOp = mapGroupOperatorToDb(parentGrp?.operator);
    const src = fact.source;
    const jdSpanStart =
      src && Number.isInteger(src.start) && src.start >= 0 ? src.start : null;
    const jdSpanEnd =
      src && jdSpanStart !== null && Number.isInteger(src.end) && src.end >= jdSpanStart
        ? src.end
        : null;

    const concise = buildConciseTitleAndDescription({
      rawSummary: formatFactSummary(fact.value, fact.featureKey),
      value: fact.value,
      featureKey: fact.featureKey,
      canonicalId: fact.canonicalId,
      titleVi: fact.titleVi,
      descVi: fact.descVi,
      kbService,
    });

    units.push({
      unitId: fact.id || `unit_${units.length + 1}`,
      unitType: 'fact',
      groupOperator: null,
      dbLogicOperator: dbOp,
      category: mapFeatureKeyToCategory(fact.featureKey),
      featureKey: fact.featureKey,
      displayLabel: concise.title,
      requirementDescription: concise.description,
      jdSection: src?.section || null,
      jdQuote: src?.quote || null,
      jdSpanStart,
      jdSpanEnd,
      importance: fact.importance,
      members: [fact],
      value: fact.value,
    });
  }

  return { units, excluded };
}

// ============================================================================
// 7. HẬU KIỂM HỒ SƠ CV TỪ LLM (PORT TỪ cv_matcher.py)
// ============================================================================

// Chuẩn hóa phân vùng CV về một trong 7 giá trị hợp lệ của CvSection.
export function normalizeCvSection(rawSection: unknown, fallback: CvSection = 'other'): CvSection {
  if (typeof rawSection === 'string') {
    const trimmed = rawSection.trim();
    if (VALID_CV_SECTIONS.has(trimmed)) {
      return trimmed as CvSection;
    }
  }
  return fallback;
}

/**
 * Hậu kiểm phản hồi bóc tách hồ sơ CV từ LLM thành `CvProfile` chuẩn `types.ts`.
 *
 * Bảo đảm mọi trích dẫn (`specializations`, `education`, `languageCerts`, `skills`, `achievementsAndCerts`)
 * đều tồn tại nguyên văn trong `cvText` kèm `spanStart`/`spanEnd` chính xác và `canonicalId` thuộc đúng `featureKey`.
 */
export function postprocessCvExtraction(
  rawLlmOutput: string,
  cvText: string,
  kbService: KbLoaderService,
): CvProfile {
  const parsed = parseLlmJsonPayload(rawLlmOutput);

  // 1. Hậu kiểm chuyên môn định hướng (SPEC_*).
  const specializations: CvQuotedItem[] = [];
  const seenSpecs = new Set<string>();
  const rawSpecs = Array.isArray(parsed.specializations) ? parsed.specializations : [];
  for (const item of rawSpecs) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      continue;
    }
    const obj = item as Record<string, unknown>;
    const verified = verifyQuoteInSource(cvText, obj.quote);
    if (!verified) {
      continue;
    }
    const rawCid = obj.canonical_id ?? obj.canonicalId;
    const rawCidStr = rawCid ? String(rawCid) : null;
    const cid =
      rawCidStr && kbService.validateCanonicalIdForFeature('job.specializations', rawCidStr)
        ? rawCidStr
        : kbService.resolveCanonicalId(
            'job.specializations',
            String(obj.label_en ?? obj.labelEn ?? obj.label_vi ?? obj.labelVi ?? ''),
          );
    if (!cid || seenSpecs.has(cid)) {
      continue;
    }
    seenSpecs.add(cid);
    const entry = kbService.getTaxonomyForFeature('job.specializations').get(cid);
    specializations.push({
      canonicalId: cid,
      labelVi: entry ? entry.labelVi : String(obj.label_vi ?? obj.labelVi ?? cid),
      labelEn: entry ? entry.labelEn : String(obj.label_en ?? obj.labelEn ?? cid),
      quote: verified.quote,
      section: normalizeCvSection(obj.section, 'header'),
      spanStart: verified.spanStart,
      spanEnd: verified.spanEnd,
    });
  }

  // 2. Hậu kiểm thông tin học vấn (trường, ngành, loại bằng, tình trạng học tập, GPA).
  const eduRaw =
    parsed.education !== null &&
    typeof parsed.education === 'object' &&
    !Array.isArray(parsed.education)
      ? (parsed.education as Record<string, unknown>)
      : {};

  const collectEduList = (rawItems: unknown, featureKey: string): CvQuotedItem[] => {
    const out: CvQuotedItem[] = [];
    const seen = new Set<string>();
    if (!Array.isArray(rawItems)) {
      return out;
    }
    for (const it of rawItems) {
      if (it === null || typeof it !== 'object' || Array.isArray(it)) {
        continue;
      }
      const obj = it as Record<string, unknown>;
      const verified = verifyQuoteInSource(cvText, obj.quote);
      if (!verified) {
        continue;
      }
      const rawCid = obj.canonical_id ?? obj.canonicalId;
      const rawCidStr = rawCid ? String(rawCid) : null;
      const labelCandidate = String(obj.label_vi ?? obj.labelVi ?? '');
      const initialCid =
        rawCidStr && kbService.validateCanonicalIdForFeature(featureKey, rawCidStr)
          ? rawCidStr
          : kbService.resolveCanonicalId(featureKey, labelCandidate) ??
            kbService.resolveCanonicalId(featureKey, verified.quote);
      // Nếu LLM gắn mã trường mơ hồ (vd INST_AMBIG_BACH_KHOA) dù tên/quote có địa danh TP.HCM/Hà Nội/Đà Nẵng, phân giải về cơ sở chính xác.
      const cid =
        featureKey === 'education.institutions'
          ? disambiguateAmbiguousInstitution(
              initialCid,
              `${labelCandidate} ${verified.quote}`,
              kbService,
            )
          : initialCid;
      const dedupKey = cid || normalizeLookupText(labelCandidate || verified.quote);
      if (seen.has(dedupKey)) {
        continue;
      }
      seen.add(dedupKey);
      const entry = cid ? kbService.getTaxonomyForFeature(featureKey).get(cid) : undefined;
      out.push({
        canonicalId: cid,
        labelVi: entry ? entry.labelVi : labelCandidate || verified.quote,
        quote: verified.quote,
        section: 'education',
        spanStart: verified.spanStart,
        spanEnd: verified.spanEnd,
      });
    }
    return out;
  };

  const institutions = collectEduList(eduRaw.institutions, 'education.institutions');
  const majors = collectEduList(eduRaw.majors, 'education.majors');
  const degreeTypes = collectEduList(eduRaw.degree_types ?? eduRaw.degreeTypes, 'education.degree_type');
  const studyStatuses = collectEduList(
    eduRaw.study_statuses ?? eduRaw.studyStatuses,
    'education.study_status',
  );

  let gpa: CvGpaInfo | null = null;
  if (eduRaw.gpa !== null && typeof eduRaw.gpa === 'object' && !Array.isArray(eduRaw.gpa)) {
    const gpaObj = eduRaw.gpa as Record<string, unknown>;
    const verified = verifyQuoteInSource(cvText, gpaObj.quote);
    const scoreVal = gpaObj.score;
    const scaleVal = gpaObj.scale;
    if (
      verified &&
      typeof scoreVal === 'number' &&
      Number.isFinite(scoreVal) &&
      typeof scaleVal === 'number' &&
      Number.isFinite(scaleVal) &&
      scaleVal > 0
    ) {
      gpa = {
        score: scoreVal,
        scale: scaleVal,
        quote: verified.quote,
        spanStart: verified.spanStart,
        spanEnd: verified.spanEnd,
      };
    }
  }

  // 3. Hậu kiểm chứng chỉ ngoại ngữ.
  const languageCerts: CvLanguageCert[] = [];
  const rawCerts = Array.isArray(parsed.language_certs ?? parsed.languageCerts)
    ? ((parsed.language_certs ?? parsed.languageCerts) as unknown[])
    : [];
  for (const cert of rawCerts) {
    if (cert === null || typeof cert !== 'object' || Array.isArray(cert)) {
      continue;
    }
    const obj = cert as Record<string, unknown>;
    const verified = verifyQuoteInSource(cvText, obj.quote);
    if (!verified) {
      continue;
    }
    const rawCid = obj.canonical_id ?? obj.canonicalId;
    const rawCidStr = rawCid ? String(rawCid) : null;
    const cname = String(obj.name ?? '').trim();
    const cid =
      rawCidStr && kbService.validateCanonicalIdForFeature('languages.certificates', rawCidStr)
        ? rawCidStr
        : kbService.resolveCanonicalId('languages.certificates', cname);
    const sc = obj.score;
    const lvl = obj.level;
    languageCerts.push({
      canonicalId: cid,
      name: cname || cid || 'Ngoại ngữ',
      score: typeof sc === 'number' && Number.isFinite(sc) ? sc : null,
      level: typeof lvl === 'string' && lvl.trim() ? lvl.trim() : null,
      quote: verified.quote,
      spanStart: verified.spanStart,
      spanEnd: verified.spanEnd,
    });
  }

  // 4. Hậu kiểm danh sách kỹ năng và phân tách bằng chứng thực hành vs chỉ liệt kê ở mục Skills (FR-JM-13).
  const skillsMap = new Map<string, CvSkillEntry>();
  const rawSkills = Array.isArray(parsed.skills) ? parsed.skills : [];
  for (const sk of rawSkills) {
    if (sk === null || typeof sk !== 'object' || Array.isArray(sk)) {
      continue;
    }
    const obj = sk as Record<string, unknown>;
    const verified = verifyQuoteInSource(cvText, obj.quote);
    if (!verified) {
      continue;
    }
    let fkey = String(obj.feature_key ?? obj.featureKey ?? 'skills.tools');
    if (!CV_SKILL_FEATURE_KEYS.has(fkey)) {
      fkey = 'skills.tools';
    }
    const sname = String(obj.name ?? '').trim();
    const rawCid = obj.canonical_id ?? obj.canonicalId;
    const rawCidStr = rawCid ? String(rawCid) : null;
    const cid =
      rawCidStr && kbService.validateCanonicalIdForFeature(fkey, rawCidStr)
        ? rawCidStr
        : kbService.resolveCanonicalId(fkey, sname);
    const entry = cid ? kbService.getTaxonomyForFeature(fkey).get(cid) : undefined;
    const keyId = cid || `RAW_${normalizeLookupText(sname || verified.quote)}`;
    const evidenceType = mapEvidenceTypeToDb(
      typeof (obj.evidence_type ?? obj.evidenceType) === 'string'
        ? String(obj.evidence_type ?? obj.evidenceType)
        : null,
    );
    const cvSection: CvSection =
      evidenceType === 'practical_contribution' ? 'projects_experience' : 'skills';

    const existing = skillsMap.get(keyId);
    if (!existing) {
      skillsMap.set(keyId, {
        canonicalId: cid,
        featureKey: fkey,
        labelVi: entry ? entry.labelVi : sname || verified.quote,
        labelEn: entry ? entry.labelEn : sname || verified.quote,
        evidenceType,
        quotes: [
          {
            quote: verified.quote,
            section: cvSection,
            spanStart: verified.spanStart,
            spanEnd: verified.spanEnd,
          },
        ],
      });
    } else {
      if (evidenceType === 'practical_contribution') {
        existing.evidenceType = 'practical_contribution';
      }
      if (
        existing.quotes.length < 2 &&
        !existing.quotes.some((q) => q.quote === verified.quote)
      ) {
        existing.quotes.push({
          quote: verified.quote,
          section: cvSection,
          spanStart: verified.spanStart,
          spanEnd: verified.spanEnd,
        });
      }
    }
  }

  // Sắp xếp kỹ năng có bằng chứng thực hành lên trước danh sách chỉ liệt kê.
  const skills = Array.from(skillsMap.values()).sort((a, b) => {
    const aPrac = a.evidenceType === 'practical_contribution' ? 0 : 1;
    const bPrac = b.evidenceType === 'practical_contribution' ? 0 : 1;
    if (aPrac !== bPrac) {
      return aPrac - bPrac;
    }
    if (a.featureKey !== b.featureKey) {
      return a.featureKey.localeCompare(b.featureKey);
    }
    return (a.canonicalId ?? a.labelEn).localeCompare(b.canonicalId ?? b.labelEn);
  });

  // 5. Thu thập URL, GitHub URL và các dòng thành tựu/chứng chỉ có thật trong CV.
  const urls: string[] = [];
  const regexUrls = cvText.match(URL_PATTERN) ?? [];
  for (const u of regexUrls) {
    if (!urls.includes(u)) {
      urls.push(u);
    }
  }
  const rawUrls = Array.isArray(parsed.urls) ? parsed.urls : [];
  for (const rawU of rawUrls) {
    if (typeof rawU === 'string') {
      const trimmed = rawU.trim();
      if (trimmed && cvText.includes(trimmed) && !urls.includes(trimmed)) {
        urls.push(trimmed);
      }
    }
  }
  const githubUrls = urls.filter((u) => u.toLowerCase().includes('github.com'));

  const rawAchievements = Array.isArray(
    parsed.achievements_and_certs ?? parsed.achievementsAndCerts,
  )
    ? ((parsed.achievements_and_certs ?? parsed.achievementsAndCerts) as unknown[])
    : [];
  const achievementsAndCerts: string[] = [];
  for (const line of rawAchievements) {
    if (typeof line === 'string' && line.trim()) {
      const verified = verifyQuoteInSource(cvText, line);
      if (verified) {
        achievementsAndCerts.push(verified.quote);
      }
    }
  }

  const englishSignal = Boolean(parsed.english_signal ?? parsed.englishSignal) || languageCerts.length > 0;

  return {
    specializations,
    gpa,
    institutions,
    majors,
    degreeTypes,
    studyStatuses,
    languageCerts,
    englishSignal,
    skills,
    githubUrls,
    urls,
    achievementsAndCerts,
  };
}
