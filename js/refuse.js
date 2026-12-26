// 垃圾堆和屍體：羽化後的空繭、吃剩的獵物外殼、死去的同伴，由工蟻咬到覓食區的角落堆在一起。
// 上半部是存檔裡的資料（save.refuse），結算模型 life.js 也會用到；下半部的 RefuseDirector 指揮畫面上的工蟻。
// ・每一件都記著位置。工蟻咬著走的時候，位置跟著嘴邊走，所以中途關閉也只是「掉在那裡」，下次再搬。
// ・離開畫面時放了十分鐘以上的，視為已經搬好。
// 這個檔案不碰畫面與資料庫，可以在測試頁或 Node.js 直接執行。
import { REFUSE, WORLD, dishOf } from './config.js';
import { flatAt, theYard } from './yard.js';
import { gateOf, larders, larderSlot, partsOf, pilePoint, sceneOf, siteInfo, zoneAt, inCorridor } from './geometry.js';
import { fnv1a } from './util.js';
import { isAtta } from './species.js';
import { placed } from './leafnest.js';

const O = WORLD.outworld; const N = WORLD.acrylic; const T = WORLD.tube;
const { cos, sin, hypot, max, min, sqrt } = Math; const TAU = Math.PI * 2;
const r2 = (v) => Math.round(v * 100) / 100;
const wrap = (a) => (((a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
const dice = (...p) => parseInt(fnv1a(p.join('|')), 16) / 4294967296;
export const WASTE_NAME = { cocoon: '空繭', husk: '獵物殼', ant: '螞蟻' };

// ---------- 資料 ----------
// at：垃圾堆的中心；items：每一件 { id, k 種類, x, y, r 方向, t 出現時間, n 在垃圾堆的第幾格（還沒搬過去時為 null）, L 螞蟻的體長 }
export const newRefuse = () => ({ at: null, items: [], next: 1, crumbs: 0, cleared: 0 });
export const piled = (save) => save.refuse.items.filter((w) => w.n !== null);
export const loose = (save) => save.refuse.items.filter((w) => w.n === null);
export function wasteCount(save) { const c = { cocoon: 0, husk: 0, ant: 0, all: 0 }; for (const w of save.refuse.items) if (w.n !== null) { c[w.k]++; c.all++; } return c; }
// 清潔度：1 是乾淨，垃圾堆越大越低。只算堆在角落的，所以清理之後一定回到 1
export const cleanShare = (save) => max(0, 1 - wasteCount(save).all / REFUSE.max);
export const pileRadius = (n) => REFUSE.gap * sqrt(max(1, n)) + 1.6;

// 第 n 格的位置：由中心往外排，每一件稍微歪一點
export function heapPoint(at, n) {
  const r = REFUSE.gap * sqrt(n + 0.35); const t = n * 2.39996 + 0.6;
  if (at[0] < O.x0 || at[0] > O.x1 || at[1] < O.y0 || at[1] > O.y1) return { x: r2(at[0] + cos(t) * r * 1.12), y: r2(at[1] + sin(t) * r * 0.84), r: r2(wrap(n * 1.93)) };      // 切葉蟻的垃圾房在巢裡
  return { x: r2(max(O.x0 + 2.4, min(O.x1 - 2.4, at[0] + cos(t) * r * 1.08))), y: r2(max(O.y0 + 2.4, min(O.y1 - 2.4, at[1] + sin(t) * r * 0.92))), r: r2(wrap(n * 1.93)) };
}

// 覓食區目前的出入口
function gatesOf(scene) {
  const p = partsOf(scene); const out = []; if (p.tube) out.push([O.x0, T.cy]); if (p.acrylic) out.push([O.x1, (N.link[1] + N.link[3]) / 2]);
  for (const side of p.leaf || '') { const g = gateOf(side); out.push([g.x, g.y]); }
  return out;
}
const clearOf = (p, gates, feeders) => min(...gates.map((g) => hypot(g[0] - p[0], g[1] - p[1])), Infinity) - REFUSE.offGate >= 0 && ['sugar', 'water'].every((k) => hypot(feeders[k].x - p[0], feeders[k].y - p[1]) >= dishOf(feeders[k]).r + REFUSE.offDish) && (!theYard() || flatAt(p[0], p[1], 9));
// 螞蟻選離出入口和食物最遠的角落。原本的位置還可以就不換；換位置時原本那一堆會重新搬過去
export function ensurePlace(save, scene = sceneOf(save)) {
  const R = save.refuse; const room = isAtta(save) && save.leaf ? placed(save.leaf).map(({ nest }) => nest).find((q) => q.kind === 'soil' && q.built > 2 && !q.out) : null;
  if (room) { const [x, y] = room.rooms[2].c; if (R.at && R.at[0] === x && R.at[1] === y) return false; R.at = [x, y]; for (const w of R.items) w.n = null; return true; }      // 切葉蟻：挖好垃圾房就搬進去
  const gates = gatesOf(scene); if (R.at && clearOf(R.at, gates, save.feeders)) return false;
  const e = REFUSE.inset; let best = null;
  for (const [x, y, k] of [[O.x0 + e, O.y0 + e, 1], [O.x1 - e, O.y0 + e, 1], [O.x0 + e, O.y1 - e, 1], [O.x1 - e, O.y1 - e, 1], [(O.x0 + O.x1) / 2, O.y0 + e, 0.7], [(O.x0 + O.x1) / 2, O.y1 - e, 0.7], [O.x0 + e, (O.y0 + O.y1) / 2, 0.7], [O.x1 - e, (O.y0 + O.y1) / 2, 0.7]]) {
    const g = min(60, ...gates.map((q) => hypot(q[0] - x, q[1] - y))); const f = min(...['sugar', 'water'].map((d) => hypot(save.feeders[d].x - x, save.feeders[d].y - y) - dishOf(save.feeders[d]).r));
    const score = min(g, f * 1.4) * k + (clearOf([x, y], gates, save.feeders) ? 100 : 0) + g * 0.1; if (!best || score > best.score + 1e-6) best = { x, y, score };
  }
  if (R.at && R.at[0] === best.x && R.at[1] === best.y) return false;
  R.at = [best.x, best.y]; for (const w of R.items) w.n = null;
  return true;
}

// 挖出來的土堆在哪裡：離巢口近、不擋路、不壓到水和垃圾堆的角落。回傳 [x, y, 最多畫幾顆]
export function dirtSpot(save, scene = sceneOf(save)) {
  const gates = gatesOf(scene); const big = O.x1 - O.x0 > 120; const most = big ? 150 : 46; const e = big ? 18 : 11.5; let best = null; const mid = [(O.x0 + O.x1) / 2, (O.y0 + O.y1) / 2];
  for (const x of [O.x0 + e, mid[0], O.x1 - e]) for (const y of [O.y0 + e, mid[1], O.y1 - e]) { const g = min(...gates.map((q) => hypot(q[0] - x, q[1] - y))); const f = min(...['sugar', 'water'].map((k) => hypot(save.feeders[k].x - x, save.feeders[k].y - y) - dishOf(save.feeders[k]).r)); const w = save.refuse.at ? hypot(save.refuse.at[0] - x, save.refuse.at[1] - y) : 99; const score = -g * 0.4 - (g < e + 8 ? 200 : 0) - (f < e + 3 ? 150 - f : 0) - (w < e + 9 ? 90 : 0) - (theYard() && !flatAt(x, y, 7) ? 60 : 0) - (x === mid[0] && y === mid[1] ? 40 : 0); if (!best || score > best[3]) best = [x, y, most, score]; }
  return best;
}
// 換了餵食區：整堆跟著搬到新的角落，不必一件一件重搬
export function moveHeap(save) {
  const R = save.refuse; const kept = piled(save).map((w) => [w, w.n]); R.at = null; if (!R.items.length) return; ensurePlace(save); for (const [w, n] of kept) { w.n = n; Object.assign(w, heapPoint(R.at, n)); }
}
function freeCell(save, taken = null) { const used = new Set(taken || []); for (const w of save.refuse.items) if (w.n !== null) used.add(w.n); let n = 0; while (used.has(n)) n++; return n; }
// 放進垃圾堆。滿了就把最舊的壓到底下（不再另外畫）
export function putIn(save, w, n = null) {
  const R = save.refuse; const here = piled(save); if (here.length >= REFUSE.max) { const old = here.reduce((a, b) => (+b.id.slice(1) < +a.id.slice(1) ? b : a)); if (n === null) n = old.n; R.items.splice(R.items.indexOf(old), 1); R.cleared++; }
  w.n = n === null || R.items.some((q) => q !== w && q.n === n) ? freeCell(save) : n; Object.assign(w, heapPoint(R.at, w.n));
}
export function addWaste(save, k, x, y, t, more = {}) {
  const R = save.refuse; const w = { id: 'w' + R.next++, k, x: r2(x), y: r2(y), r: r2(more.r === undefined ? dice(save.colonyId, 'waste', R.next) * TAU - Math.PI : more.r), t, n: null, ...(more.L ? { L: more.L } : {}) };
  R.items.push(w); const out = loose(save); if (out.length > REFUSE.loose) { ensurePlace(save); putIn(save, out[0]); }
  return w;
}

// 羽化：繭原本在哪裡，空繭就留在哪裡
export function dropCocoon(save, b, sp, t) {
  const main = { 'test-tube': 'old', acrylic: 'nest', leaf: save.leaf && save.leaf.queen !== null ? 'L' + save.leaf.queen : 'nest' }[save.colony.nest.type];
  const info = !save.move && !b.drop && siteInfo(save, b.at || main); const p = info && info.broodPile ? pilePoint(info.broodPile, 'pupa', Math.floor(dice(save.colonyId, 'shell', b.id) * 6)) : { x: sp[0], y: sp[1] };
  addWaste(save, 'cocoon', p.x, p.y, t);
}
// 幼蟲每吃掉幾份獵物，就剩下一片外殼
export function addCrumbs(save, eaten, t) {
  const R = save.refuse; R.crumbs = Math.round((R.crumbs + eaten) * 1e6) / 1e6; if (R.crumbs < REFUSE.husk) return;
  R.crumbs = Math.round((R.crumbs - REFUSE.husk) * 1e6) / 1e6; const p = larderSlot(save, R.next % 6, larders(save)); addWaste(save, 'husk', p.x, p.y, t);
}
// 離開畫面時：放了一陣子的視為已經搬好
export function tidyAway(save, t) {
  const old = save.refuse.items.filter((w) => w.n === null && t - w.t >= REFUSE.away * 1000); if (!old.length) return;
  ensurePlace(save); for (const w of save.refuse.items.filter((q) => q.n === null && t - q.t >= REFUSE.away * 1000)) putIn(save, w);
}
// 巢被收走之後，掉在那裡的直接算在垃圾堆裡
export function sweepLost(save, geom) {
  const lost = save.refuse.items.filter((w) => w.n === null && !zoneAt(geom, w.x, w.y)); if (!lost.length) return false;
  ensurePlace(save); for (const w of lost) if (w.n === null) putIn(save, w); return true;
}
// 玩家清理：整堆拿走，還沒搬過來的不動
export function cleanPile(save) { const gone = piled(save); save.refuse.items = loose(save); save.refuse.cleared += gone.length; return gone; }
export function validRefuse(R) {
  const num = (v) => typeof v === 'number' && Number.isFinite(v); const count = (v, hi) => Number.isInteger(v) && v >= 0 && v <= hi;
  return !!R && typeof R === 'object' && (R.at === null || (Array.isArray(R.at) && num(R.at[0]) && num(R.at[1]))) && Array.isArray(R.items) && R.items.length <= REFUSE.max + REFUSE.loose + 2 && count(R.next, 1e9) && num(R.crumbs) && R.crumbs >= 0 && count(R.cleared, 1e9)
    && R.items.every((w) => w && /^w\d+$/.test(w.id) && WASTE_NAME[w.k] && num(w.x) && num(w.y) && num(w.r) && num(w.t) && (w.n === null || (count(w.n, 500) && !!R.at)) && (w.k !== 'ant' || (num(w.L) && w.L > 3 && w.L < 16)))
    && new Set(R.items.map((w) => w.id)).size === R.items.length && new Set(R.items.filter((w) => w.n !== null).map((w) => w.n)).size === R.items.filter((w) => w.n !== null).length;
}

// ---------- 指揮工蟻 ----------
export class RefuseDirector {
  constructor(save, sim) { this.save = save; this.sim = sim; this.jobs = new Map(); this.rest = new Map(); this.ease = new Map(); this.beat = 0; this.time = 0; this.wall = 0; }

  clear() { for (const id of [...this.jobs.keys()]) this.end(id); }
  end(id) { const j = this.jobs.get(id); if (!j) return; this.jobs.delete(id); const tk = this.sim.taskOf(id); if (tk && tk.key.startsWith('waste:')) this.sim.clearTask(id); }
  mouth(ag, more = 0) { const d = ag.plan.shape.mandible * ag.plan.L + more; return [ag.ant.x + cos(ag.ant.a) * d, ag.ant.y + sin(ag.ant.a) * d]; }
  // 咬著時：屍體和身體同一個方向舉在前面，空繭和外殼橫著咬
  held(j, ag) { const [x, y] = this.mouth(ag, j.w.k === 'ant' ? 0.2 * j.w.L : j.w.k === 'cocoon' ? 0.75 : 0.5); return { x, y, r: wrap(ag.ant.a + (j.w.k === 'ant' ? Math.PI : Math.PI / 2)) }; }
  // 正被咬著的：每一件 → 工蟻編號（畫面用）
  carried() { const m = new Map(); for (const [id, j] of this.jobs) if (j.s === 'put') m.set(j.w.id, id); return m; }

  // 走到 (x, y) 前面、嘴朝著它；沒有空位就走到最近的地方
  walk(ag, x, y, gap, key) {
    const { sim } = this; const id = ag.ant.id; const st = ag.plan.shape.mandible * ag.plan.L + gap; sim.setDishTask(id, { x, y }, key, [ag.ant.x, ag.ant.y], { stand: st, narrow: true, free: () => true });
    if (ag.task && ag.task.spot !== undefined) return true;
    const c = sim.field.nearestOpen(x, y, ag.need + 0.2, 20000); if (!c) { sim.clearTask(id); return false; }
    ag.task = null; sim.setTask(id, ...sim.field.center(c[0], c[1]), key); return !!ag.task && ag.mode === 'walk';
  }
  near(ag, x, y, gap) { const tk = ag.task; const [mx, my] = this.mouth(ag); const d = hypot(mx - x, my - y); return (tk.dish && tk.docked) || d < gap + 0.9 || (!tk.dish && ag.mode === 'idle' && hypot(ag.ant.x - tk.x, ag.ant.y - tk.y) < tk.r + 1.5 && d < 9); }

  // 每 0.25 秒一次。回傳 { changed, first }
  tick(now) {
    const { save, sim } = this; const R = save.refuse; const out = { changed: false, first: false }; this.beat++; this.time += 0.25; this.wall = performance.now();
    if (save.move || save.hunt || save.life.vacation) { this.clear(); return out; }
    for (const [id, j] of [...this.jobs]) {
      const ag = sim.agents.get(id); const w = j.w; j.t += 0.25;
      if (!ag || !R.items.includes(w) || !ag.task || !ag.task.key.startsWith('waste:') || ag.hold) { if (ag && ag.task && !ag.task.key.startsWith('waste:')) this.jobs.delete(id); else this.end(id); continue; }      // 被叫去做別的事：東西留在原地
      if (j.s === 'get') {
        if (this.near(ag, w.x, w.y, j.gap)) { const from = { x: w.x, y: w.y, r: w.r }; j.s = 'put'; j.t = 0; this.ease.set(w.id, { ...from, t: this.time }); out.changed = true; if (!this.leave(j, ag)) this.fail(id, w); } else if (j.t > REFUSE.giveUp) this.fail(id, w);
        continue;
      }
      const h = this.held(j, ag); w.x = r2(h.x); w.y = r2(h.y); w.r = r2(h.r); out.changed = true;
      if (this.near(ag, j.to.x, j.to.y, 1.6)) { this.ease.set(w.id, { x: h.x, y: h.y, r: h.r, t: this.time }); this.jobs.delete(id); putIn(save, w, j.n); sim.clearTask(id); if (!save.life.milestones.firstWaste) { save.life.milestones.firstWaste = now; out.first = true; } } else if (j.t > REFUSE.giveUp * 2) this.fail(id, w);
    }
    for (const [id, e] of this.ease) if (this.time - e.t > 1) this.ease.delete(id);
    if (this.beat % 4) return out;
    const busy = new Set([...this.jobs.values()].map((j) => j.w)); const wait = R.items.filter((w) => w.n === null && !busy.has(w) && now - w.t >= REFUSE.wait[w.k] * 1000 && (this.rest.get(w.id) || 0) <= this.time);
    if (!wait.length) return out;
    if (ensurePlace(save)) { this.clear(); out.changed = true; return out; }
    const workers = save.colony.ants.filter((a) => a.caste === 'worker'); const most = min(REFUSE.carriers, 1 + Math.floor(workers.length / 30)); const trips = new Set(save.life.trips.map((q) => q.antId));
    if (this.jobs.size >= most) return out;
    const w = wait.reduce((a, b) => (b.t < a.t ? b : a)); let best = null; let bd = Infinity;
    for (const a of workers) {
      const ag = sim.agents.get(a.id); if (!ag || ag.task || ag.hold || a.adaptTick || trips.has(a.id) || save.tend.carry[a.id] || (save.leaf && save.leaf.escort.includes(a.id)) || inCorridor(sim.geom, a.x, a.y)) continue;
      const d = hypot(a.x - w.x, a.y - w.y) + sim.rnd() * 12; if (d < bd) { bd = d; best = ag; }
    }
    if (!best) return out;
    const gap = w.k === 'ant' ? 1 : 0.6; if (this.walk(best, w.x, w.y, gap, `waste:get:${w.id}`)) this.jobs.set(best.ant.id, { w, s: 'get', t: 0, gap }); else { sim.clearTask(best.ant.id); this.rest.set(w.id, this.time + 20); }
    return out;
  }
  // 咬到了：往垃圾堆的一個空格走
  leave(j, ag) {
    const { save } = this; const taken = [...this.jobs.values()].filter((q) => q !== j && q.s === 'put').map((q) => q.n); j.n = piled(save).length >= REFUSE.max ? null : freeCell(save, taken); j.to = heapPoint(save.refuse.at, j.n === null ? 0 : j.n);
    return this.walk(ag, j.to.x, j.to.y, 1.4, `waste:put:${j.w.id}`);
  }
  fail(id, w) { this.end(id); this.rest.set(w.id, this.time + 45); }

  // 畫面上的位置：咬起來和放下時花 0.4 秒移過去，不會突然跳一下
  spot(w, holder, clock = this.time + min(0.25, (performance.now() - this.wall) / 1000)) {
    const ag = holder && this.sim.agents.get(holder); const j = holder && this.jobs.get(holder); const p = ag && j ? this.held(j, ag) : w; const e = this.ease.get(w.id); if (!e) return p;
    const u = min(1, max(0, (clock - e.t) / 0.4)); if (u >= 1) return p; const s = u * u * (3 - 2 * u); return { x: e.x + (p.x - e.x) * s, y: e.y + (p.y - e.y) * s, r: e.r + wrap(p.r - e.r) * s };
  }
}
export const wasteText = (key, k) => (key.startsWith('waste:put') ? { cocoon: '把空繭搬去丟', husk: '把獵物殼搬去丟', ant: '把死去的同伴搬走' } : { cocoon: '去搬空繭', husk: '去搬獵物殼', ant: '去搬死去的同伴' })[k] || '';
