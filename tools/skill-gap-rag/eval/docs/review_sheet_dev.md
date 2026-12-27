# Bảng kiểm duyệt Golden Eval Set — Tập DEV (80 câu JD thật)

> 100% câu hỏi và `jd_quote` trích nguyên văn từ bảng `public.job_opportunities` (0 tin trùng với hold-out).
> Phiên bản bộ đề: `2.0.0` | Nguồn: **`public.job_opportunities`** (TopCV: **55**, ITviec: **25**) | Kho đối chiếu: `599` bản ghi (`sha256[:12] = f3377e615bee`).

## Quy ước chấm độ sát (`relevance`)
- **`2` (Rất sát):** đúng kỹ năng + khớp chủ đề/Role từ JD thật.
- **`1` (Tạm dùng được):** cùng mã kỹ năng nhưng rộng hoặc lệch Role.
- **`∅` (Câu bẫy):** `is_negative = true`, kỳ vọng trả rỗng `[]`.

## Phân bổ theo nhóm

| Nhóm (`category`) | Số câu | Có `canonical_code` | `code=null` |
| --- | :---: | :---: | :---: |
| `acronym_exact_tech` | 16 | 0 | 16 |
| `core_canonical` | 12 | 12 | 0 |
| `detailed_jd_competing` | 16 | 8 | 8 |
| `negative_in_domain_absent` | 8 | 0 | 8 |
| `negative_out_of_domain` | 6 | 0 | 6 |
| `role_disambiguation` | 6 | 3 | 3 |
| `vietnamese_synonym` | 16 | 0 | 16 |

## Chi tiết từng câu hỏi (trích nguyên văn JD thật)

### 1. `dev-001` — Adobe Photoshop (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Senior 3D Designer ( Event /Activation)** (`383dd6e0-1cd5-50fa-9476-383f7f411c89`)
- **Input:** `canonical_code`=`TOOL_ADOBE` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Thành thạo 3Ds Max, Adobe Illustrator, Adobe Photoshop và các phần mềm hỗ trợ"
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-adobe-photoshop` — **Adobe Photoshop Official Tutorials & Learn**

### 2. `dev-002` — PostgreSQL (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **DevOps Engineer ( GAME SYSTEM)** (`cc0c9c94-be6b-5c9c-abcd-463bf7992f15`)
- **Input:** `canonical_code`=`DB_POSTGRES` | `feature_key`=`skills.databases` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Database & Network: Kinh nghiệm vận hành, backup/restore với PostgreSQL. Hiểu sâu về Networking, DNS, SSL, Firewall, Reverse Proxy."
- **Đáp án bậc `2` (Rất sát):**
  - `mslearn-di-chuyen-khoi-luong-cong-viec-linux-va-postgresql-sang-azure` — **Microsoft Learn — Di chuyển Khối lượng công việc Linux và PostgreSQL sang Azure**
  - `mslearn-phat-trien-cac-giai-phap-ai-voi-azure-database-for-postgresql` — **Microsoft Learn — Phát triển các giải pháp AI với Azure Database for PostgreSQL**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-timescaledb` — TimescaleDB — Time-Series Database on PostgreSQL
  - `exp-adv-postgres-internals` — The Internals of PostgreSQL (Hironobu Suzuki)
  - `db-postgres-official-docs` — PostgreSQL Official Documentation
  - `deeplink-supabase-docs-row-level-security-postgresql-rls` — Supabase Docs — Row Level Security (PostgreSQL RLS)

### 3. `dev-003` — CSS (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Senior Cocos Creater ( Front-End )** (`1a4ac9f9-bab1-5f4e-81db-36c24d0fadeb`)
- **Input:** `canonical_code`=`PL_HTML_CSS` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_GAME`
- **JD quote:** "Proficient in DOM/CSS and how modern browsers handle resources, including Caching strategies and Service Workers for high-performance PWAs."
- **Đáp án bậc `2` (Rất sát):**
  - `pl-html-css-mdn` — **MDN Web Docs — HTML & CSS Reference**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `roadmap-css` — roadmap.sh — Css Roadmap
  - `pl-html-css-webdev` — web.dev — Learn HTML & Learn CSS
  - `mslearn-xay-dung-cac-trang-web-voi-html-va-css-cho-nguoi-moi-bat-dau` — Microsoft Learn — Xây dựng các trang web với HTML và CSS cho người mới bắt đầu
  - `gh-course-build-web-pages-with-html-and-css-for-beginners` — Build web pages with HTML and CSS for beginners
  - `fe-course-odin-project` — The Odin Project — Free Full Stack & JavaScript Curriculum

### 4. `dev-004` — JUnit (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Java Developer Lead** (`01a7fe1b-9929-514e-b906-1f2601efef64`)
- **Input:** `canonical_code`=`FW_JUNIT` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Có kinh nghiệm từ 4 năm về Java (Java Core, Java Spring, Junit, Oracle, AWS)"
- **Đáp án bậc `2` (Rất sát):**
  - `fw-junit-user-guide` — **JUnit 5 User Guide**

### 5. `dev-005` — PyTorch (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` — **Data Science Intern (On-site)** (`24832ad4-ef51-4196-8745-a57b30bac31d`)
- **Input:** `canonical_code`=`FW_PYTORCH` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Basic knowledge of neural networks; exposure to PyTorch or TensorFlow preferred"
- **Đáp án bậc `2` (Rất sát):**
  - `fw-pytorch-tutorials` — **PyTorch Tutorials**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-book-deep-learning-for-coders-with-fastai-and-pytorch` — Deep Learning for Coders with Fastai and PyTorch
  - `ai-book-d2l` — Dive into Deep Learning (Interactive Textbook)
  - `ai-course-fastai` — Practical Deep Learning for Coders (fast.ai)

### 6. `dev-006` — Data Modeling (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Data Engineer (Lead)** (`3e3b7e12-8971-508d-8ba3-4acf10045df4`)
- **Input:** `canonical_code`=`DOMK_DATA_ENG_ETL` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_DATA`
- **JD quote:** "Tối thiểu 3 năm kinh nghiệm Data Engineer (data pipeline, data modeling, ETL)."
- **Đáp án bậc `2` (Rất sát):**
  - `coursera-dlai-data-eng` — **DeepLearning.AI Data Engineering Professional Certificate**
  - `data-practice-de-zoomcamp` — **DataTalksClub — Data Engineering Zoomcamp (Free 12 Weeks)**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-db-snowflake-quickstarts` — Snowflake Quickstarts — Hands-on Data Engineering Labs
  - `exp-adv-dbt-best-practices` — dbt Official Best Practices — Enterprise Analytics Engineering
  - `roadmap-data-engineer` — roadmap.sh — Data Engineer Roadmap
  - `gh-kafka-tutorials` — Confluent Apache Kafka Tutorials & Recipes

### 7. `dev-007` — JavaScript (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Chuyên Viên Wordpress** (`1088218a-28da-5194-aa33-509e607e8f89`)
- **Input:** `canonical_code`=`PL_JAVASCRIPT` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Sử dụng thành thạo WordPress, HTML, CSS và có kiến thức cơ bản về JavaScript, PHP."
- **Đáp án bậc `2` (Rất sát):**
  - `fe-course-odin-project` — **The Odin Project — Free Full Stack & JavaScript Curriculum**
  - `pl-javascript-mdn-guide` — **JavaScript Guide — MDN Web Docs**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-js-algorithms` — JavaScript Algorithms and Data Structures
  - `roadmap-javascript` — roadmap.sh — Javascript Roadmap
  - `mslearn-explore-microsoft-graph-scenarios-for-javascript-development` — Microsoft Learn — Explore Microsoft Graph scenarios for JavaScript development
  - `gh-course-javascript-course` — JavaScript Course

### 8. `dev-008` — Spring Boot (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Backend Developer ( Java )** (`345eeb91-e58e-570d-b798-677c38a99aca`)
- **Input:** `canonical_code`=`FW_SPRING_BOOT` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** ": Spring (Spring MVC, Spring Boot, Spring Security), Hibernate."
- **Đáp án bậc `2` (Rất sát):**
  - `fw-spring-boot-reference` — **Spring Boot Reference Documentation**
  - `roadmap-spring-boot` — **roadmap.sh — Spring Boot Roadmap**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-book-introduction-to-probability-and-statistics-spring-2022` — Introduction to Probability and Statistics Spring 2022
  - `gh-course-mit-s-introduction-to-algorithms-spring-2020` — MIT's Introduction to Algorithms (Spring 2020)
  - `gh-course-mit-s-design-and-analysis-of-algorithms-spring-2015` — MIT's Design and Analysis of Algorithms (Spring 2015)
  - `gh-course-mit-s-design-and-analysis-of-algorithms-spring-2012` — MIT's Design and Analysis of Algorithms (Spring 2012)

### 9. `dev-009` — VMware (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Tư Vấn Giải Pháp ( Presale )** (`194f0433-4d1e-5ba2-b073-ae431d2c927b`)
- **Input:** `canonical_code`=`PCERT_VMWARE` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có các chứng chỉ về network, system, ảo hoá như CCNP, LPI, Microsoft, Vmware, Database ... là một lợi thế."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-vmware-docs` — **VMware by Broadcom — Technical Documentation Portal**

### 10. `dev-010` — Angular (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` — **Tech Lead (Angular & .NET) - Application Development** (`b4898de8-444f-4eea-9c91-f7144cb78eba`)
- **Input:** `canonical_code`=`FW_ANGULAR` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Knowledge and comprehensive experience using Microsoft based technologies, Asp.Net Core, .Net 8 / 9, MVC Framework, Angular, REST API development, background"
- **Đáp án bậc `2` (Rất sát):**
  - `fw-angular-official` — **Angular Official Documentation & Tutorials**
  - `roadmap-angular` — **roadmap.sh — Angular Roadmap**

### 11. `dev-011` — Oracle (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` — **Senior Full Stack Developer (Oracle, SQL, Javascript)** (`d106331c-fa98-4205-9c2a-5ee324346ccf`)
- **Input:** `canonical_code`=`DB_ORACLE` | `feature_key`=`skills.databases` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Strong practical experience with Oracle Database."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-oracle-cert` — **Oracle Database Learning & Certification Docs**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-db-oracle-docs` — Oracle Database Official Documentation
  - `exp-adv-use-the-index-luke` — Use The Index, Luke! — SQL Indexing & Query Tuning

### 12. `dev-012` — Redis (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **. NET Developer ( Backend / Frontend )** (`23cf981a-70e6-447b-92cd-a3a4317f54eb`)
- **Input:** `canonical_code`=`DB_REDIS` | `feature_key`=`skills.databases` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Có kinh nghiệm lập trình Database với SQL Server, Entity Framework, MongoDB, Redis"
- **Đáp án bậc `2` (Rất sát):**
  - `db-redis-official-docs` — **Redis Documentation**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `roadmap-redis` — roadmap.sh — Redis Roadmap
  - `se-book-system-design-primer` — The System Design Primer (GitHub 380k+ Stars)

### 13. `dev-013` — REST API (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `TopCV` — **A.I Engineer Executive** (`d9abcdec-89e1-4ab6-b478-3b6625c3e70e`)
- **Input:** `canonical_code`=`FOUND_REST_API` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Git workflow (branching, merge requests) and REST API basics."
- **Đáp án bậc `2` (Rất sát):**
  - `found-rest-api-mdn-http` — **REST API Design Best Practices — MDN HTTP Overview**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-bytebytego-sd101` — ByteByteGo System Design 101 (Visual Guides)
  - `coursera-meta-backend` — Meta Back-End Developer Professional Certificate
  - `tool-postman-learning` — Postman Learning Center
  - `roadmap-api-design` — roadmap.sh — Api Design Roadmap
  - `be-book-hpbn` — High Performance Browser Networking (Open Book)

### 14. `dev-014` — AWS (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `ITviec` — **Fullstack Software Engineer–All Levels (Cloud & CI/CD)** (`753cde2b-6cec-4a41-a9ce-ec190144a942`)
- **Input:** `canonical_code`=`CLD_AWS` | `feature_key`=`skills.cloud_platforms` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Proven experience in AI development projects (e.g., Azure OpenAI, AWS Bedrock, GCP Vertex AI)"
- **Đáp án bậc `2` (Rất sát):**
  - `pcert-aws-official` — **AWS Certification & Skill Builder Overview**
  - `gh-book-aws-well-architected-framework` — **AWS Well-Architected Framework**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-adv-aws-well-architected-rel` — AWS Well-Architected Framework — Reliability Pillar
  - `devops-practice-exercises` — DevOps Exercises — 2,600+ Questions & Hands-on Scenarios
  - `coursera-aws-solutions-arch` — AWS Cloud Solutions Architect Professional Certificate
  - `cld-aws-official-docs` — AWS Documentation & Getting Started

### 15. `dev-015` — SQL Server (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Lập Trình Ứng Dụng** (`57aafd58-c599-5d20-b723-b0ec1c9f88ba`)
- **Input:** `canonical_code`=`DB_SQLSERVER` | `feature_key`=`skills.databases` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kiến thức về thiết kế Cơ sở dữ liệu, SQL Reporting Service (SSRS) trên môi trường Microsoft SQL Server"
- **Đáp án bậc `2` (Rất sát):**
  - `db-sqlserver-mslearn` — **SQL Server Technical Documentation**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-hieu-khai-niem-du-lieu` — Microsoft Learn — Hiểu khái niệm dữ liệu
  - `mslearn-viet-truy-van-transact-sql-nang-cao` — Microsoft Learn — Viết truy vấn Transact-SQL nâng cao

### 16. `dev-016` — Project Management (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `ITviec` — **APO Leader (Japanese IT Comtor, Bridge Engineer, BrSE)** (`228d109c-7626-4d0c-b516-f54e5a7864f3`)
- **Input:** `canonical_code`=`LEAD_TEAM_MGMT` | `feature_key`=`soft_skills.leadership` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Have experience in software development, Testing, Business Analysis, or Project Management."
- **Đáp án bậc `2` (Rất sát):**
  - `lead-mentoring-team-playbook` — **Atlassian Team Playbook — Leadership & Decision Plays**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `roadmap-engineering-manager` — roadmap.sh — Engineering Manager Roadmap

### 17. `dev-017` — Ansible (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Cloud Engineer (Lead) - OB Sớm** (`db564b02-e175-56e1-976f-dbf2dfd7c33b`)
- **Input:** `canonical_code`=`TOOL_ANSIBLE` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Có kinh nghiệm thực tế với AWS, Terraform, Ansible/AWX và các công cụ CI/CD."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-ansible-docs` — **Ansible Official Repository & Automation Docs**
  - `exp-thin-ansible-docs` — **Ansible Official Documentation — Infrastructure Automation**

### 18. `dev-018` — Flask (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `ITviec` — **Backend Python Developer (Flask, FastAPI, SQL, Docker)** (`3d906dd4-1b60-489a-b5a4-1553c416abbf`)
- **Input:** `canonical_code`=`FW_FLASK` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Kinh nghiệm làm việc với các framework Python như Flask, FastAPI."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-pallets-flask` — **Flask — Official Python Micro-framework Repository**
  - `exp-thin-flask-mega` — **The Flask Mega-Tutorial (Miguel Grinberg)**

### 19. `dev-019` — Terraform (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Middle DevOps Engineer** (`ce98ed22-ef4d-497e-8565-f43a572fb6f2`)
- **Input:** `canonical_code`=`TOOL_TERRAFORM` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Proficient in Infrastructure as Code (IaC) tools, including Terraform and Helm."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-terraform-tutorials` — **HashiCorp Terraform Tutorials**
  - `exp-adv-terraform-modules` — **HashiCorp Terraform — State & Module Architecture at Scale**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `roadmap-terraform` — roadmap.sh — Terraform Roadmap
  - `devops-practice-exercises` — DevOps Exercises — 2,600+ Questions & Hands-on Scenarios

### 20. `dev-020` — CI/CD (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Backend Developer** (`37d54f05-b2e8-51fe-9b89-be1839a01679`)
- **Input:** `canonical_code`=`DOMK_CICD_DEVOPS` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Sử dụng thành thạo Git, Docker; hiểu quy trình CI/CD."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-book-ci-cd-with-docker-and-kubernetes-book` — **CI/CD with Docker and Kubernetes Book**
  - `gh-book-ci-cd-for-monorepos-effectively-building-testing-and-deploying-code-with` — **CI/CD for Monorepos: Effectively building, testing, and deploying code with monorepos**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-tool-circleci-docs` — CircleCI Official Documentation — CI/CD Pipelines
  - `devops-practice-exercises` — DevOps Exercises — 2,600+ Questions & Hands-on Scenarios
  - `mslearn-microsoft-chung-nhan-agentic-devops-engineer-expert-beta` — Microsoft Learn — Microsoft chứng nhận: Agentic DevOps Engineer Expert (beta)
  - `mslearn-chung-nhan-microsoft-chuyen-gia-ky-su-devops` — Microsoft Learn — Chứng nhận Microsoft: Chuyên gia kỹ sư DevOps

### 21. `dev-021` — Unity (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Unity Game Developer (C#)** (`063632f3-cf38-4df3-b072-a1d3534f347a`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_GAME`
- **JD quote:** "Experience developing Unity editor tools or production-support tools"
- **Đáp án bậc `2` (Rất sát):**
  - `fw-unity-learn` — **Unity Learn — Official Game Development Pathways**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-course-game-design-and-development-1-2d-shooter-unity` — Game Design and Development 1: 2D Shooter (Unity)

### 22. `dev-022` — Machine Learning (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Data Scientist (Python, Machine Learning, CI/CD, Agile)** (`81475eac-6dc8-41f9-9de4-6cad7e7dbfee`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Solid understanding of statistics, machine learning algorithms, predictive modeling and model evaluation."
- **Đáp án bậc `2` (Rất sát):**
  - `found-ml-dl-crash-course` — **Machine Learning Crash Course**
  - `coursera-dlai-mlops` — **Machine Learning in Production (DeepLearning.AI)**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-chung-nhan-microsoft-cong-tac-vien-ky-su-hoat-dong-machine-learning` — Microsoft Learn — Chứng nhận Microsoft: Cộng tác viên Kỹ sư Hoạt động Machine Learning
  - `gh-book-distributed-machine-learning-patterns` — Distributed Machine Learning Patterns
  - `found-ml-kaggle-learn` — Kaggle Learn — Free Hands-on Machine Learning & Data Courses
  - `ai-book-mml` — Mathematics for Machine Learning (Official Free Book)

### 23. `dev-023` — Prometheus (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Trưởng Nhóm (Senior) Backend Developer (Go)** (`789b100a-caf6-592b-8b58-39d0483b6f14`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "OpenTelemetry, metric theo chuẩn Prometheus, structured logging."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-prometheus-docs` — **Prometheus Monitoring Documentation**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `devops-course-90days` — 90 Days of DevOps — End-to-End Cloud & Automation Track

### 24. `dev-024` — Azure (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` — **[ Freelancer ] BackEnd Developer (C#, .NET Core)** (`50122558-bc22-580a-ae20-7e03ab3857b4`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.cloud_platforms` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Hands-on experience with Cloud services (Azure)."
- **Đáp án bậc `2` (Rất sát):**
  - `cld-azure-official-docs` — **Microsoft Azure Documentation**
  - `mslearn-trien-khai-bao-mat-thong-qua-mot-quy-trinh-su-dung-azure-devops` — **Microsoft Learn — Triển khai bảo mật thông qua một quy trình sử dụng Azure DevOps**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-trien-khai-va-quan-ly-ung-dung-tren-ung-dung-azure-container` — Microsoft Learn — Triển khai và quản lý ứng dụng trên Ứng dụng Azure Container
  - `mslearn-trien-khai-cac-vung-chua-bang-cach-su-dung-dich-vu-azure-kubernetes-aks` — Microsoft Learn — Triển khai các vùng chứa bằng cách sử dụng Dịch vụ Azure Kubernetes (AKS)
  - `mslearn-tao-va-sua-doi-tap-lenh-bang-cach-su-dung-windows-powershell` — Microsoft Learn — Tạo và sửa đổi tập lệnh bằng cách sử dụng Windows PowerShell
  - `mslearn-quan-sat-va-khac-phuc-su-co-ung-dung-tren-azure` — Microsoft Learn — Quan sát và khắc phục sự cố ứng dụng trên Azure

### 25. `dev-025` — C# (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Nhân Viên Phần Mềm| Software Engineer - Từ 1 Năm Kinh Nghiệm - Tại Quận 12 (HCM)** (`235771c9-f8c8-513c-9d46-b076cda42e3f`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kinh nghiệm phát triển phần mềm với C#, .NET Core và Entity Framework Core."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-dotnet-efcore` — **Entity Framework Core — Official .NET ORM**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-xay-dung-cac-ung-dung-web-voi-asp-net-core-cho-nguoi-moi-bat-dau` — Microsoft Learn — Xây dựng các ứng dụng web với ASP.NET Core cho người mới bắt đầu
  - `pl-csharp-microsoft-learn` — C# Documentation
  - `gh-course-build-net-applications-with-c` — Build .NET applications with C#
  - `exp-fw-blazor-docs` — Microsoft Learn — ASP.NET Core Blazor Official Docs
  - `mslearn-tao-phuong-phap-trong-cac-ung-dung-bang-dieu-khien-c-bat-dau-voi-c-phan` — Microsoft Learn — Tạo phương pháp trong các ứng dụng bảng điều khiển C# (Bắt đầu với C#, Phần 5)

### 26. `dev-026` — .NET (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Senior .NET Developers (C#, SQL, English, Git)** (`c40db084-d57c-4c6f-ba74-dc1772e4a54f`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Practical experience with XSLT transformations and their use from .NET (XslCompiledTransform and/or Saxon)."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-course-build-net-applications-with-c` — **Build .NET applications with C#**
  - `exp-pl-vbnet-docs` — **Microsoft Learn — Visual Basic (.NET) Documentation**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-course-build-mobile-and-desktop-apps-with-net-maui` — Build mobile and desktop apps with .NET MAUI
  - `gh-dotnet-efcore` — Entity Framework Core — Official .NET ORM
  - `exp-fw-blazor-docs` — Microsoft Learn — ASP.NET Core Blazor Official Docs
  - `mslearn-xay-dung-cac-ung-dung-web-voi-asp-net-core-cho-nguoi-moi-bat-dau` — Microsoft Learn — Xây dựng các ứng dụng web với ASP.NET Core cho người mới bắt đầu

### 27. `dev-027` — React (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Lập Trình Viên Front-End** (`e9672735-12de-5db0-86cd-d6511cd5959d`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Hiểu React Hooks: useState, useEffect, useMemo, useCallback, useRef, useContext."
- **Đáp án bậc `2` (Rất sát):**
  - `fw-react-official-learn` — **Learn React — Official Documentation**
  - `deeplink-react-reference-built-in-hooks` — **React Reference — Built-in Hooks**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fe-guide-awesome-react` — Awesome React — Ecosystem, State & Testing Guides
  - `deeplink-react-docs-synchronizing-with-effects` — React Docs — Synchronizing with Effects
  - `deeplink-react-docs-managing-state` — React Docs — Managing State
  - `roadmap-react` — roadmap.sh — React Roadmap

### 28. `dev-028` — Agile (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Senior Fullstack Engineer** (`e848949c-1bad-4a36-8295-97cc4d3dbd8c`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Experience working within Agile/Scrum frameworks and building security-conscious web applications."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-jira-atlassian` — **Atlassian Jira Guides & Agile Workflows**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pm-atlassian-agile-coach` — Atlassian Agile Coach — Scrum, Kanban & Estimation
  - `coursera-atlassian-jira` — Agile with Atlassian Jira
  - `found-agile-scrum-guide` — The Official Scrum Guide
  - `pcert-scrum-org` — Scrum.org — Professional Scrum Assessments & Learning Paths
  - `gh-certification-scrum` — Scrum

### 29. `dev-029` — PHP (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Thực Tập Sinh CNTT Được Đào Tạo (Fulltime - Có Lương)** (`28649c68-12aa-57b4-95cc-6a3a620bc0ef`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kiến thức cơ bản về Website, PHP, App, quy trình phát triển phần mềm."
- **Đáp án bậc `2` (Rất sát):**
  - `pl-php-manual` — **PHP Official Manual & Getting Started**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-symfony-symfony` — Symfony — Official PHP Web Framework
  - `roadmap-php` — roadmap.sh — Php Roadmap

### 30. `dev-030` — Windows Server (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **IT Network L1 ( IT Support Onsite)** (`b14f4b20-52a1-405d-8f10-a1b356716470`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Có kiến thức cơ bản về Windows Server, Linux, TCP/IP Networking, phần cứng máy chủ (Server Hardware), hệ thống lưu trữ (Storage System) và mạng LAN/WAN."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-hyperv-docs` — **Microsoft Learn — Hyper-V on Windows Server Documentation**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-trien-khai-tinh-kha-dung-cao-cua-windows-server` — Microsoft Learn — Triển khai tính khả dụng cao của Windows Server
  - `mslearn-bao-mat-cho-windows-server-tai-cho-va-co-so-ha-tang-ket-hop` — Microsoft Learn — Bảo mật cho Windows Server tại chỗ và cơ sở hạ tầng kết hợp

### 31. `dev-031` — RabbitMQ (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Java Backend Teamlead - DES** (`5cc4f5a2-91a7-5700-9829-bdfc431c1c57`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Hiểu biết sâu về các kỹ thuật/công nghệ: Redis, Kafka, RabbitMQ, Kong API Gateway, Camunda ..."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-rabbitmq-tutorials` — **RabbitMQ Official Tutorials (Multi-Language)**
  - `db-rabbitmq-tutorials` — **RabbitMQ Official Tutorials**

### 32. `dev-032` — Typography (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Graphic Design** (`1b2c4685-0bae-5f65-bcca-a1c6fbd9deb8`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Thành thạo Photoshop, Illustrator; làm chủ bố cục, màu sắc và typography."
- **Đáp án bậc `2` (Rất sát):**
  - `ux-guide-laws-of-ux` — **Laws of UX — Principles for Interface & Product Design**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-ux-w3c-wai-tutorials` — W3C WAI — Web Accessibility Tutorials & Audits
  - `exp-ux-w3c-design-tokens` — W3C Design Tokens Format Specification
  - `exp-ux-nng-research-methods` — Nielsen Norman Group — When to Use Which UX Research Methods
  - `exp-ux-nng-heuristics` — Nielsen Norman Group — 10 Usability Heuristics for UI Design
  - `exp-ux-material-3` — Google Material Design 3 — Official Design Guidelines

### 33. `dev-033` — TCP/IP (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Kỹ Thuật IT | Thu Nhập Lên Đến 20 Triệu | Tại TPHCM** (`9ca50f7d-1f07-504f-b9dc-bde80fc4fc07`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Kiến thức vững chắc về mạng máy tính (TCP/IP, DNS, DHCP), có khả năng cấu hình cơ bản Router, Switch, Firewall."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-net-cloudflare-dns` — **MDN Web Docs — How Domain Name System (DNS) Works**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `sec-book-secret-knowledge` — The Book of Secret Knowledge — SysAdmin, DevOps & Security Cheatsheets
  - `exp-tool-zabbix-docs` — Zabbix Official Documentation & Manual
  - `exp-tool-proxmox-docs` — Proxmox VE Official Administration Guide
  - `exp-tool-nagios-docs` — Nagios Core Official Source & Monitoring Guide
  - `exp-net-linux-networking` — Linux Kernel Networking Documentation

### 34. `dev-034` — Ubuntu (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **System Engineer (Datacenter, Openstack)** (`8c0dc7de-7ba9-51f8-b094-d747c787a6a0`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Am hiểu và thành thạo với hệ điều hành Linux (Centos, Ubuntu, Debian, Redhat..) & Windows."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-linux-ubuntu-tutorials` — **Ubuntu Linux Command Line for Beginners**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `sec-book-secret-knowledge` — The Book of Secret Knowledge — SysAdmin, DevOps & Security Cheatsheets
  - `exp-net-linux-networking` — Linux Kernel Networking Documentation
  - `coursera-google-it-support` — Google IT Support Professional Certificate
  - `pcert-redhat-rhcsa` — Red Hat Certified System Administrator (RHCSA)
  - `gh-certification-linux-foundation` — Linux Foundation

### 35. `dev-035` — ClickHouse (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Data Engineer (Lead)** (`9f5afdd6-83f8-575e-b31c-307713c1c01e`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_DATA`
- **JD quote:** "(ClickHouse, BigQuery, Redshift, Snowflake, Druid…) và"
- **Đáp án bậc `2` (Rất sát):**
  - `exp-db-snowflake-docs` — **Snowflake Official Documentation & Architecture Guides**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-trien-khai-data-warehouse-voi-microsoft-fabric` — Microsoft Learn — Triển khai data warehouse với Microsoft Fabric
  - `mslearn-kham-pha-kho-du-lieu-phan-tich-trong-microsoft-fabric` — Microsoft Learn — Khám phá kho dữ liệu phân tích trong Microsoft Fabric
  - `coursera-meta-db-engineer` — Meta Database Engineer Professional Certificate
  - `coursera-dlai-data-eng` — DeepLearning.AI Data Engineering Professional Certificate

### 36. `dev-036` — ELK Stack (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Cloud Operation Engineer ( Kỹ Sư Vận Hành Cloud)** (`3fcb8631-f9ff-560e-9812-dd4e4f13d79e`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Có kinh nghiệm triển khai/vận hành hệ thống giám sát và log: Zabbix, Prometheus, Grafana, ELK Stack."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-elastic-kibana` — **Elastic Kibana — Log Analytics & ELK Observability**

### 37. `dev-037` — Kubernetes (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Fullstack Developer** (`e7d2de4a-3b7c-51ae-987d-709765759614`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Có kinh nghiệm xây dựng API, services chịu tải lớn; nắm vững kiến trúc microservices, container (Docker, Kubernetes)."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-book-ci-cd-with-docker-and-kubernetes-book` — **CI/CD with Docker and Kubernetes Book**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `coursera-ibm-devops-swe` — IBM DevOps and Software Engineering Professional Certificate
  - `deeplink-kubernetes-docs-services-networking` — Kubernetes Docs — Services & Networking
  - `tool-kubernetes-tutorials` — Kubernetes Official Tutorials
  - `tool-helm-docs` — Helm — The Package Manager for Kubernetes Docs
  - `pcert-cka-cncf` — CNCF Certified Kubernetes Administrator (CKA) Exam Curriculum

### 38. `dev-038` — GitLab CI (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Devops Engineer Lead** (`f61f7fa7-f7ee-4689-a73f-896518ee464b`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Kinh nghiệm thực chiến thiết kế và vận hành Kubernetes production; thành thạo Terraform, Ansible, Argo CD và GitLab CI."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-gitlab-ci-docs` — **GitLab CI/CD Official Documentation**

### 39. `dev-039` — RAG (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `ITviec` — **Chuyên viên Ứng dụng AI & Tự động hóa (LLM, Python)** (`36ce9d55-f475-41ed-aa17-8cd718364bb9`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Hiểu kỹ thuật ứng dụng LLM: prompt engineering, RAG, function calling, AI agent, OCR; biết kiểm soát độ chính xác và hạn chế AI “bịa thông tin”."
- **Đáp án bậc `2` (Rất sát):**
  - `ai-course-deeplearning-short` — **DeepLearning.AI — Short Courses on LLMs, RAG & AI Agents**
  - `exp-adv-lilog-prompt` — **Lil'Log — Prompt Engineering & Reasoning Methods**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-llama-index` — LlamaIndex — Document Processing & RAG Framework
  - `exp-thin-pinecone-docs` — Pinecone Official Documentation — Vector Search & RAG
  - `domk-genai-eval-ragas` — Ragas — Evaluation Framework for RAG Pipelines
  - `ai-practice-llm-zoomcamp` — DataTalksClub — LLM Zoomcamp (RAG & Evaluation Practice)

### 40. `dev-040` — Firewall (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Presales & Technical Leader | Network & Security - Tại Hồ Chí Minh ( Quận 10 )** (`724b346d-aa0a-5d5c-bae5-a741289c7054`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Nắm vững Networking, Firewall, VPN, SD-WAN và các giải pháp bảo mật doanh nghiệp."
- **Đáp án bậc `2` (Rất sát):**
  - `sec-guide-awesome-security` — **Awesome Security — Curated Cybersecurity Resources**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `sec-book-secret-knowledge` — The Book of Secret Knowledge — SysAdmin, DevOps & Security Cheatsheets
  - `sec-book-owasp-wstg` — OWASP Web Security Testing Guide (WSTG)
  - `gh-owasp-cheatsheet` — OWASP Cheat Sheet Series
  - `exp-pcert-oscp-offsec` — OffSec PEN-200 / OSCP Certification Overview
  - `exp-pcert-oscp-htb-academy` — Hack The Box Academy — Penetration Tester Job Role Path

### 41. `dev-041` — Figma (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Creative Designer** (`7392de3e-055f-57ec-adfb-a0fa8327c5ca`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Thành thạo Adobe Photoshop, Adobe Illustrator và Figma; biết sử dụng các công cụ dựng video, motion graphics và AI phục vụ thiết kế là lợi thế."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-figma-help` — **Figma Learn — Design & Prototyping Guides**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `coursera-google-ux-design` — Google UX Design Professional Certificate
  - `exp-ux-design-systems-handbook` — Design Systems Handbook — InVision / DesignBetter
  - `exp-ux-roadmap-design-system` — roadmap.sh — Design System Roadmap
  - `ux-guide-laws-of-ux` — Laws of UX — Principles for Interface & Product Design
  - `exp-ux-w3c-design-tokens` — W3C Design Tokens Format Specification

### 42. `dev-042` — Canva (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Nhân Viên Thiết Kế** (`0e9bf224-ebcc-542e-a391-812d5ea60666`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Thành thạo các phần mềm thiết kế hình ảnh (Photoshop, Illustrator, Canva, …) và phần mềm dựng video (CapCut, Premiere, …)."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-tool-canva-design-school` — **Canva Design School — Free Graphic Design Courses**

### 43. `dev-043` — EDR (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Senior Cyber Security Engineer** (`fe1f14a3-0729-5461-81ad-94f0a2b93302`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Hiểu biết sâu về các công cụ và giải pháp bảo mật (SIEM, EDR, Firewall, IDS/ÍP, DLP, WAF, PAM, Threat Intel, v.v.)"
- **Đáp án bậc `2` (Rất sát):**
  - `coursera-google-cybersecurity` — **Google Cybersecurity Professional Certificate**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `sec-guide-awesome-security` — Awesome Security — Curated Cybersecurity Resources

### 44. `dev-044` — Thiết kế đồ họa (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Nhân Viên Thiết Kế - Vật Liệu Trang Trí Nhà Ở** (`bd1d3859-4a6a-58bb-bdb6-1e378e53ffd3`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Tốt nghiệp Cao đẳng/Đại học chuyên ngành Thiết kế đồ họa, Mỹ thuật ứng dụng, Truyền thông đa phương tiện hoặc các ngành liên quan."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-domk-mdn-svg-media` — **MDN Web Docs — SVG, Canvas & Graphic Design Fundamentals**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-tool-davinci-training` — DaVinci Resolve Official Free Video Editing Training
  - `exp-tool-canva-design-school` — Canva Design School — Free Graphic Design Courses
  - `exp-tool-adobe-photoshop` — Adobe Photoshop Official Tutorials & Learn

### 45. `dev-045` — Kafka (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Senior Backend Engineer (Java)** (`d765e751-2405-4999-9dff-1e8c2b09abbd`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.databases` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Proficiency in developing with message brokers such as Kafka and event-driven architectures."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-kafka-tutorials` — **Confluent Apache Kafka Tutorials & Recipes**
  - `db-kafka-docs` — **Apache Kafka Official Documentation**

### 46. `dev-046` — CL/CLLE (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Mainframe Migration Parttime (Remote)** (`633a3765-4961-54b5-a9f3-6995bb1a9d6b`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kiến thức về IBM i (AS/400): ILE COBOL, CL/CLLE, DDS, PF/LF, môi trường compile và test."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pl-cobol-openmainframe` — **Open Mainframe Project — COBOL Programming Course**

### 47. `dev-047` — ABAP (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **SAP Technical Consultant/ABAP Developer** (`afa93b76-afc9-4000-827f-3cf376012040`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Experience in ABAP Workbench Tools, ABAP dictionary, ABAP editor, function builder, and transactions, ABAP dictionary, BAPI, RFC, BDC, Enhancements"
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pl-abap-sap` — **SAP Developers — ABAP Programming Tutorials**

### 48. `dev-048` — Bash (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Senior Cloud Engineer – AWS Platform & CloudOps** (`907c38f5-1013-5902-a5b0-d40b0e91fa3a`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Scripting and automation in Python and Bash; able to read application code and logs to troubleshoot issues across layers"
- **Đáp án bậc `2` (Rất sát):**
  - `pl-bash-gnu-manual` — **GNU Bash Reference Manual**
  - `roadmap-shell-bash` — **roadmap.sh — Shell Bash Roadmap**

### 49. `dev-049` — ISO 27001 (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Chuyên Viên Tư Vấn & Đánh Giá Tiêu Chuẩn** (`164b779d-c454-52e9-99af-e67fa860348a`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có các chứng chỉ liên quan tới compliance security (như CISA, CISM, ISO 27001 lead auditor hay PCI QSA) là một lợi thế"
- **Đáp án bậc `2` (Rất sát):**
  - `sec-book-owasp-wstg` — **OWASP Web Security Testing Guide (WSTG)**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `found-auth-owasp-top10` — OWASP Top 10 Web Application Security Risks
  - `pcert-comptia-sec` — CompTIA Security+ Certification Overview
  - `gh-owasp-cheatsheet` — OWASP Cheat Sheet Series
  - `gh-node-best-practices` — Node.js Best Practices (Production Checklist)
  - `exp-net-cloudflare-tls` — Cloudflare Learning Center — TLS/SSL Handshake & Cryptography

### 50. `dev-050` — OWASP (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Pentester - Đánh Giá Kiểm Thử ATTT** (`e9e6861d-9b0e-5038-b85a-78a146e7d3af`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Nắm được các nhóm lỗ hổng phổ biến theo OWASP Top 10; có kiến thức cơ bản về Cloud Security."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-owasp-cheatsheet` — **OWASP Cheat Sheet Series**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `found-auth-owasp-top10` — OWASP Top 10 Web Application Security Risks
  - `found-auth-oauth-net` — OAuth 2.0 & OIDC Official Reference
  - `deeplink-supabase-docs-authentication-jwt` — Supabase Docs — Authentication & JWT
  - `deeplink-next-js-docs-authentication-guide` — Next.js Docs — Authentication Guide
  - `deeplink-nestjs-documentation-authentication-jwt-guards` — NestJS Documentation — Authentication (JWT & Guards)

### 51. `dev-051` — Go (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Backend Developer ( Golang )** (`662059a3-1dd5-58e4-9e87-086e2fcc4d5a`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Có hơn 6 tháng viết mã backend bằng ngôn ngữ Golang; thành thạo Go concurrency (goroutine, channel), context, error handling."
- **Đáp án bậc `2` (Rất sát):**
  - `pl-go-official-tour` — **A Tour of Go & Official Documentation**
  - `coursera-uci-go` — **Programming with Google Go Specialization**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `roadmap-golang` — roadmap.sh — Golang Roadmap
  - `gh-book-build-a-blockchain-from-scratch-in-go-with-grpc` — Build a Blockchain from Scratch in Go with gRPC
  - `fpb-the-little-go-book` — The Little Go Book
  - `fpb-go-language-advanced-programming` — Go Language Advanced Programming

### 52. `dev-052` — WPF (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **. NET Developer** (`09e23a33-8992-518a-9669-83e51063288d`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Deep knowledge of .NET Core, Entity Framework, WPF, and C#."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-dotnet-efcore` — **Entity Framework Core — Official .NET ORM**

### 53. `dev-053` — CCNA (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Kỹ Sư Hệ Thống Mạng Networking Cisco, Aruba,Ruijie** (`da6b1fdf-3852-4b05-8852-56a264cdb37e`)
- **Input:** `canonical_code`=`null` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "Có kiến thức nền tảng về hệ thống mạng: CCNA, CCNP..."
- **Đáp án bậc `2` (Rất sát):**
  - `pcert-ccna-cisco` — **Cisco Networking Academy — CCNA Learning Path**
  - `exp-net-cisco-ccna-guide` — **Cisco Learning Network — CCNA Official Study Hub**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-net-cnp3-book` — Computer Networking: Principles, Protocols and Practice (Open Book)

### 54. `dev-054` — MVC (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Fullstack Developer (PostgreSQL, MongoDB)** (`dc54b809-3dc4-4494-a647-58820d8ace8e`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Familiarity with microservices architecture and MVC patterns."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-adv-fowler-architecture` — **Martin Fowler — Software Architecture Guide & Patterns**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `roadmap-software-design-architecture` — roadmap.sh — Software Design Architecture Roadmap
  - `gh-design-patterns-humans` — Design Patterns for Humans
  - `found-oop-solid-patterns` — Refactoring Guru — Design Patterns & SOLID Principles

### 55. `dev-055` — GCP (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Software Engineer (Backend, Fluent in English)** (`5d6f314d-29e4-4bac-8884-9e816f3b3214`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.cloud_platforms` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Working knowledge of a major cloud provider, preferably GCP, and infrastructure as code such as Terraform."
- **Đáp án bậc `2` (Rất sát):**
  - `cert-gcp-awesome` — **Awesome GCP Certifications — Exam Guides & Free Labs**
  - `pcert-gcp-official` — **Google Cloud Certifications & Learning Paths**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `cld-gcp-official-docs` — Google Cloud Documentation

### 56. `dev-056` — OOP (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **[Middle/ Senior] Backend Engineer (Golang, MySQL)** (`60a0b2a7-f172-41de-a37f-6283093f7f56`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Solid understanding of Data Structures, Algorithms, Object-Oriented Programming (OOP), Design Patterns, and Software Architecture."
- **Đáp án bậc `2` (Rất sát):**
  - `found-oop-solid-patterns` — **Refactoring Guru — Design Patterns & SOLID Principles**
  - `coursera-duke-java-swe` — **Java Programming and Software Engineering Fundamentals**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-design-patterns-humans` — Design Patterns for Humans

### 57. `dev-057` — CCNP (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Network Engineer (Làm Việc Tại TP.HCM)** (`a7acf091-8d23-5417-a1dc-0d0f02a8ddea`)
- **Input:** `canonical_code`=`null` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_NETWORK`
- **JD quote:** "CCNP / JNCIP-SP hoặc các chứng chỉ tương đương."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-ccnp-cisco` — **Cisco CCNP Enterprise Certification Roadmap**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pcert-ccie-cisco` — Cisco CCIE Enterprise Infrastructure Certification
  - `exp-net-cnp3-book` — Computer Networking: Principles, Protocols and Practice (Open Book)
  - `exp-net-cloudflare-bgp` — Cloudflare Learning Center — What Is BGP Routing?

### 58. `dev-058` — TOGAF (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **TMO - Senior Solution Architect (Deliverable Owner)** (`8c3fc452-6e05-413c-8f3e-1bc7a292e452`)
- **Input:** `canonical_code`=`null` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_SOLUTION_ARCH`
- **JD quote:** "Architecture certifications (TOGAF, Zachman, ArchiMate, or equivalent)."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-togaf-opengroup` — **The Open Group — TOGAF Standard Introduction**

### 59. `dev-059` — MLOps (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Senior AI/ML Engineer (Agentic AI)** (`82222cdb-b435-4ffe-b47a-859ae46de6ee`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Experience with MLOps tools (e.g., MLflow, Kubeflow, Airflow, Docker, Kubernetes, CI/CD pipelines)."
- **Đáp án bậc `2` (Rất sát):**
  - `ai-practice-mlops-zoomcamp` — **DataTalksClub — MLOps Zoomcamp (Experiment Tracking to Deployment)**
  - `roadmap-mlops` — **roadmap.sh — Mlops Roadmap**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `coursera-dlai-mlops` — Machine Learning in Production (DeepLearning.AI)

### 60. `dev-060` — Nginx (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Quản Trị Viên Máy Chủ** (`5302b283-cedc-5a8e-8ec6-71153baa6981`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Apache / nginx, PHP, WordPress, MySQL / MariaDB"
- **Đáp án bậc `2` (Rất sát):**
  - `tool-nginx-docs` — **NGINX Official Documentation**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-thin-nginx-guide` — NGINX Official Admin Guide — Reverse Proxy & Load Balancing

### 61. `dev-061` — Appium (`role_disambiguation` · `medium`)
- **Nguồn tin thật:** `ITviec` — **CV/CVCC Quality Control (Manual/Automation Tester)** (`c6828ed7-f54e-48fd-8979-a0c20b775267`)
- **Input:** `canonical_code`=`FW_APPIUM` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Có kinh nghiệm xây dựng hoặc duy trì kiểm thử tự động bằng Playwright, Cypress, Selenium, Appium hoặc công cụ tương đương."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-appium-appium` — **Appium — Cross-Platform Mobile Automation Repository**
  - `exp-thin-appium-docs` — **Appium Official Documentation — Mobile Test Automation**

### 62. `dev-062` — Vite (`role_disambiguation` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Frontend Specialist** (`00ca7e46-85dd-5f53-b1a5-02497a90ecba`)
- **Input:** `canonical_code`=`TOOL_BUILD_PACK` | `feature_key`=`skills.tools` | `target_role`=`SPEC_FRONTEND`
- **JD quote:** "Sử dụng thành thạo Git và công cụ build (Vite, Webpack)."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-vitejs-vite` — **Vite — Next Generation Frontend Build Tooling**

### 63. `dev-063` — Rust (`role_disambiguation` · `medium`)
- **Nguồn tin thật:** `ITviec` — **Backend Developer (Rust/ C/ C++)** (`8dc486a8-90eb-4916-9cb7-eef9b7c02738`)
- **Input:** `canonical_code`=`PL_RUST` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Familiarity with Rust for systems/security applications."
- **Đáp án bậc `2` (Rất sát):**
  - `pl-rust-book` — **The Rust Programming Language (Official Book)**
  - `gh-tokio-rs-tokio` — **Tokio — Asynchronous Runtime for Rust**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `roadmap-rust` — roadmap.sh — Rust Roadmap
  - `coursera-duke-rust` — Rust Programming Specialization

### 64. `dev-064` — Tiếng Nhật (`role_disambiguation` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Thực Tập Sinh IT Developer Tiếng Nhật - Trình N3** (`4950c235-83ee-552a-8601-9cf92ea0413e`)
- **Input:** `canonical_code`=`null` | `feature_key`=`languages.names` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Tiếng nhật N3 trở lên, giao tiếp tốt - không yêu cầu chứng chỉ tiếng Nhật"
- **Đáp án bậc `2` (Rất sát):**
  - `lcert-jlpt-official` — **JLPT Official Worldwide Site — Sample Questions**
  - `lang-ja-nhk-easy` — **NHK World — Learn Japanese**

### 65. `dev-065` — Confluence (`role_disambiguation` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Business Analyst ( BA )** (`c482da03-c864-5e97-8e57-8bf98a6d4761`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Biết sử dụng các công cụ Jira, Confluence, Figma, Draw.io."
- **Đáp án bậc `2` (Rất sát):**
  - `coursera-atlassian-jira` — **Agile with Atlassian Jira**

### 66. `dev-066` — API Testing (`role_disambiguation` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Tester Lead** (`b8836ea9-96d3-582b-8b08-1c4336885338`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "API testing using Postman or equivalent tools."
- **Đáp án bậc `2` (Rất sát):**
  - `qa-course-tau` — **Test Automation University — Free QA & Automation Courses**
  - `gh-grafana-k6` — **Grafana k6 — Modern Load Testing Tool**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-appium-appium` — Appium — Cross-Platform Mobile Automation Repository
  - `gh-apache-jmeter` — Apache JMeter — Official Load & Performance Testing
  - `fw-k6-docs` — Grafana k6 Load Testing Documentation
  - `exp-adv-k6-thresholds` — Grafana k6 Docs — SLO Thresholds & Distributed Load Testing

### 67. `dev-067` — Chăm sóc khách hàng sau bán hàng (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Chuyên Viên Cải Tiến Chất Lượng** (`b5b63065-025f-53a1-8fc2-a0d5b0384335`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Hiểu quy trình chăm sóc khách hàng và vận hành dịch vụ"
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 68. `dev-068` — Đọc bản vẽ điện & cơ khí (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Kỹ Sư Điện - Thiết Kế Lập Trình Tủ Điện** (`a2cb01ad-855e-5d90-85b6-ff0f111bc57e`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Thành thạo AutoCAD, đọc hiểu bản vẽ điện."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 69. `dev-069` — Kỹ năng bán hàng & phát triển thị trường (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Nhân Viên Tư Vấn Công Nghệ Thông Tin Fresher Thu Nhập 15-20Tr (Được Đào Tạo )** (`504a7b3c-c170-5602-9a18-0086d8c7edf1`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Có kinh nghiệm bán hàng, sales, CSKH... là ưu thế"
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 70. `dev-070` — Nghiệp vụ kế toán & thuế (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` — **PRODUCT MANAGER ERP | Logistics & WMS** (`3ef0f276-a5cc-4716-8200-f500478d2ef3`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Có kiến thức nền tảng vững vàng về luồng nghiệp vụ POS và các nguyên lý Kế toán cơ bản."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 71. `dev-071` — Thiết kế & thi công cơ điện M&E (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Kỹ Sư Thiết Kế Điện - Lập Trình Máy** (`3a566065-c205-59fb-8d6b-2ee95e34f2f2`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Có kiến thức về thiết kế điện công nghiệp, PLC(Siemens, Keyence..), HMI, Robot(ABB,Yaskawa."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 72. `dev-072` — Kỹ thuật cơ khí, khí nén & thủy lực (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Nhân Viên Vận Hành Máy CNC** (`b1f12b2e-26b7-580d-a184-d6473bdfa6ba`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Đọc hiểu bản vẽ, nguyên lý gia công CNC, dao cắt, vật liệu và chế độ cắt, dụng cụ đo cơ khí."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 73. `dev-073` — OutSystems Low-Code (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` — **[Remote] OutSystems Technical Lead** (`896e650e-58af-4b68-8ba0-4f234e4f9bea`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "years of experience with the OutSystems platform"
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `outsystems`)

### 74. `dev-074` — ServiceNow ITSM (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` — **ServiceNow IT Support Specialist** (`b0965c74-4ee2-4ee3-bb60-b80d457442a3`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_IT_SUPPORT`
- **JD quote:** "Experience in the usage of ServiceNow to handle incidents and requests."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `servicenow`)

### 75. `dev-075` — SketchUp 3D (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Thiết Kế 2D ( 2D Designer )** (`554bf677-48f8-5370-b4cb-82a0e9b641ef`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Biết SketchUp cơ bản, AI hỗ trợ thiết kế hoặc After Effects (motion/visual pitching) là lợi thế."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `sketchup`)

### 76. `dev-076` — SolidWorks 3D CAD (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `TopCV` — **System Engineer** (`1eb43b9f-47a3-4637-8954-4cfb31f0e610`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Sử dụng tốt Revit và SolidWorks; đọc hiểu bản vẽ kỹ thuật."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `solidworks`)

### 77. `dev-077` — pfSense Firewall (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Senior Cloud DevOps Engineer** (`296e0ec6-1554-4c01-acf9-354be717caf2`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_DEVOPS_CLOUD`
- **JD quote:** "Virtualization and platform work: VMware vSphere, KVM/libvirt, pfSense or another firewall platform, VPN and IPsec."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `pfsense`)

### 78. `dev-078` — SEO Optimization (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` — **New Product Development Engineer(Fullstack & English)** (`d090b41a-cfba-4823-ba63-b18c81cdcbb0`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Technical SEO: structured data (Schema.org JobPosting), Core Web Vitals optimization, sitemap/robots.txt, crawl management."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `seo`)

### 79. `dev-079` — Drupal CMS (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Senior PHP/Drupal Developer** (`6efac0ab-d232-425c-8ed4-6619b4d6787f`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Plan and run major upgrades, starting with Drupal 9 to 11. This includes Drush, moving from CKEditor 4 to 5, and patch management with Composer."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `drupal`)

### 80. `dev-080` — CATIA CAD/CAM (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Kỹ Sư CAD/CAM** (`1d82b33d-912a-529b-bb1a-7bd8575506c4`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có khả năng làm chủ được ít nhất một phần mềm CAD/CAM như CATIA, MASTERCAM, SOLIDWORKS…và có thể đọc hiểu để sử dụng được các phần mềm CAD/CAM từ các tài liệu đào tạo của hãng."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `catia`)
