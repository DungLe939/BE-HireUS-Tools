import { ServiceUnavailableException } from '@nestjs/common';
import taxonomy from '../data/question-taxonomy.json';
import { VmiLanguage, VmiStage } from '../types/vmi.types';
import type { GenerateNextQuestionInput, VmiBankQuestion } from '../types/vmi.types';

// Chỉ Nest dùng khóa Supabase và tải câu hỏi qua HTTPS, không theo chuyển hướng.
function questionBankConnection() {
  const projectUrl = process.env.SUPABASE_URL?.trim();
  const secretKey = process.env.SUPABASE_SECRET_KEY?.trim();
  if (!projectUrl && !secretKey) return undefined;
  if (!projectUrl || !secretKey) throw new Error();
  const url = new URL('/rest/v1/interview_questions', projectUrl);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
  return { url, secretKey };
}

// Đọc tập ứng viên giới hạn cho kế hoạch ban đầu trước khi có bộ tag đã duyệt.
export async function loadBankQuestions(language: VmiLanguage): Promise<string[]> {
  try {
    const connection = questionBankConnection();
    if (!connection) return [];
    const { url, secretKey } = connection;
    const column = language === VmiLanguage.VI ? 'content_vie' : 'content_eng';
    url.searchParams.set('select', column);
    url.searchParams.set(column, 'not.is.null');
    // Không gửi câu bị giữ lại vào Gemini khi tạo kế hoạch ban đầu.
    url.searchParams.set('or', '(question_tag->>eligibleForInterview.is.null,question_tag->>eligibleForInterview.eq.true)');
    url.searchParams.set('order', 'id.asc');
    url.searchParams.set('limit', '48');

    // Giữ khóa phía server và chặn chuyển hướng sang host khác.
    const response = await fetch(url, {
      headers: { apikey: secretKey },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error();
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) throw new Error();
    const questions = new Set<string>();
    for (const row of rows as Array<Record<string, unknown> | null>) {
      const value = row?.[column];
      if (typeof value !== 'string') continue;
      const text = value.trim();
      if (text && text.length <= 400) questions.add(text);
    }
    if (!questions.size) throw new Error();
    return [...questions];
  } catch {
    // Không đưa URL, khóa hay nội dung lỗi Supabase ra phía trình duyệt.
    throw new ServiceUnavailableException({
      code: 'VMI_QUESTION_BANK_UNAVAILABLE',
      message: 'Unable to load interview questions for this language.',
    });
  }
}

type QuestionScope = Pick<GenerateNextQuestionInput, 'position' | 'level' | 'language'>;

// Kết quả đã qua kiểm tra ngôn ngữ, vị trí, cấp độ và phiên bản tag.
export interface TaggedQuestion {
  text: string;
  topics: string[];
  exactLevel: boolean;
  reference: VmiBankQuestion;
}

// Dùng cùng danh mục cho bước gắn tag theo lô và bước phân tích câu trả lời.
export function allowedQuestionTopics(position: QuestionScope['position']): Record<string, string> {
  return Object.fromEntries(Object.entries(taxonomy.topics)
    .filter(([, topic]) => topic.positions.includes(position))
    .map(([id, topic]) => [id, topic.label]));
}

// So trùng cả khi dữ liệu cũ chưa lưu ID nguồn hoặc có khác dấu câu.
export function normalizedQuestion(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

// Ưu tiên tag có thứ hạng cao, sau đó dùng cấp độ cụ thể và giữ thứ tự ID từ truy vấn.
export function selectTaggedQuestion(candidates: TaggedQuestion[], tags: string[]): TaggedQuestion {
  const score = (question: TaggedQuestion) => 2 * tags.reduce((total, tag, index) =>
    total + (question.topics.includes(tag) ? 2 ** (tags.length - index - 1) : 0), 0) + Number(question.exactLevel);
  return candidates.reduce((best, candidate) => score(candidate) > score(best) ? candidate : best);
}

// Lọc câu đã hỏi riêng cho từng phiên, kể cả khi các phiên dùng chung một tập ứng viên đã tải.
export function unusedTaggedQuestions(
  questions: TaggedQuestion[], transcript: GenerateNextQuestionInput['transcript'],
): TaggedQuestion[] {
  const texts = new Set(transcript.map((turn) => normalizedQuestion(turn.questionText)));
  const ids = new Set(transcript.map((turn) => turn.bankQuestion?.id));
  const groups = new Set(transcript.map((turn) => turn.bankQuestion?.duplicateGroup).filter(Boolean));
  return questions.filter(({ text, reference }) => !texts.has(normalizedQuestion(text)) &&
    !ids.has(reference.id) && (!reference.duplicateGroup || !groups.has(reference.duplicateGroup)));
}

// Dùng PostgREST lọc trước và xác thực metadata trước khi đưa câu vào bộ nhớ của backend.
export async function loadTaggedQuestions(input: QuestionScope): Promise<TaggedQuestion[]> {
  try {
    const connection = questionBankConnection();
    if (!connection) return [];
    const { url, secretKey } = connection;
    url.searchParams.set('select', 'id,content_vie,content_eng,question_tag');
    url.searchParams.set('question_tag', `cs.${JSON.stringify({
      version: taxonomy.version, kind: VmiStage.TECHNICAL, positions: [input.position],
    })}`);
    url.searchParams.set('question_tag->>level', `in.(${input.level},ANY)`);
    url.searchParams.set('order', 'id.asc');
    url.searchParams.set('limit', '500');
    // Câu cũ có thể chưa có cờ; vẫn đọc chúng, nhưng loại bản bị giữ khỏi tập câu đang hoạt động.
    url.searchParams.set('or', '(question_tag->>eligibleForInterview.is.null,question_tag->>eligibleForInterview.eq.true)');
    const response = await fetch(url, {
      headers: { apikey: secretKey }, redirect: 'error', signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) return [];
    const rows: unknown = await response.json();
    if (!Array.isArray(rows)) return [];

    const topics = allowedQuestionTopics(input.position);
    const questions: TaggedQuestion[] = [];
    for (const row of rows) {
      const tag = row?.question_tag;
      const id = row?.id;
      if (typeof id !== 'string' || !id ||
          tag?.version !== taxonomy.version || tag.kind !== VmiStage.TECHNICAL || tag.eligibleForInterview === false ||
          !Array.isArray(tag.positions) || !tag.positions.includes(input.position) ||
          (tag.level !== input.level && tag.level !== 'ANY') ||
          !Array.isArray(tag.topics) || tag.topics.length < 1 || tag.topics.length > 3 ||
          new Set(tag.topics).size !== tag.topics.length ||
          !tag.topics.every((topic: unknown) => typeof topic === 'string' && Object.hasOwn(taxonomy.topics, topic))) continue;
      if (typeof row.content_vie !== 'string' || !row.content_vie.trim() ||
          typeof row.content_eng !== 'string' || !row.content_eng.trim()) continue;

      const text = (input.language === VmiLanguage.VI ? row.content_vie : row.content_eng).trim();
      // Một câu liên ngành có thể dùng nhiều tag. Chỉ gửi cho Gemini các tag hợp vị trí hiện tại.
      const applicableTopics = tag.topics.filter((topic: string) => Object.hasOwn(topics, topic));
      const duplicateGroup = typeof tag.duplicateGroup === 'string' ? tag.duplicateGroup.trim() : '';
      if (!applicableTopics.length || text.length > 2400) continue;
      questions.push({
        text, topics: applicableTopics, exactLevel: tag.level === input.level,
        reference: { id, taxonomyVersion: taxonomy.version, ...(duplicateGroup ? { duplicateGroup } : {}) },
      });
    }
    return questions;
  } catch {
    // Tiếp tục bằng luồng Gemini hiện có nếu REST bị lỗi hoặc phiên chưa có dữ liệu tag.
    return [];
  }
}
