// 自由擺放：每一座巢（連同裡面的螞蟻、卵、幼蟲）都可以拖到桌上的任何地方，餵食區也可以。只要不疊在一起、管子接得到。
// ・巢記下離原本位置多遠（nest.off）和接到餵食區的彎管（nest.tube = { port：用哪一個門, pts：中心線的點 }）。沒動過的巢兩樣都沒有。
// ・拖到餵食區的另一邊時，巢自己轉半圈，讓開口朝著餵食區（前提是對面那一側的名額還空著）。
// ・外側的巢接在別座後面，跟著那一座一起動。相鄰的兩座拖開之後，中間打通的短管就收掉；放回相鄰的位置會再接起來。
// 這個檔案只有規則與幾何，不碰畫面。
import { DESK, WORLD } from './config.js';
import { FACING, GATE, HOME_BOX, INNER, LEAF_BOX, OUTER, PIPE_HALF, PLACE_NAME, SLOT, isOuter, layoutFits, placed } from './leafnest.js';
import { SIG, arrangeDoors, nestTitle, note } from './life.js';
import { shiftOf, useYard } from './yard.js';

const { PI, abs, acos, ceil, floor, hypot, max, min } = Math; const zero = (o) => abs(o[0]) < 0.05 && abs(o[1]) < 0.05; const wrap = (a) => (((a + PI) % (2 * PI)) + 2 * PI) % (2 * PI) - PI; const O = WORLD.outworld; const r1 = (v) => Math.round(v * 10) / 10; const r2 = (v) => Math.round(v * 100) / 100;
export const GAP = 9;                       // 兩座之間至少留多少（mm）
const PORTS = ['e', 's', 'w', 'n']; const TURN = 15;                // 彎管最小的轉彎半徑

const boxOf = (side) => { const B = LEAF_BOX[side]; return { x0: B.x0, y0: B.y0, x1: B.x1, y1: B.y1 }; };
export const yardBox = () => ({ x0: O.x0 - O.wall, y0: O.y0 - O.wall, x1: O.x1 + O.wall, y1: O.y1 + O.wall });
const moveBox = (b, [dx, dy]) => ({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy });
const apart = (a, b) => max(a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1);
const boxGap = (b, x, y) => hypot(max(b.x0 - x, 0, x - b.x1), max(b.y0 - y, 0, y - b.y1));
// 一起動的：裡面那一座加上接在它外側的
export function groupOf(leaf, n) { const q = leaf.nests[n]; const side = isOuter(q.side) ? INNER[q.side] : q.side; return placed(leaf).filter((k) => k.nest.side === side || k.nest.side === OUTER[side]).map((k) => k.n); }
export const headOf = (leaf, n) => { const q = leaf.nests[n]; return isOuter(q.side) ? placed(leaf).find((k) => k.nest.side === INNER[q.side]).n : n; };

// 四個門原本的位置和方向（牆外側）
function doorAt(port, yard) { const b = { e: [1, 0], s: [0, 1], w: [-1, 0], n: [0, -1] }[port]; const base = BASE[port]; const [sx, sy] = shiftOf(port, yard); const g = [base[0] + sx, base[1] + sy]; return { p: b[0] ? [b[0] > 0 ? O.x1 + O.wall : O.x0 - O.wall, g[1]] : [g[0], b[1] > 0 ? O.y1 + O.wall : O.y0 - O.wall], d: b }; }
const BASE = Object.fromEntries(PORTS.map((k) => [k, [...GATE[k].gate]]));

// ---------- 彎管 ----------
// 整條管子：一串很密的點。不能碰到盒子和別的管子、不能出桌子、不能轉太急。行的話回傳長度和總共轉了多少
function pathOk(q, p0, p1, walls, tubes) {
  let len = 0; let turn = 0;
  for (let i = 0; i < q.length; i++) {
    const [x, y] = q[i]; if (i) len += hypot(x - q[i - 1][0], y - q[i - 1][1]); if (x < DESK.x0 + 8 || x > DESK.x1 - 8 || y < DESK.y0 + 8 || y > DESK.y1 - 8) return null;
    if (i > 1) { const [ax, ay] = q[i - 2]; const [bx, by] = q[i - 1]; const l1 = hypot(bx - ax, by - ay); const l2 = hypot(x - bx, y - by); const w = acos(max(-1, min(1, ((bx - ax) * (x - bx) + (by - ay) * (y - by)) / (l1 * l2 || 1)))); turn += w; if (w > 0.02 && (l1 + l2) / 2 / w < TURN - 1) return null; }
    const lim = min(PIPE_HALF + 3, hypot(x - p0[0], y - p0[1]) * 0.72, hypot(x - p1[0], y - p1[1]) * 0.72) - 0.02; for (const w of walls) if (boxGap(w, x, y) < lim) return null;
    if (tubes.some((T) => T.box && hitTube(T, x, y, 14.5))) return null;
  }
  return { q, len, turn, cost: len + turn * 22 };
}
// 一條平順的曲線就接得到
function curve(p0, d0, p1, d1, walls, tubes) {
  const D = hypot(p1[0] - p0[0], p1[1] - p0[1]); let best = null;
  for (const [a, b] of [[0.36, 0.36], [0.5, 0.5], [0.65, 0.65], [0.36, 0.8], [0.8, 0.36], [0.9, 0.9], [1.2, 1.2], [0.5, 1.5], [1.5, 0.5]]) for (const add of [6, 26, 60]) {
    const m = add > 6 ? 0.6 : 1; const ka = D * a * m + add; const kb = D * b * m + add; const c0 = [p0[0] + d0[0] * ka, p0[1] + d0[1] * ka]; const c1 = [p1[0] + d1[0] * kb, p1[1] + d1[1] * kb]; if (best && D > best.cost) return best;
    const q = []; for (let i = 0; i <= 48; i++) { const t = i / 48; const u = 1 - t; q.push([0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * c0[k] + 3 * u * t * t * c1[k] + t * t * t * p1[k])); }
    const r = pathOk(q, p0, p1, walls, tubes); if (r && (!best || r.cost < best.cost)) best = r;
  }
  return best;
}
// 中間有東西擋著：沿著盒子的角落繞過去，轉彎處再修圓
function detour(p0, d0, p1, d1, walls, tubes, lim, R) {
  const at = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k]; const E = R + 4; const N = [at(p0, d0, E), at(p1, d1, E)]; for (const m of [E, E + 26]) for (const w of walls) N.push([w.x0 - m, w.y0 - m], [w.x1 + m, w.y0 - m], [w.x1 + m, w.y1 + m], [w.x0 - m, w.y1 + m]);
  const free = ([x, y]) => x > DESK.x0 + 10 && x < DESK.x1 - 10 && y > DESK.y0 + 10 && y < DESK.y1 - 10 && walls.every((w) => boxGap(w, x, y) > PIPE_HALF + 3); const ok = N.map((p, i) => i < 2 || free(p)); const seen = new Map();
  const clear = (i, j) => { const key = i < j ? i * 999 + j : j * 999 + i; let v = seen.get(key); if (v !== undefined) return v; const [a, b] = [N[i], N[j]]; const n = ceil(hypot(a[0] - b[0], a[1] - b[1]) / 6); v = true; for (let k = 0; k <= n && v; k++) { const x = a[0] + (b[0] - a[0]) * k / (n || 1); const y = a[1] + (b[1] - a[1]) * k / (n || 1); if (walls.some((w) => boxGap(w, x, y) < PIPE_HALF + 3.2) || tubes.some((T) => hitTube(T, x, y, 14.6))) v = false; } seen.set(key, v); return v; };
  const dir = (i, j) => { const l = hypot(N[j][0] - N[i][0], N[j][1] - N[i][1]) || 1; return [(N[j][0] - N[i][0]) / l, (N[j][1] - N[i][1]) / l, l]; }; const bend = (a, b) => acos(max(-1, min(1, a[0] * b[0] + a[1] * b[1]))); const need = (t) => R * Math.tan(t / 2);
  // 狀態：走到哪個角落、從哪裡來。轉彎要留得下修圓的長度
  const left = (i) => hypot(N[i][0] - N[1][0], N[i][1] - N[1][1]); const open = [{ i: 0, d: [...d0, E], room: E, c: 0, f: 0, prev: null }]; const done = new Set(); let steps = 0;
  while (open.length && steps++ < 900) {
    let k = 0; for (let q = 1; q < open.length; q++) if (open[q].f < open[k].f) k = q; const S = open.splice(k, 1)[0]; const key = `${S.i}|${S.prev ? S.prev.i : ''}`; if (done.has(key)) continue; done.add(key);
    if (S.i === 1) {
      const t = bend(S.d, [-d1[0], -d1[1]]); if (t > 2.2 || need(t) > min(S.room, E)) continue; const P = [p1]; for (let q = S; q; q = q.prev) P.unshift(N[q.i]); P.unshift(p0); const pts = [p0];
      for (let q = 1; q < P.length - 1; q++) { const u = [P[q][0] - P[q - 1][0], P[q][1] - P[q - 1][1]]; const v = [P[q + 1][0] - P[q][0], P[q + 1][1] - P[q][1]]; const lu = hypot(...u) || 1; const lv = hypot(...v) || 1; const w = bend([u[0] / lu, u[1] / lu], [v[0] / lv, v[1] / lv]); if (w < 0.03) { pts.push(P[q]); continue; } const g = need(w); const A = [P[q][0] - u[0] / lu * g, P[q][1] - u[1] / lu * g]; const s = u[0] * v[1] - u[1] * v[0] > 0 ? 1 : -1; const c = [A[0] - u[1] / lu * R * s, A[1] + u[0] / lu * R * s]; const a0 = Math.atan2(A[1] - c[1], A[0] - c[0]); const n = max(2, ceil(w / 0.2)); for (let e = 0; e <= n; e++) pts.push([c[0] + Math.cos(a0 + s * w * e / n) * R, c[1] + Math.sin(a0 + s * w * e / n) * R]); }
      pts.push(p1); const q = [pts[0]]; for (let e = 1; e < pts.length; e++) { const a = q[q.length - 1]; const b = pts[e]; const l = hypot(b[0] - a[0], b[1] - a[1]); if (l < 0.5) continue; const n = ceil(l / 6); for (let z = 1; z <= n; z++) q.push([a[0] + (b[0] - a[0]) * z / n, a[1] + (b[1] - a[1]) * z / n]); }
      const r = pathOk(q, p0, p1, walls, tubes); if (r) return r; continue;
    }
    for (let j = 1; j < N.length; j++) { if (j === S.i || !ok[j] || !(S.prev && done.has(`${j}|${S.i}`) ? false : true)) continue; const d = dir(S.i, j); const t = bend(S.d, d); if (t > 2.2) continue; const g = need(t); if (g > S.room || g > d[2] || !clear(S.i, j)) continue; const c = S.c + d[2] + t * 22; if (c + left(j) < lim) open.push({ i: j, d, room: d[2] - g, c, f: c + left(j), prev: S }); }
  }
  return null;
}
// 從 p0 沿 d0 出去、到 p1（d1 是巢口朝外的方向）。walls：不能碰到的盒子；tubes：已經有的彎管。接不到回傳 null
export function route(p0, d0, p1, d1, walls, tubes, lim = 1200) {
  if (hypot(p1[0] - p0[0], p1[1] - p0[1]) > lim) return null; const best = curve(p0, d0, p1, d1, walls, tubes) || detour(p0, d0, p1, d1, walls, tubes, lim, 30) || detour(p0, d0, p1, d1, walls, tubes, lim, 17); if (!best) return null;
  // 直的地方一段就好，轉彎的地方切細：每一小段轉不到 20 度
  const { q } = best; const pts = [p0.map(r1)]; let acc = 0; for (let i = 1; i < q.length - 1; i++) { const a = q[i - 1]; const b = q[i]; const c = q[i + 1]; const w = acos(max(-1, min(1, ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / ((hypot(b[0] - a[0], b[1] - a[1]) * hypot(c[0] - b[0], c[1] - b[1])) || 1)))); const l = pts[pts.length - 1]; const big = acc + w > 0.3 && hypot(b[0] - l[0], b[1] - l[1]) > 2.5; if (big || (w < 0.01 && acc > 0.04)) { pts.push([r1(b[0]), r1(b[1])]); acc = 0; } acc += w; }
  pts.push(p1.map(r1)); return { pts, len: best.len };
}
// 離管子的中心線多近
function hitTube(T, x, y, lim) { const b = T.box; if (x < b.x0 - lim || x > b.x1 + lim || y < b.y0 - lim || y > b.y1 + lim) return false; const P = T.pts; for (let i = 1; i < P.length; i++) { const [ax, ay] = P[i - 1]; const vx = P[i][0] - ax; const vy = P[i][1] - ay; const t = max(0, min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1))); const dx = ax + vx * t - x; const dy = ay + vy * t - y; if (dx * dx + dy * dy < lim * lim) return true; } return false; }
// 加密的點，用來檢查管子之間的距離
const dense = (pts) => { const o = []; for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]]; const n = ceil(hypot(b[0] - a[0], b[1] - a[1]) / 5); for (let k = 0; k <= n; k++) o.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); } return o; };
const straight = (side) => { const B = LEAF_BOX[side]; const { gate, dir } = GATE[side]; const p = dir[0] ? [dir[0] > 0 ? O.x1 : O.x0, gate[1]] : [gate[0], dir[1] > 0 ? O.y1 : O.y0]; return [p, B.gate]; };
// 在原本位置時的直管
export const homeTube = (side) => { const { gate, dir } = HOME_BOX[side]; return [dir[0] ? [dir[0] > 0 ? O.x1 : O.x0, gate[1]] : [gate[0], dir[1] > 0 ? O.y1 : O.y0], [...gate]]; };
const tubeOf = (nest) => { const pts = nest.tube ? nest.tube.pts : straight(nest.side); const T = dense(pts); T.pts = pts; T.box = { x0: min(...pts.map((p) => p[0])), y0: min(...pts.map((p) => p[1])), x1: max(...pts.map((p) => p[0])), y1: max(...pts.map((p) => p[1])) }; return T; };

// ---------- 能不能放 ----------
// 現在能不能動桌上的巢；空陣列代表可以
export function moveBlocks(save) {
  const leaf = save.leaf; if (!leaf || save.colony.nest.type !== 'leaf') return ['全群住進葉巢後才能換']; if (leaf.next !== null) return ['蟻后正在換房間'];
  if (leaf.nests.some((q) => q.out)) return ['正在收一座巢']; if (leaf.nests.some((q) => q.side && q.floor)) return ['新的巢先縫好第一間'];
  if (save.life.vacation) return ['休假中']; if (save.hunt) return ['狩獵還沒結束']; return [];
}
// 只算位置用的輕量副本：試擺時不必複製整份存檔
const bare = (save) => ({ yard: save.yard, leaf: { nests: save.leaf.nests.map((q) => ({ side: q.side, home: q.home, kind: q.kind, gate: q.gate, off: q.off, tube: q.tube, rooms: q.rooms, pipes: q.pipes })) } });
export const centerOf = (save, n) => { useYard(save); const B = boxOf(save.leaf.nests[headOf(save.leaf, n)].side); return [(B.x0 + B.x1) / 2, (B.y0 + B.y1) / 2]; };

// 轉半圈後的房間（座標是對面那一側原本的位置）。第一間對不準開口時整組挪一點；放不下回傳 null
function turned(nest) {
  const side = FACING[nest.side]; const A = LEAF_BOX[nest.side]; const B = LEAF_BOX[side]; let rooms = nest.rooms.map((q) => ({ ...q, c: [r1(B.x0 + A.x1 - q.c[0]), r1(B.y0 + A.y1 - q.c[1])] })); const slip = [0, 0]; const k = B.dir[0] ? 1 : 0; const d = r1(B.gate[k] - rooms[0].c[k]); if (abs(d) > 4) { slip[k] = d; rooms = rooms.map((q) => ({ ...q, c: [r1(q.c[0] + slip[0]), r1(q.c[1] + slip[1])] })); }
  return layoutFits(side, rooms, nest.pipes) ? { side, rooms, map: (x, y) => [B.x0 + A.x1 - x + slip[0], B.y0 + A.y1 - y + slip[1]] } : null;
}
// 盒子放在 side 那一側原本的位置再加上 off，行不行
function tryAt(save, n, side, off) {
  let offC = null; const leaf = save.leaf; const ids = groupOf(leaf, n); const mine = ids.map((i) => { const q = leaf.nests[i]; const k = i === n ? side : q.side; const was = i === n && side !== q.side ? [0, 0] : q.off || [0, 0]; return moveBox(boxOf(k), [off[0] - was[0], off[1] - was[1]]); });
  const rest = placed(leaf).filter((q) => !ids.includes(q.n)); const others = rest.map((q) => boxOf(q.nest.side)); const Y = yardBox();
  if (mine.some((b) => b.x0 < DESK.x0 + 4 || b.y0 < DESK.y0 + 4 || b.x1 > DESK.x1 - 4 || b.y1 > DESK.y1 - 4)) return { why: '超出桌子' };
  if (mine.some((b) => apart(b, Y) < GAP)) return { why: '和餵食區疊在一起' }; if (mine.some((b) => others.some((o) => apart(b, o) < GAP))) return { why: '和別座太近' };
  const heads = rest.filter((q) => !isOuter(q.nest.side)); const tubes = heads.map((q) => tubeOf(q.nest)); if (tubes.some((T) => T.some(([x, y]) => mine.some((b) => boxGap(b, x, y) < PIPE_HALF + 2)))) return { why: '壓到別座的管子' };
  { const b = mine[ids.indexOf(n)]; offC = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]; }
  // 放回原本的位置：用原本筆直的短管
  const free = PORTS.filter((k) => !heads.some((q) => (q.nest.tube ? q.nest.tube.port : q.nest.side) === k)); if (zero(off) && free.includes(side)) return { side, off: [0, 0], tube: null, len: 0, c: offC };
  const B = LEAF_BOX[side]; const was = side === leaf.nests[n].side ? leaf.nests[n].off || [0, 0] : [0, 0]; const gate = [B.gate[0] + off[0] - was[0], B.gate[1] + off[1] - was[1]]; const out = [-B.dir[0], -B.dir[1]]; const walls = [Y, ...others, ...mine]; let best = null;
  for (const { D, port } of free.map((k) => ({ port: k, D: doorAt(k, save.yard) })).sort((a, b) => hypot(a.D.p[0] - gate[0], a.D.p[1] - gate[1]) - hypot(b.D.p[0] - gate[0], b.D.p[1] - gate[1]))) { const R = route(D.p, D.d, gate, out, walls, tubes, best ? best.len + 60 : 1200); if (R && (!best || R.len < best.len)) best = { port, ...R }; }
  return best ? { side, off, tube: { port: best.port, pts: best.pts }, len: best.len, c: offC } : { why: '管子接不到' };
}
// 把第 n 座的中心放到 c：回傳 { why } 或 { side, off, tube, len }。轉半圈比較順就轉；靠近能和別座打通的位置會對齊過去
export function planPlace(save, n, c, { snap = true } = {}) {
  useYard(save); const leaf = save.leaf; n = headOf(leaf, n); const nest = leaf.nests[n]; const other = FACING[nest.side]; const solo = groupOf(leaf, n).length === 1; const at = (side) => { const B = boxOf(side); const was = side === nest.side ? nest.off || [0, 0] : [0, 0]; let off = [r1(c[0] - (B.x0 + B.x1) / 2 + was[0]), r1(c[1] - (B.y0 + B.y1) / 2 + was[1])]; if (snap) { const near = [[0, 0], ...placed(leaf).filter((q) => q.nest.off && !groupOf(leaf, n).includes(q.n)).map((q) => q.nest.off)].filter((o) => hypot(o[0] - off[0], o[1] - off[1]) < 8).sort((a, b) => hypot(a[0] - off[0], a[1] - off[1]) - hypot(b[0] - off[0], b[1] - off[1]))[0]; if (near) off = [...near]; } return off; };
  const a = tryAt(save, n, nest.side, at(nest.side)); if (!solo || leaf.nests.some((q) => q.side === other || q.side === OUTER[other]) || (!a.why && a.len < 70)) return a; if (['超出桌子', '和餵食區疊在一起', '和別座太近', '壓到別座的管子'].includes(a.why)) return a;
  const b = tryAt(save, n, other, at(other)); return !b.why && (a.why || b.len < a.len * 0.8) && turned(nest) ? b : a;
}

// ---------- 真的搬過去 ----------
// moves：{ 編號: planPlace 的結果 }。房間、螞蟻、卵、垃圾跟著走；走在管子裡的先放進那一座的第一間
export function applyPlaces(save, moves, now, text = '') {
  useYard(save); const leaf = save.leaf; const inYard = (x, y) => x > O.x0 && x < O.x1 && y > O.y0 && y < O.y1; const G = []; let k = 0;
  for (const [key, m] of Object.entries(moves)) {
    const n = +key; const nest = leaf.nests[n]; const ids = groupOf(leaf, n); const was = nest.off || [0, 0]; const T = m.side !== nest.side ? turned(nest) : null; if (m.side !== nest.side && !T) return false;
    const d = [r1(m.off[0] - was[0]), r1(m.off[1] - was[1])]; const boxes = ids.map((i) => boxOf(leaf.nests[i].side)); G.push({ n, m, ids, T, d, boxes, path: tubeOf(nest), home: () => leaf.nests[n].rooms[0], map: T ? (x, y, a) => { const p = T.map(x, y); return [p[0] + m.off[0], p[1] + m.off[1], wrap(a + PI)]; } : (x, y, a) => [x + d[0], y + d[1], a] });
  }
  const stay = placed(leaf).filter((q) => !G.some((g) => g.ids.includes(q.n))); const still = stay.map((q) => boxOf(q.nest.side)); const paths = stay.filter((q) => !isOuter(q.nest.side)).map((q) => tubeOf(q.nest)); const inside = (b, x, y) => x > b.x0 - 1 && x < b.x1 + 1 && y > b.y0 - 1 && y < b.y1 + 1; const near = (P, x, y) => P.some(([X, Y]) => hypot(X - x, Y - y) < 9);
  // 這個位置要去哪裡；null 是不用動。late：房間搬好之後才算得出來的
  const go = (x, y, a = 0) => {
    if (inYard(x, y)) return null; const g = G.find((q) => q.boxes.some((b) => inside(b, x, y))); if (g) return { p: g.map(x, y, a) }; if (still.some((b) => inside(b, x, y)) || paths.some((P) => near(P, x, y))) return null;
    // 兩座一起動的，中間的短管也跟著走；其他的在要換掉的管子裡
    let best = null; for (const q of G) { const D = min(...q.boxes.map((b) => boxGap(b, x, y))); if (!best || D < best.D) best = { q, D }; } if (!best) return null; const { q } = best; if (q.ids.length > 1 && q.boxes.filter((b) => boxGap(b, x, y) < 13).length > 1) return { p: q.map(x, y, a) };
    k++; return { q, t: k * 2.4 };
  };
  const list = []; for (const a of save.colony.ants) { const r = go(a.x, a.y, a.a); if (r) list.push([r, (x, y, t) => { a.x = r2(x); a.y = r2(y); if (t !== undefined) a.a = t; }]); }
  for (const w of save.refuse.items) if (w.n === null) { const r = go(w.x, w.y); if (r) list.push([r, (x, y) => { w.x = r2(x); w.y = r2(y); }]); } for (const b of save.colony.brood) if (b.drop) { const r = go(...b.drop); if (r) list.push([r, (x, y) => { b.drop = [r2(x), r2(y)]; }]); }
  const moved = G.flatMap((g) => g.ids); leaf.doors = leaf.doors.filter((d) => { const [a, b] = [d.a, d.b].map((R) => floor(R / SLOT)); const g = G.find((q) => q.ids.includes(a) && q.ids.includes(b)); if (g) d.t = r1(d.t + g.d[1]); return !!g || (!moved.includes(a) && !moved.includes(b)); });
  for (const { n, m, ids, T, d } of G) {
    const nest = leaf.nests[n]; if (T) { nest.rooms = T.rooms.map((q) => ({ ...q, c: [r1(q.c[0] + m.off[0]), r1(q.c[1] + m.off[1])] })); nest.side = nest.home = m.side; nest.sig = SIG(nest); }
    for (const i of ids) { const q = leaf.nests[i]; if (!T) for (const r of q.rooms) r.c = [r1(r.c[0] + d[0]), r1(r.c[1] + d[1])]; if (Number.isFinite(q.gate)) q.gate = r1(q.gate + d[1]); if (zero(m.off)) delete q.off; else q.off = [...m.off]; } if (m.tube) nest.tube = m.tube; else delete nest.tube;
  }
  for (const [r, set] of list) if (r.p) set(...r.p); else { const h = r.q.home(); set(h.c[0] + Math.cos(r.t) * h.rx * 0.3, h.c[1] + Math.sin(r.t) * h.ry * 0.3); }
  useYard(save); arrangeDoors(leaf); if (text) note(save, 'annex', text, now); return true;
}
export function setPlace(save, n, c, now, say = true) { const p = planPlace(save, n, c); if (p.why) return false; n = headOf(save.leaf, n); return applyPlaces(save, { [n]: p }, now) && (say && note(save, 'annex', `把${nestTitle(save.leaf.nests[n])}搬到${PLACE_NAME[save.leaf.nests[n].side]}`, now), true); }

// 拖餵食區：等於其他每一座一起往反方向移。回傳 { why } 或 { 編號: 新的位置 }。前一座擋到後一座時，換個順序再試
export function planYard(save, by) {
  const T = bare(save); const heads = placed(T.leaf).filter((q) => !isOuter(q.nest.side)).map((q) => q.n); const C = Object.fromEntries(heads.map((n) => { const c = centerOf(T, n); return [n, [c[0] - by[0], c[1] - by[1]]]; })); let why = '';
  // 先全部移過去、管子拿掉，再一條一條接
  for (const start of heads.map((_, i) => i)) {
    const D = bare(save); const out = {}; useYard(D); for (const n of heads) { const q = D.leaf.nests[n]; const o = q.off || [0, 0]; const off = [r1(o[0] - by[0]), r1(o[1] - by[1])]; for (const i of groupOf(D.leaf, n)) D.leaf.nests[i].off = off; }
    for (const n of heads) D.leaf.nests[n].tube = { port: '', pts: [[-9999, -9999], [-9998, -9999]] }; let ok = true;
    for (let j = 0; j < heads.length && ok; j++) { const n = heads[(start + j) % heads.length]; const p = planPlace(D, n, C[n], { snap: false }); if (p.why) { why = p.why; ok = false; break; } const side = D.leaf.nests[n].side; if (p.side !== side) { const t = turned(D.leaf.nests[n]); if (!t) { why = '管子接不到'; ok = false; break; } Object.assign(D.leaf.nests[n], { side: p.side, home: p.side }); } D.leaf.nests[n].off = zero(p.off) ? undefined : p.off; D.leaf.nests[n].tube = p.tube || undefined; out[n] = p; }
    if (ok) return { moves: out }; if (['超出桌子', '和餵食區疊在一起'].includes(why)) break;
  }
  return { why: { 和餵食區疊在一起: '和巢疊在一起', 和別座太近: '管子接不到', 壓到別座的管子: '管子接不到' }[why] || why || '管子接不到' };
}

// ---------- 自動找位置 ----------
// 原本的位置被佔走時，從餵食區往外找最近的空位
export function findSpot(save, n) {
  useYard(save); n = headOf(save.leaf, n); const nest = save.leaf.nests[n]; const B = boxOf(nest.side); const was = nest.off || [0, 0]; const home = [(B.x0 + B.x1) / 2 - was[0], (B.y0 + B.y1) / 2 - was[1]]; const h = planPlace(save, n, home); if (!h.why) return h;
  let best = null; for (let ring = 1; ring < 9 && !best; ring++) for (let i = 0; i < 8 * ring; i++) { const t = i / (8 * ring) * 2 * PI; const p = planPlace(save, n, [home[0] + Math.cos(t) * ring * 55, home[1] + Math.sin(t) * ring * 45]); if (!p.why && (!best || p.len < best.len)) best = p; } return best || h;
}
// 盒子 b 的位置是不是空的（外側要接新巢時用）
export function clearAt(save, side) { useYard(save); const b = boxOf(side); if (b.x0 < DESK.x0 + 4 || b.x1 > DESK.x1 - 4 || b.y0 < DESK.y0 + 4 || b.y1 > DESK.y1 - 4 || apart(b, yardBox()) < GAP) return false; const P = placed(save.leaf).filter((q) => q.nest.side !== side); return P.every((q) => apart(b, boxOf(q.nest.side)) >= GAP) && P.filter((q) => !isOuter(q.nest.side)).every((q) => tubeOf(q.nest).every(([x, y]) => boxGap(b, x, y) >= PIPE_HALF + 2)); }
// 新買的、從倉庫拿出來的：原本的位置有東西就放到旁邊的空位
export function settleNew(save, n, now) { const nest = save.leaf.nests[n]; if (isOuter(nest.side) || !save.leaf.nests.some((q) => q.off)) return true; const p = findSpot(save, n); return !p.why && applyPlaces(save, { [n]: p }, now); }
// 換了餵食區的大小之後，彎管要重接；接不到的換到最近的空位
export function retube(save) {
  if (!save.leaf || !save.leaf.nests.some((q) => q.off)) return; for (const { nest, n } of placed(save.leaf)) if (nest.off && !isOuter(nest.side)) { nest.tube = { port: '', pts: [[-9999, -9999], [-9998, -9999]] }; }
  for (const { nest, n } of placed(save.leaf)) if (nest.off && !isOuter(nest.side)) { let p = planPlace(save, n, centerOf(save, n)); if (p.why) p = findSpot(save, n); if (!p.why) applyPlaces(save, { [n]: p }, 0); }
  useYard(save);
}
