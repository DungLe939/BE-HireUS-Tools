import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import {
  ACHIEVEMENT_ITEM_TYPES,
  ACHIEVEMENT_LIMITS,
  ACHIEVEMENT_SOURCE_TYPES,
  type AchievementItemType,
  type AchievementSourceType,
} from './achievement.types';

const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const HTTP_URL_PATTERN = /^https?:\/\/[^\s/?#]+([/?#][^\s]*)?$/i;

// Kiểm tra độ dài chuỗi theo Unicode code points (Array.from) để khớp length() trong PostgreSQL với ký tự ngoài BMP.
function MaxCodePointLength(
  max: number,
  validationOptions?: ValidationOptions,
) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'maxCodePointLength',
      target: object.constructor,
      propertyName,
      constraints: [max],
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments) {
          const limit = args.constraints[0] as number;
          return typeof value === 'string' && Array.from(value).length <= limit;
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must contain at most ${args.constraints[0]} Unicode characters`;
        },
      },
    });
  };
}

// Kiểm tra định dạng ngày lịch YYYY-MM-DD thực sự tồn tại (chặn ngày sai như 2026-02-30).
export function isValidCalendarDateString(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const match = CALENDAR_DATE_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

// Decorator bảo đảm giá trị ngày thuộc định dạng YYYY-MM-DD hợp lệ trên lịch.
function IsCalendarDateString(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isCalendarDateString',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          return isValidCalendarDateString(value);
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be a valid YYYY-MM-DD calendar date`;
        },
      },
    });
  };
}

// Kiểm tra URL http/https hợp lệ theo cùng chuẩn CHECK của public.user_achievements.github_repo_url.
export function isValidHttpUrlString(value: string): boolean {
  const trimmed = value.trim();
  if (
    !trimmed ||
    trimmed.length > ACHIEVEMENT_LIMITS.githubRepoUrlMaxLength ||
    !HTTP_URL_PATTERN.test(trimmed)
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// Decorator cho phép chuỗi trắng (sẽ chuẩn hóa về null) hoặc một URL http/https hợp lệ.
function IsOptionalHttpUrlOrBlank(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isOptionalHttpUrlOrBlank',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (typeof value !== 'string') {
            return false;
          }
          if (!value.trim()) {
            return true;
          }
          return isValidHttpUrlString(value);
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be a valid http(s) URL`;
        },
      },
    });
  };
}

// Decorator kiểm tra mảng techStack gồm tối đa 50 chuỗi không rỗng, mỗi mục tối đa 50 Unicode code points.
function IsValidTechStack(validationOptions?: ValidationOptions) {
  return (object: object, propertyName: string) => {
    registerDecorator({
      name: 'isValidTechStack',
      target: object.constructor,
      propertyName,
      options: validationOptions,
      validator: {
        validate(value: unknown) {
          if (!Array.isArray(value)) {
            return false;
          }
          if (value.length > ACHIEVEMENT_LIMITS.techStackMaxItems) {
            return false;
          }
          return value.every(
            (item) =>
              typeof item === 'string' &&
              item.trim().length > 0 &&
              Array.from(item.trim()).length <=
                ACHIEVEMENT_LIMITS.techStackItemMaxCodePoints,
          );
        },
        defaultMessage(args: ValidationArguments) {
          return `${args.property} must be an array of at most ${ACHIEVEMENT_LIMITS.techStackMaxItems} non-empty strings (each <= ${ACHIEVEMENT_LIMITS.techStackItemMaxCodePoints} characters)`;
        },
      },
    });
  };
}

// Query tùy chọn lọc danh sách Achievement theo loại mục hoặc nguồn tạo.
export class ListAchievementsQueryDto {
  @IsOptional()
  @IsIn(ACHIEVEMENT_ITEM_TYPES)
  itemType?: AchievementItemType;

  @IsOptional()
  @IsIn(ACHIEVEMENT_SOURCE_TYPES)
  sourceType?: AchievementSourceType;
}

// Payload tạo mới Achievement; chỉ bắt buộc title để tương thích form tối giản hiện tại của Frontend.
export class CreateAchievementDto {
  @IsString()
  @Matches(/\S/)
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.titleMaxCodePoints)
  title!: string;

  // Trường description là NOT NULL trong DB nên chỉ chấp nhận undefined (mặc định '') hoặc chuỗi, từ chối null.
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.descriptionMaxCodePoints)
  description?: string;

  @IsOptional()
  @IsIn(ACHIEVEMENT_ITEM_TYPES)
  itemType?: AchievementItemType | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(ACHIEVEMENT_SOURCE_TYPES)
  sourceType?: AchievementSourceType;

  @IsOptional()
  @IsString()
  @MaxLength(ACHIEVEMENT_LIMITS.githubRepoUrlMaxLength)
  @IsOptionalHttpUrlOrBlank()
  githubRepoUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.repoDescriptionRawMaxCodePoints)
  repoDescriptionRaw?: string | null;

  @IsOptional()
  @IsString()
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.roleMaxCodePoints)
  role?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsValidTechStack()
  techStack?: string[];

  @IsOptional()
  @IsString()
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.personalContributionMaxCodePoints)
  personalContribution?: string | null;

  @IsOptional()
  @IsCalendarDateString()
  startDate?: string | null;

  @IsOptional()
  @IsCalendarDateString()
  endDate?: string | null;
}

// Payload cập nhật từng phần; phân biệt chặt trường non-nullable (từ chối null) và trường nullable (xóa được bằng null).
export class UpdateAchievementDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Matches(/\S/)
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.titleMaxCodePoints)
  title?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.descriptionMaxCodePoints)
  description?: string;

  @IsOptional()
  @IsIn(ACHIEVEMENT_ITEM_TYPES)
  itemType?: AchievementItemType | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(ACHIEVEMENT_SOURCE_TYPES)
  sourceType?: AchievementSourceType;

  @IsOptional()
  @IsString()
  @MaxLength(ACHIEVEMENT_LIMITS.githubRepoUrlMaxLength)
  @IsOptionalHttpUrlOrBlank()
  githubRepoUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.repoDescriptionRawMaxCodePoints)
  repoDescriptionRaw?: string | null;

  @IsOptional()
  @IsString()
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.roleMaxCodePoints)
  role?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsValidTechStack()
  techStack?: string[];

  @IsOptional()
  @IsString()
  @MaxCodePointLength(ACHIEVEMENT_LIMITS.personalContributionMaxCodePoints)
  personalContribution?: string | null;

  @IsOptional()
  @IsCalendarDateString()
  startDate?: string | null;

  @IsOptional()
  @IsCalendarDateString()
  endDate?: string | null;
}
