import { NextRequest, NextResponse } from "next/server";
import { isLocalRequest, localAdminEnabled } from "@/app/job-tracking/local-admin";

const cookieName = "hireus_job_tracking";
const noStore = { "Cache-Control": "no-store" };
// Chỉ lấy hai danh mục đang hiển thị và các trường yêu cầu đã tách từ tin.
const queries = {
  jobs: ["job_opportunities",
    "id,title,locations,published_at,deadline_at,required_skills,min_experience_months,education_requirement,requirements,raw_content,url,job_sources(id,name,source,url)",
    "published_at.desc.nullslast,id.desc"],
  employers: ["job_sources", "id,name,source,url", "name.asc,id.asc"],
} as const;

type Access = { url: string; key: string; bearer?: string };

class SupabaseError extends Error {
  // Giữ mã lỗi để phân biệt lỗi schema và lỗi xác thực.
  constructor(public status: number, public code?: string, message?: string) {
    super(message);
  }
}

// Chọn khóa theo chế độ và giới hạn đích gửi khóa ở Supabase.
function supabaseAccess(localAdmin: boolean, token?: string): Access {
  const url = (localAdmin ? process.env.HIREUS_LOCAL_SUPABASE_URL : process.env.SUPABASE_URL)?.replace(/\/$/, "");
  const key = localAdmin ? process.env.HIREUS_LOCAL_SUPABASE_KEY : process.env.SUPABASE_PUBLISHABLE_KEY;
  const legacyKey = key && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(key);
  const validKey = localAdmin ? key?.startsWith("sb_secret_") || legacyKey : key?.startsWith("sb_publishable_");
  if (!url || !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url) || !key || !validKey) {
    throw new Error(localAdmin ? "admin-config" : "config");
  }
  return { url, key, bearer: localAdmin && legacyKey ? key : token };
}

// Không lưu cache dữ liệu riêng tư hoặc chuyển khóa qua redirect.
async function supabase(path: string, access: Access, credentials?: { email: string; password: string }) {
  const response = await fetch(access.url + path, {
    method: credentials ? "POST" : "GET",
    headers: {
      apikey: access.key,
      ...(access.bearer ? { Authorization: "Bearer " + access.bearer } : {}),
      ...(credentials ? { "Content-Type": "application/json" } : {}),
    },
    body: credentials ? JSON.stringify(credentials) : undefined,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new SupabaseError(response.status, error?.code, error?.message);
  }
  return response.json();
}

// Phân trang theo thứ tự ổn định, kể cả khi giới hạn PostgREST nhỏ hơn yêu cầu.
async function readRows(kind: keyof typeof queries, access: Access) {
  const [table, fields, order] = queries[kind];
  let select: string = fields;
  const rows: unknown[] = [];
  for (;;) {
    const params = new URLSearchParams({ select, order, limit: "100", offset: String(rows.length) });
    let page: unknown[];
    try {
      page = await supabase("/rest/v1/" + table + "?" + params, access);
    } catch (error) {
      // Schema crawler cũ lưu URL bài gốc trong original_url.
      if (kind === "jobs" && !rows.length && select === fields && error instanceof SupabaseError
        && error.code === "42703" && error.message.includes("job_opportunities.url")) {
        select = fields.replace(",url,", ",url:original_url,");
        continue;
      }
      throw error;
    }
    if (!Array.isArray(page)) throw new Error("invalid-data");
    if (!page.length) return rows;
    rows.push(...page);
  }
}

// Chỉ trả thông báo chung, không đưa chi tiết upstream hoặc khóa ra trình duyệt.
function failure(error: unknown, login = false, localAdmin = false) {
  const message = error instanceof Error ? error.message : "";
  if (message === "admin-config") return NextResponse.json({ error: "Kiểm tra SUPABASE_URL và khóa Supabase phía máy chủ trong .env ở thư mục gốc." }, { status: 503 });
  if (message === "config") return NextResponse.json({ error: "Thêm SUPABASE_URL và SUPABASE_PUBLISHABLE_KEY vào .env.local của frontend." }, { status: 503 });
  const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined;
  if (cause?.code === "ENOTFOUND" || cause?.code === "EAI_AGAIN") {
    return NextResponse.json({ error: "Không phân giải được địa chỉ Supabase. Kiểm tra SUPABASE_URL và kết nối mạng." }, { status: 502 });
  }
  const status = error instanceof SupabaseError ? error.status : 0;
  if (localAdmin && [401, 403].includes(status)) {
    return NextResponse.json({ error: "Supabase từ chối khóa quản trị. Kiểm tra khóa và project trong .env ở thư mục gốc." }, { status: 502 });
  }
  if (status === 401 || (login && [400, 422].includes(status))) {
    return NextResponse.json({ error: login ? "Email hoặc mật khẩu không hợp lệ." : "Phiên đã hết hạn. Hãy đăng nhập lại." }, { status: 401 });
  }
  return NextResponse.json({ error: "Không đọc được dữ liệu Supabase. Kiểm tra kết nối, schema và RLS." }, { status: 502 });
}

// Kiểm tra phiên trước khi đọc dữ liệu tuyển dụng.
export async function GET(request: NextRequest, context: RouteContext<"/api/job-tracking/[[...action]]">) {
  const { action } = await context.params;
  if (action?.length) return new NextResponse(null, { status: 404 });
  const localAdmin = localAdminEnabled();
  const token = request.cookies.get(cookieName)?.value;
  if (localAdmin) {
    if (!isLocalRequest(request)) return new NextResponse(null, { status: 403 });
  } else if (!token) {
    return NextResponse.json({ error: "Đăng nhập để xem dữ liệu Supabase." }, { status: 401 });
  }
  try {
    const access = supabaseAccess(localAdmin, token);
    // Tải song song hai danh mục theo quyền của phiên hiện tại.
    const [jobs, employers] = await Promise.all([readRows("jobs", access), readRows("employers", access)]);
    return NextResponse.json({ jobs, employers, localAdmin }, { headers: noStore });
  } catch (error) {
    return failure(error, false, localAdmin);
  }
}

// Đăng nhập hoặc đăng xuất cùng origin, giữ JWT trong cookie HttpOnly.
export async function POST(request: NextRequest, context: RouteContext<"/api/job-tracking/[[...action]]">) {
  if (localAdminEnabled()) return new NextResponse(null, { status: 405 });
  if (request.headers.get("origin") !== request.nextUrl.origin) return new NextResponse(null, { status: 403 });
  const { action } = await context.params;
  const route = action?.length === 1 ? action[0] : undefined;
  if (route === "logout") {
    const response = NextResponse.json({});
    response.cookies.set(cookieName, "", { path: "/api/job-tracking", maxAge: 0 });
    return response;
  }
  if (route !== "login") return new NextResponse(null, { status: 404 });
  const body = await request.json().catch(() => null);
  if (typeof body?.email !== "string" || typeof body?.password !== "string" || !body.email || !body.password) {
    return NextResponse.json({ error: "Nhập email và mật khẩu." }, { status: 400 });
  }
  try {
    const session = await supabase("/auth/v1/token?grant_type=password", supabaseAccess(false), { email: body.email, password: body.password });
    if (typeof session.access_token !== "string") throw new Error("session");
    const response = NextResponse.json({});
    response.cookies.set(cookieName, session.access_token, {
      httpOnly: true,
      sameSite: "strict",
      secure: request.nextUrl.protocol === "https:",
      path: "/api/job-tracking",
      maxAge: Math.min(Number(session.expires_in) || 3600, 3600),
    });
    return response;
  } catch (error) {
    return failure(error, true);
  }
}
