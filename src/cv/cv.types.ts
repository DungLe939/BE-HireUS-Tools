// Phiên bản schema CvDocument được Backend hỗ trợ và giới hạn payload JSONB bảo vệ hệ thống.
export const CV_SCHEMA_VERSION = 1;
export const CV_DOCUMENT_MAX_BYTES = 200_000;

export interface CvPersonalInfo {
  fullName: string;
  headline: string;
  email: string;
  phone: string;
  location: string;
}

export interface CvEducationItem {
  id: string;
  school: string;
  program: string;
  period: string;
  details: string;
}

export interface CvExperienceItem {
  id: string;
  organization: string;
  role: string;
  period: string;
  description: string;
}

export interface CvProjectItem {
  id: string;
  name: string;
  technologies: string;
  description: string;
}

export interface CvSkillItem {
  id: string;
  name: string;
}

export interface CvLinkItem {
  id: string;
  label: string;
  url: string;
}

export interface CvAchievementItem {
  id: string;
  title: string;
  description: string;
}

// Cấu trúc JSONB v1 đồng bộ trực tiếp với CvDocument ở Frontend CV Builder.
export interface CvDocumentV1 {
  personalInfo: CvPersonalInfo;
  summary: string;
  education: CvEducationItem[];
  experience: CvExperienceItem[];
  projects: CvProjectItem[];
  skills: CvSkillItem[];
  links: CvLinkItem[];
  achievements: CvAchievementItem[];
}

// Dữ liệu CV đầy đủ trả về cho Frontend Dashboard/Editor, không chứa userId hay thông tin nội bộ.
export interface CvRecordResponse {
  id: string;
  title: string;
  selectedTemplate: string;
  schemaVersion: number;
  document: CvDocumentV1;
  createdAt: string;
  updatedAt: string;
}

// Metadata mẫu CV từ bảng public.cv_templates để hiển thị và chọn renderer ở Frontend.
// isAtsFriendly cho phép null khi chưa kiểm chứng ATS (ví dụ PDF export đang ở dạng ảnh raster).
export interface CvTemplateSummary {
  code: string;
  name: string;
  isAtsFriendly: boolean | null;
  isActive: boolean;
}

// Đầu vào nội bộ đã chuẩn hóa cho thao tác tạo mới và cập nhật nguyên tử.
export interface SaveCvInput {
  title: string;
  selectedTemplate: string;
  schemaVersion: number;
  document: CvDocumentV1;
}

// Projection gọn cho tích hợp liên phân hệ (Voice Mock Interview và Job Matching).
export interface CvSummaryProjection {
  id: string;
  title: string;
  summary: string;
}

// Lỗi xung đột revision khi hai phiên/tab cùng sửa một CV với mốc updatedAt khác nhau.
export class CvRevisionConflictError extends Error {
  // Đánh dấu mã lỗi nghiệp vụ để service ánh xạ thành HTTP 409 CV_REVISION_CONFLICT.
  constructor(message = 'CV đã được cập nhật ở một phiên khác.') {
    super(message);
    this.name = 'CvRevisionConflictError';
  }
}

// Lỗi tham chiếu mẫu CV không tồn tại hoặc đã ngừng kích hoạt cho lựa chọn mới.
export class CvTemplateInvalidError extends Error {
  // Đánh dấu mã lỗi để service ánh xạ thành HTTP 400 CV_TEMPLATE_INVALID.
  constructor(message = 'Mẫu CV không tồn tại hoặc không còn khả dụng.') {
    super(message);
    this.name = 'CvTemplateInvalidError';
  }
}

// Lỗi tầng lưu trữ hoặc dữ liệu schema/version không hợp lệ từ cơ sở dữ liệu.
export class CvStorageError extends Error {
  // Che chi tiết SQL nội bộ, chỉ truyền thông điệp an toàn để service trả HTTP 503.
  constructor(message = 'Không thể đọc hoặc lưu dữ liệu CV lúc này.') {
    super(message);
    this.name = 'CvStorageError';
  }
}
