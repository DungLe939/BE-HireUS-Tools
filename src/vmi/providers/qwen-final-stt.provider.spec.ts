import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ServiceUnavailableException } from '@nestjs/common';
import { VmiLanguage } from '../types/vmi.types';
import { QwenFinalSttProvider } from './qwen-final-stt.provider';

// Kiểm thử đơn vị cho QwenFinalSttProvider: kiểm tra cờ bật/tắt, chặn path traversal và gọi HTTP worker từ xa.
describe('QwenFinalSttProvider', () => {
  const originalEnv = { ...process.env };
  let storageDir: string;

  beforeEach(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'vmi-qwen-spec-'));
    process.env.VMI_AUDIO_STORAGE_DIR = storageDir;
    delete process.env.VMI_QWEN_FINAL_ENABLED;
    delete process.env.QWEN_ASR_BASE_URL;
    delete process.env.QWEN_ASR_API_KEY;
    delete process.env.QWEN_ASR_TIMEOUT_MS;
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
    await rm(storageDir, { recursive: true, force: true });
  });

  it('chỉ bật hậu xử lý khi VMI_QWEN_FINAL_ENABLED=true', () => {
    const provider = new QwenFinalSttProvider();
    expect(provider.isEnabled()).toBe(false);
    process.env.VMI_QWEN_FINAL_ENABLED = 'true';
    expect(provider.isEnabled()).toBe(true);
  });

  it('chặn đường dẫn audio nằm ngoài thư mục lưu trữ VMI được cấp phép', async () => {
    const provider = new QwenFinalSttProvider();
    await expect(provider.transcribeFinalBatch(['/etc/passwd'], VmiLanguage.VI)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('gửi tệp audio tới worker HTTP Qwen3-ASR từ xa (Kaggle/FastAPI) và trả bản chép cuối', async () => {
    const audioFile = join(storageDir, 'turn-1.wav');
    await writeFile(audioFile, Buffer.from('RIFF....WAVE'));
    process.env.QWEN_ASR_BASE_URL = 'https://qwen-worker.example.com';
    process.env.QWEN_ASR_API_KEY = 'secret-worker-key';

    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ text: '  Em dùng NestJS và PostgreSQL.  ' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const provider = new QwenFinalSttProvider();
    const result = await provider.transcribeFinalBatch([audioFile], VmiLanguage.VI);

    expect(result).toEqual(['Em dùng NestJS và PostgreSQL.']);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0];
    expect(String(calledUrl)).toBe('https://qwen-worker.example.com/transcribe');
    expect((calledInit?.headers as Record<string, string>)['x-api-key']).toBe('secret-worker-key');
  });

  it('từ chối URL HTTP không phải loopback để tránh lộ dữ liệu âm thanh qua mạng thường', async () => {
    const audioFile = join(storageDir, 'turn-1.wav');
    await writeFile(audioFile, Buffer.from('RIFF....WAVE'));
    process.env.QWEN_ASR_BASE_URL = 'http://public-worker.example.com';

    const provider = new QwenFinalSttProvider();
    await expect(provider.transcribeFinalBatch([audioFile], VmiLanguage.EN)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('báo lỗi sạch khi worker HTTP Qwen3-ASR trả lỗi 503', async () => {
    const audioFile = join(storageDir, 'turn-1.webm');
    await writeFile(audioFile, Buffer.from('webm-bytes'));
    process.env.QWEN_ASR_BASE_URL = 'http://127.0.0.1:8002';

    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('overloaded', { status: 503 }));

    const provider = new QwenFinalSttProvider();
    await expect(provider.transcribeFinalBatch([audioFile], VmiLanguage.VI)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
