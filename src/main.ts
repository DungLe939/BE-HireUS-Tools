import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { configureHttp } from './common/configure-http';
import { resolveHttpListenHost } from './common/http-listen-host';

// Khởi tạo NestJS, bật kiểm tra request dùng chung và chỉ mở CORS cho origin được cấu hình.
async function bootstrap() {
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
  // Khi bật bypass dev, bind loopback để endpoint không thành proxy AI trên mạng.
  const listenHost = resolveHttpListenHost(
    nodeEnvironment,
    allowUnauthenticatedSeekerBot,
  );
  const frontendOrigins = configService
    .get<string>('FRONTEND_ORIGIN', '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (frontendOrigins.length > 0) {
    app.enableCors({
      origin: frontendOrigins,
      methods: ['GET', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type'],
    });
  }

  // Bypass development chỉ được bind localhost; các trường hợp khác dùng chữ ký listen hiện tại.
  if (listenHost) {
    await app.listen(process.env.PORT ?? 3000, listenHost);
    return;
  }

  await app.listen(process.env.PORT ?? 3000);
}
void bootstrap();
