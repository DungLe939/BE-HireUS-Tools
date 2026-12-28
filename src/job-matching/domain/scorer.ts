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

// Tập đúng 4 mức đáp ứng hợp lệ duy nhất theo BR-JM-04: 0, 0.25 (1/4), 0.5 (1/2), 1.
export const VALID_FULFILLMENT_LEVELS: readonly Rational[] = [
  new Rational(0n, 1n),
  new Rational(1n, 4n),
  new Rational(1n, 2n),
  new Rational(1n, 1n),
];

// Trọng số theo tầm quan trọng BR-JM-03: không bao giờ tự nâng 'unspecified' thành 'required'.
export const IMPORTANCE_WEIGHTS: Record<ImportanceLevel, number> = {
  required: 2,
  preferred: 1,
  unspecified: 1,
};

// Các vai trò thuộc bối cảnh JD hoặc điều kiện nguồn — tuyệt đối không đưa vào mẫu số chấm điểm.
export const NON_SCORABLE_ROLES: ReadonlySet<ScoringRole> = new Set([
  'job_context_only',
  'source_record_only',
]);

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

  const isAllowed = VALID_FULFILLMENT_LEVELS.some((level) => level.equals(parsed));
  if (!isAllowed) {
    throw new InvalidAssessmentError(
      `Giá trị fulfillment '${String(value)}' không thuộc tập chuẩn {0, 0.25, 0.5, 1}.`,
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
    } else if (fact.state === 'unresolved' || fact.state === 'ambiguous') {
      excluded.push({
        fact,
        excludeReason: `Trạng thái '${fact.state}' cần người dùng xác nhận/làm rõ trước khi chấm.`,
      });
    } else {
      scorable.push(fact);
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
 * Lưu ý nghiệp vụ (cập nhật 17/12/2026): ở luồng API sản phẩm đã bỏ bước dừng UI xác nhận trung gian,
 * máy chủ tự chốt đầu vào tương thích trước khi gọi hàm này; vẫn giữ kiểm tra `confirmed === true`
 * để bảo toàn tính toàn vẹn đầu vào và tương thích unit test nội bộ.
 * - Từ chối nếu `confirmed !== true`.
 * - Từ chối nếu danh sách đánh giá rỗng (không trả về điểm 0% giả tạo theo NFR-JM-03).
 * - Áp dụng đúng trọng số `required = 2`, `preferred = 1`, `unspecified = 1` (BR-JM-03).
 * - Áp trần tối đa `79%` nếu có bất kỳ yêu cầu `required` nào chưa đạt `1` (BR-JM-05).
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
  const capThreshold = Rational.fromInt(79);

  // BR-JM-05: Nếu có bất kỳ yêu cầu bắt buộc nào chưa đạt đầy đủ (fulfillment < 1), điểm tối đa 79%.
  const capApplied = hasRequiredGap && rawFraction.gt(capThreshold);
  const finalFraction = capApplied ? capThreshold : rawFraction;

  // BR-JM-06: Luôn phân loại màu TRƯỚC khi làm tròn số thực để tránh sai biên 49.99 / 79.99.
  const classification = classifyScoreRational(finalFraction);

  const capReasons = capApplied
    ? requiredGaps.map(
        (gap) =>
          `Tiêu chí bắt buộc '${gap.label}' chỉ đạt ${gap.fulfillmentFraction} (< 1).`,
      )
    : [];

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

// Tạo giải thích tổng quan và khuyến nghị ứng tuyển bằng tiếng Việt đúng chuẩn FR-JM-17 / BR-JM-06.
export function buildOverallExplanationVi(result: ScoreComputationResult): string {
  const parts: string[] = [];

  if (result.capApplied) {
    parts.push(
      `Điểm ban đầu đạt ${result.rawScorePercent}% nhưng bị giới hạn trần còn ${result.finalScorePercent}% vì còn ${result.requiredGaps.length} yêu cầu bắt buộc chưa đạt mức đầy đủ (100%).`,
    );
  } else {
    parts.push(
      `Mức độ phù hợp đạt ${result.finalScorePercent}% trên tổng trọng số ${result.totalWeight} (${result.itemCount} tiêu chí được đánh giá).`,
    );
  }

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
