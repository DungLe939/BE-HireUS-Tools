import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { CapabilityStatus } from '../domain/types';

// Các trạng thái năng lực thực tế hợp lệ để phân biệt lỗi trình bày CV với thiếu hụt kỹ năng (UC-JM-03).
const ALLOWED_CAPABILITY_STATUSES: readonly CapabilityStatus[] = [
  'cv_presentation_gap',
  'skill_deficit',
  'undetermined',
];

/**
 * Thông tin xác nhận của người dùng cho từng yêu cầu chưa đạt mức 1.00 trước khi sinh gợi ý Skill Gap.
 */
export class SkillGapConfirmationDto {
  // Mã UUID của bản ghi public.matching_requirements cần cập nhật bối cảnh năng lực.
  @IsUUID('all', { message: 'requirementId phải là định dạng UUID hợp lệ.' })
  requirementId!: string;

  // Phân loại nguyên nhân lỗ hổng: thiếu cách trình bày CV, thiếu năng lực thật hay chưa xác định.
  @IsIn(ALLOWED_CAPABILITY_STATUSES, {
    message:
      'capabilityStatus chỉ chấp nhận cv_presentation_gap, skill_deficit hoặc undetermined.',
  })
  capabilityStatus!: CapabilityStatus;

  // Mô tả trải nghiệm thực tế người dùng bổ sung (chỉ dùng cho gợi ý Skill Gap, tuyệt đối không làm đổi điểm đã chấm).
  @IsOptional()
  @IsString({ message: 'userConfirmedContext phải là chuỗi ký tự hoặc null.' })
  @MaxLength(2000, {
    message: 'userConfirmedContext không được vượt quá 2000 ký tự.',
  })
  userConfirmedContext?: string | null;
}

/**
 * DTO đầu vào cho API sinh hoặc cập nhật gợi ý cải thiện CV và lộ trình học Skill Gap (`POST /job-matching/analyses/:id/skill-gap`).
 */
export class GenerateSkillGapDto {
  // Danh sách xác nhận tình trạng năng lực do người dùng cung cấp (tùy chọn).
  @IsOptional()
  @IsArray({ message: 'confirmations phải là một mảng hợp lệ.' })
  @ValidateNested({ each: true })
  @Type(() => SkillGapConfirmationDto)
  confirmations?: SkillGapConfirmationDto[];
}
