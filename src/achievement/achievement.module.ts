import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { AchievementController } from './achievement.controller';
import {
  ACHIEVEMENT_REPOSITORY,
  SupabaseAchievementRepository,
} from './achievement.repository';
import { AchievementService } from './achievement.service';

// Module quản lý Achievement Library cá nhân theo user-scoped Supabase RLS.
@Module({
  imports: [SupabaseModule, AuthModule],
  controllers: [AchievementController],
  providers: [
    AchievementService,
    {
      provide: ACHIEVEMENT_REPOSITORY,
      useClass: SupabaseAchievementRepository,
    },
  ],
  exports: [AchievementService],
})
export class AchievementModule {}
