"""開發用：從圖片裁切出主畫面圖示（0.2.1 起使用，取代舊的 make_icons.py 手繪圖示）
用法：python3 dev/make_icons_from_image.py [來源圖片] [左 上 右 下]
預設：dev/icon-source.png，裁切框 305 15 680 390（製作人選定的「C：試管口＋大螞蟻＋星球」）
檔名帶版本代號 v2：避免 iPhone 從舊快取拿到舊圖示。
"""
import pathlib
import sys
from PIL import Image, ImageFilter

ROOT = pathlib.Path(__file__).resolve().parent.parent
src = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'dev' / 'icon-source.png'
box = tuple(int(v) for v in sys.argv[2:6]) if len(sys.argv) >= 6 else (305, 15, 680, 390)
im = Image.open(src).convert('RGB').crop(box)
assert im.width == im.height, f'裁切框必須是正方形，目前 {im.size}'
out = ROOT / 'icons'
out.mkdir(exist_ok=True)
for size, name in [(180, 'icon-v2-180.png'), (192, 'icon-v2-192.png'), (512, 'icon-v2-512.png'), (512, 'icon-v2-maskable-512.png')]:
    ic = im.resize((size, size), Image.LANCZOS)
    if size > im.width:  # 放大時稍微銳利化
        ic = ic.filter(ImageFilter.UnsharpMask(radius=1.2, percent=60, threshold=2))
    ic.save(out / name)
    print('wrote', name, ic.size)
