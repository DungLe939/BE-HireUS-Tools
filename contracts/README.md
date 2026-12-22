# Backend API Contracts

Backend owns the contract for each REST API endpoint it exposes. Frontend consumes the contract
that has been reviewed and approved for the relevant feature. The domain requirement remains in
Docs-HireUS-Tools; this directory is for the technical HTTP interface maintained with Backend.

Contract Auth và Profile đã triển khai được ghi tại
[`auth-profile-v1.md`](./auth-profile-v1.md) (v1.1.0, dùng `users.full_name` + `user_profiles.phone`). Migration SQL tại `database/migrations/003_user_profiles_auth_profile.sql` ở trạng thái review-only, chưa áp dụng lên
project remote. Contract SeekerBot v1 được ghi tại [`seekerbot-v1.md`](./seekerbot-v1.md).
Contract CV Builder & Templates đề xuất (Stage 9.3) được ghi tại [`cv-v1.md`](./cv-v1.md), và contract Achievement Library đề xuất (Stage 9.4) được ghi tại [`achievements-v1.md`](./achievements-v1.md), đều đi kèm migration review-only `database/migrations/004_cv_builder_cluster1.sql`.

Backend chưa cấu hình tài liệu OpenAPI. Nhóm có thể chọn OpenAPI sau; không thêm dependency
Swagger chỉ để sao chép contract này.

For each approved contract change:

1. Consult `PROJECT_SOURCES.md`, the applicable central requirement, and the current local spec.
2. Define the HTTP method and path, request and response shapes, status codes, error behavior, and
   authentication/authorization requirements supported by that feature's approved source.
3. Check backward compatibility and identify Frontend consumer impact before changing an existing
   contract.
4. Keep the contract and its implementation aligned. Record the Docs-HireUS-Tools source revision and the
   Backend contract version or commit when synchronizing with another repository.
5. Report missing or conflicting requirements instead of filling them with inferred behavior.

Before handoff or push, review and update technical guidance and summaries affected by the change,
following the team's `docs-maintenance` workflow and the documentation repository's instructions.
Change product requirements only when supported by a new decision, not to accommodate incorrect code.
Changes to other repositories beyond this documentation maintenance need a coordinated task.
