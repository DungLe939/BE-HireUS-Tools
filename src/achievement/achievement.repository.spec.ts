import { SupabaseService } from '../supabase/supabase.service';
import {
  ACHIEVEMENT_SELECT_COLUMNS,
  SupabaseAchievementRepository,
  mapAchievementRow,
} from './achievement.repository';
import { AchievementStorageError } from './achievement.types';

describe('SupabaseAchievementRepository', () => {
  let repository: SupabaseAchievementRepository;
  let query: {
    select: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
    eq: jest.Mock;
    order: jest.Mock;
    single: jest.Mock;
    maybeSingle: jest.Mock;
  };
  let client: { from: jest.Mock };
  let supabaseService: { createUserClient: jest.Mock };

  beforeEach(() => {
    query = {
      select: jest.fn(),
      insert: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      eq: jest.fn(),
      order: jest.fn(),
      single: jest.fn(),
      maybeSingle: jest.fn(),
    };
    query.select.mockReturnValue(query);
    query.insert.mockReturnValue(query);
    query.update.mockReturnValue(query);
    query.delete.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockReturnValue(query);

    client = { from: jest.fn().mockReturnValue(query) };
    supabaseService = { createUserClient: jest.fn().mockReturnValue(client) };
    repository = new SupabaseAchievementRepository(
      supabaseService as unknown as SupabaseService,
    );
  });

  // Luôn dùng user client theo access token (giữ nguyên RLS) và áp dụng bộ lọc + sắp xếp chuẩn.
  it('liệt kê thành tựu bằng user client, lọc itemType/sourceType và ẩn user_id', async () => {
    const sampleRow = {
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Project A',
      description: 'Desc',
      item_type: 'project',
      source_type: 'github',
      github_repo_url: 'https://github.com/example/a',
      repo_description_raw: 'Raw README',
      role: 'Owner',
      tech_stack: ['TypeScript'],
      personal_contribution: 'Thiết kế API',
      start_date: '2026-01-01',
      end_date: '2026-02-01',
      created_at: '2026-12-14T08:00:00.000000Z',
      updated_at: '2026-12-14T09:00:00.000000Z',
    };
    query.order
      .mockReturnValueOnce(query)
      .mockReturnValueOnce(query)
      .mockResolvedValueOnce({ data: [sampleRow], error: null });

    const items = await repository.listOwnedAchievements('user-a', 'jwt-a', {
      itemType: 'project',
      sourceType: 'github',
    });

    expect(supabaseService.createUserClient).toHaveBeenCalledWith('jwt-a');
    expect(client.from).toHaveBeenCalledWith('user_achievements');
    expect(query.select).toHaveBeenCalledWith(ACHIEVEMENT_SELECT_COLUMNS);
    expect(query.eq).toHaveBeenCalledWith('user_id', 'user-a');
    expect(query.eq).toHaveBeenCalledWith('item_type', 'project');
    expect(query.eq).toHaveBeenCalledWith('source_type', 'github');
    expect(items).toEqual([
      {
        id: sampleRow.id,
        title: 'Project A',
        description: 'Desc',
        itemType: 'project',
        sourceType: 'github',
        githubRepoUrl: 'https://github.com/example/a',
        repoDescriptionRaw: 'Raw README',
        role: 'Owner',
        techStack: ['TypeScript'],
        personalContribution: 'Thiết kế API',
        startDate: '2026-01-01',
        endDate: '2026-02-01',
        createdAt: sampleRow.created_at,
        updatedAt: sampleRow.updated_at,
      },
    ]);
  });

  // Insert không tự chèn id/created_at/updated_at; update chỉ gửi các cột thay đổi để khớp column-level GRANT.
  it('tạo và cập nhật đúng cột được cấp quyền, không chạm created_at/updated_at', async () => {
    const row = {
      id: '22222222-2222-4222-8222-222222222222',
      title: 'Giải Nhì',
      description: '',
      item_type: null,
      source_type: 'manual',
      github_repo_url: null,
      repo_description_raw: null,
      role: null,
      tech_stack: [],
      personal_contribution: null,
      start_date: null,
      end_date: null,
      created_at: '2026-12-14T10:00:00Z',
      updated_at: '2026-12-14T10:00:00Z',
    };
    query.single.mockResolvedValueOnce({ data: row, error: null });

    await repository.createOwnedAchievement('user-a', 'jwt-a', {
      title: 'Giải Nhì',
      description: '',
      itemType: null,
      sourceType: 'manual',
      githubRepoUrl: null,
      repoDescriptionRaw: null,
      role: null,
      techStack: [],
      personalContribution: null,
      startDate: null,
      endDate: null,
    });
    const insertedPayload = query.insert.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(insertedPayload.user_id).toBe('user-a');
    expect(insertedPayload).not.toHaveProperty('id');
    expect(insertedPayload).not.toHaveProperty('created_at');
    expect(insertedPayload).not.toHaveProperty('updated_at');

    query.maybeSingle.mockResolvedValueOnce({
      data: { ...row, role: 'Leader' },
      error: null,
    });
    await repository.updateOwnedAchievement('user-a', 'jwt-a', row.id, {
      role: 'Leader',
    });
    const updatedPayload = query.update.mock.calls[0][0] as Record<
      string,
      unknown
    >;
    expect(updatedPayload).toEqual({ role: 'Leader' });
    expect(updatedPayload).not.toHaveProperty('id');
    expect(updatedPayload).not.toHaveProperty('user_id');
    expect(updatedPayload).not.toHaveProperty('created_at');
    expect(updatedPayload).not.toHaveProperty('updated_at');
    expect(query.eq).toHaveBeenCalledWith('id', row.id);
    expect(query.eq).toHaveBeenCalledWith('user_id', 'user-a');
  });

  // Delete trả về true/false theo bản ghi thực sự bị xóa và ném lỗi khi dữ liệu DB sai định dạng.
  it('xóa bản ghi theo owner và từ chối dữ liệu DB hỏng từ mapAchievementRow', async () => {
    query.select.mockResolvedValueOnce({ data: [{ id: 'ach-1' }], error: null });
    await expect(
      repository.deleteOwnedAchievement('user-a', 'jwt-a', 'ach-1'),
    ).resolves.toBe(true);

    query.select.mockResolvedValueOnce({ data: [], error: null });
    await expect(
      repository.deleteOwnedAchievement('user-a', 'jwt-a', 'ach-missing'),
    ).resolves.toBe(false);

    expect(() =>
      mapAchievementRow({
        id: 'ach-1',
        title: 'OK',
        description: '',
        item_type: null,
        source_type: 'manual',
        github_repo_url: null,
        repo_description_raw: null,
        role: null,
        tech_stack: [123],
        personal_contribution: null,
        start_date: null,
        end_date: null,
        created_at: '2026-12-14T00:00:00Z',
        updated_at: '2026-12-14T00:00:00Z',
      }),
    ).toThrow(AchievementStorageError);
  });
});
