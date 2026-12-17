import { Transform, Type } from 'class-transformer';
import {
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { ImportanceLevel } from '../domain/types';

// Các giá trị mức độ quan trọng hợp lệ của một yêu cầu JD theo BR-JM-03.
const ALLOWED_IMPORTANCE_VALUES: readonly ImportanceLevel[] = [
  'required',
  'preferred',
  'unspecified',
];

// Chuẩn hóa chuỗi rỗng từ client về null khi người dùng muốn xóa chuyên môn đã gán.
function emptyStringToNull(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Mô tả một thao tác chỉnh sửa lỗi bóc tách trên từng yêu cầu JD trước khi chốt xác nhận (UC-JM-02).
 */
export class RequirementEditDto {
  // Mã UUID của bản ghi public.matching_requirements cần điều chỉnh hoặc loại bỏ.
  @IsUUID('all', { message: 'requirementId phải là định dạng UUID hợp lệ.' })
  requirementId!: string;

  // Nhãn hiển thị mới của yêu cầu nếu người dùng sửa lại cách diễn đạt.
  @IsOptional()
  @IsString({ message: 'displayLabel phải là chuỗi ký tự.' })
  @Matches(/\S/, { message: 'displayLabel không được để trống hoặc chỉ chứa khoảng trắng.' })
  displayLabel?: string;

  // Điều chỉnh mức độ quan trọng (required / preferred / unspecified) theo nội dung JD thực tế.
  @IsOptional()
  @IsIn(ALLOWED_IMPORTANCE_VALUES, {
    message: 'importance chỉ chấp nhận required, preferred hoặc unspecified.',
  })
  importance?: ImportanceLevel;

  // Đánh dấu true nếu người dùng muốn loại bỏ yêu cầu bị bóc tách nhầm khỏi danh sách chấm điểm.
  @IsOptional()
  @IsBoolean({ message: 'removed phải là giá trị boolean.' })
  removed?: boolean;
}

/**
 * DTO cho cổng xác nhận bắt buộc trước khi chấm điểm (`PATCH /job-matching/analyses/:id/confirm`).
 *
 * Bảo đảm bất biến UC-JM-02: trường `confirmed` bắt buộc phải là `true` thì máy chủ mới cho phép
 * chạy đối chiếu bằng chứng và tính điểm chính thức.
 */
export class ConfirmAnalysisDto {
  // Cờ xác nhận của người dùng; bất kỳ giá trị nào khác `true` (kể cả `false`) đều bị ValidationPipe chặn HTTP 400.
  @IsBoolean({ message: 'confirmed phải là giá trị boolean.' })
  @Equals(true, {
    message: 'Bắt buộc confirmed=true để xác nhận dữ liệu trước khi chấm điểm (UC-JM-02).',
  })
  confirmed!: true;

  // Mã chuyên môn CV (SPEC_*) sau khi người dùng xác nhận hoặc điều chỉnh lại để khắc phục BR-JM-01.
  @Transform(({ value }) => emptyStringToNull(value))
  @IsOptional()
  @IsString({ message: 'cvSpecialization phải là chuỗi mã SPEC_* hoặc null.' })
  @MaxLength(64, { message: 'cvSpecialization không được vượt quá 64 ký tự.' })
  cvSpecialization?: string | null;

  // Mã chuyên môn JD (SPEC_*) sau khi người dùng xác nhận hoặc điều chỉnh lại.
  @Transform(({ value }) => emptyStringToNull(value))
  @IsOptional()
  @IsString({ message: 'jdSpecialization phải là chuỗi mã SPEC_* hoặc null.' })
  @MaxLength(64, { message: 'jdSpecialization không được vượt quá 64 ký tự.' })
  jdSpecialization?: string | null;

  // Danh sách chỉnh sửa/loại bỏ yêu cầu JD trước khi khóa phiên bản và chấm điểm.
  @IsOptional()
  @IsArray({ message: 'requirementEdits phải là một mảng hợp lệ.' })
  @ValidateNested({ each: true })
  @Type(() => RequirementEditDto)
  requirementEdits?: RequirementEditDto[];
}
