"""Kiểm tra cách nạp tài liệu và tìm kiếm trong kho vector Qdrant.

Kho giả lập ghi tham số tạo collection, nạp dữ liệu và truy vấn. Kho Qdrant
trong RAM kiểm tra thứ hạng Hybrid khi đã cài `qdrant-client`.
"""

from __future__ import annotations

# Thư viện chuẩn để tạo kho giả, thay module và chạy kiểm thử.
from dataclasses import dataclass
import importlib.util
import sys
import types
from typing import Any
import unittest
from unittest.mock import patch

# Thêm thư mục dịch vụ vào đường dẫn import trước khi nạp `app.*`.
import _bootstrap  # noqa: F401

# Bộ mã hóa và kho vector dùng trong các kịch bản kiểm thử.
from app.sparse import (  # noqa: E402
    BM25SparseEncoder,
    SparseVectorData,
)
from app.vector_store import (  # noqa: E402
    DENSE_VECTOR_NAME,
    QdrantResourceStore,
    SPARSE_VECTOR_NAME,
    _to_qdrant_sparse,
    deterministic_point_id,
)

# Chỉ chạy kịch bản Qdrant thật nếu tìm thấy `qdrant-client`.
HAS_QDRANT = importlib.util.find_spec("qdrant_client") is not None


# `@dataclass` tạo hàm khởi tạo và so sánh theo trường cho các model giả.
@dataclass
class _FakeVectorParams:
    """Lưu số chiều và cách đo khoảng cách của vector dense."""

    size: int
    distance: str


@dataclass
class _FakeSparseVectorParams:
    """Lưu tùy chọn IDF của kênh sparse."""

    modifier: str


@dataclass
class _FakeSparseVector:
    """Lưu chỉ số và trọng số của vector thưa theo từng cặp."""

    indices: list[int]
    values: list[float]


@dataclass
class _FakePointStruct:
    """Lưu ID, vector và metadata của một tài liệu cần nạp."""

    id: str
    vector: Any
    payload: dict[str, Any]


@dataclass
class _FakePrefetch:
    """Ghi kênh, vector, bộ lọc, số ứng viên và ngưỡng trước khi gộp RRF."""

    using: str
    query: Any
    filter: Any
    limit: int
    score_threshold: float | None


@dataclass
class _FakeFusionQuery:
    """Lưu thuật toán gộp thứ hạng của truy vấn Hybrid."""

    fusion: str


@dataclass
class _FakeFieldCondition:
    """Giả lập `models.FieldCondition` lọc metadata."""

    key: str
    match: Any


@dataclass
class _FakeMatchValue:
    """Giả lập `models.MatchValue` cho `canonical_codes`."""

    value: str


@dataclass
class _FakeMatchAny:
    """Giả lập `models.MatchAny` cho `feature_keys`."""

    any: list[str]


@dataclass
class _FakeFilter:
    """Giả lập `models.Filter(must=...)`."""

    must: list[Any]


@dataclass
class _FakeScoredPoint:
    """Giả lập điểm trả về từ Qdrant (`score` + `payload`)."""

    score: float
    payload: dict[str, Any]


def _build_fake_qdrant_module() -> types.SimpleNamespace:
    """Tạo module `qdrant_client` giả để chèn qua `patch.dict`."""
    # Cung cấp các model và hằng số mà `QdrantResourceStore` truy cập.
    fake_models = types.SimpleNamespace(
        Distance=types.SimpleNamespace(COSINE="COSINE"),
        Modifier=types.SimpleNamespace(IDF="IDF"),
        PayloadSchemaType=types.SimpleNamespace(KEYWORD="KEYWORD"),
        VectorParams=_FakeVectorParams,
        SparseVectorParams=_FakeSparseVectorParams,
        SparseVector=_FakeSparseVector,
        PointStruct=_FakePointStruct,
        Prefetch=_FakePrefetch,
        FusionQuery=_FakeFusionQuery,
        Fusion=types.SimpleNamespace(RRF="RRF"),
        FieldCondition=_FakeFieldCondition,
        MatchValue=_FakeMatchValue,
        MatchAny=_FakeMatchAny,
        Filter=_FakeFilter,
    )
    return types.SimpleNamespace(models=fake_models)


class _FakeModernClient:
    """Ghi lại lời gọi Qdrant khi client hỗ trợ `query_points`."""

    def __init__(self, exists: bool = True) -> None:
        # `exists` điều khiển nhánh tạo mới. Các trường còn lại giữ đối số
        # mà kho gửi cho Qdrant qua từng thao tác.
        self.exists = exists
        self.created: dict[str, Any] | None = None
        self.indexes: list[dict[str, Any]] = []
        self.upserted: dict[str, Any] | None = None
        self.query_calls: list[dict[str, Any]] = []

    def collection_exists(self, _name: str) -> bool:
        """Trả trạng thái tồn tại collection trong kịch bản test."""
        return self.exists

    def create_collection(self, **kwargs: Any) -> None:
        """Ghi nhận cấu hình collection khi tạo mới."""
        self.created = kwargs
        self.exists = True

    def create_payload_index(self, **kwargs: Any) -> None:
        """Ghi nhận các trường đã khai báo payload index (mode='cloud')."""
        self.indexes.append(kwargs)

    def upsert(self, **kwargs: Any) -> None:
        """Ghi nhận danh sách `PointStruct` gửi lên Qdrant."""
        self.upserted = kwargs

    def query_points(self, **kwargs: Any) -> types.SimpleNamespace:
        """Lưu truy vấn và trả một kết quả mẫu để kiểm tra `hits`."""
        self.query_calls.append(kwargs)
        return types.SimpleNamespace(
            points=[
                _FakeScoredPoint(
                    score=0.91,
                    payload={"id": "doc-modern", "title": "Modern Hit"},
                )
            ]
        )


class _FakeLegacyClient:
    """Giả lập `QdrantClient` bản cũ chỉ có `search` (chưa `query_points`)."""

    def __init__(self) -> None:
        # Ghi danh sách truy vấn theo chữ ký `search` của client cũ.
        self.search_calls: list[dict[str, Any]] = []

    def collection_exists(self, _name: str) -> bool:
        """Giả lập collection đã tồn tại sẵn."""
        return True

    def search(self, **kwargs: Any) -> list[_FakeScoredPoint]:
        """Ghi nhận tham số `search` cũ và trả về 1 kết quả mẫu."""
        self.search_calls.append(kwargs)
        return [
            _FakeScoredPoint(
                score=0.82,
                payload={"id": "doc-legacy", "title": "Legacy Hit"},
            )
        ]


class QdrantResourceStoreMockTests(unittest.TestCase):
    """Kiểm thử logic `QdrantResourceStore` không cần cài `qdrant-client`."""

    def test_deterministic_point_id_and_to_qdrant_sparse(self) -> None:
        """Cùng slug giữ nguyên ID. Vector thưa được chuyển theo đầu vào."""
        # Cùng một slug phải ghi đè cùng ID, slug khác phải có ID riêng.
        id_first = deterministic_point_id("fw-nestjs-official-docs")
        id_second = deterministic_point_id("fw-nestjs-official-docs")
        id_other = deterministic_point_id("db-kafka-docs")
        self.assertEqual(id_first, id_second)
        self.assertNotEqual(id_first, id_other)

        fake_qdrant = _build_fake_qdrant_module()
        models = fake_qdrant.models

        # Kiểm tra cả 3 dạng đầu vào: None, dict và SparseVectorData.
        self.assertEqual(
            _to_qdrant_sparse(None, models),
            _FakeSparseVector(indices=[], values=[]),
        )
        self.assertEqual(
            _to_qdrant_sparse({"indices": [3, 9], "values": [1, 2.5]}, models),
            _FakeSparseVector(indices=[3, 9], values=[1.0, 2.5]),
        )
        sparse_data = SparseVectorData(indices=[7], values=[1.75])
        self.assertEqual(
            _to_qdrant_sparse(sparse_data, models),
            _FakeSparseVector(indices=[7], values=[1.75]),
        )
        # Hai chỉ số đi với một trọng số thì phải báo lỗi trước khi nạp.
        with self.assertRaises(ValueError):
            _to_qdrant_sparse({"indices": [1, 2], "values": [1.0]}, models)

    def test_ensure_collection_hybrid_vs_dense_and_cloud_indexes(self) -> None:
        """Hybrid Cloud có hai kênh và hai chỉ mục để lọc metadata."""
        fake_qdrant = _build_fake_qdrant_module()
        with patch.dict(sys.modules, {"qdrant_client": fake_qdrant}):
            # Tạo hai kênh có tên và bật IDF cho kênh thưa. Cloud cần chỉ mục
            # riêng cho `canonical_codes` và `feature_keys` để lọc tài liệu.
            hybrid_store = QdrantResourceStore(
                collection_name="hybrid_col",
                mode="cloud",
                url="https://example.qdrant.io",
                hybrid_enabled=True,
            )
            hybrid_client = _FakeModernClient(exists=False)
            hybrid_store._client = hybrid_client
            hybrid_store.ensure_collection(vector_size=384)

            assert hybrid_client.created is not None
            self.assertEqual(
                hybrid_client.created["vectors_config"],
                {DENSE_VECTOR_NAME: _FakeVectorParams(384, "COSINE")},
            )
            self.assertEqual(
                hybrid_client.created["sparse_vectors_config"],
                {SPARSE_VECTOR_NAME: _FakeSparseVectorParams("IDF")},
            )
            self.assertEqual(
                [idx["field_name"] for idx in hybrid_client.indexes],
                ["canonical_codes", "feature_keys"],
            )

            # Tắt Hybrid thì collection chỉ có một vector dense ẩn danh.
            dense_store = QdrantResourceStore(
                collection_name="dense_col",
                mode="memory",
                hybrid_enabled=False,
            )
            dense_client = _FakeModernClient(exists=False)
            dense_store._client = dense_client
            dense_store.ensure_collection(vector_size=384)

            assert dense_client.created is not None
            self.assertEqual(
                dense_client.created["vectors_config"],
                _FakeVectorParams(384, "COSINE"),
            )
            self.assertNotIn("sparse_vectors_config", dense_client.created)

    def test_upsert_resources_hybrid_validation_and_payload_shapes(
        self,
    ) -> None:
        """Mỗi tài liệu nhận đúng số vector và đúng kiểu khi nạp Qdrant."""
        fake_qdrant = _build_fake_qdrant_module()
        records = [
            {
                "id": "doc-nestjs",
                "title": "NestJS Official Docs",
                "provider_name": "NestJS",
                "url": "https://docs.nestjs.com/",
                "canonical_codes": ["fw_nestjs"],
                "feature_keys": ["Skills.Frameworks"],
            }
        ]
        vectors = [[0.1, 0.2, 0.3]]
        sparse_vec = SparseVectorData(indices=[10, 25], values=[1.5, 2.0])

        with patch.dict(sys.modules, {"qdrant_client": fake_qdrant}):
            hybrid_store = QdrantResourceStore(
                collection_name="hybrid_col",
                hybrid_enabled=True,
            )
            client_h = _FakeModernClient(exists=False)
            hybrid_store._client = client_h

            # Một tài liệu và hai vector dense phải báo lệch số lượng.
            with self.assertRaises(ValueError):
                hybrid_store.upsert_resources(records, [[0.1], [0.2]])

            # Truyền danh sách sparse rỗng cho một tài liệu cũng phải lỗi.
            with self.assertRaises(ValueError):
                hybrid_store.upsert_resources(
                    records,
                    vectors,
                    sparse_vectors=[],
                )

            # Bản ghi Hybrid hợp lệ được lưu bằng dict có hai kênh.
            count = hybrid_store.upsert_resources(
                records,
                vectors,
                sparse_vectors=[sparse_vec],
            )
            self.assertEqual(count, 1)
            assert client_h.upserted is not None
            point = client_h.upserted["points"][0]
            self.assertEqual(
                point.vector,
                {
                    DENSE_VECTOR_NAME: [0.1, 0.2, 0.3],
                    SPARSE_VECTOR_NAME: _FakeSparseVector(
                        indices=[10, 25],
                        values=[1.5, 2.0],
                    ),
                },
            )
            # Chuẩn hóa hoa/thường trong payload khớp bộ lọc Qdrant.
            self.assertEqual(point.payload["canonical_codes"], ["FW_NESTJS"])
            self.assertEqual(
                point.payload["feature_keys"],
                ["skills.frameworks"],
            )

            # Bỏ tham số sparse khi nạp Hybrid thì lưu vector thưa rỗng.
            hybrid_store.upsert_resources(records, vectors)
            empty_point = client_h.upserted["points"][0]
            self.assertEqual(
                empty_point.vector[SPARSE_VECTOR_NAME],
                _FakeSparseVector(indices=[], values=[]),
            )

            # Dense-only (`hybrid_enabled=False`) bỏ qua `sparse_vectors`.
            dense_store = QdrantResourceStore(
                collection_name="dense_col",
                hybrid_enabled=False,
            )
            client_d = _FakeModernClient(exists=False)
            dense_store._client = client_d
            dense_store.upsert_resources(
                records,
                vectors,
                sparse_vectors=[sparse_vec],
            )
            assert client_d.upserted is not None
            self.assertEqual(
                client_d.upserted["points"][0].vector,
                [0.1, 0.2, 0.3],
            )

    def test_search_hybrid_prefetch_rrf_branch_a(self) -> None:
        """Truy vấn Hybrid gửi hai lượt tìm trước khi gộp kết quả bằng RRF."""
        fake_qdrant = _build_fake_qdrant_module()
        sparse_q = SparseVectorData(indices=[11, 22], values=[1.0, 2.0])

        with patch.dict(sys.modules, {"qdrant_client": fake_qdrant}):
            store = QdrantResourceStore(
                collection_name="hybrid_col",
                hybrid_enabled=True,
            )
            client = _FakeModernClient(exists=True)
            store._client = client

            hits = store.search(
                query_vector=[0.2, 0.4, 0.6],
                limit=3,
                canonical_code="fw_nestjs",
                feature_keys=["Skills.Frameworks", "skills."],
                score_threshold=0.65,
                query_sparse=sparse_q,
                sparse_score_threshold=0.25,
            )
            self.assertEqual(len(hits), 1)
            self.assertEqual(hits[0].payload["id"], "doc-modern")

            kwargs = client.query_calls[0]
            self.assertEqual(kwargs["collection_name"], "hybrid_col")
            self.assertEqual(kwargs["limit"], 3)
            self.assertTrue(kwargs["with_payload"])
            self.assertEqual(kwargs["query"], _FakeFusionQuery("RRF"))
            # Chỉ kênh dense dùng ngưỡng COSINE. RRF có thang điểm riêng.
            self.assertNotIn("score_threshold", kwargs)

            pf_dense, pf_sparse = kwargs["prefetch"]
            # Kiểm tra kênh Dense.
            self.assertEqual(pf_dense.using, DENSE_VECTOR_NAME)
            self.assertEqual(pf_dense.query, [0.2, 0.4, 0.6])
            self.assertEqual(pf_dense.limit, 10)  # max(3 * 2, 10).
            self.assertEqual(pf_dense.score_threshold, 0.65)
            # Kiểm tra kênh Sparse.
            self.assertEqual(pf_sparse.using, SPARSE_VECTOR_NAME)
            self.assertEqual(
                pf_sparse.query,
                _FakeSparseVector(indices=[11, 22], values=[1.0, 2.0]),
            )
            self.assertEqual(pf_sparse.limit, 10)
            self.assertEqual(pf_sparse.score_threshold, 0.25)
            # Hai nhánh phải dùng chung đúng điều kiện lọc `must`.
            self.assertEqual(pf_dense.filter, pf_sparse.filter)
            self.assertEqual(len(pf_dense.filter.must), 2)
            self.assertEqual(pf_dense.filter.must[0].key, "canonical_codes")
            self.assertEqual(
                pf_dense.filter.must[0].match,
                _FakeMatchValue("FW_NESTJS"),
            )
            self.assertEqual(pf_dense.filter.must[1].key, "feature_keys")
            self.assertEqual(
                pf_dense.filter.must[1].match,
                _FakeMatchAny(["skills.frameworks", "skills."]),
            )

            # Khi `limit=8`, `prefetch_limit` tăng thành `max(8 * 2, 10) = 16`.
            store.search(
                query_vector=[0.2, 0.4, 0.6],
                limit=8,
                query_sparse=sparse_q,
            )
            self.assertEqual(client.query_calls[1]["prefetch"][0].limit, 16)

    def test_search_hybrid_fallback_branch_b_and_dense_only_branch_c(
        self,
    ) -> None:
        """Tìm bằng dense khi truy vấn thiếu từ khóa hoặc Hybrid đã tắt."""
        fake_qdrant = _build_fake_qdrant_module()
        sparse_q = SparseVectorData(indices=[5], values=[1.0])

        with patch.dict(sys.modules, {"qdrant_client": fake_qdrant}):
            # Collection Hybrid vẫn tìm qua kênh `dense` nếu sparse rỗng.
            hybrid_store = QdrantResourceStore(
                collection_name="hybrid_col",
                hybrid_enabled=True,
            )
            empty_candidates = (None, SparseVectorData(indices=[], values=[]))
            for empty_sparse in empty_candidates:
                client_b = _FakeModernClient(exists=True)
                hybrid_store._client = client_b
                hits_b = hybrid_store.search(
                    query_vector=[0.1, 0.2],
                    limit=4,
                    score_threshold=0.55,
                    query_sparse=empty_sparse,
                )
                self.assertEqual(len(hits_b), 1)
                kwargs_b = client_b.query_calls[0]
                self.assertNotIn("prefetch", kwargs_b)
                self.assertEqual(kwargs_b["using"], DENSE_VECTOR_NAME)
                self.assertEqual(kwargs_b["query"], [0.1, 0.2])
                self.assertEqual(kwargs_b["limit"], 4)
                self.assertEqual(kwargs_b["score_threshold"], 0.55)
                self.assertTrue(kwargs_b["with_payload"])

            # Collection dense không truyền tên kênh vào `query_points`.
            dense_store = QdrantResourceStore(
                collection_name="dense_col",
                hybrid_enabled=False,
            )
            client_c1 = _FakeModernClient(exists=True)
            dense_store._client = client_c1
            dense_store.search(
                query_vector=[0.3, 0.4],
                limit=2,
                score_threshold=0.70,
                query_sparse=sparse_q,
            )
            kwargs_c1 = client_c1.query_calls[0]
            self.assertNotIn("using", kwargs_c1)
            self.assertNotIn("prefetch", kwargs_c1)
            self.assertEqual(kwargs_c1["query"], [0.3, 0.4])
            self.assertEqual(kwargs_c1["score_threshold"], 0.70)

            # Client cũ dùng tham số `query_vector` trong `search`.
            client_c2 = _FakeLegacyClient()
            dense_store._client = client_c2
            hits_c2 = dense_store.search(
                query_vector=[0.5, 0.6],
                limit=2,
                score_threshold=0.50,
            )
            self.assertEqual(hits_c2[0].payload["id"], "doc-legacy")
            kwargs_c2 = client_c2.search_calls[0]
            self.assertEqual(kwargs_c2["query_vector"], [0.5, 0.6])
            self.assertEqual(kwargs_c2["limit"], 2)
            self.assertEqual(kwargs_c2["score_threshold"], 0.50)


# `skipUnless` bỏ qua nhóm test này nếu thiếu thư viện Qdrant thật.
@unittest.skipUnless(HAS_QDRANT, "Chưa cài qdrant-client")
class QdrantResourceStoreRealMemoryTests(unittest.TestCase):
    """Kiểm thử Qdrant chạy trong RAM với dữ liệu học tập mẫu."""

    def test_hybrid_rrf_lifts_grpc_doc_to_rank_one_when_dense_vectors_tie(
        self,
    ) -> None:
        """Khi mọi vector dense bằng nhau, tìm `grpc` trả bài gRPC đầu tiên."""
        encoder = BM25SparseEncoder()
        records = [
            {
                "id": "doc-rest",
                "title": "REST API Design Guide",
                "provider_name": "MDN",
                "url": "https://example.com/rest-api",
                "relevance_note": "Hướng dẫn thiết kế REST API chuẩn.",
                "keywords": ["rest", "api", "http"],
                "content_summary": "Best practices for HTTP API design.",
                "canonical_codes": ["DOMK_REST_API"],
                "feature_keys": ["skills.domain_knowledge"],
            },
            {
                "id": "doc-docker",
                "title": "Docker Container Basics",
                "provider_name": "Docker",
                "url": "https://example.com/docker",
                "relevance_note": "Đóng gói dịch vụ backend bằng Docker.",
                "keywords": ["docker", "container", "dockerfile"],
                "content_summary": "Build and run container images locally.",
                "canonical_codes": ["TOOL_DOCKER"],
                "feature_keys": ["skills.tools"],
            },
            {
                "id": "doc-grpc",
                "title": "gRPC Official Documentation",
                "provider_name": "gRPC",
                "url": "https://example.com/grpc",
                "relevance_note": "Giao tiếp microservices nhanh bằng gRPC.",
                "keywords": ["grpc", "protobuf", "rpc"],
                "content_summary": "Fast RPC framework built with gRPC.",
                "canonical_codes": ["DOMK_GRPC"],
                "feature_keys": ["skills.domain_knowledge"],
            },
            {
                "id": "doc-postgres",
                "title": "PostgreSQL Introduction",
                "provider_name": "PostgreSQL",
                "url": "https://example.com/postgres",
                "relevance_note": "Quản trị cơ sở dữ liệu quan hệ PostgreSQL.",
                "keywords": ["postgresql", "sql", "database"],
                "content_summary": "Relational database indexing and queries.",
                "canonical_codes": ["DB_POSTGRESQL"],
                "feature_keys": ["skills.databases"],
            },
        ]
        # Cho cả bốn bài cùng điểm dense để xem từ khóa `grpc` đổi thứ hạng.
        tied_vector = [0.5, 0.5, 0.5, 0.5]
        dense_vectors = [list(tied_vector) for _ in records]
        sparse_vectors = encoder.encode_passages(records)

        store = QdrantResourceStore(
            collection_name="test_hybrid_grpc",
            mode="memory",
            hybrid_enabled=True,
        )
        try:
            ingested = store.upsert_resources(
                records=records,
                vectors=dense_vectors,
                sparse_vectors=sparse_vectors,
            )
            self.assertEqual(ingested, 4)

            hits = store.search(
                query_vector=tied_vector,
                limit=3,
                query_sparse=encoder.encode_query("grpc"),
            )
            self.assertEqual(len(hits), 3)
            self.assertEqual(hits[0].payload["id"], "doc-grpc")

            # Kiểm chứng lọc `canonical_code` (chữ thường tự đổi sang hoa)
            # ngay trên Qdrant RAM thật khi bật Hybrid Search.
            code_hits = store.search(
                query_vector=tied_vector,
                limit=3,
                canonical_code="domk_grpc",
                query_sparse=encoder.encode_query("grpc"),
            )
            self.assertEqual(
                [h.payload["id"] for h in code_hits],
                ["doc-grpc"],
            )

            # Kiểm chứng lọc `feature_keys` trên Qdrant RAM thật khi Hybrid:
            # chỉ còn 2 bài thuộc nhóm `skills.domain_knowledge`, gRPC hạng #1.
            fk_hits = store.search(
                query_vector=tied_vector,
                limit=3,
                feature_keys=["skills.domain_knowledge"],
                query_sparse=encoder.encode_query("grpc"),
            )
            self.assertEqual(
                {h.payload["id"] for h in fk_hits},
                {"doc-grpc", "doc-rest"},
            )
            self.assertEqual(fk_hits[0].payload["id"], "doc-grpc")

            # Kiểm chứng thêm Nhánh B (`query_sparse=None`) trên Qdrant thật.
            dense_only_hits = store.search(
                query_vector=tied_vector,
                limit=2,
                query_sparse=None,
            )
            self.assertEqual(len(dense_only_hits), 2)
        finally:
            store.close()


if __name__ == "__main__":
    unittest.main()
