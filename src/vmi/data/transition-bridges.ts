import { VmiLanguage } from '../types/vmi.types';

// 8 nhóm tình huống chuyển tiếp bao phủ trọn vòng đời buổi phỏng vấn: mở đầu, chuyển chặng, độ dài câu trả lời và kết thúc.
export type VmiBridgeGroup =
  | 'SESSION_WELCOME'
  | 'OPENING_TO_TECH'
  | 'TECH_NEXT'
  | 'LONG_ANSWER_ACK'
  | 'SHORT_ANSWER_ACK'
  | 'TO_CLOSING'
  | 'FINAL_WRAPUP'
  | 'EARLY_FINISH_WRAPUP';

export interface VmiTransitionBridge {
  id: string;
  group: VmiBridgeGroup;
  text: string;
}

// Danh mục 80 câu đệm chuyển tiếp (40 VI + 40 EN) được tổng hợp sẵn bằng VieNeu TTS và lưu lên DB/Storage để phát tức thì không cần gọi lại TTS.
export const VMI_TRANSITION_BRIDGES: Record<VmiLanguage, readonly VmiTransitionBridge[]> = {
  [VmiLanguage.VI]: [
    // --- 1. Mở đầu buổi phỏng vấn (5 câu) ---
    {
      id: 'welcome_1',
      group: 'SESSION_WELCOME',
      text: 'Chào bạn, rất vui được đồng hành cùng bạn trong buổi phỏng vấn thử hôm nay. Mình bắt đầu ngay nhé.',
    },
    {
      id: 'welcome_2',
      group: 'SESSION_WELCOME',
      text: 'Xin chào bạn, cảm ơn bạn đã tham gia buổi phỏng vấn thử. Hãy cứ giữ tâm lý thoải mái, mình bắt đầu câu đầu tiên nha.',
    },
    {
      id: 'welcome_3',
      group: 'SESSION_WELCOME',
      text: 'Chào bạn, chào mừng bạn đến với buổi phỏng vấn kỹ thuật cùng HireUS. Mình sẽ đi lần lượt từng câu hỏi nhé.',
    },
    {
      id: 'welcome_4',
      group: 'SESSION_WELCOME',
      text: 'Rất vui được gặp bạn hôm nay. Bạn cứ trả lời tự nhiên như đang trao đổi thực tế, giờ mình vào câu mở đầu nhé.',
    },
    {
      id: 'welcome_5',
      group: 'SESSION_WELCOME',
      text: 'Xin chào bạn, mọi thiết bị đã sẵn sàng rồi. Mình cùng bắt đầu buổi phỏng vấn thử ngay bây giờ nha.',
    },

    // --- 2. Chuyển từ giới thiệu sang phần chuyên môn (5 câu) ---
    {
      id: 'opening_1',
      group: 'OPENING_TO_TECH',
      text: 'Cảm ơn phần giới thiệu của bạn. Bây giờ mình sẽ đi vào phần trao đổi chuyên môn nhé.',
    },
    {
      id: 'opening_2',
      group: 'OPENING_TO_TECH',
      text: 'Rất vui được lắng nghe chia sẻ vừa rồi. Tiếp theo mình cùng đi sâu hơn vào kỹ thuật nha.',
    },
    {
      id: 'opening_3',
      group: 'OPENING_TO_TECH',
      text: 'Cảm ơn bạn đã chia sẻ khá rõ về nền tảng của mình. Mình chuyển sang các câu hỏi chuyên môn nhé.',
    },
    {
      id: 'opening_4',
      group: 'OPENING_TO_TECH',
      text: 'Phần giới thiệu vừa rồi rất mạch lạc. Giờ mình cùng trao đổi sâu hơn về kỹ thuật nha.',
    },
    {
      id: 'opening_5',
      group: 'OPENING_TO_TECH',
      text: 'Mình đã nắm được định hướng của bạn rồi. Tiếp theo mình sẽ bắt đầu phần hỏi đáp kỹ thuật nhé.',
    },

    // --- 3. Chuyển tiếp giữa các câu hỏi chuyên môn (10 câu) ---
    {
      id: 'tech_1',
      group: 'TECH_NEXT',
      text: 'Cảm ơn bạn, mình đã ghi nhận ý vừa rồi. Mình chuyển sang câu tiếp theo nhé.',
    },
    {
      id: 'tech_2',
      group: 'TECH_NEXT',
      text: 'Khá rõ ràng rồi bạn. Để mình mở rộng thêm một tình huống khác nha.',
    },
    {
      id: 'tech_3',
      group: 'TECH_NEXT',
      text: 'Cảm ơn phần phân tích của bạn, chúng ta đi tiếp sang câu kế tiếp nhé.',
    },
    {
      id: 'tech_4',
      group: 'TECH_NEXT',
      text: 'Mình hiểu hướng tiếp cận của bạn rồi. Tiếp theo mình muốn hỏi thêm một ý khác nhé.',
    },
    {
      id: 'tech_5',
      group: 'TECH_NEXT',
      text: 'Một góc nhìn khá thú vị đấy. Để mình chuẩn bị câu hỏi kế tiếp cho bạn nha.',
    },
    {
      id: 'tech_6',
      group: 'TECH_NEXT',
      text: 'Rất tốt, cảm ơn chia sẻ của bạn. Mình cùng chuyển qua chủ đề tiếp theo nhé.',
    },
    {
      id: 'tech_7',
      group: 'TECH_NEXT',
      text: 'Mình ghi nhận cách bạn xử lý vấn đề vừa rồi. Giờ mình sang một khía cạnh khác nha.',
    },
    {
      id: 'tech_8',
      group: 'TECH_NEXT',
      text: 'Cảm ơn bạn đã giải thích cụ thể. Mình tiếp tục với câu hỏi tiếp theo nhé.',
    },
    {
      id: 'tech_9',
      group: 'TECH_NEXT',
      text: 'Ý vừa rồi khá thực tế đấy. Bây giờ mình cùng trao đổi thêm một bài toán khác nha.',
    },
    {
      id: 'tech_10',
      group: 'TECH_NEXT',
      text: 'Được rồi, cảm ơn câu trả lời của bạn. Mình đi tiếp sang phần kế tiếp nhé.',
    },

    // --- 4. Ghi nhận câu trả lời dài/chi tiết (4 câu) ---
    {
      id: 'long_1',
      group: 'LONG_ANSWER_ACK',
      text: 'Cảm ơn bạn đã phân tích rất chi tiết và đầy đủ. Để đảm bảo thời lượng, mình chuyển sang câu tiếp theo nhé.',
    },
    {
      id: 'long_2',
      group: 'LONG_ANSWER_ACK',
      text: 'Bạn trình bày rất kỹ lưỡng đấy. Mình đã nắm được các ý chính rồi, giờ mình qua câu kế tiếp nha.',
    },
    {
      id: 'long_3',
      group: 'LONG_ANSWER_ACK',
      text: 'Cảm ơn chia sẻ sâu sắc vừa rồi. Mình sẽ ghi nhận phần này và đi tiếp sang chủ đề tiếp theo nhé.',
    },
    {
      id: 'long_4',
      group: 'LONG_ANSWER_ACK',
      text: 'Phần giải thích của bạn có nhiều chi tiết thực tế rất hay. Mình chuyển tiếp sang câu hỏi kế tiếp nha.',
    },

    // --- 5. Ghi nhận câu trả lời ngắn gọn (4 câu) ---
    {
      id: 'short_1',
      group: 'SHORT_ANSWER_ACK',
      text: 'Cảm ơn bạn đã trả lời rất ngắn gọn. Mình tiếp tục sang câu hỏi kế tiếp nhé.',
    },
    {
      id: 'short_2',
      group: 'SHORT_ANSWER_ACK',
      text: 'Mình đã nắm được ý chính của bạn rồi. Chúng ta đi tiếp sang câu tiếp theo nha.',
    },
    {
      id: 'short_3',
      group: 'SHORT_ANSWER_ACK',
      text: 'Cảm ơn chia sẻ súc tích vừa rồi. Để mình chuyển sang một câu hỏi khác cho bạn nhé.',
    },
    {
      id: 'short_4',
      group: 'SHORT_ANSWER_ACK',
      text: 'Được rồi bạn, mình đã ghi nhận câu trả lời. Giờ mình cùng qua câu tiếp theo nha.',
    },

    // --- 6. Chuyển sang câu hỏi kết thúc (4 câu) ---
    {
      id: 'closing_1',
      group: 'TO_CLOSING',
      text: 'Cảm ơn bạn đã trả lời rất tập trung các câu chuyên môn vừa rồi. Chúng ta đến với câu hỏi cuối cùng nhé.',
    },
    {
      id: 'closing_2',
      group: 'TO_CLOSING',
      text: 'Phần trao đổi kỹ thuật vừa rồi khá đầy đủ rồi. Bây giờ mình sang câu hỏi kết thúc nhé.',
    },
    {
      id: 'closing_3',
      group: 'TO_CLOSING',
      text: 'Bạn đã đi qua trọn vẹn phần câu hỏi chuyên môn rồi. Mình còn một câu cuối cùng để khép lại buổi hôm nay nha.',
    },
    {
      id: 'closing_4',
      group: 'TO_CLOSING',
      text: 'Cảm ơn sự nỗ lực của bạn trong các câu kỹ thuật vừa rồi. Giờ mình cùng đến với câu hỏi tổng kết nhé.',
    },

    // --- 7. Kết thúc buổi phỏng vấn trọn vẹn (4 câu) ---
    {
      id: 'wrapup_1',
      group: 'FINAL_WRAPUP',
      text: 'Cảm ơn bạn đã hoàn thành buổi phỏng vấn hôm nay. Hệ thống đang tổng hợp lại bài nói và chấm điểm chi tiết cho bạn nhé.',
    },
    {
      id: 'wrapup_2',
      group: 'FINAL_WRAPUP',
      text: 'Buổi phỏng vấn thử đã kết thúc tốt đẹp. Chờ một chút để hệ thống chuẩn hóa bản chép và tạo báo cáo cho bạn nha.',
    },
    {
      id: 'wrapup_3',
      group: 'FINAL_WRAPUP',
      text: 'Chúc mừng bạn đã hoàn thành trọn vẹn tất cả câu hỏi. Mình đang chuẩn bị bảng nhận xét chi tiết ngay đây nhé.',
    },
    {
      id: 'wrapup_4',
      group: 'FINAL_WRAPUP',
      text: 'Cảm ơn bạn đã đồng hành rất nghiêm túc suốt buổi phỏng vấn. Hệ thống sẽ sớm trả kết quả đánh giá cho bạn nha.',
    },

    // --- 8. Kết thúc sớm theo yêu cầu ứng viên (4 câu) ---
    {
      id: 'early_1',
      group: 'EARLY_FINISH_WRAPUP',
      text: 'Mình đã ghi nhận yêu cầu kết thúc sớm buổi phỏng vấn. Hệ thống sẽ tổng hợp các câu bạn đã trả lời để đánh giá nhé.',
    },
    {
      id: 'early_2',
      group: 'EARLY_FINISH_WRAPUP',
      text: 'Cảm ơn bạn đã tham gia buổi luyện tập hôm nay. Mình sẽ giữ nguyên các lượt trả lời vừa rồi để tạo báo cáo nha.',
    },
    {
      id: 'early_3',
      group: 'EARLY_FINISH_WRAPUP',
      text: 'Buổi phỏng vấn đã được dừng theo yêu cầu của bạn. Chờ một chút để hệ thống chuyển sang trang đánh giá nhé.',
    },
    {
      id: 'early_4',
      group: 'EARLY_FINISH_WRAPUP',
      text: 'Cảm ơn chia sẻ của bạn trong thời gian vừa qua. Mình đang chuyển sang phần tổng kết các câu bạn đã hoàn thành nha.',
    },
  ],

  [VmiLanguage.EN]: [
    // --- 1. Session welcome (5 phrases) ---
    {
      id: 'welcome_1',
      group: 'SESSION_WELCOME',
      text: 'Hello, welcome to your mock interview today. Let us get started right away.',
    },
    {
      id: 'welcome_2',
      group: 'SESSION_WELCOME',
      text: 'Hi there, thanks for joining this practice session. Take a deep breath, and let us begin with the first question.',
    },
    {
      id: 'welcome_3',
      group: 'SESSION_WELCOME',
      text: 'Welcome to your technical mock interview with HireUS. We will go through each question step by step.',
    },
    {
      id: 'welcome_4',
      group: 'SESSION_WELCOME',
      text: 'Great to meet you today. Feel free to answer naturally as in a real conversation, starting with our opening question.',
    },
    {
      id: 'welcome_5',
      group: 'SESSION_WELCOME',
      text: 'Hello, everything is set and ready to go. Let us kick off your interview session now.',
    },

    // --- 2. Opening to technical (5 phrases) ---
    {
      id: 'opening_1',
      group: 'OPENING_TO_TECH',
      text: 'Thanks for the introduction. Let us move into the technical questions now.',
    },
    {
      id: 'opening_2',
      group: 'OPENING_TO_TECH',
      text: 'Great to hear about your background. Next, let us dive into a few technical topics.',
    },
    {
      id: 'opening_3',
      group: 'OPENING_TO_TECH',
      text: 'Thank you for sharing your story so clearly. Let us transition into the technical portion now.',
    },
    {
      id: 'opening_4',
      group: 'OPENING_TO_TECH',
      text: 'That was a very clear introduction. Let us explore some technical questions together next.',
    },
    {
      id: 'opening_5',
      group: 'OPENING_TO_TECH',
      text: 'I have a good picture of your goals now. Let us jump into the technical discussion.',
    },

    // --- 3. Technical transitions (10 phrases) ---
    {
      id: 'tech_1',
      group: 'TECH_NEXT',
      text: 'Thank you, I have noted that down. Let us move on to the next question.',
    },
    {
      id: 'tech_2',
      group: 'TECH_NEXT',
      text: 'That makes sense. Let us explore another technical scenario next.',
    },
    {
      id: 'tech_3',
      group: 'TECH_NEXT',
      text: 'Thanks for walking me through that. Let us continue with the next topic.',
    },
    {
      id: 'tech_4',
      group: 'TECH_NEXT',
      text: 'Got it, thanks for sharing your approach. Let us go to the next question.',
    },
    {
      id: 'tech_5',
      group: 'TECH_NEXT',
      text: 'That is a solid perspective. Let me bring up the next question for you.',
    },
    {
      id: 'tech_6',
      group: 'TECH_NEXT',
      text: 'Appreciate the clear explanation. Let us shift to the next question.',
    },
    {
      id: 'tech_7',
      group: 'TECH_NEXT',
      text: 'I noted how you approached that problem. Let us look at a different area next.',
    },
    {
      id: 'tech_8',
      group: 'TECH_NEXT',
      text: 'Thanks for breaking that down clearly. Let us move forward to our next question.',
    },
    {
      id: 'tech_9',
      group: 'TECH_NEXT',
      text: 'That is a practical way to think about it. Let us discuss another problem now.',
    },
    {
      id: 'tech_10',
      group: 'TECH_NEXT',
      text: 'All right, thank you for your answer. Let us proceed to the next part.',
    },

    // --- 4. Long/detailed answer acknowledgement (4 phrases) ---
    {
      id: 'long_1',
      group: 'LONG_ANSWER_ACK',
      text: 'Thank you for that thorough and detailed breakdown. To keep us on pace, let us move to the next question.',
    },
    {
      id: 'long_2',
      group: 'LONG_ANSWER_ACK',
      text: 'You covered a lot of depth there. I have captured the key points, so let us continue to the next topic.',
    },
    {
      id: 'long_3',
      group: 'LONG_ANSWER_ACK',
      text: 'Thanks for the comprehensive explanation. I have noted everything down, and let us shift to the next question.',
    },
    {
      id: 'long_4',
      group: 'LONG_ANSWER_ACK',
      text: 'That was a very rich explanation with great practical detail. Let us move forward to our next scenario.',
    },

    // --- 5. Short/concise answer acknowledgement (4 phrases) ---
    {
      id: 'short_1',
      group: 'SHORT_ANSWER_ACK',
      text: 'Thanks for keeping that concise. Let us move right along to the next question.',
    },
    {
      id: 'short_2',
      group: 'SHORT_ANSWER_ACK',
      text: 'I got your main point clearly. Let us continue with the next topic.',
    },
    {
      id: 'short_3',
      group: 'SHORT_ANSWER_ACK',
      text: 'Thank you for the brief response. Let me bring up the next question for you.',
    },
    {
      id: 'short_4',
      group: 'SHORT_ANSWER_ACK',
      text: 'All right, I have recorded your answer. Let us head into the next question.',
    },

    // --- 6. Transition to closing question (4 phrases) ---
    {
      id: 'closing_1',
      group: 'TO_CLOSING',
      text: 'Thanks for staying focused through the technical questions. Let us wrap up with our final question.',
    },
    {
      id: 'closing_2',
      group: 'TO_CLOSING',
      text: 'We have covered solid technical ground today. Let us move to our closing question.',
    },
    {
      id: 'closing_3',
      group: 'TO_CLOSING',
      text: 'You have completed all the technical rounds. We have one final question to close out the session.',
    },
    {
      id: 'closing_4',
      group: 'TO_CLOSING',
      text: 'Great effort through the technical portion. Let us finish up with our closing question now.',
    },

    // --- 7. Final wrap-up after full completion (4 phrases) ---
    {
      id: 'wrapup_1',
      group: 'FINAL_WRAPUP',
      text: 'Thank you for completing today’s mock interview. We are now preparing your transcript and detailed evaluation.',
    },
    {
      id: 'wrapup_2',
      group: 'FINAL_WRAPUP',
      text: 'That brings our mock interview to a close. Please hold on while we finalize your transcript and feedback report.',
    },
    {
      id: 'wrapup_3',
      group: 'FINAL_WRAPUP',
      text: 'Congratulations on finishing every question today. Your detailed performance review is being generated now.',
    },
    {
      id: 'wrapup_4',
      group: 'FINAL_WRAPUP',
      text: 'Thank you for your thoughtful answers throughout this session. We will present your evaluation report shortly.',
    },

    // --- 8. Early finish wrap-up (4 phrases) ---
    {
      id: 'early_1',
      group: 'EARLY_FINISH_WRAPUP',
      text: 'I have noted your request to wrap up early. We will evaluate all the answers you have completed so far.',
    },
    {
      id: 'early_2',
      group: 'EARLY_FINISH_WRAPUP',
      text: 'Thank you for practicing with us today. All of your recorded answers are saved for your feedback report.',
    },
    {
      id: 'early_3',
      group: 'EARLY_FINISH_WRAPUP',
      text: 'We have ended the interview at your request. Please wait a moment while we take you to the evaluation page.',
    },
    {
      id: 'early_4',
      group: 'EARLY_FINISH_WRAPUP',
      text: 'Thanks for your time and responses so far. Let us head over to review the questions you completed.',
    },
  ],
};

// Danh sách phẳng toàn bộ 80 mục câu đệm kèm ngôn ngữ (dùng cho script seed và kiểm thử).
export function listAllTransitionBridges(): Array<{
  language: VmiLanguage;
  bridge: VmiTransitionBridge;
}> {
  return [VmiLanguage.VI, VmiLanguage.EN].flatMap(language =>
    VMI_TRANSITION_BRIDGES[language].map(bridge => ({ language, bridge })),
  );
}

// Tra cứu một câu đệm chuyển tiếp hợp lệ theo ngôn ngữ và mã câu đệm; trả null nếu không tồn tại.
export function findTransitionBridge(
  language: string,
  bridgeId: string,
): { language: VmiLanguage; bridge: VmiTransitionBridge } | null {
  const normalizedLang = language.trim().toLowerCase();
  if (normalizedLang !== VmiLanguage.VI && normalizedLang !== VmiLanguage.EN) {
    return null;
  }
  const typedLang = normalizedLang as VmiLanguage;
  const bridge = VMI_TRANSITION_BRIDGES[typedLang].find(item => item.id === bridgeId.trim());
  if (!bridge) return null;
  return { language: typedLang, bridge };
}
