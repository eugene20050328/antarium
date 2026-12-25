// 房間：打開遊戲後先看到的畫面。手指左右滑繞著桌子轉、上下滑調高低、雙指拉近拉遠；點桌子才進到螞蟻畫面。
// 桌上擺的是這一窩實際的巢與螞蟻：用同一套繪圖函式畫成俯視圖，再貼到 3D 桌面上，所以擺法改變時會跟著變。
import { WORLD, ROOM, MAX_DPR } from './config.js';
import { gateOf, sceneOf, partsOf } from './geometry.js';
import { liftAt, useYard } from './yard.js';
import { LEAF_BOX, doorLine, isOuter, nestAtPoint, openDoors, placed } from './leafnest.js';
import { leafKey } from './leafdraw.js';
import { drawPiece, drawMiniDish, drawMiniHeap, sharesOf } from './render.js';
import { dishCap } from './life.js';
import { piled } from './refuse.js';
import { Room3D, perspective, lookAt, mul } from './room3d.js';

const T = WORLD.tube; const O = WORLD.outworld; const N = WORLD.acrylic; const PL = WORLD.plaster;
const TAU = Math.PI * 2; const RAD = Math.PI / 180; const B = ROOM.table; const V = ROOM.view;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 目前擺出來的東西：r 範圍（mm）、h 高度（mm）；round 是圓管，沿 x 或 y 方向；wall 是透明盒壁的高度
export function piecesOf(save) {
  useYard(save);
  const sc = partsOf(sceneOf(save)); const tube = sc.tube; const out = []; const r = T.r + T.glass;
  if (tube) out.push({ id: 'tube', r: [T.x0 - r, T.cy - r, O.x0, T.cy + r], h: 2 * r, round: 'x', cap: true });
  if (tube && !sc.plug) out.push({ id: 'plug', r: [T.plugStart - 26, T.cy + 22, T.plugStart + 12, T.cy + 44], h: 14, round: 'x', plug: true });
  out.push({ id: 'out', r: [O.x0 - O.wall - 0.5, O.y0 - O.wall - 0.5, O.x1 + O.wall + 0.5, O.y1 + O.wall + 0.5], h: 4, wall: 17 });
  if (sc.acrylic) {
    out.push({ id: 'link', r: [O.x1 + O.wall, N.link[1] - 2.4, N.x0 + 1, N.link[3] + 2.4], h: 11, round: 'x' });
    out.push({ id: 'nest', r: [N.x0, N.y0, N.x1, N.y1], h: 13 });
  }
  if (sc.leaf) {
    // 葉巢沒有蓋子：矮矮的底加上透明盒壁。蟻后巢在房間裡蓋著木頭蓋子，看不到裡面
    for (const { nest, n } of placed(save.leaf)) {
      const L = LEAF_BOX[nest.side]; const [gx, gy] = L.gate; const g = gateOf(nest.side); const w = O.wall; const h = 7.4;
      const x = [g.x + g.dx * w, gx + g.dx].sort((a, b) => a - b); const y = [g.y + g.dy * w, gy + g.dy].sort((a, b) => a - b);
      if (nest.tube) { const q = nest.tube.pts; out.push({ id: 'leaflink', n, r: [Math.min(...q.map((p) => p[0])) - h, Math.min(...q.map((p) => p[1])) - h, Math.max(...q.map((p) => p[0])) + h, Math.max(...q.map((p) => p[1])) + h], h: 11, path: q, half: h }); }
      else if (!isOuter(nest.side)) out.push({ id: 'leaflink', n, r: g.dx ? [x[0], gy - h, x[1], gy + h] : [gx - h, y[0], gx + h, y[1]], h: 11, round: g.dx ? 'x' : 'y' });
      out.push({ id: 'leaf', n, r: [L.x0, L.y0, L.x1, L.y1], ...(nest.kind === 'dark' ? { h: 21, lid: true } : { h: 4, wall: 19 }) });
    }
    for (const d of openDoors(save.leaf)) { const L = doorLine(save.leaf, d); const [a, b] = L.wall; out.push({ id: 'door', r: L.axis === 'h' ? [a - 1, d.t - 7.4, b + 1, d.t + 7.4] : [d.t - 7.4, a - 1, d.t + 7.4, b + 1], h: 11, round: L.axis === 'h' ? 'x' : 'y' }); }
  }
  if (sc.plaster) {
    out.push({ id: 'link2', r: [PL.link[0] - 2.4, N.y1 - 0.5, PL.link[2] + 2.4, PL.y0 + 1], h: 11, round: 'y' });
    out.push({ id: 'plaster', r: [PL.x0, PL.y0, PL.x1, PL.y1], h: 15 });
  }
  return out;
}

// 彎管：每一點的左右兩側
const sidesOfPath = (P, h) => P.map(([x, y], i) => { const a = P[Math.max(0, i - 1)]; const b = P[Math.min(P.length - 1, i + 1)]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; const n = [-(b[1] - a[1]) / l * h, (b[0] - a[0]) / l * h]; return { p: [x, y], n }; });
const ribbon = (g, p) => { const q = sidesOfPath(p.path, p.half); g.beginPath(); q.forEach(({ p: [x, y], n }, i) => (i ? g.lineTo(x + n[0], y + n[1]) : g.moveTo(x + n[0], y + n[1]))); for (const { p: [x, y], n } of q.reverse()) g.lineTo(x - n[0], y - n[1]); g.closePath(); };

// 遊戲座標（mm）→ 桌面：自動縮放、置中，任何擺法都放得進桌子
export function fitOf(pieces) {
  const x0 = Math.min(...pieces.map((p) => p.r[0])); const y0 = Math.min(...pieces.map((p) => p.r[1]));
  const x1 = Math.max(...pieces.map((p) => p.r[2])); const y1 = Math.max(...pieces.map((p) => p.r[3]));
  const k = Math.min(B.useW / (x1 - x0), B.useD / (y1 - y0), B.maxK);
  return { k, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, box: [x0, y0, x1, y1] };
}

export class RoomView {
  constructor(root) {
    this.root = root; this.cv = root.querySelector('canvas'); this.card = root.querySelector('#tableCard'); this.g3 = new Room3D(this.cv);
    this.still = document.createElement('canvas'); this.live = document.createElement('canvas'); this.shadow = document.createElement('canvas');
    this.key = ''; this.cam = { ...V.home }; this.vel = [0, 0]; this.turned = false; this.vw = 0; this.vh = 0; this.dpr = 1; this.lastSave = null;
    this.g3.onRestore = () => { this.key = ''; this.redraw(); };
    this.bind();
  }
  load() { return this.g3.load(); }

  layout(w, h) {
    this.vw = w; this.vh = h; this.dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const W = Math.round(w * this.dpr); const H = Math.round(h * this.dpr);
    if (this.cv.width !== W || this.cv.height !== H) { this.cv.width = W; this.cv.height = H; this.cv.style.width = w + 'px'; this.cv.style.height = h + 'px'; }
    this.redraw();
  }

  // ---------- 鏡頭 ----------
  eye(c = this.cam) { const e = c.el * RAD; const a = c.az * RAD; return [c.x + c.d * Math.sin(a) * Math.cos(e), c.y - c.d * Math.cos(a) * Math.cos(e), c.z + c.d * Math.sin(e)]; }
  matrix() {
    const aspect = this.vw / Math.max(1, this.vh); const fov = Math.max(V.fov * RAD, 2 * Math.atan(Math.tan(V.fovX * RAD / 2) / aspect));   // 較方的螢幕放寬上下，桌子左右才不會被切掉
    this.fov = fov; return mul(perspective(fov, aspect, 0.05, 14), lookAt(this.eye(), [this.cam.x, this.cam.y, this.cam.z]));
  }
  // 房間座標（公尺）→ 畫面（CSS 像素）
  toScreen(x, y, z, m = this.matrix()) { const w = m[3] * x + m[7] * y + m[11] * z + m[15]; return [(1 + (m[0] * x + m[4] * y + m[8] * z + m[12]) / w) * this.vw / 2, (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * this.vh / 2, w]; }
  // 畫面上的點 → 高度 z 的平面
  toPlane(sx, sy, z) {
    const e = this.eye(); const f = [this.cam.x - e[0], this.cam.y - e[1], this.cam.z - e[2]]; const l = Math.hypot(...f); const F = f.map((q) => q / l);
    this.matrix(); const t = Math.tan(this.fov / 2); const u = (2 * sx / this.vw - 1) * t * this.vw / this.vh; const v = (1 - 2 * sy / this.vh) * t;
    const h = Math.hypot(F[0], F[1]) || 1e-6; const R = [F[1] / h, -F[0] / h, 0]; const U = [R[1] * F[2], -R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
    const d = [0, 1, 2].map((i) => F[i] + R[i] * u + U[i] * v); if (d[2] >= -1e-4) return null; const k = (z - e[2]) / d[2]; return [e[0] + d[0] * k, e[1] + d[1] * k];
  }
  hitsTable(sx, sy) { const p = this.toPlane(sx, sy, B.z + 0.03); return !!p && Math.abs(p[0]) <= B.w / 2 + 0.05 && Math.abs(p[1]) <= B.d / 2 + 0.05; }
  // 鏡頭繞到牆外時，把那面牆和靠著它的家具收起來
  hidden() {
    const [x, y] = this.eye(); const [W0, W1, D0, D1] = this.g3.head.room; const m = V.wallMargin; const h = new Set();
    if (y > D1 - m) h.add('back'); if (y < D0 + m) h.add('front'); if (x < W0 + m) h.add('left'); if (x > W1 - m) h.add('right');
    if (h.has('back') || h.has('left')) h.add('corner');
    return h;
  }
  limit() { const c = this.cam; c.el = clamp(c.el, V.el[0], V.el[1]); c.d = clamp(c.d, V.d[0], V.d[1]); }
  reset() { this.fly({ ...V.home, az: this.nearest(V.home.az) }, 450); }
  nearest(az) { return az + 360 * Math.round((this.cam.az - az) / 360); }

  // 平滑移動到另一個位置
  fly(to, ms) { this.vel = [0, 0]; this.anim = { from: { ...this.cam }, to, t0: performance.now(), ms }; this.tick(); }
  // 近看桌子時的位置：從正上方對準巢
  nearPose() { return { az: this.nearest(0), el: 86, d: 1.15, x: 0, y: B.cy, z: B.z }; }
  zoom(near) {
    if (near) { if (!this.away) this.away = { ...this.cam }; this.fly(this.nearPose(), 460); }
    else { const back = this.away || { ...V.home }; this.away = null; this.cam = this.nearPose(); this.fly(back, 460); }
  }
  snap() { this.anim = null; this.vel = [0, 0]; this.cam = this.away || this.cam; this.away = null; this.redraw(); }

  // 只有手指在動、滑行、飛行或牆在淡出時才連續重畫；停下來就停
  tick() {
    if (this.raf) return;
    this.raf = requestAnimationFrame((t) => {
      this.raf = 0; const dt = Math.min(0.05, (t - (this.lastT || t)) / 1000); this.lastT = t; let more = false;
      if (this.anim) {
        const A = this.anim; const u = clamp((performance.now() - A.t0) / A.ms, 0, 1); const e = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
        for (const k of Object.keys(A.to)) this.cam[k] = A.from[k] + (A.to[k] - A.from[k]) * e;
        if (u >= 1) this.anim = null; else more = true;
      } else if (!this.pts.size && Math.hypot(...this.vel) > 3) {
        this.cam.az += this.vel[0] * dt; this.cam.el += this.vel[1] * dt; const q = Math.exp(-dt * 5); this.vel = this.vel.map((v) => v * q); this.limit(); more = true;
      }
      if (this.pts.size) more = true;
      if (this.render(dt)) more = true;
      if (more) this.tick(); else this.lastT = 0;
    });
  }
  redraw() { if (!this.root.hidden) this.tick(); }
  render(dt = 0) {
    if (!this.g3.gl || !this.vw) return false;
    const busy = this.g3.render(new Float32Array(this.matrix()), this.hidden(), dt); this.place(); return busy;
  }

  // ---------- 手勢 ----------
  bind() {
    const el = this.cv; this.pts = new Map(); let start = null;
    const mid = () => { const p = [...this.pts.values()]; return p.length < 2 ? null : Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y); };
    const down = (e, onCard) => {
      if (this.anim && this.away) return;                       // 正在拉近桌子
      this.anim = null; this.vel = [0, 0]; this.pts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: e.timeStamp }); if (el.setPointerCapture) try { el.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      if (this.pts.size === 1) start = { x: e.clientX, y: e.clientY, t: e.timeStamp, moved: false, onCard }; else { start.moved = true; this.pinch = mid(); }
      this.tick();
    };
    // 從名牌上開始滑也能轉；沒有滑動就當作點桌子
    el.addEventListener('pointerdown', (e) => down(e, false)); this.card.addEventListener('pointerdown', (e) => down(e, true));
    el.addEventListener('pointermove', (e) => {
      const p = this.pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x; const dy = e.clientY - p.y; const dt = Math.max(1, e.timeStamp - p.t) / 1000; p.x = e.clientX; p.y = e.clientY; p.t = e.timeStamp;
      if (!start.moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 7) return;
      start.moved = true;
      if (this.pts.size >= 2) { const d = mid(); if (this.pinch > 0 && d > 0) this.cam.d *= this.pinch / d; this.pinch = d; this.limit(); return; }
      const k = V.turn; this.cam.az -= dx * k; this.cam.el += dy * k * 0.7; this.vel = [this.vel[0] * 0.6 - (dx * k / dt) * 0.4, this.vel[1] * 0.6 + (dy * k * 0.7 / dt) * 0.4].map((v) => clamp(v, -V.spin, V.spin)); this.limit();
      if (!this.turned && Math.abs(e.clientX - start.x) > 40) { this.turned = true; if (this.onTurned) this.onTurned(); }
    });
    const up = (e) => {
      const p = this.pts.get(e.pointerId); if (!p) return; this.pts.delete(e.pointerId); this.pinch = mid();
      if (e.timeStamp - p.t > 110) this.vel = [0, 0];             // 停住才放開，不滑行
      if (e.type === 'pointerup' && !start.moved && e.timeStamp - start.t < 600 && (start.onCard || this.hitsTable(e.clientX, e.clientY - this.cv.getBoundingClientRect().top)) && this.onTable) this.onTable();
      this.tick();
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  }

  // 名牌放在巢的正上方，不超出畫面，也不壓到上方按鈕
  place() {
    if (!this.fit || !this.vw) return;
    // 轉到任何角度都放在巢的最高點上面，不蓋住巢
    const m = this.matrix(); const [bx0, by0, bx1, by1] = this.fit.box; let y = Infinity;
    for (const bx of [bx0, bx1]) for (const by of [by0, by1]) y = Math.min(y, this.toScreen(...this.at(bx, by, 17), m)[1]);
    const [x] = this.toScreen(0, B.cy, B.z, m); const w = this.card.offsetWidth || 160; const h = this.card.offsetHeight || 60;
    const left = clamp(x - w / 2, 10, this.vw - w - 10); const top = clamp(y - h - 10, this.vh <= 360 ? 56 : 62, this.vh - h - 60);
    this.card.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`; this.card.style.setProperty('--tail', `${Math.round(clamp(x - left, 16, w - 16))}px`);
  }

  // ---------- 桌上的巢 ----------
  // 遊戲座標（mm）→ 房間座標（公尺）
  at(x, y, h) { const f = this.fit; return [(x - f.cx) * f.k, B.cy - (y - f.cy) * f.k, B.z + h * f.k]; }

  // 不動的部分：俯視圖、影子與立體的形狀。只有擺法或盤子改變時才重做
  build(save) {
    const pieces = piecesOf(save); const f = this.fit = fitOf(pieces); const [bx0, by0, bx1, by1] = f.box; const w = bx1 - bx0; const hgt = by1 - by0;
    const q = this.q = Math.min(5.4, 2048 / w, 1400 / hgt); this.still.width = Math.ceil(w * q); this.still.height = Math.ceil(hgt * q);
    const g = this.still.getContext('2d'); const order = ['tube', 'plug', 'out', 'link', 'nest', 'link2', 'plaster', 'leaflink', 'door', 'leaf'];
    pieces.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    for (const p of pieces) {
      const [x0, y0, x1, y1] = p.r;
      g.setTransform(q, 0, 0, q, -bx0 * q, -by0 * q); g.save(); if (p.path) ribbon(g, p); else { g.beginPath(); g.rect(x0, y0, x1 - x0, y1 - y0); } g.clip();
      g.fillStyle = p.id === 'plug' ? '#eee8db' : '#d3a263'; g.fillRect(x0, y0, x1 - x0, y1 - y0);      // 透明的地方看得到桌面
      drawPiece(g, p.id, q, pieces.length > 2, save, p.n);
      if (p.id === 'out') for (const kind of ['sugar', 'water']) drawMiniDish(g, kind, save.feeders[kind], save.food, dishCap(save, kind));
      if (p.id === 'out') drawMiniHeap(g, save);
      g.restore();
    }
    // 影子：窗戶在左邊，落在右側與前方
    const M = 26; const sq = Math.min(2, 700 / (w + 2 * M)); this.shadow.width = Math.ceil((w + 2 * M) * sq); this.shadow.height = Math.ceil((hgt + 2 * M) * sq); const s = this.shadow.getContext('2d'); const far = this.shadow.width * 2;
    s.shadowColor = 'rgba(0,0,0,0.62)'; s.shadowBlur = 9 * sq; s.shadowOffsetX = far + 5 * sq; s.shadowOffsetY = 4 * sq; s.fillStyle = '#000';
    s.lineWidth = 14.8 * sq; s.strokeStyle = '#000'; for (const p of pieces) if (p.path) { s.beginPath(); p.path.forEach(([x, y], i) => { const X = (x - bx0 + M) * sq - far; const Y = (y - by0 + M) * sq; if (i) s.lineTo(X, Y); else s.moveTo(X, Y); }); s.stroke(); } else s.fillRect((p.r[0] - bx0 + M) * sq - far, (p.r[1] - by0 + M) * sq, (p.r[2] - p.r[0]) * sq, (p.r[3] - p.r[1]) * sq);
    const uv = (x, y) => [(x - bx0) / w, (y - by0) / hgt]; const solid = []; const clear = []; const shade = [];
    const vert = (list, x, y, h, c, t) => list.push(...this.at(x, y, h), ...(t || [-1, -1]), ...c);
    const face = (list, pts, c, tex) => { const v = (i) => vert(list, ...pts[i], c, tex ? uv(pts[i][0], pts[i][1]) : null); for (const i of [0, 1, 2, 0, 2, 3]) v(i); };
    { const a = [bx0 - M, by0 - M]; const b = [bx1 + M, by1 + M]; const c = [0, 0, 0, 1]; for (const [x, y, u, v] of [[a[0], a[1], 0, 0], [b[0], a[1], 1, 0], [b[0], b[1], 1, 1], [a[0], a[1], 0, 0], [b[0], b[1], 1, 1], [a[0], b[1], 0, 1]]) vert(shade, x, y, 0.4, c, [u, v]); }
    const W = [1, 1, 1, 1]; const tint = (rgb, k) => [...rgb.map((v) => v * k), 1];
    for (const p of pieces) {
      const [x0, y0, x1, y1] = p.r; const h = p.h;
      if (p.path) {
        const S = 12; const zc = h / 2; const Q = sidesOfPath(p.path, p.half); const pt = (q, i) => { const a = (-35 + 250 * i / S) * RAD; const k = -Math.cos(a); return [q.p[0] + q.n[0] * k, q.p[1] + q.n[1] * k, zc + Math.sin(a) * zc]; };
        for (let r = 0; r + 1 < Q.length; r++) for (let i = 0; i < S; i++) { const k = 0.8 + 0.2 * Math.max(0, Math.sin((-35 + 250 * (i + 0.5) / S) * RAD)); face(solid, [pt(Q[r], i), pt(Q[r + 1], i), pt(Q[r + 1], i + 1), pt(Q[r], i + 1)], [k, k, k, 1], true); } continue;
      }
      if (p.round) {
        // 圓管：上半圈貼俯視圖，兩側稍暗。試管底端做成圓頭
        const S = 12; const along = p.round === 'x'; const c = along ? (y0 + y1) / 2 : (x0 + x1) / 2; const R = along ? (y1 - y0) / 2 : (x1 - x0) / 2; const zc = h / 2; const rings = [];
        if (p.cap) for (const a of [90, 65, 40, 18]) rings.push([x0 + R * (1 - Math.sin(a * RAD)), Math.cos(a * RAD)]);
        if (p.plug) rings.push([x0, 0.55], [x0 + 3, 0.95]); else if (!p.cap) rings.push([along ? x0 : y0, 1]);
        if (p.cap) rings.push([x0 + R, 1]);
        if (p.plug) rings.push([x1 - 3, 0.95], [x1, 0.5]); else rings.push([along ? x1 : y1, 1]);
        const pt = (ring, i) => { const a = (-35 + 250 * i / S) * RAD; const off = -Math.cos(a) * R * ring[1]; const z = zc + Math.sin(a) * zc * ring[1]; return along ? [ring[0], c + off, z] : [c + off, ring[0], z]; };
        for (let r = 0; r + 1 < rings.length; r++) for (let i = 0; i < S; i++) { const k = 0.8 + 0.2 * Math.max(0, Math.sin((-35 + 250 * (i + 0.5) / S) * RAD)); face(solid, [pt(rings[r], i), pt(rings[r + 1], i), pt(rings[r + 1], i + 1), pt(rings[r], i + 1)], [k, k, k, 1], true); }
        continue;
      }
      const side = { out: [0.86, 0.9, 0.9], nest: [0.8, 0.86, 0.88], plaster: [0.9, 0.86, 0.78], leaf: p.lid ? [0.47, 0.35, 0.22] : [0.86, 0.9, 0.9] }[p.id];
      face(solid, [[x0, y0, h], [x1, y0, h], [x1, y1, h], [x0, y1, h]], W, true);
      for (const [a, b, k] of [[[x0, y1], [x1, y1], 0.98], [[x1, y0], [x0, y0], 0.92], [[x0, y0], [x0, y1], 1.04], [[x1, y1], [x1, y0], 0.84]]) face(solid, [[...a, 0], [...b, 0], [...b, h], [...a, h]], tint(side, k));
      if (p.wall) {
        // 餵食區的透明盒壁與亮邊
        const H = p.wall; const t = 1.6;
        for (const [a, b] of [[[x0, y1], [x1, y1]], [[x1, y0], [x0, y0]], [[x0, y0], [x0, y1]], [[x1, y1], [x1, y0]]]) face(clear, [[...a, h], [...b, h], [...b, H], [...a, H]], [0.95, 0.99, 1, 0.26]);
        for (const r of [[x0, y0, x1, y0 + t], [x0, y1 - t, x1, y1], [x0, y0, x0 + t, y1], [x1 - t, y0, x1, y1]]) face(clear, [[r[0], r[1], H], [r[2], r[1], H], [r[2], r[3], H], [r[0], r[3], H]], [1, 1, 1, 0.85]);
      }
    }
    this.pieces = pieces; this.g3.setMini(shade, solid, clear); this.g3.upload('still', this.still, true); this.g3.upload('shadow', this.shadow);
  }

  // 會動的部分：螞蟻、卵、幼蟲、蛹與獵物，畫在透明的一層，和俯視圖用同一個座標
  paintLive(save, brood) {
    const [bx0, by0, bx1, by1] = this.fit.box; const need = this.vh ? (this.vh / 2 / Math.tan((this.fov || 0.7) / 2)) * this.dpr * this.fit.k / Math.max(0.6, this.cam.d) * 1.25 : 3;   // 依遠近決定解析度，不必一直畫到最細
    const q = clamp(Math.ceil(need * 2) / 2, 1.5, 5); const W = Math.ceil((bx1 - bx0) * q); const H = Math.ceil((by1 - by0) * q); const g = this.live.getContext('2d');
    if (this.live.width !== W || this.live.height !== H) { this.live.width = W; this.live.height = H; } else { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); }
    const base = () => g.setTransform(q, 0, 0, q, -bx0 * q, -by0 * q); base();
    const dot = (x, y, r, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, r, r * 0.75, 0, 0, TAU); g.fill(); };
    const lid = (x, y) => { const q = save.leaf && nestAtPoint(save.leaf, x, y); return !!q && q.nest.kind === 'dark'; };       // 蓋子底下的看不到
    for (const [b, p] of brood) if (!lid(p.x, p.y)) dot(p.x, p.y, b.stage === 'egg' ? 0.8 : b.stage === 'pupa' ? 1.9 : 1.5, b.stage === 'pupa' ? '#cfa56a' : '#fdf8ea');
    if (save.hunt) for (const [i, p] of save.hunt.seg.entries()) if (save.hunt.state === 'alive' || save.hunt.meat[i] > 0) dot(p[0], p[1], save.hunt.kind === 'mealworm' ? 1.8 : 2.6, { cricket: '#7a4e28', roach: '#9c4f25', hopper: '#8fb548', spider: '#6a4d30' }[save.hunt.kind] || '#d9a544');
    for (const a of save.colony.ants) {
      if (lid(a.x, a.y)) continue;
      const L = a.size * q * (a.caste === 'queen' ? 1.02 : 1.08); const c = Math.cos(a.a) * L; const s = Math.sin(a.a) * L; g.setTransform(c, s, -s, c, (a.x - bx0) * q, (a.y - liftAt(a.x, a.y) - by0) * q);
      g.strokeStyle = '#2a2018'; g.lineWidth = 0.055; g.beginPath();
      for (const m of [-1, 1]) { g.moveTo(0.17, 0); g.lineTo(0.4, 0.3 * m); g.moveTo(0.12, 0); g.lineTo(0.08, 0.36 * m); g.moveTo(0.05, 0); g.lineTo(-0.24, 0.33 * m); }
      g.stroke();
      g.fillStyle = '#1b140d'; g.beginPath(); g.ellipse(-0.24, 0, 0.21, a.caste === 'queen' ? 0.17 : 0.145, 0, 0, TAU); g.ellipse(0.12, 0, 0.15, 0.075, 0, 0, TAU); g.ellipse(0.34, 0, 0.115, 0.1, 0, 0, TAU); g.fill();
      g.fillStyle = 'rgba(196,158,92,0.55)'; g.beginPath(); g.ellipse(-0.22, -0.05, 0.1, 0.05, 0, 0, TAU); g.fill();
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  // brood：[個體, 位置]，由 render.js 的 broodSpots 提供，和近看時放在同一個地方
  draw(save, brood = []) {
    const f = save.food; const key = [sceneOf(save), save.leaf ? leafKey(save.leaf, Object.fromEntries(Object.entries(sharesOf(save.leaf)).map(([n, v]) => [n, Math.floor(v * 8) / 8]))) : '', Math.round(f.sugarWater / 6), Math.round(f.water / 6), save.feeders.sugar.x, save.feeders.sugar.y, save.feeders.water.x, save.feeders.water.y, save.refuse.at, piled(save).map((w) => w.id).join('.')].join();
    if (key !== this.key) { this.key = key; this.build(save); }
    this.paintLive(save, brood); this.g3.upload('live', this.live); this.render();
  }
}
