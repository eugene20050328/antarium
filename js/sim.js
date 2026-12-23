// 螞蟻移動：隨機選目的地 → A* 找路 → 沿路走。
// 每一步都先檢查新姿勢（腰的淨空、頭胸的淨空、腹部的淨空）才移動；不合法就換別的動作，
// 都不行就停在原地。卡住時重新尋路，連續失敗就換目的地。位置只會連續移動，不會跳。
// 模擬只依時間（秒）與世界座標（公釐）計算，不讀鏡頭縮放。
import { ANT_MOTION } from './config.js';
import { bodyPlan, bodyCircles, straightBack, bodyOutside, zoneAt } from './geometry.js';
import { NavField } from './nav.js';
import { seededRandom } from './util.js';

const TAU = Math.PI * 2;
export const wrapAngle = (a) => (((a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const pathLength = (from, pts) => {
  let len = 0; let x = from.x; let y = from.y;
  for (const [px, py] of pts) { len += Math.hypot(px - x, py - y); x = px; y = py; }
  return len;
};

export class AntSim {
  constructor(geom, ants, { seed = 'antarium', field = null } = {}) {
    this.geom = geom;
    this.field = field || new NavField(geom);
    this.rnd = seededRandom(String(seed));
    this.agents = new Map();
    this.stats = { replans: 0, stuckEvents: 0, newTargets: 0, maxStuck: 0, repairs: 0, teleports: 0, blockedTicks: 0, ticks: 0, avoidMarks: 0 };
    this.acc = 0;
    this.time = 0;
    this.paused = false;
    this.repairLog = [];
    this.setAnts(ants);
  }

  setAnts(ants) {
    this.ants = ants;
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
      idleLeft: 0.3 + this.rnd() * 2.5,
      path: null, wp: 0, target: null,
      trail: [],
      gait: this.rnd(), antPhase: this.rnd() * TAU,
      moving: false, reversing: false,
      win: { t: 0, rem: Infinity }, stuckFor: 0, retries: 0, poly: null, seg: 0,
    };
    this.resetTrail(ag);
    if (!this.poseValid(ag, ant.x, ant.y, ant.a, this.backFn(ag), true)) this.repair(ag);
    return ag;
  }

  // 尾巴方向拉直
  resetTrail(ag) {
    const { ant, plan } = ag;
    const back = straightBack(ant, ant.a);
    const end = back(plan.trailLength + 0.5);
    ag.trail = [{ x: ant.x, y: ant.y }, { x: end.x, y: end.y }];
  }

  // 腰後方 d 處（沿走過的路線）
  backFn(ag) {
    const tr = ag.trail;
    return (d) => {
      let left = d;
      for (let i = 0; i < tr.length - 1; i++) {
        const a = tr[i]; const b = tr[i + 1];
        const seg = Math.hypot(b.x - a.x, b.y - a.y);
        if (seg >= left && seg > 1e-9) { const t = left / seg; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; }
        left -= seg;
      }
      const a = tr[tr.length - 2] || tr[0]; const b = tr[tr.length - 1];
      const seg = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { x: b.x + ((b.x - a.x) / seg) * left, y: b.y + ((b.y - a.y) / seg) * left };
    };
  }

  // 新姿勢是否合法：腰、頭胸、腹部都要有足夠淨空
  poseValid(ag, x, y, a, backAt, checkBack) {
    const f = this.field; const m = ANT_MOTION.margin;
    if (f.clearance(x, y) < ag.need) return false;
    const ca = Math.cos(a); const sa = Math.sin(a);
    for (const p of ag.plan.front) if (f.clearance(x + ca * p.d, y + sa * p.d) < p.r + m) return false;
    if (checkBack) for (const p of ag.plan.back) { const q = backAt(p.d); if (f.clearance(q.x, q.y) < p.r) return false; }
    return true;
  }

  // 讀檔時若位置不合法（例如舊資料），找最近的合法位置。這是載入修正，不是走路。
  repair(ag) {
    const { ant } = ag;
    const from = { x: ant.x, y: ant.y };
    for (let k = 0; k < 16; k++) {
      const a = ant.a + (k / 16) * TAU;
      const back = straightBack(ant, a);
      if (this.poseValid(ag, ant.x, ant.y, a, back, true)) {
        ant.a = wrapAngle(a); this.resetTrail(ag);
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
        if (this.poseValid(ag, x, y, a, straightBack(ant, a), true)) { ant.a = wrapAngle(a); break; }
      }
      this.resetTrail(ag);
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
      for (const ag of this.agents.values()) if (this.update(ag, h)) moved = true;
    }
    return moved;
  }

  update(ag, h) {
    ag.antPhase += h * (ag.moving ? 7 : 2.2);
    if (ag.mode === 'idle') {
      ag.moving = false;
      if (ag.task) {
        // 有任務（例如外出覓食）：不在任務地點就出發，到了就停在那裡等
        const tk = ag.task;
        if (Math.hypot(tk.x - ag.ant.x, tk.y - ag.ant.y) > tk.r) {
          ag.idleLeft -= h;
          if (ag.idleLeft <= 0 && !this.goTo(ag.ant.id, tk.x, tk.y)) ag.idleLeft = 1;
        }
        return false;
      }
      ag.idleLeft -= h;
      if (ag.idleLeft <= 0) this.chooseTarget(ag);
      return false;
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

  // 卡住過的地方：90 秒內這隻螞蟻找路時避開（例如身體太長轉不過的窄彎）
  activeAvoid(ag) {
    ag.avoid = (ag.avoid || []).filter((c) => this.time - c.t < 90);
    return ag.avoid;
  }

  chooseTarget(ag) {
    const { ant } = ag;
    const zone = ant.caste === 'queen' && this.geom.queenZone;
    // 沒有任務的螞蟻待在巢內；約四成工蟻會去卵堆旁照顧
    const hasZones = this.geom.regions.some((r) => r.zone);
    const inNest = hasZones ? (x, y) => zoneAt(this.geom, x, y) === 'nest' : () => true;
    const pile = this.geom.broodPile;
    const nurse = !zone && pile && this.rnd() < 0.4;
    const filter = zone ? (x, y) => x >= zone.x0 && x <= zone.x1 && inNest(x, y)
      : nurse ? (x, y) => x >= pile.x0 && x <= pile.x1 + 12 && inNest(x, y)
        : inNest;
    // 目的地要容得下整個身體（任何方向），避免把頭頂在牆上
    let box = null;
    if (hasZones) {
      box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
      for (const r of this.geom.regions) if (r.zone === 'nest') for (const [x, y] of r.poly) {
        box.x0 = Math.min(box.x0, x); box.y0 = Math.min(box.y0, y); box.x1 = Math.max(box.x1, x); box.y1 = Math.max(box.y1, y);
      }
      if (zone) { box.x0 = Math.max(box.x0, zone.x0); box.x1 = Math.min(box.x1, zone.x1); }
      if (nurse) { box.x0 = Math.max(box.x0, pile.x0); box.x1 = Math.min(box.x1, pile.x1 + 12); }
    }
    const t = this.field.randomOpen(Math.max(ag.need + 0.3, 0.45 * ag.plan.L), this.rnd, filter, 200, box)
      || this.field.randomOpen(ag.need + 0.3, this.rnd, filter, 200, box);
    const path = t && this.plan(ag, t[0], t[1]);
    if (!path || !path.length) { ag.mode = 'idle'; ag.idleLeft = 0.5 + this.rnd(); return; }
    ag.target = t; ag.mode = 'walk'; ag.retries = 0; ag.stuckFor = 0;
    this.setPath(ag, path);
  }

  // 測試與導航測試場用：指定目的地（只用剛好容得下身體的淨空找路）
  goTo(id, x, y) {
    const ag = this.agents.get(id);
    if (!ag) return false;
    const path = this.field.findPath(ag.ant.x, ag.ant.y, x, y, ag.need);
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
    if (prev && Math.hypot(prev.x - ant.x, prev.y - ant.y) < 1.5) {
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
      const d = Math.hypot(ax + vx * t - ant.x, ay + vy * t - ant.y);
      if (!best || d < best.d - 1e-9) best = { seg: i, t, d };
    }
    let rem = Math.hypot(P[best.seg + 1][0] - P[best.seg][0], P[best.seg + 1][1] - P[best.seg][1]) * (1 - best.t);
    for (let i = best.seg + 1; i < P.length - 1; i++) rem += Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]);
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
      const seg = Math.hypot(nx - x, ny - y);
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
      ag.idleLeft = motion.idleMin + this.rnd() * (motion.idleMax - motion.idleMin);
      ag.stuckFor = 0;
      return false;
    }
    // 追前方約半個身長的點：轉角前就開始轉
    const [cx, cy] = this.carrot(ag, pr, Math.max(0.45 * ag.plan.L, 1.5));
    const desired = Math.atan2(cy - ant.y, cx - ant.x);
    const maxTurn = motion.turnRate * h;
    const v = motion.speed * h;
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
      const gl = Math.hypot(gx, gy);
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
    ag.slideFor = Math.max(0, (ag.slideFor || 0) - h);
    if (ag.slideFor > 0) done = slide();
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
    let backAt;
    let newTrail = null;
    if (adv > 0 || lat !== 0) {
      newTrail = [{ x: nx, y: ny }, ...ag.trail];
      const tmp = { trail: newTrail };
      backAt = this.backFn(tmp);
    } else if (adv < 0) {
      backAt = straightBack({ x: nx, y: ny }, na);   // 倒退時身體拉直
    } else {
      backAt = this.backFn(ag);
    }
    if (!this.poseValid(ag, nx, ny, na, backAt, adv !== 0 || lat !== 0)) return false;
    const moved = Math.hypot(nx - ant.x, ny - ant.y);
    if (moved > Math.hypot(adv, lat) + 1e-6 || moved > ag.motion.speed * ANT_MOTION.simStep * 1.001) this.stats.teleports++;
    ant.x = nx; ant.y = ny; ant.a = wrapAngle(na);
    if (adv > 0 || lat !== 0) {
      ag.trail = newTrail;
      this.trimTrail(ag);
      ag.reversing = false;
    } else if (adv < 0) {
      this.resetTrail(ag);
      ag.reversing = true;
    }
    ag.gait += (Math.abs(adv) + Math.abs(lat) + Math.abs(turnBy) * ag.plan.L * 0.12) / ag.stride;
    return true;
  }

  trimTrail(ag) {
    const tr = ag.trail;
    let len = 0;
    for (let i = 0; i < tr.length - 1; i++) {
      len += Math.hypot(tr[i + 1].x - tr[i].x, tr[i + 1].y - tr[i].y);
      if (len > ag.plan.trailLength + 0.6) { tr.length = i + 2; return; }
    }
  }

  // 精確穿牆檢查（給畫面上的計數與測試使用）
  outsideParts(id) {
    const ag = this.agents.get(id);
    if (!ag) return [];
    return bodyOutside(this.geom, bodyCircles(ag.ant, ag.ant.a, this.backFn(ag), ag.plan));
  }

  // 繪圖用姿勢：腹部中心與方向、步態、觸角相位
  pose(id) {
    const ag = this.agents.get(id);
    if (!ag) return null;
    const b = this.backFn(ag);
    const G = ag.plan.gaster;
    const gc = b(G.d); const gf = b(G.d - G.rx * 0.6); const gr = b(G.d + G.rx * 0.6);
    return {
      gx: gc.x, gy: gc.y, ga: Math.atan2(gf.y - gr.y, gf.x - gr.x),
      gait: ag.gait, antPhase: ag.antPhase, moving: ag.moving, reversing: ag.reversing,
      mode: ag.mode, path: ag.path, wp: ag.wp,
    };
  }
}
