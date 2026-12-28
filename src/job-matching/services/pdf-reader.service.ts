import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import { PasswordException, PDFParse } from 'pdf-parse';

// Giới hạn dung lượng tối đa cho mỗi tệp PDF tải lên là 10 MB để tránh quá tải bộ nhớ máy chủ.
export const MAX_PDF_BYTES = 10 * 1024 * 1024;

// Ngưỡng tối thiểu ký tự văn bản hợp lệ; thấp hơn mức này bị xem là PDF rỗng hoặc ảnh scan chưa OCR.
export const MIN_TEXT_CHARS = 30;

// Ngoại lệ chuyên biệt cho bước đọc PDF; kế thừa BadRequestException để NestJS tự động trả HTTP 400.
export class PdfExtractionError extends BadRequestException {
  constructor(message: string) {
    super(message);
    this.name = 'PdfExtractionError';
  }
}

// Nội dung văn bản đã chuẩn hóa của từng trang trong tệp PDF.
export interface PdfPageText {
  pageNumber: number;
  text: string;
}

// Kết quả bóc tách văn bản và siêu dữ liệu băm SHA-256 trả về từ PdfReaderService.
export interface PdfExtractionOutput {
  filename: string;
  pageCount: number;
  charCount: number;
  text: string;
  pages: PdfPageText[];
  fileSha256: string;
  fileSizeBytes: number;
}

/**
 * Chuẩn hóa khoảng trắng trên từng trang văn bản trích xuất từ PDF
 * nhưng vẫn giữ cấu trúc ngắt dòng để đối chiếu trích dẫn nguyên văn (quote span).
 */
function normalizePageText(rawText: string): string {
  const unified = rawText
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  const normalizedLines = unified
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim());

  return normalizedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Dịch vụ trích xuất văn bản an toàn từ buffer nhị phân của tệp PDF (CV hoặc JD).
 *
 * Quy trình kiểm tra đầu vào:
 * 1. Kiểm tra buffer không rỗng và không vượt quá giới hạn 10 MB.
 * 2. Kiểm tra chữ ký `%PDF-` trong 1024 byte đầu tiên (cho phép khoảng trắng dẫn đầu).
 * 3. Tính mã băm SHA-256 (64 ký tự hex) phục vụ lưu vết và kiểm tra toàn vẹn.
 * 4. Đọc văn bản từng trang qua `pdf-parse` v2 (`PDFParse`) và giải phóng tài nguyên trong `finally`.
 * 5. Từ chối tệp đặt mật khẩu/mã hóa hoặc tệp ảnh quét có độ dài văn bản < 30 ký tự.
 */
@Injectable()
export class PdfReaderService {
  // Đọc và trích xuất toàn bộ văn bản từ buffer PDF đầu vào.
  async extractFromBuffer(
    buffer: Buffer,
    filename = 'document.pdf',
  ): Promise<PdfExtractionOutput> {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new PdfExtractionError(
        'Tệp PDF đang rỗng, không thể trích xuất nội dung.',
      );
    }

    if (buffer.length > MAX_PDF_BYTES) {
      const sizeMb = (buffer.length / (1024 * 1024)).toFixed(1);
      throw new PdfExtractionError(
        `Kích thước tệp PDF (${sizeMb} MB) vượt quá giới hạn tối đa 10 MB.`,
      );
    }

    // Kiểm tra chữ ký tệp PDF chuẩn ở vùng đầu dữ liệu nhị phân.
    const headProbe = buffer.subarray(0, 1024).toString('latin1').trimStart();
    if (!headProbe.startsWith('%PDF-')) {
      throw new PdfExtractionError(
        'Tệp tải lên không đúng định dạng PDF chuẩn (thiếu chữ ký %PDF-).',
      );
    }

    // Tính SHA-256 dạng chuỗi hex 64 ký tự khớp ràng buộc CHECK trong PostgreSQL.
    const fileSha256 = createHash('sha256').update(buffer).digest('hex');
    const safeFilename = basename(filename || 'document.pdf') || 'document.pdf';

    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    let pages: PdfPageText[] = [];
    let totalPages = 0;

    try {
      const textResult = await parser.getText({ pageJoiner: '' });
      totalPages = textResult.total ?? textResult.pages?.length ?? 0;

      if (Array.isArray(textResult.pages) && textResult.pages.length > 0) {
        pages = textResult.pages.map((page, index) => ({
          pageNumber: typeof page.num === 'number' ? page.num : index + 1,
          text: normalizePageText(page.text ?? ''),
        }));
      } else if (typeof textResult.text === 'string' && textResult.text.trim()) {
        pages = [
          {
            pageNumber: 1,
            text: normalizePageText(textResult.text),
          },
        ];
        totalPages = Math.max(totalPages, 1);
      }
    } catch (error) {
      if (error instanceof PdfExtractionError) {
        throw error;
      }

      // Nhận diện PDF có mật khẩu hoặc bị mã hóa từ ngoại lệ của pdf-parse / pdfjs-dist.
      const errorMessage = error instanceof Error ? error.message : String(error);
      const isPasswordError =
        error instanceof PasswordException ||
        (error instanceof Error && error.name === 'PasswordException') ||
        /password|encrypted/i.test(errorMessage);

      if (isPasswordError) {
        throw new PdfExtractionError(
          'Tệp PDF đang đặt mật khẩu hoặc bị mã hóa, không thể tự động đọc nội dung.',
        );
      }

      throw new PdfExtractionError(
        `Không thể đọc cấu trúc tệp PDF: ${errorMessage}`,
      );
    } finally {
      // Luôn dọn bộ nhớ worker/tài liệu của pdf-parse dù thành công hay thất bại.
      await parser.destroy().catch(() => undefined);
    }

    const fullText = pages
      .map((page) => page.text)
      .filter((pageText) => pageText.length > 0)
      .join('\n\n')
      .trim();

    if (fullText.length < MIN_TEXT_CHARS) {
      throw new PdfExtractionError(
        'Tệp PDF không chứa đủ văn bản có thể trích xuất (tối thiểu 30 ký tự; có thể là PDF dạng ảnh quét/scan).',
      );
    }

    return {
      filename: safeFilename,
      pageCount: totalPages > 0 ? totalPages : pages.length,
      charCount: fullText.length,
      text: fullText,
      pages,
      fileSha256,
      fileSizeBytes: buffer.length,
    };
  }
}
