# PostgreSQL E2E isolation V2

Hai DB suites app/job-matching tự đăng ký test-only IsolatedDatabaseService, bổ sung cho Jest globalSetup. Adapter dùng đúng pool production qua narrow reflection, pin ConfigService trước constructor và verify actual PoolClient trước query/transaction. Production source không thay đổi.

Env bắt buộc: DB_TARGET=local; LOCAL_DB_HOST=127.0.0.1; LOCAL_DB_PORT=55432 (default55432); LOCAL_DB_NAME=hireus_gr04a6_test; LOCAL_DB_USER=hireus_gr04a6_test_runner. LOCAL_DB_PASSWORD chỉ qua secret injection process được cấp phép.

E2E_CLUSTER_NAME, E2E_CLUSTER_SYSTEM_IDENTIFIER, E2E_AUTH_UID_SHA256 và E2E_RLS_ACL_SHA256 phải đến từ DBA provenance/semantic acceptance của cluster mới. Thiếu metadata/quyền thì fail-closed; không tự gán hash hoặc dùng cluster5432 để vượt guard.

Manual inventory cluster5432: service_role NOBYPASSRLS, memberships chưa đầy đủ; hireus datacl=NULL không nghĩa deny. Những facts đó không phải bootstrap của cluster55432. Không sửa role/ACL hiện có, không cấp test runner quyền trên hireus.

Guard từ chối role đặc quyền/membership/ownership/CREATE và effective CONNECT database khác; kiểm tra Auth definition/null subject, RLS enabled và policy/ACL digest. Hash không chứng minh JWT semantics, effective DML hoặc đúng production service contract. Các mục đó vẫn OPEN trước provisioning.

Callback transaction sử dụng trusted PoolClient; không tự đổi session/role hoặc tạo pool ngoài adapter. Harness không phải boundary chống mã test cố ý tự mở connection. Không có DB operation trong specification review này.
