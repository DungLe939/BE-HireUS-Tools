# Contract Achievement Library v1

**Trạng thái:** Đề xuất và đã triển khai Backend Stage 9.4 theo thiết kế PA03 + migration [`database/migrations/004_cv_builder_cluster1.sql`](../database/migrations/004_cv_builder_cluster1.sql) (`1.0.0-proposed`). Chờ database owner review và áp dụng migration `003` và `004` lên Supabase remote trước khi nghiệm thu tích hợp thật và nối Frontend HTTP adapter.

**Phiên bản:** `1.0.0-proposed`

**Nguồn nghiệp vụ:** `Requirements_Analysis.md` v1.1 (PA02), Docs revision `origin/main` `87117be` (`FR-CV-13`, `FR-CV-15`, `BR-CV-01`, `BR-CV-05`, `BR-CV-06`, `NFR-CV-02`, `UC-CV-06`, `UC-CV-07`); `Design_Report.md` v1.0 Bảng 6 (`user_achievements`); tương thích interface hiện tại trong Frontend (`D:\Frontend\src\features\cv-builder\types\achievement.ts` và `achievement-repository.ts`).

**Base path:** `/api/v1/achievements`

## Phụ thuộc Authentication & Ownership

- Toàn bộ endpoint bắt buộc truyền `Authorization: Bearer <access_token>` hợp lệ và đi qua `SupabaseAuthGuard`.
- Chủ sở hữu bản ghi luôn lấy từ `AuthenticatedUser.id` (`auth.uid()` ở Supabase RLS); Backend **tuyệt đối không** nhận `userId` hoặc `ownerId` từ client.
- Mọi truy vấn xuống `public.user_achievements` sử dụng `SupabaseService.createUserClient(accessToken)` với Publishable Key để giữ nguyên RLS, **không dùng `service_role`**.

## Kiểu dữ liệu `AchievementRecordResponse`

```json
{
  "id": "uuid",
  "title": "string",
  "description": "string",
  "itemType": "project | experience | award | certification | activity | null",
  "sourceType": "manual | github",
  "githubRepoUrl": "string | null",
  "repoDescriptionRaw": "string | null",
  "role": "string | null",
  "techStack": ["string"],
  "personalContribution": "string | null",
  "startDate": "YYYY-MM-DD | null",
  "endDate": "YYYY-MM-DD | null",
  "createdAt": "ISO-8601 UTC timestamp",
  "updatedAt": "ISO-8601 UTC timestamp"
}
```

- Không trả `user_id` trong response.
- **Tương thích Frontend tối giản hiện tại:** Frontend Achievement Library hiện chỉ thu thập `{ title, description }`. Khi tạo mới tối giản từ form đó, `description` mặc định `""`, `sourceType` mặc định `"manual"`, `techStack` mặc định `[]`, và các cột mở rộng (`itemType`, `githubRepoUrl`, `repoDescriptionRaw`, `role`, `personalContribution`, `startDate`, `endDate`) giữ `null` (không sinh giá trị giả).

## Quy tắc nghiệp vụ quan trọng

1. **Độc lập snapshot trong CV (`BR-CV-05`, `UC-CV-06`):** Thành tựu được sao chép vào `cv_documents.content.achievements` theo giá trị tại thời điểm người dùng chọn. Sửa hoặc xóa bản ghi trong `user_achievements` **không làm thay đổi** nội dung đã sao chép trong bất kỳ CV nào.
2. **Dữ liệu GitHub (`FR-CV-15`, `BR-CV-06`, `UC-CV-07`):** `repoDescriptionRaw` lưu mô tả/README thô từ GitHub để đối chiếu; Backend và Frontend **tuyệt đối không tự sao chép** `repoDescriptionRaw` sang `personalContribution` khi người dùng chưa tự nhập và xác nhận.
3. **Quan hệ `public.users`:** `user_achievements.user_id` tham chiếu `public.users(id)` (được tạo qua trigger đăng ký trên `auth.users`).

## Endpoints

### 1. `GET /api/v1/achievements`

- **Query tùy chọn:**
  - `itemType`: một trong `project`, `experience`, `award`, `certification`, `activity`.
  - `sourceType`: một trong `manual`, `github`.
- **Sắp xếp:** `updatedAt` giảm dần, tiếp theo `createdAt` giảm dần và `id` giảm dần.
- **Response `200`:** `{ "items": [ AchievementRecordResponse, ... ] }`.

### 2. `GET /api/v1/achievements/:id`

- `:id` bắt buộc là UUID hợp lệ (sai định dạng trả `400 VALIDATION_ERROR`).
- **Response `200`:** `AchievementRecordResponse`.
- Không tồn tại hoặc thuộc tài khoản khác trả `404 ACHIEVEMENT_NOT_FOUND`.

### 3. `POST /api/v1/achievements`

- Tạo mới một mục thành tựu thuộc tài khoản hiện tại; UUID và `createdAt`/`updatedAt` do PostgreSQL cấp.
- **Request body tối thiểu:** `{ "title": "Giải Nhất Hackathon" }` hoặc `{ "title": "...", "description": "..." }`.
- **Ràng buộc từng trường:**
  - `title` (bắt buộc): chuỗi sau `trim()` có `1–255` Unicode code points (`Array.from(title).length`), bắt buộc chứa ít nhất một ký tự không phải khoảng trắng.
  - `description` (tùy chọn, mặc định `""`; không chấp nhận `null`): chuỗi sau `trim()` tối đa `5000` Unicode code points.
  - `itemType` (tùy chọn, `null` hoặc một trong `project | experience | award | certification | activity`).
  - `sourceType` (tùy chọn, mặc định `"manual"`; không chấp nhận `null`): `"manual" | "github"`.
  - `githubRepoUrl` (tùy chọn, `null` hoặc URL `http://` / `https://` hợp lệ, tối đa `2048` ký tự sau `trim()`, không chứa khoảng trắng; chuỗi trắng chuẩn hóa thành `null`; **bắt buộc có giá trị khác `null` khi `sourceType === "github"`**).
  - `repoDescriptionRaw` (tùy chọn, `null` hoặc chuỗi tối đa `20000` Unicode code points; chuỗi trắng thành `null`).
  - `role` (tùy chọn, `null` hoặc chuỗi tối đa `150` Unicode code points; chuỗi trắng thành `null`).
  - `techStack` (tùy chọn, mặc định `[]`; không chấp nhận `null`): mảng tối đa `50` chuỗi, mỗi phần tử chứa ít nhất một ký tự không phải khoảng trắng, tối đa `50` Unicode code points sau `trim()`, tự loại trùng giữ thứ tự xuất hiện đầu tiên.
  - `personalContribution` (tùy chọn, `null` hoặc chuỗi tối đa `5000` Unicode code points; chuỗi trắng thành `null`).
  - `startDate`, `endDate` (tùy chọn, `null` hoặc chuỗi ngày lịch hợp lệ định dạng `YYYY-MM-DD`; nếu cả hai đều có giá trị thì bắt buộc `endDate >= startDate`).
- **Response `201`:** `AchievementRecordResponse`.

### 4. `PATCH /api/v1/achievements/:id`

- Cập nhật từng phần (partial update) theo các trường có mặt trong body. Body rỗng `{}` bị từ chối với `400 VALIDATION_ERROR`.
- Các trường nullable (`itemType`, `githubRepoUrl`, `repoDescriptionRaw`, `role`, `personalContribution`, `startDate`, `endDate`) có thể truyền `null` hoặc chuỗi trắng (trừ `itemType`/`startDate`/`endDate` chỉ dùng `null`) để xóa giá trị.
- Các trường non-nullable (`title`, `description`, `sourceType`, `techStack`) **không chấp nhận `null`** (truyền `null` trả `400 VALIDATION_ERROR`).
- Ràng buộc chéo (`endDate >= startDate` và `sourceType === "github"` cần có `githubRepoUrl`) được kiểm tra trên trạng thái **sau khi hợp nhất** bản ghi hiện tại với `changes`.
- **Response `200`:** `AchievementRecordResponse`.
- Không tồn tại hoặc thuộc tài khoản khác trả `404 ACHIEVEMENT_NOT_FOUND`.

### 5. `DELETE /api/v1/achievements/:id`

- Xóa mục thành tựu thuộc sở hữu người dùng hiện tại (`DELETE FROM public.user_achievements WHERE id = :id AND user_id = :userId`).
- **Response `204 No Content`** khi xóa thành công.
- Không tồn tại hoặc thuộc tài khoản khác trả `404 ACHIEVEMENT_NOT_FOUND`.

## Mã lỗi chuẩn

| HTTP | `code` | Ý nghĩa |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | UUID param, query hoặc payload DTO / ràng buộc ngày / URL GitHub không hợp lệ |
| 401 | `UNAUTHENTICATED` | Thiếu, sai chữ ký hoặc hết hạn access token Supabase |
| 404 | `ACHIEVEMENT_NOT_FOUND` | Mục thành tựu không tồn tại hoặc không thuộc tài khoản đang đăng nhập |
| 503 | `ACHIEVEMENT_STORAGE_UNAVAILABLE` | Lỗi kết nối hoặc dữ liệu schema bất thường ở tầng lưu trữ |

## Hướng dẫn tích hợp Frontend & Các điểm schema chờ nhóm duyệt

### 1. Mapping sang Frontend Repository (`achievement-repository.ts`)

- `AchievementRecord` trên FE hiện có `{ id, title, description }` vẫn giữ được tính tương thích ngược nhờ Response JSON trả đủ `id`, `title`, `description`, và có thể mở rộng thêm các trường optional (`itemType`, `sourceType`, `githubRepoUrl`, `repoDescriptionRaw`, `role`, `techStack`, `personalContribution`, `startDate`, `endDate`, `createdAt`, `updatedAt`) khi FE bổ sung UI quản lý dự án GitHub/đóng góp cá nhân.
- Ánh xạ mã lỗi HTTP sang `AchievementRepositoryErrorCode` đề xuất cho FE:
  - `401 UNAUTHENTICATED` -> bổ sung `"unauthenticated"` (giống `CvRepositoryErrorCode`), gọi `getAccessToken({ forceRefresh: true })` tối đa 1 lần rồi mới `onUnauthorized()`.
  - `404 ACHIEVEMENT_NOT_FOUND` -> `"not-found"`.
  - `400 VALIDATION_ERROR` -> `"invalid-data"`.
  - `503 ACHIEVEMENT_STORAGE_UNAVAILABLE` / lỗi mạng / timeout -> `"unavailable"` (**tuyệt đối không fallback sang `localStorage`** khi đang đăng nhập).

### 2. Các quyết định schema trong `004_cv_builder_cluster1.sql` đang chờ nhóm duyệt

1. `user_achievements.item_type`: cho phép `NULL` (PA03 Bảng 6 từng ghi `NOT NULL`) vì UI Achievement Library hiện chỉ thu thập `title` và `description`.
2. `user_achievements.personal_contribution`: cho phép `NULL` (PA03 Bảng 6 từng ghi `NOT NULL`) để tránh sinh đóng góp cá nhân giả khi chưa có ô nhập riêng hoặc khi mới lưu dữ liệu từ GitHub.
3. Đề xuất cải thiện sau này (chưa thay đổi bản `004` đã bàn giao): cân nhắc bổ sung `CHECK (source_type <> 'github' OR github_repo_url IS NOT NULL)` và `CHECK (pg_catalog.length(description) <= 5000)` ở DB khi nhóm mở vòng rà soát schema tiếp theo; hiện Backend DTO/Service đang thực thi các kiểm tra này ở tầng ứng dụng.
