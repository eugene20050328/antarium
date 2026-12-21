"""開發用：模擬 GitHub Pages 的子路徑部署
把網站放在 <root>/antarium/ 底下，並加上 10 分鐘的 HTTP 快取標頭（和 GitHub Pages 類似），
用來確認 Service Worker 不會把舊檔存進新版本。
"""
import http.server
import socketserver
import functools
import threading


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'max-age=600')
        super().end_headers()

    def log_message(self, fmt, *args):
        import os
        if os.environ.get('ANTARIUM_LOG_SW') and 'sw.js' in str(args[0] if args else ''):
            import time as _t
            print(f'  [server {_t.strftime("%H:%M:%S")}] ' + (fmt % args), flush=True)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def start(root, port=0):
    h = functools.partial(Handler, directory=str(root))
    httpd = Server(('127.0.0.1', port), h)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, httpd.server_address[1]
