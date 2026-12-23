// 搬家：指揮每一隻螞蟻實際走過通道。
// ・要搬到哪裡、誰正在搬哪一顆、哪些已放好，全部記在 save.move；個體位置記在 ants。
//   所以搬到一半關閉，重新開啟後從同一個位置、同一份紀錄接著搬。
// ・搬家只在遊戲開著時進行。關閉期間螞蟻停在原地；成長、消耗與覓食仍照實際時間結算。
// ・放好一顆卵的條件是「工蟻真的走到新巢的育幼室」，不用倒數或預錄動畫。
import { WORLD } from './config.js';
import { SITES, siteOf, pilePoint } from './geometry.js';
import { finishMove, queenOf } from './life.js';

const SCOUTS = 3;              // 探路的工蟻數
const REPORTS = 2;             // 至少幾隻回到試管才開始搬
const LOOK = 5;                // 每間房停留幾次判斷（每次 0.25 秒）
const TELL = 11;               // 離多近才算碰到、把消息傳出去（mm）
const SPREAD = 25000;          // 開始後最久多久全群都知道（毫秒）
const ESCORTS = 2;             // 陪蟻后走的工蟻數
// 探路路線：每隻至少看 3 間房，都會看到蟻后與育幼室
const ROUTES = [['hall', 'brood', 'east'], ['hall', 'store', 'brood'], ['hall', 'rest', 'brood']];
const roomCenter = (id) => { const [x0, y0, x1, y1] = WORLD.acrylic.rooms.find((q) => q.id === id).r; return [(x0 + x1) / 2, (y0 + y1) / 2]; };
const near = (a, p, r) => Math.hypot(a.x - p[0], a.y - p[1]) <= r;

// 覓食的工蟻把食物搬到哪裡：還在探路時，全群都還住試管，所以搬回試管
export const tripHome = (save, geom) => (save.move && save.move.scouts && !save.move.started ? SITES.old.home : geom.home);

export class MoveDirector {
  constructor(save, sim) {
    this.save = save;
    this.sim = sim;
    this.claims = new Map();    // 工蟻 → 打算去搬的那一顆（還沒拿到手，不存檔）
    this.spots = new Map();     // 工蟻抵達新巢後先走到的位置
    this.arrived = new Set();   // 到過新巢的工蟻（之後外出覓食不影響完成判定）
    this.escortWait = 0;
    const mv = save.move;
    // 0.4.0 搬到一半的存檔沒有探路紀錄：已經有工蟻到過新巢的，直接接著搬
    if (mv && mv.scouts === undefined) { mv.scouts = {}; mv.told = []; mv.started = mv.found; mv.open = !!mv.found; mv.escort = null; }
    for (const a of save.colony.ants) sim.setHome(a.id, siteOf(a.x) === 'old' ? 'old' : 'nest');
  }

  // 探路：依序走進每一間房看一下，再回試管通知同伴。回傳有沒有變化
  scout(free, now) {
    const { save, sim } = this; const mv = save.move; let changed = false;
    if (!mv.started) for (const a of free) {
      const n = Object.keys(mv.scouts).length;
      if (n >= SCOUTS) break;
      if (a.adaptTick || mv.scouts[a.id]) continue;
      const taken = Object.values(mv.scouts).map((q) => q.route);
      mv.scouts[a.id] = { route: ROUTES.findIndex((_, i) => !taken.includes(i)), at: 0, s: 'go' };
      changed = true;
    }
    for (const a of free) {
      const q = mv.scouts[a.id]; if (!q || q.s === 'home') continue;
      const route = ROUTES[q.route];
      if (q.s === 'go') {
        const p = roomCenter(route[q.at]);
        sim.setHome(a.id, 'nest'); sim.setTask(a.id, ...p, `move:scout:${route[q.at]}`);
        if (!mv.found && siteOf(a.x) === 'nest') { mv.found = now; changed = true; }
        if (near(a, p, 0.6 * a.size + 2)) {
          q.look = (q.look || 0) + 1;
          if (q.look >= LOOK) { q.look = 0; q.at++; if (q.at >= route.length) q.s = 'back'; changed = true; }
        }
      }
      if (q.s === 'back') {
        sim.setHome(a.id, 'old'); sim.setTask(a.id, ...SITES.old.home, 'move:report');
        if (siteOf(a.x) === 'old') { q.s = 'home'; mv.told.push(a.id); changed = true; }
      }
    }
    const back = Object.values(mv.scouts).filter((q) => q.s === 'home').length;
    if (!mv.started && back >= Math.min(REPORTS, Math.max(1, Object.keys(mv.scouts).length))) { mv.started = now; changed = true; }
    return changed;
  }

  // 消息在試管裡一隻傳一隻：碰到已經知道的同伴才會出發
  spread(workers, now) {
    const { sim } = this; const mv = this.save.move;
    if (mv.open || !mv.started) return false;
    if (now - mv.started >= SPREAD) { mv.open = true; return true; }
    const told = new Set(mv.told);
    const source = workers.filter((a) => told.has(a.id) && siteOf(a.x) === 'old');
    let changed = false;
    for (const a of workers) {
      if (told.has(a.id) || siteOf(a.x) !== 'old') continue;
      if (source.some((b) => near(a, [b.x, b.y], TELL)) && sim.rnd() < 0.3) { mv.told.push(a.id); changed = true; }
    }
    return changed;
  }

  // 陪蟻后的工蟻：一隻走在前面，一隻跟在後面；空間不夠時改到旁邊
  escort(a, i, q) {
    const { sim } = this; const ag = sim.agents.get(a.id); if (!ag) return;
    const c = Math.cos(q.a); const s = Math.sin(q.a); const f = i ? -1 : 1;
    for (const [d, w] of [[11 * f, 0], [9 * f, 3 * f], [9 * f, -3 * f], [0, 6], [0, -6], [-9 * f, 0]]) {
      const x = q.x + c * d - s * w; const y = q.y + s * d + c * w;
      if (sim.field.clearance(x, y) < ag.need + 0.2) continue;
      const tk = sim.taskOf(a.id);
      if (!tk || !tk.key.startsWith('move:escort') || Math.hypot(tk.x - x, tk.y - y) > 5) sim.setTask(a.id, x, y, `move:escort:${Math.round(x)},${Math.round(y)}`);
      return;
    }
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

    // 1. 探路：3 隻各看幾間房再回來；至少 2 隻回到試管，才開始通知大家搬
    if (this.scout(free, now)) out.changed = true;
    if (this.spread(workers, now)) out.changed = true;
    const told = new Set(mv.told);
    const knows = (id) => mv.open || told.has(id);
    const scouting = (id) => mv.scouts[id] && mv.scouts[id].s !== 'home';
    const escorts = (mv.escort || []).filter((id) => workers.some((a) => a.id === id));
    // 還不知道消息的照常待在試管裡
    for (const a of free) if (!scouting(a.id) && (!mv.started || !knows(a.id)) && !mv.carry[a.id]) {
      const at = siteOf(a.x) === 'nest' ? 'nest' : 'old';
      const tk = sim.taskOf(a.id); sim.setHome(a.id, at);
      if (tk && !(tk.key === 'move:report' && !near(a, [tk.x, tk.y], tk.r + 1))) sim.clearTask(a.id);
    }
    if (!mv.started) { sim.setHome(queenOf(save).id, 'old'); return out; }

    // 2. 清掉失效的預約
    for (const [ant, id] of claims) if (!brood.has(id) || placed.has(id) || carried.has(id) || busy.has(ant) || !workers.some((a) => a.id === ant)) claims.delete(ant);
    const claimed = new Set(claims.values());
    const waiting = save.colony.brood.filter((b) => !placed.has(b.id) && !carried.has(b.id) && !claimed.has(b.id));

    // 3. 工蟻：手上有卵就送去新巢；沒有就回去搬；全部搬完就進新巢
    for (const a of free) {
      const id = a.id; const L = a.size;
      if (scouting(id) || (!knows(id) && !mv.carry[id])) continue;
      if (escorts.includes(id) && !this.queenIn && !mv.carry[id]) { claims.delete(id); this.escort(a, escorts.indexOf(id), queenOf(save)); continue; }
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

    // 4. 蟻后：一半以上的卵、幼蟲、蛹到了新巢才出發（沒有卵時等 3 隻工蟻先到），由兩隻工蟻陪著走
    const q = queenOf(save);
    if (!mv.queenGo) {
      const total = save.colony.brood.length;
      const ready = total ? mv.placed.length * 2 >= total : workers.filter((a) => siteOf(a.x) === 'nest').length >= Math.min(SCOUTS, workers.length);
      if (ready && !mv.escort) {
        mv.escort = free.filter((a) => !a.adaptTick && !mv.carry[a.id] && !scouting(a.id) && knows(a.id))
          .sort((a, b) => Math.hypot(a.x - q.x, a.y - q.y) - Math.hypot(b.x - q.x, b.y - q.y)).slice(0, ESCORTS).map((a) => a.id);
        out.changed = true;
      }
      if (ready) {
        // 等陪同的工蟻到身邊；最多等 25 秒
        this.escortWait++;
        const here = mv.escort.filter((id) => { const a = workers.find((w) => w.id === id); return !a || near(a, [q.x, q.y], 17); }).length;
        if (here >= mv.escort.length || this.escortWait >= 100) { mv.queenGo = true; out.changed = true; }
      }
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
