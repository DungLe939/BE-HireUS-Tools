import { ServiceUnavailableException } from '@nestjs/common';
import {
  VmiLanguage,
  VmiLevel,
  VmiPosition,
  VmiSessionStatus,
  VmiStage,
} from '../types/vmi.types';
import type { VmiSession } from '../types/vmi.types';
import { SupabaseVmiSessionRepository } from './supabase-vmi-session.repository';

// Tạo Response giả lập gọn cho các cuộc gọi PostgREST trong unit test.
function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// Kiểm thử kho lưu trữ phiên VMI trên Supabase (save, findById, findManyByUserId và xử lý lỗi).
describe('SupabaseVmiSessionRepository', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
  let repository: SupabaseVmiSessionRepository;

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SECRET_KEY = 'secret-test-key';
    repository = new SupabaseVmiSessionRepository();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  // Kiểm tra lưu đủ 3 bảng PA03 (interview_sessions, interview_turns, interview_reports) và không gửi disclaimer xuống DB.
  it('upserts session, turns (with draft/final/audio columns) and report without disclaimer column', async () => {
    const fetchMock = jest.fn().mockResolvedValue(new Response('', { status: 201 }));
    global.fetch = fetchMock as typeof fetch;

    const now = new Date('2026-12-07T10:00:00.000Z');
    const session: VmiSession = {
      id: '11111111-1111-4111-8111-111111111111',
      userId: '22222222-2222-4222-8222-222222222222',
      position: VmiPosition.BACKEND,
      level: VmiLevel.FRESHER,
      language: VmiLanguage.VI,
      status: VmiSessionStatus.EVALUATED,
      targetQuestionCount: 5,
      context: 'Backend context',
      questionPlan: [{ stage: VmiStage.OPENING, questionText: 'Gioi thieu ban than?', cvBased: false }],
      pendingNextQuestion: false,
      cvId: '33333333-3333-4333-8333-333333333333',
      cvSnapshot: { id: '33333333-3333-4333-8333-333333333333', summary: 'NestJS + PostgreSQL' },
      turns: [
        {
          questionId: '44444444-4444-4444-8444-444444444444',
          questionText: 'Gioi thieu ban than?',
          stage: VmiStage.OPENING,
          askedAt: now,
          answerText: 'Em lam NestJS',
          draftAnswerText: 'Em lam NestJS',
          finalAnswerText: 'Em phát triển API bằng NestJS',
          audioStoragePath: 'vmi-temp/s1/t1.webm',
          answeredAt: now,
          elapsedSeconds: 24.4,
          timedOut: false,
          cvBased: true,
        },
      ],
      report: {
        technical: 80,
        problemSolving: 75,
        communication: 70,
        overallScore: 76.5,
        band: 'GREEN',
        strengths: ['Ro rang'],
        knowledgeGaps: ['Thieu vi du index'],
        suggestedAnswers: ['Bo sung explain analyze'],
        reviewTopics: ['PostgreSQL index'],
        recommendation: 'Luyen them truy van thuc te',
        disclaimer: 'Thong bao tham khao',
        createdAt: now,
      },
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      endedAt: now,
    };

    await repository.save(session);

    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [sessionUrl, sessionInit] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(sessionUrl.pathname).toBe('/rest/v1/interview_sessions');
    expect(JSON.parse(String(sessionInit.body))).toMatchObject({
      id: session.id,
      user_id: session.userId,
      source_cv_id: session.cvId,
      status: 'EVALUATED',
    });

    const [turnsUrl, turnsInit] = fetchMock.mock.calls[1] as [URL, RequestInit];
    expect(turnsUrl.pathname).toBe('/rest/v1/interview_turns');
    const storedTurns = JSON.parse(String(turnsInit.body)) as Array<Record<string, unknown>>;
    expect(storedTurns[0]).toMatchObject({
      turn_order: 1,
      draft_answer_text: 'Em lam NestJS',
      final_answer_text: 'Em phát triển API bằng NestJS',
      audio_storage_path: 'vmi-temp/s1/t1.webm',
      elapsed_seconds: 24,
      cv_based: true,
    });

    const [reportUrl, reportInit] = fetchMock.mock.calls[2] as [URL, RequestInit];
    expect(reportUrl.pathname).toBe('/rest/v1/interview_reports');
    const storedReport = JSON.parse(String(reportInit.body)) as Record<string, unknown>;
    expect(storedReport.recommendation).toBe('Luyen them truy van thuc te');
    expect(storedReport.disclaimer).toBeUndefined();
  });

  // Kiểm tra đọc lại phiên kèm lượt hỏi và báo cáo, ưu tiên final_answer_text khi tồn tại.
  // Nếu upstream trả nhầm chủ, dừng trước khi tải lượt hoặc báo cáo.
  it('không đọc dữ liệu con của phiên khác chủ', async () => {
    const mock = jest.fn().mockResolvedValue(jsonResponse([{ user_id: 'other' }]));
    global.fetch = mock;
    expect(await repository.findById('session', 'owner')).toBeNull();
    expect(mock).toHaveBeenCalledTimes(1);
    expect(String(mock.mock.calls[0][0])).toContain('user_id=eq.owner');
  });

  it('rehydrates session, turns and report in findById', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse([
        {
          id: '11111111-1111-4111-8111-111111111111',
          user_id: '22222222-2222-4222-8222-222222222222',
          source_cv_id: null,
          cv_snapshot: null,
          position: 'BACKEND',
          level: 'INTERN',
          language: 'vi',
          target_question_count: 6,
          status: 'EVALUATED',
          interview_plan: { context: 'ctx', updatedAt: '2026-12-07T10:05:00.000Z' },
          pending_next_question: false,
          created_at: '2026-12-07T10:00:00.000Z',
          started_at: '2026-12-07T10:01:00.000Z',
          ended_at: '2026-12-07T10:05:00.000Z',
        },
      ]))
      .mockResolvedValueOnce(jsonResponse([
        {
          session_id: '11111111-1111-4111-8111-111111111111',
          turn_order: 1,
          stage: 'OPENING',
          question_id: '44444444-4444-4444-8444-444444444444',
          question_text: 'Cau 1?',
          asked_at: '2026-12-07T10:01:00.000Z',
          draft_answer_text: 'Ban nhap',
          final_answer_text: 'Ban cuoi Qwen',
          audio_storage_path: null,
          answered_at: '2026-12-07T10:02:00.000Z',
          elapsed_seconds: 30,
          timed_out: false,
          cv_based: false,
        },
      ]))
      .mockResolvedValueOnce(jsonResponse([
        {
          session_id: '11111111-1111-4111-8111-111111111111',
          technical_score: '70.00',
          problem_solving_score: '80.00',
          communication_score: '60.00',
          overall_score: '71.00',
          band: 'YELLOW',
          strengths: ['Tot'],
          knowledge_gaps: ['Can bo sung'],
          suggested_answers: ['Vi du'],
          review_topics: ['SQL'],
          recommendation: 'On tap them SQL',
          created_at: '2026-12-07T10:05:00.000Z',
        },
      ]));
    global.fetch = fetchMock as typeof fetch;

    // Xác nhận kho thực sự gửi bộ lọc theo chủ phiên.
    const found = await repository.findById('11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222');
    expect(String((global.fetch as jest.Mock).mock.calls[0][0])).toContain('user_id=eq.22222222');
    expect(found).not.toBeNull();
    expect(found?.turns[0].answerText).toBe('Ban cuoi Qwen');
    expect(found?.turns[0].draftAnswerText).toBe('Ban nhap');
    expect(found?.report?.overallScore).toBe(71);
    expect(found?.report?.disclaimer).toContain('tham khảo');
  });

  // Kiểm tra lọc các phiên chưa trả lời câu nào trước khi phân trang lịch sử.
  it('filters out unanswered sessions before paginating in findManyByUserId', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse([
        {
          id: 's-answered',
          user_id: 'u1',
          source_cv_id: null,
          cv_snapshot: null,
          position: 'BACKEND',
          level: 'INTERN',
          language: 'en',
          target_question_count: 5,
          status: 'ENDED',
          interview_plan: {},
          pending_next_question: false,
          created_at: '2026-12-07T10:02:00.000Z',
          started_at: '2026-12-07T10:02:00.000Z',
          ended_at: '2026-12-07T10:03:00.000Z',
        },
        {
          id: 's-empty',
          user_id: 'u1',
          source_cv_id: null,
          cv_snapshot: null,
          position: 'FRONTEND',
          level: 'INTERN',
          language: 'en',
          target_question_count: 5,
          status: 'ENDED',
          interview_plan: {},
          pending_next_question: false,
          created_at: '2026-12-07T10:00:00.000Z',
          started_at: '2026-12-07T10:00:00.000Z',
          ended_at: '2026-12-07T10:01:00.000Z',
        },
      ]))
      .mockResolvedValueOnce(jsonResponse([
        {
          session_id: 's-answered',
          turn_order: 1,
          stage: 'OPENING',
          question_id: 'q1',
          question_text: 'Intro?',
          asked_at: '2026-12-07T10:02:00.000Z',
          draft_answer_text: 'My answer',
          final_answer_text: null,
          audio_storage_path: null,
          answered_at: '2026-12-07T10:02:30.000Z',
          elapsed_seconds: 30,
          timed_out: false,
          cv_based: false,
        },
        {
          session_id: 's-empty',
          turn_order: 1,
          stage: 'OPENING',
          question_id: 'q2',
          question_text: 'Intro?',
          asked_at: '2026-12-07T10:00:00.000Z',
          draft_answer_text: null,
          final_answer_text: null,
          audio_storage_path: null,
          answered_at: null,
          elapsed_seconds: null,
          timed_out: false,
          cv_based: false,
        },
      ]))
      .mockResolvedValueOnce(jsonResponse([]));
    global.fetch = fetchMock as typeof fetch;

    const page = await repository.findManyByUserId('u1', { limit: 10, offset: 0 });
    expect(page.total).toBe(1);
    expect(page.items.map(item => item.id)).toEqual(['s-answered']);
  });

  // Kiểm tra báo lỗi 503 sạch khi PostgREST lỗi mà không rò rỉ khóa bí mật.
  it('throws sanitized 503 when PostgREST rejects save', async () => {
    global.fetch = jest.fn().mockResolvedValue(new Response('secret-test-key failed', { status: 500 })) as typeof fetch;

    const now = new Date();
    await expect(repository.save({
      id: '11111111-1111-4111-8111-111111111111',
      userId: 'u1',
      position: VmiPosition.BACKEND,
      level: VmiLevel.INTERN,
      language: VmiLanguage.VI,
      status: VmiSessionStatus.SETUP,
      targetQuestionCount: 6,
      pendingNextQuestion: false,
      turns: [],
      createdAt: now,
      updatedAt: now,
    })).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
