import { SupabaseService } from '../supabase/supabase.service';
import { SupabaseCvRepository } from './cv.repository';
import {
  CV_SCHEMA_VERSION,
  CvRevisionConflictError,
  CvStorageError,
  CvTemplateInvalidError,
  type CvDocumentV1,
} from './cv.types';

// Tạo dữ liệu CvDocument tối thiểu hợp lệ dùng lại trong các bài test repository.
function createSampleDocument(): CvDocumentV1 {
  return {
    personalInfo: {
      fullName: 'Nguyễn Minh An',
      headline: 'Frontend Intern',
      email: 'an@example.test',
      phone: '0900111222',
      location: 'TP. Hồ Chí Minh',
    },
    summary: 'Ứng tuyển thực tập Frontend.',
    education: [
      {
        id: 'edu-1',
        school: 'ĐH KHTN',
        program: 'KTPM',
        period: '2022 - 2026',
        details: 'GPA 3.6/4.0',
      },
    ],
    experience: [],
    projects: [
      {
        id: 'proj-1',
        name: 'Website đặt sân',
        technologies: 'React, TypeScript',
        description: 'Xây dựng giao diện đặt sân.',
      },
    ],
    skills: [{ id: 'skill-1', name: 'TypeScript' }],
    links: [{ id: 'link-1', label: 'GitHub', url: 'https://github.com/example/repo' }],
    achievements: [{ id: 'ach-1', title: 'Giải nhất', description: 'Hackathon trường' }],
  };
}

describe('SupabaseCvRepository', () => {
  let repository: SupabaseCvRepository;
  let query: {
    select: jest.Mock;
    delete: jest.Mock;
    eq: jest.Mock;
    order: jest.Mock;
    maybeSingle: jest.Mock;
  };
  let client: {
    from: jest.Mock;
    rpc: jest.Mock;
  };
  let supabaseService: { createUserClient: jest.Mock };

  // Khởi tạo query builder và RPC mock dùng user client theo token request, không gọi mạng.
  beforeEach(() => {
    query = {
      select: jest.fn(),
      delete: jest.fn(),
      eq: jest.fn(),
      order: jest.fn(),
      maybeSingle: jest.fn(),
    };
    query.select.mockReturnValue(query);
    query.delete.mockReturnValue(query);
    query.eq.mockReturnValue(query);
    query.order.mockReturnValue(query);

    client = {
      from: jest.fn().mockReturnValue(query),
      rpc: jest.fn(),
    };
    supabaseService = {
      createUserClient: jest.fn().mockReturnValue(client),
    };
    repository = new SupabaseCvRepository(
      supabaseService as unknown as SupabaseService,
    );
  });

  // Kiểm tra đọc toàn bộ catalog template (bao gồm is_ats_friendly = null) và lọc theo is_active khi cần.
  it('đọc danh mục cv_templates đầy đủ và lọc theo is_active khi cần', async () => {
    query.order.mockResolvedValueOnce({
      data: [
        { code: 'modern-clean', name: 'Modern Professional', is_ats_friendly: null, is_active: true },
        { code: 'legacy-one', name: 'Legacy', is_ats_friendly: false, is_active: false },
      ],
      error: null,
    });

    const allTemplates = await repository.listTemplates('token-a', false);
    expect(allTemplates).toHaveLength(2);
    expect(allTemplates[0].isAtsFriendly).toBeNull();
    expect(allTemplates[1].isAtsFriendly).toBe(false);
    expect(client.from).toHaveBeenCalledWith('cv_templates');
    expect(query.eq).not.toHaveBeenCalled();

    query.eq.mockResolvedValueOnce({
      data: [
        { code: 'modern-clean', name: 'Modern Professional', is_ats_friendly: null, is_active: true },
      ],
      error: null,
    });
    await expect(repository.listTemplates('token-a', true)).resolves.toHaveLength(1);
    expect(query.eq).toHaveBeenCalledWith('is_active', true);
  });

  // Kiểm tra sắp xếp chính xác đến microsecond của PostgreSQL kể cả khác độ dài phần thập phân hoặc múi giờ.
  it('sắp xếp danh sách CV đúng thứ tự thời gian tới microsecond', async () => {
    query.eq.mockResolvedValueOnce({
      data: [
        {
          id: 'cv-base',
          title: 'CV gốc',
          cv_documents: {
            template_code: 'modern-clean',
            schema_version: 1,
            content: createSampleDocument(),
            created_at: '2026-12-14T07:30:00+00:00',
            updated_at: '2026-12-14T07:30:00+00:00',
          },
        },
        {
          id: 'cv-micro-1',
          title: 'CV +1 microsecond',
          cv_documents: {
            template_code: 'modern-clean',
            schema_version: 1,
            content: createSampleDocument(),
            created_at: '2026-12-14T07:30:00+00:00',
            updated_at: '2026-12-14T07:30:00.123456+00:00',
          },
        },
        {
          id: 'cv-micro-2',
          title: 'CV +2 microsecond',
          cv_documents: {
            template_code: 'modern-clean',
            schema_version: 1,
            content: createSampleDocument(),
            created_at: '2026-12-14T07:30:00+00:00',
            updated_at: '2026-12-14T07:30:00.123457+00:00',
          },
        },
        {
          id: 'cv-half-sec',
          title: 'CV 0.5s',
          cv_documents: {
            template_code: 'modern-clean',
            schema_version: 1,
            content: createSampleDocument(),
            created_at: '2026-12-14T07:30:00+00:00',
            updated_at: '2026-12-14T07:30:00.5+00:00',
          },
        },
      ],
      error: null,
    });

    const sorted = await repository.listOwnedCvs('user-a', 'token-a');
    expect(sorted.map((item) => item.id)).toEqual([
      'cv-half-sec',
      'cv-micro-2',
      'cv-micro-1',
      'cv-base',
    ]);
  });

  // Kiểm tra danh sách CV dùng INNER JOIN cv_documents, sắp xếp updatedAt giảm dần và chuẩn hóa legacy document.
  it('liệt kê CV có document, sắp xếp mới nhất trước và chuẩn hóa legacy thiếu achievements', async () => {
    const legacyDoc = { ...createSampleDocument() } as Record<string, unknown>;
    delete legacyDoc.achievements;

    query.eq.mockResolvedValue({
      data: [
        {
          id: 'cv-older',
          title: 'CV cũ',
          cv_documents: {
            template_code: 'modern-clean',
            schema_version: 1,
            content: legacyDoc,
            created_at: '2026-12-01T00:00:00.000Z',
            updated_at: '2026-12-02T00:00:00.000Z',
          },
        },
        {
          id: 'cv-newer',
          title: 'CV mới',
          cv_documents: [
            {
              template_code: 'harvard-classic',
              schema_version: 1,
              content: createSampleDocument(),
              created_at: '2026-12-03T00:00:00.000Z',
              updated_at: '2026-12-10T00:00:00.000Z',
            },
          ],
        },
      ],
      error: null,
    });

    const list = await repository.listOwnedCvs('user-a', 'token-a');
    expect(list.map((item) => item.id)).toEqual(['cv-newer', 'cv-older']);
    expect(list[1].document.achievements).toEqual([]);
    expect(query.select).toHaveBeenCalledWith(
      'id, title, cv_documents!inner(template_code, schema_version, content, created_at, updated_at)',
    );
    expect(query.eq).toHaveBeenCalledWith('user_id', 'user-a');
  });

  // Từ chối phiên bản tương lai (> 1) từ database thay vì hiển thị sai dữ liệu.
  it('từ chối schema_version tương lai khi đọc CV từ database', async () => {
    query.maybeSingle.mockResolvedValue({
      data: {
        id: 'cv-v2',
        title: 'CV tương lai',
        cv_documents: {
          template_code: 'modern-clean',
          schema_version: 2,
          content: createSampleDocument(),
          created_at: '2026-12-10T00:00:00.000Z',
          updated_at: '2026-12-10T00:00:00.000Z',
        },
      },
      error: null,
    });

    await expect(
      repository.findOwnedCvById('user-a', 'token-a', 'cv-v2'),
    ).rejects.toBeInstanceOf(CvStorageError);

    // Từ chối item ID chỉ gồm khoảng trắng hoặc vượt quá 128 Unicode code points khi đọc từ DB; chấp nhận đủ 128 emoji ngoài BMP.
    const validEmojiDoc = createSampleDocument();
    validEmojiDoc.skills = [{ id: '🚀'.repeat(128), name: 'Unicode 128' }];
    query.maybeSingle.mockResolvedValueOnce({
      data: {
        id: 'cv-emoji-128',
        title: 'CV Emoji 128',
        cv_documents: {
          template_code: 'modern-clean',
          schema_version: 1,
          content: validEmojiDoc,
          created_at: '2026-12-10T00:00:00.000Z',
          updated_at: '2026-12-10T00:00:00.000Z',
        },
      },
      error: null,
    });
    const emojiRecord = await repository.findOwnedCvById(
      'user-a',
      'token-a',
      'cv-emoji-128',
    );
    expect(emojiRecord?.document.skills[0].id).toBe('🚀'.repeat(128));

    for (const invalidId of ['   ', 'x'.repeat(129), '🚀'.repeat(129)]) {
      const badIdDoc = createSampleDocument();
      badIdDoc.skills = [{ id: invalidId, name: 'TypeScript' }];
      query.maybeSingle.mockResolvedValueOnce({
        data: {
          id: 'cv-bad-id',
          title: 'CV lỗi ID',
          cv_documents: {
            template_code: 'modern-clean',
            schema_version: 1,
            content: badIdDoc,
            created_at: '2026-12-10T00:00:00.000Z',
            updated_at: '2026-12-10T00:00:00.000Z',
          },
        },
        error: null,
      });
      await expect(
        repository.findOwnedCvById('user-a', 'token-a', 'cv-bad-id'),
      ).rejects.toBeInstanceOf(CvStorageError);
    }
  });

  // Tạo mới CV gọi RPC nguyên tử create_cv_with_document và ánh xạ lỗi template không hợp lệ.
  it('tạo CV nguyên tử qua RPC và ánh xạ mã lỗi template/storage', async () => {
    const sampleDoc = createSampleDocument();
    client.rpc.mockResolvedValueOnce({
      data: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          title: 'CV Frontend',
          template_code: 'engineering-project-focused',
          schema_version: CV_SCHEMA_VERSION,
          content: sampleDoc,
          created_at: '2026-12-14T00:00:00.000Z',
          updated_at: '2026-12-14T00:00:00.000Z',
        },
      ],
      error: null,
    });

    const created = await repository.createOwnedCv('user-a', 'token-a', {
      title: 'CV Frontend',
      selectedTemplate: 'engineering-project-focused',
      schemaVersion: 1,
      document: sampleDoc,
    });

    expect(created.id).toBe('11111111-1111-4111-8111-111111111111');
    expect(client.rpc).toHaveBeenCalledWith('create_cv_with_document', {
      p_title: 'CV Frontend',
      p_template_code: 'engineering-project-focused',
      p_schema_version: 1,
      p_content: sampleDoc,
    });

    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '22023', message: 'INVALID_TEMPLATE' },
    });
    await expect(
      repository.createOwnedCv('user-a', 'token-a', {
        title: 'CV',
        selectedTemplate: 'unknown-tpl',
        schemaVersion: 1,
        document: sampleDoc,
      }),
    ).rejects.toBeInstanceOf(CvTemplateInvalidError);

    // Lỗi 22023 không phải INVALID_TEMPLATE (ví dụ INVALID_CV_DOCUMENT) phải ánh xạ sang CvStorageError.
    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '22023', message: 'INVALID_CV_DOCUMENT' },
    });
    await expect(
      repository.createOwnedCv('user-a', 'token-a', {
        title: 'CV',
        selectedTemplate: 'modern-clean',
        schemaVersion: 1,
        document: sampleDoc,
      }),
    ).rejects.toBeInstanceOf(CvStorageError);
  });

  // Cập nhật CV kiểm tra expectedUpdatedAt, trả null khi thiếu/khác chủ và ném CvRevisionConflictError khi 40001.
  it('cập nhật CV nguyên tử qua RPC và phân biệt 404 vs 409 conflict vs rollback 503', async () => {
    const sampleDoc = createSampleDocument();

    client.rpc.mockResolvedValueOnce({
      data: [],
      error: null,
    });
    await expect(
      repository.updateOwnedCv(
        'user-b',
        'token-b',
        '11111111-1111-4111-8111-111111111111',
        '2026-12-14T00:00:00.000Z',
        {
          title: 'CV',
          selectedTemplate: 'modern-clean',
          schemaVersion: 1,
          document: sampleDoc,
        },
      ),
    ).resolves.toBeNull();

    // Kiểm tra mã P0001 (bản vá tránh vòng lặp retry của PostgREST) và mã 40001 cũ đều ánh xạ sang CvRevisionConflictError.
    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0001', message: 'CV_REVISION_CONFLICT' },
    });
    await expect(
      repository.updateOwnedCv(
        'user-a',
        'token-a',
        '11111111-1111-4111-8111-111111111111',
        '2026-12-14T00:00:00.000Z',
        {
          title: 'CV',
          selectedTemplate: 'modern-clean',
          schemaVersion: 1,
          document: sampleDoc,
        },
      ),
    ).rejects.toBeInstanceOf(CvRevisionConflictError);

    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '40001', message: 'CV_REVISION_CONFLICT' },
    });
    await expect(
      repository.updateOwnedCv(
        'user-a',
        'token-a',
        '11111111-1111-4111-8111-111111111111',
        '2026-12-14T00:00:00.000Z',
        {
          title: 'CV',
          selectedTemplate: 'modern-clean',
          schemaVersion: 1,
          document: sampleDoc,
        },
      ),
    ).rejects.toBeInstanceOf(CvRevisionConflictError);

    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'permission denied' },
    });
    await expect(
      repository.updateOwnedCv(
        'user-a',
        'token-a',
        '11111111-1111-4111-8111-111111111111',
        '2026-12-14T00:00:00.000Z',
        {
          title: 'CV',
          selectedTemplate: 'modern-clean',
          schemaVersion: 1,
          document: sampleDoc,
        },
      ),
    ).rejects.toBeInstanceOf(CvStorageError);
  });

  // Xóa CV sở hữu qua RPC nguyên tử delete_owned_cv, trả boolean đúng thực tế hoặc ném CvStorageError khi RPC lỗi.
  it('xóa CV sở hữu qua RPC delete_owned_cv và ánh xạ boolean/lỗi đúng', async () => {
    client.rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(
      repository.deleteOwnedCv('user-a', 'token-a', 'cv-1'),
    ).resolves.toBe(true);
    expect(client.rpc).toHaveBeenCalledWith('delete_owned_cv', {
      p_cv_id: 'cv-1',
    });

    client.rpc.mockResolvedValueOnce({ data: false, error: null });
    await expect(
      repository.deleteOwnedCv('user-b', 'token-b', 'cv-1'),
    ).resolves.toBe(false);

    client.rpc.mockResolvedValueOnce({
      data: null,
      error: { code: '42501', message: 'permission denied' },
    });
    await expect(
      repository.deleteOwnedCv('user-a', 'token-a', 'cv-1'),
    ).rejects.toBeInstanceOf(CvStorageError);
  });
});
