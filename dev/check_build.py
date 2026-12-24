"""開發用：發布前檢查
- js/config.js 的 APP_VERSION 與 sw.js 的 VERSION 相同
- sw.js 的 CORE 清單每個檔案都存在，且 js/ 內每個模組都在清單中
- 首頁、manifest、Service Worker 沒有以 / 開頭的絕對路徑（才能放在 /antarium/ 子路徑）
用法：python3 dev/check_build.py [網站根目錄]
"""
import json
import pathlib
import re
import sys

root = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else pathlib.Path(__file__).resolve().parent.parent)
errors = []

cfg = (root / 'js/config.js').read_text(encoding='utf-8')
sw = (root / 'sw.js').read_text(encoding='utf-8')
app_v = re.search(r"APP_VERSION\s*=\s*'([^']+)'", cfg).group(1)
sw_v = re.search(r"const VERSION\s*=\s*'([^']+)'", sw).group(1)
if app_v != sw_v:
    errors.append(f'版本不一致：config.js {app_v} / sw.js {sw_v}')

boot = (root / 'tests/boot.js').read_text(encoding='utf-8')
boot_v = re.search(r"EXPECTED = '([^']+)'", boot).group(1)
if boot_v != app_v:
    errors.append(f'tests/boot.js 的 EXPECTED（{boot_v}）與 APP_VERSION（{app_v}）不一致')

core_block = re.search(r'const CORE = \[(.*?)\];', sw, re.S).group(1)
core = re.findall(r"'([^']+)'", core_block)
for c in core:
    p = root / (c[2:] if c.startswith('./') else c)
    if c == './':
        p = root / 'index.html'
    if not p.exists():
        errors.append(f'CORE 清單中的檔案不存在：{c}')
for js in sorted((root / 'js').glob('*.js')):
    if f'./js/{js.name}' not in core:
        errors.append(f'js/{js.name} 沒有列入 sw.js 的 CORE 清單（離線會缺檔）')
for f in ['css/style.css', 'manifest.webmanifest', 'index.html']:
    if f'./{f}' not in core:
        errors.append(f'{f} 沒有列入 CORE 清單')

idx = (root / 'index.html').read_text(encoding='utf-8')
for m in re.finditer(r'(?:src|href)="([^"]+)"', idx):
    u = m.group(1)
    if u.startswith('#'):
        continue   # 頁面裡的圖示
    if u.startswith('/') or u.startswith('http'):
        errors.append(f'index.html 使用了絕對路徑：{u}')
    elif not (root / u).exists():
        errors.append(f'index.html 引用的檔案不存在：{u}')

man = json.loads((root / 'manifest.webmanifest').read_text(encoding='utf-8'))
for k in ['start_url', 'scope', 'id']:
    if str(man.get(k, '')).startswith('/'):
        errors.append(f'manifest 的 {k} 是絕對路徑')
for ic in man['icons']:
    if ic['src'].startswith('/') or not (root / ic['src']).exists():
        errors.append(f'manifest 圖示路徑錯誤：{ic["src"]}')

for js in (root / 'js').glob('*.js'):
    for m in re.finditer(r"from '([^']+)'", js.read_text(encoding='utf-8')):
        if not m.group(1).startswith('./'):
            errors.append(f'{js.name} 匯入了非相對路徑：{m.group(1)}')

print(f'APP_VERSION={app_v}  sw VERSION={sw_v}  CORE={len(core)} 項')
if errors:
    print('檢查失敗：')
    for e in errors:
        print(' -', e)
    sys.exit(1)
print('檢查通過')
