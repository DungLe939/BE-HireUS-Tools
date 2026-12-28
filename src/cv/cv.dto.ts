import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
  registerDecorator,
  type ValidationArguments,
  type ValidationOptions,
} from 'class-validator';
import { CV_SCHEMA_VERSION } from './cv.types';

// Decorator đếm độ dài theo Unicode code points (Array.from) để khớp length() trong PostgreSQL với ký tự ngoài BMP.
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

// Thông tin cá nhân trong CV; cho phép chuỗi rỗng để Empty CV vẫn lưu hợp lệ theo BR-CV-04.
export class CvPersonalInfoDto {
  @IsString()
  @MaxLength(150)
  fullName!: string;

  @IsString()
  @MaxLength(255)
  headline!: string;

  @IsString()
  @MaxLength(320)
  email!: string;

  @IsString()
  @MaxLength(32)
  phone!: string;

  @IsString()
  @MaxLength(255)
  location!: string;
}

// Mục học vấn kèm id ổn định để giữ thứ tự và target cho SeekerBot.
export class CvEducationItemDto {
  @IsString()
  @MinLength(1)
  @MaxCodePointLength(128)
  @Matches(/\S/)
  id!: string;

  @IsString()
  @MaxLength(255)
  school!: string;

  @IsString()
  @MaxLength(255)
  program!: string;

  @IsString()
  @MaxLength(120)
  period!: string;

  @IsString()
  @MaxLength(4000)
  details!: string;
}

// Mục kinh nghiệm làm việc kèm id ổn định.
export class CvExperienceItemDto {
  @IsString()
  @MinLength(1)
  @MaxCodePointLength(128)
  @Matches(/\S/)
  id!: string;

  @IsString()
  @MaxLength(255)
  organization!: string;

  @IsString()
  @MaxLength(255)
  role!: string;

  @IsString()
  @MaxLength(120)
  period!: string;

  @IsString()
  @MaxLength(4000)
  description!: string;
}

// Mục dự án cá nhân/đồ án trong CV.
export class CvProjectItemDto {
  @IsString()
  @MinLength(1)
  @MaxCodePointLength(128)
  @Matches(/\S/)
  id!: string;

  @IsString()
  @MaxLength(255)
  name!: string;

  @IsString()
  @MaxLength(500)
  technologies!: string;

  @IsString()
  @MaxLength(4000)
  description!: string;
}

// Mục kỹ năng dạng danh sách có id ổn định.
export class CvSkillItemDto {
  @IsString()
  @MinLength(1)
  @MaxCodePointLength(128)
  @Matches(/\S/)
  id!: string;

  @IsString()
  @MaxLength(150)
  name!: string;
}

// Mục liên kết ngoài (GitHub, Portfolio, LinkedIn...).
export class CvLinkItemDto {
  @IsString()
  @MinLength(1)
  @MaxCodePointLength(128)
  @Matches(/\S/)
  id!: string;

  @IsString()
  @MaxLength(150)
  label!: string;

  @IsString()
  @MaxLength(2048)
  url!: string;
}

// Bản sao thành tựu được nhúng trong CV; độc lập hoàn toàn với thư viện user_achievements.
export class CvAchievementItemDto {
  @IsString()
  @MinLength(1)
  @MaxCodePointLength(128)
  @Matches(/\S/)
  id!: string;

  @IsString()
  @MaxLength(255)
  title!: string;

  @IsString()
  @MaxLength(4000)
  description!: string;
}

// DTO toàn bộ nội dung CvDocument v1; ValidationPipe whitelist chặn mọi field lạ trong JSONB.
export class CvDocumentDto {
  @IsDefined()
  @ValidateNested()
  @Type(() => CvPersonalInfoDto)
  personalInfo!: CvPersonalInfoDto;

  @IsString()
  @MaxLength(5000)
  summary!: string;

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CvEducationItemDto)
  education!: CvEducationItemDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CvExperienceItemDto)
  experience!: CvExperienceItemDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CvProjectItemDto)
  projects!: CvProjectItemDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CvSkillItemDto)
  skills!: CvSkillItemDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CvLinkItemDto)
  links!: CvLinkItemDto[];

  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CvAchievementItemDto)
  achievements!: CvAchievementItemDto[];
}

// DTO tạo mới CV: server tự cấp UUID và ownership từ token; không nhận id/userId từ client.
export class CreateCvDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title!: string;

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  selectedTemplate!: string;

  @IsOptional()
  @IsInt()
  @IsIn([CV_SCHEMA_VERSION])
  schemaVersion?: number;

  @IsDefined()
  @ValidateNested()
  @Type(() => CvDocumentDto)
  document!: CvDocumentDto;
}

// DTO cập nhật CV kèm mốc expectedUpdatedAt để phát hiện ghi đè đồng thời giữa nhiều tab.
export class UpdateCvDto extends CreateCvDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsISO8601({ strict: true })
  expectedUpdatedAt!: string;
}

// Query lọc catalog mẫu CV; chỉ chấp nhận chuỗi boolean hợp lệ 'true' hoặc 'false'.
export class ListCvTemplatesQueryDto {
  @Transform(({ value }) => {
    if (value === 'true') {
      return true;
    }
    if (value === 'false') {
      return false;
    }
    return value;
  })
  @IsOptional()
  @IsBoolean()
  activeOnly?: boolean;
}
