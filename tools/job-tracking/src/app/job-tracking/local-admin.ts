// Bản build không cấp quyền quản trị qua biến môi trường local.
export function localAdminEnabled() {
  return process.env.NODE_ENV === "development" && process.env.HIREUS_LOCAL_ADMIN === "1";
}

// Chặn yêu cầu khác nguồn, bắt buộc Origin khi chạy lệnh ghi.
export function isLocalRequest(request: Request, requireOrigin = false) {
  const host = request.headers.get("host") ?? "";
  const origin = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  return /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)
    && ((!requireOrigin && !origin) || origin === "http://" + host)
    && (!site || site === "same-origin" || site === "none");
}
