# Bảng kiểm duyệt Golden Eval Set — Tập DEV (80 câu)

> Dùng để rà tay 100% nhãn đáp án bậc 2/1 và dùng cho phân tích lỗi (Error Analysis) trong Phase 1–2.
> Phiên bản bộ đề: `1.0.0` | Kho đối chiếu: `599` bản ghi (`sha256[:12] = f3377e615bee`) | Số câu: **80**.

## Quy ước chấm độ sát (`relevance`)
- **`2` (Rất sát):** đúng kỹ năng + khớp trực tiếp chủ đề trong `jd_quote` và/hoặc đúng `target_role`.
- **`1` (Tạm dùng được):** đúng kỹ năng nhưng rộng/tổng quan hơn hoặc lệch Role phụ.
- **`∅` (Câu bẫy):** `is_negative = true`, đáp án mong đợi là **trả rỗng `[]`**.

## Phân bổ theo nhóm

| Nhóm (`category`) | Số câu | Có `canonical_code` | `canonical_code = null` |
| --- | :---: | :---: | :---: |
| `acronym_exact_tech` | 16 | 0 | 16 |
| `core_canonical` | 12 | 12 | 0 |
| `detailed_jd_competing` | 16 | 8 | 8 |
| `negative_in_domain_absent` | 8 | 0 | 8 |
| `negative_out_of_domain` | 6 | 0 | 6 |
| `role_disambiguation` | 6 | 3 | 3 |
| `vietnamese_synonym` | 16 | 0 | 16 |

## Chi tiết từng câu hỏi để kiểm duyệt

### 1. `dev-001` — NestJS (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`FW_NESTJS` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Phát triển RESTful API backend bằng NestJS và TypeScript."
- **Đáp án bậc `2` (Rất sát):**
  - `fw-nestjs-official-docs` — **NestJS Official Documentation** (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
  - `deeplink-nestjs-documentation-validation-pipes-dto` — **NestJS Documentation — Validation Pipes & DTO** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `deeplink-nestjs-documentation-authentication-jwt-guards` — NestJS Documentation — Authentication (JWT & Guards) (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK, SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
  - `deeplink-nestjs-documentation-authorization-guards` — NestJS Documentation — Authorization Guards (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK`)
  - `deeplink-nestjs-documentation-testing-unit-e2e` — NestJS Documentation — Testing (Unit & E2E) (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK, SPEC_QA_TEST, SPEC_SOFTWARE_ENG`)
  - `be-guide-awesome-nodejs` — Awesome Node.js — Backend Packages & Best Practices (`guide` / `all` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Chốt chặn kỹ năng backend lõi FW_NESTJS; tài liệu gốc NestJS phải đứng đầu.

### 2. `dev-002` — Qdrant Vector Database (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`DB_QDRANT` | `feature_key`=`skills.databases` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Thiết kế và vận hành kho vector Qdrant phục vụ tìm kiếm ngữ nghĩa RAG."
- **Đáp án bậc `2` (Rất sát):**
  - `db-qdrant-official-docs` — **Qdrant Vector Database Documentation** (`docs` / `beginner` / `SPEC_BACKEND, SPEC_DATA`)
  - `ai-practice-rag-techniques` — **RAG Techniques — 30+ Implementations & Notebooks** (`practice` / `intermediate` / `SPEC_AI_ML, SPEC_BACKEND`)
- **Ghi chú:** Chốt chặn DB_QDRANT (kho vector cốt lõi của hệ thống Skill Gap RAG).

### 3. `dev-003` — Chứng chỉ OSCP (`core_canonical` · `medium`)
- **Input:** `canonical_code`=`PCERT_OSCP` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Ưu tiên ứng viên có chứng chỉ OSCP hoặc kinh nghiệm kiểm thử xâm nhập thực chiến."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-oscp-offsec` — **OffSec PEN-200 / OSCP Certification Overview** (`certification` / `advanced` / `SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
  - `exp-pcert-oscp-htb-academy` — **Hack The Box Academy — Penetration Tester Job Role Path** (`practice` / `advanced` / `SPEC_SECURITY`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-adv-portswigger-academy` — PortSwigger Web Security Academy — Advanced Exploit Labs (`practice` / `advanced` / `SPEC_SECURITY`)
- **Ghi chú:** Kiểm chứng mã chứng chỉ bảo mật mới bổ sung PCERT_OSCP trên kho 599.

### 4. `dev-004` — Snowflake Data Warehouse (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`DB_SNOWFLAKE` | `feature_key`=`skills.databases` | `target_role`=`SPEC_DATA`
- **JD quote:** "Xây dựng data warehouse và tối ưu truy vấn phân tích trên Snowflake."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-db-snowflake-docs` — **Snowflake Official Documentation & Architecture Guides** (`docs` / `intermediate` / `SPEC_DATA, SPEC_AI_ML`)
  - `exp-db-snowflake-quickstarts` — **Snowflake Quickstarts — Hands-on Data Engineering Labs** (`practice` / `intermediate` / `SPEC_DATA`)
- **Ghi chú:** Kiểm chứng mã DB_SNOWFLAKE mới bổ sung cho nhóm Data Engineering.

### 5. `dev-005` — Oracle Cloud Infrastructure (OCI) (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`CLD_OCI` | `feature_key`=`skills.cloud_platforms` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Triển khai hạ tầng cloud VCN và Compute trên Oracle Cloud Infrastructure (OCI)."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-cld-oci-docs` — **Oracle Cloud Infrastructure (OCI) Official Documentation** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Kiểm chứng mã CLD_OCI mới bổ sung (chỉ có 1 tài liệu chuẩn ở Tầng 1).

### 6. `dev-006` — Chứng chỉ tiếng Anh VSTEP B2 (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`LCERT_CEFR_VSTEP` | `feature_key`=`languages.certificates` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Đạt trình độ tiếng Anh tương đương bậc 4/6 khung năng lực ngoại ngữ VSTEP hoặc CEFR B2."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-lcert-vstep-vnu` — **Kỳ thi VSTEP — Khung năng lực ngoại ngữ 6 bậc (B1–C1)** (`guide` / `all` / `SPEC_SOFTWARE_ENG`)
  - `exp-lcert-cefr-coe` — **Cambridge English — CEFR Framework & Proficiency Levels** (`guide` / `all` / `SPEC_SOFTWARE_ENG`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-lcert-vn-abc-mapping` — Wikipedia — Khung năng lực ngoại ngữ 6 bậc dùng cho Việt Nam (`guide` / `all` / `SPEC_SOFTWARE_ENG`)
- **Ghi chú:** Kiểm chứng mã ngoại ngữ LCERT_CEFR_VSTEP phổ biến ở thị trường Việt Nam.

### 7. `dev-007` — Figma UI/UX Design (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`TOOL_FIGMA` | `feature_key`=`skills.tools` | `target_role`=`SPEC_UI_UX_DESIGN`
- **JD quote:** "Thiết kế wireframe, prototype tương tác và component library bằng Figma."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-figma-help` — **Figma Learn — Design & Prototyping Guides** (`course` / `beginner` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
  - `coursera-google-ux-design` — **Google UX Design Professional Certificate** (`course` / `beginner` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-ux-roadmap-design-system` — roadmap.sh — Design System Roadmap (`roadmap` / `intermediate` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
  - `exp-ux-design-systems-handbook` — Design Systems Handbook — InVision / DesignBetter (`book` / `advanced` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
  - `exp-ux-material-3` — Google Material Design 3 — Official Design Guidelines (`docs` / `intermediate` / `SPEC_UI_UX_DESIGN, SPEC_MOBILE, SPEC_FRONTEND`)
  - `ux-guide-laws-of-ux` — Laws of UX — Principles for Interface & Product Design (`guide` / `beginner` / `SPEC_UI_UX_DESIGN, SPEC_PRODUCT_BA_PM, SPEC_FRONTEND`)
  - `exp-ux-w3c-design-tokens` — W3C Design Tokens Format Specification (`docs` / `advanced` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
- **Ghi chú:** Kiểm chứng Role yếu SPEC_UI_UX_DESIGN sau khi mở rộng lên 22 bản ghi.

### 8. `dev-008` — Chứng chỉ mạng Cisco CCNP (`core_canonical` · `medium`)
- **Input:** `canonical_code`=`PCERT_CCNP` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Có chứng chỉ Cisco CCNP Enterprise hoặc kiến thức tương đương về định tuyến doanh nghiệp."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-ccnp-cisco` — **Cisco CCNP Enterprise Certification Roadmap** (`certification` / `intermediate` / `SPEC_NETWORK, SPEC_DEVOPS_CLOUD`)
  - `exp-net-cnp3-book` — **Computer Networking: Principles, Protocols and Practice (Open Book)** (`book` / `advanced` / `SPEC_NETWORK, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-net-cloudflare-bgp` — Cloudflare Learning Center — What Is BGP Routing? (`guide` / `advanced` / `SPEC_NETWORK, SPEC_SECURITY`)
  - `exp-pcert-ccie-cisco` — Cisco CCIE Enterprise Infrastructure Certification (`certification` / `advanced` / `SPEC_NETWORK, SPEC_SOLUTION_ARCH`)
- **Ghi chú:** Kiểm chứng Role yếu SPEC_NETWORK và mã PCERT_CCNP mới bổ sung.

### 9. `dev-009` — Hệ thống nhúng RTOS & Embedded Linux (`core_canonical` · `medium`)
- **Input:** `canonical_code`=`DOMK_EMBEDDED_RTOS` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_EMBEDDED_IOT`
- **JD quote:** "Lập trình firmware C với FreeRTOS hoặc xây dựng hệ điều hành Embedded Linux."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-domk-freertos-book` — **FreeRTOS Official Books & Real-Time Kernel Manual** (`book` / `advanced` / `SPEC_EMBEDDED_IOT`)
  - `exp-domk-bootlin-embedded` — **Bootlin — Free Embedded Linux & Kernel Training Materials** (`course` / `advanced` / `SPEC_EMBEDDED_IOT`)
- **Ghi chú:** Kiểm chứng vai trò SPEC_EMBEDDED_IOT và mã DOMK_EMBEDDED_RTOS mới bổ sung.

### 10. `dev-010` — Datadog APM & Monitoring (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`TOOL_DATADOG` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Thiết lập dashboard giám sát logs, metrics và cảnh báo sự cố bằng Datadog."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-datadog-docs` — **Datadog Official Documentation — APM, Logs & Metrics** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-tool-sentry-docs` — Sentry Documentation — Error Monitoring & Performance (`docs` / `intermediate` / `SPEC_FRONTEND, SPEC_BACKEND, SPEC_MOBILE, SPEC_DEVOPS_CLOUD`)
- **Ghi chú:** Kiểm chứng mã TOOL_DATADOG; docs Datadog phải thắng Sentry khi JD nêu đích danh Datadog.

### 11. `dev-011` — Oracle Database (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`DB_ORACLE` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Phát triển truy vấn PL/SQL và tối ưu cơ sở dữ liệu Oracle cho hệ thống ngân hàng."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-db-oracle-docs` — **Oracle Database Official Documentation** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_DATA`)
  - `exp-adv-use-the-index-luke` — **Use The Index, Luke! — SQL Indexing & Query Tuning** (`book` / `advanced` / `SPEC_BACKEND, SPEC_DATA, SPEC_SOLUTION_ARCH`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pcert-oracle-cert` — Oracle Database Learning & Certification Docs (`certification` / `intermediate` / `SPEC_BACKEND, SPEC_DATA`)
- **Ghi chú:** Kiểm chứng mã DB_ORACLE mới bổ sung cho khối Backend/Enterprise.

### 12. `dev-012` — ASP.NET Core Blazor (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`FW_BLAZOR` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Xây dựng giao diện web tương tác với C# và ASP.NET Core Blazor."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-fw-blazor-docs` — **Microsoft Learn — ASP.NET Core Blazor Official Docs** (`docs` / `intermediate` / `SPEC_FULLSTACK, SPEC_BACKEND`)
- **Ghi chú:** Kiểm chứng mã FW_BLAZOR mới bổ sung (1 tài liệu chuẩn ở Tầng 1).

### 13. `dev-013` — NestJS Authentication & Authorization (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`FW_NESTJS` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Triển khai xác thực JWT và phân quyền bằng Guards, ValidationPipe trong NestJS."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-nestjs-documentation-authentication-jwt-guards` — **NestJS Documentation — Authentication (JWT & Guards)** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK, SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
  - `deeplink-nestjs-documentation-authorization-guards` — **NestJS Documentation — Authorization Guards** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `deeplink-nestjs-documentation-validation-pipes-dto` — NestJS Documentation — Validation Pipes & DTO (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK`)
  - `fw-nestjs-official-docs` — NestJS Official Documentation (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Deep Link về JWT & Guards phải xếp trên docs NestJS tổng quan.

### 14. `dev-014` — FastAPI OAuth2 & JWT Security (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`FW_FASTAPI` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Bảo vệ endpoint FastAPI bằng OAuth2 password bearer flow và xác thực JWT token."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-fastapi-security-oauth2-jwt-tutorial` — **FastAPI — Security & OAuth2/JWT Tutorial** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK, SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-fastapi-user-guide` — FastAPI User Guide (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Deep Link bảo mật OAuth2/JWT của FastAPI phải thắng User Guide tổng quan.

### 15. `dev-015` — Next.js Caching & Revalidation (`detailed_jd_competing` · `hard`)
- **Input:** `canonical_code`=`FW_NEXTJS` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Tối ưu chiến lược caching, ISR revalidation và streaming SSR trong Next.js App Router."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-patterns-dev` — **Next.js Official Docs — Caching & Revalidating Architecture** (`docs` / `advanced` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-nextjs-official-docs` — Next.js Documentation (`docs` / `beginner` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
  - `exp-adv-webdev-vitals` — web.dev — Core Web Vitals & Rendering Performance (`guide` / `advanced` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
  - `deeplink-next-js-docs-app-router-installation-setup` — Next.js Docs — App Router Installation & Setup (`docs` / `intermediate` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
- **Ghi chú:** Tài liệu nâng cao về Caching & Revalidating Architecture phải vượt lên trên docs cài đặt cơ bản.

### 16. `dev-016` — Docker Multi-Stage Dockerfile (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`TOOL_DOCKER` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Viết Dockerfile áp dụng multi-stage builds để giảm kích thước image và tối ưu cache layer."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-docker-docs-dockerfile-best-practices` — **Docker Docs — Dockerfile Best Practices** (`docs` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `tool-docker-get-started` — Docker Get Started & Manuals (`docs` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `deeplink-docker-docs-get-started-with-docker-compose` — Docker Docs — Get Started with Docker Compose (`docs` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `roadmap-docker` — roadmap.sh — Docker Roadmap (`roadmap` / `all` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Deep Link Dockerfile Best Practices phải thắng Docker Get Started chung trong 15 bài TOOL_DOCKER.

### 17. `dev-017` — Kubernetes Production HA Cluster (`detailed_jd_competing` · `hard`)
- **Input:** `canonical_code`=`TOOL_K8S` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Thiết kế và vận hành cụm Kubernetes sẵn sàng cao (HA control plane, etcd quorum, hardening) cho production."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-k8s-prod-best-practices` — **Kubernetes Official Production Environment & Best Practices** (`docs` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_SOLUTION_ARCH`)
  - `gh-k8s-the-hard-way` — **Kubernetes The Hard Way** (`practice` / `advanced` / `SPEC_DEVOPS_CLOUD`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `pcert-cka-cncf` — CNCF Certified Kubernetes Administrator (CKA) Exam Curriculum (`certification` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `cert-cks-study-guide` — Certified Kubernetes Security Specialist (CKS) — Study Guide (`certification` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_SECURITY`)
  - `tool-kubernetes-tutorials` — Kubernetes Official Tutorials (`course` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Tài liệu Production Environment & Kubernetes The Hard Way phải thắng các bài beginner trong 20 bài TOOL_K8S.

### 18. `dev-018` — PostgreSQL Internals & Query Tuning (`detailed_jd_competing` · `hard`)
- **Input:** `canonical_code`=`DB_POSTGRES` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Hiểu sâu cơ chế MVCC, VACUUM, WAL và tối ưu execution plan cho cơ sở dữ liệu PostgreSQL tải cao."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-postgres-internals` — **The Internals of PostgreSQL (Hironobu Suzuki)** (`book` / `advanced` / `SPEC_BACKEND, SPEC_DATA, SPEC_SOLUTION_ARCH`)
  - `exp-adv-use-the-index-luke` — **Use The Index, Luke! — SQL Indexing & Query Tuning** (`book` / `advanced` / `SPEC_BACKEND, SPEC_DATA, SPEC_SOLUTION_ARCH`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `db-postgres-official-docs` — PostgreSQL Official Documentation (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
  - `roadmap-postgresql-dba` — roadmap.sh — Postgresql Dba Roadmap (`roadmap` / `all` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Hai sách nâng cao về Internals & SQL Indexing phải đứng trên docs PostgreSQL cơ bản.

### 19. `dev-019` — Playwright CI Sharding (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`FW_PLAYWRIGHT` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Tối ưu thời gian chạy bộ test E2E lớn bằng Playwright sharding và chạy song song trên CI."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-playwright-sharding` — **Playwright Official Docs — Sharding & CI Parallelism at Scale** (`docs` / `advanced` / `SPEC_QA_TEST, SPEC_FRONTEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-playwright-official` — Playwright Official Documentation (`docs` / `beginner` / `SPEC_QA_TEST, SPEC_SOFTWARE_ENG`)
  - `deeplink-next-js-docs-testing-guide-jest-vitest-playwright` — Next.js Docs — Testing Guide (Jest, Vitest & Playwright) (`docs` / `intermediate` / `SPEC_FRONTEND, SPEC_FULLSTACK, SPEC_QA_TEST, SPEC_SOFTWARE_ENG`)
- **Ghi chú:** Docs chuyên sâu về Sharding phải thắng trang chủ Playwright.

### 20. `dev-020` — Apache Spark Performance Tuning (`detailed_jd_competing` · `hard`)
- **Input:** `canonical_code`=`FW_SPARK` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_DATA`
- **JD quote:** "Xử lý data skew, tối ưu bộ nhớ executor, serialization và partitioning trong Apache Spark."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-spark-tuning` — **Apache Spark Official Tuning & Performance Guide** (`docs` / `advanced` / `SPEC_DATA`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-spark-official` — Apache Spark Official Documentation (`docs` / `intermediate` / `SPEC_DATA, SPEC_AI_ML`)
  - `data-practice-de-zoomcamp` — DataTalksClub — Data Engineering Zoomcamp (Free 12 Weeks) (`practice` / `intermediate` / `SPEC_DATA, SPEC_AI_ML`)
- **Ghi chú:** Hướng dẫn Spark Tuning phải vượt lên trên Spark Docs chung.

### 21. `dev-021` — React Hooks & State Management (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Thành thạo quản lý state, tối ưu re-render và đồng bộ hóa side-effects bằng built-in React Hooks."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-react-docs-managing-state` — **React Docs — Managing State** (`docs` / `beginner` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
  - `deeplink-react-docs-synchronizing-with-effects` — **React Docs — Synchronizing with Effects** (`docs` / `beginner` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
  - `deeplink-react-reference-built-in-hooks` — **React Reference — Built-in Hooks** (`docs` / `beginner` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-react-official-learn` — Learn React — Official Documentation (`docs` / `beginner` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
  - `fe-guide-awesome-react` — Awesome React — Ecosystem, State & Testing Guides (`guide` / `all` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
- **Ghi chú:** Không có canonical_code: Tầng 2/3 phải kéo trúng 3 Deep Link về State/Effects/Hooks của React.

### 22. `dev-022` — Docker Rootless Container Security (`detailed_jd_competing` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Vận hành Docker daemon ở chế độ rootless non-root để giảm thiểu bề mặt tấn công container."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-docker-docs-container-security-overview` — **Docker Docs — Container Security Overview** (`docs` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND, SPEC_SECURITY`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `deeplink-docker-docs-dockerfile-best-practices` — Docker Docs — Dockerfile Best Practices (`docs` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `tool-docker-get-started` — Docker Get Started & Manuals (`docs` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Không có canonical_code: phải vớt trúng Deep Link Container Security Overview.

### 23. `dev-023` — Supabase pgvector Semantic Search (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Lưu trữ embedding bằng cột vector pgvector trên Supabase PostgreSQL để xây dựng tìm kiếm ngữ nghĩa."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-supabase-docs-pgvector-semantic-search` — **Supabase Docs — pgvector & Semantic Search** (`docs` / `intermediate` / `SPEC_AI_ML`)
  - `db-pgvector-github` — **pgvector — Open-source Vector Similarity Search for Postgres** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `cld-baas-supabase-docs` — Supabase Official Documentation (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
  - `mslearn-phat-trien-cac-giai-phap-ai-voi-azure-database-for-postgresql` — Microsoft Learn — Phát triển các giải pháp AI với Azure Database for PostgreSQL (`course` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK, SPEC_DEVOPS_CLOUD`)
- **Ghi chú:** Không có canonical_code: Deep Link Supabase pgvector và repo pgvector phải thắng docs chung.

### 24. `dev-024` — Grafana k6 SLO & Load Testing (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Thiết lập ngưỡng SLO thresholds và tích hợp kiểm thử tải tự động bằng Grafana k6 trong CI/CD."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-k6-thresholds` — **Grafana k6 Docs — SLO Thresholds & Distributed Load Testing** (`docs` / `advanced` / `SPEC_QA_TEST, SPEC_BACKEND, SPEC_DEVOPS_CLOUD`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-k6-docs` — Grafana k6 Load Testing Documentation (`docs` / `intermediate` / `SPEC_QA_TEST, SPEC_SOFTWARE_ENG`)
  - `gh-grafana-k6` — Grafana k6 — Modern Load Testing Tool (`practice` / `intermediate` / `SPEC_QA_TEST, SPEC_DEVOPS_CLOUD`)
- **Ghi chú:** Không có canonical_code: bài chuyên sâu SLO Thresholds phải đứng trên docs k6 tổng quan.

### 25. `dev-025` — Product Experimentation & A/B Testing (`detailed_jd_competing` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Thiết kế thí nghiệm A/B testing, phân tích p-value/Bayesian và chỉ số guardrail khi ra mắt tính năng."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pm-growthbook-abtest` — **GrowthBook Docs — Experimentation & A/B Testing Statistics** (`docs` / `advanced` / `SPEC_PRODUCT_BA_PM, SPEC_DATA`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pm-svpg-articles` — Silicon Valley Product Group (SVPG) — Product Strategy & Discovery (`guide` / `advanced` / `SPEC_PRODUCT_BA_PM`)
  - `coursera-uva-product-mgmt` — Digital Product Management Specialization (`course` / `intermediate` / `SPEC_PRODUCT_BA_PM`)
  - `exp-tool-mixpanel-docs` — Mixpanel Developer & Product Analytics Docs (`docs` / `intermediate` / `SPEC_PRODUCT_BA_PM, SPEC_DATA`)
- **Ghi chú:** Không có canonical_code: tài liệu chuyên sâu A/B Testing Statistics của GrowthBook phải đứng đầu.

### 26. `dev-026` — Enterprise Design Systems & Tokens (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_UI_UX_DESIGN`
- **JD quote:** "Xây dựng Design System quy mô lớn, chuẩn hóa Design Tokens giữa Figma và đội ngũ frontend."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-ux-w3c-design-tokens` — **W3C Design Tokens Format Specification** (`docs` / `advanced` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
  - `exp-ux-design-systems-handbook` — **Design Systems Handbook — InVision / DesignBetter** (`book` / `advanced` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
  - `exp-ux-roadmap-design-system` — **roadmap.sh — Design System Roadmap** (`roadmap` / `intermediate` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-ux-material-3` — Google Material Design 3 — Official Design Guidelines (`docs` / `intermediate` / `SPEC_UI_UX_DESIGN, SPEC_MOBILE, SPEC_FRONTEND`)
  - `tool-figma-help` — Figma Learn — Design & Prototyping Guides (`course` / `beginner` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
- **Ghi chú:** Không có canonical_code: 3 tài liệu chuyên sâu về Design Systems & Design Tokens phải dẫn đầu.

### 27. `dev-027` — FastAPI Testing with TestClient (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Viết bộ kiểm thử tích hợp tự động cho API FastAPI sử dụng TestClient và PyTest."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-fastapi-automated-testing-with-testclient` — **FastAPI — Automated Testing with TestClient** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK, SPEC_QA_TEST, SPEC_SOFTWARE_ENG`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-pytest-official` — PyTest Official Documentation (`docs` / `beginner` / `SPEC_QA_TEST, SPEC_BACKEND, SPEC_AI_ML`)
  - `fw-fastapi-user-guide` — FastAPI User Guide (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Không có canonical_code: Deep Link FastAPI TestClient phải thắng PyTest/FastAPI chung.

### 28. `dev-028` — Terraform Modules & Remote State (`detailed_jd_competing` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Thiết kế Terraform modules tái sử dụng, quản lý remote state locking và đa môi trường ở quy mô lớn."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-terraform-modules` — **HashiCorp Terraform — State & Module Architecture at Scale** (`docs` / `advanced` / `SPEC_DEVOPS_CLOUD`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `tool-terraform-tutorials` — HashiCorp Terraform Tutorials (`course` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `roadmap-terraform` — roadmap.sh — Terraform Roadmap (`roadmap` / `all` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `devops-practice-exercises` — DevOps Exercises — 2,600+ Questions & Hands-on Scenarios (`practice` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Không có canonical_code: tài liệu State & Module Architecture phải thắng tutorials cơ bản.

### 29. `dev-029` — Lập trình bất đồng bộ trong Python (`vietnamese_synonym` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Xây dựng API Python xử lý đồng thời nhiều tác vụ bằng async/await không chặn luồng."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-fastapi-concurrency-async-await` — **FastAPI — Concurrency & Async/Await** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-fastapi-user-guide` — FastAPI User Guide (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Diễn đạt hoàn toàn bằng tiếng Việt cho chủ đề Python/FastAPI concurrency async/await.

### 30. `dev-030` — Phân quyền theo dòng dữ liệu PostgreSQL (`vietnamese_synonym` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Thiết lập chính sách kiểm soát truy cập ở mức từng dòng bảng dữ liệu cho hệ thống nhiều người dùng."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-supabase-docs-row-level-security-postgresql-rls` — **Supabase Docs — Row Level Security (PostgreSQL RLS)** (`docs` / `advanced` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `cld-baas-supabase-docs` — Supabase Official Documentation (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
  - `db-postgres-official-docs` — PostgreSQL Official Documentation (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Diễn đạt tiếng Việt không dùng viết tắt RLS để đo khả năng hiểu ngữ nghĩa song ngữ.

### 31. `dev-031` — Tối ưu chỉ mục truy vấn SQL (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Phân tích kế hoạch thực thi câu lệnh, đánh chỉ mục B-Tree và cải thiện tốc độ truy vấn cơ sở dữ liệu."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-use-the-index-luke` — **Use The Index, Luke! — SQL Indexing & Query Tuning** (`book` / `advanced` / `SPEC_BACKEND, SPEC_DATA, SPEC_SOLUTION_ARCH`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-adv-postgres-internals` — The Internals of PostgreSQL (Hironobu Suzuki) (`book` / `advanced` / `SPEC_BACKEND, SPEC_DATA, SPEC_SOLUTION_ARCH`)
  - `prefix-skills-databases-postgres-ddl` — PostgreSQL Documentation — Data Modeling & Indexing (`docs` / `beginner` / `SPEC_BACKEND, SPEC_DATA`)
  - `pl-sql-postgresql-reference` — PostgreSQL Tutorial & SQL Language Reference (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Diễn đạt tiếng Việt cho SQL indexing & query tuning.

### 32. `dev-032` — Đánh giá chất lượng hệ thống hỏi đáp truy xuất tài liệu (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Xây dựng pipeline truy xuất ngữ nghĩa kết hợp mô hình ngôn ngữ lớn và đo lường độ trung thực câu trả lời."
- **Đáp án bậc `2` (Rất sát):**
  - `domk-genai-eval-ragas` — **Ragas — Evaluation Framework for RAG Pipelines** (`docs` / `intermediate` / `SPEC_AI_ML`)
  - `ai-practice-llm-zoomcamp` — **DataTalksClub — LLM Zoomcamp (RAG & Evaluation Practice)** (`practice` / `beginner` / `SPEC_AI_ML`)
  - `ai-practice-rag-techniques` — **RAG Techniques — 30+ Implementations & Notebooks** (`practice` / `intermediate` / `SPEC_AI_ML, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `domk-rag-hf-cookbook` — Retrieval-Augmented Generation Guide (`course` / `beginner` / `SPEC_AI_ML`)
- **Ghi chú:** Mô tả tiếng Việt cho RAG + RAG Evaluation không nhắc từ khóa tiếng Anh.

### 33. `dev-033` — Điều phối container trên cụm máy chủ (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Triển khai, nhân bản Pod, tự phục hồi và cân bằng tải ứng dụng đóng gói trên cụm nhiều nút."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-kubernetes-docs-deployments` — **Kubernetes Docs — Deployments** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `tool-kubernetes-tutorials` — **Kubernetes Official Tutorials** (`course` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-adv-k8s-prod-best-practices` — Kubernetes Official Production Environment & Best Practices (`docs` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_SOLUTION_ARCH`)
  - `roadmap-kubernetes` — roadmap.sh — Kubernetes Roadmap (`roadmap` / `all` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `gh-book-ci-cd-with-docker-and-kubernetes-book` — CI/CD with Docker and Kubernetes Book (`book` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Kubernetes container orchestration & Deployments.

### 34. `dev-034` — Nguyên lý đánh giá khả năng sử dụng giao diện (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_UI_UX_DESIGN`
- **JD quote:** "Rà soát giao diện người dùng theo 10 quy tắc heuristic và các định luật tâm lý học thiết kế."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-ux-nng-heuristics` — **Nielsen Norman Group — 10 Usability Heuristics for UI Design** (`guide` / `intermediate` / `SPEC_UI_UX_DESIGN, SPEC_PRODUCT_BA_PM`)
  - `ux-guide-laws-of-ux` — **Laws of UX — Principles for Interface & Product Design** (`guide` / `beginner` / `SPEC_UI_UX_DESIGN, SPEC_PRODUCT_BA_PM, SPEC_FRONTEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-ux-nng-research-methods` — Nielsen Norman Group — When to Use Which UX Research Methods (`guide` / `advanced` / `SPEC_UI_UX_DESIGN, SPEC_PRODUCT_BA_PM`)
  - `exp-ux-idf-research` — Interaction Design Foundation — UX Design Literature & Guides (`guide` / `intermediate` / `SPEC_UI_UX_DESIGN, SPEC_PRODUCT_BA_PM`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Usability Heuristics & Laws of UX.

### 35. `dev-035` — Định tuyến liên mạng quy mô Internet (`vietnamese_synonym` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Hiểu cơ chế trao đổi bảng định tuyến giữa các hệ thống tự trị và kiến trúc mạng phân tán toàn cầu."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-net-cloudflare-bgp` — **Cloudflare Learning Center — What Is BGP Routing?** (`guide` / `advanced` / `SPEC_NETWORK, SPEC_SECURITY`)
  - `exp-net-cnp3-book` — **Computer Networking: Principles, Protocols and Practice (Open Book)** (`book` / `advanced` / `SPEC_NETWORK, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-net-linux-networking` — Linux Kernel Networking Documentation (`docs` / `advanced` / `SPEC_NETWORK, SPEC_DEVOPS_CLOUD, SPEC_EMBEDDED_IOT`)
  - `exp-pcert-ccnp-cisco` — Cisco CCNP Enterprise Certification Roadmap (`certification` / `intermediate` / `SPEC_NETWORK, SPEC_DEVOPS_CLOUD`)
- **Ghi chú:** Diễn đạt tiếng Việt cho BGP routing & Internet networking protocols.

### 36. `dev-036` — Ảo hóa máy chủ và sao lưu khôi phục thảm họa (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_IT_SUPPORT`
- **JD quote:** "Quản trị máy ảo KVM/ESXi, cụm máy chủ ảo hóa và lên lịch sao lưu dự phòng dữ liệu."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-proxmox-docs` — **Proxmox VE Official Administration Guide** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_IT_SUPPORT, SPEC_NETWORK`)
  - `exp-pcert-vmware-docs` — **VMware by Broadcom — Technical Documentation Portal** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_IT_SUPPORT, SPEC_NETWORK`)
  - `exp-pcert-veeam-help` — **Veeam Backup & Replication — Official Help Center** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_NETWORK, SPEC_IT_SUPPORT`)
  - `exp-tool-hyperv-docs` — **Microsoft Learn — Hyper-V on Windows Server Documentation** (`docs` / `intermediate` / `SPEC_IT_SUPPORT, SPEC_DEVOPS_CLOUD, SPEC_NETWORK`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Virtualization & Backup/Disaster Recovery.

### 37. `dev-037` — Hệ thống phân tán và thuật toán đồng thuận (`vietnamese_synonym` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOLUTION_ARCH`
- **JD quote:** "Thiết kế hệ thống lưu trữ phân mảnh chịu lỗi cao, nhân bản dữ liệu và đồng thuận giữa các nút."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-mit-65840` — **MIT 6.5840 (6.824) — Distributed Systems Engineering** (`course` / `advanced` / `SPEC_BACKEND, SPEC_SOLUTION_ARCH, SPEC_SOFTWARE_ENG`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `se-book-system-design-primer` — The System Design Primer (GitHub 380k+ Stars) (`book` / `advanced` / `SPEC_BACKEND, SPEC_SOLUTION_ARCH, SPEC_SOFTWARE_ENG`)
  - `found-microservices-io` — Microservices.io — Microservice Architecture Patterns (`guide` / `advanced` / `SPEC_BACKEND, SPEC_SOFTWARE_ENG, SPEC_SOLUTION_ARCH`)
  - `exp-adv-fowler-architecture` — Martin Fowler — Software Architecture Guide & Patterns (`guide` / `advanced` / `SPEC_SOLUTION_ARCH, SPEC_BACKEND, SPEC_SOFTWARE_ENG`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Distributed Systems & Raft consensus (MIT 6.5840).

### 38. `dev-038` — Tinh chỉnh mô hình ngôn ngữ lớn tiết kiệm tham số (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Huấn luyện thích ứng mô hình ngôn ngữ lớn bằng kỹ thuật ít tham số và căn chỉnh theo phản hồi người dùng."
- **Đáp án bậc `2` (Rất sát):**
  - `domk-finetune-hf-peft` — **Hugging Face PEFT & LoRA Documentation** (`docs` / `advanced` / `SPEC_AI_ML`)
  - `exp-adv-hf-trl` — **Hugging Face TRL — SFT, DPO & RLHF Fine-Tuning Docs** (`docs` / `advanced` / `SPEC_AI_ML`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `coursera-dlai-genai-llms` — Generative AI with Large Language Models (`course` / `intermediate` / `SPEC_AI_ML`)
  - `ai-course-mlabonne-llm` — LLM Course — Scientist & Engineer Roadmaps + Colab Notebooks (`course` / `intermediate` / `SPEC_AI_ML`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Parameter-Efficient Fine-Tuning (PEFT/LoRA) và TRL/DPO.

### 39. `dev-039` — Máy chủ proxy ngược và cân bằng tải web (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Cấu hình cổng vào định tuyến yêu cầu HTTP, kết thúc SSL và giới hạn lưu lượng truy cập cho backend."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-thin-nginx-guide` — **NGINX Official Admin Guide — Reverse Proxy & Load Balancing** (`docs` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `tool-nginx-docs` — **NGINX Official Documentation** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Diễn đạt tiếng Việt cho NGINX reverse proxy & load balancing.

### 40. `dev-040` — Tự động hóa kiểm thử ứng dụng di động (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Viết kịch bản kiểm thử giao diện tự động chạy chéo trên cả thiết bị Android lẫn iOS."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-thin-appium-docs` — **Appium Official Documentation — Mobile Test Automation** (`docs` / `intermediate` / `SPEC_QA_TEST, SPEC_MOBILE`)
  - `gh-appium-appium` — **Appium — Cross-Platform Mobile Automation Repository** (`docs` / `intermediate` / `SPEC_QA_TEST, SPEC_MOBILE`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `qa-course-tau` — Test Automation University — Free QA & Automation Courses (`course` / `beginner` / `SPEC_QA_TEST`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Appium cross-platform mobile test automation.

### 41. `dev-041` — Tự động hóa cấu hình máy chủ không cần agent (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Viết kịch bản khai báo cấu hình đồng loạt nhiều máy chủ Linux qua SSH một cách lặp lại được."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-thin-ansible-docs` — **Ansible Official Documentation — Infrastructure Automation** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD`)
  - `tool-ansible-docs` — **Ansible Official Repository & Automation Docs** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Ansible agentless configuration management.

### 42. `dev-042` — Biến đổi dữ liệu theo mô hình phân tầng trong kho dữ liệu (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_DATA`
- **JD quote:** "Xây dựng lớp bảng trung gian, kiểm thử chất lượng dữ liệu và cập nhật tăng dần bằng SQL cho analytics engineering."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-dbt-best-practices` — **dbt Official Best Practices — Enterprise Analytics Engineering** (`docs` / `advanced` / `SPEC_DATA`)
  - `fw-dbt-official` — **dbt Developer Documentation** (`docs` / `intermediate` / `SPEC_DATA, SPEC_AI_ML`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `data-practice-de-zoomcamp` — DataTalksClub — Data Engineering Zoomcamp (Free 12 Weeks) (`practice` / `intermediate` / `SPEC_DATA, SPEC_AI_ML`)
- **Ghi chú:** Diễn đạt tiếng Việt cho dbt analytics engineering & data transformations.

### 43. `dev-043` — Kiểm thử phát hiện lỗ hổng bảo mật ứng dụng web (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Thực hành đánh giá và khai thác thử nghiệm các lỗ hổng web phổ biến như giả mạo yêu cầu máy chủ và tiêm mã."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-portswigger-academy` — **PortSwigger Web Security Academy — Advanced Exploit Labs** (`practice` / `advanced` / `SPEC_SECURITY`)
  - `domk-appsec-portswigger` — **PortSwigger Web Security Academy (Free Labs)** (`practice` / `intermediate` / `SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
  - `sec-book-owasp-wstg` — **OWASP Web Security Testing Guide (WSTG)** (`book` / `advanced` / `SPEC_SECURITY, SPEC_QA_TEST`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `found-auth-owasp-top10` — OWASP Top 10 Web Application Security Risks (`guide` / `intermediate` / `SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
  - `gh-owasp-cheatsheet` — OWASP Cheat Sheet Series (`guide` / `advanced` / `SPEC_SECURITY, SPEC_BACKEND`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Web Security Testing & Exploitation (PortSwigger / OWASP WSTG).

### 44. `dev-044` — Tối ưu tốc độ hiển thị và độ mượt trang web (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Cải thiện thời gian vẽ nội dung lớn nhất, giảm độ trễ tương tác người dùng và tránh giật bố cục trình duyệt."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-webdev-vitals` — **web.dev — Core Web Vitals & Rendering Performance** (`guide` / `advanced` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `be-book-hpbn` — High Performance Browser Networking (Open Book) (`book` / `advanced` / `SPEC_BACKEND, SPEC_NETWORK, SPEC_FRONTEND, SPEC_DEVOPS_CLOUD`)
  - `exp-adv-patterns-dev` — Next.js Official Docs — Caching & Revalidating Architecture (`docs` / `advanced` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
- **Ghi chú:** Diễn đạt tiếng Việt cho Core Web Vitals (LCP, INP, CLS) & browser rendering performance.

### 45. `dev-045` — RLS (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Cấu hình PostgreSQL RLS policies cho hệ thống multi-tenant."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-supabase-docs-row-level-security-postgresql-rls` — **Supabase Docs — Row Level Security (PostgreSQL RLS)** (`docs` / `advanced` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `cld-baas-supabase-docs` — Supabase Official Documentation (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Từ viết tắt cực ngắn RLS dễ bị nhiễu với Dense-only.

### 46. `dev-046` — OWASP ASVS (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Đánh giá mức độ tuân thủ bảo mật ứng dụng web và API theo tiêu chuẩn OWASP ASVS."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-owasp-asvs` — **OWASP Application Security Verification Standard (ASVS)** (`docs` / `advanced` / `SPEC_SECURITY, SPEC_BACKEND, SPEC_SOLUTION_ARCH`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `sec-book-owasp-wstg` — OWASP Web Security Testing Guide (WSTG) (`book` / `advanced` / `SPEC_SECURITY, SPEC_QA_TEST`)
  - `gh-owasp-cheatsheet` — OWASP Cheat Sheet Series (`guide` / `advanced` / `SPEC_SECURITY, SPEC_BACKEND`)
  - `found-auth-owasp-top10` — OWASP Top 10 Web Application Security Risks (`guide` / `intermediate` / `SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
- **Ghi chú:** Soi độ chính xác khi truy vấn đúng tên chuẩn viết tắt OWASP ASVS.

### 47. `dev-047` — CKA (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Ưu tiên ứng viên sở hữu chứng chỉ CKA của CNCF."
- **Đáp án bậc `2` (Rất sát):**
  - `pcert-cka-cncf` — **CNCF Certified Kubernetes Administrator (CKA) Exam Curriculum** (`certification` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `cert-cka-study-guide` — **Certified Kubernetes Administrator (CKA) — Open Study Guide** (`certification` / `advanced` / `SPEC_DEVOPS_CLOUD`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-k8s-the-hard-way` — Kubernetes The Hard Way (`practice` / `advanced` / `SPEC_DEVOPS_CLOUD`)
  - `exp-adv-k8s-prod-best-practices` — Kubernetes Official Production Environment & Best Practices (`docs` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_SOLUTION_ARCH`)
- **Ghi chú:** Từ viết tắt 3 chữ cái CKA (không ghi rõ Kubernetes trong label).

### 48. `dev-048` — Helm (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Đóng gói, quản lý phiên bản và triển khai ứng dụng bằng Helm charts."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-helm-docs` — **Helm — The Package Manager for Kubernetes Docs** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `gh-helm` — **Helm — The Kubernetes Package Manager** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD`)
- **Ghi chú:** Tên công cụ ngắn Helm trong nhóm skills.tools.

### 49. `dev-049` — OAuth2 / OIDC (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Thiết kế luồng đăng nhập SSO và phân quyền truy cập API theo chuẩn OAuth2 và OIDC."
- **Đáp án bậc `2` (Rất sát):**
  - `found-auth-oauth-net` — **OAuth 2.0 & OIDC Official Reference** (`docs` / `intermediate` / `SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `deeplink-fastapi-security-oauth2-jwt-tutorial` — FastAPI — Security & OAuth2/JWT Tutorial (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK, SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
  - `deeplink-supabase-docs-authentication-jwt` — Supabase Docs — Authentication & JWT (`docs` / `intermediate` / `SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
  - `gh-owasp-cheatsheet` — OWASP Cheat Sheet Series (`guide` / `advanced` / `SPEC_SECURITY, SPEC_BACKEND`)
- **Ghi chú:** Viết tắt chuẩn giao thức xác thực OAuth2 / OIDC.

### 50. `dev-050` — vLLM (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Triển khai suy luận mô hình ngôn ngữ lớn tốc độ cao bằng vLLM."
- **Đáp án bậc `2` (Rất sát):**
  - `fw-vllm-docs` — **vLLM Official Documentation** (`docs` / `advanced` / `SPEC_AI_ML`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `ai-course-mlabonne-llm` — LLM Course — Scientist & Engineer Roadmaps + Colab Notebooks (`course` / `intermediate` / `SPEC_AI_ML`)
- **Ghi chú:** Tên thư viện chuyên biệt vLLM (chỉ có 1 docs chính thức trong kho).

### 51. `dev-051` — PEFT / LoRA (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Áp dụng PEFT và LoRA để fine-tune mô hình ngôn ngữ trên GPU dung lượng giới hạn."
- **Đáp án bậc `2` (Rất sát):**
  - `domk-finetune-hf-peft` — **Hugging Face PEFT & LoRA Documentation** (`docs` / `advanced` / `SPEC_AI_ML`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-adv-hf-trl` — Hugging Face TRL — SFT, DPO & RLHF Fine-Tuning Docs (`docs` / `advanced` / `SPEC_AI_ML`)
  - `ai-course-mlabonne-llm` — LLM Course — Scientist & Engineer Roadmaps + Colab Notebooks (`course` / `intermediate` / `SPEC_AI_ML`)
- **Ghi chú:** Viết tắt kỹ thuật AI chuyên sâu PEFT / LoRA.

### 52. `dev-052` — dbt (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_DATA`
- **JD quote:** "Xây dựng và kiểm thử pipeline biến đổi dữ liệu trên data warehouse bằng dbt."
- **Đáp án bậc `2` (Rất sát):**
  - `fw-dbt-official` — **dbt Developer Documentation** (`docs` / `intermediate` / `SPEC_DATA, SPEC_AI_ML`)
  - `exp-adv-dbt-best-practices` — **dbt Official Best Practices — Enterprise Analytics Engineering** (`docs` / `advanced` / `SPEC_DATA`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `data-practice-de-zoomcamp` — DataTalksClub — Data Engineering Zoomcamp (Free 12 Weeks) (`practice` / `intermediate` / `SPEC_DATA, SPEC_AI_ML`)
- **Ghi chú:** Tên công cụ 3 ký tự viết thường dbt rất nhạy với BM25 vs Dense.

### 53. `dev-053` — OCI (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.cloud_platforms` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Quản trị hạ tầng đám mây và dịch vụ mạng trên OCI."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-cld-oci-docs` — **Oracle Cloud Infrastructure (OCI) Official Documentation** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pcert-oracle-cert` — Oracle Database Learning & Certification Docs (`certification` / `intermediate` / `SPEC_BACKEND, SPEC_DATA`)
- **Ghi chú:** Viết tắt 3 chữ OCI (dễ nhầm lẫn với AWS/GCP nếu embedding yếu).

### 54. `dev-054` — WCAG / ARIA (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_UI_UX_DESIGN`
- **JD quote:** "Đảm bảo giao diện web đạt tiêu chuẩn khả năng truy cập WCAG và thuộc tính ARIA."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-ux-webdev-accessibility` — **web.dev — Learn Accessibility (WCAG & ARIA)** (`course` / `intermediate` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
  - `exp-ux-w3c-wai-tutorials` — **W3C WAI — Web Accessibility Tutorials & Audits** (`docs` / `advanced` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND, SPEC_QA_TEST`)
- **Ghi chú:** Viết tắt tiêu chuẩn trợ năng WCAG / ARIA.

### 55. `dev-055` — BABOK (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Áp dụng quy trình phân tích nghiệp vụ theo khung chuẩn BABOK của IIBA."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pm-iiba-babok` — **IIBA — Guide to Business Analysis & BABOK Overview** (`guide` / `intermediate` / `SPEC_PRODUCT_BA_PM`)
  - `ba-cert-iiba` — **IIBA Business Analysis Certifications (ECBA / CCBA / CBAP)** (`certification` / `intermediate` / `SPEC_PRODUCT_BA_PM`)
- **Ghi chú:** Thuật ngữ chuyên ngành BA ít phổ biến với model embedding chung.

### 56. `dev-056` — GA4 (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Thiết lập theo dõi sự kiện chuyển đổi và báo cáo phễu người dùng bằng GA4."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-ga4-docs` — **Google Analytics 4 (GA4) Help & Documentation** (`docs` / `beginner` / `SPEC_PRODUCT_BA_PM, SPEC_DATA, SPEC_FRONTEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-tool-mixpanel-docs` — Mixpanel Developer & Product Analytics Docs (`docs` / `intermediate` / `SPEC_PRODUCT_BA_PM, SPEC_DATA`)
- **Ghi chú:** Viết tắt GA4 (Google Analytics 4).

### 57. `dev-057` — Wireshark (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Phân tích gói tin TCP/TLS và chẩn đoán sự cố mạng bằng Wireshark."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-wireshark-guide` — **Wireshark Official User's Guide** (`docs` / `intermediate` / `SPEC_NETWORK, SPEC_SECURITY, SPEC_IT_SUPPORT`)
- **Ghi chú:** Tên công cụ mạng đặc thù Wireshark (1 tài liệu đích trong kho).

### 58. `dev-058` — Proxmox VE (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_IT_SUPPORT`
- **JD quote:** "Triển khai cụm máy chủ ảo hóa KVM/LXC và lưu trữ ZFS trên Proxmox VE."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-proxmox-docs` — **Proxmox VE Official Administration Guide** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_IT_SUPPORT, SPEC_NETWORK`)
- **Ghi chú:** Tên sản phẩm ảo hóa đặc thù Proxmox VE.

### 59. `dev-059` — Zabbix (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Giám sát máy chủ, thiết bị mạng SNMP và cấu hình cảnh báo sự cố với Zabbix."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-zabbix-docs` — **Zabbix Official Documentation & Manual** (`docs` / `intermediate` / `SPEC_NETWORK, SPEC_DEVOPS_CLOUD, SPEC_IT_SUPPORT`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-tool-nagios-docs` — Nagios Core Official Source & Monitoring Guide (`docs` / `intermediate` / `SPEC_NETWORK, SPEC_IT_SUPPORT`)
- **Ghi chú:** Tên công cụ giám sát hạ tầng Zabbix.

### 60. `dev-060` — TOGAF (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_SOLUTION_ARCH`
- **JD quote:** "Am hiểu khung kiến trúc doanh nghiệp TOGAF và phương pháp ADM."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-togaf-opengroup` — **The Open Group — TOGAF Standard Introduction** (`certification` / `advanced` / `SPEC_SOLUTION_ARCH, SPEC_PRODUCT_BA_PM`)
- **Ghi chú:** Viết tắt chứng chỉ kiến trúc doanh nghiệp TOGAF.

### 61. `dev-061` — SQL cho phân tích sản phẩm (`role_disambiguation` · `medium`)
- **Input:** `canonical_code`=`PL_SQL` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Viết truy vấn SQL phân tích phễu chuyển đổi, cohort retention và KPI cho nhóm Product/BA."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pm-mode-sql-analytics` — **Mode SQL Tutorial for Data & Product Analysis** (`course` / `intermediate` / `SPEC_PRODUCT_BA_PM, SPEC_DATA`)
  - `coursera-google-data-analytics` — **Google Data Analytics Professional Certificate** (`course` / `beginner` / `SPEC_DATA, SPEC_PRODUCT_BA_PM`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `coursera-ucdavis-sql-ds` — Learn SQL Basics for Data Science Specialization (`course` / `beginner` / `SPEC_DATA, SPEC_BACKEND`)
  - `pl-sql-postgresql-reference` — PostgreSQL Tutorial & SQL Language Reference (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Cùng mã PL_SQL nhưng Role là SPEC_PRODUCT_BA_PM: Mode SQL & Google Data Analytics phải thắng docs DBA.

### 62. `dev-062` — Bảo mật mạng doanh nghiệp & Zero Trust (`role_disambiguation` · `medium`)
- **Input:** `canonical_code`=`DOMK_CLOUD_APP_SEC` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Triển khai kiến trúc Zero Trust, phân đoạn mạng và quản trị tường lửa thế hệ mới."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-net-cloudflare-zero-trust` — **Cloudflare Learning Center — Zero Trust & Network Security** (`guide` / `intermediate` / `SPEC_NETWORK, SPEC_SECURITY`)
  - `exp-pcert-paloalto-docs` — **Palo Alto Networks Technical Documentation & Firewall Guides** (`docs` / `intermediate` / `SPEC_NETWORK, SPEC_SECURITY`)
  - `exp-pcert-fortinet-training` — **Fortinet Training Institute — Cybersecurity Certifications** (`certification` / `intermediate` / `SPEC_NETWORK, SPEC_SECURITY`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-establish-the-guiding-principles-and-core-components-of-zero-trust` — Microsoft Learn — Establish the guiding principles and core components of Zero Trust (`course` / `beginner` / `SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
- **Ghi chú:** Cùng lĩnh vực bảo mật nhưng Role là SPEC_NETWORK: tài liệu Zero Trust mạng/Firewall phải thắng Web AppSec.

### 63. `dev-063` — Kiến trúc đám mây AWS quy mô lớn (`role_disambiguation` · `medium`)
- **Input:** `canonical_code`=`CLD_AWS` | `feature_key`=`skills.cloud_platforms` | `target_role`=`SPEC_SOLUTION_ARCH`
- **JD quote:** "Thiết kế kiến trúc AWS chịu lỗi cao, đa vùng sẵn sàng và đạt chuẩn Well-Architected cho Solution Architect."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-aws-well-architected-rel` — **AWS Well-Architected Framework — Reliability Pillar** (`docs` / `advanced` / `SPEC_SOLUTION_ARCH, SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `cert-aws-saa-official` — **AWS Certified Solutions Architect — Associate Exam Guide** (`certification` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_SOLUTION_ARCH, SPEC_BACKEND`)
  - `coursera-aws-solutions-arch` — **AWS Cloud Solutions Architect Professional Certificate** (`certification` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_SOLUTION_ARCH`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-book-aws-well-architected-framework` — AWS Well-Architected Framework (`book` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `cld-aws-official-docs` — AWS Documentation & Getting Started (`docs` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Cùng mã CLD_AWS nhưng Role là SPEC_SOLUTION_ARCH: tài liệu Solutions Architect & Reliability Pillar phải dẫn đầu.

### 64. `dev-064` — Tối ưu hiệu năng ứng dụng Android (`role_disambiguation` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_MOBILE`
- **JD quote:** "Cải thiện thời gian khởi động app, giảm recomposition và tối ưu bộ nhớ trên ứng dụng Android Kotlin."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-android-performance` — **Android Developers — App Performance & Architecture Guide** (`docs` / `advanced` / `SPEC_MOBILE`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mob-course-android-dev` — Android Developers — Official Jetpack Compose & Kotlin Courses (`course` / `beginner` / `SPEC_MOBILE`)
  - `coursera-meta-android` — Meta Android Developer Professional Certificate (`course` / `beginner` / `SPEC_MOBILE`)
- **Ghi chú:** Tối ưu hiệu năng với Role SPEC_MOBILE phải trả Android Performance, không bị kéo sang Web Performance.

### 65. `dev-065` — Kiểm thử bảo mật cho kỹ sư QA (`role_disambiguation` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Thực hiện kiểm thử bảo mật ứng dụng web có hệ thống trong quy trình kiểm thử chất lượng QA."
- **Đáp án bậc `2` (Rất sát):**
  - `sec-book-owasp-wstg` — **OWASP Web Security Testing Guide (WSTG)** (`book` / `advanced` / `SPEC_SECURITY, SPEC_QA_TEST`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `qa-course-tau` — Test Automation University — Free QA & Automation Courses (`course` / `beginner` / `SPEC_QA_TEST`)
  - `coursera-umn-software-testing` — Software Testing and Automation Specialization (`course` / `intermediate` / `SPEC_QA_TEST, SPEC_SOFTWARE_ENG`)
  - `exp-adv-owasp-asvs` — OWASP Application Security Verification Standard (ASVS) (`docs` / `advanced` / `SPEC_SECURITY, SPEC_BACKEND, SPEC_SOLUTION_ARCH`)
- **Ghi chú:** Chủ đề security kết hợp Role SPEC_QA_TEST phải ưu tiên OWASP Web Security Testing Guide (WSTG).

### 66. `dev-066` — Chuẩn thiết kế giao diện cho ứng dụng di động (`role_disambiguation` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_MOBILE`
- **JD quote:** "Thiết kế giao diện tuân thủ chuẩn mực trải nghiệm gốc trên iOS và Android (HIG, Material Design 3)."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-ux-apple-hig` — **Apple Human Interface Guidelines (HIG)** (`docs` / `advanced` / `SPEC_UI_UX_DESIGN, SPEC_MOBILE`)
  - `exp-ux-material-3` — **Google Material Design 3 — Official Design Guidelines** (`docs` / `intermediate` / `SPEC_UI_UX_DESIGN, SPEC_MOBILE, SPEC_FRONTEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `tool-figma-help` — Figma Learn — Design & Prototyping Guides (`course` / `beginner` / `SPEC_UI_UX_DESIGN, SPEC_FRONTEND`)
- **Ghi chú:** UI/UX gắn với Role SPEC_MOBILE phải kéo lên Apple HIG và Google Material Design 3.

### 67. `dev-067` — Kế toán thuế doanh nghiệp (`negative_out_of_domain` · `easy`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Lập tờ khai thuế GTGT, quyết toán thuế thu nhập doanh nghiệp và hạch toán sổ sách kế toán."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)**
- **Ghi chú:** Câu bẫy ngoài ngành IT hoàn toàn; hệ thống phải trả rỗng thay vì đoán bừa.

### 68. `dev-068` — Pha chế cà phê Barista (`negative_out_of_domain` · `easy`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Thành thạo chiết xuất Espresso, đánh sữa Latte Art và vận hành máy pha cà phê chuyên nghiệp."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)**
- **Ghi chú:** Câu bẫy ngành F&B hoàn toàn ngoài phạm vi kho học liệu IT.

### 69. `dev-069` — Luật đất đai & hợp đồng bất động sản (`negative_out_of_domain` · `easy`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Tư vấn pháp lý chuyển nhượng quyền sử dụng đất, thẩm định sổ đỏ và tranh chấp bất động sản."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)**
- **Ghi chú:** Câu bẫy ngành luật hoàn toàn ngoài kho học liệu IT.

### 70. `dev-070` — Nghiệp vụ khai báo hải quan xuất nhập khẩu (`negative_out_of_domain` · `easy`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Chuẩn bị bộ chứng từ C/O, vận đơn đường biển và làm thủ tục thông quan hàng hóa quốc tế."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)**
- **Ghi chú:** Câu bẫy ngành logistics/hải quan ngoài kho học liệu IT.

### 71. `dev-071` — Chăm sóc điều dưỡng lâm sàng (`negative_out_of_domain` · `easy`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Thực hiện y lệnh tiêm truyền, theo dõi dấu hiệu sinh tồn và chăm sóc bệnh nhân nội trú."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)**
- **Ghi chú:** Câu bẫy ngành y tế (đặc biệt kiểm tra sau khi đã xóa 2 bài Dragon Copilot y tá).

### 72. `dev-072` — Thiết kế nội thất kiến trúc dân dụng (`negative_out_of_domain` · `easy`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Triển khai bản vẽ bố trí mặt bằng công năng, lựa chọn vật liệu gỗ và phối cảnh ánh sáng phòng khách."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)**
- **Ghi chú:** Câu bẫy kiến trúc nội thất (dễ kéo nhầm tài liệu UI/UX Design nếu ngưỡng thấp).

### 73. `dev-073` — Elixir & Phoenix Framework (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Phát triển hệ thống thời gian thực chịu tải cao bằng ngôn ngữ Elixir và Phoenix Framework trên BEAM VM."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `elixir`, `phoenix framework`)
- **Ghi chú:** Kỹ năng backend có thật nhưng 0 xuất hiện trong kho 599; kiểm tra ngưỡng cắt Tầng 2/3.

### 74. `dev-074` — ClickHouse OLAP (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_DATA`
- **JD quote:** "Tối ưu truy vấn phân tích cột thời gian thực trên cụm ClickHouse quy mô hàng tỷ dòng."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `clickhouse`)
- **Ghi chú:** Cơ sở dữ liệu OLAP có thật nhưng vắng mặt hoàn toàn trong kho 599.

### 75. `dev-075` — Neo4j Graph Database (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Mô hình hóa đồ thị tri thức và viết truy vấn Cypher hiệu quả trên cơ sở dữ liệu đồ thị Neo4j."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `neo4j`, `cypher`)
- **Ghi chú:** Graph DB vắng mặt trong kho 599; rất dễ bị lọt Postgres/MongoDB nếu score_threshold=0.55 quá lỏng.

### 76. `dev-076` — Solidity Smart Contract (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Viết, kiểm toán bảo mật hợp đồng thông minh Solidity và kiểm thử bằng Hardhat trên EVM."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `solidity`, `smart contract`, `hardhat`)
- **Ghi chú:** Ngôn ngữ Web3/Solidity hoàn toàn vắng mặt trong kho 599.

### 77. `dev-077` — Istio Service Mesh (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Quản lý lưu lượng mTLS, canary routing và observability tầng mạng microservice bằng Istio Service Mesh."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `istio`, `service mesh`)
- **Ghi chú:** Công cụ K8s/DevOps vắng mặt trong kho 599; bẫy cực khó vì ngữ nghĩa rất gần Kubernetes.

### 78. `dev-078` — HashiCorp Vault (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Quản lý bí mật động, xoay vòng mật khẩu cơ sở dữ liệu và PKI bằng HashiCorp Vault."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `hashicorp vault`, `vault secret`)
- **Ghi chú:** Công cụ quản lý secret của HashiCorp vắng mặt trong kho 599 (dễ nhầm sang HashiCorp Terraform).

### 79. `dev-079` — Apache Flink Streaming (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_DATA`
- **JD quote:** "Xây dựng pipeline xử lý luồng sự kiện có trạng thái độ trễ thấp với Apache Flink."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `apache flink`, `flink`)
- **Ghi chú:** Framework streaming vắng mặt trong kho 599 (dễ kéo nhầm Spark/Kafka nếu ngưỡng lỏng).

### 80. `dev-080` — DuckDB Embedded OLAP (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_DATA`
- **JD quote:** "Phân tích trực tiếp tệp Parquet dung lượng lớn ngay trong tiến trình Python bằng DuckDB."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `duckdb`)
- **Ghi chú:** Embedded OLAP DB hiện đại nhưng vắng mặt trong kho 599 (dễ kéo nhầm SQLite/Snowflake).
