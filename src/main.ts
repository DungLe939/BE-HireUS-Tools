import { assertVmiSecurity } from './vmi/vmi-security';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureHttp } from './common/configure-http';
import { resolveHttpListenHost } from './common/http-listen-host';

// Điểm khởi chạy máy chủ HTTP NestJS: áp dụng pipe/filter dùng chung, CORS theo origin hợp lệ và lắng nghe cổng Backend.
async function bootstrap() {
  // AppModule đã nạp môi trường. Chặn cấu hình VMI sai trước mọi khởi tạo provider.
  assertVmiSecurity();
  const app = await NestFactory.create(AppModule);
  configureHttp(app);

  const configService = app.get(ConfigService);
  const nodeEnvironment =
    configService.get<string>('NODE_ENV') ?? process.env.NODE_ENV;
  const allowUnauthenticatedSeekerBot =
    configService
      .get<string>('SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED')
      ?.trim()
      .toLowerCase() === 'true';

  // Khi bật dev bypass cho SeekerBot, ép bind loopback để không phơi proxy AI ra mạng.
  const loopbackOnlyHost = resolveHttpListenHost(
    nodeEnvironment,
    allowUnauthenticatedSeekerBot,
  );

  // Giữ CORS tương thích cả nhiều origin phân cách bằng dấu phẩy lẫn credentials cho các phân hệ.
  const rawOrigins = configService.get<string>('FRONTEND_ORIGIN', '');
  const configuredOrigins = rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
  const allowedOrigins =
    configuredOrigins.length > 0 ? configuredOrigins : ['http://localhost:3000'];

  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
    methods: ['GET', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
  });

  // Ưu tiên cổng cấu hình từ Backend .env (mặc định 3001 để chạy song song với Next.js ở 3000).
  const port = Number(
    configService.get<string>('PORT') || process.env.PORT || '3001',
  );
  const configuredHost = configService.get<string>('HOST')?.trim();
  const listenHost = loopbackOnlyHost ?? configuredHost;

  if (listenHost) {
    await app.listen(port, listenHost);
    return;
  }

  await app.listen(port);
}
void bootstrap();
