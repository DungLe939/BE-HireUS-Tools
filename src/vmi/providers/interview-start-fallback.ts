import { VmiLanguage, VmiLevel, VmiPosition, VmiStage } from '../types/vmi.types';
import type { InitInterviewContextInput, InitInterviewContextOutput } from '../types/vmi.types';
import { normalizedQuestion } from './supabase-question-bank';

// Chủ đề theo vị trí dùng khi ngân hàng chưa có lô câu hỏi gắn tag đã duyệt.
const role = {
  [VmiPosition.FRONTEND]: {
    terms: /\b(?:html|css|javascript|typescript|browser|react|vue|dom)\b|trình duyệt/i,
    vi: 'hiển thị và cập nhật dữ liệu trên giao diện', en: 'rendering and updating data in the UI',
  },
  [VmiPosition.BACKEND]: {
    terms: /\b(?:sql|postgresql|database|api|rest|redis|transaction|java|node\.js)\b|cơ sở dữ liệu|giao dịch/i,
    vi: 'xử lý yêu cầu API và lưu dữ liệu', en: 'handling API requests and storing data',
  },
  [VmiPosition.FULLSTACK]: {
    terms: /\b(?:api|rest|graphql|http|frontend|backend|database|react)\b|giao diện|cơ sở dữ liệu/i,
    vi: 'kết nối giao diện, API và dữ liệu', en: 'connecting the UI, API and data layer',
  },
  [VmiPosition.MOBILE]: {
    terms: /\b(?:android|ios|swift|kotlin|flutter|mobile|react native)\b|di động/i,
    vi: 'tải dữ liệu và xử lý trạng thái trong ứng dụng di động', en: 'loading data and handling state in a mobile app',
  },
  [VmiPosition.AI_DATA]: {
    terms: /\b(?:python|pandas|sql|machine learning|data|model|dataset|training|embedding)\b|dữ liệu|mô hình/i,
    vi: 'kiểm tra và xử lý dữ liệu đầu vào', en: 'validating and processing input data',
  },
};

// Tạo khung song ngữ đủ ba giai đoạn cho phiên không CV nếu dịch vụ AI tạm lỗi.
export function makeStartFallback(
  input: InitInterviewContextInput, count: number, bank: string[],
): InitInterviewContextOutput {
  const topic = role[input.position];
  const vi = input.language === VmiLanguage.VI;
  const intern = input.level === VmiLevel.INTERN;
  const fixed = vi ? [
    intern ? `Bạn sẽ giải thích việc ${topic.vi} bằng ví dụ đơn giản nào?`
      : `Khi thiết kế phần ${topic.vi}, bạn cân nhắc đánh đổi nào trước tiên?`,
    'Nếu tính năng này cho kết quả sai, bạn kiểm tra theo thứ tự nào?',
    'Bạn sẽ viết kiểm thử nào cho trường hợp thường gặp và một trường hợp biên?',
    'Bạn xử lý thế nào nếu hệ thống nhận đầu vào thiếu hoặc sai định dạng?',
    'Bạn đo và kiểm tra hiệu năng bằng cách nào trước và sau khi thay đổi?',
    'Bạn sẽ mô tả rủi ro và phương án quay lại nếu thay đổi gặp sự cố như thế nào?',
  ] : [
    intern ? `What simple example would you use to explain ${topic.en}?`
      : `What trade-off would you consider first when designing for ${topic.en}?`,
    'If this feature produced incorrect results, what would you check and in what order?',
    'What tests would you write for a typical case and one edge case?',
    'How would you handle missing or invalid input?',
    'How would you measure performance before and after a change?',
    'How would you explain the risks of a change and plan a rollback if it failed?',
  ];
  const openingQuestion = {
    stage: VmiStage.OPENING, cvBased: false,
    questionText: vi ? 'Bạn có thể giới thiệu ngắn về bản thân và mục tiêu luyện tập hôm nay không?'
      : 'Could you briefly introduce yourself and share what you want to practice today?',
  };
  const closing = {
    stage: VmiStage.CLOSING, cvBased: false,
    questionText: vi ? 'Bạn có muốn hỏi thêm về vị trí hoặc chia sẻ điều gì trước khi kết thúc không?'
      : 'Is there anything you would like to ask about the role or add before we finish?',
  };

  // Giữ nguyên văn tối đa hai câu phù hợp từ Supabase. Câu chuẩn bị sẵn bù khi nguồn ít.
  const seen = new Set([openingQuestion.questionText, closing.questionText].map(normalizedQuestion));
  const technical = [];
  for (const [questions, fromQuestionBank] of [[bank, true], [fixed, false]] as const) {
    for (const questionText of questions) {
      if (technical.length === count - 2 || (fromQuestionBank && technical.length === 2)) break;
      const text = normalizedQuestion(questionText);
      if (seen.has(text) || (fromQuestionBank && (!topic.terms.test(questionText) || !questionText.endsWith('?')))) continue;
      seen.add(text);
      technical.push({ stage: VmiStage.TECHNICAL, cvBased: false, questionText,
        ...(fromQuestionBank ? { fromQuestionBank: true as const } : {}) });
    }
  }
  return {
    context: vi ? `Phỏng vấn dự phòng cho ${input.position}, cấp ${input.level}.`
      : `Fallback interview for ${input.position} at ${input.level} level.`,
    questionPlan: [openingQuestion, ...technical, closing],
    openingQuestion,
  };
}
