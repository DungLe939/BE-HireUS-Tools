"""Kiểm tra web local bằng tiến trình Python giả lập, không truy cập nguồn hay Supabase."""
from pathlib import Path
import os
import shutil
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT


# Chụp giao diện thật với tin hư cấu và tiến trình giả để có thể công khai ảnh.
def capture_demo(page, base):
    output = WEB / "screenshots"
    output.mkdir(exist_ok=True)
    titles = [
        ("Backend Engineer (Python, FastAPI)", "Mây Việt Studio"),
        ("Frontend Developer (React, TypeScript)", "Hải Đăng Digital"),
        ("Data Analyst", "Lotus Analytics"),
        ("Kỹ sư kiểm thử tự động", "An Nhiên Tech"),
        ("Mobile Developer (Flutter)", "Sao Mai Labs"),
        ("DevOps Engineer (AWS)", "Cloud Fern"),
        ("Product Designer", "Sao Mai Labs"),
        ("Data Engineer", "Lotus Analytics"),
    ]
    sources = {}
    jobs = []
    for i, (title, name) in enumerate(titles):
        company = sources.setdefault(name, {"id": str(i), "name": name, "source": "TopCV" if i % 2 else "ITviec",
            "url": "https://www.topcv.vn/cong-ty/demo/1.html" if i % 2 else "https://itviec.com/companies/demo"})
        jobs.append({"id": str(i), "title": title, "job_sources": company,
            "published_at": "2026-12-01T08:00:00+07:00", "locations": ["Hồ Chí Minh", "Đà Nẵng"],
            "deadline_at": "2026-12-09T17:00:00+07:00" if i == 2 else "2027-01-31T17:00:00+07:00",
            "min_experience_months": 24, "education_requirement": "Đại học",
            "required_skills": ["Python", "FastAPI", "PostgreSQL", "Docker", "Git"],
            "raw_content": "Xây dựng API tìm kiếm việc làm và tối ưu truy vấn PostgreSQL. Phối hợp với nhóm sản phẩm để cải thiện trải nghiệm ứng tuyển.",
            "requirements": "Có kinh nghiệm thiết kế REST API, viết kiểm thử tự động và triển khai dịch vụ với Docker.",
            "url": "https://itviec.com/it-jobs/demo"})
    page.clock.set_fixed_time("2026-12-16T08:00:00+07:00")
    page.route("**/api/job-tracking", lambda route: route.fulfill(json={
        "jobs": jobs, "employers": list(sources.values()), "localAdmin": True}))
    page.set_viewport_size({"width": 1366, "height": 840})
    page.goto(base + "/job-tracking", timeout=90000)
    nav = page.get_by_role("navigation", name="Job Tracking")

    # Chờ font và bỏ trạng thái hover trước mỗi ảnh.
    def snap(name):
        page.mouse.move(1, 1)
        page.evaluate("document.fonts.ready")
        page.screenshot(path=output / (name + ".png"), animations="disabled")

    page.get_by_role("button", name=titles[0][0]).click()
    page.get_by_role("article").wait_for()
    snap("jobs")
    page.set_viewport_size({"width": 390, "height": 844})
    snap("mobile")
    page.set_viewport_size({"width": 1366, "height": 840})
    page.get_by_role("button", name="Hạn trước tháng").click()
    page.get_by_role("dialog").get_by_label("Năm", exact=True).fill("2027")
    snap("deadline")
    page.keyboard.press("Escape")
    nav.get_by_role("button", name="Nhà tuyển dụng").click()
    page.set_viewport_size({"width": 1110, "height": 470})
    snap("employers")
    nav.get_by_role("button", name="Quản lý dữ liệu").click()
    page.get_by_role("button", name="Kiểm tra", exact=True).click()
    page.get_by_text("1/2", exact=True).wait_for()
    page.set_viewport_size({"width": 940, "height": 430})
    snap("admin")


# Tạo môi trường tách biệt để kiểm tra đúng luồng spawn, polling và xử lý mã thoát.
def check_web(folder):
    subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(folder / ".venv")], check=True)
    (folder / "___crawl_topcv.py").write_text("""
import time
from pathlib import Path
with Path("runs").open("a") as f:
    f.write("1")
print('JT {"stage":"filter","done":0,"total":0,"pending":2,"blacklist":3,"review":1}')
print('JT {"stage":"details","done":1,"total":2}')
time.sleep(7)
print('JT {"stage":"details","done":2,"total":2}')
""")
    (folder / "___crawl_itviec.py").write_text('print(\'JT {"stage":"blocked","done":0,"total":0,"http":429}\'); raise SystemExit(3)')
    (folder / "___upload_jobs.py").write_text("raise SystemExit(1)")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    base = f"http://127.0.0.1:{port}"
    env = dict(os.environ, HIREUS_LOCAL_ADMIN="1", HIREUS_LOCAL_PROJECT_ROOT=str(folder),
               HIREUS_LOCAL_SUPABASE_URL="", HIREUS_LOCAL_SUPABASE_KEY="", NEXT_TELEMETRY_DISABLED="1")
    server = subprocess.Popen([shutil.which("node"), "node_modules/next/dist/bin/next", "dev",
                               "-H", "127.0.0.1", "-p", str(port)], cwd=WEB, env=env)
    try:
        for _ in range(100):
            if server.poll() is not None:
                raise RuntimeError("Next.js dev không khởi động được")
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=1):
                    break
            except OSError:
                time.sleep(.2)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(channel="msedge", headless=True)
            page = browser.new_page(viewport={"width": 360, "height": 800})
            page.set_default_timeout(30000)
            # Dữ liệu hiển thị giả lập để không cần khóa dịch vụ khi chạy kiểm thử.
            if "--screenshots" in sys.argv:
                capture_demo(page, base)
                browser.close()
                return
            companies = [
                {"id": "c1", "name": "Công ty Mẫu", "source": "ITviec", "url": "https://itviec.com/companies/sample"},
                {"id": "c2", "name": "Test Company", "source": "TopCV", "url": "https://www.topcv.vn/cong-ty/test/1.html"},
            ]
            jobs = [{"id": "j1", "title": "Software Engineer", "job_sources": companies[0],
                     "url": "https://itviec.com/it-jobs/sample", "locations": ["Hồ Chí Minh", "Hà Nội"],
                     "required_skills": ["Python", "SQL"], "education_requirement": "Đại học",
                     "min_experience_months": 18, "published_at": "2026-12-01T00:00:00+07:00",
                     "deadline_at": "2099-01-01T00:00:00+07:00", "requirements": "Có kinh nghiệm xây dựng API.",
                     "raw_content": "Phát triển và vận hành dịch vụ."},
                    {"id": "j2", "title": "Intern", "job_sources": companies[1], "min_experience_months": 0},
                    {"id": "j3", "title": "Tester", "job_sources": companies[0], "deadline_at": "2020-01-02T00:00:00+07:00"}]
            # Danh sách dài tái hiện lỗi thẻ bị co xuống chiều cao tối thiểu trên desktop.
            jobs.extend({"id": str(index), "title": "Head of AI & AI-Native Transformation (LLM, Python) " + str(index),
                         "job_sources": companies[1]} for index in range(120))
            page.route("**/api/job-tracking", lambda route: route.fulfill(json={
                "jobs": jobs, "employers": companies, "localAdmin": True}))
            page.goto(base + "/job-tracking", timeout=90000)
            # Kiểm tra liên kết thật trong DOM, không truy cập trang ngoài.
            page.get_by_text("Software Engineer", exact=True).wait_for()
            nav = page.get_by_role("navigation", name="Job Tracking")
            admin = nav.get_by_role("button", name="Quản lý dữ liệu")
            assert nav.locator("button").all_text_contents() == ["Tin tuyển dụng", "Nhà tuyển dụng", "Quản lý dữ liệu"]
            for width in (360, 1440):
                page.set_viewport_size({"width": width, "height": 900})
                nav.get_by_role("button", name="Nhà tuyển dụng").click()
                for company in companies:
                    page.get_by_role("button", name=company["source"], exact=True).click()
                    assert page.get_by_role("link", name=company["name"]).get_attribute("href") == company["url"]
                    assert page.locator('section[aria-labelledby="job-tracking-title"] a[target="_blank"]').count() == 1
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                assert not page.get_by_role("button", name="Tải lại dữ liệu").count()
                page.get_by_role("button", name="ITviec", exact=True).click()
                page.get_by_role("button", name="Xem công việc của Công ty Mẫu").click()
                cards = page.locator("#jobs-list button[aria-pressed]:visible")
                assert cards.count() == 2
                assert not page.get_by_role("button", name="Tải lại dữ liệu").count()
                status = page.get_by_role("combobox", name="Trạng thái")
                status.select_option("open")
                assert cards.count() == 1 and "Software Engineer" in cards.first.inner_text()
                status.select_option("expired")
                assert cards.count() == 1 and "Tester" in cards.first.inner_text()
                status.select_option("all")
                # Kiểm tra đổi năm, chọn tháng và đóng bằng Escape mà không đổi bộ lọc.
                month = page.get_by_role("button", name="Hạn trước tháng")
                month.click()
                picker = page.get_by_role("dialog")
                picker.get_by_label("Năm", exact=True).fill("2099")
                picker.get_by_text("Tháng 1", exact=True).click()
                assert cards.count() == 2
                month.click()
                picker.get_by_role("button", name="Năm trước").click()
                picker.get_by_text("Tháng 12", exact=True).click()
                month.click()
                page.keyboard.press("Escape")
                assert cards.count() == 1 and "Tester" in cards.first.inner_text()
                page.get_by_text("Xóa bộ lọc", exact=True).click()
                assert cards.count() == len(jobs)
                # Kiểm tra kéo ngang, lưu tùy chọn sau tải lại và mở quản trị từ thanh bên trái.
                divider = page.get_by_role("separator", name="Độ rộng danh sách tin")
                if width == 1440:
                    bounds = divider.bounding_box()
                    x = bounds["x"] + bounds["width"] / 2
                    page.mouse.move(x, 250)
                    page.mouse.down()
                    page.mouse.move(x + 100, 250, steps=5)
                    page.mouse.up()
                    page.wait_for_function("x => document.querySelector('[role=separator]').getBoundingClientRect().x > x + 90", arg=x)
                    page.reload()
                    page.get_by_text("Software Engineer", exact=True).wait_for()
                    assert divider.bounding_box()["x"] > x + 90
                    divider.dblclick()
                    assert abs(divider.bounding_box()["x"] - bounds["x"]) < 2
                    divider.press("ArrowRight")
                    assert divider.bounding_box()["x"] > bounds["x"] + 14
                    divider.press("Enter")
                else:
                    assert not divider.is_visible()
                assert cards.evaluate_all("rows => rows.every(r => r.scrollHeight <= r.clientHeight + 1)")
                admin.click()
                assert admin.get_attribute("aria-current") == "page"
                assert page.get_by_role("button", name="Tải lại dữ liệu").is_visible()
                assert not divider.is_visible()
                assert not cards.count()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                nav.get_by_role("button", name="Tin tuyển dụng").click()
                page.get_by_role("button", name="Software Engineer").click()
                article = page.get_by_role("article")
                for label in ("Hồ Chí Minh, Hà Nội", "Còn hạn", "31/12/2098", "01/12/2026", "1 năm 6 tháng",
                              "Đại học", "Python", "SQL", "Mô tả công việc", "Yêu cầu chi tiết"):
                    article.get_by_text(label, exact=True).wait_for()
                assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
                article.get_by_text("Về danh sách").click()
                page.get_by_role("button", name="Intern").click()
                article.get_by_text("Không yêu cầu kinh nghiệm").wait_for()
                article.get_by_text("Chưa xác định hạn").wait_for()
                article.get_by_text("Về danh sách").click()
                page.get_by_role("button", name="Tester").click()
                article.get_by_text("Hết hạn").wait_for()
                article.get_by_text("Về danh sách").click()
            page.set_viewport_size({"width": 360, "height": 800})
            api = base + "/api/job-tracking/crawler"
            admin.click()
            post = {"operation": "crawl", "source": "TopCV"}
            assert page.request.post(api, data=post, headers={"origin": "https://other.invalid"}).status == 403
            assert page.request.post(api, data={"source": "bad"}, headers={"origin": base}).status == 400
            page.get_by_role("button", name="Kiểm tra", exact=True).click()
            page.get_by_text("1/2", exact=True).wait_for()
            assert page.request.post(api, data=post, headers={"origin": base}).status == 202
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            page.reload()
            admin.click()
            page.get_by_text("Đã lưu chi tiết trên máy.", exact=False).wait_for()
            assert (folder / "runs").read_text() == "1"
            page.set_viewport_size({"width": 1440, "height": 920})
            page.get_by_role("combobox", name="Nguồn tuyển dụng").select_option("ITviec")
            page.get_by_role("button", name="Kiểm tra", exact=True).click()
            page.get_by_text("HTTP 429", exact=False).wait_for()
            page.once("dialog", lambda dialog: dialog.accept())
            page.get_by_role("button", name="Tải ITviec lên Supabase").click()
            page.get_by_text("Chưa hoàn tất tải lên", exact=False).wait_for()
            browser.close()
            print("OK: local web 360/1440, origin, polling, reload, duplicate, blocked, upload error")
    finally:
        # Chỉ đóng cây tiến trình máy chủ tạm do bài kiểm thử này khởi chạy.
        if server.poll() is None:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(server.pid), "/T", "/F"], check=False)
            else:
                server.terminate()
            server.wait(timeout=15)


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        check_web(Path(temp))
