import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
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
  ConfirmAnalysisDto,
  CreateAnalysisDto,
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
  ) {}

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

  // Khởi tạo phiên đối chiếu CV-JD và bóc tách song song (chưa chấm điểm theo UC-JM-02).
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

  // Cổng xác nhận bắt buộc trước khi đối chiếu bằng chứng CV và chấm điểm BigInt (UC-JM-02).
  @Patch('analyses/:id/confirm')
  confirmAnalysis(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ConfirmAnalysisDto,
  ) {
    return this.jobMatchingService.confirmAndScoreAnalysis(user.id, id, dto);
  }

  // Thử lại bước đang lỗi ('extraction_failed' hoặc 'matching_failed') theo FR-JM-30.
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
