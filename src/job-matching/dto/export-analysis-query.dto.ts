import { Transform } from 'class-transformer';
import { IsBoolean, IsIn } from 'class-validator';

// Khai báo danh sách định dạng cần xuất
export const EXPORT_FORMATS = ['md', 'json'] as const;

// Khai báo kiểu ExportFormat là json hoặc md
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

// Định dạng và mức dữ liệu muốn đưa vào file báo cáo.
export class ExportAnalysisQueryDto {

    // Transform chuẩn hoá đầu vào
    @Transform(({ value }: { value: unknown }) =>
        typeof value === 'string' ? value.trim().toLowerCase() || 'md' : value,
    )

    // Kiểm tra có phải dạng md hay json không
    @IsIn(EXPORT_FORMATS, {
        message: "format phải là 'md' hoặc 'json'.",
    })

    format: ExportFormat = 'md';

    // Chuẩn hóa giá trị query thành kiểu boolean.
    @Transform(({ value }: { value: unknown }) => {
        if (value === 'true' || value === '1') return true;
        if (value === 'false' || value === '0') return false;
        return value;
    })

    // Kiểm tra giá trị thuộc kiểu boolean.
    @IsBoolean({ message: 'includeRawText phải là giá trị boolean.' })

    // Mặc định không xuất rawText.
    includeRawText = false;
}
