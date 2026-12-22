import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { DatabaseModule } from './database/database.module';
import { JobMatchingModule } from './job-matching/job-matching.module';
import { VmiModule } from './vmi/vmi.module';

// Module gốc của ứng dụng NestJS, nạp biến môi trường .env, xác thực Supabase, kết nối PostgreSQL toàn cục và các phân hệ nghiệp vụ.
@Module({
  imports: [
    // Nạp tự động backend/.env (PORT, DB_TARGET, LOCAL_DB_*, SUPABASE_*, LLM_*) cho toàn bộ module.
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    AuthModule,
    DatabaseModule,
    JobMatchingModule,
    VmiModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
