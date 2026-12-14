import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';

// Module gốc của ứng dụng NestJS, nạp biến môi trường .env và kết nối PostgreSQL toàn cục.
@Module({
  imports: [
    // Tự động đọc backend/.env (PORT, DB_TARGET, LOCAL_DB_*, SUPABASE_*, GEMINI_*) cho toàn bộ module.
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    DatabaseModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
