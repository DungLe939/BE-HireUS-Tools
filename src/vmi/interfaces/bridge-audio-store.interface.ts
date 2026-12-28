import type { VmiLanguage } from '../types/vmi.types';

// Token DI cho kho đọc âm thanh WAV câu đệm chuyển tiếp đã tổng hợp sẵn từ Database / Supabase Storage.
export const BRIDGE_AUDIO_STORE = Symbol('BRIDGE_AUDIO_STORE');

// Giao diện tải tệp WAV câu đệm chuyển tiếp đã lưu sẵn trên DB/Storage (trả null nếu chưa có để fallback sang TTS).
export interface BridgeAudioStore {
  getBridgeWav(language: VmiLanguage, bridgeId: string): Promise<Buffer | null>;
}
