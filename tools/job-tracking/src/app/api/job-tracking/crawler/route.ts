import { createInterface } from "node:readline";
import type { CrawlStatus } from "@/app/job-tracking/crawl-status";
import { spawn } from "node:child_process";
import { isAbsolute, join } from "node:path";
import { NextResponse } from "next/server";
import { isLocalRequest, localAdminEnabled } from "@/app/job-tracking/local-admin";

export const runtime = "nodejs";

// Giữ trạng thái khi Next.js tải lại route trong chế độ dev.
const localProcess = globalThis as typeof globalThis & { hireusJobTask?: CrawlStatus };
const noStore = { "Cache-Control": "no-store" };

// Tránh cache để người dùng thấy đúng lượt đang chạy khi mở lại trang.
function snapshot(status = 200) {
  return NextResponse.json(
    localProcess.hireusJobTask ?? { status: "idle", message: "" },
    { status, headers: noStore },
  );
}

// Chỉ trình duyệt quản trị cùng máy mới được đọc tiến độ.
export function GET(request: Request) {
  if (!localAdminEnabled()) return new NextResponse(null, { status: 404 });
  if (!isLocalRequest(request)) return new NextResponse(null, { status: 403 });
  return snapshot();
}

// Chỉ chấp nhận số đếm và giai đoạn đã biết. Log thô có thể chứa thông tin riêng.
function updateProgress(task: CrawlStatus, line: string) {
  if (!line.startsWith("JT ") || task.status !== "running") return;
  try {
    const event = JSON.parse(line.slice(3));
    const { stage, done, total, found = 0, pending = 0, blacklist = 0, review = 0 } = event;
    if (![done, total, found, pending, blacklist, review].every((n) => Number.isSafeInteger(n) && n >= 0)) return;
    switch (stage) {
      case "blocked":
        // Giữ số tin đã xử lý, chỉ hiển thị mã HTTP thuộc nhóm bị giới hạn.
        if ([401, 403, 429].includes(event.http)) task.http = event.http;
        return;
      case "listing":
        task.message = "Đang quét danh sách · " + done + " trang đã đọc";
        task.summary = found ? found + " tin trong danh sách đã lưu" : "";
        break;
      case "filter":
        task.summary = pending + " tin mới phù hợp · " + blacklist + " bị loại · " + review + " chờ duyệt";
        task.message = "Đã lọc tiêu đề";
        break;
      case "details":
        task.message = total ? "Đang tải chi tiết" : "Không còn tin chờ tải";
        break;
      case "job_sources":
        task.message = "Đang cập nhật nhà tuyển dụng";
        break;
      case "job_opportunities":
        task.message = "Đang cập nhật tin tuyển dụng";
        break;
      default:
        return;
    }
    task.done = done;
    task.total = total;
  } catch {
    // Bỏ qua dòng tiến độ bị ngắt. Mã thoát quyết định kết quả cuối.
  }
}

// Chặn yêu cầu ngoài localhost, tránh khởi chạy trùng sau khi đọc body bất đồng bộ.
export async function POST(request: Request) {
  if (!localAdminEnabled()) return new NextResponse(null, { status: 404 });
  if (!isLocalRequest(request, true)) return new NextResponse(null, { status: 403 });
  const body = await request.json().catch(() => null);
  const source = body?.source;
  const operation = body?.operation;
  if ((source !== "TopCV" && source !== "ITviec") || (operation !== "crawl" && operation !== "upload")) {
    return NextResponse.json({ error: "Nguồn hoặc thao tác không hợp lệ." }, { status: 400 });
  }
  if (localProcess.hireusJobTask?.status === "running") return snapshot(202);
  const root = process.env.HIREUS_LOCAL_PROJECT_ROOT;
  if (!root || !isAbsolute(root)) {
    return NextResponse.json({ error: "Đặt HIREUS_LOCAL_PROJECT_ROOT trong .env của BE thành đường dẫn tuyệt đối đến thư mục crawler rồi khởi động lại." }, { status: 503 });
  }

  // Dùng danh sách lệnh cố định, không cho trình duyệt truyền đường dẫn hay tham số shell.
  const uploading = operation === "upload";
  const args = uploading ? ["___upload_jobs.py", "--source", source.toLowerCase()]
    : source === "TopCV" ? ["___crawl_topcv.py", "auto"] : ["___crawl_itviec.py"];
  const task: CrawlStatus = {
    source, operation, status: "running",
    message: uploading ? "Đang kiểm tra dữ liệu trước khi gửi" : "Đang mở trình duyệt",
  };
  localProcess.hireusJobTask = task;

  // Sự kiện close có thể đến sau error, giữ nguyên thông báo khởi động thất bại.
  function failStart() {
    task.status = "failed";
    task.message = "Không khởi động được Python. Kiểm tra .venv của dự án.";
  }
  try {
    const python = process.platform === "win32"
      ? join(root, ".venv", "Scripts", "python.exe") : join(root, ".venv", "bin", "python");
    const child = spawn(python, ["-X", "utf8", "-u", ...args], {
      cwd: root, stdio: ["ignore", "pipe", "inherit"], windowsHide: true,
      env: { ...process.env, HIREUS_PROGRESS: "1" },
    });
    // Đọc từng dòng để xử lý đúng khi một thông báo bị tách thành nhiều chunk.
    createInterface({ input: child.stdout }).on("line", (line) => updateProgress(task, line));
    child.once("error", failStart);
    child.once("close", (code) => {
      if (task.status !== "running") return;
      if (code === 0) {
        task.status = "succeeded";
        task.message = uploading ? "Đã cập nhật Supabase." :
          task.total ? "Đã lưu chi tiết trên máy." : "Đã kiểm tra xong. Không có tin mới cần tải.";
      } else if (code === 3) {
        task.status = "blocked";
        task.message = (task.http ? "HTTP " + task.http + " · " : "") +
          "Nguồn chặn hoặc giới hạn truy cập. Đã giữ tiến độ. Vui lòng thử lại sau.";
      } else {
        task.status = "failed";
        task.message = code === 75 ? "CloakBrowser đã hết phiên. Đóng phiên khác rồi thử lại."
          : uploading ? "Chưa hoàn tất tải lên. Kiểm tra dữ liệu và kết nối Supabase trong terminal."
          : "Chưa hoàn tất kiểm tra. Xem lỗi trong terminal rồi thử lại để tiếp tục.";
      }
    });
  } catch {
    failStart();
  }
  return snapshot(202);
}
