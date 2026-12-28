import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  type AuthenticatedUser,
  requireVerifiedAccessToken,
} from '../auth/auth.types';
import type { UpdateProfileDto } from './profile.dto';
import {
  PROFILE_REPOSITORY,
} from './profile.repository';
import type { ProfileRepository, StoredProfile } from './profile.repository';

export interface ProfileResponse {
  fullName: string | null;
  email: string | null;
  phone: string | null;
}

// Đọc và cập nhật Profile của current user; email chỉ lấy từ token Auth đã xác minh.
@Injectable()
export class ProfileService {
  // Inject repository thay vì để controller tự truy vấn hoặc tin ownerId từ client.
  constructor(
    @Inject(PROFILE_REPOSITORY)
    private readonly profileRepository: ProfileRepository,
  ) {}

  // Profile chưa có hàng vẫn trả projection rỗng cùng email Auth nếu token có email; chặn request thiếu JWT accessToken.
  async getCurrentProfile(user: AuthenticatedUser): Promise<ProfileResponse> {
    const accessToken = requireVerifiedAccessToken(user);
    try {
      const stored = await this.profileRepository.findOwnedProfile(
        user.id,
        accessToken,
      );
      return this.toResponse(stored, user.email);
    } catch {
      throw this.profileUnavailable();
    }
  }

  // PATCH chỉ áp dụng field hiện diện; user row thiếu không bị tự INSERT ngoài trigger đăng ký.
  async updateCurrentProfile(
    user: AuthenticatedUser,
    dto: UpdateProfileDto,
  ): Promise<ProfileResponse> {
    const changes: Partial<StoredProfile> = {};
    if (dto.fullName !== undefined) {
      changes.fullName = this.normalizeNullableText(dto.fullName);
    }
    if (dto.phone !== undefined) {
      changes.phone = this.normalizeNullableText(dto.phone);
    }

    if (Object.keys(changes).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'PATCH cần ít nhất một trường fullName hoặc phone.',
        details: [{ field: 'body', code: 'EMPTY_PATCH' }],
      });
    }

    const accessToken = requireVerifiedAccessToken(user);
    let stored: StoredProfile | null;
    try {
      stored = await this.profileRepository.updateOwnedProfile(
        user.id,
        accessToken,
        changes,
      );
    } catch {
      throw this.profileUnavailable();
    }

    if (!stored) {
      throw new NotFoundException({
        code: 'PROFILE_NOT_FOUND',
        message: 'Không tìm thấy hồ sơ tài khoản để cập nhật.',
      });
    }

    return this.toResponse(stored, user.email);
  }

  // Chuỗi trắng được chuẩn hóa thành null để client có thể xóa field một cách tường minh.
  private normalizeNullableText(value: string | null | undefined): string | null {
    if (typeof value !== 'string') {
      return null;
    }

    return value.trim() || null;
  }

  // Giữ response đúng ba trường công khai, không trả ID/token hay persistence entity.
  private toResponse(
    stored: StoredProfile | null,
    email: string | null,
  ): ProfileResponse {
    return {
      fullName: stored?.fullName ?? null,
      email,
      phone: stored?.phone ?? null,
    };
  }

  // Không tiết lộ lỗi SQL, schema hoặc access token khi Supabase không truy cập được.
  private profileUnavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'PROFILE_STORAGE_UNAVAILABLE',
      message: 'Không thể đọc hoặc cập nhật Profile lúc này.',
    });
  }
}
