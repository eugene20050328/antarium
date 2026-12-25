// 大餵食區的畫面：地面、小山、水池、石頭、枯木、植物，以及在山坡上的螞蟻。全部用程式畫，沒有圖檔。
// 地形來自 yard.js，和走路用的是同一份。先畫成一張圖存著，拖曳時直接貼上；停下來而且拉得很近時，再把看得到的草重畫清楚。
import { WORLD, YARD } from './config.js';
import { S as GS, grid, has, heightAt, logAt, smooth, terrain, terrainOf, theYard } from './yard.js';
import { ANT_SHAPE } from './geometry.js';
import { seededRandom } from './util.js';

const { abs, atan2, ceil, cos, floor, hypot, max, min, round, sin, sqrt } = Math; const TAU = Math.PI * 2;
const O = WORLD.outworld; const W = YARD.w; const H = YARD.h; const LIFT = YARD.lift; const mix = (a, b, t) => a + (b - a) * t;
const SUN = (() => { const v = [-0.52, -0.5, 0.78]; const q = hypot(...v); return v.map((k) => k / q); })();
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const rgb = (c, k, a = 1) => `rgba(${min(255, c[0] * k) | 0},${min(255, c[1] * k) | 0},${min(255, c[2] * k) | 0},${a})`;

// ---------- 小圖：草、落葉、碎石 ----------
// 亮度分五級。同一種只畫一次，之後都用貼的
const LEVELS = [0.62, 0.78, 0.94, 1.08, 1.2]; const art = {};
const levelOf = (k) => { let b = 0; for (let i = 1; i < LEVELS.length; i++) if (abs(LEVELS[i] - k) < abs(LEVELS[b] - k)) b = i; return b; };
// 草的顏色跟著地面的季節走：[根, 中段, 葉尖]。鮮綠｜秋天的橄欖黃｜碎石地的灰綠
const GREENS = { fresh: [[46, 66, 24], [84, 118, 42], [136, 168, 72]], autumn: [[52, 52, 24], [102, 104, 42], [158, 150, 68]], pale: [[56, 64, 38], [98, 112, 64], [150, 160, 104]] };
const TONE = { grass: 'fresh', sand: 'fresh', litter: 'autumn', gravel: 'pale' };
function tufts(tone = 'fresh') {
  const id = 'tuft-' + tone; if (art[id]) return art[id]; const [c0, c1, c2] = GREENS[tone]; const rnd = seededRandom('tuft'); const n = 8; const q = 56; const c = canvas(q * n, q * LEVELS.length); const g = c.getContext('2d'); g.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const blades = Array.from({ length: 6 }, (_, k) => { const t = (k - 2.5) * 0.27 + (rnd() - 0.5) * 0.3 - 0.1; const l = 25 + rnd() * 17; return { x: (k - 2.5) * 2.1, t, l, v: rnd() }; });
    LEVELS.forEach((k, j) => {
      g.save(); g.translate(q * (i + 0.5), q * (j + 0.86)); g.beginPath(); g.rect(-q / 2, -q * 0.86, q, q); g.clip();
      // 根部：和地面同色、偏暗的一塊，草才像從土裡長出來
      const r = g.createRadialGradient(0, 0, 0, 0, 0, 17); r.addColorStop(0, rgb(c0.map((v) => v * 0.82), k, 0.5)); r.addColorStop(1, rgb(c0.map((v) => v * 0.82), k, 0)); g.save(); g.scale(1, 0.42); g.fillStyle = r; g.beginPath(); g.arc(0, 0, 17, 0, TAU); g.fill(); g.restore();
      for (const b of blades) {
        const tx = b.x + sin(b.t) * b.l; const ty = -cos(b.t) * b.l * 0.86; const z = g.createLinearGradient(b.x, 0, tx, ty);
        z.addColorStop(0, rgb(c0, k)); z.addColorStop(0.45, rgb([c1[0] + b.v * 20, c1[1] + b.v * 18, c1[2]], k)); z.addColorStop(1, rgb([c2[0] + b.v * 30, c2[1] + b.v * 22, c2[2]], k));
        g.strokeStyle = z; g.lineWidth = 3.4; g.beginPath(); g.moveTo(b.x, 0); g.quadraticCurveTo(b.x + sin(b.t) * b.l * 0.35, -b.l * 0.5, tx, ty); g.stroke();
      }
      g.restore();
    });
  }
  return (art[id] = { c, q, n });
}
const DRY = [[168, 112, 58], [142, 88, 46], [186, 138, 74], [120, 78, 44], [156, 98, 40], [132, 116, 62]];
function litter() {
  if (art.litter) return art.litter; const rnd = seededRandom('litter'); const n = 12; const q = 72; const c = canvas(q * n, q * LEVELS.length); const g = c.getContext('2d');
  for (let i = 0; i < n; i++) { const w = 9 + rnd() * 5; const b = (rnd() - 0.5) * 8; LEVELS.forEach((lv, j) => {
    const col = DRY[i % 6].map((v) => v * (0.12 + 0.94 * lv)); const l = 30; g.save(); g.translate(q * (i + 0.5), q * (j + 0.5));
    const path = () => { g.beginPath(); g.moveTo(-l, 0); g.bezierCurveTo(-l * 0.5, -w * 1.5 + b, l * 0.4, -w * 1.3 + b, l, 0); g.bezierCurveTo(l * 0.4, w * 1.3 + b, -l * 0.5, w * 1.5 + b, -l, 0); };
    const z = g.createLinearGradient(0, -w, 0, w); z.addColorStop(0, rgb(col, 1.18)); z.addColorStop(0.5, rgb(col, 1)); z.addColorStop(1, rgb(col, 0.66)); g.fillStyle = z; path(); g.fill();
    g.strokeStyle = 'rgba(255,230,180,0.35)'; g.lineWidth = 1.4; g.beginPath(); g.moveTo(-l * 0.92, 0); g.quadraticCurveTo(0, b, l * 0.92, 0); g.stroke();
    g.strokeStyle = 'rgba(60,34,12,0.32)'; g.lineWidth = 0.9; g.beginPath(); for (let k = -2; k <= 3; k++) for (const s of [-1, 1]) { g.moveTo(k * l * 0.24, b * 0.6); g.lineTo(k * l * 0.24 + l * 0.17, b * 0.5 + s * w * 0.8); } g.stroke(); g.restore();
  }); }
  return (art.litter = { c, q, n });
}
const ROCKS = [[176, 168, 154], [150, 142, 130], [196, 182, 160], [132, 124, 114], [168, 148, 124]];
function pebbles() {
  if (art.pebble) return art.pebble; const rnd = seededRandom('pebble'); const n = 12; const q = 48; const c = canvas(q * n, q * LEVELS.length); const g = c.getContext('2d');
  for (let i = 0; i < n; i++) {
    const pts = Array.from({ length: 8 }, (_, k) => { const t = k / 8 * TAU; const r = 17 * (0.84 + rnd() * 0.24); return [cos(t) * r, sin(t) * r * 0.8]; }); LEVELS.forEach((lv, j) => { const col = ROCKS[i % 5].map((v) => v * (0.12 + 0.94 * lv)); g.save(); g.translate(q * (i + 0.5), q * (j + 0.5));
    const path = (dx, dy) => { g.beginPath(); pts.forEach((p, k) => { const o = pts[(k + 1) % 8]; const mx = (p[0] + o[0]) / 2 + dx; const my = (p[1] + o[1]) / 2 + dy; if (!k) g.moveTo((pts[7][0] + p[0]) / 2 + dx, (pts[7][1] + p[1]) / 2 + dy); g.quadraticCurveTo(p[0] + dx, p[1] + dy, mx, my); }); g.closePath(); };
    g.fillStyle = 'rgba(40,28,14,0.34)'; path(2.6, 3.6); g.fill(); const z = g.createLinearGradient(-8, -14, 7, 14); z.addColorStop(0, rgb(col, 1.24)); z.addColorStop(0.5, rgb(col, 1)); z.addColorStop(1, rgb(col, 0.62)); g.fillStyle = z; path(0, 0); g.fill(); g.restore(); });
  }
  return (art.pebble = { c, q, n });
}

// ---------- 整座的內容：只算一次 ----------
// q：底圖每 mm 幾個像素。fine：存下每一撮草的位置，之後可以畫得更清楚
function compose(yard, F, q) {
  const { fbm } = F; const rnd = seededRandom('yard-art|' + yard.seed); const hill = has(yard, 'hill'); const pond = has(yard, 'pond'); const [px, py] = yard.at.pond; const PR = 14.8;
  const small = q < 4; const flat = !hill; const hAt = (u, v) => (flat ? 0 : grid(F.g, F, u, v));
  // 光：從左上來。山擋住的地方有影子
  const n = F.n; const m = F.m; const sun = new Float32Array(n * m).fill(SUN[2]); const shade = new Float32Array(n * m).fill(1);
  if (hill) for (let j = 1; j < m - 1; j++) for (let i = 1; i < n - 1; i++) {
    const k = j * n + i; const dx = (F.g[k + 1] - F.g[k - 1]) * GS / 2; const dy = (F.g[k + n] - F.g[k - n]) * GS / 2; if (dx || dy) sun[k] = max(0, (-dx * SUN[0] - dy * SUN[1] + SUN[2]) / hypot(dx, dy, 1));
    let z = 1; const u = i / GS; const v = j / GS; const h0 = F.g[k]; for (let t = 1; t < 34; t += 1.2) { const hy = h0 + t * 1.08 + 0.25; if (hy > F.top) break; const e = hAt(max(0, u - t * 0.72), max(0, v - t * 0.69)) - hy; if (e > 0) z = min(z, 1 - min(1, e / 1.6)); } shade[k] = z;
  }
  for (let k = 0; k < n * m; k++) sun[k] = 0.5 + 0.74 * sun[k] ** 1.25 * (0.34 + 0.66 * shade[k]); const light = (u, v) => grid(sun, F, u, v);
  const slope = (u, v) => (flat ? 0 : hypot(hAt(min(W, u + 0.6), v) - hAt(max(0, u - 0.6), v), hAt(u, min(H, v + 0.6)) - hAt(u, max(0, v - 0.6))) / 1.2);
  const wet = (u, v) => (pond ? hypot(u - px, v - py) / PR : 9);
  const onHill = (u, v) => { if (!hill) return 0; const r = grid(F.rad, F, u, v); if (r > 1.1) return 0; return smooth(1.06, 0.88, r + (fbm(u * 0.2 + 4, v * 0.2, 2) - 0.37) * 0.3) * smooth(1.46, 1.06, slope(u, v) + (fbm(u * 0.13 + 8, v * 0.13 + 3, 3) - 0.45) * 1.7); };
  const lawn = (u, v) => (yard.floor !== 'grass' ? 0 : smooth(1.12, 1.4, wet(u, v)) * (0.2 + 0.8 * smooth(0.34, 0.46, fbm(u * 0.055 + 80, v * 0.055 + 12, 3))));
  // 落葉地的山大半蓋著落葉，碎石地的山露出更多石頭，草只剩一塊一塊
  const patch = { litter: [0.3, 0.38, 0.96], gravel: [0.33, 0.43, 0.86] }[yard.floor]; const cover = (u, v) => (patch ? patch[2] * smooth(patch[0], patch[1], fbm(u * 0.075 + 60, v * 0.075 + 33, 3)) : 1);
  const greenAt = (u, v) => max(onHill(u, v) * cover(u, v), lawn(u, v) * (hill ? smooth(0.9, 1, grid(F.rad, F, u, v)) : 1));

  // 變化慢的（哪裡有草、深淺）每半毫米算一次就好，之後都查表
  const gg = new Float32Array(n * m); const tone = new Float32Array(n * m); const e2 = small ? 2 : 1;
  for (let j = 0; j < m; j += e2) for (let i = 0; i < n; i += e2) { const a = greenAt(i / GS, j / GS); const b = 0.86 + (fbm(i / GS * 0.06 + 20, j / GS * 0.06, 2) - 0.37) * 0.22; for (let y = j; y < min(m, j + e2); y++) for (let x = i; x < min(n, i + e2); x++) { gg[y * n + x] = a; tone[y * n + x] = b; } } const green = (u, v) => grid(gg, F, u, v);

  // 地面：由近到遠掃一次，高的地方往上抬，前面的坡會擋住後面
  const B = min(3, q); const bw = ceil(W * B); const bh = ceil(H * B); const base = canvas(bw, bh); const bg = base.getContext('2d'); const D = bg.createImageData(bw, bh); const back = new Float32Array(bw * bh);
  if (flat) for (let j = 0; j < bh; j++) back.fill(j / B, j * bw, (j + 1) * bw);
  else for (let i = 0; i < bw; i++) { const u = i / B; let low = bh; for (let v = H; v > -0.3 && low > 0; v -= 0.6 / B) { const y = floor((v - hAt(u, max(0, v)) * LIFT) * B); if (y < low) { for (let p = max(0, y); p < low; p++) back[p * bw + i] = max(0, v); low = max(0, y); } } }
  const GROUND = { sand: [188, 153, 104], grass: [158, 134, 84], litter: [126, 94, 62], gravel: [158, 148, 132] }[yard.floor];
  const EARTH = { litter: [122, 90, 56], gravel: [146, 130, 108] }[yard.floor] || [142, 108, 70]; const LAWN = GREENS[TONE[yard.floor]][1];
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) {
    const u = i / B; const v = back[j * bw + i]; const ru = u * 0.8 + v * 0.6; const rv = v * 0.8 - u * 0.6; const f = fbm(ru * 0.83, rv * 0.83, 3) + 0.03; const f2 = fbm(rv * 2.7 + 5, ru * 2.7, 2); const gr = green(u, v); let [r, g, b] = GROUND;
    const e = hill ? smooth(1.05, 0.75, grid(F.rad, F, u, v)) * 0.8 : 0; if (e) { r = mix(r, EARTH[0], e); g = mix(g, EARTH[1], e); b = mix(b, EARTH[2], e); }
    const st = grid(tone, F, u, v) + f * 0.36; r *= st; g *= st; b *= st; if (gr) { r = mix(r, LAWN[0] - 10 + f * 70, gr); g = mix(g, LAWN[1] - 14 + f * 72, gr); b = mix(b, LAWN[2] - 8 + f * 30, gr); }
    const w = wet(u, v); if (w < 1.55) { const t = smooth(1.5, 1.02, w) * 0.8; r = mix(r, 104, t); g = mix(g, 78, t); b = mix(b, 50, t); }
    let k = light(u, v) * (0.92 + f2 * 0.2) * (1 + hAt(u, v) * 0.004); if (w < 1.3) k *= 1 - 0.42 * smooth(1.22, 0.98, w) * smooth(-0.9, 0.8, ((px - u) + (py - v)) / PR); const o = (j * bw + i) * 4; D.data[o] = r * k; D.data[o + 1] = g * k; D.data[o + 2] = b * k; D.data[o + 3] = 255;
  }
  bg.putImageData(D, 0, 0);

  // 地上的小東西：[種類, u, 畫面上的 y, 大小(mm), 第幾張, 亮度或角度]
  const bits = []; const seen = (u, v, tol = 1.2) => { if (flat) return true; const y = round((v - hAt(u, v) * LIFT) * B); return y >= 0 && y < bh && abs(back[y * bw + min(bw - 1, round(u * B))] - v) < tol; };
  const bowl = [yard.at.bowl, 9]; const big = [...(has(yard, 'stones') ? yard.at.stones.map(([x, y, r]) => [x, y, r * 0.95]) : []), ...(has(yard, 'plants') ? yard.at.plants.map(([x, y, r]) => [x, y, r * 2.2]) : [])]; const onLog = (u, v, r) => { if (!has(yard, 'log')) return false; const [d] = logAt(yard, u, v); return d < yard.at.log.r + 0.9 + r; };
  const free = (u, v, r) => !onLog(u, v, r) && big.every(([x, y, q]) => hypot(x - u, y - v) > q + r) && wet(u, v) * PR > PR + 1.2 + r && hypot(u - bowl[0][0], v - bowl[0][1]) > bowl[1] - 2 + r && (pond || hypot(u - px, v - py) > 7 + r);
  const some = (N, make) => { for (let i = 0; i < N; i++) { const u = rnd() * W; const v = rnd() * H; make(u, v); } };
  if (yard.floor === 'litter') some(1900, (u, v) => { const s = 3 + rnd() * 4.2; const up = hill && grid(F.rad, F, u, v) < 1; if (!free(u, v, s * 0.75) || !seen(u, v) || (up && rnd() < (green(u, v) > 0.4 ? 0.8 : 0.35))) return; bits.push(['leaf', u, v - hAt(u, v) * LIFT, up ? s * 0.7 : s, floor(rnd() * 12), rnd() * TAU, v, levelOf(light(u, v))]); });
  if (yard.floor === 'gravel') some(5600, (u, v) => { const s = 0.6 + rnd() * rnd() * 3.4; const up = hill && grid(F.rad, F, u, v) < 1; if (!free(u, v, s * 0.4) || !seen(u, v) || (up && (green(u, v) > 0.35 || rnd() < 0.3))) return; bits.push(['peb', u, v - hAt(u, v) * LIFT, s, floor(rnd() * 12), rnd() * TAU, v, levelOf(light(u, v))]); });
  else some(yard.floor === 'sand' ? 420 : 160, (u, v) => { if (green(u, v) > 0.25 || !free(u, v, 0.3)) return; bits.push(['peb', u, v - hAt(u, v) * LIFT, 0.4 + rnd() * 0.9, floor(rnd() * 12), rnd() * TAU, v, levelOf(light(u, v))]); });
  const T = tufts(TONE[yard.floor]); const dense = yard.floor === 'grass' || hill ? (small ? 15000 : 26000) : 900; const big1 = small ? 1.24 : 1;
  some(dense, (u, v) => { const gr = green(u, v); if (gr < 0.28 + rnd() * 0.5) return; const d = fbm(u * 0.28, v * 0.28, 2); if ((d < 0.27 && rnd() < 0.7) || !free(u, v, 0.4) || !seen(u, v)) return; bits.push(['tuft', u, v - hAt(u, v) * LIFT, (0.55 + d * 1.35 + rnd() * 0.45) * big1, floor(rnd() * T.n), levelOf(light(u, v)), v]); });
  if (yard.floor !== 'grass') some(60, (u, v) => { if (hill && grid(F.rad, F, u, v) < 1.1) return; if (free(u, v, 1)) bits.push(['tuft', u, v, 1.4 + rnd() * 0.9, floor(rnd() * T.n), 2, v]); });
  // 水池邊的草
  if (pond) for (let i = 0; i < 46; i++) { const t = rnd() * TAU; const r = PR * (1.3 + rnd() * 0.22); const u = px + cos(t) * r; const v = py + sin(t) * r; if (yard.floor !== 'gravel') bits.push(['tuft', u, v, 1.7 + rnd() * 1, floor(rnd() * T.n), 2, v]); }
  if (has(yard, 'stones')) yard.at.stones.forEach(([u, v, r], i) => bits.push(['stone', u, v, r, i, 0, v + r * 0.3]));
  if (has(yard, 'plants')) yard.at.plants.forEach(([u, v, r], i) => bits.push(['plant', u, v, r, i, 0, v]));
  if (has(yard, 'log')) { const L = yard.at.log; bits.push(['log', (L.a[0] + L.b[0]) / 2, 0, 20, 0, 0, max(L.a[1], L.b[1])]); }
  bits.sort((a, b) => a[6] - b[6]);
  return { base, bits };
}

// ---------- 一件一件畫（座標從餵食區左上角算起，單位 mm） ----------
function stone(g, u, v, r, i, grassy, tone) {
  const rnd = seededRandom('stone' + i); if (!stone.flat) { g.fillStyle = 'rgba(30,20,6,0.36)'; g.beginPath(); g.ellipse(u + r * 0.26, v + r * 0.26, r * 1.12, r * 0.9, 0, 0, TAU); g.fill(); }
  const c = [[158, 150, 136], [140, 134, 124], [170, 154, 130]][i % 3]; const pts = Array.from({ length: 9 }, (_, k) => { const t = k / 9 * TAU; const q = r * (0.93 + rnd() * 0.16); return [u + cos(t) * q, v - r * 0.12 + sin(t) * q * 0.9]; });
  g.beginPath(); pts.forEach((p, k) => { const o = pts[(k + 1) % 9]; if (!k) g.moveTo((pts[8][0] + p[0]) / 2, (pts[8][1] + p[1]) / 2); g.quadraticCurveTo(p[0], p[1], (p[0] + o[0]) / 2, (p[1] + o[1]) / 2); }); g.closePath();
  const z = g.createRadialGradient(u - r * 0.4, v - r * 0.55, r * 0.1, u, v, r * 1.25); z.addColorStop(0, rgb(c, 1.42)); z.addColorStop(0.45, rgb(c, 1.02)); z.addColorStop(1, rgb(c, 0.5)); g.fillStyle = z; g.fill();
  g.save(); g.clip(); for (let k = 0; k < 14; k++) { g.fillStyle = rnd() < 0.5 ? 'rgba(255,250,235,0.16)' : 'rgba(40,34,24,0.16)'; g.beginPath(); g.ellipse(u + (rnd() - 0.5) * 2 * r, v + (rnd() - 0.5) * 2 * r, r * (0.05 + rnd() * 0.14), r * (0.04 + rnd() * 0.08), rnd() * 3, 0, TAU); g.fill(); }
  if (r > 3) { g.fillStyle = 'rgba(96,122,48,0.5)'; for (let k = 0; k < 9; k++) { g.beginPath(); g.ellipse(u + (rnd() * 1.4 - 0.9) * r, v + (0.1 + rnd() * 0.8) * r, r * 0.22, r * 0.14, 0, 0, TAU); g.fill(); } } g.restore();
  if (grassy) { const T = tufts(tone); for (let k = 0; k < 5; k++) { const t = 0.5 + rnd() * 2.2; const s = 1.5 + rnd() * 0.8; g.drawImage(T.c, floor(rnd() * 8) * T.q, 2 * T.q, T.q, T.q, u + cos(t) * r * 1.02 - s, v + sin(t) * r * 0.86 - s * 1.72, 2 * s, 2 * s); } }
}
// 蟑螂躲在底下時，把那一顆石頭蓋回去：露出一點厚度，看得出是斜靠著的
export function stoneOver(ctx, i) {
  const yard = theYard(); const q = yard && yard.at.stones[i]; if (!q) return; const [u, v, r] = q; ctx.save(); ctx.translate(O.x0, O.y0); ctx.fillStyle = '#4b4334'; ctx.beginPath(); ctx.ellipse(u + r * 0.05, v + r * 0.12, r * 0.98, r * 0.88, 0, 0, TAU); ctx.fill(); ctx.translate(-r * 0.06, -r * 0.16); stone.flat = true; stone(ctx, u, v, r * 0.98, i, false, TONE[yard.floor]); stone.flat = false; ctx.restore();
}
export function plantOver(ctx, i) { const yard = theYard(); const q = yard && yard.at.plants[i]; if (!q) return; ctx.save(); ctx.translate(O.x0, O.y0); plant(ctx, q[0], q[1], q[2], i); ctx.restore(); }
function plant(g, u, v, r, i) {
  const rnd = seededRandom('plant' + i); const L = r * 2.9; const n = 9; const kind = i % 3;
  g.fillStyle = 'rgba(24,26,6,0.26)'; g.beginPath(); g.ellipse(u + 1.1, v + 1.3, L * 0.86, L * 0.76, 0, 0, TAU); g.fill();
  const leaf = (t, l, w, c, k) => {
    const x = u + cos(t) * l; const y = v + sin(t) * l * 0.88; const nx = -sin(t); const ny = cos(t); const z = g.createLinearGradient(u + nx * w, v + ny * w, u - nx * w, v - ny * w); const up = ny < 0; z.addColorStop(up ? 0 : 1, rgb(c, k * 1.3)); z.addColorStop(up ? 1 : 0, rgb(c, k * 0.78)); g.fillStyle = z;
    g.beginPath(); g.moveTo(u, v); g.bezierCurveTo(u + cos(t) * l * 0.3 + nx * w, v + sin(t) * l * 0.26 + ny * w, u + cos(t) * l * 0.75 + nx * w * 0.9, v + sin(t) * l * 0.66 + ny * w * 0.9, x, y); g.bezierCurveTo(u + cos(t) * l * 0.75 - nx * w * 0.9, v + sin(t) * l * 0.66 - ny * w * 0.9, u + cos(t) * l * 0.3 - nx * w, v + sin(t) * l * 0.26 - ny * w, u, v); g.fill();
    g.strokeStyle = 'rgba(226,240,170,0.5)'; g.lineWidth = 0.16; g.beginPath(); g.moveTo(u, v); g.lineTo(u + cos(t) * l * 0.9, v + sin(t) * l * 0.79); g.stroke();
  };
  const c = [[82, 134, 58], [104, 146, 62], [70, 118, 70]][kind];
  for (const [ring, k] of [[1, 0.82], [0.64, 1.06]]) for (let j = 0; j < n; j++) { const t = (j + (ring < 1 ? 0.5 : 0)) / n * TAU + (rnd() - 0.5) * 0.3; leaf(t, L * ring * (0.86 + rnd() * 0.2), L * (kind === 1 ? 0.1 : 0.17) * ring, c, k); }
  if (kind === 1) for (let j = 0; j < 3; j++) { const t = rnd() * TAU; const x = u + cos(t) * L * 0.22; const y = v + sin(t) * L * 0.2; g.fillStyle = '#fbf3da'; for (let q = 0; q < 6; q++) { g.beginPath(); g.ellipse(x + cos(q * 1.047) * 0.62, y + sin(q * 1.047) * 0.55, 0.44, 0.32, q * 1.047, 0, TAU); g.fill(); } g.fillStyle = '#e9b13a'; g.beginPath(); g.arc(x, y, 0.36, 0, TAU); g.fill(); }
}
function log(g, { a, b, r }) { const len = hypot(b[0] - a[0], b[1] - a[1]); const t = atan2(b[1] - a[1], b[0] - a[0]); const rnd = seededRandom('log'); g.save(); g.translate(a[0], a[1]);
  g.save(); g.rotate(t); g.fillStyle = 'rgba(28,16,4,0.4)'; g.beginPath(); g.ellipse(len / 2 + 1, r * 0.62, len / 2 + 3, r * 0.86, 0, 0, TAU); g.fill();
  const up = r * 1.1; const z = g.createLinearGradient(0, -up - 0.8, 0, r); z.addColorStop(0, '#6d5334'); z.addColorStop(0.22, '#b08d60'); z.addColorStop(0.5, '#8a6a44'); z.addColorStop(1, '#3f2c18'); g.fillStyle = z;
  g.beginPath(); g.moveTo(0, -up); for (let i = 1; i <= 10; i++) g.lineTo(len * i / 10, -up + (rnd() - 0.5) * 0.7); g.quadraticCurveTo(len + 2.4, 0, len, r * 0.92); for (let i = 9; i >= 0; i--) g.lineTo(len * i / 10, r * 0.92 + (rnd() - 0.5) * 0.6); g.closePath(); g.fill(); g.save(); g.clip();
  for (let i = 0; i < 34; i++) { const y = -up + rnd() * (up + r); const x = rnd() * len; const l = 3 + rnd() * 9; g.strokeStyle = rnd() < 0.55 ? 'rgba(36,22,8,0.42)' : 'rgba(228,196,146,0.3)'; g.lineWidth = 0.18 + rnd() * 0.3; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + l / 2, y + (rnd() - 0.5) * 1.4, x + l, y + (rnd() - 0.5) * 0.8); g.stroke(); }
  for (let i = 0; i < 26; i++) { g.fillStyle = `rgba(${96 + rnd() * 40 | 0},${126 + rnd() * 30 | 0},52,0.55)`; g.beginPath(); g.ellipse(len * (0.3 + rnd() * 0.6), -up * (0.2 + rnd() * 0.75), 0.6 + rnd() * 1.3, 0.35 + rnd() * 0.5, 0, 0, TAU); g.fill(); } g.restore();
  // 切口的年輪
  g.fillStyle = '#d8b987'; g.beginPath(); g.ellipse(0, -0.35, 1.7, (up + r * 0.92) / 2, 0, 0, TAU); g.fill(); g.strokeStyle = 'rgba(110,74,36,0.6)'; g.lineWidth = 0.22; for (const k of [0.96, 0.72, 0.48, 0.24]) { g.beginPath(); g.ellipse(0, -0.35, 1.7 * k, (up + r * 0.92) / 2 * k, 0, 0, TAU); g.stroke(); }
  g.restore(); g.restore();
}
function drawBits(g, C, yard, view = null) {
  const T = tufts(TONE[yard.floor]); const L = yard.floor === 'litter' ? litter() : null; const P = pebbles(); g.imageSmoothingQuality = 'low';
  for (const [kind, u, y, s, i, k, v, lv = 3] of C.bits) {
    if (view && (u < view[0] - s - 2 || u > view[2] + s + 2 || (kind !== 'log' && (y < view[1] - 9 || y > view[3] + 9)))) continue;
    if (kind === 'tuft') g.drawImage(T.c, i * T.q, k * T.q, T.q, T.q, u - s, y - s * 1.72, 2 * s, 2 * s);
    else if (kind === 'peb') { const c = cos(k) * s / 2; const q = P.q; g.drawImage(P.c, i * q, lv * q, q, q, u - s * 0.7, y - s * 0.7, s * 1.4 * (c < 0 ? 0.92 : 1), s * 1.4); }
    else if (kind === 'leaf') { g.save(); g.translate(u + 0.35, y + 0.5); g.rotate(k); g.fillStyle = 'rgba(30,16,4,0.3)'; g.beginPath(); g.ellipse(0, 0, s * 0.8, s * 0.32, 0, 0, TAU); g.fill(); g.rotate(-k); g.translate(-0.35, -0.5); g.rotate(k); g.drawImage(L.c, i * L.q, lv * L.q, L.q, L.q, -s, -s, 2 * s, 2 * s); g.restore(); }
    else if (kind === 'stone') stone(g, u, v - s * 0.3, s, i, yard.floor === 'grass' || yard.floor === 'sand', TONE[yard.floor]);
    else if (kind === 'plant') plant(g, u, v, s, i);
    else if (kind === 'log') log(g, yard.at.log);
  }
}

const FULL = 9; let kept = null;
const keyOf = (y) => [y.floor, y.props.join(), y.seed, y.at.hill.c, y.at.pond].join('|');
// 整張圖。q：每 mm 幾個像素
function sheet(yard, F, q) { const C = compose(yard, F, q); const c = canvas(ceil(W * q), ceil(H * q)); const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(C.base, 0, 0, c.width, c.height); g.setTransform(q, 0, 0, q, 0, 0); drawBits(g, C, yard); return { ...C, c }; }
export function yardSheet() { const yard = theYard(); if (!yard) return null; const key = keyOf(yard); if (!kept || kept.key !== key) kept = { key, ...sheet(yard, terrain(), FULL) }; return kept; }
// 商店裡的預覽：勾一項就重畫一次，所以畫小一點
export function yardPreview(yard, q = 2.6) { const c = sheet(yard, terrainOf(yard), q).c; const g = c.getContext('2d'); g.setTransform(q, 0, 0, q, 0, 0); g.translate(-O.x0, -O.y0); const at = ([x, y]) => ({ x: O.x0 + x, y: O.y0 + y }); drawBowl(g, 'sugar', at(yard.at.bowl), 1); if (has(yard, 'pond')) drawPond(g, at(yard.at.pond), 1); else drawBowl(g, 'water', at(yard.at.pond), 1); return c; }

// 近看畫面的底圖。px：1 mm 幾個實際像素；fast：正在拖曳或縮放
export function drawYardGround(ctx, px, fast, view) {
  const yard = theYard(); const K = yardSheet(); ctx.save(); ctx.beginPath(); ctx.rect(O.x0, O.y0, W, H); ctx.clip(); ctx.imageSmoothingQuality = 'high';
  if (fast || px <= FULL * 1.4) ctx.drawImage(K.c, O.x0, O.y0, W, H);
  else { ctx.drawImage(K.base, O.x0, O.y0, W, H); ctx.translate(O.x0, O.y0); drawBits(ctx, K, yard, view && [view[0] - O.x0, view[1] - O.y0, view[2] - O.x0, view[3] - O.y0]); }
  ctx.restore();
}

// ---------- 糖水碗與小水池（水量會變，每一幀畫） ----------
export function drawBowl(ctx, kind, f, frac) {
  const R = 7.6; const Q = 6.3; const { x, y } = f; ctx.fillStyle = 'rgba(20,12,0,0.3)'; ctx.beginPath(); ctx.ellipse(x + 1, y + 1.5, R + 0.4, R + 0.1, 0, 0, TAU); ctx.fill();
  let g = ctx.createLinearGradient(x - R, y - R, x + R, y + R); g.addColorStop(0, '#fffaf0'); g.addColorStop(0.5, '#ece4d4'); g.addColorStop(1, '#bfb39d'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R, 0, TAU); ctx.fill();
  g = ctx.createLinearGradient(x - Q, y - Q, x + Q, y + Q); g.addColorStop(0, '#b3a68e'); g.addColorStop(1, '#efe7d8'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, Q + 0.35, 0, TAU); ctx.fill();
  if (frac > 0) {
    const c = kind === 'sugar' ? [[255, 206, 116], [218, 146, 42]] : [[176, 226, 240], [74, 152, 200]]; const r = Q * (0.9 + 0.1 * frac); g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, 0.4, x, y, r); const a = 0.62 + 0.36 * frac;
    g.addColorStop(0, `rgba(${c[0]},${a})`); g.addColorStop(1, `rgba(${c[1]},${a})`); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.beginPath(); ctx.ellipse(x - 2.4, y - 2.9, 1.7, 0.7, -0.6, 0, TAU); ctx.fill();
  }
}
const SHORE = (() => { const rnd = seededRandom('shore'); const p = Array.from({ length: 5 }, () => rnd() * TAU); return (t) => 1 + 0.02 * sin(2 * t + p[0]) + 0.017 * sin(3 * t + p[1]) + 0.012 * sin(5 * t + p[2]); })();
export function drawPond(ctx, f, frac) {
  const { x, y } = f; const R = 14.8; const path = (r) => { ctx.beginPath(); for (let i = 0; i <= 64; i++) { const t = i / 64 * TAU; const q = r * SHORE(t); if (i) ctx.lineTo(x + cos(t) * q, y + sin(t) * q); else ctx.moveTo(x + cos(t) * q, y + sin(t) * q); } ctx.closePath(); };
  ctx.fillStyle = '#6d5030'; path(R + 0.5); ctx.fill(); ctx.fillStyle = '#5a4126'; path(R * 0.8); ctx.fill(); if (frac <= 0) return;
  const r = R * (0.88 + 0.12 * min(1, frac * 1.15)); path(r); let g = ctx.createRadialGradient(x + 1, y + 1.4, r * 0.1, x, y, r); g.addColorStop(0, 'rgb(34,112,158)'); g.addColorStop(0.62, 'rgb(62,150,186)'); g.addColorStop(0.9, 'rgb(128,200,210)'); g.addColorStop(1, 'rgb(170,214,208)'); ctx.globalAlpha = 0.72 + 0.28 * min(1, frac * 1.6); ctx.fillStyle = g; ctx.fill(); ctx.globalAlpha = 1;
  ctx.save(); path(r); ctx.clip(); g = ctx.createLinearGradient(x - r, y - r, x - r * 0.35, y - r * 0.3); g.addColorStop(0, 'rgba(30,22,8,0.5)'); g.addColorStop(1, 'rgba(30,22,8,0)'); ctx.fillStyle = g; ctx.fillRect(x - r - 1, y - r - 1, 2 * r + 2, 2 * r + 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'; ctx.lineWidth = 0.42; ctx.lineCap = 'round'; for (const [a, b, q] of [[-4.4, -3.2, 3.2], [3.4, 1.4, 4.4], [-2, 5.6, 2.6]]) { ctx.beginPath(); ctx.ellipse(x + a, y + b, q, q * 0.36, 0, 3.5, 5.5); ctx.stroke(); } ctx.restore();
}

// ---------- 山坡上的螞蟻 ----------
// 頭、胸、腹是圓的，各自放在離坡面一小段的高度；六隻腳踩在各自的地面上。parts：render.js 的各部位畫法
const SH = ANT_SHAPE.worker; const unit = (v) => { const l = hypot(...v) || 1; return v.map((q) => q / l); };
export function drawHillAnt(ctx, a, pose, parts, selected, s) {
  const { x, y } = a; const h0 = heightAt(x, y); const L = a.size * (1 + h0 * 0.004); const e = L * 0.38; const dx = (heightAt(x + e, y) - heightAt(x - e, y)) / (2 * e); const dy = (heightAt(x, y + e) - heightAt(x, y - e)) / (2 * e); const gait = pose ? pose.gait : 0.2; const ap = pose ? pose.antPhase : 0; const ga = pose ? pose.ga : a.a;
  const N = unit([-dx, -dy, 1]); const F = unit([cos(a.a), sin(a.a), dx * cos(a.a) + dy * sin(a.a)]); const G = unit([cos(ga), sin(ga), dx * cos(ga) + dy * sin(ga)]); const B = [N[1] * F[2] - N[2] * F[1], N[2] * F[0] - N[0] * F[2], N[0] * F[1] - N[1] * F[0]];
  const at = (u, v, z, D = F) => [x + D[0] * u + B[0] * v + N[0] * z, y + D[1] * u + B[1] * v + N[1] * z, h0 + D[2] * u + B[2] * v + N[2] * z]; const P = (q) => [q[0], q[1] - q[2] * LIFT]; const foot = (u, v) => { const q = at(u, v, 0); return [q[0], q[1], heightAt(q[0], q[1])]; };
  const HB = 0.15 * L; const legs = [];
  for (const side of [-1, 1]) for (const [pair, bx, by, tx, ty] of parts.LEGS) {
    const A = (side < 0 && pair !== 1) || (side > 0 && pair === 1); const q = gait + (A ? 0 : 0.5); const u = q - floor(q); let d; let up = 0; if (u < 0.55) d = 0.2 * L * (0.5 - u / 0.55); else { const w = (u - 0.55) / 0.45; d = 0.2 * L * (w - 0.5); up = sin(Math.PI * w) * 0.05 * L; }
    const f = foot(tx * L + d, side * ty * L); f[2] += up; const f2 = foot((tx + (pair === 0 ? 0.05 : pair === 2 ? -0.07 : 0)) * L + d, side * (ty + 0.045) * L); f2[2] += up;
    legs.push([at(bx * L, side * by * L, HB), at((bx + (tx - bx) * 0.42 + (pair === 0 ? 0.02 : pair === 2 ? -0.03 : 0)) * L + d * 0.42, side * (by + (ty - by) * 0.45) * L, HB + 0.11 * L), f, f2]);
  }
  const turn = (D) => { const p = P(at(0, 0, HB, D)); const q = P(at(L * 0.5, 0, HB, D)); return [atan2(q[1] - p[1], q[0] - p[0]), max(0.92, min(1.08, hypot(q[0] - p[0], q[1] - p[1]) / (L * 0.5)))]; };
  const [t1, k1] = turn(F); const [t2, k2] = turn(G); const M = P(at(0, 0, HB)); const C = P(at(-SH.gaster.c * L * k2, 0, HB + 0.01 * L, G)); const grx = SH.gaster.rx * L; const gry = SH.gaster.ry * L;
  // 影子貼著坡面，離地越高離得越遠，但不會飄走
  const sh = (q) => { const ground = heightAt(q[0], q[1]); const z = max(0, min(0.13 * L, q[2] - ground)); const X = q[0] + z * 0.55; const Y = q[1] + z * 0.5; return P([X, Y, max(heightAt(X, Y), ground - z * 0.5)]); };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = 'rgba(22,15,5,0.22)'; ctx.lineWidth = 0.05 * L; ctx.beginPath(); for (const q of legs) q.forEach((v, i) => { const p = sh(v); if (i) ctx.lineTo(...p); else ctx.moveTo(...p); }); ctx.stroke();
  const spot = (u, rx, ry, t, D) => { const p = sh(at(u, 0, HB, D)); for (const [g, al] of [[1.16, 0.2], [1, 0.26]]) { ctx.fillStyle = `rgba(22,15,5,${al})`; ctx.beginPath(); ctx.ellipse(p[0], p[1], rx * g, ry * g, t, 0, TAU); ctx.fill(); } }; spot(-SH.gaster.c * L, grx, gry, t2, G); spot(SH.thorax.c * L, SH.thorax.rx * L * 1.1, SH.thorax.ry * L * 1.2, t1, F); spot(SH.head.c * L, SH.head.rx * L, SH.head.ry * L, t1, F);
  for (const [o, col, m] of [[0, '#1a140d', 1], [-1, 'rgba(176,142,92,0.62)', 0.32]]) for (const [w, i] of [[0.054, 0], [0.036, 1], [0.02, 2]]) { ctx.strokeStyle = col; ctx.lineWidth = w * L * m; ctx.beginPath(); for (const q of legs) { const p = P(q[i]); const r = P(q[i + 1]); ctx.moveTo(p[0] + o * 0.007 * L, p[1] + o * 0.011 * L); ctx.lineTo(r[0] + o * 0.007 * L, r[1] + o * 0.011 * L); } ctx.stroke(); }
  const part = (p, t, k, fn) => { ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(t); ctx.scale(k, 1); fn(); ctx.restore(); };
  part(C, t2, k2, () => parts.gaster(ctx, L, false, grx, gry, selected, s)); part(M, t1, k1, () => { parts.front(ctx, L, false, SH); parts.antennae(ctx, L, ap, SH); });
  // 圓鼓鼓的光：左上亮點、下緣反光。用畫面的方向，朝哪邊都一致
  const ball = (p, t, rx, ry, k) => {
    ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(t); ctx.beginPath(); ctx.ellipse(0, 0, rx * 0.985, ry * 0.985, 0, 0, TAU); ctx.clip(); ctx.rotate(-t); const R = rx * 1.3;
    let z = ctx.createRadialGradient(ry * 0.35, ry * 0.55, ry * 0.2, -ry * 0.1, -ry * 0.1, rx * 1.25); z.addColorStop(0, 'rgba(214,190,130,0)'); z.addColorStop(0.72, 'rgba(214,190,130,0)'); z.addColorStop(1, 'rgba(214,190,130,0.3)'); ctx.fillStyle = z; ctx.fillRect(-R, -R, 2 * R, 2 * R);
    z = ctx.createRadialGradient(-ry * 0.32, -ry * 0.42, 0, -ry * 0.32, -ry * 0.42, ry * 0.85); z.addColorStop(0, `rgba(255,240,205,${k})`); z.addColorStop(0.28, `rgba(236,200,130,${k * 0.42})`); z.addColorStop(1, 'rgba(236,200,130,0)'); ctx.fillStyle = z; ctx.fillRect(-R, -R, 2 * R, 2 * R); ctx.restore();
  };
  ball(C, t2, grx * k2, gry, 0.72); const c = cos(t1); const n = sin(t1); for (const q of [SH.thorax, SH.head]) ball([M[0] + c * q.c * L * k1, M[1] + n * q.c * L * k1], t1, q.rx * L * k1, q.ry * L, 0.5);
}
