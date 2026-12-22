import { ServiceUnavailableException } from '@nestjs/common';
import { SupabaseCvProvider } from './supabase-cv.provider';

// Tạo Response JSON giả lập cho PostgREST.
function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Kiểm thử SupabaseCvProvider đọc đúng CV thuộc quyền sở hữu của user và định dạng bản tóm tắt snapshot.
describe('SupabaseCvProvider', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
  let provider: SupabaseCvProvider;

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SECRET_KEY = 'secret-key';
    provider = new SupabaseCvProvider();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  // Trả về CvSummary khi CV tồn tại đúng chủ sở hữu và có nội dung trong cv_documents.
  it('returns summarized CV for owned cvId', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse([{ id: 'cv-1', title: 'Backend Intern CV' }]))
      .mockResolvedValueOnce(jsonResponse([{ cv_id: 'cv-1', content: { skills: ['NestJS', 'PostgreSQL'] } }]));
    global.fetch = fetchMock as typeof fetch;

    const result = await provider.getSummary('user-1', 'cv-1');
    expect(result).toEqual({
      id: 'cv-1',
      summary: 'Title: Backend Intern CV\nskills: ["NestJS","PostgreSQL"]',
    });

    const [firstUrl] = fetchMock.mock.calls[0] as [URL];
    expect(firstUrl.searchParams.get('user_id')).toBe('eq.user-1');
    expect(firstUrl.searchParams.get('id')).toBe('eq.cv-1');
  });

  // Trả về null khi CV không tồn tại hoặc không thuộc tài khoản đang đăng nhập (NFR-VMI-03).
  it('returns null when CV is not owned by the user', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(jsonResponse([])) as typeof fetch;

    await expect(provider.getSummary('other-user', 'cv-1')).resolves.toBeNull();
  });

  // Trả 503 khi truy vấn Supabase lỗi.
  it('throws 503 when PostgREST fails', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(new Response('', { status: 500 })) as typeof fetch;

    await expect(provider.getSummary('user-1', 'cv-1')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
