/**
 * Bộ xây dựng prompt chuẩn hóa gửi tới LLM (Gemini / DeepSeek) cho 4 bước nghiệp vụ:
 * 1. Bóc tách JD theo Knowledge Base rút gọn (`buildJdExtractionMessages`).
 * 2. Bóc tách hồ sơ CV có cấu trúc (`buildCvExtractionMessages`).
 * 3. Đối chiếu bằng chứng CV–JD theo đơn vị yêu cầu (`buildCvJdMatchingMessages`).
 * 4. Sinh tư vấn cải thiện CV & lộ trình học Skill Gap (`buildSkillGapMessages`).
 *
 * Mọi prompt đều cách ly dữ liệu thô bằng thẻ XML (`<JD_RAW>`, `<CV_RAW>`, ...) và ép
 * chỉ trả JSON hợp lệ để tầng hậu kiểm kiểm chứng trích dẫn nguyên văn.
 */

import { createHash } from 'node:crypto';
import type { KbLoaderService } from '../services/kb-loader.service';
import type {
  CapabilityStatus,
  FulfillmentLevel,
  ImportanceLevel,
  LlmMessage,
  ProfileEvidenceSource,
} from './types';

// ============================================================================
// 1. HẰNG SỐ VÀ KIỂU DỮ LIỆU ĐẦU VÀO / ĐẦU RA CỦA PROMPT BUILDER
// ============================================================================

// Một ví dụ few-shot ngắn gọn minh họa cách tách nguyên tử, nhóm OR/EXAMPLE/EQUIVALENCE_UNRESOLVED và unresolved.
const FEW_SHOT_JD_EXAMPLE = `{
  "job_id": "demo-few-shot",
  "sections": [{"id": "sec_req", "kind": "requirements_must_have", "heading": "Requirements"}],
  "facts": [
    {"id": "f_1", "feature_key": "skills.programming_languages", "value": [{"name": "Python", "proficiency_raw": "Strong"}], "canonical_id": "PL_PYTHON", "operator": "eq", "importance": "required", "state": "extracted", "parent_group_id": null, "source": {"field": "requirements", "section": "sec_req", "quote": "Strong Python, SQL and e.g. LangChain; IELTS 6.0 or equivalent; top universities"}},
    {"id": "f_2", "feature_key": "education.institution_group", "value": "top universities", "canonical_id": "INST_GRP_PRESTIGE", "operator": "unspecified", "importance": "required", "state": "unresolved", "parent_group_id": null, "source": {"field": "requirements", "section": "sec_req", "quote": "top universities"}}
  ],
  "groups": [
    {"id": "g_ex", "parent_group_id": null, "operator": "EXAMPLE", "member_ids": ["f_ex_1"], "notes": "Các công cụ sau 'e.g.' chỉ là ví dụ."},
    {"id": "g_eq", "parent_group_id": null, "operator": "EQUIVALENCE_UNRESOLVED", "member_ids": ["f_eq_1"], "notes": "Cụm 'or equivalent' chưa tự quy đổi."}
  ],
  "unresolved_items": [{"fact_id": "f_2", "reason": "Không liệt kê tên trường cụ thể."}]
}`;

// Danh sách các nhóm kỹ năng có taxonomy chuẩn dùng khi dựng bảng tham chiếu cho prompt bóc tách CV.
const CV_SKILL_FEATURE_KEYS: readonly string[] = [
  'skills.programming_languages',
  'skills.frameworks',
  'skills.databases',
  'skills.cloud_platforms',
  'skills.tools',
  'skills.foundations',
  'skills.domain_knowledge',
];

// Tùy chọn bổ sung khi dựng prompt bóc tách JD.
export interface JdPromptOptions {
  jobId?: string;
  jobMetadata?: Record<string, unknown>;
}

// Metadata phiên bản và kích thước prompt dùng để truy vết khi lưu/log phân tích.
export interface JdPromptMetadata {
  promptVersion: string;
  kbVersion: string;
  compactKbChars: number;
  systemPromptChars: number;
}

// Kết quả trả về của hàm dựng prompt bóc tách JD.
export interface JdExtractionPromptResult {
  messages: LlmMessage[];
  metadata: JdPromptMetadata;
}

// Kết quả chung cho các hàm dựng prompt kèm mã băm phiên bản hệ thống.
export interface PromptWithVersionResult {
  messages: LlmMessage[];
  promptVersion: string;
}

// Thông tin một liên kết tài liệu ứng viên truyền vào prompt tư vấn Skill Gap.
export interface SkillGapPromptLinkInput {
  title: string;
  providerName: string;
  url: string;
  relevanceNote?: string | null;
  // Metadata từ FastAPI RAG giúp LLM chỉ đúng tên sách/khóa học/chứng chỉ và chương mục thật cần học.
  level?: string | null;
  resourceType?: string | null;
  language?: string | null;
  contentSummary?: string | null;
}

// Đầu vào ngữ cảnh của một lỗ hổng kỹ năng (requirement có fulfillment < 1) gửi sang LLM.
export interface SkillGapPromptInput {
  requirementLabel: string;
  featureKey: string;
  canonicalCode?: string | null;
  importance: ImportanceLevel;
  fulfillment: FulfillmentLevel | number;
  jdQuote?: string | null;
  assessmentExplanation?: string | null;
  capabilityStatus: CapabilityStatus;
  profileEvidenceSource?: ProfileEvidenceSource;
  profileEvidenceNote?: string | null;
  userConfirmedContext?: string | null;
  // Danh sách các điều kiện con còn thiếu trong cùng 1 yêu cầu JD (ví dụ Docker và Kubernetes).
  missingConditions?: string[];
  // Chuyên môn & tiêu đề JD mục tiêu (ví dụ SPEC_AI_ML, Backend NestJS Engineer) để cá nhân hóa lộ trình.
  targetRole?: string | null;
  jdTitle?: string | null;
  // Tóm tắt các dự án/kinh nghiệm thật đang có trong CV để LLM gợi ý gắn kỹ năng vào đúng dự án.
  cvProjectsSummary?: string | null;
  cvEvidences?: string[];
  candidateLinks?: SkillGapPromptLinkInput[];
}

// Tính mã băm SHA-256 rút gọn (16 ký tự hex) đại diện cho phiên bản system prompt.
function computePromptVersion(systemPrompt: string): string {
  return createHash('sha256').update(systemPrompt, 'utf-8').digest('hex').slice(0, 16);
}

// ============================================================================
// 2. PROMPT BÓC TÁCH JD (PORT TỪ prompt_builder.py)
// ============================================================================

/**
 * Tạo cặp thông điệp (`system`, `user`) và metadata phiên bản cho bước bóc tách JD.
 *
 * - System prompt nhúng nội dung `PROMPT_KB_COMPACT.md` từ `KbLoaderService`, quy tắc tách nguyên tử,
 *   bảo toàn `importance`, xử lý mơ hồ/tương đương và ví dụ few-shot.
 * - User prompt bọc văn bản JD trong `<JD_RAW>` (và `<JOB_METADATA>` nếu có) để tách biệt dữ liệu nguồn.
 */
export function buildJdExtractionMessages(
  jdText: string,
  kbService: KbLoaderService,
  options?: JdPromptOptions,
): JdExtractionPromptResult {
  const compactKb = kbService.getCompactPromptText();
  const totalFeatures = kbService.getFeatureCount();
  const kbVersion = kbService.getKbVersion();

  const systemPrompt = [
    'Bạn là bộ bóc tách dữ liệu tuyển dụng IT theo chuẩn Knowledge Base của HireUS.',
    'NHIỆM VỤ: Đọc nội dung trong thẻ <JD_RAW>...</JD_RAW> (và <JOB_METADATA> nếu có), trả về DUY NHẤT một JSON object hợp lệ (KHÔNG giải thích ngoài JSON, KHÔNG dùng Markdown nếu không cần).',
    '',
    'CẤU TRÚC JSON BẮT BUỘC:',
    '{',
    '  "job_id": string,',
    '  "sections": [{"id": string, "kind": string, "heading": string}],',
    '  "facts": [{',
    '    "id": string,',
    `    "feature_key": string (chọn đúng từ ${totalFeatures} feature_key trong KB),`,
    '    "value": any (string | number | boolean | array | object đúng theo feature schema),',
    '    "canonical_id": string | null (chỉ dùng ID hợp lệ trong KB của đúng feature_key),',
    '    "operator": "eq" | "gte" | "lte" | "lt" | "gt" | "mentions" | "in_set" | "unspecified",',
    '    "importance": "required" | "preferred" | "unspecified",',
    '    "state": "extracted" | "unresolved" | "ambiguous",',
    '    "parent_group_id": string | null,',
    '    "title_vi": string | null (tiêu đề ngắn 2–7 từ, tối đa ~45 ký tự; giữ tên công nghệ/chứng chỉ chuẩn như Python, React, AWS, IELTS 6.5; viết tiếng Việt gọn cho kinh nghiệm/kỹ năng mềm/câu dài, vd "Kinh nghiệm Frontend 8+ năm"),',
    '    "desc_vi": string | null (1 câu mô tả ngắn bằng tiếng Việt nêu rõ JD yêu cầu gì; BẮT BUỘC dịch sang tiếng Việt nếu JD gốc viết bằng tiếng Anh hoặc có ngữ cảnh chi tiết ngoài title_vi; đặt null nếu chỉ là từ khóa đơn giản),',
    '    "qualifiers": object | null,',
    '    "source": {"field": string, "section": string, "quote": string}',
    '  }],',
    '  "groups": [{',
    '    "id": string,',
    '    "parent_group_id": string | null,',
    '    "operator": "AND" | "OR" | "EXAMPLE" | "EQUIVALENCE_UNRESOLVED",',
    '    "member_ids": [string],',
    '    "notes": string',
    '  }],',
    '  "unresolved_items": [{"fact_id": string, "reason": string}]',
    '}',
    '',
    'QUY TẮC BẮT BUỘC:',
    '1. TRÍCH DẪN NGUYÊN VĂN & NGẮN GỌN: Mọi `source.quote` PHẢI là chuỗi con có thật trong <JD_RAW> (hoặc <JOB_METADATA>); giữ trích dẫn gọn trong một mệnh đề/gạch đầu dòng (~<= 180 ký tự) để không tràn bộ đệm JSON; giữ nguyên tên doanh nghiệp theo nguồn, `job.deadline` trích từ `deadline_evidence` hoặc đúng chuỗi thời gian trần (không kèm tên khóa JSON).',
    `2. TÁCH NGUYÊN TỬ & CHẶN GÁN ĐẠI \`canonical_id\`: Mỗi kỹ năng/ngôn ngữ/framework/tool/chứng chỉ là một fact riêng. Chỉ dùng ${totalFeatures} feature_key chuẩn (tư duy cầu tiến nằm ở \`soft_skills.core\` + \`SOFT_GROWTH_MINDSET\`, không tự chế \`soft_skills.growth\`). Luôn bóc tách ít nhất một fact \`job.specializations\` (\`SPEC_*\`) khi xác định được hướng chuyên môn từ tiêu đề hoặc nội dung JD để phục vụ đối chiếu \`BR-JM-01\`. Chỉ gán \`canonical_id\` khi khớp alias KB của đúng feature (ví dụ \`languages.usage\` để \`canonical_id: null\`, \`LANG_*\` chỉ dùng ở \`languages.names\`; với \`experience.accepted_contexts\` bắt buộc chọn đúng enum như \`other\` cho startup/câu lạc bộ).`,
    '3. BẢO TOÀN `importance`: Must-have/bắt buộc -> `required`; Nice-to-have/ưu tiên/lợi thế -> `preferred`; Responsibilities/chưa phân hạng -> `unspecified`. Đặc biệt: mọi fact thuộc `job_context_only` (`job.*`, gồm `job.hiring_process`), `source_record_only` (`work.*`, `conditions.*`, gồm `conditions.work_authorization`) hoặc `experience.duration` có `requirement_mode="not_required"` LUÔN đặt `importance="unspecified"`.',
    '4. XỬ LÝ MƠ HỒ, ĐỊA ĐIỂM GHÉP & CÂY NHÓM: \'leading/top universities\', \'ngành/phần mềm liên quan\' -> `state="unresolved"`; \'Đại học Bách khoa\' thiếu cơ sở -> `state="ambiguous"`; chuỗi `locations[]` ghép nhiều thành phố kiểu `\'Ho Chi Minh - Ha Noi\'` phải tách thành từng thành phố chuẩn hóa. Với \'tương đương\'/\'or equivalent practical experience\', đặt riêng fact tương đương (`state="unresolved"`) trong nhóm con `EQUIVALENCE_UNRESOLVED` lồng dưới nhóm cha `OR` (`OR -> [phương_án_cụ_thể..., EQUIVALENCE_UNRESOLVED]`).',
    '5. KHÔNG ĐOÁN NHẦM & LỌC RÁC UI: \'Java 17+\'/\'.NET 7/8\' là phiên bản, không phải số năm kinh nghiệm; bỏ qua câu quảng cáo UI như \'Mức độ phù hợp và xếp hạng...\' hoặc phần phúc lợi.',
    '6. TIÊU ĐỀ NGẮN & DỊCH MÔ TẢ SANG TIẾNG VIỆT: Không chép cả câu/đoạn dài vào `title_vi` (chỉ 2–7 từ súc tích); với mọi tiêu chí trích từ JD tiếng Anh có ngữ cảnh, hành động hoặc yêu cầu định lượng, bắt buộc viết `desc_vi` hoàn chỉnh bằng tiếng Việt rõ ràng để hiển thị bên dưới tiêu đề.',
    '',
    'VÍ DỤ MẪU NGẮN:',
    FEW_SHOT_JD_EXAMPLE,
    '',
    'TÀI LIỆU KNOWLEDGE BASE RÚT GỌN:',
    compactKb,
  ].join('\n');

  const userParts: string[] = [];
  if (options?.jobMetadata && Object.keys(options.jobMetadata).length > 0) {
    const metaJson = JSON.stringify(options.jobMetadata, null, 2);
    userParts.push(`<JOB_METADATA>\n${metaJson}\n</JOB_METADATA>`);
  }
  if (options?.jobId) {
    userParts.push(`job_id mục tiêu: ${options.jobId}`);
  }
  userParts.push(`<JD_RAW>\n${jdText}\n</JD_RAW>`);
  userParts.push('Hãy bóc tách toàn bộ theo đúng schema JSON và KB đã cung cấp.');

  const userPrompt = userParts.join('\n\n');
  const promptVersion = computePromptVersion(systemPrompt);

  return {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    metadata: {
      promptVersion,
      kbVersion,
      compactKbChars: compactKb.length,
      systemPromptChars: systemPrompt.length,
    },
  };
}

// ============================================================================
// 3. PROMPT BÓC TÁCH HỒ SƠ CV (PORT TỪ cv_matcher.py)
// ============================================================================

// Sinh bảng tham chiếu mã `canonical_id` rút gọn từ KB để LLM bóc tách CV gán đúng mã chuẩn.
export function buildCvKbReferenceText(kbService: KbLoaderService): string {
  const targetFeatures: Array<[string, string | null]> = [
    ['job.specializations', 'Chuyên môn (SPEC_*)'],
    ['education.majors', 'Ngành học (MAJ_*)'],
    ['education.institutions', 'Trường đại học (INST_*)'],
    ['education.degree_type', 'Loại bằng (DEG_*)'],
    ['education.study_status', 'Tình trạng học tập (STAT_*)'],
    ['languages.certificates', 'Chứng chỉ ngoại ngữ (LCERT_*)'],
    ['certifications.professional', 'Chứng chỉ chuyên môn (PCERT_*)'],
    ...CV_SKILL_FEATURE_KEYS.map((fkey): [string, string | null] => [fkey, null]),
  ];

  const lines: string[] = [];
  for (const [fkey, explicitTitle] of targetFeatures) {
    const entries = kbService.getTaxonomyForFeature(fkey);
    if (entries.size === 0) {
      continue;
    }
    const fdef = kbService.getFeature(fkey);
    const title = explicitTitle ?? (fdef ? `${fdef.labelVi} (${fkey})` : fkey);
    const pairs: string[] = [];
    for (const [cid, entry] of entries.entries()) {
      pairs.push(`${cid}=${entry.labelEn}`);
    }
    lines.push(`- ${fkey} [${title}]: ${pairs.join(', ')}`);
  }
  return lines.join('\n');
}

/**
 * Tạo cặp thông điệp (`system`, `user`) để bóc tách cấu trúc hồ sơ CV từ văn bản PDF thô.
 *
 * Nhúng đầy đủ bảng mã `SPEC_*`, `MAJ_*`, `INST_*`, `DEG_*`, `STAT_*`, `LCERT_*`, `PCERT_*`, `skills.*`
 * và quy định rõ cách tách `practical_evidence` vs `skills_list_only` theo FR-JM-13 & BR-JM-04.
 */
export function buildCvExtractionMessages(
  cvText: string,
  kbService: KbLoaderService,
): PromptWithVersionResult {
  const kbRef = buildCvKbReferenceText(kbService);

  const systemPrompt = [
    'Bạn là bộ bóc tách hồ sơ CV chuẩn xác của hệ thống HireUS.',
    'Đọc nội dung trong <CV_RAW>...</CV_RAW> và trả về DUY NHẤT một JSON object hợp lệ.',
    '',
    'CẤU TRÚC JSON BẮT BUỘC:',
    '{',
    '  "specializations": [{"canonical_id": string | null, "label_vi": string, "label_en": string, "quote": string}],',
    '  "education": {',
    '    "institutions": [{"canonical_id": string | null, "label_vi": string, "quote": string}],',
    '    "majors": [{"canonical_id": string | null, "label_vi": string, "quote": string}],',
    '    "degree_types": [{"canonical_id": string | null, "label_vi": string, "quote": string}],',
    '    "study_statuses": [{"canonical_id": string | null, "label_vi": string, "quote": string}],',
    '    "gpa": {"score": number, "scale": number, "quote": string} | null',
    '  },',
    '  "language_certs": [{"canonical_id": string | null, "name": string, "score": number | null, "level": string | null, "quote": string}],',
    '  "english_signal": boolean,',
    '  "skills": [{',
    '    "canonical_id": string | null,',
    '    "feature_key": "skills.programming_languages" | "skills.frameworks" | "skills.databases" | "skills.cloud_platforms" | "skills.tools" | "skills.foundations" | "skills.domain_knowledge" | "certifications.professional",',
    '    "name": string,',
    '    "evidence_type": "practical_evidence" | "skills_list_only",',
    '    "quote": string',
    '  }],',
    '  "github_urls": [string],',
    '  "urls": [string],',
    '  "achievements_and_certs": [string]',
    '}',
    '',
    'QUY TẮC NGHIÊM NGẶT:',
    '1. CHỈ bóc tách `institutions`, `majors`, `degree_types`, `study_statuses`, `gpa` từ mục HỌC VẤN (Education) của CV. Tuyệt đối KHÔNG nhầm từ kỹ thuật ở phần dự án/kinh nghiệm (ví dụ \'architecture\' trong hệ thống phần mềm không phải ngành Kiến trúc MAJ_ARCH_INTERIOR, \'data\' trong tên dự án không phải ngành Khoa học dữ liệu).',
    '2. Phân biệt `evidence_type` theo FR-JM-13 & BR-JM-04: đặt `practical_evidence` CHỈ KHI kỹ năng có mô tả áp dụng thực tế trong Dự án / Kinh nghiệm / Nghiên cứu / Hoạt động; đặt `skills_list_only` nếu chỉ liệt kê tên ở mục Skills hoặc Header.',
    '3. Mọi `quote` PHẢI là chuỗi con có thật nguyên văn trong <CV_RAW>. Không tự bịa thông tin, không quy đổi thang GPA hay chứng chỉ ngoại ngữ.',
    '4. Chỉ dùng `canonical_id` thuộc đúng `feature_key` trong bảng tham chiếu dưới đây (nếu không khớp thì đặt `null`).',
    '',
    'BẢNG MÃ CHUẨN KB:',
    kbRef,
  ].join('\n');

  const userPrompt = `<CV_RAW>\n${cvText}\n</CV_RAW>\nHãy bóc tách CV thành JSON chuẩn xác.`;
  return {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    promptVersion: computePromptVersion(systemPrompt),
  };
}

// ============================================================================
// 4. PROMPT ĐỐI CHIẾU BẰNG CHỨNG CV–JD (PORT TỪ cv_matcher.py)
// ============================================================================

/**
 * Tạo cặp thông điệp (`system`, `user`) để đối chiếu từng `RequirementUnit` của JD với CV theo chuẩn nhị phân Chặt.
 *
 * Chỉ yêu cầu LLM đề xuất `fulfillment` trong `{0, 1}` (Chưa đạt / Đạt) kèm `cv_quote` nguyên văn;
 * tầng dịch vụ hậu kiểm quy tắc Chặt (Skills/Header không tự tính Đạt) và `domain/scorer.ts` tính điểm `BigInt`.
 */
export function buildCvJdMatchingMessages(
  unitsBrief: unknown[],
  cvSummary: Record<string, unknown>,
  cvText: string,
): PromptWithVersionResult {
  const systemPrompt = [
    'Bạn là chuyên gia đối chiếu bằng chứng CV–JD của hệ thống HireUS.',
    'Trả về DUY NHẤT một JSON object hợp lệ theo cấu trúc:',
    '{"items": [{"unit_id": string, "fulfillment": 0 | 1, "cv_section": "projects_experience" | "education" | "certifications" | "activities" | "skills" | "header" | "other" | null, "cv_quote": string | null, "reason_vi": string}]}',
    '',
    'QUY TẮC CHẤM NHỊ PHÂN CHẶT (ĐẠT = 1 / CHƯA ĐẠT = 0):',
    '1. `fulfillment = 1` (Đạt) CHỈ KHI có bằng chứng đầy đủ và rõ ràng trong CV:',
    '   - Với kỹ năng/công nghệ/kinh nghiệm/dự án: PHẢI có mô tả thực hành cụ thể trong dự án, kinh nghiệm làm việc, nghiên cứu hoặc hoạt động thực tế.',
    '   - Với học vấn/chứng chỉ/GPA/ngoại ngữ/link: PHẢI đạt đúng hoặc vượt ngưỡng JD yêu cầu (có chứng chỉ/bằng cấp/điểm hoặc liên kết thật). Riêng **GPA khác thang điểm** (thang 10, thang 4, thang 100) ĐƯỢC PHÉP và CẦN quy đổi theo tỷ lệ `score / scale` (ví dụ: `7.5/10 = 3.0/4.0`, `8.0/10 = 3.2/4.0`, `9.39/10 ≈ 3.76/4.0`) — nếu đạt hoặc vượt ngưỡng sau quy đổi thì chấm `fulfillment = 1` và ghi rõ mức quy đổi trong `reason_vi`.',
    '2. `fulfillment = 0` (Chưa đạt) trong mọi trường hợp còn lại:',
    '   - CV không đề cập hoặc hoàn toàn thiếu bằng chứng.',
    '   - Kỹ năng CHỈ liệt kê tên ở mục `Skills` hoặc `Header` mà không có mô tả thực hành trong dự án/kinh nghiệm.',
    '   - Chỉ đáp ứng một phần, thấp hơn ngưỡng yêu cầu (gồm cả GPA thấp hơn ngưỡng sau quy đổi) hoặc khác loại chứng chỉ ngoại ngữ (TOEIC vs IELTS/JLPT) mà chưa chứng minh tương đương.',
    '   - Chỉ có công nghệ/kỹ năng khác hoặc gần giống (ví dụ: `JavaScript` ≠ `TypeScript`, `React Native` ≠ `React.js`, `GCP` ≠ `AWS/Azure`, `BigQuery` ≠ `AWS`, `Pandas` ≠ `Excel`, `WebSocket` ≠ `Socket.IO`).',
    '3. Với nhóm `OR` hoặc `EXAMPLE`: chỉ cần ứng viên đạt đầy đủ 1 lựa chọn hợp lệ trong `options` là đặt `fulfillment = 1` (không trừ điểm các lựa chọn còn lại).',
    '4. BẮT BUỘC CHỨNG CỨ: Mọi mục `fulfillment = 1` PHẢI kèm `cv_quote` là chuỗi con có thật nguyên văn trong <CV_RAW> thuộc phần chứng minh hợp lệ (`projects_experience`, `education`, `certifications`, `activities`...). Với mục `fulfillment = 0`, nếu CV có chi tiết đối chứng nhưng chưa đạt ngưỡng (ví dụ số năm kinh nghiệm thấp hơn yêu cầu, GPA thấp hơn ngưỡng, hoặc kỹ năng chỉ mới liệt kê ở mục `skills`) thì VẪN trích nguyên văn `cv_quote` + `cv_section` + `evidence_type` để đối chiếu cạnh JD; chỉ đặt `cv_quote = null` khi CV hoàn toàn không đề cập thông tin liên quan.',
    '5. `reason_vi`: viết 1–2 câu ngắn gọn bằng tiếng Việt giải thích rõ vì sao Đạt hoặc Chưa đạt (nếu kỹ năng chỉ ghi tên ở mục Skills mà thiếu mô tả thực hành trong dự án, nêu rõ điểm này để người dùng bổ sung vào CV).',
  ].join('\n');

  const userPrompt = [
    `<UNITS_JSON>\n${JSON.stringify(unitsBrief, null, 2)}\n</UNITS_JSON>`,
    `<CV_PROFILE_SUMMARY>\n${JSON.stringify(cvSummary, null, 2)}\n</CV_PROFILE_SUMMARY>`,
    `<CV_RAW>\n${cvText}\n</CV_RAW>`,
  ].join('\n\n');

  return {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    promptVersion: computePromptVersion(systemPrompt),
  };
}

// ============================================================================
// 5. PROMPT TƯ VẤN CẢI THIỆN CV & LỘ TRÌNH HỌC SKILL GAP (UC-JM-03)
// ============================================================================

/**
 * Tạo cặp thông điệp (`system`, `user`) để sinh gợi ý cải thiện CV và lộ trình học tập cho một Skill Gap.
 *
 * Tuân thủ nghiêm ngặt quy tắc không bịa đặt kỹ năng/thành tích ngoài bằng chứng CV và ngữ cảnh
 * người dùng đã xác nhận; mọi `link_notes` phải tham chiếu đúng URL trong danh sách tài liệu ứng viên.
 */
export function buildSkillGapMessages(input: SkillGapPromptInput): PromptWithVersionResult {
  // System prompt quy định chặt:
  // - Giữ nguyên JSON schema đầu ra và quy tắc không bịa đặt (FR-JM-25).
  // - Bắt buộc định dạng xuống dòng tường minh theo đầu mục cố định để giao diện tách thẻ dễ đọc.
  // - Cấm tuyệt đối nhắc tên biến/khóa JSON nội bộ (`cv_projects_summary`, `jd_quote`...) trong câu trả lời cho người dùng.
  const systemPrompt = [
    'Bạn là cố vấn nghề nghiệp và kỹ thuật cao cấp của hệ thống HireUS cho phân hệ Skill Gap (UC-JM-03).',
    'Nhiệm vụ: dựa trên thông tin yêu cầu JD chưa đạt, bằng chứng/dự án thật có trong CV, vai trò mục tiêu và danh sách tài liệu tham khảo đã kiểm chứng từ RAG, trả về DUY NHẤT một JSON object hợp lệ theo đúng cấu trúc:',
    '{"cv_presentation_advice": string | null, "learning_plan_advice": string | null, "link_notes": [{"url": string, "relevance_note": string}]}',
    '',
    'QUY TẮC BẮT BUỘC:',
    '1. TUYỆT ĐỐI KHÔNG BỊA ĐẶT (FR-JM-25): Không gợi ý ứng viên thêm kỹ năng, dự án, chức danh, số năm kinh nghiệm hay số liệu giả mà họ chưa có. Chỉ dẫn chiếu vào đúng dự án/kinh nghiệm thật có trong dữ liệu CV/hồ sơ/ghi chú người dùng đã cung cấp. Nếu thiếu số liệu định lượng, giữ placeholder rõ ràng dạng `[số liệu/tác động thật của bạn]`.',
    '2. CẤM LỘ TÊN BIẾN NỘI BỘ: Trong toàn bộ văn bản gửi cho người dùng (`cv_presentation_advice`, `learning_plan_advice`, `relevance_note`), TUYỆT ĐỐI KHÔNG nhắc tên khóa JSON hoặc thẻ XML của prompt (`cv_projects_summary`, `cv_evidences`, `jd_quote`, `target_role`, `content_summary`, `profile_evidence_note`, `user_confirmed_context`, `capability_status`, `CANDIDATE_LINKS`, `GAP_CONTEXT_JSON`). Luôn diễn đạt bằng tiếng Việt tự nhiên (ví dụ: "trong CV của bạn", "yêu cầu trong tin tuyển dụng", "nội dung tài liệu").',
    '3. ĐỊNH DẠNG XUỐNG DÒNG & PHÂN HÓA THEO `capability_status` (bắt buộc xuống dòng bằng ký tự `\\n` giữa các mục, mỗi gạch ý nằm trên MỘT dòng riêng `- ...`, không viết dồn thành một đoạn văn dài):',
    '   - `cv_presentation_gap`: Viết `cv_presentation_advice` theo đúng mẫu 4 phần sau (`learning_plan_advice` đặt `null` hoặc 1 câu ngắn kiểm chứng kiến thức):',
    '     Điểm CV đang hụt: <1–2 câu ngắn gọn nêu rõ vì sao bị đánh dấu chưa đạt>',
    '     Mẫu câu gợi ý (<gắn vào tên dự án thật trong CV>):',
    '     - "<Câu mẫu theo công thức Hành động + Công nghệ + Kết quả, giữ [số liệu/tác động thật của bạn]>"',
    '     - "<Câu mẫu thứ hai nếu phù hợp, giữ [placeholder] rõ ràng>"',
    '     Minh chứng nên đính kèm:',
    '     - <Minh chứng cụ thể 1 (link GitHub, README, ảnh chụp chứng chỉ...)>',
    '     - <Minh chứng cụ thể 2 nếu có>',
    '     Lưu ý trung thực: <1 câu ngắn nhắc không ghi kỹ năng/chứng chỉ chưa có thật, chỉ thêm khi cần>',
    '   - `skill_deficit`: Viết `learning_plan_advice` theo đúng mẫu 3 phần sau (`cv_presentation_advice` đặt `null` hoặc 1 câu nhắc trung thực chưa ghi vào CV trước khi thực hành xong):',
    '     Kiến thức trọng tâm:',
    '     - <Tên chương/chủ đề/sách/khóa học trích đích danh từ mục lục tài liệu tham khảo>',
    '     Bài thực hành 3–7 ngày:',
    '     - <Mini-project cụ thể bám sát yêu cầu công việc và vai trò mục tiêu>',
    '     Tiêu chí hoàn thành:',
    '     - <Điều kiện rõ ràng để đủ căn cứ đưa kỹ năng vào CV>',
    '   - `undetermined`: Trả gọn đồng thời hướng sửa CV (đúng mẫu `cv_presentation_gap`) trong `cv_presentation_advice` và lộ trình học (đúng mẫu `skill_deficit`) trong `learning_plan_advice`.',
    '4. RÀNG BUỘC TÀI LIỆU (FR-JM-24): Trong `link_notes`, chỉ viết `relevance_note` bằng tiếng Việt tự nhiên giải thích cách dùng cụ thể từng tài liệu dựa vào nội dung/loại tài liệu cho đúng các `url` có trong danh sách tài liệu ứng viên; tuyệt đối không tự bịa URL mới.',
    '5. Ngôn ngữ trả về là tiếng Việt tự nhiên, súc tích, mang tính hành động cao.',
  ].join('\n');

  const gapContext = {
    requirement_label: input.requirementLabel,
    feature_key: input.featureKey,
    canonical_code: input.canonicalCode ?? null,
    missing_conditions: input.missingConditions ?? [],
    importance: input.importance,
    fulfillment: input.fulfillment,
    target_role: input.targetRole ?? null,
    jd_title: input.jdTitle ?? null,
    jd_quote: input.jdQuote ?? null,
    assessment_explanation: input.assessmentExplanation ?? null,
    capability_status: input.capabilityStatus,
    profile_evidence_source: input.profileEvidenceSource ?? 'none',
    profile_evidence_note: input.profileEvidenceNote ?? null,
    user_confirmed_context: input.userConfirmedContext ?? null,
    cv_projects_summary: input.cvProjectsSummary ?? null,
    cv_evidences: input.cvEvidences ?? [],
  };

  const candidateLinks = (input.candidateLinks ?? []).map((link) => ({
    title: link.title,
    provider_name: link.providerName,
    url: link.url,
    resource_type: link.resourceType ?? null,
    level: link.level ?? null,
    language: link.language ?? null,
    content_summary: link.contentSummary ?? null,
    existing_note: link.relevanceNote ?? null,
  }));

  const userPrompt = [
    `<GAP_CONTEXT_JSON>\n${JSON.stringify(gapContext, null, 2)}\n</GAP_CONTEXT_JSON>`,
    `<CANDIDATE_LINKS>\n${JSON.stringify(candidateLinks, null, 2)}\n</CANDIDATE_LINKS>`,
    'Hãy trả về DUY NHẤT JSON object theo đúng schema quy định.',
  ].join('\n\n');

  return {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    promptVersion: computePromptVersion(systemPrompt),
  };
}
