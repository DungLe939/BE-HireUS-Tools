import {
  CV_DOCUMENT_MAX_BYTES,
  CV_SCHEMA_VERSION,
  CvStorageError,
  type CvAchievementItem,
  type CvDocumentV1,
  type CvEducationItem,
  type CvExperienceItem,
  type CvLinkItem,
  type CvPersonalInfo,
  type CvProjectItem,
  type CvSkillItem,
} from './cv.types';

// Kiểm tra giá trị có phải plain JSON object để loại trừ null hoặc array.
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Kiểm tra mọi khóa liệt kê đều tồn tại dưới dạng chuỗi trong object nguồn.
function hasStringFields(
  value: unknown,
  fields: readonly string[],
): value is Record<string, string> {
  if (!isRecord(value)) {
    return false;
  }

  return fields.every((field) => typeof value[field] === 'string');
}

// Đọc và kiểm tra một mảng section từ JSONB để bảo đảm round-trip giữ nguyên thứ tự và ID.
function normalizeArraySection<T>(
  rawSection: unknown,
  fields: readonly string[],
  mapper: (item: Record<string, string>) => T,
): T[] {
  if (!Array.isArray(rawSection)) {
    throw new CvStorageError('Cấu trúc danh sách mục trong CV không hợp lệ.');
  }

  return rawSection.map((entry) => {
    // Đếm độ dài theo Unicode code points (Array.from) để khớp với length() trong PostgreSQL với emoji/ký tự ngoài BMP.
    if (
      !hasStringFields(entry, fields) ||
      entry.id.trim().length === 0 ||
      Array.from(entry.id).length > 128
    ) {
      throw new CvStorageError('Một mục trong nội dung CV thiếu mã hợp lệ.');
    }
    return mapper(entry);
  });
}

// Chuẩn hóa và kiểm tra schemaVersion khi đọc JSONB từ PostgreSQL.
// Cho phép bản ghi legacy thiếu khóa achievements được bổ sung [] nhưng từ chối version tương lai (> 1).
export function normalizeStoredCvDocument(
  schemaVersion: number,
  rawContent: unknown,
): CvDocumentV1 {
  if (!Number.isInteger(schemaVersion) || schemaVersion !== CV_SCHEMA_VERSION) {
    throw new CvStorageError('Phiên bản dữ liệu CV chưa được Backend hỗ trợ.');
  }

  if (!isRecord(rawContent)) {
    throw new CvStorageError('Nội dung CV lưu trữ không phải đối tượng JSON hợp lệ.');
  }

  if (
    !hasStringFields(rawContent.personalInfo, [
      'fullName',
      'headline',
      'email',
      'phone',
      'location',
    ]) ||
    typeof rawContent.summary !== 'string'
  ) {
    throw new CvStorageError('Thông tin cơ bản hoặc tóm tắt CV lưu trữ không hợp lệ.');
  }

  const personalInfo: CvPersonalInfo = {
    fullName: rawContent.personalInfo.fullName,
    headline: rawContent.personalInfo.headline,
    email: rawContent.personalInfo.email,
    phone: rawContent.personalInfo.phone,
    location: rawContent.personalInfo.location,
  };

  const education = normalizeArraySection<CvEducationItem>(
    rawContent.education,
    ['id', 'school', 'program', 'period', 'details'],
    (item) => ({
      id: item.id,
      school: item.school,
      program: item.program,
      period: item.period,
      details: item.details,
    }),
  );

  const experience = normalizeArraySection<CvExperienceItem>(
    rawContent.experience,
    ['id', 'organization', 'role', 'period', 'description'],
    (item) => ({
      id: item.id,
      organization: item.organization,
      role: item.role,
      period: item.period,
      description: item.description,
    }),
  );

  const projects = normalizeArraySection<CvProjectItem>(
    rawContent.projects,
    ['id', 'name', 'technologies', 'description'],
    (item) => ({
      id: item.id,
      name: item.name,
      technologies: item.technologies,
      description: item.description,
    }),
  );

  const skills = normalizeArraySection<CvSkillItem>(
    rawContent.skills,
    ['id', 'name'],
    (item) => ({
      id: item.id,
      name: item.name,
    }),
  );

  const links = normalizeArraySection<CvLinkItem>(
    rawContent.links,
    ['id', 'label', 'url'],
    (item) => ({
      id: item.id,
      label: item.label,
      url: item.url,
    }),
  );

  // Bản lưu cũ trước Stage 7 có thể chưa có thuộc tính achievements; mặc định bổ sung mảng rỗng.
  const achievements = Object.prototype.hasOwnProperty.call(
    rawContent,
    'achievements',
  )
    ? normalizeArraySection<CvAchievementItem>(
        rawContent.achievements,
        ['id', 'title', 'description'],
        (item) => ({
          id: item.id,
          title: item.title,
          description: item.description,
        }),
      )
    : [];

  return {
    personalInfo,
    summary: rawContent.summary,
    education,
    experience,
    projects,
    skills,
    links,
    achievements,
  };
}

// Kiểm tra không trùng item ID trong cùng section và giới hạn kích thước payload JSONB trước khi ghi DB.
export function assertCvDocumentPayloadConstraints(
  document: CvDocumentV1,
): string | null {
  const sections: Array<{ name: string; items: ReadonlyArray<{ id: string }> }> = [
    { name: 'education', items: document.education },
    { name: 'experience', items: document.experience },
    { name: 'projects', items: document.projects },
    { name: 'skills', items: document.skills },
    { name: 'links', items: document.links },
    { name: 'achievements', items: document.achievements },
  ];

  for (const section of sections) {
    const seenIds = new Set<string>();
    for (const item of section.items) {
      if (seenIds.has(item.id)) {
        return `Mục trong ${section.name} bị trùng mã định danh.`;
      }
      seenIds.add(item.id);
    }
  }

  const byteSize = Buffer.byteLength(JSON.stringify(document), 'utf8');
  if (byteSize > CV_DOCUMENT_MAX_BYTES) {
    return 'Nội dung CV vượt quá giới hạn dung lượng cho phép.';
  }

  return null;
}

// Tạo bản sao thuần túy từ DTO để đảm bảo chỉ serialize các trường thuộc contract v1 vào JSONB.
export function toPlainCvDocumentV1(document: CvDocumentV1): CvDocumentV1 {
  return {
    personalInfo: {
      fullName: document.personalInfo.fullName,
      headline: document.personalInfo.headline,
      email: document.personalInfo.email,
      phone: document.personalInfo.phone,
      location: document.personalInfo.location,
    },
    summary: document.summary,
    education: document.education.map((item) => ({
      id: item.id,
      school: item.school,
      program: item.program,
      period: item.period,
      details: item.details,
    })),
    experience: document.experience.map((item) => ({
      id: item.id,
      organization: item.organization,
      role: item.role,
      period: item.period,
      description: item.description,
    })),
    projects: document.projects.map((item) => ({
      id: item.id,
      name: item.name,
      technologies: item.technologies,
      description: item.description,
    })),
    skills: document.skills.map((item) => ({
      id: item.id,
      name: item.name,
    })),
    links: document.links.map((item) => ({
      id: item.id,
      label: item.label,
      url: item.url,
    })),
    achievements: document.achievements.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description,
    })),
  };
}
