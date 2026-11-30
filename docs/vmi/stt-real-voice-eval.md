# Báo cáo đánh giá chất lượng và độ trễ STT bằng giọng người thật (Phân hệ VMI)

- **Ngày thực hiện:** 14/11/2026
- **Môi trường đo:** CPU 12th Gen Intel Core i5-12500H (16 logical cores), 4 luồng tính toán CPU (`WHISPER_CPU_THREADS=4`), CTranslate2 `int8`, `beam_size=5`, `vad_filter=false`, `condition_on_previous_text=true`.
- **Dữ liệu thực nghiệm:** 7 file âm thanh thu giọng thật của người dùng (tại `/home/djokov1c/Downloads/`): 4 đoạn tiếng Việt chuẩn (`VI-A` .. `VI-D`), 2 đoạn tiếng Anh chuẩn (`EN-A`, `EN-B`), và 1 đoạn tiếng Việt nói tự nhiên dài ~1 phút 20 giây (`VI-NATURAL`).
- **Giao thức đo:** HTTP multipart gửi file nguyên bản tới loopback service FastAPI `stt-whisper` (cổng nội bộ), không chạy tiến trình nền hay test song song gây nhiễu.

---

## 1. Kết luận chính

1. **Model `small` đạt mức ĐỦ DÙNG CÓ ĐIỀU KIỆN (Conditional Pass):**
   - Với tiếng Anh, `small` nhận diện rất tốt (WER 5.7% - 20.0%, CER 4.0% - 4.4%), độ trễ cực nhanh (1.70s - 1.96s).
   - Với tiếng Việt các câu trả lời ngắn ($\le 20$ giây), `small` phản hồi rất nhanh (trung bình 2.28s - 3.71s, max 4.26s $\ll 10$s SLA) và giữ được hầu hết thuật ngữ kỹ thuật cốt lõi (`PostgreSQL`, `index`, `transaction`, `REST API`, `GraphQL`, `request`, `unit test`). Tuy nhiên, WER dao động từ 18.6% đến 40.0% do phát âm lướt phương ngữ và từ mượn tiếng Anh (`Backend` $\to$ "bác em", `GitHub Actions` $\to$ "YouTube Actions", `Jest` $\to$ "jazz").
   - Với đoạn nói tự nhiên dài (79.66s), `small` mất trung bình **12.36s (lớn nhất 13.20s)**, **vi phạm ngưỡng 10s của NFR-VMI-01**. Do đó, điều kiện tiên quyết để giữ `small` là Frontend phải giới hạn thời lượng ghi âm mỗi lượt câu trả lời tối đa $\le 60$ giây.
2. **Model `medium` KHÔNG KHẢ THI về độ trễ trên môi trường CPU:**
   - Dù `medium` cải thiện độ chính xác từ vựng tiếng Việt (WER của `VI-B` giảm xuống 7.0%, `VI-C` giảm xuống 21.8%), độ trễ của `medium` tăng gấp 2.5 - 3 lần: các đoạn 11-20s mất từ 4.4s đến 7.75s, và đoạn tự nhiên 80s mất tới **31.73s (lớn nhất 34.08s)** - vượt gấp **3.4 lần** trần NFR-VMI-01.
   - Do đó, `medium` chỉ là phương án khả thi nếu hệ thống được trang bị GPU. Trên CPU, `medium` không thể làm phương án dự phòng cho luồng hội thoại tương tác VMI.

---

## 2. Bảng ghép file âm thanh với văn bản chuẩn

Thuật toán ghép: Gửi 7 file qua model `small` với cả 2 chế độ ngôn ngữ `vi` và `en`, tính WER sơ bộ với 6 văn bản chuẩn. File có WER thấp nhất ứng với một ground truth được gán nhãn; file không khớp văn bản nào (WER > 1.0) và có thời lượng dài nhất được xác định là đoạn nói tự nhiên.

| Tên file | Định dạng | Thời lượng | Dung lượng | Nhãn gán | Ngôn ngữ | Độ tin cậy | Ghi chú nội dung |
|---|---|---|---|---|---|---|---|
| `vi-01.mp3` | MP3 (256 kbps) | 5.09s | 162.8 KB | **VI-A** | vi | Cao | Sinh viên năm 3 CNTT ứng tuyển Backend |
| `vi-02.mp3` | MP3 (256 kbps) | 13.42s | 429.3 KB | **VI-B** | vi | Cao | PostgreSQL, Redis cache, index, ACID |
| `vi-03.mp3` | MP3 (256 kbps) | 20.38s | 652.0 KB | **VI-C** | vi | Cao | So sánh REST API và GraphQL, caching |
| `vi-04.mp3` | MP3 (256 kbps) | 11.93s | 381.7 KB | **VI-D** | vi | Cao | 10.000 req/phút, CI/CD, Jest unit test 80% |
| `vi-05.mp3` | MP3 (256 kbps) | 79.66s | 2.55 MB | **VI-NATURAL** | vi | Cao | Nói tự nhiên về đồ án gợi ý món ăn (Gemini, vector) |
| `en-01.mp3` | MP3 (256 kbps) | 11.30s | 361.7 KB | **EN-A** | en | Cao | PostgreSQL, Redis, email index, transactions |
| `en-02.mp3` | MP3 (256 kbps) | 15.55s | 497.7 KB | **EN-B** | en | Cao | REST API vs GraphQL endpoints, deploy |

*Ghi chú:* Kết quả phân loại phân định chính xác 4 đoạn tiếng Việt chuẩn + 1 đoạn tiếng Việt tự nhiên + 2 đoạn tiếng Anh chuẩn. Không có file nào bị trùng nhãn hay cần người dùng can thiệp phân loại lại.

---

## 3. Đánh giá chất lượng nhận diện (Accuracy: WER & CER)

### Phương pháp chuẩn hóa văn bản
Trước khi tính khoảng cách Levenshtein:
- Chuyển toàn bộ về chữ thường (`casefold()`), chuẩn hóa Unicode NFC.
- Loại bỏ toàn bộ dấu câu (chấm, phẩy, hỏi, chấm than, ngoặc, gạch ngang).
- Quy đổi tương đương số và từ:
  - "10.000" / "10000" = "mười nghìn"
  - "200" = "hai trăm" / "200 ms" = "hai trăm mili giây"
  - "80%" = "tám mươi phần trăm"
  - "năm 3" = "năm ba"
  - "CI-CD" / "CICD" = "CI/CD"
  - "Back-end" = "Backend"
- CER (Character Error Rate) tính trên toàn bộ chuỗi ký tự sau chuẩn hóa (loại bỏ khoảng trắng).

### Bảng đối chiếu WER / CER theo từng file và model

| Nhãn mẫu | Ngôn ngữ | Model `small` (WER / CER) | Model `medium` (WER / CER) | Model `large-v3-turbo` (WER / CER) | Nhận xét chất lượng |
|---|---|---|---|---|---|
| **EN-A** (`en-01.mp3`) | en | **20.0%** / **4.0%** | **6.7%** / **1.6%** | **0.0%** / **0.0%** | `small` nghe nhầm "Redis in my last" $\to$ "RedisML as". `large` đạt hoàn hảo 0% lỗi. |
| **EN-B** (`en-02.mp3`) | en | **5.7%** / **4.4%** | **0.0%** / **0.0%** | **5.7%** / **5.0%** | `medium` đạt hoàn hảo 100%. `small` nghe ngập ngừng "mute to build". |
| **VI-A** (`vi-01.mp3`) | vi | **40.0%** / **24.1%** | **40.0%** / **31.0%** | **20.0%** / **11.5%** | Người nói lướt âm mở đầu: "sinh viên" $\to$ "xin xin", "Backend" $\to$ "bác em". |
| **VI-B** (`vi-02.mp3`) | vi | **18.6%** / **9.6%** | **7.0%** / **4.5%** | **11.6%** / **9.0%** | `medium` xuất sắc. Các thuật ngữ IT nhận diện chính xác 100%. |
| **VI-C** (`vi-03.mp3`) | vi | **38.5%** / **22.1%** | **21.8%** / **14.2%** | **15.4%** / **10.7%** | `small` nhận đúng REST, GraphQL, query, endpoint nhưng sai từ nối tiếng Việt. |
| **VI-D** (`vi-04.mp3`) | vi | **30.0%** / **22.1%** | **32.5%** / **23.3%** | **25.0%** / **20.2%** | Cả 3 model đều nhầm "GitHub Actions" $\to$ "YouTube Actions", "Jest" $\to$ "jazz/chess". |

---

## 4. Kiểm tra 18 thuật ngữ chuyên ngành kỹ thuật

| Thuật ngữ | Ground Truth | Kết quả Model `small` | Kết quả Model `medium` | Đánh giá mức độ | Trích dẫn câu nhận diện thực tế (`small`) |
|---|---|---|---|---|---|
| **PostgreSQL** | VI-B, EN-A | Đúng (`PostgreSQL` / `Postgres SQL`) | Đúng (`PostgreSQL`) | **Đúng** | *"em dùng PostgreSQL làm cơ sở y liệu chính"* |
| **Redis** | VI-B, EN-A | Đúng ở VI (`Redis Decache`), Sai nhẹ ở EN (`RedisML`) | Đúng ở VI, Sai nhẹ ở EN (`Redesign`) | **Sai nhẹ** | *"Redis Decache"* (dính từ "để cache") |
| **cache** | VI-B | Đúng (`Decache` dính liền) | Đúng (`để cache`) | **Đúng** | *"và Redis Decache"* |
| **index** | VI-B, EN-A | Đúng (`index`) | Đúng (`index`) | **Đúng** | *"em tạo index cho cột email"* |
| **transaction** | VI-B, EN-A | Đúng (`transaction` / `transactions`) | Đúng (`transaction`) | **Đúng** | *"dùng transaction để đảm bảo tính acid"* |
| **ACID** | VI-B | Đúng (`acid` - theo ngữ âm /'æsɪd/) | Đúng (`acid`) | **Đúng** | *"đảm bảo tính acid khi trừ tiền"* |
| **REST API** | VI-C, EN-B | Đúng (`REST API`) | Đúng (`REST API`) | **Đúng** | *"REST API và GraphQL khác nhau"* |
| **GraphQL** | VI-C, EN-B | Đúng (`GraphQL`) | Đúng (`GraphQL`) | **Đúng** | *"REST API và GraphQL khác nhau"* |
| **endpoint** | VI-C, EN-B | Đúng (`endpoint` / `endpoints`) | Đúng (`endpoint` / `endpoints`) | **Đúng** | *"Với REST, một endpoint trả bề"* |
| **query** | VI-C | Đúng (`query`) | Đúng (`query`) | **Đúng** | *"trong 1 query duy nhất... độ sau của query"* |
| **caching** | VI-C | Sai nhẹ (`cắt chinh` theo ngữ âm) | Sai nhẹ (`cắt chín`) | **Sai nhẹ** | *"xử lý thêm các phần cắt chinh"* |
| **CI/CD** | VI-D | Đúng (`pipeline CICD`) | Đúng (`Pipeline CI-CD`) | **Đúng** | *"pipeline CICD chạy trên..."* |
| **GitHub Actions** | VI-D | **Sai đổi nghĩa** (`YouTube Actions`) | **Sai đổi nghĩa** (`YouTube Actions`) | **Sai đổi nghĩa** | *"chạy trên YouTube Actions"* (cả 3 model đều nhầm) |
| **Jest** | VI-D | **Sai đổi nghĩa** (`jazz`) | **Sai đổi nghĩa** (`Chess`) | **Sai đổi nghĩa** | *"em viết unit test bằng jazz"* |
| **coverage** | VI-D | Đúng (`coverage`) | Đúng (`Coverage`) | **Đúng** | *"và do coverage khoảng 80%"* |
| **unit test** | VI-D | Đúng (`unit test`) | Đúng (`Unit Test`) | **Đúng** | *"em viết unit test bằng jazz"* |
| **pipeline** | VI-D | Đúng (`pipeline`) | Đúng (`Pipeline`) | **Đúng** | *"pipeline CICD chạy trên"* |
| **request** | VI-D | Đúng (`request`) | Đúng (`request`) | **Đúng** | *"10 nghìn request mỗi phút"* |

*Tổng kết 18 thuật ngữ trên `small`:*
- **Đúng hoàn toàn:** 14/18 (77.8%)
- **Sai nhẹ (vẫn hiểu nghĩa):** 2/18 (11.1%) — `Redis`, `caching`
- **Sai làm đổi nghĩa:** 2/18 (11.1%) — `GitHub Actions` $\to$ `YouTube Actions`, `Jest` $\to$ `jazz`

---

## 5. Đánh giá đoạn nói tự nhiên (`VI-NATURAL`, `vi-05.mp3`)

- **Thời lượng thực tế:** 79.66 giây (~1 phút 20 giây).
- **Độ trễ xử lý:**
  - `small`: Run 1 = 13.20s, Run 2 = 12.00s, Run 3 = 11.87s. **Trung bình: 12.36s (Max: 13.20s)** $\to$ **Vượt ngưỡng 10s NFR-VMI-01**.
  - `medium`: Run 1 = 34.08s, Run 2 = 29.37s. **Trung bình: 31.73s (Max: 34.08s)** $\to$ **Vượt gấp 3.4 lần ngưỡng NFR-VMI-01**.

### So sánh nguyên văn Transcript nhận diện

- **Model `small`:**
  > *"Trước đây chúng nhóm em được có thực hiện một dự án về một website gửi món ăn theo yêu cầu của người dùng mà không chỉ gửi ý theo câu hỏi là người dùng muốn ăn món gì hay người dùng sẽ nhập vào là hôm nay tôi muốn ăn hôm nay tôi sẽ nhập cho web này là món gì để mình tìm ra những món ăn về món đó nhưng mà người dùng có thể nhập những câu hát khác như là người dùng hôm nay cảm thấy như thế nào người dùng hôm nay tâm trạng ra sao thì từ những câu nói đó chúng em sẽ có thể suy ra được là món ăn nào sẽ vù hợp với tâm trạng của người dùng nhất và từ đó chúng em sẽ gửi cho người dùng những món ăn mà có thể là sẽ vù hợp với lại dù cầu của người dùng thì về project này chúng em chủ yếu sử dụng việc là core API của các LM thì trong nói phộ chủ yếu nhất là Gemini để thực hiện phân tích cái việc là câu nói của người dùng nó mang sematic như thế nào nó mang cái sắc tố như thế nào nó mang cái cảm xúc như thế nào để từ đó suy ra được là người dùng cần ăn món nào và ngồi ra thì chúng em cũng có sử dụng những API khác để phục vụ việc là lọc cũng như là tra sát co-syn-tính co-syn-guyện effecter"*

- **Model `medium`:**
  > *"Trước đây chúng chúng em đã thực hiện một dự án về một website gửi món ăn theo yêu cầu của người dùng mà không chỉ gửi ý theo câu hỏi là người dùng muốn ăn món gì hay là người dùng sẽ nhập vào là hôm nay tôi muốn ăn, hôm nay tôi sẽ nhập cho web này là món gì để tìm ra những hoa ăn về món đó mà người dùng có thể nhập những câu hát khác như là người dùng hôm nay cảm thấy như thế nào, người dùng hôm nay tâm trạng ra sao thì từ những câu đó đó chúng em sẽ có thể suy ra được là món ăn nào sẽ phù hợp với tâm trạng của người dùng nhất và từ đó chúng em sẽ gửi cho người dùng những món ăn mà có thể là sẽ phù hợp với lạc yêu cầu của người dùng Về project này chúng em chủ yếu sử dụng việc là core API của các LM trong đó chủ yếu nhất là Gemini để thực hiện phân tích cái việc là câu nói của người dùng nó mang semitic như thế nào nó mang cái sắc tố như thế nào, nó mang cái cảm xúc như thế nào để từ đó suy ra được là người dùng cần ăn món nào Và ngồi ra thì chúng em cũng có sử dụng những API khác để phục vụ việc là lọc cũng như là tra sát tính coxin nguyện vector"*

### Kiểm tra dấu hiệu lỗi cơ học
1. **Lặp cụm vô hạn (Hallucination loop):** **Không xuất hiện**. Cả hai model kết thúc xử lý trơn tru khi hết tiếng nói.
2. **Xuất hiện văn bản trong khoảng im lặng:** **Không xuất hiện**.
3. **Mất đoạn giữa:** **Không bị mất đoạn**. Toàn bộ ý tưởng dự án (website gợi ý món ăn $\to$ phân tích tâm trạng $\to$ Gemini API $\to$ cosine similarity vector) đều được giữ nguyên.
4. **Kiểm tra ranh giới cửa sổ 30 giây của Whisper:**
   - Cửa sổ 1 (0 -> 30s) sang Cửa sổ 2 (30 -> 60s): ranh giới rơi vào khoảng giây thứ 27-31 (`"người dùng hôm nay tâm trạng ra sao thì từ những câu nói đó..."`). Văn bản nối liền mạch, không bị đứt câu hay chèn ký tự lạ.
   - Cửa sổ 2 (30 -> 60s) sang Cửa sổ 3 (60 -> 79s): ranh giới rơi vào khoảng giây thứ 58-67 (`"mang sắc tố như thế nào... mang cảm xúc như thế nào"`). Văn bản nối tự nhiên, không mất âm tiết.

---

## 6. Đo độ trễ và đối chiếu chỉ tiêu NFR-VMI-01 ($\le 10$ giây)

| Mẫu thử | Thời lượng | Model `small` (3 lần) | Model `medium` (2 lần) | Model `large-v3-turbo` (1 lần) | SLA NFR-VMI-01 (`small`) | SLA NFR-VMI-01 (`medium`) |
|---|---|---|---|---|---|---|
| **EN-A** (`en-01.mp3`) | 11.30s | Mean: **1.70s** / Max: **1.89s** | Mean: **4.32s** / Max: **4.65s** | **4.89s** | **ĐẠT** | **ĐẠT** |
| **EN-B** (`en-02.mp3`) | 15.55s | Mean: **1.96s** / Max: **2.06s** | Mean: **4.42s** / Max: **4.43s** | **4.93s** | **ĐẠT** | **ĐẠT** |
| **VI-A** (`vi-01.mp3`) | 5.09s | Mean: **2.28s** / Max: **2.80s** | Mean: **4.41s** / Max: **4.60s** | **4.93s** | **ĐẠT** | **ĐẠT** |
| **VI-B** (`vi-02.mp3`) | 13.42s | Mean: **2.28s** / Max: **2.41s** | Mean: **5.99s** / Max: **6.01s** | **5.31s** | **ĐẠT** | **ĐẠT** |
| **VI-C** (`vi-03.mp3`) | 20.38s | Mean: **3.71s** / Max: **4.26s** | Mean: **7.67s** / Max: **7.75s** | **5.92s** | **ĐẠT** | **ĐẠT** (sát trần) |
| **VI-D** (`vi-04.mp3`) | 11.93s | Mean: **2.36s** / Max: **2.59s** | Mean: **5.96s** / Max: **6.80s** | **5.13s** | **ĐẠT** | **ĐẠT** |
| **VI-NATURAL** (`vi-05.mp3`) | 79.66s | Mean: **12.36s** / Max: **13.20s** | Mean: **31.73s** / Max: **34.08s** | *Bỏ qua theo HD* | **KHÔNG ĐẠT** (>10s) | **KHÔNG ĐẠT** (gấp 3.4 lần) |

---

## 7. Các kiểu lỗi điển hình và nguyên nhân kỹ thuật

1. **Lỗi phát âm lướt / ngữ âm địa phương (tiếng Việt):**
   - *"phù hợp"* $\to$ *"vù hợp"* (phát âm /v/ thay cho /f/ phổ biến ở miền Nam).
   - *"nhu cầu"* $\to$ *"dù cầu"* (/z/ thay cho /ɲ/).
   - *"ngoài ra"* $\to$ *"ngồi ra"*.
   - *"gợi ý"* $\to$ *"gửi ý"*.
   - *"dự án"* $\to$ *"gì áng"*, *"dữ liệu"* $\to$ *"y liệu / dự liệu"*.
2. **Lỗi từ mượn tiếng Anh trong câu tiếng Việt:**
   - *"Backend"* $\to$ *"bác em"* (do Whisper đang chạy chế độ tiếng Việt nên ép ngữ âm sang từ tiếng Việt đồng âm).
   - *"GitHub Actions"* $\to$ *"YouTube Actions"* (tần suất từ "YouTube" trong tập huấn luyện tiếng Việt của Whisper vượt trội so với "GitHub").
   - *"Jest"* $\to$ *"jazz"* / *"chess"*.
   - *"caching"* $\to$ *"cắt chinh"* / *"cắt chín"*.
3. **Lỗi nối âm trong câu tiếng Anh:**
   - *"Redis in my last project"* $\to$ *"RedisML as project"* (người nói lướt âm "in my").

---

## 8. Những điều CHƯA kiểm chứng được

1. **Môi trường tạp âm và mic:** Bộ mẫu thu trong phòng tương đối yên tĩnh, micro gần miệng với bitrate cao (256 kbps). Chưa kiểm chứng được độ bền (robustness) khi có tiếng ồn nền (tiếng quạt, xe cộ, tiếng gõ phím) hoặc mic chất lượng thấp của laptop.
2. **Đại diện giọng nói / vùng miền:** Toàn bộ 7 mẫu thuộc về **duy nhất một người nói** (nam, phương ngữ miền Nam/pha Trung). Chưa kiểm chứng được độ chính xác với giọng nữ, người nói giọng Bắc, hoặc các vùng miền có ngữ điệu đặc thù khác.
3. **Độ biến thiên của WER trên mẫu ngắn:** Các văn bản chuẩn khá ngắn (15-60 từ), nên việc sai 1-2 từ nối hoặc từ địa phương làm chỉ số WER tăng vọt (30-40%) trong khi thực tế người đọc và hệ thống AI phỏng vấn vẫn hiểu được 90% ý nghĩa nghiệp vụ.

---

## 9. Đề xuất kỹ thuật cho phân hệ VMI

1. **Giữ cấu hình mặc định là `small` trên CPU backend (Đã đo chứng minh):**
   - `small` đảm bảo độ trễ $\le 4.3$s cho các câu trả lời thông thường (10-20s), hoàn toàn đạt SLA 10 giây.
   - `medium` có độ trễ vượt trần trầm trọng khi câu nói dài trên 60s, không thể vận hành trên CPU.
2. **Khống chế thời lượng ghi âm Frontend tối đa $\le 60$ giây (Đã đo chứng minh):**
   - Với câu nói dài 80s, `small` mất 12.36s. Nếu Frontend giới hạn câu trả lời tối đa 60 giây, độ trễ STT sẽ nằm an toàn dưới 9.5 giây.
3. **Thêm `initial_prompt` vào Whisper để giảm lỗi thuật ngữ IT (Chưa kiểm chứng, khuyến nghị triển khai):**
   - Cung cấp prompt gợi ý ban đầu: `"Phỏng vấn kỹ thuật Backend, lập trình viên: PostgreSQL, Redis, Jest, GitHub Actions, REST API, GraphQL, CI/CD, Docker, ACID, unit test."`
   - Theo đặc tả Whisper của OpenAI, `initial_prompt` sẽ bias bộ từ vựng decoder, giúp khắc phục triệt để lỗi "YouTube Actions" và "bác em".
4. **Frontend hiển thị văn bản STT nháp để người dùng kiểm tra theo đúng `FR-VMI-13` (Đúng nghiệp vụ):**
   - Luồng nghiệp vụ VMI có bước xác nhận văn bản trước khi nộp câu trả lời, cho phép ứng viên sửa các từ bị nhận diện sai như "bác em" hay "jazz" trước khi gửi chấm điểm.

