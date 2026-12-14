import { Global, Module } from '@nestjs/common';
import { SupabaseAuthGuard } from './supabase-auth.guard';

// Module toàn cục (@Global) cung cấp lớp xác thực Supabase cho mọi phân hệ trong Backend.
// Mọi module khác có thể gắn trực tiếp `@UseGuards(SupabaseAuthGuard)` lên Controller mà không cần import lại AuthModule.
@Global()
@Module({
  providers: [SupabaseAuthGuard],
  exports: [SupabaseAuthGuard],
})
export class AuthModule {}
