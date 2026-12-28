import { DatabaseService } from '../src/database/database.service';
import { IsolatedDatabaseService } from './isolated-database.service';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';
import { SUPABASE_CONFIG } from '../src/supabase/supabase.constants';

const TEST_SUPABASE_CONFIG = {
  projectUrl: 'https://example.supabase.co',
  publishableKey: 'publishable-placeholder',
  issuer: 'https://example.supabase.co/auth/v1',
  audience: 'authenticated',
};

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  // Dùng cấu hình giả để test route mặc định không cần secret hoặc kết nối Supabase.
  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      // Đăng ký guard tại provider để alternate Jest config vẫn kiểm tra actual pool.
      .overrideProvider(DatabaseService)
      .useFactory({ factory: () => new IsolatedDatabaseService() })
      .overrideProvider(SUPABASE_CONFIG)
      .useValue(TEST_SUPABASE_CONFIG)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  // Giữ tương thích route starter sau khi thêm module Auth/Profile.
  it('/ (GET)', () => {
    return request(app.getHttpServer())
      .get('/')
      .expect(200)
      .expect('Hello World!');
  });

  // Đóng app sau từng test để giải phóng listener HTTP.
  afterEach(async () => {
    if (app) await app.close();
  });
});
