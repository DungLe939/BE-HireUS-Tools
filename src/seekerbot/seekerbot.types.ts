// Input nội bộ giữ nguyên contract Frontend sau bước DTO và kiểm tra ngữ cảnh.
export interface SeekerBotSuggestionInput {
  mode: 'guidance' | 'star';
  targetType: 'summary' | 'education' | 'experience' | 'project' | 'skill';
  target: SeekerBotTarget;
  prompt: string;
  context: Record<string, string>;
}

// Mục tiêu phản hồi chỉ cho phép các field văn bản thật trong CvDocument.
export type SeekerBotTarget =
  | { section: 'summary'; itemId: null; field: 'summary' }
  | { section: 'education'; itemId: string; field: 'details' }
  | { section: 'experience'; itemId: string; field: 'description' }
  | { section: 'project'; itemId: string; field: 'description' }
  | { section: 'skill'; itemId: string; field: 'name' };

// API response tách lời giải thích khỏi những chuỗi được phép đưa vào CV.
export interface SeekerBotSuggestionResponse {
  message: string;
  suggestions: Array<{
    id: string;
    target: SeekerBotTarget;
    replacementText: string;
  }>;
}

// Mã lỗi provider nội bộ không mang body hoặc credential từ dịch vụ ngoài.
export type SeekerBotProviderFailure =
  | 'timeout'
  | 'network'
  | 'authentication'
  | 'access-denied'
  | 'insufficient-balance'
  | 'invalid-request'
  | 'rate-limit'
  | 'provider'
  | 'invalid-response';

// Lỗi nội bộ chỉ giữ nhóm thất bại để service ánh xạ thành HTTP response an toàn.
export class SeekerBotProviderError extends Error {
  constructor(readonly failure: SeekerBotProviderFailure) {
    super('SeekerBot provider request failed.');
    this.name = 'SeekerBotProviderError';
  }
}
