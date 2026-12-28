import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { VmiModule } from '../src/vmi/vmi.module';
import { VmiService } from '../src/vmi/vmi.service';
import { VMI_SESSION_REPOSITORY } from '../src/vmi/interfaces/vmi-session-repository.interface';
import { InMemoryVmiSessionRepository } from '../src/vmi/repositories/in-memory-vmi-session.repository';
import { AI_PROVIDER } from '../src/vmi/interfaces/ai-provider.interface';

// Chạy controller, guard và service thật. Kho dữ liệu và Auth chỉ dùng dữ liệu tổng hợp.
describe('Bảo mật HTTP VMI', () => {
  const env = process.env;
  const a = '11111111-1111-4111-8111-111111111111';
  const b = '22222222-2222-4222-8222-222222222222';
  const bridge = '/vmi/audio/bridges/vi/sample';
  let app: INestApplication;
  let path: string;
  const auth = jest.fn();

  // Mô phỏng phản hồi Auth, chặn mọi kết nối ngoài.
  beforeAll(async () => {
    process.env = {
      NODE_ENV: 'production', VMI_AUTH_MODE: 'supabase', VMI_STORAGE_MODE: 'supabase',
      SUPABASE_URL: 'https://qa.invalid', SUPABASE_SECRET_KEY: 'fixture-only',
      SUPABASE_PUBLISHABLE_KEY: 'public-test',
    };
    jest.spyOn(globalThis, 'fetch').mockImplementation(auth);
    auth.mockImplementation((url: URL, init: RequestInit) => {
      expect(url.pathname).toBe('/auth/v1/user');
      const token = new Headers(init.headers).get('Authorization');
      if (token === 'Bearer A' || token === 'Bearer B') {
        return Response.json({ id: token === 'Bearer A' ? a : b });
      }
      return new Response(null, { status: token === 'Bearer expired' ? 401 : 403 });
    });
    const module = await Test.createTestingModule({ imports: [VmiModule] })
      .overrideProvider(VMI_SESSION_REPOSITORY).useClass(InMemoryVmiSessionRepository)
      .overrideProvider(AI_PROVIDER).useValue({}).compile();
    app = module.createNestApplication();
    await app.init();
    jest.spyOn(app.get(VmiService), 'synthesizeBridge').mockResolvedValue(Buffer.from('RIFF'));
    const result = await request(app.getHttpServer()).post('/vmi/sessions')
      .set('Authorization', 'Bearer A').set('x-mock-user-id', b)
      .send({ position: 'BACKEND', level: 'INTERN', language: 'vi' }).expect(201);
    path = '/vmi/sessions/' + result.body.id;
  });

  // Giải phóng ứng dụng và khôi phục môi trường của tiến trình Jest.
  afterAll(async () => {
    process.env = env;
    jest.restoreAllMocks();
    await app?.close();
  });

  // Xác minh guard chạy trước bridge kể cả khi client tự gắn header.
  it('từ chối header giả khi thiếu token', async () => {
    await request(app.getHttpServer()).get(bridge).set('x-mock-user-id', a).expect(401);
  });
  it.each(['Basic A', 'Bearer', 'Bearer A B', 'Bearer A,', 'Bearer invalid', 'Bearer expired'])(
    'từ chối %s', async header => {
      await request(app.getHttpServer()).get(bridge).set('Authorization', header).expect(401);
    });
  it('cho phép bridge đã xác thực và cấm cache chung', async () => {
    await request(app.getHttpServer()).get(bridge).set('Authorization', 'Bearer A')
      .expect('Cache-Control', 'private, no-store').expect(200);
  });

  // Lỗi máy chủ, nội dung hỏng và mất kết nối đều không được chuyển sang guard tạm.
  it('không dùng danh tính dự phòng khi Auth gặp lỗi', async () => {
    auth.mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response('{')).mockRejectedValueOnce(new Error('offline'));
    for (let i = 0; i < 3; i++) {
      await request(app.getHttpServer()).get(bridge).set('Authorization', 'Bearer A').expect(503);
    }
    auth.mockResolvedValueOnce(Response.json({ id: 'vmi-mock-user' }));
    await request(app.getHttpServer()).get(bridge).set('Authorization', 'Bearer A').expect(401);
  });

  // Phân biệt lỗi thông tin xác thực, giới hạn lưu lượng và timeout.
  it.each([[400, 401], [401, 401], [403, 401], [429, 503], [502, 503]])(
    'Auth trả %i thì HTTP trả %i', async (status, expected) => {
      auth.mockResolvedValueOnce(new Response(null, { status }));
      await request(app.getHttpServer()).get(bridge).set('Authorization', 'Bearer A')
        .set('x-mock-user-id', a).expect(expected);
    });
  it('không dùng header giả khi timeout hoặc thiếu ID', async () => {
    auth.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'))
      .mockResolvedValueOnce(Response.json({}));
    for (const status of [503, 401]) {
      await request(app.getHttpServer()).get(bridge).set('Authorization', 'Bearer A')
        .set('x-mock-user-id', b).expect(status);
    }
  });

  // Cùng một phiên phải hiện với A nhưng bị ẩn hoàn toàn với B.
  it('kiểm tra chủ sở hữu và danh sách', async () => {
    await request(app.getHttpServer()).get(path).set('Authorization', 'Bearer A').expect(200);
    const list = await request(app.getHttpServer()).get('/vmi/sessions').set('Authorization', 'Bearer B').expect(200);
    expect(list.body.items).toEqual([]);
  });
  it.each(['', '/report', '/questions/' + b + '/audio'])('ẩn tài nguyên %s', async suffix => {
    const res = await request(app.getHttpServer()).get(path + suffix)
      .set('Authorization', 'Bearer B').set('x-mock-user-id', a).expect(404);
    expect(res.text).not.toContain('BACKEND');
  });

  // Mọi thao tác chéo phải bị chặn trước khi lưu phiên hoặc gọi AI, STT, TTS.
  it('giữ nguyên phiên và không gọi provider khi truy cập chéo', async () => {
    const repo = app.get<InMemoryVmiSessionRepository>(VMI_SESSION_REPOSITORY);
    const id = path.split('/').at(-1)!;
    const snapshot = await repo.findById(id);
    const save = jest.spyOn(repo, 'save');
    const calls = auth.mock.calls.length;
    await request(app.getHttpServer()).post(path + '/start').set('Authorization', 'Bearer B')
      .send({ deviceReady: true }).expect(404);
    expect(auth.mock.calls.length).toBe(calls + 1);
    expect(await repo.findById(id)).toEqual(snapshot);
    expect(save).not.toHaveBeenCalled();
    save.mockRestore();
  });

  // Dùng đầu vào hợp lệ để yêu cầu đến đúng nhánh kiểm tra quyền.
  it.each(['start', 'finish', 'answers', 'transcribe', 'evaluate', 'report/retry', 'next-question/retry'])(
    'chặn thao tác chéo %s', async action => {
      const body = action === 'start' ? { deviceReady: true } :
        action === 'answers' ? { questionId: b, answerText: 'test' } : {};
      await request(app.getHttpServer()).post(path + '/' + action)
        .set('Authorization', 'Bearer B').send(body).expect(404);
    });
});
