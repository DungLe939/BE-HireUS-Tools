import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SupabaseModule } from '../supabase/supabase.module';
import { PROFILE_REPOSITORY, SupabaseProfileRepository } from './profile.repository';
import { ProfileController } from './profile.controller';
import { ProfileService } from './profile.service';

@Module({
  imports: [AuthModule, SupabaseModule],
  controllers: [ProfileController],
  providers: [
    ProfileService,
    SupabaseProfileRepository,
    {
      provide: PROFILE_REPOSITORY,
      useExisting: SupabaseProfileRepository,
    },
  ],
})
// Module Profile kết nối HTTP, xác thực, nghiệp vụ và repository tôn trọng RLS.
export class ProfileModule {}
