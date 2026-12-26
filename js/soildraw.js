// 切葉蟻的土巢：一整盒土、挖出來的房間和通道、蘑菇田，以及堆在餵食區的土堆。全部用程式畫，沒有圖檔。
// 每一座先畫成一張圖，挖開一點或蘑菇田變大時才重畫；螞蟻走在上面。
import { WORLD } from './config.js';
import { LEAF_BOX, PIPE_HALF, DIG_GROW, digStep, isGarden, pipePoly, roomPoly, tubeEnd } from './leafnest.js';
import { nestShare } from './life.js';
import { drawPellet } from './attadraw.js';
import { seededRandom } from './util.js';
import { makeNoise, smooth } from './yard.js';

const { PI, abs, atan2, ceil, cos, floor, hypot, max, min, round, sin, sqrt } = Math; const TAU = PI * 2; const Q = 5;      // 每 mm 幾個像素
const mix = (a, b, t) => a + (b - a) * t; const SUN = (() => { const v = [-0.52, -0.5, 0.72]; const q = hypot(...v); return v.map((k) => k / q); })();
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = ceil(w); c.height = ceil(h); return c; };

// 依表面高低上色。at(u, v) 回傳 [高度, 顏色, 亮度倍數] 或 null
function relief(w, h, q, at, power = 1.15) {
  const n = ceil(w * q); const m = ceil(h * q); const Z = new Float32Array(n * m); const C = new Float32Array(n * m * 4); for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const r = at(i / q, j / q); const o = j * n + i; if (!r) { Z[o] = -99; continue; } Z[o] = r[0]; C[o * 4] = r[1][0]; C[o * 4 + 1] = r[1][1]; C[o * 4 + 2] = r[1][2]; C[o * 4 + 3] = r[2]; }
  const c = canvas(n, m); const g = c.getContext('2d'); const D = g.createImageData(n, m); const P = D.data; const zz = (o, d) => (Z[o] < -90 ? d : Z[o]);
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const o = j * n + i; if (Z[o] < -90) continue; const z = Z[o]; const dx = (zz(j * n + min(n - 1, i + 1), z) - zz(j * n + max(0, i - 1), z)) * q / 2; const dy = (zz(min(m - 1, j + 1) * n + i, z) - zz(max(0, j - 1) * n + i, z)) * q / 2; const l = max(0, (-dx * SUN[0] - dy * SUN[1] + SUN[2]) / sqrt(dx * dx + dy * dy + 1)); const s = (0.3 + 1.02 * l ** power) * C[o * 4 + 3]; for (let k = 0; k < 3; k++) P[o * 4 + k] = min(255, C[o * 4 + k] * s); P[o * 4 + 3] = 255; }
  g.putImageData(D, 0, 0); return c;
}
// 土的表面和踩實的地面：小塊的圖，鋪滿整盒
let tiles = null; const TILE = 52;
function soilTiles() {
  if (tiles) return tiles; const n = makeNoise('soil'); const wrap = (f) => (u, v) => { const a = smooth(0, 8, u) ; const b = smooth(0, 8, v); return mix(mix(f(u + TILE, v + TILE), f(u, v + TILE), a), mix(f(u + TILE, v), f(u, v), a), b); };      // 四邊接得起來
  const rough = wrap((u, v) => n(u * 0.36, v * 0.36, 4)); const fine = wrap((u, v) => n(u * 1.5 + 30, v * 1.5, 2)); const tone = wrap((u, v) => n(u * 0.1 + 9, v * 0.1 + 4, 2));
  const top = relief(TILE, TILE, Q, (u, v) => { const a = rough(u, v); const b = fine(u, v); const t = tone(u, v); const k = 0.82 + (t - 0.4) * 0.5; return [a * 5.4 + b * 0.9, [120 * k, 82 * k, 50 * k], 0.94]; }, 1.3);
  const low = relief(TILE, TILE, Q, (u, v) => { const a = rough(u + 11, v + 5); const b = fine(u, v + 20); const k = 0.94 + (a - 0.4) * 0.3; return [a * 1.5 + b * 0.34, [176 * k, 139 * k, 98 * k], 0.98]; });
  tiles = { top, low }; return tiles;
}
const pave = (g, tile, B) => { for (let y = B.y0; y < B.y1; y += TILE) for (let x = B.x0; x < B.x1; x += TILE) g.drawImage(tile, x, y, TILE + 0.02, TILE + 0.02); };

// ---------- 蘑菇田 ----------
// 像海綿一樣一格一格的洞，旁邊是新種的（白一點、有葉子的綠色），中間是老的
const gardens = new Map();
function fungus(R, seed) {
  R = round(R * 2) / 2; const key = `${R}|${seed}`; let c = gardens.get(key); if (c) return c; if (gardens.size > 12) gardens.clear();
  const n = makeNoise('fg' + seed); const rnd = seededRandom('fc' + seed); const cells = []; const step = 2.3; const cols = floor(2 * R / step + 1e-9) + 1; for (let j = 0; j < cols; j++) for (let i = 0; i < cols; i++) cells.push([-R + i * step + (rnd() - 0.5) * step * 0.95, -R + j * step + (rnd() - 0.5) * step * 0.95]); const S = 2 * R + 2;
  const near = (u, v) => { let a = 99; let b = 99; const ci = floor((u + R) / step); const cj = floor((v + R) / step); for (let j = cj - 1; j <= cj + 2; j++) for (let i = ci - 1; i <= ci + 2; i++) { const p = cells[j * cols + i]; if (!p || i < 0 || i >= cols) continue; const d = hypot(p[0] - u, p[1] - v); if (d < a) { b = a; a = d; } else if (d < b) b = d; } return [a, b]; };
  c = relief(S, S, Q, (x, y) => {
    const u = x - R - 1; const v = y - R - 1; const t = atan2(v, u); const e = hypot(u, v) / (R * (0.93 + 0.07 * sin(t * 3 + seed) + (n(u * 0.12 + 5, v * 0.12, 2) - 0.37) * 0.5)); if (e > 1) return null; const [a, b] = near(u, v); const wall = smooth(1.05, 0.2, b - a); const dome = sqrt(max(0, 1 - e * e)) * R * 0.36; const f = n(u * 1.7, v * 1.7, 3);
    const young = smooth(0.3, 0.95, e + (n(u * 0.2, v * 0.2 + 9, 2) - 0.37) * 0.8); const old = [222, 204, 158]; const fresh = [236, 238, 224]; let col = old.map((k, i) => mix(k, fresh[i], young)); const gr = n(u * 0.55 + 40, v * 0.55, 3); if (gr > 0.53 && young > 0.5) { const k = min(1, (gr - 0.53) / 0.06) * 0.6; col = [mix(col[0], 142, k), mix(col[1], 172, k), mix(col[2], 104, k)]; }
    return [(dome + wall * 1.25 + f * 0.5) * 0.62, col, (0.56 + 0.52 * smooth(0.02, 0.8, wall) + (f - 0.44) * 0.24) * (0.76 + 0.24 * smooth(1, 0.8, e))];
  }); gardens.set(key, c); return c;
}
// 養分越多，蘑菇田越大。分十級，變了才重畫
let level = 5; export function setGarden(save) { level = max(0, min(10, round(save.colony.store.sugar / max(1, 20 + save.colony.ants.length) * 12))); }
export const gardenLevel = () => level;
export const gardenRadius = (q) => min(q.rx, q.ry) * (0.46 + 0.036 * level);

// ---------- 整座巢 ----------
const sheets = new Map(); let scratch = null;
// 開口換了地方：從牆上的開口挖一段通道到房間
function wayPolys(leaf) {
  const e = tubeEnd(leaf, leaf.tube.b); const h = PIPE_HALF + 0.3; const strip = ([ax, ay], [bx, by]) => { const l = hypot(bx - ax, by - ay) || 1; const nx = -(by - ay) / l * h; const ny = (bx - ax) / l * h; return [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]; };
  return [strip([e.m[0] - cos(e.t) * 4, e.m[1] - sin(e.t) * 4], e.P), Array.from({ length: 24 }, (_, i) => [e.P[0] + cos(i / 24 * TAU) * 7.8, e.P[1] + sin(i / 24 * TAU) * 7.8]), strip(e.P, [e.w[0] + e.d[0], e.w[1] + e.d[1]])];
}
function paint(leaf) {
  const B = LEAF_BOX[leaf.side]; const W = B.x1 - B.x0; const H = B.y1 - B.y0; const { top, low } = soilTiles(); const c = canvas(W * Q, H * Q); const g = c.getContext('2d'); const base = (k) => k.setTransform(Q, 0, 0, Q, -B.x0 * Q, -B.y0 * Q); base(g); const rnd = seededRandom('soil' + leaf.sig);
  g.save(); g.beginPath(); g.rect(B.x0, B.y0, W, H); g.clip(); pave(g, top, B); g.restore();
  for (let i = 0; i < 46; i++) { const x = B.x0 + 4 + rnd() * (W - 8); const y = B.y0 + 4 + rnd() * (H - 8); const r = 0.5 + rnd() * rnd() * 2.2; const a = rnd() * TAU; g.fillStyle = 'rgba(24,12,2,.35)'; g.beginPath(); g.ellipse(x + r * 0.3, y + r * 0.35, r * 1.2, r * 0.8, a, 0, TAU); g.fill(); const k = 118 + rnd() * 60; const z = g.createRadialGradient(x - r * 0.4, y - r * 0.4, 0, x, y, r * 1.2); z.addColorStop(0, `rgb(${k + 40 | 0},${k + 32 | 0},${k + 18 | 0})`); z.addColorStop(1, `rgb(${k * 0.55 | 0},${k * 0.5 | 0},${k * 0.42 | 0})`); g.fillStyle = z; g.beginPath(); g.ellipse(x, y, r * 1.15, r * 0.78, a, 0, TAU); g.fill(); }
  // 外框：木頭盒子
  const F = 3.4; for (const [x, y, w, h, u] of [[B.x0, B.y0, W, F, 1], [B.x0, B.y1 - F, W, F, 1], [B.x0, B.y0, F, H, 0], [B.x1 - F, B.y0, F, H, 0]]) { const z = u ? g.createLinearGradient(0, y, 0, y + h) : g.createLinearGradient(x, 0, x + w, 0); z.addColorStop(0, '#a9733f'); z.addColorStop(0.5, '#8f5d30'); z.addColorStop(1, '#6d4420'); g.fillStyle = z; g.fillRect(x, y, w, h); } g.strokeStyle = 'rgba(30,14,2,.5)'; g.lineWidth = 0.7; g.strokeRect(B.x0 + F, B.y0 + F, W - 2 * F, H - 2 * F);
  // 挖開的地方：先做成一張剪影
  const n = leaf.built; const list = leaf.rooms.slice(0, n).map((q) => roomPoly(q, 0.6)); const step = digStep(nestShare(leaf)); if (leaf.site) { const q = leaf.rooms[n]; const k = DIG_GROW[step]; const p = roomPoly({ ...q, rx: q.rx * k, ry: q.ry * k }, 0.6); list.push(p.map(([x, y]) => [x + (rnd() - 0.5) * 1.3, y + (rnd() - 0.5) * 1.3])); } for (const p of leaf.pipes) if (p.b < n + (leaf.site ? 1 : 0) && !(p.a < 0 && leaf.tube)) list.push(pipePoly(leaf, p, p.b >= n)); if (leaf.tube) list.push(...wayPolys(leaf));
  scratch = scratch || [canvas(1, 1), canvas(1, 1), canvas(1, 1)]; for (const s of scratch) { s.width = c.width; s.height = c.height; } const [M, D, I] = scratch; const m = M.getContext('2d'); base(m); m.fillStyle = '#000'; m.lineJoin = 'round'; for (const p of list) { m.beginPath(); p.forEach(([x, y], i) => (i ? m.lineTo(x, y) : m.moveTo(x, y))); m.closePath(); m.fill(); }
  // 洞口邊緣鬆鬆的土
  g.save(); g.globalAlpha = 0.5; for (const [x, y] of [[-3, -3], [0, -4], [-4, 0], [3, -2], [-2, 3]]) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 0.17; g.drawImage(M, x, y); } g.restore(); base(g);
  const d = D.getContext('2d'); base(d); pave(d, low, B); d.setTransform(1, 0, 0, 1, 0, 0); d.globalCompositeOperation = 'destination-in'; d.drawImage(M, 0, 0);
  const inv = (color) => { const k = I.getContext('2d'); k.setTransform(1, 0, 0, 1, 0, 0); k.globalCompositeOperation = 'source-over'; k.fillStyle = color; k.fillRect(0, 0, I.width, I.height); k.globalCompositeOperation = 'destination-out'; k.drawImage(M, 0, 0); };
  // 左上的壁投下影子，右下的壁受光
  d.globalCompositeOperation = 'source-atop'; inv('#140a02'); for (let k = 0; k < 9; k++) { d.globalAlpha = 0.17; d.drawImage(I, 2 + k * 1.9, 2.4 + k * 2.1); } d.globalAlpha = 0.2; d.drawImage(I, 1.5, 0); d.drawImage(I, 0, 1.5); inv('#e2b98a'); for (let k = 0; k < 3; k++) { d.globalAlpha = 0.24; d.drawImage(I, -2 - k * 1.6, -2.2 - k * 1.7); } d.globalAlpha = 1; d.globalCompositeOperation = 'source-over';
  g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(D, 0, 0); base(g);
  // 洞口邊的土粒、正在挖的地方散落的土
  for (const p of list.slice(0, n)) for (let i = 0; i < p.length; i += 2) if (rnd() < 0.5) { const [x, y] = p[i]; drawPellet(g, x + (rnd() - 0.5) * 1.6, y + (rnd() - 0.5) * 1.6, 0.4 + rnd() * 0.45, i); }
  if (leaf.site) { const q = leaf.rooms[n]; const k = DIG_GROW[step]; for (let i = 0; i < 26; i++) { const t = rnd() * TAU; const e = 0.72 + rnd() * 0.24; drawPellet(g, q.c[0] + cos(t) * q.rx * k * e, q.c[1] + sin(t) * q.ry * k * e, 0.5 + rnd() * 0.6, i); } }
  // 蘑菇田
  leaf.rooms.slice(0, n).forEach((q, i) => { if (!isGarden(leaf, i)) return; const R = gardenRadius(q); const s = fungus(R, i + (parseInt(leaf.sig.slice(0, 3), 16) % 50)); const r = s.width / Q / 2; g.save(); g.globalAlpha = 0.34; g.fillStyle = '#1a0d02'; g.beginPath(); g.ellipse(q.c[0] + 1.3, q.c[1] + 1.7, R * 1.0, R * 0.96, 0, 0, TAU); g.fill(); g.restore(); g.drawImage(s, q.c[0] - r, q.c[1] - r, 2 * r, 2 * r); });
  for (const s of scratch) s.width = s.height = 1; return c;
}
function sheetOf(leaf) {
  const B = LEAF_BOX[leaf.side]; const key = `${leaf.sig}@${B.x0},${B.y0}|${leaf.built}|${leaf.site ? digStep(nestShare(leaf)) : '-'}|${level}|${leaf.tube ? leaf.tube.b.w : ''}${leaf.turn ? 't' : ''}`; let q = sheets.get(leaf.id); if (q && q.key === key) return q.c; if (!q) { if (sheets.size > 5) sheets.clear(); q = { key: '', c: null }; sheets.set(leaf.id, q); } if (q.c) q.c.width = 1; q.c = paint(leaf); q.key = key; return q.c;
}
export function drawSoilNest(ctx, leaf, s, dpr, { names = null, mini = false } = {}) {
  const B = LEAF_BOX[leaf.side]; const W = B.x1 - B.x0; const H = B.y1 - B.y0;
  if (!mini) { ctx.save(); const OFF = 4000 / s; ctx.shadowColor = 'rgba(20,10,0,0.4)'; ctx.shadowBlur = min(60, 8 * s * dpr); ctx.shadowOffsetX = (OFF + 2.5) * s * dpr; ctx.shadowOffsetY = 6 * s * dpr; ctx.fillStyle = '#000'; ctx.fillRect(B.x0 - OFF, B.y0, W, H); ctx.restore(); }
  ctx.drawImage(sheetOf(leaf), B.x0, B.y0, W, H);
  if (names) { const fs = max(2.6, min(4.2, 10 / s)); ctx.save(); ctx.font = `700 ${fs}px -apple-system, "PingFang TC", "Noto Sans TC", sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineWidth = 0.7; ctx.lineJoin = 'round'; names.forEach((text, i) => { const q = leaf.rooms[i]; const y = q.c[1] - q.ry - 2.6; ctx.strokeStyle = 'rgba(30,16,4,.75)'; ctx.strokeText(text, q.c[0], y); ctx.fillStyle = '#f7e6c8'; ctx.fillText(text, q.c[0], y); }); ctx.restore(); }
}

// ---------- 堆在餵食區的土 ----------
// at：中心；n：幾顆。最多畫 150 顆，越多堆越高
export function drawDirt(ctx, at, n) {
  n = min(150, n); if (!n) return; const R = 1.25 * sqrt(n) + 1; ctx.save(); ctx.fillStyle = 'rgba(30,16,4,.3)'; ctx.beginPath(); ctx.ellipse(at[0] + 1.2, at[1] + 1.6, R, R * 0.86, 0, 0, TAU); ctx.fill(); ctx.restore(); const rnd = seededRandom('dirt'); const P = []; for (let i = 0; i < n; i++) { const r = 1.18 * sqrt(i + 0.3); const t = i * 2.39996; P.push([at[0] + cos(t) * r * (1 + (rnd() - 0.5) * 0.12), at[1] + sin(t) * r * 0.86 - (R - r) * 0.16, 0.95 + rnd() * 0.6, i]); }
  P.sort((a, b) => a[1] - b[1]); for (const [x, y, r, i] of P) drawPellet(ctx, x, y, r, i);
}

// ---------- 剪葉子的枝條（取代糖水盤） ----------
// 一段樹枝，上面的葉子剪一片少一片。frac：還剩幾成
const twig = new Map();
export function drawBranch(ctx, f, frac) {
  const O = WORLD.outworld; const x = max(O.x0 + 30, min(O.x1 - 28, f.x)); const y = max(O.y0 + 21, min(O.y1 - 22, f.y));      // 整根都在餵食區裡面
  const k = ceil(frac * 12); let c = twig.get(k); if (!c) { c = canvas(66 * 8, 48 * 8); const g = c.getContext('2d'); g.setTransform(8, 0, 0, 8, 33 * 8, 24 * 8); branch(g, k); twig.set(k, c); } ctx.drawImage(c, x - 33, y - 24, 66, 48);
}
function branch(g, k) {
  const rnd = seededRandom('twig'); g.lineCap = g.lineJoin = 'round'; const main = [[-21, 5], [-12, 1.5], [-3, 1.2], [7, -2.4], [17, -5]]; const arms = [[main, 1.5], [[[-12, 1.5], [-7, -6], [-3, -11]], 0.9], [[[-3, 1.2], [2, 7], [8, 11.5]], 0.95], [[[7, -2.4], [12, 3], [18, 4.6]], 0.8]];
  const line = (p, w, col, dx = 0, dy = 0) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x + dx, y + dy) : g.moveTo(x + dx, y + dy))); g.stroke(); }; for (const [p, w] of arms) line(p, w * 1.25, 'rgba(24,12,2,.28)', 0.9, 1.2); for (const [p, w] of arms) { line(p, w * 1.2, '#4d311a'); line(p, w * 0.8, '#7d5530', -0.1, -0.15); line(p, w * 0.26, '#b98d5c', -0.2, -0.3); }
  const L = [[-17, 3.4, -2.2, 7.5], [-9.5, -2.2, -2.9, 8], [-5.5, -8, -2.5, 8.5], [-3, -11, -1.2, 9], [-6.6, 1.4, 2, 7.6], [2, 7, 2.5, 8], [5, 9.2, 0.5, 8], [8, 11.5, 1.1, 8.6], [2, -0.6, -1.6, 8.4], [11, -3.4, -1.9, 8], [12, 3, 1.3, 7.8], [17, -5, -0.5, 9], [18, 4.6, 0.4, 8.6], [-21, 5, 2.9, 8]]; const order = L.map((q, i) => [rnd(), i]).sort((a, b) => a[0] - b[0]).map((q) => q[1]); const left = round(L.length * k / 12);
  order.forEach((i, j) => { const [x, y, a, l] = L[i]; const whole = j < left; const bite = whole ? (j >= left - 2 && k < 12 ? 0.62 : 1) : 0.2; g.save(); g.translate(x, y); g.rotate(a); const w = l * 0.29; const path = () => { g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(l * 0.16, -w * 1.15, l * 0.62, -w * 1.2, l, 0); g.bezierCurveTo(l * 0.62, w * 1.2, l * 0.16, w * 1.15, 0, 0); g.closePath(); }; if (bite < 1) { g.beginPath(); g.rect(-1, -9, l * bite + 1, 18); if (bite > 0.3) { g.moveTo(l * bite + 1.4, 0); g.arc(l * bite, 0, w * 0.75, 0, TAU, true); } g.clip('evenodd'); }
    g.save(); g.translate(0.5, 0.8); g.fillStyle = 'rgba(16,24,2,.26)'; path(); g.fill(); g.restore(); const z = g.createLinearGradient(0, -w, 0, w); z.addColorStop(0, '#86bb52'); z.addColorStop(0.5, '#5c9636'); z.addColorStop(1, '#3c6d22'); g.fillStyle = z; path(); g.fill(); g.save(); path(); g.clip(); g.strokeStyle = 'rgba(222,242,176,.65)'; g.lineWidth = 0.26; g.beginPath(); g.moveTo(0, 0); g.lineTo(l, 0); g.stroke(); g.lineWidth = 0.13; g.beginPath(); for (let v = 0.16; v < 0.9; v += 0.14) for (const s of [-1, 1]) { g.moveTo(l * v, 0); g.lineTo(l * (v + 0.16), s * w); } g.stroke(); g.restore(); g.restore(); });
}
