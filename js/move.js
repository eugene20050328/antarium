// 搬家：指揮每一隻螞蟻實際走過通道。
// ・要搬到哪裡、誰正在搬哪一顆、哪些已放好，全部記在 save.move；個體位置記在 ants。
//   所以搬到一半關閉，重新開啟後從同一個位置、同一份紀錄接著搬。
// ・搬家只在遊戲開著時進行。關閉期間螞蟻停在原地；成長、消耗與覓食仍照實際時間結算。
// ・放好一顆卵的條件是「工蟻真的走到新巢的育幼室」，不用倒數或預錄動畫。
import { SITES, siteOf, pilePoint } from './geometry.js';
import { finishMove, queenOf } from './life.js';

const SCOUTS = 3;
const near = (a, p, r) => Math.hypot(a.x - p[0], a.y - p[1]) <= r;

export class MoveDirector {
  constructor(save, sim) {
    this.save = save;
    this.sim = sim;
    this.claims = new Map();    // 工蟻 → 打算去搬的那一顆（還沒拿到手，不存檔）
    this.spots = new Map();     // 工蟻抵達新巢後先走到的位置
    this.arrived = new Set();   // 到過新巢的工蟻（之後外出覓食不影響完成判定）
    for (const a of save.colony.ants) sim.setHome(a.id, siteOf(a.x) === 'old' ? 'old' : 'nest');
  }

  // 還沒搬走的那一顆目前在哪裡
  broodSpot(b) {
    const loose = this.save.move.loose[b.id];
    if (loose) return loose;
    const p = pilePoint(SITES.old.broodPile, b.stage, 0);
    return [p.x, p.y];
  }

  // 每一步依現場位置決定下一步。回傳 { changed, done }
  tick(now) {
    const { save, sim, claims } = this;
    const mv = save.move;
    const out = { changed: false, done: false };
    if (!mv) return out;
    const busy = new Set(save.life.trips.map((t) => t.antId));   // 外出覓食中的不搬
    const ants = save.colony.ants;
    const workers = ants.filter((a) => a.caste === 'worker');
    const free = workers.filter((a) => !busy.has(a.id));
    const brood = new Map(save.colony.brood.map((b) => [b.id, b]));
    const placed = new Set(mv.placed);
    const carried = new Set(Object.values(mv.carry));
    for (const a of workers) if (siteOf(a.x) === 'nest') this.arrived.add(a.id);

    // 1. 偵察：先派 3 隻去找新巢，找到後才開始搬
    if (!mv.found) {
      const scouts = free.filter((a) => !a.adaptTick).slice(0, SCOUTS);
      for (const a of scouts) {
        this.toNest(a);
        if (siteOf(a.x) === 'nest') { mv.found = now; out.changed = true; }
      }
      if (!mv.found) {
        for (const a of ants) if (!busy.has(a.id) && !scouts.includes(a)) { sim.setHome(a.id, siteOf(a.x) === 'nest' ? 'nest' : 'old'); if (sim.taskOf(a.id)) sim.clearTask(a.id); }
        return out;
      }
    }

    // 2. 清掉失效的預約
    for (const [ant, id] of claims) if (!brood.has(id) || placed.has(id) || carried.has(id) || busy.has(ant) || !workers.some((a) => a.id === ant)) claims.delete(ant);
    const claimed = new Set(claims.values());
    const waiting = save.colony.brood.filter((b) => !placed.has(b.id) && !carried.has(b.id) && !claimed.has(b.id));

    // 3. 工蟻：手上有卵就送去新巢；沒有就回去搬；全部搬完就進新巢
    for (const a of free) {
      const id = a.id; const L = a.size;
      if (mv.carry[id]) {
        const b = brood.get(mv.carry[id]);
        if (!b) { delete mv.carry[id]; continue; }
        const p = pilePoint(SITES.nest.broodPile, b.stage, 0);
        sim.setTask(id, p.x, p.y, `move:drop:${b.id}`);
        if (near(a, [p.x, p.y], 0.6 * L + 1.5)) { delete mv.carry[id]; mv.placed.push(b.id); out.changed = true; }
        continue;
      }
      if (a.adaptTick) { this.toNest(a); continue; }   // 適應中的只搬自己
      if (!claims.has(id) && waiting.length) claims.set(id, waiting.shift().id);
      if (claims.has(id)) {
        const b = brood.get(claims.get(id));
        const p = this.broodSpot(b);
        sim.setTask(id, p[0], p[1], `move:pick:${b.id}`);
        if (near(a, p, 0.6 * L + 1.5)) { claims.delete(id); delete mv.loose[b.id]; mv.carry[id] = b.id; out.changed = true; }
        continue;
      }
      this.toNest(a);
    }

    // 4. 蟻后：一半以上的卵、幼蟲、蛹到了新巢才出發（沒有卵時等 3 隻工蟻先到）
    const q = queenOf(save);
    if (!mv.queenGo) {
      const total = save.colony.brood.length;
      const ready = total ? mv.placed.length * 2 >= total : workers.filter((a) => siteOf(a.x) === 'nest').length >= Math.min(SCOUTS, workers.length);
      if (ready) { mv.queenGo = true; out.changed = true; }
    }
    if (mv.queenGo) {
      const z = SITES.nest.queenZone;
      const p = [(z.x0 + z.x1) / 2, (z.y0 + z.y1) / 2];
      if (near(q, p, 12)) { sim.setHome(q.id, 'nest'); if (sim.taskOf(q.id)) sim.clearTask(q.id); this.queenIn = true; } else if (!this.queenIn) sim.setTask(q.id, ...p, 'move:queen');
    } else sim.setHome(q.id, 'old');

    // 5. 全部到齊
    if (mv.placed.length === save.colony.brood.length && !Object.keys(mv.carry).length && siteOf(q.x) === 'nest'
      && near(q, [531, 50], 26) && workers.every((a) => siteOf(a.x) !== 'old' && (busy.has(a.id) || this.arrived.has(a.id)))) {
      for (const a of ants) sim.setHome(a.id, 'nest');
      finishMove(save, now);
      out.changed = true; out.done = true;
    }
    return out;
  }

  // 走進新巢，到了就自由活動
  toNest(a) {
    const { sim } = this;
    sim.setHome(a.id, 'nest');
    if (siteOf(a.x) === 'nest') {
      const tk = sim.taskOf(a.id);
      if (tk && /^move:/.test(tk.key) && !near(a, [tk.x, tk.y], tk.r + 2)) return;   // 走到定點才散開，不堵在門口
      if (tk) sim.clearTask(a.id);
      return;
    }
    if (!this.spots.has(a.id)) {
      const n = this.spots.size;
      const list = [[475, 58], [479, 22], [479, 93], [531, 50], [581, 58], [563, 21], [563, 94]];
      this.spots.set(a.id, list[n % list.length]);
    }
    sim.setTask(a.id, ...this.spots.get(a.id), 'move:in');
  }
}
