import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { SupabaseAuthGuard } from '../auth/supabase-auth.guard';
import { UpdateProfileDto } from './profile.dto';
import { ProfileService } from './profile.service';
import type { ProfileResponse } from './profile.service';

// Profile API chỉ định tuyến current-user; không có path nhận userId từ consumer.
@Controller('api/v1/me')
@UseGuards(SupabaseAuthGuard)
export class ProfileController {
  // Controller giữ biên HTTP mỏng và chuyển identity đã xác minh cho service.
  constructor(private readonly profileService: ProfileService) {}

  // Đọc thông tin tối thiểu cho Profile Auto-fill của tài khoản hiện tại.
  @Get('profile')
  getProfile(@CurrentUser() user: AuthenticatedUser): Promise<ProfileResponse> {
    return this.profileService.getCurrentProfile(user);
  }

  // ValidationPipe loại mọi field ngoài fullName/phone trước khi service xử lý.
  @Patch('profile')
  patchProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Body() body: UpdateProfileDto,
  ): Promise<ProfileResponse> {
    return this.profileService.updateCurrentProfile(user, body);
  }
}
