const REQUEST_TIMEOUT_MS = 20000;

// Lấy cấu hình cần thiết mà không hiển thị giá trị API key.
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

// Gọi DeepSeek GET /models một lần, phân loại lỗi an toàn và kiểm tra model đã cấu hình.
async function main() {
  const apiKey = requireEnvironment('SEEKERBOT_API_KEY');
  const baseUrl = requireEnvironment('SEEKERBOT_BASE_URL').replace(/\/$/, '');
  const configuredModel = requireEnvironment('SEEKERBOT_MODEL');
  validateBaseUrl(baseUrl);

  let response;
  try {
    response = await fetch(`${baseUrl}/models`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    throw new Error(
      timedOut
        ? `DEEPSEEK_TIMEOUT: GET /models timeout sau ${REQUEST_TIMEOUT_MS}ms; không retry.`
        : 'DEEPSEEK_NETWORK_ERROR: không kết nối được GET /models; không retry và không in credentials.',
    );
  }

  if (response.status === 401) {
    throw new Error(
      `DEEPSEEK_AUTHENTICATION_FAILED: GET /models trả HTTP ${response.status}; kiểm tra API key.`,
    );
  }
  if (response.status === 403) {
    throw new Error('DEEPSEEK_ACCESS_DENIED: GET /models trả HTTP 403.');
  }
  if (response.status === 402) {
    throw new Error('BLOCKED_INSUFFICIENT_BALANCE: DeepSeek trả HTTP 402; không tự nạp số dư.');
  }
  if (response.status === 429) {
    throw new Error('DEEPSEEK_RATE_LIMITED: GET /models bị giới hạn HTTP 429; không retry.');
  }
  if (!response.ok) {
    throw new Error(`DEEPSEEK_PROVIDER_ERROR: GET /models thất bại HTTP ${response.status}; response body đã được bỏ qua.`);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    throw new Error('DEEPSEEK_INVALID_RESPONSE: GET /models trả nội dung không phải JSON hợp lệ.');
  }

  if (!body || !Array.isArray(body.data)) {
    throw new Error('DEEPSEEK_INVALID_RESPONSE: GET /models trả schema không đúng dạng data[].');
  }

  const modelIds = body.data
    .map((model) => (model && typeof model.id === 'string' ? model.id : null))
    .filter(Boolean);
  if (modelIds.length === 0) {
    throw new Error('DEEPSEEK_INVALID_RESPONSE: GET /models không có model ID hợp lệ để cấu hình.');
  }

  const modelAvailable = modelIds.includes(configuredModel);
  console.log(
    `PASS DeepSeek GET /models HTTP ${response.status}; auth=accepted; model_ids=${modelIds.length}; configured_model=${configuredModel}; configured_model_available=${modelAvailable}`,
  );
  for (const modelId of modelIds) {
    console.log(modelId);
  }
  if (!modelAvailable) {
    process.exitCode = 1;
    console.error('DEEPSEEK_MODEL_UNAVAILABLE: SEEKERBOT_MODEL chưa có trong danh sách; chưa gửi completion.');
  }
}

// Chỉ báo lỗi đã lọc; không ghi API key, request header hoặc response body.
main().catch((error) => {
  const message = error instanceof Error ? error.message : 'lỗi cấu hình không xác định';
  console.error(`FAIL seekerbot models: ${message}`);
  process.exitCode = 1;
});
