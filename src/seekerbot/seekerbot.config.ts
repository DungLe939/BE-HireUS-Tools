export interface SeekerBotConfiguration {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
}

// Đọc cấu hình provider phía server và chỉ nhận HTTPS OpenAI-compatible do môi trường cung cấp.
export function loadSeekerBotConfiguration(
  values: Record<string, string | undefined>,
): SeekerBotConfiguration {
  const rawBaseUrl = values.SEEKERBOT_BASE_URL?.trim();
  const apiKey = values.SEEKERBOT_API_KEY?.trim();
  const model = values.SEEKERBOT_MODEL?.trim();

  if (!rawBaseUrl) {
    throw new Error('Thiếu biến cấu hình SEEKERBOT_BASE_URL.');
  }
  if (!apiKey) {
    throw new Error('Thiếu biến cấu hình SEEKERBOT_API_KEY.');
  }
  if (!model) {
    throw new Error('Thiếu biến cấu hình SEEKERBOT_MODEL.');
  }

  let parsedBaseUrl: URL;
  try {
    parsedBaseUrl = new URL(rawBaseUrl);
  } catch {
    throw new Error('SEEKERBOT_BASE_URL phải là URL tuyệt đối hợp lệ.');
  }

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

  const rawTimeout = values.SEEKERBOT_TIMEOUT_MS?.trim() || '30000';
  const timeoutMs = Number(rawTimeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 60000) {
    throw new Error('SEEKERBOT_TIMEOUT_MS phải là số nguyên từ 1000 đến 60000.');
  }

  return {
    // Chỉ nhận URL do quản trị viên đặt trong môi trường; body từ Frontend không chọn host provider.
    baseUrl: `${parsedBaseUrl.origin}${parsedBaseUrl.pathname.replace(/\/+$/u, '')}`,
    apiKey,
    model,
    timeoutMs,
  };
}
