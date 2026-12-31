import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  FileFieldsInterceptor,
  FileInterceptor,
} from '@nestjs/platform-express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../auth/current-user.decorator';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';

import {
  CreateAnalysisDto,
  ExportAnalysisQueryDto,
  GenerateSkillGapDto,
  ListAnalysesQueryDto,
} from './dto';

import {
  JobMatchingService,
  type UploadedMulterFile,
} from './services/job-matching.service';
import { MAX_PDF_BYTES } from './services/pdf-reader.service';
import { SkillGapService } from './services/skill-gap.service';

/**
 * Controller REST API cho phân hệ Job Matching & Skill Gap (`/job-matching/*`).
 *
 * Toàn bộ endpoint đều được bảo vệ bằng `SupabaseAuthGuard` và gắn định danh chủ sở hữu
 * qua `@CurrentUser()` để bảo đảm cô lập dữ liệu giữa các tài khoản.
 * Hợp đồng đầu vào/đầu ra tuân thủ `backend/contracts/job-matching.openapi.yaml`.
 */
@Controller('job-matching')
@UseGuards(SupabaseAuthGuard)
export class JobMatchingController {
  constructor(
    private readonly jobMatchingService: JobMatchingService,
    private readonly skillGapService: SkillGapService,
  ) { }

  // Tải lên tệp CV PDF (<= 10 MB), trích xuất văn bản xem trước và lưu metadata vào public.uploaded_cvs.
  @Post('cvs')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_PDF_BYTES },
    }),
  )
  uploadCv(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: UploadedMulterFile,
  ) {
    return this.jobMatchingService.uploadCv(user.id, file);
  }

  // Liệt kê danh sách tệp CV PDF đã tải lên của tài khoản hiện tại (mới nhất trước).
  @Get('cvs')
  listUploadedCvs(@CurrentUser() user: AuthenticatedUser) {
    return this.jobMatchingService.listUploadedCvs(user.id);
  }

  // Trả tệp CV PDF gốc dạng inline để trình duyệt hiển thị xem trước trước khi đối chiếu (chỉ chủ sở hữu được xem).
  @Get('cvs/:id/file')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'private, max-age=300')
  async getUploadedCvFile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<StreamableFile> {
    const file = await this.jobMatchingService.getUploadedCvFile(user.id, id);
    const safeAscii =
      file.filename
        .replace(/[^\x20-\x7E]/g, '_')
        .replace(/["\\;\r\n]/g, '_')
        .trim() || 'cv.pdf';
    const encodedUtf8 = encodeURIComponent(file.filename);
    return new StreamableFile(file.buffer, {
      type: 'application/pdf',
      disposition: `inline; filename="${safeAscii}"; filename*=UTF-8''${encodedUtf8}`,
      length: file.buffer.byteLength,
    });
  }

  // Khởi tạo phiên đối chiếu CV-JD, bóc tách song song, kiểm tra lệch chuyên môn (BR-JM-01) và chấm điểm thẳng BigInt.
  @Post('analyses')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'cvFile', maxCount: 1 },
        { name: 'jdFile', maxCount: 1 },
      ],
      {
        limits: { fileSize: MAX_PDF_BYTES },
      },
    ),
  )
  createAnalysis(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: CreateAnalysisDto,
    @UploadedFiles()
    files?: {
      cvFile?: UploadedMulterFile[];
      jdFile?: UploadedMulterFile[];
    },
  ) {
    return this.jobMatchingService.createAnalysis(user.id, dto, files);
  }

  // Xem danh sách lịch sử các phiên phân tích của tài khoản hiện tại có phân trang (UC-JM-04).
  @Get('analyses')
  listAnalyses(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListAnalysesQueryDto,
  ) {
    return this.jobMatchingService.listAnalyses(user.id, query);
  }

  // Xem chi tiết đầy đủ một phiên phân tích thuộc tài khoản hiện tại (UC-JM-04).
  @Get('analyses/:id')
  getAnalysisDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.jobMatchingService.getAnalysisDetail(user.id, id);
  }

  // Xuất báo cáo của phiên phân tích đã lưu dưới dạng file.
  @Get('analyses/:id/export')
  @Header('X-Content-Type-Options', 'nosniff')
  @Header('Cache-Control', 'private, no-store')
  async exportAnalysis(

    // Lấy thông tin người dùng.
    @CurrentUser() user: AuthenticatedUser,

    // Lấy ID phiên phân tích và kiểm tra định dạng UUID.
    @Param('id', ParseUUIDPipe) id: string,

    // Tiếp nhận, valid các query parameter.
    @Query() query: ExportAnalysisQueryDto,
  ): Promise<StreamableFile> {

    // Call service để lấy dữ liệu
    const file = await this.jobMatchingService.exportAnalysis(user.id, id, query);

    // Mã hóa tên file.
    const utf8Name = encodeURIComponent(file.utf8Filename);

    // Đóng gói dữ liệu file để backend truyền về FE.
    return new StreamableFile(file.buffer, {

      // Xác định MIME type của file (json hoặc md).
      type: file.contentType,

      // Yêu cầu trình duyệt tải xuống thay vì hiển thị trực tiếp.
      disposition: `attachment; filename="${file.asciiFilename}"; filename*=UTF-8''${utf8Name}`,

      // Xác định kích thước file theo số byte để thiết lập Content-Length.
      length: file.buffer.byteLength,
    });
  }

  // Thử lại bước đang lỗi ('extraction_failed' hoặc 'matching_failed') và hoàn tất chấm điểm theo FR-JM-30.
  @Post('analyses/:id/retry')
  @HttpCode(HttpStatus.OK)
  retryAnalysis(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.jobMatchingService.retryAnalysis(user.id, id);
  }

  // Sinh hoặc cập nhật gợi ý cải thiện CV và lộ trình học Skill Gap trên phiên đã 'matched' (UC-JM-03).
  @Post('analyses/:id/skill-gap')
  @HttpCode(HttpStatus.OK)
  generateSkillGap(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: GenerateSkillGapDto,
  ) {
    return this.skillGapService.generateSkillGapRecommendations(
      user.id,
      id,
      dto,
    );
  }
}
