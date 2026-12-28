import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type {
  VmiSessionPage,
  VmiSessionPagination,
  VmiSessionRepository,
} from '../interfaces/vmi-session-repository.interface';
import {
  VmiLanguage,
  VmiLevel,
  VmiPosition,
  VmiSessionStatus,
  VmiStage,
} from '../types/vmi.types';
import type {
  CvSummary,
  VmiPlannedQuestion,
  VmiReport,
  VmiSession,
  VmiTurn,
} from '../types/vmi.types';
import { supabaseRestRequest } from '../utils/supabase-client.util';

// Gói metadata nội bộ của kế hoạch phiên vào cột jsonb interview_plan của bảng interview_sessions.
interface StoredInterviewPlan {
  context?: string;
  questionPlan?: VmiPlannedQuestion[];
  lastAiError?: string;
  updatedAt?: string;
}

// Cấu trúc dòng đọc từ bảng interview_sessions.
interface SessionRow {
  id: string;
  user_id: string;
  source_cv_id: string | null;
  cv_snapshot: CvSummary | null;
  position: VmiPosition;
  level: VmiLevel;
  language: VmiLanguage;
  target_question_count: number;
  status: VmiSessionStatus;
  interview_plan: StoredInterviewPlan | null;
  pending_next_question: boolean;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
}

// Cấu trúc dòng đọc từ bảng interview_turns.
interface TurnRow {
  session_id: string;
  turn_order: number;
  stage: VmiStage;
  question_id: string;
  question_text: string;
  asked_at: string | null;
  draft_answer_text: string | null;
  final_answer_text: string | null;
  audio_storage_path: string | null;
  answered_at: string | null;
  elapsed_seconds: number | null;
  timed_out: boolean;
  cv_based: boolean;
}

// Cấu trúc dòng đọc từ bảng interview_reports (12 cột, không lưu disclaimer tĩnh trong DB).
interface ReportRow {
  session_id: string;
  technical_score: number | string;
  problem_solving_score: number | string;
  communication_score: number | string;
  overall_score: number | string;
  band: VmiReport['band'];
  strengths: string[];
  knowledge_gaps: string[];
  suggested_answers: string[];
  review_topics: string[];
  recommendation: string;
  created_at: string;
}

// Khôi phục thông báo miễn trừ trách nhiệm theo ngôn ngữ phiên (không lưu dư thừa trong DB).
function disclaimerForLanguage(language: VmiLanguage): string {
  return language === VmiLanguage.VI
    ? 'Kết quả chỉ mang tính chất tham khảo rèn luyện, không khẳng định xác suất trúng tuyển thực tế.'
    : 'This result is for training guidance only and does not predict hiring probability or guarantee recruitment outcomes.';
}

// Kiểm tra phản hồi JSON từ PostgREST là mảng hợp lệ.
async function readJsonArray<T>(response: Response): Promise<T[]> {
  if (!response.ok) {
    throw new ServiceUnavailableException({
      code: 'VMI_STORAGE_UNAVAILABLE',
      message: 'Interview storage request failed.',
    });
  }
  const data: unknown = await response.json();
  if (!Array.isArray(data)) {
    throw new ServiceUnavailableException({
      code: 'VMI_STORAGE_UNAVAILABLE',
      message: 'Interview storage returned invalid data.',
    });
  }
  return data as T[];
}

// Kho lưu trữ phiên phỏng vấn VMI trên Supabase (PostgreSQL 3NF: interview_sessions, interview_turns, interview_reports).
@Injectable()
export class SupabaseVmiSessionRepository implements VmiSessionRepository {
  // Lưu hoặc cập nhật phiên, toàn bộ lượt hỏi đáp và báo cáo (nếu đã đánh giá) vào 3 bảng PA03.
  async save(session: VmiSession): Promise<void> {
    const planPayload: StoredInterviewPlan = {
      ...(session.context !== undefined ? { context: session.context } : {}),
      ...(session.questionPlan !== undefined ? { questionPlan: session.questionPlan } : {}),
      ...(session.lastAiError !== undefined ? { lastAiError: session.lastAiError } : {}),
      updatedAt: session.updatedAt.toISOString(),
    };

    const sessionRow = {
      id: session.id,
      user_id: session.userId,
      source_cv_id: session.cvId ?? null,
      cv_snapshot: session.cvSnapshot ?? null,
      position: session.position,
      level: session.level,
      language: session.language,
      target_question_count: session.targetQuestionCount,
      status: session.status,
      interview_plan: planPayload,
      pending_next_question: session.pendingNextQuestion,
      created_at: session.createdAt.toISOString(),
      started_at: session.startedAt ? session.startedAt.toISOString() : null,
      ended_at: session.endedAt ? session.endedAt.toISOString() : null,
    };

    const sessionResponse = await supabaseRestRequest('interview_sessions', {
      method: 'POST',
      query: { on_conflict: 'id' },
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: sessionRow,
    });
    if (!sessionResponse.ok) {
      throw new ServiceUnavailableException({
        code: 'VMI_STORAGE_UNAVAILABLE',
        message: 'Unable to save interview session.',
      });
    }

    if (session.turns.length > 0) {
      const turnRows = session.turns.map((turn, index) => ({
        session_id: session.id,
        turn_order: index + 1,
        stage: turn.stage,
        question_id: turn.questionId,
        question_text: turn.questionText,
        asked_at: turn.askedAt ? turn.askedAt.toISOString() : null,
        // Lưu bản nháp theo lượt vào draft_answer_text và bản cuối (nếu có) vào final_answer_text.
        draft_answer_text: turn.draftAnswerText ?? turn.answerText ?? null,
        final_answer_text: turn.finalAnswerText ?? null,
        audio_storage_path: turn.audioStoragePath ?? null,
        answered_at: turn.answeredAt ? turn.answeredAt.toISOString() : null,
        elapsed_seconds: turn.elapsedSeconds !== undefined ? Math.round(turn.elapsedSeconds) : null,
        timed_out: turn.timedOut ?? false,
        cv_based: turn.cvBased ?? false,
      }));

      const turnsResponse = await supabaseRestRequest('interview_turns', {
        method: 'POST',
        query: { on_conflict: 'session_id,turn_order' },
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: turnRows,
      });
      if (!turnsResponse.ok) {
        throw new ServiceUnavailableException({
          code: 'VMI_STORAGE_UNAVAILABLE',
          message: 'Unable to save interview turns.',
        });
      }
    }

    if (session.report) {
      const reportRow = {
        session_id: session.id,
        technical_score: session.report.technical,
        problem_solving_score: session.report.problemSolving,
        communication_score: session.report.communication,
        overall_score: Number(session.report.overallScore.toFixed(2)),
        band: session.report.band,
        strengths: session.report.strengths,
        knowledge_gaps: session.report.knowledgeGaps,
        suggested_answers: session.report.suggestedAnswers,
        review_topics: session.report.reviewTopics,
        recommendation: session.report.recommendation,
        created_at: session.report.createdAt.toISOString(),
      };

      const reportResponse = await supabaseRestRequest('interview_reports', {
        method: 'POST',
        query: { on_conflict: 'session_id' },
        prefer: 'resolution=merge-duplicates,return=minimal',
        body: reportRow,
      });
      if (!reportResponse.ok) {
        throw new ServiceUnavailableException({
          code: 'VMI_STORAGE_UNAVAILABLE',
          message: 'Unable to save interview report.',
        });
      }
    }
  }

  // Đọc chi tiết một phiên kèm toàn bộ lượt hỏi đáp theo thứ tự và báo cáo đánh giá (nếu có).
  async findById(id: string, userId: string): Promise<VmiSession | null> {
    // Không đọc dữ liệu khi thiếu danh tính.
    if (!userId) return null;
    const sessionRows = await readJsonArray<SessionRow>(
      await supabaseRestRequest('interview_sessions', {
        query: { id: `eq.${id}`, user_id: `eq.${userId}`, limit: '1' },
      }),
    );
    const row = sessionRows[0];
    if (!row || row.user_id !== userId) return null;

    const [turnRows, reportRows] = await Promise.all([
      readJsonArray<TurnRow>(
        await supabaseRestRequest('interview_turns', {
          query: { session_id: `eq.${id}`, order: 'turn_order.asc' },
        }),
      ),
      readJsonArray<ReportRow>(
        await supabaseRestRequest('interview_reports', {
          query: { session_id: `eq.${id}`, limit: '1' },
        }),
      ),
    ]);

    return this.toDomain(row, turnRows, reportRows[0]);
  }

  // Lấy danh sách lịch sử phiên đã có ít nhất một câu trả lời (khác SETUP), sắp xếp mới nhất trước.
  async findManyByUserId(userId: string, pagination: VmiSessionPagination): Promise<VmiSessionPage> {
    const sessionRows = await readJsonArray<SessionRow>(
      await supabaseRestRequest('interview_sessions', {
        query: {
          user_id: `eq.${userId}`,
          status: `neq.${VmiSessionStatus.SETUP}`,
          order: 'created_at.desc,id.asc',
        },
      }),
    );
    if (sessionRows.length === 0) {
      return { items: [], total: 0 };
    }

    const idList = `(${sessionRows.map(item => item.id).join(',')})`;
    const [turnRows, reportRows] = await Promise.all([
      readJsonArray<TurnRow>(
        await supabaseRestRequest('interview_turns', {
          query: { session_id: `in.${idList}`, order: 'turn_order.asc' },
        }),
      ),
      readJsonArray<ReportRow>(
        await supabaseRestRequest('interview_reports', {
          query: { session_id: `in.${idList}` },
        }),
      ),
    ]);

    const turnsBySession = new Map<string, TurnRow[]>();
    for (const turn of turnRows) {
      const list = turnsBySession.get(turn.session_id) ?? [];
      list.push(turn);
      turnsBySession.set(turn.session_id, list);
    }

    const reportBySession = new Map<string, ReportRow>();
    for (const report of reportRows) {
      reportBySession.set(report.session_id, report);
    }

    // Lọc các phiên có ít nhất một câu trả lời trước khi phân trang, khớp hành vi InMemoryVmiSessionRepository.
    const eligible = sessionRows
      .map(row => this.toDomain(row, turnsBySession.get(row.id) ?? [], reportBySession.get(row.id)))
      .filter(session => session.turns.some(turn => !!turn.answerText?.trim()));

    return {
      items: eligible.slice(pagination.offset, pagination.offset + pagination.limit),
      total: eligible.length,
    };
  }

  // Ánh xạ dữ liệu 3 bảng quan hệ về thực thể miền VmiSession.
  private toDomain(row: SessionRow, turnRows: TurnRow[], reportRow?: ReportRow): VmiSession {
    const plan = row.interview_plan ?? {};
    const turns: VmiTurn[] = turnRows.map(turn => {
      const effectiveAnswer = turn.final_answer_text ?? turn.draft_answer_text ?? undefined;
      return {
        questionId: turn.question_id,
        questionText: turn.question_text,
        stage: turn.stage,
        ...(turn.asked_at ? { askedAt: new Date(turn.asked_at) } : {}),
        ...(effectiveAnswer !== undefined ? { answerText: effectiveAnswer } : {}),
        ...(turn.draft_answer_text !== null ? { draftAnswerText: turn.draft_answer_text } : {}),
        ...(turn.final_answer_text !== null ? { finalAnswerText: turn.final_answer_text } : {}),
        ...(turn.audio_storage_path !== null ? { audioStoragePath: turn.audio_storage_path } : {}),
        ...(turn.answered_at ? { answeredAt: new Date(turn.answered_at) } : {}),
        ...(turn.elapsed_seconds !== null ? { elapsedSeconds: turn.elapsed_seconds } : {}),
        timedOut: turn.timed_out,
        cvBased: turn.cv_based,
      };
    });

    const report: VmiReport | undefined = reportRow
      ? {
          technical: Number(reportRow.technical_score),
          problemSolving: Number(reportRow.problem_solving_score),
          communication: Number(reportRow.communication_score),
          overallScore: Number(reportRow.overall_score),
          band: reportRow.band,
          strengths: reportRow.strengths,
          knowledgeGaps: reportRow.knowledge_gaps,
          suggestedAnswers: reportRow.suggested_answers,
          reviewTopics: reportRow.review_topics,
          recommendation: reportRow.recommendation,
          disclaimer: disclaimerForLanguage(row.language),
          createdAt: new Date(reportRow.created_at),
        }
      : undefined;

    return {
      id: row.id,
      userId: row.user_id,
      position: row.position,
      level: row.level,
      language: row.language,
      status: row.status,
      targetQuestionCount: row.target_question_count,
      ...(plan.context !== undefined ? { context: plan.context } : {}),
      ...(plan.questionPlan !== undefined ? { questionPlan: plan.questionPlan } : {}),
      pendingNextQuestion: row.pending_next_question,
      ...(plan.lastAiError !== undefined ? { lastAiError: plan.lastAiError } : {}),
      ...(row.source_cv_id ? { cvId: row.source_cv_id } : {}),
      ...(row.cv_snapshot ? { cvSnapshot: row.cv_snapshot } : {}),
      turns,
      ...(report ? { report } : {}),
      createdAt: new Date(row.created_at),
      updatedAt: plan.updatedAt ? new Date(plan.updatedAt) : new Date(row.created_at),
      ...(row.started_at ? { startedAt: new Date(row.started_at) } : {}),
      ...(row.ended_at ? { endedAt: new Date(row.ended_at) } : {}),
    };
  }
}
