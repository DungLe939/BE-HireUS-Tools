import { Module } from '@nestjs/common';
import { SupabaseModule } from '../supabase/supabase.module';
import { AuthService } from './auth.service';
import { SupabaseAuthGuard } from './supabase-auth.guard';

@Module({
  imports: [SupabaseModule],
  providers: [AuthService, SupabaseAuthGuard],
  exports: [AuthService, SupabaseAuthGuard],
})
// Module xác thực dùng Supabase làm identity provider và cung cấp guard cho route cần bảo vệ.
export class AuthModule {}
