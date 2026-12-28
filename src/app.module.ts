import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AchievementModule } from './achievement/achievement.module';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { CvModule } from './cv/cv.module';
import { DatabaseModule } from './database/database.module';
import { JobMatchingModule } from './job-matching/job-matching.module';
import { ProfileModule } from './profile/profile.module';
import { SeekerBotModule } from './seekerbot/seekerbot.module';
import { SupabaseModule } from './supabase/supabase.module';
import { VmiModule } from './vmi/vmi.module';

// Module gốc của Backend HireUS: hợp nhất cấu hình dùng chung, xác thực, kết nối DB/Supabase và 4 phân hệ nghiệp vụ.
@Module({
  imports: [
    // Nạp tự động .env dùng chung (PORT, DB_TARGET, LOCAL_DB_*, SUPABASE_*, SEEKERBOT_*, LLM_*, VMI_*).
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
    SupabaseModule,
    AuthModule,
    ProfileModule,
    CvModule,
    AchievementModule,
    SeekerBotModule,
    JobMatchingModule,
    VmiModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
