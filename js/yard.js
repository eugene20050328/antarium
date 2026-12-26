// 大餵食區：地面、造景、地形高低，以及「桌上的東西擺在哪裡」。
// 餵食區變大後，四座巢往外移。繪圖、尋路、結算都讀 WORLD.outworld、LEAF_BOX、TOUCH，所以換存檔時由 useYard 把這三份改成那一份存檔的擺法。
// 這個檔案只有規則與幾何，不碰畫面。
import { WORLD, YARD } from './config.js';
import { liveSpecies, setSpecies } from './species.js';
import { GATE, HOME_BOX, INNER, LEAF_BOX, PLACE_NAME, SIDE_NAME, TOUCH, isOuter } from './leafnest.js';
import { seededRandom } from './util.js';

const { abs, atan2, cos, floor, hypot, max, min, sin } = Math; const TAU = Math.PI * 2;
const O = WORLD.outworld; const COPY = (q) => JSON.parse(JSON.stringify(q)); const BASE = { out: { ...O }, box: COPY(LEAF_BOX), touch: COPY(TOUCH) };
export const FLOORS = Object.keys(YARD.floors); export const PROPS = Object.keys(YARD.props);
export const newYard = (floorKind, props, seed, now, price, at = null) => ({ floor: floorKind, props: PROPS.filter((k) => props.includes(k)), seed, at: at || planYard(seed, props), boughtAt: now, price });
export const validYard = (q) => q === null || (!!q && FLOORS.includes(q.floor) && Array.isArray(q.props) && q.props.every((k) => PROPS.includes(k)) && new Set(q.props).size === q.props.length && typeof q.seed === 'string' && validPlan(q.at, q.props) && Number.isFinite(q.boughtAt) && Number.isFinite(q.price));

// ---------- 隨機安排每一樣放在哪裡 ----------
// 每一座都不一樣：由 seed 決定，買下時就寫進存檔。只排有勾選的；之後再加買，原本的留在原位，只找新東西的位置（放不下就要換個擺法）。
// 巢的四個出入口（不管有沒有接巢）前面都留空，各樣東西之間也留螞蟻走得過去的距離。
// 座標從餵食區左上角算起（mm）：hill 小山、pond 水、bowl 糖水碗、log 枯木、stones 石頭、plants 花叢、shrubs 灌木、piles 落葉堆、moss 青苔、twigs 細樹枝
const r1 = (v) => Math.round(v * 10) / 10; const POND = 17.4; const BOWL = 7.6; const DISH = 9.4;
const DOORS = [[0, 19], [121, 0], [45, 132], [166, 98]]; const KEYS = { hill: 'hill', log: 'log', stones: 'stones', plants: 'plants', shrubs: 'shrubs', piles: 'piles', moss: 'moss', twigs: 'twigs' };
// 枯木像魚缸裡的沉木：一根彎彎的粗主幹，根部張開，中段分岔。每一支是一串 [u, v, 半徑]
function growWood(rnd, [u, v], t, len, r, small = false) {
  const turn = (rnd() < 0.5 ? -1 : 1) * (0.25 + rnd() * 0.4); const main = []; const dir = []; const n = 6; const RAD = [0.94, 1, 0.9, 0.74, 0.58, 0.42, 0.24]; let a = t - turn / 2;
  for (let i = 0; i <= n; i++) { main.push([u, v, r * RAD[i]]); dir.push(a); u += cos(a) * len / n; v += sin(a) * len / n; a += turn / n + (rnd() - 0.5) * 0.16; }
  const out = [main]; const arm = (i, s, open, l, r0, r1b, bend) => { const p = main[i]; let b = dir[i] + s * open; let x = p[0]; let y = p[1]; const q = [[x, y, r0]]; for (let k = 1; k <= 3; k++) { x += cos(b) * l / 3; y += sin(b) * l / 3; b -= s * bend / 3; q.push([x, y, r0 + (r1b - r0) * k / 3]); } out.push(q); };
  const s = rnd() < 0.5 ? -1 : 1; for (const k of [-1, 1]) arm(0, k, Math.PI - 0.55 - rnd() * 0.5, r * (small ? 1.1 : 1.35 + rnd() * 0.5), r * 0.66, r * 0.3, 0.5);
  if (small) { arm(3, s, 0.9, len * 0.3, r * 0.5, r * 0.24, 0.4); return out; }
  arm(2 + floor(rnd() * 2), s, 0.7 + rnd() * 0.3, len * (0.36 + rnd() * 0.1), r * 0.56, r * 0.2, 0.6); arm(3 + floor(rnd() * 2), -s, 0.65 + rnd() * 0.35, len * (0.22 + rnd() * 0.1), r * 0.44, r * 0.17, 0.4); return out;
}
// 離枯木表面多遠（在裡面是負的）、最近那一點有多粗、離中線多遠、在哪一支、沿著那一支走了幾 mm、在中線的哪一側
export function woodAt(limbs, u, v) {
  let best = [Infinity, 1, 0, 0, 0, 1]; for (let k = 0; k < limbs.length; k++) { const q = limbs[k]; let run = 0; for (let i = 0; i < q.length - 1; i++) { const [ax, ay, ar] = q[i]; const [bx, by, br] = q[i + 1]; const vx = bx - ax; const vy = by - ay; const l2 = vx * vx + vy * vy; const t = max(0, min(1, ((u - ax) * vx + (v - ay) * vy) / l2)); const dx = u - ax - vx * t; const dy = v - ay - vy * t; const d = Math.sqrt(dx * dx + dy * dy); const r = ar + (br - ar) * t; const l = Math.sqrt(l2); if (d - r < best[0]) best = [d - r, r, d, k, run + l * t, vx * dy - vy * dx < 0 ? -1 : 1]; run += l; } } return best;
}
// 這一座的枯木。0.13.19 以前買的只記了兩端，照原本的位置長成短一點、粗一點的
const woods = new WeakMap();
export function woodOf(yard) {
  const L = yard.at.log; if (L.limbs) return L.limbs; if (woods.has(L)) return woods.get(L); const l = hypot(L.b[0] - L.a[0], L.b[1] - L.a[1]); const W2 = growWood(seededRandom('wood|' + yard.seed), L.a, atan2(L.b[1] - L.a[1], L.b[0] - L.a[0]), l + 2, min(6.4, L.r + 1.8), true); woods.set(L, W2); return W2;
}
// kept：要留在原位的；want：勾選的。放不下回傳 null
function tryPlan(rnd, want, kept = {}) {
  const W = YARD.w; const H = YARD.h; const Z = YARD.size; const pick = ([a, b]) => a + (b - a) * rnd(); const near = (u, v) => min(...DOORS.map((g) => hypot(g[0] - u, g[1] - v))); const set = []; const wood = []; const on = (k) => want.includes(k); const at = {};
  let hill = null; const inHill = (u, v, pad) => !!hill && hypot((u - hill.c[0]) / (hill.rx + pad), (v - hill.c[1]) / (hill.ry + pad)) < 1; const crowd = want.length > 6 ? 0.7 : 1;      // 勾得多就排近一點
  const fit = (u, v, r, gap, gate = 14) => u > r + 3 && u < W - r - 3 && v > r + 3 && v < H - r - 3 && !inHill(u, v, r + 2.5) && near(u, v) > r + gate && set.every((q) => hypot(q[0] - u, q[1] - v) > q[2] + r + gap * crowd) && (!wood.length || woodAt(wood, u, v)[0] > r + gap * crowd);
  const find = (r, gap, n, gate) => { for (let i = 0; i < n; i++) { const u = rnd() * W; const v = rnd() * H; if (fit(u, v, r, gap, gate)) return [u, v]; } return null; };
  // 先放留在原位的
  for (const k of Object.keys(KEYS)) if (on(k) && kept[k]) at[k] = kept[k]; if (at.hill) hill = at.hill; if (at.log) wood.push(...(at.log.limbs || [[[...at.log.a, at.log.r], [...at.log.b, at.log.r]]])); if (at.twigs) wood.push(...at.twigs.flat());
  for (const k of ['stones', 'plants', 'shrubs', 'piles']) if (at[k]) for (const q of at[k]) set.push([q[0], q[1], k === 'plants' ? q[2] * 2.6 : q[2]]);
  if (on('hill') && !hill) { const rx = pick(Z.hill) * (want.length > 6 ? 0.76 : 1); const ry = rx * (0.76 + rnd() * 0.1); hill = { c: [rx + 4 + rnd() * (W - 2 * rx - 8), ry + 4 + rnd() * (H - 2 * ry - 8)], rx, ry, h: min(pick(Z.tall), ry * 0.5) }; if (DOORS.some((g) => inHill(...g, 6)) || set.some((q) => inHill(q[0], q[1], q[2] + 2)) || wood.some((q) => q.some((p) => inHill(p[0], p[1], p[2] + 2)))) return null; at.hill = hill; }
  // 水和糖水碗：原本就在的不動（小水池比水碗大，換成水池時要重新看放不放得下）
  const PR = on('pond') ? POND : DISH; let pond = null; let bowl = null; if (kept.pond && (kept.wide || !on('pond') || fit(...kept.pond, PR - 0.1, 0, 0))) { pond = kept.pond; set.push([...pond, PR]); } if (kept.bowl) { bowl = kept.bowl; set.push([...bowl, BOWL]); }
  // 留一個角落給垃圾堆
  const corners = [[W - 11, 11], [W - 11, H - 11], [11, H - 11]].filter((c) => !inHill(...c, 13) && set.every((q) => hypot(q[0] - c[0], q[1] - c[1]) > q[2] + 9)); if (!corners.length) return null; set.push([...corners[floor(rnd() * corners.length)], 12.5]);
  if (!pond) { pond = find(PR, 7, 90); if (!pond) return null; set.push([...pond, PR]); } if (!bowl) { bowl = find(BOWL, 8, 90); if (!bowl) return null; set.push([...bowl, BOWL]); } at.pond = pond; at.bowl = bowl;
  if (on('log') && !at.log) {
    for (let i = 0; i < 420 && !at.log; i++) { const r = pick(Z.thick) * (want.length > 6 ? 0.82 : 1); const L = growWood(rnd, [rnd() * W, rnd() * H], rnd() * TAU, pick(Z.log) * (want.length > 6 ? 0.78 : 1), r); if (!L.every((q) => q.every(([u, v, e]) => fit(u, v, e, 5, 10)))) continue; const q = L[0]; at.log = { a: q[0].slice(0, 2), b: q[q.length - 1].slice(0, 2), r, limbs: L }; wood.push(...L); }
    if (!at.log) return null;
  }
  // 還要有平坦的空地可以放獵物
  if (!at.stones) { let open = 0; for (let i = 0; i < 80; i++) if (fit(rnd() * W, rnd() * H, 11, 0, 8)) open++; if (open < (want.length > 6 ? 8 : 11)) return null; }
  const put = (list, q, r, room = r) => { if (q) { list.push([...q, r]); set.push([...q, room]); } return !!q; };
  // 石頭：先放一兩顆大的（扁扁的，蟑螂躲得進去），再放水池邊的，其餘散在各處，大小不一
  let big = null; if (on('stones') && !at.stones) { big = []; const r = pick(Z.big); if (!put(big, find(r, 6, 200, 13), r)) return null; const r2 = r * (0.62 + rnd() * 0.22); put(big, find(r2, 6, 120, 13), r2); }
  if (on('shrubs') && !at.shrubs) { const l = []; const n = want.length > 6 ? 2 : floor(pick(Z.shrubs)); for (let i = 0; i < n; i++) { const r = i ? pick([Z.shrub[0], Z.shrub[1] * 0.72]) : pick([Z.shrub[1] * 0.8, Z.shrub[1]]) * (want.length > 6 ? 0.85 : 1); if (!put(l, find(r, 4, i ? 120 : 300, 12), r) && !i) return null; } at.shrubs = l; }
  if (on('twigs') && !at.twigs) { at.twigs = []; for (let i = 0; i < 260 && at.twigs.length < 2; i++) { const L = growTwig(rnd, [rnd() * W, rnd() * H], rnd() * TAU, pick(Z.twig)); if (!L.every((q) => q.every(([u, v, e]) => fit(u, v, e, 3.4, 9)))) continue; at.twigs.push(L); wood.push(...L); } if (!at.twigs.length) return null; }
  if (big) {
    const stones = big; const n = floor(pick(Z.stones)) - (want.length > 6 ? 4 : 0);
    if (on('pond')) for (let i = 0, k = 0; i < 40 && k < 3; i++) { const t = rnd() * TAU; const r = 2.6 + rnd() * 2.2; const d = 15.2 + r + 0.8; const q = [pond[0] + cos(t) * d, pond[1] + sin(t) * d]; if (q[0] < r + 2 || q[0] > W - r - 2 || q[1] < r + 2 || q[1] > H - r - 2 || near(...q) < r + 14 || inHill(...q, r + 1) || (wood.length && woodAt(wood, ...q)[0] < r + 5.5) || set.some((s) => s[0] !== pond[0] && hypot(s[0] - q[0], s[1] - q[1]) < s[2] + r + 5.5)) continue; put(stones, q, r); k++; }
    while (stones.length < n) { const r = 2 + rnd() * rnd() * 4.4; if (!put(stones, find(r, 5.5, 90), r)) break; } if (stones.length < (want.length > 6 ? 5 : 7)) return null; at.stones = stones;
  }
  if (on('piles') && !at.piles) { const l = []; const n = floor(pick(Z.piles)); while (l.length < n) { const r = l.length ? Z.pile[0] + rnd() * rnd() * (Z.pile[1] - Z.pile[0]) : Z.pile[1] * (0.8 + rnd() * 0.2); if (!put(l, find(r, 2.6, 120, 12), r)) break; } if (l.length < 3) return null; at.piles = l; }
  if (on('plants') && !at.plants) { const l = []; const m = floor(pick(Z.plants)) - (want.length > 6 ? 2 : 0); while (l.length < m) { const r = 1.9 + rnd() * 0.7; if (!put(l, find(r * 2.6, 3, 80, 12), r, r * 2.6)) break; } if (l.length < 3) return null; at.plants = l; }
  // 青苔貼著地面，螞蟻直接走過去：可以長在石頭和枯木旁邊
  if (on('moss') && !at.moss) { const l = []; const n = floor(pick(Z.mosses)); for (let i = 0; i < 300 && l.length < n; i++) { const r = pick(Z.moss); const u = rnd() * W; const v = rnd() * H; if (u < r * 0.6 || u > W - r * 0.6 || v < r * 0.6 || v > H - r * 0.6 || inHill(u, v, r * 0.5) || hypot(u - pond[0], v - pond[1]) < PR + r * 0.7 || hypot(u - bowl[0], v - bowl[1]) < BOWL + r || l.some((q) => hypot(q[0] - u, q[1] - v) < q[2] + r)) continue; l.push([u, v, r]); } at.moss = l; }
  const R = (q) => q.map(r1); const out = { pond: R(at.pond), bowl: R(at.bowl) };
  if (at.hill) out.hill = at.hill === kept.hill ? kept.hill : { c: R(hill.c), rx: r1(hill.rx), ry: r1(hill.ry), h: r1(hill.h) }; if (at.log) out.log = at.log === kept.log ? kept.log : { a: R(at.log.a), b: R(at.log.b), r: r1(at.log.r), limbs: at.log.limbs.map((q) => q.map(R)) };
  for (const k of ['stones', 'plants', 'shrubs', 'piles', 'moss']) if (at[k]) out[k] = at[k] === kept[k] ? kept[k] : at[k].map(R); if (at.twigs) out.twigs = at.twigs === kept.twigs ? kept.twigs : at.twigs.map((L) => L.map((q) => q.map(R))); return out;
}
// 細樹枝：一根細長的枝條，兩三個小分岔
function growTwig(rnd, [u, v], t, len) {
  const main = []; let a = t; for (let i = 0; i <= 5; i++) { main.push([u, v, 1.7 - i * 0.18]); u += cos(a) * len / 5; v += sin(a) * len / 5; a += (rnd() - 0.5) * 0.5; } const out = [main]; let s = rnd() < 0.5 ? -1 : 1;
  for (const i of rnd() < 0.5 ? [1, 3] : [1, 2, 3]) { const p = main[i]; const b = atan2(main[i + 1][1] - p[1], main[i + 1][0] - p[0]) + s * (0.6 + rnd() * 0.4); const l = len * (0.2 + rnd() * 0.12); out.push([[p[0], p[1], 1.2], [p[0] + cos(b) * l * 0.55, p[1] + sin(b) * l * 0.55, 0.95], [p[0] + cos(b - s * 0.2) * l, p[1] + sin(b - s * 0.2) * l, 0.7]]); s = -s; } return out;
}
const plans = new Map();
export function planYard(seed, props = PROPS) {
  const want = PROPS.filter((k) => props.includes(k)); const key = seed + '|' + want.join(); if (plans.has(key)) return plans.get(key); let p = null; for (let t = 0; t < 900 && !p; t++) p = tryPlan(seededRandom(`yard-plan|${seed}|${t}`), want); if (!p) throw new Error('排不出餵食區'); if (plans.size > 20) plans.clear(); plans.set(key, p); return p;
}
// 原本的留在原位，加上新勾選的。放不下回傳 null
export function addToPlan(old, props) {
  const want = PROPS.filter((k) => props.includes(k)); const kept = { pond: old.at.pond, bowl: old.at.bowl, wide: has(old, 'pond') }; for (const k of old.props) if (KEYS[k] && old.at[k]) kept[k] = old.at[k]; const key = `${old.seed}|${JSON.stringify(kept.pond)}|${old.props.join()}|+${want.join()}`; if (plans.has(key)) return plans.get(key);
  let p = null; if (want.every((k) => old.props.includes(k))) { p = { ...old.at }; } else for (let t = 0; t < 60 && !p; t++) p = tryPlan(seededRandom(`yard-add|${old.seed}|${want.join()}|${t}`), want, kept); plans.set(key, p); return p;
}
const inYard = (q, n) => Array.isArray(q) && q.length === n && q.every(Number.isFinite) && q[0] >= 0 && q[0] <= YARD.w && q[1] >= 0 && q[1] <= YARD.h && (n < 3 || (q[2] > 0 && q[2] < 20)); const list3 = (l) => Array.isArray(l) && l.length < 20 && l.every((q) => inYard(q, 3)); const woodOk = (l) => Array.isArray(l) && l.length > 0 && l.length < 9 && l.every((q) => Array.isArray(q) && q.length > 1 && q.length < 12 && q.every((v) => inYard(v, 3)));
const PART = { hill: (h) => !!h && inYard(h.c, 2) && [h.rx, h.ry, h.h].every((v) => Number.isFinite(v) && v > 5 && v < 60), log: (l) => !!l && inYard(l.a, 2) && inYard(l.b, 2) && l.r > 1 && l.r < 14 && (l.limbs === undefined || woodOk(l.limbs)), stones: list3, plants: list3, shrubs: list3, piles: list3, moss: list3, twigs: (l) => Array.isArray(l) && l.length < 5 && l.every(woodOk) };
const validPlan = (p, props) => !!p && inYard(p.pond, 2) && inYard(p.bowl, 2) && Object.entries(PART).every(([k, ok]) => (p[k] === undefined ? !props.includes(k) : ok(p[k])));

export const has = (yard, k) => !!yard && yard.props.includes(k);
// 價錢：第一次含整座；之後重新佈置只算工錢和新勾選的造景
// 0.13.19 以前買的只有小石頭和細枯木：第一次換成新的不收工錢
export const yardPrice = (old, props) => (old ? (old.at.log && !old.at.log.limbs ? 0 : YARD.redo) : YARD.price) + props.filter((k) => !has(old, k)).reduce((n, k) => n + YARD.props[k].price, 0);

// 每一側的巢往外移多少
const MOVE = { e: [1, 1], s: [-1, 1], n: [1, -1], w: [-1, -1], E: [1, 1], W: [-1, -1] };
export const shiftOf = (side, yard) => (yard ? [MOVE[side][0] * YARD.grow.x, MOVE[side][1] * YARD.grow.y] : [0, 0]);

let live = null; let field = null; let liveKey = '';
const keyOf = (yard, gates, off) => (yard ? `${yard.floor}|${yard.props.join()}|${yard.seed}|${yard.at.pond}|${yard.at.bowl}` : '') + '|' + gates.join() + '|' + off;
export const yardKey = (yard) => (yard ? '~' + yard.floor[0] + PROPS.map((k) => (has(yard, k) ? 1 : 0)).join('') + yard.seed : '');
export const theYard = () => live; let liveNests = [];
// 換成這一份存檔的擺法。回傳原本的擺法，讓只是要檢查另一份存檔的地方可以換回來
export function useYard(save) {
  const sp = liveSpecies(); if (save && save.colony) setSpecies(save.colony.species); else if (save && save.sp) setSpecies(save.sp);
  const yard = (save && save.yard) || null; const gates = [null, null]; const list = ((save && save.leaf && Array.isArray(save.leaf.nests) && save.leaf.nests) || []).filter(Boolean);
  for (const q of list) if (isOuter(q.side || q.home) && (q.side || gates[q.home === 'E' ? 0 : 1] === null) && Number.isFinite(q.gate)) gates[(q.side || q.home) === 'E' ? 0 : 1] = q.gate;
  const before = { yard: live, leaf: { nests: liveNests }, sp };
  // 被拖到別處的：off 是離原本位置多遠，tube 是接到餵食區的彎管
  const moved = list.filter((q) => q.side && LEAF_BOX[q.side] && Array.isArray(q.off) && q.off.every(Number.isFinite)); const off = Object.fromEntries(moved.map((q) => [q.side, q.off])); for (const k of ['E', 'W']) if (!off[k] && off[INNER[k]] && !list.some((q) => q.side === k)) off[k] = off[INNER[k]];
  const key = keyOf(yard, gates, moved.map((q) => `${q.side}${q.off}${q.tube ? `${q.tube.to}:${q.tube.a.w}:${q.tube.b.w}` : ''}`).join()); if (key === liveKey) return before;
  if ((yard ? yard.seed + yard.props : '') !== (live ? live.seed + live.props : '')) field = null;
  liveKey = key; live = yard; const g = YARD.grow; const x0 = BASE.out.x0 - g.x; const y0 = BASE.out.y0 - g.y;
  Object.assign(O, yard ? { x0, y0, x1: x0 + YARD.w, y1: y0 + YARD.h } : BASE.out);
  for (const [side, q] of Object.entries(BASE.box)) { const [sx, sy] = shiftOf(side, yard); const [ox, oy] = off[side] || [0, 0]; const dx = sx + ox; const dy = sy + oy; Object.assign(HOME_BOX[side], { x0: q.x0 + sx, y0: q.y0 + sy, x1: q.x1 + sx, y1: q.y1 + sy, gate: [q.gate[0] + sx, q.gate[1] + sy] }); Object.assign(LEAF_BOX[side], { x0: q.x0 + dx, y0: q.y0 + dy, x1: q.x1 + dx, y1: q.y1 + dy, gate: [q.gate[0] + dx, q.gate[1] + dy] }); }
  gates.forEach((v, i) => { if (v !== null) LEAF_BOX[i ? 'W' : 'E'].gate[1] = v; });
  delete GATE.E; delete GATE.W; for (const side of Object.keys(GATE)) { const b = BASE.box[side]; const [dx, dy] = shiftOf(side, yard); Object.assign(GATE[side], { gate: [b.gate[0] + dx, b.gate[1] + dy], dir: [...b.dir], port: side }); }
  // 拖到別處的巢：巢和餵食區的開口都跟著彎管走
  for (const q of moved) if (q.tube) { Object.assign(LEAF_BOX[q.side], { gate: [...q.tube.b.w], dir: q.tube.b.d.map((v) => -v || 0) }); if (q.tube.to < 0) GATE[q.side] = Object.assign(GATE[q.side] || {}, { gate: [...q.tube.a.w], dir: [...q.tube.a.d], port: '*' }); }
  for (const [side, q] of Object.entries(BASE.box)) if (!moved.some((k) => k.side === side && k.tube)) LEAF_BOX[side].dir = [...q.dir];
  TOUCH.forEach((T, i) => {
    const q = BASE.touch[i]; const A = shiftOf(q.p[0], yard); const B = shiftOf(q.p[1], yard); const h = q.axis === 'h'; const oa = off[q.p[0]] || [0, 0]; const ob = off[q.p[1]] || [0, 0]; T.apart = Math.abs(oa[0] - ob[0]) > 0.05 || Math.abs(oa[1] - ob[1]) > 0.05;
    T.a = q.a + A[h ? 0 : 1] + oa[h ? 0 : 1]; T.b = q.b + B[h ? 0 : 1] + ob[h ? 0 : 1]; T.at = q.at.map((v) => v + A[h ? 1 : 0] + oa[h ? 1 : 0]);
  });
  // 每一座怎麼叫。兩座在同一個方向時，遠的那座叫外側
  Object.assign(PLACE_NAME, SIDE_NAME); const cx = (O.x0 + O.x1) / 2; const cy = (O.y0 + O.y1) / 2; const taken = {}; const far = (B) => hypot((B.x0 + B.x1) / 2 - cx, (B.y0 + B.y1) / 2 - cy);
  if (moved.length) for (const { side, off: o } of list.filter((q) => q.side && (!isOuter(q.side) || q.tube)).sort((a, b) => far(LEAF_BOX[a.side]) - far(LEAF_BOX[b.side]))) { const B = LEAF_BOX[side]; const dx = (B.x0 + B.x1) / 2 - cx; const dy = (B.y0 + B.y1) / 2 - cy; const h = abs(dx) > (O.x1 - O.x0) * 0.42; const v = abs(dy) > (O.y1 - O.y0) * 0.5; let t = !o ? SIDE_NAME[side] : h && v ? (dx < 0 ? '左' : '右') + (dy < 0 ? '上' : '下') : h || !v ? (dx < 0 ? '左邊' : '右邊') : dy < 0 ? '上方' : '下方'; while (taken[t]) t += '外側'; taken[t] = 1; PLACE_NAME[side] = t; }
  for (const k of ['E', 'W']) if (!moved.some((q) => q.side === k && q.tube)) PLACE_NAME[k] = PLACE_NAME[INNER[k]] + '外側';
  liveNests = list.filter((q) => q.side || isOuter(q.home)).map((q) => ({ side: q.side, home: q.home, gate: q.gate, off: q.off, tube: q.tube })); return before;
}

// ---------- 換餵食區時，把每一樣東西移到新的位置 ----------
// 巢裡的跟著那一座移動；餵食區裡的照原本的比例放到新的範圍
export function moveYard(save, yard) {
  const old = save.yard || null; const r2 = (v) => Math.round(v * 100) / 100; useYard(save); const A = { ...O }; const boxes = COPY(LEAF_BOX); const nests = save.leaf ? save.leaf.nests : [];
  const by = (side) => { const a = shiftOf(side, old); const b = shiftOf(side, yard); return [b[0] - a[0], b[1] - a[1]]; };
  const sides = nests.filter((q) => q.side).map((q) => q.side); const sx = (yard ? YARD.w : BASE.out.x1 - BASE.out.x0) / (A.x1 - A.x0); const sy = (yard ? YARD.h : BASE.out.y1 - BASE.out.y0) / (A.y1 - A.y0);
  const nx0 = yard ? BASE.out.x0 - YARD.grow.x : BASE.out.x0; const ny0 = yard ? BASE.out.y0 - YARD.grow.y : BASE.out.y0;
  const to = (x, y) => {
    if (x > A.x0 && x < A.x1 && y > A.y0 && y < A.y1) return [r2(nx0 + (x - A.x0) * sx), r2(ny0 + (y - A.y0) * sy)];
    let best = null; for (const side of sides) { const B = boxes[side]; const d = hypot(max(B.x0 - x, 0, x - B.x1), max(B.y0 - y, 0, y - B.y1)); if (!best || d < best.d) best = { d, side }; }
    const [dx, dy] = best ? by(best.side) : [0, 0]; return [r2(x + dx), r2(y + dy)];
  };
  for (const a of save.colony.ants) [a.x, a.y] = to(a.x, a.y);
  for (const w of save.refuse.items) if (w.n === null) [w.x, w.y] = to(w.x, w.y);
  for (const b of save.colony.brood) if (b.drop) b.drop = to(...b.drop);
  for (const q of nests) { const [dx, dy] = by(q.home); for (const r of q.rooms) r.c = [r1(r.c[0] + dx), r1(r.c[1] + dy)]; if (Number.isFinite(q.gate)) q.gate = r1(q.gate + dy); }
  if (save.leaf) for (const d of save.leaf.doors) { const T = TOUCH.find((t) => t.p.every((p) => d.s.includes(p))); d.t = r1(d.t + by(d.s[0])[T && T.axis === 'v' ? 0 : 1]); }
  save.yard = yard; save.view = null; useYard(save); if (yard) save.feeders = yardFeeders(yard);
}
export function yardFeeders(yard) {
  const at = ([x, y]) => ({ x: O.x0 + x, y: O.y0 + y, dist: null }); return { sugar: { ...at(yard.at.bowl), k: 'bowl' }, water: { ...at(yard.at.pond), k: has(yard, 'pond') ? 'pond' : 'bowl' } };
}

// ---------- 擋路的東西 ----------
// 石頭和植物不會移動，直接從可走範圍扣掉：[x, y, 半徑]
export function yardHoles(yard) {
  const out = []; for (const [k, m] of HOLE) if (has(yard, k)) for (const [x, y, r] of yard.at[k]) out.push([O.x0 + x, O.y0 + y, r * m]); return out;
}
// 順序就是蟑螂躲藏處的編號：[種類, 擋住的半徑是畫出來的幾倍]
export const HOLE = [['stones', 1], ['plants', 0.55], ['shrubs', 0.9]];
// 第 i 個擋路的東西是哪一種、第幾個
export function holeAt(yard, i) { for (const [k] of HOLE) { const n = has(yard, k) ? yard.at[k].length : 0; if (i < n) return { k, i, q: yard.at[k][i] }; i -= n; } return null; }
// 走得上去的木頭：枯木和細樹枝
const all = new WeakMap(); export function woodsOf(yard) { let q = all.get(yard); if (!q) { q = [...(has(yard, 'log') ? woodOf(yard) : []), ...(has(yard, 'twigs') ? yard.at.twigs.flat() : [])]; all.set(yard, q); } return q; }
// 平地：可以放盤子、放麵包蟲的地方。r：要放的東西多大
export function flatAt(x, y, r = 0, skip = -1) {      // skip：第幾顆石頭不算（蟑螂鑽進去的那一顆）
  if (!live) return true; const u = x - O.x0; const v = y - O.y0;
  if (has(live, 'hill') && hillR(live, u, v, r) < 1.02) return false;
  const wood = woodsOf(live); if (wood.length && woodAt(wood, u, v)[0] < r + 0.6) return false; if (has(live, 'piles') && live.at.piles.some((q) => hypot(q[0] - u, q[1] - v) < q[2] + r)) return false;
  return yardHoles(live).every(([a, b, q], i) => i === skip || hypot(a - x, b - y) > q + r + 0.4);
}
const hillR = (yard, u, v, pad = 0) => { const H = yard.at.hill; return hypot((u - H.c[0]) / (H.rx + pad), (v - H.c[1]) / (H.ry + pad)); };

// ---------- 地形高低 ----------
export const smooth = (a, b, v) => { const t = max(0, min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
export function makeNoise(seed) {
  const rnd = seededRandom(seed); const T = new Float32Array(65536); for (let i = 0; i < 65536; i++) T[i] = rnd(); const at = (i, j) => T[((i & 255) << 8) | (j & 255)]; const s = (t) => t * t * (3 - 2 * t);
  const vn = (x, y) => { const i = floor(x); const j = floor(y); const u = s(x - i); const v = s(y - j); return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v; };
  return (x, y, o = 4) => { let a = 0.5; let f = 1; let q = 0; for (let k = 0; k < o; k++) { q += a * vn(x * f + k * 17, y * f + k * 31); a *= 0.5; f *= 2.03; } return q; };
}
// 枯木上面的高度：每一支都像半圓，交會的地方取高的
export function woodTop(limbs, u, v) { let h = 0; for (const q of limbs) for (let i = 0; i < q.length - 1; i++) { const [ax, ay, ar] = q[i]; const [bx, by, br] = q[i + 1]; const vx = bx - ax; const vy = by - ay; const t = max(0, min(1, ((u - ax) * vx + (v - ay) * vy) / (vx * vx + vy * vy))); const dx = u - ax - vx * t; const dy = v - ay - vy * t; const r = ar + (br - ar) * t; const d2 = dx * dx + dy * dy; if (d2 < (r + 1.4) * (r + 1.4)) h = max(h, r * 0.86 * smooth(r + 1.4, r * 0.3, Math.sqrt(d2))); } return h; }
export const S = 2;                                  // 每 mm 取幾點
// 每一座的山形狀都不同，由 seed 決定；同一個 seed 一定相同
export const terrain = () => (live ? field || (field = terrainOf(live)) : null);
export function terrainOf(yard) {
  const n = YARD.w * S + 1; const m = YARD.h * S + 1; const H = yard.at.hill; const limbs = woodsOf(yard).length ? woodsOf(yard) : null; const heaps = has(yard, 'piles') ? yard.at.piles : null; const box = limbs && limbs.flat().reduce((b, [x, y, r]) => [min(b[0], x - r - 2), min(b[1], y - r - 2), max(b[2], x + r + 2), max(b[3], y + r + 2)], [999, 999, -999, -999]); const fbm = makeNoise('yard|' + yard.seed); const h = new Float32Array(n * m); const g = new Float32Array(n * m); const rad = new Float32Array(n * m).fill(9); let top = 0;      // h：連枯木；g：只有地面
  const hill = has(yard, 'hill'); const turn = seededRandom('yard-turn|' + yard.seed)() * 6.28;
  for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
    const u = i / S; const v = j / S; let q = 0;
    if (hill && abs(u - H.c[0]) < H.rx && abs(v - H.c[1]) < H.ry) {
      const a = atan2(v - H.c[1], u - H.c[0]); let r = hillR(yard, u, v); r *= 1.06 + 0.055 * sin(a * 3 + turn) + 0.035 * sin(a * 5 + turn * 2) + max(0, fbm(u * 0.04 + 9, v * 0.04, 2) - 0.3) * 0.18; rad[j * n + i] = r;
      if (r < 1) { q = H.h * (0.5 * smooth(1, 0, r) + 0.5 * smooth(0.74, 0.12, r)); q += smooth(1, 0.6, r) * smooth(0.04, 0.35, r) * sin(a * 5 + turn + fbm(u * 0.05, v * 0.05, 2) * 5) * 1.7; q += smooth(1, 0.75, r) * (fbm(u * 0.09, v * 0.09, 3) - 0.44) * 3; q = max(0, q); }
    }
    g[j * n + i] = q; if (q > top) top = q;
    if (limbs && u > box[0] && u < box[2] && v > box[1] && v < box[3]) q = max(q, woodTop(limbs, u, v));
    if (heaps) for (const [x, y, r] of heaps) { const d = hypot(x - u, y - v) / r; if (d < 1) q = max(q, r * 0.3 * smooth(1, 0.15, d)); }
    h[j * n + i] = q;
  }
  return { n, m, h, g, rad, top: max(top, limbs ? 11 : 0), fbm };
}
export const grid = (A, F, u, v) => { const a = u * S; const b = v * S; const i = max(0, min(F.n - 2, floor(a))); const j = max(0, min(F.m - 2, floor(b))); const p = a - i; const q = b - j; const k = j * F.n + i; return (A[k] * (1 - p) + A[k + 1] * p) * (1 - q) + (A[k + F.n] * (1 - p) + A[k + F.n + 1] * p) * q; };
const rough = (yard) => ['hill', 'log', 'twigs', 'piles'].some((k) => has(yard, k));
// 高度（mm）。x、y 是遊戲座標
export function heightAt(x, y) {
  if (!live || x <= O.x0 || x >= O.x1 || y <= O.y0 || y >= O.y1 || !rough(live)) return 0; const F = terrain(); return grid(F.h, F, x - O.x0, y - O.y0);
}
// 畫面上往上抬多少（mm）
export const liftAt = (x, y) => YARD.lift * heightAt(x, y);
export const gradAt = (x, y, e = 1) => [(heightAt(x + e, y) - heightAt(x - e, y)) / (2 * e), (heightAt(x, y + e) - heightAt(x, y - e)) / (2 * e)];
// 走路的速度剩幾成：往上走變慢，往下走也小心一點
export function paceAt(x, y, a) {
  if (!live || x <= O.x0 || x >= O.x1 || y <= O.y0 || y >= O.y1) return 1; const e = 1.5; const c = cos(a) * e; const s = sin(a) * e; const up = (heightAt(x + c, y + s) - heightAt(x - c, y - s)) / (2 * e);
  return up === 0 ? 1 : max(YARD.minPace, 1 - YARD.climb * (up > 0 ? up : -up * 0.35));
}
// 畫面上的點（遊戲座標）對應到地面哪裡：山坡抬高了，所以要往下找
export function groundAt(x, y) {
  if (!live || x <= O.x0 || x >= O.x1 || !rough(live)) return [x, y]; const F = terrain(); for (let v = min(O.y1 - 0.1, y + F.top * YARD.lift); v > y; v -= 0.4) if (v - liftAt(x, v) <= y) return [x, v]; return [x, y];
}

