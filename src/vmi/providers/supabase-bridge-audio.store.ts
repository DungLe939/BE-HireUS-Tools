import { Injectable, Logger } from '@nestjs/common';
import type { BridgeAudioStore } from '../interfaces/bridge-audio-store.interface';
import type { VmiLanguage } from '../types/vmi.types';
import { requireSupabaseConnection } from '../utils/supabase-client.util';

// Tên bucket riêng tư trên Supabase Storage chứa sẵn 80 tệp WAV câu đệm chuyển tiếp (`vi/*.wav`, `en/*.wav`).
const DEFAULT_BRIDGE_BUCKET = 'vmi-bridges';

/**
 * Kho đọc trực tiếp tệp WAV câu đệm chuyển tiếp đã tổng hợp sẵn từ Supabase Storage (`vmi-bridges`),
 * không cần thêm bảng mới trong PostgreSQL và giúp Backend phát tức thì mà không phải gọi lại VieNeu TTS.
 */
@Injectable()
export class SupabaseBridgeAudioStore implements BridgeAudioStore {
  private readonly logger = new Logger(SupabaseBridgeAudioStore.name);

  // Tải thẳng tệp nhị phân WAV từ `${bucket}/${language}/${bridgeId}.wav` trên Supabase Storage.
  async getBridgeWav(language: VmiLanguage, bridgeId: string): Promise<Buffer | null> {
    let connection: ReturnType<typeof requireSupabaseConnection>;
    try {
      connection = requireSupabaseConnection(true);
    } catch {
      // Môi trường chưa cấu hình Supabase -> trả null để VmiService fallback sang TTS cục bộ.
      return null;
    }

    const bucket = (process.env.VMI_BRIDGE_STORAGE_BUCKET ?? DEFAULT_BRIDGE_BUCKET).trim() || DEFAULT_BRIDGE_BUCKET;
    const objectUrl = new URL(
      `/storage/v1/object/${encodeURIComponent(bucket)}/${encodeURIComponent(language)}/${encodeURIComponent(`${bridgeId}.wav`)}`,
      connection.baseUrl,
    );

    try {
      const audioRes = await fetch(objectUrl, {
        method: 'GET',
        headers: {
          apikey: connection.secretKey,
          Authorization: `Bearer ${connection.secretKey}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });

      if (!audioRes.ok) {
        this.logger.warn({ event: 'vmi_bridge_storage_download_failed', status: audioRes.status, language, bridgeId });
        return null;
      }

      const wavBuffer = Buffer.from(await audioRes.arrayBuffer());
      // Xác thực phần đầu RIFF/WAVE tối thiểu trước khi đưa vào cache RAM/đĩa.
      if (wavBuffer.length <= 44 || wavBuffer.subarray(0, 4).toString('ascii') !== 'RIFF') {
        this.logger.warn({ event: 'vmi_bridge_invalid_wav_header', language, bridgeId, bytes: wavBuffer.length });
        return null;
      }

      return wavBuffer;
    } catch (error: unknown) {
      this.logger.warn({
        event: 'vmi_bridge_store_fallback',
        language,
        bridgeId,
        reason: error instanceof Error ? error.message : 'unknown',
      });
      return null;
    }
  }
}
