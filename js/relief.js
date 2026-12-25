// 大石頭和枯木的畫法：先算出表面高低，再依光線一點一點上色，所以有稜角、裂縫和木紋。每一件只算一次，之後都用貼的。
// 單位 mm，座標從餵食區左上角算起；光從左上來。高的地方往上抬（LIFT），和螞蟻走在上面的高度一致。
import { YARD } from './config.js';
import { makeNoise, smooth, woodAt, woodTop } from './yard.js';
import { seededRandom } from './util.js';

const { abs, ceil, cos, floor, hypot, max, min, sin, sqrt } = Math; const TAU = Math.PI * 2; const LIFT = YARD.lift;
const SUN = (() => { const v = [-0.52, -0.5, 0.78]; const q = hypot(...v); return v.map((k) => k / q); })();
const mix = (a, b, t) => a + (b - a) * t; const kept = new Map();
const keep = (key, make) => { let q = kept.get(key); if (!q) { if (kept.size > 60) kept.delete(kept.keys().next().value); q = make(); kept.set(key, q); } return q; };

// 高低 → 圖。Z：表面高度（負的是空的）；up：這一點在畫面上往上抬多少；paint(k, light, i, j) 回傳顏色
function render(n, m, q, Z, up, paint) {
  const c = document.createElement('canvas'); c.width = n; c.height = m; const g = c.getContext('2d'); const D = g.createImageData(n, m); const P = D.data;
  for (let i = 1; i < n - 1; i++) {
    let last = -1; let lr = 0; let lg = 0; let lb = 0;
    for (let j = 1; j < m - 1; j++) {      // 由遠到近：近的蓋住遠的；前面的坡面被拉長，中間補滿
      const k = j * n + i; if (Z[k] <= 0) { last = -1; continue; } const x1 = Z[k + 1] > 0 ? Z[k + 1] : 0; const x0 = Z[k - 1] > 0 ? Z[k - 1] : 0; const y1 = Z[k + n] > 0 ? Z[k + n] : 0; const y0 = Z[k - n] > 0 ? Z[k - n] : 0;
      const dx = (x1 - x0) * q / 2; const dy = (y1 - y0) * q / 2; const l = max(0, (-dx * SUN[0] - dy * SUN[1] + SUN[2]) / sqrt(dx * dx + dy * dy + 1)); const [r, gg, b] = paint(k, l, i, j);
      const y = floor(j - up[k] * LIFT * q); const from = last >= 0 && y > last ? last + 1 : y; for (let p = max(0, from); p <= min(m - 1, max(y, 0)); p++) { const f = last >= 0 && y > last ? (p - last) / (y - last) : 1; const o = (p * n + i) * 4; P[o] = mix(lr, r, f); P[o + 1] = mix(lg, gg, f); P[o + 2] = mix(lb, b, f); P[o + 3] = 255; }
      last = y; lr = r; lg = gg; lb = b;
    }
  }
  g.putImageData(D, 0, 0); return c;
}

// ---------- 石頭 ----------
// 用好幾個斜面切出來：上面一片微斜的平面，四周的斜面有陡有緩
const STONE = [[158, 150, 136], [136, 131, 122], [170, 154, 130], [126, 122, 118]];
export function rock(r, i, mossy) {
  return keep(`r|${r}|${i}|${mossy}`, () => {
    const rnd = seededRandom(`rock|${r}|${i}`); const q = r < 4 ? 14 : 10; const pad = r * 1.12 + 0.6; const n = ceil(2 * pad * q); const top = r * (0.34 + rnd() * 0.12); const fbm = makeNoise(`rock|${i % 5}`); const planes = [[(rnd() - 0.5) * 0.2, (rnd() - 0.5) * 0.2, top]]; const sides = 7 + floor(rnd() * 3);
    for (let k = 0; k < sides; k++) { const t = (k + (rnd() - 0.5) * 0.6) / sides * TAU; const d = r * (0.9 + rnd() * 0.16); const s = 0.75 + rnd() * 0.85; planes.push([cos(t) * s, sin(t) * s, d * s]); }
    for (let k = 0; k < 3; k++) { const t = rnd() * TAU; const s = 0.35 + rnd() * 0.2; planes.push([cos(t) * s, sin(t) * s, top + r * s * (0.24 + rnd() * 0.2)]); }      // 上緣再切幾刀
    const Z = new Float32Array(n * n).fill(-1); const face = new Uint8Array(n * n); const edge = new Float32Array(n * n);
    for (let j = 0; j < n; j++) for (let x = 0; x < n; x++) {
      const u = x / q - pad; const v = j / q - pad; if (u * u + v * v > pad * pad) continue; const wob = (fbm(u * 0.32 + 9, v * 0.32 + 4, 2) - 0.37) * r * 0.16; let z = 99; let z2 = 99; let f = 0; for (let k = 0; k < planes.length; k++) { const p = planes[k]; const h = p[2] - p[0] * u - p[1] * v + wob; if (h < z) { z2 = z; z = h; f = k; } else if (h < z2) z2 = h; }
      if (z <= 0) continue; const o = j * n + x; edge[o] = z2 - z; face[o] = f; const crack = abs(fbm(u * 0.16 + 30, v * 0.16 + i * 7, 3) - 0.44); Z[o] = max(0.02, z + (fbm(u * 1.1, v * 1.1, 4) - 0.44) * 0.62 + (fbm(u * 3.4 + 3, v * 3.4, 2) - 0.37) * 0.16 - (crack < 0.012 ? (1 - crack / 0.012) * 0.5 : 0));
    }
    const C = STONE[i % 4]; const c = render(n, n, q, Z, Z, (k, l, x, j) => {
      const u = x / q - pad; const v = j / q - pad; const a = fbm(u * 0.5 + 50, v * 0.5, 3); const b = fbm(u * 2.6, v * 2.6 + 11, 2); let s = 0.34 + 1.02 * l ** 1.3; s *= 0.8 + a * 0.3 + b * 0.24; if (edge[k] < 0.3 && l > 0.6) s *= 1.1; s *= 0.62 + 0.38 * smooth(0, r * 0.24, Z[k]);      // 貼地的地方暗
      let R = C[0] + (a - 0.44) * 46; let G = C[1] + (a - 0.44) * 38; let B = C[2] + (a - 0.44) * 20; const li = fbm(u * 0.42 + 12, v * 0.42 + 90, 3); if (li > 0.53 && face[k] === 0) { const t = min(1, (li - 0.53) / 0.05) * 0.5; R = mix(R, 196, t); G = mix(G, 196, t); B = mix(B, 160, t); }      // 地衣
      if (mossy) { const mo = fbm(u * 0.34 + 70, v * 0.34 + 20, 3) + (v / r) * 0.1 - (Z[k] / top) * 0.06; if (mo > 0.47) { const t = min(1, (mo - 0.47) / 0.06) * 0.82; R = mix(R, 86 + b * 40, t); G = mix(G, 112 + b * 46, t); B = mix(B, 48, t); } }
      return [min(255, R * s), min(255, G * s), min(255, B * s)];
    });
    return { c, pad };
  });
}
export function drawRock(g, u, v, r, i, mossy, shadow = true) {
  const { c, pad } = rock(r, i, mossy); if (shadow) for (const [k, a] of [[1.05, 0.2], [0.96, 0.24]]) { g.fillStyle = `rgba(30,20,6,${a})`; g.beginPath(); g.ellipse(u + r * 0.2, v + r * 0.2, r * k, r * k * 0.96, 0, 0, TAU); g.fill(); }
  g.imageSmoothingQuality = 'high'; g.drawImage(c, u - pad, v - pad, 2 * pad, 2 * pad);
}

// ---------- 枯木 ----------
// 像魚缸裡的沉木：順著每一支的木紋、深色的裂縫、突起的地方被磨得發白，主幹上有一個樹洞
// 每一支都是圓的，交會的地方要順順地接起來。回傳 [高度, 有多靠近接縫 0～1]
function swell(limbs, u, v) {
  let a = 0; let b = 0; for (const q of limbs) { let h = 0; for (let i = 0; i < q.length - 1; i++) { const [ax, ay, ar] = q[i]; const [bx, by, br] = q[i + 1]; const vx = bx - ax; const vy = by - ay; const t = max(0, min(1, ((u - ax) * vx + (v - ay) * vy) / (vx * vx + vy * vy))); const dx = u - ax - vx * t; const dy = v - ay - vy * t; const r = ar + (br - ar) * t; const w = (dx * dx + dy * dy) / ((r + 0.75) * (r + 0.75)); if (w < 1) h = max(h, r * sqrt(1 - w) * 0.95); } if (h > a) { b = a; a = h; } else if (h > b) b = h; }
  const k = 1.6; const e = max(0, k - (a - b)) / k; return [b > 0 ? a + e * e * k * 0.25 : a, b > 0 ? e : 0];
}
export function wood(limbs, seed, mossy) {
  return keep(`w|${seed}|${limbs[0][0]}|${mossy}`, () => {
    const q = 9; let [x0, y0, x1, y1] = [999, 999, -999, -999]; for (const [u, v, r] of limbs.flat()) { x0 = min(x0, u - r - 2); y0 = min(y0, v - r - 7); x1 = max(x1, u + r + 2); y1 = max(y1, v + r + 2); } const n = ceil((x1 - x0) * q); const m = ceil((y1 - y0) * q); const N = n * m; const Z = new Float32Array(N).fill(-1); const up = new Float32Array(N); const tone = new Float32Array(N); const dark = new Float32Array(N); const fbm = makeNoise('wood|' + seed); const rnd = seededRandom('wood-art|' + seed);
    const M = limbs[0]; const hole = [mix(M[1][0], M[2][0], 0.4 + rnd() * 0.5), mix(M[1][1], M[2][1], 0.4 + rnd() * 0.5)]; const ha = Math.atan2(M[2][1] - M[1][1], M[2][0] - M[1][0]); const hr = M[1][2] * 0.42;
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      const u = x0 + i / q; const v = y0 + j / q; const [gap, r, d, k, l, s] = woodAt(limbs, u, v); if (gap > 0.7) continue; const [full, seam] = swell(limbs, u, v); const w = min(1.1, d / r) * s; const o = j * n + i; const h = woodTop(limbs, u, v);
      // 木紋沿著長的方向拉長，轉彎也跟著轉
      const g1 = fbm(l * 0.07 + k * 9, w * 2.1 + k * 13, 4); const g2 = fbm(l * 0.16 + k * 5 + 40, w * 7 + 20, 3); const rough = (fbm(u * 0.35 + 7, v * 0.35, 3) - 0.44) * 0.9; const rift = abs(fbm(l * 0.045 + k * 21, w * 2.6 + 60 + k * 3, 3) - 0.44); const cr = rift < 0.03 ? 1 - rift / 0.03 : 0;
      if (gap > 0.1 + rough * 0.7) continue; const calm = 1 - seam * 0.75; let z = max(0.05, full + ((g1 - 0.45) * 1.9 * min(1, r / 4) + (g2 - 0.42) * 0.7 - cr * min(1.1, r * 0.22)) * calm + rough); let dk = cr * 0.72 * calm;
      if (k === 0) { const a = (u - hole[0]) * cos(ha) + (v - hole[1]) * sin(ha); const b = -(u - hole[0]) * sin(ha) + (v - hole[1]) * cos(ha); const e = hypot(a / (hr * 1.55), b / hr) + (fbm(u, v, 2) - 0.37) * 0.35; if (e < 1.35) { const t = smooth(1.02, 0.66, e); z = max(0.05, z + smooth(1.35, 1.05, e) * (1 - t) * 0.5 - t * r * 0.5); dk = max(dk, t * 0.9); } }
      Z[o] = z; up[o] = h; tone[o] = mix(g1 * 0.62 + g2 * 0.5, 0.5 + rough * 0.2, seam * 0.8); dark[o] = dk;
    }
    const c = render(n, m, q, Z, up, (k, l, i, j) => {
      const t = tone[k]; const high = smooth(0.42, 0.62, t); let R = mix(92, 190, high); let G = mix(62, 152, high); let B = mix(38, 106, high); let s = 0.3 + 1.0 * l ** 1.25; const bot = smooth(0, 1.5, Z[k]); s *= 0.55 + 0.45 * bot; s *= 1 - dark[k] * 0.86;
      if (mossy) { const u = i / q; const v = j / q; const mo = fbm(u * 0.17 + 33, v * 0.17 + 5, 3); if (mo + (t - 0.5) * 0.3 > 0.5 && l > 0.42 && dark[k] < 0.4) { const e = min(1, (mo + (t - 0.5) * 0.3 - 0.5) / 0.16) * 0.62; const f = fbm(u * 2.2, v * 2.2, 2); R = mix(R, 88 + f * 60, e); G = mix(G, 112 + f * 62, e); B = mix(B, 44 + f * 20, e); } }
      return [min(255, R * s), min(255, G * s), min(255, B * s)];
    });
    // 影子：同一個形狀往右下移，邊緣柔一點
    const p = 3; const sn = ceil((x1 - x0 + 6) * p); const sm = ceil((y1 - y0 + 6) * p); const sc = document.createElement('canvas'); sc.width = sn; sc.height = sm; const sg = sc.getContext('2d'); const S = sg.createImageData(sn, sm);
    for (let j = 0; j < sm; j++) for (let i = 0; i < sn; i++) { const [gap, r] = woodAt(limbs, x0 + i / p - 1.6, y0 + j / p - 1.5); if (gap > 1.8) continue; const o = (j * sn + i) * 4; S.data[o] = 28; S.data[o + 1] = 16; S.data[o + 2] = 4; S.data[o + 3] = 110 * smooth(1.8, -0.4, gap - r * 0.12); } sg.putImageData(S, 0, 0);
    return { c, x: x0, y: y0, w: n / q, h: m / q, sc, sw: sn / p, sh: sm / p };
  });
}
export function drawWood(g, limbs, seed, mossy) {
  const W = wood(limbs, seed, mossy); g.imageSmoothingQuality = 'high'; g.drawImage(W.sc, W.x, W.y, W.sw, W.sh); g.drawImage(W.c, W.x, W.y, W.w, W.h);
}
