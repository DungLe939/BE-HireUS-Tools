"""Tokenizer kỹ thuật và bộ mã hóa BM25 SparseVector cho Qdrant Hybrid."""

# Cho phép dùng type hint hiện đại (ví dụ `int | None`, `list[str]`) mà Python
# không đánh giá ngay lúc import module.
from __future__ import annotations

# Nhóm thư viện chuẩn Python (không dùng thư viện ngoài để unittest chạy ngay
# trên mọi máy mà không cần cài `qdrant-client` hay `rank-bm25`).
from collections import Counter  # Đếm tần suất có trọng số theo index băm.
from dataclasses import dataclass  # Tự sinh lớp dữ liệu bất biến cho vector.
import re  # Regex tách thô theo khoảng trắng và dấu câu vỏ ngoài.
from typing import (  # Khai báo kiểu tĩnh và giao diện trừu tượng.
    Any,
    Mapping,
    Protocol,
    Sequence,
)
import unicodedata  # Chuẩn hóa NFC/NFD và bỏ dấu tiếng Việt.
import zlib  # Cung cấp `crc32` băm token tất định (khác `hash()` ngẫu nhiên).


# Hàm nội bộ hỗ trợ bỏ dấu tiếng Việt để khớp truy vấn gõ thiếu dấu.
def _format_vi(token: str) -> str:
    """Chuyển chuỗi tiếng Việt có dấu về dạng chữ không dấu.

    Input: "Tôi tên là Dũng"
    Output: "Toi ten la Dung"
    """
    # Xử lý riêng chữ 'đ'/'Đ' vì Unicode coi đây là ký tự gốc riêng biệt,
    # không phải chữ 'd' ghép kèm dấu phụ.
    replaced = token.replace("đ", "d").replace("Đ", "D")

    # Tách dấu thanh/dấu mũ ra khỏi chữ cái gốc theo chuẩn Unicode NFD.
    decomposed = unicodedata.normalize("NFD", replaced)

    # Giữ lại mọi ký tự không thuộc nhóm dấu phụ ('Mn' = Nonspacing Mark).
    cleaned_text = "".join(
        ch for ch in decomposed
        if unicodedata.category(ch) != "Mn"
    )

    return cleaned_text


# Regex tách thô theo khoảng trắng và dấu câu vỏ ngoài.
# Cố ý KHÔNG đưa `.`, `+`, `#`, `/`, `-` vào lớp ký tự này để giữ nguyên
# các thuật ngữ kỹ thuật như `.net`, `c++`, `c#`, `node.js`, `ci/cd`.
ROUGH_SPLIT_REGEX = re.compile(r"[\s,;:!?()\[\]{}\"'<>|]+")


# Hàm nội bộ làm sạch dấu câu thừa ở hai đầu mỗi mảnh sau khi tách thô.
def _clean_piece(raw_piece: str) -> str:
    """Gọt ký tự nối thừa ở đầu/cuối token nhưng vẫn bảo toàn `.net`."""
    # Gọt dấu câu thừa ở bên phải (`c#.` -> `c#`) và bên trái (`-docker`).
    piece = raw_piece.rstrip(".-/").lstrip("-/")

    # Xử lý riêng dấu `.` ở đầu: giữ đúng 1 dấu chấm nếu theo sau là chữ cái
    # (ví dụ `..net` -> `.net`), ngược lại bỏ hết (`...5` -> `5`).
    if piece.startswith("."):
        after_dots = piece.lstrip(".")
        if after_dots and after_dots[0].isalpha():
            piece = f".{after_dots}"
        else:
            piece = after_dots

    # Loại bỏ mảnh rỗng hoặc chỉ toàn ký hiệu không có chữ/số nào.
    if not piece or not any(ch.isalnum() for ch in piece):
        return ""

    return piece


# Hàm tách văn bản kỹ thuật song ngữ Anh-Việt thành danh sách token.
def tokenize_technical_text(
    # Chuỗi văn bản cần tách token (nhãn, trích dẫn JD hoặc nội dung tài liệu).
    text: str,
    # Cắt tối đa số ký tự đầu nếu > 0 để tránh đầu vào quá dài làm chậm regex.
    max_chars: int | None = None,
    # True: sinh kèm bản bỏ dấu tiếng Việt (khớp cả JD gõ thiếu dấu).
    include_ascii_folded: bool = True,
) -> list[str]:
    """Tách văn bản kỹ thuật thành danh sách token cho tìm kiếm từ khóa.

    Tham số:
        text: Chuỗi đầu vào.
        max_chars: Cắt tối đa số ký tự đầu nếu đặt > 0 (tránh chuỗi quá dài).
        include_ascii_folded: True sẽ thêm bản không dấu (mặc định).

    Ví dụ:
        Input : "Kinh nghiệm C++, C#., .NET, Node.js và CI/CD"
        Output: ["kinh", "nghiệm", "nghiem", "c++", "c#", ".net",
                 "node.js", "và", "va", "ci/cd", "ci", "cd"]
    """
    # Chặn sớm đầu vào rỗng hoặc toàn khoảng trắng để không sinh token giả.
    if not text or not text.strip():
        return []

    # Chỉ cắt đầu chuỗi khi người gọi chỉ định giới hạn dương rõ ràng.
    if max_chars is not None and max_chars > 0:
        text = text[:max_chars]

    # Chuẩn hóa về NFC (tránh lệch NFD của macOS) và đưa về chữ thường.
    normalized = unicodedata.normalize("NFC", text).lower().strip()

    # Tách thô theo khoảng trắng và dấu câu vỏ ngoài.
    raw_pieces = ROUGH_SPLIT_REGEX.split(normalized)

    # Danh sách token đầu ra tích lũy qua từng mảnh đã làm sạch.
    tokens: list[str] = []

    for raw_piece in raw_pieces:
        piece = _clean_piece(raw_piece)
        if not piece:
            continue

        # Giữ cụm gốc (`ci/cd`, `aws/gcp`), đồng thời tách thêm các phần con
        # quanh dấu `/` nếu đủ dài (>= 2 ký tự) tránh sót khi hỏi riêng `aws`.
        candidates = [piece]
        if "/" in piece:
            for raw_sub in piece.split("/"):
                sub = _clean_piece(raw_sub)
                if len(sub) >= 2:
                    candidates.append(sub)

        # Khử trùng ngay trong phạm vi 1 mảnh để tránh nhân đôi token vô ích.
        seen_in_piece: set[str] = set()
        for candidate in candidates:
            if candidate not in seen_in_piece:
                seen_in_piece.add(candidate)
                tokens.append(candidate)

            # Nếu bật chế độ không dấu và bản bỏ dấu thực sự khác bản gốc thì
            # bổ sung thêm để khớp cả truy vấn tiếng Việt gõ thiếu dấu.
            if include_ascii_folded:
                folded = _format_vi(candidate)
                if folded and folded not in seen_in_piece:
                    seen_in_piece.add(folded)
                    tokens.append(folded)

    return tokens


# `@dataclass(frozen=True)` tự sinh __init__/__eq__ và khóa bất biến để
# vector thưa không bị sửa nhầm giữa bước mã hóa và bước upsert vào Qdrant.
@dataclass(frozen=True)
class SparseVectorData:
    """Lưu biểu diễn vector thưa gồm cặp mảng `indices` và `values`."""

    # Danh sách chỉ số nguyên dương đã băm từ token (không trùng, tăng dần).
    indices: list[int]
    # Trọng số tương ứng với từng chỉ số trong `indices`.
    values: list[float]

    # `__post_init__` tự chạy ngay sau `__init__` để chặn dữ liệu lệch độ dài.
    def __post_init__(self) -> None:
        if len(self.indices) != len(self.values):
            raise ValueError(
                "indices và values của SparseVectorData phải cùng độ dài."
            )

    # `@property` cho phép kiểm tra vector rỗng như thuộc tính `vec.is_empty`.
    @property
    def is_empty(self) -> bool:
        """Trả True khi không còn token hợp lệ nào trong vector thưa."""
        return len(self.indices) == 0


# Băm token thành số nguyên dương 31-bit tất định cho Qdrant SparseVector.
def token_to_index(token: str) -> int:
    """Biến một token chuỗi thành chỉ số nguyên 31-bit không âm, tất định.

    Không dùng `hash()` mặc định của Python vì giá trị đổi ngẫu nhiên theo
    `PYTHONHASHSEED` giữa các lần khởi động server. Mặt nạ `& 0x7FFFFFFF`
    giữ kết quả trong đoạn [0, 2^31 - 1], tương thích kiểu `u32` của Qdrant.

    Input: "Hello"
    Output: số nguyên cố định từ CRC32 (0..2147483647)
    """
    return zlib.crc32(token.encode("utf-8")) & 0x7FFFFFFF


# Ghép tên kỹ năng và trích dẫn JD thành chuỗi truy vấn tự nhiên cho Sparse.
def build_sparse_query_text(
    # Nhãn yêu cầu còn thiếu (ví dụ "Apache Kafka").
    label: str,
    # Trích dẫn ngữ cảnh từ JD (tùy chọn); không trộn mã nội bộ `SPEC_*`.
    jd_quote: str | None = None,
) -> str:
    """Ghép tên kỹ năng và ngữ cảnh từ JD thành truy vấn từ khóa tự nhiên.

    Input:
        label = "Apache Kafka"
        jd_quote = "Experience with distributed messaging systems"
    Output:
        "Apache Kafka Experience with distributed messaging systems"
    """
    cleaned_label = (label or "").strip()

    # Khởi tạo mảng phần tử với nhãn gốc nếu không rỗng.
    parts = [cleaned_label] if cleaned_label else []

    # Gom khoảng trắng thừa/xuống dòng và cắt tối đa 300 ký tự đầu trích dẫn
    # để tránh truy vấn BM25 quá dài làm loãng trọng số từ khóa chính.
    if jd_quote and jd_quote.strip():
        cleaned_quote = " ".join(jd_quote.split())[:300]

        # Bỏ qua nếu trích dẫn trùng hệt nhãn (không phân biệt hoa/thường).
        if cleaned_label.lower() != cleaned_quote.lower():
            parts.append(cleaned_quote)

    return " ".join(parts)


# Tập từ dừng (stopword) dùng lọc ở truy vấn BM25 để tránh khớp rác các từ
# ngữ pháp hoặc khuôn mẫu JD (kèm cả bản bỏ dấu vì `include_ascii_folded`).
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
        # Động từ / từ mô tả khuôn mẫu hay xuất hiện trong JD tiếng Anh.
        "advanced", "basic", "build", "building", "experience", "familiar",
        "good", "knowledge", "skill", "skills", "strong", "understanding",
        "use", "using", "work", "working",
        # Từ mô tả khuôn mẫu hay xuất hiện trong JD tiếng Việt (đủ cả 2 dạng).
        "biết", "biet", "hiểu", "hieu", "kinh", "nghiệm", "nghiem",
        "yêu", "yeu", "cầu", "cau", "kỹ", "ky", "năng", "nang",
        "làm", "lam", "việc", "viec", "sử", "su", "dụng", "dung",
    }
)


# `Protocol` đóng vai trò giao diện trừu tượng (giống interface TS/Java) giúp
# tách rời `SkillGapRetriever` khỏi cài đặt cụ thể khi viết unit test mock.
class SparseEncoderProtocol(Protocol):
    """Giao diện bộ mã hóa vector thưa cho luồng nạp và luồng truy vấn."""

    def encode_passages(
        self,
        # Danh sách bản ghi tài liệu đọc từ `verified_resources.json`.
        records: Sequence[Mapping[str, Any]],
    ) -> list[SparseVectorData]:
        """Mã hóa hàng loạt bản ghi tài liệu thành danh sách vector thưa."""
        ...

    def encode_query(self, text: str) -> SparseVectorData:
        """Mã hóa chuỗi truy vấn kỹ năng thành một vector thưa."""
        ...


# Bộ mã hóa TF chuẩn hóa độ dài theo công thức Okapi BM25; phần IDF sẽ do
# Qdrant tự thống kê và nhân lúc truy vấn nhờ cấu hình `Modifier.IDF`.
class BM25SparseEncoder:
    """Chuyển bản ghi tài liệu và truy vấn thành vector thưa tương thích BM25.

    Dùng trọng số trường (`title` x3, `keywords` x2, các trường còn lại x1)
    để tài liệu chính chủ thắng các danh sách tổng hợp dài chỉ nhắc thoáng qua.
    """

    # Bảng ánh xạ `(tên trường snake_case, hệ số nhân tần suất token)`.
    # Ví dụ: từ `python` xuất hiện 1 lần ở `title` và 1 lần ở `keywords` sẽ
    # được cộng dồn tf = 3 + 2 = 5.
    FIELD_WEIGHTS: tuple[tuple[str, int], ...] = (
        ("title", 3),
        ("keywords", 2),
        ("provider_name", 1),
        ("relevance_note", 1),
        ("content_summary", 1),
    )

    # Khởi tạo tham số BM25 và cấu hình tokenizer/stopword cho encoder.
    def __init__(
        self,
        # Tham số bão hòa tần suất từ `k1` (mặc định 1.5 theo chuẩn Okapi).
        k1: float = 1.5,
        # Tham số chuẩn hóa độ dài tài liệu `b` trong [0, 1] (mặc định 0.75).
        b: float = 0.75,
        # True: sinh thêm token tiếng Việt bỏ dấu khi tách từ.
        include_ascii_folded: bool = True,
        # Tập từ dừng dùng lọc ở `encode_query` để giảm khớp rác.
        stopwords: frozenset[str] = DEFAULT_QUERY_STOPWORDS,
    ) -> None:
        self.k1 = float(k1)
        self.b = float(b)
        self.include_ascii_folded = include_ascii_folded
        self.stopwords = stopwords

    # Trích xuất và chuyển đổi giá trị một trường bản ghi sang chuỗi văn bản.
    def _extract_field_text(
        self,
        # Bản ghi tài liệu dạng snake_case (JSON) hoặc camelCase (API payload).
        record: Mapping[str, Any],
        # Tên trường gốc dạng snake_case theo `FIELD_WEIGHTS`.
        field_name: str,
    ) -> str:
        """Trích xuất giá trị trường trong `record` và chuyển thành chuỗi.

        Input:
            record = {"keywords": ["Python", "Django", "Backend"]}
            field_name = "keywords"
        Output:
            "Python Django Backend"
        """
        # Ánh xạ tương ứng cho các trường có thể ở dạng camelCase phía API.
        camel_aliases = {
            "provider_name": "providerName",
            "relevance_note": "relevanceNote",
            "content_summary": "contentSummary",
        }

        # Đọc khóa snake_case trước; nếu thiếu/rỗng thì thử khóa camelCase.
        raw = record.get(field_name)
        if not raw and field_name in camel_aliases:
            raw = record.get(camel_aliases[field_name])

        # Chặn trường hợp giá trị là `None` để không biến thành chuỗi "None".
        if raw is None:
            return ""

        # Trường dạng danh sách (như `keywords`) được nối lại bằng dấu cách.
        if isinstance(raw, (list, tuple, set)):
            return " ".join(str(item) for item in raw if str(item).strip())

        return str(raw)

    # Đếm tần suất có trọng số theo chỉ số băm và tính tổng độ dài tài liệu.
    def _count_record_indices(
        self,
        # Bản ghi tài liệu cần đếm tần suất token theo từng trường.
        record: Mapping[str, Any],
    ) -> tuple[Counter[int], int]:
        """Đếm tần suất có trọng số theo index băm và tổng độ dài tài liệu.

        Input:
            record = {
                "title": "Python",
                "keywords": "Python Django",
                "content_summary": "Backend",
            }
        Output:
            (Counter({idx("python"): 5, idx("django"): 2, idx("backend"): 1}),
             8)
        """
        # `Counter` tự gom trùng `index` nếu nhiều token hoặc nhiều trường
        # cùng ánh xạ về một chỉ số băm.
        counts: Counter[int] = Counter()

        # Duyệt từng trường kèm trọng số nhân tần suất.
        for field_name, weight in self.FIELD_WEIGHTS:
            field_text = self._extract_field_text(record, field_name)
            if not field_text.strip():
                continue

            # Tokenize nội dung trường theo đúng cờ bỏ dấu đã cấu hình.
            tokens = tokenize_technical_text(
                # Nội dung chuỗi văn bản trích từ trường hiện tại.
                field_text,
                # Đồng bộ tùy chọn bỏ dấu tiếng Việt giữa lúc nạp và truy vấn.
                include_ascii_folded=self.include_ascii_folded,
            )

            # Băm token sang index 31-bit và cộng dồn đúng trọng số trường.
            for token in tokens:
                counts[token_to_index(token)] += weight

        # Tổng trọng số toàn bản ghi đóng vai trò `|d|` khi chuẩn hóa độ dài.
        return counts, sum(counts.values())

    # Mã hóa hàng loạt tài liệu thành sparse vectors chứa TF chuẩn hóa BM25.
    def encode_passages(
        self,
        # Danh sách toàn bộ bản ghi cần tính `avgdl` và mã hóa đồng loạt.
        records: Sequence[Mapping[str, Any]],
    ) -> list[SparseVectorData]:
        """Mã hóa danh sách tài liệu thành sparse vectors TF theo BM25.

        Chỉ tính phần TF chuẩn hóa độ dài (chưa nhân IDF); Qdrant sẽ tự nhân
        IDF toàn collection khi cấu hình `Modifier.IDF`.

        Input:
            records = [{"title": "Python"}]
        Output:
            [SparseVectorData(indices=[token_to_index("python")],
                              values=[1.666666...])]
        """
        # Dừng sớm nếu danh sách tài liệu rỗng để tránh chia cho `len == 0`.
        if not records:
            return []

        # Lượt 1: thu thập bảng tần suất và độ dài từng tài liệu.
        doc_stats = [
            self._count_record_indices(rec) for rec in records
        ]

        # Tính độ dài tài liệu trung bình (`avgdl`) trên toàn bộ lô bản ghi.
        total_len = sum(doc_len for _, doc_len in doc_stats)
        avgdl = total_len / len(records)

        # Tránh chia cho 0 nếu toàn bộ bản ghi trong lô đều không có token nào.
        if avgdl <= 0.0:
            return [
                SparseVectorData(indices=[], values=[])
                for _ in records
            ]

        # Lượt 2: tính trọng số BM25 TF cho từng chỉ số duy nhất tăng dần.
        vectors: list[SparseVectorData] = []
        for counts, doc_len in doc_stats:
            if not counts:
                vectors.append(SparseVectorData(indices=[], values=[]))
                continue

            # Thành phần chuẩn hóa độ dài: `k1 * (1 - b + b * |d| / avgdl)`.
            denom_base = self.k1 * (
                1.0 - self.b + self.b * (doc_len / avgdl)
            )

            indices: list[int] = []
            values: list[float] = []

            # Sắp xếp `indices` tăng dần và bảo đảm không có phần tử trùng lặp.
            for idx, tf in sorted(counts.items()):
                denom = tf + denom_base
                score = (
                    (tf * (self.k1 + 1.0)) / denom
                    if denom > 0
                    else 0.0
                )
                indices.append(idx)
                values.append(score)

            vectors.append(SparseVectorData(indices=indices, values=values))

        return vectors

    # Mã hóa câu truy vấn tự nhiên thành sparse vector để gửi sang Qdrant.
    def encode_query(self, text: str) -> SparseVectorData:
        """Mã hóa chuỗi truy vấn thành sparse vector (giá trị 1.0 mỗi index).

        Input:
            text = "Python Python Django"
        Output:
            SparseVectorData(
                indices=sorted([token_to_index("python"),
                                token_to_index("django")]),
                values=[1.0, 1.0],
            )
        """
        # Tách token truy vấn, cắt tối đa 400 ký tự đầu tránh nhiễu/chậm regex.
        tokens = tokenize_technical_text(
            # Chuỗi truy vấn từ khóa tự nhiên từ `build_sparse_query_text`.
            text,
            # Giới hạn độ dài đầu vào tránh truy vấn cực dài làm chậm xử lý.
            max_chars=400,
            # Đồng bộ chuẩn token hóa tiếng Việt với `encode_passages`.
            include_ascii_folded=self.include_ascii_folded,
        )

        # Loại bỏ các từ dừng chung (cả có dấu/không dấu) để chặn khớp rác.
        kept = [tok for tok in tokens if tok not in self.stopwords]
        if not kept:
            return SparseVectorData(indices=[], values=[])

        # Khử trùng index qua set comprehension rồi sắp xếp tăng dần.
        indices = sorted({token_to_index(tok) for tok in kept})

        # Trọng số truy vấn đặt 1.0; Qdrant `Modifier.IDF` sẽ tự nhân IDF sau.
        values = [1.0] * len(indices)

        return SparseVectorData(indices=indices, values=values)
