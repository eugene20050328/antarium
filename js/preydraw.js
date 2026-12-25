// 蟋蟀、蟑螂、蚱蜢、蜘蛛的畫法。單位 mm，頭朝右（+x），全部用程式畫，沒有圖檔。
// ・rot 是整隻的方向，用來讓光永遠從畫面左上來。
// ・蟋蟀、蟑螂、蜘蛛分成兩層：身體先畫成小圖（方向變了才重畫）；腳和觸角每一格直接畫，腳掌踩在地上不動，身體往前、離太遠了才抬起來跨一步（見 Gait）。
// ・蚱蜢整隻畫成小圖，方向、腳步或大小變了才重畫。m：{ w 走到第幾步（0～1）、go 走動的幅度、air 跳在空中的程度（後腿伸直） }
import { WORLD, preyOf } from './config.js';
import { liftAt } from './yard.js';
const { sin, cos, PI, hypot, atan2 } = Math; const TAU = PI * 2;
const ell = (g, x, y, rx, ry, r = 0) => { g.beginPath(); g.ellipse(x, y, rx, ry, r, 0, TAU); };
// 光永遠從畫面左上來：rot 是整隻的方向，用來把亮點轉回畫面左上
const lightAt = (rot) => { const a = -2.3 - rot; return [cos(a), sin(a)]; };
function ball(g, x, y, rx, ry, c, rot, spec = 0.55) {
  const [lx, ly] = lightAt(rot); const r = Math.max(rx, ry); g.save(); ell(g, x, y, rx, ry); g.clip(); const q = Math.min(rx, ry);
  const z = g.createRadialGradient(x + lx * q * 0.5, y + ly * q * 0.5, q * 0.08, x, y, r * 1.12); z.addColorStop(0, c[0]); z.addColorStop(0.45, c[1]); z.addColorStop(1, c[2]); g.fillStyle = z; g.fillRect(x - rx, y - ry, 2 * rx, 2 * ry);
  const s = g.createRadialGradient(x + lx * q * 0.52, y + ly * q * 0.52, 0, x + lx * q * 0.52, y + ly * q * 0.52, q * 0.62); s.addColorStop(0, `rgba(255,250,232,${spec})`); s.addColorStop(1, 'rgba(255,250,232,0)'); g.fillStyle = s; g.fillRect(x - rx, y - ry, 2 * rx, 2 * ry); g.restore();
}
// 腳：一節一節，越往末端越細；上緣一條亮線
function limb(g, pts, w, col, hi, rot) {
  const [lx, ly] = lightAt(rot); g.lineCap = 'round'; g.lineJoin = 'round';
  for (let i = 0; i < pts.length - 1; i++) { g.strokeStyle = col; g.lineWidth = w[i]; g.beginPath(); g.moveTo(...pts[i]); g.lineTo(...pts[i + 1]); g.stroke(); g.strokeStyle = hi; g.lineWidth = w[i] * 0.3; const o = w[i] * 0.22; g.beginPath(); g.moveTo(pts[i][0] + lx * o, pts[i][1] + ly * o); g.lineTo(pts[i + 1][0] + lx * o, pts[i + 1][1] + ly * o); g.stroke(); }
}
// 影子：同一個形狀往右下移，畫深色
function shade(g, rot, d, fn) { const a = PI / 4 - rot; g.save(); g.translate(cos(a) * d, sin(a) * d); g.globalAlpha = 0.3; g.fillStyle = g.strokeStyle = '#1a1004'; g.lineCap = 'round'; g.lineJoin = 'round'; fn(); g.restore(); }
const poly = (g, p) => { g.beginPath(); p.forEach((q, i) => (i ? g.lineTo(...q) : g.moveTo(...q))); g.stroke(); };
const feeler = (g, x, y, side, len, bend, w, c) => { g.strokeStyle = c; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + len * 0.35, y + side * len * 0.1, x + len * 0.7, y + side * len * bend * 0.6, x + len * 0.86, y + side * len * bend); g.stroke(); };
const mirror = (p, s) => p.map(([x, y]) => [x, y * s]);
// 一隻腳照步伐前後擺：k 是第幾隻，相鄰的錯開半步
const swing = (p, s, k, m, amp = 0.22) => { const q = mirror(p, s); if (!m || !m.go) return q; const t = sin((m.w + (k % 2 ? 0.5 : 0) + (s > 0 ? 0 : 0.5)) * TAU) * amp * m.go; const [ax, ay] = q[0]; const c = cos(t); const d = sin(t); return q.map(([x, y]) => [ax + (x - ax) * c - (y - ay) * d, ay + (x - ax) * d + (y - ay) * c]); };
// 大腿：紡錘形
function thigh(g, a, b, w, c, rot, bars) {
  const L = hypot(b[0] - a[0], b[1] - a[1]); const t = atan2(b[1] - a[1], b[0] - a[0]); g.save(); g.translate(...a); g.rotate(t); const path = () => { g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(L * 0.12, -w * 1.1, L * 0.5, -w * 0.95, L, -w * 0.18); g.lineTo(L, w * 0.18); g.bezierCurveTo(L * 0.5, w * 0.95, L * 0.12, w * 1.1, 0, 0); };
  const [lx, ly] = lightAt(rot + t); const z = g.createLinearGradient(L / 2 + lx * w, ly * w, L / 2 - lx * w, -ly * w); z.addColorStop(0, c[0]); z.addColorStop(0.5, c[1]); z.addColorStop(1, c[2]); g.fillStyle = z; path(); g.fill(); g.save(); path(); g.clip(); g.strokeStyle = bars; g.lineWidth = w * 0.13; for (let x = L * 0.12; x < L * 0.92; x += L * 0.085) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x - w * 0.5, -w); g.moveTo(x, 0); g.lineTo(x - w * 0.5, w); g.stroke(); } g.strokeStyle = 'rgba(255,250,225,.28)'; g.beginPath(); g.moveTo(L * 0.06, 0); g.lineTo(L, 0); g.stroke(); g.restore(); g.restore();
}
function spines(g, a, b, n, len, c) { const t = atan2(b[1] - a[1], b[0] - a[0]); g.strokeStyle = c; g.lineWidth = 0.13; g.beginPath(); for (let i = 1; i <= n; i++) { const k = i / (n + 1); const x = a[0] + (b[0] - a[0]) * k; const y = a[1] + (b[1] - a[1]) * k; for (const s of [-0.75, 0.75]) { g.moveTo(x, y); g.lineTo(x + cos(t + s) * len, y + sin(t + s) * len); } } g.stroke(); }

// 每一隻腳的四個點：[髖, 膝, 踝, 趾]，右邊那一側；左邊對稱
const LEGS = {
  cricket: [[[3.6, 1.6], [5.2, 4.1], [7.3, 5.3], [8.3, 5.2]], [[1.6, 1.8], [1.4, 4.9], [2.9, 7], [3.9, 7.5]], [[-0.6, 1.7], [-6.6, 5.6], [-9.6, 6.7], [-11.6, 7.4]]],
  roach: [[[3.2, 1.9], [4.7, 4], [6.9, 4.7], [8, 4.4]], [[0.8, 2.6], [0.6, 5.3], [-1.2, 7.4], [-2, 8]], [[-1.4, 2.5], [-3.4, 5.1], [-6.8, 6.6], [-8.2, 6.8]]],
  spider: [[[3.2, 1.2], [5.6, 4.4], [9.6, 6.6], [12.4, 7]], [[2.4, 1.7], [3.2, 6.1], [5.4, 9.8], [6.8, 11.6]], [[1.2, 1.8], [-0.4, 5.6], [-1.4, 9.2], [-2.3, 11]], [[0.3, 1.5], [-4.2, 5.2], [-8.8, 7.8], [-11.8, 8.8]]],
};
// 站著不動的樣子（選單、手札用）。leg(k, s)：第 k 對、哪一側的四個點；feel(s)：觸角擺到哪裡
const still = (kind) => ({ leg: (k, s) => mirror(LEGS[kind][k], s), feel: () => 0 });
const SIDE = [1, -1];
function cricketLegs(g, rot, p) {
  shade(g, rot, 1.1, () => { ell(g, -2.4, 0, 5.6, 2.7); g.fill(); ell(g, 3.6, 0, 3.4, 2.5); g.fill(); for (const s of SIDE) { g.lineWidth = 0.6; poly(g, p.leg(0, s)); poly(g, p.leg(1, s)); const [a, b, c, d] = p.leg(2, s); g.lineWidth = 1.7; poly(g, [a, b]); g.lineWidth = 0.55; poly(g, [b, c, d]); } });
  for (const s of SIDE) { feeler(g, 6.7, s * 0.7, s, 13, 0.46 + p.feel(s), 0.17, '#3b2412'); g.strokeStyle = '#5b3a1c'; g.lineWidth = 0.3; g.lineCap = 'round'; g.beginPath(); g.moveTo(-7.4, s * 0.8); g.quadraticCurveTo(-10, s * 1.2, -12, s * 2.5); g.stroke(); for (const k of [0, 1]) limb(g, p.leg(k, s), [0.72, 0.46, 0.26], '#4e2f16', 'rgba(222,170,110,.7)', rot); const [a, b, c, d] = p.leg(2, s); limb(g, [b, c, d], [0.62, 0.34], '#4e2f16', 'rgba(222,170,110,.7)', rot); spines(g, b, c, 5, 0.75, '#3b2412'); thigh(g, a, b, 1.32, ['#c08a52', '#8a5a2e', '#4a2c14'], rot, 'rgba(58,32,12,.55)'); }
}
function cricketBody(g, rot) {
  ball(g, -2.7, 0, 5.3, 2.55, ['#a87444', '#6f4522', '#341d0c'], rot, 0.25);
  // 腹節
  g.save(); ell(g, -2.7, 0, 5.3, 2.55); g.clip(); g.strokeStyle = 'rgba(30,15,4,.5)'; g.lineWidth = 0.2; for (let i = 0; i < 4; i++) { g.beginPath(); g.ellipse(-4.4 - i * 1, 0, 0.6, 2.6, 0, PI * 0.5, PI * 1.5); g.stroke(); } g.restore();
  // 前翅：兩片，有翅脈
  for (const s of [1, -1]) { g.beginPath(); g.moveTo(2, 0); g.bezierCurveTo(1.6, s * 2.6, -1.6, s * 2.9, -4.9, s * 1.8); g.quadraticCurveTo(-6, s * 0.9, -5.4, 0); g.closePath(); const z = g.createLinearGradient(0, -2.6, 0, 2.6); z.addColorStop(0, '#c99a60'); z.addColorStop(0.45, '#93622f'); z.addColorStop(1, '#5a3617'); g.fillStyle = z; g.fill(); g.save(); g.clip(); g.strokeStyle = 'rgba(56,30,10,.6)'; g.lineWidth = 0.16; for (let i = 0; i < 7; i++) { g.beginPath(); g.moveTo(2 - i * 0.2, s * 0.15 * i); g.quadraticCurveTo(-1.6, s * (0.35 + i * 0.42), -6, s * (0.2 + i * 0.36)); g.stroke(); } for (let i = 0; i < 6; i++) { g.beginPath(); g.moveTo(0.8 - i * 1.05, 0); g.lineTo(0.2 - i * 1.05, s * 2.8); g.stroke(); } g.restore(); }
  g.strokeStyle = 'rgba(40,20,6,.7)'; g.lineWidth = 0.2; g.beginPath(); g.moveTo(2, 0); g.lineTo(-5.4, 0); g.stroke();
  // 前胸背板與頭
  g.save(); g.beginPath(); g.roundRect(1.5, -2.45, 3.4, 4.9, 1.1); g.clip(); let z = g.createLinearGradient(0, -2.5, 0, 2.5); z.addColorStop(0, '#9a6a3a'); z.addColorStop(0.3, '#b98452'); z.addColorStop(0.6, '#6d4422'); z.addColorStop(1, '#34200e'); g.fillStyle = z; g.fillRect(1, -3, 5, 6); g.fillStyle = 'rgba(40,20,6,.5)'; for (const s of [1, -1]) { ell(g, 3.1, s * 1.05, 0.95, 0.5, s * 0.4); g.fill(); } g.strokeStyle = 'rgba(226,178,120,.55)'; g.lineWidth = 0.16; g.beginPath(); g.moveTo(1.6, 0); g.lineTo(4.9, 0); g.stroke(); g.restore();
  ball(g, 5.5, 0, 1.85, 2.2, ['#c08a56', '#6b4220', '#2a170a'], rot, 0.6); for (const s of [1, -1]) { ball(g, 6.1, s * 1.45, 0.62, 0.72, ['#6a6258', '#1d1712', '#050403'], rot, 0.9); g.strokeStyle = '#6b4220'; g.lineWidth = 0.3; g.beginPath(); g.moveTo(7.1, s * 0.4); g.lineTo(8, s * 0.75); g.lineTo(8.5, s * 0.45); g.stroke(); }
}
function roachLegs(g, rot, p) {
  shade(g, rot, 0.8, () => { ell(g, -0.9, 0, 6, 3.4); g.fill(); ell(g, 3.6, 0, 2, 2.8); g.fill(); g.lineWidth = 0.6; for (const s of SIDE) for (const k of [0, 1, 2]) poly(g, p.leg(k, s)); });
  for (const s of SIDE) { feeler(g, 5.6, s * 0.7, s, 12, 0.6 + p.feel(s), 0.17, '#5d2e14'); g.strokeStyle = '#7d4320'; g.lineWidth = 0.36; g.lineCap = 'round'; g.beginPath(); g.moveTo(-6.3, s * 1); g.lineTo(-7.9, s * 1.9); g.stroke(); for (const k of [0, 1, 2]) { const q = p.leg(k, s); limb(g, q, [0.8, 0.46, 0.24], '#7a3f1c', 'rgba(240,184,120,.65)', rot); spines(g, q[1], q[2], 5, 0.7, '#5d2e14'); } }
}
function roachBody(g, rot) {
  ball(g, 5, 0, 1.1, 1.3, ['#a45f34', '#5f2f16', '#28120a'], rot, 0.4);
  // 腹部：一節一節，深淺交替
  g.save(); g.beginPath(); g.moveTo(2.6, -2.9); g.bezierCurveTo(-1, -3.7, -5.4, -3.1, -6.8, 0); g.bezierCurveTo(-5.4, 3.1, -1, 3.7, 2.6, 2.9); g.closePath(); g.clip(); let z = g.createLinearGradient(0, -3.4, 0, 3.4); z.addColorStop(0, '#c67b43'); z.addColorStop(0.35, '#a3572a'); z.addColorStop(1, '#4a2210'); g.fillStyle = z; g.fillRect(-8, -4, 12, 8);
  for (let i = 0; i < 8; i++) { const x = 2.2 - i * 1.12; g.fillStyle = i % 2 ? 'rgba(60,24,8,.34)' : 'rgba(255,206,150,.12)'; g.beginPath(); g.ellipse(x, 0, 1.1, 3.9, 0, PI * 0.5, PI * 1.5); g.lineTo(x + 0.95, -3.9); g.ellipse(x + 0.95, 0, 1.1, 3.9, 0, PI * 1.5, PI * 0.5, true); g.closePath(); g.fill(); g.strokeStyle = 'rgba(46,18,6,.55)'; g.lineWidth = 0.15; g.beginPath(); g.ellipse(x, 0, 1.1, 3.9, 0, PI * 0.5, PI * 1.5); g.stroke(); }
  g.fillStyle = 'rgba(255,240,214,.22)'; const [lx, ly] = lightAt(rot); ell(g, -1 + lx * 1.2, ly * 1.7, 3.4, 0.62); g.fill(); g.restore();
  // 前胸：像盾牌，邊緣淺色
  g.save(); g.beginPath(); g.moveTo(5.4, 0); g.bezierCurveTo(5.3, 2.3, 3.4, 3.2, 1.7, 2.9); g.quadraticCurveTo(1.2, 0, 1.7, -2.9); g.bezierCurveTo(3.4, -3.2, 5.3, -2.3, 5.4, 0); g.closePath(); g.save(); g.clip(); z = g.createRadialGradient(3.4 + lx * 1, ly * 1.1, 0.2, 3.4, 0, 3.4); z.addColorStop(0, '#d88b52'); z.addColorStop(0.5, '#9c4f25'); z.addColorStop(1, '#5a2a12'); g.fillStyle = z; g.fillRect(0, -4, 7, 8); g.fillStyle = 'rgba(70,28,10,.45)'; for (const s of [1, -1]) { ell(g, 3.4, s * 0.95, 0.9, 0.5, s * 0.5); g.fill(); } g.fillStyle = 'rgba(255,244,220,.34)'; ell(g, 3.5 + lx * 1, ly * 1.5, 0.9, 0.36); g.fill(); g.restore(); g.strokeStyle = 'rgba(236,190,130,.75)'; g.lineWidth = 0.26; g.stroke(); g.restore();
}
function hopper(g, rot, m) {
  const legs = [[[5.6, 1.4], [6.8, 3.7], [8.9, 4.7], [9.9, 4.5]], [[3.2, 1.6], [2.8, 4.3], [4.4, 6.2], [5.4, 6.5]]]; const ex = m ? m.air : 0; const hip = [1.2, 1.7]; const knee = [-9.4, 5.3 - ex * 2.4]; const heel = [-2.2 - ex * 15.5, 6.6 - ex * 3.4]; const toe = [-0.4 - ex * 19.6, 7.2 - ex * 3.6];
  shade(g, rot, 1.2, () => { ell(g, -3, 0, 8.6, 2.2); g.fill(); ell(g, 6, 0, 3.6, 2); g.fill(); for (const s of [1, -1]) { g.lineWidth = 0.5; legs.forEach((p, k) => poly(g, swing(p, s, k, m))); g.lineWidth = 1.8; poly(g, mirror([hip, knee], s)); g.lineWidth = 0.5; poly(g, mirror([knee, heel, toe], s)); } });
  for (const s of [1, -1]) { feeler(g, 9.4, s * 0.55, s, 5.6, 0.42, 0.3, '#7c8a3a'); legs.forEach((p, k) => limb(g, swing(p, s, k, m), [0.66, 0.42, 0.26], '#5f8230', 'rgba(222,240,160,.75)', rot)); limb(g, mirror([knee, heel, toe], s), [0.58, 0.34], '#a9803e', 'rgba(255,226,160,.7)', rot); spines(g, ...mirror([knee, heel], s), 7, 0.72, '#6a4a1c'); }
  ball(g, -3.4, 0, 7.4, 1.95, ['#c9d583', '#8aa548', '#4b6224'], rot, 0.2);
  // 翅：長長地蓋到腹部末端，中間一條褐色
  for (const s of [1, -1]) { g.beginPath(); g.moveTo(3.4, 0); g.bezierCurveTo(2.8, s * 2.2, -4, s * 2.5, -11, s * 1.1); g.quadraticCurveTo(-12.4, s * 0.5, -12, 0); g.closePath(); const z = g.createLinearGradient(0, -2.3, 0, 2.3); z.addColorStop(0, '#c4d877'); z.addColorStop(0.42, '#86ab42'); z.addColorStop(1, '#4b6d22'); g.fillStyle = z; g.fill(); g.save(); g.clip(); g.fillStyle = 'rgba(120,84,40,.72)'; g.beginPath(); g.moveTo(3.4, 0); g.lineTo(2.6, s * 0.85); g.lineTo(-12, s * 0.5); g.lineTo(-12, 0); g.fill(); g.strokeStyle = 'rgba(48,72,18,.45)'; g.lineWidth = 0.13; for (let i = 0; i < 8; i++) { g.beginPath(); g.moveTo(3 - i * 0.3, s * (0.5 + i * 0.2)); g.lineTo(-12, s * (0.35 + i * 0.13)); g.stroke(); } for (let i = 0; i < 14; i++) { g.beginPath(); g.moveTo(1.6 - i, s * 0.6); g.lineTo(1 - i, s * 2.4); g.stroke(); } g.restore(); }
  for (const s of [1, -1]) thigh(g, ...mirror([hip, knee], s), 1.55, ['#d3e58a', '#8fb548', '#4f7326'], rot, 'rgba(62,92,24,.6)'), ball(g, knee[0], knee[1] * s, 0.72, 0.62, ['#e0b06a', '#a9743a', '#5d3b16'], rot, 0.4);
  // 前胸：馬鞍形，中間有脊
  g.save(); g.beginPath(); g.moveTo(7.1, -1.75); g.quadraticCurveTo(4.6, -2.3, 2, -2.15); g.quadraticCurveTo(1.1, 0, 2, 2.15); g.quadraticCurveTo(4.6, 2.3, 7.1, 1.75); g.quadraticCurveTo(7.6, 0, 7.1, -1.75); g.clip(); let z = g.createLinearGradient(0, -2.3, 0, 2.3); z.addColorStop(0, '#a9c65a'); z.addColorStop(0.3, '#cfe488'); z.addColorStop(0.62, '#7d9f3c'); z.addColorStop(1, '#45621f'); g.fillStyle = z; g.fillRect(0, -3, 8, 6); g.strokeStyle = 'rgba(236,214,150,.8)'; g.lineWidth = 0.24; for (const s of [1, -1]) { g.beginPath(); g.moveTo(7.2, s * 0.8); g.quadraticCurveTo(4.6, s * 0.55, 1.6, s * 1.15); g.stroke(); } g.strokeStyle = 'rgba(58,82,22,.55)'; g.lineWidth = 0.18; g.beginPath(); g.moveTo(7.2, 0); g.lineTo(1.4, 0); g.moveTo(4.4, -2.3); g.quadraticCurveTo(4, 0, 4.4, 2.3); g.stroke(); g.restore();
  // 頭：往前尖
  g.save(); g.beginPath(); g.moveTo(6.9, -1.7); g.quadraticCurveTo(9.2, -1.7, 10.4, -0.45); g.quadraticCurveTo(10.7, 0, 10.4, 0.45); g.quadraticCurveTo(9.2, 1.7, 6.9, 1.7); g.quadraticCurveTo(7.4, 0, 6.9, -1.7); g.clip(); z = g.createRadialGradient(8 + lightAt(rot)[0] * 0.8, lightAt(rot)[1] * 0.8, 0.1, 8.2, 0, 2.6); z.addColorStop(0, '#dcec9a'); z.addColorStop(0.5, '#92b548'); z.addColorStop(1, '#4b6a22'); g.fillStyle = z; g.fillRect(6, -3, 6, 6); g.restore(); for (const s of [1, -1]) ball(g, 8.8, s * 1.18, 0.85, 0.52, ['#c99a5e', '#6a4320', '#24140a'], rot, 0.9);
}
function spiderLegs(g, rot, p, fine = true) {
  shade(g, rot, 1.5, () => { ell(g, -3.8, 0, 3.9, 3); g.fill(); ell(g, 2, 0, 2.9, 2.3); g.fill(); g.lineWidth = 0.75; for (const s of SIDE) for (const k of [0, 1, 2, 3]) poly(g, p.leg(k, s)); });
  for (const s of SIDE) for (const n of [0, 1, 2, 3]) {
    const q = p.leg(n, s); limb(g, q, [1.02, 0.72, 0.4], '#6a4d30', 'rgba(232,206,164,.75)', rot);
    // 深淺相間的環紋與細毛
    g.strokeStyle = 'rgba(40,26,12,.72)'; g.lineCap = 'butt'; for (let i = 0; i < 3; i++) { const a = q[i]; const b = q[i + 1]; const t = atan2(b[1] - a[1], b[0] - a[0]); g.lineWidth = [1.02, 0.72, 0.4][i]; g.beginPath(); for (const k of [0.3, 0.72]) { const x = a[0] + (b[0] - a[0]) * k; const y = a[1] + (b[1] - a[1]) * k; g.moveTo(x, y); g.lineTo(x + cos(t) * 0.7, y + sin(t) * 0.7); } g.stroke(); }
    if (!fine) continue; g.lineWidth = 0.07; g.strokeStyle = 'rgba(90,66,40,.85)'; g.beginPath(); for (let i = 0; i < 3; i++) { const a = q[i]; const b = q[i + 1]; const t = atan2(b[1] - a[1], b[0] - a[0]); for (let k = 0.08; k < 1; k += 0.1) { const x = a[0] + (b[0] - a[0]) * k; const y = a[1] + (b[1] - a[1]) * k; for (const d of [1.1, -1.1]) { g.moveTo(x, y); g.lineTo(x + cos(t + d) * 0.85, y + sin(t + d) * 0.85); } } } g.stroke();
  }
}
function spiderBody(g, rot) {
  for (const s of [1, -1]) limb(g, [[4.4, s * 0.7], [5.9, s * 1.7], [7.3, s * 1.3]], [0.6, 0.5], '#5b4128', 'rgba(232,206,164,.7)', rot);
  ball(g, 5, 0.55, 0.85, 0.6, ['#7c5c3a', '#3a2613', '#120a04'], rot, 0.4); ball(g, 5, -0.55, 0.85, 0.6, ['#7c5c3a', '#3a2613', '#120a04'], rot, 0.4);
  ball(g, -4, 0, 3.9, 3, ['#b0946c', '#765838', '#34230f'], rot, 0.22);
  // 腹部花紋：中間一條淺色，兩旁人字紋
  g.save(); ell(g, -4, 0, 3.85, 2.95); g.clip(); g.fillStyle = 'rgba(226,204,160,.55)'; g.beginPath(); g.moveTo(-0.4, 0); g.quadraticCurveTo(-1.8, 1, -4.2, 0.35); g.lineTo(-7.8, 0); g.lineTo(-4.2, -0.35); g.quadraticCurveTo(-1.8, -1, -0.4, 0); g.fill(); g.strokeStyle = 'rgba(36,22,8,.6)'; g.lineWidth = 0.42; for (let i = 0; i < 5; i++) for (const s of [1, -1]) { g.beginPath(); g.moveTo(-2.2 - i * 1.1, s * 0.5); g.quadraticCurveTo(-2.6 - i * 1.1, s * 1.6, -3.5 - i * 1.1, s * 2.6); g.stroke(); } g.lineWidth = 0.07; g.strokeStyle = 'rgba(238,220,184,.5)'; for (let i = 0; i < 90; i++) { const a = i * 2.4; const r = Math.sqrt(i / 90); const x = -4 + cos(a) * r * 3.8; const y = sin(a) * r * 2.9; g.beginPath(); g.moveTo(x, y); g.lineTo(x - 0.62, y + sin(a) * 0.2); g.stroke(); } g.restore();
  // 頭胸部：梨形，中線淺色
  g.save(); g.beginPath(); g.moveTo(4.9, 0); g.bezierCurveTo(4.9, 1.5, 3.4, 1.6, 2.2, 2.2); g.bezierCurveTo(0.2, 2.9, -0.8, 1.6, -0.7, 0); g.bezierCurveTo(-0.8, -1.6, 0.2, -2.9, 2.2, -2.2); g.bezierCurveTo(3.4, -1.6, 4.9, -1.5, 4.9, 0); g.clip(); const [lx, ly] = lightAt(rot); const z = g.createRadialGradient(1.8 + lx * 1.1, ly * 1.1, 0.1, 1.8, 0, 3.4); z.addColorStop(0, '#a5855a'); z.addColorStop(0.5, '#6a4d2e'); z.addColorStop(1, '#2c1c0c'); g.fillStyle = z; g.fillRect(-2, -4, 8, 8); g.fillStyle = 'rgba(232,212,170,.62)'; g.beginPath(); g.moveTo(-0.7, 0.35); g.quadraticCurveTo(2, 0.95, 4.4, 0.3); g.lineTo(4.4, -0.3); g.quadraticCurveTo(2, -0.95, -0.7, -0.35); g.fill(); g.strokeStyle = 'rgba(30,18,6,.45)'; g.lineWidth = 0.16; for (const s of [1, -1]) for (const t of [0.7, 1.3, 1.9, 2.5]) { g.beginPath(); g.moveTo(1, 0); g.lineTo(1 + cos(t) * 2.7, s * sin(t) * 2.5); g.stroke(); } g.restore();
  for (const [x, y, r] of [[4.15, 0.62, 0.46], [4.15, -0.62, 0.46], [3.3, 1, 0.32], [3.3, -1, 0.32]]) ball(g, x, y, r, r, ['#8a8f96', '#15120f', '#000'], rot, 1);
}

const TWO = { cricket: [cricketLegs, cricketBody], roach: [roachLegs, roachBody], spider: [spiderLegs, spiderBody] };
const ART = { hopper }; for (const [k, [legs, body]] of Object.entries(TWO)) ART[k] = (g, rot) => { legs(g, rot, still(k)); body(g, rot); };
const SIZE = { cricket: 20, roach: 18, hopper: 21, spider: 15.5 };      // 從身體中心量，最遠畫到幾 mm
// 直接畫一隻（獵物選單、手札用）
export function insectArt(g, kind, rot = 0, m = null) { ART[kind](g, rot, m); }

// ---------- 走路 ----------
// 腳掌踩在地上的位置用畫面座標記著。身體移動或轉身時腳掌不動，離原本該站的地方超過 far 才抬起來，往前跨到下一個位置。
// 相鄰的腳輪流抬：蟋蟀和蟑螂是三隻一組，蜘蛛是四隻一組。只影響畫面，不存檔
const STEP = { cricket: { far: 1.7, lead: 1.5, sec: 0.15 }, roach: { far: 2, lead: 1.9, sec: 0.13 }, spider: { far: 2.2, lead: 2, sec: 0.15 } };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
// 髖和趾固定，算出膝蓋和腳踝該彎到哪裡。rest 是站著時的四個點
function bend(rest, side, toe) {
  const [A, K, N, E] = side > 0 ? rest : mirror(rest, side); const a0 = atan2(E[1] - A[1], E[0] - A[0]); const a1 = atan2(toe[1] - A[1], toe[0] - A[0]); const c = cos(a1 - a0); const d = sin(a1 - a0);
  const tar = [(E[0] - N[0]) * c - (E[1] - N[1]) * d, (E[0] - N[0]) * d + (E[1] - N[1]) * c]; let n = [toe[0] - tar[0], toe[1] - tar[1]];
  const l1 = hypot(K[0] - A[0], K[1] - A[1]); const l2 = hypot(N[0] - K[0], N[1] - K[1]); let D = hypot(n[0] - A[0], n[1] - A[1]); const most = (l1 + l2) * 0.995; if (D > most) { const k = most / D; n = [A[0] + (n[0] - A[0]) * k, A[1] + (n[1] - A[1]) * k]; D = most; } D = Math.max(D, Math.abs(l1 - l2) + 0.05);
  const t = atan2(n[1] - A[1], n[0] - A[0]); const q = Math.acos(clamp((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D), -1, 1)); const w = (K[0] - A[0]) * (N[1] - A[1]) - (K[1] - A[1]) * (N[0] - A[0]) > 0 ? -1 : 1;      // 膝蓋原本彎向哪一邊
  return [A, [A[0] + cos(t + q * w) * l1, A[1] + sin(t + q * w) * l1], n, [n[0] + tar[0], n[1] + tar[1]]];
}
// 牆邊：腳碰到盒壁就縮回來，不會伸到外面（製作人 12/26 截圖回報）
const O = WORLD.outworld; const IN = 0.8; const wallX = (v) => clamp(v, O.x0 + IN, O.x1 - IN); const wallY = (v) => clamp(v, O.y0 + IN, O.y1 - IN);
class Gait {
  constructor(kind) { this.kind = kind; this.feet = null; }
  // x, y, t：身體中心和方向；time：狩獵的秒數（暫停時不動）
  update(H, x, y, t) {
    const L = LEGS[this.kind]; const S = STEP[this.kind]; const c = cos(t); const d = sin(t); const time = H.t || 0; const world = ([u, v]) => [x + u * c - v * d, y + u * d + v * c]; const homeOf = (f) => world([L[f.k][3][0], L[f.k][3][1] * f.s]);
    if (!this.feet || this.id !== H.id || time < this.time || time - this.time > 1.5) {      // 剛放進去，或剛切回這個畫面：直接站好
      this.id = H.id; this.feet = []; L.forEach((_, k) => { for (const s of SIDE) { const f = { k, s, g: (k + (s > 0 ? 0 : 1)) % 2, u: 1 }; f.p = homeOf(f); this.feet.push(f); } }); this.at = [x, y, t]; this.v = [0, 0]; this.time = time; return;
    }
    const h = time - this.time; if (h <= 0) return; this.time = time; const k = 1 - Math.exp(-h / 0.09); const vx = (x - this.at[0]) / h; const vy = (y - this.at[1]) / h; let w = t - this.at[2]; w = atan2(sin(w), cos(w)) / h; this.v[0] += (vx - this.v[0]) * k; this.v[1] += (vy - this.v[1]) * k; this.at = [x, y, t];
    const sp = hypot(...this.v); this.w = (this.w || 0) + (w - (this.w || 0)) * k; const quick = clamp(S.far * 1.2 / Math.max(sp + Math.abs(this.w) * 10, 1), 0.05, S.sec); let down = this.feet.filter((f) => f.u >= 1).length;      // 走得快、轉得快，跨步也快
    const fly = H.air && H.air.z; const live = H.state === 'alive'; if (fly) { for (const f of this.feet) { f.p = homeOf(f); f.u = 1; } return; }
    const goal = (f) => { const m = homeOf(f); const j = sp > 0.6 ? S.lead / sp : 0; const rx = -(m[1] - y) * w; const ry = (m[0] - x) * w; const z = clamp(quick * 0.9, 0, 0.12); return [wallX(m[0] + this.v[0] * j * Math.min(1, sp / 4) + rx * z), wallY(m[1] + this.v[1] * j * Math.min(1, sp / 4) + ry * z)]; };
    const up = [0, 1].map((q) => this.feet.some((f) => f.g === q && f.u < 1));
    for (const f of this.feet) {
      if (f.u < 1) { f.u = Math.min(1, f.u + h / quick); const e = f.u * f.u * (3 - 2 * f.u); const to = goal(f); f.p = [f.a[0] + (to[0] - f.a[0]) * e, f.a[1] + (to[1] - f.a[1]) * e]; continue; }
      if (!live) continue; const m = homeOf(f); const off = hypot(f.p[0] - m[0], f.p[1] - m[1]); if (off > S.far * 2.6) { f.p = [m[0] + (f.p[0] - m[0]) * S.far * 2.2 / off, m[1] + (f.p[1] - m[1]) * S.far * 2.2 / off]; }      // 被拉太遠：拖著走
      if (off > S.far && (!up[1 - f.g] || (off > S.far * 2 && down > this.feet.length / 2))) { f.a = f.p; f.u = 0; up[f.g] = true; down--; }
    }
  }
  pose(H, x, y, t) {
    const L = LEGS[this.kind]; const c = cos(t); const d = sin(t); const T = H.t || 0; const live = H.state === 'alive'; const air = H.air && H.air.z ? min1(H.air.t / H.air.T) : 0; const ex = air ? sin(air * PI) : 0; const raise = this.kind === 'spider' && live && H.touched ? 1 : 0; const hit = H.lunge > 0 ? min1(H.lunge / 0.35) : 0; const out = {};
    for (const f of this.feet) {
      const rest = L[f.k]; let u = (f.p[0] - x) * c + (f.p[1] - y) * d; let v = -(f.p[0] - x) * d + (f.p[1] - y) * c; const lift = f.u < 1 ? sin(f.u * PI) : 0; const [hx, hy] = [rest[0][0], rest[0][1] * f.s];
      if (lift) { u += (hx - u) * 0.09 * lift; v += (hy - v) * 0.09 * lift; }      // 抬起來的時候收短一點
      if (live && H.burst > 0) { const z = sin(T * 34 + f.k * 2.1 + f.s) * 1.1; u += z; v += z * 0.5 * f.s; }      // 掙扎：亂踢
      if (raise && f.k === 0) { const a = -f.s * (0.42 - hit * 0.3) + sin(T * 9 + f.s) * 0.05; const e = 1 + hit * 0.12; const p = [rest[3][0], rest[3][1] * f.s]; const X = p[0] - hx; const Y = p[1] - hy; u = hx + (X * cos(a) - Y * sin(a)) * e; v = hy + (X * sin(a) + Y * cos(a)) * e; }      // 蜘蛛生氣：兩隻前腳舉起來
      if (ex && this.kind === 'cricket') { if (f.k === 2) { u = -11.6 - ex * 5.5; v = (7.4 - ex * 3.4) * f.s; } else { u -= ex * 1.6; v *= 1 - ex * 0.18; } }
      const wall = (p) => { if (ex) return p; const X = x + p[0] * c - p[1] * d; const Y = y + p[0] * d + p[1] * c; const X2 = wallX(X); const Y2 = wallY(Y); return X2 === X && Y2 === Y ? p : [(X2 - x) * c + (Y2 - y) * d, -(X2 - x) * d + (Y2 - y) * c]; }; [u, v] = wall([u, v]);
      out[f.k + '|' + f.s] = ex && this.kind === 'cricket' && f.k === 2 ? mirror([rest[0], [-6.6 - ex * 1.6, 5.6 - ex * 2.6], [-9.6 - ex * 5, 6.7 - ex * 3], [-11.6 - ex * 5.5, 7.4 - ex * 3.4]], f.s) : bend(rest, f.s, [u, v]).map((p, i) => (i ? wall(p) : p));
    }
    this.legs = ex ? [] : Object.values(out).flatMap((q) => q.slice(1).map(([a, b]) => [x + a * c - b * d, y + a * d + b * c]));
    return { leg: (k, s) => out[k + '|' + s], feel: (s) => (live ? sin(T * 2.3 + s * 1.3) * 0.13 + sin(T * 5.1 + s) * 0.05 : 0) };
  }
}

// 小圖：同一隻、同一個方向（每 10 度一張）、同一步、同一種大小只畫一次。最多留 8 張
const kept = new Map(); const RES = [5, 8, 12, 17];
function sprite(kind, rot, step, go, air, px) {
  const key = `${kind}|${rot}|${step}|${go}|${air}|${px}`; const old = kept.get(key); if (old) { kept.delete(key); kept.set(key, old); return old; }
  let c; if (kept.size >= 8) { const k = kept.keys().next().value; c = kept.get(k); kept.delete(k); } else c = typeof OffscreenCanvas === 'undefined' ? document.createElement('canvas') : new OffscreenCanvas(4, 4);
  const S = SIZE[kind]; const n = Math.ceil(2 * S * px); if (c.width !== n) { c.width = n; c.height = n; } const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, n, n); const t = rot * PI / 18; g.setTransform(px, 0, 0, px, n / 2, n / 2); g.rotate(t); if (TWO[kind]) TWO[kind][1](g, t); else ART[kind](g, t, { w: step / 6, go: go ? 1 : 0, air: air / 3 }); kept.set(key, c); return c;
}
const gait = { cricket: new Gait('cricket'), roach: new Gait('roach'), spider: new Gait('spider') };
// 自我測試用：現在每隻腳踩在哪裡
export const feetOf = (kind) => gait[kind].feet.map((f) => ({ x: f.p[0], y: f.p[1], up: f.u < 1 }));
export const legsOf = (kind) => gait[kind].legs || [];
// H：save.hunt 或 { kind, seg, heading, meat, state }。px：1 mm 幾個實際像素
export function drawInsect(ctx, H, px) {
  const P = preyOf(H.kind); const S = SIZE[H.kind]; const t = H.heading; const [hx, hy] = H.seg[0]; const x = hx - cos(t) * P.head; const y = hy - sin(t) * P.head; const A = H.air; const u = A && A.z ? min1(A.t / A.T) : 0; const z = A ? A.z * 4 * u * (1 - u) : 0; const two = TWO[H.kind];
  const rot = ((Math.round(t / (PI / 18)) % 36) + 36) % 36; const live = H.state === 'alive'; let go = false; if (!two) { const moved = drawInsect.last && hypot(drawInsect.last[0] - x, drawInsect.last[1] - y) > 0.004; drawInsect.last = [x, y]; if (moved) drawInsect.at = performance.now(); go = live && !A && performance.now() - (drawInsect.at || 0) < 160; }
  const res = RES.find((r) => r >= px * 0.8) || RES[RES.length - 1]; const c = two ? sprite(H.kind, rot, 0, 0, 0, res) : sprite(H.kind, rot, go ? Math.floor((H.gait || 0) * 6) % 6 : 0, go, u ? Math.min(3, Math.round(z / 3)) : 0, res);
  const lift = liftAt(x, y); ctx.save(); if (H.id && !z) { ctx.beginPath(); ctx.rect(O.x0, O.y0 - lift, O.x1 - O.x0, O.y1 - O.y0 + lift); ctx.clip(); } ctx.translate(x, y - lift);
  if (z) { ctx.fillStyle = `rgba(26,16,4,${0.26 - z * 0.006})`; ctx.save(); ctx.rotate(t); ctx.beginPath(); ctx.ellipse(-1 + z * 0.1, 0, S * 0.42, S * 0.17, 0, 0, TAU); ctx.fill(); ctx.restore(); ctx.translate(-z * 0.15, -z * 0.75); ctx.scale(1 + z * 0.014, 1 + z * 0.014); }
  if (!live) {      // 搬走的那幾段不畫
    ctx.rotate(t); ctx.beginPath(); const n = P.segs; H.meat.forEach((m, i) => { if (m <= 0) return; const a = P.head - i * P.gap; const l = i === n - 1 ? -S : a - P.gap / 2; const r = i ? a + P.gap / 2 : S; ctx.rect(l, -S, r - l, 2 * S); }); ctx.clip(); ctx.rotate(-t); ctx.globalAlpha *= 0.94;
  }
  if (two) { const G = gait[H.kind]; let pose; if (H.id) { G.update(H, x, y, t); pose = G.pose(H, x, y, t); } else pose = still(H.kind); ctx.save(); ctx.rotate(t); two[0](ctx, t, pose, px > 8); ctx.restore(); }
  ctx.rotate(t - rot * PI / 18); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(c, -S, -S, 2 * S, 2 * S); ctx.restore();
}
const min1 = (v) => Math.max(0, Math.min(1, v));
// 石頭下的縫：蟑螂鑽進去時，先畫一道黑縫，畫完蟑螂再把石頭蓋回去（stoneOver 在 yarddraw.js）
export function drawGap(ctx, x, y, r, t) {
  ctx.save(); ctx.translate(x - cos(t) * r * 0.55, y - sin(t) * r * 0.55); ctx.rotate(t); const g = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.05); g.addColorStop(0, 'rgba(8,5,2,.95)'); g.addColorStop(0.7, 'rgba(10,6,2,.85)'); g.addColorStop(1, 'rgba(14,9,3,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, r * 0.95, r * 0.9, 0, 0, TAU); ctx.fill(); ctx.restore();
}
export function drawUnder(ctx, x, y, r, t) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(t); const g = ctx.createLinearGradient(-r * 1.55, 0, -r * 0.4, 0); g.addColorStop(0, 'rgba(8,5,2,0)'); g.addColorStop(0.6, 'rgba(8,5,2,.55)'); g.addColorStop(1, 'rgba(8,5,2,.92)'); ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(-r * 0.7, 0, r * 0.85, r * 0.8, 0, 0, TAU); ctx.fill(); ctx.restore();
}
