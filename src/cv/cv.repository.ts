import { Injectable } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { normalizeStoredCvDocument } from './cv.normalizer';
import {
  CvRevisionConflictError,
  CvStorageError,
  CvTemplateInvalidError,
  type CvRecordResponse,
  type CvTemplateSummary,
  type SaveCvInput,
} from './cv.types';

// Contract persistence nội bộ cho Cụm 1 (cvs, cv_documents, cv_templates).
export interface CvRepository {
  listTemplates(
    accessToken: string,
    activeOnly: boolean,
  ): Promise<CvTemplateSummary[]>;
  listOwnedCvs(userId: string, accessToken: string): Promise<CvRecordResponse[]>;
  findOwnedCvById(
    userId: string,
    accessToken: string,
    cvId: string,
  ): Promise<CvRecordResponse | null>;
  createOwnedCv(
    userId: string,
    accessToken: string,
    input: SaveCvInput,
  ): Promise<CvRecordResponse>;
  updateOwnedCv(
    userId: string,
    accessToken: string,
    cvId: string,
    expectedUpdatedAt: string,
    input: SaveCvInput,
  ): Promise<CvRecordResponse | null>;
  deleteOwnedCv(
    userId: string,
    accessToken: string,
    cvId: string,
  ): Promise<boolean>;
}

// Token DI để cô lập database thật trong kiểm thử unit và HTTP E2E.
export const CV_REPOSITORY = Symbol('CV_REPOSITORY');

// Trích xuất bản ghi con cv_documents khi PostgREST trả object hoặc mảng 1 phần tử.
function extractDocumentRow(
  rawDocuments: unknown,
): Record<string, unknown> | null {
  if (Array.isArray(rawDocuments)) {
    const first = rawDocuments[0];
    return typeof first === 'object' && first !== null
      ? (first as Record<string, unknown>)
      : null;
  }
  if (typeof rawDocuments === 'object' && rawDocuments !== null) {
    return rawDocuments as Record<string, unknown>;
  }
  return null;
}

// Chuyển đổi chuỗi ISO-8601 sang số microsecond nguyên từ epoch để sắp xếp không làm mất độ phân giải PostgreSQL.
function toEpochMicroseconds(isoTimestamp: string): bigint {
  const epochMs = Date.parse(isoTimestamp);
  if (!Number.isFinite(epochMs)) {
    return 0n;
  }

  const wholeSecondMs = Math.floor(epochMs / 1000) * 1000;
  const fractionMatch = isoTimestamp.match(/\.(\d+)/);
  const paddedSubSecond = (fractionMatch?.[1] ?? '')
    .slice(0, 6)
    .padEnd(6, '0');
  const subSecondMicros = Number.parseInt(paddedSubSecond, 10);

  return BigInt(wholeSecondMs) * 1000n + BigInt(subSecondMicros);
}

// So sánh giảm dần theo thời điểm thực (kể cả khác định dạng offset hoặc độ chính xác microsecond của PostgreSQL).
function compareIsoTimestampsDesc(left: string, right: string): number {
  const leftMicros = toEpochMicroseconds(left);
  const rightMicros = toEpochMicroseconds(right);
  if (rightMicros > leftMicros) {
    return 1;
  }
  if (rightMicros < leftMicros) {
    return -1;
  }
  return right.localeCompare(left);
}

// Chuyển đổi một hàng JOIN giữa public.cvs và public.cv_documents sang CvRecordResponse.
function mapJoinedCvRow(rawRow: unknown): CvRecordResponse {
  if (typeof rawRow !== 'object' || rawRow === null) {
    throw new CvStorageError();
  }
  const row = rawRow as Record<string, unknown>;
  const doc = extractDocumentRow(row.cv_documents);

  if (
    typeof row.id !== 'string' ||
    typeof row.title !== 'string' ||
    !doc ||
    typeof doc.template_code !== 'string' ||
    typeof doc.schema_version !== 'number' ||
    typeof doc.created_at !== 'string' ||
    typeof doc.updated_at !== 'string'
  ) {
    throw new CvStorageError();
  }

  return {
    id: row.id,
    title: row.title,
    selectedTemplate: doc.template_code,
    schemaVersion: doc.schema_version,
    document: normalizeStoredCvDocument(doc.schema_version, doc.content),
    createdAt: doc.created_at,
    updatedAt: doc.updated_at,
  };
}

// Chuyển đổi kết quả trả về từ RPC create_cv_with_document / update_cv_with_document.
function mapRpcCvRow(rawData: unknown): CvRecordResponse | null {
  const firstRow = Array.isArray(rawData)
    ? rawData[0]
    : typeof rawData === 'object' && rawData !== null
      ? rawData
      : null;

  if (!firstRow) {
    return null;
  }
  if (typeof firstRow !== 'object') {
    throw new CvStorageError();
  }

  const row = firstRow as Record<string, unknown>;
  if (
    typeof row.id !== 'string' ||
    typeof row.title !== 'string' ||
    typeof row.template_code !== 'string' ||
    typeof row.schema_version !== 'number' ||
    typeof row.created_at !== 'string' ||
    typeof row.updated_at !== 'string'
  ) {
    throw new CvStorageError();
  }

  return {
    id: row.id,
    title: row.title,
    selectedTemplate: row.template_code,
    schemaVersion: row.schema_version,
    document: normalizeStoredCvDocument(row.schema_version, row.content),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Ánh xạ lỗi PostgreSQL/PostgREST từ RPC sang lỗi nghiệp vụ an toàn, không lộ chi tiết SQL.
function mapRpcPersistenceError(error: {
  code?: unknown;
  message?: unknown;
}): never {
  const pgCode = typeof error.code === 'string' ? error.code : '';
  const pgMessage = typeof error.message === 'string' ? error.message : '';

  // Khớp cả P0001 + 'CV_REVISION_CONFLICT' (hiện hành, tránh vòng lặp retry vô hạn của PostgREST)
  // lẫn SQLSTATE 40001 để tương thích ngược khi đọc/kiểm tra log phiên bản cũ.
  if (pgCode === '40001' || pgMessage.includes('CV_REVISION_CONFLICT')) {
    throw new CvRevisionConflictError();
  }
  // Chỉ ánh xạ lỗi template khi khóa ngoại hoặc token RPC báo INVALID_TEMPLATE;
  // các mã 22023 khác (ví dụ INVALID_CV_DOCUMENT, INVALID_CV_TITLE) trả CvStorageError an toàn.
  if (pgCode === '23503' || pgMessage.includes('INVALID_TEMPLATE')) {
    throw new CvTemplateInvalidError();
  }
  throw new CvStorageError();
}

// Repository truy vấn Supabase bằng user client theo token request để RLS được thực thi đầy đủ.
@Injectable()
export class SupabaseCvRepository implements CvRepository {
  // Dùng factory stateless từ SupabaseService; tuyệt đối không dùng service-role bypass.
  constructor(private readonly supabaseService: SupabaseService) {}

  // Đọc danh mục mẫu CV; giữ mẫu inactive khi activeOnly = false để CV cũ vẫn hiển thị tên mẫu.
  async listTemplates(
    accessToken: string,
    activeOnly: boolean,
  ): Promise<CvTemplateSummary[]> {
    const client = this.supabaseService.createUserClient(accessToken);
    let query = client
      .from('cv_templates')
      .select('code, name, is_ats_friendly, is_active')
      .order('code', { ascending: true });

    if (activeOnly) {
      query = query.eq('is_active', true);
    }

    const { data, error } = await query;
    if (error || !Array.isArray(data)) {
      throw new CvStorageError();
    }

    return data.map((item) => {
      const row = item as Record<string, unknown>;
      if (
        typeof row.code !== 'string' ||
        typeof row.name !== 'string' ||
        (row.is_ats_friendly !== null &&
          typeof row.is_ats_friendly !== 'boolean') ||
        typeof row.is_active !== 'boolean'
      ) {
        throw new CvStorageError();
      }
      return {
        code: row.code,
        name: row.name,
        isAtsFriendly: row.is_ats_friendly,
        isActive: row.is_active,
      };
    });
  }

  // Liệt kê mọi CV có document hợp lệ của chủ sở hữu và sắp xếp mới cập nhật nhất lên đầu.
  async listOwnedCvs(
    userId: string,
    accessToken: string,
  ): Promise<CvRecordResponse[]> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client
      .from('cvs')
      .select(
        'id, title, cv_documents!inner(template_code, schema_version, content, created_at, updated_at)',
      )
      .eq('user_id', userId);

    if (error || !Array.isArray(data)) {
      throw new CvStorageError();
    }

    return data
      .map(mapJoinedCvRow)
      .sort((left, right) =>
        compareIsoTimestampsDesc(left.updatedAt, right.updatedAt),
      );
  }

  // Đọc chi tiết một CV có document thuộc đúng chủ sở hữu; thiếu hoặc khác chủ sở hữu trả null.
  async findOwnedCvById(
    userId: string,
    accessToken: string,
    cvId: string,
  ): Promise<CvRecordResponse | null> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client
      .from('cvs')
      .select(
        'id, title, cv_documents!inner(template_code, schema_version, content, created_at, updated_at)',
      )
      .eq('id', cvId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw new CvStorageError();
    }
    if (!data) {
      return null;
    }

    return mapJoinedCvRow(data);
  }

  // Tạo nguyên tử cvs + cv_documents qua RPC SECURITY INVOKER; server cấp UUID và timestamps.
  async createOwnedCv(
    _userId: string,
    accessToken: string,
    input: SaveCvInput,
  ): Promise<CvRecordResponse> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client.rpc('create_cv_with_document', {
      p_title: input.title,
      p_template_code: input.selectedTemplate,
      p_schema_version: input.schemaVersion,
      p_content: input.document,
    });

    if (error) {
      mapRpcPersistenceError(error);
    }

    const mapped = mapRpcCvRow(data);
    if (!mapped) {
      throw new CvStorageError();
    }
    return mapped;
  }

  // Cập nhật nguyên tử title + document với kiểm soát expectedUpdatedAt chống ghi đè nhiều tab.
  async updateOwnedCv(
    _userId: string,
    accessToken: string,
    cvId: string,
    expectedUpdatedAt: string,
    input: SaveCvInput,
  ): Promise<CvRecordResponse | null> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client.rpc('update_cv_with_document', {
      p_cv_id: cvId,
      p_expected_updated_at: expectedUpdatedAt,
      p_title: input.title,
      p_template_code: input.selectedTemplate,
      p_schema_version: input.schemaVersion,
      p_content: input.document,
    });

    if (error) {
      mapRpcPersistenceError(error);
    }

    return mapRpcCvRow(data);
  }

  // Xóa CV sở hữu qua RPC nguyên tử delete_owned_cv (cv_documents cascade qua FK);
  // trả false nếu không tồn tại hoặc không phải chủ sở hữu.
  async deleteOwnedCv(
    _userId: string,
    accessToken: string,
    cvId: string,
  ): Promise<boolean> {
    const client = this.supabaseService.createUserClient(accessToken);
    const { data, error } = await client.rpc('delete_owned_cv', {
      p_cv_id: cvId,
    });

    if (error || typeof data !== 'boolean') {
      throw new CvStorageError();
    }

    return data;
  }
}
