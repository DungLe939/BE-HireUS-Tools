import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthModule } from '../auth/auth.module';
import { SEEKERBOT_CONFIG } from './seekerbot.constants';
import { loadSeekerBotConfiguration } from './seekerbot.config';
import { SeekerBotAccessGuard } from './seekerbot.auth.guard';
import { SeekerBotController } from './seekerbot.controller';
import { SeekerBotProviderClient } from './seekerbot-provider.client';
import { SeekerBotRateLimitGuard } from './seekerbot-rate-limit.guard';
import { SeekerBotService } from './seekerbot.service';

@Module({
  imports: [ConfigModule, AuthModule],
  controllers: [SeekerBotController],
  providers: [
    {
      provide: SEEKERBOT_CONFIG,
      useFactory: (configService: ConfigService) =>
        loadSeekerBotConfiguration({
          SEEKERBOT_BASE_URL: configService.get<string>('SEEKERBOT_BASE_URL'),
          SEEKERBOT_API_KEY: configService.get<string>('SEEKERBOT_API_KEY'),
          SEEKERBOT_MODEL: configService.get<string>('SEEKERBOT_MODEL'),
          SEEKERBOT_TIMEOUT_MS: configService.get<string>('SEEKERBOT_TIMEOUT_MS'),
        }),
      inject: [ConfigService],
    },
    SeekerBotProviderClient,
    SeekerBotService,
    SeekerBotAccessGuard,
    SeekerBotRateLimitGuard,
  ],
})
// Module SeekerBot chỉ thêm controller/provider riêng, không tắt Auth toàn ứng dụng.
export class SeekerBotModule {}
