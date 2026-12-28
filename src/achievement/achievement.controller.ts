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
  CreateAchievementDto,
  ListAchievementsQueryDto,
  UpdateAchievementDto,
} from './achievement.dto';
import { AchievementService } from './achievement.service';
import type { AchievementRecordResponse } from './achievement.types';

// Chuẩn hóa lỗi khi param :id không phải UUID hợp lệ để khớp mã VALIDATION_ERROR toàn ứng dụng.
const UUID_PARAM_PIPE = new ParseUUIDPipe({
  exceptionFactory: () =>
    new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Mã thành tựu phải là UUID hợp lệ.',
      details: [{ field: 'id', constraints: ['isUuid'] }],
    }),
});

// Controller quản lý ngân hàng thành tựu cá nhân; bắt buộc access token JWT hợp lệ cho Supabase RLS.
@Controller('api/v1/achievements')
@UseGuards(SupabaseAuthGuard, RequireAccessTokenGuard)
export class AchievementController {
  // Giữ controller mỏng ở biên HTTP; kiểm tra chéo và mapping lỗi nằm trong AchievementService.
  constructor(private readonly achievementService: AchievementService) {}

  // Liệt kê các mục thành tựu của tài khoản hiện tại, hỗ trợ lọc itemType và sourceType.
  @Get()
  listAchievements(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: ListAchievementsQueryDto,
  ): Promise<{ items: AchievementRecordResponse[] }> {
    return this.achievementService.listOwnedAchievements(user, query);
  }

  // Đọc chi tiết một mục thành tựu thuộc quyền sở hữu của người dùng hiện tại.
  @Get(':id')
  getAchievement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UUID_PARAM_PIPE) achievementId: string,
  ): Promise<AchievementRecordResponse> {
    return this.achievementService.getOwnedAchievement(user, achievementId);
  }

  // Tạo mới mục thành tựu; UUID và timestamps do PostgreSQL cấp.
  @Post()
  @HttpCode(HttpStatus.CREATED)
  createAchievement(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: CreateAchievementDto,
  ): Promise<AchievementRecordResponse> {
    return this.achievementService.createOwnedAchievement(user, body);
  }

  // Cập nhật từng phần mục thành tựu thuộc sở hữu tài khoản hiện tại.
  @Patch(':id')
  updateAchievement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UUID_PARAM_PIPE) achievementId: string,
    @Body() body: UpdateAchievementDto,
  ): Promise<AchievementRecordResponse> {
    return this.achievementService.updateOwnedAchievement(
      user,
      achievementId,
      body,
    );
  }

  // Xóa mục thành tựu thuộc sở hữu tài khoản hiện tại; bản sao đã nằm trong CV vẫn giữ nguyên.
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteAchievement(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', UUID_PARAM_PIPE) achievementId: string,
  ): Promise<void> {
    return this.achievementService.deleteOwnedAchievement(user, achievementId);
  }
}
