# Contract CV Builder & Templates v1

**Trạng thái:** Đã triển khai Backend theo thiết kế PA03 + hardening Stage 9.3 (`1.0.0`) và đã áp dụng trên Supabase remote ([`database/migrations/004_cv_builder_cluster1.sql`](../database/migrations/004_cv_builder_cluster1.sql) cùng bản vá [`database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql`](../database/migrations/004b_patch_cv_rpc_postgrest_conflict_and_size.sql)). Khóa ngoại liên cụm `cv_snapshots.source_cv_id` tách riêng tại migration tùy chọn [`database/migrations/005_cross_module_cv_fks_optional.sql`](../database/migrations/005_cross_module_cv_fks_optional.sql).

**Phiên bản:** `1.0.0-proposed`

**Nguồn nghiệp vụ:** `Requirements_Analysis.md` v1.1 (PA02), Docs revision `origin/main` `87117be` (`FR-CV-01`, `FR-CV-02`, `FR-CV-04`, `FR-CV-05`, `BR-CV-01`, `BR-CV-04`, `BR-CV-05`); `Design_Report.md` v1.0 Cụm 1 (`cv_templates`, `cvs`, `cv_documents`).

**Base path:** `/api/v1`

## Phụ thuộc Authentication & Ownership

- Tất cả endpoint trong contract này yêu cầu `Authorization: Bearer <access_token>` hợp lệ và đi qua `SupabaseAuthGuard`.
- Chủ sở hữu CV luôn được suy từ `AuthenticatedUser.id` (`auth.uid()` ở Supabase RLS); Backend tuyệt đối không nhận `userId` hoặc `ownerId` từ client.
- Mọi thao tác đọc/ghi xuống PostgreSQL dùng `createUserClient(accessToken)` với Publishable Key để giữ nguyên RLS, không dùng `service_role`.

## Kiểu dữ liệu `CvDocument` (v1)

```json
{
  "personalInfo": {
    "fullName": "string",
    "headline": "string",
    "email": "string",
    "phone": "string",
    "location": "string"
  },
  "summary": "string",
  "education": [
    { "id": "string", "school": "string", "program": "string", "period": "string", "details": "string" }
  ],
  "experience": [
    { "id": "string", "organization": "string", "role": "string", "period": "string", "description": "string" }
  ],
  "projects": [
    { "id": "string", "name": "string", "technologies": "string", "description": "string" }
  ],
  "skills": [
    { "id": "string", "name": "string" }
  ],
  "links": [
    { "id": "string", "label": "string", "url": "string" }
  ],
  "achievements": [
    { "id": "string", "title": "string", "description": "string" }
  ]
}
```

- **Empty CV hợp lệ:** toàn bộ chuỗi trong `personalInfo` và `summary` có thể là `""`, các mảng section có thể là `[]` theo `BR-CV-04` và `FR-CV-04`.
- Mỗi phần tử trong các mảng section phải có `id` chuỗi dài `1–128` Unicode code points (đếm theo `Array.from(id).length` ở JS / `length(id)` ở PostgreSQL để đồng bộ cả ký tự ngoài BMP), **bắt buộc chứa ít nhất một ký tự không phải khoảng trắng**, và không được trùng `id` trong cùng một mảng.
- **Giới hạn dung lượng nhất quán hai tầng (`200.000` bytes UTF-8 JSON gọn) — phân biệt 4 cách đo:**
  - **JS `.length` (UTF-16 code units):** KHÔNG dùng làm giới hạn dung lượng vì ký tự tiếng Việt/Unicode đa byte có số code unit nhỏ hơn số UTF-8 bytes.
  - **API contract (`Buffer.byteLength(JSON.stringify(document), 'utf8') <= 200.000`):** Tính theo tổng UTF-8 bytes trên chuỗi JSON gọn (không khoảng trắng sau `:`/`,`), tách riêng `256kb` HTTP envelope cho toàn request body tại [`src/common/configure-http.ts`](../src/common/configure-http.ts).
  - **PostgreSQL `jsonb::text` (`public.is_valid_cv_document_v1`):** `jsonb::text` tự động sắp xếp lại khóa và chèn `1` dấu cách sau mọi `:` và `,`, nên `octet_length(p_content::text)` luôn lớn hơn JSON gọn khoảng `v_pretty_spaces` bytes (và có thể khác nữa nếu chứa ký tự escape đặc biệt). Hàm PostgreSQL kiểm tra guard DoS thô `<= 210.000` bytes trước rồi trừ `v_pretty_spaces` (`octet_length(p_content::text) - v_pretty_spaces <= 200000`) để bảo đảm tương thích hai chiều RPC ↔ Backend.
- `schemaVersion` hiện hành là `1`. Mọi version khác (ví dụ version tương lai `> 1`) bị từ chối rõ ràng.

## `CvRecordResponse`

```json
{
  "id": "uuid",
  "title": "string",
  "selectedTemplate": "modern-clean | engineering-project-focused | harvard-classic",
  "schemaVersion": 1,
  "document": { "...": "CvDocument v1" },
  "createdAt": "ISO-8601 UTC timestamp",
  "updatedAt": "ISO-8601 UTC timestamp"
}
```

## Endpoints

### 1. `GET /api/v1/cv-templates`

- **Query tùy chọn:** `activeOnly=true|false` (mặc định trả toàn bộ catalog gồm cả mẫu `isActive: false` để CV cũ vẫn mở và hiển thị tên mẫu đúng).
- **Trạng thái `isAtsFriendly`:** kiểu `boolean | null`. Mặc định DB là `null` (chưa nghiệm thu ATS) vì PA4 cho thấy PDF export ở Frontend hiện xuất trang dạng ảnh raster chưa trích xuất được văn bản; chỉ đặt `true` khi đã kiểm chứng lớp text và ATS thật.
- **Response `200`:**

```json
{
  "items": [
    {
      "code": "modern-clean",
      "name": "Modern Professional",
      "isAtsFriendly": null,
      "isActive": true
    }
  ]
}
```

### 2. `GET /api/v1/cvs`

- Trả danh sách CV đã lưu (có `cv_documents`) của tài khoản hiện tại, sắp xếp theo `updatedAt` giảm dần.
- **Response `200`:** `{ "items": [ CvRecordResponse, ... ] }`.

### 3. `GET /api/v1/cvs/:id`

- `:id` phải là UUID hợp lệ (sai định dạng trả `400 VALIDATION_ERROR`).
- **Response `200`:** `CvRecordResponse`.
- Không tồn tại hoặc thuộc tài khoản khác trả `404 CV_NOT_FOUND`.

### 4. `POST /api/v1/cvs`

- Tạo mới đồng thời `public.cvs` và `public.cv_documents` trong một transaction nguyên tử qua RPC `public.create_cv_with_document`; server tự cấp UUID.
- **Request body:**

```json
{
  "title": "Nguyễn Minh An — Frontend Intern",
  "selectedTemplate": "modern-clean",
  "schemaVersion": 1,
  "document": { "...": "CvDocument v1" }
}
```

- `title` (trim, 1–255 ký tự), `selectedTemplate` (1–64 ký tự slug `[a-z0-9-]+`, phải đang `is_active = true` trong `cv_templates`), `schemaVersion` (tùy chọn, mặc định `1`).
- **Response `201`:** `CvRecordResponse`.
- Mẫu không tồn tại hoặc không active trả `400 CV_TEMPLATE_INVALID`.

### 5. `PATCH /api/v1/cvs/:id`

- Cập nhật nguyên tử `title`, `selectedTemplate`, `schemaVersion` và `document` qua RPC `public.update_cv_with_document` có kiểm soát revision chống ghi đè nhiều tab.
- **Request body:** giống `POST /api/v1/cvs` và bắt buộc thêm `"expectedUpdatedAt": "ISO-8601 timestamp"`.
- **Response `200`:** `CvRecordResponse` với `updatedAt` mới.
- Nếu `:id` không tồn tại hoặc thuộc user khác trả `404 CV_NOT_FOUND`.
- Nếu `expectedUpdatedAt` không khớp `updated_at` hiện tại trong DB trả `409 CV_REVISION_CONFLICT`.
- Nếu đổi sang mẫu mới không tồn tại hoặc không active trả `400 CV_TEMPLATE_INVALID` (giữ nguyên mẫu cũ của CV kể cả khi mẫu đó đã `is_active = false` vẫn được phép).

### 6. `DELETE /api/v1/cvs/:id`

- Xóa CV sở hữu thông qua RPC nguyên tử `public.delete_owned_cv` (client không có quyền `DELETE` trực tiếp trên `cvs` hay `cv_documents`; `cv_documents` tự động xóa theo `ON DELETE CASCADE` và `cv_snapshots.source_cv_id` giữ lịch sử nhờ `ON DELETE SET NULL` trong migration `005`).
- **Response `204 No Content`** khi xóa thành công; trả `404 CV_NOT_FOUND` nếu không tồn tại hoặc thuộc user khác.

## Mã lỗi chuẩn

| HTTP | `code` | Ý nghĩa |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Param UUID, query hoặc payload DTO không hợp lệ |
| 400 | `CV_TEMPLATE_INVALID` | Mã mẫu CV không tồn tại hoặc đã ngừng kích hoạt cho lựa chọn mới |
| 401 | `UNAUTHENTICATED` | Thiếu, sai chữ ký hoặc hết hạn access token |
| 404 | `CV_NOT_FOUND` | CV không tồn tại hoặc không thuộc tài khoản đang đăng nhập |
| 409 | `CV_REVISION_CONFLICT` | CV đã được cập nhật ở phiên/tab khác (`expectedUpdatedAt` cũ) |
| 503 | `CV_STORAGE_UNAVAILABLE` | Lỗi kết nối hoặc dữ liệu schema/version bất thường ở tầng lưu trữ |

## Ghi chú tích hợp liên phân hệ (Stage 9.5+)

- `CvService.getOwnedCvSummary(user, cvId)` cung cấp projection `{ id, title, summary }` tương thích với interface `CvSummary { id, summary }` của module Voice Mock Interview (`src/vmi/interfaces/cv-provider.interface.ts` trên nhánh `hoang/voice-mock-interview`).
- Module Job Matching & Skill Gap có thể đọc `CvRecordResponse` thông qua `CvService` theo đúng owner và tự tạo bản chụp bất biến trong `public.cv_snapshots`.
