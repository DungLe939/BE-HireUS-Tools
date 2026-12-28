from __future__ import annotations
import re
import unicodedata

from dataclasses import dataclass
import zlib

from collections import Counter
from typing import Any, Mapping, Protocol, Sequence

# Hàm hỗ trợ bỏ dấu tiếng việt
def _format_vi(token: str) -> str:
    """
    Des: Hàm hỗ trợ bỏ dấu tiếng việt. (format lại).

    Input: "Tôi tên là Dũng"
    Output: "Toi ten la Dung"
    """
    # Xử lý riêng chứ 'đ' vì unicode coi 'đ' là tên riêng
    replaced = token.replace("đ", "d").replace("Đ", "D")

    # Xử lý dấu
    decomposed = unicodedata.normalize("NFD", replaced)

    # Result
    cleaned_text = "".join(
        ch for ch in decomposed if
        unicodedata.category(ch) != "Mn"
    )

    return cleaned_text

# Regex
ROUGH_SPLIT_REGEX = re.compile(r"[\s,;:!?()\[\]{}\"'<>|]+")

# Hàm hỗ trợ để clean piece
def _clean_piece(raw_piece: str) -> str:

    # Làm sạch ở 2 đầu
    piece = raw_piece.rstrip(".-/").lstrip("-/")

    # Xử lý dấu . ở đầu
    if piece.startswith("."):
        after_dots = piece.lstrip(".")
        if after_dots and after_dots[0].isalpha():
            piece = f".{after_dots}"
        else:
            piece = after_dots
    
    # Nếu là rỗng hoặc kí tự
    if not piece or not any(ch.isalnum() for ch in piece):
        return ""

    # Trả kết quả
    return piece

# Hàm hỗ trợ tách ra thành các regex
def tokenize_technical_text(
    text: str,
    max_chars: int | None = None,
    include_ascii_folded: bool = True,
) -> list[str]:
    """
    Tách văn bản kỹ thuật thành danh sách token cho tìm kiếm từ khóa.

    Tham số:
        text: Chuỗi đầu vào
        max_chars: Cắt tối đa số ký tự đầu nếu đặt > 0 (tránh chuỗi quá dài).
        include_ascii_folded:
            True: Có thêm bản không dấu (default)

    Ví dụ:
        Input : "Kinh nghiệm C++, C#., .NET, Node.js và CI/CD"
        Output: ["kinh", "nghiệm", "nghiem", "c++", "c#", ".net",
                 "node.js", "và", "va", "ci/cd"]
    """

    # Xử lý case rỗng
    if not text or not text.strip():
        return []

    # Chỉ cắt khi qua limit
    if max_chars is not None and max_chars > 0:
        text = text[:max_chars]

    # Chuẩn hoá về NFC
    normalized = unicodedata.normalize("NFC", text).lower().strip()

    # Tách theo regex
    raw_pieces = ROUGH_SPLIT_REGEX.split(normalized)

    # Tiến hành lọc theo từng token
    tokens: list[str] = []

    for raw_piece in raw_pieces:
        piece = _clean_piece(raw_piece)
        if not piece:
            continue

        # Gom cụm gốc và các phần con sau `/`
        candidates = [piece]
        if "/" in piece:
            for raw_sub in piece.split("/"):
                sub = _clean_piece(raw_sub)
                if len(sub) >= 2:
                    candidates.append(sub)

        # Thêm từng ứng viên
        seen_in_piece: set[str] = set()
        for candidate in candidates:
            
            # Nếu chưa có thì thêm vào candidate
            if candidate not in seen_in_piece:
                seen_in_piece.add(candidate)
                tokens.append(candidate)

            # Case bật không dấu
            if include_ascii_folded:
                folded = _format_vi(candidate)
                if folded and folded not in seen_in_piece:
                    seen_in_piece.add(folded)
                    tokens.append(folded)

    # Trả kết quả
    return tokens

# Khởi tạo dataclass 
@dataclass(frozen=True)
class SparseVectorData:
    """
    Lưu biểu diễn vector thưa
    """

    # Chỉ số (index)
    indices: list[int]
    # Trọng số (value)
    values: list[float]

    # Hàm check khi init
    def __post_init__(self) -> None:
        if len(self.indices) != len(self.values):
            raise ValueError(
                "indices và values của SparseVectorData phải cùng độ dài."
            )

    # Tạo phương thức kiểm tra rỗng hay không
    @property
    def is_empty(self) -> bool:
        return len(self.indices) == 0

# Băm token thành 31 bit
def token_to_index(token: str) -> int:
    """
    Des: Biến một token string thành một con số
    Input: "Hello"
    Output: 19283
    """
    return zlib.crc32(token.encode("utf-8")) & 0x7FFFFFFF

# Hàm build query
def build_sparse_query_text(
    label: str,
    jd_quote: str | None = None
) -> str:
    """
    Des: Ghép tên kỹ năng và ngữ cảnh từ JD thành truy vấn từ khóa tự nhiên.
    Input:
        label = "Apache Kafka"
        jd_quote = "Experience with distributed messaging systems"
    Output:
        "Apache Kafka Experience with distributed messaging systems"
    """

    # Xử lý label
    cleaned_label = (label or "").strip()

    # Đưa label vào parts
    parts = [cleaned_label] if cleaned_label else []

    # Gom khoảng trắng thừa và giới hạn 300 ký tự đầu
    if jd_quote and jd_quote.strip():
        cleaned_quote = " ".join(jd_quote.split())[:300]

        # Nếu quote và label trùng thì lấy 1 thôi
        if cleaned_label.lower() != cleaned_quote.lower():
            parts.append(cleaned_quote)

    # Join lại part build raw query
    return " ".join(parts)

# Xây dựng các stopwords
DEFAULT_QUERY_STOPWORDS: frozenset[str] = frozenset(
    {
        # Từ ngữ pháp tiếng Anh (chuẩn Lucene/NLTK).
        "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
        "in", "is", "of", "on", "or", "that", "the", "this", "to", "with",
        # Từ ngữ pháp tiếng Việt (có dấu + bản bỏ dấu).
        "và", "va", "với", "voi", "của", "cua", "cho", "trong", "tại", "tai",
        "về", "ve", "các", "cac", "những", "nhung", "một", "mot", "có", "co",
        "là", "la", "được", "duoc", "để", "de", "từ", "tu", "theo", "trên",
        "tren", "khi", "hoặc", "hoac", "như", "nhu",

        "advanced", "basic", "build", "building", "experience", "familiar",
        "good", "knowledge", "skill", "skills", "strong", "understanding",
        "use", "using", "work", "working",

        "biết", "biet", "hiểu", "hieu", "kinh", "nghiệm", "nghiem",
        "yêu", "yeu", "cầu", "cau", "kỹ", "ky", "năng", "nang",
        "làm", "lam", "việc", "viec", "sử", "su", "dụng", "dung",
    }
)

# Khai báo protocol SparseEncoder
class SparseEncoderProtocol(Protocol):

    def encode_passages(
        self,
        records: Sequence[Mapping[str, Any]],
    ) -> list[SparseVectorData]:
        """Mã hóa hàng loạt bản ghi tài liệu thành danh sách vector thưa."""
        ...

    def encode_query(self, text: str) -> SparseVectorData:
        """Mã hóa chuỗi truy vấn kỹ năng thành một vector thưa."""
        ...


# Xây dựng BM25
class BM25SparseEncoder:

    # Trọng số từng trường
    FIELD_WEIGHTS: tuple[tuple[str, int], ...] = (
        ("title", 3),
        ("keywords", 2),
        ("provider_name", 1),
        ("relevance_note", 1),
        ("content_summary", 1),
    )

    # Khởi tạo
    def __init__(
        self,
        k1: float = 1.5,
        b: float = 0.75,
        include_ascii_folded: bool = True,
        stopwords: frozenset[str] = DEFAULT_QUERY_STOPWORDS,
    ) -> None:
        self.k1 = float(k1)
        self.b = float(b)
        self.include_ascii_folded = include_ascii_folded
        self.stopwords = stopwords

    # Trích xuất text từ field
    def _extract_field_text(
        self,
        record: Mapping[str, Any],
        field_name: str,
    ) -> str:
        """
        Des:
            Trích xuất giá trị của một trường trong record và chuyển
            thành chuỗi văn bản.

        Input:
            record = {
                "keywords": ["Python", "Django", "Backend"]
            }
            field_name = "keywords"

        Output:
            "Python Django Backend"
        """

        # Ta đi xử lý cả camelCase bên backend
        camel_aliases = {
            "provider_name": "providerName",
            "relevance_note": "relevanceNote",
            "content_summary": "contentSummary",
        }

        # Lấy dữ liệu từ field
        raw = record.get(field_name)

        # Nếu không lấy được thì fallback thử về camelCase
        if not raw and field_name in camel_aliases:
            raw = record.get(camel_aliases[field_name])
        
        # Xử lý edge case
        if raw is None:
            return ""
        
        # Chuyển các phần tử thành text
        if isinstance(raw, (list, tuple, set)):
            return " ".join(str(item) for item in raw if str(item).strip())
        
        return str(raw)

    # Đếm tần suất theo chỉ số băm và tổng độ dài.
    def _count_record_indices(
        self,
        record: Mapping[str, Any],
    ) -> tuple[Counter[int], int]:
        """
        Desc:
            Đếm tần suất có trọng số của các token trong một bản ghi.
            Chuyển token thành index, tính tổng số token có trọng số.

        Input:
            record = {
                "title": "Python",
                "keywords": "Python Django",
                "content_summary": "Backend"
            }

        Output:
            (
                Counter({
                    hash("python") : 5,  # 3 (title) + 2 (keywords)
                    hash("django") : 2,  # 2 (keywords)
                    hash("backend"): 1   # 1 (content_summary)
                }),
                8  # Tổng tần suất có trọng số
            )
        """
        
        # Khởi tạo Counter để lưu tần suất theo index
        counts: Counter[int] = Counter()

        # Duyệt qua từng field và trọng số tương ứng
        for field_name, weight in self.FIELD_WEIGHTS:

            # Trích xuất text từ field
            field_text = self._extract_field_text(record, field_name)

            # Bỏ qua field rỗng
            if not field_text.strip():
                continue

            # Tokenize nội dung của field
            tokens = tokenize_technical_text(
                field_text,
                include_ascii_folded=self.include_ascii_folded,
            )

            # Hash token thành index và cộng dồn trọng số
            for token in tokens:
                counts[token_to_index(token)] += weight

        # Trả về tần suất và tổng độ dài có trọng số
        return counts, sum(counts.values())

    # Mã hóa danh sách tài liệu thành sparse vectors
    def encode_passages(
        self,
        records: Sequence[Mapping[str, Any]],
    ) -> list[SparseVectorData]:
        """
        Des:
            Mã hóa danh sách tài liệu thành sparse vectors bằng cách
            tính trọng số TF theo BM25 và chuẩn hóa độ dài tài liệu.

        Input:
            records = [
                {"title": "Python"}
            ]

        Output:
            [
                SparseVectorData(
                    indices=[token_to_index("python")],
                    values=[1.5714]
                )
            ]
        """

        # Xử lý edge case khi danh sách tài liệu rỗng
        if not records:
            return []

        # Tính tần suất token và độ dài của từng tài liệu
        doc_stats = [
            self._count_record_indices(rec) for rec in records
        ]

        # Tính tổng độ dài của toàn bộ tài liệu
        total_len = sum(doc_len for _, doc_len in doc_stats)

        # Tính độ dài trung bình của tài liệu (Average Document Length)
        avgdl = total_len / len(records)

        # Xử lý edge case khi toàn bộ tài liệu đều rỗng
        # Tránh lỗi chia cho 0 khi tính BM25
        if avgdl <= 0.0:
            return [
                SparseVectorData(indices=[], values=[])
                for _ in records
            ]

        # Khởi tạo danh sách lưu sparse vectors
        vectors: list[SparseVectorData] = []

        # Duyệt qua thống kê của từng tài liệu
        for counts, doc_len in doc_stats:

            # Xử lý edge case khi tài liệu không chứa token
            if not counts:
                vectors.append(
                    SparseVectorData(indices=[], values=[])
                )
                continue

            # Tính thành phần chuẩn hóa độ dài trong công thức BM25
            denom_base = self.k1 * (
                1.0 - self.b + self.b * (doc_len / avgdl)
            )

            # Khởi tạo danh sách index và trọng số tương ứng
            indices: list[int] = []
            values: list[float] = []

            # Duyệt qua các index theo thứ tự tăng dần
            for idx, tf in sorted(counts.items()):

                # Tính mẫu số trong công thức BM25 TF
                denom = tf + denom_base

                # Tính trọng số TF đã chuẩn hóa theo BM25
                score = (
                    (tf * (self.k1 + 1.0)) / denom
                    if denom > 0
                    else 0.0
                )

                # Lưu index và trọng số tương ứng
                indices.append(idx)
                values.append(score)

            # Tạo sparse vector cho tài liệu hiện tại
            vectors.append(
                SparseVectorData(indices=indices, values=values)
            )

        # Trả về danh sách sparse vectors
        return vectors

    # Mã hóa truy vấn thành sparse vector
    def encode_query(self, text: str) -> SparseVectorData:
        """
        Des:
            Mã hóa chuỗi truy vấn thành sparse vector

        Input:
            text = "Python Python Django"

        Output:
            SparseVectorData(
                indices=sorted([
                    token_to_index("python"),
                    token_to_index("django")
                ]),
                values=[1.0, 1.0]
            )
        """

        # Tokenize truy vấn và giới hạn tối đa 400 ký tự
        tokens = tokenize_technical_text(
            text,
            max_chars=400,
            include_ascii_folded=self.include_ascii_folded,
        )

        # Loại bỏ các stopword không cần thiết
        kept = [
            tok for tok in tokens if tok not in self.stopwords
        ]

        # Xử lý edge case khi không còn token hợp lệ
        if not kept:
            return SparseVectorData(indices=[], values=[])

        # Hash token thành index, loại bỏ trùng lặp và sắp xếp
        indices = sorted({
            token_to_index(tok) for tok in kept
        })

        # Gán trọng số bằng 1.0 cho mỗi index của query
        values = [1.0] * len(indices)

        # Trả về sparse vector của query
        return SparseVectorData(indices=indices, values=values)