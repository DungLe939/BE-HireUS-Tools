import {
  BadRequestException,
  BadGatewayException,
  GatewayTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { SeekerBotProviderClient } from './seekerbot-provider.client';
import { SeekerBotService } from './seekerbot.service';
import { SeekerBotProviderError } from './seekerbot.types';

const VALID_PROJECT_REQUEST = {
  mode: 'guidance' as const,
  targetType: 'project' as const,
  target: {
    section: 'project' as const,
    itemId: 'project-id-1',
    field: 'description',
  },
  prompt: 'Viết lại mô tả dự án rõ ràng hơn, không bịa kết quả.',
  context: {
    name: 'Website đặt sân cầu lông',
    technologies: 'React, TypeScript',
    description: 'Xây dựng giao diện đặt sân cho đồ án môn học.',
  },
};

// Kiểm tra giới hạn ngữ cảnh và cách service ánh xạ lỗi provider.
describe('SeekerBotService', () => {
  let providerClient: { createSuggestion: jest.Mock };
  let service: SeekerBotService;

  // Provider giả không gọi mạng để unit tests luôn an toàn và lặp lại được.
  beforeEach(() => {
    providerClient = { createSuggestion: jest.fn() };
    service = new SeekerBotService(
      providerClient as unknown as SeekerBotProviderClient,
    );
  });

  // Response tách message khỏi replacementText và gắn target với ID item thật.
  it('trả lời giải thích và suggestion có target chính xác', async () => {
    providerClient.createSuggestion.mockResolvedValue({
      message: 'Tôi đã rút gọn mô tả dựa trên dữ kiện đã cung cấp.',
      suggestions: [
        {
          target: VALID_PROJECT_REQUEST.target,
          replacementText: 'Xây dựng giao diện đặt sân cho đồ án môn học.',
        },
      ],
    });

    await expect(service.createSuggestion(VALID_PROJECT_REQUEST)).resolves.toMatchObject({
      message: 'Tôi đã rút gọn mô tả dựa trên dữ kiện đã cung cấp.',
      suggestions: [
        {
          target: VALID_PROJECT_REQUEST.target,
          replacementText: 'Xây dựng giao diện đặt sân cho đồ án môn học.',
        },
      ],
    });
    expect(providerClient.createSuggestion).toHaveBeenCalledWith(
      expect.objectContaining({
        systemPrompt: expect.stringContaining('không tạo vai trò'),
        userPrompt: expect.stringContaining(VALID_PROJECT_REQUEST.prompt),
      }),
    );
  });

  // Hỏi tư vấn có thể trả message mà không tạo nội dung được phép áp dụng.
  it('chấp nhận response chỉ có message và mảng suggestion rỗng', async () => {
    providerClient.createSuggestion.mockResolvedValue({
      message: 'Bạn cần xác nhận kết quả thực tế trước khi viết lại.',
      suggestions: [],
    });

    await expect(service.createSuggestion(VALID_PROJECT_REQUEST)).resolves.toMatchObject({
      message: 'Bạn cần xác nhận kết quả thực tế trước khi viết lại.',
      suggestions: [],
    });
  });

  // Không diễn giải free-form provider content thành replacementText.
  it('từ chối phân tích dạng chuỗi tự do mà không tạo suggestion', async () => {
    providerClient.createSuggestion.mockResolvedValue(
      'Đánh giá hiện tại. Ví dụ câu tham khảo: ...',
    );

    await expect(service.createSuggestion(VALID_PROJECT_REQUEST)).rejects.toMatchObject({
      response: { code: 'SEEKERBOT_PROVIDER_INVALID_RESPONSE' },
    });
  });

  // Target do model bịa ra không được phép trỏ sang item hoặc field khác.
  it('từ chối target sai ID hoặc field', async () => {
    providerClient.createSuggestion.mockResolvedValue({
      message: 'Đã có đề xuất.',
      suggestions: [
        {
          target: { ...VALID_PROJECT_REQUEST.target, itemId: 'other-project' },
          replacementText: 'Mô tả mới.',
        },
      ],
    });

    await expect(service.createSuggestion(VALID_PROJECT_REQUEST)).rejects.toMatchObject({
      response: { code: 'SEEKERBOT_PROVIDER_INVALID_RESPONSE' },
    });
  });

  // Không cho phép chuỗi rỗng hoặc wrapper giải thích đi vào CV.
  it.each(['', '   ', 'Ví dụ câu tham khảo: nội dung']) (
    'từ chối replacementText không dùng trực tiếp được',
    async (replacementText) => {
      providerClient.createSuggestion.mockResolvedValue({
        message: 'Tôi đã chuẩn bị một gợi ý.',
        suggestions: [
          { target: VALID_PROJECT_REQUEST.target, replacementText },
        ],
      });

      await expect(service.createSuggestion(VALID_PROJECT_REQUEST)).rejects.toMatchObject({
        response: { code: 'SEEKERBOT_PROVIDER_INVALID_RESPONSE' },
      });
    },
  );

  // Không cho phép chép nguyên message phân tích vào vùng nội dung CV.
  it('từ chối nếu replacement trùng toàn bộ message', async () => {
    const message = 'Đánh giá tóm tắt hiện tại và đề xuất cách viết chuyên nghiệp hơn.';
    providerClient.createSuggestion.mockResolvedValue({
      message,
      suggestions: [
        { target: VALID_PROJECT_REQUEST.target, replacementText: message },
      ],
    });

    await expect(service.createSuggestion(VALID_PROJECT_REQUEST)).rejects.toMatchObject({
      response: { code: 'SEEKERBOT_PROVIDER_INVALID_RESPONSE' },
    });
  });

  // API v1 hiện định tuyến một target mỗi request nên mảng response bị giới hạn một phần tử.
  it('từ chối số suggestion vượt target được yêu cầu', async () => {
    providerClient.createSuggestion.mockResolvedValue({
      message: 'Có hai nội dung.',
      suggestions: [
        { target: VALID_PROJECT_REQUEST.target, replacementText: 'Một.' },
        { target: VALID_PROJECT_REQUEST.target, replacementText: 'Hai.' },
      ],
    });

    await expect(service.createSuggestion(VALID_PROJECT_REQUEST)).rejects.toMatchObject({
      response: { code: 'SEEKERBOT_PROVIDER_INVALID_RESPONSE' },
    });
  });

  // Field mục tiêu không được tạo tùy ý từ nội dung request.
  it('từ chối target field không thuộc CvDocument', async () => {
    await expect(
      service.createSuggestion({
        ...VALID_PROJECT_REQUEST,
        target: { ...VALID_PROJECT_REQUEST.target, field: 'personalInfo.email' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(providerClient.createSuggestion).not.toHaveBeenCalled();
  });

  // Ngữ cảnh chỉ được chứa các trường của section đang chọn, không nhận field tùy ý.
  it('từ chối context có trường ngoài loại mục', async () => {
    await expect(
      service.createSuggestion({
        ...VALID_PROJECT_REQUEST,
        context: { ...VALID_PROJECT_REQUEST.context, email: 'person@example.test' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(providerClient.createSuggestion).not.toHaveBeenCalled();
  });

  // Giới hạn độ dài áp dụng trước provider để request lớn không tiêu tốn quota.
  it('từ chối context quá dài', async () => {
    await expect(
      service.createSuggestion({
        ...VALID_PROJECT_REQUEST,
        context: {
          ...VALID_PROJECT_REQUEST.context,
          description: 'x'.repeat(2001),
        },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(providerClient.createSuggestion).not.toHaveBeenCalled();
  });

  // STAR chỉ được dùng trên các mục mà giao diện hỗ trợ phân tích theo cấu trúc này.
  it('từ chối chế độ STAR cho mục học vấn', async () => {
    await expect(
      service.createSuggestion({
        mode: 'star',
        targetType: 'education',
        target: { section: 'education', itemId: 'education-id-1', field: 'details' },
        prompt: 'Viết theo STAR.',
        context: { school: 'Đại học', program: 'CNTT' },
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // Thiếu kết quả trong CV phải được hỏi ở message, không chèn placeholder vào field.
  it('giữ câu hỏi xác minh trong message và để suggestions rỗng', async () => {
    providerClient.createSuggestion.mockResolvedValue({
      message: 'Bạn có thể xác nhận kết quả thực tế của công việc này không?',
      suggestions: [],
    });

    await expect(
      service.createSuggestion({
        mode: 'star',
        targetType: 'experience',
        target: { section: 'experience', itemId: 'experience-id-1', field: 'description' },
        prompt: 'Viết lại theo STAR.',
        context: { role: 'Thành viên', description: 'Xây dựng trang web.' },
      }),
    ).resolves.toMatchObject({
      message: expect.stringContaining('xác nhận kết quả'),
      suggestions: [],
    });
  });

  // Provider timeout không bị biến thành nội dung rỗng hoặc lộ chi tiết kết nối.
  it('ánh xạ provider timeout thành HTTP 504', async () => {
    providerClient.createSuggestion.mockRejectedValue(
      new SeekerBotProviderError('timeout'),
    );

    await expect(
      service.createSuggestion(VALID_PROJECT_REQUEST),
    ).rejects.toBeInstanceOf(GatewayTimeoutException);
  });

  // Mỗi loại lỗi provider có status và code ổn định, không trả raw response ra ngoài.
  it.each([
    ['authentication', BadGatewayException],
    ['access-denied', BadGatewayException],
    ['insufficient-balance', ServiceUnavailableException],
    ['invalid-request', BadGatewayException],
    ['rate-limit', ServiceUnavailableException],
    ['network', BadGatewayException],
    ['invalid-response', BadGatewayException],
  ] as const)('ánh xạ provider %s thành lỗi công khai an toàn', async (failure, exceptionType) => {
    providerClient.createSuggestion.mockRejectedValue(
      new SeekerBotProviderError(failure),
    );

    await expect(
      service.createSuggestion(VALID_PROJECT_REQUEST),
    ).rejects.toBeInstanceOf(exceptionType);
  });
});
