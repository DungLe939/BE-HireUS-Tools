// Các giá trị phân loại thành tựu khớp ràng buộc CHECK trong bảng public.user_achievements (migration 004).
export const ACHIEVEMENT_ITEM_TYPES = [
  'project',
  'experience',
  'award',
  'certification',
  'activity',
] as const;

// Nguồn tạo bản ghi thành tựu khớp cột source_type trong public.user_achievements.
export const ACHIEVEMENT_SOURCE_TYPES = ['manual', 'github'] as const;

export type AchievementItemType = (typeof ACHIEVEMENT_ITEM_TYPES)[number];
export type AchievementSourceType = (typeof ACHIEVEMENT_SOURCE_TYPES)[number];

// Các giới hạn validation dùng chung giữa DTO và Service để đồng bộ với schema PostgreSQL.
export const ACHIEVEMENT_LIMITS = {
  titleMaxCodePoints: 255,
  descriptionMaxCodePoints: 5000,
  roleMaxCodePoints: 150,
  githubRepoUrlMaxLength: 2048,
  repoDescriptionRawMaxCodePoints: 20_000,
  personalContributionMaxCodePoints: 5000,
  techStackMaxItems: 50,
  techStackItemMaxCodePoints: 50,
} as const;

// Projection HTTP công khai của một mục Achievement Library; tuyệt đối không lộ user_id.
export interface AchievementRecordResponse {
  id: string;
  title: string;
  description: string;
  itemType: AchievementItemType | null;
  sourceType: AchievementSourceType;
  githubRepoUrl: string | null;
  repoDescriptionRaw: string | null;
  role: string | null;
  techStack: string[];
  personalContribution: string | null;
  startDate: string | null;
  endDate: string | null;
  createdAt: string;
  updatedAt: string;
}

// Bộ lọc tùy chọn cho endpoint liệt kê GET /api/v1/achievements.
export interface ListAchievementsFilter {
  itemType?: AchievementItemType;
  sourceType?: AchievementSourceType;
}

// Dữ liệu đã chuẩn hóa để chèn bản ghi mới vào public.user_achievements.
export interface CreateAchievementPersistenceInput {
  title: string;
  description: string;
  itemType: AchievementItemType | null;
  sourceType: AchievementSourceType;
  githubRepoUrl: string | null;
  repoDescriptionRaw: string | null;
  role: string | null;
  techStack: string[];
  personalContribution: string | null;
  startDate: string | null;
  endDate: string | null;
}

// Dữ liệu cập nhật từng phần gửi xuống tầng repository; chỉ gồm các cột thực sự được PATCH.
export type UpdateAchievementPersistenceInput =
  Partial<CreateAchievementPersistenceInput>;

// Lỗi truy cập hoặc đọc/ghi tầng lưu trữ PostgreSQL/Supabase (ánh xạ HTTP 503).
export class AchievementStorageError extends Error {
  // Dùng thông điệp chung để không làm lộ SQL, schema hoặc JWT qua response.
  constructor(message = 'Achievement storage unavailable') {
    super(message);
    this.name = 'AchievementStorageError';
  }
}

// Lỗi vi phạm ràng buộc nghiệp vụ/DB (ví dụ 23514/22007/22001) không thuộc lỗi kết nối.
export class AchievementConstraintError extends Error {
  // Giữ mã lỗi gọn để service ánh xạ HTTP 400 VALIDATION_ERROR.
  constructor(
    readonly field: string,
    readonly constraintCode: string,
    message = 'Dữ liệu thành tựu không hợp lệ.',
  ) {
    super(message);
    this.name = 'AchievementConstraintError';
  }
}
