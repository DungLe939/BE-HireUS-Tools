import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { AuthModule } from './auth/auth.module';
import { DatabaseModule } from './database/database.module';

// Module gốc của ứng dụng NestJS, nạp biến môi trường .env, xác thực Supabase và kết nối PostgreSQL toàn cục.
@Module({
  imports: [
    // Nạp tự động backend/.env (PORT, DB_TARGET, LOCAL_DB_*, SUPABASE_*, GEMINI_*) cho toàn bộ module.
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    AuthModule,
    DatabaseModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
