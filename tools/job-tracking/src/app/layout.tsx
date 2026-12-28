import type { ReactNode } from "react";

// Layout tối thiểu cho bản kiểm tra Job Tracking chạy độc lập.
export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="vi"><body style={{ margin: 0 }}>{children}</body></html>;
}
