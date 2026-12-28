import { useEffect, useRef, useState } from "react";
import styles from "./job-tracking.module.css";

const storageKey = "hireus.jobTracking.listWidth";
const minimum = 288;

// Thanh kéo chỉ thay đổi biến CSS của khung để không render lại danh sách khi rê chuột.
export function ListDivider() {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef({ x: 0, width: 0 });
  const [size, setSize] = useState({ width: minimum, max: minimum });

  // Khôi phục kích thước và cập nhật giới hạn theo phần trống thực tế của hai cột.
  useEffect(() => {
    const bar = handle.current!;
    const shell = bar.parentElement!;
    const list = bar.previousElementSibling!;
    const detail = bar.nextElementSibling!;
    try {
      const saved = Number(localStorage.getItem(storageKey));
      if (Number.isFinite(saved) && saved >= minimum) shell.style.setProperty("--list-width", saved + "px");
    } catch { /* Vẫn cho kéo trong phiên nếu trình duyệt khóa bộ nhớ. */ }
    const observer = new ResizeObserver(() => {
      if (!bar.offsetWidth) return;
      const width = list.getBoundingClientRect().width;
      const max = Math.max(minimum, Math.floor(width + detail.getBoundingClientRect().width - 264));
      setSize({ width: Math.round(width), max });
    });
    observer.observe(list);
    observer.observe(detail);
    return () => observer.disconnect();
  }, []);

  // Chừa chỗ cho chi tiết và giới hạn kéo cả khi cửa sổ thay đổi kích thước.
  function resize(width: number, save = false) {
    const next = Math.min(size.max, Math.max(minimum, Math.round(width)));
    handle.current?.parentElement?.style.setProperty("--list-width", next + "px");
    if (save) {
      try { localStorage.setItem(storageKey, String(next)); } catch { /* Lưu tùy chọn là không bắt buộc. */ }
    }
  }

  // Nhấp đúp để dùng lại tỷ lệ mặc định theo độ rộng màn hình.
  function reset() {
    handle.current?.parentElement?.style.removeProperty("--list-width");
    try { localStorage.removeItem(storageKey); } catch { /* Không cần lưu khi bộ nhớ bị khóa. */ }
  }

  return <div ref={handle} className={styles.divider} role="separator" tabIndex={0}
    aria-label="Độ rộng danh sách tin" aria-controls="jobs-list" aria-orientation="vertical"
    aria-valuemin={minimum} aria-valuemax={size.max} aria-valuenow={size.width}
    aria-valuetext={size.width + " pixel"} title="Kéo để chỉnh độ rộng • Nhấp đúp để đặt lại"
    onDoubleClick={reset}
    onPointerDown={(event) => {
      // Giữ con trỏ khi kéo ra ngoài vùng tay nắm.
      if (!event.isPrimary || event.button !== 0) return;
      drag.current = { x: event.clientX, width: size.width };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        resize(drag.current.width + event.clientX - drag.current.x);
      }
    }}
    onPointerUp={(event) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        resize(drag.current.width + event.clientX - drag.current.x, true);
      }
    }}
    onKeyDown={(event) => {
      // Bàn phím hỗ trợ từng bước, hai biên và khôi phục mặc định.
      const widths: Record<string, number> = {
        ArrowLeft: size.width - 16, ArrowRight: size.width + 16, Home: minimum, End: size.max,
      };
      if (event.key === "Enter") reset();
      else if (Object.hasOwn(widths, event.key)) resize(widths[event.key], true);
      else return;
      event.preventDefault();
    }}
  />;
}
