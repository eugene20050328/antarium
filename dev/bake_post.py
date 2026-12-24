"""開發用：把 make_room.py 烘焙的結果合成、降噪、套色調，存成 room-a.jpg、room-b.jpg
用法：python3 dev/bake_post.py <烘焙資料夾> <輸出資料夾> [品質]
"""
import bpy, cv2, json, struct, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
src, dst = sys.argv[1], sys.argv[2]; q = int(sys.argv[3]) if len(sys.argv) > 3 else 86
A = np.load(f'{src}/A.npy'); B = np.load(f'{src}/B.npy'); SIZE = A.shape[0]

# 家具底下的地板：用「家具不遮光」的那一張補上，邊緣漸層
F = np.load(f'{src}/F.npy'); corner = json.load(open(f'{src}/F.json')); P = np.array([c[0] for c in corner]); U = np.array([c[1] for c in corner])
M = np.linalg.lstsq(np.hstack([P, np.ones((len(P), 1))]), U, rcond=None)[0]        # 房間座標 → 貼圖座標
buf = open(f'{src}/room.bin', 'rb').read(); n = struct.unpack('<I', buf[:4])[0]; H = json.loads(buf[4:4 + n]); v = np.frombuffer(buf, '<i2', H['verts'] * 6, 4 + n).reshape(-1, 6); t = np.frombuffer(buf, '<u2', H['verts'] * 6, 4 + n).reshape(-1, 6)
W0, W1, D0, D1, _ = H['room']
for x, y in ((W0, D0), (W1, D1)):      # 兩次烘焙的貼圖位置必須相同
    k = [i for i in range(H['verts']) if abs(v[i, 0] * H['unit'] - x) < 1e-3 and abs(v[i, 1] * H['unit'] - y) < 1e-3 and 0 < v[i, 2] * H['unit'] < 0.001]; uv = np.array([x, y, 1]) @ M
    assert any(abs(t[i, 4] / 65535 - uv[0]) < 1e-3 and abs(t[i, 5] / 65535 - uv[1]) < 1e-3 for i in k), '兩次烘焙的貼圖位置不同'
mask = Image.new('L', (SIZE, SIZE), 0); d = ImageDraw.Draw(mask)
def rect(x0, y0, x1, y1): d.polygon([tuple((np.array([x, y, 1]) @ M) * SIZE) for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1))], fill=255)
rect(1.02, D1 - 0.52, W1 + 0.05, D1 + 0.05); rect(-1.79, D0 - 0.05, -0.61, D0 + 0.34)                       # 矮櫃、書櫃
def circle(x, y, r): d.polygon([tuple((np.array([x + np.cos(a) * r, y + np.sin(a) * r, 1]) @ M) * SIZE) for a in np.linspace(0, 6.283, 40)], fill=255)
circle(W0 + 0.42, D1 - 0.42, 0.19); circle(1.78, -1.82, 0.15)
# 家具在的時候，周圍有接觸的陰影；家具不在時底下不能是黑的。
# 做法：陰影 = 有家具 ÷ 沒家具，把家具底下的陰影用周圍的值慢慢補滿，再乘回地板
def spread(v, ok, sigma):            # 只用有效的地方做模糊，無效的地方由附近補上
    k = ok.astype(np.float32); return cv2.GaussianBlur(v * k, (0, 0), sigma) / np.maximum(cv2.GaussianBlur(k, (0, 0), sigma), 1e-4)
near = np.asarray(mask.filter(ImageFilter.MaxFilter(2 * round(SIZE * 0.004) + 1))) > 0
floor = F.sum(2) > 0.03; lum = lambda a: a.mean(2); shade = np.clip(lum(A) / np.maximum(lum(F), 1e-3), 0, 1.2).astype(np.float32); good = floor & ~near
fill = spread(shade, good, SIZE * 0.02); soft = cv2.GaussianBlur(near.astype(np.float32), (0, 0), SIZE * 0.0025)[:, :, None]
A = np.where(floor[:, :, None], A * (1 - soft) + F * fill[:, :, None] * soft, A).astype(np.float32)

# 兩件東西交疊、烘不到光的地方是全黑的：用同一塊貼圖裡最近的顏色補上（不同塊之間不能混）
ix = np.frombuffer(buf, '<u4', H['index'], 4 + n + H['verts'] * 12)
def patch(a, atlas):
    tri = np.concatenate([ix[q['start']:q['start'] + q['count']] for q in H['parts'] if q['atlas'] == atlas]).reshape(-1, 3); uv = t[:, 4:6].astype(np.int64)
    root = {}                         # 貼圖座標相同的頂點算同一塊
    def find(x):
        while root.setdefault(x, x) != x: root[x] = root[root[x]]; x = root[x]
        return x
    key = [tuple(k) for k in uv]
    for p, q, r in tri: a0 = find(key[p]); root[find(key[q])] = a0; root[find(key[r])] = a0
    ids = {}; label = np.zeros((SIZE, SIZE), np.int32)
    for p in tri: k = ids.setdefault(find(key[p[0]]), len(ids) + 1); cv2.fillConvexPoly(label, np.round(uv[p] / 65535 * SIZE * 16 - 8).astype(np.int32), k, shift=4)
    dark = ((a.max(2) <= 0.012) & (label > 0)).astype(np.uint8); bad = cv2.dilate(dark, np.ones((2 * round(SIZE * 0.002) + 1,) * 2, np.uint8)) > 0; out = a.copy(); fixed = 0
    for k in np.unique(label[dark > 0]):
        ys, xs = np.where(label == k); y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1; L = label[y0:y1, x0:x1] == k; ok = L & ~bad[y0:y1, x0:x1]
        if ok.sum() < 6: ok = L & (a[y0:y1, x0:x1].max(2) > 0.03)
        if ok.sum() < 3: continue
        _, lab = cv2.distanceTransformWithLabels((~ok).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL); at = np.zeros((lab.max() + 1, 3), np.float32); at[lab[ok]] = a[y0:y1, x0:x1][ok]
        need = L & ~ok; out[y0:y1, x0:x1][need] = at[lab[need]]; fixed += need.sum()
    # 每一塊往外多塗幾格，縮小顯示時邊緣才不會變黑
    _, lab = cv2.distanceTransformWithLabels((label == 0).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL); ys, xs = np.where(label > 0); at = np.zeros((lab.max() + 1, 3), np.float32); at[lab[ys, xs]] = out[ys, xs]
    print('補上', int(fixed), '格，共', len(ids), '塊'); return np.where((label > 0)[:, :, None], out, at[lab]).astype(np.float32)
A, B = patch(A, 0), patch(B, 1)

def denoise(a, name):
    bpy.ops.wm.read_factory_settings(use_empty=True); S = bpy.context.scene; h, w, _ = a.shape
    im = bpy.data.images.new('in', w, h, float_buffer=True, alpha=False); im.pixels.foreach_set(np.dstack([a, np.ones((h, w), np.float32)]).astype(np.float32).ravel()); im.filepath_raw = f'{src}/{name}_in.exr'; im.file_format = 'OPEN_EXR'; im.save(); im = bpy.data.images.load(f'{src}/{name}_in.exr')
    g = bpy.data.node_groups.new('c', 'CompositorNodeTree'); S.compositing_node_group = g; g.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    i = g.nodes.new('CompositorNodeImage'); i.image = im; dn = g.nodes.new('CompositorNodeDenoise'); o = g.nodes.new('NodeGroupOutput'); g.links.new(i.outputs[0], dn.inputs[0]); g.links.new(dn.outputs[0], o.inputs[0])
    S.render.use_compositing = True; S.render.resolution_x = w; S.render.resolution_y = h; S.render.engine = 'CYCLES'; S.cycles.samples = 1
    cam = bpy.data.objects.new('c', bpy.data.cameras.new('c')); S.collection.objects.link(cam); S.camera = cam
    S.render.image_settings.file_format = 'OPEN_EXR'; S.render.image_settings.color_depth = '32'; S.render.filepath = f'{src}/{name}_dn.exr'; bpy.ops.render.render(write_still=True)
    r = bpy.data.images.load(f'{src}/{name}_dn.exr'); b = np.zeros(w * h * 4, np.float32); r.pixels.foreach_get(b); b = b.reshape(h, w, 4)[:, :, :3]
    # 套色調
    out = bpy.data.images.new('out', w, h, float_buffer=True, alpha=False); out.pixels.foreach_set(np.dstack([b, np.ones((h, w), np.float32)]).astype(np.float32).ravel())
    S.view_settings.view_transform = 'Khronos PBR Neutral'; S.view_settings.exposure = 0.2; S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_mode = 'RGB'; S.render.image_settings.color_depth = '8'; out.save_render(f'{src}/{name}.png', scene=S)
    p = Image.open(f'{src}/{name}.png').convert('RGB'); p.save(f'{dst}/room-{name.lower()}.jpg', quality=q, subsampling=0); print(name, p.size, flush=True)
denoise(A, 'A'); denoise(B, 'B')
