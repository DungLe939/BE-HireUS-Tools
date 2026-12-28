import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { CvProvider } from '../interfaces/cv-provider.interface';
import type { CvSummary } from '../types/vmi.types';
import { supabaseRestRequest } from '../utils/supabase-client.util';

// Giới hạn độ dài bản tóm tắt CV đưa vào snapshot và prompt AI để tránh phình ngữ cảnh.
const MAX_CV_SUMMARY_LENGTH = 4000;

interface CvMetaRow {
  id: string;
  title: string;
}

interface CvDocumentRow {
  cv_id: string;
  content: Record<string, unknown> | null;
}

// Chuyển nội dung JSONB của CV (cv_documents.content) thành đoạn tóm tắt có cấu trúc gọn gàng cho VMI.
function summarizeCvContent(title: string, content: Record<string, unknown> | null): string {
  const parts: string[] = [];
  if (title.trim()) {
    parts.push(`Title: ${title.trim()}`);
  }
  if (content && typeof content === 'object') {
    for (const [section, value] of Object.entries(content)) {
      if (value === null || value === undefined) continue;
      const serialized = typeof value === 'string' ? value.trim() : JSON.stringify(value);
      if (serialized && serialized !== '{}' && serialized !== '[]') {
        parts.push(`${section}: ${serialized}`);
      }
    }
  }
  return parts.join('\n').slice(0, MAX_CV_SUMMARY_LENGTH).trim();
}

// Đọc bản chụp CV từ Supabase (bảng cvs và cv_documents theo PA03 Cụm 1), kiểm tra quyền sở hữu userId.
@Injectable()
export class SupabaseCvProvider implements CvProvider {
  async getSummary(userId: string, cvId: string): Promise<CvSummary | null> {
    // Lọc đồng thời theo id và user_id để bảo đảm ứng viên chỉ đọc được CV của chính mình (NFR-VMI-03).
    const cvResponse = await supabaseRestRequest('cvs', {
      query: {
        select: 'id,title',
        id: `eq.${cvId}`,
        user_id: `eq.${userId}`,
        limit: '1',
      },
    });
    if (!cvResponse.ok) {
      throw new ServiceUnavailableException({
        code: 'VMI_CV_PROVIDER_UNAVAILABLE',
        message: 'Unable to load CV metadata.',
      });
    }
    const cvRows: unknown = await cvResponse.json();
    if (!Array.isArray(cvRows) || cvRows.length === 0) {
      return null;
    }
    const cv = cvRows[0] as CvMetaRow;

    const docResponse = await supabaseRestRequest('cv_documents', {
      query: {
        select: 'cv_id,content',
        cv_id: `eq.${cvId}`,
        limit: '1',
      },
    });
    if (!docResponse.ok) {
      throw new ServiceUnavailableException({
        code: 'VMI_CV_PROVIDER_UNAVAILABLE',
        message: 'Unable to load CV content.',
      });
    }
    const docRows: unknown = await docResponse.json();
    const doc = Array.isArray(docRows) && docRows.length > 0 ? (docRows[0] as CvDocumentRow) : null;
    const summary = summarizeCvContent(cv.title ?? '', doc?.content ?? null);
    if (!summary) {
      return null;
    }
    return { id: cv.id, summary };
  }
}
