import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { RequireAccessTokenGuard } from '../auth/require-access-token.guard';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import {
  CreateCvDto,
  ListCvTemplatesQueryDto,
  UpdateCvDto,
} from './cv.dto';
import { CvService } from './cv.service';
import type { CvRecordResponse, CvTemplateSummary } from './cv.types';

// Chuẩn hóa lỗi khi param :id không phải UUID hợp lệ để khớp mã VALIDATION_ERROR toàn ứng dụng.
const UUID_PARAM_PIPE = new ParseUUIDPipe({
  exceptionFactory: () =>
    new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Mã CV phải là UUID hợp lệ.',
      details: [{ field: 'id', constraints: ['isUuid'] }],
    }),
});

// Controller quản lý CV theo chủ sở hữu; bắt buộc access token JWT hợp lệ cho Supabase RLS.
@Controller('api/v1/cvs')
@UseGuards(SupabaseAuthGuard, RequireAccessTokenGuard)
export class CvController {
  // Giữ controller mỏng ở biên HTTP; toàn bộ kiểm tra payload và mapping lỗi ở CvService.
  constructor(private readonly cvService: CvService) {}

  // Liệt kê danh sách CV đã lưu (có document) của người dùng hiện tại.
  @Get()
  listCvs(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ items: CvRecordResponse[] }> {
    return this.cvService.listOwnedCvs(user);
  }

  // Đọc chi tiết một CV thuộc quyền sở hữu của người dùng hiện tại.
  @Get(':id')
  getCv(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UUID_PARAM_PIPE) cvId: string,
  ): Promise<CvRecordResponse> {
    return this.cvService.getOwnedCv(user, cvId);
  }

  // Tạo mới CV kèm document nguyên tử; UUID và timestamps do server/database cấp.
  @Post()
  @HttpCode(HttpStatus.CREATED)
  createCv(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateCvDto,
  ): Promise<CvRecordResponse> {
    return this.cvService.createOwnedCv(user, body);
  }

  // Cập nhật nguyên tử CV và kiểm soát revision chống ghi đè nhiều tab.
  @Patch(':id')
  updateCv(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UUID_PARAM_PIPE) cvId: string,
    @Body() body: UpdateCvDto,
  ): Promise<CvRecordResponse> {
    return this.cvService.updateOwnedCv(user, cvId, body);
  }

  // Xóa CV thuộc quyền sở hữu; trả 204 No Content khi thành công.
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteCv(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UUID_PARAM_PIPE) cvId: string,
  ): Promise<void> {
    return this.cvService.deleteOwnedCv(user, cvId);
  }
}

// Controller đọc danh mục mẫu CV; bắt buộc access token JWT hợp lệ cho Supabase RLS.
@Controller('api/v1/cv-templates')
@UseGuards(SupabaseAuthGuard, RequireAccessTokenGuard)
export class CvTemplateController {
  // Dùng chung CvService để kiểm soát truy cập và ánh xạ lỗi lưu trữ nhất quán.
  constructor(private readonly cvService: CvService) {}

  // Trả danh sách mẫu CV; có thể lọc chỉ mẫu đang mở chọn mới bằng ?activeOnly=true.
  @Get()
  listTemplates(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListCvTemplatesQueryDto,
  ): Promise<{ items: CvTemplateSummary[] }> {
    return this.cvService.listTemplates(user, query.activeOnly ?? false);
  }
}
