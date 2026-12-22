import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import {
  AchievementConstraintError,
  AchievementStorageError,
  type AchievementRecordResponse,
} from './achievement.types';
import { AchievementService } from './achievement.service';
import type { AchievementRepository } from './achievement.repository';

// Tạo bản ghi mẫu đầy đủ để tái sử dụng trong các kiểm thử service.
function makeAchievementRecord(
  overrides: Partial<AchievementRecordResponse> = {},
): AchievementRecordResponse {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Hệ thống CV Builder',
    description: 'Quản lý mẫu CV và xuất PDF.',
    itemType: null,
    sourceType: 'manual',
    githubRepoUrl: null,
    repoDescriptionRaw: null,
    role: null,
    techStack: [],
    personalContribution: null,
    startDate: null,
    endDate: null,
    createdAt: '2026-12-14T08:00:00.000000Z',
    updatedAt: '2026-12-14T08:00:00.000000Z',
    ...overrides,
  };
}

describe('AchievementService', () => {
  const user: AuthenticatedUser = {
    id: 'user-a-uuid',
    email: 'khoa@example.test',
    accessToken: 'jwt-token-a',
  };

  let repository: jest.Mocked<AchievementRepository>;
  let service: AchievementService;

  beforeEach(() => {
    repository = {
      listOwnedAchievements: jest.fn(),
      findOwnedAchievementById: jest.fn(),
      createOwnedAchievement: jest.fn(),
      updateOwnedAchievement: jest.fn(),
      deleteOwnedAchievement: jest.fn(),
    };
    service = new AchievementService(repository);
  });

  // Form tối giản ở FE chỉ gửi title và description; không tự sinh itemType hay personalContribution giả.
  it('tạo mới mục tối giản tương thích form FE mà giữ itemType và personalContribution là null', async () => {
    const saved = makeAchievementRecord({
      title: 'Giải Nhì Hackathon',
      description: 'Xây dựng prototype trong 24 giờ.',
    });
    repository.createOwnedAchievement.mockResolvedValue(saved);

    const result = await service.createOwnedAchievement(user, {
      title: '  Giải Nhì Hackathon  ',
      description: '  Xây dựng prototype trong 24 giờ.  ',
    });

    expect(repository.createOwnedAchievement).toHaveBeenCalledWith(
      user.id,
      user.accessToken,
      {
        title: 'Giải Nhì Hackathon',
        description: 'Xây dựng prototype trong 24 giờ.',
        itemType: null,
        sourceType: 'manual',
        githubRepoUrl: null,
        repoDescriptionRaw: null,
        role: null,
        techStack: [],
        personalContribution: null,
        startDate: null,
        endDate: null,
      },
    );
    expect(result).toEqual(saved);
  });

  // Dữ liệu nhập từ GitHub giữ nguyên repoDescriptionRaw tách biệt và loại trùng techStack.
  it('tạo mục GitHub đầy đủ, dedup techStack và không tự sao chép repoDescriptionRaw sang personalContribution', async () => {
    const saved = makeAchievementRecord({
      sourceType: 'github',
      itemType: 'project',
      githubRepoUrl: 'https://github.com/example/hireus',
      repoDescriptionRaw: 'README gốc từ GitHub.',
      techStack: ['TypeScript', 'NestJS'],
      personalContribution: null,
      startDate: '2026-09-01',
      endDate: '2026-12-14',
    });
    repository.createOwnedAchievement.mockResolvedValue(saved);

    const result = await service.createOwnedAchievement(user, {
      title: 'HireUS Tools',
      itemType: 'project',
      sourceType: 'github',
      githubRepoUrl: ' https://github.com/example/hireus ',
      repoDescriptionRaw: 'README gốc từ GitHub.',
      techStack: ['TypeScript', ' NestJS ', 'TypeScript'],
      startDate: '2026-09-01',
      endDate: '2026-12-14',
    });

    const passedInput = repository.createOwnedAchievement.mock.calls[0][2];
    expect(passedInput.techStack).toEqual(['TypeScript', 'NestJS']);
    expect(passedInput.repoDescriptionRaw).toBe('README gốc từ GitHub.');
    expect(passedInput.personalContribution).toBeNull();
    expect(result.personalContribution).toBeNull();
  });

  // Mục có sourceType là github bắt buộc phải có githubRepoUrl hợp lệ.
  it('từ chối tạo hoặc PATCH chuyển sang github khi thiếu githubRepoUrl hoặc URL sai định dạng', async () => {
    await expect(
      service.createOwnedAchievement(user, {
        title: 'Dự án thiếu link',
        sourceType: 'github',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createOwnedAchievement(user, {
        title: 'URL độc hại',
        sourceType: 'github',
        githubRepoUrl: 'javascript:alert(1)',
      }),
    ).rejects.toThrow(BadRequestException);

    repository.findOwnedAchievementById.mockResolvedValue(makeAchievementRecord());
    await expect(
      service.updateOwnedAchievement(
        user,
        '11111111-1111-4111-8111-111111111111',
        { sourceType: 'github' },
      ),
    ).rejects.toThrow(BadRequestException);
    expect(repository.updateOwnedAchievement).not.toHaveBeenCalled();
  });

  // Kiểm tra ràng buộc thứ tự thời gian endDate >= startDate cho cả POST và PATCH một phần.
  it('từ chối endDate nhỏ hơn startDate khi tạo mới và khi PATCH một phần', async () => {
    await expect(
      service.createOwnedAchievement(user, {
        title: 'Mốc ngày ngược',
        startDate: '2026-10-10',
        endDate: '2026-10-01',
      }),
    ).rejects.toThrow(BadRequestException);

    repository.findOwnedAchievementById.mockResolvedValue(
      makeAchievementRecord({ startDate: '2026-10-10', endDate: '2026-12-01' }),
    );
    await expect(
      service.updateOwnedAchievement(
        user,
        '11111111-1111-4111-8111-111111111111',
        { endDate: '2026-09-01' },
      ),
    ).rejects.toThrow(BadRequestException);
    expect(repository.updateOwnedAchievement).not.toHaveBeenCalled();
  });

  // PATCH rỗng bị từ chối; truyền null cho trường nullable được xóa về null.
  it('từ chối PATCH rỗng và cho phép xóa trường nullable bằng null', async () => {
    await expect(
      service.updateOwnedAchievement(
        user,
        '11111111-1111-4111-8111-111111111111',
        {},
      ),
    ).rejects.toThrow(BadRequestException);

    repository.findOwnedAchievementById.mockResolvedValue(
      makeAchievementRecord({
        itemType: 'project',
        role: 'Backend Lead',
        startDate: '2026-01-01',
        endDate: '2026-06-01',
      }),
    );
    repository.updateOwnedAchievement.mockResolvedValue(makeAchievementRecord());

    await service.updateOwnedAchievement(
      user,
      '11111111-1111-4111-8111-111111111111',
      { itemType: null, role: '   ', endDate: null },
    );

    expect(repository.updateOwnedAchievement).toHaveBeenCalledWith(
      user.id,
      user.accessToken,
      '11111111-1111-4111-8111-111111111111',
      { itemType: null, role: null, endDate: null },
    );
  });

  // Ánh xạ 404 khi không tìm thấy, 400 khi vi phạm constraint DB và 503 khi storage lỗi.
  it('ánh xạ đúng 404, 400 constraint và 503 khi Supabase lỗi', async () => {
    repository.findOwnedAchievementById.mockResolvedValue(null);
    await expect(
      service.getOwnedAchievement(user, '11111111-1111-4111-8111-111111111111'),
    ).rejects.toThrow(NotFoundException);

    repository.deleteOwnedAchievement.mockResolvedValue(false);
    await expect(
      service.deleteOwnedAchievement(
        user,
        '11111111-1111-4111-8111-111111111111',
      ),
    ).rejects.toThrow(NotFoundException);

    repository.createOwnedAchievement.mockRejectedValue(
      new AchievementConstraintError('body', 'DB_CONSTRAINT_VIOLATION'),
    );
    await expect(
      service.createOwnedAchievement(user, { title: 'Test Constraint' }),
    ).rejects.toThrow(BadRequestException);

    repository.listOwnedAchievements.mockRejectedValue(
      new AchievementStorageError(),
    );
    await expect(service.listOwnedAchievements(user)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
