import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  type AuthenticatedUser,
  requireVerifiedAccessToken,
} from '../auth/auth.types';
import type { CreateCvDto, UpdateCvDto } from './cv.dto';
import {
  assertCvDocumentPayloadConstraints,
  toPlainCvDocumentV1,
} from './cv.normalizer';
import { CV_REPOSITORY, type CvRepository } from './cv.repository';
import {
  CV_SCHEMA_VERSION,
  CvRevisionConflictError,
  CvTemplateInvalidError,
  type CvRecordResponse,
  type CvSummaryProjection,
  type CvTemplateSummary,
  type SaveCvInput,
} from './cv.types';

// Nghiệp vụ CV Builder: kiểm tra ràng buộc payload, bảo vệ ownership và ánh xạ lỗi ổn định.
@Injectable()
export class CvService {
  // Inject repository interface để unit/E2E tests có thể thay thế bằng store giả lập an toàn.
  constructor(
    @Inject(CV_REPOSITORY)
    private readonly cvRepository: CvRepository,
  ) {}

  // Lấy danh sách mẫu CV từ catalog; bắt buộc accessToken JWT hợp lệ cho Supabase RLS.
  async listTemplates(
    user: AuthenticatedUser,
    activeOnly = false,
  ): Promise<{ items: CvTemplateSummary[] }> {
    const accessToken = requireVerifiedAccessToken(user);
    try {
      const items = await this.cvRepository.listTemplates(
        accessToken,
        activeOnly,
      );
      return { items };
    } catch {
      throw this.storageUnavailable();
    }
  }

  // Lấy danh sách CV đã lưu của đúng tài khoản đang đăng nhập (chặn request thiếu JWT accessToken).
  async listOwnedCvs(
    user: AuthenticatedUser,
  ): Promise<{ items: CvRecordResponse[] }> {
    const accessToken = requireVerifiedAccessToken(user);
    try {
      const items = await this.cvRepository.listOwnedCvs(
        user.id,
        accessToken,
      );
      return { items };
    } catch {
      throw this.storageUnavailable();
    }
  }

  // Đọc chi tiết một CV theo ID; thiếu JWT trả 401, không tồn tại hoặc thuộc user khác trả 404.
  async getOwnedCv(
    user: AuthenticatedUser,
    cvId: string,
  ): Promise<CvRecordResponse> {
    const accessToken = requireVerifiedAccessToken(user);
    let record: CvRecordResponse | null;
    try {
      record = await this.cvRepository.findOwnedCvById(
        user.id,
        accessToken,
        cvId,
      );
    } catch {
      throw this.storageUnavailable();
    }

    if (!record) {
      throw this.cvNotFound();
    }

    return record;
  }

  // Tạo CV mới nguyên tử (cvs + cv_documents); bắt buộc JWT accessToken cho RLS.
  async createOwnedCv(
    user: AuthenticatedUser,
    dto: CreateCvDto,
  ): Promise<CvRecordResponse> {
    const accessToken = requireVerifiedAccessToken(user);
    const saveInput = this.prepareSaveInput(dto);

    try {
      return await this.cvRepository.createOwnedCv(
        user.id,
        accessToken,
        saveInput,
      );
    } catch (error) {
      this.rethrowPersistenceError(error);
    }
  }

  // Cập nhật nguyên tử metadata + document kèm kiểm tra revision; bắt buộc JWT accessToken.
  async updateOwnedCv(
    user: AuthenticatedUser,
    cvId: string,
    dto: UpdateCvDto,
  ): Promise<CvRecordResponse> {
    const accessToken = requireVerifiedAccessToken(user);
    const saveInput = this.prepareSaveInput(dto);

    let updated: CvRecordResponse | null;
    try {
      updated = await this.cvRepository.updateOwnedCv(
        user.id,
        accessToken,
        cvId,
        dto.expectedUpdatedAt,
        saveInput,
      );
    } catch (error) {
      this.rethrowPersistenceError(error);
    }

    if (!updated) {
      throw this.cvNotFound();
    }

    return updated;
  }

  // Xóa CV sở hữu; thiếu JWT trả 401, không tồn tại hoặc thuộc user khác trả 404.
  async deleteOwnedCv(user: AuthenticatedUser, cvId: string): Promise<void> {
    const accessToken = requireVerifiedAccessToken(user);
    let deleted: boolean;
    try {
      deleted = await this.cvRepository.deleteOwnedCv(
        user.id,
        accessToken,
        cvId,
      );
    } catch {
      throw this.storageUnavailable();
    }

    if (!deleted) {
      throw this.cvNotFound();
    }
  }

  // Tạo bản tóm tắt gọn phục vụ tích hợp liên phân hệ; bắt buộc JWT accessToken theo RLS.
  async getOwnedCvSummary(
    user: AuthenticatedUser,
    cvId: string,
  ): Promise<CvSummaryProjection | null> {
    const accessToken = requireVerifiedAccessToken(user);
    let record: CvRecordResponse | null;
    try {
      record = await this.cvRepository.findOwnedCvById(
        user.id,
        accessToken,
        cvId,
      );
    } catch {
      throw this.storageUnavailable();
    }

    if (!record) {
      return null;
    }

    const parts: string[] = [];
    if (record.document.personalInfo.headline.trim()) {
      parts.push(`Vị trí: ${record.document.personalInfo.headline.trim()}`);
    }
    if (record.document.summary.trim()) {
      parts.push(`Giới thiệu: ${record.document.summary.trim()}`);
    }
    if (record.document.skills.length > 0) {
      const skillNames = record.document.skills
        .map((skill) => skill.name.trim())
        .filter(Boolean);
      if (skillNames.length > 0) {
        parts.push(`Kỹ năng: ${skillNames.join(', ')}`);
      }
    }
    if (record.document.experience.length > 0) {
      const experiences = record.document.experience
        .map((item) =>
          [item.role.trim(), item.organization.trim(), item.description.trim()]
            .filter(Boolean)
            .join(' - '),
        )
        .filter(Boolean);
      if (experiences.length > 0) {
        parts.push(`Kinh nghiệm: ${experiences.join(' | ')}`);
      }
    }
    if (record.document.projects.length > 0) {
      const projects = record.document.projects
        .map((item) =>
          [item.name.trim(), item.technologies.trim(), item.description.trim()]
            .filter(Boolean)
            .join(' - '),
        )
        .filter(Boolean);
      if (projects.length > 0) {
        parts.push(`Dự án: ${projects.join(' | ')}`);
      }
    }

    return {
      id: record.id,
      title: record.title,
      summary: parts.join('\n'),
    };
  }

  // Chuẩn hóa DTO thành input lưu trữ và kiểm tra trùng ID / dung lượng JSONB trước khi chạm DB.
  private prepareSaveInput(dto: CreateCvDto): SaveCvInput {
    const plainDocument = toPlainCvDocumentV1(dto.document);
    const constraintError = assertCvDocumentPayloadConstraints(plainDocument);
    if (constraintError) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: constraintError,
      });
    }

    return {
      title: dto.title.trim(),
      selectedTemplate: dto.selectedTemplate.trim(),
      schemaVersion: dto.schemaVersion ?? CV_SCHEMA_VERSION,
      document: plainDocument,
    };
  }

  // Chuyển lỗi nghiệp vụ từ repository sang HTTP exception ổn định; lỗi khác thành 503.
  private rethrowPersistenceError(error: unknown): never {
    if (error instanceof CvTemplateInvalidError) {
      throw new BadRequestException({
        code: 'CV_TEMPLATE_INVALID',
        message: error.message,
      });
    }
    if (error instanceof CvRevisionConflictError) {
      throw new ConflictException({
        code: 'CV_REVISION_CONFLICT',
        message: 'CV đã được thay đổi ở phiên khác. Hãy tải lại trước khi lưu.',
      });
    }
    throw this.storageUnavailable();
  }

  // Trả 404 thống nhất cho trường hợp không tồn tại hoặc không thuộc quyền sở hữu.
  private cvNotFound(): NotFoundException {
    return new NotFoundException({
      code: 'CV_NOT_FOUND',
      message: 'Không tìm thấy CV.',
    });
  }

  // Trả 503 chung khi Supabase lỗi hoặc schema/version lưu trữ không tương thích.
  private storageUnavailable(): ServiceUnavailableException {
    return new ServiceUnavailableException({
      code: 'CV_STORAGE_UNAVAILABLE',
      message: 'Không thể đọc hoặc lưu CV lúc này.',
    });
  }
}
