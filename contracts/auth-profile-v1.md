# Contract Auth và Profile v1

**Trạng thái:** Đã triển khai trong Backend theo thiết kế Stage 9.2 đã phê duyệt (`users.full_name` + `user_profiles.phone` + login email từ Supabase Auth). Migration [`database/migrations/003_user_profiles_auth_profile.sql`](../database/migrations/003_user_profiles_auth_profile.sql) ở trạng thái **review-only**, chưa áp dụng lên Supabase remote.

**Xác minh remote (14/12/2026, read-only):** Project hoạt động của nhóm là `vnweiekdhponsnfwgurk.supabase.co` (project cũ `nxavbdxggrrvdgoxghxe.supabase.co` không còn phân giải DNS). Schema remote hiện có `public.users` (`id`, `full_name`, `job_preferences`, `created_at` — không có `phone`) và **chưa có** `public.user_profiles`. Migration lịch sử [`database/migrations/20261123110000_update_users_profile_fields.sql`](../database/migrations/20261123110000_update_users_profile_fields.sql) chưa từng chạy và đã bị thay thế (**superseded**), giữ lại để truy vết.

**Phiên bản:** 1.1.0 (tương thích ngược HTTP shape `1.0.0`).

**Nguồn nghiệp vụ:** `Requirements_Analysis.md` v1.1 (PA02), Docs revision `origin/main` `87117be`; FR-CV-01, BR-CV-09; `Design_Report.md` v1.0 Cụm 0.

**Base path:** `/api/v1`

## Phụ thuộc Authentication

- Frontend đăng nhập bằng Supabase Auth và gửi `Authorization: Bearer <access_token>`.
- Backend xác minh chữ ký qua `supabase.auth.getClaims()`, sau đó kiểm tra `iss`, `aud`, `exp`, `role` và `sub` theo cấu hình project.
- Audience mặc định là `authenticated`; issuer được tạo từ `SUPABASE_URL` cộng với `/auth/v1`.
- Backend không cung cấp API lưu password hoặc tự ký JWT. Backend cũng không nhận `userId` từ body, query hay path của Profile API.
- Token thiếu, sai chữ ký, hết hạn hoặc claim không phù hợp trả `401 UNAUTHENTICATED`. Khi Auth provider/JWKS không truy cập được, API trả `503 AUTH_PROVIDER_UNAVAILABLE`.

## `GET /api/v1/me/profile`

- **Quyền:** bắt buộc access token của tài khoản Supabase Auth.
- **Request:** không có body hoặc tham số `userId`.
- **Response `200`:**

```json
{
  "fullName": "string hoặc null",
  "email": "string hoặc null",
  "phone": "string hoặc null"
}
```

`fullName` ánh xạ từ `public.users.full_name`, `phone` ánh xạ từ `public.user_profiles.phone` (LEFT JOIN qua quan hệ PK/FK `user_id -> users.id`), còn `email` lấy từ claim Auth đã xác minh. Nếu chưa có hàng `public.users` trả `200` với `fullName` và `phone` là `null`; nếu đã có `public.users` nhưng chưa có hàng mở rộng `public.user_profiles` thì trả `fullName` hiện có và `phone: null`. Lỗi database, RLS hoặc thiếu bảng trả `503 PROFILE_STORAGE_UNAVAILABLE`.

`contact_email` trong `public.user_profiles` là email liên hệ riêng và chưa thuộc response của v1.1.0 để giữ tương thích FE hiện tại.

## `PATCH /api/v1/me/profile`

- **Quyền:** bắt buộc access token của tài khoản Supabase Auth.
- **Request:** phải có ít nhất một trường `fullName` hoặc `phone`.

```json
{
  "fullName": "string hoặc null",
  "phone": "string hoặc null"
}
```

Trường bị bỏ qua sẽ giữ nguyên giá trị cũ. `null` hoặc chuỗi trắng xóa giá trị; chuỗi được trim trước khi lưu. `fullName` tối đa 150 ký tự và `phone` tối đa 30 ký tự (đồng bộ với `user_profiles.phone varchar(30)` trong PA03). `email`, `id`, `ownerId`, `userId`, `role` và các trường khác bị từ chối. Body không có trường cập nhật trả `400 VALIDATION_ERROR`.

- **Response `200`:** cùng projection với GET; email luôn lấy từ Auth, không thể thay đổi qua PATCH.
- Backend gọi RPC nguyên tử `public.update_own_profile` (`SECURITY INVOKER`) bằng user access token hiện tại để cập nhật `public.users.full_name` và upsert `public.user_profiles.phone` trong cùng một transaction PostgreSQL, bảo đảm RLS và không cập nhật nửa vời.
- Nếu chưa có hàng `public.users`, RPC trả rỗng và API trả `404 PROFILE_NOT_FOUND`. API không tự INSERT vào `public.users` vì tài khoản mới được khởi tạo bởi trigger Auth `trg_jt_auth_user_created` trong migration `001`.

## Quy ước lỗi

```json
{
  "code": "VALIDATION_ERROR",
  "message": "Dữ liệu gửi lên không hợp lệ.",
  "details": [{ "field": "email", "constraints": ["whitelistValidation"] }]
}
```

Các mã dùng trong luồng này gồm `UNAUTHENTICATED`, `VALIDATION_ERROR`, `PROFILE_NOT_FOUND`, `PROFILE_STORAGE_UNAVAILABLE`, `AUTH_PROVIDER_UNAVAILABLE` và `INTERNAL_ERROR`. Lỗi bất ngờ không trả stack, SQL hoặc credential.

## Data model và quyền database

Migration ứng viên hiện hành là [`database/migrations/003_user_profiles_auth_profile.sql`](../database/migrations/003_user_profiles_auth_profile.sql):

- Tạo bảng `public.user_profiles` (`user_id` PK/FK → `public.users.id ON DELETE CASCADE`, gồm `phone varchar(30)`, `contact_email`, `location`, `headline`, `bio`, URL cá nhân và các mảng JSONB theo PA03), thống nhất `phone varchar(30)` với PA03 Design Report.
- Giữ nguyên `public.users`, trigger `trg_jt_auth_user_created` và policy `jt_users_select_own` từ `001_core_job_tracking_vmi_bank.sql`.
- Thêm policy `users_update_own` và chỉ cấp `GRANT UPDATE (full_name)` trên `public.users` cho `authenticated` (không chạm `id`, `job_preferences`, `created_at`).
- Bật RLS và cấp `SELECT` toàn dòng kèm `INSERT`/`UPDATE` theo đúng danh sách cột nghiệp vụ trên `public.user_profiles` cho `authenticated` (loại trừ `created_at`, `updated_at`).
- Tạo hàm RPC `public.update_own_profile` với `SECURITY INVOKER`, `SET search_path = ''`, cấp `EXECUTE` cho `authenticated` và `service_role`. Backend dùng publishable key cùng user access token, không dùng service-role hay secret key.
