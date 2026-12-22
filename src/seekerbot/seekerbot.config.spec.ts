import { loadSeekerBotConfiguration } from './seekerbot.config';

const VALID_CONFIGURATION = {
  SEEKERBOT_BASE_URL: 'https://api.deepseek.com',
  SEEKERBOT_API_KEY: 'test-platform-key',
  SEEKERBOT_MODEL: 'deepseek-flash',
};

// Kiểm tra cấu hình provider được xác thực trước khi module nhận request.
describe('loadSeekerBotConfiguration', () => {
  // Cấu hình mẫu dùng key giả; test không gọi provider và không hiển thị giá trị.
  it('chấp nhận URL DeepSeek HTTPS đã cấu hình và dùng timeout mặc định', () => {
    expect(loadSeekerBotConfiguration(VALID_CONFIGURATION)).toEqual({
      baseUrl: 'https://api.deepseek.com',
      apiKey: 'test-platform-key',
      model: 'deepseek-flash',
      timeoutMs: 30000,
    });
  });

  // URL provider có thể đổi theo cấu hình server; không lấy host từ request Frontend.
  it('nhận URL HTTPS tương thích khác theo cấu hình và bỏ dấu gạch cuối', () => {
    expect(
      loadSeekerBotConfiguration({
        ...VALID_CONFIGURATION,
        SEEKERBOT_BASE_URL: 'https://api.example.test/openai/v1/',
      }).baseUrl,
    ).toBe('https://api.example.test/openai/v1');
  });

  // Không gửi Bearer key qua HTTP hoặc nhúng thông tin đăng nhập vào URL.
  it('từ chối URL không an toàn hoặc có thành phần nhạy cảm', () => {
    expect(() =>
      loadSeekerBotConfiguration({
        ...VALID_CONFIGURATION,
        SEEKERBOT_BASE_URL: 'http://api.example.test/v1',
      }),
    ).toThrow('SEEKERBOT_BASE_URL phải là HTTPS');
    expect(() =>
      loadSeekerBotConfiguration({
        ...VALID_CONFIGURATION,
        SEEKERBOT_BASE_URL: 'https://user:password@api.example.test/v1',
      }),
    ).toThrow('SEEKERBOT_BASE_URL phải là HTTPS');
  });

  // Không cho timeout cực ngắn hoặc vô hạn làm hỏng request process.
  it('từ chối timeout ngoài giới hạn', () => {
    expect(() =>
      loadSeekerBotConfiguration({
        ...VALID_CONFIGURATION,
        SEEKERBOT_TIMEOUT_MS: '999999',
      }),
    ).toThrow('SEEKERBOT_TIMEOUT_MS phải là số nguyên từ 1000 đến 60000.');
  });
});
