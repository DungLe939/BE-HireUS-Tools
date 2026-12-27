# Bảng kiểm duyệt Golden Eval Set — Tập HOLD-OUT (20 câu)

> CHỈ mở một lần để kiểm duyệt độ chính xác của nhãn; cất kín trong suốt quá trình tinh chỉnh Phase 1–2 để tránh học tủ.
> Phiên bản bộ đề: `1.0.0` | Kho đối chiếu: `599` bản ghi (`sha256[:12] = f3377e615bee`) | Số câu: **20**.

## Quy ước chấm độ sát (`relevance`)
- **`2` (Rất sát):** đúng kỹ năng + khớp trực tiếp chủ đề trong `jd_quote` và/hoặc đúng `target_role`.
- **`1` (Tạm dùng được):** đúng kỹ năng nhưng rộng/tổng quan hơn hoặc lệch Role phụ.
- **`∅` (Câu bẫy):** `is_negative = true`, đáp án mong đợi là **trả rỗng `[]`**.

## Phân bổ theo nhóm

| Nhóm (`category`) | Số câu | Có `canonical_code` | `canonical_code = null` |
| --- | :---: | :---: | :---: |
| `acronym_exact_tech` | 4 | 0 | 4 |
| `core_canonical` | 3 | 3 | 0 |
| `detailed_jd_competing` | 4 | 2 | 2 |
| `negative_in_domain_absent` | 2 | 0 | 2 |
| `negative_out_of_domain` | 2 | 0 | 2 |
| `role_disambiguation` | 1 | 1 | 0 |
| `vietnamese_synonym` | 4 | 0 | 4 |

## Chi tiết từng câu hỏi để kiểm duyệt

### 1. `ho-001` — TestRail Test Management (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`TOOL_TESTRAIL` | `feature_key`=`skills.tools` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Quản lý bộ test case, test run và báo cáo tiến độ kiểm thử bằng TestRail."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-testrail-docs` — **TestRail Support — Test Management User Guide** (`docs` / `beginner` / `SPEC_QA_TEST`)
- **Ghi chú:** Hold-out chốt chặn mã TOOL_TESTRAIL mới bổ sung cho SPEC_QA_TEST.

### 2. `ho-002` — Android Room / Local Mobile Database (`core_canonical` · `easy`)
- **Input:** `canonical_code`=`DB_REALM` | `feature_key`=`skills.databases` | `target_role`=`SPEC_MOBILE`
- **JD quote:** "Thiết kế lưu trữ cục bộ ngoại tuyến cho ứng dụng Android bằng Room Database."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-db-android-room` — **Android Developers — Save Data in a Local Database Using Room** (`docs` / `intermediate` / `SPEC_MOBILE`)
- **Ghi chú:** Hold-out chốt chặn mã DB_REALM mới bổ sung cho SPEC_MOBILE.

### 3. `ho-003` — Chứng chỉ Linux LPI / LPIC (`core_canonical` · `medium`)
- **Input:** `canonical_code`=`PCERT_LPI` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_IT_SUPPORT`
- **JD quote:** "Ưu tiên ứng viên đạt chứng chỉ quản trị hệ thống Linux LPI hoặc LPIC-1/2."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-lpi-learning` — **LPI Learning Materials — Free Linux Certification Guides** (`book` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_IT_SUPPORT, SPEC_BACKEND`)
- **Ghi chú:** Hold-out chốt chặn mã PCERT_LPI mới bổ sung cho SPEC_IT_SUPPORT.

### 4. `ho-004` — NestJS Unit & E2E Testing (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`FW_NESTJS` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Viết unit test mock provider và kiểm thử E2E luồng HTTP cho các module NestJS bằng Jest."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-nestjs-documentation-testing-unit-e2e` — **NestJS Documentation — Testing (Unit & E2E)** (`docs` / `intermediate` / `SPEC_BACKEND, SPEC_FULLSTACK, SPEC_QA_TEST, SPEC_SOFTWARE_ENG`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-jest-official` — Jest Official Documentation — Getting Started & Mocking (`docs` / `beginner` / `SPEC_QA_TEST, SPEC_SOFTWARE_ENG`)
  - `fw-nestjs-official-docs` — NestJS Official Documentation (`docs` / `beginner` / `SPEC_BACKEND, SPEC_FULLSTACK`)
- **Ghi chú:** Hold-out kiểm tra Deep Link Testing (Unit & E2E) thắng Docs NestJS chung.

### 5. `ho-005` — Next.js App Router Authentication (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`FW_NEXTJS` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Xây dựng luồng xác thực phiên đăng nhập và bảo vệ route trong Next.js App Router."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-next-js-docs-authentication-guide` — **Next.js Docs — Authentication Guide** (`docs` / `intermediate` / `SPEC_FRONTEND, SPEC_FULLSTACK, SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-nextjs-official-docs` — Next.js Documentation (`docs` / `beginner` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
  - `deeplink-next-js-docs-app-router-installation-setup` — Next.js Docs — App Router Installation & Setup (`docs` / `intermediate` / `SPEC_FRONTEND, SPEC_FULLSTACK`)
- **Ghi chú:** Hold-out kiểm tra Deep Link Authentication Guide của Next.js thắng docs chung.

### 6. `ho-006` — Flutter Rendering & Memory Performance (`detailed_jd_competing` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_MOBILE`
- **JD quote:** "Giảm hiện tượng jank khung hình, tối ưu widget rebuild và profiling bộ nhớ với Impeller trên Flutter."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-flutter-perf` — **Flutter Official Performance Best Practices** (`docs` / `advanced` / `SPEC_MOBILE`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-flutter-official` — Flutter Official Documentation & Codelabs (`docs` / `beginner` / `SPEC_MOBILE`)
  - `roadmap-flutter` — roadmap.sh — Flutter Roadmap (`roadmap` / `all` / `SPEC_MOBILE`)
- **Ghi chú:** Hold-out không có mã KB: bài Flutter Performance nâng cao phải thắng docs Flutter cơ bản.

### 7. `ho-007` — Docker Compose Local Multi-Service (`detailed_jd_competing` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Khởi chạy đồng bộ ứng dụng web, Redis và PostgreSQL cục bộ bằng tệp Docker Compose."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-docker-docs-get-started-with-docker-compose` — **Docker Docs — Get Started with Docker Compose** (`docs` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `tool-docker-get-started` — Docker Get Started & Manuals (`docs` / `beginner` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `roadmap-docker` — roadmap.sh — Docker Roadmap (`roadmap` / `all` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Hold-out không có mã KB: Deep Link Docker Compose phải vượt lên trên Docker chung.

### 8. `ho-008` — Xây dựng tác nhân AI tự chủ gọi công cụ (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Thiết kế kiến trúc tác nhân AI biết tự lập kế hoạch, quản lý bộ nhớ ngữ cảnh và gọi hàm ngoài."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-lilog-agents` — **Lil'Log — LLM Powered Autonomous Agents (Lilian Weng)** (`guide` / `advanced` / `SPEC_AI_ML`)
  - `domk-ai-agent-anthropic` — **Building Effective AI Agents** (`docs` / `beginner` / `SPEC_AI_ML`)
  - `ai-practice-genai-agents` — **GenAI Agents — 50+ Agent Tutorials & Workflows** (`practice` / `intermediate` / `SPEC_AI_ML`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-ms-ai-agents-beginners` — Microsoft AI Agents for Beginners (18 Lessons) (`course` / `beginner` / `SPEC_AI_ML`)
  - `gh-book-how-to-build-optimal-ai-agents-that-actually-work` — How to Build Optimal AI Agents That Actually Work (`book` / `intermediate` / `SPEC_AI_ML`)
  - `mslearn-chung-nhan-microsoft-cong-tac-vien-xay-dung-tac-nhan-ai` — Microsoft Learn — Chứng nhận Microsoft: Cộng tác viên xây dựng tác nhân AI (`certification` / `intermediate` / `SPEC_AI_ML`)
- **Ghi chú:** Hold-out diễn đạt tiếng Việt hoàn toàn cho chủ đề AI Agents.

### 9. `ho-009` — Bắt tay mã hóa và chứng chỉ bảo mật kết nối web (`vietnamese_synonym` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Hiểu quy trình trao đổi khóa mã hóa trên tầng vận chuyển và xác thực chứng chỉ số cho HTTPS."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-net-cloudflare-tls` — **Cloudflare Learning Center — TLS/SSL Handshake & Cryptography** (`guide` / `intermediate` / `SPEC_NETWORK, SPEC_SECURITY, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `be-book-hpbn` — High Performance Browser Networking (Open Book) (`book` / `advanced` / `SPEC_BACKEND, SPEC_NETWORK, SPEC_FRONTEND, SPEC_DEVOPS_CLOUD`)
  - `exp-net-cnp3-book` — Computer Networking: Principles, Protocols and Practice (Open Book) (`book` / `advanced` / `SPEC_NETWORK, SPEC_BACKEND`)
- **Ghi chú:** Hold-out diễn đạt tiếng Việt cho TLS/SSL Handshake & Cryptography.

### 10. `ho-010` — Triển khai hệ thống hoạch định nguồn lực doanh nghiệp (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Tư vấn quy trình kế toán, kho vận, bán hàng và tùy biến phân hệ phần mềm quản trị doanh nghiệp."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-domk-odoo-docs` — **Odoo Official Documentation — ERP & Developer Guides** (`docs` / `intermediate` / `SPEC_PRODUCT_BA_PM, SPEC_BACKEND`)
  - `exp-pcert-salesforce-trailhead` — **Salesforce Trailhead — Official Free Learning Platform** (`course` / `beginner` / `SPEC_PRODUCT_BA_PM, SPEC_BACKEND`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pl-abap-sap` — SAP Developers — ABAP Programming Tutorials (`course` / `intermediate` / `SPEC_BACKEND, SPEC_SOFTWARE_ENG`)
- **Ghi chú:** Hold-out diễn đạt tiếng Việt cho ERP/CRM Implementation (Odoo/Salesforce/SAP).

### 11. `ho-011` — Đồng bộ triển khai liên tục theo kho Git cho cụm container (`vietnamese_synonym` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Áp dụng quy trình tự động đồng bộ khai báo YAML từ Git vào cụm Kubernetes và tự chữa lành sai lệch."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-argocd-docs` — **Argo CD Official Documentation** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `gh-argocd` — **Argo CD — Declarative GitOps CD for Kubernetes** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD`)
- **Ghi chú:** Hold-out diễn đạt tiếng Việt cho GitOps / Argo CD.

### 12. `ho-012` — ITIL 4 (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Vận hành quy trình quản lý sự cố, thay đổi và dịch vụ CNTT theo chuẩn ITIL 4."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-itil-atlassian` — **Atlassian ITSM Guide — ITIL 4 Practices Explained** (`guide` / `beginner` / `SPEC_PRODUCT_BA_PM, SPEC_IT_SUPPORT`)
- **Ghi chú:** Hold-out từ viết tắt chuẩn quản trị dịch vụ ITSM ITIL 4.

### 13. `ho-013` — CCSP (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Ưu tiên ứng viên có chứng chỉ bảo mật đám mây CCSP của ISC2."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-sec-gov-isc2-ccsp` — **ISC2 CCSP — Certified Cloud Security Professional** (`certification` / `advanced` / `SPEC_SECURITY, SPEC_DEVOPS_CLOUD`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pcert-sec-gov-isaca-cisa` — ISACA CISA Certification Overview (`certification` / `advanced` / `SPEC_SECURITY, SPEC_PRODUCT_BA_PM`)
  - `coursera-isc2-cc` — ISC2 Certified in Cybersecurity (CC) Specialization (`certification` / `beginner` / `SPEC_SECURITY`)
- **Ghi chú:** Hold-out từ viết tắt chứng chỉ quản trị bảo mật đám mây CCSP.

### 14. `ho-014` — OpenTelemetry (OTel) (`acronym_exact_tech` · `medium`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Tích hợp thu thập traces, metrics và logs chuẩn hóa qua OpenTelemetry Collector."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-otel-docs` — **OpenTelemetry Official Documentation** (`docs` / `intermediate` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
  - `gh-opentelemetry` — **OpenTelemetry — Official Docs & Observability Guides** (`docs` / `advanced` / `SPEC_DEVOPS_CLOUD, SPEC_BACKEND`)
- **Ghi chú:** Hold-out viết tắt OTel / OpenTelemetry cho observability.

### 15. `ho-015` — Ragas (`acronym_exact_tech` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Đánh giá tự động faithfulness và context recall cho pipeline RAG bằng framework Ragas."
- **Đáp án bậc `2` (Rất sát):**
  - `domk-genai-eval-ragas` — **Ragas — Evaluation Framework for RAG Pipelines** (`docs` / `intermediate` / `SPEC_AI_ML`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `ai-practice-llm-zoomcamp` — DataTalksClub — LLM Zoomcamp (RAG & Evaluation Practice) (`practice` / `beginner` / `SPEC_AI_ML`)
- **Ghi chú:** Hold-out tên công cụ ngắn Ragas (chuyên đánh giá RAG).

### 16. `ho-016` — Kiến trúc phần mềm doanh nghiệp & Microservices (`role_disambiguation` · `hard`)
- **Input:** `canonical_code`=`FOUND_SYSTEM_DESIGN` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOLUTION_ARCH`
- **JD quote:** "Thiết kế kiến trúc hướng sự kiện, phân tách domain DDD và quản trị kiến trúc hệ thống quy mô lớn."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-fowler-architecture` — **Martin Fowler — Software Architecture Guide & Patterns** (`guide` / `advanced` / `SPEC_SOLUTION_ARCH, SPEC_BACKEND, SPEC_SOFTWARE_ENG`)
  - `found-microservices-io` — **Microservices.io — Microservice Architecture Patterns** (`guide` / `advanced` / `SPEC_BACKEND, SPEC_SOFTWARE_ENG, SPEC_SOLUTION_ARCH`)
  - `se-book-system-design-primer` — **The System Design Primer (GitHub 380k+ Stars)** (`book` / `advanced` / `SPEC_BACKEND, SPEC_SOLUTION_ARCH, SPEC_SOFTWARE_ENG`)
  - `gh-bytebytego-sd101` — **ByteByteGo System Design 101 (Visual Guides)** (`guide` / `advanced` / `SPEC_BACKEND, SPEC_SOLUTION_ARCH`)
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pcert-togaf-opengroup` — The Open Group — TOGAF Standard Introduction (`certification` / `advanced` / `SPEC_SOLUTION_ARCH, SPEC_PRODUCT_BA_PM`)
  - `exp-adv-mit-65840` — MIT 6.5840 (6.824) — Distributed Systems Engineering (`course` / `advanced` / `SPEC_BACKEND, SPEC_SOLUTION_ARCH, SPEC_SOFTWARE_ENG`)
  - `prefix-skills-foundations-system-design` — System Design Primer & CS Foundations (`roadmap` / `all` / `SPEC_SOFTWARE_ENG, SPEC_BACKEND, SPEC_SOLUTION_ARCH`)
- **Ghi chú:** Hold-out kiểm tra Role SPEC_SOLUTION_ARCH kéo lên các tài liệu kiến trúc nâng cao.

### 17. `ho-017` — Chế biến món ăn bếp Âu (`negative_out_of_domain` · `easy`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Lên thực đơn món Âu cao cấp, quản lý định lượng nguyên liệu và vệ sinh an toàn thực phẩm nhà hàng."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)**
- **Ghi chú:** Hold-out câu bẫy ngoài ngành IT (ẩm thực/nhà hàng).

### 18. `ho-018` — Kiểm toán báo cáo tài chính IFRS (`negative_out_of_domain` · `easy`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Soát xét báo cáo tài chính hợp nhất theo chuẩn mực kế toán quốc tế IFRS và VAS."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)**
- **Ghi chú:** Hold-out câu bẫy ngoài ngành IT (tài chính/kiểm toán).

### 19. `ho-019` — Unreal Engine 5 (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_GAME`
- **JD quote:** "Phát triển game 3D thế giới mở bằng Unreal Engine 5, C++ và hệ thống Blueprints."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `unreal engine`, `ue5`)
- **Ghi chú:** Hold-out bẫy IT vắng mặt trong kho 599 (dễ bị kéo nhầm Cocos/Blender ở SPEC_GAME).

### 20. `ho-020` — Zig Systems Programming (`negative_in_domain_absent` · `hard`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_EMBEDDED_IOT`
- **JD quote:** "Lập trình hệ thống hiệu năng cao không garbage collector và biên dịch chéo bằng ngôn ngữ Zig."
- **Đáp án mong đợi:** **Trả rỗng `[]` (câu bẫy)** (`absent_terms`: `ziglang`, `zig`)
- **Ghi chú:** Hold-out bẫy IT vắng mặt trong kho 599 (dễ kéo nhầm Rust/C nếu ngưỡng cắt lỏng).
