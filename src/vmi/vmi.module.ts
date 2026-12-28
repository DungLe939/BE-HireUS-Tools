import { FINAL_STT_PROVIDER } from './interfaces/final-stt-provider.interface';
import { QwenFinalSttProvider } from './providers/qwen-final-stt.provider';
import { STT_PROVIDER } from './interfaces/stt-provider.interface';
import { WhisperSttProvider } from './providers/whisper-stt.provider';
import { TTS_PROVIDER } from './interfaces/tts-provider.interface';
import { BRIDGE_AUDIO_STORE } from './interfaces/bridge-audio-store.interface';
import { SupabaseBridgeAudioStore } from './providers/supabase-bridge-audio.store';
import { ZonosTtsProvider } from './providers/zonos-tts.provider';
import { VieneuTtsProvider } from './providers/vieneu-tts.provider';
import { Module, ValidationPipe } from '@nestjs/common';
import { APP_PIPE } from '@nestjs/core';
import { SupabaseAuthGuard } from './guards/supabase-auth.guard';
import { TempAuthGuard } from './guards/temp-auth.guard';
import { CV_PROVIDER } from './interfaces/cv-provider.interface';
import { AI_PROVIDER } from './interfaces/ai-provider.interface';
import { EmptyCvProvider } from './providers/empty-cv.provider';
import { GeminiAiProvider } from './providers/gemini-ai.provider';
import { SupabaseCvProvider } from './providers/supabase-cv.provider';
import { VMI_SESSION_REPOSITORY } from './interfaces/vmi-session-repository.interface';
import { InMemoryVmiSessionRepository } from './repositories/in-memory-vmi-session.repository';
import { SupabaseVmiSessionRepository } from './repositories/supabase-vmi-session.repository';
import { VmiController } from './vmi.controller';
import { assertVmiSecurity } from './vmi-security';
import { VmiService } from './vmi.service';

// Chọn chế độ lưu trữ VMI từ biến môi trường: mặc định memory cho test/testbed, supabase cho môi trường thật.
function resolveStorageMode(): 'memory' | 'supabase' {
  // Bảo vệ cả trường hợp khởi tạo module ngoài main.
  assertVmiSecurity();
  const mode = (process.env.VMI_STORAGE_MODE ?? 'memory').trim().toLowerCase();
  if (mode === 'memory' || mode === 'supabase') return mode;
  throw new Error('VMI_STORAGE_MODE chỉ nhận memory hoặc supabase.');
}

@Module({
  controllers: [VmiController],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
    TempAuthGuard,
    SupabaseAuthGuard,
    {
      provide: CV_PROVIDER,
      // Dùng SupabaseCvProvider khi bật lưu trữ thật; giữ EmptyCvProvider cho chế độ in-memory.
      useFactory: () => (resolveStorageMode() === 'supabase' ? new SupabaseCvProvider() : new EmptyCvProvider()),
    },
    { provide: STT_PROVIDER, useClass: WhisperSttProvider },
    // Đăng ký dịch vụ hậu xử lý Qwen3-ASR 1.7B (chỉ kích hoạt khi VMI_QWEN_FINAL_ENABLED=true).
    { provide: FINAL_STT_PROVIDER, useClass: QwenFinalSttProvider },
    {
      provide: TTS_PROVIDER,
      // Chỉ bật VieNeu khi môi trường đã cấu hình dịch vụ và hai giọng.
      useFactory: () => {
        const engine = process.env.VMI_TTS_ENGINE ?? 'zonos';
        if (engine === 'vieneu') return new VieneuTtsProvider();
        if (engine === 'zonos') return new ZonosTtsProvider();
        throw new Error('VMI_TTS_ENGINE chỉ nhận zonos hoặc vieneu.');
      },
    },
    {
      provide: BRIDGE_AUDIO_STORE,
      // Bật kho đọc WAV câu đệm trực tiếp từ Supabase Storage (`vmi-bridges`) khi dùng supabase hoặc VMI_BRIDGE_STORAGE_ENABLED=true.
      useFactory: () => (
        resolveStorageMode() === 'supabase' || process.env.VMI_BRIDGE_STORAGE_ENABLED === 'true'
          ? new SupabaseBridgeAudioStore()
          : undefined
      ),
    },
    { provide: AI_PROVIDER, useClass: GeminiAiProvider },
    {
      provide: VMI_SESSION_REPOSITORY,
      // Chuyển sang SupabaseVmiSessionRepository khi VMI_STORAGE_MODE=supabase để lưu phiên bền vững qua restart.
      useFactory: () => (
        resolveStorageMode() === 'supabase'
          ? new SupabaseVmiSessionRepository()
          : new InMemoryVmiSessionRepository()
      ),
    },
    VmiService,
  ],
  exports: [TempAuthGuard, SupabaseAuthGuard, CV_PROVIDER, AI_PROVIDER],
})
export class VmiModule {}
