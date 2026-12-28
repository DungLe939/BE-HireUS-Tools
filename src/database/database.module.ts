import { Global, Module } from '@nestjs/common';
import { DatabaseService } from './database.service';

// Module toàn cục (@Global) cung cấp DatabaseService cho mọi phân hệ trong Backend.
// Nhờ @Global() và exports, chỉ cần import DatabaseModule 1 lần ở AppModule là các module khác
// (như JobMatchingModule) đều tiêm được DatabaseService qua constructor mà không cần import lặp lại.
@Global()
@Module({
  providers: [DatabaseService],
  exports: [DatabaseService],
})
export class DatabaseModule {}
