#!/usr/bin/env python3
"""Mini Testbed HTTP Server with Reverse Proxy for HireUS VMI.
Serves the HTML testbed and proxies /vmi/* requests to the NestJS backend at port 3000.
Eliminates CORS and enables browser microphone access on localhost.
"""
import http.server
import os
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PORT = int(os.environ.get("TESTBED_PORT", 8080))
BACKEND_URL = os.environ.get("BACKEND_URL", "http://127.0.0.1:3000")
STT_URL = os.environ.get("STT_URL", "http://127.0.0.1:8001")
HTML_FILE = Path(__file__).resolve().parent / "testbed.html"
VMI_SCRIPT = HTML_FILE.with_name("testbed-vmi.js")


class TestbedHandler(http.server.BaseHTTPRequestHandler):
    # Loại query khỏi access log vì đường dự phòng TTS chứa nội dung câu hỏi.
    def log_request(self, code="-", size="-"):
        path = urllib.parse.urlsplit(self.path).path
        self.log_message("%s %s %s", self.command, path, code)

    def log_message(self, format, *args):
        # Keep terminal log concise
        sys.stderr.write(f"[{self.log_date_time_string()}] {format % args}\n")

    # Phục vụ luồng phỏng vấn thật trên localhost, cùng origin với API proxy.
    def do_GET(self):
        if self.path == "/" or self.path.startswith("/index.html"):
            self.serve_html()
        elif self.path == "/testbed-vmi.js":
            self.serve_file(VMI_SCRIPT, "text/javascript; charset=utf-8")
        elif self.path.startswith("/vmi/"):
            self.proxy_request("GET")
        elif self.path == "/stt-health":
            self.proxy_custom("GET", f"{STT_URL}/health")
        elif self.path.startswith("/tts-synthesize"):
            self.handle_tts()
        elif self.path == "/health":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"status":"ok"}')
        else:
            self.send_error(404, "Not Found")

    def do_POST(self):
        if self.path.startswith("/vmi/"):
            self.proxy_request("POST")
        elif self.path == "/stt-direct":
            self.proxy_custom("POST", f"{STT_URL}/transcribe")
        else:
            self.send_error(404, "Not Found")

    # Gửi file testbed với đúng MIME để trình duyệt tải HTML và JavaScript.
    def serve_html(self):
        self.serve_file(HTML_FILE, "text/html; charset=utf-8")

    def serve_file(self, path, content_type):
        if not path.is_file():
            self.send_error(500, "Testbed file not found.")
            return
        content = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)

    # Giọng cục bộ dự phòng khi dịch vụ TTS chính chưa chạy.
    def handle_tts(self):
        parsed = urllib.parse.urlparse(self.path)
        params = urllib.parse.parse_qs(parsed.query)
        text = params.get("text", [""])[0].strip()
        lang = params.get("lang", ["vi"])[0].strip().lower()
        if not text:
            text = "Xin chào các bạn."
        voice = "vi" if lang.startswith("vi") else "en-us"
        speed = params.get("speed", ["155"])[0].strip()
        try:
            cmd = ["espeak-ng", "-v", voice, "-s", speed, "--stdout", "--", text]
            proc = subprocess.run(cmd, capture_output=True, timeout=10)
            if proc.returncode == 0 and proc.stdout:
                self.send_response(200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(len(proc.stdout)))
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()
                self.wfile.write(proc.stdout)
            else:
                self.send_error(500, "TTS generation failed")
        except Exception as e:
            self.send_error(500, f"TTS error: {str(e)}")

    def proxy_custom(self, method, target_url):
        headers = {}
        for key, val in self.headers.items():
            if key.lower() not in ("host", "content-length"):
                headers[key] = val

        body = None
        content_length = self.headers.get("Content-Length")
        if content_length:
            body = self.rfile.read(int(content_length))

        req = urllib.request.Request(target_url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                self.send_response(resp.status)
                for k, v in resp.getheaders():
                    if k.lower() not in ("transfer-encoding", "content-length"):
                        self.send_header(k, v)
                resp_data = resp.read()
                self.send_header("Content-Length", str(len(resp_data)))
                self.end_headers()
                self.wfile.write(resp_data)
        except urllib.error.HTTPError as e:
            self.send_response(e.code)
            for k, v in e.headers.items():
                if k.lower() not in ("transfer-encoding", "content-length"):
                    self.send_header(k, v)
            resp_data = e.read()
            self.send_header("Content-Length", str(len(resp_data)))
            self.end_headers()
            self.wfile.write(resp_data)
        except Exception as e:
            self.send_response(503)
            self.send_header("Content-Type", "application/json")
            err_msg = (
                f'{{"error":"Service Unavailable","message":"Cannot connect to STT service at {STT_URL}. '
                f'Please ensure Whisper service is running on port 8001. Details: {str(e)}"}}'
            )
            data = err_msg.encode("utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    def proxy_request(self, method):
        target_url = f"{BACKEND_URL}{self.path}"
        headers = {}
        for key, val in self.headers.items():
            if key.lower() not in ("host", "content-length"):
                headers[key] = val

        body = None
        content_length = self.headers.get("Content-Length")
        if content_length:
            body = self.rfile.read(int(content_length))

        req = urllib.request.Request(target_url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=120) as resp:
                self.send_response(resp.status)
                for k, v in resp.getheaders():
                    if k.lower() not in ("transfer-encoding", "content-length"):
                        self.send_header(k, v)
                resp_data = resp.read()
                self.send_header("Content-Length", str(len(resp_data)))
                self.end_headers()
                self.wfile.write(resp_data)
        except urllib.error.HTTPError as e:
            self.send_response(e.code)
            for k, v in e.headers.items():
                if k.lower() not in ("transfer-encoding", "content-length"):
                    self.send_header(k, v)
            resp_data = e.read()
            self.send_header("Content-Length", str(len(resp_data)))
            self.end_headers()
            self.wfile.write(resp_data)
        except Exception as e:
            self.send_response(502)
            self.send_header("Content-Type", "application/json")
            err_msg = (
                f'{{"error":"Bad Gateway","message":"Cannot connect to NestJS backend at {BACKEND_URL}. '
                f'Please ensure npm run start:dev is running. Details: {str(e)}"}}'
            )
            data = err_msg.encode("utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)


# Chạy đồng thời các yêu cầu để tải WAV không chặn thao tác ghi và nộp câu trả lời.
class TestbedServer(http.server.ThreadingHTTPServer):
    # Khi đổi lượt, trình duyệt có thể hủy yêu cầu tải audio đang chờ.
    def handle_error(self, request, client_address):
        if not isinstance(sys.exception(), (BrokenPipeError, ConnectionResetError)):
            super().handle_error(request, client_address)


# Mở máy chủ testbed trên loopback để dùng micro và các API cùng origin.
def main():
    with TestbedServer(("127.0.0.1", PORT), TestbedHandler) as httpd:
        print("=================================================================")
        print(f"🚀 HireUS VMI Mini Testbed Server is running!")
        print(f"👉 Open in browser: http://localhost:{PORT}")
        print(f"🔗 Forwarding API calls to Backend: {BACKEND_URL}")
        print("   Press Ctrl+C to stop.")
        print("=================================================================")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nShutting down testbed server.")


if __name__ == "__main__":
    main()

