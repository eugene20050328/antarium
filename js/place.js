// 自由擺放：每一座巢（連同裡面的螞蟻、卵、幼蟲）都可以自己拖到桌上的任何地方，餵食區也可以。只要不疊在一起、管子接得到。
// ・巢記下離原本位置多遠（nest.off）和接出去的管子（nest.tube，格式在 leafnest.js）。沒動過的巢兩樣都沒有。
// ・管子兩頭的開口沿著牆找，取最短、最順的一條：靠得近就是一小段直管，隔著東西才繞。動到哪一座，相關的管子都重新接。
// ・縫好的房間都在另一頭、管子得繞到後面時，手上那一座會自己轉半圈（nest.turn），讓房間朝著要接的地方。
// ・外側的巢接在裡面那一座後面；拖到餵食區旁邊、直接接比較近時，就改接餵食區。
// ・相鄰的兩座拖開之後，中間打通的短管就收掉；放回相鄰的位置會再接起來。
// 這個檔案只有規則與幾何，不碰畫面。
import { DESK, REFUSE, WORLD, dishOf } from './config.js';
import { GATE, HOME_BOX, INNER, LEAF_BOX, OUTER, PIPE_HALF, PLACE_NAME, endsOf, isOuter, outerDoor, placed, portAt, touching, wallPorts } from './leafnest.js';
import { arrangeDoors, nestTitle, note } from './life.js';
import { sceneGeometry, sceneOf, zoneAt } from './geometry.js';
import { flatAt, useYard } from './yard.js';

const { PI, abs, acos, ceil, hypot, max, min } = Math; const zero = (o) => !o || (abs(o[0]) < 0.05 && abs(o[1]) < 0.05); const O = WORLD.outworld; const r1 = (v) => Math.round(v * 10) / 10; const r2 = (v) => Math.round(v * 100) / 100;
export const GAP = 9;                       // 兩座之間至少留多少（mm）
const TURN = 15; const BEND = 22;           // 彎管最小的轉彎半徑；轉一個弧度等於多走多少（mm）

const boxOf = (side) => { const B = LEAF_BOX[side]; return { x0: B.x0, y0: B.y0, x1: B.x1, y1: B.y1 }; };
export const yardBox = () => ({ x0: O.x0 - O.wall, y0: O.y0 - O.wall, x1: O.x1 + O.wall, y1: O.y1 + O.wall });
const apart = (a, b) => max(a.x0 - b.x1, b.x0 - a.x1, a.y0 - b.y1, b.y0 - a.y1);
const wrap = (a) => (((a + PI) % (2 * PI)) + 2 * PI) % (2 * PI) - PI;
// 整座轉半圈
export const turnRooms = (rooms, b) => rooms.map((q) => ({ ...q, c: [r1(b.x0 + b.x1 - q.c[0]), r1(b.y0 + b.y1 - q.c[1])] }));
const boxGap = (b, x, y) => hypot(max(b.x0 - x, 0, x - b.x1), max(b.y0 - y, 0, y - b.y1));

// ---------- 彎管 ----------
// 整條管子：一串很密的點。不能碰到盒子和別的管子、不能出桌子、不能轉太急。行的話回傳長度和總共轉了多少
function pathOk(q, p0, p1, walls, tubes, loose = false) {      // loose：已經整理成一段一段的，不看轉彎半徑
  let len = 0; let turn = 0;
  for (let i = 0; i < q.length; i++) {
    const [x, y] = q[i]; if (i) len += hypot(x - q[i - 1][0], y - q[i - 1][1]); if (x < DESK.x0 + 8 || x > DESK.x1 - 8 || y < DESK.y0 + 8 || y > DESK.y1 - 8) return null;
    if (i > 1) { const [ax, ay] = q[i - 2]; const [bx, by] = q[i - 1]; const l1 = hypot(bx - ax, by - ay); const l2 = hypot(x - bx, y - by); const w = acos(max(-1, min(1, ((bx - ax) * (x - bx) + (by - ay) * (y - by)) / (l1 * l2 || 1)))); turn += w; if (!loose && w > 0.02 && (l1 + l2) / 2 / w < TURN - 1) return null; }
    const lim = min(PIPE_HALF + 3, hypot(x - p0[0], y - p0[1]) * 0.72, hypot(x - p1[0], y - p1[1]) * 0.72) - 0.02; for (const w of walls) if (boxGap(w, x, y) < lim) return null;
    if (tubes.some((T) => T.box && hitTube(T, x, y, 14.5))) return null;
  }
  return { q, len, turn, cost: len + turn * BEND };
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
// 整理成存檔用的點：直的地方一段就好，轉彎的地方切細，每一小段轉不到 20 度
function tidy(q, p0, p1) {
  const pts = [p0.map(r1)]; let acc = 0; for (let i = 1; i < q.length - 1; i++) { const a = q[i - 1]; const b = q[i]; const c = q[i + 1]; const w = acos(max(-1, min(1, ((b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])) / ((hypot(b[0] - a[0], b[1] - a[1]) * hypot(c[0] - b[0], c[1] - b[1])) || 1)))); const l = pts[pts.length - 1]; const big = acc + w > 0.3 && hypot(b[0] - l[0], b[1] - l[1]) > 2.5; if (big || (w < 0.01 && acc > 0.04)) { pts.push([r1(b[0]), r1(b[1])]); acc = 0; } acc += w; }
  pts.push(p1.map(r1)); return pts;
}
const between = (p0, p1) => { const n = max(2, ceil(hypot(p1[0] - p0[0], p1[1] - p0[1]) / 4)); return Array.from({ length: n + 1 }, (_, i) => [p0[0] + (p1[0] - p0[0]) * i / n, p0[1] + (p1[1] - p0[1]) * i / n]); };
// 離管子的中心線多近
function hitTube(T, x, y, lim) { const b = T.box; if (x < b.x0 - lim || x > b.x1 + lim || y < b.y0 - lim || y > b.y1 + lim) return false; const P = T.pts; for (let i = 1; i < P.length; i++) { const [ax, ay] = P[i - 1]; const vx = P[i][0] - ax; const vy = P[i][1] - ay; const t = max(0, min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1))); const dx = ax + vx * t - x; const dy = ay + vy * t - y; if (dx * dx + dy * dy < lim * lim) return true; } return false; }
const tubeOf = (pts) => ({ pts, box: { x0: min(...pts.map((p) => p[0])), y0: min(...pts.map((p) => p[1])), x1: max(...pts.map((p) => p[0])), y1: max(...pts.map((p) => p[1])) } });
export const tubeLen = (pts) => pts.reduce((n, p, i) => (i ? n + hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

// ---------- 開口 ----------
const WALLS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const wallPoint = ([dx, dy], c) => (dx ? [dx > 0 ? O.x1 + O.wall : O.x0 - O.wall, c] : [c, dy > 0 ? O.y1 + O.wall : O.y0 - O.wall]);
// 餵食區的牆上開一個口，裡面走不走得過去：不被盤子擋住、旁邊沒有石頭和枯木
const dishesClear = (D, w, d, pad = 6.5) => ['sugar', 'water'].every((k) => { const f = D.feeders[k]; const u = (d[0] ? (d[0] > 0 ? O.x1 - f.x : f.x - O.x0) : d[1] > 0 ? O.y1 - f.y : f.y - O.y0) - 8; return hypot(max(0, u), d[0] ? f.y - w[1] : f.x - w[0]) > dishOf(f).r + pad; });
const doorFree = (D, w, d) => dishesClear(D, w, d) && [5, 11, 17].every((k) => flatAt(w[0] - d[0] * (k + O.wall), w[1] - d[1] * (k + O.wall), 6));
const farFrom = (list, w, d) => list.every((q) => hypot(q.w[0] - w[0], q.w[1] - w[1]) > (q.d[0] === d[0] && q.d[1] === d[1] ? 17 : 14));
// 餵食區四面牆上可以開口的地方。facing：巢那一頭的開口，正對著它們的位置也算進去，才接得出筆直的管子
function yardPorts(D, facing, taken) {
  const out = []; const heap = D.heap; for (const d of WALLS) {
    const [a, b] = d[0] ? [O.y0 + 12, O.y1 - 12] : [O.x0 + 12, O.x1 - 12]; const k = d[0] ? 1 : 0; const list = new Set(); for (let c = a; c <= b; c += 6) list.add(r1(c)); for (const q of facing) if (q.d[0] === -d[0] && q.d[1] === -d[1] && q.w[k] >= a && q.w[k] <= b) list.add(r1(q.w[k]));
    for (const c of list) { const w = wallPoint(d, c); if (farFrom(taken, w, d) && doorFree(D, w, d)) out.push({ w: w.map(r1), d, len: heap && hypot(heap[0] - w[0], heap[1] - w[1]) < REFUSE.offGate + 6 ? 60 : 0 }); }
  } return out;
}
// 兩頭各選一個開口的所有組合，由好到壞：近、正對著、裡面的通道短
function pairs(P, Q) {
  const out = []; for (const a of P) for (const b of Q) {
    const vx = b.w[0] - a.w[0]; const vy = b.w[1] - a.w[1]; const D = Math.sqrt(vx * vx + vy * vy); if (D < 5) continue; const face = a.d[0] === -b.d[0] && a.d[1] === -b.d[1]; const side = face ? abs(a.d[0] ? vy : vx) : 99; const ca = (a.d[0] * vx + a.d[1] * vy) / D; const cb = -(b.d[0] * vx + b.d[1] * vy) / D; const line = side < 2.1 && ca > 0;
    if (!line && D < 14) continue; out.push({ a, b, line, D, s: D + (line ? 0 : BEND * 1.25 * (acos(max(-1, min(1, ca))) + acos(max(-1, min(1, cb))))) + (a.len + b.len) * 0.5 });
  } return out.sort((p, q) => p.s - q.s);
}
const inner = (p) => (p.a.len + p.b.len) * 0.5;
// 第 n 座接到 to（-1 是餵食區）最好的一條管子
function link(D, n, to, walls, tubes, taken) {
  const leaf = D.leaf; const Q = wallPorts(leaf, n); if (!Q.length) return null; const P = to < 0 ? yardPorts(D, Q, taken) : wallPorts(leaf, to, true); const all = pairs(P, Q); if (!all.length) return null; let best = null; const old = leaf.nests[n].old; const done = [];
  const take = (p, r) => { const cost = r.cost + inner(p); if (!best || cost < best.cost) best = { cost, len: r.len, ideal: all[0].s, tube: { to, pts: r.line ? [p.a.w.map(r1), p.b.w.map(r1)] : tidy(r.q, p.a.w, p.b.w), a: { w: p.a.w.map(r1), d: p.a.d, ...(to < 0 ? {} : { R: p.a.R }) }, b: { w: p.b.w.map(r1), d: p.b.d, R: p.b.R } } }; };
  let tries = 0; for (const p of all) {
    if (tries > 13 || (best && p.s >= best.cost)) break; if (done.some((q) => q.a.d === p.a.d && q.b.d === p.b.d && hypot(q.a.w[0] - p.a.w[0], q.a.w[1] - p.a.w[1]) + hypot(q.b.w[0] - p.b.w[0], q.b.w[1] - p.b.w[1]) < 13)) continue; let r = null;
    if (p.line) { const k = p.a.d[0] ? 1 : 0; if (abs(p.a.w[k] - p.b.w[k]) > 0.01) { const w = [...p.a.w]; w[k] = p.b.w[k]; if (to >= 0 && !portAt(leaf, to, w, p.a.d, p.a.R)) continue; p.a = { ...p.a, w }; } r = pathOk(between(p.a.w, p.b.w), p.a.w, p.b.w, walls, tubes); if (r) r.line = true; } else { tries++; r = curve(p.a.w, p.a.d, p.b.w, p.b.d, walls, tubes); }
    if (r) { take(p, r); if (r.line) break; } if (!p.line) done.push(p);
  }
  // 都被擋住：每一種牆面的組合各挑最好的，繞過去
  if (!best) { const seen = new Set(); for (const p of all) { const key = `${p.a.d}|${p.b.d}`; if (seen.has(key)) continue; seen.add(key); if (seen.size > 7 || (best && p.s >= best.cost)) break; const r = detour(p.a.w, p.a.d, p.b.w, p.b.d, walls, tubes, best ? best.len + 80 : 1300, 30) || detour(p.a.w, p.a.d, p.b.w, p.b.d, walls, tubes, best ? best.len + 80 : 1300, 17); if (r) take(p, r); } }
  // 原本那一條還能用、也沒有差很多，就不換，畫面才不會一直跳
  if (old && old.to === to && best && D.still(n, to) && best.cost > 0) { const has = (l, e) => l.find((q) => q.d[0] === e.d[0] && q.d[1] === e.d[1] && abs(q.w[0] - e.w[0]) + abs(q.w[1] - e.w[1]) < 4.3); const a = to < 0 ? farFrom(taken, old.a.w, old.a.d) && doorFree(D, old.a.w, old.a.d) && { len: 0 } : has(P, old.a); const b = has(Q, old.b); if (a && b) { const L = old.pts; const q = []; L.forEach((p, i) => { if (i) q.push(...between(L[i - 1], p).slice(i > 1 ? 1 : 0)); }); const r = pathOk(q, L[0], L[L.length - 1], walls, tubes, true); if (r && r.cost + (a.len + b.len) * 0.5 < best.cost * 1.1 + 5) best = { cost: r.cost, len: r.len, ideal: all[0].s, tube: old }; } }
  return best;
}

// ---------- 能不能放 ----------
// 現在能不能動桌上的巢；空陣列代表可以
export function moveBlocks(save) {
  const leaf = save.leaf; if (!leaf || save.colony.nest.type !== 'leaf') return ['全群住進葉巢後才能換']; if (leaf.next !== null) return ['蟻后正在換房間'];
  if (leaf.nests.some((q) => q.out)) return ['正在收一座巢']; if (leaf.nests.some((q) => q.side && q.floor)) return ['新的巢先縫好第一間'];
  if (save.life.vacation) return ['休假中']; if (save.hunt) return ['狩獵還沒結束']; return [];
}
// 只算位置用的輕量副本：試擺時不必複製整份存檔
const bare = (save) => ({ sp: save.colony.species, yard: save.yard, feeders: save.feeders, heap: save.refuse && save.refuse.at, leaf: { queen: save.leaf.queen, next: save.leaf.next, nests: save.leaf.nests.map((q) => ({ ...q })), doors: save.leaf.doors.map((d) => ({ ...d })) } });
export const centerOf = (save, n) => { useYard(save); const B = boxOf(save.leaf.nests[n].side); return [(B.x0 + B.x1) / 2, (B.y0 + B.y1) / 2]; };
const innerOf = (leaf, side) => { const q = isOuter(side) && placed(leaf).find((k) => k.nest.side === INNER[side]); return q ? q.n : -1; };
// 每一座都放到指定的位置（offs：編號 → 離原本位置多遠；沒寫的不動），所有的管子一起接好。
// 回傳 { why } 或 { nests, doors, len, D }；D 是擺好之後的樣子，只給畫面用。who：手上拿的是哪一座；skip：先當作不在桌上
export function solve(save, offs = {}, { who = null, skip = [], free = who === null ? [] : [who] } = {}) {
  const D = bare(save); const { leaf } = D; const delta = {}; for (const n of skip) leaf.nests[n].side = null;
  for (const { nest, n } of placed(leaf)) {
    const was = nest.off || [0, 0]; const off = (offs[n] || was).map(r1); const d = delta[n] = [r1(off[0] - was[0]), r1(off[1] - was[1])]; nest.old = nest.tube; nest.tube = undefined; nest.off = zero(off) ? undefined : off;
    if (!zero(d)) { nest.rooms = nest.rooms.map((q) => ({ ...q, c: [r1(q.c[0] + d[0]), r1(q.c[1] + d[1])] })); if (Number.isFinite(nest.gate)) nest.gate = r1(nest.gate + d[1]); }
  }
  D.still = (n, to) => zero(delta[n]) && (to < 0 || zero(delta[to]));
  try {
    useYard(D); const P = placed(leaf); const Y = yardBox(); const box = Object.fromEntries(P.map((q) => [q.n, boxOf(q.nest.side)])); const walls = [Y, ...Object.values(box)];
    for (const { n } of P) { const b = box[n]; if (b.x0 < DESK.x0 + 4 || b.y0 < DESK.y0 + 4 || b.x1 > DESK.x1 - 4 || b.y1 > DESK.y1 - 4) return { why: '超出桌子' }; if (apart(b, Y) < GAP) return { why: '和餵食區疊在一起' }; if (P.some((q) => q.n > n && apart(b, box[q.n]) < GAP)) return { why: '和別座太近' }; }
    // 一起動或都沒動的兩座，中間的短管跟著走
    leaf.doors = leaf.doors.filter((d) => { const [a, b] = [d.a, d.b].map((R) => Math.floor(R / 20)); const T = delta[a] && delta[b] && touching(leaf.nests[a].side, leaf.nests[b].side); if (!T || abs(delta[a][0] - delta[b][0]) > 0.05 || abs(delta[a][1] - delta[b][1]) > 0.05) return false; d.t = r1(d.t + delta[a][T.axis === 'h' ? 1 : 0]); return true; });
    // 在原本位置的照原本的接法；其他的要接管子
    const plain = []; const todo = []; const taken0 = []; const linked = (n) => leaf.doors.some((d) => [d.a, d.b].some((R) => Math.floor(R / 20) === n)); const loose = (n) => free.includes(n) && !linked(n); const flip = (n) => { const q = leaf.nests[n]; q.rooms = turnRooms(q.rooms, box[n]); q.turn = !q.turn || undefined; }; const flat = (n) => { if (leaf.nests[n].turn && loose(n)) flip(n); return !leaf.nests[n].turn; };
    for (const { nest, n } of P) {
      if (!isOuter(nest.side)) { const { gate, dir } = GATE[nest.side]; const w = wallPoint(dir, gate[dir[0] ? 1 : 0]); if (!nest.off && ((zero(delta[n]) && !nest.old) || dishesClear(D, w, dir, 5.9)) && flat(n)) { plain.push(tubeOf([w, [...LEAF_BOX[nest.side].gate]])); taken0.push({ w, d: dir }); } else todo.push(n); continue; }
      const p = innerOf(leaf, nest.side); if (p >= 0 && touching(leaf.nests[p].side, nest.side)) { if (leaf.doors.some((d) => [d.a, d.b].some((R) => Math.floor(R / 20) === n) && [d.a, d.b].some((R) => Math.floor(R / 20) === p))) continue; const d = flat(n) && outerDoor(leaf, p, n); if (d) { leaf.doors.push({ ...d, s: leaf.nests[p].side + nest.side }); continue; } } todo.push(n);
    }
    const from = Object.fromEntries(todo.map((n) => [n, !!leaf.nests[n].turn])); const face = (n, want) => { if (!!leaf.nests[n].turn !== want) flip(n); };
    const join = (n, tubes, taken) => {
      const nest = leaf.nests[n]; if (!isOuter(nest.side)) return link(D, n, -1, walls, tubes, taken); const p = innerOf(leaf, nest.side); const a = p >= 0 && leaf.nests[p].built ? link(D, n, p, walls, tubes, taken) : null; const near = apart(box[n], Y); const b = !a || (near < a.len * 0.7 && a.len > 70) ? link(D, n, -1, walls, tubes, taken) : null; return a && b ? (b.cost * 1.25 + 50 < a.cost ? b : a) : a || b;
    };
    const run = (order) => {
      for (const n of todo) { leaf.nests[n].tube = undefined; face(n, from[n]); } const tubes = [...plain]; const taken = [...taken0]; const out = { cost: 0, len: {}, tube: {}, turn: {}, bad: null };
      for (const n of order) {
        const nest = leaf.nests[n]; let r = join(n, tubes, taken);
        // 繞太遠：轉半圈會不會近很多
        if (loose(n) && !todo.some((k) => leaf.nests[k].tube && leaf.nests[k].tube.to === n)) { const p = innerOf(leaf, nest.side); const gap = p >= 0 ? min(apart(box[n], box[p]), apart(box[n], Y)) : apart(box[n], Y); if (!r || r.cost > max(0, gap) * 1.5 + 60) { flip(n); const q = join(n, tubes, taken); if (q && (!r || q.cost + 30 < r.cost * 0.75)) r = q; else flip(n); } }
        if (!r) { out.bad = n; return out; } nest.tube = r.tube; tubes.push(tubeOf(r.tube.pts)); if (r.tube.to < 0) taken.push(r.tube.a); out.cost += r.cost; out.len[n] = r.len; out.tube[n] = r.tube; out.turn[n] = !!nest.turn; if (r.cost > r.ideal * 1.8 + 60 && !(D.still(n, r.tube.to) && r.tube === nest.old)) out.long = out.long === undefined ? n : out.long;
      } return out;
    };
    const depth = (n) => (isOuter(leaf.nests[n].side) ? 1000 : 0) + max(0, apart(box[n], Y)) + (zero(delta[n]) ? 0 : 400); const base = [...todo].sort((a, b) => depth(a) - depth(b)); const lead = (n) => [n, ...base.filter((k) => k !== n)]; let best = run(base);
    if (best.bad !== null || best.long !== undefined) { const seen = [base.join()]; const more = [best.bad ?? best.long, who, ...base]; let k = 0; for (const n of more) { if (n === null || !todo.includes(n) || k > 2 || (best.bad === null && k > 0)) continue; const o = lead(n); if (seen.includes(o.join())) continue; seen.push(o.join()); k++; const r = run(o); if (r.bad === null && (best.bad !== null || r.cost < best.cost * 0.85)) best = r; } }
    if (best.bad !== null) return { why: '管子接不到' };
    for (const n of todo) { const nest = leaf.nests[n]; face(n, best.turn[n]); nest.tube = best.tube[n]; if (!nest.off) nest.off = [0, 0]; } return { nests: P.map(({ nest, n }) => ({ n, off: nest.off || null, tube: nest.tube || null, turn: !!nest.turn })), doors: leaf.doors, len: best.len, D };
  } finally { for (const q of leaf.nests) { delete q.old; } useYard(save); }
}
// 把第 n 座的中心放到 c。靠近原本的位置、或能和別座打通的位置時，會對齊過去
export function planPlace(save, n, c, { snap = true, offs = {}, skip = [] } = {}) {
  useYard(save); const leaf = save.leaf; const nest = leaf.nests[n]; const B = boxOf(nest.side); const was = nest.off || [0, 0]; let off = [r1(c[0] - (B.x0 + B.x1) / 2 + was[0]), r1(c[1] - (B.y0 + B.y1) / 2 + was[1])];
  if (snap) { const near = [[0, 0], ...placed(leaf).filter((q) => q.n !== n && !skip.includes(q.n)).map((q) => offs[q.n] || q.nest.off || [0, 0])].map((o) => [o, hypot(o[0] - off[0], o[1] - off[1])]).filter((q) => q[1] < 8).sort((a, b) => a[1] - b[1])[0]; if (near) off = [...near[0]]; }
  const p = solve(save, { ...offs, [n]: off }, { who: n, skip }); return p.why ? p : { ...p, off, long: p.len[n] || 0, at: [(B.x0 + B.x1) / 2 + off[0] - was[0], (B.y0 + B.y1) / 2 + off[1] - was[1]] };
}
// 拖餵食區：等於每一座一起往反方向移
export function planYard(save, by) {
  const P = placed(save.leaf); const at = (b) => Object.fromEntries(P.map(({ nest, n }) => [n, [r1((nest.off || [0, 0])[0] - b[0]), r1((nest.off || [0, 0])[1] - b[1])]])); const near = P.map(({ nest }) => nest.off || [0, 0]).find((o) => hypot(o[0] - by[0], o[1] - by[1]) < 6); const to = near ? [...near] : by; const p = solve(save, at(to), { free: P.map((q) => q.n) });
  return p.why ? { why: p.why === '和餵食區疊在一起' ? '和巢疊在一起' : p.why } : { ...p, by: to };
}

// ---------- 真的搬過去 ----------
// plan：planPlace、planYard 或擺放模式的結果。房間、螞蟻、卵、垃圾跟著自己那一座走；原本站在管子裡、現在那裡沒有路的，放進最近那一座的房間
export function applyPlaces(save, plan, now, text = '') {
  if (!plan || plan.why || !plan.nests) return false; useYard(save); const leaf = save.leaf; const inYard = (x, y) => x > O.x0 && x < O.x1 && y > O.y0 && y < O.y1; const G = placed(leaf).map(({ nest, n }) => { const m = plan.nests.find((q) => q.n === n); const was = nest.off || [0, 0]; const off = (m && m.off) || (m ? [0, 0] : was); return { n, m, turn: !!m && !!m.turn !== !!nest.turn, b: boxOf(nest.side), d: [r1(off[0] - was[0]), r1(off[1] - was[1])] }; });
  if (G.some((g) => !g.m)) return false; const go = (x, y) => { if (inYard(x, y)) return null; const g = G.find((q) => x > q.b.x0 - 1 && x < q.b.x1 + 1 && y > q.b.y0 - 1 && y < q.b.y1 + 1); if (!g || (zero(g.d) && !g.turn)) return null; const [X, Y] = g.turn ? [g.b.x0 + g.b.x1 - x, g.b.y0 + g.b.y1 - y] : [x, y]; return [r2(X + g.d[0]), r2(Y + g.d[1]), g.turn]; };
  for (const a of save.colony.ants) { const p = go(a.x, a.y); if (p) { [a.x, a.y] = p; if (p[2]) a.a = wrap(a.a + PI); } } for (const w of save.refuse.items) { const p = go(w.x, w.y); if (p) [w.x, w.y] = p; } for (const b of save.colony.brood) if (b.drop) b.drop = (go(...b.drop) || b.drop).slice(0, 2); if (save.refuse.at) { const p = go(...save.refuse.at); if (p) save.refuse.at = p.slice(0, 2).map(r1); }
  for (const { n, m, d, b, turn } of G) { const q = leaf.nests[n]; if (turn) { q.rooms = turnRooms(q.rooms, b); if (m.turn) q.turn = true; else delete q.turn; } if (!zero(d)) { for (const r of q.rooms) r.c = [r1(r.c[0] + d[0]), r1(r.c[1] + d[1])]; if (Number.isFinite(q.gate)) q.gate = r1(q.gate + d[1]); } if (m.off) q.off = [...m.off]; else delete q.off; if (m.tube) q.tube = JSON.parse(JSON.stringify(m.tube)); else delete q.tube; }
  leaf.doors = plan.doors.map((d) => ({ ...d })); useYard(save); arrangeDoors(leaf); seat(save); if (text) note(save, 'annex', text, now); return true;
}
// 腳下沒有路的（原本站在換掉的管子或通道裡），放進最近那一座的房間
export function seat(save) {
  const leaf = save.leaf; const g = sceneGeometry(sceneOf(save), save); let k = 0; const P = placed(leaf).map(({ nest }) => ({ nest, b: boxOf(nest.side) })); const ok = (x, y) => (x > O.x0 && x < O.x1 && y > O.y0 && y < O.y1) || zoneAt(g, x, y) !== null;
  const spot = (x, y) => { let best = null; for (const q of P) { const d = boxGap(q.b, x, y); if (!best || d < best.d) best = { q, d }; } const { nest } = best.q; const h = nest.rooms[nest.tube ? nest.tube.b.R : 0]; const t = ++k * 2.4; return [r2(h.c[0] + Math.cos(t) * h.rx * 0.3), r2(h.c[1] + Math.sin(t) * h.ry * 0.3)]; };
  for (const a of save.colony.ants) if (!ok(a.x, a.y)) [a.x, a.y] = spot(a.x, a.y); for (const w of save.refuse.items) if (w.n === null && !ok(w.x, w.y)) [w.x, w.y] = spot(w.x, w.y); for (const b of save.colony.brood) if (b.drop && !ok(...b.drop)) b.drop = spot(...b.drop); return k;
}
export function setPlace(save, n, c, now, say = true) { const p = planPlace(save, n, c); if (p.why || !applyPlaces(save, p, now)) return false; if (say) note(save, 'annex', `把${nestTitle(save.leaf.nests[n])}搬到${PLACE_NAME[save.leaf.nests[n].side]}`, now); return true; }

// ---------- 自動找位置 ----------
// 原本的位置被佔走時，從那裡往外找最近的空位
export function findSpot(save, n, more = {}) {
  useYard(save); const nest = save.leaf.nests[n]; const B = boxOf(nest.side); const was = nest.off || [0, 0]; const home = [(B.x0 + B.x1) / 2 - was[0], (B.y0 + B.y1) / 2 - was[1]]; const h = planPlace(save, n, home, more); if (!h.why) return h;
  let best = null; for (let ring = 1; ring < 12 && !best; ring++) for (let i = 0; i < 8 * ring; i++) { const t = i / (8 * ring) * 2 * PI; const p = planPlace(save, n, [home[0] + Math.cos(t) * ring * 55, home[1] + Math.sin(t) * ring * 45], { ...more, snap: false }); if (!p.why && (!best || p.long < best.long)) best = p; } return best || h;
}
// 盒子 b 的位置是不是空的（外側要接新巢時用）。經過這裡的管子會自己讓開
export function clearAt(save, side) { useYard(save); const b = boxOf(side); if (b.x0 < DESK.x0 + 4 || b.x1 > DESK.x1 - 4 || b.y0 < DESK.y0 + 4 || b.y1 > DESK.y1 - 4 || apart(b, yardBox()) < GAP) return false; return placed(save.leaf).every((q) => q.nest.side === side || apart(b, boxOf(q.nest.side)) >= GAP); }
// 新買的、從倉庫拿出來的：原本的位置有東西就放到旁邊的空位
export function settleNew(save, n, now) { if (!save.leaf.nests.some((q) => q.off)) return true; let p = solve(save); if (p.why) p = findSpot(save, n); return applyPlaces(save, p, now); }
// 換了餵食區的大小、或舊的存檔升級之後，管子全部重接；疊在一起的一座一座換到最近的空位
export function retube(save) {
  if (!save.leaf || !save.leaf.nests.some((q) => q.side && q.off)) return true; let p = solve(save);
  if (p.why) { const all = placed(save.leaf); const offs = {}; let skip = all.filter((q) => q.nest.off).map((q) => q.n); for (const n of [...skip].sort((a, b) => isOuter(save.leaf.nests[a].side) - isOuter(save.leaf.nests[b].side))) { skip = skip.filter((k) => k !== n); let q = solve(save, offs, { skip }); if (q.why) q = findSpot(save, n, { offs, skip }); if (q.why) break; offs[n] = q.nests.find((k) => k.n === n).off || [0, 0]; } p = solve(save, offs); if (p.why) p = solve(save, Object.fromEntries(all.map((q) => [q.n, [0, 0]]))); }
  const ok = applyPlaces(save, p, 0); useYard(save); return ok;
}
