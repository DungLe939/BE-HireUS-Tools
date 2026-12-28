"""Unit test cho tokenizer kỹ thuật và bộ mã hóa BM25 SparseVector."""

# Cho phép dùng type hint hiện đại mà không đánh giá ngay lúc import.
from __future__ import annotations

# Nhóm thư viện chuẩn Python phục vụ tạo chuỗi NFD và chạy unittest.
import unicodedata  # Tạo chuỗi tiếng Việt tách dấu NFD để kiểm thử NFC.
import unittest  # Khung kiểm thử tự động tích hợp sẵn của Python.

# Nhóm module nội bộ (nạp `_bootstrap` trước để gắn gốc dịch vụ vào sys.path).
import _bootstrap  # noqa: F401
from app.sparse import (  # Import tường minh tránh `import *` sai chuẩn PEP 8.
    BM25SparseEncoder,  # Bộ mã hóa TF BM25 cho tài liệu và truy vấn.
    SparseVectorData,  # Cấu trúc vector thưa `(indices, values)`.
    _format_vi,  # Hàm nội bộ bỏ dấu tiếng Việt (kể cả chữ đ/Đ).
    build_sparse_query_text,  # Hàm ghép nhãn và trích dẫn JD tự nhiên.
    token_to_index,  # Hàm băm tất định token sang chỉ số nguyên 31-bit.
    tokenize_technical_text,  # Hàm tách từ kỹ thuật bảo toàn C++/C#/.NET.
)


# Kiểm thử hàm nội bộ bỏ dấu tiếng Việt `_format_vi`.
class FormatViTests(unittest.TestCase):
    """Kiểm thử chuyển đổi tiếng Việt có dấu sang không dấu."""

    def test_basic_vietnamese_words(self) -> None:
        """Ca bình thường: dấu kép, chữ đ thường và cả câu."""
        self.assertEqual(_format_vi("nghiệm"), "nghiem")
        self.assertEqual(_format_vi("định"), "dinh")
        self.assertEqual(_format_vi("Tôi tên là Dũng"), "Toi ten la Dung")

    def test_uppercase_d_preserved(self) -> None:
        """Ca chữ hoa: Đ hoa phải thành D hoa đồng nhất với chữ khác."""
        self.assertEqual(_format_vi("Đà Nẵng"), "Da Nang")
        self.assertEqual(_format_vi("ĐỊNH"), "DINH")

    def test_edge_cases_empty_and_tech_terms(self) -> None:
        """Ca biên: chuỗi rỗng và tên công nghệ có ký tự đặc biệt."""
        self.assertEqual(_format_vi(""), "")
        self.assertEqual(_format_vi("C++ C# .NET gRPC"), "C++ C# .NET gRPC")


# Kiểm thử hàm tách từ kỹ thuật `tokenize_technical_text`.
class TokenizeTechnicalTextTests(unittest.TestCase):
    """Kiểm thử hàm tách từ kỹ thuật `tokenize_technical_text`."""

    def test_preserves_tech_terms_and_adds_ascii_folded_vi(self) -> None:
        """Giữ nguyên C++, C#, .NET, Node.js, CI/CD và thêm bản không dấu."""
        text = "Kinh nghiệm C++, C#., .NET, Node.js và CI/CD"
        self.assertEqual(
            tokenize_technical_text(text),
            [
                "kinh",
                "nghiệm",
                "nghiem",
                "c++",
                "c#",
                ".net",
                "node.js",
                "và",
                "va",
                "ci/cd",
                "ci",
                "cd",
            ],
        )

    def test_strips_leading_trailing_punctuation_and_drops_noise(self) -> None:
        """Gọt dấu câu thừa ở 2 đầu, gộp `..net` -> `.net` và loại mảnh rác."""
        text = "..net ... --- +++ ### .5 -docker/ /k8s-"
        self.assertEqual(
            tokenize_technical_text(text),
            [".net", "5", "docker", "k8s"],
        )

    def test_toggles_ascii_folding_and_normalizes_nfd_input(self) -> None:
        """Kiểm tra tắt/bật bản không dấu và chuẩn hóa chuỗi NFD về NFC."""
        self.assertEqual(
            tokenize_technical_text(
                "Định tuyến BGP",
                include_ascii_folded=False,
            ),
            ["định", "tuyến", "bgp"],
        )
        self.assertEqual(
            tokenize_technical_text(
                "Định tuyến BGP",
                include_ascii_folded=True,
            ),
            ["định", "dinh", "tuyến", "tuyen", "bgp"],
        )
        # Dữ liệu tiếng Việt tách dấu NFD (hay gặp trên macOS) vẫn ra NFC.
        nfd_text = unicodedata.normalize("NFD", "Kinh nghiệm")
        self.assertEqual(
            tokenize_technical_text(nfd_text),
            ["kinh", "nghiệm", "nghiem"],
        )

    def test_handles_empty_whitespace_and_max_chars(self) -> None:
        """Ca biên: chuỗi rỗng, toàn khoảng trắng và giới hạn `max_chars`."""
        self.assertEqual(tokenize_technical_text(""), [])
        self.assertEqual(tokenize_technical_text("   \n\t  "), [])
        self.assertEqual(
            tokenize_technical_text("NestJS Docker Kubernetes", max_chars=13),
            ["nestjs", "docker"],
        )
        # `max_chars <= 0` không cắt chuỗi.
        self.assertEqual(
            tokenize_technical_text("NestJS Docker", max_chars=0),
            ["nestjs", "docker"],
        )


# Kiểm thử lớp dữ liệu bất biến `SparseVectorData`.
class SparseVectorDataTests(unittest.TestCase):
    """Kiểm thử thuộc tính rỗng và ràng buộc độ dài của vector thưa."""

    def test_is_empty_property(self) -> None:
        """Vector rỗng trả `is_empty=True`, có phần tử trả `False`."""
        self.assertTrue(SparseVectorData(indices=[], values=[]).is_empty)
        self.assertFalse(SparseVectorData(indices=[1], values=[1.0]).is_empty)

    def test_raises_value_error_on_mismatched_lengths(self) -> None:
        """Lệch độ dài giữa `indices` và `values` phải báo `ValueError`."""
        with self.assertRaises(ValueError):
            SparseVectorData(indices=[1, 2], values=[1.0])


# Kiểm thử hàm băm tất định `token_to_index`.
class TokenToIndexTests(unittest.TestCase):
    """Kiểm thử tính tất định, miền giá trị 31-bit và khả năng phân biệt."""

    def test_deterministic_and_within_31bit_range(self) -> None:
        """Cùng token luôn ra đúng 1 số nguyên 31-bit không âm."""
        idx_cpp_1 = token_to_index("c++")
        idx_cpp_2 = token_to_index("c++")
        self.assertEqual(idx_cpp_1, idx_cpp_2)
        self.assertGreaterEqual(idx_cpp_1, 0)
        self.assertLessEqual(idx_cpp_1, 0x7FFFFFFF)

    def test_distinguishes_similar_tech_tokens(self) -> None:
        """Các thuật ngữ dễ lẫn như `c++`, `c#`, `.net` ra chỉ số khác nhau."""
        idx_cpp = token_to_index("c++")
        idx_csharp = token_to_index("c#")
        idx_dotnet = token_to_index(".net")
        self.assertEqual(len({idx_cpp, idx_csharp, idx_dotnet}), 3)


# Kiểm thử hàm tạo chuỗi truy vấn từ khóa `build_sparse_query_text`.
class BuildSparseQueryTextTests(unittest.TestCase):
    """Kiểm thử ghép nhãn, khử trùng trích dẫn JD và cắt độ dài."""

    def test_merges_label_and_cleans_quote_whitespace(self) -> None:
        """Gộp khoảng trắng, xuống dòng thừa trong `jd_quote` và nối nhãn."""
        self.assertEqual(
            build_sparse_query_text("Apache Kafka", "  Xây dựng\n  Kafka  "),
            "Apache Kafka Xây dựng Kafka",
        )

    def test_skips_duplicate_quote_ignoring_case(self) -> None:
        """Trích dẫn trùng nhãn (khác hoa/thường) chỉ giữ đúng 1 lần."""
        self.assertEqual(
            build_sparse_query_text("Kafka", "   kafka  "),
            "Kafka",
        )

    def test_truncates_long_quote_and_handles_empty_inputs(self) -> None:
        """Cắt `jd_quote` tối đa 300 ký tự và trả rỗng khi đầu vào trắng."""
        long_quote = "a" * 450
        self.assertEqual(
            build_sparse_query_text("ClickHouse", long_quote),
            f"ClickHouse {'a' * 300}",
        )
        self.assertEqual(build_sparse_query_text("   ", None), "")


# Kiểm thử toàn bộ hành vi của `BM25SparseEncoder`.
class BM25SparseEncoderTests(unittest.TestCase):
    """Kiểm thử toàn diện bộ mã hóa `BM25SparseEncoder`."""

    def test_encode_passages_empty_and_mixed_empty_docs(self) -> None:
        """Kho rỗng, toàn tài liệu rỗng hoặc lẫn tài liệu rỗng không chia 0."""
        encoder = BM25SparseEncoder()
        self.assertEqual(encoder.encode_passages([]), [])

        all_empty = encoder.encode_passages([{"title": ""}, {"title": "   "}])
        self.assertEqual(len(all_empty), 2)
        self.assertTrue(all(vec.is_empty for vec in all_empty))

        mixed = encoder.encode_passages([{"title": ""}, {"title": "Python"}])
        self.assertTrue(mixed[0].is_empty)
        self.assertFalse(mixed[1].is_empty)

    def test_encode_passages_matches_bm25_tf_formula_and_sorted_indices(
        self,
    ) -> None:
        """Khớp công thức TF BM25 và bảo đảm `indices` tăng dần, duy nhất."""
        encoder = BM25SparseEncoder(k1=1.5, b=0.75)
        # 1 tài liệu chỉ có title="Python" -> tf=3, doc_len=3, avgdl=3.
        # Công thức: (3 * (1.5 + 1)) / (3 + 1.5 * 1) = 7.5 / 4.5 = 5 / 3.
        vecs = encoder.encode_passages([{"title": "Python"}])
        self.assertEqual(len(vecs), 1)
        self.assertEqual(vecs[0].indices, [token_to_index("python")])
        self.assertAlmostEqual(vecs[0].values[0], 5.0 / 3.0, places=6)

    def test_field_weights_title_outranks_keywords_and_summary(self) -> None:
        """`title` (x3) > `keywords` (x2) > `content_summary` (x1) cùng dài."""
        encoder = BM25SparseEncoder()
        records = [
            {
                "title": "Apache Kafka",
                "content_summary": "distributed streaming",
            },
            {
                "title": "Streaming Guide",
                "content_summary": "apache kafka",
            },
        ]
        vecs = encoder.encode_passages(records)
        kafka_idx = token_to_index("kafka")

        for vec in vecs:
            self.assertEqual(vec.indices, sorted(set(vec.indices)))
            self.assertEqual(len(vec.indices), len(vec.values))

        score_title = dict(zip(vecs[0].indices, vecs[0].values))[kafka_idx]
        score_summary = dict(zip(vecs[1].indices, vecs[1].values))[kafka_idx]
        self.assertGreater(score_title, score_summary)

    def test_supports_camel_case_fields_and_keywords_list(self) -> None:
        """Đọc được `providerName`/`relevanceNote`/`contentSummary` và list."""
        encoder = BM25SparseEncoder()
        vecs = encoder.encode_passages(
            [
                {
                    "title": "gRPC Guide",
                    "keywords": ["gRPC", "Protobuf"],
                    "providerName": "CNCF",
                    "relevanceNote": "RPC hiệu năng cao",
                    "contentSummary": "HTTP/2 streaming",
                }
            ]
        )
        idx_set = set(vecs[0].indices)
        for tok in ("grpc", "protobuf", "cncf", "hieu", "http/2", "streaming"):
            self.assertIn(token_to_index(tok), idx_set)

    def test_encode_query_filters_stopwords_dedups_and_keeps_domain(
        self,
    ) -> None:
        """Lọc stopword Anh-Việt, khử trùng từ lặp và giữ từ chuyên ngành."""
        encoder = BM25SparseEncoder()
        q_vec = encoder.encode_query(
            "Kinh nghiệm ClickHouse ClickHouse OLAP và Data Modeling C++"
        )

        # Từ chuyên ngành & ký tự kỹ thuật được giữ lại, không bị lặp.
        for tok in ("clickhouse", "olap", "data", "modeling", "c++"):
            self.assertIn(token_to_index(tok), q_vec.indices)
        # Từ ngữ pháp và khuôn mẫu JD (cả có dấu lẫn không dấu) bị loại.
        for stop in ("kinh", "nghiệm", "nghiem", "và", "va"):
            self.assertNotIn(token_to_index(stop), q_vec.indices)

        self.assertEqual(q_vec.indices, sorted(set(q_vec.indices)))
        self.assertEqual(q_vec.values, [1.0] * len(q_vec.indices))

    def test_encode_query_edge_cases_empty_all_stopwords_and_long_text(
        self,
    ) -> None:
        """Chuỗi rỗng/toàn stopword trả rỗng; chuỗi > 400 ký tự bị cắt."""
        encoder = BM25SparseEncoder()
        self.assertTrue(encoder.encode_query("").is_empty)
        self.assertTrue(encoder.encode_query("   \n\t ").is_empty)
        self.assertTrue(
            encoder.encode_query("Kinh nghiệm và kỹ năng làm việc").is_empty
        )

        # Từ khóa đứng sau vị trí ký tự thứ 400 phải bị cắt bỏ.
        long_text = ("kafka " * 80) + "clickhouse"
        q_vec = encoder.encode_query(long_text)
        self.assertIn(token_to_index("kafka"), q_vec.indices)
        self.assertNotIn(token_to_index("clickhouse"), q_vec.indices)


if __name__ == "__main__":
    unittest.main()
