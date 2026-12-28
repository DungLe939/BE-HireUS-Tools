# SeekerBot Suggestions API v1

**Trạng thái:** Contract triển khai cho MVP kết nối AI; không bao gồm lưu CV, lịch sử hội thoại hoặc áp dụng tự động.
**Nguồn nghiệp vụ:** Requirements Analysis v1.1, FR-CV-06, FR-CV-09, BR-CV-02.
**Contract owner:** Backend; Frontend tiêu thụ qua HTTP adapter.

## `POST /api/v1/seekerbot/suggestions`

Tạo một phản hồi tạm thời cho đúng một field CV. API không lưu request/response, không sửa CV và không áp dụng kết quả.

### Request

```json
{
  "mode": "guidance",
  "targetType": "project",
  "target": {
    "section": "project",
    "itemId": "project-id-1",
    "field": "description"
  },
  "prompt": "Viết lại mô tả dự án theo hướng chuyên nghiệp, không thêm thành tích.",
  "context": {
    "name": "Website đặt sân cầu lông",
    "technologies": "React, TypeScript",
    "description": "Xây dựng giao diện đặt sân cho đồ án môn học."
  }
}
```

- `mode`: `guidance` hoặc `star`; `star` chỉ áp dụng cho `experience` và `project`.
- `targetType`: section được Frontend định tuyến từ prompt.
- `target`: field và ID item chính xác. `section` phải trùng `targetType`; `itemId` là `null` cho `summary`, còn collection dùng ID ổn định thay array index.
- Cặp section/field được cho phép:
  - `summary` / `summary`, với `itemId: null`
  - `education` / `details`
  - `experience` / `description`
  - `project` / `description`
  - `skill` / `name`
- `prompt`: chuỗi đã trim, 1–1500 ký tự.
- `context`: object chỉ cho phép key phù hợp với `targetType`; mỗi giá trị là chuỗi tối đa 2000 ký tự, tổng tối đa 8000 ký tự.
  - `summary`: `summary`
  - `education`: `school`, `program`, `period`, `details`
  - `experience`: `organization`, `role`, `period`, `description`
  - `project`: `name`, `technologies`, `description`
  - `skill`: `skill`
- Field ngoài schema, target sai, context key lạ, giá trị không phải chuỗi hoặc context rỗng bị từ chối.

Frontend gửi context tối thiểu của từng mục đã được prompt phân giải; không gửi tên, email, số điện thoại, toàn bộ `CvDocument` hoặc dữ liệu profile. Nếu prompt yêu cầu nhiều mục, Frontend gửi một request riêng cho từng target, tối đa năm target theo luồng hiện tại. Người dùng duyệt từng suggestion độc lập.

### Response `200`

```json
{
  "message": "Mô tả hiện tại nêu rõ dự án học tập. Tôi đã chuẩn bị cách viết ngắn gọn hơn từ dữ kiện bạn cung cấp.",
  "suggestions": [
    {
      "id": "server-generated-id",
      "target": {
        "section": "project",
        "itemId": "project-id-1",
        "field": "description"
      },
      "replacementText": "Xây dựng giao diện đặt sân cầu lông cho đồ án môn học bằng React và TypeScript."
    }
  ]
}
```

`message` chỉ hiển thị trong chat và không được dùng làm dữ liệu CV. `suggestions` có thể rỗng nếu context không đủ căn cứ để tạo replacement. Tư vấn tổng thể không dùng target field và đi qua `POST /api/v1/seekerbot/advice`; prompt mơ hồ được Frontend hỏi rõ trước khi gọi API. Do mỗi request gợi ý field chỉ định đúng một target, mảng response có tối đa một phần tử. Backend sinh `id`, kiểm tra target phải khớp chính xác request, và chỉ trả nội dung thay thế sau khi xác thực cấu trúc. Frontend không được dùng fallback từ `message` hoặc raw provider content làm replacement.

DeepSeek được gọi với `response_format: { "type": "json_object" }`. Provider đảm bảo cú pháp JSON, không đảm bảo schema nghiệp vụ; Backend parse JSON và kiểm tra `message`, số lượng suggestion, target, field và replacement trước khi trả response. JSON hoặc schema sai trở thành `SEEKERBOT_PROVIDER_INVALID_RESPONSE`; không có fallback sang free-form text.

## `POST /api/v1/seekerbot/advice`

Trả nhận xét tổng thể cho prompt không nhắm một field. Operation này dùng cùng xác thực và rate limit như `/suggestions`, không lưu CV/context và không thay đổi CvDocument.

### Request

```json
{
  "prompt": "Nhận xét chung về CV của tôi.",
  "context": {
    "cvOverview": "Giới thiệu: ...\nHọc vấn: ...\nKinh nghiệm: ...\nDự án: ...\nKỹ năng: ..."
  }
}
```

- `prompt`: chuỗi đã trim, 1–1500 ký tự.
- `context.cvOverview`: bản tổng quan CV do Frontend tạo từ nội dung nghề nghiệp/học tập, 1–7000 ký tự. Frontend không gửi thông tin liên hệ hoặc `personalInfo`.
- Không nhận `target`, `targetType` hoặc field thay thế. Nếu ngữ cảnh không hợp lệ, Backend trả `400 VALIDATION_ERROR`.

### Response `200`

```json
{
  "message": "CV có cấu trúc rõ; nên làm nổi bật kết quả cụ thể ở phần dự án.",
  "suggestions": []
}
```

`message` là nhận xét tổng thể để hiển thị trong chat. `suggestions` luôn rỗng; Backend từ chối phản hồi provider có replacement để không gắn lời khuyên chung vào một field tùy ý.

### Authentication và rate limit

- Có Bearer access token hợp lệ thì API xác minh bằng `SupabaseAuthGuard`.
- Chỉ khi `NODE_ENV=development` và `SEEKERBOT_DEV_ALLOW_UNAUTHENTICATED=true`, request thiếu Authorization mới được phép đi qua route SeekerBot này. Token sai hoặc token đã gửi vẫn bị xác minh và từ chối. Môi trường không xác định hoặc production đều yêu cầu Auth.
- Production luôn yêu cầu access token hợp lệ. Không dùng development bypass làm public AI proxy.
- Giới hạn mỗi user/IP tối đa 5 request trong một phút trên một Backend process. Rate limit MVP này chạy trong bộ nhớ; khi triển khai nhiều instance cần gateway/shared limiter.

### Lỗi

| HTTP | `code` | Ý nghĩa |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | DTO, mode/target hoặc context của operation không hợp lệ |
| 401 | `UNAUTHENTICATED` | Token thiếu khi không bật dev bypass hoặc token sai/hết hạn |
| 429 | `SEEKERBOT_RATE_LIMITED` | Đã vượt giới hạn request của caller |
| 502 | `SEEKERBOT_PROVIDER_AUTH_FAILED` | Provider từ chối credential; response không chứa thông tin cấu hình |
| 502 | `SEEKERBOT_PROVIDER_ACCESS_DENIED` | Provider từ chối quyền truy cập; response không chứa body provider |
| 502 | `SEEKERBOT_PROVIDER_INVALID_REQUEST` | Provider từ chối model hoặc tham số |
| 502 | `SEEKERBOT_PROVIDER_INVALID_RESPONSE` | Provider trả JSON hoặc schema/content không hợp lệ |
| 502 | `SEEKERBOT_PROVIDER_UNAVAILABLE` | Network, provider 4xx khác hoặc 5xx |
| 503 | `SEEKERBOT_PROVIDER_RATE_LIMITED` | Provider trả HTTP 429 |
| 503 | `SEEKERBOT_PROVIDER_INSUFFICIENT_BALANCE` | Provider báo thiếu số dư; Backend không tự nạp tiền |
| 504 | `SEEKERBOT_PROVIDER_TIMEOUT` | Provider vượt timeout cấu hình |

Với lỗi `400` do DTO, `details` có thể chứa đường dẫn field dạng `target.itemId` và các mã ràng buộc. Backend không trả giá trị request, stack trace hoặc thông tin provider trong phần này; Frontend chỉ hiển thị các trường nằm trong allowlist khi chạy development.

Lỗi provider không trả response body hoặc credential ngoài. API không lưu CV context, hội thoại hoặc suggestion.
