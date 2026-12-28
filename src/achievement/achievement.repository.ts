import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import {
  ACHIEVEMENT_ITEM_TYPES,
  ACHIEVEMENT_SOURCE_TYPES,
  AchievementConstraintError,
  AchievementStorageError,
  type AchievementItemType,
  type AchievementRecordResponse,
  type AchievementSourceType,
  type CreateAchievementPersistenceInput,
  type ListAchievementsFilter,
  type UpdateAchievementPersistenceInput,
} from './achievement.types';

// Hợp đồng persistence nội bộ luôn nhận userId và accessToken đã xác minh từ request context.
export interface AchievementRepository {
  listOwnedAchievements(
    userId: string,
    accessToken: string,
    filter?: ListAchievementsFilter,
  ): Promise<AchievementRecordResponse[]>;
  findOwnedAchievementById(
    userId: string,
    accessToken: string,
    achievementId: string,
  ): Promise<AchievementRecordResponse | null>;
  createOwnedAchievement(
    userId: string,
    accessToken: string,
    input: CreateAchievementPersistenceInput,
  ): Promise<AchievementRecordResponse>;
  updateOwnedAchievement(
    userId: string,
    accessToken: string,
    achievementId: string,
    changes: UpdateAchievementPersistenceInput,
  ): Promise<AchievementRecordResponse | null>;
  deleteOwnedAchievement(
    userId: string,
    accessToken: string,
    achievementId: string,
  ): Promise<boolean>;
}

// Token DI cho phép thay thế bằng repository giả lập trong unit/E2E tests.
export const ACHIEVEMENT_REPOSITORY = Symbol('ACHIEVEMENT_REPOSITORY');

// Chỉ select đúng 14 cột công khai của public.user_achievements, tuyệt đối không trả user_id ra API.
export const ACHIEVEMENT_SELECT_COLUMNS =
  'id, item_type, source_type, github_repo_url, repo_description_raw, title, description, role, tech_stack, personal_contribution, start_date, end_date, created_at, updated_at';

const ITEM_TYPE_SET = new Set<string>(ACHIEVEMENT_ITEM_TYPES);
const SOURCE_TYPE_SET = new Set<string>(ACHIEVEMENT_SOURCE_TYPES);

// Đọc chuỗi nullable an toàn khi cột có giá trị chuỗi hoặc null.
function readNullableString(value: unknown, fieldName: string): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value === 'string') {
    return value;
  }
  throw new AchievementStorageError(`Invalid ${fieldName} field from database`);
}

// Đọc mảng tech_stack từ jsonb và xác minh mọi phần tử đều là string.
function readTechStackArray(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === 'string')) {
    throw new AchievementStorageError('Invalid tech_stack payload from database');
  }
  return [...value];
}

// Ánh xạ hàng PostgreSQL từ public.user_achievements sang projection HTTP chuẩn của contract v1.
export function mapAchievementRow(raw: unknown): AchievementRecordResponse {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new AchievementStorageError('Invalid achievement row shape');
  }

  const row = raw as Record<string, unknown>;
  const id = row.id;
  const title = row.title;
  const description = row.description;
  const rawItemType = row.item_type;
  const rawSourceType = row.source_type;
  const createdAt = row.created_at;
  const updatedAt = row.updated_at;

  if (
    typeof id !== 'string' ||
    !id ||
    typeof title !== 'string' ||
    typeof description !== 'string' ||
    (rawItemType !== null &&
      (typeof rawItemType !== 'string' || !ITEM_TYPE_SET.has(rawItemType))) ||
    typeof rawSourceType !== 'string' ||
    !SOURCE_TYPE_SET.has(rawSourceType) ||
    typeof createdAt !== 'string' ||
    typeof updatedAt !== 'string'
  ) {
    throw new AchievementStorageError('Corrupt achievement row from database');
  }

  return {
    id,
    title,
    description,
    itemType: (rawItemType as AchievementItemType | null) ?? null,
    sourceType: rawSourceType as AchievementSourceType,
    githubRepoUrl: readNullableString(row.github_repo_url, 'github_repo_url'),
    repoDescriptionRaw: readNullableString(
      row.repo_description_raw,
      'repo_description_raw',
    ),
    role: readNullableString(row.role, 'role'),
    techStack: readTechStackArray(row.tech_stack),
    personalContribution: readNullableString(
      row.personal_contribution,
      'personal_contribution',
    ),
    startDate: readNullableString(row.start_date, 'start_date'),
    endDate: readNullableString(row.end_date, 'end_date'),
    createdAt,
    updatedAt,
  };
}

// Phân loại lỗi PostgreSQL khi ghi vào public.user_achievements mà không lộ SQL thô.
function mapWriteError(error: { code?: unknown }): never {
  const pgCode = typeof error.code === 'string' ? error.code : '';
  if (pgCode === '23514' || pgCode === '22007' || pgCode === '22001') {
    throw new AchievementConstraintError(
      'body',
      'DB_CONSTRAINT_VIOLATION',
      'Dữ liệu thành tựu không thỏa mãn ràng buộc lưu trữ.',
    );
  }
  throw new AchievementStorageError();
}

// Repository truy vấn public.user_achievements bằng user-scoped client để Supabase RLS luôn được áp dụng.
@Injectable()
export class SupabaseAchievementRepository implements AchievementRepository {
  // Dùng factory client stateless; tuyệt đối không dùng service_role để bỏ qua RLS.
  constructor(private readonly supabaseService: SupabaseService) {}

  // Liệt kê danh sách thành tựu thuộc tài khoản hiện tại, sắp xếp mới cập nhật nhất lên đầu.
  async listOwnedAchievements(
    userId: string,
    accessToken: string,
    filter?: ListAchievementsFilter,
  ): Promise<AchievementRecordResponse[]> {
    const client = this.supabaseService.createUserClient(accessToken);
    let query = client
      .from('user_achievements')
      .select(ACHIEVEMENT_SELECT_COLUMNS)
      .eq('user_id', userId);

    if (filter?.itemType !== undefined) {
      query = query.eq('item_type', filter.itemType);
    }
    if (filter?.sourceType !== undefined) {
      query = query.eq('source_type', filter.sourceType);
    }

    const { data, error } = await query
      .order('updated_at', { ascending: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (error || !Array.isArray(data)) {
      throw new AchievementStorageError();
    }

    return data.map(mapAchievementRow);
  }

  // Đọc chi tiết một mục thành tựu theo UUID và chủ sở hữu; thiếu hoặc khác chủ trả null.
  async findOwnedAchievementById(
    userId: string,
    accessToken: string,
    achievementId: string,
  ): Promise<AchievementRecordResponse | null> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client
      .from('user_achievements')
      .select(ACHIEVEMENT_SELECT_COLUMNS)
      .eq('id', achievementId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw new AchievementStorageError();
    }
    if (!data) {
      return null;
    }

    return mapAchievementRow(data);
  }

  // Tạo bản ghi mới với user_id lấy từ JWT; để PostgreSQL tự cấp id, created_at và updated_at.
  async createOwnedAchievement(
    userId: string,
    accessToken: string,
    input: CreateAchievementPersistenceInput,
  ): Promise<AchievementRecordResponse> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client
      .from('user_achievements')
      .insert({
        user_id: userId,
        item_type: input.itemType,
        source_type: input.sourceType,
        github_repo_url: input.githubRepoUrl,
        repo_description_raw: input.repoDescriptionRaw,
        title: input.title,
        description: input.description,
        role: input.role,
        tech_stack: input.techStack,
        personal_contribution: input.personalContribution,
        start_date: input.startDate,
        end_date: input.endDate,
      })
      .select(ACHIEVEMENT_SELECT_COLUMNS)
      .single();

    if (error) {
      mapWriteError(error);
    }

    return mapAchievementRow(data);
  }

  // Chỉ cập nhật các cột có mặt trong changes (tuân thủ column-level GRANT UPDATE loại trừ created_at/updated_at).
  async updateOwnedAchievement(
    userId: string,
    accessToken: string,
    achievementId: string,
    changes: UpdateAchievementPersistenceInput,
  ): Promise<AchievementRecordResponse | null> {
    const payload: Record<string, unknown> = {};
    if (changes.itemType !== undefined) {
      payload.item_type = changes.itemType;
    }
    if (changes.sourceType !== undefined) {
      payload.source_type = changes.sourceType;
    }
    if (changes.githubRepoUrl !== undefined) {
      payload.github_repo_url = changes.githubRepoUrl;
    }
    if (changes.repoDescriptionRaw !== undefined) {
      payload.repo_description_raw = changes.repoDescriptionRaw;
    }
    if (changes.title !== undefined) {
      payload.title = changes.title;
    }
    if (changes.description !== undefined) {
      payload.description = changes.description;
    }
    if (changes.role !== undefined) {
      payload.role = changes.role;
    }
    if (changes.techStack !== undefined) {
      payload.tech_stack = changes.techStack;
    }
    if (changes.personalContribution !== undefined) {
      payload.personal_contribution = changes.personalContribution;
    }
    if (changes.startDate !== undefined) {
      payload.start_date = changes.startDate;
    }
    if (changes.endDate !== undefined) {
      payload.end_date = changes.endDate;
    }

    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client
      .from('user_achievements')
      .update(payload)
      .eq('id', achievementId)
      .eq('user_id', userId)
      .select(ACHIEVEMENT_SELECT_COLUMNS)
      .maybeSingle();

    if (error) {
      mapWriteError(error);
    }
    if (!data) {
      return null;
    }

    return mapAchievementRow(data);
  }

  // Xóa bản ghi thuộc đúng chủ sở hữu; chỉ xóa ở bảng thư viện, không đụng tới snapshot đã sao chép vào CV.
  async deleteOwnedAchievement(
    userId: string,
    accessToken: string,
    achievementId: string,
  ): Promise<boolean> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client
      .from('user_achievements')
      .delete()
      .eq('id', achievementId)
      .eq('user_id', userId)
      .select('id');

    if (error || !Array.isArray(data)) {
      throw new AchievementStorageError();
    }

    return data.length > 0;
  }
}
