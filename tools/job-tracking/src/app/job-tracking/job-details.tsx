import type { RefObject } from "react";
import { EmployersIcon } from "./navigation-icons";
import styles from "./job-tracking.module.css";

// Các trường tách riêng có thể chưa được điền đối với tin thu thập trước đây.
export type Source = { id: string; name: string; source: string; url?: string | null };
export type Job = {
  id: string;
  title: string | null;
  url: string;
  locations: string[] | null;
  published_at: string | null;
  deadline_at: string | null;
  min_experience_months: number | null;
  education_requirement: string | null;
  required_skills: string[] | null;
  requirements: string | null;
  raw_content: string | null;
  job_sources: Source | null;
};

// Kiểm tra đúng nền tảng, kể cả tên miền con. Không tạo liên kết từ giao thức lạ.
export function sourceUrl(company: Source | null, value = company?.url) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    const domain = company?.source === "ITviec" ? "itviec.com" : company?.source === "TopCV" ? "topcv.vn" : null;
    if (domain && url.hostname !== domain && !url.hostname.endsWith("." + domain)) return null;
    return url.href;
  } catch {
    return null;
  }
}

// Hai crawler lưu hạn chỉ có ngày ở mốc đầu ngày kế tiếp theo giờ Việt Nam.
const timeZone = "Asia/Ho_Chi_Minh";
const calendar = new Intl.DateTimeFormat("vi-VN", { timeZone, day: "2-digit", month: "2-digit", year: "numeric" });
const clock = new Intl.DateTimeFormat("vi-VN", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const missing = "Chưa cập nhật";

// Hiển thị ngày cuối nhận hồ sơ, giữ giờ cụ thể nếu nguồn có cung cấp.
function displayDate(value: string | null, deadline = false) {
  const time = Date.parse(value ?? "");
  if (!Number.isFinite(time)) return missing;
  if (clock.format(time) === "00:00" && time % 60000 === 0) return calendar.format(deadline ? time - 1 : time);
  return calendar.format(time) + " · " + clock.format(time);
}

// So sánh mốc thời gian gốc, không coi tin thiếu hạn là hết hạn.
export function deadlineState(job: Job, now: number) {
  const time = Date.parse(job.deadline_at ?? "");
  return !Number.isFinite(time) ? "unknown" : time <= now ? "expired" : "open";
}

// Mốc 00:00 đầu tháng là hạn kết thúc ngày cuối tháng trước theo quy ước crawler.
export function beforeMonth(job: Job, cutoff: number) {
  const time = Date.parse(job.deadline_at ?? "");
  return Number.isFinite(time) && time <= cutoff;
}

// Dùng chung quy tắc phân loại với bộ lọc của danh sách.
export function Status({ job, now }: { job: Job; now: number }) {
  const state = deadlineState(job, now);
  return <span className={styles.status} data-state={state}>
    {state === "open" ? "Còn hạn" : state === "expired" ? "Hết hạn" : "Chưa xác định hạn"}
  </span>;
}

// Số tháng bằng 0 có ý nghĩa khác với tin chưa có dữ liệu kinh nghiệm.
function experience(months: number | null) {
  if (months == null) return missing;
  if (months === 0) return "Không yêu cầu kinh nghiệm";
  const years = Math.floor(months / 12);
  return [years && years + " năm", months % 12 && (months % 12) + " tháng"].filter(Boolean).join(" ");
}

// Tóm tắt thông tin ứng tuyển trước, giữ nguyên nội dung dài để đối chiếu bên dưới.
export function JobDetails({ job, heading, close, now }: {
  job: Job; now: number; heading: RefObject<HTMLHeadingElement | null>; close: () => void;
}) {
  const company = job.job_sources;
  const profile = sourceUrl(company);
  const link = sourceUrl(company, job.url || null);
  const skills = [...new Set(job.required_skills?.map((skill) => skill.trim()).filter(Boolean))];
  const locations = Array.isArray(job.locations) ? job.locations.filter(Boolean).join(", ") : "";
  return <article className={styles.post}>
    <div className={styles.toolbar}>
      <button type="button" onClick={close}>← Về danh sách</button>
      {link && <a href={link} target="_blank" rel="noopener noreferrer">Mở tin gốc <span aria-hidden="true">↗</span></a>}
    </div>
    <header className={styles.hero}>
      <div className={styles.origin}><span className={styles.label}>{company?.source}</span><Status job={job} now={now} /></div>
      <h2 ref={heading} tabIndex={-1}>{job.title || "Tin tuyển dụng"}</h2>
      <div className={styles.byline}><EmployersIcon />
        {profile ? <a href={profile} target="_blank" rel="noopener noreferrer">{company?.name}</a>
          : company?.name || "Chưa rõ công ty"}
      </div>
      <dl className={styles.facts}>
        <div><dt>Nơi làm việc</dt><dd>{locations || missing}</dd></div>
        <div><dt>Ngày đăng</dt><dd>{displayDate(job.published_at)}</dd></div>
        <div><dt>Hạn ứng tuyển</dt><dd>{displayDate(job.deadline_at, true)}</dd></div>
      </dl>
    </header>
    <section className={styles.criteria}>
      <h3>Yêu cầu ứng viên</h3>
      <dl className={styles.facts}>
        <div><dt>Kinh nghiệm tối thiểu</dt><dd>{experience(job.min_experience_months)}</dd></div>
        <div><dt>Học vấn</dt><dd>{job.education_requirement?.trim() || missing}</dd></div>
        <div className={styles.skillGroup}><dt>Kỹ năng yêu cầu</dt><dd>
          {skills.length ? <ul>{skills.map((skill) => <li key={skill}>{skill}</li>)}</ul> : missing}
        </dd></div>
      </dl>
    </section>
    {job.raw_content && job.raw_content !== job.requirements && <section className={styles.copy}>
      <h3>Mô tả công việc</h3><p>{job.raw_content}</p>
    </section>}
    {job.requirements && <section className={styles.copy}>
      <h3>Yêu cầu chi tiết</h3><p>{job.requirements}</p>
    </section>}
  </article>;
}
