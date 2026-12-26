// 葉巢的畫面：盒子、枝條、散落的葉子、縫好的房間與絲。全部用程式畫，沒有圖檔。
// 形狀來自 leafnest.js，和尋路用的是同一份，所以看到的房間就是走得到的房間。
import { drawSoilNest, gardenLevel } from './soildraw.js';
import { HOME_BOX, LEAF_BOX, PIPE_HALF, endsOf, isOuter, nestOf, tubeEnd, roleName, doorLine, isBuilt, openDoors, pipeLine, pipePoly, placed, reach, refOf, roomPoly, roomRole } from './leafnest.js';
import { gateOf, turnPoly, TURN_R } from './geometry.js';
import { WORLD } from './config.js';
import { fnv1a } from './util.js';

const O = WORLD.outworld; const TAU = Math.PI * 2; const { sin, cos, max, min, floor, abs, sqrt } = Math;
const FONT = '-apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif';
// 葉子的顏色：青綠到枯黃
const TONES = [['#7fa24a', '#4f7430'], ['#8fae52', '#5d8036'], ['#6f9545', '#44682b'], ['#a3b25a', '#74803a'], ['#b9a65a', '#86703a'], ['#a98a54', '#735a33']];
const rng = (seed) => { let t = seed >>> 0; return () => { t += 0x6D2B79F5; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; }; };
const seedOf = (text) => parseInt(fnv1a(text), 16);

// 一片葉子：葉脈、亮面與影子。stem 有沒有葉柄
function drawLeaf(ctx, p, stem = false, shadow = true) {
  const { L, W } = p; const c = TONES[p.tone]; const bend = p.bend * W;
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.a);
  const path = (dx, dy) => { ctx.beginPath(); ctx.moveTo(-L / 2 + dx, dy); ctx.bezierCurveTo(-L * 0.28 + dx, -W * 0.72 + bend + dy, L * 0.2 + dx, -W * 0.6 + bend + dy, L / 2 + dx, dy); ctx.bezierCurveTo(L * 0.2 + dx, W * 0.6 + bend + dy, -L * 0.28 + dx, W * 0.72 + bend + dy, -L / 2 + dx, dy); };
  const sx = cos(-p.a) * 0.5 - sin(-p.a) * 0.9; const sy = sin(-p.a) * 0.5 + cos(-p.a) * 0.9;
  if (shadow) { ctx.fillStyle = 'rgba(50,34,10,0.28)'; path(sx, sy); ctx.fill(); }
  const g = ctx.createLinearGradient(0, -W / 2, 0, W / 2); g.addColorStop(0, c[0]); g.addColorStop(0.5, c[0]); g.addColorStop(1, c[1]); ctx.fillStyle = g; path(0, 0); ctx.fill();
  ctx.strokeStyle = 'rgba(48,62,22,0.55)'; ctx.lineWidth = 0.2; ctx.stroke();
  ctx.strokeStyle = 'rgba(245,240,190,0.55)'; ctx.lineWidth = 0.32; ctx.beginPath(); ctx.moveTo(-L * 0.47, 0); ctx.quadraticCurveTo(0, bend * 0.9, L * 0.47, 0); ctx.stroke();
  ctx.strokeStyle = 'rgba(245,240,190,0.4)'; ctx.lineWidth = 0.14; ctx.beginPath();
  for (let i = -3; i <= 3; i++) { const w = 0.36 * (1 - abs(i) * 0.13); for (const s of [-1, 1]) { ctx.moveTo(i * L * 0.12, bend * 0.4); ctx.quadraticCurveTo(i * L * 0.12 + L * 0.06, s * W * w * 0.5 + bend * 0.4, i * L * 0.12 + L * 0.12, s * W * w + bend * 0.4); } }
  ctx.stroke();
  if (stem) { ctx.strokeStyle = c[1]; ctx.lineWidth = 0.5; ctx.beginPath(); ctx.moveTo(-L / 2, 0); ctx.lineTo(-L / 2 - 1.8, 0.3); ctx.stroke(); }
  ctx.restore();
}

function twig(ctx, pts, w) {
  const go = (dx, dy, lw, col) => { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(pts[0][0] + dx, pts[0][1] + dy); for (let i = 1; i < pts.length - 1; i++) { ctx.quadraticCurveTo(pts[i][0] + dx, pts[i][1] + dy, (pts[i][0] + pts[i + 1][0]) / 2 + dx, (pts[i][1] + pts[i + 1][1]) / 2 + dy); } const e = pts[pts.length - 1]; ctx.lineTo(e[0] + dx, e[1] + dy); ctx.stroke(); };
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  go(0.9, 1.6, w, 'rgba(50,30,10,0.25)'); go(0, 0, w, '#6b4a28'); go(-w * 0.06, -w * 0.12, w * 0.62, '#8f6a3f'); go(-w * 0.1, -w * 0.28, w * 0.16, 'rgba(214,176,120,0.6)');
}

// 一條絲：許多很細的線。strands 先算好位置，畫的時候一次描完
function strands(ctx, list, alpha) {
  ctx.lineCap = 'round';
  for (const [w, part] of [[0.13, 0], [0.22, 1]]) {
    ctx.strokeStyle = `rgba(255,254,246,${alpha * (part ? 1 : 0.75)})`; ctx.lineWidth = w; ctx.beginPath();
    list.forEach(([x0, y0, x1, y1, qx, qy], i) => { if (i % 2 === part) { ctx.moveTo(x0, y0); ctx.quadraticCurveTo(qx, qy, x1, y1); } }); ctx.stroke();
  }
}
const cloud = (r, x, y, rx, ry, n, len) => Array.from({ length: n }, () => { const t = r() * TAU; const d = sqrt(r()); const u = r() * TAU; const L = len * (0.5 + r()) / 2; const px = x + cos(t) * d * rx; const py = y + sin(t) * d * ry; return [px - cos(u) * L, py - sin(u) * L, px + cos(u) * L, py + sin(u) * L, px + (r() - 0.5) * 2, py + (r() - 0.5) * 2]; });

// ---------- 每一窩的細節：由代號決定，算一次就記住 ----------
const cache = new Map();
// 原本筆直的入口：從盒子原本的開口到第一間
function oldWay(leaf, p) {
  if (!leaf.tube) return { ...pipeLine(leaf, p), gate: LEAF_BOX[leaf.side].gate }; const H = HOME_BOX[leaf.side]; const off = leaf.off || [0, 0]; const [dx, dy] = H.dir; const gate = [H.gate[0] + off[0], isOuter(leaf.side) ? leaf.gate : H.gate[1] + off[1]]; const q = leaf.rooms[p.b]; const back = dx ? q.rx : q.ry;
  return { t: Math.atan2(dy, dx), gate, mouth: dx ? [q.c[0] - dx * back, gate[1]] : [gate[0], q.c[1] - dy * back] };
}
const skipWay = (leaf, p) => p.a < 0 && !!leaf.tube;
const endKey = (leaf) => (leaf.tube ? (leaf.site ? `${leaf.tube.b.w}` : 'T') : '');
export function detailOf(leaf) {
  const B = LEAF_BOX[leaf.side]; const id = `${leaf.sig}@${B.x0},${B.y0}|${endKey(leaf)}${leaf.turn ? 't' : ''}`; let D = cache.get(id); if (D) return D;
  const r = rng(seedOf(leaf.sig)); const W = B.x1 - B.x0; const H = B.y1 - B.y0;
  const mk = (x, y, a, L, wd, tone) => ({ x, y, a, L, W: wd, tone, bend: (r() - 0.5) * 0.5 });
  D = { grit: [], twigs: [], loose: [], rooms: [], pipes: [] };
  for (let i = 0; i < 700; i++) D.grit.push([B.x0 + r() * W, B.y0 + r() * H, 0.15 + r() * 0.35, r() < 0.5]);
  // 一根主枝橫過盒子，幾根分枝
  const flip = r() < 0.5; const Y = (u) => B.y0 + H * (flip ? 1 - u : u); const main = [[B.x0 + 3, Y(0.8 + r() * 0.1)], [B.x0 + W * 0.26, Y(0.66 + r() * 0.08)], [B.x0 + W * 0.5, Y(0.5 + r() * 0.1)], [B.x0 + W * 0.74, Y(0.36 + r() * 0.1)], [B.x1 - 5, Y(0.14 + r() * 0.1)]];
  D.twigs.push([main, 3.4]);
  for (const [i, up, w] of [[1, 1, 2.1], [2, -1, 2.3], [2, 1, 1.9], [3, -1, 2.0]]) { const p = main[i]; const l = H * (0.26 + r() * 0.14); const s = up * (flip ? 1 : -1); const dx = (r() - 0.35) * 26; D.twigs.push([[p, [p[0] + dx * 0.2, p[1] + s * l * 0.4], [p[0] + dx * 0.7, p[1] + s * l * 0.75], [p[0] + dx, max(B.y0 + 6, min(B.y1 - 6, p[1] + s * l))]], w]); }
  // 還沒用到的葉子
  for (let t = 0; t < 600 && D.loose.length < 34; t++) { const x = B.x0 + 12 + r() * (W - 24); const y = B.y0 + 10 + r() * (H - 20); if (D.loose.every((q) => (q.x - x) ** 2 + (q.y - y) ** 2 > 19 ** 2)) D.loose.push(mk(x, y, r() * TAU, 16 + r() * 4, 7.6 + r() * 1.6, floor(r() * 6))); }
  leaf.rooms.forEach((q, i) => {
    // 牆：外圈和內圈兩層葉子，順著牆的方向疊起來。d 是離通道口的角度，縫的時候由近到遠
    const p = leaf.pipes.find((x) => x.b === i); const from = pipeLine(leaf, p).t + Math.PI; const n = Math.round(Math.PI * (q.rx + q.ry) / 6.4); const wall = [];
    for (const ring of [0, 1]) for (let k = 0; k < n; k++) {
      const t = ((k + ring * 0.5) / n) * TAU; const R = reach(q, t); const x = cos(t) * R; const y = sin(t) * R; const ang = Math.atan2(q.ry * q.ry * x, -q.rx * q.rx * y); const o = ring ? 2 : 4.2; const nx = x / (q.rx * q.rx); const ny = y / (q.ry * q.ry); const nl = sqrt(nx * nx + ny * ny);
      let d = ((t - from) % TAU + TAU) % TAU; if (d > Math.PI) d -= TAU;
      wall.push({ ...mk(q.c[0] + x + nx / nl * o, q.c[1] + y + ny / nl * o, ang + (r() - 0.5) * 0.5, 14 + r() * 4, 6.6 + r() * 1.8, floor(r() * 6)), at: abs(d) / Math.PI, ring, ox: nx / nl, oy: ny / nl });
    }
    const seam = []; for (let k = 0; k < 130; k++) { const t = r() * TAU; const R = reach(q, t); const x = q.c[0] + cos(t) * R; const y = q.c[1] + sin(t) * R; const u = t + (r() - 0.5) * 1.5; const l = 2 + r() * 3.2; let d = ((t - from) % TAU + TAU) % TAU; if (d > Math.PI) d -= TAU; seam.push({ at: abs(d) / Math.PI, s: [x - cos(u) * 0.8, y - sin(u) * 0.8, x + cos(u) * l, y + sin(u) * l, x + cos(u) * l * 0.5, y + sin(u) * l * 0.5] }); }
    const bits = Array.from({ length: 60 }, () => { const t = r() * TAU; const d = sqrt(r()) * 0.9; return [q.c[0] + cos(t) * q.rx * d, q.c[1] + sin(t) * q.ry * d, r() * 3, 0.6 + r(), 0.2 + r() * 0.2, r() < 0.6]; });
    D.rooms.push({ wall, seam, bits, web: cloud(r, q.c[0], q.c[1], q.rx * 0.95, q.ry * 0.95, 56, 9) });
  });
  leaf.pipes.forEach((p) => {
    const L = p.a < 0 ? oldWay(leaf, p) : pipeLine(leaf, p); const c = cos(L.t); const s = sin(L.t); const A = p.a < 0 ? L.gate : L.m0; const Z = p.a < 0 ? L.mouth : L.m1; const len = sqrt((Z[0] - A[0]) ** 2 + (Z[1] - A[1]) ** 2); const list = []; const web = [];
    if (p.a >= 0) for (const u of [0.25, 0.75]) for (const m of [-1, 1]) list.push(mk(A[0] + (Z[0] - A[0]) * u - s * m * 7, A[1] + (Z[1] - A[1]) * u + c * m * 7, L.t + (r() - 0.5) * 0.5, 10 + r() * 3, 5.2, floor(r() * 6)));
    for (let u = 0; u <= len; u += 3) web.push(...cloud(r, A[0] + c * u, A[1] + s * u, 4.6, 4.6, 8, 6));
    D.pipes.push({ leaves: list, web });
  });
  plan(leaf, D);
  if (cache.size > 12) cache.clear();
  cache.set(id, D); return D;
}

// 葉緣離中線多遠（mm）：u 是沿葉長的位置，side 是哪一側
export function leafEdge(p, u, side) { const s = max(0.06, min(0.94, u / p.L + 0.5)); return 3 * s * (1 - s) * (0.66 * p.W + side * p.bend * p.W); }

// 縫第一間時，牆上每一片葉子從哪一片散落的葉子拖過來。由代號決定，重開後也一樣。
// 靠近入口的那幾片外面站不下工蟻，也一開工就會縫到，所以不從外面拖（D.plan 沒有這一片），改由裡面的工蟻拉
function plan(leaf, D) {
  const q = leaf.rooms[0]; const B = LEAF_BOX[leaf.side]; const wall = D.rooms[0].wall; const HP = Math.PI / 2;
  D.from0 = oldWay(leaf, leaf.pipes.find((p) => p.b === 0)).t + Math.PI; D.plan = {}; D.used = new Set();
  const wrap = (a) => (((a + Math.PI) % TAU) + TAU) % TAU - Math.PI; const rel = (x, y) => wrap(Math.atan2(y - q.c[1], x - q.c[0]) - D.from0);
  // 三隻工蟻站在葉子這一側時，身體都在盒子裡面
  const fits = (p, h) => [-5.2, 0, 5.2].every((u) => [5, 9.6].every((d) => { const x = p.x + cos(h + HP) * u - cos(h) * d; const y = p.y + sin(h + HP) * u - sin(h) * d; return x > B.x0 + 4.2 && x < B.x1 - 4.2 && y > B.y0 + 4.2 && y < B.y1 - 4.2; }));
  const free = D.loose.map((p, i) => ({ p, i, d: rel(p.x, p.y), r: sqrt((p.x - q.c[0]) ** 2 + (p.y - q.c[1]) ** 2) })).filter(({ p }) => ((p.x - q.c[0]) / (q.rx + 13)) ** 2 + ((p.y - q.c[1]) / (q.ry + 13)) ** 2 > 1);
  wall.map((p, j) => ({ p, j })).sort((a, b) => a.p.at - b.p.at).forEach(({ p, j }) => {
    const inward = Math.atan2(-p.oy, -p.ox); const side = abs(wrap(p.a - HP - inward)) < HP ? 1 : -1; if (p.at < 0.28 || !fits(p, p.a - side * HP)) return;
    const d = rel(p.x, p.y); let best = null;
    for (const f of free) { if (D.used.has(f.i) || !fits(f.p, f.p.a - side * HP)) continue; const cost = abs(f.d - d) * 26 + f.r * 0.5 + (f.d * d < 0 && abs(f.d) + abs(d) < 5 ? 60 : 0); if (!best || cost < best.cost) best = { f, cost }; }
    if (!best) return;
    D.used.add(best.f.i); Object.assign(D.loose[best.f.i], { L: p.L, W: p.W, tone: p.tone, bend: p.bend });      // 地上那一片和縫到牆上的是同一片
    D.plan[j] = { x: best.f.p.x, y: best.f.p.y, a: best.f.p.a, L: best.f.p.L, W: best.f.p.W, i: best.f.i, side };
  });
  // 被通道蓋住的葉子不必拉
  leaf.rooms.forEach((r, i) => { const near = leaf.pipes.filter((p) => (p.b === i || p.a === i) && !skipWay(leaf, p)); const e = leaf.tube && leaf.tube.b.R === i && tubeEnd(leaf, leaf.tube.b); D.rooms[i].wall.forEach((p) => { p.covered = near.some((k) => k.b <= i && inBand(leaf, k, p.x, p.y, PIPE_HALF + 1.5)) || (!!e && onWay(e, p.x, p.y, PIPE_HALF + 1.5)); }); });
}
const onWay = (e, x, y, w) => { const c = cos(e.t); const s = sin(e.t); const u = (x - e.m[0]) * c + (y - e.m[1]) * s; return u > -4 && u < sqrt((e.P[0] - e.m[0]) ** 2 + (e.P[1] - e.m[1]) ** 2) + 4 && abs(-(x - e.m[0]) * s + (y - e.m[1]) * c) < w; };
function inBand(leaf, p, x, y, w) { const L = pipeLine(leaf, p); const c = cos(L.t); const s = sin(L.t); const A = p.a < 0 ? LEAF_BOX[leaf.side].gate : L.m0; const Z = p.a < 0 ? L.mouth : L.m1; const u = (x - A[0]) * c + (y - A[1]) * s; const v = -(x - A[0]) * s + (y - A[1]) * c; return u > -4 && u < sqrt((Z[0] - A[0]) ** 2 + (Z[1] - A[1]) ** 2) + 4 && abs(v) < w; }

const trace = (ctx, P) => { P.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); };

// 盒子的影子、地面、枝條與散落的葉子（used：已經縫或正在縫的房間附近不放）
function drawGround(ctx, leaf, D, s, dpr) {
  const B = LEAF_BOX[leaf.side]; const W = B.x1 - B.x0; const H = B.y1 - B.y0;
  if (dpr) {
    ctx.save(); const OFF = 4000 / s; ctx.shadowColor = 'rgba(20,10,0,0.4)'; ctx.shadowBlur = min(60, 8 * s * dpr); ctx.shadowOffsetX = (OFF + 2.5) * s * dpr; ctx.shadowOffsetY = 6 * s * dpr; ctx.fillStyle = '#000'; ctx.fillRect(B.x0 - OFF, B.y0, W, H); ctx.restore();
  }
  const g = ctx.createLinearGradient(B.x0, B.y0, B.x1, B.y1); g.addColorStop(0, '#d8cdb2'); g.addColorStop(0.3, '#e9e0ca'); g.addColorStop(1, '#ddd2b8'); ctx.fillStyle = g; ctx.fillRect(B.x0, B.y0, W, H);
  for (const dark of [true, false]) { ctx.fillStyle = dark ? 'rgba(120,98,60,0.16)' : 'rgba(255,252,240,0.45)'; ctx.beginPath(); for (const [x, y, r, k] of D.grit) if (k === dark) { ctx.moveTo(x + r, y); ctx.arc(x, y, r, 0, TAU); } ctx.fill(); }
  ctx.fillStyle = 'rgba(60,40,15,0.16)'; ctx.fillRect(B.x0, B.y0, W, 3.2); ctx.fillRect(B.x0, B.y0, 3, H);
  ctx.save(); ctx.beginPath(); ctx.rect(B.x0, B.y0, W, H); ctx.clip();
  for (const [p, w] of D.twigs) twig(ctx, p, w);
  const n = leaf.built + (leaf.site ? 1 : 0); const away = (q, k) => leaf.rooms.slice(0, n).every((o) => ((q.x - o.c[0]) / (o.rx + k)) ** 2 + ((q.y - o.c[1]) / (o.ry + k)) ** 2 > 1);
  D.loose.forEach((q, i) => { if (!D.used.has(i) && away(q, 13)) drawLeaf(ctx, q, true); });   // 要拖去縫第一間的另外畫（它們會被搬走）
  ctx.restore();
}

// 房間的牆：share 之前的葉子才畫（1 = 整圈）
// 工蟻走的地面不蓋葉子：畫葉子以前先把房間和通道的範圍挖掉
// rim：正在縫的那一間要離地面多遠才開始蓋（咬在嘴邊的葉子可以搭在白色的邊上）
function offFloor(ctx, leaf, D, i, rim = 1.1) {
  const B = LEAF_BOX[leaf.side]; const key = `${leaf.built}|${i}`; const M = rim === 1.1 ? 'mask' : 'maskIn';
  if (!D[M] || D[M].key !== key) {
    const out = []; const q = leaf.rooms[i]; const around = (P) => { const m = new Path2D(); m.rect(B.x0 - 20, B.y0 - 20, B.x1 - B.x0 + 40, B.y1 - B.y0 + 40); P.forEach(([x, y], k) => (k ? m.lineTo(x, y) : m.moveTo(x, y))); m.closePath(); out.push(m); };
    for (let k = 0; k <= max(i, leaf.built - 1); k++) if (sqrt((leaf.rooms[k].c[0] - q.c[0]) ** 2 + (leaf.rooms[k].c[1] - q.c[1]) ** 2) < 78) around(roomPoly(leaf.rooms[k], k === i ? rim : 1.1));
    if (leaf.tube && leaf.tube.b.R === i) { const e = tubeEnd(leaf, leaf.tube.b); const c = cos(e.t); const s = sin(e.t); const h = PIPE_HALF + 1.1; around([[e.m[0] - c * 3 + s * h, e.m[1] - s * 3 - c * h], [e.P[0] + s * h, e.P[1] - c * h], [e.P[0] - s * h, e.P[1] + c * h], [e.m[0] - c * 3 - s * h, e.m[1] - s * 3 + c * h]]); around(turnPoly(e.P, TURN_R + 1.1)); }
    for (const p of leaf.pipes) if (p.b <= i && (p.b === i || p.a === i) && !skipWay(leaf, p)) {
      const L = pipeLine(leaf, p); const c = cos(L.t); const s = sin(L.t); const h = PIPE_HALF + 1.1; const A = p.a < 0 ? LEAF_BOX[leaf.side].gate : L.m0; const Z = p.a < 0 ? L.mouth : L.m1;
      around([[A[0] - c * 3 + s * h, A[1] - s * 3 - c * h], [Z[0] + c * 3 + s * h, Z[1] + s * 3 - c * h], [Z[0] + c * 3 - s * h, Z[1] + s * 3 + c * h], [A[0] - c * 3 - s * h, A[1] - s * 3 + c * h]]);
    }
    D[M] = { key, out };
  }
  for (const m of D[M].out) ctx.clip(m, 'evenodd');
}
const drawWall = (ctx, D, i, share) => { for (const p of D.rooms[i].wall) if (p.at <= share) drawLeaf(ctx, p); };

// 絲做的地面：房間與通道連成一片，再疊上絲
function drawFloor(ctx, leaf, D, rooms, pipes, alpha = 1) {
  const shape = (grow, col, dx = 0, dy = 0) => {
    ctx.save(); ctx.translate(dx, dy); ctx.fillStyle = col; ctx.beginPath();
    for (const i of rooms) trace(ctx, roomPoly(leaf.rooms[i], grow));
    ctx.fill(); ctx.strokeStyle = col; ctx.lineCap = 'butt';
    for (const k of pipes) { const p = leaf.pipes[k]; const [a, b, c, d] = pipePoly(leaf, p); ctx.lineWidth = 2 * PIPE_HALF + grow * 2; ctx.beginPath(); ctx.moveTo((a[0] + d[0]) / 2, (a[1] + d[1]) / 2); ctx.lineTo((b[0] + c[0]) / 2, (b[1] + c[1]) / 2); ctx.stroke(); }
    ctx.restore();
  };
  ctx.save(); ctx.globalAlpha *= alpha;
  shape(1.1, 'rgba(255,253,243,0.9)'); shape(0, '#8d7a58'); shape(-0.9, '#c9b78f', 0.7, 1.2); shape(-1.9, '#ddcda8', 1, 1.7);
  for (const i of rooms) { const q = D.rooms[i]; for (const dark of [true, false]) { ctx.fillStyle = dark ? 'rgba(104,78,40,0.28)' : 'rgba(255,250,232,0.5)'; for (const [x, y, r, w, h, k] of q.bits) if (k === dark) { ctx.save(); ctx.translate(x, y); ctx.rotate(r); ctx.fillRect(-w / 2, -h / 2, w, h); ctx.restore(); } } strands(ctx, q.web, 0.34); }
  for (const k of pipes) strands(ctx, D.pipes[k].web, 0.42);
  ctx.restore();
}
const drawSeams = (ctx, D, i, share) => strands(ctx, D.rooms[i].seam.filter((q) => q.at <= share).map((q) => q.s), 0.75);

// 盒子上緣的亮邊
function drawRim(ctx, leaf) {
  const B = LEAF_BOX[leaf.side]; const W = B.x1 - B.x0; const H = B.y1 - B.y0; const [gx, gy] = B.gate; const e = leaf.side === 'e';
  for (const [w, o, c] of [[1.5, 0.7, 'rgba(236,250,255,0.92)'], [0.5, 1.8, 'rgba(60,90,104,0.45)']]) { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.strokeRect(B.x0 + o, B.y0 + o, W - 2 * o, H - 2 * o); }
  // 入口的開口（有彎管的由 drawDoors 畫）
  if (leaf.tube) return; const [dx, dy] = B.dir; ctx.fillStyle = '#d3c7af'; const u = 3.2;
  if (dx) ctx.fillRect(dx > 0 ? gx - 0.2 : gx - u + 0.2, gy - PIPE_HALF, u, 2 * PIPE_HALF); else ctx.fillRect(gx - PIPE_HALF, dy > 0 ? gy - 0.2 : gy - u + 0.2, 2 * PIPE_HALF, u);
}

// 一段透明管：從 (x0, y0) 到 (x1, y1)，直的或橫的。兩端有接頭
function clearPipe(ctx, x0, y0, x1, y1, over = 1.4) {
  const h = PIPE_HALF; const e = y0 === y1; const a = min(e ? x0 : y0, e ? x1 : y1); const b = max(e ? x0 : y0, e ? x1 : y1); const m = e ? y0 : x0;
  const R = (u0, v0, u1, v1) => (e ? ctx.fillRect(u0, m + v0, u1 - u0, v1 - v0) : ctx.fillRect(m + v0, u0, v1 - v0, u1 - u0));
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; R(a, h + 0.6, b, h + 3.4);
  ctx.fillStyle = '#cbbfa6'; R(a - over, -h, b + over, h);
  ctx.fillStyle = 'rgba(40,30,15,0.2)'; R(a - over, -h, b + over, -h + 1.3);
  ctx.fillStyle = 'rgba(232,248,254,0.92)'; R(a, -h - 1.2, b, -h); R(a, h, b, h + 1.2);
  ctx.fillStyle = 'rgba(150,180,192,0.95)'; for (const u of [a, b - 1.6]) { R(u, -h - 2.2, u + 1.6, -h - 0.2); R(u, h + 0.2, u + 1.6, h + 2.2); }
}
// 彎管的中心線：在每一個轉折之間畫圓滑的曲線
export function tubePath(ctx, pts) { ctx.beginPath(); ctx.moveTo(...pts[0]); for (let i = 1; i < pts.length - 1; i++) { const e = i === pts.length - 2 ? pts[i + 1] : [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2]; ctx.quadraticCurveTo(...pts[i], ...e); } if (pts.length === 2) ctx.lineTo(...pts[1]); }
export function bentPipe(ctx, pts, ghost = false) {
  const h = PIPE_HALF; ctx.save(); ctx.lineCap = 'butt'; ctx.lineJoin = 'round'; const st = (w, c, dx = 0, dy = 0) => { ctx.save(); ctx.translate(dx, dy); ctx.lineWidth = w; ctx.strokeStyle = c; tubePath(ctx, pts); ctx.stroke(); ctx.restore(); };
  if (ghost) { st(2 * h + 3, 'rgba(255,214,96,0.35)'); ctx.setLineDash([5, 3.4]); st(2 * h, 'rgba(255,248,220,0.8)'); ctx.restore(); return; }
  st(2 * h + 2.4, 'rgba(50,28,5,0.3)', 1, 2.6); st(2 * h + 3, 'rgba(232,248,254,0.95)'); st(2 * h, '#cbbfa6'); st(2 * h - 2.2, '#d5cab2', 0, 0.8); st(0.9, 'rgba(255,255,255,0.75)', -h * 0.42, -h * 0.42); ctx.restore();
}
// 覓食區到葉巢的透明管
export function drawLeafLink(ctx, side, tube = null) {
  if (tube) { const P = tube.pts; if (P.length === 2 && (P[0][0] === P[1][0] || P[0][1] === P[1][1])) clearPipe(ctx, ...P[0], ...P[1], O.wall); else bentPipe(ctx, P); return; }
  const [gx, gy] = LEAF_BOX[side].gate; const g = gateOf(side); clearPipe(ctx, g.x + g.dx * O.wall, g.y + g.dy * O.wall, gx, gy, O.wall); }

// 開口到房間的一段：工蟻縫的通道，兩旁是葉子。e：{ m 接到房間的地方, P 牆內轉彎的地方, w 牆上的開口, t 方向 }；lite：手指正在拖，只畫地面
function drawWay(ctx, nest, e, seed, lite) {
  const h = PIPE_HALF; const c = cos(e.t); const s = sin(e.t); const B = LEAF_BOX[nest.side]; const len = sqrt((e.P[0] - e.m[0]) ** 2 + (e.P[1] - e.m[1]) ** 2); const from = [e.m[0] - c * 4, e.m[1] - s * 4];
  ctx.save(); ctx.beginPath(); ctx.rect(B.x0, B.y0, B.x1 - B.x0, B.y1 - B.y0); ctx.clip(); ctx.lineCap = 'butt'; ctx.lineJoin = 'round';
  const shape = (grow, col, dx = 0, dy = 0) => { ctx.save(); ctx.translate(dx, dy); ctx.strokeStyle = ctx.fillStyle = col; ctx.lineWidth = 2 * h + grow * 2; ctx.beginPath(); ctx.moveTo(...from); ctx.lineTo(...e.P); ctx.stroke(); ctx.beginPath(); ctx.moveTo(...e.P); ctx.lineTo(...e.w); ctx.stroke(); ctx.beginPath(); turnPoly(e.P, TURN_R + grow).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.fill(); ctx.restore(); };
  if (nest.kind === 'soil') { if (lite) shape(0, '#80603f'); ctx.restore(); return; }                    // 土巢的通道和房間一起畫在底圖上
  if (!lite) {
    const r = rng(seedOf(seed)); ctx.save(); ctx.beginPath(); ctx.rect(B.x0 + 1, B.y0 + 1, B.x1 - B.x0 - 2, B.y1 - B.y0 - 2); ctx.clip();
    for (let u = 4; u < len - 1; u += 7.5) for (const m of [-1, 1]) drawLeaf(ctx, { x: e.m[0] + c * u - s * m * 7.4, y: e.m[1] + s * u + c * m * 7.4, a: e.t + (r() - 0.5) * 0.5, L: 11 + r() * 3, W: 5.6, tone: floor(r() * 6), bend: (r() - 0.5) * 0.5 });
    for (let k = 0; k < 9; k++) { const a = k / 9 * TAU; if (cos(a) * (e.m[0] - e.P[0]) + sin(a) * (e.m[1] - e.P[1]) > 0.4 * len) continue; drawLeaf(ctx, { x: e.P[0] + cos(a) * (TURN_R + 2.6), y: e.P[1] + sin(a) * (TURN_R + 2.6), a: a + 1.57 + (r() - 0.5) * 0.5, L: 11 + r() * 3, W: 5.8, tone: floor(r() * 6), bend: (r() - 0.5) * 0.5 }); }
    ctx.restore();
  }
  shape(1.1, 'rgba(255,253,243,0.9)'); shape(0, '#8d7a58'); shape(-0.9, '#c9b78f', 0.7, 1.2); shape(-1.9, '#ddcda8', 1, 1.7);
  if (!lite) { const r = rng(seedOf(seed + '|web')); const web = []; for (let u = -4; u <= len; u += 3) web.push(...cloud(r, e.m[0] + c * u, e.m[1] + s * u, 4.6, 4.6, 8, 6)); web.push(...cloud(r, e.P[0], e.P[1], 6, 6, 18, 6)); strands(ctx, web, 0.42); }
  ctx.restore();
}
// 牆上的開口
function drawPort(ctx, [x, y], [dx, dy], col = '#d3c7af', deep = 3.2) { ctx.fillStyle = col; const h = PIPE_HALF; if (dx) ctx.fillRect(dx > 0 ? x - deep + 0.2 : x - 0.2, y - h, deep, 2 * h); else ctx.fillRect(x - h, dy > 0 ? y - deep + 0.2 : y - 0.2, 2 * h, deep); }

// 相鄰兩座打通的短管，和兩邊工蟻縫出來的通道
export function drawDoors(ctx, leaf, lite = false) {
  for (const d of openDoors(leaf)) {
    const L = doorLine(leaf, d); const [w0, w1] = L.wall; const ends = [L.a, L.b].filter((e) => isBuilt(leaf, e.R));      // 外側的巢還是空盒子時，只有短管
    const bore = L.axis === 'h' ? [[w0, d.t], [w1, d.t]] : [[d.t, w0], [d.t, w1]]; clearPipe(ctx, ...bore[0], ...bore[1], 2.4);
    for (const e of ends) { const W = e.P[L.axis === 'h' ? 0 : 1] < w0 ? w0 : w1; drawWay(ctx, nestOf(leaf, e.R), { ...e, w: L.axis === 'h' ? [W, e.P[1]] : [e.P[0], W] }, `${d.a}|${d.b}|${e.R}|${d.t}`, lite); }
  }
}
// 第 n 座身上，彎管的開口和裡面那一段通道
export function drawEnds(ctx, leaf, n, lite = false) {
  const nest = leaf.nests[n]; const B = LEAF_BOX[nest.side]; for (const e of endsOf(leaf, n)) { if (nest.kind !== 'soil') drawPort(ctx, e.w, e.d); if (isBuilt(leaf, refOf(n, e.i))) drawWay(ctx, nest, e, `${nest.id || nest.sig}|${e.i}|${Math.round(e.w[0] - B.x0)}|${Math.round(e.w[1] - B.y0)}`, lite); }
}
// 所有接在一起的東西：到餵食區的管子、兩座之間的管子、打通的短管
export function drawLinks(ctx, leaf, lite = false) {
  const P = placed(leaf); for (const { nest } of P) if (!isOuter(nest.side) || nest.tube) drawLeafLink(ctx, nest.side, nest.tube); drawDoors(ctx, leaf, lite); for (const { n } of P) drawEnds(ctx, leaf, n, lite);
}

// 縫好的部分先畫成一張圖，拖曳、縮放時直接貼上，不必每次重畫幾百片葉子
const sheets = new Map();
const SHEET = 6;                         // 每 mm 幾個像素
const painted = (leaf) => { const n = leaf.built; const pipes = leaf.pipes.map((p, k) => (p.b < n && !skipWay(leaf, p) ? k : -1)).filter((k) => k >= 0); return { rooms: leaf.rooms.map((_, i) => i).filter((i) => i < n), pipes }; };
function paintBuilt(ctx, leaf, D, s) {
  drawGround(ctx, leaf, D, s, 0); const { rooms, pipes } = painted(leaf); const B = LEAF_BOX[leaf.side];
  ctx.save(); ctx.beginPath(); ctx.rect(B.x0, B.y0, B.x1 - B.x0, B.y1 - B.y0); ctx.clip();
  for (const k of pipes) for (const p of D.pipes[k].leaves) drawLeaf(ctx, p);
  for (const i of rooms) drawWall(ctx, D, i, 1);
  if (rooms.length) drawFloor(ctx, leaf, D, rooms, pipes);
  for (const i of rooms) drawSeams(ctx, D, i, 1);
  ctx.restore();
}
function sheetOf(leaf, D) {
  const B = LEAF_BOX[leaf.side]; const key = `${leaf.sig}@${B.x0},${B.y0}|${leaf.built}|${leaf.site}|${endKey(leaf)}${leaf.turn ? 't' : ''}`; const at = leaf.id || leaf.side; let q = sheets.get(at); if (q && q.key === key) return q.c;
  if (!q) { if (sheets.size > 6) sheets.clear(); q = { key: '', c: document.createElement('canvas') }; sheets.set(at, q); }
  const c = q.c; c.width = Math.ceil((B.x1 - B.x0) * SHEET); c.height = Math.ceil((B.y1 - B.y0) * SHEET);
  const g = c.getContext('2d'); g.setTransform(SHEET, 0, 0, SHEET, -B.x0 * SHEET, -B.y0 * SHEET); paintBuilt(g, leaf, D, SHEET); q.key = key; return c;
}

// 不動的部分。share：正在縫的那一間縫了幾成；fast：正在拖曳或縮放；mini：房間裡的縮小模型（只畫盒子本身）
// names：每一間寫什麼（null 不寫）
export function drawLeafNest(ctx, leaf, s, dpr, { names = null, share = 0, fast = false, mini = false } = {}) {
  if (leaf.kind === 'soil') { drawSoilNest(ctx, leaf, s, dpr, { names, mini }); return; }
  const D = detailOf(leaf); const B = LEAF_BOX[leaf.side]; const W = B.x1 - B.x0; const H = B.y1 - B.y0;
  if (!mini) { ctx.save(); const OFF = 4000 / s; ctx.shadowColor = 'rgba(20,10,0,0.4)'; ctx.shadowBlur = min(60, 8 * s * dpr); ctx.shadowOffsetX = (OFF + 2.5) * s * dpr; ctx.shadowOffsetY = 6 * s * dpr; ctx.fillStyle = '#000'; ctx.fillRect(B.x0 - OFF, B.y0, W, H); ctx.restore(); }
  if (fast || mini || s * dpr <= SHEET * 1.12) ctx.drawImage(sheetOf(leaf, D), B.x0, B.y0, W, H); else paintBuilt(ctx, leaf, D, s);
  if (leaf.site) {
    const i = leaf.built; const pipes = leaf.pipes.map((p, k) => (p.b === i && !skipWay(leaf, p) ? k : -1)).filter((k) => k >= 0);
    ctx.save(); ctx.beginPath(); ctx.rect(B.x0, B.y0, W, H); ctx.clip();
    if (share > 0.1) for (const k of pipes) for (const p of D.pipes[k].leaves) drawLeaf(ctx, p);
    share = floor(share * 40) / 40; ctx.save(); offFloor(ctx, leaf, D, i); drawWall(ctx, D, i, share); ctx.restore();
    if (mini && !leaf.built) for (const j in D.plan) if (D.rooms[0].wall[j].at > share) drawLeaf(ctx, D.loose[D.plan[j].i], true);
    drawFloor(ctx, leaf, D, [i], pipes, min(1, 0.25 + share * 1.4)); drawSeams(ctx, D, i, share); ctx.restore();
  }
  drawRim(ctx, leaf);
  if (names) {
    const fs = max(2.6, min(4.2, 10 / s)); ctx.font = `700 ${fs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'rgba(70,48,20,0.62)';
    if (leaf.kind === 'dark') ctx.fillStyle = 'rgba(52,34,12,0.75)'; names.forEach((text, i) => { const q = leaf.rooms[i]; ctx.fillText(text, q.c[0], q.c[1] - q.ry * 0.66); });
    ctx.textAlign = 'start'; ctx.textBaseline = 'top';
  }
}
// 蟻后巢裡面比較暗：越靠近巢壁越暗。打通的通道畫好之後再蓋上去
export function drawShade(ctx, leaf) {
  const B = LEAF_BOX[leaf.side]; const W = B.x1 - B.x0; const H = B.y1 - B.y0; const g = ctx.createRadialGradient(B.x0 + W / 2, B.y0 + H / 2, H * 0.2, B.x0 + W / 2, B.y0 + H / 2, W * 0.66);
  g.addColorStop(0, 'rgba(58,34,10,0.2)'); g.addColorStop(1, 'rgba(44,24,6,0.5)'); ctx.fillStyle = g; ctx.fillRect(B.x0, B.y0, W, H);
}
// 蟻后巢的蓋子。open：0 蓋著、1 完全打開（掀起來靠在離入口最遠的那一邊，只看得到邊緣）
export function drawLid(ctx, side, open = 0) {
  const B = LEAF_BOX[side]; const W = B.x1 - B.x0; const H = B.y1 - B.y0; const [dx, dy] = B.dir; const L = dx ? W : H; const k = max(0.03, cos(min(1, open) * TAU / 4)); const len = L * k + 1.5;
  ctx.save(); if (dx > 0) ctx.translate(B.x1, B.y0); else if (dx < 0) { ctx.translate(B.x0, B.y0); ctx.scale(-1, 1); } else if (dy > 0) { ctx.translate(B.x0, B.y1); ctx.transform(0, 1, 1, 0, 0, 0); } else { ctx.translate(B.x0, B.y0); ctx.transform(0, -1, 1, 0, 0, 0); }
  const V = dx ? H : W;                  // 現在的座標：-x 往入口的方向，y 沿著另一邊
  ctx.fillStyle = 'rgba(30,18,6,0.28)'; ctx.fillRect(-len + 1.2, 2.2, len + 1.4, V);
  const g = ctx.createLinearGradient(-len, 0, 0, 0); g.addColorStop(0, '#6f5230'); g.addColorStop(0.5, '#7d5f39'); g.addColorStop(1, '#5e4425'); ctx.fillStyle = g; ctx.fillRect(-len, 0, len + 1.2, V);
  if (k > 0.12) {
    // 木頭蓋子：木紋、邊框、把手和三片葉子的記號
    ctx.save(); ctx.scale(k, 1); ctx.strokeStyle = 'rgba(48,30,12,0.28)'; ctx.lineWidth = 0.7; ctx.beginPath(); for (let i = 1; i < 9; i++) { const y = V * i / 9; ctx.moveTo(-L + 3, y); ctx.bezierCurveTo(-L * 0.7, y + 3, -L * 0.35, y - 3, -3, y + 1); } ctx.stroke();
    ctx.strokeStyle = 'rgba(214,180,122,0.75)'; ctx.lineWidth = 1.6; ctx.strokeRect(-L + 5, 5, L - 10, V - 10);
    for (const [a, t] of [[-1.57, 1], [-0.5, 0], [-2.64, 3]]) drawLeaf(ctx, { x: -L / 2 + cos(a) * 15, y: V / 2 + 7 + sin(a) * 15, a, L: 27, W: 13, tone: t, bend: 0 });
    ctx.fillStyle = 'rgba(44,28,10,0.5)'; ctx.beginPath(); ctx.arc(-L + 13, V / 2, 4.4, 0, TAU); ctx.fill(); ctx.fillStyle = '#c9a469'; ctx.beginPath(); ctx.arc(-L + 13, V / 2 - 0.8, 3.7, 0, TAU); ctx.fill(); ctx.restore();
  }
  ctx.fillStyle = 'rgba(236,206,150,0.55)'; ctx.fillRect(-len, 0, len + 1.2, 0.8); ctx.fillStyle = 'rgba(30,18,6,0.4)'; ctx.fillRect(0.2, 0, 1, V);
  ctx.restore();
}
// 每一間寫什麼
export const roomNames = (leaf, n) => { const q = leaf.nests[n]; return q.rooms.slice(0, q.built + (q.site ? 1 : 0)).map((_, i) => roleName(roomRole(leaf, refOf(n, i)))); };
// 名稱、縫了幾片葉子改變時才需要重畫。shares：每一座正在縫的房間縫了幾成
export const leafKey = (leaf, shares = {}) => (leaf ? (leaf.nests.some((q) => q.kind === 'soil') ? 'G' + gardenLevel() : '') + placed(leaf).map(({ nest, n }) => `${nest.sig}${nest.off ? '@' + nest.off + (nest.tube ? `:${nest.tube.to}:${nest.tube.a.w}:${nest.tube.b.w}:${nest.tube.pts.length}` : '') + (nest.turn ? 't' : '') : ''}|${nest.built}|${nest.site ? floor((shares[n] || 0) * 40) : '-'}${nest.out ? 'x' : ''}`).join('/') + `|${leaf.queen}|${leaf.next}|${leaf.go}|${openDoors(leaf).length}` : '');

// 會動的葉子每一幀都要畫：先各畫成一張小圖，之後只貼圖；影子另外畫，轉向時方向才對
function sprite(p, stem, k) {
  const c = document.createElement('canvas'); const w = p.L + 6; const h = p.W * 1.6 + 2; c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
  const g = c.getContext('2d'); g.setTransform(k, 0, 0, k, (w / 2) * k, (h / 2) * k); drawLeaf(g, { ...p, x: 0, y: 0, a: 0 }, stem, false); return { c, w, h, k };
}
function moveLeaf(ctx, p, at, stem, k) {
  const id = stem ? 'sprS' : 'spr'; if (!p[id] || p[id].k !== k) p[id] = sprite(p, stem, k);
  const q = p[id]; const { L, W } = p; const b = p.bend * W; const lift = at.held ? 1.5 : 1;
  ctx.save(); if (at.alpha !== undefined) ctx.globalAlpha *= at.alpha; ctx.translate(at.x + 0.5 * lift, at.y + 0.9 * lift); ctx.rotate(at.a); ctx.fillStyle = 'rgba(50,34,10,0.28)';
  ctx.beginPath(); ctx.moveTo(-L / 2, 0); ctx.bezierCurveTo(-L * 0.28, -W * 0.72 + b, L * 0.2, -W * 0.6 + b, L / 2, 0); ctx.bezierCurveTo(L * 0.2, W * 0.6 + b, -L * 0.28, W * 0.72 + b, -L / 2, 0); ctx.fill();
  ctx.rotate(-at.a); ctx.translate(-0.5 * lift, -0.9 * lift); ctx.rotate(at.a); ctx.drawImage(q.c, -q.w / 2, -q.h / 2, q.w, q.h); ctx.restore();
}
// 會動的部分：散落的葉子被拖走、拖到牆邊、從裡面拉進來。畫在螞蟻底下，也不會蓋住通道
// haul：LeafHaul（誰正在拖哪一片）；px：1 mm 幾個實際像素
export function drawSewing(ctx, leaf, share, haul, px = 8) {
  if (!leaf.site) return; const D = detailOf(leaf); const i = leaf.built; const step = 0.05; const done = floor(share * 40) / 40; const k = px > 12 ? 16 : px > 6 ? 12 : 6; const wall = D.rooms[i].wall; const top = [];
  ctx.save(); offFloor(ctx, leaf, D, i);
  wall.forEach((p, j) => {
    if (p.at <= done) return;
    const src = i === 0 && D.plan[j]; const at = haul && haul.where(j);
    if (p.at <= share || (haul && haul.placed.has(j) && !at)) { moveLeaf(ctx, p, p, false, k); return; }
    if (at) { top.push([p, at, !!src]); return; }
    if (src) { moveLeaf(ctx, D.loose[src.i], D.loose[src.i], true, k); return; }
    if (p.at <= share + step) { const u = (p.at - share) / step; const e = u * u; moveLeaf(ctx, p, { x: p.x + p.ox * 7 * e, y: p.y + p.oy * 7 * e, a: p.a + e * 0.7 * (p.ring ? 1 : -1), alpha: min(1, (1 - u) * 4) }, false, k); }
  });
  for (const [p, at, stem] of top) if (!at.inside) moveLeaf(ctx, p, at, stem, k);
  ctx.restore();
  if (!top.some(([, at]) => at.inside)) return;
  ctx.save(); offFloor(ctx, leaf, D, i, -0.9); for (const [p, at] of top) if (at.inside) moveLeaf(ctx, p, at, false, k); ctx.restore();
}
// 從幼蟲嘴邊拉到牆上的絲
export function drawSilk(ctx, x, y, a, t, seed) {
  const c = cos(a); const s = sin(a); ctx.strokeStyle = 'rgba(255,255,250,0.95)'; ctx.lineWidth = 0.2; ctx.lineCap = 'round'; ctx.beginPath();
  for (let k = 0; k < 5; k++) { const w = (k - 2) * 1.25 + sin(t * 1.7 + k + seed) * 0.7; const d = 2.6 + 0.9 * sin(t * 2.3 + k * 1.9 + seed); ctx.moveTo(x, y); ctx.lineTo(x + c * d - s * w, y + s * d + c * w); }
  ctx.stroke();
}
