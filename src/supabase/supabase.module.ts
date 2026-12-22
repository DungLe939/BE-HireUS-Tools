import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { SUPABASE_CONFIG } from './supabase.constants';
import { loadSupabaseConfiguration } from './supabase.config';
import { SupabaseService } from './supabase.service';

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: SUPABASE_CONFIG,
      useFactory: (configService: ConfigService) =>
        loadSupabaseConfiguration({
          SUPABASE_URL: configService.get<string>('SUPABASE_URL'),
          SUPABASE_PUBLISHABLE_KEY: configService.get<string>(
            'SUPABASE_PUBLISHABLE_KEY',
          ),
          SUPABASE_ANON_KEY: configService.get<string>('SUPABASE_ANON_KEY'),
          SUPABASE_JWT_AUDIENCE: configService.get<string>(
            'SUPABASE_JWT_AUDIENCE',
          ),
        }),
      inject: [ConfigService],
    },
    SupabaseService,
  ],
  exports: [SUPABASE_CONFIG, SupabaseService],
})
// Module cấu hình Supabase tập trung một lần và chỉ xuất client an toàn cho server.
export class SupabaseModule {}
