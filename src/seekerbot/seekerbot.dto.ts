import { Type, Transform } from 'class-transformer';
import {
  IsIn,
  IsDefined,
  IsObject,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

// DTO mục đích giới hạn target vào các trường thật mà giao diện có thể áp dụng.
export class SeekerBotTargetDto {
  // Section phải trùng với loại mục mà Frontend đã định tuyến từ prompt.
  @IsIn(['summary', 'education', 'experience', 'project', 'skill'])
  section!: 'summary' | 'education' | 'experience' | 'project' | 'skill';

  // Summary không có ID riêng; các section dạng danh sách cần ID chuỗi ổn định.
  @ValidateIf((target) => target.section !== 'summary')
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  itemId!: string | null;

  // Service đối chiếu field với whitelist theo section, không nhận path tùy ý.
  @IsString()
  @MaxLength(40)
  field!: string;
}

// DTO công khai chỉ nhận instruction, target chính xác và context CV tối thiểu.
export class CreateSeekerBotSuggestionDto {
  // Chế độ STAR chỉ được chấp nhận cho kinh nghiệm hoặc dự án.
  @IsIn(['guidance', 'star'])
  mode!: 'guidance' | 'star';

  // Tên loại mục được giới hạn theo các section mà Frontend hiện có.
  @IsIn(['summary', 'education', 'experience', 'project', 'skill'])
  targetType!: 'summary' | 'education' | 'experience' | 'project' | 'skill';

  // Phân loại nested DTO để ValidationPipe kiểm tra target ở biên HTTP.
  @IsDefined()
  @ValidateNested()
  @Type(() => SeekerBotTargetDto)
  target!: SeekerBotTargetDto;

  // Chuẩn hóa khoảng trắng trước khi kiểm tra giới hạn và gửi tới provider.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(1500)
  prompt!: string;

  // Service kiểm tra tiếp danh sách key và độ dài từng giá trị theo targetType.
  @IsObject()
  context!: Record<string, unknown>;
}

// DTO ngữ cảnh tổng thể chỉ nhận bản tóm tắt CV đã được Frontend loại thông tin liên hệ.
export class SeekerBotGeneralAdviceContextDto {
  // Giới hạn context để request tư vấn chung không gửi toàn bộ CvDocument không kiểm soát.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(7000)
  cvOverview!: string;
}

// DTO tư vấn toàn CV không có target để tránh gắn lời khuyên chung vào một field giả.
export class CreateSeekerBotGeneralAdviceDto {
  // Chuẩn hóa prompt trước khi gửi, giống giới hạn của operation gợi ý theo field.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(1500)
  prompt!: string;

  // Nested DTO cho phép whitelist chính xác một chuỗi tổng quan CV có giới hạn.
  @IsDefined()
  @ValidateNested()
  @Type(() => SeekerBotGeneralAdviceContextDto)
  context!: SeekerBotGeneralAdviceContextDto;
}
