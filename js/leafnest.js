// 葉巢的形狀：每一窩的房間位置、大小和通道都不一樣，由族群編號決定。
// 買下時就把整份配置算好、寫進存檔；之後工蟻照這份配置一間一間縫，不會因為程式改版而變樣。
// 這個檔案只有幾何與規則，不碰畫面，繪圖、尋路、結算與測試都讀這一份。
import { LEAF } from './config.js';
import { seededRandom } from './util.js';

const TAU = Math.PI * 2;
const hyp = (x, y) => Math.sqrt(x * x + y * y);   // 比 Math.hypot 快很多

// 接在覓食區的哪一側：e 右邊、s 下方。gate 是巢壁上的開口，dir 是走進去的方向
export const LEAF_BOX = {
  e: { x0: 452, y0: 3, x1: 634, y1: 167, gate: [452, 58], dir: [1, 0] },
  s: { x0: 238, y0: 110, x1: 440, y1: 262, gate: [389, 110], dir: [0, 1] },
};
export const PIPE_HALF = 5.25;      // 通道半寬（mm）：蟻后可以走
const WALL = 10.5;                  // 兩間房之間至少留多少給葉子做的牆
const EDGE = 7.5;                   // 離巢壁至少多遠
const INSIDE = 7;                   // 走進房間多深才算離開通道

// 橢圓往某個方向的半徑
export const reach = (q, t) => 1 / Math.sqrt((Math.cos(t) / q.rx) ** 2 + (Math.sin(t) / q.ry) ** 2);
// 房間外框：略微不規則，k 決定起伏
export function roomPoly(q, grow = 0, n = 48) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * TAU; const m = 1 + 0.04 * Math.sin(2 * t + q.k * 1.7) + 0.028 * Math.sin(3 * t + q.k * 2.9);
    pts.push([q.c[0] + Math.cos(t) * (q.rx * m + grow), q.c[1] + Math.sin(t) * (q.ry * m + grow)]);
  }
  return pts;
}
export const areaOf = (q) => Math.PI * q.rx * q.ry;
export const roomCap = (q) => Math.round(areaOf(q) / LEAF.perWorker);

// 通道：a、b 是房間編號，a = -1 是入口。回傳中心線的兩端（都在房間裡面一點）與方向
export function pipeLine(leaf, p) {
  const B = LEAF_BOX[leaf.side]; const q = leaf.rooms[p.b];
  if (p.a < 0) {
    const [dx, dy] = B.dir; const t = Math.atan2(dy, dx); const back = reach(q, t);
    // 沿入口的方向筆直進去
    const c = dx ? [q.c[0] - back, B.gate[1]] : [B.gate[0], q.c[1] - back];
    return { from: [B.gate[0] - dx * 18, B.gate[1] - dy * 18], mouth: c, to: [c[0] + dx * (INSIDE + 1), c[1] + dy * (INSIDE + 1)], t };
  }
  const o = leaf.rooms[p.a]; const t = Math.atan2(q.c[1] - o.c[1], q.c[0] - o.c[0]); const ra = reach(o, t); const rb = reach(q, t); const c = Math.cos(t); const s = Math.sin(t);
  return {
    t, m0: [o.c[0] + c * ra, o.c[1] + s * ra], m1: [q.c[0] - c * rb, q.c[1] - s * rb],
    from: [o.c[0] + c * (ra - INSIDE), o.c[1] + s * (ra - INSIDE)], to: [q.c[0] - c * (rb - INSIDE), q.c[1] - s * (rb - INSIDE)],
  };
}
// 通道的可走範圍：兩端各伸進房間 3 mm
export function pipePoly(leaf, p) {
  const L = pipeLine(leaf, p); const c = Math.cos(L.t); const s = Math.sin(L.t); const h = PIPE_HALF;
  const A = p.a < 0 ? [L.from[0] + c * 10, L.from[1] + s * 10] : [L.m0[0] - c * 3, L.m0[1] - s * 3]; const Z = p.a < 0 ? [L.mouth[0] + c * 3, L.mouth[1] + s * 3] : [L.m1[0] + c * 3, L.m1[1] + s * 3];
  return [[A[0] + s * h, A[1] - c * h], [Z[0] + s * h, Z[1] - c * h], [Z[0] - s * h, Z[1] + c * h], [A[0] - s * h, A[1] + c * h]];
}

// ---------- 產生配置 ----------
const segDist = (p, a, b) => {
  const vx = b[0] - a[0]; const vy = b[1] - a[1]; const L2 = vx * vx + vy * vy || 1; const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L2));
  return hyp(a[0] + vx * t - p[0], a[1] + vy * t - p[1]);
};
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const segCross = (a, b, c, d) => cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
const segGap = (a, b, c, d) => (segCross(a, b, c, d) ? 0 : Math.min(segDist(a, c, d), segDist(b, c, d), segDist(c, a, b), segDist(d, a, b)));
const rim = (q, n = 20) => Array.from({ length: n }, (_, i) => { const t = (i / n) * TAU; return [q.c[0] + Math.cos(t) * q.rx * 1.04, q.c[1] + Math.sin(t) * q.ry * 1.04]; });
// 兩間房的外緣最近多遠
function roomGap(p, q) {
  const d = hyp(p.c[0] - q.c[0], p.c[1] - q.c[1]); if (d - Math.max(p.rx, p.ry) - Math.max(q.rx, q.ry) > WALL + 4) return 99;
  let m = Infinity; for (const a of p.rim) for (const b of q.rim) m = Math.min(m, hyp(a[0] - b[0], a[1] - b[1])); return m;
}
const mouths = (L, p) => (p.a < 0 ? [[LEAF_BOX[L.side].gate, pipeLine(L, p).mouth]] : [[pipeLine(L, p).m0, pipeLine(L, p).m1]])[0];

function pipeOk(L, p, limit) {
  const [m0, m1] = mouths(L, p); const len = hyp(m1[0] - m0[0], m1[1] - m0[1]); if (len > limit) return false;
  for (let i = 0; i < L.rooms.length; i++) if (i !== p.a && i !== p.b) for (const r of L.rooms[i].rim) if (segDist(r, m0, m1) < PIPE_HALF + 7) return false;
  for (const o of L.pipes) {
    const [n0, n1] = mouths(L, o); const shared = [p.a, p.b].some((r) => r >= 0 && (r === o.a || r === o.b));
    if (segGap(m0, m1, n0, n1) < 2 * PIPE_HALF + (shared ? 4.5 : 7)) return false;
  }
  return true;
}

// 每一間可以接在哪幾間後面。3 和 7 是又大又深的房間，蟻后之後會搬過去
const PARENTS = [null, [0], [0], [1, 2], [1, 2, 3], [1, 2, 3], [3, 4, 5], [3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6, 7, 8]];

function attempt(side, rnd) {
  const B = LEAF_BOX[side]; const L = { side, rooms: [], pipes: [] };
  const depth = []; const sizes = LEAF.sizes.map(([rx, ry]) => { const f = 0.93 + rnd() * 0.14; return [rx * f, ry / f]; });
  const add = (c, i) => { const [rx, ry] = sizes[i]; const q = { c, rx, ry, k: Math.floor(rnd() * 90) + 1 }; q.rim = rim(q); return q; };
  const inside = (q) => q.c[0] - q.rx > B.x0 + EDGE && q.c[0] + q.rx < B.x1 - EDGE && q.c[1] - q.ry > B.y0 + EDGE && q.c[1] + q.ry < B.y1 - EDGE;
  { // 第一間：入口正前方
    const [dx, dy] = B.dir; const [rx, ry] = sizes[0]; const far = 12 + rnd() * 6 + (dx ? rx : ry); const off = (rnd() * 2 - 1) * 4;
    const q = add([B.gate[0] + dx * far + dy * off, B.gate[1] + dy * far + dx * off], 0); if (!inside(q)) return null;
    L.rooms.push(q); L.pipes.push({ a: -1, b: 0 }); depth.push(far);
  }
  for (let i = 1; i < sizes.length; i++) {
    let best = null; const royal = LEAF.royal.includes(i);
    for (let t = 0; t < 260; t++) {
      const from = PARENTS[i][Math.floor(rnd() * PARENTS[i].length)]; const o = L.rooms[from]; const ang = rnd() * TAU; const [rx, ry] = sizes[i]; const gap = 12 + rnd() * 10;
      const d = reach(o, ang) + gap + reach({ rx, ry }, ang); const q = { c: [o.c[0] + Math.cos(ang) * d, o.c[1] + Math.sin(ang) * d], rx, ry, k: 1 };
      if (!inside(q)) continue;
      q.rim = rim(q); if (L.rooms.some((r) => roomGap(r, q) < WALL)) continue;
      L.rooms.push(q); const ok = pipeOk(L, { a: from, b: i }, 24); L.rooms.pop(); if (!ok) continue;
      const far = depth[from] + d;
      // 大房間挑最深的；其他的貼著邊放，把中間留給後面的房間
      const edge = Math.min(q.c[0] - rx - B.x0, B.x1 - q.c[0] - rx, q.c[1] - ry - B.y0, B.y1 - q.c[1] - ry); const near = Math.min(...L.rooms.map((r) => roomGap(r, q)));
      const score = royal ? far - edge * 0.5 + rnd() * 34 : -edge * 0.6 - near * 0.5 + rnd() * 14 - (i > 7 ? 0 : far * 0.05);
      if (!best || score > best.score) best = { q, from, far, score };
    }
    if (!best) return null;
    best.q.k = Math.floor(rnd() * 90) + 1; L.rooms.push(best.q); L.pipes.push({ a: best.from, b: i }); depth.push(best.far);
  }
  // 多接幾條通道，讓工蟻不必都走同一條路
  const extra = []; for (let a = 0; a < L.rooms.length; a++) for (let b = a + 1; b < L.rooms.length; b++) if (!L.pipes.some((p) => p.a === a && p.b === b)) extra.push({ a, b });
  extra.sort((p, q) => (p.b - q.b) + (rnd() - 0.5) * 3); let n = 0;
  for (const p of extra) if (n < 4 && pipeOk(L, p, 26)) { L.pipes.push(p); n++; }
  return L;
}

// 同一個 seed 一定得到同一份配置
export function planLeaf(seed, side) {
  const rnd = seededRandom(`leaf|${seed}|${side}`); let L = null; let tries = 0;
  while (!L && tries < 400) { tries++; L = attempt(side, rnd); }
  if (!L) throw new Error('葉巢配置產生失敗');
  const r1 = (v) => Math.round(v * 10) / 10;
  return { tries, rooms: L.rooms.map((q) => ({ c: q.c.map(r1), rx: r1(q.rx), ry: r1(q.ry), k: q.k })), pipes: L.pipes.map(({ a, b }) => ({ a, b })) };
}

// ---------- 縫到哪裡、誰住哪裡 ----------
export const leafCap = (leaf) => leaf.rooms.slice(0, leaf.built).reduce((n, q) => n + roomCap(q), 0);
// 從入口走到每一間有多遠（只算已經縫好的）
export function leafDepth(leaf, upto = leaf.built) {
  const D = leaf.rooms.map(() => Infinity); const at = (i) => leaf.rooms[i].c; if (!upto) return D;
  D[0] = hyp(at(0)[0] - LEAF_BOX[leaf.side].gate[0], at(0)[1] - LEAF_BOX[leaf.side].gate[1]);
  for (let k = 0; k < upto; k++) for (const p of leaf.pipes) if (p.a >= 0 && p.a < upto && p.b < upto) {
    const d = hyp(at(p.a)[0] - at(p.b)[0], at(p.a)[1] - at(p.b)[1]); D[p.b] = Math.min(D[p.b], D[p.a] + d); D[p.a] = Math.min(D[p.a], D[p.b] + d);
  }
  return D;
}
// 對蟻后來說有多好：越深越安靜、越寬敞越好產卵
export const roomScore = (leaf, i, D = leafDepth(leaf)) => D[i] + areaOf(leaf.rooms[i]) / 14;
// 縫好的房間裡最適合蟻后的一間；比現在這間好不到一成五就不搬
export function bestRoom(leaf) {
  if (!leaf.built) return null;
  const D = leafDepth(leaf); let best = 0;
  for (let i = 1; i < leaf.built; i++) if (!LEAF.fixed[i] && roomScore(leaf, i, D) > roomScore(leaf, best, D)) best = i;
  const now = leaf.queen; if (now === null || now === best) return best;
  return roomScore(leaf, best, D) > roomScore(leaf, now, D) * 1.15 ? best : now;
}
// 每一間現在的用途
export function roomRole(leaf, i) {
  if (i >= leaf.built) return 'site';
  const home = leaf.next === null || leaf.next === undefined ? leaf.queen : leaf.next;
  if (i === home) return 'queen';
  return LEAF.fixed[i] || LEAF.nursery[i] || 'rest';
}
export const ROLE_NAME = { queen: '蟻后與卵室', store: '儲藏室', larder: '獵物室', pupa: '蛹室', larva: '幼蟲室', rest: '休息室', site: '還在縫' };
// 某種用途在哪一間；還沒縫好時回傳 null
export function roomFor(leaf, role) { for (let i = 0; i < leaf.built; i++) if (roomRole(leaf, i) === role) return i; return null; }
