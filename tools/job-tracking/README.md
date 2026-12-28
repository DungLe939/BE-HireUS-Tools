# Job Tracking

Công cụ Next.js đọc tin tuyển dụng và nhà tuyển dụng từ Supabase. Ứng dụng có máy chủ và thư viện riêng, chạy độc lập với NestJS.

## Demo

Ảnh chụp trên Microsoft Edge dùng dữ liệu minh họa. Tên công ty, tin và tiến độ thu thập đều được giả lập.

### Xem tin tuyển dụng

Tìm theo vị trí hoặc công ty. Chọn một tin để xem địa điểm, thời hạn, học vấn, kỹ năng và kinh nghiệm. Kéo đường phân cách để đổi chiều rộng danh sách trên máy tính. Nhấp đúp để khôi phục.

![Danh sách và yêu cầu ứng viên](screenshots/jobs.png)

### Lọc theo hạn ứng tuyển

Chọn trạng thái và mốc tháng, năm. Ví dụ, chọn tháng 2 năm 2027 để xem các tin có ngày nhận hồ sơ cuối cùng trước tháng đó. Bộ lọc tháng bỏ qua tin chưa xác định hạn.

![Chọn năm và tháng giới hạn](screenshots/deadline.png)

### Nhà tuyển dụng

Lọc theo TopCV hoặc ITviec. Chọn tên để mở hồ sơ gốc hoặc **Xem công việc** để xem các tin của công ty trong ứng dụng.

![Danh sách nhà tuyển dụng theo nguồn](screenshots/employers.png)

### Quản lý dữ liệu trên máy cá nhân

**Tải lại dữ liệu** đọc lại Supabase. **Kiểm tra** chạy crawler và lưu kết quả trên máy. Khi nguồn giới hạn truy cập, giao diện báo lỗi kèm mã HTTP nếu có. Chỉ xác nhận **Tải lên Supabase** khi đã kiểm tra nguồn và dự án đích trong cấu hình crawler.

![Tiến độ tải chi tiết tin TopCV](screenshots/admin.png)

### Điện thoại

Chọn tin để mở chi tiết toàn màn hình. Dùng **Về danh sách** để quay lại tin vừa chọn.

![Chi tiết tin trên điện thoại](screenshots/mobile.png)

## Chạy trên máy cá nhân

Dùng Node.js 24 và npm. Từ thư mục gốc BE, cấu hình `.env` theo [mẫu](../../.env.example) rồi chạy hai lệnh sau.

```sh
# Cài đúng phiên bản đã khóa rồi mở máy chủ quản trị local.
npm --prefix tools/job-tracking ci
npm --prefix tools/job-tracking run dev
```

Mở [Job Tracking](http://127.0.0.1:3000/job-tracking). Nếu cổng 3000 đang dùng, thêm `-- --port 3100` vào lệnh thứ hai và mở cổng 3100.

| Biến trong .env của BE | Mục đích |
| --- | --- |
| `SUPABASE_URL` | URL dự án dạng `https://<project>.supabase.co` |
| `SUPABASE_SECRET_KEY` | Khóa phía máy chủ để đọc dữ liệu ở chế độ quản trị local |
| `HIREUS_LOCAL_PROJECT_ROOT` | Đường dẫn tuyệt đối tới dự án crawler tin cậy trên máy. Có thể bỏ trống nếu chỉ xem dữ liệu |

Chế độ quản trị chỉ lắng nghe tại 127.0.0.1. Không công khai cổng này hoặc đưa khóa vào biến `NEXT_PUBLIC_*`. Crawler và môi trường Python `.venv` được cài riêng. Đảm bảo cấu hình tải lên của crawler trỏ cùng dự án Supabase với giao diện.

Ứng dụng đọc `job_sources` và `job_opportunities` qua PostgREST. Cần có các cột `required_skills`, `education_requirement` và `min_experience_months` trong [schema Job Tracking](https://github.com/DungLe939/BE-HireUS-Tools/pull/8).

## Chạy với tài khoản Supabase

Trong `tools/job-tracking`, điền `.env.local` theo [mẫu của ứng dụng](.env.example) với URL và khóa publishable. Chạy `npm run build` rồi `npm start`. Người dùng đăng nhập bằng tài khoản Supabase và đọc dữ liệu theo chính sách RLS. Bản này tắt quản trị local.

## Cấu hình và mã nguồn

| Tệp | Vai trò |
| --- | --- |
| [package.json](package.json) và [package-lock.json](package-lock.json) | Khai báo các lệnh npm và khóa phiên bản thư viện riêng của giao diện |
| [tsconfig.json](tsconfig.json) | Biên dịch JSX, ánh xạ `@/` tới `src/` và tách bài kiểm thử khỏi bản build Next.js |
| [tsconfig.json của BE](../../tsconfig.json) | Loại `tools/job-tracking` khỏi phạm vi biên dịch mặc định của NestJS |
| [scripts/dev.mjs](scripts/dev.mjs) | Đọc cấu hình BE và khởi động máy chủ local |
| [job-tracking.tsx](src/app/job-tracking/job-tracking.tsx) | Quản lý danh sách, bộ lọc và điều hướng |
| [job-details.tsx](src/app/job-tracking/job-details.tsx) | Hiển thị yêu cầu, thời hạn và liên kết gốc |
| [API dữ liệu](src/app/api/job-tracking/%5B%5B...action%5D%5D/route.ts) | Xử lý phiên đăng nhập và đọc dữ liệu theo trang |
| [API crawler](src/app/api/job-tracking/crawler/route.ts) | Khởi chạy tác vụ và trả về tiến độ cho trình duyệt |

## Kiểm thử

Trong thư mục công cụ, chạy `npm run lint` và `npm run build`. Chạy `npm test -- --runInBand` ở gốc BE để kiểm tra quyền quản trị cùng các bài Jest của backend.

Bài kiểm thử trình duyệt cần Microsoft Edge, Python có Playwright và Node.js. Sau khi cài thư viện của công cụ, chạy `python tests/test_web.py` tại đây. Thêm `--screenshots` để chụp lại bộ ảnh vào `screenshots/`. Bài kiểm thử dùng tiến trình tạm và dữ liệu mẫu, không ghi lên Supabase.
