import type { VmiLanguage } from '../types/vmi.types';

// Token DI cho dịch vụ hậu xử lý bản chép cuối cùng (Qwen3-ASR 1.7B) chạy sau khi kết thúc phiên.
export const FINAL_STT_PROVIDER = Symbol('FINAL_STT_PROVIDER');

// Hợp đồng dịch vụ chép lời hậu xử lý đọc từ tệp audio gốc đã lưu theo từng lượt trả lời.
export interface FinalSttProvider {
  // Kiểm tra tính năng hậu xử lý Qwen3-ASR đã được bật qua biến môi trường hay chưa.
  isEnabled(): boolean;

  // Chuyển danh sách đường dẫn audio gốc của các lượt đã trả lời thành bản chép cuối theo đúng thứ tự.
  transcribeFinalBatch(audioPaths: string[], language: VmiLanguage): Promise<string[]>;
}
