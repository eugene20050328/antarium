// 葉巢的指揮：誰去拉葉子、誰咬著幼蟲吐絲、蟻后什麼時候搬到哪一間、工蟻怎麼住進來。
// ・縫多快由 life.js 依實際時間結算（關著也會繼續）；這裡讓工蟻真的走到正在縫的那一段旁邊施工。
// ・蟻后、卵、幼蟲、蛹和存放的獵物都要工蟻實際走過去、搬過去，只在遊戲開著時進行；
//   住在哪一間、誰在搬哪一顆都記在存檔，關閉後重開從同一個位置接著做。
import { LEAF, TEND } from './config.js';
import { SITES, siteInfo, leafHome, sceneGeometry, sceneOf, outsideLeaf, straightBack, bodyCircles, bodyOutside, pilePoint, larderSlot, leafLarders, zoneAt } from './geometry.js';
import { LEAF_BOX, bestRoom, leafCap, pipeLine, reach, roomFor } from './leafnest.js';
import { finishLeaf, queenOf, sewInfo, counts } from './life.js';
import { NavField } from './nav.js';

const TAU = Math.PI * 2;
const near = (a, p, r) => (a.x - p[0]) ** 2 + (a.y - p[1]) ** 2 <= r * r;
const STAGE = { egg: 0, larva: 1, pupa: 2 };

// 正在縫的那一間，從通道口往兩邊縫過去：兩個接縫目前的角度
export function seams(leaf, i, share) {
  const p = leaf.pipes.find((q) => q.b === i); const L = pipeLine(leaf, p); const start = L.t + Math.PI;
  return [start + share * Math.PI, start - share * Math.PI];
}
// 牆上的一點與往外的方向
export function wallPoint(q, t, grow = 0) { const r = reach(q, t) + grow; return [q.c[0] + Math.cos(t) * r, q.c[1] + Math.sin(t) * r]; }

export class LeafDirector {
  constructor(save, sim) {
    this.save = save; this.sim = sim;
    this.claims = new Map();     // 工蟻 → 打算去搬的卵、幼蟲或蛹（還沒拿到手，不存檔）
    this.weave = new Map();      // 咬著幼蟲吐絲的工蟻 → { b, s: fetch｜sew｜back, t }（只影響畫面，不存檔）
    this.pull = new Map();       // 拉葉子的工蟻 → 第幾個位置
    this.look = new Map();       // 第一次進來到處看看的工蟻 → 看了幾個地方
    this.haul = new Map();       // 搬舊巢獵物的工蟻 → { s: go｜back }
    this.beat = 0; this.wait = 0; this.floorWait = 0; this.key = '';
    this.refresh(true);
  }

  // 目前主要住在哪裡改變時，更新「沒事時待在哪裡、食物搬到哪裡」
  refresh(force = false) {
    const { save, sim } = this; const leaf = save.leaf; const key = [leaf.queen, leaf.next, leaf.go, leaf.built].join();
    if (force || key !== this.key) {
      this.key = key; const g = sim.geom; const h = leafHome(save); g.homes.leaf = h;
      if (leaf.queen !== null) { const B = LEAF_BOX[leaf.side]; const at = [B.gate[0] - B.dir[0] * 28, B.gate[1] - B.dir[1] * 28]; Object.assign(g, { queenZone: h.queenZone, broodPile: h.broodPile, home: h.home, spawn: h.spawn, approach: leaf.side === 'e' ? at : [B.gate[0], B.gate[1] - 26] }); }
    }
    const main = save.colony.nest.type === 'leaf' ? 'leaf' : save.colony.nest.type === 'test-tube' ? 'old' : 'nest';
    for (const a of save.colony.ants) sim.setHome(a.id, a.caste === 'queen' ? (leaf.queen === null ? main : 'leaf') : a.base || main);
    // 照顧的工蟻去有卵、幼蟲或蛹的房間
    const used = new Set(save.colony.brood.map((b) => b.at || '')); const piles = { old: [SITES.old.broodPile], nest: [SITES.nest.broodPile], annex: [SITES.annex.broodPile], leaf: [] };
    for (const k of used) if (k[0] === 'L') piles.leaf.push(siteInfo(save, k).broodPile); else if (k === 'east' || k === 'south') piles.nest.push(SITES[k].broodPile);
    if (!piles.leaf.length) piles.leaf.push(sim.geom.homes.leaf.broodPile);
    sim.nursePiles = piles;
  }

  // 每 0.25 秒依現場位置決定下一步。回傳 { changed, seen, home, room, done, scene }
  tick(now) {
    const { save, sim } = this; const leaf = save.leaf; const out = { changed: false, seen: false, home: false, room: null, done: false, scene: false };
    this.beat++;
    this.refresh();
    const hunting = save.hunt ? save.hunt.roles : {}; const trips = new Set(save.life.trips.map((t) => t.antId));
    const free = save.colony.ants.filter((a) => a.caste === 'worker' && !a.adaptTick && !trips.has(a.id) && !hunting[a.id]);
    const ok = new Set(free.map((a) => a.id));
    if (!leaf.seen && save.colony.ants.some((a) => zoneAt(sim.geom, a.x, a.y) === 'leaf')) { leaf.seen = now; out.seen = true; out.changed = true; }
    this.shift(free, now, out);
    this.ferry(free, ok, out);
    this.migrate(free, out);
    this.hauling(free, ok, out);
    this.sewers(free, ok);
    this.leaveFloor(out);
    if (this.beat % 4 === 0 && this.settled()) { finishLeaf(save, now); out.done = true; out.changed = true; }
    return out;
  }

  busy(id) { return this.claims.has(id) || !!this.save.tend.carry[id] || this.save.leaf.escort.includes(id) || this.haul.has(id); }

  // ---------- 縫葉子 ----------
  sewers(free, ok) {
    const { save, sim } = this; const leaf = save.leaf; const info = sewInfo(save);
    const on = info && !info.stopped && !save.hunt;
    for (const m of [this.pull, this.look]) for (const id of [...m.keys()]) if (!on || !ok.has(id) || this.busy(id)) { m.delete(id); this.drop(id); }
    for (const [id, w] of this.weave) {
      const b = save.colony.brood.find((q) => q.id === w.b);
      if (!ok.has(id) || !b || b.stage !== 'larva' || this.busy(id) || this.held(b.id) || (!on && w.s !== 'back')) { this.weave.delete(id); this.drop(id); }
    }
    if (!on) return;
    const n = free.length; const q = leaf.rooms[info.i]; const S = seams(leaf, info.i, 0.04 + info.share * 0.93); const outside = leaf.floor && info.i === 0;
    // 人手：離得近的先去，住在葉巢裡的優先
    const pick = (p) => {
      let best = null; let bd = Infinity;
      for (const a of free) { if (this.busy(a.id) || this.weave.has(a.id) || this.pull.has(a.id) || this.look.has(a.id)) continue; const d = Math.hypot(a.x - p[0], a.y - p[1]) + (zoneAt(sim.geom, a.x, a.y) === 'leaf' ? 0 : 40) + sim.rnd() * 25; if (d < bd) { bd = d; best = a; } }
      return best;
    };
    const wantW = n >= 70 ? LEAF.weavers[1] : LEAF.weavers[0]; const wantP = Math.max(LEAF.show[0], Math.min(LEAF.show[1], 3 + Math.floor(n / 30)));
    if (this.beat % 4 === 0 && this.pull.size < wantP) { const a = pick(q.c); if (a) { const used = new Set(this.pull.values()); let k = 0; while (used.has(k)) k++; this.pull.set(a.id, k); } }
    if (this.beat % 8 === 0 && this.weave.size < wantW) {
      const list = save.colony.brood.filter((b) => b.stage === 'larva' && !this.held(b.id) && ![...this.weave.values()].some((w) => w.b === b.id) && b.dur - b.age > 100);
      list.sort((p, r) => r.age - p.age);                         // 大的幼蟲絲比較多
      const b = list[0]; const a = b && pick(this.spot(b)); if (a) this.weave.set(a.id, { b: b.id, s: 'fetch', t: 0 });
    }
    // 空盒子的時候，幾隻工蟻到處看看枝條和葉子
    if (outside && info.share < 0.5 && this.look.size < LEAF.scouts && this.beat % 6 === 0) { const a = pick(q.c); if (a) this.look.set(a.id, 0); }
    for (const [id] of this.look) {
      const a = free.find((x) => x.id === id); const tk = sim.taskOf(id);
      if (!tk || !tk.key.startsWith('leaf:look') || near(a, [tk.x, tk.y], tk.r + 1.5)) {
        const c = this.look.get(id); if (c >= 4) { this.look.delete(id); this.drop(id); continue; }
        const B = LEAF_BOX[leaf.side]; const p = sim.field.randomOpen(4, sim.rnd, (x, y) => x > B.x0 + 8 && x < B.x1 - 8 && y > B.y0 + 8 && y < B.y1 - 8, 120, B);
        if (p) { this.look.set(id, c + 1); sim.setTask(id, p[0], p[1], `leaf:look:${c}`); }
      }
    }
    // 拉葉子：嘴巴咬著牆邊，一排站在接縫前面一點。縫過去一段就跟著移動
    const bucket = Math.floor(info.share * 26);
    const face = (id, w, t, key) => {
      const o = outside ? 1 : -1; const ag = sim.agents.get(id); const stand = ag.plan.shape.mandible * ag.plan.L + 0.4;
      sim.setDishTask(id, { x: w[0], y: w[1] }, key, [w[0] + Math.cos(t) * 9 * o, w[1] + Math.sin(t) * 9 * o], { stand, narrow: true, free: () => true });
    };
    for (const [id, k] of this.pull) {
      const side = k % 2; const step = (Math.floor(k / 2) + 0.75) * 5.6 / Math.min(q.rx, q.ry); const t = S[side] + (side ? -1 : 1) * step;
      face(id, wallPoint(q, t, outside ? 8.5 : -1.2), t, `leaf:pull:${info.i}:${k}:${bucket}`);
    }
    let k = 0;
    for (const [id, w] of this.weave) {
      const a = free.find((x) => x.id === id); const b = save.colony.brood.find((x) => x.id === w.b); const m = k++; w.t++;
      if (w.s === 'fetch') {
        const p = this.spot(b); sim.setTask(id, p[0], p[1], `leaf:larva:${b.id}`);
        if (near(a, p, 0.6 * a.size + 1.5)) { w.s = 'sew'; w.t = 0; }
      } else if (w.s === 'sew') {
        const j = wantW > 1 ? m % 2 : Math.floor(bucket / 2) % 2; const t = S[j]; const o = [wallPoint(q, t, -1.6), t];
        const ag = sim.agents.get(id); sim.setDishTask(id, { x: o[0][0], y: o[0][1] }, `leaf:sew:${info.i}:${bucket}:${j}`, [q.c[0], q.c[1]], { stand: ag.plan.shape.mandible * ag.plan.L + 1.4, narrow: true, free: () => true });
        if (w.t > 700) { w.s = 'back'; w.t = 0; }
      } else {
        const p = this.spot(b); sim.setTask(id, p[0], p[1], `leaf:back:${b.id}`);
        if (near(a, p, 0.6 * a.size + 1.5) || w.t > 400) { this.weave.delete(id); this.drop(id); }
      }
    }
  }
  // 咬在嘴上的幼蟲（畫面用）：正在吐絲或帶回去的
  larvaAt(id) { const w = this.weave.get(id); return w && w.s !== 'fetch' ? w : null; }
  drop(id) { const tk = this.sim.taskOf(id); if (tk && tk.key.startsWith('leaf:')) this.sim.clearTask(id); }
  held(b) { return Object.values(this.save.tend.carry).some((q) => q.b === b) || [...this.claims.values()].some((q) => q.b === b); }

  // 第一間縫好了：在外面地上的工蟻先走進來，都進來了才把地面收掉
  leaveFloor(out) {
    const { save, sim } = this; const leaf = save.leaf; if (!leaf.floor || !leaf.built) { this.next = null; return; }
    // 用收掉地面之後的淨空判斷，和走路時同一個標準；差一點點的也先走進去，不會被挪動
    if (!this.next) this.next = new NavField(sceneGeometry(sceneOf({ ...save, leaf: { ...leaf, floor: false } }), { ...save, leaf: { ...leaf, floor: false } }));
    const now = sim.field; const fits = (ag) => { sim.field = this.next; const ok = sim.poseValid(ag, ag.ant.x, ag.ant.y, ag.ant.a, ag.g); sim.field = now; return ok; };
    const B = LEAF_BOX[leaf.side]; let left = 0; this.floorWait++;
    for (const a of save.colony.ants) {
      if (a.x < B.x0 - 6 || a.x > B.x1 + 6 || a.y < B.y0 - 6 || a.y > B.y1 + 6) continue;
      if (fits(sim.agents.get(a.id))) continue;
      left++; this.pull.delete(a.id); this.look.delete(a.id); this.weave.delete(a.id);
      const c = leaf.rooms[0].c; const k = parseInt(a.id.slice(-2), 36) % 7; sim.setTask(a.id, c[0] + (k - 3) * 2.4, c[1] + ((k * 3) % 5 - 2) * 1.8, 'leaf:in');
    }
    if (!left || this.floorWait > 240) { leaf.floor = false; this.next = null; this.floorWait = 0; for (const a of save.colony.ants) { const tk = sim.taskOf(a.id); if (tk && tk.key === 'leaf:in') sim.clearTask(a.id); } out.scene = true; out.changed = true; }
  }

  // ---------- 蟻后搬進來、換到更好的房間 ----------
  shift(free, now, out) {
    const { save, sim } = this; const leaf = save.leaf; const q = queenOf(save);
    if (leaf.next === null) {
      if (!leaf.built || leaf.floor || save.hunt || save.life.vacation) return;
      const to = bestRoom(leaf); if (to === leaf.queen) return;
      leaf.next = to; leaf.go = false; leaf.escort = []; this.wait = 0; out.changed = true; out.room = { s: leaf.queen === null ? 'first' : 'start', i: to }; this.refresh();
    }
    const site = siteInfo(save, 'L' + leaf.next); const z = site.queenZone; const p = [(z.x0 + z.x1) / 2, (z.y0 + z.y1) / 2];
    // 出發：一半以上的卵、幼蟲、蛹已經到了（沒有卵時等 3 隻工蟻先到），再由兩隻工蟻陪著走
    if (!leaf.go) {
      const mine = save.colony.brood.filter((b) => (leaf.queen === null ? true : b.stage === 'egg')); const there = mine.filter((b) => (leaf.queen === null ? b.at && b.at[0] === 'L' : b.at === 'L' + leaf.next) && !b.drop).length;
      const ready = mine.length ? there * 2 >= mine.length : save.colony.ants.filter((a) => a.caste === 'worker' && zoneAt(sim.geom, a.x, a.y) === 'leaf').length >= Math.min(3, free.length);
      if (!ready) return;
      if (!leaf.escort.length) {
        leaf.escort = free.filter((a) => !this.busy(a.id) && !this.weave.has(a.id)).sort((a, b) => Math.hypot(a.x - q.x, a.y - q.y) - Math.hypot(b.x - q.x, b.y - q.y)).slice(0, 2).map((a) => a.id);
        out.changed = true;
      }
      this.wait++;
      const here = leaf.escort.filter((id) => { const a = free.find((w) => w.id === id); return !a || near(a, [q.x, q.y], 17); }).length;
      if (here >= leaf.escort.length || this.wait >= 100) { leaf.go = true; out.changed = true; out.room = { s: 'go', i: leaf.next }; }
    }
    leaf.escort.forEach((id, i) => { const a = free.find((w) => w.id === id); if (a) this.escort(a, i, q); });
    if (!leaf.go) return;
    if (near(q, p, 9)) {
      const first = leaf.queen === null; leaf.queen = leaf.next; leaf.next = null; leaf.go = false;
      for (const id of leaf.escort) this.drop(id);
      leaf.escort = []; sim.clearTask(q.id); out.changed = true; out.home = first; out.room = { s: 'done', i: leaf.queen, first }; this.refresh();
    } else sim.setTask(q.id, p[0], p[1], `leaf:queen:${leaf.next}`);
  }

  // 陪蟻后的工蟻：一隻走在前面，一隻跟在後面；空間不夠時改到旁邊
  escort(a, i, q) {
    const { sim } = this; const ag = sim.agents.get(a.id); if (!ag) return;
    const c = Math.cos(q.a); const s = Math.sin(q.a); const f = i ? -1 : 1;
    for (const [d, w] of [[11 * f, 0], [9 * f, 3 * f], [9 * f, -3 * f], [0, 6], [0, -6], [-9 * f, 0]]) {
      const x = q.x + c * d - s * w; const y = q.y + s * d + c * w;
      if (sim.field.clearance(x, y) < ag.need + 0.2) continue;
      const tk = sim.taskOf(a.id);
      if (!tk || !tk.key.startsWith('leaf:escort') || Math.hypot(tk.x - x, tk.y - y) > 5) sim.setTask(a.id, x, y, `leaf:escort:${Math.round(x)},${Math.round(y)}`);
      return;
    }
  }

  // ---------- 卵、幼蟲、蛹 ----------
  // 應該放在哪一間；已經在對的地方、快進入下一階段或都放滿時回傳 null
  dest(b, load) {
    const leaf = this.save.leaf; const home = leaf.next === null ? leaf.queen : leaf.next; if (home === null) return null;
    const inLeaf = b.at && b.at[0] === 'L'; const list = [];
    if (b.stage !== 'egg') { const r = roomFor(leaf, b.stage); if (r !== null) list.push('L' + r); }
    list.push('L' + home);
    if (inLeaf && !b.drop && b.dur - b.age < TEND.minLeft && b.stage !== 'egg') return null;
    for (const id of list) {
      if (b.at === id && !b.drop) return null;
      if ((load[id] || 0) < LEAF.pile * (id === 'L' + home ? 3 : 1)) return id;
    }
    return null;
  }

  ferry(free, ok, out) {
    const { save, sim, claims } = this; const carry = save.tend.carry; const leaf = save.leaf; if (leaf.queen === null && leaf.next === null) return;
    const rush = leaf.next !== null || save.colony.nest.type !== 'leaf'; const every = rush ? 1 : 6;
    if (!claims.size && !Object.keys(carry).length && this.beat % every) return;
    const brood = new Map(save.colony.brood.map((b) => [b.id, b]));
    for (const [ant, c] of claims) if (!ok.has(ant) || !brood.has(c.b)) { claims.delete(ant); this.drop(ant); }
    const max = rush ? Math.min(LEAF.carriers, Math.max(2, Math.ceil(free.length / 3))) : TEND.carriers;
    if (this.beat % every === 0) for (let n = 0; n < (rush ? 3 : 1) && Object.keys(carry).length + claims.size < max; n++) {
      const held = new Set([...Object.values(carry), ...claims.values()].map((q) => q.b)); const load = {};
      for (const q of [...Object.values(carry), ...claims.values()]) load[q.to] = (load[q.to] || 0) + 1;
      for (const b of save.colony.brood) if (b.at && !held.has(b.id)) load[b.at] = (load[b.at] || 0) + 1;
      let job = null;
      for (const b of [...save.colony.brood].sort((p, q) => STAGE[p.stage] - STAGE[q.stage])) { if (held.has(b.id)) continue; const to = this.dest(b, load); if (to) { job = { b, to }; break; } }
      if (!job) break;
      const p = this.spot(job.b); let best = null; let bd = Infinity;
      for (const a of free) { if (this.busy(a.id)) continue; const d = (a.x - p[0]) ** 2 + (a.y - p[1]) ** 2; if (d < bd) { bd = d; best = a; } }
      if (!best) break;
      claims.set(best.id, { b: job.b.id, to: job.to }); for (const m of [this.weave, this.pull, this.look]) m.delete(best.id);
      for (const [id, w] of this.weave) if (w.b === job.b.id) { this.weave.delete(id); this.drop(id); }
    }
    for (const a of free) {
      const c = claims.get(a.id);
      if (c) {
        const b = brood.get(c.b); const p = this.spot(b);
        sim.setTask(a.id, p[0], p[1], `leaf:pick:${b.id}`);
        if (near(a, p, 0.6 * a.size + 1.5)) { claims.delete(a.id); delete b.drop; carry[a.id] = c; out.changed = true; }
      }
      const q = carry[a.id];
      if (q) {
        const b = brood.get(q.b); if (!b) { delete carry[a.id]; sim.clearTask(a.id); continue; }
        const p = pilePoint(siteInfo(save, q.to).broodPile, b.stage, 0);
        sim.setTask(a.id, p.x, p.y, `leaf:put:${b.id}:${q.to}`);
        if (near(a, [p.x, p.y], 0.6 * a.size + 2)) { delete carry[a.id]; b.at = q.to; if (save.colony.nest.type !== 'leaf') a.base = 'leaf'; sim.clearTask(a.id); out.changed = true; }
      } else if (!claims.has(a.id)) { const tk = sim.taskOf(a.id); if (tk && /^leaf:(pick|put):/.test(tk.key)) sim.clearTask(a.id); }
    }
  }

  // 還沒搬走的目前在哪裡
  spot(b) {
    if (b.drop) return b.drop;
    const main = this.save.colony.nest.type === 'test-tube' ? 'old' : 'nest';
    const p = pilePoint(siteInfo(this.save, b.at || main).broodPile, b.stage, 0); return [p.x, p.y];
  }

  // ---------- 工蟻住進來 ----------
  // 蟻后到了以後，縫好的房間住得下多少就搬多少過來。一次只動一點，不會整群衝過去
  migrate(free, out) {
    const { save, sim } = this; const leaf = save.leaf;
    if (save.colony.nest.type === 'leaf' || leaf.queen === null || this.beat % 8) return;
    const all = save.colony.ants.filter((a) => a.caste === 'worker'); const have = all.filter((a) => a.base === 'leaf').length; const gap = Math.min(all.length, leafCap(leaf)) - have; if (gap <= 0) return;
    const pool = all.filter((a) => a.base !== 'leaf' && !this.busy(a.id));
    for (let n = Math.min(pool.length, Math.max(1, Math.round(gap / 12))); n > 0; n--) {
      const a = pool.splice(Math.floor(sim.rnd() * pool.length), 1)[0]; a.base = 'leaf'; sim.setHome(a.id, 'leaf'); sim.wake(a.id); out.changed = true;
      if (this.oldMeat() > 0 && free.includes(a)) this.haul.set(a.id, { s: 'go' });
    }
  }

  // 舊巢存放的獵物也帶過來：一隻帶一份
  stock() { return Math.ceil(this.save.colony.store.protein - 1e-6); }
  oldMeat() { return this.save.colony.nest.type === 'leaf' ? 0 : Math.max(0, this.stock() - this.save.leaf.meat - this.haul.size); }
  oldList() { const { leaf, ...rest } = this.save; return { ...rest, leaf: null }; }
  hauling(free, ok, out) {
    const { save, sim } = this; const leaf = save.leaf; if (save.colony.nest.type === 'leaf') { this.haul.clear(); return; }
    // 都住進來了還有剩，就派人回去拿
    if (leaf.queen !== null && this.beat % 8 === 0 && this.oldMeat() > 0 && this.haul.size < 8 && free.length > 4) { const a = free.filter((x) => !this.busy(x.id) && x.base === 'leaf')[0]; if (a) this.haul.set(a.id, { s: 'go' }); }
    const old = this.oldList();
    for (const [id, h] of this.haul) {
      const a = free.find((x) => x.id === id); if (!a || !ok.has(id) || leaf.meat + this.haul.size > this.stock() + 1) { this.haul.delete(id); this.drop(id); continue; }
      const p = h.s === 'go' ? larderSlot(old, Math.max(0, this.stock() - leaf.meat - 1)) : larderSlot(save, leaf.meat, leafLarders(save));
      const at = h.s === 'go' ? p.at : p.at; sim.setTask(id, at[0], at[1], `leaf:meat:${h.s}:${p.id}`);
      if (near(a, at, 0.6 * a.size + 3)) { if (h.s === 'go') h.s = 'back'; else { leaf.meat++; this.haul.delete(id); this.drop(id); out.changed = true; } }
    }
  }

  // 全群都住進來了嗎
  settled() {
    const { save } = this; const leaf = save.leaf; const C = save.colony;
    if (C.nest.type === 'leaf' || leaf.queen === null || leaf.next !== null || leaf.floor || save.hunt || leafCap(leaf) < counts(save).workers) return false;
    if (Object.keys(save.tend.carry).length || C.brood.some((b) => !b.at || b.at[0] !== 'L' || b.drop) || this.haul.size || this.oldMeat() > 0) return false;
    return C.ants.every((a) => (a.caste === 'queen' || a.base === 'leaf') && !outsideLeaf(a, leaf.side));
  }
}

// 開啟時第一間剛好在關閉期間縫好：原本在外面地上的工蟻直接排進房間裡，不必在牆外卡住
export function tidyFloor(save) {
  const leaf = save.leaf; if (!leaf || !leaf.floor || !leaf.built) return 0;
  leaf.floor = false; const g = sceneGeometry(sceneOf(save), save); const B = LEAF_BOX[leaf.side]; const q = leaf.rooms[0]; let n = 0;
  for (const a of save.colony.ants) if (a.x > B.x0 - 4 && a.x < B.x1 + 4 && a.y > B.y0 - 4 && a.y < B.y1 + 4) {
    const body = bodyCircles(a, a.a, straightBack(a, a.a)).map((c) => ({ ...c, r: c.r + 0.7 })); if (!bodyOutside(g, body).length) continue;
    const t = n * 2.39996; const r = Math.min(0.55, 0.16 * Math.sqrt(n)); a.x = Math.round((q.c[0] + Math.cos(t) * r * q.rx) * 10) / 10; a.y = Math.round((q.c[1] + Math.sin(t) * r * q.ry) * 10) / 10; a.a = 0; n++;
  }
  return n;
}
