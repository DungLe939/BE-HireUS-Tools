import { Module } from '@nestjs/common';
import { JobMatchingController } from './job-matching.controller';
import { DeepSeekProvider } from './providers/deepseek.provider';
import { GeminiProvider } from './providers/gemini.provider';
import {
  AdaptiveLearningResourceProvider,
  LEARNING_RESOURCE_PROVIDER,
} from './providers/learning-resource.provider';
import { LLM_PROVIDER, MultiLlmProvider } from './providers/llm.provider';
import {
  STORAGE_PROVIDER,
  SupabaseStorageProvider,
} from './providers/storage.provider';
import { JobMatchingRepository } from './repositories/job-matching.repository';
import { CvMatcherService } from './services/cv-matcher.service';
import { JobMatchingService } from './services/job-matching.service';
import { KbLoaderService } from './services/kb-loader.service';
import { PdfReaderService } from './services/pdf-reader.service';
import { SkillGapService } from './services/skill-gap.service';

/**
 * Module tính năng Job Matching & Skill Gap (`UC-JM-01` .. `UC-JM-04`).
 *
 * Kết nối đầy đủ:
 * - Tầng tri thức & đọc PDF (`KbLoaderService`, `PdfReaderService`).
 * - Tầng hạ tầng trừu tượng (`LLM_PROVIDER` qua `MultiLlmProvider`, `STORAGE_PROVIDER`, `LEARNING_RESOURCE_PROVIDER`).
 * - Tầng truy xuất 11 bảng PostgreSQL (`JobMatchingRepository`).
 * - Tầng điều phối nghiệp vụ (`CvMatcherService`, `JobMatchingService`, `SkillGapService`).
 * - Biên HTTP REST API (`JobMatchingController`).
 */
@Module({
  controllers: [JobMatchingController],
  providers: [
    KbLoaderService,
    PdfReaderService,
    JobMatchingRepository,
    GeminiProvider,
    DeepSeekProvider,
    MultiLlmProvider,
    {
      provide: LLM_PROVIDER,
      useExisting: MultiLlmProvider,
    },
    {
      provide: STORAGE_PROVIDER,
      useClass: SupabaseStorageProvider,
    },
    {
      provide: LEARNING_RESOURCE_PROVIDER,
      useClass: AdaptiveLearningResourceProvider,
    },
    CvMatcherService,
    JobMatchingService,
    SkillGapService,
  ],
  exports: [KbLoaderService, JobMatchingService, SkillGapService],
})
export class JobMatchingModule {}
