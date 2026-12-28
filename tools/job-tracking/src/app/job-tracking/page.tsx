import type { Metadata } from "next";
import JobTracking from "./job-tracking";
import { localAdminEnabled } from "./local-admin";
import styles from "./job-tracking.module.css";

export const metadata: Metadata = { title: "Job Tracking | HireUS" };

// Giữ route trong App Router để dùng chung layout với các phân hệ HireUS.
export default function JobTrackingPage() {
  return <div className={styles.shell} lang="vi"><JobTracking localCrawler={localAdminEnabled()} /></div>;
}
