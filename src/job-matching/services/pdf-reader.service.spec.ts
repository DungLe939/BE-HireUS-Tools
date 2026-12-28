import { BadRequestException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PasswordException, PDFParse } from 'pdf-parse';
import {
  MAX_PDF_BYTES,
  MIN_TEXT_CHARS,
  PdfExtractionError,
  PdfReaderService,
} from './pdf-reader.service';

/**
 * Tạo buffer PDF 1.4 tối giản hợp lệ chứa một dòng văn bản ASCII để phục vụ kiểm thử
 * đọc PDF thật bằng `pdf-parse` mà không phụ thuộc file nhị phân bên ngoài.
 */
function buildMinimalPdfBuffer(pageText: string): Buffer {
  const safeText = pageText.replace(/[()\\]/g, ' ');
  const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${safeText}) Tj\nET\n`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }

  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

/**
 * Bộ kiểm thử đơn vị cho `PdfReaderService`.
 *
 * Mục tiêu:
 * - Xác minh trích xuất thành công văn bản, số trang, kích thước và mã băm SHA-256 64 ký tự hex từ PDF hợp lệ.
 * - Xác minh từ chối buffer rỗng, tệp vượt ngưỡng 10 MB, tệp thiếu chữ ký `%PDF-` và PDF ảnh quét (< 30 ký tự)
 *   bằng `PdfExtractionError` (kế thừa `BadRequestException` để trả HTTP 400).
 */
describe('PdfReaderService', () => {
  let service: PdfReaderService;

  beforeEach(() => {
    service = new PdfReaderService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // Kiểm tra đọc thành công buffer PDF hợp lệ có >= 30 ký tự, tính đúng SHA-256 và làm sạch tên file.
  it('trích xuất đúng văn bản, số trang và SHA-256 từ tệp PDF hợp lệ', async () => {
    const sampleText =
      'Nguyen Van A - Backend Developer TypeScript NestJS PostgreSQL Docker';
    const pdfBuffer = buildMinimalPdfBuffer(sampleText);
    const expectedSha256 = createHash('sha256').update(pdfBuffer).digest('hex');

    const result = await service.extractFromBuffer(
      pdfBuffer,
      '../../uploads/cv-ung-vien.pdf',
    );

    expect(result.filename).toBe('cv-ung-vien.pdf');
    expect(result.pageCount).toBe(1);
    expect(result.text).toContain('Backend Developer TypeScript NestJS');
    expect(result.charCount).toBe(result.text.length);
    expect(result.charCount).toBeGreaterThanOrEqual(MIN_TEXT_CHARS);
    expect(result.pages).toHaveLength(1);
    expect(result.fileSizeBytes).toBe(pdfBuffer.length);
    expect(result.fileSha256).toBe(expectedSha256);
    expect(result.fileSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  // Kiểm tra từ chối buffer rỗng với PdfExtractionError (BadRequestException -> HTTP 400).
  it('từ chối buffer rỗng', async () => {
    await expect(
      service.extractFromBuffer(Buffer.alloc(0), 'empty.pdf'),
    ).rejects.toThrow(PdfExtractionError);

    await expect(
      service.extractFromBuffer(Buffer.alloc(0), 'empty.pdf'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // Kiểm tra từ chối tệp vượt quá giới hạn tối đa MAX_PDF_BYTES (10 MB).
  it('từ chối tệp PDF vượt quá giới hạn 10 MB', async () => {
    const oversized = Buffer.alloc(MAX_PDF_BYTES + 1, 0x20);
    // Ghi tiền tố %PDF- để chứng minh cơ chế chặn dung lượng chạy trước/độc lập chữ ký.
    oversized.write('%PDF-1.4\n', 0, 'latin1');

    await expect(
      service.extractFromBuffer(oversized, 'huge.pdf'),
    ).rejects.toThrow(/vượt quá giới hạn tối đa 10 MB/);
  });

  // Kiểm tra từ chối tệp không phải PDF (thiếu chữ ký %PDF- ở phần đầu tệp).
  it('từ chối tệp không có chữ ký %PDF-', async () => {
    const notPdf = Buffer.from(
      'Đây là nội dung văn bản thuần chứ không phải tệp PDF hợp lệ.',
      'utf-8',
    );

    await expect(
      service.extractFromBuffer(notPdf, 'fake.pdf'),
    ).rejects.toThrow(/thiếu chữ ký %PDF-/);
  });

  // Kiểm tra từ chối PDF dạng ảnh quét hoặc chứa ít hơn 30 ký tự văn bản trích xuất được.
  it('từ chối PDF rỗng hoặc ảnh scan có văn bản dưới 30 ký tự', async () => {
    const shortPdf = buildMinimalPdfBuffer('CV ngan');

    await expect(
      service.extractFromBuffer(shortPdf, 'scan.pdf'),
    ).rejects.toThrow(/tối thiểu 30 ký tự/);
  });

  // Kiểm tra từ chối PDF có đặt mật khẩu/mã hóa và vẫn giải phóng tài nguyên parser trong finally.
  it('từ chối PDF đặt mật khẩu (PasswordException) và vẫn gọi destroy()', async () => {
    const validHeaderPdf = buildMinimalPdfBuffer(
      'Noi dung gia lap truoc khi bi chan boi PasswordException',
    );
    jest
      .spyOn(PDFParse.prototype, 'getText')
      .mockRejectedValueOnce(new PasswordException('Password required'));
    const destroySpy = jest
      .spyOn(PDFParse.prototype, 'destroy')
      .mockResolvedValueOnce(undefined);

    await expect(
      service.extractFromBuffer(validHeaderPdf, 'locked.pdf'),
    ).rejects.toThrow(/đặt mật khẩu hoặc bị mã hóa/);
    expect(destroySpy).toHaveBeenCalledTimes(1);
  });
});
