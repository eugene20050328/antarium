// 住進壓克力巢之後的巢內工作：分房照顧幼蟲與蛹，以及第二座巢（仿生石膏巢）的探路和入住。
// ・每隻螞蟻都實際走過去；誰住哪裡（個體的 base）、誰正在搬哪一顆（tend.carry）、
//   幼蟲和蛹放在哪一間（at）都記在存檔。關閉後重開，從同一個位置、同一份紀錄接著做。
// ・只在遊戲開著時進行。關閉期間成長與消耗照實際時間結算；在石膏巢羽化的工蟻就住在石膏巢。
import { ANNEX, TEND, WORLD } from './config.js';
import { SITES, nestAt, pilePoint } from './geometry.js';
import { annexTarget, annexOpen } from './life.js';

const LOOK = 5;                // 每間洞室停留幾次判斷（每次 0.25 秒）
// 探路路線：每隻看 3 間，合起來五間都看過
const ROUTES = [['p-hall', 'p-brood', 'p-west'], ['p-hall', 'p-east', 'p-mid'], ['p-hall', 'p-brood', 'p-mid']];
const center = (id) => WORLD.plaster.rooms.find((q) => q.id === id).c;
const REPORT = [531, 60];      // 回到壓克力巢，在蟻后的房間通知同伴
const near = (a, p, r) => (a.x - p[0]) ** 2 + (a.y - p[1]) ** 2 <= r * r;

export class NestDirector {
  constructor(save, sim) {
    this.save = save; this.sim = sim;
    this.claims = new Map();   // 工蟻 → 打算去搬的幼蟲或蛹（還沒拿到手，不存檔）
    this.beat = 0;
    this.syncHomes();
  }

  // 沒有任務時待在哪一座巢：依個體的 base。探路中的由 scout 決定
  syncHomes() {
    const { save, sim } = this; const sc = save.annex ? save.annex.scouts : {};
    for (const a of save.colony.ants) {
      const q = sc[a.id];
      sim.setHome(a.id, q && q.s !== 'home' ? (q.s === 'go' ? 'annex' : 'nest') : a.base === 'annex' ? 'annex' : 'nest');
    }
    // 照顧的工蟻去有幼蟲或蛹的房間；蟻后身邊一直都有
    const used = new Set(save.colony.brood.map((b) => b.at || 'nest'));
    sim.nursePiles = { nest: ['nest', 'east', 'south'].filter((k) => k === 'nest' || used.has(k)).map((k) => SITES[k].broodPile), annex: [SITES.annex.broodPile] };
  }

  // 每 0.25 秒依現場位置決定下一步。回傳 { changed, found, opened }
  tick(now) {
    const { save, sim, claims } = this; const nx = save.annex;
    const out = { changed: false, found: false, opened: false };
    if (save.move) return out;
    this.beat++;
    const hunting = save.hunt ? save.hunt.roles : {};
    const trips = new Set(save.life.trips.map((t) => t.antId));
    const free = save.colony.ants.filter((a) => a.caste === 'worker' && !a.adaptTick && !trips.has(a.id) && !hunting[a.id]);
    this.syncHomes();

    // 1. 把幼蟲和蛹搬到各自的房間
    this.ferry(free, out);
    if (!nx) return out;
    if (!nx.open) { this.scout(free, now, out); return out; }

    // 2. 入住：人數不到目標就有幾隻換過去住，太多就搬回來。一次只動一點，不會整群衝過去
    if (this.beat % 8 === 0) {
      const want = annexTarget(save); let have = 0;
      for (const a of save.colony.ants) if (a.base === 'annex') have++;
      const gap = want - have;
      if (gap > 0 || gap < -6) {
        const pool = free.filter((a) => (gap > 0 ? a.base !== 'annex' : a.base === 'annex') && !save.tend.carry[a.id] && !claims.has(a.id));
        for (let n = Math.min(pool.length, Math.max(1, Math.round(Math.abs(gap) / 12))); n > 0; n--) {
          const a = pool.splice(Math.floor(sim.rnd() * pool.length), 1)[0];
          if (gap > 0) a.base = 'annex'; else delete a.base;
          sim.setHome(a.id, a.base || 'nest');
          sim.wake(a.id);
          out.changed = true;
        }
      }
    }
    return out;
  }

  // 依序走進每一間看一下，再回壓克力巢通知；至少 2 隻回來才開放入住
  scout(free, now, out) {
    const { save, sim } = this; const nx = save.annex;
    for (const a of free) {
      if (Object.keys(nx.scouts).length >= ANNEX.scouts) break;
      if (nx.scouts[a.id] || nestAt(a.x, a.y) !== 'nest' || save.tend.carry[a.id] || this.claims.has(a.id)) continue;
      const taken = Object.values(nx.scouts).map((q) => q.route);
      nx.scouts[a.id] = { route: ROUTES.findIndex((_, i) => !taken.includes(i)), at: 0, s: 'go' };
      out.changed = true;
    }
    for (const a of free) {
      const q = nx.scouts[a.id]; if (!q || q.s === 'home') continue;
      const route = ROUTES[q.route];
      if (q.s === 'go') {
        const p = center(route[q.at]);
        sim.setHome(a.id, 'annex'); sim.setTask(a.id, p[0], p[1], `annex:scout:${route[q.at]}`);
        if (!nx.found && nestAt(a.x, a.y) === 'annex') { nx.found = now; out.found = true; out.changed = true; }
        if (near(a, p, 0.6 * a.size + 2)) {
          q.look = (q.look || 0) + 1;
          if (q.look >= LOOK) { q.look = 0; q.at++; if (q.at >= route.length) q.s = 'back'; out.changed = true; }
        }
      }
      if (q.s === 'back') {
        sim.setHome(a.id, 'nest'); sim.setTask(a.id, REPORT[0], REPORT[1], 'annex:report');
        if (nestAt(a.x, a.y) === 'nest' && near(a, REPORT, 26)) { q.s = 'home'; sim.clearTask(a.id); out.changed = true; }
      }
    }
    const all = Object.values(nx.scouts); const back = all.filter((q) => q.s === 'home').length;
    if (all.length && back >= Math.min(ANNEX.reports, all.length)) {
      nx.open = now; out.opened = true; out.changed = true;
      for (const [id, q] of Object.entries(nx.scouts)) { q.s = 'home'; const tk = sim.taskOf(id); if (tk && tk.key.startsWith('annex:')) sim.clearTask(id); }
    }
  }

  // 這一顆應該放在哪一間；已經在對的地方、快進入下一階段或都放滿時回傳 null
  dest(b, load) {
    const list = TEND[b.stage]; if (!list) return null;                    // 卵留在蟻后旁邊
    if (!b.drop && b.dur - b.age < TEND.minLeft) return null;
    for (const id of list) {
      if (id === 'annex' && !annexOpen(this.save)) continue;
      if (b.at === id && !b.drop) return null;
      if ((load[id] || 0) < TEND.pile) return id;
    }
    return null;
  }

  // 每間目前有幾顆（含正要搬過去的）
  loads() {
    const n = {}; const held = {};
    for (const q of Object.values(this.save.tend.carry)) held[q.b] = q.to;
    for (const c of this.claims.values()) held[c.b] = c.to;
    for (const b of this.save.colony.brood) { const k = held[b.id] || b.at; if (k) n[k] = (n[k] || 0) + 1; }
    return n;
  }

  ferry(free, out) {
    const { save, sim, claims } = this; const carry = save.tend.carry;
    if (!claims.size && !Object.keys(carry).length && this.beat % 6) return;   // 沒有人在搬時不必每次都檢查
    const brood = new Map(save.colony.brood.map((b) => [b.id, b]));
    const ok = new Set(free.map((a) => a.id)); const scouts = save.annex ? save.annex.scouts : {};
    for (const [ant, c] of claims) {
      const b = brood.get(c.b);
      if (!ok.has(ant) || !b || !TEND[b.stage]) { claims.delete(ant); const tk = sim.taskOf(ant); if (tk && tk.key.startsWith('tend:')) sim.clearTask(ant); }
    }
    if (this.beat % 6 === 0 && Object.keys(carry).length + claims.size < TEND.carriers) {
      const held = new Set([...Object.values(carry), ...claims.values()].map((q) => q.b)); const load = this.loads();
      for (const b of save.colony.brood) {
        if (held.has(b.id)) continue;
        const to = this.dest(b, load); if (!to) continue;
        const p = this.spot(b); let best = null; let bd = Infinity;
        for (const a of free) {
          if (carry[a.id] || claims.has(a.id) || (scouts[a.id] && scouts[a.id].s !== 'home')) continue;
          const d = (a.x - p[0]) ** 2 + (a.y - p[1]) ** 2; if (d < bd) { bd = d; best = a; }
        }
        if (best) claims.set(best.id, { b: b.id, to });
        break;
      }
    }
    for (const a of free) {
      const c = claims.get(a.id);
      if (c) {
        const b = brood.get(c.b); const p = this.spot(b);
        sim.setTask(a.id, p[0], p[1], `tend:pick:${b.id}`);
        if (near(a, p, 0.6 * a.size + 1.5)) { claims.delete(a.id); delete b.drop; carry[a.id] = c; out.changed = true; }
      }
      const q = carry[a.id];
      if (q) {
        const b = brood.get(q.b);
        if (!b) { delete carry[a.id]; sim.clearTask(a.id); continue; }
        const p = pilePoint(SITES[q.to].broodPile, b.stage, 0);
        sim.setTask(a.id, p.x, p.y, `tend:drop:${b.id}:${q.to}`);
        if (near(a, [p.x, p.y], 0.6 * a.size + 1.5)) { delete carry[a.id]; b.at = q.to; sim.clearTask(a.id); out.changed = true; }   // 放好的同時改變紀錄，重開不會重複
      } else if (!claims.has(a.id)) {
        // 途中羽化或死亡了：手上沒有東西，任務也一併結束
        const tk = sim.taskOf(a.id); if (tk && tk.key.startsWith('tend:')) sim.clearTask(a.id);
      }
    }
  }

  // 還沒搬走的目前在哪裡
  spot(b) {
    if (b.drop) return b.drop;
    const p = pilePoint(SITES[b.at || 'nest'].broodPile, b.stage, 0);
    return [p.x, p.y];
  }
}
