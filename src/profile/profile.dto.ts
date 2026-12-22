import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';

// Chỉ cho phép cập nhật fullName và phone; null hoặc chuỗi trắng có nghĩa là xóa giá trị.
export class UpdateProfileDto {
  // Giới hạn cùng độ dài cột migration và trim khoảng trắng trước khi lưu.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MaxLength(150)
  fullName?: string | null;

  // Không áp định dạng quốc gia cho số điện thoại vì nguồn nghiệp vụ chưa quy định chuẩn; giới hạn 30 ký tự khớp PA03 user_profiles.phone.
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string | null;
}
