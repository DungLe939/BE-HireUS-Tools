import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * DTO tham số truy vấn phân trang cho danh sách lịch sử phiên phân tích (`GET /job-matching/analyses`).
 */
export class ListAnalysesQueryDto {
  // Số lượng bản ghi tối đa trên mỗi trang (từ 1 đến 50, mặc định 20 theo OpenAPI).
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'limit phải là số nguyên.' })
  @Min(1, { message: 'limit tối thiểu là 1.' })
  @Max(50, { message: 'limit tối đa là 50.' })
  limit: number = 20;

  // Vị trí bắt đầu lấy dữ liệu phân trang (tối thiểu 0, mặc định 0).
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'offset phải là số nguyên.' })
  @Min(0, { message: 'offset tối thiểu là 0.' })
  offset: number = 0;
}
