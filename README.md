# HireUS Backend

Backend nền tảng của HireUS Tools, khởi tạo bằng NestJS 12 với TypeScript, CommonJS và Jest.

## Job Tracking

[Công cụ Job Tracking](tools/job-tracking/README.md) chạy độc lập với NestJS. Bạn có thể tìm tin từ TopCV và ITviec, lọc theo hạn ứng tuyển và xem các vị trí của từng nhà tuyển dụng.

![Danh sách và chi tiết tin tuyển dụng với dữ liệu minh họa](tools/job-tracking/screenshots/jobs.png)

[Xem bộ ảnh demo và hướng dẫn chạy](tools/job-tracking/README.md#demo)

## Chạy ứng dụng

```bash
npm install
npm run start:dev
```

Ứng dụng tự nạp biến môi trường từ `backend/.env` qua `ConfigModule`, mặc định lắng nghe tại `http://localhost:3001` (`PORT` trong [.env.example](.env.example)), bật `ValidationPipe` toàn cục và `CORS` cho `FRONTEND_ORIGIN` (`http://localhost:3000`). Route mặc định `GET /` trả về `Hello World!`.

Mặc định Backend kết nối tới PostgreSQL local `hireus` (`DB_TARGET=local`); khi cần nối trực tiếp PostgreSQL trên Supabase Cloud thì đặt `DB_TARGET=supabase` trong `backend/.env`.

### Xác thực (`src/auth/`)

- Các endpoint cần đăng nhập gắn `@UseGuards(SupabaseAuthGuard)` và lấy thông tin người dùng qua `@CurrentUser()`.
- Luồng chính xác thực `Authorization: Bearer <Supabase JWT>` qua Supabase Auth; chỉ khi chạy phát triển cục bộ (`NODE_ENV !== 'production'`) và bật `ALLOW_DEV_AUTH_HEADER=true` mới chấp nhận header `x-dev-user-id: <uuid>`.

## Phân hệ Job Matching & Skill Gap (`src/job-matching/`)

Phân hệ triển khai các Use Case chính (`UC-JM-01`, `UC-JM-03`, `UC-JM-04`; bỏ bước chặn xác nhận `UC-JM-02` theo quyết định 17/12/2026) theo hợp đồng [contracts/job-matching.openapi.yaml](contracts/job-matching.openapi.yaml) và lược đồ 11 bảng tại [database/migrations/002_job_matching_skill_gap.sql](database/migrations/002_job_matching_skill_gap.sql) cùng migration gỡ trần 79% tại [database/migrations/003_job_matching_remove_79_cap.sql](database/migrations/003_job_matching_remove_79_cap.sql) và migration thêm cột mô tả yêu cầu tiếng Việt tại [database/migrations/004_job_matching_requirement_desc.sql](database/migrations/004_job_matching_requirement_desc.sql).

- **Cập nhật Knowledge Base JSON (`src/job-matching/data/kb/groups/`)**: bổ sung các alias tiếng Việt phổ biến trong `01-job-context.json` (`SPEC_FULLSTACK`, `SPEC_AI_ML`, `SPEC_DATA`) và cụm tên trường viết tắt/ĐHQG trong `02-education.json` (`INST_HCMUS`, `INST_UIT`, `INST_HCMUT`, `INST_IU_VNU`, `INST_DUT`) để chuẩn hóa chính xác trường đại học và hướng chuyên môn khi bóc tách CV/JD.
- **Lọc tiêu chí ngoài trọng tâm & cơ chế chấm nhị phân `2.0.0` (quyết định 18/12/2026)**:
  - Trong `groups/09-work-conditions.json`, `kb-manifest.json` và `rendered/PROMPT_KB_COMPACT.md` (các file JSON không hỗ trợ comment nên được giải thích tại đây), nhóm `work_condition` (`work.*`: toàn thời gian/bán thời gian, onsite/remote/hybrid, cam kết thời gian, lịch làm việc...) chuyển `scoring_role` từ `requirement` sang `source_record_only` để không đưa vào mẫu số tính điểm.
  - Trong `domain/scorer.ts` (`filterScorableFacts`), loại khỏi điểm 5 phẩm chất/thái độ chung khó kiểm chứng nguyên văn (`SOFT_GROWTH_MINDSET`, `SOFT_OWNERSHIP_PROACTIVE`, `SOFT_WORK_ETHIC`, `SOFT_ATTENTION_PRESSURE`, `SOFT_CREATIVITY`) và cụm khẩu hiệu chung `"clean code"` (vẫn giữ lại `Clean Architecture` / `Dependency Injection`).
  - Trong `domain/postprocessor.ts` và `domain/scorer.ts`, mọi kỹ năng mềm quan trọng giữ lại (`soft_skills.*`: Giao tiếp, Làm việc nhóm, Tư duy logic/Giải quyết vấn đề, Stakeholder, Lãnh đạo) được hạ trần `importance` tối đa xuống `preferred` để không báo thiếu mục bắt buộc.
  - **Chấm nhị phân Đạt (`1`) / Chưa đạt (`0`) — công thức `2.0.0` (`scorer.ts`, `cv-matcher.service.ts`)**: Áp dụng quy tắc Chặt (chỉ tính Đạt khi có bằng chứng thực hành cụ thể trong dự án/kinh nghiệm hoặc đạt ngưỡng; kỹ năng chỉ liệt kê ở mục Skills/Header tính Chưa đạt), đồng trọng số `1:1` cho mọi mức `importance`, bỏ quy tắc trần `79%` (`finalScore = rawScore = Số tiêu chí đạt / Tổng số tiêu chí`). Vẫn giữ đọc tương thích ngược với các phiên `1.0.0` cũ lưu `0.25`/`0.5` trong DB.

### Danh sách REST API (`/job-matching/*`)

Toàn bộ endpoint yêu cầu đăng nhập qua `SupabaseAuthGuard`:

- `POST /job-matching/cvs`: Tải lên tệp CV PDF (`multipart/form-data`, trường `file`, tối đa 10 MB), kiểm tra chữ ký `%PDF-`, trích xuất văn bản xem trước bằng `pdf-parse`, lưu bucket riêng tư `cv-uploads` và bảng `public.uploaded_cvs` (`201`).
- `GET /job-matching/cvs`: Liệt kê các tệp CV PDF đã tải lên của tài khoản hiện tại (`200`).
- `GET /job-matching/cvs/:id/file`: Trả tệp CV PDF gốc dạng `inline` để trình duyệt hiển thị xem trước (cô lập theo chủ sở hữu, `200`).
- `POST /job-matching/analyses`: Khởi tạo phiên phân tích với đúng 1 nguồn CV (`uploadedCvId` XOR `cvFile`) và 1 nguồn JD (`jdText` XOR `jdFile`), hỗ trợ `persistenceMode` (`full` mặc định | `result_only` bỏ tải tệp lên Storage | `none` xử lý tạm không lưu DB/Storage). Nếu lệch hẳn chuyên môn (`BR-JM-01`), dừng ở `incompatible_domain`; nếu tương thích, đối chiếu trích dẫn nguyên văn và chấm điểm nhị phân Đạt/Chưa đạt `BigInt` (`scoringVersion: '2.0.0'`, đồng trọng số, bỏ trần 79%) trả thẳng `matched` (`201`). Các phiên `extracting`/`matching` bị treo quá 3 phút được tự động chuyển về trạng thái lỗi khi truy vấn để cho phép bấm `/retry`.
- `GET /job-matching/analyses`: Xem lịch sử các phiên phân tích có phân trang (`limit` 1..50 mặc định 20, `offset` >= 0) (`200`).
- `GET /job-matching/analyses/:id`: Xem chi tiết bản chụp toàn văn CV/JD (`cvSnapshot.rawText`, `cvSnapshot.uploadedCvId`, `jobDescription.rawText`), danh sách yêu cầu, bằng chứng trích dẫn, kết quả điểm và gợi ý Skill Gap (`200`).
- `POST /job-matching/analyses/:id/retry`: Thử lại bước đang gặp lỗi (`extraction_failed` — nếu thành công và tương thích sẽ chấm điểm thẳng; hoặc `matching_failed`, `FR-JM-30`) (`200`).
- `POST /job-matching/analyses/:id/skill-gap`: Sinh hoặc cập nhật gợi ý cải thiện trình bày CV và lộ trình học tập kèm tài liệu chính thống trên phiên đã `matched` (`UC-JM-03`). Lỗi ở bước này được cô lập riêng (`generationStatus: 'failed'`), không làm thay đổi `matching_results` (`200`).

### Cấu hình AI Multi-Provider & Skill Gap RAG

Xem mẫu đầy đủ tại [.env.example](.env.example):

- `LLM_PROVIDER`: Công tắc chọn nhà cung cấp AI phía máy chủ (`deepseek` mặc định | `gemini` | `auto`). Khi đặt `auto`, hệ thống ưu tiên `DeepSeekProvider` và tự động fallback sang `GeminiProvider` (xóa `options.model` riêng của DeepSeek để dùng `GEMINI_MODEL`) nếu DeepSeek lỗi hoặc chưa cấu hình.
- Cấu hình Gemini: `GEMINI_API_KEY`, `GEMINI_BASE_URL` (mặc định `https://generativelanguage.googleapis.com/v1beta/models`), `GEMINI_MODEL` (mặc định `gemini-2.5-flash`).
- Cấu hình DeepSeek (OpenAI-compatible `POST ${DEEPSEEK_BASE_URL}/chat/completions` với `response_format: { type: 'json_object' }`): `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL` (mặc định `https://api.deepseek.com`), `DEEPSEEK_MODEL` (mặc định `deepseek-flash`), cùng hai biến tùy chọn `DEEPSEEK_THINKING` (mặc định `disabled` để giữ `temperature: 0`; khi `enabled` sẽ tự nâng `max_tokens >= 16384`) và `DEEPSEEK_REASONING_EFFORT` (mặc định `low` khi bật thinking). Khóa API và URL tùy chỉnh luôn được lọc ẩn trong log/lỗi; xem hướng dẫn chi tiết tại [docs/deepseek-api.md](docs/deepseek-api.md).
- `SKILL_GAP_RAG_URL`: URL dịch vụ RAG/Qdrant (`POST ${SKILL_GAP_RAG_URL}/resources/search`). Khi để trống, `AdaptiveLearningResourceProvider` tự động dùng danh mục tài liệu chính thống đã kiểm chứng cục bộ. Có thể kết hợp thêm `SKILL_GAP_RAG_API_KEY` (gửi qua header `X-API-Key`) và `SKILL_GAP_RAG_TIMEOUT_MS` (mặc định `15000`, khuyên dùng `30000` khi chạy qua Colab tunnel; tự động gắn `ngrok-skip-browser-warning: true` nếu URL là ngrok).

## Đồng bộ Supabase về PostgreSQL local

Sao chép [.env.example](.env.example) thành `.env` trong thư mục backend và điền thông tin PostgreSQL nguồn, đích. Trên macOS hoặc Linux, chạy [database/scripts/pull_local.sh](database/scripts/pull_local.sh) từ thư mục backend bằng `./database/scripts/pull_local.sh`. Script cần Python 3 và các lệnh `pg_dump`, `pg_restore`, `psql`. Trên Windows, dùng [bản PowerShell](database/scripts/pull_local.ps1). Xem thêm cấu trúc migration và tài liệu CSDL tại [database/README.md](database/README.md).

Script shell nạp lại schema `public` trong database local `hireus`. Lần đầu, script tạo database và bảng đánh dấu nếu database chưa tồn tại. Những lần sau, script kiểm tra dấu này trước khi thay dữ liệu.

## Kiểm tra

```bash
npm run build
npm test -- --runInBand
DB_TARGET=local npm run test:e2e -- --runInBand
```

- `npm test -- --runInBand`: Chạy toàn bộ unit test (`kb-loader.service.spec.ts`, `scorer.spec.ts`, `postprocessor.spec.ts`, `pdf-reader.service.spec.ts`, `cv-matcher.service.spec.ts`, `skill-gap.service.spec.ts`, `llm.provider.spec.ts`, `learning-resource.provider.spec.ts`).
- `DB_TARGET=local npm run test:e2e -- --runInBand`: Chạy E2E test (`test/job-matching.e2e-spec.ts`) nối PostgreSQL local `hireus` với mock `LLM_PROVIDER`, `STORAGE_PROVIDER`, `LEARNING_RESOURCE_PROVIDER` và `SUPABASE_TOKEN_VERIFIER`.

## Cấu trúc chính

- `src/main.ts`: bootstrap ứng dụng NestJS, bật `ValidationPipe`, `CORS` và đọc `PORT`.
- `src/app.module.ts`: root module, nạp `ConfigModule`, `AuthModule`, `DatabaseModule` và `JobMatchingModule`.
- `src/database/`: `DatabaseModule` và `DatabaseService` quản lý connection pool PostgreSQL (`local` hoặc `supabase`).
- `src/auth/`: `AuthModule`, `SupabaseAuthGuard` và decorator `@CurrentUser()` xác thực Supabase JWT / dev header.
- `src/job-matching/`: phân hệ Job Matching & Skill Gap (`domain/`, `dto/`, `providers/`, `repositories/`, `services/`, `data/kb/`, `job-matching.controller.ts`, `job-matching.module.ts`).
- `src/app.controller.ts`: controller mặc định cho `GET /`.
- `src/app.service.ts`: service mặc định trả lời controller.
- `database/`: chứa `migrations/`, `scripts/` và `docs/` (xem [database/README.md](database/README.md)).
- `tools/skill-gap-rag/`: dịch vụ FastAPI + Qdrant RAG độc lập phục vụ tìm kiếm tài liệu học tập Skill Gap (kèm notebook chạy trên GPU Google Colab, xem [tools/skill-gap-rag/README.md](tools/skill-gap-rag/README.md)).
- `nest-cli.json` (`compilerOptions.assets`): cấu hình tự động sao chép toàn bộ tệp dữ liệu Knowledge Base (`.json`, `.md`) trong `src/job-matching/data/` sang `dist/` khi biên dịch (`"include": "job-matching/data/**/*"`) và tự đồng bộ lại ngay khi chỉnh sửa trong chế độ `npm run start:dev` (`"watchAssets": true`).
- `test/`: cấu hình và test end-to-end (bao gồm `test/job-matching.e2e-spec.ts`).
