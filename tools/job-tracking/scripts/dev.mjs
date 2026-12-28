import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs, parseEnv } from "node:util";

// Giới hạn quyền quản trị trên máy đang chạy công cụ.
const { values } = parseArgs({
  options: {
    hostname: { type: "string", short: "H", default: "127.0.0.1" },
    port: { type: "string", short: "p" },
  },
});
if (values.hostname !== "127.0.0.1") {
  process.stderr.write("Chế độ quản trị local chỉ chạy trên 127.0.0.1.\n");
  process.exit(1);
}

// Đọc cấu hình phía máy chủ từ thư mục gốc của BE.
const envFile = new URL("../../../.env", import.meta.url);
let config = {};
try {
  config = parseEnv(readFileSync(envFile, "utf8"));
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}

// Chỉ chuyển các giá trị cần thiết sang tiến trình Next.js.
const nextBin = fileURLToPath(import.meta.resolve("next/dist/bin/next"));
const args = [nextBin, "dev", "--hostname", "127.0.0.1"];
if (values.port) args.push("--port", values.port);
const server = spawn(process.execPath, args, {
  stdio: "inherit",
  env: {
    ...process.env,
    HIREUS_LOCAL_ADMIN: "1",
    HIREUS_LOCAL_PROJECT_ROOT: process.env.HIREUS_LOCAL_PROJECT_ROOT || config.HIREUS_LOCAL_PROJECT_ROOT || "",
    HIREUS_LOCAL_SUPABASE_URL: process.env.SUPABASE_URL ?? config.SUPABASE_URL ?? "",
    HIREUS_LOCAL_SUPABASE_KEY: process.env.SUPABASE_SECRET_KEY || config.SUPABASE_SECRET_KEY || config.SUPABASE_SERVICE_ROLE_KEY || "",
  },
});
server.on("error", (error) => {
  process.stderr.write("Không khởi động được Next.js (" + error.code + ").\n");
  process.exitCode = 1;
});
server.on("exit", (code) => { process.exitCode = code ?? 1; });
