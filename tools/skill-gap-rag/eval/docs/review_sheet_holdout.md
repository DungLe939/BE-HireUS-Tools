# Bảng kiểm duyệt Golden Eval Set — Tập HOLD-OUT (20 câu JD thật)

> CHỈ mở một lần để duyệt nhãn; cất kín trong suốt quá trình tinh chỉnh Phase 1–2 để tránh học tủ.
> Phiên bản bộ đề: `2.0.0` | Nguồn: **`public.job_opportunities`** (TopCV: **12**, ITviec: **8**) | Kho đối chiếu: `599` bản ghi (`sha256[:12] = f3377e615bee`).

## Quy ước chấm độ sát (`relevance`)
- **`2` (Rất sát):** đúng kỹ năng + khớp chủ đề/Role từ JD thật.
- **`1` (Tạm dùng được):** cùng mã kỹ năng nhưng rộng hoặc lệch Role.
- **`∅` (Câu bẫy):** `is_negative = true`, kỳ vọng trả rỗng `[]`.

## Phân bổ theo nhóm

| Nhóm (`category`) | Số câu | Có `canonical_code` | `code=null` |
| --- | :---: | :---: | :---: |
| `acronym_exact_tech` | 4 | 0 | 4 |
| `core_canonical` | 3 | 3 | 0 |
| `detailed_jd_competing` | 4 | 2 | 2 |
| `negative_in_domain_absent` | 2 | 0 | 2 |
| `negative_out_of_domain` | 2 | 0 | 2 |
| `role_disambiguation` | 1 | 1 | 0 |
| `vietnamese_synonym` | 4 | 0 | 4 |

## Chi tiết từng câu hỏi (trích nguyên văn JD thật)

### 1. `ho-001` — Java (`core_canonical` · `easy`)
- **Nguồn tin thật:** `ITviec` — **QA Intern (Anti-Spoofing Testing)** (`c1fe34bf-b840-4538-b05f-7fef99f10284`)
- **Input:** `canonical_code`=`PL_JAVA` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_QA_TEST`
- **JD quote:** "Good programming skills in at least one language (Python, Java, Kotlin, Swift or JavaScript), shown through coursework, personal projects or a GitHub profile."
- **Đáp án bậc `2` (Rất sát):**
  - `gh-course-introduction-to-java` — **Introduction to Java**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `coursera-duke-java-swe` — Java Programming and Software Engineering Fundamentals
  - `pl-java-dev-learn` — Dev.java — Learn Java
  - `gh-course-java-programming` — Java Programming
  - `gh-course-cs106a-programming-methodology` — CS106A - Programming Methodology
  - `se-practice-project-based-learning` — Project-Based Learning — Hands-on Tutorials Across Languages

### 2. `ho-002` — Microsoft Office (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Senior Product Developer Executive** (`c5d23d84-faef-53f2-89dd-ef90c30353ef`)
- **Input:** `canonical_code`=`TOOL_OFFICE_BI` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Be proficient in computer skills (Microsoft Office, Power BI etc.)"
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pl-vba-docs` — **Microsoft Learn — Office VBA Reference**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-hieu-khai-niem-du-lieu` — Microsoft Learn — Hiểu khái niệm dữ liệu
  - `mslearn-chuan-bi-giang-day-pl-300-nha-phan-tich-du-lieu-microsoft-power-bi` — Microsoft Learn — Chuẩn bị giảng dạy PL-300: Nhà phân tích Dữ liệu Microsoft Power BI
  - `mslearn-trien-khai-va-quan-ly-duy-tri-va-khoi-phuc-microsoft-365` — Microsoft Learn — Triển khai và quản lý duy trì và khôi phục Microsoft 365
  - `coursera-google-data-analytics` — Google Data Analytics Professional Certificate

### 3. `ho-003` — FastAPI (`core_canonical` · `easy`)
- **Nguồn tin thật:** `TopCV` — **Kỹ Sư Trí Tuệ Nhân Tạo AI ENGINEER** (`05ab6076-ebf0-5d5d-a4f9-4d921d201172`)
- **Input:** `canonical_code`=`FW_FASTAPI` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Có kinh nghiệm với FastAPI, Flask, Docker, CI/CD, MLOps/LLMOps và Model Monitoring."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-fastapi-sql-databases-integration` — **FastAPI — SQL Databases Integration**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `fw-fastapi-user-guide` — FastAPI User Guide
  - `deeplink-fastapi-security-oauth2-jwt-tutorial` — FastAPI — Security & OAuth2/JWT Tutorial
  - `deeplink-fastapi-concurrency-async-await` — FastAPI — Concurrency & Async/Await
  - `deeplink-fastapi-automated-testing-with-testclient` — FastAPI — Automated Testing with TestClient
  - `be-guide-awesome-python` — Awesome Python — Curated Frameworks & Tools Directory

### 4. `ho-004` — MongoDB (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `TopCV` — **IT Executive** (`772738e9-993c-5bb2-a758-e5bfd22a23c3`)
- **Input:** `canonical_code`=`DB_MONGODB` | `feature_key`=`skills.databases` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Hiểu biết về cơ sở dữ liệu (MySQL, Firebase, MongoDB…)."
- **Đáp án bậc `2` (Rất sát):**
  - `db-mongodb-manual` — **MongoDB Manual**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `roadmap-mongodb` — roadmap.sh — Mongodb Roadmap

### 5. `ho-005` — ERP (`detailed_jd_competing` · `medium`)
- **Nguồn tin thật:** `ITviec` — **ERP Developer (Python, Odoo & Digital Transformation)** (`96156cc7-0654-4184-ae5c-6ab77e519346`)
- **Input:** `canonical_code`=`DOMK_ERP_CRM` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Có kinh nghiệm triển khai ERP/HRM/CRM hoặc hiểu quy trình doanh nghiệp trong lĩnh vực du lịch – dịch vụ."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-domk-odoo-docs` — **Odoo Official Documentation — ERP & Developer Guides**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pl-abap-sap` — SAP Developers — ABAP Programming Tutorials
  - `exp-pcert-salesforce-trailhead` — Salesforce Trailhead — Official Free Learning Platform

### 6. `ho-006` — Cisco (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` — **System Integration - Kỹ Sư Tích Hợp Hệ Thống** (`2a2007ea-6cb2-5d60-8904-03c6a220401c`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Có kinh nghiêm triển khai hạ tầng trên nền tảng Cisco, HP, Dell, IBM Lenovo, ..."
- **Đáp án bậc `2` (Rất sát):**
  - `pcert-ccna-cisco` — **Cisco Networking Academy — CCNA Learning Path**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pcert-ccnp-cisco` — Cisco CCNP Enterprise Certification Roadmap
  - `exp-pcert-ccie-cisco` — Cisco CCIE Enterprise Infrastructure Certification
  - `exp-net-cisco-ccna-guide` — Cisco Learning Network — CCNA Official Study Hub
  - `exp-net-cnp3-book` — Computer Networking: Principles, Protocols and Practice (Open Book)
  - `exp-net-cloudflare-bgp` — Cloudflare Learning Center — What Is BGP Routing?

### 7. `ho-007` — LangGraph (`detailed_jd_competing` · `hard`)
- **Nguồn tin thật:** `TopCV` — **AI Engineering** (`ee319586-9f6a-562c-8b9b-4b04b2b6f2c3`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "Có Kiến thức chuyên sâu hệ thống RAG, Vector DB (Qdrant, pgvector) và điều phối Multi-Agent (CrewAI, AutoGen, LangChain, LangGraph)."
- **Đáp án bậc `2` (Rất sát):**
  - `fw-langgraph-docs` — **LangGraph Documentation**
  - `ai-practice-genai-agents` — **GenAI Agents — 50+ Agent Tutorials & Workflows**

### 8. `ho-008` — UML (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Lead IT Business Analyst - FTE** (`9b880539-c945-5132-acea-e1a5ac9be5bd`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.foundations` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Mô hình hóa quy trình và hệ thống: User Flow, BPMN, UML, ERD; thành thạo Draw.io, Visio hoặc Visual Paradigm."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pm-iiba-babok` — **IIBA — Guide to Business Analysis & BABOK Overview**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `ba-cert-iiba` — IIBA Business Analysis Certifications (ECBA / CCBA / CBAP)
  - `coursera-uva-product-mgmt` — Digital Product Management Specialization

### 9. `ho-009` — Jira (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `ITviec` — **Chuyên viên Cao Cấp Quản Lý Dự Án** (`38718ab3-fc4a-4a76-8e05-7410bfd3163b`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_PRODUCT_BA_PM`
- **JD quote:** "Quen thuộc với mô hình Agile, các công cụ Jira, Confluence"
- **Đáp án bậc `2` (Rất sát):**
  - `coursera-atlassian-jira` — **Agile with Atlassian Jira**
  - `tool-jira-atlassian` — **Atlassian Jira Guides & Agile Workflows**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `exp-pm-atlassian-agile-coach` — Atlassian Agile Coach — Scrum, Kanban & Estimation
  - `gh-book-the-math-behind-artificial-intelligence` — The Math Behind Artificial Intelligence

### 10. `ho-010` — Python (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `ITviec` — **Senior Security Engineer** (`10fb563a-f32b-4183-8b1e-9a6d3599a804`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Có thể sử dụng Python, Bash hoặc ngôn ngữ scripting khác để tự động hóa công việc."
- **Đáp án bậc `2` (Rất sát):**
  - `pl-python-real-python-paths` — **Python Wiki — Beginner's Guide & Learning Resources**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `pl-python-official-tutorial` — The Python Tutorial — Official Documentation
  - `gh-the-algorithms-python` — The Algorithms — Python
  - `gh-scrapy` — Scrapy — Fast Python Web Crawling Framework
  - `gh-pallets-flask` — Flask — Official Python Micro-framework Repository
  - `be-guide-awesome-python` — Awesome Python — Curated Frameworks & Tools Directory

### 11. `ho-011` — Docker (`vietnamese_synonym` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Fullstack Developer** (`3ba83c89-42f6-5cff-aa51-e1ce226a563e`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_FULLSTACK`
- **JD quote:** "Kinh nghiệm thực tế với PostgreSQL; sử dụng thành thạo Git, Docker."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-docker-get-started` — **Docker Get Started & Manuals**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-book-ci-cd-with-docker-and-kubernetes-book` — CI/CD with Docker and Kubernetes Book
  - `deeplink-docker-docs-get-started-with-docker-compose` — Docker Docs — Get Started with Docker Compose
  - `deeplink-docker-docs-dockerfile-best-practices` — Docker Docs — Dockerfile Best Practices
  - `deeplink-docker-docs-container-security-overview` — Docker Docs — Container Security Overview
  - `roadmap-docker` — roadmap.sh — Docker Roadmap

### 12. `ho-012` — Git (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Senior Operations Manager (Engineering & Delivery)** (`bf928767-bb27-4227-a023-837a73b0440b`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Strong grasp of Git, code review, CI/CD, test automation, Dev/Staging/Production environments, and deployment/rollback workflows from a task and release-risk management perspective."
- **Đáp án bậc `2` (Rất sát):**
  - `tool-git-pro-book` — **Pro Git Book (Official Reference)**
  - `roadmap-git-github` — **roadmap.sh — Git Github Roadmap**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `se-practice-build-your-own-x` — Build Your Own X — Learn by Recreating Core Technologies

### 13. `ho-013` — AI (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **AI Engineer (LLM/RAG) - Signing Bonus Up to 30M** (`3d3d5fc8-d2b8-4e8d-8e41-b1f818504e64`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.domain_knowledge` | `target_role`=`SPEC_AI_ML`
- **JD quote:** "years of experience building and shipping AI/ML and production LLM/RAG systems."
- **Đáp án bậc `2` (Rất sát):**
  - `ai-course-ms-genai-beginners` — **Microsoft Generative AI for Beginners (21 Lessons)**
  - `domk-prompt-eng-guide` — **Prompt Engineering Guide (DAIR.AI)**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `gh-ms-ai-agents-beginners` — Microsoft AI Agents for Beginners (18 Lessons)
  - `ai-course-deeplearning-short` — DeepLearning.AI — Short Courses on LLMs, RAG & AI Agents
  - `coursera-dlai-genai-llms` — Generative AI with Large Language Models
  - `exp-adv-lilog-agents` — Lil'Log — LLM Powered Autonomous Agents (Lilian Weng)

### 14. `ho-014` — C++ (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Embedded Linux Middleware Engineer** (`d679dcf9-7cef-5a63-a3d3-8b500c256f2d`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_EMBEDDED_IOT`
- **JD quote:** "Strong programming skills in C/C++ on Linux environment."
- **Đáp án bậc `2` (Rất sát):**
  - `pl-cpp-cppreference` — **cppreference.com — C and C++ Standard Library Reference**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `pl-cpp-learncpp` — LearnCpp.com — Modern C++ Tutorial
  - `se-practice-project-based-learning` — Project-Based Learning — Hands-on Tutorials Across Languages
  - `roadmap-cpp` — roadmap.sh — Cpp Roadmap

### 15. `ho-015` — SQL (`acronym_exact_tech` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Low-Code Developer (SQL, Java, RakStudio)** (`3b9c212b-10fd-48f7-978f-406f5b58784d`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.programming_languages` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "Practical development experience using SQL and relational database management systems (RDBMS)."
- **Đáp án bậc `2` (Rất sát):**
  - `deeplink-fastapi-sql-databases-integration` — **FastAPI — SQL Databases Integration**
  - `exp-adv-use-the-index-luke` — **Use The Index, Luke! — SQL Indexing & Query Tuning**
- **Đáp án bậc `1` (Tạm dùng được):**
  - `mslearn-viet-truy-van-transact-sql-nang-cao` — Microsoft Learn — Viết truy vấn Transact-SQL nâng cao
  - `pl-sql-postgresql-reference` — PostgreSQL Tutorial & SQL Language Reference
  - `roadmap-sql` — roadmap.sh — Sql Roadmap
  - `coursera-ucdavis-sql-ds` — Learn SQL Basics for Data Science Specialization

### 16. `ho-016` — Fortinet (`role_disambiguation` · `medium`)
- **Nguồn tin thật:** `TopCV` — **Kỹ Sư An Toàn Thông Tin** (`0f653d75-637d-5cb6-8a9a-ed07a13d8e9c`)
- **Input:** `canonical_code`=`PCERT_FORTINET` | `feature_key`=`certifications.professional` | `target_role`=`SPEC_SECURITY`
- **JD quote:** "Chứng chỉ ưu tiên: CISSP; GIAC (GSEC, GCIA, GCIH); CCNP Security; Palo Alto Networks PCNSA/PCNSE; Fortinet FCP/FCSS; hoặc tương đương."
- **Đáp án bậc `2` (Rất sát):**
  - `exp-pcert-fortinet-training` — **Fortinet Training Institute — Cybersecurity Certifications**

### 17. `ho-017` — Quy trình Logistics & kho vận (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` — **SENIOR Product Owner - CRM DOMAIN** (`c9b192dc-2534-5c4c-b148-7fd94671f485`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Có kinh nghiệm trong lĩnh vực tài chính, logistics hoặc các ngành có chu trình bán hàng phức tạp."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 18. `ho-018` — Nghiệp vụ ngân hàng & chứng khoán (`negative_out_of_domain` · `easy`)
- **Nguồn tin thật:** `TopCV` — **CV/CVCC Backend Software** (`a0daefc5-eb5c-5715-b94b-e3fc975a4b7d`)
- **Input:** `canonical_code`=`null` | `feature_key`=`""` | `target_role`=`SPEC_NON_IT_OTHER`
- **JD quote:** "Có kinh nghiệm với FIX Protocol hoặc các chuẩn, phương thức kết nối được sử dụng trong hệ sinh thái giao dịch chứng khoán."
- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)

### 19. `ho-019` — Mastercam CAM (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `TopCV` — **Application Engineer - Mastercam Software** (`a3ec1091-f664-5e0c-a005-f601bf769ecf`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.tools` | `target_role`=`SPEC_SOFTWARE_ENG`
- **JD quote:** "Knowledge/ Experience with Mastercam or similar CAM software will be advantageous."
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `mastercam`)

### 20. `ho-020` — ROS 2 Robotics (`negative_in_domain_absent` · `hard`)
- **Nguồn tin thật:** `ITviec` — **Robotics Software Engineer (Python/C++, Linux)** (`e016a57d-0b81-45e0-90e9-2a08fa25a47c`)
- **Input:** `canonical_code`=`null` | `feature_key`=`skills.frameworks` | `target_role`=`SPEC_BACKEND`
- **JD quote:** "ROS/ROS 2 and AMRs – or willingness to learn quickly"
- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: `ros2`, `ros 2`)
