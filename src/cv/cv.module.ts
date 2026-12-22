import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { CvController, CvTemplateController } from './cv.controller';
import { CV_REPOSITORY, SupabaseCvRepository } from './cv.repository';
import { CvService } from './cv.service';

@Module({
  imports: [AuthModule, SupabaseModule],
  controllers: [CvController, CvTemplateController],
  providers: [
    CvService,
    SupabaseCvRepository,
    {
      provide: CV_REPOSITORY,
      useExisting: SupabaseCvRepository,
    },
  ],
  exports: [CvService],
})
// Module CV Builder quản lý lưu/mở CV, catalog mẫu và xuất CvService cho phân hệ liên quan.
export class CvModule {}
