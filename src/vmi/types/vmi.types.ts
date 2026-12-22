export enum VmiPosition {
  FRONTEND = 'FRONTEND',
  BACKEND = 'BACKEND',
  FULLSTACK = 'FULLSTACK',
  MOBILE = 'MOBILE',
  AI_DATA = 'AI_DATA',
}

export enum VmiLevel {
  INTERN = 'INTERN',
  FRESHER = 'FRESHER',
}

export enum VmiLanguage {
  VI = 'vi',
  EN = 'en',
}

export enum VmiSessionStatus {
  SETUP = 'SETUP',
  IN_PROGRESS = 'IN_PROGRESS',
  ENDED = 'ENDED',
  EVALUATED = 'EVALUATED',
  REPORT_FAILED = 'REPORT_FAILED',
}

export enum VmiStage {
  OPENING = 'OPENING',
  TECHNICAL = 'TECHNICAL',
  CLOSING = 'CLOSING',
}

export interface CvSummary {
  id: string;
  summary: string;
}

export interface InitInterviewContextInput {
  position: VmiPosition;
  level: VmiLevel;
  language: VmiLanguage;
  cvSnapshot?: CvSummary;
  /** Defaults to six questions when omitted. */
  targetQuestionCount?: number;
}

export interface VmiPlannedQuestion {
  stage: VmiStage;
  questionText: string;
  cvBased: boolean;
  // Câu dẫn ngắn bám ngữ cảnh câu trả lời trước do Gemini sinh (chỉ dùng đọc nối TTS và hiển thị phụ, không sửa questionText).
  leadInText?: string;
  // Dấu nội bộ để hỏi nguyên văn câu đã chọn từ Supabase.
  fromQuestionBank?: true;
  // Giữ nguồn nội bộ để loại câu trùng khi chọn lượt kế tiếp.
  bankQuestion?: VmiBankQuestion;
}

// Định danh câu, nhóm trùng và phiên bản danh mục chỉ lưu trong phiên.
export interface VmiBankQuestion {
  id: string;
  taxonomyVersion: number;
  duplicateGroup?: string;
}

export interface InitInterviewContextOutput {
  context: string;
  questionPlan: VmiPlannedQuestion[];
  openingQuestion: VmiPlannedQuestion;
}

export interface GenerateNextQuestionInput extends InitInterviewContextInput {
  context: string;
  questionPlan: VmiPlannedQuestion[];
  transcript: VmiTurn[];
  nextQuestionIndex: number;
  stage: VmiStage;
  requireCvBased: boolean;
}

export interface EvaluateInterviewInput extends InitInterviewContextInput {
  context: string;
  questionPlan: VmiPlannedQuestion[];
  transcript: VmiTurn[];
}

// Kết quả đánh giá từ AI: 3 điểm thành phần, nhận xét chi tiết và tùy chọn lời khuyên cá nhân hóa.
export type EvaluateInterviewOutput = Pick<VmiReport,
  'technical' | 'problemSolving' | 'communication' | 'strengths' |
  'knowledgeGaps' | 'suggestedAnswers' | 'reviewTopics'> & {
  recommendation?: string;
};

// Một lượt hỏi đáp trong phiên; hỗ trợ đồng thời bản nháp Whisper (draftAnswerText) và bản cuối Qwen (finalAnswerText).
export interface VmiTurn {
  questionId: string;
  questionText: string;
  // Câu dẫn chuyển tiếp ngắn (Giai đoạn 2) đi kèm câu hỏi khi đọc TTS, tách biệt hoàn toàn với questionText chấm điểm.
  leadInText?: string;
  stage: VmiStage;
  askedAt?: Date;
  answerText?: string;
  draftAnswerText?: string;
  finalAnswerText?: string;
  audioStoragePath?: string;
  answeredAt?: Date;
  elapsedSeconds?: number;
  timedOut?: boolean;
  cvBased?: boolean;
  // Không đưa metadata ngân hàng vào kết quả HTTP.
  bankQuestion?: VmiBankQuestion;
}

export interface VmiReport {
  technical: number;
  problemSolving: number;
  communication: number;
  /** Stored without rounding; only API responses round this value. */
  overallScore: number;
  band: 'RED' | 'YELLOW' | 'GREEN';
  strengths: string[];
  knowledgeGaps: string[];
  suggestedAnswers: string[];
  reviewTopics: string[];
  recommendation: string;
  disclaimer: string;
  createdAt: Date;
}

export interface VmiSession {
  id: string;
  userId: string;
  position: VmiPosition;
  level: VmiLevel;
  language: VmiLanguage;
  status: VmiSessionStatus;
  targetQuestionCount: number;
  context?: string;
  questionPlan?: VmiPlannedQuestion[];
  pendingNextQuestion: boolean;
  lastAiError?: string;
  cvId?: string;
  cvSnapshot?: CvSummary;
  turns: VmiTurn[];
  report?: VmiReport;
  createdAt: Date;
  updatedAt: Date;
  startedAt?: Date;
  endedAt?: Date;
}
