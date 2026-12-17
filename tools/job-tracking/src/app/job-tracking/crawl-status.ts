// Kiểu dùng chung cho route quản trị local và giao diện theo dõi tiến độ.
export type Platform = "TopCV" | "ITviec";
export type Operation = "crawl" | "upload";
export type CrawlStatus = {
  status: "idle" | "running" | "succeeded" | "failed" | "blocked";
  source?: Platform;
  operation?: Operation;
  message: string;
  summary?: string;
  done?: number;
  total?: number;
  http?: number;
};
