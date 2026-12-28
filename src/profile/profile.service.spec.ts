import {
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { AuthenticatedUser } from '../auth/auth.types';
import { ProfileRepository } from './profile.repository';
import { ProfileService } from './profile.service';

const USER_A: AuthenticatedUser = {
  id: 'user-a',
  email: 'a@example.test',
  accessToken: 'verified-token-a',
};

describe('ProfileService', () => {
  let repository: {
    findOwnedProfile: jest.Mock;
    updateOwnedProfile: jest.Mock;
  };
  let profileService: ProfileService;

  // Repository giả cho phép kiểm tra ownership và lỗi mà không sửa database thật.
  beforeEach(() => {
    repository = {
      findOwnedProfile: jest.fn(),
      updateOwnedProfile: jest.fn(),
    };
    profileService = new ProfileService(repository as unknown as ProfileRepository);
  });

  // Thiếu hàng Profile không chặn Auto-fill; email vẫn đến từ claim Auth.
  it('trả projection rỗng khi Profile chưa tồn tại', async () => {
    repository.findOwnedProfile.mockResolvedValue(null);

    await expect(profileService.getCurrentProfile(USER_A)).resolves.toEqual({
      fullName: null,
      email: 'a@example.test',
      phone: null,
    });
    expect(repository.findOwnedProfile).toHaveBeenCalledWith(
      'user-a',
      'verified-token-a',
    );
  });

  // PATCH chỉ truyền các trường đã cho và dùng identity từ request context.
  it('cập nhật fullName/phone, chuẩn hóa chuỗi trắng và giữ email Auth', async () => {
    repository.updateOwnedProfile.mockResolvedValue({
      fullName: 'Nguyễn An',
      phone: null,
    });

    await expect(
      profileService.updateCurrentProfile(USER_A, {
        fullName: ' Nguyễn An ',
        phone: '   ',
      }),
    ).resolves.toEqual({
      fullName: 'Nguyễn An',
      email: 'a@example.test',
      phone: null,
    });
    expect(repository.updateOwnedProfile).toHaveBeenCalledWith('user-a', 'verified-token-a', {
      fullName: 'Nguyễn An',
      phone: null,
    });
  });

  // PATCH rỗng không tạo hàng Profile ngầm hoặc gọi repository.
  it('từ chối PATCH không có trường được cập nhật', async () => {
    await expect(
      profileService.updateCurrentProfile(USER_A, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.updateOwnedProfile).not.toHaveBeenCalled();
  });

  // Không tự tạo public.users khi trigger chưa tạo hàng; PATCH báo rõ hàng không tồn tại.
  it('trả 404 khi tài khoản chưa có hàng users', async () => {
    repository.updateOwnedProfile.mockResolvedValue(null);

    await expect(
      profileService.updateCurrentProfile(USER_A, { fullName: 'Nguyễn An' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.updateOwnedProfile).toHaveBeenCalledWith(
      USER_A.id,
      USER_A.accessToken,
      { fullName: 'Nguyễn An' },
    );
  });

  // Repository chỉ nhận userId từ AuthenticatedUser, không nhận ownerId từ DTO.
  it('luôn giới hạn thao tác theo user hiện tại', async () => {
    repository.findOwnedProfile.mockResolvedValue({ fullName: 'A', phone: null });

    await profileService.getCurrentProfile(USER_A);

    expect(repository.findOwnedProfile).toHaveBeenCalledWith(
      USER_A.id,
      USER_A.accessToken,
    );
  });

  // Lỗi storage được ánh xạ thành 503 chung, không trả lỗi SQL hoặc schema ra HTTP.
  it('trả 503 nếu database/Profile storage lỗi', async () => {
    repository.findOwnedProfile.mockRejectedValue(new Error('database detail'));

    await expect(profileService.getCurrentProfile(USER_A)).rejects.toMatchObject({
      response: {
        code: 'PROFILE_STORAGE_UNAVAILABLE',
        message: 'Không thể đọc hoặc cập nhật Profile lúc này.',
      },
    });
  });

  // RLS hoặc quyền cột từ chối UPDATE hoặc transaction hai bảng bị rollback thì API trả lỗi chung.
  it('trả 503 nếu UPDATE hoặc rollback giao dịch bị database/RLS từ chối', async () => {
    repository.updateOwnedProfile.mockRejectedValue(new Error('RLS policy detail'));

    await expect(
      profileService.updateCurrentProfile(USER_A, {
        fullName: 'Nguyễn An',
        phone: '0900000000',
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'PROFILE_STORAGE_UNAVAILABLE',
        message: 'Không thể đọc hoặc cập nhật Profile lúc này.',
      },
    });
  });

  // Cập nhật riêng phone khi user_profiles được khởi tạo lần đầu vẫn giữ nguyên fullName cũ.
  it('chỉ truyền phone khi cập nhật số điện thoại lần đầu', async () => {
    repository.updateOwnedProfile.mockResolvedValue({
      fullName: 'Nguyễn An',
      phone: '0901234567',
    });

    await expect(
      profileService.updateCurrentProfile(USER_A, { phone: ' 0901234567 ' }),
    ).resolves.toEqual({
      fullName: 'Nguyễn An',
      email: 'a@example.test',
      phone: '0901234567',
    });
    expect(repository.updateOwnedProfile).toHaveBeenCalledWith(
      USER_A.id,
      USER_A.accessToken,
      { phone: '0901234567' },
    );
  });
});
