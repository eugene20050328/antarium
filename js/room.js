// 房間：打開遊戲後先看到的畫面。桌上擺的是這一窩實際的巢與螞蟻，點桌子才拉近。
// 房間本身是一張預先畫好的圖（img/room.jpg，由 dev/make_room.py 產生）；桌上的巢用同一套
// 繪圖函式畫出俯視圖，再依拍攝那張圖的鏡頭換算成桌面上的樣子，所以巢的擺法改變時不必重畫房間。
import { WORLD, ROOM, MAX_DPR } from './config.js';
import { sceneOf } from './geometry.js';
import { drawPiece, drawMiniDish } from './render.js';
import { dishCap } from './life.js';

const T = WORLD.tube; const O = WORLD.outworld; const N = WORLD.acrylic; const PL = WORLD.plaster;
const TAU = Math.PI * 2;

// ---------- 鏡頭（與 dev/make_room.py 相同） ----------
const C = ROOM.cam; const len = Math.hypot(C.to[1] - C.at[1], C.to[2] - C.at[2]);
const cosT = (C.to[1] - C.at[1]) / len; const sinT = (C.at[2] - C.to[2]) / len;
const F = (C.lens / C.sensor) * ROOM.h;

// 房間座標（公尺）→ 圖上的像素。鏡頭只有上下傾斜，所以桌面上同一橫列的縮放比例相同
export function project(x, y, z) {
  const vy = y - C.at[1]; const vz = z - C.at[2]; const depth = vy * cosT - vz * sinT; const k = F / depth;
  return [ROOM.w / 2 + (x - C.at[0]) * k, ROOM.h / 2 - (vy * sinT + vz * cosT) * k, k];
}
// 圖上某一列對應到高度 z 的哪個 y
export function rowToY(py, z) {
  const v = (ROOM.h / 2 - py) / F; const vz = z - C.at[2];
  return C.at[1] + (vz * (cosT + v * sinT)) / (v * cosT - sinT);
}

// 目前擺出來的東西：[種類, x0, y0, x1, y1, 高度（公尺，縮放前的比例）]
export function piecesOf(save) {
  const sc = sceneOf(save); const tube = sc === 'tube' || sc === 'acrylic' || sc === 'duo-tube'; const out = [];
  const r = T.r + T.glass;
  if (tube) out.push({ id: 'tube', r: [T.x0 - r, T.cy - r, O.x0, T.cy + r], h: 5.5 });
  if (sc === 'acrylic' || sc === 'duo-tube') out.push({ id: 'plug', r: [T.plugStart - 26, T.cy + 22, T.plugStart + 12, T.cy + 44], h: 4 });
  out.push({ id: 'out', r: [O.x0 - O.wall - 0.5, O.y0 - O.wall - 0.5, O.x1 + O.wall + 0.5, O.y1 + O.wall + 0.5], h: 3.5, wall: 15 });
  if (sc !== 'tube') {
    out.push({ id: 'link', r: [O.x1 + O.wall, N.link[1] - 2.4, N.x0 + 1, N.link[3] + 2.4], h: 6 });
    out.push({ id: 'nest', r: [N.x0, N.y0, N.x1, N.y1], h: 11, round: 3 });
  }
  if (sc.startsWith('duo')) {
    out.push({ id: 'link2', r: [PL.link[0] - 2.4, N.y1 - 0.5, PL.link[2] + 2.4, PL.y0 + 1], h: 6 });
    out.push({ id: 'plaster', r: [PL.x0, PL.y0, PL.x1, PL.y1], h: 12, round: 4 });
  }
  return out;
}

// 遊戲座標（mm）→ 桌面：自動縮放、置中，任何擺法都放得進桌子
export function fitOf(pieces) {
  const x0 = Math.min(...pieces.map((p) => p.r[0])); const y0 = Math.min(...pieces.map((p) => p.r[1]));
  const x1 = Math.max(...pieces.map((p) => p.r[2])); const y1 = Math.max(...pieces.map((p) => p.r[3]));
  const B = ROOM.table; const k = Math.min(B.useW / (x1 - x0), B.useD / (y1 - y0), B.maxK);
  return { k, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, box: [x0, y0, x1, y1] };
}

export class RoomView {
  constructor(root) {
    this.root = root; this.cam = root.querySelector('.room-cam'); this.cv = root.querySelector('canvas'); this.ctx = this.cv.getContext('2d');
    this.btn = root.querySelector('#tableBtn'); this.card = root.querySelector('#tableCard');
    this.still = document.createElement('canvas'); this.key = ''; this.draws = 0;
    // 桌面在圖上的範圍，上方多留一點給巢的高度
    const B = ROOM.table; const [ax, ay] = project(-B.w / 2, B.d / 2, B.z + 0.12); const [bx] = project(-B.w / 2, -B.d / 2, B.z); const [, cy] = project(0, -B.d / 2, B.z);
    this.area = { x: Math.floor(Math.min(ax, bx)) - 6, y: Math.floor(ay) - 4 }; this.area.w = Math.ceil(ROOM.w - 2 * this.area.x); this.area.h = Math.ceil(cy) + 6 - this.area.y;
    for (const el of [this.cv, this.btn]) { el.style.left = this.area.x + 'px'; el.style.top = this.area.y + 'px'; el.style.width = this.area.w + 'px'; el.style.height = this.area.h + 'px'; }
  }

  // 房間圖鋪滿畫面；較窄的螢幕裁左右，桌子一定完整看得到
  layout(w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const k = this.k = Math.max(h / ROOM.h, w / ROOM.w); this.vw = w; this.vh = h;
    this.ox = (w - ROOM.w * k) / 2; this.oy = Math.min(0, Math.max(h - ROOM.h * k, h * 0.56 - (this.area.y + this.area.h / 2) * k));
    this.cam.style.transform = this.near ? this.nearTransform() : `translate(${this.ox}px, ${this.oy}px) scale(${k})`;
    const s = this.s = k * dpr; const W = Math.round(this.area.w * s); const H = Math.round(this.area.h * s);
    if (this.cv.width !== W || this.cv.height !== H) { this.cv.width = this.still.width = W; this.cv.height = this.still.height = H; this.key = ''; }
    this.place();
  }

  // 拉近桌子時的位置：對準桌面中央放大
  nearTransform() {
    const z = this.k * 2.3; const cx = this.area.x + this.area.w / 2; const cy = this.area.y + this.area.h / 2;
    return `translate(${this.vw / 2 - cx * z}px, ${this.vh / 2 - cy * z}px) scale(${z})`;
  }
  zoom(near) { this.near = near; this.cam.style.transform = near ? this.nearTransform() : `translate(${this.ox}px, ${this.oy}px) scale(${this.k})`; }

  // 名牌放在巢的正上方，不超出畫面，也不壓到上方資訊列
  place() {
    if (!this.top || !this.k) return;
    const x = this.top[0] * this.k + this.ox; const y = this.top[1] * this.k + this.oy; const w = this.card.offsetWidth || 160; const h = this.card.offsetHeight || 60;
    this.card.style.left = Math.round(Math.min(this.vw - w - 8, Math.max(8, x - w / 2))) + 'px';
    this.card.style.top = Math.round(Math.max(this.vh <= 360 ? 50 : 62, y - h - 8)) + 'px';
  }

  // 遊戲座標 → 桌上畫布的像素
  at(x, y, h) {
    const f = this.fit; const B = ROOM.table; const [px, py, k] = project((x - f.cx) * f.k, B.cy - (y - f.cy) * f.k, B.z + h * f.k);
    return [(px - this.area.x) * this.s, (py - this.area.y) * this.s, k * f.k * this.s];
  }

  // 俯視圖貼到桌面某個高度：一列一列換算（同一列的縮放比例相同，所以結果是準的）
  lay(g, tex, r, h) {
    const f = this.fit; const B = ROOM.table; const z = B.z + h * f.k; const [, yTop] = this.at(r[0], r[1], h); const [, yBot] = this.at(r[0], r[3], h);
    const q = tex.width / (r[2] - r[0]);
    for (let py = Math.floor(yTop); py < yBot; py++) {
      const wy = (v) => f.cy - (rowToY((v / this.s) + this.area.y, z) - B.cy) / f.k;
      const a = Math.max(r[1], wy(py)); const b = Math.min(r[3], wy(py + 1.6)); if (b <= a) continue;
      const [x0, , k] = this.at(r[0], (a + b) / 2, h);
      g.drawImage(tex, 0, (a - r[1]) * q, tex.width, Math.max(0.5, (b - a) * q), x0, py, (r[2] - r[0]) * k, 1.6);
    }
  }

  quad(g, pts, fill) { g.beginPath(); pts.forEach(([x, y, h], i) => { const [px, py] = this.at(x, y, h); if (i) g.lineTo(px, py); else g.moveTo(px, py); }); g.closePath(); g.fillStyle = fill; g.fill(); }

  // 不動的部分：影子、巢、管子、盤子。只有擺法、盤子或畫面大小改變時才重畫
  drawStill(save) {
    const pieces = piecesOf(save); this.fit = fitOf(pieces); const g = this.still.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.still.width, this.still.height);
    const [, , pxmm] = this.at(this.fit.cx, this.fit.cy, 0);
    // 影子：光從左邊窗戶進來，落在右側與前方
    for (const [grow, alpha] of [[7, 0.05], [5, 0.06], [3, 0.08], [1.2, 0.12]]) for (const p of pieces) {
      const [x0, y0, x1, y1] = p.r; const d = (p.wall || p.h) * 0.42;
      this.quad(g, [[x0 + d * 0.6 - grow * 0.4, y0 - grow * 0.3, 0], [x1 + d + grow, y0 - grow * 0.3, 0], [x1 + d + grow, y1 + d * 0.5 + grow, 0], [x0 + d * 0.6 - grow * 0.4, y1 + d * 0.5 + grow, 0]], `rgba(70,42,14,${alpha})`);
    }
    // 先畫後面、低的，再畫前面、高的
    const order = ['tube', 'plug', 'out', 'link', 'nest', 'link2', 'plaster'];
    for (const p of pieces.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id))) {
      const [x0, y0, x1, y1] = p.r; const h = p.h;
      const tex = document.createElement('canvas'); const q = Math.min(8, Math.max(2, pxmm * 1.35));
      tex.width = Math.max(2, Math.ceil((x1 - x0) * q)); tex.height = Math.max(2, Math.ceil((y1 - y0) * q));
      const t = tex.getContext('2d'); t.setTransform(q, 0, 0, q, -x0 * q, -y0 * q); if (p.id === 'nest') { t.fillStyle = '#d3a263'; t.fillRect(x0, y0, x1 - x0, y1 - y0); }   // 透明壓克力底下看到的桌面
      drawPiece(t, p.id, q, pieces.length > 2);
      if (p.id === 'out') for (const kind of ['sugar', 'water']) drawMiniDish(t, kind, save.feeders[kind], save.food, dishCap(save));
      if (p.id === 'tube' || p.id === 'plug') { this.lay(g, tex, p.r, h * 0.6); continue; }
      const C2 = { out: ['#cfd9d8', '#b9c5c4'], link: ['#d9e4e6', '#c3cfd1'], link2: ['#d9e4e6', '#c3cfd1'], nest: ['#d3dfe1', '#aebcc0'], plaster: ['#d9cfba', '#bfb399'] }[p.id];
      // 看得到的側面：前面，以及朝向畫面中央的那一側
      const mid = this.fit.cx;
      if (x1 < mid) this.quad(g, [[x1, y0, 0], [x1, y1, 0], [x1, y1, h], [x1, y0, h]], C2[1]);
      if (x0 > mid) this.quad(g, [[x0, y0, 0], [x0, y1, 0], [x0, y1, h], [x0, y0, h]], C2[1]);
      this.quad(g, [[x0, y1, 0], [x1, y1, 0], [x1, y1, h], [x0, y1, h]], C2[0]);
      this.quad(g, [[x0, y0, h], [x1, y0, h], [x1, y1, h], [x0, y1, h]], C2[0]);
      this.lay(g, tex, p.r, h);
      if (p.wall) {
        // 覓食區的透明盒壁
        const W = p.wall; const c = 'rgba(236,246,248,0.30)';
        this.quad(g, [[x0, y0, h], [x1, y0, h], [x1, y0, W], [x0, y0, W]], c); this.quad(g, [[x0, y0, h], [x0, y1, h], [x0, y1, W], [x0, y0, W]], c);
        this.quad(g, [[x1, y0, h], [x1, y1, h], [x1, y1, W], [x1, y0, W]], c);
        g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = Math.max(1, pxmm * 0.5); g.beginPath();
        [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].forEach(([x, y], i) => { const [px, py] = this.at(x, y, W); if (i) g.lineTo(px, py); else g.moveTo(px, py); }); g.closePath(); g.stroke();
      }
    }
    const [bx0, by0, bx1] = this.fit.box; const [tx, ty] = this.at((bx0 + bx1) / 2, by0, 13);
    this.top = [tx / this.s + this.area.x, ty / this.s + this.area.y]; this.place();
  }

  // 每一格各自的地面高度
  floorAt(x, y) {
    if (x > O.x0 && x < O.x1 && y < O.y1 + 2) return 3.5; if (y > N.y1 && y < PL.y0) return 6; if (y >= PL.y0) return 12;
    if (x >= N.x0) return 11; if (x <= O.x0) return 3.3; return 6;
  }

  // brood：[個體, 位置]，由 render.js 的 broodSpots 提供，和近看時放在同一個地方
  draw(save, brood = []) {
    if (!this.k) return;
    const f = save.food; const key = [sceneOf(save), this.cv.width, this.cv.height, Math.round(f.sugarWater / 6), Math.round(f.water / 6), save.feeders.sugar.x, save.feeders.sugar.y, save.feeders.water.x, save.feeders.water.y].join();
    if (key !== this.key) { this.key = key; this.drawStill(save); }
    const g = this.ctx; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.cv.width, this.cv.height); g.drawImage(this.still, 0, 0); this.draws++;
    // 卵、幼蟲、蛹與獵物：只畫小點；螞蟻畫成頭、胸、腹三節加六隻腳
    for (const [b, p] of brood) this.dot(g, p.x, p.y, b.stage === 'egg' ? 0.8 : b.stage === 'pupa' ? 1.9 : 1.5, b.stage === 'pupa' ? '#cfa56a' : '#fdf8ea');
    if (save.hunt) for (const [i, p] of save.hunt.seg.entries()) if (save.hunt.state === 'alive' || save.hunt.meat[i] > 0) this.dot(g, p[0], p[1], 1.8, '#d9a544');
    for (const a of save.colony.ants) this.ant(g, a);
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  dot(g, x, y, r, c) { const [px, py, k] = this.at(x, y, this.floorAt(x, y)); g.fillStyle = c; g.beginPath(); g.ellipse(px, py, Math.max(1, r * k), Math.max(0.8, r * k * 0.75), 0, 0, TAU); g.fill(); }

  ant(g, a) {
    const h = this.floorAt(a.x, a.y); const [px, py, k] = this.at(a.x, a.y, h); const [, qy] = this.at(a.x, a.y + 1, h); const ky = qy - py;
    // 先壓扁成桌面的透視，再照螞蟻的方向旋轉
    const L = a.size * (a.caste === 'queen' ? 1.05 : 1.12); const c = Math.cos(a.a) * L; const s = Math.sin(a.a) * L;
    g.setTransform(k * c, ky * s, -k * s, ky * c, px, py);
    g.strokeStyle = '#2a2018'; g.lineWidth = 0.055; g.beginPath();
    for (const m of [-1, 1]) { g.moveTo(0.17, 0); g.lineTo(0.4, 0.3 * m); g.moveTo(0.12, 0); g.lineTo(0.08, 0.36 * m); g.moveTo(0.05, 0); g.lineTo(-0.24, 0.33 * m); }
    g.stroke();
    g.fillStyle = '#1b140d'; g.beginPath(); g.ellipse(-0.24, 0, 0.21, a.caste === 'queen' ? 0.17 : 0.145, 0, 0, TAU); g.ellipse(0.12, 0, 0.15, 0.075, 0, 0, TAU); g.ellipse(0.34, 0, 0.115, 0.1, 0, 0, TAU); g.fill();
    g.fillStyle = 'rgba(196,158,92,0.55)'; g.beginPath(); g.ellipse(-0.22, -0.05, 0.1, 0.05, 0, 0, TAU); g.fill();
  }
}
