// 狩獵：一隻活的麵包蟲和一群工蟻，在覓食區裡依現場位置互動。
// ・沒有預錄動畫，也沒有倒數判勝。工蟻要真的走到、咬住，麵包蟲才會掉體力；體力歸零才算制伏。
// ・狀態全部記在 save.hunt（麵包蟲每一節的位置、體力、每隻工蟻正在做什麼、剩幾份肉）。
//   工蟻死亡、咬下一份肉、放進巢裡都是「發生當下改一次」，重開只會接著做，不會重算。
// ・只在遊戲開著、橫放、沒有暫停時推進。播放速度只影響這裡和畫面上的走動，不影響日常成長。
import { HUNT, WORLD, DISH, ANT_MOTION } from './config.js';
import { zoneAt } from './geometry.js';
import { wrapAngle } from './sim.js';
import { seededRandom } from './util.js';
import * as Life from './life.js';

const P = HUNT.mealworm;
const O = WORLD.outworld;
const STEP = ANT_MOTION.simStep;
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 麵包蟲可以待的位置：覓食區內，不碰牆、不碰盤子，也不會鑽進通道
export function preyFree(feeders, x, y, r = P.r) {
  const pad = r + 0.3;
  if (x < O.x0 + pad || x > O.x1 - pad || y < O.y0 + pad || y > O.y1 - pad) return false;
  return ['sugar', 'water'].every((k) => Math.hypot(x - feeders[k].x, y - feeders[k].y) > DISH.r + r + 0.2);
}

// 從 (x, y) 開始找一個放得下整條身體的方向；放不下回傳 null
export function layPrey(feeders, x, y) {
  for (let k = 0; k < 24; k++) {
    const t = (k * 5 % 24) / 24 * TAU;
    const seg = [];
    for (let i = 0; i < P.segs; i++) seg.push([x + Math.cos(t) * P.gap * i, y + Math.sin(t) * P.gap * i]);
    if (seg.every((p) => preyFree(feeders, p[0], p[1]))) return { seg, heading: wrapAngle(t + Math.PI) };
  }
  return null;
}

export class HuntDirector {
  constructor(save, sim, geom) {
    this.save = save; this.sim = sim; this.geom = geom;
    this.rnd = seededRandom(`${save.hunt.id}|${Math.round(save.hunt.t * 30)}`);
    this.acc = 0; this.dec = 0;
    this.nextThrash = 1 + this.rnd() * 2;
    this.wander = 0; this.phase = this.rnd() * TAU;
    this.contact = 0;            // 最近一次被碰到後經過的秒數（越小越緊張）
    this.out = null;
    for (const [id, q] of Object.entries(save.hunt.roles)) { const ag = sim.agents.get(id); if (ag) ag.hold = q.r === 'grip' || q.r === 'recoil'; }
  }

  // 結束或移除時：放開所有工蟻
  release() {
    for (const id of Object.keys(this.save.hunt ? this.save.hunt.roles : {})) this.free(id);
    for (const ag of this.sim.agents.values()) ag.hold = false;
  }

  // 用鑷子移除：除了嘴上有食物的，全部停止追捕、恢復平常活動
  remove(now) {
    if (!Life.removePrey(this.save, now)) return false;
    const roles = this.save.hunt ? this.save.hunt.roles : {};
    for (const [id, ag] of this.sim.agents) {
      if (roles[id]) continue;
      ag.hold = false;
      if (ag.task && /^hunt:/.test(ag.task.key)) this.sim.clearTask(id);
    }
    return true;
  }

  // 用鑷子夾住幾秒：獵物不能爬也不能甩開工蟻
  clampPrey() {
    const H = this.save.hunt;
    if (!H || H.state !== 'alive' || H.t < H.clampReady) return false;
    H.clamp = HUNT.clampSeconds; H.burst = 0; H.clampReady = H.t + HUNT.clampSeconds + HUNT.clampCooldown;
    return true;
  }

  free(id) {
    const ag = this.sim.agents.get(id);
    if (ag) { ag.hold = false; if (ag.task && /^hunt:/.test(ag.task.key)) this.sim.clearTask(id); }
    if (this.save.hunt) delete this.save.hunt.roles[id];
  }

  // 回傳 { changed, important, done, texts }
  step(dt, now) {
    this.out = { changed: false, important: false, done: false, texts: [] };
    this.now = now;
    this.acc += Math.min(Math.max(dt, 0), 0.25);
    while (this.acc >= STEP && this.save.hunt) {
      this.acc -= STEP;
      this.tick(STEP);
      if (this.out.done) break;
    }
    return this.out;
  }

  get alive() { return this.save.hunt.state === 'alive'; }
  role(id) { return this.save.hunt.roles[id]; }
  withRole(...names) { return Object.entries(this.save.hunt.roles).filter(([, q]) => names.includes(q.r)); }

  tick(h) {
    const H = this.save.hunt;
    H.t += h;
    // 個體不在了（例如死亡）就清掉角色
    for (const id of Object.keys(H.roles)) if (!this.sim.agents.has(id)) delete H.roles[id];
    if (this.alive) this.movePrey(h);
    if (!this.save.hunt) return;
    if (this.alive) for (const [id, q] of this.withRole('grip')) this.holdOn(id, q);
    for (const [id, q] of this.withRole('recoil')) this.recoil(id, q, h);
    this.dec += h;
    if (this.dec >= 0.2) { const d = this.dec; this.dec = 0; this.decide(d); }
    this.out.changed = true;
  }

  // ---------- 麵包蟲 ----------
  movePrey(h) {
    const H = this.save.hunt; const F = this.save.feeders; const seg = H.seg;
    const grips = this.withRole('grip'); const n = grips.length;
    this.contact = n ? 0 : this.contact + h;
    H.clamp = Math.max(0, H.clamp - h);
    const clamped = H.clamp > 0;
    const scared = this.contact < 6 && H.touched;
    const hold = Math.max(0, 1 - P.holdPerGrip * n);        // 咬住的工蟻越多，越爬不動
    let v = 0;
    if (!clamped) {
      v = (scared ? P.flee * (0.35 + 0.65 * H.stamina) : P.crawl) * hold;
      // 想去的方向：平靜時慢慢轉彎；受驚時離開工蟻
      this.wander += (this.rnd() - 0.5) * 6 * h; this.wander *= 1 - 0.5 * h;
      let want = H.heading + clamp(this.wander, -1.2, 1.2);
      if (scared) {
        let ax = 0; let ay = 0;
        for (const [id] of this.withRole('grip', 'attack', 'recoil', 'inspect')) {
          const a = this.sim.agents.get(id).ant; const dx = seg[0][0] - a.x; const dy = seg[0][1] - a.y; const d = Math.hypot(dx, dy) || 1;
          if (d < 25) { ax += dx / d / d; ay += dy / d / d; }
        }
        if (ax || ay) want = Math.atan2(ay, ax) + this.wander * 0.5;
      }
      // 前方不通時往旁邊找最接近的出路
      const open = (t) => preyFree(F, seg[0][0] + Math.cos(t) * 2.2, seg[0][1] + Math.sin(t) * 2.2) && preyFree(F, seg[0][0] + Math.cos(t) * 5, seg[0][1] + Math.sin(t) * 5);
      // 爬得慢就轉得慢：身體不會原地捲成一團
      const turn = clamp(v / P.radius, 0.6, P.turn);
      let go = null;
      for (const off of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2, 3.1]) if (open(want + off)) { go = want + off; break; }
      if (go !== null) H.heading = wrapAngle(H.heading + clamp(wrapAngle(go - H.heading), -turn * h, turn * h)); else v = 0;
      const nx = seg[0][0] + Math.cos(H.heading) * v * h; const ny = seg[0][1] + Math.sin(H.heading) * v * h;
      if (preyFree(F, nx, ny)) seg[0] = [nx, ny];
      // 掙扎：被咬住時不定時扭動，把工蟻甩開
      if (n && H.burst <= 0) {
        this.nextThrash -= h;
        if (this.nextThrash <= 0) { H.burst = 0.55; this.nextThrash = 1.1 + this.rnd() * 3; this.thrash(grips); H.stamina = Math.max(0.05, H.stamina - 0.04); }
      }
      if (H.burst > 0) {
        H.burst = Math.max(0, H.burst - h);
        this.phase += h * 22;
        const amp = P.wriggle * (0.3 + 0.7 * H.stamina) * (0.35 + 0.65 * hold);
        for (let i = 0; i < seg.length; i++) {
          const b = seg[Math.max(0, i - 1)]; const c = seg[Math.min(seg.length - 1, i + 1)];
          const L = Math.hypot(b[0] - c[0], b[1] - c[1]) || 1; const k = Math.sin(this.phase + i * 0.95) * amp * h;
          const x = seg[i][0] - (b[1] - c[1]) / L * k; const y = seg[i][1] + (b[0] - c[0]) / L * k;
          if (preyFree(F, x, y)) seg[i] = [x, y];
        }
      }
    }
    this.chain();
    // 體力與耐力
    H.stamina = clamp(H.stamina + (n ? -0.006 * n : scared ? -0.008 : 0.012) * h, 0.05, 1);
    if (n) H.hp = Math.max(0, H.hp - n * P.bite * h); else if (H.hp < P.hp) H.hp = Math.min(P.hp, H.hp + P.heal * h);
    if (H.hp <= 0) this.subdue();
  }

  // 身體像一條鏈子：後一節跟著前一節，每一節彎曲有上限，整條都在可爬的範圍內
  chain() {
    const { seg, heading } = this.save.hunt; const F = this.save.feeders;
    let dir = heading + Math.PI;
    for (let i = 1; i < seg.length; i++) {
      const p = seg[i - 1];
      let t = Math.atan2(seg[i][1] - p[1], seg[i][0] - p[0]);
      t = dir + clamp(wrapAngle(t - dir), -P.bend, P.bend);
      let q = [p[0] + Math.cos(t) * P.gap, p[1] + Math.sin(t) * P.gap];
      if (!preyFree(F, q[0], q[1])) {
        for (const off of [0.3, -0.3, 0.6, -0.6, 1, -1, 1.5, -1.5, 2.1, -2.1]) {
          const r = [p[0] + Math.cos(t + off) * P.gap, p[1] + Math.sin(t + off) * P.gap];
          if (preyFree(F, r[0], r[1])) { q = r; t += off; break; }
        }
      }
      if (preyFree(F, q[0], q[1])) seg[i] = q;
      dir = Math.atan2(seg[i][1] - p[1], seg[i][0] - p[0]);
    }
  }

  // 一次掙扎：同伴越少越容易被甩開。甩開後退開；族群夠大時有很小的機會死亡
  thrash(grips) {
    const H = this.save.hunt; const n = grips.length;
    const p = clamp(P.throwBase * (0.25 + 0.75 * H.stamina) / (1 + P.throwShare * (n - 1)), 0.03, 0.95);
    for (const [id, q] of grips) {
      if (this.rnd() >= p) continue;
      q.thrown = (q.thrown || 0) + 1;
      if (Life.counts(this.save).workers > HUNT.safeWorkers && this.rnd() < P.kill) {
        delete H.roles[id];
        H.lost++;
        Life.removeWorker(this.save, id, this.now, false, '一隻工蟻在狩獵中死亡');
        this.sim.setAnts(this.save.colony.ants);
        this.out.important = true;
        continue;
      }
      this.letGo(id, q);
    }
  }

  letGo(id, q) {
    q.r = 'recoil'; q.until = this.save.hunt.t + 0.6 + this.rnd() * 0.7;
    const ag = this.sim.agents.get(id); ag.hold = true; ag.task = null; ag.mode = 'idle';
  }

  subdue() {
    const H = this.save.hunt;
    H.state = 'dead'; H.clamp = 0; H.burst = 0;
    this.out.important = true; this.out.texts.push('麵包蟲被制伏了，工蟻開始分解搬運');
    Life.note(this.save, 'hunt', '工蟻制伏了麵包蟲，開始搬回巢內', this.now);
    for (const [id, q] of Object.entries(H.roles)) {
      if (q.r === 'carry') continue;
      this.free(id);
      H.roles[id] = { r: 'cut', cut: 0 };
    }
  }

  // ---------- 工蟻 ----------
  // 咬住：跟著那一節移動。被擠到牆邊、沒有位置時鬆口
  holdOn(id, q) {
    const ag = this.sim.agents.get(id); const { ant } = ag;
    const s = this.save.hunt.seg[q.seg]; const t = this.segDir(q.seg) + q.ang;
    const x = s[0] + Math.cos(t) * q.st; const y = s[1] + Math.sin(t) * q.st; const a = wrapAngle(t + Math.PI);
    const step = Math.hypot(x - ant.x, y - ant.y);
    // 每一步最多移動這麼多，避免看起來像瞬移
    const lim = 0.7; const k = step > lim ? lim / step : 1;
    const nx = ant.x + (x - ant.x) * k; const ny = ant.y + (y - ant.y) * k;
    const na = wrapAngle(ant.a + clamp(wrapAngle(a - ant.a), -0.35, 0.35));
    let g = this.sim.nextBack(ag, nx, ny, na, 0, 0.03);
    if (!this.sim.poseValid(ag, nx, ny, na, g)) { g = na; if (!this.sim.poseValid(ag, nx, ny, na, g)) { this.letGo(id, q); return; } }
    ant.x = nx; ant.y = ny; ant.a = na; ag.g = g; ag.moving = step > 0.05; ag.gait += step / ag.stride * 0.6;
  }

  segDir(i) {
    const s = this.save.hunt.seg; const a = s[Math.max(0, i - 1)]; const b = s[Math.min(s.length - 1, i + 1)];
    return Math.atan2(a[1] - b[1], a[0] - b[0]);
  }

  // 被甩開：往後退，再決定要不要回去
  recoil(id, q, h) {
    const ag = this.sim.agents.get(id); const v = ag.motion.speed * h * 0.95;
    ag.moving = this.sim.tryMove(ag, 0, -v) || this.sim.tryMove(ag, ag.motion.turnRate * h, -v * 0.5) || this.sim.tryMove(ag, -ag.motion.turnRate * h, -v * 0.5);
    if (this.save.hunt.t < q.until) return;
    ag.hold = false; ag.idleLeft = 0.3;
    if (!this.alive) { q.r = 'cut'; q.cut = 0; return; }
    const allies = this.withRole('grip', 'attack').filter(([k]) => k !== id && this.preyDist(this.sim.agents.get(k).ant) < 22).length;
    q.r = allies >= HUNT.minAllies ? 'attack' : 'retreat';
    q.wait = this.save.hunt.t + 0.3 + this.rnd() * 0.8;
  }

  preyDist(a) { let d = Infinity; for (const s of this.save.hunt.seg) d = Math.min(d, Math.hypot(a.x - s[0], a.y - s[1])); return d; }

  // 每 0.2 秒：依每隻工蟻所在的位置決定下一步
  decide(d) {
    const { save, sim, geom } = this; const H = save.hunt;
    const trips = new Map(save.life.trips.map((t) => [t.antId, t]));
    const workers = save.colony.ants.filter((a) => a.caste === 'worker' && !a.adaptTick);
    const zone = (a) => zoneAt(geom, a.x, a.y);
    const avail = workers.length;
    const quota = clamp(Math.floor(avail * HUNT.share), 2, HUNT.maxHunters);
    const hunters = () => this.withRole('attack', 'grip', 'recoil', 'inspect', 'recruit', 'cut', 'carry').length;

    if (this.alive) {
      // 巡邏：還沒有工蟻知道獵物在哪裡時，巢裡會有一兩隻出來走走
      const known = this.withRole('attack', 'grip', 'recoil', 'inspect', 'recruit').length;
      const wary = H.t < H.wary;
      const want = known || wary ? 0 : avail >= 12 ? 2 : 1;
      if (this.withRole('patrol').length < want && this.rnd() < d * 0.5) {
        const pool = workers.filter((a) => !H.roles[a.id] && !trips.has(a.id) && zone(a) === 'nest');
        const a = pool[Math.floor(this.rnd() * pool.length)];
        if (a) H.roles[a.id] = { r: 'patrol', legs: 6 };
      }
      // 發現：在覓食區內、頭部離獵物夠近才算看到
      if (!wary) for (const a of workers) {
        const q = H.roles[a.id];
        if (q && q.r !== 'patrol') continue;
        if (zone(a) !== 'outworld' || this.preyDist({ x: a.x + Math.cos(a.a) * a.size * 0.4, y: a.y + Math.sin(a.a) * a.size * 0.4 }) > HUNT.detect) continue;
        const tr = trips.get(a.id);
        if (tr) { if (tr.taken !== null) continue; save.life.trips = save.life.trips.filter((x) => x !== tr); trips.delete(a.id); }   // 還沒取食的改去看獵物；帶著食物的先回家
        if (!q && hunters() >= quota) continue;
        H.roles[a.id] = { r: H.found && this.withRole('recruit').length ? 'attack' : 'inspect' };
      }
    }

    for (const [id, q] of Object.entries(H.roles)) {
      const ag = sim.agents.get(id); if (!ag) { delete H.roles[id]; continue; }
      const a = ag.ant;
      if (q.r === 'patrol') this.patrol(id, q, ag);
      else if (q.r === 'inspect') {
        const s = this.nearestSeg(a);
        this.chase(id, ag, s, 'inspect', d);
        if (this.preyDist(a) < a.size * 0.46 + P.r + 1.2) {
          H.touched = true; this.contact = 0;
          if (!H.found) { H.found = this.now; Life.note(save, 'hunt', '一隻工蟻發現了麵包蟲，回巢召集同伴', this.now); this.out.important = true; this.out.texts.push('工蟻發現麵包蟲，回巢召集同伴'); }
          sim.clearTask(id); q.r = 'recruit'; q.got = 0;
        }
      } else if (q.r === 'recruit') {
        // 回巢：途中碰得到的同伴才會被叫來
        const B = geom.broodPile; const goal = [(B.x0 + B.x1) / 2 + 8, (B.y0 + B.y1) / 2 - 3];
        sim.setTask(id, ...goal, 'hunt:recruit');
        if (zone(a) === 'nest') for (const b of workers) {
          if (q.got >= HUNT.perRecruiter || hunters() >= quota) break;
          if (b.id === id || H.roles[b.id] || trips.has(b.id) || zone(b) !== 'nest' || Math.hypot(b.x - a.x, b.y - a.y) > HUNT.callRange || this.rnd() > d * 2) continue;
          H.roles[b.id] = { r: 'attack', wait: H.t + 0.3 + this.rnd() * 1.5 }; q.got++;
        }
        if (q.got >= HUNT.perRecruiter || hunters() >= quota || Math.hypot(a.x - goal[0], a.y - goal[1]) < 5) { sim.clearTask(id); q.r = 'attack'; }
      } else if (q.r === 'attack') this.attack(id, q, ag, d);
      else if (q.r === 'retreat') {
        sim.setTask(id, ...geom.home, 'hunt:retreat');
        if (zone(a) === 'nest') {
          const others = this.withRole('attack', 'grip', 'recruit').length;
          if (!q.lead && !others && H.tries < HUNT.maxTries) { H.tries++; this.out.texts.push('工蟻被甩開，退回巢內再召集同伴'); this.out.important = true; sim.clearTask(id); q.r = 'recruit'; q.got = 0; q.lead = true; } else {
            this.free(id);
            if (!others && !this.withRole('retreat').length && H.t >= H.wary) { H.wary = H.t + HUNT.wary; H.tries = 0; Life.note(save, 'hunt', '工蟻太少，圍不住麵包蟲，先退回巢內', this.now); this.out.important = true; this.out.texts.push('工蟻圍不住麵包蟲，先退回巢內'); }
          }
        }
      } else if (q.r === 'cut') this.cut(id, q, ag, d);
      else if (q.r === 'carry') {
        sim.setTask(id, ...geom.home, 'hunt:carry');
        if (zone(a) === 'nest' && Math.hypot(a.x - geom.home[0], a.y - geom.home[1]) < 0.6 * a.size + 2) {
          Life.storeMeat(save); H.delivered++;                 // 放好才算一份，角色同時改變，重開不會再算
          sim.clearTask(id); this.out.important = true;
          if (H.state === 'dead' && H.meat.some((m) => m > 0)) H.roles[id] = { r: 'cut', cut: 0 }; else delete H.roles[id];
        }
      }
    }

    // 屍體旁人手不夠時，附近沒事的工蟻會加入
    if (H.state === 'dead' && H.meat.some((m) => m > 0) && this.withRole('cut', 'carry').length < Math.min(quota, 6) && this.rnd() < d * 0.6) {
      const pool = workers.filter((a) => !H.roles[a.id] && !trips.has(a.id));
      const a = pool[Math.floor(this.rnd() * pool.length)];
      if (a) H.roles[a.id] = { r: 'cut', cut: 0 };
    }
    if (H.state !== 'alive' && !H.meat.some((m) => m > 0) && !this.withRole('carry').length) {
      this.release();
      Life.finishHunt(save, this.now);
      this.out.done = true; this.out.important = true;
    }
  }

  patrol(id, q, ag) {
    const { sim, geom } = this;
    const tk = ag.task; const arrived = tk && tk.key.startsWith('hunt:patrol') && Math.hypot(tk.x - ag.ant.x, tk.y - ag.ant.y) <= tk.r + 1.5;
    if (tk && tk.key.startsWith('hunt:patrol') && !arrived) return;
    if (q.legs <= 0) { this.free(id); return; }
    q.legs--;
    const spot = sim.field.randomOpen(ag.need + 2, this.rnd, (x, y) => zoneAt(geom, x, y) === 'outworld', 200, O);
    if (spot) sim.setTask(id, spot[0], spot[1], `hunt:patrol:${q.legs}`);
  }

  nearestSeg(a, ok = () => true) {
    const seg = this.save.hunt.seg; let best = -1; let bd = Infinity;
    seg.forEach((s, i) => { const d = Math.hypot(a.x - s[0], a.y - s[1]); if (ok(i) && d < bd) { bd = d; best = i; } });
    return best;
  }

  // 走向某一節旁邊的空位：不能穿牆，也不占用別隻的位置。獵物移動時跟著修正
  chase(id, ag, i, tag, d) {
    const { sim } = this; const s = this.save.hunt.seg[i];
    const stand = P.r + ag.plan.shape.mandible * ag.plan.L - 0.35;
    const key = `hunt:${tag}:${i}`;
    if (!ag.task || ag.task.key !== key) {
      sim.setDishTask(id, { x: s[0], y: s[1] }, key, [ag.ant.x, ag.ant.y], { stand, free: (x, y) => this.spotFree(id, x, y), narrow: true });
      if (ag.task) { ag.task.px = s[0]; ag.task.py = s[1]; ag.task.since = 0; }
      return ag.task;
    }
    const tk = ag.task;
    tk.dish.x = s[0]; tk.dish.y = s[1]; tk.x = s[0]; tk.y = s[1]; tk.since += d;
    tk.from = [ag.ant.x, ag.ant.y];
    if (tk.docked && Math.hypot(ag.ant.x - s[0], ag.ant.y - s[1]) > stand + 1) tk.docked = false;
    if (ag.mode === 'walk' && tk.since > 0.4 && Math.hypot(tk.px - s[0], tk.py - s[1]) > 2.5) { tk.px = s[0]; tk.py = s[1]; tk.since = 0; sim.goToDish(ag); }
    return tk;
  }

  // 別隻工蟻咬住或正要去的位置附近不算空位
  spotFree(id, x, y) {
    // 腰要站在獵物身體外側，不站在牠身上
    if (this.save.hunt.seg.some((s, i) => (this.alive || this.save.hunt.meat[i] > 0) && Math.hypot(s[0] - x, s[1] - y) < P.r + 1)) return false;
    for (const [k, q] of Object.entries(this.save.hunt.roles)) {
      if (k === id) continue;
      const o = this.sim.agents.get(k); if (!o) continue;
      if (q.r === 'grip' || (q.r === 'cut' && o.task && o.task.docked)) { if (Math.hypot(o.ant.x - x, o.ant.y - y) < HUNT.elbow) return false; } else if ((q.r === 'attack' || q.r === 'cut') && o.task && o.task.dish && o.task.spot !== undefined) {
        const tk = o.task; if (Math.hypot(tk.dish.x + Math.cos(tk.spot) * tk.stand - x, tk.dish.y + Math.sin(tk.spot) * tk.stand - y) < HUNT.elbow) return false;
      }
    }
    return true;
  }

  // 選一節去咬：比較少同伴、比較近的優先
  pickSeg(id, a, ok = () => true) {
    const load = this.save.hunt.seg.map(() => 0);
    for (const [k, q] of Object.entries(this.save.hunt.roles)) if (k !== id && q.seg !== undefined && ['attack', 'grip', 'cut'].includes(q.r)) load[q.seg]++;
    let best = -1; let bs = Infinity;
    this.save.hunt.seg.forEach((s, i) => { if (!ok(i)) return; const v = load[i] * 7 + Math.hypot(a.x - s[0], a.y - s[1]) * 0.35 + this.rnd() * 3; if (v < bs) { bs = v; best = i; } });
    return best;
  }

  attack(id, q, ag, d) {
    const H = this.save.hunt;
    if (q.wait && H.t < q.wait) return;
    if (q.seg === undefined) { q.seg = this.pickSeg(id, ag.ant); q.fail = 0; }
    const tk = this.chase(id, ag, q.seg, 'attack', d);
    if (!tk || tk.spot === undefined) {               // 這一節旁邊沒有走得到的空位
      q.fail = (q.fail || 0) + d;
      if (q.fail > 1.2) { q.seg = undefined; this.sim.clearTask(id); q.wait = H.t + 0.5 + this.rnd(); }
      return;
    }
    const s = H.seg[q.seg]; const { ant } = ag; const dist = Math.hypot(ant.x - s[0], ant.y - s[1]);
    const facing = Math.abs(wrapAngle(Math.atan2(s[1] - ant.y, s[0] - ant.x) - ant.a));
    if (dist < tk.stand + 0.7 && facing < 0.5) {
      // 大顎碰到了：咬住
      q.r = 'grip'; q.st = Math.max(tk.stand, Math.min(dist, tk.stand + 0.7));
      q.ang = wrapAngle(Math.atan2(ant.y - s[1], ant.x - s[0]) - this.segDir(q.seg));
      H.touched = true; H.maxGrip = Math.max(H.maxGrip, this.withRole('grip').length);
      ag.task = null; ag.mode = 'idle'; ag.hold = true;
      if (!H.firstGrip) { H.firstGrip = H.t; this.out.important = true; }
    } else if (ag.mode === 'idle' && tk.since > 8) { tk.since = 0; q.seg = undefined; this.sim.clearTask(id); }
  }

  // 分解：真的停在旁邊咬一會兒，才帶走一份
  cut(id, q, ag, d) {
    const H = this.save.hunt;
    if (!H.meat.some((m) => m > 0)) { this.free(id); return; }
    if (q.seg === undefined || !H.meat[q.seg]) { q.seg = this.pickSeg(id, ag.ant, (i) => H.meat[i] > 0); q.cut = 0; }
    const tk = this.chase(id, ag, q.seg, 'cut', d);
    if (!tk || tk.spot === undefined) { q.fail = (q.fail || 0) + d; if (q.fail > 1.2) { q.fail = 0; q.seg = undefined; this.sim.clearTask(id); } return; }
    if (!tk.docked) return;
    q.cut += d;
    if (q.cut >= HUNT.cutSeconds) {
      H.meat[q.seg]--;
      H.roles[id] = { r: 'carry' };
      this.sim.clearTask(id);
      this.out.important = true;
    }
  }
}

// 畫面用：現在的情況
export function huntStatus(save) {
  const H = save.hunt; if (!H) return null;
  const n = {}; for (const q of Object.values(H.roles)) n[q.r] = (n[q.r] || 0) + 1;
  const left = H.meat.reduce((p, q) => p + q, 0);
  let text;
  if (H.state === 'removed') text = `已移除，剩 ${n.carry || 0} 隻把手上的食物搬回`;
  else if (H.state === 'dead') text = `搬運中：剩 ${left} 份，已搬回 ${H.delivered} 份`;
  else if (n.grip) text = `${n.grip} 隻咬住・麵包蟲體力 ${Math.ceil(H.hp / P.hp * 100)}%`;
  else if (n.attack || n.recoil) text = `${(n.attack || 0) + (n.recoil || 0)} 隻趕過去`;
  else if (n.recruit) text = '發現獵物，回巢召集中';
  else if (n.inspect) text = '工蟻正在靠近查看';
  else if (H.t < H.wary) text = '工蟻退回巢內，暫時不靠近';
  else text = '還沒有工蟻發現';
  return { text, grips: n.grip || 0, left, state: H.state, hp: H.hp / P.hp, counts: n };
}
