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
│   └── verified_resources.json  # Kho tài liệu học tập chính thống đã kiểm duyệt
├── scripts/
│   └── ingest.py          # Script CLI nạp dữ liệu từ JSON vào Qdrant
├── notebooks/
│   └── colab_runner.ipynb # Notebook chạy dịch vụ + tunnel trên GPU Google Colab
├── tests/
│   └── test_retriever.py  # Unit test luồng truy xuất, dữ liệu JSON và notebook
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
| `keywords` | `string[]` | Từ khóa mở rộng Việt/Anh giúp cải thiện độ chính xác khi tìm kiếm ngữ nghĩa ở Tầng 3. |

## 3. Luồng truy xuất RAG (`POST /resources/search`)

1. **Tầng 1 — Khớp mã chuẩn KB:** Nếu request có `canonicalCode`, lọc các bản ghi có `canonical_codes` chứa mã đó và xếp hạng theo độ tương đồng vector với `label`.
2. **Tầng 2 — Mở rộng cùng nhóm thuộc tính:** Nếu chưa đủ `limit`, truy vấn trong phạm vi `featureKey` và tiền tố nhóm (ví dụ `languages.`) với ngưỡng `RAG_SCORE_THRESHOLD`.
3. **Tầng 3 — Tìm kiếm ngữ nghĩa toàn cục:** Nếu vẫn thiếu (hoặc gặp kỹ năng mới chưa nằm trong KB), tìm kiếm ngữ nghĩa trên toàn bộ collection Qdrant.
4. **Hậu kiểm:** Khử trùng theo `url`, kiểm tra định dạng `https?://`, cắt độ dài `title` (≤ 300) và `providerName` (≤ 150) đúng với `AdaptiveLearningResourceProvider`.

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

Chạy unit test bằng thư viện chuẩn Python (không cần cài thêm gói ngoài):

```bash
python3 -m unittest discover -s backend/tools/skill-gap-rag/tests -v
```
