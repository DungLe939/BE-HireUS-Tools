import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

// Cho phép testbed giới hạn backend trên loopback khi vẫn dùng xác thực tạm.
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = process.env.PORT ?? 3000;
  const host = process.env.HOST?.trim();
  if (host) await app.listen(port, host);
  else await app.listen(port);
}
void bootstrap();
