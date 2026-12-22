import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AchievementModule } from './achievement/achievement.module';
import { AuthModule } from './auth/auth.module';
import { CvModule } from './cv/cv.module';
import { ProfileModule } from './profile/profile.module';
import { SeekerBotModule } from './seekerbot/seekerbot.module';
import { SupabaseModule } from './supabase/supabase.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    SupabaseModule,
    AuthModule,
    ProfileModule,
    CvModule,
    AchievementModule,
    SeekerBotModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
// Root module gom cấu hình, Auth, Profile, CV Builder, Achievement Library và SeekerBot.
export class AppModule {}
