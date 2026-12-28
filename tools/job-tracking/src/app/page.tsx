import { redirect } from "next/navigation";

// Mở phân hệ Job Tracking ngay từ URL gốc của bản xem thử.
export default function Home() {
  redirect("/job-tracking");
}
