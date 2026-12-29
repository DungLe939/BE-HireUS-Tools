# Hướng dẫn tích hợp và sử dụng DeepSeek API cho HireUS Backend

> **Ngày đối chiếu tài liệu:** 17/12/2026
>
> **Nguồn tham chiếu chính thức từ DeepSeek:**
> - [Thinking Mode Guide](https://api-docs.deepseek.com/guides/thinking_mode/)
> - [Chat Completions API](https://api-docs.deepseek.com/api/create-chat-completion/)
> - [Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing/)

---

## 1. Tổng quan & Phạm vi áp dụng

Tài liệu này hướng dẫn cấu hình, chọn mô hình và kiểm soát tham số khi gọi **DeepSeek API** (tương thích chuẩn OpenAI Chat Completions) cho phân hệ **Đối chiếu CV–JD và Gợi ý khoảng trống kỹ năng (Job Matching & Skill Gap)** trong `backend/`.

DeepSeek API được tích hợp thông qua bộ chuyển đổi `DeepSeekProvider` (nhà cung cấp DeepSeek) và bộ định tuyến `MultiLlmProvider` (bộ chọn nhà cung cấp AI dùng chung) phía máy chủ NestJS, bảo đảm tách biệt lớp gọi AI khỏi logic nghiệp vụ tính điểm và bảo vệ khóa bí mật trên server.

---

## 2. So sánh các model DeepSeek & Khuyến nghị chọn cho HireUS

Kiểm tra thực tế qua endpoint `GET https://api.deepseek.com/models` (ngày 17/12/2026) trả về đúng **2 mô hình chính thức**: `deepseek-flash` và `deepseek-v4-pro` (tên cũ `deepseek-chat` không còn nằm trong danh sách trả về của `/models`).

### 2.1. Bảng so sánh thông số và chi phí

| Tiêu chí | `deepseek-flash` (`DeepSeek-V4.1-Flash-1214`) | `deepseek-v4-pro` (`DeepSeek-V4-Pro-0813`) |
| --- | --- | --- |
| **Độ dài ngữ cảnh (Context Length)** | `1M` token | `1M` token |
| **Độ dài đầu ra tối đa (Max Output)** | Tối đa `384K` token | Tối đa `384K` token |
| **Thinking Mode (Suy luận chuỗi)** | Hỗ trợ cả hai chế độ (bật mặc định) | Hỗ trợ cả hai chế độ (bật mặc định) |
| **JSON Output (`json_object`)** | Có | Có |
| **Tool Calls** | Có | Có |
| **Vision (Đọc ảnh)** | Có | Không hỗ trợ |
| **Giới hạn đồng thời (Concurrency)** | `2,500` | `500` |
| **Input Cache Hit (giờ thấp điểm / cao điểm)** | `0.003 USD` / `0.006 USD` mỗi 1M token | `0.022 USD` / `0.044 USD` mỗi 1M token |
| **Input Cache Miss (giờ thấp điểm / cao điểm)** | `0.15 USD` / `0.30 USD` mỗi 1M token | `0.66 USD` / `1.32 USD` mỗi 1M token |
| **Output (giờ thấp điểm / cao điểm)** | `0.60 USD` / `1.20 USD` mỗi 1M token | `1.98 USD` / `3.96 USD` mỗi 1M token |

> **Quy ước khung giờ tính giá của DeepSeek:**
>
> - **Giờ cao điểm (Peak):** `01:00–04:00` và `06:00–10:00` theo giờ UTC từ thứ Hai đến thứ Sáu (tức **`08:00–11:00`** và **`13:00–17:00`** theo giờ Việt Nam `UTC+7`, trừ ngày lễ Trung Quốc).
> - **Giờ thấp điểm (Off-peak):** Toàn bộ các khung giờ còn lại, gồm buổi tối, cuối tuần và ngày lễ — giá giảm **50%**.

### 2.2. Khuyến nghị chọn model cho HireUS Tools

1. **Mặc định dùng `deepseek-flash` cho toàn bộ phân hệ Đối chiếu CV–JD và Gợi ý khoảng trống kỹ năng:**
   - **Tận dụng tối đa Context Caching:** Ở các bước bóc tách JD, system prompt mang toàn bộ tài liệu kho tri thức rút gọn `PROMPT_KB_COMPACT.md` (~33 KB) lặp lại ở mọi request. Với `deepseek-flash`, phần prompt lặp lại được cache hit với chi phí chỉ `0.003–0.006 USD` cho mỗi 1M token.
   - **Tốc độ phản hồi nhanh và độ ổn định cấu trúc JSON cao:** Luồng khởi tạo phân tích chạy song song bóc tách JD và CV; phần chống suy diễn (`Postprocessor` hậu kiểm trích dẫn nguyên văn `spanStart/spanEnd`) và chấm điểm phân số chính xác `BigInt` (`Scorer`) đều do máy chủ NestJS xử lý độc lập, nên không cần trả phí cao hơn `3–4` lần cho `deepseek-v4-pro`.
   - **Hỗ trợ sẵn Vision:** Bảng lưu tệp mô tả công việc `public.uploaded_jds` đã thiết kế hỗ trợ định dạng `image`. Nếu sau này mở rộng đọc ảnh chụp JD trực tiếp bằng AI, `deepseek-flash` đáp ứng sẵn mà không cần đổi model.
2. **Trường hợp nâng cao (tách model theo từng tác vụ):**
   - Giữ `deepseek-flash` cho tác vụ bóc tách JD và bóc tách CV (tần suất cao, cần tốc độ).
   - Nếu sau này cần tăng độ sâu lập luận ở bước **đối chiếu các tiêu chí phức tạp (`AND` / `OR` / `EXAMPLE`)** hoặc **tổng hợp lộ trình học tập Skill Gap**, có thể truyền riêng `model: 'deepseek-v4-pro'` thông qua tùy chọn gọi của lớp dịch vụ AI.

---

## 3. Hướng dẫn cấu hình trong `backend/.env`

Thêm khối biến môi trường sau vào `backend/.env` (tệp này đã được `.gitignore` loại trừ khỏi Git; tuyệt đối không ghi khóa thật vào `.env.example` hoặc tài liệu):

```dotenv
# Công tắc chọn nhà cung cấp AI dùng chung: 'gemini' | 'deepseek' | 'auto'
LLM_PROVIDER=auto

# Cấu hình DeepSeek API (tương thích chuẩn OpenAI Chat Completions)
DEEPSEEK_API_KEY=sk-your-deepseek-api-key
DEEPSEEK_BASE_URL=https://api.deepseek.com
DEEPSEEK_MODEL=deepseek-flash

# Thời gian chờ tối đa cho mỗi lần gọi API AI (mili-giây, mặc định 90000)
LLM_TIMEOUT_MS=90000
```

### 3.1. Giải thích các biến môi trường

| Biến | Giá trị mẫu / Hợp lệ | Vai trò |
| --- | --- | --- |
| `LLM_PROVIDER` | `deepseek` \| `gemini` \| `auto` | Chọn đường định tuyến ở bộ `MultiLlmProvider` (bộ chọn nhà cung cấp AI). Nếu bỏ trống, mặc định dùng `deepseek`. |
| `DEEPSEEK_API_KEY` | `sk-...` | Khóa xác thực bí mật cấp từ DeepSeek Platform, gửi qua header `Authorization: Bearer ...`. |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | URL gốc chuẩn OpenAI của DeepSeek (`https://api.deepseek.com/anthropic` nếu dùng chuẩn Anthropic). |
| `DEEPSEEK_MODEL` | `deepseek-flash` \| `deepseek-v4-pro` | Tên model mặc định khi gọi `DeepSeekProvider` (bộ chuyển đổi DeepSeek). |
| `DEEPSEEK_FALLBACK_API_KEY` | `sk-...` | Khóa API tùy chọn cho đầu cuối DeepSeek dự phòng khi nguồn chính (ví dụ ScaleRouter) lỗi `402`/`429`/timeout. |
| `DEEPSEEK_FALLBACK_BASE_URL` | `https://api.deepseek.com` | URL gốc API của đầu cuối DeepSeek dự phòng. |
| `DEEPSEEK_FALLBACK_MODEL` | `deepseek-flash` | Slug model riêng của đầu cuối dự phòng (không truyền nhầm slug nguồn chính sang nguồn dự phòng). |
| `LLM_TIMEOUT_MS` | `90000` | Thời gian ngắt kết nối (timeout) cho mỗi yêu cầu HTTP bằng `AbortSignal.timeout`. |

### 3.2. Cách hoạt động của 3 chế độ `LLM_PROVIDER`

- **`deepseek`** *(mặc định)*: Chỉ gọi `DeepSeekProvider` (thử nguồn chính `DEEPSEEK_*`; nếu lỗi và có `DEEPSEEK_FALLBACK_*` thì chuyển sang dự phòng).
- **`gemini`**: Chỉ gọi `GeminiProvider` (bộ chuyển đổi Gemini / Vertex AI).
- **`auto`**: Chuỗi dự phòng 3 tầng **`DEEPSEEK_*` (chính, ví dụ ScaleRouter) → `DEEPSEEK_FALLBACK_*` (dự phòng, ví dụ DeepSeek gốc) → `GEMINI_*`**. Khi chuyển tầng, hệ thống luôn dùng đúng slug model của tầng đích và **xóa `options.model` riêng** để không gửi sai tên mô hình.

---

## 4. Cơ chế Thinking Mode, `temperature`, `max_tokens` và JSON Output

> [!WARNING]
> **Thinking Mode được BẬT mặc định trên DeepSeek (`reasoning_effort = "high"`):**
>
> Nếu request không truyền tham số `thinking` và cũng không truyền `reasoning_effort`, DeepSeek tự động chạy chế độ Thinking với mức `high`, sinh chuỗi suy luận vào trường `reasoning_content` trước khi viết câu trả lời vào `content`.

### 4.1. Cách bật / tắt Thinking Mode theo chuẩn OpenAI Chat Completions

Gửi trực tiếp trong body JSON của `POST /chat/completions` (hoặc qua `extra_body` nếu dùng OpenAI Python SDK):

- **Tắt Thinking Mode (Non-thinking):**
  - Truyền `{"thinking": {"type": "disabled"}}`, **hoặc**
  - Truyền `{"reasoning_effort": "none"}`.
- **Bật Thinking Mode và chỉnh mức độ sâu:**
  - Truyền `{"thinking": {"type": "enabled"}}` kết hợp `{"reasoning_effort": "low" | "high" | "max"}`.
  - Khi gửi cả hai trường, giá trị `thinking.type` luôn được ưu tiên hơn `reasoning_effort`.
- **Bảng quy đổi `reasoning_effort` trên máy chủ DeepSeek:**

| Giá trị gửi lên | Mức suy luận thực tế được áp dụng |
| --- | --- |
| `none` | Tắt Thinking Mode (`disabled`) |
| `minimal`, `low` | `low` |
| `medium`, `high`, `xhigh` | `high` *(mặc định)* |
| `max`, `ultra` | `max` |

### 4.2. Ảnh hưởng tới `temperature`, `top_p` và `max_tokens`

1. **`temperature`, `presence_penalty`, `frequency_penalty`:**
   - Ở chế độ **Thinking Mode**, các tham số này **không có hiệu lực** (API bỏ qua để giữ tương thích ngược nhưng không thay đổi tính ngẫu nhiên).
   - Chỉ khi tắt Thinking Mode (`{"thinking": {"type": "disabled"}}`), `temperature: 0` mới phát huy tác dụng giữ đầu ra ổn định cho bóc tách JSON.
2. **`top_p`:**
   - Với `deepseek-flash`: chỉ có tác dụng khi bật Thinking Mode (phạm vi hiệu lực `0.95–1.0`, giá trị `< 0.95` tự nâng lên `0.95`); ở non-thinking cố định `1.0`.
   - Với `deepseek-v4-pro`: khi bật Thinking Mode cố định `0.95` (nếu dùng tool calling) hoặc `1.0`; ở non-thinking dùng giá trị truyền vào.
3. **`max_tokens` (chia sẻ chung giữa suy luận và kết quả):**
   - Trong Thinking Mode, **cả `reasoning_content` lẫn `content` (JSON kết quả) cùng tính vào hạn mức `max_tokens`**.
   - Mặc định của API khi bỏ trống `max_tokens`: `8K` ở non-thinking, `64K` ở thinking (`128K` khi `reasoning_effort = "max"`), giới hạn tối đa `384K`.
   - Nếu đặt `max_tokens` quá nhỏ (ví dụ `8,192`) mà lại để thinking mặc định `high`, model có thể tiêu hết token cho phần suy luận dẫn đến JSON bị cắt cụt giữa chừng (`finish_reason = "length"`).

### 4.3. Quy tắc bắt buộc của `response_format: { "type": "json_object" }`

- **Bắt buộc nhắc từ khóa JSON trong prompt:** Dù đã truyền `response_format: { "type": "json_object" }`, system hoặc user prompt vẫn phải yêu cầu rõ model xuất ra JSON (kèm schema hoặc ví dụ mẫu). Các prompt của HireUS đều đã tuân thủ quy tắc này.
- **Hiện tượng nội dung toàn dấu cách (`U+0020`):** Theo tài liệu chính thức của DeepSeek, nếu model không thể tạo đầu ra nhận diện được là JSON hợp lệ, API sẽ thay thế phần không phải JSON bằng các ký tự khoảng trắng (`U+0020`), khiến `choices[0].message.content.trim()` trở thành chuỗi rỗng dù `finish_reason === "stop"`.
- **Kiểm tra cắt cụt:** Luôn kiểm tra `choices[0].finish_reason === "length"` để báo lỗi rõ thiếu `max_tokens` thay vì cố parse JSON lỗi.

### 4.4. Preset đề xuất theo từng bước của HireUS

| Bước nghiệp vụ | Model gợi ý | Thinking / Effort | `max_tokens` | Lý do |
| --- | --- | --- | --- | --- |
| **Bóc tách JD & CV (`extract`)** | `deepseek-flash` | `{"thinking": {"type": "disabled"}}` | `8,192` | Schema KB rõ ràng, cần tốc độ khi chạy song song, giữ nguyên tác dụng `temperature: 0`. |
| **Đối chiếu CV–JD (`match`)** | `deepseek-flash` | `reasoning_effort: "low"` (hoặc tắt thinking) | `>= 16,384` (nếu bật thinking) | Đủ suy luận cho nhóm điều kiện `AND`/`OR`/`EXAMPLE` mà không làm tràn `max_tokens`. |
| **Gợi ý Skill Gap (`skill-gap`)** | `deepseek-flash` *(hoặc `deepseek-v4-pro`)* | `reasoning_effort: "low"` | `>= 16,384` | Cân bằng giữa chất lượng tư vấn viết CV/lộ trình học và thời gian chờ HTTP. |

---

## 5. Ví dụ gọi API nhanh

### 5.1. Kiểm tra danh sách model khả dụng bằng `curl`

```bash
# Đọc khóa từ biến môi trường (không gõ trực tiếp secret vào lịch sử lệnh).
export DEEPSEEK_API_KEY="sk-your-deepseek-api-key"

# Gọi GET /models (chỉ đọc, không tốn token) để xác minh key và xem danh sách model.
curl -sS https://api.deepseek.com/models \
  -H "Authorization: Bearer $DEEPSEEK_API_KEY" \
  -H "Accept: application/json"
```

### 5.2. Gọi `POST /chat/completions` bằng `fetch` trong Node 24 / TypeScript

```ts
// Khởi tạo hàm gọi thử DeepSeek Chat Completions trả JSON có kiểm soát Thinking Mode.
async function callDeepSeekJson(options: {
  apiKey: string;
  enableThinking: boolean;
}) {
  const endpoint = 'https://api.deepseek.com/chat/completions';

  // Nếu bật Thinking Mode nên nâng max_tokens để không bị cắt cụt phần JSON trong content.
  const payload = options.enableThinking
    ? {
        model: 'deepseek-flash',
        messages: [
          {
            role: 'system',
            content:
              'Trả về DUY NHẤT một JSON object hợp lệ có khóa "skills" (mảng chuỗi).',
          },
          { role: 'user', content: 'Ứng viên biết TypeScript, NestJS và PostgreSQL.' },
        ],
        thinking: { type: 'enabled' },
        reasoning_effort: 'low',
        max_tokens: 16_384,
        response_format: { type: 'json_object' },
      }
    : {
        model: 'deepseek-flash',
        messages: [
          {
            role: 'system',
            content:
              'Trả về DUY NHẤT một JSON object hợp lệ có khóa "skills" (mảng chuỗi).',
          },
          { role: 'user', content: 'Ứng viên biết TypeScript, NestJS và PostgreSQL.' },
        ],
        thinking: { type: 'disabled' },
        temperature: 0,
        max_tokens: 8_192,
        response_format: { type: 'json_object' },
      };

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${options.apiKey}`,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(90_000),
  });

  if (!response.ok) {
    throw new Error(`DeepSeek trả về HTTP ${response.status}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{
      finish_reason?: string;
      message?: { content?: string | null; reasoning_content?: string | null };
    }>;
  };

  const firstChoice = data.choices?.[0];
  if (firstChoice?.finish_reason === 'length') {
    throw new Error('Phản hồi DeepSeek bị cắt cụt do chạm giới hạn max_tokens.');
  }

  const content = (firstChoice?.message?.content ?? '').trim();
  if (!content) {
    throw new Error('DeepSeek trả về nội dung JSON rỗng.');
  }

  return JSON.parse(content) as { skills: string[] };
}
```

---

## 6. Trạng thái đối chiếu với `DeepSeekProvider` trong dự án

Khi kiểm tra đối chiếu mã nguồn bộ chuyển đổi DeepSeek tại [deepseek.provider.ts](../src/job-matching/providers/deepseek.provider.ts) với tài liệu chính thức ngày 17/12/2026, **3 điểm tinh chỉnh** sau đã được áp dụng và xác minh bằng unit test trong [llm.provider.spec.ts](../src/job-matching/providers/llm.provider.spec.ts):

1. **Tên model mặc định và file mẫu `.env.example`:**
   `DEFAULT_DEEPSEEK_MODEL` và [.env.example](../.env.example) đã chuyển mặc định sang `'deepseek-flash'` (khớp danh sách từ `GET /models`) và đặt `LLM_PROVIDER=deepseek` mặc định ở `MultiLlmProvider` (`auto` ưu tiên DeepSeek trước và fallback sang Gemini khi lỗi).
2. **Kiểm soát Thinking Mode và `max_tokens`:**
   `DeepSeekProvider` đã đọc `DEEPSEEK_THINKING` (`disabled` mặc định | `enabled`) và `DEEPSEEK_REASONING_EFFORT` (`none` | `low` | `high` | `max`), tự tắt thinking (`thinking: { type: 'disabled' }`, giữ `temperature: 0`) cho bóc tách JSON, và khi bật thinking sẽ bỏ `temperature`, gắn `reasoning_effort` (mặc định `'low'`) và tự nâng `max_tokens >= 16384`.
3. **Kiểm tra `finish_reason === 'length'` và liên kết tài liệu:**
   `DeepSeekProvider` đã kiểm tra `choices[0].finish_reason === 'length'` trước khi đọc `content` để báo rõ lỗi cắt cụt `max_tokens`, đồng thời đã gắn liên kết tới tài liệu này trong [backend/README.md](../README.md).

---

## 7. Quy tắc bảo mật & Xử lý sự cố thường gặp

### 7.1. Bảo mật API key
- **Chỉ giữ khóa ở máy chủ:** `DEEPSEEK_API_KEY` chỉ đặt trong `backend/.env` (đã có trong `backend/.gitignore`), tuyệt đối không đưa vào `frontend/.env.local` hay biến bắt đầu bằng `NEXT_PUBLIC_`.
- **Không lộ khóa trong log hoặc ngoại lệ:** Mọi thông báo lỗi trả ra ngoài từ `DeepSeekProvider` và `MultiLlmProvider` phải đi qua hàm lọc `sanitizeLlmErrorMessage()` để che chuỗi `sk-...` và URL tùy chỉnh.
- **Xoay vòng khóa (Rotate Key) khi cần:** Nếu khóa từng được chia sẻ qua khung chat hoặc nghi ngờ lộ, hãy tạo khóa mới trên DeepSeek Platform, cập nhật vào `backend/.env`, rồi thu hồi (revoke) khóa cũ ngay.

### 7.2. Xử lý nhanh các lỗi thường gặp

| Hiện tượng / Mã lỗi | Nguyên nhân phổ biến | Cách khắc phục |
| --- | --- | --- |
| **HTTP `401`** | Sai `DEEPSEEK_API_KEY`, khóa đã bị thu hồi hoặc thừa khoảng trắng | Kiểm tra lại khóa trong `backend/.env` và thử `GET /models`. |
| **HTTP `402` / `429`** | Hết số dư tài khoản hoặc vượt giới hạn tần suất / đồng thời | Kiểm tra quota trên DeepSeek Platform; bật `LLM_PROVIDER=auto` để fallback sang Gemini. |
| **`content` toàn khoảng trắng / rỗng** | Prompt thiếu từ khóa yêu cầu xuất JSON nên API thay bằng `U+0020`, hoặc bị cắt hết token ở `reasoning_content` | Kiểm tra lại từ khóa JSON trong prompt; tắt thinking hoặc tăng `max_tokens` lên `16,384–32,768`. |
| **`finish_reason = "length"`** | Phản hồi dài vượt `max_tokens` (thường gặp khi bật thinking `high` với `max_tokens = 8,192`) | Giảm `reasoning_effort` xuống `low` hoặc tắt thinking; nâng `max_tokens`. |
| **Timeout (`90,000 ms`)** | Thinking `high`/`max` suy luận lâu với JD/CV dài | Tắt thinking cho bước bóc tách hoặc tăng `LLM_TIMEOUT_MS` trong `backend/.env`. |
