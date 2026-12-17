import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';

// Các chế độ lưu trữ tệp PDF và lịch sử phiên khi chạy đối chiếu CV–JD.
export const PERSISTENCE_MODES = ['full', 'result_only', 'none'] as const;
export type PersistenceMode = (typeof PERSISTENCE_MODES)[number];

// Chuẩn hóa chuỗi rỗng hoặc chỉ chứa khoảng trắng từ multipart/form-data về undefined để các decorator @IsOptional hoạt động đúng.
function emptyStringToUndefined(
  value: unknown,
  preserveWhitespace = false,
): unknown {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  return preserveWhitespace ? value : trimmed;
}

/**
 * DTO khởi tạo phiên đối chiếu CV-JD tại `POST /job-matching/analyses`.
 *
 * Hỗ trợ dữ liệu `multipart/form-data` kết hợp giữa trường văn bản (`uploadedCvId`, `jdText`, `title`, `company`)
 * và tệp PDF đính kèm (`cvFile`, `jdFile`). Quy tắc XOR chọn đúng 1 nguồn CV và 1 nguồn JD được kiểm tra ở Service.
 */
export class CreateAnalysisDto {
  // Mã UUID của tệp CV PDF đã tải lên trước đó (bắt buộc nếu không gửi kèm tệp cvFile).
  @Transform(({ value }) => emptyStringToUndefined(value))
  @IsOptional()
  @IsUUID('all', { message: 'uploadedCvId phải là định dạng UUID hợp lệ.' })
  uploadedCvId?: string;

  // Nội dung mô tả công việc (JD) dạng văn bản thuần (bắt buộc nếu không gửi kèm tệp jdFile).
  // Giữ nguyên cấu trúc dòng/khoảng trắng để đối chiếu vị trí trích dẫn (spanStart/spanEnd) chính xác.
  @Transform(({ value }) => emptyStringToUndefined(value, true))
  @IsOptional()
  @IsString({ message: 'jdText phải là chuỗi văn bản hợp lệ.' })
  @Matches(/\S/, { message: 'jdText không được chỉ chứa khoảng trắng.' })
  jdText?: string;

  // Tiêu đề vị trí tuyển dụng do người dùng nhập tay (tùy chọn, ưu tiên giữ lại khi hiển thị).
  @Transform(({ value }) => emptyStringToUndefined(value))
  @IsOptional()
  @IsString({ message: 'title phải là chuỗi ký tự hợp lệ.' })
  @MaxLength(500, { message: 'title không được vượt quá 500 ký tự.' })
  title?: string;

  // Tên doanh nghiệp tuyển dụng do người dùng nhập tay (tùy chọn).
  @Transform(({ value }) => emptyStringToUndefined(value))
  @IsOptional()
  @IsString({ message: 'company phải là chuỗi ký tự hợp lệ.' })
  @MaxLength(255, { message: 'company không được vượt quá 255 ký tự.' })
  company?: string;

  // Chế độ lưu trữ & quyền riêng tư: 'full' (mặc định), 'result_only' (không lưu tệp PDF lên Storage), 'none' (không lưu DB & Storage).
  @Transform(({ value }) => emptyStringToUndefined(value))
  @IsOptional()
  @IsIn(PERSISTENCE_MODES, {
    message:
      "persistenceMode phải là một trong 'full', 'result_only' hoặc 'none'.",
  })
  persistenceMode?: PersistenceMode;
}
