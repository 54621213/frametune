"""Optional local development server - zero third-party dependencies.

    python server/main.py            # http://localhost:8770

The public site is a fully static SPA served by GitHub Pages from docs/;
this entry point is kept for running the Python reference backend locally
(research / evaluation / provider experiments). The browser engine in
web/src/engine/ implements the same pipeline without any server.
"""
import json
import mimetypes
import os
import sys
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)

import db  # noqa: E402
import api  # noqa: E402

WEB = os.environ.get("FRAMETUNE_WEB") or os.path.join(ROOT, "docs")
PORT = int(os.environ.get("FRAMETUNE_PORT", "8770"))


class Handler(BaseHTTPRequestHandler):
    server_version = "FrameTune/2.0"

    def log_message(self, fmt, *args):
        if os.environ.get("FRAMETUNE_VERBOSE"):
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    def _send(self, status, data, ctype="application/json; charset=utf-8", extra=None):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _file(self, path, ctype=None, download=None):
        if not os.path.isfile(path):
            return self._send(404, {"error": "file not found"})
        ctype = ctype or mimetypes.guess_type(path)[0] or "application/octet-stream"
        with open(path, "rb") as f:
            data = f.read()
        extra = {"Content-Disposition": 'attachment; filename="%s"' % download} if download else None
        return self._send(200, data, ctype, extra)

    def _static(self, path):
        rel = path.lstrip("/") or "index.html"
        target = os.path.normpath(os.path.join(WEB, rel))
        if not target.startswith(os.path.abspath(WEB)):
            return self._send(403, {"error": "forbidden"})
        if not os.path.isfile(target):
            target = os.path.join(WEB, "index.html")  # SPA fallback
        return self._file(target)

    def _dispatch(self, method):
        path = urlparse(self.path).path
        try:
            if path.startswith("/api/frames/"):
                rest = path[len("/api/frames/"):]
                return self._file(os.path.join(db.FRAMES, rest))
            if path.startswith("/api/audio/"):
                aid = path[len("/api/audio/"):]
                a = db.one("SELECT * FROM media_assets WHERE id=? AND kind='audio'", (aid,))
                if not a:
                    return self._send(404, {"error": "audio not found"})
                return self._file(os.path.join(db.ROOT, a["storage_key"]), "audio/wav",
                                  "FrameTune-v%s.wav" % (a["id"][-6:]))
            if path.startswith("/api/"):
                length = int(self.headers.get("Content-Length") or 0)
                raw = self.rfile.read(length).decode("utf-8") if length else ""
                result = api.handle(method, path, raw)
                return self._send(200, result)
            if method == "GET":
                return self._static(path)
            return self._send(405, {"error": "method not allowed"})
        except api.ApiError as e:
            return self._send(e.status, {"error": e.message})
        except Exception as e:
            traceback.print_exc()
            return self._send(500, {"error": "internal error: %s" % e})

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_DELETE(self):
        self._dispatch("DELETE")


def main():
    db.init()
    print("FrameTune MVP  ->  http://localhost:%d" % PORT)
    print("web root       ->  %s" % (WEB if os.path.isdir(WEB) else "NOT BUILT (run npm run build in web/)"))
    print("providers      ->  %s" % ", ".join(__import__("providers").REGISTRY))
    ThreadingHTTPServer.allow_reuse_address = True
    ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
