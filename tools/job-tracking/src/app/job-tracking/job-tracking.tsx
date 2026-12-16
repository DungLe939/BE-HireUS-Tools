"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CrawlStatus, Operation, Platform } from "./crawl-status";
import { MonthPicker } from "./month-picker";
import { ListDivider } from "./list-divider";
import styles from "./job-tracking.module.css";

import { EmployersIcon, JobsIcon } from "./navigation-icons";
import { beforeMonth, deadlineState, JobDetails, Status, type Job, type Source, sourceUrl } from "./job-details";

type Dataset = { localAdmin: boolean; jobs: Job[]; employers: Source[] };
type View = "jobs" | "employers" | "admin";
const filters = ["Tất cả", "ITviec", "TopCV"] as const;

// Chỉ thêm mục quản trị vào thanh điều hướng khi chạy bản local.
const views = [
  { id: "jobs", title: "Tin tuyển dụng", icon: <JobsIcon /> },
  { id: "employers", title: "Nhà tuyển dụng", icon: <EmployersIcon /> },
] as const;

// Gọi route cùng origin, phiên do cookie HttpOnly của Next.js quản lý.
async function request(path = "", payload?: object, signal?: AbortSignal) {
  const response = await fetch("/api/job-tracking" + path, {
    method: payload ? "POST" : "GET",
    headers: payload ? { "Content-Type": "application/json" } : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
    cache: "no-store",
    signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw Object.assign(new Error(data?.error || "Không phản hồi được yêu cầu. Vui lòng thử lại."), { status: response.status });
  return data;
}

// Tìm được tên tiếng Việt dù người dùng nhập không dấu.
function normalizeSearch(value: string) {
  return value.toLocaleLowerCase("vi").normalize("NFD").replace(/\p{M}/gu, "").replaceAll("đ", "d");
}

// Hiển thị danh sách và chi tiết trong cùng khung giao diện HireUS.
export default function JobTracking({ localCrawler }: { localCrawler: boolean }) {
  const [data, setData] = useState<Dataset | null>(null);
  // Cả danh sách dùng chung một đồng hồ, chỉ cập nhật khi có hạn vừa qua.
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let next = Infinity;
    for (const job of data?.jobs ?? []) {
      const deadline = Date.parse(job.deadline_at ?? "");
      if (deadline > now && deadline < next) next = deadline;
    }
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(next - Date.now(), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [now, data]);
  const [view, setView] = useState<View>("jobs");
  const [selected, setSelected] = useState<Job | null>(null);
  const [filter, setFilter] = useState<typeof filters[number]>("Tất cả");
  const [companyFilter, setCompanyFilter] = useState<Source | null>(null);
  const [availability, setAvailability] = useState("all");
  const [month, setMonth] = useState("");
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [needsLogin, setNeedsLogin] = useState(false);
  const [platform, setPlatform] = useState<Platform>("TopCV");
  const [crawl, setCrawl] = useState<CrawlStatus | null>(null);
  const [startingCrawl, setStartingCrawl] = useState(false);
  const [crawlError, setCrawlError] = useState("");
  const runningCrawl = crawl?.status === "running";
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const lastJobButton = useRef<HTMLButtonElement>(null);

  // Khôi phục phiên sau khi mở route và hủy request khi người dùng rời trang.
  useEffect(() => {
    const controller = new AbortController();
    request("", undefined, controller.signal).then((result: Dataset) => {
      if (!controller.signal.aborted) {
        setData(result);
      }
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setNeedsLogin(error.status === 401);
        if (error.status !== 401) setMessage(error.message);
      }
    }).finally(() => {
      if (!controller.signal.aborted) setCheckingSession(false);
    });
    return () => controller.abort();
  }, []);

  // Duy trì tiến độ khi chuyển tab và hủy bộ đếm khi rời trang.
  useEffect(() => {
    if (!localCrawler || startingCrawl) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    // Chỉ đặt lịch sau khi yêu cầu trước đã trả về.
    async function checkCrawl() {
      try {
        const result: CrawlStatus = await request("/crawler", undefined, controller.signal);
        if (controller.signal.aborted) return;
        setCrawl(result);
        if (result.source && result.status === "running") setPlatform(result.source);
        setCrawlError("");
        if (result.status !== "running") return;
      } catch (error) {
        if (controller.signal.aborted) return;
        setCrawlError(error instanceof Error ? error.message : "Không đọc được trạng thái crawler.");
        if (!runningCrawl) return;
      }
      timer = setTimeout(checkCrawl, 2_000);
    }
    void checkCrawl();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [localCrawler, runningCrawl, startingCrawl]);

  // Danh sách trên web chỉ đổi sau khi ghi thành công vào Supabase.
  useEffect(() => {
    if (crawl?.status !== "succeeded" || crawl.operation !== "upload") return;
    const controller = new AbortController();
    request("", undefined, controller.signal).then((result: Dataset) => {
      if (!controller.signal.aborted) setData(result);
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("Chưa tải lại được danh sách tin. Hãy bấm Tải lại dữ liệu.");
    });
    return () => controller.abort();
  }, [crawl?.status, crawl?.operation]);

  // Kiểm tra chỉ lưu trên máy. Ghi dữ liệu chung cần thao tác riêng của quản trị viên.
  async function startCrawl(operation: Operation) {
    if (operation === "upload" && !window.confirm("Cập nhật tin đã tải của " + platform + " lên Supabase chung?")) return;
    setStartingCrawl(true);
    setCrawlError("");
    try {
      setCrawl(await request("/crawler", { source: platform, operation }));
    } catch (error) {
      setCrawlError(error instanceof Error ? error.message : "Không chạy được crawler.");
    } finally {
      setStartingCrawl(false);
    }
  }

  // Đưa focus tới chi tiết khi chọn tin, kể cả lúc hai cột xếp dọc trên điện thoại.
  useEffect(() => {
    if (!selected) return;
    detailHeading.current?.focus({ preventScroll: true });
    detailHeading.current?.closest("section")?.scrollTo(0, 0);
    if (window.matchMedia("(max-width: 900px)").matches) window.scrollTo(0, 0);
  }, [selected]);

  // Đóng chi tiết và trả focus về đúng hàng vừa mở.
  function closeDetail() {
    setSelected(null);
    requestAnimationFrame(() => lastJobButton.current?.focus());
  }

  // Đặt lại các bộ lọc tuyển dụng mà không thay đổi nguồn đang chọn để crawl.
  function resetJobs() {
    setCompanyFilter(null);
    setMonth("");
    setAvailability("all");
    setQuery("");
    setSelected(null);
  }

  // Làm sạch bộ lọc thuộc màn hình cũ khi đổi mục.
  function navigate(next: View) {
    setView(next);
    resetJobs();
    setFilter("Tất cả");
  }

  // Lấy phiên rồi tải dữ liệu theo quyền của tài khoản vừa đăng nhập.
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    setBusy(true);
    setMessage("");
    try {
      await request("/login", { email: values.get("email"), password: values.get("password") });
      form.reset();
      setNeedsLogin(false);
      await loadAccountData();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Đăng nhập thất bại.");
    } finally {
      setBusy(false);
    }
  }

  // Cho tải lại dữ liệu khi phiên đăng nhập đã tạo nhưng truy vấn chưa thành công.
  async function loadAccountData() {
    setMessage("");
    setBusy(true);
    try {
      setData(await request());
      if (!data && !localCrawler) navigate("jobs");
    } catch (error) {
      if ((error as { status?: number })?.status === 401) {
        setData(null);
        setNeedsLogin(true);
      }
      setMessage(error instanceof Error ? error.message : "Không tải được dữ liệu tài khoản.");
    } finally {
      setBusy(false);
    }
  }

  // Bỏ dữ liệu cá nhân khỏi màn hình sau khi server xóa cookie.
  async function logout() {
    setBusy(true);
    try {
      await request("/logout", {});
      setData(null);
      setNeedsLogin(true);
      navigate("jobs");
      setMessage("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Đăng xuất thất bại.");
    } finally {
      setBusy(false);
    }
  }

  // Kết hợp tìm kiếm không dấu với bộ lọc riêng của danh bạ.
  const directory = view === "employers";
  const term = normalizeSearch(query.trim());
  const match = (value: string) => !term || normalizeSearch(value).includes(term);
  // So sánh theo giờ Việt Nam, loại tin thiếu hạn khi người dùng chọn tháng.
  const cutoff = month ? Date.parse(month + "-01T00:00:00+07:00") : null;
  const jobs = view !== "jobs" ? [] : (data?.jobs ?? []).filter((job) =>
    (!companyFilter || job.job_sources?.id === companyFilter.id) &&
    (availability === "all" || deadlineState(job, now) === availability) &&
    (cutoff === null || beforeMonth(job, cutoff)) &&
    match((job.title ?? "") + " " + (job.job_sources?.name ?? "")));
  const companies = directory ? (data?.employers ?? []).filter((company) =>
    (filter === "Tất cả" || company.source === filter) && match(company.name)) : [];
  const count = directory ? companies.length : jobs.length;
  // Đếm một lượt theo ID, không gộp nhầm hai công ty trùng tên.
  const totals = new Map<string, number>();
  if (directory) {
    for (const job of data?.jobs ?? []) {
      const id = job.job_sources?.id;
      if (id) totals.set(id, (totals.get(id) ?? 0) + 1);
    }
  }
  const activeJob = selected && jobs.find((job) => job.id === selected.id);

  return <>
    <nav className={styles.rail} aria-label="Job Tracking">
      <span className={styles.mark} aria-hidden="true">✧</span>
      {views.map((item) => <button key={item.id} type="button" title={item.title} aria-label={item.title}
        aria-current={view === item.id ? "page" : undefined} onClick={() => navigate(item.id)}>
        {item.icon}<span className={styles.navLabel}>{item.title}</span>
      </button>)}
      {localCrawler && <button type="button" title="Quản lý dữ liệu" aria-label="Quản lý dữ liệu"
        aria-current={view === "admin" ? "page" : undefined} onClick={() => navigate("admin")}>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.75" strokeLinecap="round" aria-hidden="true">
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0" />
        </svg>
        <span className={styles.navLabel}>Quản lý dữ liệu</span>
      </button>}
    </nav>
    {/* Tách các thao tác quản trị khỏi hai màn hình tra cứu, giữ tiến trình ở component cha. */}
    {localCrawler && view === "admin" ? <section className={styles.admin} aria-labelledby="admin-heading">
      <header>
        <p className={styles.label}>Job Tracking</p>
        <h1 id="admin-heading">Quản lý dữ liệu</h1>
      </header>
      <div className={styles.adminTools}>
        <section className={styles.localAccount}>
          <p className={styles.accountInfo}>
            <strong>Dữ liệu Supabase</strong>
            <span>Cập nhật danh sách từ cơ sở dữ liệu</span>
          </p>
          <button className={styles.reloadButton} type="button" disabled={busy || checkingSession} onClick={loadAccountData}>
            <span aria-hidden="true">↻</span>
            {busy ? "Đang tải…" : "Tải lại dữ liệu"}
          </button>
        </section>
        {/* Giữ kết quả gần nhất kèm tên nguồn để tránh nhầm khi đổi lựa chọn. */}
        <section className={styles.crawlerActions} aria-label="Kiểm tra tin mới">
          <div className={styles.crawlHeader}>
            <strong>Kiểm tra tin mới</strong>
            <span className={styles.label}>Quản trị local</span>
          </div>
          <div className={styles.crawlControls}>
            <select aria-label="Nguồn tuyển dụng" value={platform} disabled={startingCrawl || runningCrawl}
              onChange={(event) => setPlatform(event.target.value as Platform)}>
              <option>TopCV</option><option>ITviec</option>
            </select>
            <button type="button" disabled={startingCrawl || runningCrawl} onClick={() => startCrawl("crawl")}>
              {runningCrawl && crawl.operation === "crawl" ? "Đang kiểm tra…" : "Kiểm tra"}
            </button>
          </div>
          <div role={crawl?.status === "failed" || crawl?.status === "blocked" ? "alert" : "status"}
            className={styles.crawlStatus} data-state={crawl?.status}>
            {startingCrawl ? "Đang gửi yêu cầu…" : crawl?.source ? <>
              <strong>{crawl.source} · {crawl.operation === "upload" ? "Supabase" : "Thu thập tin"}</strong>
              <span>{crawl.message} {!!crawl.total && <b>{crawl.done}/{crawl.total}</b>}</span>
              {crawl.summary && <span>{crawl.summary}</span>}
              {runningCrawl && <progress aria-label="Tiến độ xử lý" max={crawl.total || 1}
                value={crawl.total ? crawl.done : undefined} />}
            </> : "Tin được lưu trên máy. Tải lên Supabase để cập nhật danh sách chung."}
          </div>
          {crawlError && <p role="alert">{crawlError}</p>}
          <button type="button" disabled={startingCrawl || runningCrawl}
            onClick={() => startCrawl("upload")}>Tải {platform} lên Supabase</button>
        </section>
      </div>
      {message && <p role="alert">{message}</p>}
    </section> : <>
      <section id="jobs-list" key={view} className={styles.list} data-directory={directory} data-reading={!!activeJob} aria-labelledby="job-tracking-title">
        <header>
          <p className={styles.label}>Job Tracking</p>
          <h1 id="job-tracking-title" tabIndex={-1}>{views.find((item) => item.id === view)?.title}
            {data && <span className={styles.count}>{count}</span>}
          </h1>
        </header>
        {/* Lọc công ty ngay trên danh mục đã tải, giữ từ khóa khi đổi nguồn. */}
        {data && <div className={styles.tools}>
          <input type="search" aria-label={directory ? "Tìm theo tên công ty" : "Tìm theo vị trí hoặc công ty"}
            placeholder={directory ? "Tìm theo tên công ty" : "Tìm theo vị trí hoặc công ty"}
            value={query} onChange={(event) => { setQuery(event.target.value); setSelected(null); }} />
          {!directory && <div className={styles.jobFilters}>
            <label>Trạng thái
              <select value={availability} onChange={(event) => { setAvailability(event.target.value); setSelected(null); }}>
                <option value="all">Tất cả</option>
                <option value="open">Còn hạn</option>
                <option value="expired">Hết hạn</option>
              </select>
            </label>
            <MonthPicker value={month} onChange={(value) => { setMonth(value); setSelected(null); }} />
            {companyFilter && <button type="button" className={styles.chip}
              aria-label={"Bỏ lọc công ty " + companyFilter.name}
              onClick={() => { setCompanyFilter(null); setSelected(null); }}>{companyFilter.name} ×</button>}
            {(month || availability !== "all" || companyFilter || query) &&
              <button className={styles.reset} type="button" onClick={resetJobs}>Xóa bộ lọc</button>}
          </div>}
          {directory && <div className={styles.filters} role="group" aria-label="Lọc theo nền tảng">
            {filters.map((name) => <button key={name} type="button" aria-pressed={filter === name}
              onClick={() => setFilter(name)}>{name}</button>)}
          </div>}
        </div>}
        {(checkingSession || busy) && <p role="status">Đang tải…</p>}
        {data && directory && <div className={styles.companies}>
          {companies.map((company) => {
            // Đi thẳng tới hồ sơ gốc, không bật liên kết khi URL sai tên miền.
            const href = sourceUrl(company);
            const body = <>
              <span className={styles.monogram} aria-hidden="true">{company.name.trim().charAt(0).toUpperCase()}</span>
              <span><strong>{company.name}</strong><small>{company.source}{!href && " · Thiếu liên kết"}</small></span>
              {href && <span aria-hidden="true">↗</span>}
            </>;
            return <article key={company.id} className={styles.companyCard}>
              {href ? <a className={styles.company} href={href} target="_blank" rel="noopener noreferrer">{body}</a>
                : <div className={styles.company}>{body}</div>}
              <button type="button" aria-label={"Xem công việc của " + company.name}
                onClick={() => {
                  // Quay về đầu danh sách đã giới hạn theo đúng nguồn tuyển dụng.
                  navigate("jobs");
                  setCompanyFilter(company);
                  requestAnimationFrame(() => document.getElementById("job-tracking-title")?.focus());
                }}>
                Xem công việc <span>({totals.get(company.id) ?? 0})</span>
              </button>
            </article>;
          })}
        </div>}
        {!directory && <div className={styles.results} key={companyFilter?.id ?? "all"}>
        {jobs.map((job) => <button className={styles.row} type="button" key={job.id} aria-pressed={activeJob?.id === job.id}
          onClick={(event) => { lastJobButton.current = event.currentTarget; setSelected(job); }}>
          <strong>{job.title || "Tin tuyển dụng"}</strong>
          <span>{job.job_sources?.name || "Chưa rõ công ty"}</span>
          <span className={styles.meta}><span>{job.job_sources?.source}</span><Status job={job} now={now} /></span>
        </button>)}
        </div>}
        {data && !count && <p role="status" className={styles.empty}>Không có kết quả phù hợp.</p>}
      </section>
      {!directory && <ListDivider />}
      <section className={styles.detail} data-directory={directory} aria-label="Chi tiết và tài khoản">
        {activeJob ? <JobDetails now={now} job={activeJob} heading={detailHeading} close={closeDetail} />
          : data && !directory && <div className={styles.prompt}>
            <JobsIcon /><h2>Chi tiết tuyển dụng</h2>
            <p>Chọn một tin để xem yêu cầu, địa điểm và hạn ứng tuyển.</p>
          </div>}
        {!needsLogin && !checkingSession && data && !data.localAdmin &&
          <button type="button" disabled={busy} onClick={logout}>Đăng xuất</button>}
        {!directory && !localCrawler && !data && !needsLogin && !checkingSession &&
          <button type="button" disabled={busy} onClick={loadAccountData}>Tải lại dữ liệu</button>}
        {needsLogin && <form className={styles.card} onSubmit={login}>
            <h2>Đăng nhập Supabase</h2>
            <label>Email<input name="email" type="email" autoComplete="username" required /></label>
            <label>Mật khẩu<input name="password" type="password" autoComplete="current-password" required /></label>
            <button type="submit" disabled={busy}>{busy ? "Đang đăng nhập…" : "Đăng nhập"}</button>
          </form>}
        {message && <p role="alert">{message}</p>}
      </section>
    </>}
  </>;
}
