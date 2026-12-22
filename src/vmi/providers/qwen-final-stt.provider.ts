import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { FinalSttProvider } from '../interfaces/final-stt-provider.interface';
import type { VmiLanguage } from '../types/vmi.types';

const execFileAsync = promisify(execFile);

// Thư mục mặc định lưu tạm audio thô theo phiên phục vụ job hậu xử lý Qwen3-ASR.
export const DEFAULT_VMI_AUDIO_STORAGE_DIR = '/tmp/hireus-vmi-audio';
const DEFAULT_QWEN_TIMEOUT_MS = 120_000;

interface QwenJobState {
  status?: string;
  turns?: Array<{ index?: number; text?: string }>;
}

// Ánh xạ đuôi file audio sang MIME type chuẩn khi gửi sang worker HTTP từ xa (Kaggle / FastAPI).
function mimeForAudioPath(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case '.wav':
      return 'audio/wav';
    case '.mp3':
      return 'audio/mpeg';
    case '.ogg':
      return 'audio/ogg';
    case '.m4a':
    case '.mp4':
      return 'audio/mp4';
    default:
      return 'audio/webm';
  }
}

// Xác định thư mục lưu trữ audio gốc được phép truy cập để tránh đọc tệp ngoài phạm vi.
export function resolveVmiAudioStorageDir(): string {
  const configured = process.env.VMI_AUDIO_STORAGE_DIR?.trim();
  return resolve(configured || DEFAULT_VMI_AUDIO_STORAGE_DIR);
}

// Kiểm tra đường dẫn audio nằm gọn bên trong thư mục lưu trữ cho phép (chặn path traversal).
function assertPathInsideStorage(filePath: string, storageRoot: string): string {
  const normalized = resolve(filePath);
  const prefix = storageRoot.endsWith(sep) ? storageRoot : `${storageRoot}${sep}`;
  if (!isAbsolute(normalized) || !normalized.startsWith(prefix)) {
    throw new ServiceUnavailableException({
      code: 'VMI_FINAL_STT_INVALID_PATH',
      message: 'Audio file path is outside the allowed VMI storage directory.',
    });
  }
  return normalized;
}

// Đọc timeout hợp lệ cho job hậu xử lý Qwen3-ASR (mặc định 120 giây cho cả phiên).
function resolveQwenTimeoutMs(): number {
  const raw = process.env.QWEN_ASR_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_QWEN_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 1000 || parsed > 600_000) {
    return DEFAULT_QWEN_TIMEOUT_MS;
  }
  return parsed;
}

// Kiểm tra URL worker HTTP từ xa của Qwen3-ASR (chỉ nhận HTTPS hoặc loopback HTTP khi chạy local).
function parseQwenBaseUrl(): URL | null {
  const raw = process.env.QWEN_ASR_BASE_URL?.trim();
  if (!raw) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ServiceUnavailableException({
      code: 'VMI_FINAL_STT_UNAVAILABLE',
      message: 'Qwen ASR base URL is invalid.',
    });
  }
  const isLocalHttp = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if ((parsed.protocol !== 'https:' && !isLocalHttp) || parsed.username || parsed.password) {
    throw new ServiceUnavailableException({
      code: 'VMI_FINAL_STT_UNAVAILABLE',
      message: 'Qwen ASR base URL protocol is not allowed.',
    });
  }
  return parsed;
}

// Provider hậu xử lý Qwen3-ASR 1.7B: hỗ trợ cả worker FastAPI từ xa (Kaggle GPU) lẫn CLI cục bộ qwen_final_job.py.
@Injectable()
export class QwenFinalSttProvider implements FinalSttProvider {
  isEnabled(): boolean {
    return process.env.VMI_QWEN_FINAL_ENABLED === 'true';
  }

  // Chuyển loạt tệp audio của một phiên đã kết thúc thành bản chép cuối cùng độ chính xác cao.
  async transcribeFinalBatch(audioPaths: string[], language: VmiLanguage): Promise<string[]> {
    if (audioPaths.length === 0) return [];
    const storageRoot = resolveVmiAudioStorageDir();
    const safePaths = audioPaths.map(filePath => assertPathInsideStorage(filePath, storageRoot));
    const timeoutMs = resolveQwenTimeoutMs();
    const remoteBaseUrl = parseQwenBaseUrl();

    if (remoteBaseUrl) {
      return this.transcribeViaHttpWorker(remoteBaseUrl, safePaths, language, timeoutMs);
    }
    return this.transcribeViaLocalJob(safePaths, language, timeoutMs);
  }

  // Gọi worker FastAPI Qwen3-ASR từ xa (ví dụ triển khai trên Kaggle GPU) cho từng tệp audio.
  private async transcribeViaHttpWorker(
    baseUrl: URL,
    audioPaths: string[],
    language: VmiLanguage,
    timeoutMs: number,
  ): Promise<string[]> {
    const endpoint = new URL('/transcribe', baseUrl);
    const apiKey = process.env.QWEN_ASR_API_KEY?.trim();
    const transcripts: string[] = [];

    for (const audioPath of audioPaths) {
      const buffer = await readFile(audioPath);
      const form = new FormData();
      form.append('audio', new Blob([buffer], { type: mimeForAudioPath(audioPath) }), basename(audioPath));
      form.append('language', language);

      const headers: Record<string, string> = { Accept: 'application/json' };
      if (apiKey) {
        headers['x-api-key'] = apiKey;
      }

      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: form,
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        throw new ServiceUnavailableException({
          code: 'VMI_FINAL_STT_UNAVAILABLE',
          message: 'Remote Qwen ASR worker returned an error.',
        });
      }
      const payload: unknown = await response.json();
      const text =
        typeof payload === 'object' && payload !== null && typeof (payload as { text?: unknown }).text === 'string'
          ? (payload as { text: string }).text.trim()
          : '';
      transcripts.push(text);
    }
    return transcripts;
  }

  // Chạy script hậu xử lý cục bộ scripts/bench/qwen_final_job.py (enqueue -> run -> đọc job.json).
  private async transcribeViaLocalJob(
    audioPaths: string[],
    language: VmiLanguage,
    timeoutMs: number,
  ): Promise<string[]> {
    const backendRoot = resolve(__dirname, '..', '..', '..');
    const scriptPath = process.env.QWEN_FINAL_JOB_SCRIPT?.trim() || join(backendRoot, 'scripts', 'bench', 'qwen_final_job.py');
    const pythonBin =
      process.env.QWEN_ASR_PYTHON?.trim() || join(backendRoot, 'scripts', 'bench', 'envs', 'qwen-1.7b', 'bin', 'python');
    const jobRoot = join(backendRoot, 'scripts', 'bench', 'out', 'qwen-final');

    const { stdout: enqueueOut } = await execFileAsync(
      pythonBin,
      [scriptPath, 'enqueue', '--language', language, ...audioPaths],
      { timeout: Math.min(timeoutMs, 15_000) },
    );
    const jobId = enqueueOut.trim();
    if (!/^[a-f0-9]{32}$/.test(jobId)) {
      throw new ServiceUnavailableException({
        code: 'VMI_FINAL_STT_UNAVAILABLE',
        message: 'Local Qwen final job did not return a valid job identifier.',
      });
    }

    await execFileAsync(pythonBin, [scriptPath, 'run', jobId], { timeout: timeoutMs });

    const jobFile = join(jobRoot, jobId, 'job.json');
    const parsed = JSON.parse(await readFile(jobFile, 'utf-8')) as QwenJobState;
    if (parsed.status !== 'completed' || !Array.isArray(parsed.turns) || parsed.turns.length !== audioPaths.length) {
      throw new ServiceUnavailableException({
        code: 'VMI_FINAL_STT_UNAVAILABLE',
        message: 'Local Qwen final job did not complete cleanly.',
      });
    }
    return parsed.turns.map(turn => (typeof turn.text === 'string' ? turn.text.trim() : ''));
  }
}
