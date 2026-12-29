# Dịch vụ Skill Gap RAG (FastAPI + Qdrant)

Dịch vụ Python độc lập cung cấp API tìm kiếm tài liệu học tập chính thống (`POST /resources/search`) cho phân hệ **Job Matching & Skill Gap** của HireUS Backend (`AdaptiveLearningResourceProvider`).

## 1. Cấu trúc thư mục

```text
backend/tools/skill-gap-rag/
├── app/
│   ├── main.py            # Khởi tạo FastAPI, lifespan tự nạp dữ liệu, xác thực X-API-Key, routes
│   ├── config.py          # Nạp cấu hình môi trường (.env) cho Qdrant, model embedding và bảo mật
│   ├── schemas.py         # Pydantic request/response khớp hợp đồng với NestJS Backend
│   ├── embeddings.py      # Wrapper SentenceTransformer (auto CUDA/MPS/CPU, prefix E5)
│   ├── vector_store.py    # Giao tiếp Qdrant ở 3 chế độ: memory, local (đĩa/Drive), cloud
│   └── retriever.py       # Luồng truy xuất 3 tầng, khử trùng URL và chuẩn hóa độ dài DB
├── data/
│   └── verified_resources.json  # Kho 599 tài liệu học tập chính thống đã kiểm duyệt
├── eval/
│   ├── __init__.py             # Khởi tạo gói đánh giá offline thuần Python
│   ├── metrics.py              # Công thức Hit@K, Recall@K, Precision@K, MRR@K, nDCG@K, FPR
│   ├── run_eval.py             # Bộ chạy đánh giá inprocess/HTTP, quét ngưỡng và phân tích lỗi
│   ├── build_real_eval_sets.py # Script dựng bộ 1.000 câu thật từ public.job_opportunities
│   ├── data/
│   │   ├── golden_dev.json     # Tập DEV 80 câu JD thật (tinh chỉnh & error analysis)
│   │   ├── golden_holdout.json # Tập HOLD-OUT 20 câu JD thật (cất kín kiểm tra cuối)
│   │   └── silver_test.json    # Tập SILVER 900 câu JD thật (0 tin trùng Golden)
│   └── docs/
│       ├── review_sheet_dev.md           # Bảng rà tay 80 câu DEV kèm nguồn tin thật
│       ├── review_sheet_holdout.md       # Bảng rà tay 20 câu HOLD-OUT
│       └── review_sheet_silver_sample.md # Bảng thống kê & 60 câu rút mẫu Silver
├── scripts/
│   └── ingest.py          # Script CLI nạp dữ liệu từ JSON vào Qdrant
├── notebooks/
│   ├── colab_runner.ipynb         # Notebook chạy dịch vụ + tunnel trên GPU Google Colab
│   └── eval_benchmark_colab.ipynb # Notebook đo Baseline, quét ngưỡng COSINE trên Colab GPU
├── tests/
│   ├── test_retriever.py     # Unit test luồng truy xuất, dữ liệu JSON và colab_runner
│   └── test_eval_dataset.py  # Unit test công thức, bộ 1.000 câu thật, run_eval và notebook
├── .env.example
├── .gitignore
├── requirements.txt
└── README.md
```

## 2. Cấu trúc tệp dữ liệu JSON (`data/verified_resources.json`)

Vì định dạng JSON không hỗ trợ comment trực tiếp, ý nghĩa từng trường của mỗi bản ghi trong `data/verified_resources.json` được mô tả như sau:

| Trường | Kiểu dữ liệu | Ý nghĩa |
| --- | --- | --- |
| `id` | `string` | Mã định danh duy nhất (slug) dùng để sinh UUIDv5 cố định khi upsert vào Qdrant, tránh trùng lặp khi nạp lại. |
| `title` | `string` | Tiêu đề tài liệu học tập (tối đa 300 ký tự theo ràng buộc bảng `recommended_links`). |
| `provider_name` | `string` | Tên đơn vị phát hành chính thống (tối đa 150 ký tự, ví dụ `NestJS`, `MDN Web Docs`). |
| `url` | `string` | Đường dẫn học tập hợp lệ bắt đầu bằng `https://` hoặc `http://`. |
| `relevance_note` | `string` | Giải thích ngắn gọn bằng tiếng Việt lý do tài liệu giúp bù đắp kỹ năng còn thiếu. |
| `canonical_codes` | `string[]` | Danh sách mã chuẩn hóa trong Knowledge Base (ví dụ `["FW_NESTJS"]`) dùng để lọc ưu tiên ở Tầng 1. |
| `feature_keys` | `string[]` | Nhóm thuộc tính trong KB (ví dụ `["skills.frameworks"]` hoặc tiền tố nhóm `"languages."`) dùng ở Tầng 2. |
| `target_roles` | `string[]` | Danh sách chuyên môn đích (`SPEC_*` trong KB, ví dụ `["SPEC_AI_ML", "SPEC_BACKEND"]`) để ưu tiên theo Role. |
| `keywords` | `string[]` | Từ khóa mở rộng Việt/Anh giúp cải thiện độ chính xác khi tìm kiếm ngữ nghĩa ở Tầng 3. |
| `level` | `string` | Cấp độ tài liệu: `beginner`, `intermediate`, `advanced` hoặc `all`. |
| `resource_type` | `string` | 7 loại tài liệu: `docs`, `course`, `book`, `practice`, `certification`, `roadmap` hoặc `guide`. |
| `language` | `string` | Ngôn ngữ nội dung: `vi`, `en` hoặc `bilingual`. |
| `source_origin` | `string` | Nguồn thu thập (`curated_official`, `ms_learn`, `roadmap_sh`, `official_sitemap`, `official_llms_txt`, `github_awesome`, `free_programming_books`). |
| `content_summary` | `string` | Mô tả và mục lục chính (`<meta description>` + `<h1>/<h2>/<h3>`) trích từ trang web thật để làm giàu vector embedding. |
| `verified_at` | `string` | Ngày kiểm chứng URL gần nhất (`YYYY-MM-DD`). |
| `http_status` | `integer` | Mã HTTP thực tế khi kiểm chứng (`200`). |

> Nguồn dữ liệu sạch này được thu thập, kiểm tra link sống `200 OK` và xuất bản từ repo độc lập tại `.private/skill-gap-rag-crawler/`.

## 3. Luồng truy xuất RAG (`POST /resources/search`)

1. **Khớp mã chuẩn.** Lọc tài liệu theo `canonicalCode` và xếp hạng trong tập
   cùng mã, bỏ lọc theo điểm. Với `RAG_STRICT_CANONICAL_MATCH=true` (mặc định),
   truy xuất dừng nếu tầng này đã có tài liệu hợp lệ.
2. **Mở rộng cùng nhóm kỹ năng.** Nếu còn thiếu kết quả, tìm theo `featureKey`
   và tiền tố nhóm, ví dụ `languages.`. Kênh dense áp `RAG_SCORE_THRESHOLD`
   (mặc định `0.55`), kênh sparse áp ngưỡng riêng nếu đã đặt.
3. **Tìm trong toàn collection.** Nếu vẫn thiếu, tìm tiếp trên toàn kho với
   ngưỡng điểm của từng kênh như ở tầng hai.
4. **Kiểm tra kết quả.** Truy xuất ưu tiên vai trò và đa dạng loại tài liệu
   trong từng tầng, loại URL trùng, kiểm tra định dạng URL và giới hạn độ dài
   `title` (300 ký tự) và `providerName` (150 ký tự).

Mặc định `RAG_HYBRID_ENABLED=true`. Qdrant tìm theo ngữ nghĩa (vector dense)
và từ khóa (vector thưa BM25), rồi gộp hai thứ hạng bằng RRF. Truy vấn từ khóa
lấy tên kỹ năng và đoạn trích JD. Khi vector thưa rỗng, Qdrant chỉ tìm trên
kênh `dense`. Để trống `RAG_SPARSE_SCORE_THRESHOLD` để bỏ lọc theo điểm sparse
ở tầng hai và ba. Ngưỡng này có thể lớn hơn `1.0`.

Nếu đang dùng collection Qdrant chỉ có vector dense, đặt
`RAG_HYBRID_ENABLED=false` để tiếp tục dùng collection đó. Để bật Hybrid,
đặt `QDRANT_COLLECTION` thành tên mới, ví dụ `hireus_learning_resources_hybrid`,
rồi chạy `python3 scripts/ingest.py` từ thư mục `skill-gap-rag` để nạp lại
tài liệu với hai kênh vector. Dịch vụ dùng cùng cấu hình khi tự nạp lúc khởi động.

## 4. Chạy trên Google Colab qua Google Colab Extension

1. Đẩy code nhánh hiện tại lên Git remote (nếu chạy bằng chế độ `git clone` trên VM Colab).
2. Mở tệp [colab_runner.ipynb](notebooks/colab_runner.ipynb) trong IDE → bấm **Select Kernel** → chọn **Colab** (ưu tiên GPU T4).
3. Chỉnh `REPO_URL`, `BRANCH`, tùy chọn `RAG_API_KEY`, `TUNNEL_PROVIDER` (`cloudflare` hoặc `ngrok`) ở **Cell 1**.
4. Chạy lần lượt Cell 1 → Cell 5. Cuối Cell 5 sẽ tự kiểm thử endpoint qua tunnel và in sẵn cấu hình cho `backend/.env`:

```env
SKILL_GAP_RAG_URL=https://url-tunnel-tu-colab
SKILL_GAP_RAG_API_KEY=khoa-bi-mat-neu-dat
SKILL_GAP_RAG_TIMEOUT_MS=30000
```

> Lưu ý: Nếu muốn dữ liệu vector tồn tại lâu dài khi Colab tắt runtime, đặt `QDRANT_MODE=cloud` (Qdrant Cloud) hoặc bật `USE_GOOGLE_DRIVE=True` kèm `QDRANT_MODE=local`.

## 5. Chạy cục bộ trên máy cá nhân (tùy chọn)

```bash
cd backend/tools/skill-gap-rag
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Từ thư mục `backend/tools/skill-gap-rag`, chạy bộ kiểm thử bằng `unittest`.
Ca tích hợp với Qdrant trong RAM chỉ chạy khi đã cài `qdrant-client`.

```bash
python3 -m unittest discover -s tests -t . -v
```

## 6. Đánh giá chất lượng truy xuất (`eval/`) & Benchmark trên Google Colab

Thư mục `eval/` chứa bộ đề **`v2.0.0` gồm 1.000 câu dữ liệu thật** trích nguyên văn từ **1.068 tin tuyển dụng TopCV & ITviec** trong bảng `public.job_opportunities` (chia tách tuyệt đối theo `job_id`, **0 tin rò rỉ** giữa 3 tập):

- **Golden `dev` (80 câu, 80 tin riêng):** dùng phân tích lỗi sâu và tinh chỉnh Phase 1–2.
- **Golden `hold-out` (20 câu, 20 tin riêng):** cất kín, chỉ mở kiểm tra chốt cuối cùng để chống học tủ.
- **Silver `silver` (900 câu, 668 tin riêng không trùng Golden):** stress-test độ phủ thực tế (phủ **471 / 599 tài liệu** và **230 / 260 mã KB** theo phân phối thị trường TopCV/ITviec).

Toàn bộ dữ liệu bám chặt phiên bản kho `599` bản ghi (`sha256[:12] = f3377e615bee`) và chạy hoàn toàn độc lập với hợp đồng HTTP của NestJS (ánh xạ ngược `url.lower() -> id`).

### Cấu trúc JSON của bộ đề (`eval/data/golden_dev.json`, `golden_holdout.json`, `silver_test.json`)

Vì JSON không hỗ trợ comment trực tiếp, ý nghĩa từng trường được giải thích tại đây:

| Trường | Kiểu dữ liệu | Ý nghĩa |
| --- | --- | --- |
| `metadata.dataset_version` | `string` | Phiên bản bộ đề dữ liệu thật (hiện tại `"2.0.0"`). |
| `metadata.query_source` | `string` | Nguồn bảng cơ sở dữ liệu (`"public.job_opportunities"`). |
| `metadata.source_job_count` | `integer` | Tổng số tin tuyển dụng thật tại thời điểm sinh bộ đề (`1068`). |
| `metadata.seed` | `integer` | Hạt giống tất định (`20261227`) để tái lập byte-for-byte. |
| `metadata.split` | `string` | Nhãn tập dữ liệu: `"dev"` (80), `"holdout"` (20) hoặc `"silver"` (900). |
| `metadata.tier` | `string` | Chỉ có ở Silver (`"silver"`), kèm `generation_method = "real_db_opportunities_v2"`. |
| `metadata.catalog_path` | `string` | Đường dẫn tương đối tới kho đối chiếu (`"data/verified_resources.json"`). |
| `metadata.catalog_record_count` | `integer` | Số bản ghi kho tại thời điểm gắn nhãn (`599`). |
| `metadata.catalog_sha256_prefix` | `string` | 12 ký tự đầu mã băm SHA-256 của kho tài liệu để phát hiện lệch phiên bản. |
| `metadata.created_at` | `string` | Ngày tạo/cập nhật bộ đề (`YYYY-MM-DD`). |
| `metadata.relevance_scale` | `object` | Quy ước thang điểm độ sát (`2`: rất sát, `1`: tạm dùng được, `0`: lạc đề). |
| `queries[].id` | `string` | Mã duy nhất của câu hỏi (tiền tố `dev-`, `ho-` hoặc `sil-`). |
| `queries[].category` | `string` | 1 trong 7 nhãn nhóm (`core_canonical`, `detailed_jd_competing`, `vietnamese_synonym`, `acronym_exact_tech`, `role_disambiguation`, `negative_out_of_domain`, `negative_in_domain_absent`). |
| `queries[].difficulty` | `string` | Độ khó ước lượng: `"easy"`, `"medium"` hoặc `"hard"`. |
| `queries[].source` | `object` | Truy vết tin tuyển dụng gốc: `job_id` (UUID), `platform` (`TopCV`/`ITviec`), `job_title`, `job_url`, `field` (`requirements`/`raw_content`). |
| `queries[].request` | `object` | Payload giống `POST /resources/search` (`label`, `jd_quote`, `feature_key`, `canonical_code`, `target_role`, `limit`). |
| `queries[].is_negative` | `boolean` | `true` với câu bẫy không có đáp án trong kho hiện tại (kỳ vọng trả `[]`). |
| `queries[].relevance` | `object` | Bản đồ `doc_id -> 1 \| 2` đối chiếu ID thật trong `verified_resources.json` (`{}` nếu là câu bẫy). |
| `queries[].absent_terms` | `string[]` | Chỉ có ở câu `negative_in_domain_absent`; test tự fail nếu kho sau này thêm từ khóa này. |
| `queries[].rationale` | `string` | Giải thích lý do chọn câu hỏi và mục tiêu kiểm tra. |

### Kiểm duyệt nhãn, bảo vệ `hold-out` và tái sinh từ DB

- Dùng [review_sheet_dev.md](eval/docs/review_sheet_dev.md) để rà tay 80 câu `dev`, và [review_sheet_silver_sample.md](eval/docs/review_sheet_silver_sample.md) để spot-check nhanh 60 câu rút mẫu Silver.
- Chỉ mở [review_sheet_holdout.md](eval/docs/review_sheet_holdout.md) **một lần** để kiểm duyệt nhãn; giữ mặc định `--split dev` và chỉ chạy `--split holdout` khi chốt kết quả cuối cùng.
- Khi nhóm cập nhật thêm tin tuyển dụng mới vào DB hoặc nâng cấp kho học liệu, chạy lại script tất định (chỉ đọc DB):

```bash
cd backend/tools/skill-gap-rag
python3 -m eval.build_real_eval_sets --from-db --db-target local --targets all
```

### Chạy benchmark trên Google Colab GPU

1. Đẩy nhánh cần đo lên Git remote để runtime Colab có thể tải code.
2. Mở [eval_benchmark_colab.ipynb](notebooks/eval_benchmark_colab.ipynb), đặt
   `BRANCH` ở cell cấu hình thành nhánh vừa đẩy, chọn kernel **Colab GPU**
   (T4/L4), rồi chạy **Run All**.
3. Cell 4 sẽ tự chạy `python3 -m eval.run_eval` ở chế độ `--mode inprocess` (Qdrant RAM riêng), in bảng chỉ số tổng (`Hit@3`, `Recall@3`, `CappedRecall@3`, `Precision@3`, `MRR@3`, `nDCG@3`, `Recall@20`, `FPR` tách ngoài ngành / IT vắng mặt), phân phối điểm COSINE Top-1, bảng quét ngưỡng `score_threshold` và 15 câu lỗi nặng nhất.
4. Báo cáo JSON lưu tại `eval/results/*.json` (đã được `.gitignore` tự động bỏ qua để không gây rác repo). Cell 5 in sẵn 1 dòng Markdown để dán vào Nhật ký thí nghiệm và hỗ trợ tùy chọn sao lưu sang Google Drive / tải về máy.

Trong chế độ `inprocess`, dùng `--hybrid` hoặc `--no-hybrid` để chọn chế độ đo
và `--sparse-threshold` để ghi đè ngưỡng điểm từ khóa. Nếu bỏ qua các cờ này,
script dùng cấu hình `RAG_HYBRID_ENABLED` và `RAG_SPARSE_SCORE_THRESHOLD`.
Khi quét ngưỡng dense, ngưỡng sparse giữ nguyên. Điểm COSINE Top-1 luôn
đo trên kênh dense. Khi bật Hybrid, danh sách ứng viên dùng cả hai kênh.

Ví dụ chạy từ CLI sau khi cài `requirements.txt`:

```bash
cd backend/tools/skill-gap-rag
# 1) Đo baseline dense cho 80 câu Golden DEV và quét ngưỡng COSINE.
python3 -m eval.run_eval --mode inprocess --split dev --no-hybrid \
  --sweep-thresholds 0.50,0.55,0.60,0.65,0.70,0.75,0.80 \
  --diagnostic-top-k 20 --show-errors 15 --out eval/results/baseline_v0_dev.json

# 2) Đo Hybrid trên 900 câu Silver với ngưỡng sparse 0.25.
python3 -m eval.run_eval --mode inprocess --split silver \
  --hybrid --sparse-threshold 0.25 --diagnostic-top-k 20 --show-errors 15 \
  --out eval/results/hybrid_silver.json

# 3) Đo baseline dense trên 1.000 câu và tách kết quả Golden/Silver.
python3 -m eval.run_eval --mode inprocess --split all_1000 --no-hybrid \
  --out eval/results/baseline_v0_all_1000.json

# 4) Hoặc đo đầu-cuối qua HTTP tới máy chủ FastAPI đang chạy
python3 -m eval.run_eval --mode http --split dev --api-url http://127.0.0.1:8000
```
