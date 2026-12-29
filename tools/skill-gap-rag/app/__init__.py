"""Gói ứng dụng dịch vụ Skill Gap RAG (FastAPI + Qdrant) cho HireUS Tools.

Cấu trúc gói gồm các tầng tách biệt để dễ kiểm thử độc lập và chạy linh hoạt
trên Google Colab hoặc server:
- `config`: nạp biến môi trường và chuẩn hóa đường dẫn tương đối.
- `schemas`: định nghĩa hợp đồng JSON request/response khớp NestJS Backend.
- `embeddings`: bọc SentenceTransformer với lựa chọn thiết bị tự động và
  tiền tố E5.
- `vector_store`: giao tiếp Qdrant ở 3 chế độ (`memory`, `local`, `cloud`).
- `retriever`: điều phối tìm kiếm 3 tầng (mã chuẩn KB -> nhóm feature ->
  ngữ nghĩa toàn cục).
- `main`: điểm khởi chạy FastAPI, vòng đời `lifespan`, xác thực `X-API-Key`
  và các route HTTP.
"""
