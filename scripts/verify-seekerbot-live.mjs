import { performance } from 'node:perf_hooks';

const REQUEST_TIMEOUT_MS = 20000;

// Lấy cấu hình bắt buộc mà không đưa API key vào thông báo hoặc log.
function requireEnvironment(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Thiếu biến môi trường bắt buộc: ${name}.`);
  }
  return value;
}

// Chặn URL không an toàn; host chỉ đến từ cấu hình cục bộ, không lấy từ request Frontend.
function validateBaseUrl(baseUrl) {
  const parsedBaseUrl = new URL(baseUrl);
  if (
    parsedBaseUrl.protocol !== 'https:' ||
    parsedBaseUrl.username ||
    parsedBaseUrl.password ||
    parsedBaseUrl.search ||
    parsedBaseUrl.hash
  ) {
    throw new Error(
      'SEEKERBOT_BASE_URL phải là HTTPS và không được chứa thông tin đăng nhập, query hoặc fragment.',
    );
  }
}

// Kiểm tra thành công mà không in prompt, completion hay response body của nhà cung cấp.
function reportSuccess(status, latencyMs, response) {
  if (typeof response !== 'object' || response === null || Array.isArray(response)) {
    throw new Error('Provider trả HTTP thành công nhưng JSON root không phải object.');
  }
  const choices = Array.isArray(response.choices) ? response.choices : [];
  const content = choices[0]?.message?.content;
  if (typeof content !== 'string' || content.trim().length === 0) {
    throw new Error('Provider trả HTTP thành công nhưng response không đúng Chat Completions schema.');
  }

  // Chỉ in bộ đếm usage chuẩn nếu là số hữu hạn, không in object provider tùy ý.
  const usage =
    typeof response.usage === 'object' && response.usage !== null && !Array.isArray(response.usage)
      ? response.usage
      : {};
  const usageFields = ['prompt_tokens', 'completion_tokens', 'total_tokens'];
  const safeUsage = usageFields
    .filter((field) => Number.isFinite(usage[field]) && Number.isInteger(usage[field]) && usage[field] >= 0)
    .map((field) => `${field}=${usage[field]}`)
    .join(',');
  console.log(
    `PASS seekerbot HTTP ${status}; latency_ms=${latencyMs}; response_shape=chat.completion; choices=${choices.length}; content=non-empty; usage=${safeUsage || 'absent'}`,
  );
}

// Gửi đúng một prompt CV giả tới DeepSeek khi người phát triển chủ động chạy script.
async function main() {
  const apiKey = requireEnvironment('SEEKERBOT_API_KEY');
  const baseUrl = requireEnvironment('SEEKERBOT_BASE_URL').replace(/\/$/, '');
  const model = requireEnvironment('SEEKERBOT_MODEL');
  validateBaseUrl(baseUrl);

  const endpoint = `${baseUrl}/chat/completions`;
  const payload = {
    model,
    messages: [
      {
        role: 'system',
        content:
          'Bạn là SeekerBot, trợ lý viết CV. Chỉ dùng dữ kiện được cung cấp; không thêm số liệu hoặc thành tích.',
      },
      {
        role: 'user',
        content:
          'Viết lại ngắn gọn câu sau theo phong cách CV chuyên nghiệp: Tôi tham gia xây dựng một website đặt sân cầu lông. Không bổ sung số liệu hoặc thành tích không được cung cấp.',
      },
    ],
    thinking: { type: 'disabled' },
    max_tokens: 120,
    stream: false,
  };

  const startedAt = performance.now();
  let response;
  try {
    // Endpoint DeepSeek lấy từ .env; Authorization chỉ chứa key trong môi trường local Backend.
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    process.exitCode = 1;
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    console.error(
      timedOut
        ? `DEEPSEEK_TIMEOUT: request timeout sau ${REQUEST_TIMEOUT_MS}ms; không retry.`
        : 'DEEPSEEK_NETWORK_ERROR: không kết nối được; không retry và không in request/response.',
    );
    return;
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  if (response.status === 401) {
    process.exitCode = 1;
    console.error(
      `DEEPSEEK_AUTHENTICATION_FAILED HTTP ${response.status}; latency_ms=${latencyMs}; kiểm tra API key.`,
    );
    return;
  }
  if (response.status === 403) {
    process.exitCode = 1;
    console.error(
      `DEEPSEEK_ACCESS_DENIED HTTP 403; latency_ms=${latencyMs}; không retry.`,
    );
    return;
  }
  if (response.status === 402) {
    process.exitCode = 1;
    console.error(
      `BLOCKED_INSUFFICIENT_BALANCE: HTTP 402; latency_ms=${latencyMs}; không tự nạp tiền.`,
    );
    return;
  }
  if (response.status === 400 || response.status === 422) {
    process.exitCode = 1;
    console.error(
      `DEEPSEEK_INVALID_PARAMETERS HTTP ${response.status}; latency_ms=${latencyMs}; kiểm tra model và tham số; body đã được bỏ qua.`,
    );
    return;
  }
  if (response.status === 429) {
    process.exitCode = 1;
    console.error(`DEEPSEEK_RATE_LIMITED HTTP 429; latency_ms=${latencyMs}; không retry.`);
    return;
  }
  if (response.status === 408 || response.status === 504) {
    process.exitCode = 1;
    console.error(`DEEPSEEK_TIMEOUT HTTP ${response.status}; latency_ms=${latencyMs}; không retry.`);
    return;
  }
  if (!response.ok) {
    process.exitCode = 1;
    console.error(
      `DEEPSEEK_PROVIDER_ERROR HTTP ${response.status}; latency_ms=${latencyMs}; response body đã được bỏ qua.`,
    );
    return;
  }

  let responseBody;
  try {
    responseBody = await response.json();
  } catch {
    process.exitCode = 1;
    console.error(
      `DEEPSEEK_INVALID_RESPONSE HTTP ${response.status}; latency_ms=${latencyMs}; body không phải JSON hợp lệ.`,
    );
    return;
  }

  try {
    reportSuccess(response.status, latencyMs, responseBody);
  } catch (error) {
    process.exitCode = 1;
    const message = error instanceof Error ? error.message : 'response không hợp lệ';
    console.error(
      `DEEPSEEK_INVALID_RESPONSE HTTP ${response.status}; latency_ms=${latencyMs}; ${message}`,
    );
  }
}

// Báo lỗi cấu hình mà không hiển thị giá trị API key hoặc dữ liệu gửi đi.
main().catch((error) => {
  process.exitCode = 1;
  const message = error instanceof Error ? error.message : 'lỗi cấu hình không xác định';
  console.error(`FAIL seekerbot configuration: ${message}`);
});
