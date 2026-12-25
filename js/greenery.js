// 灌木、落葉堆、青苔、細樹枝、花叢的畫法。單位 mm，座標從餵食區左上角算起；光從左上來。全部用程式畫，沒有圖檔。
import { makeNoise, smooth } from './yard.js';
import { seededRandom } from './util.js';

const { ceil, cos, floor, hypot, max, min, sin, sqrt } = Math; const TAU = Math.PI * 2; const mix = (a, b, t) => a + (b - a) * t;
const rgb = (c, k) => `rgb(${min(255, c[0] * k) | 0},${min(255, c[1] * k) | 0},${min(255, c[2] * k) | 0})`;

// 一片葉子：從 (x, y) 往 a 的方向長 s。w：寬是長的幾倍；亮的那一邊永遠朝左上
export function leaf(g, x, y, a, s, c, w = 0.4, veins = true) {
  g.save(); g.translate(x, y); g.rotate(a); const l = -2.3 - a; const z = g.createLinearGradient(s / 2 + cos(l) * s * 0.35, sin(l) * s * 0.35, s / 2 - cos(l) * s * 0.35, -sin(l) * s * 0.35); z.addColorStop(0, rgb(c, 1.42)); z.addColorStop(0.5, rgb(c, 1)); z.addColorStop(1, rgb(c, 0.6)); g.fillStyle = z;
  g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(s * 0.25, -s * w, s * 0.75, -s * w * 0.9, s, 0); g.bezierCurveTo(s * 0.75, s * w * 0.9, s * 0.25, s * w, 0, 0); g.fill();
  if (veins) { g.strokeStyle = 'rgba(224,242,172,.6)'; g.lineWidth = s * 0.03; g.beginPath(); g.moveTo(0, 0); g.lineTo(s * 0.96, 0); g.stroke(); g.lineWidth = s * 0.014; g.beginPath(); for (let k = 1; k < 6; k++) for (const q of [1, -1]) { g.moveTo(s * k * 0.15, 0); g.lineTo(s * k * 0.15 + s * 0.13, q * s * w * 0.62); } g.stroke(); }
  g.restore();
}

// 灌木：由外到內一圈一圈疊，越裡面越高、越亮
const BUSH = [[92, 146, 56], [76, 130, 64], [106, 152, 58]];
export function drawBush(g, x, y, R, i) {
  const r = seededRandom('bush' + i); const c = BUSH[i % 3]; g.fillStyle = 'rgba(16,20,4,.4)'; g.beginPath(); g.ellipse(x + R * 0.12, y + R * 0.14, R * 1.05, R, 0, 0, TAU); g.fill(); const big = R > 11 ? 1 : 0.8;
  for (const [k, m, b] of [[0.62, 17, 0.62], [0.48, 15, 0.8], [0.3, 12, 1], [0.12, 9, 1.2], [0, 6, 1.34]]) { const n = Math.round(m * big); for (let j = 0; j < n; j++) { const t = j / n * TAU + r() * 0.4; const d = R * k; leaf(g, x + cos(t) * d, y + sin(t) * d, t + (r() - 0.5) * 0.6, R * (0.36 + r() * 0.1), c.map((v) => v * b * (0.92 + r() * 0.16)), 0.36); } }
}

// 落葉堆：外圈散開、中間堆高
const DRY = [[168, 112, 58], [142, 88, 46], [186, 138, 74], [120, 78, 44], [156, 98, 40], [150, 128, 64], [108, 64, 34]];
export function drawPile(g, x, y, R, i, lift = 0) {
  const r = seededRandom('pile' + i); for (let k = 0; k < 14; k++) { const t = r() * TAU; const d = R * (0.95 + r() * 0.5); leaf(g, x + cos(t) * d, y + sin(t) * d, r() * TAU, 3.2 + r() * 1.8, DRY[k % 7].map((v) => v * 0.86), 0.34); }
  g.fillStyle = 'rgba(20,10,2,.36)'; g.beginPath(); g.ellipse(x + 1, y + 1.3, R * 1.02, R * 0.92, 0, 0, TAU); g.fill(); const n = Math.round(34 + R * 6);
  for (let k = 0; k < n; k++) { const q = 1 - k / n; const d = sqrt(q) * R * 0.9 * (0.7 + r() * 0.3); const t = r() * TAU; leaf(g, x + cos(t) * d - 1.6, y + sin(t) * d * 0.9 - (1 - q) * lift, r() * TAU, 3.4 + r() * 2.2, DRY[floor(r() * 7)].map((v) => v * (0.7 + 0.5 * (1 - q))), 0.34); }
}

// 花叢：一圈細葉，中間幾朵花
const PETAL = [['#f6dcec', '#e7a5cc'], ['#fffbe9', '#f2e3b0'], ['#e4d6f7', '#b99be0']];
export function drawFlowers(g, x, y, s, i) {
  const r = seededRandom('flower' + i); const R = s * 2.9; g.fillStyle = 'rgba(24,26,6,.26)'; g.beginPath(); g.ellipse(x + 1.1, y + 1.3, R * 0.86, R * 0.76, 0, 0, TAU); g.fill(); for (const [k, b] of [[1, 0.84], [0.66, 1.08]]) for (let j = 0; j < 9; j++) { const t = (j + (k < 1 ? 0.5 : 0)) / 9 * TAU + (r() - 0.5) * 0.3; leaf(g, x, y, t, R * k * (0.88 + r() * 0.2), [84 * b, 138 * b, 62 * b], 0.15); }
  const P = PETAL[i % 3]; const n = 3 + floor(r() * 3); for (let j = 0; j < n; j++) { const t = j / n * TAU + r(); const d = R * (0.18 + r() * 0.3); const X = x + cos(t) * d; const Y = y + sin(t) * d * 0.9; const q = R * (0.13 + r() * 0.04); g.fillStyle = 'rgba(30,30,8,.25)'; g.beginPath(); g.arc(X + q * 0.4, Y + q * 0.5, q * 1.7, 0, TAU); g.fill(); for (let k = 0; k < 6; k++) { const a = k * 1.047 + j; g.fillStyle = P[k % 2]; g.beginPath(); g.ellipse(X + cos(a) * q, Y + sin(a) * q * 0.94, q * 0.86, q * 0.54, a, 0, TAU); g.fill(); } g.fillStyle = '#e9b13a'; g.beginPath(); g.arc(X, Y, q * 0.5, 0, TAU); g.fill(); }
}

// 青苔：貼著地面、毛茸茸的一片，邊緣慢慢散掉。每一種大小只算一次
const pads = new Map(); const SUN = [-0.489, -0.47, 0.733];
function pad(R, i) {
  const key = R + '|' + i; let q = pads.get(key); if (q) return q; if (pads.size > 24) pads.delete(pads.keys().next().value); const f = makeNoise('moss' + i); const k = 8; const S = 2 * R + 2; const n = ceil(S * k); const Z = new Float32Array(n * n).fill(-9); const A = new Float32Array(n * n); const T = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let x = 0; x < n; x++) { const u = x / k - R - 1; const v = j / k - R - 1; const e = hypot(u, v) / (R * (0.62 + 0.62 * f(u * 0.16 + 3, v * 0.16, 3))); if (e > 1.05) continue; const a = f(u * 0.9, v * 0.9 + 5, 3); const b = f(u * 3.2, v * 3.2, 3); const o = j * n + x; Z[o] = sqrt(max(0, 1 - e * e)) * 2.2 + (a - 0.44) * 2.2 + (b - 0.44) * 0.7; T[o] = smooth(0.3, 0.6, a); A[o] = min(1, max(0, (1.02 - e) / 0.2 + (b - 0.44) * 1.4)); }
  const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'); const D = g.createImageData(n, n); for (let j = 1; j < n - 1; j++) for (let x = 1; x < n - 1; x++) { const o = j * n + x; if (Z[o] < -8) continue; const z = (d) => (Z[o + d] < -8 ? Z[o] : Z[o + d]); const dx = (z(1) - z(-1)) * k / 2; const dy = (z(n) - z(-n)) * k / 2; const l = max(0, (-dx * SUN[0] - dy * SUN[1] + SUN[2]) / sqrt(dx * dx + dy * dy + 1)); const s = (0.34 + 0.98 * l) * (0.78 + 0.3 * T[o]); D.data[o * 4] = min(255, mix(84, 150, T[o]) * s); D.data[o * 4 + 1] = min(255, mix(116, 176, T[o]) * s); D.data[o * 4 + 2] = mix(38, 66, T[o]) * s; D.data[o * 4 + 3] = 235 * A[o]; }
  g.putImageData(D, 0, 0); q = { c, S }; pads.set(key, q); return q;
}
export function drawMoss(g, x, y, R, i) { const q = pad(R, i); g.imageSmoothingQuality = 'high'; g.drawImage(q.c, x - R - 1, y - R - 1, q.S, q.S); }

// 細樹枝：幾片葉子，枝條上有一群小蚜蟲
export function drawTwig(g, limbs, i) {
  const r = seededRandom('twig' + i); g.lineCap = g.lineJoin = 'round';
  for (const [o, col, k] of [[0.9, 'rgba(20,12,2,.3)', 1.1], [0, '#54371c', 1], [-0.2, '#a07748', 0.36]]) for (const q of limbs) for (let j = 0; j < q.length - 1; j++) { g.strokeStyle = col; g.lineWidth = (q[j][2] + q[j + 1][2]) * k; g.beginPath(); g.moveTo(q[j][0] + o, q[j][1] + o - (o === 0.9 ? 0 : 0.7)); g.lineTo(q[j + 1][0] + o, q[j + 1][1] + o - (o === 0.9 ? 0 : 0.7)); g.stroke(); }
  for (const [k, q] of limbs.entries()) { const e = q[q.length - 1]; const p = q[q.length - 2]; const a = Math.atan2(e[1] - p[1], e[0] - p[0]); for (const t of k ? [0, 0.9] : [0, -0.8, 0.8]) leaf(g, e[0], e[1] - 0.7, a + t + (r() - 0.5) * 0.3, 4.6 + r() * 1.6, [98, 148, 58], 0.34); }
  const m = limbs[0]; for (let k = 0; k < 11; k++) { const t = 1.2 + k * 0.13; const j = floor(t); const f = t - j; const x = mix(m[j][0], m[j + 1][0], f) + (r() - 0.5) * 1.2; const y = mix(m[j][1], m[j + 1][1], f) - 0.8 + (r() - 0.5) * 1.2; g.fillStyle = 'rgba(30,30,6,.4)'; g.beginPath(); g.ellipse(x + 0.2, y + 0.25, 0.55, 0.4, 0.5, 0, TAU); g.fill(); g.fillStyle = ['#c3de86', '#aacb68', '#d3e8a0'][k % 3]; g.beginPath(); g.ellipse(x, y, 0.5, 0.36, r() * 3, 0, TAU); g.fill(); }
}
