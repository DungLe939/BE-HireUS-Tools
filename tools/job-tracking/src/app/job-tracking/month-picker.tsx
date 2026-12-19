import { useRef, useState } from "react";
import styles from "./job-tracking.module.css";

// Lấy tháng hiện tại theo cùng múi giờ với hạn nộp hồ sơ.
function currentMonth() {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit",
  }).format(new Date());
}

// Chỉ áp dụng bộ lọc khi chọn tháng. Đổi năm hoặc đóng hộp thoại không làm mất lựa chọn cũ.
export function MonthPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [year, setYear] = useState("");
  const valid = /^[1-9][0-9]{3}$/.test(year) && Number(year) >= 1900;

  // Mở tại năm được chọn hoặc năm hiện tại nếu chưa có hạn.
  function open() {
    setYear((value || currentMonth()).slice(0, 4));
    dialog.current?.showModal();
  }

  // Đóng trước khi lọc để trình duyệt trả tiêu điểm về đúng nút.
  function choose(month: string) {
    dialog.current?.close();
    onChange(month);
  }

  return <div className={styles.monthField}>
    <span>Hạn trước tháng</span>
    <button className={styles.monthTrigger} type="button" onClick={open} aria-haspopup="dialog"
      aria-label={"Hạn trước tháng " + (value ? value.slice(5) + "/" + value.slice(0, 4) : "Chọn tháng")}>
      {value ? "Tháng " + Number(value.slice(5)) + "/" + value.slice(0, 4) : "Chọn tháng"}
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 2v6m10-6v6M3 11h18"/>
      </svg>
    </button>
    <dialog ref={dialog} className={styles.monthDialog} aria-labelledby="month-heading"
      onClick={(event) => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
      <div className={styles.monthBody}>
        <header>
          <h2 id="month-heading">Hạn trước tháng</h2>
          <button type="button" aria-label="Đóng" onClick={() => dialog.current?.close()}>×</button>
        </header>
        <div className={styles.year}>
          <button type="button" aria-label="Năm trước" disabled={!valid || year === "1900"}
            onClick={() => setYear(String(Number(year) - 1))}>‹</button>
          <input type="text" inputMode="numeric" aria-label="Năm" maxLength={4} value={year}
            onFocus={(event) => event.target.select()}
            onChange={(event) => setYear(event.target.value.replace(/[^0-9]/g, ""))} />
          <button type="button" aria-label="Năm sau" disabled={!valid || year === "9999"}
            onClick={() => setYear(String(Number(year) + 1))}>›</button>
        </div>
        {!valid && <span role="status">Nhập năm từ 1900 đến 9999.</span>}
        <div className={styles.monthGrid}>
          {Array.from({ length: 12 }, (_, index) => {
            // Giữ định dạng YYYY-MM cho phép so sánh với mốc đầu tháng.
            const key = year + "-" + String(index + 1).padStart(2, "0");
            return <button key={index} type="button" disabled={!valid} aria-pressed={value === key}
              onClick={() => choose(key)}>Tháng {index + 1}</button>;
          })}
        </div>
        <footer>
          <button type="button" onClick={() => choose("")}>Bỏ lọc tháng</button>
          <button type="button" onClick={() => choose(currentMonth())}>Tháng này</button>
        </footer>
      </div>
    </dialog>
  </div>;
}
