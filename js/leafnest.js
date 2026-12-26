// 葉巢的形狀：每一窩的房間位置、大小和通道都不一樣，由族群編號決定。
// 買下時就把整份配置算好、寫進存檔；之後工蟻照這份配置一間一間縫，不會因為程式改版而變樣。
// 這個檔案只有幾何與規則，不碰畫面，繪圖、尋路、結算與測試都讀這一份。
import { LEAF } from './config.js';
import { attaNow } from './species.js';
import { seededRandom } from './util.js';

const TAU = Math.PI * 2;
const hyp = (x, y) => Math.sqrt(x * x + y * y);   // 比 Math.hypot 快很多

// 接在餵食區的哪一側：e 右邊、s 下方、w 左邊、n 上方。gate 是巢壁上的開口，dir 是走進去的方向。
// 四個位置像風車一樣繞著餵食區，每一座都和左右兩座相鄰，中間隔 12 mm，可以接短管打通
export const LEAF_BOX = {
  e: { x0: 452, y0: 3, x1: 634, y1: 167, gate: [452, 58], dir: [1, 0] },
  s: { x0: 238, y0: 110, x1: 440, y1: 262, gate: [389, 110], dir: [0, 1] },
  w: { x0: 144, y0: -66, x1: 326, y1: 98, gate: [326, 43], dir: [-1, 0] },
  n: { x0: 338, y0: -161, x1: 540, y1: -9, gate: [389, -9], dir: [0, -1] },
  // 外側：接在右邊、左邊那一座的外面，要穿過裡面那一座才走得到。開孔的高度每一座不同，記在 nest.gate
  E: { x0: 646, y0: 3, x1: 828, y1: 167, gate: [646, 85], dir: [1, 0] },
  W: { x0: -50, y0: -66, x1: 132, y1: 98, gate: [132, 16], dir: [-1, 0] },
};
export const SIDE_NAME = { e: '右邊', s: '下方', w: '左邊', n: '上方', E: '右邊外側', W: '左邊外側' };
// 每一側原本的位置（沒有被拖動的話）。收在倉庫裡的巢以這裡為準
export const HOME_BOX = Object.fromEntries(Object.entries(LEAF_BOX).map(([k, q]) => [k, { ...q, gate: [...q.gate] }]));
// 現在擺的地方怎麼叫：拖到別處的巢依實際的方向，例如「左上」。由 useYard 更新
export const PLACE_NAME = { ...SIDE_NAME };
// 外側的位置接在哪一座的外面
export const INNER = { E: 'e', W: 'w' };
export const OUTER = { e: 'E', w: 'W' };
export const isOuter = (side) => side === 'E' || side === 'W';
// 相鄰的兩座：axis 是短管的方向，at 是可以開孔的範圍
export const TOUCH = [
  { p: ['s', 'e'], axis: 'h', a: 440, b: 452, at: [110, 167] }, { p: ['w', 's'], axis: 'v', a: 98, b: 110, at: [238, 326] },
  { p: ['w', 'n'], axis: 'h', a: 326, b: 338, at: [-66, -9] }, { p: ['n', 'e'], axis: 'v', a: -9, b: 3, at: [452, 540] },
  { p: ['e', 'E'], axis: 'h', a: 634, b: 646, at: [3, 167] }, { p: ['W', 'w'], axis: 'h', a: 132, b: 144, at: [-66, 98] },
];

// 餵食區牆上的四個門：預設各通往同一側的巢。自由擺放之後，一座巢可以改接別的門（GATE[side]＝這一側的巢用哪個門）
export const GATE = Object.fromEntries(['e', 's', 'w', 'n'].map((k) => [k, { gate: [...LEAF_BOX[k].gate], dir: [...LEAF_BOX[k].dir], port: k }]));

// ---------- 好幾座巢 ----------
// 房間代號 R = 第幾座 × 20 ＋ 第幾間。第一座的代號和以前相同（L0～L9）
export const SLOT = 20;
export const refOf = (n, i) => n * SLOT + i;
export const nestOf = (leaf, R) => leaf.nests[Math.floor(R / SLOT)];
export const roomAt = (leaf, R) => nestOf(leaf, R).rooms[R % SLOT];
export const kindOf = (nest) => LEAF.kinds[nest.kind];
export const isDark = (leaf, R) => R !== null && nestOf(leaf, R).kind === 'dark';
// 擺在桌上的（side 是 null 的收在倉庫裡）
export const placed = (leaf) => leaf.nests.map((nest, n) => ({ nest, n })).filter((q) => q.nest.side);
export const sidesOf = (leaf) => placed(leaf).map((q) => q.nest.side).join('');
// 縫好的房間代號
export const builtRefs = (leaf, kind = null) => placed(leaf).filter((q) => !kind || q.nest.kind === kind).flatMap(({ nest, n }) => nest.rooms.slice(0, nest.built).map((_, i) => refOf(n, i)));
export const isBuilt = (leaf, R) => { const q = nestOf(leaf, R); return !!q && !!q.side && R % SLOT < q.built; };
// 正在縫的那一座。別座可能也有縫到一半的房間，等這一座縫好再接著縫
export function siteNest(leaf) { const nest = leaf.on === null ? null : leaf.nests[leaf.on]; return nest && nest.side && nest.site ? { nest, n: leaf.on } : null; }
// 左右兩邊、上下兩邊的盒子轉半圈就完全相同，收起來的巢可以換到對面擺
export const FACING = { e: 'w', w: 'e', n: 's', s: 'n', E: 'E', W: 'W' };
export function turnNest(nest, side) {
  if (side === nest.home) return nest.rooms;
  const A = HOME_BOX[nest.home]; const B = HOME_BOX[side]; const r1 = (v) => Math.round(v * 10) / 10;
  return nest.rooms.map((q) => ({ ...q, c: [r1(B.x0 + A.x1 - q.c[0]), r1(B.y0 + A.y1 - q.c[1])] }));
}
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
    const c = dx ? [q.c[0] - dx * back, B.gate[1]] : [B.gate[0], q.c[1] - dy * back];
    return { from: [B.gate[0] - dx * 18, B.gate[1] - dy * 18], mouth: c, to: [c[0] + dx * (INSIDE + 1), c[1] + dy * (INSIDE + 1)], t };
  }
  const o = leaf.rooms[p.a]; const t = Math.atan2(q.c[1] - o.c[1], q.c[0] - o.c[0]); const ra = reach(o, t); const rb = reach(q, t); const c = Math.cos(t); const s = Math.sin(t);
  return {
    t, m0: [o.c[0] + c * ra, o.c[1] + s * ra], m1: [q.c[0] - c * rb, q.c[1] - s * rb],
    from: [o.c[0] + c * (ra - INSIDE), o.c[1] + s * (ra - INSIDE)], to: [q.c[0] - c * (rb - INSIDE), q.c[1] - s * (rb - INSIDE)],
  };
}
// 通道的可走範圍：兩端各伸進房間 3 mm
// deep：正在挖的房間還很小，通道一路挖到房間中央
export function pipePoly(leaf, p, deep = false) {
  const L = pipeLine(leaf, p); const c = Math.cos(L.t); const s = Math.sin(L.t); const h = PIPE_HALF;
  const A = p.a < 0 ? [L.from[0] + c * 10, L.from[1] + s * 10] : [L.m0[0] - c * 3, L.m0[1] - s * 3]; const Z = p.a < 0 ? [L.mouth[0] + c * 3, L.mouth[1] + s * 3] : deep ? [leaf.rooms[p.b].c[0], leaf.rooms[p.b].c[1]] : [L.m1[0] + c * 3, L.m1[1] + s * 3];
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

function attempt(side, rnd, K) {
  const B = LEAF_BOX[side]; const L = { side, rooms: [], pipes: [] };
  const depth = []; const sizes = K.sizes.map(([rx, ry]) => { const f = 0.93 + rnd() * 0.14; return [rx * f, ry / f]; });
  const add = (c, i) => { const [rx, ry] = sizes[i]; const q = { c, rx, ry, k: Math.floor(rnd() * 90) + 1 }; q.rim = rim(q); return q; };
  const inside = (q) => q.c[0] - q.rx > B.x0 + EDGE && q.c[0] + q.rx < B.x1 - EDGE && q.c[1] - q.ry > B.y0 + EDGE && q.c[1] + q.ry < B.y1 - EDGE;
  { // 第一間：入口正前方
    const [dx, dy] = B.dir; const [rx, ry] = sizes[0]; const far = 12 + rnd() * 6 + (dx ? rx : ry); const off = (rnd() * 2 - 1) * 4;
    const q = add([B.gate[0] + dx * far + dy * off, B.gate[1] + dy * far + dx * off], 0); if (!inside(q)) return null;
    L.rooms.push(q); L.pipes.push({ a: -1, b: 0 }); depth.push(far);
  }
  for (let i = 1; i < sizes.length; i++) {
    let best = null; const royal = K.royal.includes(i);
    for (let t = 0; t < 260; t++) {
      const from = K.parents[i][Math.floor(rnd() * K.parents[i].length)]; const o = L.rooms[from]; const ang = rnd() * TAU; const [rx, ry] = sizes[i]; const gap = 12 + rnd() * 10;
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

// 現成的配置放到另一側合不合：每一間都在盒子裡，入口那一段接得到第一間、不會碰到別的房間和通道
export function layoutFits(side, rooms, pipes) {
  const B = LEAF_BOX[side]; const L = { side, rooms: rooms.map((q) => ({ ...q, rim: rim(q) })), pipes: pipes.filter((p) => p.a >= 0) };
  if (!L.rooms.every((q) => q.c[0] - q.rx > B.x0 + EDGE - 1 && q.c[0] + q.rx < B.x1 - EDGE + 1 && q.c[1] - q.ry > B.y0 + EDGE - 1 && q.c[1] + q.ry < B.y1 - EDGE + 1)) return false;
  if (isOuter(side)) return true; const c = L.rooms[0].c; const [dx] = B.dir; return Math.abs(dx ? c[1] - B.gate[1] : c[0] - B.gate[0]) <= 5 && pipeOk(L, { a: -1, b: 0 }, 60);
}

// 同一個 seed 一定得到同一份配置
export function planLeaf(seed, side, kind = 'open') {
  const rnd = seededRandom(kind === 'open' ? `leaf|${seed}|${side}` : `leaf|${seed}|${side}|${kind}`); let L = null; let tries = 0;
  while (!L && tries < 400) { tries++; L = attempt(side, rnd, LEAF.kinds[kind]); }
  if (!L) throw new Error('葉巢配置產生失敗');
  const r1 = (v) => Math.round(v * 10) / 10;
  return { tries, rooms: L.rooms.map((q) => ({ c: q.c.map(r1), rx: r1(q.rx), ry: r1(q.ry), k: q.k })), pipes: L.pipes.map(({ a, b }) => ({ a, b })) };
}

// ---------- 相鄰的巢打通 ----------
// 一條短管接在兩座的牆上，兩邊各縫一段通道到最近的房間。回傳 { a, b, t }：兩邊的房間代號與開孔位置；接不到就回傳 null
const PORT = 8;                     // 牆內側多深的地方轉彎
const portIn = (T, side, t) => { const d = side === T.p[0] ? T.a - PORT : T.b + PORT; return T.axis === 'h' ? [d, t] : [t, d]; };
// apart：其中一座被拖到別的地方，不再相鄰
export function touching(sa, sb) { return TOUCH.find((T) => T.p.includes(sa) && T.p.includes(sb) && !T.apart) || null; }
function reachPort(nest, P, busy = []) {
  const L = { side: nest.side, rooms: nest.rooms.map((q) => ({ ...q, rim: q.rim || rim(q) })), pipes: isOuter(nest.side) || nest.tube ? nest.pipes.filter((p) => p.a >= 0) : nest.pipes }; const out = [];      // 外側的巢就是從這裡進去，沒有另外的入口
  L.rooms.forEach((q, i) => {
    const t = Math.atan2(P[1] - q.c[1], P[0] - q.c[0]); const r = reach(q, t); const m = [q.c[0] + Math.cos(t) * r, q.c[1] + Math.sin(t) * r]; const len = hyp(m[0] - P[0], m[1] - P[1]); if (len > 74 || hyp(P[0] - q.c[0], P[1] - q.c[1]) < r + 2) return;
    if (L.rooms.some((o, k) => k !== i && o.rim.some((w) => segDist(w, m, P) < PIPE_HALF + 4.5))) return;
    if (L.pipes.some((p) => { const [n0, n1] = mouths(L, p); return segGap(m, P, n0, n1) < 2 * PIPE_HALF + (p.a === i || p.b === i ? 3.5 : 5); })) return;
    if (busy.some(([a, b]) => segGap(m, P, a, b) < 2 * PIPE_HALF + 4)) return;
    out.push({ i, len });
  });
  return out;
}
// ---------- 拖到別處的巢：彎管（nest.tube） ----------
// tube = { to：接到誰（-1 是餵食區，其他是第幾座）, pts：中心線, a：那一頭, b：自己這一頭 }；每一頭 = { w：牆上的點, d：朝外的方向, R：通到第幾間（餵食區沒有） }
// 進到巢裡：先到牆內 8 mm 的轉角 P，再走一小段通道到房間
export function tubeEnd(nest, e) { const P = [e.w[0] - e.d[0] * PORT, e.w[1] - e.d[1] * PORT]; const q = nest.rooms[e.R]; const t = Math.atan2(P[1] - q.c[1], P[0] - q.c[0]); const r = reach(q, t); const at = (k) => [q.c[0] + Math.cos(t) * k, q.c[1] + Math.sin(t) * k]; return { P, w: e.w, d: e.d, i: e.R, t, m: at(r), to: at(r - INSIDE) }; }
// 第 n 座身上所有彎管的開口：自己的，和別座接過來的
export function endsOf(leaf, n) { const out = []; for (const { nest, n: k } of placed(leaf)) if (nest.tube) { if (k === n) out.push(tubeEnd(nest, nest.tube.b)); if (nest.tube.to === n) out.push(tubeEnd(leaf.nests[n], nest.tube.a)); } return out; }
const busyAt = (leaf, n) => endsOf(leaf, n).flatMap((e) => [[e.m, e.P], [e.P, e.w]]);
const doorsAt = (leaf, n) => (leaf.doors || []).filter((d) => [d.a, d.b].some((R) => Math.floor(R / SLOT) === n) && touching(nestOf(leaf, d.a).side, nestOf(leaf, d.b).side)).flatMap((d) => { const L = doorLine(leaf, d); return [L.a, L.b].filter((e) => Math.floor(e.R / SLOT) === n).map((e) => [e.m, e.P]); });
// 牆上哪些地方開得了孔、通到哪一間。位置從盒子左上角算起，所以搬家之後不用重算
const wallCache = new Map();
// own：這一座自己的入口也算（別座要接過來的時候）
const ownWay = (nest) => (nest.tube || isOuter(nest.side) ? [] : [mouths(nest, { a: -1, b: 0 })]); const bareOf = (nest) => ({ ...nest, tube: 1, rooms: nest.rooms.map((q) => ({ ...q, rim: rim(q) })) });
// 在牆上的 w 開口，通不通得到第 R 間
export function portAt(leaf, n, w, d, R) { const nest = leaf.nests[n]; const busy = [...busyAt(leaf, n), ...doorsAt(leaf, n), ...ownWay(nest)]; const P = [w[0] - d[0] * PORT, w[1] - d[1] * PORT]; return reachPort(bareOf(nest), P, busy).some((q) => q.i === R) && busy.every(([a, b]) => segGap(P, w, a, b) >= 2 * PIPE_HALF + 4); }
export function wallPorts(leaf, n, own = false) {
  const nest = leaf.nests[n]; const B = LEAF_BOX[nest.side]; const W = B.x1 - B.x0; const H = B.y1 - B.y0; const key = `${nest.sig}|${nest.built}|${nest.side}|${nest.turn ? 't' : ''}`; let list = wallCache.get(key);
  if (!list) {
    list = []; const bare = bareOf(nest); const add = (u, v, d) => { const P = [B.x0 + u - d[0] * PORT, B.y0 + v - d[1] * PORT]; const q = reachPort(bare, P).filter((r) => r.i < Math.max(1, nest.built)).sort((a, b) => a.len + a.i * 1.5 - b.len - b.i * 1.5)[0]; if (q) list.push({ u, v, d, R: q.i, len: q.len }); };
    for (let u = 13; u <= W - 13; u += 4) { add(u, 0, [0, -1]); add(u, H, [0, 1]); } for (let v = 13; v <= H - 13; v += 4) { add(0, v, [-1, 0]); add(W, v, [1, 0]); } if (wallCache.size > 24) wallCache.clear(); wallCache.set(key, list);
  }
  const busy = [...busyAt(leaf, n), ...doorsAt(leaf, n), ...(own ? ownWay(nest) : [])]; const out = []; for (const q of list) { const w = [B.x0 + q.u, B.y0 + q.v]; if (busy.length) { const e = tubeEnd(nest, { w, d: q.d, R: q.R }); if (busy.some(([a, b]) => segGap(e.m, e.P, a, b) < 2 * PIPE_HALF + 4 || segGap(e.P, w, a, b) < 2 * PIPE_HALF + 4)) continue; } out.push({ w, d: q.d, R: q.R, len: q.len }); } return out;
}
export function planDoor(leaf, na, nb) {
  const A = leaf.nests[na]; const B = leaf.nests[nb]; const T = A.side && B.side && touching(A.side, B.side); if (!T) return null;
  let best = null; const xa = busyAt(leaf, na); const xb = busyAt(leaf, nb);
  for (let t = T.at[0] + 10; t <= T.at[1] - 10; t += 1.5) {
    const ra = reachPort(A, portIn(T, A.side, t), xa); if (!ra.length) continue; const rb = reachPort(B, portIn(T, B.side, t), xb);
    for (const p of ra) for (const q of rb) { const cost = p.len + q.len + (p.i + q.i) * 5; if (!best || cost < best.cost) best = { cost, a: refOf(na, p.i), b: refOf(nb, q.i), t: Math.round(t * 10) / 10 }; }
  }
  return best && { a: best.a, b: best.b, t: best.t };
}
// ---------- 外側的巢 ----------
// 裡面那一座的外牆上，哪些高度開得了孔（那裡有縫好的房間接得到）。好走的排前面
export function outerPorts(leaf, n, side) {
  const A = leaf.nests[n]; const T = touching(A.side, side); const out = []; if (!T) return out; const mid = (T.at[0] + T.at[1]) / 2;
  for (let t = T.at[0] + 28; t <= T.at[1] - 28; t += 3) { const q = reachPort(A, portIn(T, A.side, t), busyAt(leaf, n)).filter((r) => r.i < A.built).sort((a, b) => a.len - b.len)[0]; if (q) out.push({ t, R: refOf(n, q.i), cost: q.len + Math.abs(t - mid) * 0.12 + q.i }); }
  return out.sort((a, b) => a.cost - b.cost);
}
// 開孔的高度已經定了：接裡面那一座的哪一間。接不到就回傳 null
export function outerDoor(leaf, na, nb) {
  const A = leaf.nests[na]; const B = leaf.nests[nb]; const T = A.side && B.side && touching(A.side, B.side); if (!T || !Number.isFinite(B.gate)) return null;
  const q = reachPort(A, portIn(T, A.side, B.gate), busyAt(leaf, na)).filter((r) => r.i < A.built).sort((a, b) => a.len + a.i - b.len - b.i)[0]; if (!q || !reachPort(B, portIn(T, B.side, B.gate)).some((r) => r.i === 0)) return null;
  return { a: refOf(na, q.i), b: refOf(nb, 0), t: B.gate };
}
// 短管與兩段通道的位置。P 是兩邊轉彎的地方，m 是通道接到房間邊緣的地方，to 是走進房間多深才算離開
export function doorLine(leaf, d) {
  const A = nestOf(leaf, d.a); const B = nestOf(leaf, d.b); const T = touching(A.side, B.side); const end = (nest, R) => {
    const P = portIn(T, nest.side, d.t); const q = roomAt(leaf, R); const t = Math.atan2(P[1] - q.c[1], P[0] - q.c[0]); const r = reach(q, t); const at = (k) => [q.c[0] + Math.cos(t) * k, q.c[1] + Math.sin(t) * k];
    return { P, m: at(r), to: at(r - INSIDE), t, R };
  };
  return { axis: T.axis, wall: [T.a, T.b], first: T.p[0] === A.side ? 'a' : 'b', t: d.t, a: end(A, d.a), b: end(B, d.b) };
}
// 已經打通的（兩邊的房間都縫好了）
export const openDoors = (leaf) => (leaf.doors || []).filter((d) => [d.a, d.b].every((R) => isBuilt(leaf, R) || entry(leaf, R)));
// 外側的巢從第一間進出：買來就接好，不必等縫好
const entry = (leaf, R) => { const q = nestOf(leaf, R); return !!q && isOuter(q.side) && R % SLOT === 0 && (q.site || q.built > 0); };

// ---------- 縫到哪裡、誰住哪裡 ----------
const capOf = (nest, built = nest.built) => Math.round(nest.rooms.slice(0, built).reduce((n, q) => n + roomCap(q), 0) * (nest.kind === 'dark' ? LEAF.darkRoom : 1));
export const nestCap = capOf;
export const leafCap = (leaf) => placed(leaf).reduce((n, { nest }) => n + capOf(nest), 0);
// 蟻后產卵時看的空間：接下來會縫的兩間也算進去
export function capSoon(leaf) { let more = 2; return placed(leaf).reduce((n, { nest }) => { const k = Math.min(more, nest.rooms.length - nest.built); more -= k; return n + capOf(nest, nest.built + k); }, 0); }
export const builtCount = (leaf) => placed(leaf).reduce((n, { nest }) => n + nest.built, 0);
export const unfinished = (leaf) => placed(leaf).some(({ nest }) => nest.built < nest.rooms.length);
// 一座巢裡，從入口走到每一間有多遠（只算已經縫好的）
export function leafDepth(nest, upto = nest.built) {
  const D = nest.rooms.map(() => Infinity); const at = (i) => nest.rooms[i].c; if (!upto) return D;
  const R = nest.tube ? Math.min(nest.tube.b.R, upto - 1) : 0; D[R] = hyp(at(R)[0] - LEAF_BOX[nest.side].gate[0], at(R)[1] - LEAF_BOX[nest.side].gate[1]);
  for (let k = 0; k < upto; k++) for (const p of nest.pipes) if (p.a >= 0 && p.a < upto && p.b < upto) {
    const d = hyp(at(p.a)[0] - at(p.b)[0], at(p.a)[1] - at(p.b)[1]); D[p.b] = Math.min(D[p.b], D[p.a] + d); D[p.a] = Math.min(D[p.a], D[p.b] + d);
  }
  return D;
}
// 對蟻后來說有多好：越深越安靜、越寬敞越好產卵
export const roomScore = (nest, i, D = leafDepth(nest)) => D[i] + areaOf(nest.rooms[i]) / 14;
// 縫好的房間裡最適合蟻后的一間。有蓋子的巢一定比較好；同一種巢裡，好不到一成五就不搬
export function bestRoom(leaf) {
  if (leaf.nests.some((q) => q.kind === 'soil')) return leaf.queen !== null ? leaf.queen : leaf.nests[0].built > 1 ? 1 : null;      // 切葉蟻的蟻后不換房間，蘑菇田就是牠的家
  let best = null; const D = new Map();
  for (const { nest, n } of placed(leaf)) {
    if (nest.out) continue;
    const d = leafDepth(nest); D.set(n, d); const K = kindOf(nest); const nursery = nest.kind === 'dark' ? K.nursery : {};
    for (let i = 0; i < nest.built; i++) { if (K.fixed[i] || nursery[i]) continue; const v = { R: refOf(n, i), dark: nest.kind === 'dark', score: roomScore(nest, i, d) }; if (!best || (v.dark && !best.dark) || (v.dark === best.dark && v.score > best.score)) best = v; }
  }
  if (!best) return null;
  const now = leaf.queen; if (now === null || now === best.R || !isBuilt(leaf, now) || nestOf(leaf, now).out) return best.R;
  if (best.dark && !isDark(leaf, now)) return best.R;
  return best.score > roomScore(nestOf(leaf, now), now % SLOT, D.get(Math.floor(now / SLOT))) * 1.15 ? best.R : now;
}
// 每一間現在的用途
export function roomRole(leaf, R) {
  if (!isBuilt(leaf, R)) return 'site';
  const home = leaf.next === null || leaf.next === undefined ? leaf.queen : leaf.next;
  if (R === home) return 'queen';
  const nest = nestOf(leaf, R); const K = kindOf(nest); const i = R % SLOT;
  if (K.fixed[i]) return K.fixed[i];
  const care = K.nursery[i];
  if (care && (nest.kind === 'dark' || !darkCare(leaf, care))) return care;
  return nest.kind === 'dark' ? 'nurse' : nest.kind === 'soil' && K.royal.includes(i) ? 'garden' : 'rest';
}
// 蟻后巢裡放幼蟲或蛹的那一間縫好了沒
const darkCare = (leaf, care) => placed(leaf).some(({ nest }) => nest.kind === 'dark' && !nest.out && Object.entries(kindOf(nest).nursery).some(([i, r]) => r === care && +i < nest.built));
export const ROLE_NAME = { queen: '蟻后與卵室', store: '儲藏室', larder: '獵物室', pupa: '蛹室', larva: '幼蟲室', rest: '休息室', nurse: '照顧室', site: '還在縫' };
const SOIL_ROLE = { queen: '蟻后的蘑菇田', larva: '蘑菇田', pupa: '蘑菇田', garden: '蘑菇田', waste: '垃圾房', guard: '兵蟻室', hall: '入口', rest: '休息室', site: '還在挖' };
export const roleName = (r) => (attaNow() && SOIL_ROLE[r]) || ROLE_NAME[r];
// 蘑菇田：蟻后、卵、幼蟲、蛹都住在這幾間
export const isGarden = (nest, i) => nest.kind === 'soil' && LEAF.kinds.soil.royal.includes(i);
// 正在挖的那一間挖到多大：分四步變大，螞蟻只走得到挖開的地方
export const digStep = (share) => Math.min(3, Math.floor(share * 4)); export const DIG_GROW = [0.55, 0.72, 0.87, 1];
// 某種用途的所有房間；蟻后巢的排前面
export const roomsFor = (leaf, role) => builtRefs(leaf).filter((R) => !nestOf(leaf, R).out && roomRole(leaf, R) === role).sort((a, b) => isDark(leaf, b) - isDark(leaf, a) || a - b);
// 某種用途在哪一間；還沒縫好時回傳 null
export function roomFor(leaf, role) { const q = roomsFor(leaf, role); return q.length ? q[0] : null; }
// 位置在哪一座的盒子裡
export const nestAtPoint = (leaf, x, y) => placed(leaf).find(({ nest }) => { const B = LEAF_BOX[nest.side]; return x > B.x0 - 1 && x < B.x1 + 1 && y > B.y0 - 1 && y < B.y1 + 1; }) || null;
