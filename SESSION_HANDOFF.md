# HireUS Backend — Session Handoff

## Trạng thái mới nhất — Pre-Integration Git Readiness (19/12/2026)

- **Stage 9.2, 9.3, 9.4:** `REMOTE VERIFIED` (Supabase `vnweiekdhponsnfwgurk.supabase.co`).
- **Stage 9.5:** `FULLY REAL VERIFIED` (đã đóng cả `ISOLATION-CV-01` và `CV-CONFLICT-409` trên production build `next start` + Backend `dist/main.js`).
- **Migration `003` / `004` / `004b`:** đã áp dụng và xác minh trên remote.
- **Migration `005` (`database/migrations/005_cross_module_cv_fks_optional.sql`):** chưa triển khai.
- **ATS-01 đến ATS-04:** hoàn thành chức năng và local production acceptance (Frontend `POST /api/cv-builder/export-pdf`, Inter Static TTF, Playwright/Chromium `chromiumSandbox: true`; giữ nguyên `isAtsFriendly = null`).
- **Linux sandbox verification:** `BLOCKED` (máy local chưa cài Docker; chưa kiểm chứng sandbox trên Linux container đích).
- **Cross-module Integration:** `WAITING FOR MEMBER SOURCE` (Hoàng và Dũng chưa push source mới nhất của VMI / Job Matching tích hợp; lưu ý `D:\Backend` `origin/main` đã đi trước local `a4f9a7e` **13 commits** tại `1ff37f6`, gồm `src/auth/*`, `src/database/*`, `001`/`002` — cần đối chiếu và hợp nhất cẩn thận trước khi merge).
- **Kết quả kiểm thử xác nhận:**
  - Frontend: **36 files / 311 tests PASS**.
  - Backend: **106 unit tests**, **49 HTTP E2E tests**, **15 PostgreSQL local scenarios PASS**.
- **Lưu ý Git Readiness:** chưa commit/push; giữ nguyên toàn bộ working tree chờ review kế hoạch commit, bảo vệ `.tmp-seekerbot-edge-profile/` / `output/` / `*.zip` / `.env*` và xử lý xung đột `origin/main`.

---

## Trạng thái trước đó — Stage 9.3 Final Acceptance sau Migration 004b (`REMOTE VERIFIED` 14/12/2026 tối)

- **Toàn bộ 3 phân hệ Persistence Backend Stage 9.2, 9.3 và 9.4 đã `REMOTE VERIFIED` trên Supabase project `vnweiekdhponsnfwgurk.supabase.co`:**
  - **Xác minh read-only trên remote sau khi DB owner chạy `004b`:**
    - `public.update_cv_with_document`: `owner = postgres`, `prosecdef = true`, `proconfig = ["search_path=\"\""]`, `has_p0001 = true`, `still_has_40001 = false`, quyền `EXECUTE` chỉ cấp cho `authenticated` (đã thu hồi `PUBLIC`, `anon`, `service_role`).
    - `public.is_valid_cv_document_v1`: `owner = postgres`, `prosecdef = false`, `proconfig = ["search_path=\"\""]`, `has_pretty_spaces = true`, `has_200000 = true`.
    - `public.create_cv_with_document` & `public.delete_owned_cv`: `owner = postgres`, `prosecdef = true`, `proconfig = ["search_path=\"\""]`, quyền `EXECUTE` chỉ cấp cho `authenticated`.
  - **Stage 9.3 CV Persistence — `REMOTE VERIFIED` (`npm run test:integration:cv` `EXIT=0` PASS):**
    - Đủ 9 nhóm kiểm thử chạy thật qua `http://localhost:3001` (`dist/main.js`) + `vnweiekdhponsnfwgurk.supabase.co` với 2 tài khoản test A/B:
      1. Auth Guard `401` (`GET /api/v1/cv-templates`, `GET /api/v1/cvs`) & đăng nhập Supabase Auth A/B.
      2. Catalog `GET /api/v1/cv-templates` (`200`), đủ 3 mã active với `isAtsFriendly = null`.
      3. Empty CV (`201`), Full CV (`201`), `GET` deep semantic JSONB round-trip (`200`), `GET /api/v1/cvs` (`200`), `PATCH` đổi template + nội dung (`200`).
      4. **Optimistic Concurrency Conflict (sau `004b`):** `PATCH` gửi `expectedUpdatedAt` cũ trả **`HTTP 409 CV_REVISION_CONFLICT` trong `559 ms`** (không timeout), `GET` lại (`200`) xác nhận tiêu đề/mẫu/revision/nội dung giữ nguyên v2.
      5. `POST` template không tồn tại trả `400 CV_TEMPLATE_INVALID`.
      6. Cross-user isolation: User B `GET`/`PATCH`/`DELETE` CV của User A đều trả `404 CV_NOT_FOUND`; `GET` lại xác nhận CV của A nguyên vẹn.
      7. Direct PostgREST & Direct RPC security: `403` cho `INSERT/PATCH/DELETE` trực tiếp `cvs` & `PATCH/DELETE` `cv_documents`, PostgREST RLS trả `[]` cho User B, direct RPC `update_cv_with_document` trả `[]` và `delete_owned_cv` trả `false` cho User B, direct RPC `create_cv_with_document` trả `400` cho 4 payload sai contract; CV của A nguyên vẹn.
      8. **Biên dung lượng `200.000` và `200.001` UTF-8 bytes với Unicode tiếng Việt đa byte:**
         - JS `.length = 159.717` UTF-16 code units (`< 200.000`), `JSON.stringify` UTF-8 gọn = `200.000` / `200.001` bytes, PostgreSQL `jsonb::text` thực đo = `200.423` bytes (gồm `423` khoảng trắng cấu trúc sau `:` và `,`, trừ `v_pretty_spaces` về `200.000`).
         - Qua Backend API: `200.000` bytes trả **`201`**, `GET` round-trip **`200`** giữ nguyên `200.000` bytes tiếng Việt có dấu; `200.001` bytes trả **`400 VALIDATION_ERROR`**.
         - Qua Direct PostgREST RPC (dùng `node:https` IPv4 `agent: false` tránh `ECONNRESET` socket pool khi upload 200 KB): `200.000` bytes JSON gọn trả **`200`**, mở lại `GET` (`200`) và lưu lại `PATCH` (`200`) qua Backend API thành công; `200.001` bytes JSON gọn trả **`400`**.
      9. **Cleanup:** Đã xóa và xác nhận `404` cho đủ **4 UUID CV test** (`3bded2bc-c070-4c03-9951-f0daf366da53`, `4d285953-5ce1-4849-8c9e-c89a8dff0a8d`, `af3da20d-e2f6-4be6-bfe6-4bc5e4a01dd1`, `8d40958f-7e6e-49d0-b500-606c3853aaba`). Kiểm tra PostgreSQL remote read-only sau cùng xác nhận `cvs_count = 0`, `cv_documents_count = 0`, `user_achievements_count = 0`, `public_users_count = 2`, `non_idle_count = 0`, và đã xóa sạch `SUPABASE_CV_TEST_ALLOW_MUTATION` (`MUTATION_ENV_COUNT = 0`).
- **Cập nhật kèm trong đợt nghiệm thu cuối:**
  - [`scripts/verify-cv-integration.mjs`](scripts/verify-cv-integration.mjs), [`test/cv.e2e-spec.ts`](test/cv.e2e-spec.ts), [`database/tests/verify-migrations-local.mjs`](database/tests/verify-migrations-local.mjs), [`contracts/cv-v1.md`](contracts/cv-v1.md), `SESSION_HANDOFF.md`, `output/HireUS_Development_Context.md`.
  - Quality gates cục bộ sau lần sửa code cuối (`test/cv.e2e-spec.ts` & `verify-migrations-local.mjs`): `npm run build` PASS; Jest Unit **16 suites / 106 tests PASS**; HTTP E2E **5 suites / 49 tests PASS**; PGlite [`database/tests/verify-migrations-local.mjs`](database/tests/verify-migrations-local.mjs) **15/15 PASS**; `node --check scripts/verify-cv-integration.mjs` PASS.
- **Bàn giao đóng Stage 9.5 & các bước còn lại:**
  1. **Frontend (`D:\Frontend`)** nay đã đủ điều kiện nghiệm thu kịch bản xung đột revision 2 tab (`409 CV_REVISION_CONFLICT`) trên trình duyệt thật và đóng **Stage 9.5**.
  2. Công việc còn lại của phân hệ: khắc phục lỗ hổng ATS PDF (`FR-CV-22` — chuyển từ raster `html2canvas` sang text-selectable PDF), tích hợp liên phân hệ (VMI `CvProvider` & Job Matching `005_cross_module_cv_fks_optional.sql` khi chốt cơ chế ownership snapshot), và Stage 10 Final QA / PA04 re-acceptance.

---

## Trạng thái trước đó — Nghiệm thu thật Stage 9.2–9.4 & Hotfix 40001 PostgREST (14/12/2026)

- **Tổng kết nghiệm thu thật 2 tài khoản (`khoa.qa.a` / `khoa.qa.b`, mật khẩu không lưu/không in) trên `vnweiekdhponsnfwgurk.supabase.co`:**
  - **Stage 9.2 Auth/Profile — `REMOTE VERIFIED`:**
    - `npm run test:integration:supabase` ([`scripts/verify-profile-integration.mjs`](scripts/verify-profile-integration.mjs)) đạt **`EXIT=0` PASS**: `401` khi thiếu/sai token, Supabase Auth A & B, `RLS users`, từ chối `400` cho `ownerId` và `phone > 30`, `PATCH fullName`, `PATCH phone`, `PATCH` nguyên tử cả 2 trường, **`RLS user_profiles`**, PostgREST chặn tự `PATCH public.users.job_preferences`, User B bị chặn `PATCH` chéo `users` và `user_profiles` của A, khôi phục Profile User A + `GET` xác nhận.
    - [`scripts/verify-profile-readonly.ps1`](scripts/verify-profile-readonly.ps1) đã sửa lỗi `ConvertFrom-PostgrestArray` trên PowerShell 5.1; lần chạy trước `PATCH` xác minh `401`, Auth A/B, `GET /api/v1/me/profile` và `RLS users` (`BLOCKED RLS user_profiles` vì trước `PATCH` chưa có hàng `user_profiles`, phần này đã được `test:integration:supabase` nghiệm thu).
  - **Stage 9.4 Achievement Persistence — `REMOTE VERIFIED`:**
    - `npm run test:integration:achievement` ([`scripts/verify-achievement-integration.mjs`](scripts/verify-achievement-integration.mjs)) đạt **`EXIT=0` PASS**: tạo tối thiểu, tạo đầy đủ GitHub metadata, list/filter/detail, `PATCH` từng phần + bảo toàn metadata, `400` validation, `DELETE 204/404`, cách ly User A/B qua API + PostgREST RLS + chặn `PATCH updated_at`, độc lập snapshot với CV thật trong Supabase, và dọn sạch bản ghi test.
  - **Stage 9.3 CV Persistence — `PARTIALLY REMOTE VERIFIED (BLOCKED ON STEP 5: 409 CV_REVISION_CONFLICT)`:**
    - [`scripts/verify-cv-integration.mjs`](scripts/verify-cv-integration.mjs) PASS các bước 1–4 (`401`, catalog 3 mẫu `isAtsFriendly = null`, Empty CV `201`, Full CV `201`, `GET` deep semantic JSONB round-trip, liệt kê CV, `PATCH` đổi template + nội dung `200`) và **timeout (>15s / >30s)** tại bước 5 (`PATCH` với `expectedUpdatedAt` cũ kích hoạt `409 CV_REVISION_CONFLICT`).
    - Đã chạy kiểm thử trực tiếp các bước 6, 7, 8 trên Supabase thật + `http://localhost:3001`: bước 6 `POST` template không tồn tại trả `400 CV_TEMPLATE_INVALID`; bước 7 User B `GET`/`PATCH`/`DELETE` CV User A đều trả `404 CV_NOT_FOUND` và CV A nguyên vẹn; bước 8 PostgREST trả `HTTP 403` chặn `INSERT/PATCH/DELETE cvs` & `PATCH/DELETE cv_documents`, PostgREST RLS `[]` cho User B, direct RPC `update_cv_with_document` trả `[]` & `delete_owned_cv` trả `false` cho User B, direct RPC `create_cv_with_document` trả `HTTP 400` chặn 4 payload sai contract (ID trùng trong section, ID dài `129`, ID chỉ khoảng trắng, khóa thừa `personalInfo`), cùng dọn sạch CV (`DELETE 204` + `GET 404`).
    - **Nguyên nhân gốc của lỗi bước 5 (`40001`):** Đã đọc read-only `pg_get_functiondef('public.update_cv_with_document')` trên remote: hàm đang chạy từ `004` ném `ERRCODE = '40001'` (`serialization_failure`), nên PostgREST (`hasql-transaction`) tự retry vô hạn đến timeout.
- **Sửa lỗi gốc ở local & gói bản vá review-only (CHƯA chạy DDL lên remote):**
  - Tạo [`database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql`](database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql) (review-only cho DB owner): đổi `update_cv_with_document` từ `'40001'` sang `'P0001'` giữ thông điệp `'CV_REVISION_CONFLICT'` (`SECURITY DEFINER`, `SET search_path = ''`, chỉ `authenticated` có `EXECUTE`), đồng thời đồng bộ `is_valid_cv_document_v1` với biên `v_pretty_spaces <= 200000` bytes.
  - Cập nhật đồng bộ [`database/migrations/004_cv_builder_cluster1.sql`](database/migrations/004_cv_builder_cluster1.sql), [`src/cv/cv.repository.ts`](src/cv/cv.repository.ts), [`src/cv/cv.repository.spec.ts`](src/cv/cv.repository.spec.ts) (thêm regression test `P0001`), [`database/tests/verify-migrations-local.mjs`](database/tests/verify-migrations-local.mjs) (kịch bản 9 `P0001` và kịch bản 15 kiểm tra áp dụng `004b` đè lên `004`), [`database/MIGRATION_GUIDE_003_004.md`](database/MIGRATION_GUIDE_003_004.md), và fix `process.stdin.pause()` trong 3 integration `.mjs`.
- **Quality gates sau lần chỉnh cuối & kiểm tra DB sạch:**
  - `npm run build`: PASS; `npm test -- --runInBand`: **16 suites / 106 tests PASS**; `npm run test:e2e -- --runInBand`: **5 suites / 49 tests PASS**.
  - SQL local PGlite: `node --max-old-space-size=4096 database/tests/verify-migrations-local.mjs` **15/15 PASS**.
  - `node --check` 3 script `.mjs` & PowerShell AST `verify-profile-readonly.ps1`: `0` lỗi; port `3001` (`dist/main`) đang lắng nghe khỏe (`401` không token).
  - Kiểm tra remote read-only sau toàn bộ kiểm thử: `auth.users = 2` (đã confirm = `2`), `public.users = 2`, `users.full_name IS NOT NULL = 0`, `user_profiles = 1` (`phone IS NOT NULL = 0`), `cvs = 0`, `cv_documents = 0`, `user_achievements = 0`, `pg_stat_activity` non-idle = `0`, biến `SUPABASE_*_ALLOW_MUTATION` đã xóa sạch (`0`).
- **Bàn giao bước tiếp theo (cho DB owner & agent Frontend):**
  1. Gửi DB owner chạy [`database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql`](database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql) trong Supabase SQL Editor (`postgres`), rồi chạy SQL xác minh ở mục 5.6 của [`database/MIGRATION_GUIDE_003_004.md`](database/MIGRATION_GUIDE_003_004.md).
  2. Chạy lại `npm run test:integration:cv` (bật `SUPABASE_CV_TEST_ALLOW_MUTATION=true` rồi xóa ngay trong `finally`) để xác nhận Stage 9.3 đạt `EXIT=0` (`REMOTE VERIFIED` đủ 8 bước).
  3. **Agent Frontend (`D:\Frontend`)** có thể nghiệm thu browser thật ngay cho Auth SSR, Profile Auto-fill thật, Achievement CRUD & độc lập snapshot, và các luồng CV tạo/lưu/mở/sửa/đổi mẫu/xóa/cách ly 2 tài khoản trên `vnweiekdhponsnfwgurk`; riêng kịch bản 2 tab gây `409 CV_REVISION_CONFLICT` (`verify-tc-cv-01-real.mjs` phần conflict nếu có) chạy sau khi DB owner áp dụng `004b`.

---

## Trạng thái trước đó — Post-Migration Remote Catalog Audit & Runtime JWKS Smoke (14/12/2026 tối)

- **Xác minh Post-Migration chỉ đọc trên Supabase PostgreSQL `vnweiekdhponsnfwgurk.supabase.co` (`BEGIN TRANSACTION READ ONLY; ... ROLLBACK;`):**
  - **Migration `003` và `004` ĐÃ ĐƯỢC ÁP DỤNG (REMOTE VERIFIED READ-ONLY):**
    - Có đủ 8 bảng liên quan (`users`, `user_profiles`, `cv_templates`, `cvs`, `cv_documents`, `user_achievements`, `cv_snapshots`, `interview_sessions`); toàn bộ đều bật `rowsecurity = true`.
    - Đúng toàn bộ cột/kiểu/PK/FK/CHECK (`user_profiles.phone varchar(30)`, `user_achievements.item_type` & `personal_contribution` nullable), 3 seed `cv_templates` (`modern-clean`, `engineering-project-focused`, `harvard-classic`) đều `is_ats_friendly = null`, `is_active = true`.
    - Đúng RLS policies và grants: `authenticated` **chỉ có `SELECT`** trên `cvs`, `cv_documents`, `cv_templates`; trên `public.users` chỉ có `UPDATE (full_name)` (không có quyền ghi `job_preferences`); trên `user_profiles` và `user_achievements` có column-level `INSERT`/`UPDATE` loại trừ `created_at`/`updated_at`.
    - Đủ 2 deferred constraint triggers (`trg_cvs_require_document`, `trg_cv_documents_prevent_orphan_parent` với `tgdeferrable = true`, `tginitdeferred = true`) và 2 trigger `trg_*_updated_at` bảo vệ `created_at`.
    - Đủ 9 hàm (`cv_set_updated_at`, `update_own_profile`, `is_valid_cv_document_v1`, `cv_documents_guard_write`, `cv_enforce_document_on_parent_insert`, `cv_prevent_orphan_parent_on_doc_delete`, `create_cv_with_document`, `update_cv_with_document`, `delete_owned_cv`) đều có `owner = postgres`, `search_path = ""`, đúng `SECURITY DEFINER` và `EXECUTE` chỉ cho `authenticated` đối với 3 CV RPC.
    - `005_cross_module_cv_fks_optional.sql` chưa áp dụng (không nằm trong đợt Stage 9.2–9.4).
  - **1 điểm lệch nhẹ (non-blocking) phát hiện trên remote:** Hàm `public.is_valid_cv_document_v1(jsonb)` đang chạy trên remote là bản từ đợt `backend-final-review-20261214.zip` (chặn `octet_length(p_content::text) > 210000`, đã có `v_seen_ids` và kiểm tra whitespace/khóa thừa), **chưa** có bản vá `v_pretty_spaces <= 200000` của đợt Stage 9.5A–9.5B. Không tự chạy DDL sửa remote; chỉ báo DB owner cân nhắc đồng bộ nếu muốn khóa chặt biên `200.000` bytes giữa RPC trực tiếp và Backend.
- **Kiểm tra Runtime Backend & Live Supabase Auth/JWKS:**
  - Đã nâng cấp [`scripts/verify-achievement-integration.mjs`](scripts/verify-achievement-integration.mjs) (chuẩn hóa `API_BASE_URL` mặc định `http://localhost:3001` để khớp bind IPv6 `::1` trên Windows, in UUID test để đối chiếu cleanup, kiểm tra metadata preservation khi `PATCH`, chặn `updated_at` trên PostgREST, xác nhận `404` sau khi xóa) và `node --check` PASS.
  - `npm run build` PASS; khởi chạy `dist/main.js` kiểm tra với live JWKS của `vnweiekdhponsnfwgurk`: `GET /` `200`, cả 4 nhóm endpoint `/api/v1/me/profile`, `/api/v1/cv-templates`, `/api/v1/cvs`, `/api/v1/achievements` đều trả `401 UNAUTHENTICATED` với request thiếu token hoặc JWT sai chữ ký (không lỗi `503`). Phát hiện có sẵn listener `node` PID `10148` ở `::1:3001` đã có route `/api/v1/achievements` (`401`).
- **Trạng thái Nghiệm thu 2 tài khoản thật (Stage 9.2 / 9.3 / 9.4):**
  - **CHƯA CHẠY (BLOCKED):** Trên remote `auth.users = 0` và `public.users = 0` (chưa có 2 tài khoản test chuyên dụng A/B, cần tạo trên Supabase Auth Dashboard và người dùng tự nhập credentials qua terminal khi cho phép chạy mutation tests).

---

## Trạng thái trước đó — Stage 9.4 Achievement Persistence Backend & FE Race/Integration Handoff (14/12/2026)

- **Đã triển khai hoàn chỉnh Backend Stage 9.4 (tương thích nguyên bản `004_cv_builder_cluster1.sql`, KHÔNG sửa `004`):**
  - Contract API: [`contracts/achievements-v1.md`](contracts/achievements-v1.md) (`1.0.0-proposed`, đã cập nhật [`contracts/README.md`](contracts/README.md)).
  - Module NestJS [`src/achievement/`](src/achievement/achievement.module.ts) đã đăng ký vào [`src/app.module.ts`](src/app.module.ts):
    - Endpoints (đều gắn `SupabaseAuthGuard`, chỉ dùng user-scoped `createUserClient(accessToken)` giữ nguyên RLS, không dùng `service_role`, không trả `user_id`): `GET /api/v1/achievements` (filter `itemType`, `sourceType`), `GET /api/v1/achievements/:id`, `POST /api/v1/achievements`, `PATCH /api/v1/achievements/:id`, `DELETE /api/v1/achievements/:id`.
    - Chuẩn hóa & validation đồng bộ `004`: chỉ bắt buộc `title` (`1..255` Unicode code points, không chỉ khoảng trắng); `description` mặc định `""` (`<= 5000`); `sourceType` mặc định `"manual"`; `techStack` trim/dedup (`<= 50` mục, mỗi mục `<= 50` code points); `itemType` và `personalContribution` giữ `null` theo form FE tối giản (không tự sinh đóng góp giả hoặc sao chép từ `repoDescriptionRaw`); `githubRepoUrl` bắt buộc khi `sourceType === "github"` (`http`/`https`); `startDate`/`endDate` đúng lịch `YYYY-MM-DD` và `endDate >= startDate` trên cả `POST` và `PATCH` hợp nhất; xóa trường nullable bằng `null`, từ chối `null` cho trường non-nullable (`title`, `description`, `sourceType`, `techStack`).
    - Độc lập snapshot (`BR-CV-05`): sửa/xóa bản ghi `user_achievements` không thay đổi `cv_documents.content.achievements`.
  - Script nghiệm thu thật 2 tài khoản: [`scripts/verify-achievement-integration.mjs`](scripts/verify-achievement-integration.mjs) và lệnh `npm run test:integration:achievement` trong [`package.json`](package.json).
- **Đối chiếu schema `004` (không sửa `004` đã gửi DB owner) & điểm chờ nhóm duyệt:**
  - Các quyết định trong `004`: `user_achievements.item_type` & `personal_contribution` nullable, `GRANT INSERT/UPDATE` theo cột loại trừ `created_at`/`updated_at`, trigger `trg_user_achievements_updated_at` bảo vệ `created_at` bất biến.
  - Đề xuất tùy chọn cho vòng rà soát sau (hiện Backend đã kiểm tra ở tầng Service/DTO): cân nhắc bổ sung `CHECK (source_type <> 'github' OR github_repo_url IS NOT NULL)` và giới hạn ký tự `description <= 5000` ở DB nếu nhóm thống nhất khóa cứng tại tầng PostgreSQL.
- **Phát hiện race condition & account switching ở Frontend (`D:\Frontend` — KHÔNG tự sửa trong phiên Backend, bàn giao cho agent FE):**
  1. `D:\Frontend\src\lib\auth\auth-provider.tsx` (`getAccessToken` dòng 153–190): hai request gọi `refreshSession()` song song chưa có single-flight promise, dễ thất bại khi Supabase bật refresh-token rotation.
  2. `D:\Frontend\src\lib\auth\auth-provider.tsx` (`notifySessionExpired` dòng 277–283): chưa nhận `expectedAccountEpoch` / `failedAccessToken`, có thể đánh dấu hết phiên nhầm sau khi người dùng đã chuyển tài khoản hoặc một request khác vừa refresh thành công.
  3. `D:\Frontend\src\features\cv-builder\components\cv-builder-workspace.tsx` (dòng 119): `assistantScopeKey` chưa kèm ranh giới tài khoản/persistence mode nên `CvAiAssistantPanel` cần thêm `${persistenceMode}:${auth.user?.id ?? "guest"}` để hủy mọi request SeekerBot đang chạy ngay khi đổi user.
  4. `D:\Frontend\src\features\cv-builder\components\cv-builder-dashboard.tsx`: `deleteCvRecord()` (dòng 491–509) cần kiểm tra `requestVersionRef`/`accountEpoch` sau `await`; tab Achievement (dòng 215–241, 311–410) hiện mới dùng `achievementStorageEnabled` cục bộ, cần gắn `persistenceMode` + `accountEpoch` + `createAchievementHttpRepository` ở bước tích hợp FE kế tiếp.
- **Kết quả kiểm tra sau lần chỉnh cuối (14/12/2026):**
  - **Mock verified:** `npx tsc --noEmit --incremental false` PASS; `npm run build` PASS; Jest Unit **16 suites / 106 tests PASS** (gồm `achievement.service.spec.ts`, `achievement.repository.spec.ts`); HTTP E2E **5 suites / 49 tests PASS** (gồm `test/achievement.e2e-spec.ts`); `git diff --check` PASS.
  - **SQL local verified (PGlite WASM PostgreSQL):** `verify-migrations-local.mjs` **14/14 kịch bản PASS** (gồm kịch bản 14 kiểm tra `user_achievements` CRUD, column-level grants, `CHECK`, RLS 2 user và độc lập snapshot CV trên `004` nguyên bản).
  - **Static check:** `node --check scripts/verify-achievement-integration.mjs` PASS.
  - **Remote verified:** **CHƯA CHẠY** — chờ DB owner áp dụng `003` và `004` trên `vnweiekdhponsnfwgurk.supabase.co` trước khi chạy `test:integration:supabase`, `test:integration:cv`, `test:integration:achievement` và `verify-tc-cv-01-real.mjs`.

---

## Trạng thái trước đó — Đồng bộ Validation cuối & Tích hợp Frontend Stage 9.5A–9.5B (14/12/2026)

- **Hoàn thiện 2 điểm validation cuối trước migration (Backend ↔ PostgreSQL):**
  - **Dung lượng `CvDocument` (`200.000` UTF-8 bytes JSON gọn):** Backend (`src/cv/cv.normalizer.ts`) kiểm tra đúng `200.000` bytes trên `JSON.stringify` gọn và [`src/common/configure-http.ts`](src/common/configure-http.ts) nâng `useBodyParser('json', { limit: '256kb' })` để payload 200 KB không bị Express default `100kb` chặn `413`; PostgreSQL [`database/migrations/004_cv_builder_cluster1.sql`](database/migrations/004_cv_builder_cluster1.sql) giữ guard DoS `210.000` bytes và kiểm tra chính xác `octet_length(p_content::text) - v_pretty_spaces <= 200000`.
  - **Độ dài `id` Unicode code points (`1..128`):** [`src/cv/cv.dto.ts`](src/cv/cv.dto.ts) (`MaxCodePointLength(128)`) và [`src/cv/cv.normalizer.ts`](src/cv/cv.normalizer.ts) (`Array.from(entry.id).length > 128`) đếm theo Unicode code points khớp hoàn toàn với `length(id)` của PostgreSQL cho cả emoji ngoài BMP (`'🚀'.repeat(128)` pass, `129` fail).
  - Đã cập nhật [`contracts/cv-v1.md`](contracts/cv-v1.md), [`database/MIGRATION_GUIDE_003_004.md`](database/MIGRATION_GUIDE_003_004.md), [`src/cv/cv.repository.spec.ts`](src/cv/cv.repository.spec.ts), [`test/cv.e2e-spec.ts`](test/cv.e2e-spec.ts) và [`database/tests/verify-migrations-local.mjs`](database/tests/verify-migrations-local.mjs).
- **Stage 9.5A–9.5B (Frontend `D:\Frontend`):** Đã hoàn tất tích hợp Supabase Auth SSR + `@supabase/ssr`, trang `/login` + `/auth/callback`, `createHttpCvRepository`, `createCvProfileHttpAdapter`, Bearer JWT cho SeekerBot, Dashboard + Workspace save/open/delete + `409 CV_REVISION_CONFLICT` + isolation khi đăng xuất/đổi tài khoản, cùng kịch bản `D:\Frontend\scripts\verify-tc-cv-01-real.mjs` (chi tiết trong `D:\Frontend\SESSION_HANDOFF.md`).
- **Kết quả kiểm tra sau lần chỉnh cuối (14/12/2026):**
  - **Backend (Mock verified):** `npx tsc --noEmit --incremental false` PASS; `npm run build` PASS; Jest Unit **14 suites / 97 tests PASS**; HTTP E2E **4 suites / 46 tests PASS**; `git diff --check` PASS.
  - **SQL local verified (PGlite WASM PostgreSQL):** `verify-migrations-local.mjs` **13/13 kịch bản PASS** (gồm round-trip biên chính xác `200.000` bytes và Unicode `'🚀'.repeat(128)`).
  - **Frontend (`D:\Frontend`, Mock/Build verified):** `tsc` PASS; `eslint` PASS; Vitest **27 files / 256 tests PASS**; `next build` PASS; `node --check scripts/verify-tc-cv-01-real.mjs` PASS; `git diff --check` PASS.
  - **Remote verified:** Chỉ mới xác minh read-only catalog/Auth/JWKS trên `vnweiekdhponsnfwgurk.supabase.co`; **chưa chạy migration `003`/`004` remote** và **chưa chạy nghiệm thu thật 2 tài khoản (`verify-profile-*`, `verify-cv-*`, `verify-tc-cv-01-real.mjs`)**.

---

## Trạng thái trước đó — Pre-Migration Hardening, SQL Local Tests & Stage 9.2/9.3 Readiness (14/12/2026)

- **Tài liệu tổng hợp & hướng dẫn migration:** Xem [`output/HireUS_Development_Context.md`](output/HireUS_Development_Context.md) và [`database/MIGRATION_GUIDE_003_004.md`](database/MIGRATION_GUIDE_003_004.md).
- **Cập nhật Supabase configuration & xác minh PostgreSQL catalog (read-only):**
  - Đã đồng bộ đúng 2 biến `SUPABASE_URL` và `SUPABASE_PUBLISHABLE_KEY` trong `D:\Backend\.env` từ `D:\Backend\database\.env` sang project đang hoạt động **`vnweiekdhponsnfwgurk.supabase.co`** (không sao chép secret key hay password DB; `GET /auth/v1/settings` và `GET /auth/v1/.well-known/jwks.json` trả HTTP `200`).
  - Đã tạo [`database/diagnostics/stage_9_2_9_3_catalog_preflight.sql`](database/diagnostics/stage_9_2_9_3_catalog_preflight.sql) và chạy `BEGIN TRANSACTION READ ONLY; ... ROLLBACK;` trực tiếp trên PostgreSQL remote `vnweiekdhponsnfwgurk`:
    - Xác nhận có **22 bảng** Cụm 0/2/3/4 (`public.users` có 4 cột `id`, `full_name`, `job_preferences`, `created_at` — không có `phone`; trigger `trg_jt_auth_user_created` trên `auth.users` đang hoạt động; `authenticated` chỉ có `SELECT` trên `users`, `cv_snapshots`, `interview_sessions`).
    - Xác nhận dữ liệu không chứa PII: `users = 0`, `cv_snapshots = 0`, `interview_sessions = 0` (không có orphan `source_cv_id`), và chưa có `supabase_migrations.schema_migrations`.
    - Chưa có 5 bảng thuộc phạm vi Khoa (`user_profiles`, `cv_templates`, `cvs`, `cv_documents`, `user_achievements`) và 4 RPC mới; chưa chạy DDL/DML lên remote.
- **Stage 9.2 Auth/Profile (đã hoàn tất vòng review cuối ở local/SQL, chờ DB owner duyệt & chạy `003`):**
  - Hardened [`database/migrations/003_user_profiles_auth_profile.sql`](database/migrations/003_user_profiles_auth_profile.sql): bổ sung khối `DO $preflight$` kiểm tra cấu trúc `public.users` (chặn nếu thiếu bảng hoặc đã có `users.phone`) và `user_profiles` (không ỷ lại `CREATE TABLE IF NOT EXISTS`), chuẩn hóa `phone varchar(30)` khớp PA03 Table 2, giữ `created_at` bất biến trong `cv_set_updated_at()`, cấp quyền theo cột loại trừ `created_at`/`updated_at`, từ chối gọi rỗng `update_own_profile` với `22023`.
  - Cập nhật [`src/profile/profile.dto.ts`](src/profile/profile.dto.ts) (`@MaxLength(30)`), [`contracts/auth-profile-v1.md`](contracts/auth-profile-v1.md), [`test/profile.e2e-spec.ts`](test/profile.e2e-spec.ts) (test biên 30/31 ký tự) và nâng cấp [`scripts/verify-profile-integration.mjs`](scripts/verify-profile-integration.mjs). Đã thêm UTF-8 BOM cho [`scripts/verify-profile-readonly.ps1`](scripts/verify-profile-readonly.ps1) để chạy sạch trên Windows PowerShell 5.1.
- **Stage 9.3 CV Persistence (đã hoàn tất vòng review cuối ở local/SQL, chờ DB owner duyệt & chạy `004`):**
  - Đồng bộ chặt chẽ validation SQL ↔ Backend: [`src/cv/cv.dto.ts`](src/cv/cv.dto.ts) (`@Matches(/\S/)` trên `id`), [`src/cv/cv.normalizer.ts`](src/cv/cv.normalizer.ts) (chặn `id` rỗng/trắng hoặc `> 128` ký tự), [`src/cv/cv.repository.ts`](src/cv/cv.repository.ts) (chỉ ánh xạ `CvTemplateInvalidError` khi `23503` hoặc `INVALID_TEMPLATE`), [`contracts/cv-v1.md`](contracts/cv-v1.md) (ghi rõ ngưỡng `200.000` bytes Backend vs `210.000` bytes `jsonb::text`).
  - Hardened [`database/migrations/004_cv_builder_cluster1.sql`](database/migrations/004_cv_builder_cluster1.sql):
    - Thêm `DO $preflight$` kiểm tra `users` và phát hiện lệch cột nếu bảng Cụm 1 đã tồn tại.
    - Thu hồi toàn bộ `INSERT, UPDATE, DELETE` trực tiếp trên `cvs` và `cv_documents` từ `PUBLIC, anon, authenticated`; 3 `SECURITY DEFINER` RPC (`create_cv_with_document`, `update_cv_with_document`, `delete_owned_cv`) cố định `SET search_path = ''`, kiểm tra `auth.uid()`, kiểm tra `user_id` tường minh, chỉ cấp `EXECUTE` cho `authenticated` (thu hồi từ `PUBLIC, anon, service_role`); thu hồi quyền gọi trực tiếp 3 trigger functions.
    - `is_valid_cv_document_v1()` kiểm tra đủ: `<= 210.000` bytes `jsonb::text`, không thừa thuộc tính ở root/`personalInfo`/item con, `<= 100` phần tử/section, mọi độ dài chuỗi khớp DTO, `id` dài `1..128`, `id !~ '[^[:space:]]'`, không trùng `id` trong cùng section; đặt tên tường minh `cv_documents_schema_version_v1` và `cv_documents_content_v1`.
    - Giữ 2 deferred constraint trigger (`DEFERRABLE INITIALLY DEFERRED`), `cv_templates.is_ats_friendly boolean DEFAULT NULL`, `user_achievements.item_type` & `personal_contribution` nullable.
  - Giữ [`database/migrations/005_cross_module_cv_fks_optional.sql`](database/migrations/005_cross_module_cv_fks_optional.sql) ở trạng thái **review-only tùy chọn (KHÔNG bắt buộc cho Stage 9.2–9.3 và chưa triển khai)**; ghi chú rõ cần thống nhất với Job Matching về cơ chế khóa ownership của các snapshot tạo mới trong tương lai.
  - Nâng cấp [`scripts/verify-cv-integration.mjs`](scripts/verify-cv-integration.mjs): deep semantic equality độc lập thứ tự khóa, kiểm tra `isAtsFriendly = null` của cả 3 mẫu, đối chiếu lại CV sau `409` và sau User B tấn công, kiểm tra direct PostgREST `INSERT/PATCH/DELETE` bảng và gọi RPC trực tiếp để kiểm tra ownership + document validation.
- **Bộ kiểm thử PostgreSQL cục bộ tái sử dụng & bằng chứng kiểm thử ngày 14/12/2026:**
  - **Mock verified:** `npx tsc --noEmit --incremental false` PASS; `npm run build` PASS; Jest unit **14 suites / 97 tests PASS**; HTTP E2E **4 suites / 46 tests PASS**.
  - **SQL local verified (PGlite WASM PostgreSQL):** Đã tạo [`database/tests/verify-migrations-local.mjs`](database/tests/verify-migrations-local.mjs) và chạy đạt **13/13 kịch bản PASS** (`001` → `002` → `003` → `004` → `005` + rerun, `SECURITY DEFINER` + grants audit, đồng bộ validation + `dist/cv/cv.normalizer.js` round-trip, đủ 8 vector bypass, `40001`, rollback `003`, `cv_snapshots` preserved, `005` chặn orphan, preflight schema-drift `003`/`004`).
  - **Static & diff checks:** `node --check` 3 file `.mjs` PASS; PowerShell AST `verify-profile-readonly.ps1` `0` lỗi; `git diff --check` PASS.
  - **Remote verified:** **Chỉ mới xác minh read-only catalog/OpenAPI/Auth settings/JWKS**. Chưa chạy `003`/`004` trên Supabase remote và chưa chạy 2-account integration tests (`test:integration:supabase`, `test:integration:cv`).
- **Việc tiếp theo:**
  1. Nhóm/DB owner chốt các điểm mở (`phone varchar(30)`, `is_ats_friendly NULL`, `user_achievements` nullable, RPC-only writes + ngưỡng `210.000` bytes, tách `005` để bàn riêng với Job Matching) và chạy **`003`** → **`004`** trên Supabase Dashboard (`vnweiekdhponsnfwgurk`), rồi chạy SQL xác minh post-migration trong [`database/MIGRATION_GUIDE_003_004.md`](database/MIGRATION_GUIDE_003_004.md).
  2. Tạo/xác nhận 2 tài khoản test đã confirm email → chạy `scripts/verify-profile-readonly.ps1`, `npm run test:integration:supabase`, `npm run test:integration:cv`.
  3. Sau khi Stage 9.2 và 9.3 đạt remote integration → Stage 9.4 (`AchievementModule`) → Stage 9.5 (FE Supabase Auth + HTTP adapters) → khắc phục ATS PDF text layer → Stage 10 Final QA.

## Trạng thái trước đó — Stage 9.2 Auth/Profile (04/12/2026)

- **Stage 9.2 CHƯA DONE.** Người dùng đã xác nhận thiết kế nguồn `users.full_name`,
  `user_profiles.phone`, login email từ Supabase Auth **được nhóm/database owner phê duyệt**
  trong phiên này. `contact_email` là email liên hệ riêng, chưa là field của API. Figma node
  `11:3` (`users` không có phone) và `11:28` (`user_profiles.phone`, `user_id` PK/FK) đã được
  đọc trực tiếp; Figma không chứng minh remote schema đã đổi.
- **REMOTE UNVERIFIED:** trình duyệt Supabase lỗi sandbox `helper_sandbox_lock_failed`; thử
  OpenAPI PostgREST read-only bằng Publishable Key thất bại `WebException` không có HTTP status.
  Không có DB connection URL trong `.env`. Người dùng đã nhận lời chạy
  `database/diagnostics/stage_9_2_schema_reconciliation.sql` trong SQL Editor và gửi kết quả.
  File chỉ SELECT metadata/cột/constraint/RLS/grants/trigger/index, không đọc hồ sơ cá nhân.
- Migration cũ `20261123110000_update_users_profile_fields.sql` thêm `users.phone` là ứng viên
  **superseded nếu chưa chạy**, được giữ nguyên để truy vết. Trạng thái đã áp dụng remote
  **UNKNOWN**. Không chạy DDL PA3 tổng thể, không tạo migration mới khi chưa có catalog thực.
  Nếu `users.phone` có dữ liệu, cần kiểm xung đột và backfill không ghi đè trước khi đổi API;
  không tự xóa cột. Việc áp dụng migration remote cần phê duyệt riêng.
- Backend **vẫn** dùng `users.full_name`/`users.phone` trong `ProfileRepository`; email lấy từ
  JWT đã xác minh. `GET/PATCH /api/v1/me/profile` và contract hiện tại chưa được refactor sang
  `user_profiles` vì schema remote/trigger/cơ chế tạo row chưa rõ. PATCH hai bảng sau này cần
  transaction/RPC và regression test thất bại một phần. Không có Profile bypass hoặc service-role.
- `scripts/verify-profile-readonly.ps1` nay nhận cổng loopback tùy chọn, nhập hai account bằng
  password che ký tự và kiểm trực tiếp RLS cả `users`/`user_profiles` theo self/cross row; thiếu
  bảng/hàng test thì báo BLOCKED. `scripts/verify-profile-integration.mjs` nay hỏi hai email và
  password trực tiếp, tự đăng nhập, không cần copy JWT và kiểm RLS `users` trước PATCH. Không
  chạy script mutation vì migration/test accounts/quyền ghi dữ liệu test chưa đủ.
- Kiểm tra phiên này: Jest **12 suites / 80 tests PASS**; HTTP E2E mock **3 suites / 37 tests
  PASS**; Nest build PASS; `npx tsc --noEmit --incremental false` PASS; cú pháp Node và
  PowerShell PASS; `git diff --check` PASS (cảnh báo CRLF/LF cũ). Nest local khởi động ở 3001,
  `GET /` = 200, GET Profile không token hoặc token sai = 401; process thử đã dừng. Không có Supabase Auth/GET/
  PATCH/RLS thật PASS và không có lint script.
- File phiên này: thêm diagnostic SQL và `output/HireUS_Stage_9_2_Completion_Report.md`; sửa
  hai harness test, `README.md`, `contracts/auth-profile-v1.md`, handoff này. Không sửa `src/`,
  migration cũ, Frontend, CNPM-Docs, Figma hay dữ liệu remote. Giữ toàn bộ thay đổi local cũ;
  không fetch/pull/merge/stage/commit/push/reset/clean/stash.
- **Tiếp theo:** nhận kết quả SQL Editor → đối chiếu catalog và dữ liệu phone bằng aggregate an
  toàn → soạn migration Auth/Profile review-only với preflight/backfill/RLS → chủ DB duyệt và
  cho phép áp dụng → refactor Profile repository/service/contract bằng transaction/RPC → Jest/E2E
  → hai tài khoản test đăng nhập, GET và RLS trực tiếp → xin phép riêng PATCH test, kiểm khôi phục.
  Xem [báo cáo chi tiết](output/HireUS_Stage_9_2_Completion_Report.md).

## Snapshot trước — Stage 9.2 Supabase Auth/Profile (2026-11-28)

- Auth/Profile đã có trong source: guard kiểm tra Supabase access token, current-user context,
  `GET /api/v1/me/profile`, `PATCH /api/v1/me/profile`, DTO validation và repository dùng
  Publishable Key cùng bearer token user. Không dùng Service Role Key; endpoint không nhận
  `userId` từ client.
- `.env` local có `SUPABASE_URL` và `SUPABASE_PUBLISHABLE_KEY`; không ghi giá trị key vào handoff.
  `SUPABASE_ANON_KEY` legacy không được cấu hình. `.gitignore` loại `.env` và vẫn cho phép
  `.env.example`.
- Migration `database/migrations/20261123110000_update_users_profile_fields.sql` được giữ ở trạng
  thái review-only, chưa áp dụng remote. Nó giả định `public.users`, RLS và SELECT policy
  `users_read_own` đã đúng; preflight nay cũng dừng nếu cột `full_name`/`phone` là `NOT NULL`, vì
  Profile contract cho phép xóa các giá trị này bằng `null`. Hiện trạng schema remote, grants,
  trigger và hai hàng profile vẫn **UNKNOWN** vì chưa có kết quả SQL Editor trong phiên này.
- Tạo `database/diagnostics/20261128_users_profile_read_only.sql` để chủ sở hữu DB đọc catalog
  và dependency bằng SELECT; không đọc profile rows và không thực hiện DDL/DML.
- Tạo `scripts/verify-profile-readonly.ps1` để người dùng đăng nhập hai test account bằng prompt
  password che ký tự, giữ access token trong tiến trình, gọi GET Profile và truy vấn trực tiếp
  PostgREST theo ID để kiểm tra self/cross-user RLS. Script không gọi PATCH và không lưu token.
- Supabase real Auth, Profile GET, RLS isolation, Profile PATCH và trigger **NOT TESTED** trong
  phiên này. Không có test account credentials được nhập; không tự áp dụng migration hoặc thay dữ
  liệu. Stage 9.2 **chưa đủ điều kiện DONE**.
- Local startup: compilation và route mapping **PASS**. Port `3001` đang bị listener khác chiếm nên
  không đụng tới process đó; khởi chạy app kiểm tra ở port `3002` thành công, `GET /api/v1/me/profile`
  không token trả `401`. Đây chỉ là kiểm tra local guard, không xác minh Supabase Auth thật.
- Cần chạy SQL diagnostic, đối chiếu migration với kết quả, xác nhận hai test accounts có hàng
  `public.users`, rồi chạy helper read-only. Sau khi migration được duyệt/áp dụng và có explicit
  approval cho thay đổi dữ liệu test, mới chạy `npm run test:integration:supabase` để kiểm tra PATCH
  và khôi phục dữ liệu.
- Quality gates cục bộ: Jest **PASS** (12 suites / 80 tests), HTTP E2E mock **PASS** (3 suites /
  37 tests), `npm run build` **PASS**, `npx tsc --noEmit` **PASS**, PowerShell AST parse helper
  **PASS**. Không có lint script trong `package.json`. Các test Jest/E2E dùng mock, không phải
  Supabase real integration. `git diff --check` và rà trailing whitespace **PASS** (Git chỉ phát
  cảnh báo line-ending CRLF/LF hiện hữu). Không có thao tác Git ghi lịch sử hoặc đồng bộ từ phiên này.

**Snapshot date:** 2026-11-24
**Backend revision:** `a4f9a7e` on `main`; working tree có thay đổi Auth/Profile và SeekerBot chưa commit
**Purpose:** Bàn giao trạng thái Backend đã kiểm tra. Mục Stage 9.2 ngày 04/12/2026 ở đầu file
là trạng thái mới nhất; các mục sau là snapshot lịch sử và có thể đã lỗi thời.

## 0. Current status — SeekerBot, CV templates và Print Preview

**Snapshot date:** 2026-11-24
**Scope hiện tại:** SeekerBot dùng DeepSeek qua NestJS (`https://api.deepseek.com`, `deepseek-flash`). Người dùng đã xác nhận key mới trong `.env`; lần kiểm tra được cho phép trước đây nhận HTTP 200 từ `/models` và một completion giả lập thành công HTTP 200 (481 ms, 129 token tổng). Lượt sửa contract hiện tại không gọi DeepSeek thật. Supabase Auth/Profile chưa nghiệm thu trên Supabase thật; CV/Achievement Persistence chưa triển khai.
**Git:** Không fetch, pull, merge, stage, commit, push, reset hoặc clean trong đầu việc này. Hai working tree vẫn có nhiều thay đổi local chưa commit; phải giữ nguyên.

### Backend

- NestJS có `SeekerBotModule`, controller, service, provider client, DTO validation, lỗi ổn định và rate limit.
- `POST /api/v1/seekerbot/suggestions` nhận `mode`, `targetType`, target `{ section, itemId, field }`, `prompt` và context của đúng một mục CV. Response là `{ message, suggestions }`; `message` chỉ hiển thị trong chat, còn replacement có target chính xác và ID server-generated. `suggestions` có thể rỗng hoặc có tối đa một phần tử cho request đó. Không nhận toàn bộ `CvDocument`, không sửa/lưu CV, không ghi hội thoại.
- Contract Backend sở hữu tại `contracts/seekerbot-v1.md`. `.env` dùng Base URL `https://api.deepseek.com` và model `deepseek-flash`; giá trị key không được ghi vào handoff hoặc log.
- DeepSeek `GET /models`: **PASS**, HTTP 200, `deepseek-flash` có trong model list. Một completion smoke request được cho phép trước đó: **PASS**, HTTP 200, 481 ms, 110 prompt + 19 completion token. Đây là kiểm thử provider trực tiếp; không phải Browser E2E.
- Provider client ghép `POST /chat/completions`, gửi `system`/`user`, `max_tokens: 600`, `thinking: disabled`, JSON mode, chặn redirect, có timeout 30 giây và không retry. Backend parse JSON rồi kiểm tra schema, độ dài, target, field và replacement; free-form hoặc target sai trở thành `SEEKERBOT_PROVIDER_INVALID_RESPONSE`.
- Kiểm tra runtime local trong lượt DeepSeek: Nest nạp `.env`, khởi động thành công và route trả `400 VALIDATION_ERROR` với body rỗng trước khi gọi provider. Listener dùng `localhost`/`::1`; tiến trình kiểm tra đã được dừng.
- Chỉ route SeekerBot có dev bypass, yêu cầu đồng thời `NODE_ENV=development` và `SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED=true`. Token được gửi lên vẫn phải hợp lệ; production luôn cần Supabase Auth. Rate limit hiện là 5 request/phút theo user/IP trên từng process.
- Kiểm tra cô lập ngày 2026-11-24: Nest khởi động và map route; body rỗng nhận 400; CORS preflight từ origin test nhận 204. Đây không phải kiểm thử provider hay browser E2E.
- Dev bypass chỉ hoạt động khi cờ bật ở development, request đến từ loopback và listener được bind `localhost`; production luôn yêu cầu Supabase Auth.

### Frontend

- CV Builder có `cv-ai-assistant-http-adapter.ts`, dùng `NEXT_PUBLIC_API_BASE_URL` trong development. Request chỉ gửi prompt, target và context của mục đang chọn; không có provider key hoặc Supabase token.
- SeekerBot giữ prompt-only; section/STAR được suy ra từ prompt. Chat chỉ render `message`; inline review ngay dưới field chỉ render `replacementText`. Mỗi target được duyệt riêng, có thể chỉnh replacement, chấp nhận hoặc bỏ qua. Fingerprint chặn kết quả cũ; không tự áp dụng hoặc tự lưu CV.
- Adapter giữ HTTP status, mã lỗi allowlist và tên field validation cho phép; không hiển thị raw backend/provider body. Timeout, network, authentication, validation, provider và invalid response có loại riêng. Không tự fallback sang demo khi Backend lỗi.
- Frontend `.env.local` được tạo với `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` và `NEXT_PUBLIC_SEEKERBOT_MODE=backend`; Next.js cần khởi động lại để nạp giá trị.
- Frontend contract README trỏ về `../Backend/contracts/seekerbot-v1.md`; bản contract hiện chưa được cố định bằng commit/tag. Không đồng bộ GitHub public import sang Backend.
- Tên hiển thị template là `Modern Professional`, `Engineering & Projects` và `Classic Professional`; ID cũ trong `CvDocument` không đổi. Summary giữ nguyên một trường, tùy chọn và có nhãn/hướng dẫn theo template. Thứ tự section đã được chỉnh trong cả ba renderer; dữ liệu CV cũ không bị migrate.
- Print Preview vẫn dùng Paged.js và trang A4 trong ứng dụng. Nút Xuất PDF tạo tải xuống trực tiếp bằng html2canvas + jsPDF từ các trang Paged.js, không gọi window.print() hay mở hộp thoại in. PDF được raster hóa nên văn bản không chọn/tìm kiếm được; đây là giới hạn cần cân nhắc.

### Kết quả kiểm thử

| Kiểm tra | Trạng thái | Bằng chứng/phạm vi |
| --- | --- | --- |
| Backend Jest | PASS | 12 suites, 80 tests; toàn bộ provider fetch là mock. |
| Backend HTTP E2E | PASS | 3 suites, 32 tests; provider mock, không gửi request live. |
| Backend TypeScript check | PASS | `npx tsc --noEmit`. |
| Backend build | PASS | `npm run build`. |
| Backend startup + invalid DTO | PASS | Đọc `.env`, bind loopback và trả `400 VALIDATION_ERROR`; không gọi provider. |
| Frontend tests | PASS | 24 files, 232 tests; gồm split message/replacement, exact target, stale state và apply thủ công. |
| Frontend lint / typecheck / production build | PASS | Đã chạy riêng; không dùng trình duyệt. |
| `git diff --check` | PASS | Không có lỗi whitespace; Git chỉ cảnh báo line ending hiện có. |
| DeepSeek `GET /models` | PASS | HTTP 200; `deepseek-flash` có trong model list. |
| DeepSeek completion smoke | PASS | Một request giả lập được người dùng cho phép; HTTP 200, 481 ms, 129 token tổng. Không gọi lại trong lượt sửa contract này. |
| NestJS + Frontend adapter | PASS bằng mock | Backend HTTP E2E 32 test và Frontend adapter/controller Vitest; không gọi DeepSeek thật trong các test này. |
| Frontend Browser E2E với AI thật | **NOT TESTED** | Cần người dùng kiểm tra thủ công trên Edge; không tuyên bố browser E2E PASS. |
| Edge direct PDF export | PASS có giới hạn | Microsoft Edge headless/CDP tải trực tiếp PDF mẫu một trang Paged.js (515.069 byte, chữ ký %PDF-); UI báo thành công và spy xác nhận window.print() không được gọi. Chưa thẩm định in vật lý; trang PDF là ảnh nên văn bản không chọn/tìm kiếm được. |
| Supabase Auth/Profile thật | BLOCKED | Migration/schema remote và tài khoản/token test chưa được xác nhận; không chạy migration remote |

Responsive Edge QA: viewport mobile 390px không tràn ngang; khi mở sidebar, Fit Page tự co tỷ lệ từ 38% xuống 23%. Ở desktop, đổi kích thước/collapse sidebar cũng tính lại tỷ lệ. Đây là kiểm thử viewer/PDF pipeline, không phải SeekerBot E2E.

Một profile Edge kiểm thử cũ còn tại `.tmp-seekerbot-edge-profile`; Windows từ chối xóa file cache `data_0` dù các listener kiểm thử đã dừng. Không còn server nào của lượt này nghe trên các cổng tạm 43191–43193, 3004–3005 hoặc 9337–9338.

### Cấu hình chạy local

- Backend: `.env` đã đặt `SEEKERBOT_BASE_URL=https://api.deepseek.com` và `SEEKERBOT_MODEL=deepseek-flash`; tự thay giá trị `SEEKERBOT_API_KEY` bằng key DeepSeek mới trong máy local, không gửi key qua chat. Chạy `npm run seekerbot:models` để xác thực key và model trước khi khởi động `npm run start:dev`.
- Frontend: `.env.local` đã đặt `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` và `NEXT_PUBLIC_SEEKERBOT_MODE=backend`; khởi động lại `npm run dev`. Không đặt API key provider vào bất kỳ biến `NEXT_PUBLIC_` nào.
- Trước production cần tắt dev bypass, cấu hình CORS theo origin triển khai, tích hợp Supabase session/access token, đánh giá giới hạn AI dùng bộ nhớ theo từng instance và xác nhận privacy/cost policy.

### Việc còn lại

1. Trên Edge, gửi prompt chỉ rõ một mục CV; xác nhận chat chỉ có nhận xét, review dưới field chỉ có nội dung thay thế, target đúng và CV chỉ đổi sau khi chấp nhận.
2. Kiểm tra một prompt nhiều mục: mỗi review nằm dưới đúng field, mỗi thay đổi có nút chấp nhận/bỏ qua riêng và không có Accept All.
3. Tiếp tục nghiệm thu Supabase Auth/Profile theo checklist 9.2B; Giai đoạn 9.3 vẫn cần contract và triển khai CV/Achievement Persistence riêng.

---
## Snapshot lịch sử trước Stage 9.2 (2026-11-14)

Các mục sau đây giữ lại bối cảnh audit ban đầu. Trạng thái “chưa triển khai” trong đó đã được thay đổi bởi Stage 9.2; dùng mục 0 làm nguồn trạng thái hiện tại.

## 1. Implemented functionality

### Done

- The repository has a minimal NestJS starter: `AppModule`, `AppController`, `AppService`, and `main.ts`.
- `GET /` returns the starter response `Hello World!`; the controller delegates to the service.
- A Jest unit test covers the controller response. An E2E test for `GET /` also exists.

### Not implemented

- No CV Builder, SeekerBot, authentication, business API, database, AI integration, file storage, or business module has been implemented.
- There is no feature specification under `specs/` and no business endpoint in `contracts/`.

## 2. Backend architecture and source structure

- NestJS 12 with the Express platform. `src/main.ts` starts `AppModule`; `src/app.module.ts` wires the default controller and provider; `src/app.controller.ts` owns the HTTP boundary; `src/app.service.ts` returns the starter response.
- Source and test files:
  - `src/main.ts`, `src/app.module.ts`, `src/app.controller.ts`, `src/app.service.ts`
  - `src/app.controller.spec.ts`
  - `test/app.e2e-spec.ts`, `test/jest-e2e.json`
- No PostgreSQL driver, Prisma package/schema/migration, database connection, auth strategy/guard, or JWT/Passport dependency is configured. No `class-validator`/`class-transformer`, OpenAPI/Swagger, AI provider, or PDF generation dependency is configured.
- Runtime dependencies include `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-express`, `reflect-metadata`, and `rxjs`. The manifest declares TypeScript `^6.0.2`, Jest `^30.0.0`, and `ts-jest` `^29.4.0` among development dependencies.

## 3. REST contracts and Frontend coordination

- No Backend-owned business API contract has been agreed or recorded with Frontend in this repository. `contracts/README.md` is process guidance only; it states that no business endpoint or OpenAPI document exists.
- Backend owns the HTTP contract it exposes; Frontend consumes the reviewed contract. CNPM-Docs owns the underlying business requirement. OpenAPI is recommended when a concrete contract is approved, but is not currently configured.
- The Frontend repository was not inspected during this handoff, so this record does not claim that no separate Frontend draft exists.

## 4. Technical decisions and development conventions

- Nest CLI scaffolding is present. `package.json` provides `npm run start:dev`, `npm test`, `npm run test:e2e`, and `npm run build`.
- `tsconfig.json` sets `module` and `moduleResolution` to `nodenext`. `package.json` has no `type` field. The recorded build output `dist/main.js` used `require()` and `exports`, and `start:prod` runs `node dist/main`; the current emitted application is CommonJS. `--experimental-vm-modules` is in the Jest command; it does not change the production build’s module format.
- At the last runtime check (2026-10-29), Node was `v24.15.0` and npm was `11.12.1`.
- Root `AGENTS.md` requires source verification through `PROJECT_SOURCES.md` and CNPM-Docs for business work, no inferred requirements, Nest controller/service/module boundaries, and no unrequested dependencies or commits.
- `PROJECT_SOURCES.md` identifies CNPM-Docs as the source repository. The current verified CNPM-Docs revision was `5777fba54cb0817b1497cf6a8c164835b78143a1`; its checkout was six commits behind `origin/main` and had an unrelated untracked `docs/Week02/Week02.zip`. Re-read the source hierarchy and relevant Proposal at the current Docs revision before feature work.
- `.specify` integration is version `1.2.3`. The constitution is version `0.2.0`, **DRAFT — NOT RATIFIED**; ratification date is still pending. Its Sync Impact Report comment was removed as requested. Do not treat the draft as ratified.
- Spec Kit skills and repository skills are available. Repository skills include `backend-quality`, `nestjs-feature`, `prisma-data`, and `rest-api-contract`. Custom reviewer files exist at `.codex/agents/backend_reviewer.toml` and `.codex/agents/contract_reviewer.toml`.
- The `backend_reviewer` review completed through the generic subagent tool and found no actionable starter-code defects. That runtime identified the child by task name and did not confirm loading the custom TOML profile. A Codex CLI attempt in an ephemeral read-only session failed to give the child repository access because of `helper_sandbox_lock_failed` / thread-store errors. Custom-profile invocation remains unverified. The reviewer’s “do not edit” instruction is guidance, not an isolated read-only permission boundary.
- The registered Full SDD workflow proceeds from task generation to implementation without an explicit task-approval gate. The individual clarify/analyze/converge skills remain separately callable. No feature workflow was run in this session.

### Pending technical decisions

- Constitution ratification.
- API versioning, standard error format, and concrete authentication/authorization behavior.
- Validation tooling, database/ORM adoption, and AI provider/integration choices. Decide these only when an approved feature depends on them.
- The CommonJS runtime is verified, although the compiler configuration is named `NodeNext`; no implementation change is needed solely to resolve this description difference.

## 5. Files and Git state

- The current `HEAD` is `e3cc26d9101166a9cb51baa29988011c1b6f806f` (`chore: update backend project setup`, 2026-11-09). That commit changed only `.specify/memory/constitution.md`.
- Before creating this handoff, `git status` showed a clean `main` worktree. No Codex task in this conversation committed or pushed changes.
- This handoff is the only file created by this task and will be untracked until added. No source, database, contract, or application configuration was changed for this handoff.

## 6. Validation and remaining errors

The most recent recorded validation was on 2026-10-29:

- `npx tsc --noEmit --incremental false` — passed, exit code 0.
- `npm test -- --runInBand` — passed: 1 suite, 1 test. Node emitted an `ExperimentalWarning` for VM Modules; it was non-fatal.
- `npm run build` — passed, exit code 0; output was CommonJS as described above.
- The E2E test file exists, but `npm run test:e2e` was not run.

No application test/build failure was recorded. The checks were not rerun during this handoff task. The only commit since those checks changed the constitution, not application source or build configuration.

## 7. CV Builder and SeekerBot gaps

CNPM-Docs Proposal describes CV creation/editing and ATS-oriented improvement, SeekerBot suggestions for CV content, and a use case that mentions STAR-style rewriting and PDF export. These are planned product requirements, not Backend implementation or an approved API contract.

Still absent from Backend:

- CV and SeekerBot modules, routes, DTOs, services, persistence model, and API tests.
- A Frontend-reviewed contract for CV fields, create/update/read operations, AI request/response, error behavior, and PDF delivery.
- Approved decisions for user identity/authorization, validation, database and ORM, AI provider, PDF generation, and any storage needed by the chosen design.
- Corresponding dependencies. Do not select or install packages until the feature spec and architecture decisions establish the need.

## 8. Recommended next steps

1. Re-read `PROJECT_SOURCES.md`, `.agents/rules/source-of-truth.md`, and the current Proposal at the latest CNPM-Docs revision; record the revision used.
2. Create or approve the CV Builder & SeekerBot feature requirements and acceptance criteria. Keep Proposal intent separate from implementation decisions.
3. Agree the Backend-owned REST contract with Frontend before implementing routes or DTOs; resolve only the API, auth, validation, storage, database, AI, and PDF choices required by that feature.
4. Implement the approved NestJS modules and tests, then run TypeScript, Jest (including E2E where applicable), and build checks.
5. If reviewer agents are part of the workflow, verify custom-profile loading in a Codex runtime with working sandbox support and use a read-only parent permission mode for review.
