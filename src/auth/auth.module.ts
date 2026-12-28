import { Global, Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { AuthService } from './auth.service';
import { RequireAccessTokenGuard } from './require-access-token.guard';
import { SupabaseAuthGuard } from './supabase-auth.guard';

// Module toàn cục (@Global) thống nhất xác thực Supabase JWT cho cả Cụm 1 (RLS) và Job Matching.
@Global()
@Module({
  imports: [SupabaseModule],
  providers: [AuthService, SupabaseAuthGuard, RequireAccessTokenGuard],
  exports: [AuthService, SupabaseAuthGuard, RequireAccessTokenGuard],
})
export class AuthModule {}
