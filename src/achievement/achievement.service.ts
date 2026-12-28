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
import {
  type CreateAchievementDto,
  isValidHttpUrlString,
  type ListAchievementsQueryDto,
  type UpdateAchievementDto,
} from './achievement.dto';
import {
  ACHIEVEMENT_REPOSITORY,
  type AchievementRepository,
} from './achievement.repository';
import {
  ACHIEVEMENT_LIMITS,
  AchievementConstraintError,
  type AchievementRecordResponse,
  type CreateAchievementPersistenceInput,
  type UpdateAchievementPersistenceInput,
} from './achievement.types';

// Nghiệp vụ Achievement Library: chuẩn hóa input, kiểm tra chéo ngày/nguồn GitHub và bảo vệ ownership.
@Injectable()
export class AchievementService {
  // Inject repository interface để unit/E2E tests có thể thay thế bằng store giả lập an toàn.
  constructor(
    @Inject(ACHIEVEMENT_REPOSITORY)
    private readonly achievementRepository: AchievementRepository,
  ) {}

  // Liệt kê các thành tựu thuộc tài khoản hiện tại; bắt buộc JWT accessToken cho Supabase RLS.
  async listOwnedAchievements(
    user: AuthenticatedUser,
    query?: ListAchievementsQueryDto,
  ): Promise<{ items: AchievementRecordResponse[] }> {
    const accessToken = requireVerifiedAccessToken(user);
    try {
      const items = await this.achievementRepository.listOwnedAchievements(
        user.id,
        accessToken,
        query
          ? {
              ...(query.itemType !== undefined ? { itemType: query.itemType } : {}),
              ...(query.sourceType !== undefined
                ? { sourceType: query.sourceType }
                : {}),
            }
          : undefined,
      );
      return { items };
    } catch {
      throw this.storageUnavailable();
    }
  }

  // Đọc chi tiết thành tựu sở hữu; thiếu JWT trả 401, thiếu bản ghi hoặc thuộc user khác trả 404.
  async getOwnedAchievement(
    user: AuthenticatedUser,
    achievementId: string,
  ): Promise<AchievementRecordResponse> {
    const accessToken = requireVerifiedAccessToken(user);
    let record: AchievementRecordResponse | null;
    try {
      record = await this.achievementRepository.findOwnedAchievementById(
        user.id,
        accessToken,
        achievementId,
      );
    } catch {
      throw this.storageUnavailable();
    }

    if (!record) {
      throw this.achievementNotFound();
    }

    return record;
  }

  // Tạo mục thành tựu mới; bắt buộc JWT accessToken và không tự điền itemType hay đóng góp cá nhân.
  async createOwnedAchievement(
    user: AuthenticatedUser,
    dto: CreateAchievementDto,
  ): Promise<AchievementRecordResponse> {
    const accessToken = requireVerifiedAccessToken(user);
    const input = this.normalizeCreateInput(dto);

    try {
      return await this.achievementRepository.createOwnedAchievement(
        user.id,
        accessToken,
        input,
      );
    } catch (error) {
      this.rethrowPersistenceError(error);
    }
  }

  // Cập nhật từng phần và kiểm tra ràng buộc chéo; bắt buộc JWT accessToken cho Supabase RLS.
  async updateOwnedAchievement(
    user: AuthenticatedUser,
    achievementId: string,
    dto: UpdateAchievementDto,
  ): Promise<AchievementRecordResponse> {
    const accessToken = requireVerifiedAccessToken(user);
    const changes = this.normalizeUpdateInput(dto);
    if (Object.keys(changes).length === 0) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'PATCH cần ít nhất một trường dữ liệu hợp lệ.',
        details: [{ field: 'body', code: 'EMPTY_PATCH' }],
      });
    }

    let existing: AchievementRecordResponse | null;
    try {
      existing = await this.achievementRepository.findOwnedAchievementById(
        user.id,
        accessToken,
        achievementId,
      );
    } catch {
      throw this.storageUnavailable();
    }

    if (!existing) {
      throw this.achievementNotFound();
    }

    // Kiểm tra trạng thái sau khi gộp PATCH với bản ghi cũ để không tạo trạng thái mâu thuẫn trong DB.
    const effectiveSourceType = changes.sourceType ?? existing.sourceType;
    const effectiveGithubRepoUrl =
      changes.githubRepoUrl !== undefined
        ? changes.githubRepoUrl
        : existing.githubRepoUrl;
    const effectiveStartDate =
      changes.startDate !== undefined ? changes.startDate : existing.startDate;
    const effectiveEndDate =
      changes.endDate !== undefined ? changes.endDate : existing.endDate;

    this.assertCrossFieldRules(
      effectiveSourceType,
      effectiveGithubRepoUrl,
      effectiveStartDate,
      effectiveEndDate,
    );

    let updated: AchievementRecordResponse | null;
    try {
      updated = await this.achievementRepository.updateOwnedAchievement(
        user.id,
        accessToken,
        achievementId,
        changes,
      );
    } catch (error) {
      this.rethrowPersistenceError(error);
    }

    if (!updated) {
      throw this.achievementNotFound();
    }

    return updated;
  }

  // Xóa mục thành tựu khỏi thư viện cá nhân; bắt buộc JWT accessToken và không sửa CV snapshot.
  async deleteOwnedAchievement(
    user: AuthenticatedUser,
    achievementId: string,
  ): Promise<void> {
    const accessToken = requireVerifiedAccessToken(user);
    let deleted: boolean;
    try {
      deleted = await this.achievementRepository.deleteOwnedAchievement(
        user.id,
        accessToken,
        achievementId,
      );
    } catch {
      throw this.storageUnavailable();
    }

    if (!deleted) {
      throw this.achievementNotFound();
    }
  }

  // Chuẩn hóa input tạo mới theo hợp đồng achievements-v1.md và bảng public.user_achievements.
  private normalizeCreateInput(
    dto: CreateAchievementDto,
  ): CreateAchievementPersistenceInput {
    const title = this.normalizeRequiredTitle(dto.title);
    const description = this.normalizeDescription(dto.description ?? '');
    const sourceType = dto.sourceType ?? 'manual';
    const githubRepoUrl = this.normalizeGithubUrl(dto.githubRepoUrl);
    const startDate = dto.startDate ?? null;
    const endDate = dto.endDate ?? null;

    this.assertCrossFieldRules(sourceType, githubRepoUrl, startDate, endDate);

    return {
      title,
      description,
      itemType: dto.itemType ?? null,
      sourceType,
      githubRepoUrl,
      repoDescriptionRaw: this.normalizeNullableText(
        dto.repoDescriptionRaw,
        'repoDescriptionRaw',
        ACHIEVEMENT_LIMITS.repoDescriptionRawMaxCodePoints,
      ),
      role: this.normalizeNullableText(
        dto.role,
        'role',
        ACHIEVEMENT_LIMITS.roleMaxCodePoints,
      ),
      techStack: this.normalizeTechStack(dto.techStack ?? []),
      personalContribution: this.normalizeNullableText(
        dto.personalContribution,
        'personalContribution',
        ACHIEVEMENT_LIMITS.personalContributionMaxCodePoints,
      ),
      startDate,
      endDate,
    };
  }

  // Chuẩn hóa chỉ các trường thực sự được gửi trong PATCH; giữ nguyên phân biệt undefined và null.
  private normalizeUpdateInput(
    dto: UpdateAchievementDto,
  ): UpdateAchievementPersistenceInput {
    const changes: UpdateAchievementPersistenceInput = {};

    if (dto.title !== undefined) {
      changes.title = this.normalizeRequiredTitle(dto.title);
    }
    if (dto.description !== undefined) {
      changes.description = this.normalizeDescription(dto.description);
    }
    if (dto.itemType !== undefined) {
      changes.itemType = dto.itemType;
    }
    if (dto.sourceType !== undefined) {
      changes.sourceType = dto.sourceType;
    }
    if (dto.githubRepoUrl !== undefined) {
      changes.githubRepoUrl = this.normalizeGithubUrl(dto.githubRepoUrl);
    }
    if (dto.repoDescriptionRaw !== undefined) {
      changes.repoDescriptionRaw = this.normalizeNullableText(
        dto.repoDescriptionRaw,
        'repoDescriptionRaw',
        ACHIEVEMENT_LIMITS.repoDescriptionRawMaxCodePoints,
      );
    }
    if (dto.role !== undefined) {
      changes.role = this.normalizeNullableText(
        dto.role,
        'role',
        ACHIEVEMENT_LIMITS.roleMaxCodePoints,
      );
    }
    if (dto.techStack !== undefined) {
      changes.techStack = this.normalizeTechStack(dto.techStack);
    }
    if (dto.personalContribution !== undefined) {
      changes.personalContribution = this.normalizeNullableText(
        dto.personalContribution,
        'personalContribution',
        ACHIEVEMENT_LIMITS.personalContributionMaxCodePoints,
      );
    }
    if (dto.startDate !== undefined) {
      changes.startDate = dto.startDate;
    }
    if (dto.endDate !== undefined) {
      changes.endDate = dto.endDate;
    }

    return changes;
  }

  // Làm sạch title bắt buộc và kiểm tra độ dài Unicode code points.
  private normalizeRequiredTitle(rawTitle: string): string {
    const trimmed = rawTitle.trim();
    if (!trimmed) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Tiêu đề thành tựu không được để trống.',
        details: [{ field: 'title', code: 'TITLE_REQUIRED' }],
      });
    }
    if (Array.from(trimmed).length > ACHIEVEMENT_LIMITS.titleMaxCodePoints) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Tiêu đề thành tựu vượt quá 255 ký tự.',
        details: [{ field: 'title', code: 'MAX_LENGTH' }],
      });
    }
    return trimmed;
  }

  // Chuẩn hóa mô tả non-nullable (trim khoảng trắng hai đầu, giữ '' nếu rỗng).
  private normalizeDescription(rawDescription: string): string {
    const trimmed = rawDescription.trim();
    if (
      Array.from(trimmed).length > ACHIEVEMENT_LIMITS.descriptionMaxCodePoints
    ) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Mô tả thành tựu vượt quá 5000 ký tự.',
        details: [{ field: 'description', code: 'MAX_LENGTH' }],
      });
    }
    return trimmed;
  }

  // Chuẩn hóa trường văn bản nullable: chuỗi trắng trở thành null.
  private normalizeNullableText(
    value: string | null | undefined,
    field: string,
    maxCodePoints: number,
  ): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    if (Array.from(trimmed).length > maxCodePoints) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: `Trường ${field} vượt quá giới hạn ký tự cho phép.`,
        details: [{ field, code: 'MAX_LENGTH' }],
      });
    }
    return trimmed;
  }

  // Kiểm tra URL GitHub sau khi trim; chuỗi trắng chuyển thành null, URL sai định dạng bị từ chối rõ ràng.
  private normalizeGithubUrl(value: string | null | undefined): string | null {
    if (typeof value !== 'string') {
      return null;
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    if (!isValidHttpUrlString(trimmed)) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Đường dẫn GitHub phải là URL http hoặc https hợp lệ.',
        details: [{ field: 'githubRepoUrl', code: 'INVALID_URL' }],
      });
    }
    return trimmed;
  }

  // Trim từng mục công nghệ, loại bỏ phần tử trùng và giữ thứ tự xuất hiện đầu tiên.
  private normalizeTechStack(items: string[]): string[] {
    const seen = new Set<string>();
    const normalized: string[] = [];

    for (const raw of items) {
      const trimmed = raw.trim();
      if (!trimmed) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Tên công nghệ trong techStack không được rỗng.',
          details: [{ field: 'techStack', code: 'EMPTY_TECH_STACK_ITEM' }],
        });
      }
      if (
        Array.from(trimmed).length >
        ACHIEVEMENT_LIMITS.techStackItemMaxCodePoints
      ) {
        throw new BadRequestException({
          code: 'VALIDATION_ERROR',
          message: 'Mỗi mục trong techStack tối đa 50 ký tự.',
          details: [{ field: 'techStack', code: 'MAX_LENGTH' }],
        });
      }
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        normalized.push(trimmed);
      }
    }

    if (normalized.length > ACHIEVEMENT_LIMITS.techStackMaxItems) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Danh sách techStack tối đa 50 mục.',
        details: [{ field: 'techStack', code: 'MAX_ITEMS' }],
      });
    }

    return normalized;
  }

  // Bảo đảm thứ tự thời gian (endDate >= startDate) và URL khi nguồn là github.
  private assertCrossFieldRules(
    sourceType: 'manual' | 'github',
    githubRepoUrl: string | null,
    startDate: string | null,
    endDate: string | null,
  ): void {
    if (sourceType === 'github' && !githubRepoUrl) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message:
          'Mục thành tựu nhập từ GitHub bắt buộc phải có githubRepoUrl.',
        details: [{ field: 'githubRepoUrl', code: 'GITHUB_REPO_URL_REQUIRED' }],
      });
    }
    if (startDate !== null && endDate !== null && endDate < startDate) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Ngày kết thúc (endDate) không được nhỏ hơn ngày bắt đầu (startDate).',
        details: [{ field: 'endDate', code: 'DATE_ORDER_INVALID' }],
      });
    }
  }

  // Chuyển lỗi DB constraint thành HTTP 400 có mã ổn định; mọi lỗi lưu trữ khác trả 503 an toàn.
  private rethrowPersistenceError(error: unknown): never {
    if (error instanceof AchievementConstraintError) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: error.message,
        details: [{ field: error.field, code: error.constraintCode }],
      });
    }
    throw this.storageUnavailable();
  }

  private achievementNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'ACHIEVEMENT_NOT_FOUND',
      message: 'Không tìm thấy mục thành tựu thuộc tài khoản hiện tại.',
    });
  }

  // Không tiết lộ lỗi SQL, schema hoặc access token khi Supabase không truy cập được.
  private storageUnavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'ACHIEVEMENT_STORAGE_UNAVAILABLE',
      message: 'Không thể đọc hoặc cập nhật Achievement Library lúc này.',
    });
  }
}
