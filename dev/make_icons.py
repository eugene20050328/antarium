"""開發用：用無頭 Chrome 產生 icons/ 內的 PNG 圖示。
用法：python3 dev/make_icons.py （在專案根目錄執行，需要 playwright）
"""
import http.server
import socketserver
import threading
import functools
import pathlib
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / 'icons'
OUT.mkdir(exist_ok=True)

Handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
httpd = socketserver.TCPServer(('127.0.0.1', 0), Handler)
port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

jobs = [(180, False, 'icon-180.png'), (192, False, 'icon-192.png'), (512, False, 'icon-512.png'), (512, True, 'icon-maskable-512.png')]
with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome')
    for size, mask, name in jobs:
        pg = b.new_page(viewport={'width': size, 'height': size}, device_scale_factor=1)
        pg.goto(f'http://127.0.0.1:{port}/dev/icon.html?size={size}' + ('&maskable=1' if mask else ''))
        pg.wait_for_function('document.title === "done"')
        pg.locator('#c').screenshot(path=str(OUT / name))
        pg.close()
        print('wrote', name)
    b.close()
httpd.shutdown()
