import type {
  ClassificationLevel,
  ExtractedFact,
  ImportanceLevel,
  RequiredGapItem,
  ScoreComputationResult,
  ScoringAssessmentInput,
  ScoringBreakdownItem,
  ScoringRole,
} from './types';

// Interface tra cứu vai trò chấm điểm tối thiểu để domain/scorer.ts không phụ thuộc trực tiếp NestJS DI.
export interface ScoringRoleLookup {
  getScoringRole(featureKey: string): ScoringRole;
}

// Tính ước chung lớn nhất bằng thuật toán Euclid để rút gọn phân số BigInt về dạng tối giản.
function gcdBigInt(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

/**
 * Lớp phân số chính xác dùng `bigint` (thay cho `fractions.Fraction` của Python).
 *
 * Bảo đảm không bao giờ sai số dấu phẩy động khi cộng/chia các mức `0.25`, `0.5`, `1`
 * hay khi so sánh sát ngưỡng phân loại `< 50` và `< 80` theo BR-JM-05 / BR-JM-06.
 */
export class Rational {
  readonly num: bigint;
  readonly den: bigint;

  constructor(numerator: bigint, denominator: bigint = 1n) {
    if (denominator === 0n) {
      throw new InvalidAssessmentError('Mẫu số của phân số không thể bằng 0.');
    }
    const sign = denominator < 0n ? -1n : 1n;
    const signedNum = numerator * sign;
    const posDen = denominator * sign;
    const g = gcdBigInt(signedNum, posDen);
    this.num = signedNum / g;
    this.den = posDen / g;
  }

  static fromInt(n: number): Rational {
    if (!Number.isInteger(n)) {
      throw new InvalidAssessmentError(`Giá trị '${n}' không phải số nguyên.`);
    }
    return new Rational(BigInt(n), 1n);
  }

  add(other: Rational): Rational {
    return new Rational(
      this.num * other.den + other.num * this.den,
      this.den * other.den,
    );
  }

  mulInt(factor: number): Rational {
    if (!Number.isInteger(factor)) {
      throw new InvalidAssessmentError(`Hệ số nhân '${factor}' không hợp lệ.`);
    }
    return new Rational(this.num * BigInt(factor), this.den);
  }

  divInt(divisor: number): Rational {
    if (!Number.isInteger(divisor) || divisor === 0) {
      throw new InvalidAssessmentError(`Số chia '${divisor}' không hợp lệ.`);
    }
    return new Rational(this.num, this.den * BigInt(divisor));
  }

  equals(other: Rational): boolean {
    return this.num === other.num && this.den === other.den;
  }

  lt(other: Rational): boolean {
    return this.num * other.den < other.num * this.den;
  }

  gt(other: Rational): boolean {
    return this.num * other.den > other.num * this.den;
  }

  // Biểu diễn dạng phân số giống Python `str(Fraction)` (ví dụ "1/4", "79", "165/2").
  toFractionString(): string {
    return this.den === 1n ? this.num.toString() : `${this.num}/${this.den}`;
  }

  // Làm tròn đúng chuẩn half-to-even (không dùng số thực trước bước phân loại) để lưu numeric(6,2).
  toRoundedNumber(decimals = 2): number {
    const factor = 10n ** BigInt(decimals);
    const absNum = this.num < 0n ? -this.num : this.num;
    const scaled = absNum * factor;
    let q = scaled / this.den;
    const rem = scaled % this.den;
    const twiceRem = rem * 2n;
    if (twiceRem > this.den || (twiceRem === this.den && q % 2n !== 0n)) {
      q += 1n;
    }
    const signed = this.num < 0n ? -q : q;
    return Number(signed) / Number(factor);
  }
}

// Tập 2 mức đáp ứng nhị phân hợp lệ duy nhất cho công thức 2.0.0: 0 (Chưa đạt) và 1 (Đạt).
// Các mức trung gian 0.25 / 0.5 đã loại bỏ theo quyết định ngày 18/12/2026 để chấm nhanh và dứt khoát.
export const VALID_FULFILLMENT_LEVELS: readonly Rational[] = [
  new Rational(0n, 1n),
  new Rational(1n, 1n),
];

// Đồng trọng số (×1) cho mọi mức tầm quan trọng theo quyết định ngày 18/12/2026;
// vẫn giữ `importance` để phân nhóm hiển thị Bắt buộc / Ưu tiên và tính `hasRequiredGap`.
export const IMPORTANCE_WEIGHTS: Record<ImportanceLevel, number> = {
  required: 1,
  preferred: 1,
  unspecified: 1,
};

// Các vai trò thuộc bối cảnh JD hoặc điều kiện nguồn — tuyệt đối không đưa vào mẫu số chấm điểm.
export const NON_SCORABLE_ROLES: ReadonlySet<ScoringRole> = new Set([
  'job_context_only',
  'source_record_only',
]);

// 5 phẩm chất/thái độ chung khó kiểm chứng nguyên văn trên CV; loại khỏi mẫu số điểm theo quyết định 18/12/2026.
export const NON_SCORABLE_SOFT_SKILL_IDS: ReadonlySet<string> = new Set([
  'SOFT_GROWTH_MINDSET',
  'SOFT_OWNERSHIP_PROACTIVE',
  'SOFT_WORK_ETHIC',
  'SOFT_ATTENTION_PRESSURE',
  'SOFT_CREATIVITY',
]);

// Nhận diện cụm khẩu hiệu chung "clean code" nhưng loại trừ các yêu cầu kiến trúc/design cụ thể.
const GENERIC_CLEAN_CODE_RE =
  /^(clean\s*code|writing\s+clean\s+code|code\s+sạch|viết\s+code\s+sạch|readable\s+code|maintainable\s+code|well[-\s]structured\s+code|clean,\s*(readable|maintainable)(\s+and\s+\w+)?\s+code)$/i;
const CONCRETE_ARCH_RE =
  /\b(architecture|dependency\s+injection|solid|design\s+pattern|mvc|mvvm|di)\b/i;

// Trích xuất chuỗi ứng viên sạch từ `value` (string hoặc `{ name }`) hoặc `label` dự phòng để kiểm tra khẩu hiệu.
function extractCleanCodeCandidateText(
  value: unknown,
  label?: string | null,
): string {
  let raw = '';
  if (typeof value === 'string') {
    raw = value;
  } else if (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).name === 'string'
  ) {
    raw = (value as Record<string, unknown>).name as string;
  } else if (typeof label === 'string') {
    raw = label;
  }
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Kiểm tra tiêu chí có phải chỉ là cụm khẩu hiệu chung "clean code" hay không (ví dụ "clean code", "code sạch").
 * Vẫn giữ nguyên các yêu cầu kiến trúc cụ thể như "Clean Architecture" hay "Dependency Injection" cùng dùng mã FOUND_CLEAN_CODE.
 */
export function isGenericCleanCodeBuzzword(input: {
  featureKey?: string | null;
  canonicalId?: string | null;
  value?: unknown;
  label?: string | null;
}): boolean {
  if (
    input.featureKey !== 'skills.foundations' &&
    input.canonicalId !== 'FOUND_CLEAN_CODE'
  ) {
    return false;
  }
  const text = extractCleanCodeCandidateText(input.value, input.label);
  if (!text || CONCRETE_ARCH_RE.test(text)) {
    return false;
  }
  return GENERIC_CLEAN_CODE_RE.test(text);
}

/**
 * Trả về lý do loại bỏ nếu tiêu chí thuộc nhóm ngoài trọng tâm (5 thái độ chung hoặc khẩu hiệu "clean code"),
 * ngược lại trả `null` để giữ lại chấm điểm bình thường.
 */
export function getLowSignalExcludeReason(input: {
  featureKey?: string | null;
  canonicalId?: string | null;
  value?: unknown;
  label?: string | null;
}): string | null {
  if (input.canonicalId && NON_SCORABLE_SOFT_SKILL_IDS.has(input.canonicalId)) {
    return 'Thuộc nhóm phẩm chất/thái độ chung khó kiểm chứng nguyên văn trên CV; không đưa vào điểm theo quyết định 18/12/2026.';
  }
  if (isGenericCleanCodeBuzzword(input)) {
    return "Cụm khẩu hiệu 'clean code' chung chung khó kiểm chứng nguyên văn trên CV (giữ lại Clean Architecture / Dependency Injection); không đưa vào điểm theo quyết định 18/12/2026.";
  }
  // Khi JD nêu rõ không yêu cầu số năm kinh nghiệm cố định (not_required), loại khỏi danh sách tiêu chí chấm điểm để tránh chấm Chưa đạt oan.
  if (
    input.featureKey === 'experience.duration' &&
    input.value !== null &&
    input.value !== undefined &&
    typeof input.value === 'object' &&
    !Array.isArray(input.value) &&
    (input.value as Record<string, unknown>).requirement_mode === 'not_required'
  ) {
    return 'JD nêu rõ không yêu cầu số năm kinh nghiệm cố định (requirement_mode=not_required), không đưa vào chấm điểm.';
  }
  return null;
}

// Lỗi khi gọi chấm điểm nhưng người dùng chưa qua bước xác nhận dữ liệu bóc tách (UC-JM-02).
export class ConfirmationRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfirmationRequiredError';
  }
}

// Lỗi dữ liệu đánh giá không hợp lệ (mảng rỗng NFR-JM-03, mức fulfillment sai hoặc sai vai trò feature).
export class InvalidAssessmentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAssessmentError';
  }
}

// Chuyển chuỗi số thập phân (vd "0.25", "1.00") hoặc phân số ("1/4") thành đối tượng Rational.
function parseStringToRational(raw: string): Rational {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new InvalidAssessmentError('Mức đáp ứng (fulfillment) dạng chuỗi đang rỗng.');
  }

  // Trường hợp chuỗi dạng phân số "a/b".
  if (trimmed.includes('/')) {
    const parts = trimmed.split('/');
    if (parts.length !== 2 || !/^-?\d+$/.test(parts[0].trim()) || !/^-?\d+$/.test(parts[1].trim())) {
      throw new InvalidAssessmentError(`Không thể phân tích phân số fulfillment '${raw}'.`);
    }
    return new Rational(BigInt(parts[0].trim()), BigInt(parts[1].trim()));
  }

  // Trường hợp chuỗi số thập phân hoặc số nguyên.
  if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new InvalidAssessmentError(`Không thể phân tích mức fulfillment '${raw}'.`);
  }
  const neg = trimmed.startsWith('-');
  const unsigned = neg ? trimmed.slice(1) : trimmed;
  const [intPart, fracPart = ''] = unsigned.split('.');
  const den = 10n ** BigInt(fracPart.length);
  const absNum = BigInt(`${intPart}${fracPart}`);
  return new Rational(neg ? -absNum : absNum, den);
}

// Chuyển giá trị fulfillment sang phân số Rational chính xác và kiểm tra nằm trong {0, 0.25, 0.5, 1}.
export function parseFulfillmentRational(value: unknown): Rational {
  if (typeof value === 'boolean') {
    throw new InvalidAssessmentError(
      `Mức đáp ứng (fulfillment) không thể là kiểu boolean: ${String(value)}`,
    );
  }

  let parsed: Rational;
  if (value instanceof Rational) {
    parsed = value;
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new InvalidAssessmentError(`Mức fulfillment số không hợp lệ: ${value}`);
    }
    parsed = parseStringToRational(value.toString());
  } else if (typeof value === 'string') {
    parsed = parseStringToRational(value);
  } else {
    throw new InvalidAssessmentError(
      `Kiểu fulfillment không hợp lệ: ${value === null ? 'null' : typeof value}`,
    );
  }

  // Kiểm tra giá trị nhập vào nằm trong đúng tập nhị phân {0, 1} (chặn 0.25, 0.5, boolean và số lẻ).
  const isAllowed = VALID_FULFILLMENT_LEVELS.some((level) => level.equals(parsed));
  if (!isAllowed) {
    throw new InvalidAssessmentError(
      `Giá trị fulfillment '${String(value)}' không thuộc tập nhị phân {0, 1} (Chưa đạt / Đạt).`,
    );
  }
  return parsed;
}

// Phân loại mức phù hợp TRƯỚC KHI LÀM TRÒN theo BR-JM-06 (< 50 red, < 80 yellow, >= 80 green).
export function classifyScoreRational(scoreFraction: Rational): ClassificationLevel {
  if (scoreFraction.lt(Rational.fromInt(50))) {
    return 'red';
  }
  if (scoreFraction.lt(Rational.fromInt(80))) {
    return 'yellow';
  }
  return 'green';
}

// Tách các fact hợp lệ để chấm điểm khỏi nhóm bối cảnh JD, điều kiện nguồn hoặc trạng thái chưa phân giải.
export function filterScorableFacts(
  facts: readonly ExtractedFact[],
  kbLookup?: ScoringRoleLookup,
): {
  scorable: ExtractedFact[];
  excluded: Array<{ fact: ExtractedFact; excludeReason: string }>;
} {
  const scorable: ExtractedFact[] = [];
  const excluded: Array<{ fact: ExtractedFact; excludeReason: string }> = [];

  for (const fact of facts) {
    const role: ScoringRole =
      fact.scoringRole && fact.scoringRole !== 'unknown'
        ? fact.scoringRole
        : kbLookup
          ? kbLookup.getScoringRole(fact.featureKey)
          : 'unknown';

    if (NON_SCORABLE_ROLES.has(role)) {
      excluded.push({
        fact,
        excludeReason: `Thuộc nhóm ${role}, không đưa vào công thức tính điểm.`,
      });
    } else {
      const lowSignalReason = getLowSignalExcludeReason({
        featureKey: fact.featureKey,
        canonicalId: fact.canonicalId,
        value: fact.value,
        label: typeof fact.value === 'string' ? fact.value : null,
      });
      if (lowSignalReason) {
        excluded.push({
          fact,
          excludeReason: lowSignalReason,
        });
      } else if (fact.state === 'unresolved' || fact.state === 'ambiguous') {
        excluded.push({
          fact,
          excludeReason: `Trạng thái '${fact.state}' cần người dùng xác nhận/làm rõ trước khi chấm.`,
        });
      } else {
        scorable.push(fact);
      }
    }
  }

  return { scorable, excluded };
}

// Kiểm tra xem đối tượng importance có thuộc một trong 3 mức chuẩn BR-JM-03 hay không.
function isValidImportance(value: string): value is ImportanceLevel {
  return value === 'required' || value === 'preferred' || value === 'unspecified';
}

/**
 * Tính điểm khớp CV-JD bằng số học phân số chính xác (`BigInt`) kèm cổng tham số `confirmed = true`.
 *
 * Lưu ý nghiệp vụ (cập nhật 18/12/2026 — công thức 2.0.0):
 * - Chấm nhị phân Đạt (`1`) / Chưa đạt (`0`), đồng trọng số `1 / 1 / 1`, bỏ quy tắc trần `79%`.
 * - Điểm tổng bằng đúng tỷ lệ `Số tiêu chí đạt / Tổng số tiêu chí` (`finalScore = rawScore`).
 * - Vẫn giữ kiểm tra `confirmed === true`, chống mảng rỗng (`NFR-JM-03`) và loại nhóm `job_context_only`/`source_record_only`.
 */
export function scoreConfirmedAssessments(
  assessments: readonly ScoringAssessmentInput[],
  confirmed = false,
  kbLookup?: ScoringRoleLookup,
): ScoreComputationResult {
  if (confirmed !== true) {
    throw new ConfirmationRequiredError(
      'Chưa xác nhận danh sách trích xuất/đánh giá (UC-JM-02): phải truyền confirmed=true trước khi chấm điểm.',
    );
  }
  if (!assessments || assessments.length === 0) {
    throw new InvalidAssessmentError(
      'Danh sách tiêu chí đánh giá đang rỗng; từ chối trả về điểm 0% giả tạo (NFR-JM-03).',
    );
  }

  let weightedSum = new Rational(0n, 1n);
  let totalWeight = 0;
  const requiredGaps: RequiredGapItem[] = [];
  const breakdown: ScoringBreakdownItem[] = [];

  for (let idx = 0; idx < assessments.length; idx++) {
    const item = assessments[idx];
    if (!item || typeof item !== 'object') {
      throw new InvalidAssessmentError(`Mục đánh giá thứ ${idx} không hợp lệ.`);
    }

    const fkey = item.featureKey ?? null;
    const role: ScoringRole | undefined =
      item.scoringRole ?? (kbLookup && fkey ? kbLookup.getScoringRole(fkey) : undefined);
    if (role && NON_SCORABLE_ROLES.has(role)) {
      throw new InvalidAssessmentError(
        `Feature '${fkey}' có vai trò '${role}', không được phép đưa vào công thức tính điểm.`,
      );
    }

    const rawImportance = String(item.importance ?? '');
    if (!isValidImportance(rawImportance)) {
      throw new InvalidAssessmentError(
        `Trường importance '${rawImportance}' không hợp lệ (chỉ chấp nhận required/preferred/unspecified).`,
      );
    }

    // Không xem tiêu chí experience.duration có requirement_mode='not_required' là ngưỡng required gây thiếu hụt.
    let effectiveImportance: ImportanceLevel = rawImportance;
    if (
      fkey === 'experience.duration' &&
      item.value !== null &&
      typeof item.value === 'object' &&
      (item.value as Record<string, unknown>).requirement_mode === 'not_required'
    ) {
      effectiveImportance = 'unspecified';
    }
    // Theo quyết định 18/12/2026: kỹ năng mềm giữ lại tối đa ở mức 'preferred' (×1) để không tự kích hoạt trần 79%.
    if (fkey?.startsWith('soft_skills.') && effectiveImportance === 'required') {
      effectiveImportance = 'preferred';
    }

    const weight = IMPORTANCE_WEIGHTS[effectiveImportance];
    const fulfillment = parseFulfillmentRational(item.fulfillment);
    const weightedContribution = fulfillment.mulInt(weight);

    weightedSum = weightedSum.add(weightedContribution);
    totalWeight += weight;

    const itemId = item.id || `item_${idx}`;
    const one = new Rational(1n, 1n);
    const isGap = effectiveImportance === 'required' && fulfillment.lt(one);

    if (isGap) {
      requiredGaps.push({
        id: itemId,
        featureKey: fkey,
        label: item.label || fkey || itemId,
        fulfillmentFraction: fulfillment.toFractionString(),
      });
    }

    breakdown.push({
      id: itemId,
      featureKey: fkey,
      importance: effectiveImportance,
      weight,
      fulfillmentFraction: fulfillment.toFractionString(),
      weightedContribution: weightedContribution.toFractionString(),
      isRequiredGap: isGap,
    });
  }

  if (totalWeight <= 0) {
    throw new InvalidAssessmentError('Tổng trọng số bằng 0.');
  }

  const rawFraction = weightedSum.mulInt(100).divInt(totalWeight);
  const hasRequiredGap = requiredGaps.length > 0;

  // Công thức 2.0.0 (quyết định 18/12/2026): bỏ quy tắc trần 79%, giữ `finalScore = rawScore`.
  const capApplied = false;
  const finalFraction = rawFraction;

  // BR-JM-06: Luôn phân loại màu TRƯỚC khi làm tròn số thực để tránh sai biên 49.99 / 79.99.
  const classification = classifyScoreRational(finalFraction);

  const capReasons: string[] = [];

  return {
    confirmed: true,
    itemCount: assessments.length,
    totalWeight,
    weightedSumFraction: weightedSum.toFractionString(),
    rawScoreFraction: rawFraction.toFractionString(),
    finalScoreFraction: finalFraction.toFractionString(),
    rawScorePercent: rawFraction.toRoundedNumber(2),
    finalScorePercent: finalFraction.toRoundedNumber(2),
    classification,
    hasRequiredGap,
    capApplied,
    capReasons,
    requiredGaps,
    breakdown,
  };
}

// Tạo giải thích tổng quan và khuyến nghị ứng tuyển bằng tiếng Việt theo tỷ lệ tiêu chí Đạt / Tổng (công thức 2.0.0).
export function buildOverallExplanationVi(result: ScoreComputationResult): string {
  const parts: string[] = [];
  const matchedCount = result.breakdown.filter(
    (item) => item.fulfillmentFraction === '1',
  ).length;

  parts.push(
    `Mức độ phù hợp đạt ${result.finalScorePercent}% (${matchedCount}/${result.itemCount} tiêu chí đạt yêu cầu).`,
  );

  if (result.classification === 'red') {
    parts.push(
      'Khuyến nghị (Đỏ — dưới 50%): Nên ưu tiên bổ sung và cải thiện CV trước khi ứng tuyển.',
    );
  } else if (result.classification === 'yellow') {
    parts.push(
      'Khuyến nghị (Vàng — từ 50% đến dưới 80%): Khuyến khích cân nhắc ứng tuyển, đồng thời bổ sung các điểm còn thiếu.',
    );
  } else {
    parts.push(
      'Khuyến nghị (Xanh — từ 80% trở lên): CV hiện tại thể hiện mức đáp ứng tốt đối với các yêu cầu được đánh giá.',
    );
  }

  parts.push(
    'Lưu ý: Điểm số chỉ phản ánh bằng chứng được ghi nhận trong CV tại thời điểm phân tích, không đại diện toàn bộ năng lực hay xác suất trúng tuyển.',
  );

  return parts.join(' ');
}
