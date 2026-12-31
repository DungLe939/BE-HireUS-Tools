import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

// Điểm khởi chạy máy chủ HTTP NestJS kèm kiểm tra DTO đầu vào và cấu hình CORS cho Frontend.
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const configService = app.get(ConfigService);

  // Tự động lọc bỏ trường lạ ngoài DTO, chặn field không khai báo và ép kiểu dữ liệu ở mọi route.
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Cho phép trình duyệt chạy Next.js (mặc định localhost:3000) gọi API sang cổng Backend.
  const frontendOrigin =
    configService.get<string>('FRONTEND_ORIGIN') || 'http://localhost:3000';
  app.enableCors({
    origin: frontendOrigin,
    credentials: true,
    exposedHeaders: ['Content-Disposition'],
  });

  // Đọc cổng chạy từ backend/.env (mặc định 3001 để chạy song song với Next.js ở cổng 3000); hỗ trợ tùy chọn HOST cho testbed loopback.
  const port = Number(configService.get<string>('PORT') || '3001');
  const host = configService.get<string>('HOST')?.trim();
  if (host) await app.listen(port, host);
  else await app.listen(port);
}
void bootstrap();
