import { Test } from '@nestjs/testing';
import { TTS_PROVIDER } from '../interfaces/tts-provider.interface';
import type { TtsProvider } from '../interfaces/tts-provider.interface';
import { VmiLanguage } from '../types/vmi.types';
import { VmiModule } from '../vmi.module';
import { FakeTtsProvider } from './fake-tts.provider';

describe('Cấu hình giọng VieNeu của VMI', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
    jest.restoreAllMocks();
  });

  it.each([
    [VmiLanguage.VI, 'nhat-phong'],
    [VmiLanguage.EN, 'alba'],
  ])('gửi văn bản gốc bằng giọng của phiên %s và trả WAV vẫn tương thích', async (lang, voice) => {
    // Dùng DI thật để kiểm tra cả lựa chọn provider lẫn ánh xạ giọng.
    process.env.VMI_TTS_ENGINE = 'vieneu';
    process.env.VIENEU_TTS_BASE_URL = 'http://127.0.0.1:1920';
    const wav = await new FakeTtsProvider().synthesize();
    // Chuyển Buffer sang Uint8Array để khớp kiểu BodyInit của fetch Response trong chế độ TypeScript strict.
    const mock = jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(new Uint8Array(wav), { headers: { 'Content-Type': 'audio/wav' } }));
    const module = await Test.createTestingModule({ imports: [VmiModule] }).compile();
    try {
      const tts = module.get<TtsProvider>(TTS_PROVIDER);
      expect(await tts.synthesize('REST API 5%', lang)).toEqual(wav);
      const [url, request] = mock.mock.calls[0];
      expect(url).toBe('http://127.0.0.1:1920/v1/audio/speech');
      expect(JSON.parse(request!.body as string)).toEqual({
        input: 'REST API 5%', voice, response_format: 'wav',
      });
      mock.mockResolvedValue(Response.json({ detail: 'fixture không được lộ' }));
      await expect(tts.synthesize('Fixture', lang)).rejects.toMatchObject({
        status: 502, response: { code: 'VMI_TTS_UNAVAILABLE' },
      });
    } finally {
      await module.close();
    }
  });
});
