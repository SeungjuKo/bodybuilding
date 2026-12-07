#!/usr/bin/env python3
"""조직도 실시간 서버: 열 때마다 기록·사용량을 새로 읽어 화면을 만든다.

사용: python3 team/tools/org_server.py [포트=8787]  →  http://localhost:8787
- /            조직도 화면 (매번 새로 생성)
- /api/stamp   데이터 지문. 화면이 20초마다 확인해 바뀌면 스스로 새로 고침
- /api/usage   세 AI 사용량(JSON)
이 컴퓨터(127.0.0.1)에서만 열린다.
"""
import hashlib, json, sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_org


def stamp(data):
    d = {k: v for k, v in data.items() if k != "built"}
    return hashlib.sha1(json.dumps(d, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]


class H(BaseHTTPRequestHandler):
    def send(self, body, ctype, code=200):
        b = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_GET(self):
        path = self.path.split("?")[0]
        try:
            data = build_org.build_data()
        except Exception as e:
            return self.send(f"조직도 데이터 오류: {e}", "text/plain", 500)
        if path in ("/", "/index.html"):
            data["live"] = True
            data["stamp"] = stamp(data)
            self.send(build_org.render(data), "text/html")
        elif path == "/api/stamp":
            self.send(json.dumps({"stamp": stamp(data), "built": data["built"]}), "application/json")
        elif path == "/api/usage":
            self.send(json.dumps(data["usage"], ensure_ascii=False), "application/json")
        else:
            self.send("없음", "text/plain", 404)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    import os
    port = int(os.environ.get("PORT") or (sys.argv[1] if len(sys.argv) > 1 else 8787))
    print(f"조직도 실시간 서버 http://localhost:{port}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
