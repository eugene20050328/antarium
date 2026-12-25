// 螞蟻移動：隨機選目的地 → A* 找路 → 沿路走。
// 每一步都先檢查新姿勢（腰的淨空、頭胸的淨空、腹部的淨空）才移動；不合法就換別的動作，
// 都不行就停在原地。卡住時重新尋路，連續失敗就換目的地。位置只會連續移動，不會跳。
// 模擬只依時間（秒）與世界座標（公釐）計算，不讀鏡頭縮放。
import { ANT_MOTION, CALM_FROM, NURSES, dishOf } from './config.js';
import { paceAt } from './yard.js';
import { bodyPlan, bodyCircles, straightBack, bodyOutside, zoneAt, inCorridor, isHeadPart } from './geometry.js';
import { NavField, portalPath } from './nav.js';
import { seededRandom } from './util.js';

const TAU = Math.PI * 2;
const hyp = (a, b) => Math.sqrt(a * a + b * b);
export const wrapAngle = (a) => (((a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pathLength = (from, pts) => {
  let len = 0; let x = from.x; let y = from.y;
  for (const [px, py] of pts) { len += hyp(px - x, py - y); x = px; y = py; }
  return len;
};

// 點到線段、線段到線段的最短距離
const pointSeg = (px, py, ax, ay, bx, by) => { const vx = bx - ax; const vy = by - ay; const t = clamp(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy || 1e-9), 0, 1); return hyp(ax + vx * t - px, ay + vy * t - py); };
const side = (ax, ay, bx, by, px, py) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
export const segSeg = (ax, ay, bx, by, cx, cy, dx, dy) => (side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0 && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0 ? 0
  : Math.min(pointSeg(ax, ay, cx, cy, dx, dy), pointSeg(bx, by, cx, cy, dx, dy), pointSeg(cx, cy, ax, ay, bx, by), pointSeg(dx, dy, ax, ay, bx, by)));

export class AntSim {
  constructor(geom, ants, { seed = 'antarium', field = null } = {}) {
    this.geom = geom;
    this.field = field || new NavField(geom);
    this.rnd = seededRandom(String(seed));
    this.agents = new Map();
    this.onStep = null;      // 每一步之前先移動的東西（一起拖葉子的工蟻，見 weave.js）
    this.turn = 0; this.fresh = [];
    this.stats = { sidesteps: 0, replans: 0, stuckEvents: 0, newTargets: 0, maxStuck: 0, repairs: 0, teleports: 0, blockedTicks: 0, ticks: 0, avoidMarks: 0, maxBend: 0 };
    this.acc = 0;
    this.time = 0;
    this.paused = false;
    this.repairLog = [];
    this.setAnts(ants);
  }

  setAnts(ants) {
    this.ants = ants;
    this.calm = Math.max(1, (ants.length - 1) / CALM_FROM);   // 族群越大，每一隻休息得越久
    const keep = new Set(ants.map((a) => a.id));
    for (const id of [...this.agents.keys()]) if (!keep.has(id)) this.agents.delete(id);
    for (const ant of ants) if (!this.agents.has(ant.id)) this.agents.set(ant.id, this.createAgent(ant));
  }

  createAgent(ant) {
    const plan = bodyPlan(ant);
    const motion = ANT_MOTION[ant.caste] || ANT_MOTION.worker;
    const ag = {
      ant, plan, motion,
      need: plan.pathRadius + ANT_MOTION.margin,
      stride: 0.2 * plan.L,
      mode: 'idle',
      idleLeft: 0.3 + this.rnd() * 2.5 * this.calm,
      path: null, wp: 0, target: null,
      g: ant.a,               // 腹部的方向（與頭的方向 ant.a 夾角不超過 maxBend）
      gait: this.rnd(), antPhase: this.rnd() * TAU,
      moving: false, reversing: false,
      win: { t: 0, rem: Infinity }, stuckFor: 0, retries: 0, poly: null, seg: 0,
    };
    if (!this.poseValid(ag, ant.x, ant.y, ant.a, ag.g) && !this.findBend(ag)) this.repair(ag);
    return ag;
  }

  // 存檔只記頭的方向。關閉時若正彎著身體，重開後先試著恢復成彎的，不必移動位置
  findBend(ag) {
    const { ant } = ag;
    for (let k = 1; k <= 14; k++) for (const s of [1, -1]) {
      const g = wrapAngle(ant.a + s * k / 14 * ANT_MOTION.maxBend);
      if (this.poseValid(ag, ant.x, ant.y, ant.a, g)) { ag.g = g; return true; }
    }
    return false;
  }

  // 換場景（拔掉棉塞、接上新巢）：螞蟻留在原地，路線與任務重算
  setScene(geom, field) {
    this.geom = geom; this.field = field;
    for (const ag of this.agents.values()) {
      ag.mode = 'idle'; ag.idleLeft = 0.3 + this.rnd() * 1.5; ag.task = null; ag.path = null; ag.poly = null; ag.avoid = []; ag.backing = false; ag.moving = false;
      if (!this.poseValid(ag, ag.ant.x, ag.ant.y, ag.ant.a, ag.g)) this.repair(ag);
    }
  }

  // 沒有任務時待在哪個住處（搬家時還沒出發的留在舊巢 old，其餘為 nest）
  setHome(id, home) { const ag = this.agents.get(id); if (ag) ag.home = home; }

  // 沒有任務的休息中螞蟻馬上起身（例如剛決定要換到另一座巢住）
  wake(id) { const ag = this.agents.get(id); if (ag && !ag.task && !ag.hold && ag.mode === 'idle') ag.idleLeft = this.rnd() * 1.5; }

  // 腰後方 d 處（沿腹部方向）
  backFn(ag) { return straightBack(ag.ant, ag.g); }

  // 新姿勢是否合法：腰、頭胸、腹部都要有足夠淨空（g 為腹部方向）
  poseValid(ag, x, y, a, g) {
    const f = this.field; const m = ANT_MOTION.margin;
    if (f.clearance(x, y) < ag.need) return false;
    const ca = Math.cos(a); const sa = Math.sin(a);
    for (const p of ag.plan.front) if (f.clearance(x + ca * p.d, y + sa * p.d, isHeadPart(p.id)) < p.r + m) return false;
    const cg = Math.cos(g); const sg = Math.sin(g);
    for (const p of ag.plan.back) if (f.clearance(x - cg * p.d, y - sg * p.d) < p.r) return false;
    return true;
  }

  // 腹部的新方向：像拖車一樣被腰拉著走，再限制與頭的夾角；倒退與休息時慢慢回正
  nextBack(ag, nx, ny, na, adv, relax) {
    const l = ag.plan.gaster.d;
    let g = ag.g;
    if (adv >= 0 && (nx !== ag.ant.x || ny !== ag.ant.y)) {
      g = Math.atan2(ny - (ag.ant.y - Math.sin(g) * l), nx - (ag.ant.x - Math.cos(g) * l));
    }
    let bend = wrapAngle(g - na);
    if (relax) bend = Math.sign(bend) * Math.max(0, Math.abs(bend) - relax);
    return wrapAngle(na + clamp(bend, -ANT_MOTION.maxBend, ANT_MOTION.maxBend));
  }

  // 讀檔時若位置不合法（例如舊資料），找最近的合法位置。這是載入修正，不是走路。
  repair(ag) {
    const { ant } = ag;
    const from = { x: ant.x, y: ant.y };
    for (let k = 0; k < 16; k++) {
      const a = ant.a + (k / 16) * TAU;
      if (this.poseValid(ag, ant.x, ant.y, a, a)) {
        ant.a = wrapAngle(a); ag.g = ant.a;
        if (k) { this.stats.repairs++; this.repairLog.push({ id: ant.id, from, to: { x: ant.x, y: ant.y }, turnedOnly: true }); }
        return;
      }
    }
    const need = ag.need + ag.plan.L * 0.5;
    const cell = this.field.nearestOpen(ant.x, ant.y, need, 200000) || this.field.nearestOpen(ant.x, ant.y, ag.need, 200000);
    if (!cell) { console.warn('[antarium] 找不到可放置的位置', ant.id); return; }
    if (cell) {
      const [x, y] = this.field.center(cell[0], cell[1]);
      ant.x = x; ant.y = y;
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * TAU;
        if (this.poseValid(ag, x, y, a, a)) { ant.a = wrapAngle(a); break; }
      }
      ag.g = ant.a;
      this.stats.repairs++;
      this.repairLog.push({ id: ant.id, from, to: { x: ant.x, y: ant.y } });
    }
  }

  step(dt) {
    if (this.paused) return false;
    const h = ANT_MOTION.simStep;
    this.acc += Math.min(Math.max(dt, 0), 0.25);   // 切回前景時不追算，避免一次跳很遠
    let moved = false;
    while (this.acc >= h) {
      this.acc -= h;
      this.time += h;
      this.stats.ticks++;
      if (this.onStep && this.onStep(h)) moved = true;
      for (const ag of this.agents.values()) if (this.update(ag, h)) moved = true;
      this.spread();
    }
    return moved;
  }

  update(ag, h) {
    // 正在咬住獵物或被甩開：由 hunt.js 決定位置
    if (ag.hold) { ag.antPhase += h * 6; return true; }
    ag.antPhase += h * (ag.moving ? 7 : ag.eager ? 9 : 2.2);     // eager：正在互相餵食、清潔或照顧，觸角動得快
    if (ag.mode === 'idle') {
      ag.moving = false;
      const settled = this.relaxBack(ag, h);
      if (ag.task) {
        // 有任務（例如外出覓食）：不在任務地點就出發，到了就停在那裡等
        const tk = ag.task;
        if (tk.dish) return this.dock(ag, tk, h) || settled;
        if (hyp(tk.x - ag.ant.x, tk.y - ag.ant.y) > tk.r) {
          ag.idleLeft -= h;
          if (ag.idleLeft <= 0 && !this.goTo(ag.ant.id, tk.x, tk.y)) ag.idleLeft = 1;
        }
        return settled;
      }
      ag.idleLeft -= h;
      if (ag.idleLeft <= 0) this.chooseTarget(ag);
      return settled;
    }
    return this.follow(ag, h);
  }

  // 由結算模型指派的任務：前往 (x, y)。key 改變時立刻改道
  setTask(id, x, y, key) {
    const ag = this.agents.get(id);
    if (!ag) return;
    if (ag.task && ag.task.key === key) return;
    ag.task = { x, y, key, r: 0.5 * ag.plan.L };
    ag.idleLeft = 0;
    if (!this.goTo(id, x, y)) { ag.mode = 'idle'; ag.idleLeft = 1; }
  }

  // 留在原地等（例如同伴正在幫牠清潔）
  stay(id, key) {
    const ag = this.agents.get(id); if (!ag) return;
    if (ag.task && ag.task.key === key) return;
    ag.task = { x: ag.ant.x, y: ag.ant.y, key, r: 0.5 * ag.plan.L }; ag.mode = 'idle'; ag.moving = false; ag.idleLeft = 1;
  }

  // ---------- 休息時不疊在別隻身上 ----------
  // 身體當成一條線段（頭到腹部末端）。回傳與最近一隻停著的螞蟻之間的空隙（mm）；負的就是疊到了
  gapAt(ag, x, y, a, g = a, skip = null) {
    const L = ag.plan.L; const S = ag.plan.shape; const w = 0.12 * L; let best = Infinity;
    const hx = x + Math.cos(a) * S.head.c * L; const hy = y + Math.sin(a) * S.head.c * L; const tx = x - Math.cos(g) * 0.36 * L; const ty = y - Math.sin(g) * 0.36 * L;
    for (const o of this.agents.values()) {
      if (o === ag || (skip && skip(o.ant.id))) continue;
      const going = o.mode === 'walk' && !o.hold; const M = o.plan.L; const T = going && o.target;
      const tk = o.task; const sp = tk && tk.dish && tk.spot !== undefined && !tk.docked ? tk.spot : null;       // 正要去某個定點工作：用牠到了以後的姿勢
      if (going && sp === null && (!T || tk)) continue;                      // 路過的不算；要去那裡休息的才算
      const ox = sp !== null ? tk.dish.x + Math.cos(sp) * tk.stand : T ? T[0] : o.ant.x; const oy = sp !== null ? tk.dish.y + Math.sin(sp) * tk.stand : T ? T[1] : o.ant.y; const R = 0.62 * (L + M);
      if ((ox - x) ** 2 + (oy - y) ** 2 > R * R) continue;
      const q = o.plan.shape; const oa = sp !== null ? sp + Math.PI : o.ant.a; const og = sp !== null || T ? oa : o.g;
      const d = T && sp === null ? pointSeg(ox, oy, hx, hy, tx, ty) - 0.2 * M : segSeg(hx, hy, tx, ty, ox + Math.cos(oa) * q.head.c * M, oy + Math.sin(oa) * q.head.c * M, ox - Math.cos(og) * 0.36 * M, oy - Math.sin(og) * 0.36 * M) - 0.12 * M;
      if (d - w < best) best = d - w;
    }
    return best;
  }

  // 每一步輪流看一隻：停下來休息卻疊在別隻身上，就往旁邊挪一點。一次休息最多挪幾次，不會一直動來動去
  spread() {
    const n = this.ants.length; if (n < 2) return;
    const ag = this.fresh.length ? this.fresh.shift() : this.agents.get(this.ants[this.turn++ % n].id); const ant = ag && ag.ant;      // 剛停下來的先看
    if (!ag || ag.task || ag.hold || ag.mode !== 'idle' || ant.caste === 'queen' || (ag.shuffles || 0) >= 5) return;
    if (this.gapAt(ag, ant.x, ant.y, ant.a, ag.g) < 0) this.sidestep(ag);
  }

  sidestep(ag) {
    const { ant } = ag; const L = ag.plan.L; ag.shuffles = (ag.shuffles || 0) + 1;
    const zoned = this.geom.regions.some((r) => r.zone); const zone = zoned && zoneAt(this.geom, ant.x, ant.y); if (zoned && zone !== (ag.home || 'nest')) return;
    let best = null; const now = this.gapAt(ag, ant.x, ant.y, ant.a, ag.g);
    for (let k = 0; k < 16; k++) {
      const t = this.rnd() * TAU; const d = (0.5 + this.rnd() * (0.7 + ag.shuffles * 0.5)) * L; const x = ant.x + Math.cos(t) * d; const y = ant.y + Math.sin(t) * d;
      if (this.field.clearance(x, y) < Math.max(ag.need + 0.3, 0.4 * L) || (zoned && (zoneAt(this.geom, x, y) !== zone || inCorridor(this.geom, x, y)))) continue;
      const gap = Math.min(1.2, this.gapAt(ag, x, y, t)); const score = gap - d * 0.03;
      if (gap > now + 0.2 && (!best || score > best.score)) best = { x, y, score };
      if (best && best.score > 1) break;
    }
    if (!best) return;
    const path = this.plan(ag, best.x, best.y); if (!path || !path.length) return;
    this.stats.sidesteps++; ag.target = [best.x, best.y]; ag.mode = 'walk'; ag.retries = 0; ag.stuckFor = 0; this.setPath(ag, path);
  }

  // 停著時腹部慢慢回正
  relaxBack(ag, h) {
    const { ant } = ag;
    if (Math.abs(wrapAngle(ag.g - ant.a)) < 0.03) return false;
    const g = this.nextBack(ag, ant.x, ant.y, ant.a, 0, ANT_MOTION.relaxRate * h);
    if (!this.poseValid(ag, ant.x, ant.y, ant.a, g)) return false;
    ag.g = g;
    return true;
  }

  // 到食物盤取食：停在盤緣，面向盤心，只有頭伸過盤緣。
  // 每隻工蟻挑不同角度的位置；from 是巢口方向，優先選靠近巢口的一側。
  // opts：stand 停在離中心多遠、free(x, y) 這個位置有沒有空、narrow 盡量從最近的一側靠近（狩獵用）
  setDishTask(id, dish, key, from, opts = {}) {
    const ag = this.agents.get(id);
    if (!ag || (ag.task && ag.task.key === key)) return;
    ag.task = { x: dish.x, y: dish.y, key, dish: { x: dish.x, y: dish.y }, stand: opts.stand || dishOf(dish).mouthR + ag.plan.shape.mandible * ag.plan.L, big: !!dish.k, free: opts.free || null, narrow: !!opts.narrow, from, tried: 0, blocked: 0 };
    this.goToDish(ag);
  }

  // 取食位置是否可用：身體筆直面向盤心時合法，且沒有別的工蟻占用
  dishSpot(ag, tk) {
    const base = Math.atan2(tk.from[1] - tk.dish.y, tk.from[0] - tk.dish.x);
    const used = [];
    for (const o of this.agents.values()) if (o !== ag && o.task && o.task.dish && o.task.spot !== undefined && hyp(o.task.dish.x - tk.dish.x, o.task.dish.y - tk.dish.y) < 0.5) used.push(o.task.spot);
    const want = base + (this.rnd() - 0.5) * (tk.narrow ? 0.8 : tk.big ? 3.4 : 2.2); const apart = tk.big ? Math.min(0.75, 5.2 / tk.stand) : 0.75;
    const cand = [];
    for (let k = 0; k < 24; k++) {
      const t = (k / 24) * TAU;
      if (tk.free ? !tk.free(tk.dish.x + Math.cos(t) * tk.stand, tk.dish.y + Math.sin(t) * tk.stand) : used.some((u) => Math.abs(wrapAngle(u - t)) < apart)) continue;
      if (!this.poseValid(ag, tk.dish.x + Math.cos(t) * tk.stand, tk.dish.y + Math.sin(t) * tk.stand, t + Math.PI, t + Math.PI)) continue;
      cand.push([Math.abs(wrapAngle(t - want)), t]);
    }
    cand.sort((p, q) => p[0] - q[0]);
    return cand.map((c) => c[1]);
  }

  goToDish(ag) {
    const tk = ag.task;
    for (const t of this.dishSpot(ag, tk).slice(0, 4)) {
      // 先走到盤子外面一點，再面向盤心靠近
      for (const extra of [3, 1, 0]) {
        const x = tk.dish.x + Math.cos(t) * (tk.stand + extra); const y = tk.dish.y + Math.sin(t) * (tk.stand + extra);
        if (this.field.clearance(x, y) >= ag.need && this.goTo(ag.ant.id, x, y)) { tk.spot = t; tk.blocked = 0; return true; }
      }
    }
    ag.mode = 'idle'; ag.idleLeft = 1; tk.spot = undefined;
    return false;
  }

  dock(ag, tk, h) {
    const { ant, motion } = ag;
    const dx = tk.dish.x - ant.x; const dy = tk.dish.y - ant.y; const d = hyp(dx, dy);
    if (tk.spot === undefined || d > tk.stand + 7) {
      ag.idleLeft -= h;
      if (ag.idleLeft <= 0) { ag.idleLeft = 1; this.goToDish(ag); }
      return false;
    }
    const diff = wrapAngle(Math.atan2(dy, dx) - ant.a);
    const gap = d - tk.stand;
    if (Math.abs(diff) < 0.06 && gap < 0.08) { tk.docked = true; return false; }
    const t = clamp(diff, -motion.turnRate * h, motion.turnRate * h);
    const adv = Math.abs(diff) < 0.35 ? Math.min(Math.max(0, gap), motion.speed * 0.45 * h) : 0;
    const v = motion.speed * h * 0.4;
    const ok = this.tryMove(ag, t, adv) || this.tryMove(ag, t, 0) || this.tryMove(ag, t, -v) || this.tryMove(ag, 0, -v);
    ag.moving = ok;
    // 靠不過去就換一個位置
    tk.blocked = ok ? Math.max(0, tk.blocked - h * 0.5) : tk.blocked + h;
    tk.dockFor = (tk.dockFor || 0) + h;
    if (tk.blocked > 1 || tk.dockFor > 6) { tk.dockFor = 0; tk.blocked = 0; this.goToDish(ag); }
    return ok;
  }

  clearTask(id) {
    const ag = this.agents.get(id);
    if (!ag || !ag.task) return;
    ag.task = null;
    ag.mode = 'idle';
    ag.idleLeft = 0.5 + this.rnd() * 1.5;
  }

  taskOf(id) { const ag = this.agents.get(id); return ag ? ag.task : null; }

  // 先用較寬鬆的淨空找路（走在通道中間），找不到才用剛好容得下身體的淨空
  plan(ag, tx, ty) {
    const { ant } = ag;
    const avoid = this.activeAvoid(ag);
    const basic = (av) => {
      const roomy = this.field.findPath(ant.x, ant.y, tx, ty, ag.need + 0.25 * ag.plan.L, av);
      if (roomy && roomy.length && this.field.segmentClear(ant.x, ant.y, roomy[0][0], roomy[0][1], ag.need)) return roomy;
      return this.field.findPath(ant.x, ant.y, tx, ty, ag.need, av);
    };
    const viaGate = this.gateRoute(ag, tx, ty, avoid);
    if (viaGate) return viaGate;
    const viaPortal = this.portalRoute(ag, tx, ty, avoid);
    if (viaPortal) return viaPortal;
    const p1 = basic(avoid);
    // 在轉不了身的窄處，若路線一開始就要往回走，優先找「繼續往前」的路線
    if (p1 && p1.length && this.field.clearance(ant.x, ant.y) < 0.45 * ag.plan.L) {
      const ang = Math.atan2(p1[0][1] - ant.y, p1[0][0] - ant.x);
      if (Math.abs(wrapAngle(ang - ant.a)) > 1.75) {
        const L = ag.plan.L;
        const behind = { x: ant.x - Math.cos(ant.a) * 0.55 * L, y: ant.y - Math.sin(ant.a) * 0.55 * L, r: 0.45 * L };
        const p2 = basic([...avoid, behind]);
        if (p2 && p2.length && pathLength(ant, p2) < 3 * pathLength(ant, p1) + 20) return p2;
      }
    }
    return p1;
  }

  // 壓克力巢：依走道圖找路，每隻螞蟻固定偏好走道的左側或右側
  portalRoute(ag, tx, ty, avoid = null) {
    if (!this.geom.portals) return null;
    if (ag.lane === undefined) ag.lane = this.rnd() * 2 - 1;
    return portalPath(this.field, this.geom, ag.ant.x, ag.ant.y, tx, ty, ag.need, ag.lane, avoid, ag.ant.a);
  }

  // 跨過棉塞縫隙的路線：先到對正點，筆直穿過縫隙，再去目的地
  gateRoute(ag, tx, ty, avoid = null) {
    const G = this.geom.gate;
    if (!G) return null;
    const { ant } = ag;
    const from = zoneAt(this.geom, ant.x, ant.y); const to = zoneAt(this.geom, tx, ty);
    if (!from || !to || from === to || to === 'passage') return null;
    const f = this.field; const need = ag.need;
    const near = G[to === 'nest' ? 'outworld' : 'nest']; const far = G[to];
    if (from === 'passage') {
      const rest = f.findPath(far[0], far[1], tx, ty, need, avoid);
      return rest && f.segmentClear(ant.x, ant.y, far[0], far[1], need) ? [far, ...rest] : null;
    }
    const first = f.findPath(ant.x, ant.y, near[0], near[1], need, avoid);
    const rest = f.findPath(far[0], far[1], tx, ty, need, avoid);
    if (!first || !rest || !f.segmentClear(near[0], near[1], far[0], far[1], need)) return null;
    return [...first, near, far, ...rest];
  }

  // 卡住過的地方：90 秒內這隻螞蟻找路時避開（例如身體太長轉不過的窄彎）
  activeAvoid(ag) {
    ag.avoid = (ag.avoid || []).filter((c) => this.time - c.t < 90);
    return ag.avoid;
  }

  // 這個位置離最近的另一隻螞蟻（或牠正要去的地方）多遠，回傳距離平方
  roomAt(ag, [x, y]) {
    let best = Infinity;
    for (const o of this.agents.values()) {
      if (o === ag) continue;
      const w = o.mode === 'walk' && o.target; const dx = (w ? o.target[0] : o.ant.x) - x; const dy = (w ? o.target[1] : o.ant.y) - y;
      const d = dx * dx + dy * dy; if (d < best) best = d;
    }
    return best;
  }

  // 一個住處的外框（每個場景只算一次）
  siteBox(site) {
    if (this.boxFor !== this.geom) { this.boxFor = this.geom; this.boxes = {}; }
    if (!this.boxes[site]) {
      const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const r of this.geom.regions) if (r.zone === site) for (const [x, y] of r.poly) { b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); }
      this.boxes[site] = b;
    }
    return this.boxes[site];
  }

  chooseTarget(ag) {
    const { ant } = ag;
    const site = ag.home || 'nest';
    const H = (this.geom.homes && this.geom.homes[site]) || this.geom;
    const zone = ant.caste === 'queen' && H.queenZone;
    // 沒有任務的螞蟻待在巢內；約四成工蟻會去卵堆旁照顧
    const hasZones = this.geom.regions.some((r) => r.zone);
    const inNest = hasZones ? (x, y) => zoneAt(this.geom, x, y) === site && !inCorridor(this.geom, x, y) : () => true;
    // 去照顧的地方：有幼蟲、蛹的房間輪流選（由 annex.js 更新）；沒有分房的場景就是卵堆
    const piles = this.nursePiles && this.geom.homes && this.nursePiles[site];
    const pile = piles ? piles[Math.floor(this.rnd() * piles.length)] : H.broodPile;
    const share = Math.min(0.4, NURSES / (this.ants.length / (this.geom.homes && this.geom.homes.annex ? 2 : 1)));
    // 有好幾座葉巢：多半留在原來那一座，偶爾才換；本來就在卵和幼蟲那一座的，比較常去照顧
    const nests = site === 'leaf' && !zone && this.geom.nests && this.geom.nests.length > 1 ? this.geom.nests : null; const within = (q, x, y) => x > q.box.x0 && x < q.box.x1 && y > q.box.y0 && y < q.box.y1;
    const here = nests && nests.find((q) => within(q, ant.x, ant.y)); const close = !nests || (here && pile && within(here, pile.x0, pile.y0));
    const nurse = !zone && pile && this.rnd() < (nests ? (close ? 0.45 : share * 0.4) : share);
    const inY = (q, y) => q.y0 === undefined || !this.geom.homes || (y >= q.y0 - 6 && y <= q.y1 + 3);
    const filter = zone ? (x, y) => x >= zone.x0 && x <= zone.x1 && inY(zone, y) && inNest(x, y)
      : nurse ? (x, y) => x >= pile.x0 && x <= pile.x1 + 12 && inY(pile, y) && inNest(x, y)
        : inNest;
    // 目的地要容得下整個身體（任何方向），避免把頭頂在牆上
    let box = null;
    if (hasZones) {
      box = { ...this.siteBox(site) };
      // 有好幾座葉巢：依住得下多少挑一座，再在那一座裡挑位置。weight 是 0 的不去（正要收起來）
      if (nests && !nurse) { let u = this.rnd() * nests.reduce((n, q) => n + q.weight, 0); const q = here && here.weight && this.rnd() < 0.9 ? here : nests.find((k) => (u -= k.weight) < 0); if (q) box = { ...q.box }; }
      if (zone) { box.x0 = Math.max(box.x0, zone.x0); box.x1 = Math.min(box.x1, zone.x1); }
      if (nurse) { box.x0 = Math.max(box.x0, pile.x0); box.x1 = Math.min(box.x1, pile.x1 + 12); }
    }
    const pick = () => this.field.randomOpen(Math.max(ag.need + 0.3, 0.45 * ag.plan.L), this.rnd, filter, 200, box)
      || this.field.randomOpen(ag.need + 0.3, this.rnd, filter, 200, box);
    let t = pick();
    // 挑幾個位置，選離其他螞蟻最遠的，休息時才不會都疊在一起
    if (t && !zone && this.ants.length > 12) {
      let room = this.roomAt(ag, t);
      const want = (0.95 * ag.plan.L) ** 2;
      for (let k = 0; k < 14 && (k < 3 || room < want); k++) { const q = pick(); const r = q ? this.roomAt(ag, q) : -1; if (r > room) { room = r; t = q; } }
    }
    const path = t && this.plan(ag, t[0], t[1]);
    if (!path || !path.length) { ag.mode = 'idle'; ag.idleLeft = 0.5 + this.rnd(); return; }
    ag.target = t; ag.mode = 'walk'; ag.retries = 0; ag.stuckFor = 0; ag.shuffles = 0;
    this.setPath(ag, path);
  }

  // 測試與導航測試場用：指定目的地（只用剛好容得下身體的淨空找路）
  goTo(id, x, y) {
    const ag = this.agents.get(id);
    if (!ag) return false;
    const path = this.gateRoute(ag, x, y) || this.portalRoute(ag, x, y) || this.field.findPath(ag.ant.x, ag.ant.y, x, y, ag.need);
    if (!path || !path.length) return false;
    ag.target = [x, y]; ag.mode = 'walk'; ag.retries = 0; ag.stuckFor = 0;
    this.setPath(ag, path);
    return true;
  }

  // 測試用：給一條會穿牆的錯誤路線，確認螞蟻不會穿過去，而是卡住後重新尋路
  forcePath(id, path, target) {
    const ag = this.agents.get(id);
    if (!ag) return;
    ag.target = target; ag.mode = 'walk'; ag.retries = 0; ag.stuckFor = 0;
    this.setPath(ag, path);
  }

  replan(ag) {
    this.stats.replans++;
    ag.retries++;
    const { ant } = ag;
    // 同一個地方卡住第二次：記下來，之後找路避開（起點本身不算，避免把自己圍住）
    const prev = ag.lastStuck;
    if (prev && hyp(prev.x - ant.x, prev.y - ant.y) < 1.5) {
      const r = 0.3 * ag.plan.L;
      const ahead = { x: ant.x + Math.cos(ant.a) * r * 1.2, y: ant.y + Math.sin(ant.a) * r * 1.2 };
      (ag.avoid = ag.avoid || []).push({ x: ahead.x, y: ahead.y, r, t: this.time });
      this.stats.avoidMarks = (this.stats.avoidMarks || 0) + 1;
    }
    ag.lastStuck = { x: ant.x, y: ant.y };
    const path = ag.retries <= 2 && ag.target && this.plan(ag, ag.target[0], ag.target[1]);
    if (path && path.length) { this.setPath(ag, path); ag.win.rem = Infinity; return; }
    this.stats.newTargets++;
    this.chooseTarget(ag);
  }

  // 設定新路線：路線 = 目前位置 + 路徑點，之後沿這條折線「追前方一點」前進
  setPath(ag, path) {
    ag.poly = [[ag.ant.x, ag.ant.y], ...path];
    ag.path = path;
    ag.seg = 0;
    ag.wp = 0;
    ag.backing = false; ag.tight = 0;
    ag.win = { t: 0, rem: Infinity };
  }

  // 目前位置投影到折線上，回傳 { seg, t, rem（剩餘長度）}
  project(ag) {
    const P = ag.poly; const { ant } = ag;
    let best = null;
    for (let i = ag.seg; i < Math.min(P.length - 1, ag.seg + 3); i++) {
      const [ax, ay] = P[i]; const [bx, by] = P[i + 1];
      const vx = bx - ax; const vy = by - ay; const L2 = vx * vx + vy * vy || 1e-9;
      const t = clamp(((ant.x - ax) * vx + (ant.y - ay) * vy) / L2, 0, 1);
      const d = hyp(ax + vx * t - ant.x, ay + vy * t - ant.y);
      if (!best || d < best.d - 1e-9) best = { seg: i, t, d };
    }
    let rem = hyp(P[best.seg + 1][0] - P[best.seg][0], P[best.seg + 1][1] - P[best.seg][1]) * (1 - best.t);
    for (let i = best.seg + 1; i < P.length - 1; i++) rem += hyp(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]);
    return { seg: best.seg, t: best.t, rem };
  }

  // 沿折線從投影點往前 dist 的位置
  carrot(ag, pr, dist) {
    const P = ag.poly;
    let i = pr.seg;
    let x = P[i][0] + (P[i + 1][0] - P[i][0]) * pr.t;
    let y = P[i][1] + (P[i + 1][1] - P[i][1]) * pr.t;
    let left = dist;
    while (i < P.length - 1) {
      const nx = P[i + 1][0]; const ny = P[i + 1][1];
      const seg = hyp(nx - x, ny - y);
      if (seg >= left) return [x + ((nx - x) / (seg || 1)) * left, y + ((ny - y) / (seg || 1)) * left];
      left -= seg; x = nx; y = ny; i++;
    }
    return [x, y];
  }

  follow(ag, h) {
    const { ant, motion } = ag;
    if (!ag.poly) this.setPath(ag, ag.path);
    const pr = this.project(ag);
    ag.seg = pr.seg;
    ag.wp = pr.seg;
    if (pr.rem < 0.35 * ag.plan.L) {
      ag.mode = 'idle'; ag.moving = false; ag.reversing = false;
      ag.idleLeft = (motion.idleMin + this.rnd() * (motion.idleMax - motion.idleMin)) * (ant.caste === 'queen' ? 1 : this.calm);
      ag.stuckFor = 0; if (!ag.task) this.fresh.push(ag);
      return false;
    }
    // 追前方約半個身長的點：轉角前就開始轉
    const [cx, cy] = this.carrot(ag, pr, Math.max(0.45 * ag.plan.L, 1.5));
    const desired = Math.atan2(cy - ant.y, cx - ant.x);
    const maxTurn = motion.turnRate * h;
    const v = motion.speed * h * (this.geom.yard ? paceAt(ant.x, ant.y, ant.a) : 1);      // 上坡慢一點
    const rev = -v * ANT_MOTION.reverseFactor;
    // 朝某個方向前進：先照轉向走，再試小步
    const tryDir = (des) => {
      const d = wrapAngle(des - ant.a);
      if (Math.abs(d) > 1.6) return false;
      const t = clamp(d, -maxTurn, maxTurn);
      const fw = v * Math.max(0.15, Math.cos(Math.min(Math.abs(d), Math.PI / 2)));
      return this.tryMove(ag, t, fw) || this.tryMove(ag, t, fw * 0.4) || this.tryMove(ag, t * 0.4, fw * 0.4);
    };
    // 沿牆滑行方向：去掉朝牆的分量，再稍微往外推（貼近牆面且梯度明確時才有）
    const f = this.field;
    const slideDir = () => {
      if (f.clearance(ant.x, ant.y) >= ag.need + 0.5) return null;
      const e = 0.2;
      let gx = (f.clearance(ant.x + e, ant.y) - f.clearance(ant.x - e, ant.y)) / (2 * e);
      let gy = (f.clearance(ant.x, ant.y + e) - f.clearance(ant.x, ant.y - e)) / (2 * e);
      const gl = hyp(gx, gy);
      if (gl <= 0.05) return null;
      gx /= gl; gy /= gl;
      const dx = Math.cos(desired); const dy = Math.sin(desired);
      const dot = dx * gx + dy * gy;
      if (dot >= 0.2) return null;
      return Math.atan2(dy - dot * gy + 0.35 * gy, dx - dot * gx + 0.35 * gx);
    };
    // 沿牆滑行：能走就走；還不能走就先原地轉向滑行方向
    const slide = () => {
      const sd = slideDir();
      if (sd === null) return false;
      if (tryDir(sd)) return true;
      return this.tryMove(ag, clamp(wrapAngle(sd - ant.a), -maxTurn, maxTurn), 0);
    };
    let done = false;
    // 連續卡住時的脫困動作：隨機挑一個還能動的方向，持續一小段，再回到正常走法
    if (ag.escape > 0) {
      ag.escape -= h;
      ag.escHold = (ag.escHold || 0) - h;
      if (!ag.esc || ag.escHold <= 0) {
        const q = () => Math.floor(this.rnd() * 3) - 1;
        ag.esc = [q() * maxTurn, q() * v * 0.5, q() * v * 0.35]; ag.escHold = 0.25 + this.rnd() * 0.5;
      }
      done = this.tryMove(ag, ...ag.esc);
      if (!done) ag.esc = null;
      ag.moving = done;
      if (ag.escape <= 0) { ag.escape = 0; ag.win = { t: 0, rem: Infinity }; this.replan(ag); }
      return done;
    }
    // 窄到轉不了身、目的地又在背後：沿路線倒著退出來，到寬處再轉身
    const behind = Math.abs(wrapAngle(desired - ant.a));
    const roomToTurn = f.clearance(ant.x, ant.y) >= 0.5 * ag.plan.L;
    if (ag.backing) { if (roomToTurn || behind < 1.2) ag.backing = false; } else if (!roomToTurn && behind > 1.75) {
      ag.tight = (ag.tight || 0) + h;
      if (ag.tight > 0.8) { ag.backing = true; ag.tight = 0; }
    } else ag.tight = 0;
    if (ag.backing) {
      const rt = clamp(wrapAngle(desired + Math.PI - ant.a), -maxTurn * 0.5, maxTurn * 0.5);
      done = this.tryMove(ag, rt, rev) || this.tryMove(ag, 0, rev) || this.tryMove(ag, rt, rev * 0.3)
        || this.tryMove(ag, rt, 0) || this.tryMove(ag, rt, 0, v * 0.3) || this.tryMove(ag, rt, 0, -v * 0.3) || this.tryMove(ag, 0, v * 0.5);
    }
    ag.slideFor = Math.max(0, (ag.slideFor || 0) - h);
    if (!done && ag.slideFor > 0) done = slide();
    if (!done) done = tryDir(desired);
    // 直走被擋住時改成沿牆滑行，並維持一小段時間，避免左右來回
    if (!done && slide()) { done = true; ag.slideFor = 0.6; }
    if (!done) {
      // 其他動作：原地轉向 → 左右修正 → 倒退
      const diff = wrapAngle(desired - ant.a);
      const turn = clamp(diff, -maxTurn, maxTurn);
      const rTurn = clamp(wrapAngle(desired + Math.PI - ant.a), -maxTurn, maxTurn);
      // 最後才嘗試轉離目標的動作，避免把自己卡進牆角；側移讓身體離開牆面後才有空間轉身
      const side = diff >= 0 ? 1 : -1;
      const options = [[turn, 0], [turn * 0.5, 0], [0, v * 0.5], [rTurn, rev], [0, rev],
        [0, 0, -side * v * 0.35], [0, 0, side * v * 0.35], [maxTurn, rev], [-maxTurn, rev],
        [maxTurn, v * 0.4], [-maxTurn, v * 0.4], [-turn, 0]];
      for (const [tr, adv, lat = 0] of options) {
        if (this.tryMove(ag, tr, adv, lat)) { done = true; break; }
      }
    }
    ag.moving = done;
    if (!done) this.stats.blockedTicks++;

    // 進度檢查：每 2 秒看剩餘路程是否縮短 0.3 mm 以上
    ag.win.t += h;
    if (ag.win.t >= 2) {
      if (pr.rem > ag.win.rem - 0.3) {
        ag.stuckFor += ag.win.t;
        this.stats.stuckEvents++;
        this.stats.maxStuck = Math.max(this.stats.maxStuck, ag.stuckFor);
        if (ag.stuckFor >= 6) { ag.escape = 2.5; ag.stuckFor = 0; ag.avoid = []; }
        this.replan(ag);
      } else {
        ag.stuckFor = 0;
        ag.retries = 0;
      }
      ag.win = { t: 0, rem: pr.rem };
    }
    return done;
  }

  // turnBy：轉向角度；adv：沿頭的方向前進（負值為倒退）；lat：側移（正值往頭的左手邊）
  tryMove(ag, turnBy, adv, lat = 0) {
    const { ant } = ag;
    if (Math.abs(turnBy) < 1e-6 && adv === 0 && lat === 0) return false;   // 原地不動不算移動
    const na = ant.a + turnBy;
    const nx = ant.x + Math.cos(na) * adv - Math.sin(na) * lat;
    const ny = ant.y + Math.sin(na) * adv + Math.cos(na) * lat;
    // 倒退時腹部主動回正，避免像拖車倒車一樣折起來
    const g = this.nextBack(ag, nx, ny, na, adv, adv < 0 ? ANT_MOTION.relaxRate * 2 * ANT_MOTION.simStep : 0);
    if (!this.poseValid(ag, nx, ny, na, g)) return false;
    const moved = hyp(nx - ant.x, ny - ant.y);
    if (moved > hyp(adv, lat) + 1e-6 || moved > ag.motion.speed * ANT_MOTION.simStep * 1.001) this.stats.teleports++;
    ant.x = nx; ant.y = ny; ant.a = wrapAngle(na); ag.g = g;
    if (adv > 0 || lat !== 0) ag.reversing = false;
    else if (adv < 0) ag.reversing = true;
    this.stats.maxBend = Math.max(this.stats.maxBend, Math.abs(wrapAngle(g - na)));
    ag.gait += (Math.abs(adv) + Math.abs(lat) + Math.abs(turnBy) * ag.plan.L * 0.12) / ag.stride;
    return true;
  }

  // 精確穿牆檢查（給畫面上的計數與測試使用）
  outsideParts(id) {
    const ag = this.agents.get(id);
    if (!ag) return [];
    return bodyOutside(this.geom, bodyCircles(ag.ant, ag.ant.a, this.backFn(ag), ag.plan), this.field.obstacles);
  }

  // 遊戲中持續監看用：淨空明顯足夠的部位不必逐點檢查，其餘才用上面的精確檢查
  outsideQuick(id) {
    const ag = this.agents.get(id);
    if (!ag) return [];
    const list = bodyCircles(ag.ant, ag.ant.a, this.backFn(ag), ag.plan).filter((c) => this.field.clearance(c.x, c.y) < c.r);
    return list.length ? bodyOutside(this.geom, list, this.field.obstacles) : [];
  }

  // 繪圖用姿勢：腹部中心與方向、步態、觸角相位
  pose(id) {
    const ag = this.agents.get(id);
    if (!ag) return null;
    const b = this.backFn(ag);
    const G = ag.plan.gaster;
    const gc = b(G.d);
    return {
      gx: gc.x, gy: gc.y, ga: ag.g, bend: Math.abs(wrapAngle(ag.g - ag.ant.a)),
      gait: ag.gait, antPhase: ag.antPhase, moving: ag.moving, reversing: ag.reversing,
      mode: ag.mode, path: ag.path, wp: ag.wp,
    };
  }
}
