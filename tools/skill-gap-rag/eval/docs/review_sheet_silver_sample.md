# Bảng rút mẫu kiểm duyệt Silver Test Set (60 / 900 câu JD thật)

> Phiên bản `2.0.0` (`seed=20261227`), nguồn **`public.job_opportunities`** (1068 tin thật).
> Nền tảng Silver: TopCV **557**, ITviec **343** | Trường nguồn: `requirements` (**838**), `raw_content` (**62**).

## 1. Thống kê cách ly tin & độ phủ thực tế

| Chỉ số | Riêng Silver (900) | Gộp Golden + Silver (1.000) |
| --- | :---: | :---: |
| Tin tuyển dụng duy nhất | 668 (trùng Golden: **0**) | **768 / 1068** |
| Tài liệu kho (`/599`) | 450 (75.1%) | **471 (78.6%)** |
| Mã chuẩn KB (`/260`) | 221 (85.0%) | **230 (88.5%)** |

## 2. Phân bổ 900 câu theo nhóm (`category`)

| Nhóm (`category`) | Số câu | Có mã KB | `code=null` | Rút mẫu |
| --- | :---: | :---: | :---: | :---: |
| `acronym_exact_tech` | 160 | 0 | 160 | 11 |
| `core_canonical` | 140 | 140 | 0 | 9 |
| `detailed_jd_competing` | 180 | 60 | 120 | 12 |
| `negative_in_domain_absent` | 90 | 0 | 90 | 6 |
| `negative_out_of_domain` | 72 | 0 | 72 | 5 |
| `role_disambiguation` | 78 | 28 | 50 | 5 |
| `vietnamese_synonym` | 180 | 0 | 180 | 12 |

## 3. Chi tiết 60 câu rút mẫu spot-check

### 1. `sil-503` — .NET (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **.NET developer (Azure, MS SQL)** (`95620a41-a269-4303-8990-c1d42b7cf0dd`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Minimum 5 years of hands-on experience in software development using C# and .NET technologies."
- **Đáp án bậc `2`:**
  - `exp-pl-vbnet-docs` — **Microsoft Learn — Visual Basic (.NET) Documentation**
- **Đáp án bậc `1`:**
  - `gh-dotnet-efcore` — Entity Framework Core — Official .NET ORM
  - `exp-fw-blazor-docs` — Microsoft Learn — ASP.NET Core Blazor Official Docs
  - `mslearn-xay-dung-cac-ung-dung-web-voi-asp-net-core-cho-nguoi-moi-bat-dau` — Microsoft Learn — Xây dựng các ứng dụng web với ASP.NET Core cho người mới bắt đầu
  - `gh-course-generative-ai-for-beginners-net-edition` — Generative AI for Beginners (.NET Edition)
  - `gh-course-build-net-applications-with-c` — Build .NET applications with C#

### 2. `sil-532` — ERP (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Senior Scrum Master** (`33a04404-4970-4811-8599-6fadd124c325`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Previous experience in the automotive area of software development, analysing and defining large ERP/dealer management systems or other B2B SaaS platforms;"
- **Đáp án bậc `2`:**
  - `exp-domk-odoo-docs` — **Odoo Official Documentation — ERP & Developer Guides**
- **Đáp án bậc `1`:**
  - `exp-pl-abap-sap` — SAP Developers — ABAP Programming Tutorials
  - `exp-pcert-salesforce-trailhead` — Salesforce Trailhead — Official Free Learning Platform

### 3. `sil-541` — SQL (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Senior Data Analyst** (`807cdeac-3ab9-521d-bb6b-41958b258012`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_DATA`
- **JD quote:** "Advanced working knowledge and hands-on experience in SQL"
- **Đáp án bậc `2`:**
  - `exp-adv-use-the-index-luke` — **Use The Index, Luke! — SQL Indexing & Query Tuning**
  - `exp-pm-mode-sql-analytics` — **Mode SQL Tutorial for Data & Product Analysis**
- **Đáp án bậc `1`:**
  - `coursera-ucdavis-sql-ds` — Learn SQL Basics for Data Science Specialization
  - `pl-sql-postgresql-reference` — PostgreSQL Tutorial & SQL Language Reference
  - `deeplink-fastapi-sql-databases-integration` — FastAPI — SQL Databases Integration
  - `roadmap-sql` — roadmap.sh — Sql Roadmap

### 4. `sil-561` — SQL (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Back End Developer (C#)** (`1fc3f1f1-922f-4df8-9e45-7b73c9c358f1`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Basic knowledge and experience with SQL"
- **Đáp án bậc `2`:**
  - `coursera-ucdavis-sql-ds` — **Learn SQL Basics for Data Science Specialization**
  - `pl-sql-postgresql-reference` — **PostgreSQL Tutorial & SQL Language Reference**
- **Đáp án bậc `1`:**
  - `exp-adv-use-the-index-luke` — Use The Index, Luke! — SQL Indexing & Query Tuning
  - `deeplink-fastapi-sql-databases-integration` — FastAPI — SQL Databases Integration
  - `roadmap-sql` — roadmap.sh — Sql Roadmap
  - `mslearn-viet-truy-van-transact-sql-nang-cao` — Microsoft Learn — Viết truy vấn Transact-SQL nâng cao

### 5. `sil-568` — PHP (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Senior Website Developer - FullStack (PHP, JavaScript)** (`e1e37e4d-bc3c-4d60-9783-fd3dfeafc785`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Strong understanding of backend development principles and object-oriented programming in PHP."
- **Đáp án bậc `2`:**
  - `pl-php-manual` — **PHP Official Manual & Getting Started**
  - `roadmap-php` — **roadmap.sh — Php Roadmap**
- **Đáp án bậc `1`:**
  - `gh-symfony-symfony` — Symfony — Official PHP Web Framework

### 6. `sil-596` — ASP.NET (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Software Developer (ASP.NET, C#, English)** (`59f5ea8e-198c-4d70-86e4-e76cc5264027`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Experience with ASP.NET, C#, MVC, HTML, CSS, JavaScript, jQuery, AJAX, Bootstrap."
- **Đáp án bậc `2`:**
  - `mslearn-xay-dung-cac-ung-dung-web-voi-asp-net-core-cho-nguoi-moi-bat-dau` — **Microsoft Learn — Xây dựng các ứng dụng web với ASP.NET Core cho người mới bắt đầu**
  - `exp-fw-blazor-docs` — **Microsoft Learn — ASP.NET Core Blazor Official Docs**
- **Đáp án bậc `1`:**
  - `roadmap-aspnet-core` — roadmap.sh — Aspnet Core Roadmap
  - `gh-dotnet-efcore` — Entity Framework Core — Official .NET ORM
  - `exp-pl-vbnet-docs` — Microsoft Learn — Visual Basic (.NET) Documentation
  - `mslearn-thuc-hien-cac-buoc-dau-tien-voi-f` — Microsoft Learn — Thực hiện các bước đầu tiên với F#

### 7. `sil-598` — Azure (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Senior/Principal .NET Developer** (`264b2336-861a-4655-b815-1956c86f91a6`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.cloud_platforms` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Practical experience working with Microsoft Azure and cloud-native application development."
- **Đáp án bậc `2`:**
  - `cld-azure-official-docs` — **Microsoft Azure Documentation**
- **Đáp án bậc `1`:**
  - `mslearn-bao-ve-co-so-ha-tang-mang-trong-azure` — Microsoft Learn — Bảo vệ cơ sở hạ tầng mạng trong Azure
  - `mslearn-trien-khai-va-quan-ly-ung-dung-tren-ung-dung-azure-container` — Microsoft Learn — Triển khai và quản lý ứng dụng trên Ứng dụng Azure Container
  - `mslearn-trien-khai-cac-vung-chua-bang-cach-su-dung-dich-vu-azure-kubernetes-aks` — Microsoft Learn — Triển khai các vùng chứa bằng cách sử dụng Dịch vụ Azure Kubernetes (AKS)
  - `mslearn-trien-khai-bao-mat-thong-qua-mot-quy-trinh-su-dung-azure-devops` — Microsoft Learn — Triển khai bảo mật thông qua một quy trình sử dụng Azure DevOps
  - `mslearn-quan-sat-va-khac-phuc-su-co-ung-dung-tren-azure` — Microsoft Learn — Quan sát và khắc phục sự cố ứng dụng trên Azure

### 8. `sil-625` — Azure (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **DevOps Engineer (Lead)** (`590c19c0-857a-5db2-80bb-a068fee94d08`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.cloud_platforms` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Monitoring and logging experience: Azure Monitor, Application Insights, Log Analytics, Grafana."
- **Đáp án bậc `2`:**
  - `cld-azure-official-docs` — **Microsoft Azure Documentation**
  - `mslearn-quan-sat-va-khac-phuc-su-co-ung-dung-tren-azure` — **Microsoft Learn — Quan sát và khắc phục sự cố ứng dụng trên Azure**
- **Đáp án bậc `1`:**
  - `mslearn-bao-ve-co-so-ha-tang-mang-trong-azure` — Microsoft Learn — Bảo vệ cơ sở hạ tầng mạng trong Azure
  - `mslearn-trien-khai-va-quan-ly-ung-dung-tren-ung-dung-azure-container` — Microsoft Learn — Triển khai và quản lý ứng dụng trên Ứng dụng Azure Container
  - `mslearn-trien-khai-cac-vung-chua-bang-cach-su-dung-dich-vu-azure-kubernetes-aks` — Microsoft Learn — Triển khai các vùng chứa bằng cách sử dụng Dịch vụ Azure Kubernetes (AKS)
  - `mslearn-trien-khai-bao-mat-thong-qua-mot-quy-trinh-su-dung-azure-devops` — Microsoft Learn — Triển khai bảo mật thông qua một quy trình sử dụng Azure DevOps

### 9. `sil-636` — UML (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Trưởng Nhóm Phân Tích Nghiệp Vụ Phần Mềm Và IoT** (`21615f32-f39d-5e8a-b667-d85d8a3fdd1b`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Kỹ năng sử dụng các công cụ hỗ trợ phân tích nghiệp vụ: UML, BPMN, Wireframing tools (Figma, Adobe XD,...), MS Office (Word, Excel, PowerPoint)."
- **Đáp án bậc `2`:**
  - `exp-pm-iiba-babok` — **IIBA — Guide to Business Analysis & BABOK Overview**
- **Đáp án bậc `1`:**
  - `ba-cert-iiba` — IIBA Business Analysis Certifications (ECBA / CCBA / CBAP)
  - `coursera-uva-product-mgmt` — Digital Product Management Specialization

### 10. `sil-651` — Git (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **IoT ENGINEER** (`c5eb3b7b-1a80-5207-9e39-8a3c37194a9d`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_EMBEDDED_IOT`
- **JD quote:** "Proficient with Git, embedded development environments (PlatformIO, ESP-IDF or equivalent) and basic measurement instruments."
- **Đáp án bậc `2`:**
  - `tool-git-pro-book` — **Pro Git Book (Official Reference)**
- **Đáp án bậc `1`:**
  - `roadmap-git-github` — roadmap.sh — Git Github Roadmap
  - `se-practice-build-your-own-x` — Build Your Own X — Learn by Recreating Core Technologies

### 11. `sil-659` — CI/CD (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Associate DevOps Engineer (GCP)-Attractive Salary** (`b573ccae-4f95-43fa-be6d-e51411572f6d`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Hands-on experience through academic, internship, or personal projects involving container deployment or CI/CD."
- **Đáp án bậc `2`:**
  - `gh-book-ci-cd-with-docker-and-kubernetes-book` — **CI/CD with Docker and Kubernetes Book**
  - `gh-book-ci-cd-for-monorepos-effectively-building-testing-and-deploying-code-with` — **CI/CD for Monorepos: Effectively building, testing, and deploying code with monorepos**
- **Đáp án bậc `1`:**
  - `exp-tool-circleci-docs` — CircleCI Official Documentation — CI/CD Pipelines
  - `coursera-ibm-devops-swe` — IBM DevOps and Software Engineering Professional Certificate
  - `exp-adv-terraform-modules` — HashiCorp Terraform — State & Module Architecture at Scale
  - `devops-practice-exercises` — DevOps Exercises — 2,600+ Questions & Hands-on Scenarios

### 12. `sil-030` — C++ (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Embedded SW Engineer (CAN/Diag)** (`195ddf97-8d5b-5215-a259-e5e7966cb242`)
- **Input:** `canonical_code`=`PL_CPP` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_EMBEDDED_IOT`
- **JD quote:** "Strong in C/C++ Programming for Embedded Software, Compiler, make file, Python."
- **Đáp án bậc `2`:**
  - `pl-cpp-cppreference` — **cppreference.com — C and C++ Standard Library Reference**
- **Đáp án bậc `1`:**
  - `pl-cpp-learncpp` — LearnCpp.com — Modern C++ Tutorial
  - `se-practice-project-based-learning` — Project-Based Learning — Hands-on Tutorials Across Languages
  - `roadmap-cpp` — roadmap.sh — Cpp Roadmap

### 13. `sil-032` — ReactJS (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Fullstack Engineer (ReactJS, Ruby on Rails)** (`e37fe6cd-1955-44a0-b3c3-4ca164970eab`)
- **Input:** `canonical_code`=`FW_REACT` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** ", with hands-on experience in ReactJS and TypeScript."
- **Đáp án bậc `2`:**
  - `fw-react-official-learn` — **Learn React — Official Documentation**
- **Đáp án bậc `1`:**
  - `fe-guide-awesome-react` — Awesome React — Ecosystem, State & Testing Guides
  - `exp-adv-webdev-vitals` — web.dev — Core Web Vitals & Rendering Performance
  - `exp-adv-patterns-dev` — Next.js Official Docs — Caching & Revalidating Architecture
  - `deeplink-react-reference-built-in-hooks` — React Reference — Built-in Hooks
  - `deeplink-react-docs-synchronizing-with-effects` — React Docs — Synchronizing with Effects

### 14. `sil-042` — Databricks (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Data Engineer (Databricks, SQL, Python)** (`a548c0a4-3425-4b3e-b479-3717e11d5f0a`)
- **Input:** `canonical_code`=`DB_DATABRICKS` | `feature_key`=`skills.databases` | `target_role`=`SPEC_DATA`
- **JD quote:** "Practical experience with the modern Databricks ecosystem: Delta Lake, Databricks Workflows / Jobs, and Unity Catalog."
- **Đáp án bậc `2`:**
  - `pcert-databricks-academy` — **Databricks Certifications & Academy**

### 15. `sil-043` — JavaScript (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Senior Website Developer - FullStack (PHP, JavaScript)** (`e1e37e4d-bc3c-4d60-9783-fd3dfeafc785`)
- **Input:** `canonical_code`=`PL_JAVASCRIPT` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Good knowledge of HTML, CSS, JavaScript, and basic SQL queries."
- **Đáp án bậc `2`:**
  - `fe-course-odin-project` — **The Odin Project — Free Full Stack & JavaScript Curriculum**
  - `coursera-meta-frontend` — **Meta Front-End Developer Professional Certificate**
- **Đáp án bậc `1`:**
  - `gh-clean-code-js` — Clean Code JavaScript
  - `fe-book-javascript-info` — The Modern JavaScript Tutorial (javascript.info)
  - `pl-javascript-mdn-guide` — JavaScript Guide — MDN Web Docs
  - `gh-js-algorithms` — JavaScript Algorithms and Data Structures

### 16. `sil-055` — Angular (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Senior Front-end Engineer (AI, English)** (`368b3185-5b11-4e6d-aacb-c2c9738b0f6a`)
- **Input:** `canonical_code`=`FW_ANGULAR` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Extensive experience with AngularJS and Angular."
- **Đáp án bậc `2`:**
  - `fw-angular-official` — **Angular Official Documentation & Tutorials**
- **Đáp án bậc `1`:**
  - `roadmap-angular` — roadmap.sh — Angular Roadmap

### 17. `sil-063` — API (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Senior AI Engineer (LLM, Java, Microservices, API)** (`fe390adf-4172-4f9d-b01b-df72b491a2a8`)
- **Input:** `canonical_code`=`FOUND_REST_API` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_AI_ML`
- **JD quote:** ", with the ability to independently research, prototype, and implement solutions beyond basic LLM API integration."
- **Đáp án bậc `2`:**
  - `found-rest-api-mdn-http` — **REST API Design Best Practices — MDN HTTP Overview**
- **Đáp án bậc `1`:**
  - `roadmap-api-design` — roadmap.sh — Api Design Roadmap
  - `tool-postman-learning` — Postman Learning Center
  - `gh-bytebytego-sd101` — ByteByteGo System Design 101 (Visual Guides)
  - `be-book-hpbn` — High Performance Browser Networking (Open Book)
  - `coursera-meta-backend` — Meta Back-End Developer Professional Certificate

### 18. `sil-069` — SQL Server (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Thực Tập Sinh . Net Developer ( ASP.NET , C#)** (`29231ef0-1d9a-5dac-b8c7-b21ae2087c2f`)
- **Input:** `canonical_code`=`DB_SQLSERVER` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Có kỹ năng và hiểu biết về : C#, ASP.NET, HTML, CSS , Javascript, SQL Server"
- **Đáp án bậc `2`:**
  - `db-sqlserver-mslearn` — **SQL Server Technical Documentation**
  - `mslearn-viet-truy-van-transact-sql-nang-cao` — **Microsoft Learn — Viết truy vấn Transact-SQL nâng cao**
- **Đáp án bậc `1`:**
  - `mslearn-hieu-khai-niem-du-lieu` — Microsoft Learn — Hiểu khái niệm dữ liệu

### 19. `sil-081` — Japanese (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Scrum Master (Japanese Speaking)** (`57d5e0a7-ed0a-4cc5-8c94-b66730fd3dc3`)
- **Input:** `canonical_code`=`LANG_JA` | `feature_key`=`languages.names` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Good communication in Japanese (N2 and above)"
- **Đáp án bậc `2`:**
  - `lang-ja-nhk-easy` — **NHK World — Learn Japanese**
- **Đáp án bậc `1`:**
  - `lcert-jlpt-official` — JLPT Official Worldwide Site — Sample Questions

### 20. `sil-129` — Python (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Lập Trình Trí Tuệ Nhân Tạo AI (Voice Bot)** (`08b75ccd-7d3e-5474-9078-d34c919bbc84`)
- **Input:** `canonical_code`=`PL_PYTHON` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Có kiến thức và kinh nghiệm thực tế với Python."
- **Đáp án bậc `2`:**
  - `mslearn-bat-dau-voi-python-lap-trinh-moi-phan-2-xay-dung-cac-chuong-trinh` — **Microsoft Learn — Bắt đầu với Python lập trình mới: Phần 2 - xây dựng các chương trình**
  - `gh-the-algorithms-python` — **The Algorithms — Python**
- **Đáp án bậc `1`:**
  - `fe-course-freecodecamp` — freeCodeCamp — Interactive Web, Backend & Python Certifications
  - `be-guide-awesome-python` — Awesome Python — Curated Frameworks & Tools Directory
  - `ai-book-pyds-handbook` — Python Data Science Handbook
  - `pl-python-real-python-paths` — Python Wiki — Beginner's Guide & Learning Resources

### 21. `sil-155` — PostgreSql (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Head of Data Technology Department** (`06884ecd-873a-461b-8b44-548a2d2d13c9`)
- **Input:** `canonical_code`=`DB_POSTGRES` | `feature_key`=`skills.databases` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Proficiency in database management systems (Oracle, SQL Server, PostgreSQL, etc.) and Big Data technologies (Hadoop, Spark, Kafka, etc.)."
- **Đáp án bậc `2`:**
  - `gh-timescaledb` — **TimescaleDB — Time-Series Database on PostgreSQL**
- **Đáp án bậc `1`:**
  - `exp-adv-use-the-index-luke` — Use The Index, Luke! — SQL Indexing & Query Tuning
  - `db-postgres-official-docs` — PostgreSQL Official Documentation
  - `mslearn-phat-trien-cac-giai-phap-ai-voi-azure-database-for-postgresql` — Microsoft Learn — Phát triển các giải pháp AI với Azure Database for PostgreSQL
  - `mslearn-di-chuyen-khoi-luong-cong-viec-linux-va-postgresql-sang-azure` — Microsoft Learn — Di chuyển Khối lượng công việc Linux và PostgreSQL sang Azure
  - `exp-adv-postgres-internals` — The Internals of PostgreSQL (Hironobu Suzuki)

### 22. `sil-198` — .NET (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Security Engineer (CVCC An toàn thông tin ứng dụng)** (`085d5ab1-7cd6-4923-91ba-f4674eae36b0`)
- **Input:** `canonical_code`=`FW_DOTNET` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Đọc hiểu và thành thạo mã nguồn ít nhất một ngôn ngữ phổ biến: Java, .NET, Python hoặc JavaScript...."
- **Đáp án bậc `2`:**
  - `exp-pl-vbnet-docs` — **Microsoft Learn — Visual Basic (.NET) Documentation**
- **Đáp án bậc `1`:**
  - `gh-course-build-net-applications-with-c` — Build .NET applications with C#
  - `gh-dotnet-efcore` — Entity Framework Core — Official .NET ORM
  - `exp-fw-blazor-docs` — Microsoft Learn — ASP.NET Core Blazor Official Docs
  - `mslearn-xay-dung-cac-ung-dung-web-voi-asp-net-core-cho-nguoi-moi-bat-dau` — Microsoft Learn — Xây dựng các ứng dụng web với ASP.NET Core cho người mới bắt đầu
  - `gh-course-generative-ai-for-beginners-net-edition` — Generative AI for Beginners (.NET Edition)

### 23. `sil-205` — GitHub (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Lập Trình Viên Full-Stack Mảng Tài Chính Ngân Hàng** (`32e55f9f-5699-53c2-95a0-5ee2550c9f0b`)
- **Input:** `canonical_code`=`null` | `feature_key`=`evidence.links` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** ": branch, pull request, review, CI/CD (GitHub Actions), tách UAT/PROD, rollback khi lỗi."
- **Đáp án bậc `2`:**
  - `ev-repo-awesome-readme` — **GitHub Docs — Best Practices for Project Repositories**
- **Đáp án bậc `1`:**
  - `link-github-profile-readme` — GitHub Docs — Creating a Strong Profile & README

### 24. `sil-206` — Oracle (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Chuyên Gia/Chuyên Viên Triển Khai Và Vận Hành WMS** (`0e912f3a-1677-5104-8d6e-4ef13a772a7c`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có ít nhất 2 - 5 năm kinh nghiệm triển khai và vận hành hệ thống Oracle WMS. Từng quản lý dự án tích hợp hệ thống ERP là một lợi thế."
- **Đáp án bậc `2`:**
  - `exp-pcert-oracle-cert` — **Oracle Database Learning & Certification Docs**
- **Đáp án bậc `1`:**
  - `exp-db-oracle-docs` — Oracle Database Official Documentation
  - `exp-adv-use-the-index-luke` — Use The Index, Luke! — SQL Indexing & Query Tuning

### 25. `sil-214` — Figma (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Innovation Product Manager** (`af85d061-3830-4cbe-81c0-5ef3214b01be`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Strong mobile UI/UX design skills and advanced practical Figma capability, demonstrated through polished screens, interactive prototypes, reusable components, and engineering handovers."
- **Đáp án bậc `2`:**
  - `tool-figma-help` — **Figma Learn — Design & Prototyping Guides**
- **Đáp án bậc `1`:**
  - `coursera-google-ux-design` — Google UX Design Professional Certificate
  - `exp-ux-material-3` — Google Material Design 3 — Official Design Guidelines
  - `ux-guide-laws-of-ux` — Laws of UX — Principles for Interface & Product Design
  - `exp-ux-w3c-design-tokens` — W3C Design Tokens Format Specification
  - `exp-ux-design-systems-handbook` — Design Systems Handbook — InVision / DesignBetter

### 26. `sil-223` — Spring Boot (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **[Remote] Senior Full Stack Engineer (Java, Angular)** (`b8c74a1e-12a6-41e5-a5f6-2d7993ed6ce2`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Excellent programming and debugging skills especially in JAVA, Spring Boot, JPA"
- **Đáp án bậc `2`:**
  - `fw-spring-boot-reference` — **Spring Boot Reference Documentation**
- **Đáp án bậc `1`:**
  - `roadmap-spring-boot` — roadmap.sh — Spring Boot Roadmap
  - `gh-course-mit-s-introduction-to-algorithms-spring-2020` — MIT's Introduction to Algorithms (Spring 2020)
  - `gh-course-mit-s-design-and-analysis-of-algorithms-spring-2015` — MIT's Design and Analysis of Algorithms (Spring 2015)
  - `gh-course-mit-s-design-and-analysis-of-algorithms-spring-2012` — MIT's Design and Analysis of Algorithms (Spring 2012)
  - `gh-book-introduction-to-probability-and-statistics-spring-2022` — Introduction to Probability and Statistics Spring 2022

### 27. `sil-231` — Software Architecture (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Solutions Architect** (`c5b9031f-917f-43ee-b9e3-5bf0b55e1a4d`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kiến thức tốt về Software Architecture, Design Patterns, Microservices/Distributed Systems, RESTful API và System Integration."
- **Đáp án bậc `2`:**
  - `exp-adv-fowler-architecture` — **Martin Fowler — Software Architecture Guide & Patterns**
  - `found-microservices-io` — **Microservices.io — Microservice Architecture Patterns**
- **Đáp án bậc `1`:**
  - `gh-book-architectural-metapatterns-the-pattern-language-of-software-architecture` — Architectural Metapatterns: The Pattern Language of Software Architecture
  - `gh-bytebytego-sd101` — ByteByteGo System Design 101 (Visual Guides)
  - `se-book-system-design-primer` — The System Design Primer (GitHub 380k+ Stars)
  - `prefix-skills-foundations-system-design` — System Design Primer & CS Foundations

### 28. `sil-235` — Docker (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Trưởng Nhóm Kỹ Thuật Kiêm Kiến Trúc Sư Hệ Thống** (`d07de69a-5c4d-40c9-9f1c-7fe3209516df`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOLUTION_ARCH`
- **JD quote:** "Có kinh nghiệm vận hành hệ thống thật: Linux, Docker, giám sát, sao lưu, khôi phục sự cố."
- **Đáp án bậc `2`:**
  - `tool-docker-get-started` — **Docker Get Started & Manuals**
- **Đáp án bậc `1`:**
  - `gh-book-ci-cd-with-docker-and-kubernetes-book` — CI/CD with Docker and Kubernetes Book
  - `deeplink-docker-docs-get-started-with-docker-compose` — Docker Docs — Get Started with Docker Compose
  - `deeplink-docker-docs-dockerfile-best-practices` — Docker Docs — Dockerfile Best Practices
  - `deeplink-docker-docs-container-security-overview` — Docker Docs — Container Security Overview
  - `roadmap-docker` — roadmap.sh — Docker Roadmap

### 29. `sil-249` — Typography (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Graphic Designer** (`5571c1c1-3dd4-57ce-9420-f37178266ebf`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Nắm vững bố cục, typography, màu sắc và cách tổ chức thông tin để khách dễ đọc tại cửa hàng."
- **Đáp án bậc `2`:**
  - `exp-ux-webdev-design` — **web.dev — Learn Responsive Design**
- **Đáp án bậc `1`:**
  - `ux-guide-laws-of-ux` — Laws of UX — Principles for Interface & Product Design
  - `exp-ux-w3c-wai-tutorials` — W3C WAI — Web Accessibility Tutorials & Audits
  - `exp-ux-w3c-design-tokens` — W3C Design Tokens Format Specification
  - `exp-ux-nng-research-methods` — Nielsen Norman Group — When to Use Which UX Research Methods
  - `exp-ux-nng-heuristics` — Nielsen Norman Group — 10 Usability Heuristics for UI Design

### 30. `sil-283` — Routing (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Kỹ Sư Triển Khai Tích Hợp Hệ Thống** (`537698f3-a288-5228-94c9-9e71dae677b9`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kiến thức tốt về hệ điều hành máy chủ (Windows/Linux), hệ thống mạng (TCP/IP Routing, Switching…)."
- **Đáp án bậc `2`:**
  - `exp-net-cloudflare-bgp` — **Cloudflare Learning Center — What Is BGP Routing?**
- **Đáp án bậc `1`:**
  - `pcert-ccna-cisco` — Cisco Networking Academy — CCNA Learning Path
  - `exp-net-linux-networking` — Linux Kernel Networking Documentation
  - `exp-net-cnp3-book` — Computer Networking: Principles, Protocols and Practice (Open Book)
  - `be-book-hpbn` — High Performance Browser Networking (Open Book)
  - `coursera-google-it-support` — Google IT Support Professional Certificate

### 31. `sil-297` — Figma (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Fullstack Web Developer - FTE** (`229ccb4c-8765-533b-a73c-5a52257e560e`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Frontend: React hooks, Next.js App Router, Server/Client Components, SSR, định tuyến, trạng thái và bộ nhớ đệm; HTML/CSS; chuyển Figma thành giao diện và thành phần dùng lại."
- **Đáp án bậc `2`:**
  - `tool-figma-help` — **Figma Learn — Design & Prototyping Guides**
- **Đáp án bậc `1`:**
  - `coursera-google-ux-design` — Google UX Design Professional Certificate
  - `exp-ux-material-3` — Google Material Design 3 — Official Design Guidelines
  - `exp-ux-design-systems-handbook` — Design Systems Handbook — InVision / DesignBetter
  - `ux-guide-laws-of-ux` — Laws of UX — Principles for Interface & Product Design
  - `exp-ux-w3c-design-tokens` — W3C Design Tokens Format Specification

### 32. `sil-318` — Switching (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Nhân Viên Network Engineer** (`e1c8a81e-5891-5413-bf2d-1449c5c1414b`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Có kiến thức nền tảng về TCP/IP, Routing, Switching, VLAN và các nguyên lý mạng."
- **Đáp án bậc `2`:**
  - `pcert-ccna-cisco` — **Cisco Networking Academy — CCNA Learning Path**
- **Đáp án bậc `1`:**
  - `exp-net-cnp3-book` — Computer Networking: Principles, Protocols and Practice (Open Book)
  - `exp-net-cloudflare-bgp` — Cloudflare Learning Center — What Is BGP Routing?
  - `exp-net-cisco-ccna-guide` — Cisco Learning Network — CCNA Official Study Hub
  - `be-book-hpbn` — High Performance Browser Networking (Open Book)
  - `gh-book-bits-signals-and-packets-an-introduction-to-digital-communications-and-n` — Bits, Signals, and Packets: An Introduction to Digital Communications and Networks

### 33. `sil-813` — Spine 2D Animation (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Senior Game Developer (Cocos2d-x/Cocos Creator)** (`cfa16604-f623-40e0-b869-d9802337576a`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_GAME`
- **JD quote:** "Solid knowledge of 2D rendering pipelines, textures, Spine animations, and GUI implementation."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `spine`)

### 34. `sil-826` — Google Ads (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **AI Engineer (LLM/RAG/AI Automation) Thủ Đức , Thu Nhập 15 - 25 Triệu** (`ca8a946f-dc4c-57c2-81d6-6591cfd3a1b1`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Platform APIs (Meta, Google Ads, Shopify, ...)."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `google ads`)

### 35. `sil-838` — Autodesk Maya (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **3D Rigging Artist (Lương 25tr - 45tr) Tại Hồ Chí Minh - Yêu Cầu Bắt Buộc Nộp Portfolio** (`a0f3e3dd-4a0c-5ddf-b724-26d221ae2395`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kinh nghiệm sử dụng phần mềm Maya (Ưu tiên ứng viên có thể làm 3dsMax)"
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `maya`)

### 36. `sil-841` — Robotic Process Automation (RPA) (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Systems & Applications Manager (ERP/ SAP)** (`bc1ccde3-ba7e-4571-904c-686670943385`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Tự động hóa quy trình (RPA/AI Agent)"
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `rpa`)

### 37. `sil-859` — CapCut Video Editing (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Chuyên Viên Thiết Kế** (`bbf2f018-a2c8-513c-a2b5-75a822567ebf`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Ưu tiên ứng viên biết quay/ dựng video clip ngắn trên Capcut, InVideo,.."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `capcut`)

### 38. `sil-878` — Robotic Process Automation (RPA) (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` / `raw_content` — **Systems & Applications Manager (ERP/ SAP)** (`bc1ccde3-ba7e-4571-904c-686670943385`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Xem xét, phê duyệt trong thẩm quyền hoặc trình phê duyệt kế hoạch triển khai giải pháp tự động hóa quy trình (RPA/AI Agent) tích hợp vào ứng dụng."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `rpa`)

### 39. `sil-743` — Nghiệp vụ kế toán & thuế (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Trưởng Nhóm Software Solution Designer - FIN** (`ea88c597-894d-541c-88c6-d8982cff9ece`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Nắm vững quy trình tài chính – kế toán doanh nghiệp và chuẩn mực kế toán Việt Nam (VAS)."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 40. `sil-760` — Nghiệp vụ kế toán & thuế (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Nhân Viên Quản Trị Dữ Liệu** (`42e7e281-a4ff-5c62-8703-d5f075393c40`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Có hiểu biết cơ bản về thông tin doanh nghiệp, mã số thuế và chứng từ pháp lý là lợi thế."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 41. `sil-761` — Đọc bản vẽ điện & cơ khí (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Automation Software Engineer** (`509318be-6b78-44a9-aca6-686b6a0a3f10`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Đọc hiểu bản vẽ điện, bản vẽ cơ khí, sơ đồ I/O; phối hợp với bộ phận thiết kế cơ khí, thiết kế điện."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 42. `sil-789` — Thiết kế nội thất & cảnh quan (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` / `raw_content` — **Nhân Viên Thiết Kế 3D** (`218145ea-c0d1-5c2a-a5f8-816f66511d82`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Thiết kế và dựng phối cảnh 3D các không gian nội thất như phòng khách, phòng ngủ, phòng bếp, phòng tắm, nhà vệ sinh và các khu vực khác theo yêu cầu."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 43. `sil-806` — Chăm sóc khách hàng sau bán hàng (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` / `raw_content` — **Nhân Viên Kinh Doanh ( Tư Vấn Website)** (`3bcb3497-eb8f-5365-b639-22304477a30f`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Theo dõi tình hình triển khai dự án, duy trì chăm sóc khách hàng"
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 44. `sil-675` — Python (`role_disambiguation` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **AI Engineer** (`a27a26da-5b14-58ee-b385-ea4bcf69e9f4`)
- **Input:** `canonical_code`=`PL_PYTHON` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Strong backend engineering and proficiency in Python."
- **Đáp án bậc `2`:**
  - `fe-course-freecodecamp` — **freeCodeCamp — Interactive Web, Backend & Python Certifications**
  - `gh-the-algorithms-python` — **The Algorithms — Python**
- **Đáp án bậc `1`:**
  - `pl-python-official-tutorial` — The Python Tutorial — Official Documentation
  - `roadmap-python` — roadmap.sh — Python Roadmap
  - `mslearn-bat-dau-voi-python-lap-trinh-moi-phan-2-xay-dung-cac-chuong-trinh` — Microsoft Learn — Bắt đầu với Python lập trình mới: Phần 2 - xây dựng các chương trình
  - `be-guide-awesome-python` — Awesome Python — Curated Frameworks & Tools Directory

### 45. `sil-683` — Ruby on Rails (`role_disambiguation` · `medium`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Senior/Principal Ruby on Rails Dev (AWS, Backend)** (`0e0cb932-7a99-419a-9ed3-1b5d0821577f`)
- **Input:** `canonical_code`=`FW_RAILS` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "years of experience in developing and operating Web services using Ruby on Rails"
- **Đáp án bậc `2`:**
  - `exp-thin-rails-guides` — **Ruby on Rails Official Guides**
  - `roadmap-ruby-on-rails` — **roadmap.sh — Ruby On Rails Roadmap**

### 46. `sil-692` — Solution Architecture (`role_disambiguation` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **IT - Enterprise Architect (TOGAF)** (`55b80a5a-4345-4d0f-ad62-b6c6a4dffc06`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOLUTION_ARCH`
- **JD quote:** "years of experience in Enterprise Architecture, Solution Architecture, or Technology Strategy role"
- **Đáp án bậc `2`:**
  - `found-microservices-io` — **Microservices.io — Microservice Architecture Patterns**
  - `coursera-aws-solutions-arch` — **AWS Cloud Solutions Architect Professional Certificate**
- **Đáp án bậc `1`:**
  - `gh-bytebytego-sd101` — ByteByteGo System Design 101 (Visual Guides)
  - `gh-book-load-bearing-which-software-principles-hold-and-where-they-stop` — Load-Bearing: Which Software Principles Hold, and Where They Stop
  - `gh-book-architectural-metapatterns-the-pattern-language-of-software-architecture` — Architectural Metapatterns: The Pattern Language of Software Architecture
  - `exp-adv-fowler-architecture` — Martin Fowler — Software Architecture Guide & Patterns

### 47. `sil-713` — JavaScript (`role_disambiguation` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Fullstack Developer (AI-Augmented, Java, Python, Linux)** (`61660e37-f447-43e5-81a9-fb33e6099f47`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Thành thạo JavaScript/TypeScript (cho cả Frontend và Backend)."
- **Đáp án bậc `2`:**
  - `gh-course-generative-ai-for-beginners-with-javascript` — **Generative AI for beginners with JavaScript**
- **Đáp án bậc `1`:**
  - `pl-javascript-mdn-guide` — JavaScript Guide — MDN Web Docs
  - `gh-js-algorithms` — JavaScript Algorithms and Data Structures
  - `gh-clean-code-js` — Clean Code JavaScript
  - `fe-book-javascript-info` — The Modern JavaScript Tutorial (javascript.info)
  - `roadmap-javascript` — roadmap.sh — Javascript Roadmap

### 48. `sil-729` — Java (`role_disambiguation` · `hard`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Harness Engineer** (`bd8b8a87-38c0-47cd-be3e-086e31b37a41`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Languages & Frameworks: Proficiency in Java, Go, or TypeScript. Deep familiarity with containerization (Docker, Kubernetes) and infrastructure-as-code (Terraform)."
- **Đáp án bậc `2`:**
  - `coursera-duke-java-swe` — **Java Programming and Software Engineering Fundamentals**
- **Đáp án bậc `1`:**
  - `pl-java-dev-learn` — Dev.java — Learn Java
  - `gh-hibernate-orm` — Hibernate ORM — Official Java Persistence Repository
  - `exp-fw-jakarta-ee` — Jakarta EE Official Tutorial — Enterprise Java (JSP/Servlet/JPA)
  - `roadmap-java` — roadmap.sh — Java Roadmap
  - `gh-course-java-programming` — Java Programming

### 49. `sil-331` — JavaScript (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Giám Sát Chất Lượng (QC/QA/TESTER)** (`2b0d836a-de87-450c-9b26-384f3f6f7c88`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Có kinh nghiệm sử dụng hệ quản trị CSDL và hiểu biết về ngôn ngữ lập trình Java / Javascript / SQL là một điểm cộng."
- **Đáp án bậc `2`:**
  - `gh-clean-code-js` — **Clean Code JavaScript**
- **Đáp án bậc `1`:**
  - `pl-javascript-mdn-guide` — JavaScript Guide — MDN Web Docs
  - `gh-js-algorithms` — JavaScript Algorithms and Data Structures
  - `fe-book-javascript-info` — The Modern JavaScript Tutorial (javascript.info)
  - `roadmap-javascript` — roadmap.sh — Javascript Roadmap
  - `mslearn-explore-microsoft-graph-scenarios-for-javascript-development` — Microsoft Learn — Explore Microsoft Graph scenarios for JavaScript development

### 50. `sil-349` — .NET (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `ITviec` / `requirements` — **Backend .NET Developer - CV Phát triển Ứng dụng nội bộ** (`623b8caf-a725-4f64-92fd-c7a5338a0d16`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Thành thạo với ngôn ngữ lập trình .NET từ 4 năm kinh nghiệm"
- **Đáp án bậc `2`:**
  - `gh-dotnet-efcore` — **Entity Framework Core — Official .NET ORM**
  - `exp-pl-vbnet-docs` — **Microsoft Learn — Visual Basic (.NET) Documentation**
- **Đáp án bậc `1`:**
  - `exp-fw-blazor-docs` — Microsoft Learn — ASP.NET Core Blazor Official Docs
  - `mslearn-xay-dung-cac-ung-dung-web-voi-asp-net-core-cho-nguoi-moi-bat-dau` — Microsoft Learn — Xây dựng các ứng dụng web với ASP.NET Core cho người mới bắt đầu
  - `gh-course-generative-ai-for-beginners-net-edition` — Generative AI for Beginners (.NET Edition)
  - `gh-course-build-net-applications-with-c` — Build .NET applications with C#

### 51. `sil-357` — Power BI (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Data Analyst** (`ae5550aa-4f7d-570b-a372-37ce9a861467`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DATA`
- **JD quote:** "Thành thạo SQL; có kinh nghiệm sử dụng Power BI và Excel nâng cao (Power Query, Pivot)."
- **Đáp án bậc `2`:**
  - `mslearn-chuan-bi-giang-day-pl-300-nha-phan-tich-du-lieu-microsoft-power-bi` — **Microsoft Learn — Chuẩn bị giảng dạy PL-300: Nhà phân tích Dữ liệu Microsoft Power BI**
  - `mslearn-hieu-khai-niem-du-lieu` — **Microsoft Learn — Hiểu khái niệm dữ liệu**
- **Đáp án bậc `1`:**
  - `mslearn-trien-khai-va-quan-ly-duy-tri-va-khoi-phuc-microsoft-365` — Microsoft Learn — Triển khai và quản lý duy trì và khôi phục Microsoft 365
  - `coursera-google-data-analytics` — Google Data Analytics Professional Certificate
  - `exp-pl-vba-docs` — Microsoft Learn — Office VBA Reference

### 52. `sil-361` — Routing (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Nhân Viên Kỹ Thuật Mạng Tại Hồ Chí Minh** (`c179eca2-d79e-565f-85cb-ccaabdc020da`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Hiểu cơ bản về mô hình OSI, TCP/IP, VLAN, Routing và Switching."
- **Đáp án bậc `2`:**
  - `exp-net-cloudflare-bgp` — **Cloudflare Learning Center — What Is BGP Routing?**
- **Đáp án bậc `1`:**
  - `pcert-ccna-cisco` — Cisco Networking Academy — CCNA Learning Path
  - `exp-net-cnp3-book` — Computer Networking: Principles, Protocols and Practice (Open Book)
  - `be-book-hpbn` — High Performance Browser Networking (Open Book)
  - `gh-book-bits-signals-and-packets-an-introduction-to-digital-communications-and-n` — Bits, Signals, and Packets: An Introduction to Digital Communications and Networks
  - `exp-tool-wireshark-guide` — Wireshark Official User's Guide

### 53. `sil-391` — SQL (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Chuyên Viên Hệ Thống & Dữ Liệu (Data/ It )** (`4e1f3c0f-385e-5836-9917-ee0a73b52342`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_DATA`
- **JD quote:** "Biết SQL, API/JSON, Excel/Google Sheets và công cụ BI ở mức phục vụ công việc."
- **Đáp án bậc `2`:**
  - `deeplink-fastapi-sql-databases-integration` — **FastAPI — SQL Databases Integration**
  - `exp-adv-use-the-index-luke` — **Use The Index, Luke! — SQL Indexing & Query Tuning**
- **Đáp án bậc `1`:**
  - `exp-pm-mode-sql-analytics` — Mode SQL Tutorial for Data & Product Analysis
  - `coursera-ucdavis-sql-ds` — Learn SQL Basics for Data Science Specialization
  - `pl-sql-postgresql-reference` — PostgreSQL Tutorial & SQL Language Reference
  - `roadmap-sql` — roadmap.sh — Sql Roadmap

### 54. `sil-397` — Microsoft Office (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **IT Helpdesk / IT Support (Onsite)** (`0e79a361-fc80-4b6e-bf0f-d90e78e1e5fb`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_IT_SUPPORT`
- **JD quote:** "Có kiến thức tốt về phần cứng, phần mềm; thành thạo hệ điều hành Windows, macOS và các ứng dụng Microsoft Office 365."
- **Đáp án bậc `2`:**
  - `exp-pl-vba-docs` — **Microsoft Learn — Office VBA Reference**
- **Đáp án bậc `1`:**
  - `mslearn-trien-khai-va-quan-ly-duy-tri-va-khoi-phuc-microsoft-365` — Microsoft Learn — Triển khai và quản lý duy trì và khôi phục Microsoft 365
  - `mslearn-hieu-khai-niem-du-lieu` — Microsoft Learn — Hiểu khái niệm dữ liệu
  - `mslearn-chuan-bi-giang-day-pl-300-nha-phan-tich-du-lieu-microsoft-power-bi` — Microsoft Learn — Chuẩn bị giảng dạy PL-300: Nhà phân tích Dữ liệu Microsoft Power BI
  - `coursera-google-data-analytics` — Google Data Analytics Professional Certificate

### 55. `sil-399` — ERP (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Leader Triển Khai Phần Mềm ERP** (`50492208-4b08-50c3-ba14-47bc0354dc77`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kinh nghiệm sử dụng thành thạo các phần mềm kế toán, hệ thống ERP"
- **Đáp án bậc `2`:**
  - `exp-domk-odoo-docs` — **Odoo Official Documentation — ERP & Developer Guides**
- **Đáp án bậc `1`:**
  - `exp-pl-abap-sap` — SAP Developers — ABAP Programming Tutorials
  - `exp-pcert-salesforce-trailhead` — Salesforce Trailhead — Official Free Learning Platform

### 56. `sil-401` — Linux (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Thực Tập Sinh ICT Helpdesk** (`4b748ac6-3d8b-448e-b305-63e95b18a80b`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_IT_SUPPORT`
- **JD quote:** "Ưu tiên sinh viên có những kiến thức về Cisco, Microsoft, Linux hoặc có các chứng chỉ CCNA, MCSA, LPI;"
- **Đáp án bậc `2`:**
  - `exp-pcert-lpi-learning` — **LPI Learning Materials — Free Linux Certification Guides**
- **Đáp án bậc `1`:**
  - `gh-certification-linux-foundation` — Linux Foundation
  - `exp-net-linux-networking` — Linux Kernel Networking Documentation
  - `tool-linux-ubuntu-tutorials` — Ubuntu Linux Command Line for Beginners
  - `roadmap-linux` — roadmap.sh — Linux Roadmap
  - `exp-domk-bootlin-embedded` — Bootlin — Free Embedded Linux & Kernel Training Materials

### 57. `sil-421` — Giao tiếp (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Thực Tập Sinh Phân Tích & Triển Khai Nghiệp Vụ** (`c5de70ab-d091-57f3-8dd6-8f42fa113629`)
- **Input:** `canonical_code`=`null` | `feature_key`=`soft_skills.core` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Giao tiếp tốt, tự tin, có khả năng trình bày vấn đề rõ ràng."
- **Đáp án bậc `2`:**
  - `soft-comm-google-tech-writing` — **Google Technical Writing Courses**
- **Đáp án bậc `1`:**
  - `gh-course-programming-mobile-services-for-android-handheld-systems-communication` — Programming Mobile Services for Android Handheld Systems: Communication

### 58. `sil-452` — Làm việc độc lập và theo nhóm (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Nhân Viên Quản Lý Dự Án** (`bb538238-3405-51d1-9e0c-c912e26dfefb`)
- **Input:** `canonical_code`=`null` | `feature_key`=`soft_skills.core` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Kỹ năng giao tiếp tốt, khả năng làm việc độc lập và theo nhóm."
- **Đáp án bậc `2`:**
  - `soft-problem-solving-eng-practices` — **Google Engineering Practices — Code Review & Collaboration**

### 59. `sil-463` — Redis (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Nhân Viên Lập Trình Fullstack ( PHP / Python ) - Làm Việc Tại Q4 HCM** (`85af99b5-e916-5f35-8d2e-9cb0380004a9`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Hiểu và sử dụng tốt MySQL, MongoDB, Redis."
- **Đáp án bậc `2`:**
  - `db-redis-official-docs` — **Redis Documentation**
  - `roadmap-redis` — **roadmap.sh — Redis Roadmap**
- **Đáp án bậc `1`:**
  - `se-book-system-design-primer` — The System Design Primer (GitHub 380k+ Stars)

### 60. `sil-480` — Tailwind CSS (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` / `requirements` — **Nhân Viên Frontend Developer** (`57af4120-2cba-53ed-b5ff-1cb273899ff7`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Nắm vững HTML5, CSS3 và Tailwind CSS; có kinh nghiệm với một bộ component library như Radix UI, Kendo React, Ant Design, MUI hoặc Shadcn/ui."
- **Đáp án bậc `2`:**
  - `fw-tailwind-official` — **Tailwind CSS Official Documentation**
- **Đáp án bậc `1`:**
  - `gh-course-learn-bootstrap-4-in-this-free-10-part-course` — Learn Bootstrap 4 in this free 10-part course
