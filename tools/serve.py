"""Local preview server for dist/ (exactly what gets uploaded) with caching disabled (so edits show on reload).

Text and binary layer files are gzip-compressed like a production static host would, so the
performance check measures realistic transfer sizes.

Usage: python tools/serve.py [port]      -> http://127.0.0.1:8780/
"""
import functools
import gzip
import http.server
import pathlib
import sys

SITE = pathlib.Path(__file__).resolve().parent.parent / "dist"
COMPRESS = {".html", ".js", ".css", ".json", ".lyr", ".svg", ".txt", ".xml"}


http.server.ThreadingHTTPServer.request_queue_size = 64     # the page opens many downloads at once; the default of 5 refuses some


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".js": "text/javascript", ".mjs": "text/javascript", ".webp": "image/webp",
                      ".lyr": "application/octet-stream", ".json": "application/json"}

    def send_head(self):
        path = pathlib.Path(self.translate_path(self.path))
        if path.is_dir():
            path = path / "index.html"
        if (path.suffix in COMPRESS and path.is_file() and "gzip" in self.headers.get("Accept-Encoding", "")):
            body = gzip.compress(path.read_bytes(), 6)
            self.send_response(200)
            self.send_header("Content-Type", self.guess_type(str(path)))
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self._gz = body
            return None
        return super().send_head()

    def do_GET(self):
        self._gz = None
        f = self.send_head()
        if self._gz is not None:
            self.wfile.write(self._gz)
        elif f:
            try:
                self.copyfile(f, self.wfile)
            finally:
                f.close()

    def do_HEAD(self):
        self._gz = None
        f = self.send_head()
        if f:
            f.close()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        super().end_headers()

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8780
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(Handler, directory=str(SITE)))
    print(f"Serving {SITE} at http://127.0.0.1:{port}/")
    srv.serve_forever()
