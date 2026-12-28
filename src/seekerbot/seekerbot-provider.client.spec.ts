import { SeekerBotProviderClient } from './seekerbot-provider.client';
import { SeekerBotProviderError } from './seekerbot.types';

const TEST_CONFIGURATION = {
  baseUrl: 'https://api.deepseek.com',
  apiKey: 'server-only-test-key',
  model: 'deepseek-flash',
  timeoutMs: 30000,
};

// Kiểm tra request Chat Completions và thất bại provider bằng fetch mock.
describe('SeekerBotProviderClient', () => {
  let client: SeekerBotProviderClient;
  let fetchMock: jest.SpyInstance;

  // Mỗi test thay fetch để tuyệt đối không gửi request ra Internet.
  beforeEach(() => {
    client = new SeekerBotProviderClient(TEST_CONFIGURATION);
    fetchMock = jest.spyOn(globalThis, 'fetch');
  });

  // Khôi phục fetch gốc để các test khác không dùng nhầm mock.
  afterEach(() => {
    fetchMock.mockRestore();
  });

  // Xác nhận DeepSeek dùng JSON mode, giới hạn token và không bật thinking.
  it('gọi chat completions và parse JSON content', async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{
            finish_reason: 'stop',
            message: {
              content: JSON.stringify({ message: 'Giải thích giả lập.', suggestions: [] }),
            },
          }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    await expect(
      client.createSuggestion({ systemPrompt: 'system', userPrompt: 'user' }),
    ).resolves.toEqual({ message: 'Giải thích giả lập.', suggestions: [] });

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.deepseek.com/chat/completions',
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        headers: expect.objectContaining({
          Authorization: 'Bearer server-only-test-key',
        }),
      }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      model: 'deepseek-flash',
      thinking: { type: 'disabled' },
      max_tokens: 600,
      stream: false,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'user' },
      ],
    });
  });

  // Phân biệt lỗi DeepSeek theo status mà không đọc hoặc log body lỗi nhạy cảm.
  it.each([
    [401, 'authentication'],
    [403, 'access-denied'],
    [402, 'insufficient-balance'],
    [400, 'invalid-request'],
    [422, 'invalid-request'],
    [429, 'rate-limit'],
    [408, 'timeout'],
    [504, 'timeout'],
    [503, 'provider'],
  ] as const)('ánh xạ HTTP %s thành lỗi provider %s', async (status, failure) => {
    fetchMock.mockResolvedValue(new Response('private provider detail', { status }));

    await expect(
      client.createSuggestion({ systemPrompt: 'system', userPrompt: 'user' }),
    ).rejects.toMatchObject<Partial<SeekerBotProviderError>>({ failure });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // Timeout được nhận diện riêng để service trả mã HTTP 504.
  it('ánh xạ timeout fetch', async () => {
    const timeoutError = new Error('private timeout detail');
    timeoutError.name = 'TimeoutError';
    fetchMock.mockRejectedValue(timeoutError);

    await expect(
      client.createSuggestion({ systemPrompt: 'system', userPrompt: 'user' }),
    ).rejects.toMatchObject<Partial<SeekerBotProviderError>>({ failure: 'timeout' });
  });

  // Provider JSON mode chỉ bảo đảm cú pháp; JSON hỏng hoặc sai Choice bị từ chối.
  it.each([
    { choices: [{ finish_reason: 'stop', message: { content: 'free-form analysis' } }] },
    { choices: [{ finish_reason: 'length', message: { content: '{"message":"truncated"' } }] },
    { choices: [{ finish_reason: 'stop', message: { content: [] } }] },
  ])('từ chối content không phải JSON object hoàn chỉnh', async (body) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(
      client.createSuggestion({ systemPrompt: 'system', userPrompt: 'user' }),
    ).rejects.toMatchObject<Partial<SeekerBotProviderError>>({
      failure: 'invalid-response',
    });
  });
});
