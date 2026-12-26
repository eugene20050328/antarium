// 切葉蟻的畫法：紅褐色、頭大（兵蟻最大）、背上三對刺、腰有兩節。和黑棘蟻同一套腳步，只換身體。
// 身體座標：腰是原點，頭朝右，單位是體長的倍數（呼叫前已經放大）
import { ATTA_SHAPE } from './species.js';
import { seededRandom } from './util.js';

const { PI, cos, sin, min, max } = Math; const TAU = PI * 2; const LIGHT = [-0.55, -0.83];
const COL = { media: ['#c9763f', '#8a4220', '#3a1609'], major: ['#bd6a38', '#7c391b', '#331307'], minim: ['#dba066', '#a8642f', '#5a2c10'], queen: ['#b9683a', '#74351b', '#2e1108'] };
const el = (g, x, y, rx, ry) => { g.beginPath(); g.ellipse(x, y, rx, ry, 0, 0, TAU); };
function ball(g, path, x, y, rx, ry, c, spec) {
  const [lx, ly] = LIGHT; const q = min(rx, ry); const z = g.createRadialGradient(x + lx * q * 0.5, y + ly * q * 0.5, q * 0.06, x, y, max(rx, ry) * 1.12); z.addColorStop(0, c[0]); z.addColorStop(0.45, c[1]); z.addColorStop(1, c[2]); g.fillStyle = z; path(); g.fill();
  const s = g.createRadialGradient(x + lx * q * 0.5, y + ly * q * 0.5, 0, x + lx * q * 0.5, y + ly * q * 0.5, q * 0.55); s.addColorStop(0, `rgba(255,236,210,${spec})`); s.addColorStop(1, 'rgba(255,236,210,0)'); g.fillStyle = s; path(); g.fill();
}
export const LEG_COLOR = ['#4a200e', 'rgba(232,150,96,.75)'];
// 腳：[第幾對, 根部 x, 根部 y, 腳尖 x, 腳尖 y]
export function attaLegs(kind) { const S = ATTA_SHAPE[kind]; const T = (k) => S.t0 + (S.t1 - S.t0) * k; const K = S.leg; return [[0, T(0.78), S.tw * 0.32, T(0.78) + 0.29 * K, 0.33 * K], [1, T(0.48), S.tw * 0.34, T(0.48) - 0.04, 0.44 * K], [2, T(0.18), S.tw * 0.3, T(0.18) - 0.36 * K, 0.38 * K]]; }

export function attaGaster(g, L, kind) {
  const S = ATTA_SHAPE[kind]; const C = COL[kind]; const rx = S.gl / 2; const ry = S.gw / 2; g.save(); g.scale(L, L); ball(g, () => el(g, 0, 0, rx, ry), 0, 0, rx, ry, C, kind === 'queen' ? 0.55 : 0.4);
  g.strokeStyle = 'rgba(30,8,2,.42)'; g.lineWidth = 0.008; for (const k of kind === 'queen' ? [0.5, 0.12, -0.24, -0.56] : [0.1, -0.45]) { const h = ry * Math.sqrt(1 - k * k) * 0.98; g.beginPath(); g.moveTo(rx * k, -h); g.quadraticCurveTo(rx * k - 0.05, 0, rx * k, h); g.stroke(); }
  g.strokeStyle = 'rgba(240,190,140,.5)'; g.lineWidth = 0.006; const n = kind === 'queen' ? 26 : 14; g.beginPath(); for (let i = 0; i < n; i++) { const t = i / n * TAU; const x = cos(t) * rx; const y = sin(t) * ry; g.moveTo(x, y); g.lineTo(x + cos(t) * 0.02 - 0.006, y + sin(t) * 0.02); } g.stroke(); g.restore();
}
export function attaFront(g, L, kind) {
  const S = ATTA_SHAPE[kind]; const C = COL[kind]; const { hx, hl, hw, tw, t0, t1 } = S; const T = (k) => t0 + (t1 - t0) * k; const q = kind === 'queen'; const open = 0.3; g.save(); g.scale(L, L); g.lineCap = g.lineJoin = 'round';
  for (const s of [1, -1]) { const b = hx + hl * 0.45; const e = hw * (0.3 - open * 0.1); g.fillStyle = '#3d180a'; g.beginPath(); g.moveTo(b, s * hw * 0.24); g.quadraticCurveTo(b + 0.075, s * (e + 0.02), b + 0.085, s * open * 0.05); g.lineTo(b + 0.055, s * open * 0.07); g.lineTo(b + 0.045, s * open * 0.05 + s * 0.008); g.lineTo(b + 0.02, s * hw * 0.07); g.closePath(); g.fill(); }
  ball(g, () => el(g, 0.025, 0, 0.034, q ? 0.05 : 0.033), 0.025, 0, 0.034, 0.033, C, 0.4); ball(g, () => el(g, -0.026, 0, 0.036, q ? 0.068 : 0.045), -0.026, 0, 0.036, 0.045, C, 0.4);
  const t = tw / 2; const thorax = () => { if (q) { el(g, (t0 + t1) / 2, 0, (t1 - t0) * 0.56, t); return; } g.beginPath(); g.moveTo(t1 + 0.02, 0); g.bezierCurveTo(t1 + 0.02, t * 0.9, T(0.72), t * 1.12, T(0.55), t * 0.86); g.bezierCurveTo(T(0.38), t * 0.66, T(0.2), t * 0.84, t0, t * 0.5); g.quadraticCurveTo(t0 - 0.02, 0, t0, -t * 0.5); g.bezierCurveTo(T(0.2), -t * 0.84, T(0.38), -t * 0.66, T(0.55), -t * 0.86); g.bezierCurveTo(T(0.72), -t * 1.12, t1 + 0.02, -t * 0.9, t1 + 0.02, 0); g.closePath(); };
  ball(g, thorax, (t0 + t1) / 2, 0, (t1 - t0) * 0.55, t, C, 0.45);
  if (q) { g.strokeStyle = 'rgba(28,8,2,.5)'; g.lineWidth = 0.008; g.beginPath(); g.moveTo(T(0.62), -tw * 0.42); g.quadraticCurveTo(T(0.5), 0, T(0.62), tw * 0.42); g.moveTo(T(0.28), -tw * 0.36); g.quadraticCurveTo(T(0.2), 0, T(0.28), tw * 0.36); g.stroke(); }
  for (const s of [1, -1]) for (const [k, l, b] of [[0.82, 0.05, 0.9], [0.58, 0.042, 1.5], [0.1, 0.06, 2.3]]) { const u = T(k); const v = s * tw * 0.3; const m = l * S.sp; g.fillStyle = '#5b2710'; g.beginPath(); g.moveTo(u - 0.013, v); g.lineTo(u + cos(b) * m, v + s * sin(b) * m); g.lineTo(u + 0.013, v); g.fill(); g.strokeStyle = 'rgba(244,176,118,.8)'; g.lineWidth = 0.006; g.beginPath(); g.moveTo(u - 0.004, v); g.lineTo(u + cos(b) * m, v + s * sin(b) * m); g.stroke(); }
  const h = hw / 2; const l = hl; const head = () => { g.beginPath(); g.moveTo(hx + l * 0.46, -h * 0.42); g.bezierCurveTo(hx + l * 0.36, -h * 0.86, hx - l * 0.02, -h * 1.08, hx - l * 0.36, -h * 0.94); g.bezierCurveTo(hx - l * 0.6, -h * 0.78, hx - l * 0.54, -h * 0.26, hx - l * 0.34, 0); g.bezierCurveTo(hx - l * 0.54, h * 0.26, hx - l * 0.6, h * 0.78, hx - l * 0.36, h * 0.94); g.bezierCurveTo(hx - l * 0.02, h * 1.08, hx + l * 0.36, h * 0.86, hx + l * 0.46, h * 0.42); g.closePath(); };
  ball(g, head, hx - l * 0.08, 0, l * 0.56, h, C, 0.55); g.strokeStyle = 'rgba(32,10,2,.45)'; g.lineWidth = 0.007; g.beginPath(); g.moveTo(hx - l * 0.33, 0); g.lineTo(hx + l * 0.26, 0); g.stroke();
  for (const s of [1, -1]) { g.fillStyle = '#120603'; el(g, hx + l * 0.16, s * hw * 0.41, 0.017, 0.013); g.fill(); g.fillStyle = 'rgba(255,255,255,.75)'; el(g, hx + l * 0.15, s * hw * 0.41 - 0.004, 0.005, 0.004); g.fill(); }
  g.restore();
}
export function attaFeelers(g, L, kind, ap) {
  const S = ATTA_SHAPE[kind]; g.save(); g.scale(L, L); g.lineCap = g.lineJoin = 'round'; g.beginPath(); for (const s of [1, -1]) { const w = 0.03 * sin(ap + s * 0.8); const v = 0.035 * sin(1.3 * ap + s); g.moveTo(S.hx + S.hl * 0.34, s * S.hw * 0.2); g.lineTo(S.hx + S.hl * 0.42, s * (S.hw * 0.2 + 0.13 + w)); g.lineTo(S.hx + S.hl * 0.42 + 0.17, s * (S.hw * 0.2 + 0.12 + w + v)); }
  g.strokeStyle = '#5a2912'; g.lineWidth = 0.02; g.stroke(); g.strokeStyle = 'rgba(238,164,108,.7)'; g.lineWidth = 0.007; g.stroke(); g.restore();
}

// ---------- 剪下來的葉片、土粒 ----------
const f = (c, k) => `rgb(${min(255, c[0] * k) | 0},${min(255, c[1] * k) | 0},${min(255, c[2] * k) | 0})`;
const bits = new Map();
function bitOf(seed) {
  let c = bits.get(seed); if (c) return c; c = document.createElement('canvas'); c.width = c.height = 96; const g = c.getContext('2d'); g.setTransform(60, 0, 0, 60, 48, 48); const rnd = seededRandom('bit' + seed); const C = [[96, 150, 54], [84, 138, 50], [112, 158, 60]][seed % 3]; const w = 1; const h = 0.62 + rnd() * 0.16;
  const path = () => { g.beginPath(); g.moveTo(-w * 0.5, 0); g.bezierCurveTo(-w * 0.52, -h * 0.6, -w * 0.1, -h * 0.8, w * 0.2, -h * 0.66); g.lineTo(w * 0.52, -h * 0.2); g.bezierCurveTo(w * 0.56, h * 0.34, w * 0.12, h * 0.62, -w * 0.18, h * 0.52); g.quadraticCurveTo(-w * 0.44, h * 0.4, -w * 0.5, 0); g.closePath(); };
  g.save(); g.translate(0.09, 0.12); g.fillStyle = 'rgba(20,26,4,.28)'; path(); g.fill(); g.restore(); const z = g.createLinearGradient(-0.3, -0.42, 0.3, 0.42); z.addColorStop(0, f(C, 1.42)); z.addColorStop(0.5, f(C, 1)); z.addColorStop(1, f(C, 0.62)); g.fillStyle = z; path(); g.fill();
  g.save(); path(); g.clip(); g.strokeStyle = 'rgba(226,244,176,.6)'; g.lineWidth = 0.045; g.beginPath(); g.moveTo(-0.5, 0.06); g.lineTo(0.5, -0.1); g.stroke(); g.lineWidth = 0.022; g.beginPath(); for (let i = 0; i < 6; i++) { const x = -0.38 + i * 0.15; g.moveTo(x, 0.04); g.lineTo(x + 0.2, -0.5); g.moveTo(x, 0.04); g.lineTo(x + 0.2, 0.5); } g.stroke(); g.restore(); g.strokeStyle = 'rgba(214,240,160,.7)'; g.lineWidth = 0.03; path(); g.stroke(); bits.set(seed, c); return c;
}
// s：葉片大約多長（mm）
export function drawLeafBit(g, x, y, a, s, seed) { g.save(); g.translate(x, y); g.rotate(a); g.scale(s / 60, s / 60); g.drawImage(bitOf(seed % 12), -48, -48); g.restore(); }
let clod = null;
export function drawPellet(g, x, y, r, seed = 0) {
  if (!clod) { clod = document.createElement('canvas'); clod.width = 48 * 4; clod.height = 48; const c = clod.getContext('2d'); for (let k = 0; k < 4; k++) { const rnd = seededRandom('pel' + k); c.save(); c.translate(48 * k + 22, 22); c.fillStyle = 'rgba(20,10,2,.35)'; el(c, 4, 5, 17, 15); c.fill(); const z = c.createRadialGradient(-7, -8, 2, 0, 0, 19); z.addColorStop(0, '#c99a68'); z.addColorStop(0.5, '#93653a'); z.addColorStop(1, '#4e3018'); c.fillStyle = z; c.beginPath(); for (let i = 0; i < 9; i++) { const t = i / 9 * TAU; const q = 17 * (0.86 + rnd() * 0.26); if (i) c.lineTo(cos(t) * q, sin(t) * q); else c.moveTo(cos(t) * q, sin(t) * q); } c.closePath(); c.fill(); c.restore(); } }
  g.drawImage(clod, 48 * (seed % 4), 0, 48, 48, x - r * 1.3, y - r * 1.3, r * 2.82, r * 2.82);
}

// 一整隻，站著不動（卡片和手札用）。kind：階級；a：方向；L：體長
export function attaStill(g, x, y, a, L, kind) {
  const S = ATTA_SHAPE[kind]; g.save(); g.translate(x, y); g.rotate(a); g.lineCap = g.lineJoin = 'round'; g.save(); g.translate(0.03 * L, 0.05 * L); g.fillStyle = 'rgba(40,20,4,.2)'; el(g, -S.gaster.c * L, 0, S.gaster.rx * L, S.gaster.ry * L); g.fill(); el(g, S.head.c * L * 0.8, 0, S.head.rx * L * 1.5, S.head.ry * L); g.fill(); g.restore();
  for (const [w, col] of [[1, LEG_COLOR[0]], [0.34, LEG_COLOR[1]]]) { g.strokeStyle = col; for (const s of [1, -1]) for (const [n, bx, by, tx, ty] of attaLegs(kind)) { const sw = (n === 1 ? -s : s) * 0.03; const px = tx + sw; const kx = bx + (px - bx) * 0.42 + (n === 0 ? 0.02 : n === 2 ? -0.03 : 0); const ky = by + (ty - by) * 0.42 + 0.075; const f0 = [[bx, by], [kx, ky], [px, ty], [px + (n === 0 ? 0.05 : n === 2 ? -0.06 : -0.02), ty + 0.02]]; for (let i = 0; i < 3; i++) { g.lineWidth = [0.036, 0.027, 0.016][i] * w * L; g.beginPath(); g.moveTo(f0[i][0] * L, s * f0[i][1] * L); g.lineTo(f0[i + 1][0] * L, s * f0[i + 1][1] * L); g.stroke(); } } }
  g.save(); g.translate(-S.gaster.c * L, 0); attaGaster(g, L, kind); g.restore(); attaFront(g, L, kind); attaFeelers(g, L, kind, 0.6); g.restore();
}
export function attaCard(g) {
  const z = g.createRadialGradient(240, 160, 20, 240, 180, 330); z.addColorStop(0, '#eef3d8'); z.addColorStop(1, '#a9bf78'); g.fillStyle = z; g.fillRect(0, 0, 480, 360); g.save(); g.scale(1, 1); attaStill(g, 200, 220, -0.42, 250, 'media'); drawLeafBit(g, 200 + Math.cos(-0.42) * 155, 220 + Math.sin(-0.42) * 155, -0.1, 210, 1); attaStill(g, 352, 146, 2, 84, 'minim'); g.restore();
}
