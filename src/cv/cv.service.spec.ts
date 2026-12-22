import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import type { CvRepository } from './cv.repository';
import { CvService } from './cv.service';
import {
  CvRevisionConflictError,
  CvStorageError,
  CvTemplateInvalidError,
  type CvDocumentV1,
  type CvRecordResponse,
} from './cv.types';

const USER_A: AuthenticatedUser = {
  id: 'user-a',
  email: 'a@example.test',
  accessToken: 'token-a',
};

// Tạo Empty CV hợp lệ theo quy tắc nghiệp vụ BR-CV-04 / FR-CV-04.
function createEmptyDocument(): CvDocumentV1 {
  return {
    personalInfo: {
      fullName: '',
      headline: '',
      email: '',
      phone: '',
      location: '',
    },
    summary: '',
    education: [],
    experience: [],
    projects: [],
    skills: [],
    links: [],
    achievements: [],
  };
}

// Tạo Sample CV đầy đủ 8 section tiếng Việt có dấu để kiểm tra round-trip và summary projection.
function createVietnameseSampleDocument(): CvDocumentV1 {
  return {
    personalInfo: {
      fullName: 'Nguyễn Minh An',
      headline: 'Frontend Intern',
      email: 'minhan@example.test',
      phone: '0900 111 222',
      location: 'TP. Hồ Chí Minh',
    },
    summary: 'Ứng tuyển thực tập Frontend với React và TypeScript.',
    education: [
      {
        id: 'edu-1',
        school: 'ĐH Khoa học Tự nhiên',
        program: 'Công nghệ thông tin',
        period: '2022 - 2026',
        details: 'GPA 3.6/4.0',
      },
    ],
    experience: [
      {
        id: 'exp-1',
        organization: 'CLB Kỹ thuật',
        role: 'Thành viên Frontend',
        period: '2024',
        description: 'Xây dựng trang sự kiện.',
      },
    ],
    projects: [
      {
        id: 'proj-1',
        name: 'Website đặt sân cầu lông',
        technologies: 'React, TypeScript',
        description: 'Thiết kế biểu mẫu đặt sân và hiển thị phản hồi lỗi rõ ràng.',
      },
    ],
    skills: [
      { id: 'skill-1', name: 'TypeScript' },
      { id: 'skill-2', name: 'Next.js' },
    ],
    links: [
      { id: 'link-1', label: 'Portfolio', url: 'https://example.test/an' },
    ],
    achievements: [
      { id: 'ach-1', title: 'Giải Nhì Web Dev', description: 'Cuộc thi cấp khoa' },
    ],
  };
}

describe('CvService', () => {
  let repository: jest.Mocked<CvRepository>;
  let service: CvService;

  // Khởi tạo mock CvRepository cho các phép thử unit cô lập khỏi Supabase.
  beforeEach(() => {
    repository = {
      listTemplates: jest.fn(),
      listOwnedCvs: jest.fn(),
      findOwnedCvById: jest.fn(),
      createOwnedCv: jest.fn(),
      updateOwnedCv: jest.fn(),
      deleteOwnedCv: jest.fn(),
    };
    service = new CvService(repository);
  });

  // Empty CV phải được tạo hợp lệ với schemaVersion mặc định 1.
  it('cho phép tạo Empty CV và tự gán schemaVersion = 1', async () => {
    const emptyDoc = createEmptyDocument();
    const saved: CvRecordResponse = {
      id: 'cv-1',
      title: 'CV mới',
      selectedTemplate: 'modern-clean',
      schemaVersion: 1,
      document: emptyDoc,
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    };
    repository.createOwnedCv.mockResolvedValue(saved);

    await expect(
      service.createOwnedCv(USER_A, {
        title: '  CV mới  ',
        selectedTemplate: 'modern-clean',
        document: emptyDoc,
      }),
    ).resolves.toEqual(saved);

    expect(repository.createOwnedCv).toHaveBeenCalledWith('user-a', 'token-a', {
      title: 'CV mới',
      selectedTemplate: 'modern-clean',
      schemaVersion: 1,
      document: emptyDoc,
    });
  });

  // Từ chối hai item trùng id trong cùng một section để không làm sai target của SeekerBot.
  it('từ chối khi hai mục trong cùng một section có id trùng nhau', async () => {
    const doc = createVietnameseSampleDocument();
    doc.projects.push({ ...doc.projects[0] });

    await expect(
      service.createOwnedCv(USER_A, {
        title: 'CV trùng ID',
        selectedTemplate: 'modern-clean',
        document: doc,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.createOwnedCv).not.toHaveBeenCalled();
  });

  // Từ chối document vượt ngưỡng dung lượng JSONB cho phép trước khi gửi tới database.
  it('từ chối payload document vượt giới hạn kích thước', async () => {
    const doc = createEmptyDocument();
    doc.summary = 'a'.repeat(210_000);

    await expect(
      service.createOwnedCv(USER_A, {
        title: 'CV quá lớn',
        selectedTemplate: 'modern-clean',
        document: doc,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.createOwnedCv).not.toHaveBeenCalled();
  });

  // Ánh xạ đúng mã lỗi template, conflict 409, not-found 404 và lỗi storage 503.
  it('ánh xạ chính xác các lỗi template, conflict 409, not-found 404 và storage 503', async () => {
    const doc = createEmptyDocument();
    repository.createOwnedCv.mockRejectedValueOnce(new CvTemplateInvalidError());
    await expect(
      service.createOwnedCv(USER_A, {
        title: 'CV',
        selectedTemplate: 'bad-template',
        document: doc,
      }),
    ).rejects.toMatchObject({
      response: { code: 'CV_TEMPLATE_INVALID' },
    });

    repository.updateOwnedCv.mockRejectedValueOnce(new CvRevisionConflictError());
    await expect(
      service.updateOwnedCv(USER_A, 'cv-1', {
        title: 'CV',
        selectedTemplate: 'modern-clean',
        expectedUpdatedAt: '2026-12-14T00:00:00.000Z',
        document: doc,
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    repository.findOwnedCvById.mockResolvedValueOnce(null);
    await expect(service.getOwnedCv(USER_A, 'cv-404')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    repository.deleteOwnedCv.mockResolvedValueOnce(false);
    await expect(service.deleteOwnedCv(USER_A, 'cv-404')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    repository.listOwnedCvs.mockRejectedValueOnce(new CvStorageError('sql detail'));
    await expect(service.listOwnedCvs(USER_A)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  // Tạo summary projection gọn tương thích interface CvSummary của phân hệ Voice Mock Interview.
  it('tạo CvSummaryProjection cho phân hệ liên quan và trả null khi không có quyền', async () => {
    repository.findOwnedCvById.mockResolvedValueOnce({
      id: 'cv-1',
      title: 'CV Frontend',
      selectedTemplate: 'modern-clean',
      schemaVersion: 1,
      document: createVietnameseSampleDocument(),
      createdAt: '2026-12-14T00:00:00.000Z',
      updatedAt: '2026-12-14T00:00:00.000Z',
    });

    const summary = await service.getOwnedCvSummary(USER_A, 'cv-1');
    expect(summary).toEqual({
      id: 'cv-1',
      title: 'CV Frontend',
      summary: expect.stringContaining('Frontend Intern'),
    });
    expect(summary?.summary).toContain('Website đặt sân cầu lông');

    repository.findOwnedCvById.mockResolvedValueOnce(null);
    await expect(service.getOwnedCvSummary(USER_A, 'cv-other')).resolves.toBeNull();
  });
});
