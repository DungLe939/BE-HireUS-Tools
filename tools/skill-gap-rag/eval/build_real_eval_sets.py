"""Bộ dựng Golden & Silver Eval Set từ 100% tin tuyển dụng thật trong DB.

Nguồn dữ liệu duy nhất là bảng `public.job_opportunities` (1.068 tin thật từ
TopCV & ITviec đã lưu trong PostgreSQL Local / Supabase). Tệp này hoàn toàn
thuần thư viện chuẩn Python (chỉ gọi tiến trình con `node` khi dùng cờ
`--from-db` để truy vấn chỉ đọc bằng `backend/node_modules/pg`), giữ nguyên
văn dòng yêu cầu `jd_quote` từ JD thật và tuyệt đối không gọi mô hình RAG cũ.

Ở Track R1–R2, script tạo trọn bộ **1.000 câu dữ liệu thật (`v2.0.0`)**:
- `eval/data/golden_dev.json`: 80 câu (66 dương + 14 bẫy)
- `eval/data/golden_holdout.json`: 20 câu (16 dương + 4 bẫy)
- `eval/data/silver_test.json`: 900 câu (738 dương + 162 bẫy, 0 trùng `job_id`
  với Golden)
- `eval/docs/review_sheet_dev.md`, `review_sheet_holdout.md`,
  và `review_sheet_silver_sample.md` (60 câu rút mẫu phân tầng)
"""

from __future__ import annotations

# Nhóm 1: Thư viện chuẩn Python (sắp xếp A→Z theo chuẩn PEP 8).
import argparse  # Phân tích cờ dòng lệnh (`--snapshot`, `--from-db`...).
from collections import (
    Counter,  # Đếm phân bổ nguồn nền tảng, mã KB và nhóm câu hỏi.
    defaultdict,  # Gom tài liệu theo mã KB và ứng viên theo vai trò/tin.
)
from collections.abc import (
    Mapping,  # Kiểu ánh xạ chỉ đọc tránh sửa nhầm dữ liệu bản ghi gốc.
    Sequence,  # Kiểu danh sách có thứ tự cho tham số hàm.
)
import hashlib  # Tính mã băm SHA-256 12 ký tự đầu khóa đúng phiên bản kho 599.
import json  # Đọc snapshot DB, kho học liệu, KB và ghi JSON bộ đề.
from pathlib import Path  # Xử lý đường dẫn tệp an toàn trên macOS/Linux/Colab.
import random  # Bộ sinh ngẫu nhiên tất định theo `--seed 20261227`.
import re  # Tách dòng yêu cầu, lọc nhiễm chéo và kiểm tra ranh giới từ.
import subprocess  # Chạy script Node chỉ đọc DB khi người dùng truyền --from-db.
import sys  # Báo lỗi rõ ra `stderr` khi thiếu dữ liệu hoặc cấu hình.
from typing import Any  # Kiểu động cho các object JSON lồng nhau.

# Đường dẫn gốc dịch vụ `skill-gap-rag` và repo `backend/`.
SERVICE_ROOT = Path(__file__).resolve().parent.parent
BACKEND_ROOT = SERVICE_ROOT.parent.parent

# Đường dẫn mặc định khớp đúng cấu trúc `eval/data/` và `eval/docs/`.
# Tệp kho học liệu chuẩn 599 bản ghi dùng để đối chiếu ID và mã KB.
DEFAULT_CATALOG_PATH = SERVICE_ROOT / "data" / "verified_resources.json"
# Thư mục chứa 10 tệp JSON Knowledge Base nhóm của phân hệ Job Matching.
DEFAULT_KB_GROUPS_DIR = (
    BACKEND_ROOT / "src" / "job-matching" / "data" / "kb" / "groups"
)
# Đường dẫn xuất 3 tập JSON: 80 dev, 20 hold-out và 900 silver.
DEFAULT_DEV_OUT = SERVICE_ROOT / "eval" / "data" / "golden_dev.json"
DEFAULT_HOLDOUT_OUT = SERVICE_ROOT / "eval" / "data" / "golden_holdout.json"
DEFAULT_SILVER_OUT = SERVICE_ROOT / "eval" / "data" / "silver_test.json"
# Đường dẫn xuất 3 bảng Markdown kiểm duyệt thủ công / rút mẫu spot-check.
DEFAULT_REVIEW_DEV_OUT = SERVICE_ROOT / "eval" / "docs" / "review_sheet_dev.md"
DEFAULT_REVIEW_HOLDOUT_OUT = (
    SERVICE_ROOT / "eval" / "docs" / "review_sheet_holdout.md"
)
DEFAULT_REVIEW_SILVER_OUT = (
    SERVICE_ROOT / "eval" / "docs" / "review_sheet_silver_sample.md"
)

# Phiên bản bộ đề dữ liệu thật (tăng từ 1.0.0 synthetic lên 2.0.0 real DB).
DATASET_VERSION = "2.0.0"
# Ngày ghi nhận sinh bộ đề thật để lưu vào trường `metadata.created_at`.
CREATED_AT = "2026-12-27"
# Hạt giống ngẫu nhiên cố định bảo đảm chạy lại cho kết quả byte-for-byte.
DEFAULT_SEED = 20261227
# Đường dẫn tương đối lưu trong metadata, khớp kiểm tra của `run_eval.py`.
EXPECTED_CATALOG_META_PATH = "data/verified_resources.json"

# Định mức phân tầng Golden khớp tuyệt đối `GoldenEvalDatasetTests`.
DEV_COUNTS: dict[str, int] = {
    "core_canonical": 12,  # 12/12 có `canonical_code`.
    "detailed_jd_competing": 16,  # 8 có mã + 8 `code=None` (cạnh tranh).
    "vietnamese_synonym": 16,  # 16/16 `code=None`, dòng JD tiếng Việt thật.
    "acronym_exact_tech": 16,  # 16/16 `code=None`, viết tắt/công nghệ thật.
    "role_disambiguation": 6,  # 3 có mã + 3 `code=None`, đa vai trò.
    "negative_out_of_domain": 6,  # 6 bẫy ngoài IT trích nguyên văn từ DB.
    "negative_in_domain_absent": 8,  # 8 bẫy IT 0-hit trích nguyên văn từ DB.
}

HOLDOUT_COUNTS: dict[str, int] = {
    "core_canonical": 3,  # 3/3 có `canonical_code` kiểm tra chốt nền.
    "detailed_jd_competing": 4,  # 2 có mã + 2 `code=None` (cạnh tranh).
    "vietnamese_synonym": 4,  # 4/4 `code=None`, dòng JD tiếng Việt thật.
    "acronym_exact_tech": 4,  # 4/4 `code=None`, viết tắt/công nghệ ngắn.
    "role_disambiguation": 1,  # 1 có mã thuộc nhiều vai trò đích khác nhau.
    "negative_out_of_domain": 2,  # 2 bẫy ngoài IT trích nguyên văn từ DB.
    "negative_in_domain_absent": 2,  # 2 bẫy IT 0-hit trích nguyên văn từ DB.
}

# Định mức phân tầng Silver 900 câu thật (khớp 18% bẫy và >= 65% `code=None`).
SILVER_COUNTS: dict[str, int] = {
    "core_canonical": 140,  # 140/140 có `canonical_code`.
    "detailed_jd_competing": 180,  # 60 có mã + 120 `code=None`.
    "vietnamese_synonym": 180,  # 180/180 `code=None` (dòng JD tiếng Việt thật).
    "acronym_exact_tech": 160,  # 160/160 `code=None` (viết tắt/công nghệ thật).
    "role_disambiguation": 78,  # 28 có mã + 50 `code=None`.
    "negative_out_of_domain": 72,  # 72 bẫy ngoài IT trích nguyên văn từ DB.
    "negative_in_domain_absent": 90,  # 90 bẫy IT 0-hit trích nguyên văn từ DB.
}

# Thứ tự nhóm chuẩn khi xuất JSON cho cả Golden lẫn Silver.
CATEGORY_ORDER: tuple[str, ...] = (
    "core_canonical",
    "detailed_jd_competing",
    "vietnamese_synonym",
    "acronym_exact_tech",
    "role_disambiguation",
    "negative_out_of_domain",
    "negative_in_domain_absent",
)

# Ánh xạ bổ sung cho `required_skills` thật chưa nằm trong alias KB nhưng
# có tài liệu chuẩn tương ứng trong kho 599 (luôn kiểm tra `code in cat`).
# Cách tra cứu: đưa nhãn kỹ năng về chữ thường rồi lookup từ điển này.
# Ví dụ: `"phân tích nghiệp vụ"` -> `"DOMK_BUSINESS_ANALYSIS"`,
# `"spring framework"` -> `"FW_SPRING"`, `"ios"` -> `"FW_IOS_NATIVE"`.
EXTRA_REAL_SKILL_SYNONYMS: dict[str, str] = {
    "automation test": "DOMK_QA_AUTOMATION",
    "phân tích nghiệp vụ": "DOMK_BUSINESS_ANALYSIS",
    "wireframing": "DOMK_UI_UX",
    "ui-ux": "DOMK_UI_UX",
    "system architecture": "DOMK_SYSTEM_DESIGN",
    "microservices architecture": "DOMK_MICROSERVICES",
    "c language": "PL_C",
    "embedded c": "DOMK_EMBEDDED_RTOS",
    "spring framework": "FW_SPRING",
    "bash shell": "TOOL_LINUX",
    "shell scripting": "TOOL_LINUX",
    "integration test": "DOMK_QA_AUTOMATION",
    "white box testing": "DOMK_QA_MANUAL",
    "black box testing": "DOMK_QA_MANUAL",
    "software testing": "DOMK_QA_MANUAL",
    "tester": "DOMK_QA_MANUAL",
    "usability testing": "DOMK_UI_UX",
    "product design": "DOMK_UI_UX",
    "natural language processing": "DOMK_NLP",
    "cloud-native architecture": "DOMK_SYSTEM_DESIGN",
    "vulnerability assessment": "DOMK_SECURITY_APPSEC",
    "malware analysis": "DOMK_SECURITY_APPSEC",
    "web application firewall": "DOMK_SECURITY_APPSEC",
    "ids/ips": "DOMK_SYS_NETWORK",
    "android development": "FW_ANDROID_NATIVE",
    "android": "FW_ANDROID_NATIVE",
    "ios": "FW_IOS_NATIVE",
    "data mining": "FOUND_DATA_SCIENCE",
    "product owner": "DOMK_PRODUCT_MGMT",
    "hardware troubleshooting": "DOMK_IT_SUPPORT",
    "hỗ trợ kỹ thuật từ xa": "DOMK_IT_SUPPORT",
}

# Các mã quá chung chung/kỹ năng mềm chỉ cho phép tối đa 1 câu ở Golden
# để Golden tập trung đánh giá các kỹ năng chuyên môn thực chất.
GENERIC_SOFT_CODES = frozenset(
    {
        "LANG_EN",
        "LANG_OTHER",
        "SS_COMMUNICATION",
        "SS_TEAMWORK",
        "SS_PROBLEM_SOLVING",
        "SS_ADAPTABILITY",
        "SS_LEADERSHIP",
        "SS_PRESENTATION",
        "SS_TIME_MGMT",
        "SS_CRITICAL_THINKING",
        "SOFT_COMMUNICATION",
        "SOFT_TEAMWORK",
        "SOFT_PROBLEM_SOLVING",
        "SOFT_LEADERSHIP",
        "SOFT_PRESENTATION",
        "SOFT_TIME_MGMT",
        "SOFT_NEGOTIATION",
        "SOFT_CRITICAL_THINKING",
        "SOFT_ADAPTABILITY",
        "SOFT_ANALYTICAL",
    }
)

# Công nghệ/từ viết tắt ngắn ưu tiên cho nhóm `acronym_exact_tech`.
ACRONYM_PRIORITY_SET = frozenset(
    {
        "sql",
        "aws",
        "gcp",
        "azure",
        "ci/cd",
        "rest api",
        "graphql",
        "grpc",
        "llm",
        "nlp",
        "rag",
        "siem",
        "owasp",
        "dbt",
        "etl",
        "bi",
        "rls",
        "jwt",
        "oauth",
        "k8s",
        "kubernetes",
        "docker",
        "terraform",
        "ansible",
        "redis",
        "kafka",
        "c#",
        "c++",
        "go",
        "rust",
        "php",
        "css",
        "html",
        "git",
        "linux",
        "bash",
        "qa",
        "qc",
        "ui/ux",
        "erp",
        "sap",
        "mlops",
        "istqb",
        "pmp",
        "ccna",
        "ccnp",
        "cissp",
        "oscp",
        "ceh",
        "waf",
        "api",
        "nosql",
        "oracle",
        "nginx",
        "linux",
        "jira",
    }
)

# Luật suy luận vai trò đích (`SPEC_*`) từ tiêu đề tin tuyển dụng thật.
# Duyệt tuần tự từ vai trò chuyên biệt xuống vai trò tổng quát để tránh
# tiêu đề kiểu "AI Backend Engineer" bị gắn nhầm thành `SPEC_BACKEND`.
# Ví dụ: `"Senior SOC Analyst"` -> `"SPEC_SECURITY"`;
# `"Junior Node.js Developer"` -> `"SPEC_BACKEND"`.
ROLE_RULES: tuple[tuple[str, str], ...] = (
    (
        "SPEC_SECURITY",
        r"\b(security|soc\b|cyber|pentest|an toàn thông tin|"
        r"an ninh mạng|infosec|appsec)\b",
    ),
    (
        "SPEC_AI_ML",
        r"\b(ai\b|ml\b|machine learning|deep learning|llm|nlp|"
        r"computer vision|genai|trí tuệ nhân tạo)\b",
    ),
    (
        "SPEC_DATA",
        r"\b(data engineer|data analyst|data scientist|data architect|"
        r"bi\b|business intelligence|analytics|dữ liệu|dba|database)\b",
    ),
    (
        "SPEC_DEVOPS_CLOUD",
        r"\b(devops|sre\b|cloud|kubernetes|infrastructure|hạ tầng|"
        r"system admin|sysadmin|platform engineer|devsecops)\b",
    ),
    (
        "SPEC_NETWORK",
        r"\b(network|mạng|firewall|ccna|ccnp|datacenter|viễn thông)\b",
    ),
    (
        "SPEC_QA_TEST",
        r"\b(qa\b|qc\b|tester|testing|kiểm thử|quality control|"
        r"quality assurance|automation test)\b",
    ),
    (
        "SPEC_UI_UX_DESIGN",
        r"\b(ui/ux|ui-ux|ux\b|ui\b|product design|thiết kế giao diện)\b",
    ),
    (
        "SPEC_PRODUCT_BA_PM",
        r"\b(product manager|product owner|business analyst|\bba\b|\bpm\b|"
        r"project manager|pmo|scrum master|phân tích nghiệp vụ|"
        r"quản lý dự án)\b",
    ),
    (
        "SPEC_MOBILE",
        r"\b(mobile|ios\b|android|flutter|react native|swift|kotlin)\b",
    ),
    (
        "SPEC_EMBEDDED_IOT",
        r"\b(embedded|firmware|iot\b|nhúng|hardware|fpga|pcb|plc|robot)\b",
    ),
    (
        "SPEC_GAME",
        r"\b(game|unity|unreal|cocos|2d game|3d game)\b",
    ),
    (
        "SPEC_SOLUTION_ARCH",
        r"\b(solution architect|software architect|enterprise architect|"
        r"kiến trúc sư)\b",
    ),
    (
        "SPEC_FRONTEND",
        r"\b(frontend|front-end|front end|react|angular|vue|next\.?js)\b",
    ),
    ("SPEC_FULLSTACK", r"\b(fullstack|full-stack|full stack)\b"),
    (
        "SPEC_BACKEND",
        r"\b(backend|back-end|back end|java|python|\.net|node\.?js|"
        r"golang|php|ruby|c#|nestjs|spring|api)\b",
    ),
    (
        "SPEC_IT_SUPPORT",
        r"\b(it support|helpdesk|service desk|application support|"
        r"hỗ trợ kỹ thuật|vận hành ứng dụng|kỹ thuật viên it)\b",
    ),
)

# Các công nghệ/từ khóa đang CÓ trong kho 599 — cấm xuất hiện trong dòng JD
# của câu bẫy để bảo đảm câu bẫy không bị "nhiễm" kỹ năng hợp lệ.
CATALOG_CONTAMINATION_TERMS: tuple[str, ...] = (
    "python",
    "java",
    "javascript",
    "typescript",
    "golang",
    "rust",
    "c++",
    "c#",
    ".net",
    "php",
    "ruby",
    "swift",
    "kotlin",
    "flutter",
    "dart",
    "react",
    "angular",
    "vue",
    "next.js",
    "nextjs",
    "nestjs",
    "node.js",
    "nodejs",
    "django",
    "fastapi",
    "spring",
    "express",
    "laravel",
    "postgres",
    "postgresql",
    "mysql",
    "mongodb",
    "redis",
    "kafka",
    "elasticsearch",
    "qdrant",
    "oracle",
    "sql server",
    "snowflake",
    "bigquery",
    "docker",
    "kubernetes",
    "k8s",
    "terraform",
    "ansible",
    "jenkins",
    "github",
    "gitlab",
    "aws",
    "azure",
    "gcp",
    "google cloud",
    "linux",
    "nginx",
    "prometheus",
    "grafana",
    "datadog",
    "figma",
    "jira",
    "playwright",
    "cypress",
    "selenium",
    "jest",
    "postman",
    "pytorch",
    "tensorflow",
    "langchain",
    "langgraph",
    "spark",
    "airflow",
    "dbt",
    "power bi",
    "hadoop",
    "unity",
    "rag",
    "llm",
    "cisco",
    "ccna",
    "ccnp",
    "oscp",
    "ceh",
    "owasp",
    "ielts",
    "toeic",
    "vstep",
    "jlpt",
    "pmp",
    "istqb",
    "abap",
    "cobol",
    "sql",
    "html",
    "css",
    "git",
    "ci/cd",
    "agile",
    "scrum",
    "rest api",
    "graphql",
    "grpc",
    "microservices",
    "machine learning",
    "deep learning",
    "nlp",
    "photoshop",
    "blender",
    "excel",
    "sap",
    "erp",
    "wordpress",
    "salesforce",
    "odoo",
    "chatgpt",
    "claude",
    "gemini",
    "tiếng anh",
    "english",
    "giao tiếp",
    "làm việc nhóm",
    "thuyết trình",
    "microsoft word",
    "ms office",
    "office",
    "ms sql",
    "powerpoint",
    "cloud",
    "security",
    "cybersecurity",
    "network",
    "networking",
    "api",
    "redis",
    "rabbitmq",
    "itil",
    "cissp",
    "cism",
    "cisa",
    "comptia",
    "aws",
    "pmp",
    "pytest",
    "junit",
    "testng",
    "appium",
    "espresso",
    "xcuitest",
    "vitest",
    "mocha",
    "swagger",
    "openapi",
    "helm",
    "kibana",
    "logstash",
)

# Danh sách công nghệ IT thật cần tìm dòng nguyên văn trong DB (chỉ giữ những
# mục đạt 0 hit trên toàn kho 599): (label, feature_key, absent_terms).
ABSENT_IT_SPECS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("Splunk SIEM", "skills.tools", ("splunk",)),
    ("OutSystems Low-Code", "skills.frameworks", ("outsystems",)),
    ("ServiceNow ITSM", "skills.tools", ("servicenow",)),
    ("F5 BIG-IP WAF", "skills.tools", ("f5 big-ip",)),
    ("Keycloak IAM", "skills.tools", ("keycloak",)),
    ("Unreal Engine", "skills.frameworks", ("unreal engine",)),
    ("FortiGate Firewall", "skills.tools", ("fortigate",)),
    ("MATLAB / Simulink", "skills.tools", ("matlab", "simulink")),
    ("Cocos2d-x Game Engine", "skills.frameworks", ("cocos2d-x",)),
    ("Spine 2D Animation", "skills.tools", ("spine",)),
    ("IBM QRadar", "skills.tools", ("qradar",)),
    ("Robot Framework", "skills.frameworks", ("robot framework",)),
    ("Adobe XD", "skills.tools", ("adobe xd",)),
    ("ClickHouse OLAP", "skills.databases", ("clickhouse",)),
    ("Weaviate Vector DB", "skills.databases", ("weaviate",)),
    ("Delta Lake", "skills.domain_knowledge", ("delta lake",)),
    ("TensorRT Optimization", "skills.tools", ("tensorrt",)),
    ("Celery Task Queue", "skills.frameworks", ("celery",)),
    ("Apache Solr", "skills.databases", ("solr",)),
    ("Okta Identity", "skills.tools", ("okta",)),
    ("Apache Druid", "skills.databases", ("druid",)),
    ("Trino Query Engine", "skills.tools", ("trino",)),
    ("CrowdStrike EDR", "skills.tools", ("crowdstrike",)),
    ("MikroTik RouterOS", "skills.tools", ("mikrotik",)),
    ("Dagster Orchestrator", "skills.tools", ("dagster",)),
    ("CATIA CAD/CAM", "skills.tools", ("catia",)),
    ("AutoCAD Engineering", "skills.tools", ("autocad",)),
    ("SolidWorks 3D CAD", "skills.tools", ("solidworks",)),
    ("Autodesk Revit", "skills.tools", ("revit",)),
    ("SketchUp 3D", "skills.tools", ("sketchup",)),
    ("Lumion Render", "skills.tools", ("lumion",)),
    ("Mastercam CAM", "skills.tools", ("mastercam",)),
    ("ZBrush Sculpting", "skills.tools", ("zbrush",)),
    ("Substance Painter", "skills.tools", ("substance painter",)),
    ("Adobe After Effects", "skills.tools", ("after effects",)),
    ("Adobe InDesign", "skills.tools", ("indesign",)),
    ("Adobe Premiere Pro", "skills.tools", ("premiere pro",)),
    ("Microsoft Entra ID", "skills.tools", ("entra id",)),
    ("Microsoft SharePoint", "skills.tools", ("sharepoint",)),
    ("Microsoft Power Apps", "skills.tools", ("power apps",)),
    ("Robotic Process Automation (RPA)", "skills.domain_knowledge", ("rpa",)),
    ("PLC Industrial Control", "skills.domain_knowledge", ("plc",)),
    ("RADIUS Authentication", "skills.domain_knowledge", ("radius",)),
    ("pfSense Firewall", "skills.tools", ("pfsense",)),
    ("Drupal CMS", "skills.frameworks", ("drupal",)),
    ("Pulumi IaC", "skills.tools", ("pulumi",)),
    ("HubSpot CRM", "skills.tools", ("hubspot",)),
    ("Google Ads", "skills.tools", ("google ads",)),
    ("CapCut Video Editing", "skills.tools", ("capcut",)),
    ("Juniper Networking", "skills.tools", ("juniper",)),
    ("SEO Optimization", "skills.domain_knowledge", ("seo",)),
    ("Adobe Illustrator", "skills.tools", ("illustrator",)),
    ("Canva Design", "skills.tools", ("canva",)),
    ("Webflow", "skills.tools", ("webflow",)),
    ("Shopify", "skills.tools", ("shopify",)),
    ("Magento", "skills.frameworks", ("magento",)),
    ("Autodesk 3ds Max", "skills.tools", ("3ds max", "3dmax")),
    ("Autodesk Maya", "skills.tools", ("maya",)),
    ("Cinema 4D", "skills.tools", ("cinema 4d", "c4d")),
    ("V-Ray Render", "skills.tools", ("v-ray", "vray")),
    ("Enscape Render", "skills.tools", ("enscape",)),
    ("KeyShot Render", "skills.tools", ("keyshot",)),
    ("CLO 3D Fashion CAD", "skills.tools", ("clo 3d", "clo3d")),
    ("CorelDRAW", "skills.tools", ("coreldraw",)),
    ("DaVinci Resolve", "skills.tools", ("davinci resolve",)),
    ("MISA Accounting Software", "skills.tools", ("misa",)),
    ("Microsoft Dynamics 365", "skills.tools", ("dynamics 365",)),
    ("Microsoft Power Automate", "skills.tools", ("power automate",)),
    ("Microsoft Intune", "skills.tools", ("intune",)),
    ("MS Project", "skills.tools", ("ms project",)),
    ("Microsoft Visio", "skills.tools", ("visio",)),
    ("Katalon Studio", "skills.tools", ("katalon",)),
    ("Tableau BI", "skills.tools", ("tableau",)),
    ("Prefect Orchestrator", "skills.tools", ("prefect",)),
    ("SCADA Control Systems", "skills.domain_knowledge", ("scada",)),
    ("Palo Alto Firewall", "skills.tools", ("palo alto",)),
    ("SentinelOne EDR", "skills.tools", ("sentinelone",)),
    ("Trellix IPS", "skills.tools", ("trellix",)),
    ("Aruba Networking", "skills.tools", ("aruba",)),
    ("UniFi Networking", "skills.tools", ("unifi",)),
    ("Live2D Rigging", "skills.tools", ("live2d",)),
    ("Meta Ads", "skills.tools", ("meta ads", "facebook ads")),
    ("TikTok Ads", "skills.tools", ("tiktok ads",)),
    ("Ahrefs SEO", "skills.tools", ("ahrefs",)),
    ("Semrush SEO", "skills.tools", ("semrush",)),
    ("Zendesk Support", "skills.tools", ("zendesk",)),
    ("Freshdesk Support", "skills.tools", ("freshdesk",)),
    ("ROS 2 Robotics", "skills.frameworks", ("ros2", "ros 2")),
    ("IBM DB2", "skills.databases", ("db2",)),
    ("SAP UI5", "skills.frameworks", ("ui5",)),
    ("Sketch UI Design", "skills.tools", ("sketch",)),
    ("Houdini VFX", "skills.tools", ("houdini",)),
)

# Bộ bảo vệ chặt chặn mọi thuật ngữ IT/ngoại ngữ/kỹ năng mềm trong câu bẫy
# ngoài ngành IT (`negative_out_of_domain`).
STRICT_IT_GUARD_RE = re.compile(
    r"(công nghệ thông tin|cntt|phần mềm|lập trình|developer|engineer|"
    r"software|backend|frontend|fullstack|python|java|javascript|typescript|"
    r"sql|docker|kubernetes|aws|azure|gcp|linux|git|api|web|app|mobile|"
    r"\bai\b|\bml\b|llm|data|dữ liệu|cloud|devops|security|bảo mật|"
    r"an toàn thông tin|network|mạng|system|hệ thống|\bqa\b|\bqc\b|tester|"
    r"kiểm thử|agile|scrum|jira|figma|ui/ux|\bux\b|erp|sap|crm|\bit\b|"
    r"máy tính|tin học|viễn thông|tiếng anh|english|ielts|toeic|giao tiếp|"
    r"làm việc nhóm|thuyết trình|excel|word|powerpoint|office|quản lý dự án|"
    r"chuyển đổi số|dashboard|\bbi\b|fintech|saas|digital|số hóa|"
    r"tự động hóa|automation|product|kỹ thuật số|code|coding|server|"
    r"database|cơ sở dữ liệu|mã nguồn|microservices|multi-tenant|"
    r"stakeholders|roadmap|pmo|tốt nghiệp)",
    re.IGNORECASE,
)

# Mẫu nhận diện các năng lực/nghiệp vụ ngoài kho học liệu IT từ tin thật.
# Mỗi phần tử là cặp `(nhãn hiển thị, regex khớp dòng JD tiếng Việt/Anh)`.
# Ví dụ: `"Am hiểu khai báo thuế GTGT"` -> `"Nghiệp vụ kế toán & thuế"`.
OOD_LINE_RULES: tuple[tuple[str, str], ...] = (
    ("Đọc bản vẽ điện & cơ khí", r"(bản vẽ điện|bản vẽ cơ khí|sơ đồ điện)"),
    ("Thiết kế & thi công cơ điện M&E", r"(\bm&e\b|cơ điện|điện công nghiệp)"),
    ("Kỹ thuật cơ khí, khí nén & thủy lực", r"(cơ khí|khí nén|thủy lực)"),
    ("Giám sát thi công & an toàn điện", r"(giám sát thi công|an toàn điện)"),
    ("Nghiệp vụ kế toán & thuế", r"(kế toán|kiểm toán|\bthuế\b|hóa đơn)"),
    ("Quản lý công nợ & thanh toán", r"(công nợ|đối chiếu thanh toán)"),
    ("Quy trình Logistics & kho vận", r"(logistics|kho vận|\bwms\b|tồn kho)"),
    ("Nghiệp vụ xuất nhập khẩu & hải quan", r"(xuất nhập khẩu|hải quan)"),
    ("Kỹ năng bán hàng & phát triển thị trường", r"(bán hàng|telesale|chốt sale)"),
    ("Chăm sóc khách hàng sau bán hàng", r"(chăm sóc khách hàng)"),
    ("Nghiệp vụ ngân hàng & chứng khoán", r"(ngân hàng|chứng khoán|iso 20022)"),
    (
        "Quản trị nhân sự & tiền lương",
        r"(lương thưởng|\bbhxh\b|quản lý nhân sự|tuyển dụng nhân sự|c&b)",
    ),
    ("Chụp ảnh & food styling", r"(food styling|chụp ảnh sản phẩm)"),
    ("Thiết kế nội thất & cảnh quan", r"(nội thất|cảnh quan|trắc địa)"),
    ("Giảng dạy & biên soạn giáo án", r"(giảng dạy|giáo án|sư phạm)"),
    ("Kiểm soát chất lượng tại nhà máy", r"(nhà máy|dây chuyền sản xuất)"),
    ("Kỹ năng đàm phán hợp đồng thương mại", r"(hợp đồng thương mại|bất động sản)"),
)

# Loại bỏ các dòng mô tả chung chung (giới thiệu công ty, giờ làm, tính cách).
OOD_NOISE_RE = re.compile(
    r"(công ty cổ phần|thành lập năm|hoạt động trên thị trường|"
    r"giờ hành chính|full[\s-]?time|part[\s-]?time|làm việc trực tiếp|"
    r"trung thực|nhiệt tình|chịu khó|năng động|yêu cầu khác|ưu tiên ứng viên|"
    r"chỉ liên hệ với các ứng viên|đáp ứng yêu cầu tuyển dụng|"
    r"không yêu cầu kinh nghiệm|công nghệ|exposure in|"
    r"mô tả công việc|quyền lợi|báo cáo cho|địa điểm làm việc|"
    r"phối hợp với các phòng ban)",
    re.IGNORECASE,
)

# Ký tự tiếng Việt có dấu để chọn dòng mô tả tiếng Việt thật cho nhóm đồng nghĩa.
VI_DIACRITIC_RE = re.compile(
    r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩ"
    r"òóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]",
    re.IGNORECASE,
)

# Tiêu đề mục rỗng trong `requirements` cần bỏ qua khi tách dòng.
REQ_HEADER_RE = re.compile(
    r"^(yêu cầu|qualifications|requirements|must[- ]have|nice[- ]to[- ]have|"
    r"your skills|quyền lợi|mô tả|job description|education|experience|"
    r"preferred|bonus|plus|benefits|what we(?:'re| are) looking for)\b",
    re.IGNORECASE,
)

# Các ký tự ẩn zero-width & BOM hay gặp khi cào HTML tin tuyển dụng.
ZERO_WIDTH_RE = re.compile(r"[\u200b\u200c\u200d\ufeff]")


def _clean_text(text: str) -> str:
    """Loại ký tự ẩn zero-width và gộp khoảng trắng thừa."""
    without_zw = ZERO_WIDTH_RE.sub("", text or "")
    return " ".join(without_zw.split()).strip()


def split_requirement_lines(requirements_text: str) -> list[str]:
    """Tách văn bản `requirements` thật thành danh sách dòng yêu cầu sạch.

    Chỉ giữ các dòng đủ ngữ cảnh kỹ thuật (25..280 ký tự), không trùng lặp
    (so sánh chữ thường) và không phải tiêu đề mục rỗng hay mảnh câu bị cụt.
    """
    # Danh sách kết quả giữ nguyên thứ tự xuất hiện trong tin tuyển dụng gốc.
    lines: list[str] = []
    # Tập khóa chữ thường dùng để loại dòng lặp lại trong cùng một tin.
    seen_low: set[str] = set()
    # Tách theo mọi kiểu xuống dòng Windows/Unix (`\r\n` hoặc `\n`).
    for raw in re.split(r"[\r\n]+", requirements_text or ""):
        # Gỡ ký tự ẩn zero-width và ký hiệu bullet/số thứ tự ở đầu dòng JD.
        stripped = re.sub(
            r"^[\s•\-\*\+▪➢➤►●–—·\d.)]+",
            "",
            ZERO_WIDTH_RE.sub("", raw),
        )
        cleaned = _clean_text(stripped)
        # Bỏ dòng quá ngắn (< 25 ký tự, thiếu ngữ cảnh) hoặc quá dài (> 280).
        if not 25 <= len(cleaned) <= 280:
            continue
        # Bỏ tiêu đề mục ngắn kiểu "Yêu cầu ứng viên:" hoặc "Qualifications".
        if REQ_HEADER_RE.match(cleaned) and len(cleaned) < 55:
            continue
        # Bỏ dòng cụt đầu câu kiểu `"thức), có khả năng..."` do cắt dòng HTML;
        # giữ ngoại lệ cho vài cụm tiếng Anh hợp lệ hay mở đầu chữ thường.
        if cleaned[0].islower() and not cleaned.startswith(
            ("years of experience", "hands-on", "experience", "knowledge")
        ):
            continue
        key = cleaned.lower()
        # Chỉ thêm khi chưa gặp dòng tương đương (không phân biệt hoa/thường).
        if key not in seen_low:
            seen_low.add(key)
            lines.append(cleaned)
    return lines


def infer_target_role(job_title: str) -> str:
    """Suy luận mã vai trò đích `SPEC_*` hợp lệ KB từ tiêu đề tin thật.

    Duyệt `ROLE_RULES` theo thứ tự từ chuyên biệt (Security, AI/ML, Data...)
    xuống tổng quát (Frontend, Backend) và dùng `SPEC_SOFTWARE_ENG` làm mặc
    định khi tiêu đề không khớp mẫu chuyên biệt nào.
    """
    lowered = (job_title or "").lower()
    for role_code, pattern in ROLE_RULES:
        if re.search(pattern, lowered):
            return role_code
    # Fallback chung hợp lệ KB khi tiêu đề tin quá rộng (vd: "Kỹ sư IT").
    return "SPEC_SOFTWARE_ENG"


def _build_catalog_blob(catalog: Sequence[Mapping[str, Any]]) -> str:
    """Ghép toàn bộ văn bản 599 bản ghi kho học liệu để rà từ khóa bẫy.

    Cố ý ghép cả 6 trường (`id`, `title`, `url`, `relevance_note`,
    `content_summary`, `canonical_codes`) để phép kiểm tra 0-hit nghiêm ngặt:
    chỉ cần từ khóa xuất hiện ở bất kỳ trường nào đều bị loại khỏi nhóm bẫy.
    """
    return "\n".join(
        " ".join(
            [
                str(r.get("id") or ""),
                str(r.get("title") or ""),
                str(r.get("url") or ""),
                str(r.get("relevance_note") or ""),
                str(r.get("content_summary") or ""),
                " ".join(r.get("canonical_codes") or []),
            ]
        )
        for r in catalog
    )


def _load_kb_mappings(
    # Thư mục `backend/src/job-matching/data/kb/groups/` chứa 10 tệp JSON KB.
    kb_groups_dir: Path,
) -> tuple[set[str], dict[str, str], dict[str, dict[str, Any]], set[str]]:
    """Đọc 10 tệp nhóm KB -> `(feature_keys, alias_to_code, code_info, roles)`.

    - `feature_keys`: tập khóa đặc trưng hợp lệ (vd: `skills.tools`).
    - `alias_to_code`: bảng tra nhãn Việt/Anh/alias chữ thường -> mã viết hoa.
    - `code_info`: metadata gốc của từng mã để điền `feature_key`.
    - `spec_roles`: tập mã vai trò bắt đầu bằng `SPEC_` hợp lệ cho API.
    """
    feature_keys: set[str] = set()
    alias_to_code: dict[str, str] = {}
    code_info: dict[str, dict[str, Any]] = {}
    spec_roles: set[str] = set()

    # Duyệt theo thứ tự tên tệp (`01-*` -> `10-*`) để ánh xạ ổn định tất định.
    for group_file in sorted(kb_groups_dir.glob("*.json")):
        group_data = json.loads(group_file.read_text(encoding="utf-8"))
        for feature in group_data.get("features") or []:
            fkey = str(feature.get("key") or "").strip()
            if fkey:
                feature_keys.add(fkey)
            # Quét cả `taxonomy` và `allowed_values` vì KB lưu hai nhóm ở hai
            # trường khác nhau (vd: kỹ năng nằm ở `taxonomy`, vai trò ở cả hai).
            for field_name in ("taxonomy", "allowed_values"):
                for entry in feature.get(field_name) or []:
                    if not isinstance(entry, dict):
                        continue
                    cid = str(entry.get("canonical_id") or "").strip()
                    if not cid:
                        continue
                    # Chuẩn hóa chữ hoa để khớp với `canonical_codes` trong kho.
                    cid_upper = cid.upper()
                    label_vi = str(entry.get("label_vi") or "").strip()
                    label_en = str(entry.get("label_en") or "").strip()
                    aliases = [
                        str(a).strip()
                        for a in (entry.get("aliases") or [])
                        if str(a).strip()
                    ]
                    code_info[cid_upper] = {
                        "canonical_id": cid,
                        "feature_key": fkey,
                        "label_vi": label_vi,
                        "label_en": label_en,
                        "aliases": aliases,
                    }
                    if cid.startswith("SPEC_"):
                        spec_roles.add(cid)
                    # Mọi tên tiếng Việt, tiếng Anh và alias đều đưa về lowercase
                    # để khớp không phân biệt hoa/thường với `required_skills`.
                    for name in [label_vi, label_en, *aliases]:
                        low = name.strip().lower()
                        if low:
                            alias_to_code[low] = cid_upper
    return feature_keys, alias_to_code, code_info, spec_roles


def _fetch_jobs_from_db(
    # Đích kết nối PostgreSQL: `"local"` (máy dev) hoặc `"supabase"` (Cloud).
    db_target: str,
) -> list[dict[str, Any]]:
    """Truy vấn chỉ đọc toàn bộ `public.job_opportunities` qua `pg` có sẵn.

    Chọn gọi `node -e` tận dụng `backend/node_modules/pg` đã cài sẵn của
    NestJS thay vì bắt cài thêm thư viện Python (`psycopg2`), giúp script chạy
    nhanh bằng thuần thư viện chuẩn Python trên máy dev.
    """
    js_script = r"""
const fs = require('fs');
const path = require('path');
const { Pool } = require('./node_modules/pg');
const envText = fs.readFileSync(path.join(process.cwd(), '.env'), 'utf8');
const env = {};
for (const line of envText.split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
  if (!m) continue;
  let val = m[2].trim();
  const isQuoted =
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"));
  if (isQuoted) {
    val = val.slice(1, -1);
  }
  env[m[1]] = val;
}
const target = process.argv[1] || 'local';
const cfg = target === 'supabase'
  ? {
      host: env.SUPABASE_DB_HOST,
      port: Number(env.SUPABASE_DB_PORT || '5432'),
      user: env.SUPABASE_DB_USER,
      password: env.SUPABASE_DB_PASSWORD || '',
      database: env.SUPABASE_DB_NAME || 'postgres',
      ssl: { rejectUnauthorized: false },
    }
  : {
      host: env.LOCAL_DB_HOST || '127.0.0.1',
      port: Number(env.LOCAL_DB_PORT || '5432'),
      user: env.LOCAL_DB_USER || 'postgres',
      password: env.LOCAL_DB_PASSWORD || '',
      database: env.LOCAL_DB_NAME || 'hireus',
    };
(async () => {
  const pool = new Pool({ ...cfg, connectionTimeoutMillis: 10000 });
  try {
    const res = await pool.query(`
      SELECT jo.id, jo.title, jo.url, js.source, jo.required_skills,
             jo.requirements, jo.raw_content, jo.education_requirement,
             jo.min_experience_months
      FROM public.job_opportunities jo
      JOIN public.job_sources js ON js.id = jo.source_id
      ORDER BY jo.id
    `);
    process.stdout.write(JSON.stringify(res.rows));
  } finally {
    await pool.end();
  }
})();
"""
    # Chạy script Node chỉ đọc DB rồi nhận kết quả JSON từ `stdout`.
    proc = subprocess.run(
        ["node", "-e", js_script, db_target],  # Lệnh gọi Node + đích DB.
        cwd=str(BACKEND_ROOT),  # Chạy tại `backend/` để nạp `.env` và `pg`.
        capture_output=True,  # Gom `stdout`/`stderr` tránh tràn màn hình.
        text=True,  # Giải mã output thành chuỗi UTF-8 thay vì bytes thô.
        check=False,  # Tự xử lý mã thoát khác 0 để cắt gọn thông báo lỗi.
    )
    # Khi tiến trình Node lỗi, cắt gọn `stderr` tối đa 300 ký tự để dễ đọc
    # mà tránh in quá nhiều log cấu hình không cần thiết.
    if proc.returncode != 0:
        raise RuntimeError(
            f"Không truy vấn được DB ({db_target}): "
            f"{proc.stderr.strip()[:300]}"
        )
    return json.loads(proc.stdout)


def _score_doc_for_real_quote(
    # Bản ghi tài liệu học tập trong kho `verified_resources.json`.
    doc: Mapping[str, Any],
    # Dòng yêu cầu nguyên văn rút từ tin tuyển dụng thật.
    jd_quote: str,
    # Tên kỹ năng đang cần tìm tài liệu học tập (vd: `"PostgreSQL"`).
    skill_label: str,
    # Mã vai trò đích của tin tuyển dụng (vd: `"SPEC_BACKEND"`).
    target_role: str,
) -> tuple[int, int, int, str]:
    """Chấm điểm thuần metadata/từ khóa cho tài liệu thuộc cùng mã KB.

    Trả về tuple `(overlap, role_match, preferred_type, doc_id)` sắp theo thứ
    tự ưu tiên giảm dần; hoàn toàn không gọi mô hình RAG cũ để tránh thiên lệch
    vòng tròn (chỉ đo xem bản mới có giống bản cũ hay không).
    """
    # Chuẩn hóa tập vai trò đích của tài liệu về chữ hoa để so khớp ổn định.
    doc_roles = {
        str(r).strip().upper() for r in (doc.get("target_roles") or [])
    }
    # Đạt `1` khi vai trò của tin tuyển dụng nằm trong `target_roles` tài liệu.
    role_match = 1 if target_role.upper() in doc_roles else 0

    # Tách từ khóa độ dài >= 3 trong `jd_quote` và loại bỏ từ dừng Anh/Việt
    # phổ biến để tránh đếm nhiễu các từ kiểu "experience", "kinh", "nghiệm".
    quote_tokens = {
        t
        for t in re.findall(r"[a-z0-9+.#-]{3,}", jd_quote.lower())
        if t
        not in {
            "and",
            "the",
            "for",
            "with",
            "have",
            "from",
            "that",
            "this",
            "years",
            "experience",
            "skills",
            "strong",
            "good",
            "working",
            "knowledge",
            "understanding",
            "ability",
            "kinh",
            "nghiệm",
            "hiểu",
            "biết",
            "thành",
            "thạo",
            "làm",
            "việc",
            "năng",
            "các",
            "cho",
            "trong",
            "của",
            "với",
            "như",
            "hoặc",
            "trên",
        }
    }
    # Gom tiêu đề, tóm tắt và từ khóa của tài liệu làm văn bản so khớp.
    doc_blob = " ".join(
        [
            str(doc.get("title") or ""),
            str(doc.get("content_summary") or ""),
            " ".join(str(k) for k in (doc.get("keywords") or [])),
        ]
    ).lower()
    # Số token kỹ thuật trong `jd_quote` xuất hiện lại trong metadata tài liệu.
    overlap = sum(1 for tok in quote_tokens if tok in doc_blob)
    # Thưởng +2 nếu tên kỹ năng xuất hiện trực tiếp trong tiêu đề tài liệu
    # (ưu tiên bài chuyên sâu đúng kỹ năng thay vì bài tổng quan lướt qua).
    if skill_label.lower() in str(doc.get("title") or "").lower():
        overlap += 2

    # Ưu tiên tài liệu tra cứu/thực hành/sách/chứng chỉ chính thống khi hòa.
    preferred_type = 1 if doc.get("resource_type") in {
        "docs",
        "guide",
        "practice",
        "book",
        "certification",
    } else 0
    # Phần tử cuối là `doc_id` giúp phá hòa tất định khi 3 điểm đầu bằng nhau.
    return (overlap, role_match, preferred_type, str(doc.get("id") or ""))


def _build_real_relevance_map(
    # Danh sách tài liệu trong kho 599 có gắn cùng `canonical_code`.
    docs_for_code: Sequence[Mapping[str, Any]],
    # Dòng yêu cầu nguyên văn từ JD thật dùng để so trùng từ khóa.
    jd_quote: str,
    # Nhãn kỹ năng đang kiểm tra (ưu tiên cộng điểm nếu khớp tiêu đề).
    skill_label: str,
    # Vai trò đích (`SPEC_*`) suy ra từ tiêu đề tin tuyển dụng.
    target_role: str,
    # Nhóm câu hỏi để quyết định luật gán bậc `2` riêng cho phân biệt Role.
    category: str,
    # Trần số đáp án giữ lại trong `relevance` (mặc định 6, tránh loãng).
    max_total: int = 6,
) -> dict[str, int]:
    """Gắn nhãn `doc_id -> 1 | 2` thuần metadata/keyword (không dùng RAG cũ).

    Quy tắc: tài liệu hạng 1 luôn nhận bậc `2` để bảo đảm mỗi câu dương tính
    đều có ít nhất một đáp án rất sát; tối đa 2 tài liệu nhận bậc `2`.
    """
    # Xếp hạng toàn bộ tài liệu cùng mã KB giảm dần theo điểm metadata.
    ranked = sorted(
        docs_for_code,
        key=lambda d: _score_doc_for_real_quote(
            doc=d,  # Tài liệu ứng viên đang chấm điểm.
            jd_quote=jd_quote,  # Trích dẫn JD thật để đo độ trùng token.
            skill_label=skill_label,  # Kỹ năng cần ưu tiên trong tiêu đề.
            target_role=target_role,  # Vai trò đích của tin tuyển dụng.
        ),
        reverse=True,
    )
    if not ranked:
        return {}

    # Bản đồ đáp án `doc_id -> 1 | 2` trả về cho trường `queries[].relevance`.
    relevance: dict[str, int] = {}
    # Đếm số tài liệu đã gắn bậc `2` để giữ tối đa 2 đáp án rất sát mỗi câu.
    grade2_count = 0
    for idx, doc in enumerate(ranked[:max_total]):
        doc_id = str(doc["id"])
        overlap, role_match, _, _ = _score_doc_for_real_quote(
            doc=doc,  # Tài liệu đang xét bậc `2` hay bậc `1`.
            jd_quote=jd_quote,  # Dòng JD thật để kiểm tra ngưỡng `overlap >= 2`.
            skill_label=skill_label,  # Nhãn kỹ năng của câu hỏi.
            target_role=target_role,  # Vai trò đích để kiểm tra `role_match`.
        )
        # Tài liệu đứng đầu bảng xếp hạng metadata luôn được gắn bậc `2`.
        if idx == 0:
            relevance[doc_id] = 2
            grade2_count += 1
        elif category == "role_disambiguation":
            # Với nhóm phân biệt Role: ưu tiên tài liệu khớp đúng vai trò đích
            # lên bậc `2`; tài liệu lệch Role hạ xuống bậc `1`.
            if role_match == 1 and grade2_count < 2:
                relevance[doc_id] = 2
                grade2_count += 1
            else:
                relevance[doc_id] = 1
        # Các nhóm còn lại: chỉ gắn thêm bậc `2` khi vừa khớp sâu từ khóa
        # (`overlap >= 2`) vừa đúng vai trò đích (`role_match == 1`).
        elif grade2_count < 2 and overlap >= 2 and role_match == 1:
            relevance[doc_id] = 2
            grade2_count += 1
        else:
            relevance[doc_id] = 1
    return relevance


def _build_contamination_regex() -> re.Pattern[str]:
    """Biên dịch regex chặn mọi từ khóa kỹ năng có trong kho 599.

    Dùng lookaround `(?<![a-z0-9])...(?![a-z0-9])` thay cho `\b` vì ký tự
    đặc biệt cuối từ trong `c#`, `c++`, `.net` không được `\b` xử lý đúng.
    """
    escaped = "|".join(re.escape(t) for t in CATALOG_CONTAMINATION_TERMS)
    return re.compile(rf"(?<![a-z0-9])(?:{escaped})(?![a-z0-9])", re.IGNORECASE)


def extract_real_candidates(
    # Toàn bộ danh sách tin tuyển dụng thật đọc từ `public.job_opportunities`.
    jobs: Sequence[Mapping[str, Any]],
    # Kho 599 tài liệu học tập chuẩn (`data/verified_resources.json`).
    catalog: Sequence[Mapping[str, Any]],
    # Bảng tra nhãn/alias chữ thường trong KB -> mã `canonical_code` viết hoa.
    alias_to_code: Mapping[str, str],
    # Metadata từng mã KB (nhãn, `feature_key`) để dựng payload chuẩn.
    code_info: Mapping[str, Mapping[str, Any]],
    # Tập khóa `feature_key` hợp lệ trong KB để loại khóa lạ.
    kb_feature_keys: set[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Rút 3 tập ứng viên nguyên văn: dương tính, IT vắng mặt, và ngoài IT."""
    # Tập mã KB thực sự đang có tài liệu trong kho 599 (dùng lọc câu dương).
    cat_codes = {
        str(c).strip().upper()
        for r in catalog
        for c in (r.get("canonical_codes") or [])
        if str(c).strip()
    }
    # Văn bản gộp cả kho 599 để xác minh `absent_terms` đạt tuyệt đối 0 hit.
    cat_blob = _build_catalog_blob(catalog)
    # Regex chặn nhiễm chéo kỹ năng đang có trong kho khỏi các dòng bẫy.
    contam_re = _build_contamination_regex()

    # Lọc trước các công nghệ vắng mặt đạt đúng 0 hit trong kho 599.
    verified_absent_specs: list[tuple[str, str, tuple[str, ...]]] = []
    for label, fkey, terms in ABSENT_IT_SPECS:
        # Bỏ qua nếu `feature_key` không còn hợp lệ trong KB hiện hành.
        if fkey not in kb_feature_keys:
            continue
        # Dùng lookaround `(?<![a-z0-9])` tránh khớp giả chuỗi con giữa từ.
        is_zero_hit = all(
            re.search(
                rf"(?<![a-z0-9]){re.escape(t)}(?![a-z0-9])",
                cat_blob,
                re.IGNORECASE,
            )
            is None
            for t in terms
        )
        if is_zero_hit:
            verified_absent_specs.append((label, fkey, terms))

    # 3 danh sách ứng viên đầu ra và 3 tập khóa chống lặp ứng viên trùng.
    positive_cands: list[dict[str, Any]] = []
    absent_cands: list[dict[str, Any]] = []
    ood_cands: list[dict[str, Any]] = []
    seen_pos: set[tuple[str, str]] = set()
    seen_abs: set[str] = set()
    seen_ood: set[str] = set()

    for job in jobs:
        job_id = str(job.get("id") or "")
        job_title = _clean_text(str(job.get("title") or ""))
        job_url = str(job.get("url") or "").strip()
        source = str(job.get("source") or "DB").strip()
        target_role = infer_target_role(job_title)
        lines = split_requirement_lines(str(job.get("requirements") or ""))
        if not lines:
            continue

        # 1. Rút ứng viên dương tính từ `required_skills` khớp nguyên văn JD.
        for raw_skill in job.get("required_skills") or []:
            skill = _clean_text(str(raw_skill or ""))
            if not skill:
                continue
            low_skill = skill.lower()
            # Tra alias KB trước; không có mới tra bảng đồng nghĩa bổ sung.
            code = alias_to_code.get(low_skill) or EXTRA_REAL_SKILL_SYNONYMS.get(
                low_skill
            )
            if not code or code not in cat_codes:
                continue
            # Dùng lookaround thay `\b` để khớp chính xác `C#`, `C++`, `.NET`.
            skill_re = re.compile(
                rf"(?<![a-z0-9]){re.escape(skill)}(?![a-z0-9])",
                re.IGNORECASE,
            )
            matched_lines = [ln for ln in lines if skill_re.search(ln)]
            if not matched_lines:
                continue
            # Ưu tiên dòng yêu cầu kỹ thuật cụ thể (45..210 ký tự) gần độ dài
            # lý tưởng 110 ký tự để câu trích dẫn đủ ngữ cảnh mà không quá dài.
            best_line = sorted(
                matched_lines,
                key=lambda ln: (
                    0 if 45 <= len(ln) <= 210 else 1,
                    abs(len(ln) - 110),
                ),
            )[0]
            dedup_key = (low_skill, best_line.lower())
            if dedup_key in seen_pos:
                continue
            seen_pos.add(dedup_key)

            raw_fk = str((code_info.get(code) or {}).get("feature_key") or "")
            # Chỉ gán `feature_key` khi có thật trong KB, tránh lỗi hợp đồng.
            feature_key = raw_fk if raw_fk in kb_feature_keys else ""
            positive_cands.append(
                {
                    "job_id": job_id,
                    "source": source,
                    "job_title": job_title,
                    "job_url": job_url,
                    "field": "requirements",
                    "target_role": target_role,
                    "skill_label": skill,
                    "canonical_code": code,
                    "feature_key": feature_key,
                    "jd_quote": best_line,
                    "has_vi": bool(VI_DIACRITIC_RE.search(best_line)),
                    # Đánh dấu mã mềm/chung chung để giới hạn tỷ trọng ở bước
                    # chọn tập, giúp bộ đề ưu tiên kỹ năng chuyên môn cốt lõi.
                    "is_generic": (
                        code in GENERIC_SOFT_CODES or code.startswith("SOFT_")
                    ),
                    # Nhận diện từ viết tắt/công nghệ ngắn cho nhóm exact tech.
                    "is_acronym": (
                        bool(re.match(r"^[A-Z0-9+.#/\- ]{2,14}$", skill))
                        or low_skill in ACRONYM_PRIORITY_SET
                    ),
                }
            )

        # 2 & 3. Quét `requirements` trước rồi mới mở rộng sang `raw_content`
        # để tối đa số dòng bẫy thật nguyên văn sạch nhiễm chéo cho Silver.
        for field_name in ("requirements", "raw_content"):
            field_lines = (
                lines
                if field_name == "requirements"
                else split_requirement_lines(str(job.get("raw_content") or ""))
            )
            for ln in field_lines:
                # Loại ngay mọi dòng có nhắc công nghệ đang tồn tại trong kho
                # để câu bẫy không vô tình trở thành câu có đáp án hợp lệ.
                if contam_re.search(ln):
                    continue
                low_ln = ln.lower()

                # Ứng viên bẫy IT vắng mặt (0-hit trên toàn kho 599).
                if low_ln not in seen_abs:
                    for label, fkey, terms in verified_absent_specs:
                        matched_term = any(
                            re.search(
                                rf"(?<![a-z0-9]){re.escape(t)}(?![a-z0-9])",
                                ln,
                                re.IGNORECASE,
                            )
                            for t in terms
                        )
                        if matched_term:
                            seen_abs.add(low_ln)
                            absent_cands.append(
                                {
                                    "job_id": job_id,
                                    "source": source,
                                    "job_title": job_title,
                                    "job_url": job_url,
                                    "field": field_name,
                                    "target_role": target_role,
                                    "label": label,
                                    "feature_key": fkey,
                                    "jd_quote": ln,
                                    "absent_terms": list(terms),
                                }
                            )
                            break

                # Ứng viên bẫy ngoài ngành IT (sạch từ khóa IT & rác hành chính).
                if (
                    len(ln) >= 32
                    and not STRICT_IT_GUARD_RE.search(ln)
                    and not OOD_NOISE_RE.search(ln)
                    and low_ln not in seen_ood
                ):
                    for ood_label, pat in OOD_LINE_RULES:
                        if re.search(pat, ln, re.IGNORECASE):
                            seen_ood.add(low_ln)
                            ood_cands.append(
                                {
                                    "job_id": job_id,
                                    "source": source,
                                    "job_title": job_title,
                                    "job_url": job_url,
                                    "field": field_name,
                                    "target_role": "SPEC_NON_IT_OTHER",
                                    "label": ood_label,
                                    "feature_key": "",
                                    "jd_quote": ln,
                                }
                            )
                            break

    return positive_cands, absent_cands, ood_cands


def _select_golden_split(
    # Tên tập dữ liệu (`"dev"` hoặc `"holdout"`).
    split_name: str,
    # Tiền tố mã câu hỏi (`"dev-"` hoặc `"ho-"`).
    prefix: str,
    # Định mức số câu bắt buộc cho từng trong 7 nhóm phân tầng.
    counts: Mapping[str, int],
    # Tập ứng viên dương tính trích từ `required_skills` khớp nguyên văn.
    pos_cands: Sequence[Mapping[str, Any]],
    # Tập ứng viên bẫy IT vắng mặt (0-hit trên toàn kho 599).
    abs_cands: Sequence[Mapping[str, Any]],
    # Tập ứng viên bẫy nghiệp vụ ngoài ngành IT.
    ood_cands: Sequence[Mapping[str, Any]],
    # Chỉ mục `canonical_code -> list[doc]` dùng dựng bảng `relevance`.
    code_to_docs: Mapping[str, Sequence[Mapping[str, Any]]],
    # Tập `job_id` đã chiếm (cập nhật tại chỗ để cách ly tuyệt đối 2 tập).
    blocked_job_ids: set[str],
    # Tập cặp `(label, jd_quote)` chữ thường đã chọn để chống trùng lặp.
    blocked_pairs: set[tuple[str, str]],
    # Tập từ khóa `absent_terms` đã dùng giữa `holdout` và `dev`.
    blocked_absent_terms: set[str],
    # Bộ đếm số lần dùng từng mã KB nhằm dàn đều độ phủ giữa các nhóm.
    used_codes_global: Counter[str],
    # Bộ đếm số lần dùng từng nhãn ngoài IT nhằm đa dạng hóa câu bẫy.
    used_ood_labels: Counter[str],
    # Bộ sinh ngẫu nhiên tất định theo `--seed`.
    rng: random.Random,
) -> list[dict[str, Any]]:
    """Chọn đúng số lượng câu phân tầng cho 1 tập Golden từ các tin rời rạc.

    Chiến lược: luôn chọn 2 nhóm câu bẫy trước 5 nhóm dương tính vì nguồn tin
    bẫy sạch (không dính từ khóa kho 599) hiếm hơn nhiều; nếu chọn câu dương
    trước dễ chiếm mất đúng `job_id` hiếm chứa dòng bẫy sạch.
    """
    # Danh sách câu hỏi đã chốt cho tập Golden hiện tại.
    selected: list[dict[str, Any]] = []
    # Tập `job_id` đã dùng trong riêng tập này (đảm bảo 1 tin = tối đa 1 câu).
    local_job_ids: set[str] = set()
    # Bộ đếm số câu kỹ năng mềm/chung đã chọn (dev tối đa 1, holdout 0).
    generic_used = 0
    max_generic = 1 if split_name == "dev" else 0

    def _can_use_job(jid: str) -> bool:
        """Kiểm tra tin tuyển dụng chưa được dùng ở cả tập này lẫn tập trước."""
        return jid not in blocked_job_ids and jid not in local_job_ids

    def _can_use_pair(label: str, quote: str) -> bool:
        """Kiểm tra cặp `(label, jd_quote)` chưa xuất hiện trước đó."""
        return (label.strip().lower(), quote.strip().lower()) not in blocked_pairs

    def _commit(item: dict[str, Any], jid: str) -> None:
        """Ghi nhận câu hỏi đã chọn và khóa `job_id` cùng cặp câu hỏi."""
        req = item["request"]
        local_job_ids.add(jid)
        blocked_job_ids.add(jid)
        blocked_pairs.add(
            (req["label"].strip().lower(), req["jd_quote"].strip().lower())
        )
        selected.append(item)

    # 1. Chọn câu bẫy IT vắng mặt trước (ưu tiên `requirements` nguyên văn).
    abs_pool = [
        c
        for c in abs_cands
        if _can_use_job(c["job_id"])
        and all(t.lower() not in blocked_absent_terms for t in c["absent_terms"])
    ]
    rng.shuffle(abs_pool)
    abs_pool.sort(
        key=lambda c: (
            0 if c.get("field") == "requirements" else 1,
            0 if 35 <= len(c["jd_quote"]) <= 180 else 1,
        )
    )
    abs_taken = 0
    for cand in abs_pool:
        if abs_taken >= counts["negative_in_domain_absent"]:
            break
        if any(t.lower() in blocked_absent_terms for t in cand["absent_terms"]):
            continue
        if not _can_use_job(cand["job_id"]):
            continue
        if not _can_use_pair(cand["label"], cand["jd_quote"]):
            continue
        for term in cand["absent_terms"]:
            blocked_absent_terms.add(term.lower())
        _commit(
            {
                "category": "negative_in_domain_absent",
                "difficulty": "hard",
                "source": {
                    "job_id": cand["job_id"],
                    "platform": cand["source"],
                    "job_title": cand["job_title"],
                    "job_url": cand["job_url"],
                    "field": cand.get("field", "requirements"),
                },
                "request": {
                    "label": cand["label"],
                    "jd_quote": cand["jd_quote"],
                    "feature_key": cand["feature_key"],
                    "canonical_code": None,
                    "target_role": cand["target_role"],
                    "limit": 3,
                },
                "is_negative": True,
                "relevance": {},
                "absent_terms": list(cand["absent_terms"]),
                "rationale": (
                    f"Tin thật {cand['source']} yêu cầu {cand['label']} "
                    "(0-hit trên kho 599); dùng đo độ lỏng score_threshold."
                ),
            },
            cand["job_id"],
        )
        abs_taken += 1

    if abs_taken < counts["negative_in_domain_absent"]:
        raise RuntimeError(
            f"Tập {split_name} thiếu câu bẫy IT vắng mặt sạch: "
            f"{abs_taken}/{counts['negative_in_domain_absent']}"
        )

    # 2. Chọn câu bẫy ngoài ngành IT (đa dạng loại nghiệp vụ, 1 câu/tin).
    ood_pool = [c for c in ood_cands if _can_use_job(c["job_id"])]
    rng.shuffle(ood_pool)
    ood_taken = 0
    while ood_taken < counts["negative_out_of_domain"]:
        ood_pool.sort(
            key=lambda c: (
                0 if c.get("field") == "requirements" else 1,
                used_ood_labels[c["label"]],
                0 if 40 <= len(c["jd_quote"]) <= 180 else 1,
            )
        )
        picked = None
        for cand in ood_pool:
            if _can_use_job(cand["job_id"]) and _can_use_pair(
                cand["label"],
                cand["jd_quote"],
            ):
                picked = cand
                break
        if picked is None:
            raise RuntimeError(
                f"Tập {split_name} thiếu câu bẫy ngoài IT sạch: "
                f"{ood_taken}/{counts['negative_out_of_domain']}"
            )
        used_ood_labels[picked["label"]] += 1
        _commit(
            {
                "category": "negative_out_of_domain",
                "difficulty": "easy",
                "source": {
                    "job_id": picked["job_id"],
                    "platform": picked["source"],
                    "job_title": picked["job_title"],
                    "job_url": picked["job_url"],
                    "field": picked.get("field", "requirements"),
                },
                "request": {
                    "label": picked["label"],
                    "jd_quote": picked["jd_quote"],
                    "feature_key": "",
                    "canonical_code": None,
                    "target_role": "SPEC_NON_IT_OTHER",
                    "limit": 3,
                },
                "is_negative": True,
                "relevance": {},
                "rationale": (
                    f"Yêu cầu nghiệp vụ ngoài kho học liệu IT từ tin thật "
                    f"{picked['source']}; kỳ vọng trả rỗng []."
                ),
            },
            picked["job_id"],
        )
        ood_taken += 1

    # 3. Helper chọn câu dương tính tối ưu đa dạng mã KB & nền tảng.
    def _pick_positives(
        category: str,
        quota: int,
        predicate: Any,
        code_flags: Sequence[bool],
        difficulty_fn: Any,
    ) -> None:
        nonlocal generic_used
        for idx in range(quota):
            use_code = code_flags[idx]
            pool = [
                c
                for c in pos_cands
                if _can_use_job(c["job_id"])
                and _can_use_pair(c["skill_label"], c["jd_quote"])
                and predicate(c)
                and (not c["is_generic"] or generic_used < max_generic)
            ]
            if not pool:
                raise RuntimeError(
                    f"Tập {split_name} không đủ ứng viên thật cho {category} "
                    f"(bước {idx + 1}/{quota})."
                )
            rng.shuffle(pool)
            pool.sort(
                key=lambda c: (
                    used_codes_global[c["canonical_code"]],
                    1 if c["is_generic"] else 0,
                    0 if 45 <= len(c["jd_quote"]) <= 190 else 1,
                )
            )
            chosen = pool[0]
            if chosen["is_generic"]:
                generic_used += 1
            used_codes_global[chosen["canonical_code"]] += 1
            docs_for_code = code_to_docs[chosen["canonical_code"]]
            relevance = _build_real_relevance_map(
                docs_for_code=docs_for_code,  # Các tài liệu cùng mã KB.
                jd_quote=chosen["jd_quote"],  # Trích dẫn JD thật để so trùng.
                skill_label=chosen["skill_label"],  # Nhãn kỹ năng câu hỏi.
                target_role=chosen["target_role"],  # Vai trò đích tin thật.
                category=category,  # Nhóm quyết định luật gán bậc `2`.
                max_total=6,  # Trần 6 tài liệu trong bảng đáp án.
            )
            req_code = chosen["canonical_code"] if use_code else None
            _commit(
                {
                    "category": category,
                    "difficulty": difficulty_fn(chosen, use_code),
                    "source": {
                        "job_id": chosen["job_id"],
                        "platform": chosen["source"],
                        "job_title": chosen["job_title"],
                        "job_url": chosen["job_url"],
                        "field": chosen.get("field", "requirements"),
                    },
                    "request": {
                        "label": chosen["skill_label"],
                        "jd_quote": chosen["jd_quote"],
                        "feature_key": chosen["feature_key"],
                        "canonical_code": req_code,
                        "target_role": chosen["target_role"],
                        "limit": 3,
                    },
                    "is_negative": False,
                    "relevance": relevance,
                    "rationale": (
                        f"Trích nguyên văn từ tin thật {chosen['source']} "
                        f"({chosen['canonical_code']}; "
                        f"{'có mã KB' if req_code else 'code=null'})."
                    ),
                },
                chosen["job_id"],
            )

    # Nhóm dương tính 1: core_canonical (100% có canonical_code).
    _pick_positives(
        category="core_canonical",  # Nhóm chốt chặn dễ có sẵn mã KB.
        quota=counts["core_canonical"],  # Số câu theo định mức tập hiện tại.
        predicate=lambda _c: True,  # Không lọc thêm thuộc tính ứng viên.
        code_flags=[True] * counts["core_canonical"],  # Giữ 100% mã KB.
        difficulty_fn=lambda _c, _uc: "easy",  # Mọi câu nhóm lõi gắn dễ.
    )
    # Nhóm dương tính 2: detailed_jd_competing (50% có mã, 50% null).
    half_comp = counts["detailed_jd_competing"] // 2
    _pick_positives(
        category="detailed_jd_competing",  # Mã có >= 2 tài liệu cạnh tranh.
        quota=counts["detailed_jd_competing"],  # Tổng số câu cạnh tranh.
        # Chỉ nhận mã có tối thiểu 2 tài liệu để tạo bài toán xếp hạng thật.
        predicate=lambda c: len(code_to_docs[c["canonical_code"]]) >= 2,
        # Chia đôi nửa có `canonical_code`, nửa để `None` kiểm tra vector.
        code_flags=[True] * half_comp
        + [False] * (counts["detailed_jd_competing"] - half_comp),
        difficulty_fn=lambda _c, uc: "medium" if uc else "hard",
    )
    # Nhóm dương tính 3: vietnamese_synonym (100% null, dòng JD tiếng Việt).
    _pick_positives(
        category="vietnamese_synonym",  # Dòng JD tiếng Việt không kèm mã KB.
        quota=counts["vietnamese_synonym"],  # Định mức nhóm đồng nghĩa Việt.
        predicate=lambda c: c["has_vi"],  # Bắt buộc có ký tự tiếng Việt dấu.
        code_flags=[False] * counts["vietnamese_synonym"],  # 100% `code=None`.
        difficulty_fn=lambda _c, _uc: "medium",  # Mức khó trung bình.
    )
    # Nhóm dương tính 4: acronym_exact_tech (100% null, thuật ngữ/viết tắt).
    _pick_positives(
        category="acronym_exact_tech",  # Nhóm đo truy xuất viết tắt/công nghệ.
        quota=counts["acronym_exact_tech"],  # Định mức nhóm exact tech.
        predicate=lambda c: c["is_acronym"],  # Khớp từ ngắn/danh sách ưu tiên.
        code_flags=[False] * counts["acronym_exact_tech"],  # 100% `code=None`.
        difficulty_fn=lambda _c, _uc: "hard",  # Mức khó cao cho dense-only.
    )
    # Nhóm dương tính 5: role_disambiguation (mã có >= 2 target_role khác nhau).
    n_role = counts["role_disambiguation"]
    # `dev` chia 3 có mã / 3 `None`; `holdout` chỉ có 1 câu nên giữ có mã.
    role_code_flags = (
        [True, True, True, False, False, False] if n_role == 6 else [True]
    )
    _pick_positives(
        category="role_disambiguation",  # Nhóm kiểm tra lọc theo `target_role`.
        quota=n_role,  # Số câu theo định mức tập (dev=6, holdout=1).
        # Bắt buộc mã KB trải trên >= 2 vai trò và chứa đúng vai trò của tin.
        predicate=lambda c: (
            len(
                {
                    str(r).upper()
                    for d in code_to_docs[c["canonical_code"]]
                    for r in (d.get("target_roles") or [])
                }
            )
            >= 2
            and c["target_role"]
            in {
                str(r).upper()
                for d in code_to_docs[c["canonical_code"]]
                for r in (d.get("target_roles") or [])
            }
        ),
        code_flags=role_code_flags,  # Bật/tắt `canonical_code` theo tập.
        difficulty_fn=lambda _c, uc: "medium" if uc else "hard",
    )

    selected.sort(key=lambda item: CATEGORY_ORDER.index(item["category"]))
    return [
        {"id": f"{prefix}{idx:03d}", **item}
        for idx, item in enumerate(selected, start=1)
    ]


def _select_silver_split(
    # Định mức 900 câu phân tầng theo `SILVER_COUNTS`.
    counts: Mapping[str, int],
    # Tập ứng viên dương tính trích từ toàn bộ tin DB thật.
    pos_cands: Sequence[Mapping[str, Any]],
    # Tập ứng viên bẫy IT 0-hit trên kho 599.
    abs_cands: Sequence[Mapping[str, Any]],
    # Tập ứng viên bẫy nghiệp vụ ngoài ngành IT.
    ood_cands: Sequence[Mapping[str, Any]],
    # Chỉ mục `canonical_code -> list[doc]` dùng dựng bảng `relevance`.
    code_to_docs: Mapping[str, Sequence[Mapping[str, Any]]],
    # Tập 100 `job_id` của Golden — cấm tuyệt đối xuất hiện trong Silver.
    golden_job_ids: set[str],
    # Tập cặp `(label, jd_quote)` đã dùng để bảo đảm 0 trùng trong 1.000 câu.
    blocked_pairs: set[tuple[str, str]],
    # Bộ sinh ngẫu nhiên tất định theo `--seed`.
    rng: random.Random,
) -> list[dict[str, Any]]:
    """Chọn đúng 900 câu Silver thật từ 968 tin ngoài Golden (0 tin rò rỉ).

    Cho phép 1 tin thật ngoài Golden đóng góp > 1 yêu cầu kỹ năng khác nhau
    nếu cần đạt đủ 900 câu, nhưng luôn ưu tiên tin và mã KB ít dùng nhất.
    """
    selected: list[dict[str, Any]] = []
    # Các bộ đếm xoay vòng giúp dàn đều tin tuyển dụng, mã KB và nhãn bẫy.
    used_jobs: Counter[str] = Counter()
    used_codes: Counter[str] = Counter()
    used_abs_labels: Counter[str] = Counter()
    used_ood_labels: Counter[str] = Counter()
    # Giới hạn tối đa 40 câu kỹ năng mềm/chung trong tổng 738 câu dương.
    generic_used = 0
    max_generic = 40

    def _can_use_pair(label: str, quote: str) -> bool:
        """Kiểm tra cặp `(label, jd_quote)` không trùng Golden hay Silver."""
        return (label.strip().lower(), quote.strip().lower()) not in blocked_pairs

    def _commit(item: dict[str, Any], jid: str) -> None:
        """Thêm câu hỏi vào Silver và cập nhật bộ đếm tin + khóa trùng."""
        req = item["request"]
        used_jobs[jid] += 1
        blocked_pairs.add(
            (req["label"].strip().lower(), req["jd_quote"].strip().lower())
        )
        selected.append(item)

    # 1. Chọn 90 câu bẫy IT vắng mặt từ tin non-Golden (xoay vòng đa dạng tên).
    abs_pool = [c for c in abs_cands if c["job_id"] not in golden_job_ids]
    rng.shuffle(abs_pool)
    abs_taken = 0
    while abs_taken < counts["negative_in_domain_absent"]:
        abs_pool.sort(
            key=lambda c: (
                used_abs_labels[c["label"]],
                used_jobs[c["job_id"]],
                0 if c.get("field") == "requirements" else 1,
                0 if 35 <= len(c["jd_quote"]) <= 190 else 1,
            )
        )
        picked = None
        for cand in abs_pool:
            if _can_use_pair(cand["label"], cand["jd_quote"]):
                picked = cand
                break
        if picked is None:
            raise RuntimeError(
                "Silver thiếu câu bẫy IT vắng mặt sạch: "
                f"{abs_taken}/{counts['negative_in_domain_absent']}"
            )
        used_abs_labels[picked["label"]] += 1
        _commit(
            {
                "category": "negative_in_domain_absent",
                "difficulty": "hard",
                "source": {
                    "job_id": picked["job_id"],
                    "platform": picked["source"],
                    "job_title": picked["job_title"],
                    "job_url": picked["job_url"],
                    "field": picked.get("field", "requirements"),
                },
                "request": {
                    "label": picked["label"],
                    "jd_quote": picked["jd_quote"],
                    "feature_key": picked["feature_key"],
                    "canonical_code": None,
                    "target_role": picked["target_role"],
                    "limit": 3,
                },
                "is_negative": True,
                "relevance": {},
                "absent_terms": list(picked["absent_terms"]),
                "rationale": (
                    f"Tin thật {picked['source']} ({picked['field']}) yêu cầu "
                    f"{picked['label']} (0-hit kho 599); đo FPR_absent."
                ),
            },
            picked["job_id"],
        )
        abs_taken += 1

    # 2. Chọn 72 câu bẫy ngoài ngành IT từ tin non-Golden (xoay vòng nhãn).
    ood_pool = [c for c in ood_cands if c["job_id"] not in golden_job_ids]
    rng.shuffle(ood_pool)
    ood_taken = 0
    while ood_taken < counts["negative_out_of_domain"]:
        ood_pool.sort(
            key=lambda c: (
                used_ood_labels[c["label"]],
                used_jobs[c["job_id"]],
                0 if c.get("field") == "requirements" else 1,
                0 if 35 <= len(c["jd_quote"]) <= 190 else 1,
            )
        )
        picked = None
        for cand in ood_pool:
            if _can_use_pair(cand["label"], cand["jd_quote"]):
                picked = cand
                break
        if picked is None:
            raise RuntimeError(
                "Silver thiếu câu bẫy ngoài IT sạch: "
                f"{ood_taken}/{counts['negative_out_of_domain']}"
            )
        used_ood_labels[picked["label"]] += 1
        _commit(
            {
                "category": "negative_out_of_domain",
                "difficulty": "easy",
                "source": {
                    "job_id": picked["job_id"],
                    "platform": picked["source"],
                    "job_title": picked["job_title"],
                    "job_url": picked["job_url"],
                    "field": picked.get("field", "requirements"),
                },
                "request": {
                    "label": picked["label"],
                    "jd_quote": picked["jd_quote"],
                    "feature_key": "",
                    "canonical_code": None,
                    "target_role": "SPEC_NON_IT_OTHER",
                    "limit": 3,
                },
                "is_negative": True,
                "relevance": {},
                "rationale": (
                    f"Yêu cầu ngoài kho học liệu IT từ tin thật "
                    f"{picked['source']} ({picked['field']}); kỳ vọng []."
                ),
            },
            picked["job_id"],
        )
        ood_taken += 1

    # 3. Helper chọn 738 câu dương tính Silver từ các tin non-Golden.
    base_pos_pool = [c for c in pos_cands if c["job_id"] not in golden_job_ids]

    def _pick_silver_positives(
        category: str,
        quota: int,
        predicate: Any,
        code_flags: Sequence[bool],
        difficulty_fn: Any,
    ) -> None:
        nonlocal generic_used
        filtered = [c for c in base_pos_pool if predicate(c)]
        rng.shuffle(filtered)
        for idx in range(quota):
            use_code = code_flags[idx]
            available = [
                c
                for c in filtered
                if _can_use_pair(c["skill_label"], c["jd_quote"])
                and (not c["is_generic"] or generic_used < max_generic)
            ]
            if not available:
                # Cho phép nới trần câu mềm chỉ khi nhóm thật sự cạn ứng viên
                # kỹ thuật chuyên môn, tránh làm gãy định mức 900 câu.
                available = [
                    c
                    for c in filtered
                    if _can_use_pair(c["skill_label"], c["jd_quote"])
                ]
            if not available:
                raise RuntimeError(
                    f"Silver không đủ ứng viên thật cho {category} "
                    f"(bước {idx + 1}/{quota})."
                )
            available.sort(
                key=lambda c: (
                    used_jobs[c["job_id"]],
                    1 if c["is_generic"] else 0,
                    used_codes[c["canonical_code"]],
                    0 if 40 <= len(c["jd_quote"]) <= 200 else 1,
                )
            )
            chosen = available[0]
            if chosen["is_generic"]:
                generic_used += 1
            used_codes[chosen["canonical_code"]] += 1
            relevance = _build_real_relevance_map(
                docs_for_code=code_to_docs[chosen["canonical_code"]],
                jd_quote=chosen["jd_quote"],  # Trích dẫn JD thật để so trùng.
                skill_label=chosen["skill_label"],  # Nhãn kỹ năng câu hỏi.
                target_role=chosen["target_role"],  # Vai trò đích tin thật.
                category=category,  # Nhóm quyết định luật gán bậc `2`.
                max_total=6,  # Trần 6 tài liệu trong bảng đáp án.
            )
            req_code = chosen["canonical_code"] if use_code else None
            _commit(
                {
                    "category": category,
                    "difficulty": difficulty_fn(chosen, use_code),
                    "source": {
                        "job_id": chosen["job_id"],
                        "platform": chosen["source"],
                        "job_title": chosen["job_title"],
                        "job_url": chosen["job_url"],
                        "field": chosen.get("field", "requirements"),
                    },
                    "request": {
                        "label": chosen["skill_label"],
                        "jd_quote": chosen["jd_quote"],
                        "feature_key": chosen["feature_key"],
                        "canonical_code": req_code,
                        "target_role": chosen["target_role"],
                        "limit": 3,
                    },
                    "is_negative": False,
                    "relevance": relevance,
                    "rationale": (
                        f"Silver từ tin thật {chosen['source']} "
                        f"({chosen['canonical_code']}; "
                        f"{'có mã KB' if req_code else 'code=null'})."
                    ),
                },
                chosen["job_id"],
            )

    # Nhóm 1: 140 câu lõi đều gắn sẵn mã KB để đo hồi quy nền.
    _pick_silver_positives(
        category="core_canonical",  # Nhóm chốt chặn dễ có sẵn mã KB.
        quota=counts["core_canonical"],  # 140 câu Silver.
        predicate=lambda _c: True,  # Không lọc thêm thuộc tính ứng viên.
        code_flags=[True] * counts["core_canonical"],  # 100% giữ mã KB.
        difficulty_fn=lambda _c, _uc: "easy",  # Gắn mức dễ.
    )
    # Nhóm 2: 180 câu cạnh tranh (60 có mã KB + 120 `code=None`).
    _pick_silver_positives(
        category="detailed_jd_competing",  # Mã có >= 2 tài liệu cạnh tranh.
        quota=counts["detailed_jd_competing"],  # 180 câu Silver.
        predicate=lambda c: len(code_to_docs[c["canonical_code"]]) >= 2,
        code_flags=[True] * 60 + [False] * 120,  # 2/3 không điền mã KB.
        difficulty_fn=lambda _c, uc: "medium" if uc else "hard",
    )
    # Nhóm 3: 180 câu tiếng Việt thật đều ẩn `canonical_code = None`.
    _pick_silver_positives(
        category="vietnamese_synonym",  # Dòng JD tiếng Việt có dấu thật.
        quota=counts["vietnamese_synonym"],  # 180 câu Silver.
        predicate=lambda c: c["has_vi"],  # Bắt buộc có dấu tiếng Việt.
        code_flags=[False] * counts["vietnamese_synonym"],  # 100% `code=None`.
        difficulty_fn=lambda _c, _uc: "medium",  # Mức trung bình.
    )
    # Nhóm 4: 160 câu từ viết tắt/công nghệ ngắn đều ẩn `canonical_code`.
    _pick_silver_positives(
        category="acronym_exact_tech",  # Nhóm đo dense-only hụt từ khóa.
        quota=counts["acronym_exact_tech"],  # 160 câu Silver.
        predicate=lambda c: c["is_acronym"],  # Khớp mẫu ngắn/ưu tiên.
        code_flags=[False] * counts["acronym_exact_tech"],  # 100% `code=None`.
        difficulty_fn=lambda _c, _uc: "hard",  # Mức khó cao.
    )
    # Nhóm 5: 78 câu phân biệt vai trò (28 có mã + 50 `code=None`).
    _pick_silver_positives(
        category="role_disambiguation",  # Nhóm đa vai trò đích.
        quota=counts["role_disambiguation"],  # 78 câu Silver.
        # Bắt buộc mã KB trải trên >= 2 vai trò và chứa vai trò của tin.
        predicate=lambda c: (
            len(
                {
                    str(r).upper()
                    for d in code_to_docs[c["canonical_code"]]
                    for r in (d.get("target_roles") or [])
                }
            )
            >= 2
            and c["target_role"]
            in {
                str(r).upper()
                for d in code_to_docs[c["canonical_code"]]
                for r in (d.get("target_roles") or [])
            }
        ),
        code_flags=[True] * 28 + [False] * 50,  # Phần lớn kiểm tra khi ẩn mã.
        difficulty_fn=lambda _c, uc: "medium" if uc else "hard",
    )

    selected.sort(key=lambda item: CATEGORY_ORDER.index(item["category"]))
    return [
        {"id": f"sil-{idx:03d}", **item}
        for idx, item in enumerate(selected, start=1)
    ]


def build_silver_sample_review_markdown(
    # Toàn bộ object JSON của `silver_test.json` (gồm `metadata` và 900 câu).
    silver_dataset: Mapping[str, Any],
    # 100 câu Golden (dev + holdout) dùng tính độ phủ gộp 1.000 câu.
    golden_queries: Sequence[Mapping[str, Any]],
    # Danh sách 599 bản ghi kho học liệu để tính mẫu số tỷ lệ phủ.
    catalog: Sequence[Mapping[str, Any]],
    # Bảng tra `doc_id -> record` để hiển thị tiêu đề và mã KB thật.
    id_to_doc: Mapping[str, Mapping[str, Any]],
    # Số lượng câu rút mẫu phân tầng cho spot-check (mặc định 60).
    sample_size: int = 60,
    # Hạt giống ngẫu nhiên riêng (`seed + 7`) tách khỏi lúc sinh câu hỏi.
    seed: int = DEFAULT_SEED,
) -> str:
    """Sinh bảng thống kê phủ thực tế và 60 câu rút mẫu Silver từ DB thật."""
    rng = random.Random(seed + 7)
    meta = silver_dataset["metadata"]
    silver_qs: list[dict[str, Any]] = list(silver_dataset["queries"])
    all_qs = list(golden_queries) + silver_qs

    # Đối chiếu tập `job_id` giữa Golden và Silver để xác nhận 0 tin trùng.
    gold_jobs = {(q.get("source") or {}).get("job_id") for q in golden_queries}
    sil_jobs = {(q.get("source") or {}).get("job_id") for q in silver_qs}
    plat_sil = Counter(
        (q.get("source") or {}).get("platform", "unknown") for q in silver_qs
    )
    field_sil = Counter(
        (q.get("source") or {}).get("field", "unknown") for q in silver_qs
    )

    # Tính độ phủ riêng Silver và gộp 1.000 câu trên tài liệu & mã KB.
    cat_docs_total = len(catalog)
    sil_docs = {d for q in silver_qs for d in (q.get("relevance") or {})}
    comb_docs = {d for q in all_qs for d in (q.get("relevance") or {})}
    all_cat_codes = {
        str(c).upper() for r in catalog for c in (r.get("canonical_codes") or [])
    }
    sil_codes = {
        str(c).upper()
        for did in sil_docs
        for c in ((id_to_doc.get(did) or {}).get("canonical_codes") or [])
    }
    comb_codes = {
        str(c).upper()
        for did in comb_docs
        for c in ((id_to_doc.get(did) or {}).get("canonical_codes") or [])
    }

    by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for q in silver_qs:
        by_cat[str(q["category"])].append(q)
    cat_names = sorted(by_cat.keys())

    # Phân bổ 60 câu rút mẫu phân tầng đều cả 7 nhóm: mỗi nhóm giữ sàn tối
    # thiểu 5 câu để người duyệt spot-check thấy đủ mọi loại, nhóm cuối nhận
    # phần dư để tổng luôn khớp chính xác `sample_size`.
    sample_plan: list[tuple[str, int]] = []
    remaining = sample_size
    for idx, cat in enumerate(cat_names):
        if idx == len(cat_names) - 1:
            quota = max(1, remaining)
        else:
            raw_q = round(sample_size * len(by_cat[cat]) / len(silver_qs))
            quota = max(5, min(raw_q, remaining - (len(cat_names) - idx - 1)))
        sample_plan.append((cat, quota))
        remaining -= quota
    sampled: list[dict[str, Any]] = []
    for cat, quota in sample_plan:
        pool = list(by_cat[cat])
        rng.shuffle(pool)
        sampled.extend(sorted(pool[:quota], key=lambda item: item["id"]))

    sil_doc_pct = len(sil_docs) / cat_docs_total * 100
    comb_doc_pct = len(comb_docs) / cat_docs_total * 100
    sil_code_pct = len(sil_codes) / len(all_cat_codes) * 100
    comb_code_pct = len(comb_codes) / len(all_cat_codes) * 100

    lines: list[str] = [
        "# Bảng rút mẫu kiểm duyệt Silver Test Set (60 / 900 câu JD thật)",
        "",
        (
            f"> Phiên bản `{meta['dataset_version']}` (`seed={meta['seed']}`), "
            f"nguồn **`{meta['query_source']}`** "
            f"({meta['source_job_count']} tin thật)."
        ),
        (
            f"> Nền tảng Silver: TopCV **{plat_sil.get('TopCV', 0)}**, "
            f"ITviec **{plat_sil.get('ITviec', 0)}** | Trường nguồn: "
            f"`requirements` (**{field_sil.get('requirements', 0)}**), "
            f"`raw_content` (**{field_sil.get('raw_content', 0)}**)."
        ),
        "",
        "## 1. Thống kê cách ly tin & độ phủ thực tế",
        "",
        "| Chỉ số | Riêng Silver (900) | Gộp Golden + Silver (1.000) |",
        "| --- | :---: | :---: |",
        (
            f"| Tin tuyển dụng duy nhất | {len(sil_jobs)} "
            f"(trùng Golden: **{len(gold_jobs & sil_jobs)}**) | "
            f"**{len(gold_jobs | sil_jobs)} / {meta['source_job_count']}** |"
        ),
        (
            f"| Tài liệu kho (`/{cat_docs_total}`) | "
            f"{len(sil_docs)} ({sil_doc_pct:.1f}%) | "
            f"**{len(comb_docs)} ({comb_doc_pct:.1f}%)** |"
        ),
        (
            f"| Mã chuẩn KB (`/{len(all_cat_codes)}`) | "
            f"{len(sil_codes)} ({sil_code_pct:.1f}%) | "
            f"**{len(comb_codes)} ({comb_code_pct:.1f}%)** |"
        ),
        "",
        "## 2. Phân bổ 900 câu theo nhóm (`category`)",
        "",
        "| Nhóm (`category`) | Số câu | Có mã KB | `code=null` | Rút mẫu |",
        "| --- | :---: | :---: | :---: | :---: |",
    ]
    quota_map = dict(sample_plan)
    for cat in cat_names:
        items = by_cat[cat]
        with_code = sum(
            1 for q in items if q["request"]["canonical_code"] is not None
        )
        lines.append(
            f"| `{cat}` | {len(items)} | {with_code} | "
            f"{len(items) - with_code} | {quota_map[cat]} |"
        )

    lines.extend(["", f"## 3. Chi tiết {len(sampled)} câu rút mẫu spot-check", ""])
    for idx, q in enumerate(sampled, start=1):
        req = q["request"]
        src = q.get("source") or {}
        code_txt = req["canonical_code"] or "null"
        role_txt = req["target_role"] or "null"
        fk_txt = req["feature_key"] or '""'
        lines.append(
            f"### {idx}. `{q['id']}` — {req['label']} "
            f"(`{q['category']}` · `{q['difficulty']}`)"
        )
        lines.append(
            f"- **Nguồn tin thật:** `{src.get('platform')}` / "
            f"`{src.get('field')}` — **{src.get('job_title')}** "
            f"(`{src.get('job_id')}`)"
        )
        lines.append(
            f"- **Input:** `canonical_code`=`{code_txt}` | "
            f"`feature_key`=`{fk_txt}` | `target_role`=`{role_txt}`"
        )
        lines.append(f"- **JD quote:** \"{req['jd_quote']}\"")
        if q["is_negative"]:
            terms = q.get("absent_terms") or []
            if terms:
                lines.append(
                    "- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: "
                    + ", ".join(f"`{t}`" for t in terms)
                    + ")"
                )
            else:
                lines.append("- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)")
        else:
            grade2 = [d for d, g in q["relevance"].items() if g == 2]
            grade1 = [d for d, g in q["relevance"].items() if g == 1]
            lines.append("- **Đáp án bậc `2`:**")
            for doc_id in grade2:
                title = id_to_doc.get(doc_id, {}).get("title", doc_id)
                lines.append(f"  - `{doc_id}` — **{title}**")
            if grade1:
                lines.append("- **Đáp án bậc `1`:**")
                for doc_id in grade1:
                    title = id_to_doc.get(doc_id, {}).get("title", doc_id)
                    lines.append(f"  - `{doc_id}` — {title}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def build_golden_review_markdown(
    # Object JSON hoàn chỉnh của tập `dev` hoặc `holdout`.
    dataset: Mapping[str, Any],
    # Bảng tra `doc_id -> record` để hiển thị tiêu đề tài liệu thật.
    id_to_doc: Mapping[str, Mapping[str, Any]],
    # Tiêu đề H1 đầu trang bảng kiểm duyệt Markdown.
    title_text: str,
    # Ghi chú nguyên tắc sử dụng (vd: hold-out chỉ mở duyệt một lần).
    note_text: str,
) -> str:
    """Sinh bảng kiểm duyệt Markdown có kèm nguồn tin thật (`TopCV`/`ITviec`)."""
    meta = dataset["metadata"]
    queries: list[dict[str, Any]] = list(dataset["queries"])
    platform_counts = Counter(
        (q.get("source") or {}).get("platform", "unknown") for q in queries
    )
    by_cat: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for q in queries:
        by_cat[str(q["category"])].append(q)

    lines: list[str] = [
        f"# {title_text}",
        "",
        f"> {note_text}",
        (
            f"> Phiên bản bộ đề: `{meta['dataset_version']}` | "
            f"Nguồn: **`{meta['query_source']}`** "
            f"(TopCV: **{platform_counts.get('TopCV', 0)}**, "
            f"ITviec: **{platform_counts.get('ITviec', 0)}**) | "
            f"Kho đối chiếu: `{meta['catalog_record_count']}` bản ghi "
            f"(`sha256[:12] = {meta['catalog_sha256_prefix']}`)."
        ),
        "",
        "## Quy ước chấm độ sát (`relevance`)",
        "- **`2` (Rất sát):** đúng kỹ năng + khớp chủ đề/Role từ JD thật.",
        "- **`1` (Tạm dùng được):** cùng mã kỹ năng nhưng rộng hoặc lệch Role.",
        "- **`∅` (Câu bẫy):** `is_negative = true`, kỳ vọng trả rỗng `[]`.",
        "",
        "## Phân bổ theo nhóm",
        "",
        "| Nhóm (`category`) | Số câu | Có `canonical_code` | `code=null` |",
        "| --- | :---: | :---: | :---: |",
    ]
    for cat in sorted(by_cat.keys()):
        items = by_cat[cat]
        with_code = sum(
            1 for q in items if q["request"]["canonical_code"] is not None
        )
        lines.append(
            f"| `{cat}` | {len(items)} | {with_code} | "
            f"{len(items) - with_code} |"
        )

    lines.extend(["", "## Chi tiết từng câu hỏi (trích nguyên văn JD thật)", ""])
    for idx, q in enumerate(queries, start=1):
        req = q["request"]
        src = q.get("source") or {}
        code_txt = req["canonical_code"] or "null"
        role_txt = req["target_role"] or "null"
        fk_txt = req["feature_key"] or '""'
        lines.append(
            f"### {idx}. `{q['id']}` — {req['label']} "
            f"(`{q['category']}` · `{q['difficulty']}`)"
        )
        lines.append(
            f"- **Nguồn tin thật:** `{src.get('platform')}` — "
            f"**{src.get('job_title')}** (`{src.get('job_id')}`)"
        )
        lines.append(
            f"- **Input:** `canonical_code`=`{code_txt}` | "
            f"`feature_key`=`{fk_txt}` | `target_role`=`{role_txt}`"
        )
        lines.append(f"- **JD quote:** \"{req['jd_quote']}\"")
        if q["is_negative"]:
            terms = q.get("absent_terms") or []
            if terms:
                lines.append(
                    "- **Đáp án:** `[]` (bẫy IT 0-hit, `absent_terms`: "
                    + ", ".join(f"`{t}`" for t in terms)
                    + ")"
                )
            else:
                lines.append("- **Đáp án:** `[]` (bẫy ngoài kho học liệu IT)")
        else:
            grade2 = [d for d, g in q["relevance"].items() if g == 2]
            grade1 = [d for d, g in q["relevance"].items() if g == 1]
            lines.append("- **Đáp án bậc `2` (Rất sát):**")
            for doc_id in grade2:
                title = id_to_doc.get(doc_id, {}).get("title", doc_id)
                lines.append(f"  - `{doc_id}` — **{title}**")
            if grade1:
                lines.append("- **Đáp án bậc `1` (Tạm dùng được):**")
                for doc_id in grade1:
                    title = id_to_doc.get(doc_id, {}).get("title", doc_id)
                    lines.append(f"  - `{doc_id}` — {title}")
        lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def build_arg_parser() -> argparse.ArgumentParser:
    """Tạo bộ đọc tham số CLI cho `eval/build_real_eval_sets.py`."""
    parser = argparse.ArgumentParser(
        description=(
            "Dựng Golden/Silver Eval Set từ 100% tin tuyển dụng thật trong "
            "bảng public.job_opportunities."
        ),
    )
    parser.add_argument(
        "--snapshot",
        type=Path,
        default=None,
        help="Đường dẫn JSON snapshot xuất từ public.job_opportunities.",
    )
    parser.add_argument(
        "--from-db",
        action="store_true",
        help="Truy vấn trực tiếp chỉ đọc từ PostgreSQL Local / Supabase.",
    )
    parser.add_argument(
        "--db-target",
        choices=("local", "supabase"),
        default="local",
        help="Nguồn DB khi bật --from-db (mặc định 'local').",
    )
    parser.add_argument(
        "--targets",
        choices=("golden", "silver", "all"),
        default="golden",
        help="Tập dữ liệu cần sinh (Track R1 mặc định 'golden').",
    )
    parser.add_argument("--seed", type=int, default=DEFAULT_SEED)
    parser.add_argument("--catalog", type=Path, default=DEFAULT_CATALOG_PATH)
    parser.add_argument("--kb-dir", type=Path, default=DEFAULT_KB_GROUPS_DIR)
    parser.add_argument("--dev-out", type=Path, default=DEFAULT_DEV_OUT)
    parser.add_argument(
        "--holdout-out",
        type=Path,
        default=DEFAULT_HOLDOUT_OUT,
    )
    parser.add_argument(
        "--silver-out",
        type=Path,
        default=DEFAULT_SILVER_OUT,
    )
    parser.add_argument(
        "--review-dev-out",
        type=Path,
        default=DEFAULT_REVIEW_DEV_OUT,
    )
    parser.add_argument(
        "--review-holdout-out",
        type=Path,
        default=DEFAULT_REVIEW_HOLDOUT_OUT,
    )
    parser.add_argument(
        "--review-silver-out",
        type=Path,
        default=DEFAULT_REVIEW_SILVER_OUT,
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Điểm vào CLI của bộ dựng Golden/Silver dữ liệu thật."""
    args = build_arg_parser().parse_args(argv)
    if args.snapshot is not None:
        jobs = json.loads(args.snapshot.read_text(encoding="utf-8"))
    elif args.from_db:
        jobs = _fetch_jobs_from_db(args.db_target)
    else:
        print(
            "Vui lòng truyền --snapshot <file.json> hoặc --from-db.",
            file=sys.stderr,
        )
        return 2

    catalog_bytes = args.catalog.read_bytes()
    catalog_hash = hashlib.sha256(catalog_bytes).hexdigest()[:12]
    catalog = json.loads(catalog_bytes.decode("utf-8"))
    id_to_doc = {str(r["id"]): r for r in catalog}
    code_to_docs: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for rec in catalog:
        for code in rec.get("canonical_codes") or []:
            code_to_docs[str(code).strip().upper()].append(rec)

    kb_feature_keys, alias_to_code, code_info, _roles = _load_kb_mappings(
        args.kb_dir
    )
    pos_cands, abs_cands, ood_cands = extract_real_candidates(
        jobs=jobs,  # 1.068 tin tuyển dụng thật từ DB.
        catalog=catalog,  # 599 bản ghi học liệu chuẩn.
        alias_to_code=alias_to_code,  # Bảng tra nhãn/alias KB -> mã chuẩn.
        code_info=code_info,  # Metadata nhãn và feature_key của KB.
        kb_feature_keys=kb_feature_keys,  # Tập 52 khóa chuẩn KB.
    )

    rng = random.Random(args.seed)
    blocked_job_ids: set[str] = set()
    blocked_pairs: set[tuple[str, str]] = set()
    blocked_absent_terms: set[str] = set()
    used_codes_global: Counter[str] = Counter()
    used_ood_labels: Counter[str] = Counter()

    # Chọn `holdout` trước (20 tin riêng), rồi chọn `dev` (80 tin riêng).
    # Lý do: cố định trước tập cất kín giúp các `absent_terms` và `job_id` hiếm
    # của `holdout` không bị tập `dev` (lớn hơn 4 lần) lấy mất trước.
    holdout_queries = _select_golden_split(
        split_name="holdout",  # Tập cất kín 20 câu đánh giá cuối.
        prefix="ho-",  # Tiền tố mã câu hỏi `ho-001..ho-020`.
        counts=HOLDOUT_COUNTS,  # Định mức 7 nhóm cho hold-out.
        pos_cands=pos_cands,  # Ứng viên dương tính từ DB thật.
        abs_cands=abs_cands,  # Ứng viên bẫy IT 0-hit trên kho 599.
        ood_cands=ood_cands,  # Ứng viên bẫy ngoài ngành IT.
        code_to_docs=code_to_docs,  # Chỉ mục mã KB -> tài liệu kho.
        blocked_job_ids=blocked_job_ids,  # Khóa `job_id` dùng chung 2 tập.
        blocked_pairs=blocked_pairs,  # Chống trùng `(label, jd_quote)`.
        blocked_absent_terms=blocked_absent_terms,  # Tránh lặp từ bẫy IT.
        used_codes_global=used_codes_global,  # Dàn đều mã KB giữa 2 tập.
        used_ood_labels=used_ood_labels,  # Đa dạng hóa nhãn ngoài IT.
        rng=rng,  # Bộ sinh ngẫu nhiên tất định theo `--seed`.
    )
    dev_queries = _select_golden_split(
        split_name="dev",  # Tập phát triển 80 câu để soi lỗi Phase 1–2.
        prefix="dev-",  # Tiền tố mã câu hỏi `dev-001..dev-080`.
        counts=DEV_COUNTS,  # Định mức 7 nhóm cho dev.
        pos_cands=pos_cands,  # Ứng viên dương tính từ DB thật.
        abs_cands=abs_cands,  # Ứng viên bẫy IT 0-hit trên kho 599.
        ood_cands=ood_cands,  # Ứng viên bẫy ngoài ngành IT.
        code_to_docs=code_to_docs,  # Chỉ mục mã KB -> tài liệu kho.
        blocked_job_ids=blocked_job_ids,  # Tiếp tục khóa 20 tin của hold-out.
        blocked_pairs=blocked_pairs,  # Chống trùng `(label, jd_quote)`.
        blocked_absent_terms=blocked_absent_terms,  # Tránh lặp từ bẫy IT.
        used_codes_global=used_codes_global,  # Dàn đều mã KB giữa 2 tập.
        used_ood_labels=used_ood_labels,  # Đa dạng hóa nhãn ngoài IT.
        rng=rng,  # Bộ sinh ngẫu nhiên tất định theo `--seed`.
    )
    # Chốt 100 `job_id` thuộc Golden để cô lập hoàn toàn khi dựng Silver.
    golden_job_ids = set(blocked_job_ids)
    golden_queries = list(dev_queries) + list(holdout_queries)

    common_meta = {
        "dataset_version": DATASET_VERSION,
        "query_source": "public.job_opportunities",
        "source_job_count": len(jobs),
        "seed": args.seed,
        "catalog_path": EXPECTED_CATALOG_META_PATH,
        "catalog_record_count": len(catalog),
        "catalog_sha256_prefix": catalog_hash,
        "created_at": CREATED_AT,
        "relevance_scale": {
            "2": (
                "Rất sát: đúng kỹ năng + khớp chủ đề/Role trong JD thật"
            ),
            "1": (
                "Tạm dùng được: cùng mã kỹ năng nhưng tổng quan hơn "
                "hoặc lệch Role phụ"
            ),
            "0": "Không ghi trong relevance = lạc đề",
        },
    }

    print(
        f"Ứng viên thật DB: pos={len(pos_cands)}, "
        f"absent={len(abs_cands)}, ood={len(ood_cands)}"
    )

    if args.targets in {"golden", "all"}:
        dev_dataset = {
            "metadata": {**common_meta, "split": "dev"},
            "queries": dev_queries,
        }
        holdout_dataset = {
            "metadata": {**common_meta, "split": "holdout"},
            "queries": holdout_queries,
        }
        args.dev_out.parent.mkdir(parents=True, exist_ok=True)
        args.dev_out.write_text(
            json.dumps(
                dev_dataset,  # Dữ liệu JSON 80 câu Golden DEV.
                ensure_ascii=False,  # Giữ nguyên chữ tiếng Việt có dấu.
                indent=2,  # Thụt lề 2 dấu cách dễ đọc diff trên Git.
            )
            + "\n",
            encoding="utf-8",
        )
        args.holdout_out.parent.mkdir(parents=True, exist_ok=True)
        args.holdout_out.write_text(
            json.dumps(
                holdout_dataset,  # Dữ liệu JSON 20 câu Golden HOLD-OUT.
                ensure_ascii=False,  # Giữ nguyên chữ tiếng Việt có dấu.
                indent=2,  # Thụt lề 2 dấu cách dễ đọc diff trên Git.
            )
            + "\n",
            encoding="utf-8",
        )
        args.review_dev_out.parent.mkdir(parents=True, exist_ok=True)
        args.review_dev_out.write_text(
            build_golden_review_markdown(
                dataset=dev_dataset,  # Object JSON 80 câu DEV.
                id_to_doc=id_to_doc,  # Tra tiêu đề tài liệu thật từ kho 599.
                title_text=(
                    "Bảng kiểm duyệt Golden Eval Set — Tập DEV (80 câu JD thật)"
                ),
                note_text=(
                    "100% câu hỏi và `jd_quote` trích nguyên văn từ bảng "
                    "`public.job_opportunities` (0 tin trùng với hold-out)."
                ),
            ),
            encoding="utf-8",
        )
        args.review_holdout_out.parent.mkdir(parents=True, exist_ok=True)
        args.review_holdout_out.write_text(
            build_golden_review_markdown(
                dataset=holdout_dataset,  # Object JSON 20 câu HOLD-OUT.
                id_to_doc=id_to_doc,  # Tra tiêu đề tài liệu thật từ kho 599.
                title_text=(
                    "Bảng kiểm duyệt Golden Eval Set — "
                    "Tập HOLD-OUT (20 câu JD thật)"
                ),
                note_text=(
                    "CHỈ mở một lần để duyệt nhãn; cất kín trong suốt quá "
                    "trình tinh chỉnh Phase 1–2 để tránh học tủ."
                ),
            ),
            encoding="utf-8",
        )
        print(f"Đã xuất DEV (80 câu thật) -> {args.dev_out}")
        print(f"Đã xuất HOLD-OUT (20 câu thật) -> {args.holdout_out}")
        print(f"Tin tuyển dụng Golden duy nhất: {len(golden_job_ids)} / 100")

    if args.targets in {"silver", "all"}:
        silver_queries = _select_silver_split(
            counts=SILVER_COUNTS,  # Định mức 900 câu theo 7 nhóm.
            pos_cands=pos_cands,  # Ứng viên dương tính từ DB thật.
            abs_cands=abs_cands,  # Ứng viên bẫy IT 0-hit trên kho 599.
            ood_cands=ood_cands,  # Ứng viên bẫy ngoài ngành IT.
            code_to_docs=code_to_docs,  # Chỉ mục mã KB -> tài liệu kho.
            golden_job_ids=golden_job_ids,  # Cấm tuyệt đối 100 tin Golden.
            blocked_pairs=blocked_pairs,  # Chống trùng với 100 câu Golden.
            rng=rng,  # Bộ sinh ngẫu nhiên tất định theo `--seed`.
        )
        silver_dataset = {
            "metadata": {
                **common_meta,
                "tier": "silver",
                "split": "silver",
                "generation_method": "real_db_opportunities_v2",
            },
            "queries": silver_queries,
        }
        args.silver_out.parent.mkdir(parents=True, exist_ok=True)
        args.silver_out.write_text(
            json.dumps(
                silver_dataset,  # Dữ liệu JSON 900 câu Silver thật.
                ensure_ascii=False,  # Giữ nguyên chữ tiếng Việt có dấu.
                indent=2,  # Thụt lề 2 dấu cách dễ đọc diff trên Git.
            )
            + "\n",
            encoding="utf-8",
        )
        args.review_silver_out.parent.mkdir(parents=True, exist_ok=True)
        args.review_silver_out.write_text(
            build_silver_sample_review_markdown(
                silver_dataset=silver_dataset,  # Object JSON 900 câu Silver.
                golden_queries=golden_queries,  # 100 câu Golden để tính gộp.
                catalog=catalog,  # Kho 599 tài liệu tính mẫu số độ phủ.
                id_to_doc=id_to_doc,  # Tra tiêu đề & mã KB từng đáp án.
                sample_size=60,  # Rút mẫu phân tầng 60 câu để spot-check.
                seed=args.seed,  # Giữ rút mẫu tái lập giống bộ câu hỏi.
            ),
            encoding="utf-8",
        )
        sil_jids = {
            (q.get("source") or {}).get("job_id") for q in silver_queries
        }
        print(f"Đã xuất SILVER (900 câu thật) -> {args.silver_out}")
        print(
            f"Tin tuyển dụng Silver duy nhất: {len(sil_jids)} "
            f"(trùng Golden: {len(golden_job_ids & sil_jids)})"
        )
        print(f"Đã xuất bảng rút mẫu Silver -> {args.review_silver_out}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
