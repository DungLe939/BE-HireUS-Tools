import type { NextConfig } from "next";

// Giữ bản xem thử độc lập, không để Next.js sinh hướng dẫn vào workspace.
// Ẩn nút công cụ dev để không che nội dung trên điện thoại khi chạy quản trị local.
const config: NextConfig = { experimental: { agentUpgrade: false }, turbopack: { root: process.cwd() }, agentRules: false, devIndicators: false };
export default config;
