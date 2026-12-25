// 狩獵：一隻活的麵包蟲和一群工蟻，在覓食區裡依現場位置互動。
// ・發現的工蟻先咬住，同時在原地放出費洛蒙；聞到的同伴直接圍過來。人手不夠，才由一隻跑回巢裡叫人。
// ・沒有預錄動畫，也沒有倒數判勝。工蟻要真的走到、咬住，麵包蟲才會掉體力；體力歸零才算制伏。
// ・狀態全部記在 save.hunt（麵包蟲每一節的位置、體力、每隻工蟻正在做什麼、剩幾份肉）。
//   工蟻死亡、咬下一份肉、放進巢裡都是「發生當下改一次」，重開只會接著做，不會重算。
// ・只在遊戲開著、橫放、沒有暫停時推進。播放速度只影響這裡和畫面上的走動，不影響日常成長。
import { HUNT, WORLD, ANT_MOTION, dishOf } from './config.js';
import { flatAt, theYard } from './yard.js';
import { gateOf, zoneAt, larderSlot, sceneOf, partsOf } from './geometry.js';
import { LEAF_BOX, builtRefs, nestAtPoint, roomAt, roomRole } from './leafnest.js';
import { wrapAngle } from './sim.js';
import { seededRandom } from './util.js';
import * as Life from './life.js';

const P = HUNT.mealworm;
const O = WORLD.outworld;
const T = WORLD.tube;
const LINK = WORLD.acrylic.link; const HALL = WORLD.acrylic.rooms[0].r;
const STEP = ANT_MOTION.simStep;
const TAU = Math.PI * 2;
const WAIT = { wait: true };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// 回巢叫人時，蟻后的房間叫不夠就再去這幾間（休息室、儲藏室）
const HUNT_STOPS = [[477, 58], [477, 26]];
// 出入口：試管的棉塞縫隙（左牆下方）與通往壓克力巢的透明管（右牆）
const OLD_GATES = [[O.x0, T.cy + T.r - T.plugGap / 2], [O.x1, (LINK[1] + LINK[3]) / 2]]; const NONE = [];
// 葉巢接在哪幾側，就多哪幾個出入口
let more = [];
export function setPreyGates(save) { more = save ? [...(partsOf(sceneOf(save)).leaf || '')].map((side) => { const g = gateOf(side); return [g.x, g.y]; }) : []; }
// 牠們住的地方：試管、壓克力巢、葉巢。住在石膏巢的離出口太遠，不參與
const isHome = (z) => z === 'nest' || z === 'old' || z === 'leaf';

// 麵包蟲可以待的位置：覓食區內，不碰牆、不碰盤子，不擋出入口，也不會鑽進通道
export function preyFree(feeders, x, y, r = P.r, lax = false) {
  const pad = r + 0.3;
  if (x < O.x0 + pad || x > O.x1 - pad || y < O.y0 + pad || y > O.y1 - pad) return false;
  if (!flatAt(x, y, r + 0.3)) return false;                 // 不上山，也不鑽石頭和枯木
  if (!lax && [...(theYard() ? NONE : OLD_GATES), ...more].some((g) => Math.hypot(x - g[0], y - g[1]) < HUNT.gate + r)) return false;
  return ['sugar', 'water'].every((k) => Math.hypot(x - feeders[k].x, y - feeders[k].y) > dishOf(feeders[k]).r + r + 0.2);
}

// 從 (x, y) 開始找一個放得下整條身體的方向；放不下回傳 null。ok：額外的條件（例如不壓到螞蟻）
export function layPrey(feeders, x, y, ok = () => true) {
  for (let k = 0; k < 24; k++) {
    const t = (k * 5 % 24) / 24 * TAU;
    const seg = [];
    for (let i = 0; i < P.segs; i++) seg.push([x + Math.cos(t) * P.gap * i, y + Math.sin(t) * P.gap * i]);
    if (seg.every((p) => preyFree(feeders, p[0], p[1])) && ok(seg)) return { seg, heading: wrapAngle(t + Math.PI) };
  }
  return null;
}

// 最多幾隻一起參與
// 手上有工作的：縫巢（拿葉子、拉葉子、吐絲、帶幼蟲、搬卵）、分房照顧、探路、咬著東西去丟、照顧蟻后和卵
const WORKING = /^(leaf:(get|pull|drag|hold|larva|sew|back|pick|put|escort)|tend:|annex:|waste:put|chore:(queen|brood))/;
export const huntQuota = (n) => clamp(Math.floor(Math.min(n, HUNT.shareTo) * HUNT.share + Math.max(0, n - HUNT.shareTo) / HUNT.moreEvery), 2, HUNT.maxHunters);

export class HuntDirector {
  constructor(save, sim, geom) {
    this.save = save; this.sim = sim; this.geom = geom; setPreyGates(save);
    // 舊存檔的獵物可能正好停在出入口旁：那一場照舊規則走完
    const lax = save.hunt.seg.some((q) => !preyFree(save.feeders, q[0], q[1]));
    this.ok = (x, y) => preyFree(save.feeders, x, y, P.r, lax);
    this.puffs = [];             // 現場的費洛蒙：{ x, y, t }，畫面也讀這一份。只維持幾秒，不存檔
    this.trail = [];             // 回巢叫人時沿路留下的氣味
    this.nextPuff = 0;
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
    if (ag) {
      ag.hold = false;
      if (ag.task && /^hunt:/.test(ag.task.key)) this.sim.clearTask(id);
      if (ag.mode === 'idle' && !ag.task) ag.idleLeft = 0.1 + this.rnd() * 0.5;      // 沒事了就馬上走，不在外面先休息
    }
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
    this.scent();
    for (const [id, q] of this.withRole('recoil')) this.recoil(id, q, h);
    this.dec += h;
    if (this.dec >= 0.2) { const d = this.dec; this.dec = 0; this.decide(d); }
    this.out.changed = true;
  }

  // ---------- 費洛蒙 ----------
  // 有工蟻咬住時，每隔一會兒從牠所在的位置放出一團，慢慢擴散、變淡
  scent() {
    const H = this.save.hunt; const S = HUNT.scent;
    this.puffs = this.puffs.filter((p) => H.t - p.t < S.life);
    this.trail = this.trail.filter((p) => H.t - p.t < 26);
    if (!this.alive || H.t < this.nextPuff) return;
    // 咬著的，或剛被甩開、還在旁邊的，都會繼續放
    const grips = this.withRole('grip', 'recoil', 'attack').filter(([id, q]) => q.r === 'grip' || (H.firstGrip && this.preyDist(this.sim.agents.get(id).ant) < 9)); if (!grips.length) return;
    const { ant } = this.sim.agents.get(grips[Math.floor(this.rnd() * grips.length)][0]);
    this.puffs.push({ x: ant.x, y: ant.y, t: H.t });
    this.nextPuff = H.t + S.every;
  }
  puffRadius(p) { const S = HUNT.scent; return Math.min(S.max, S.r0 + S.spread * (this.save.hunt.t - p.t)); }
  // 巢裡這個位置聞不聞得到（0～1）
  drift(a) {
    const H = this.save.hunt; const S = HUNT.scent; const front = (H.t - H.firstGrip - 2) * S.drift;
    const p = partsOf(sceneOf(this.save)); const q = p.leaf && zoneAt(this.geom, a.x, a.y) === 'leaf' && nestAtPoint(this.save.leaf, a.x, a.y); const g = q && LEAF_BOX[q.nest.side].gate;
    const r = g ? Math.hypot(a.x - g[0], a.y - g[1]) : p.tube && !p.acrylic ? T.plugStart - a.x : Math.hypot(a.x - HALL[0], a.y - (HALL[1] + HALL[3]) / 2);
    return r < Math.min(front, S.reach) ? 1 - r / (S.reach * 1.15) : 0;
  }
  smells(a) { return this.puffs.some((p) => Math.hypot(a.x - p.x, a.y - p.y) < this.puffRadius(p)); }

  // ---------- 麵包蟲 ----------
  movePrey(h) {
    const H = this.save.hunt; const seg = H.seg;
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
        for (const [id] of this.withRole('grip', 'attack', 'recoil', 'inspect', 'guard')) {
          const a = this.sim.agents.get(id).ant; const dx = seg[0][0] - a.x; const dy = seg[0][1] - a.y; const d = Math.hypot(dx, dy) || 1;
          if (d < 25) { ax += dx / d / d; ay += dy / d / d; }
        }
        if (ax || ay) want = Math.atan2(ay, ax) + this.wander * 0.5;
      }
      // 前方不通時往旁邊找最接近的出路
      const open = (t) => this.ok(seg[0][0] + Math.cos(t) * 2.2, seg[0][1] + Math.sin(t) * 2.2) && this.ok(seg[0][0] + Math.cos(t) * 5, seg[0][1] + Math.sin(t) * 5);
      // 爬得慢就轉得慢：身體不會原地捲成一團
      const turn = clamp(v / P.radius, 0.6, P.turn);
      let go = null;
      for (const off of [0, 0.35, -0.35, 0.7, -0.7, 1.1, -1.1, 1.6, -1.6, 2.2, -2.2, 3.1]) if (open(want + off)) { go = want + off; break; }
      if (go !== null) H.heading = wrapAngle(H.heading + clamp(wrapAngle(go - H.heading), -turn * h, turn * h)); else v = 0;
      const nx = seg[0][0] + Math.cos(H.heading) * v * h; const ny = seg[0][1] + Math.sin(H.heading) * v * h;
      if (this.ok(nx, ny)) seg[0] = [nx, ny];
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
          if (this.ok(x, y)) seg[i] = [x, y];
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
    const { seg, heading } = this.save.hunt;
    let dir = heading + Math.PI;
    for (let i = 1; i < seg.length; i++) {
      const p = seg[i - 1];
      let t = Math.atan2(seg[i][1] - p[1], seg[i][0] - p[0]);
      t = dir + clamp(wrapAngle(t - dir), -P.bend, P.bend);
      let q = [p[0] + Math.cos(t) * P.gap, p[1] + Math.sin(t) * P.gap];
      if (!this.ok(q[0], q[1])) {
        for (const off of [0.3, -0.3, 0.6, -0.6, 1, -1, 1.5, -1.5, 2.1, -2.1]) {
          const r = [p[0] + Math.cos(t + off) * P.gap, p[1] + Math.sin(t + off) * P.gap];
          if (this.ok(r[0], r[1])) { q = r; t += off; break; }
        }
      }
      if (this.ok(q[0], q[1])) seg[i] = q;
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
    // 有幾份肉就留幾隻，近的優先；其餘的（包括還在路上的）直接回巢
    const need = H.meat.reduce((p, q) => p + q, 0);
    const near = Object.entries(H.roles).filter(([, q]) => q.r !== 'carry').map(([id]) => [id, this.preyDist(this.sim.agents.get(id).ant)]).sort((p, q) => p[1] - q[1]);
    near.forEach(([id], i) => { this.free(id); if (i < need) H.roles[id] = { r: 'cut', cut: 0 }; });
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
    q.seg = undefined;
    this.regroup(id, q);
  }

  // 被甩開之後：同伴夠就再上；人手不夠就回巢叫人；有人正趕過來就在旁邊等。
  // 叫來的都到了還是太少時，再試幾次；一直被甩開就撤退
  regroup(id, q) {
    const H = this.save.hunt; const near = this.alliesNear(id); const need = Math.min(HUNT.minAllies, this.quota - 1);
    const coming = this.withRole('recruit', 'attack', 'inspect').filter(([k]) => k !== id).length;
    const again = () => { q.r = 'attack'; q.seg = undefined; q.wait = H.t + 0.4 + this.rnd() * 0.8; };
    if (near >= HUNT.minAllies || H.t - H.firstGrip < HUNT.callAfter) again();      // 剛開始：先留在原地再咬，等聞到的同伴過來
    else if (this.canCall() && H.t - H.lastCall > 5) this.sendHome(id, q);
    else if ((q.thrown || 0) >= (this.quota > HUNT.minAllies ? HUNT.giveUp : 1)) this.fallBack(id, q);
    else if (coming) { q.r = 'guard'; q.until = H.t + 1.5 + this.rnd() * 2; } else if (near >= need) again();
    else this.fallBack(id, q);
  }
  // 撤退：剩下的同伴也不夠時，大家一起退
  fallBack(id, q) {
    q.r = 'retreat';
    const rest = this.withRole('attack', 'guard', 'recoil', 'inspect', 'grip', 'recruit').filter(([k]) => k !== id);
    if (rest.length < HUNT.minAllies) for (const [k, o] of rest) { const ag = this.sim.agents.get(k); ag.hold = false; ag.idleLeft = 0.2; this.sim.clearTask(k); o.r = 'retreat'; }
  }
  alliesNear(id) { return this.withRole('grip', 'attack', 'guard').filter(([k]) => k !== id && this.preyDist(this.sim.agents.get(k).ant) < 22).length; }
  canCall() { return !this.withRole('recruit').length && this.save.hunt.tries < (this.quota > HUNT.minAllies ? HUNT.maxTries : 1) && this.full < this.quota; }
  sendHome(id, q) {
    const H = this.save.hunt; const ag = this.sim.agents.get(id);
    H.tries++; H.lastCall = H.t;
    ag.hold = false; ag.idleLeft = 0.2; this.sim.clearTask(id);
    const thrown = q.thrown || 0;
    for (const k of Object.keys(q)) delete q[k];
    q.r = 'recruit'; q.got = 0; q.leg = 0; q.thrown = thrown;
    this.out.important = true; this.out.texts.push(this.withRole('grip').length ? '人手還不夠，一隻工蟻回巢叫人，其他隻繼續咬住' : '工蟻被甩開，回巢叫更多同伴');
  }

  preyDist(a) { let d = Infinity; for (const s of this.save.hunt.seg) d = Math.min(d, Math.hypot(a.x - s[0], a.y - s[1])); return d; }

  // 每 0.2 秒：依每隻工蟻所在的位置決定下一步
  decide(d) {
    const { save, sim, geom } = this; const H = save.hunt;
    const trips = new Map(save.life.trips.map((t) => [t.antId, t]));
    const off = new Set(Life.nestBusy(save));      // 正在探路或搬幼蟲、蛹的不參與
    let workers = save.colony.ants.filter((a) => a.caste === 'worker' && !a.adaptTick && !off.has(a.id));
    // 正在縫葉子、搬卵和幼蟲、照顧蟻后的繼續做牠們的事，只叫休息和閒著的。閒著的太少時才全部一起來
    const idle = workers.filter((a) => H.roles[a.id] || !WORKING.test(((sim.agents.get(a.id) || {}).task || {}).key || '')); if (idle.length >= HUNT.spare) workers = idle;
    const zone = (a) => zoneAt(geom, a.x, a.y);
    const avail = workers.length;
    const quota = this.quota = huntQuota(avail);
    this.budget = HUNT.plans;      // 這一次最多替幾隻重新找路；其餘的等下一次（0.2 秒後），才不會一起找路時頓一下
    const hunters = () => this.withRole('attack', 'grip', 'recoil', 'inspect', 'recruit', 'guard', 'cut', 'carry').length;
    this.full = hunters();
    if (H.lastCall === undefined) H.lastCall = -99;   // 舊版放的獵物沒有這一項
    // 叫一隻過來：還沒取食的改去打獵；已經拿到食物的先回家
    const call = (a, wait) => {
      const tr = trips.get(a.id);
      if (tr) { if (tr.taken !== null) return false; save.life.trips = save.life.trips.filter((x) => x !== tr); trips.delete(a.id); }
      H.roles[a.id] = { r: 'attack', wait: H.t + wait }; this.full++;
      return true;
    };

    if (this.alive) {
      // 巡邏：還沒有工蟻知道獵物在哪裡時，巢裡會有幾隻出來走走
      const known = this.withRole('attack', 'grip', 'recoil', 'inspect', 'recruit', 'guard').length;
      const wary = H.t < H.wary;
      const want = known || wary ? 0 : avail >= 80 ? 4 : avail >= 30 ? 3 : avail >= 12 ? 2 : 1;
      if (this.withRole('patrol').length < want && this.rnd() < d * 0.5) {
        const pool = workers.filter((a) => !H.roles[a.id] && !trips.has(a.id) && isHome(zone(a)));
        const a = pool[Math.floor(this.rnd() * pool.length)];
        if (a) H.roles[a.id] = { r: 'patrol', legs: 6 };
      }
      // 發現：在覓食區內、頭部離獵物夠近才算看到
      if (!wary) for (const a of workers) {
        const q = H.roles[a.id];
        if (q && q.r !== 'patrol') continue;
        const at = zone(a);
        if (at !== 'outworld' && at !== 'passage') {
          // 氣味會從巢口慢慢飄進巢裡：越靠近巢口的越早聞到
          if (this.full < quota && !q && this.puffs.length && isHome(at) && !trips.has(a.id) && this.rnd() < d * HUNT.scent.room * this.drift(a)) call(a, this.rnd() * 0.8);
          continue;
        }
        const sees = at === 'outworld' && this.preyDist({ x: a.x + Math.cos(a.a) * a.size * 0.4, y: a.y + Math.sin(a.a) * a.size * 0.4 }) <= HUNT.detect;
        // 聞到費洛蒙的，不必親眼看到也會過來
        if (!sees && !(this.puffs.length && this.rnd() < d * 1.6 && this.smells(a))) continue;
        if (this.full >= quota && !q) continue;
        if (!call(a, sees ? 0 : 0.1 + this.rnd() * 0.5)) continue;
        if (!H.found) H.roles[a.id] = { r: 'inspect' };
      }
      // 現場人手不夠：先挑還沒咬住的回巢叫人；都咬著時，三隻以上才放開一隻
      if (H.found && H.firstGrip && H.t - H.firstGrip > HUNT.callAfter && H.t - H.lastCall > HUNT.callAgain && this.canCall()) {
        const free = this.withRole('guard', 'attack').filter(([k]) => zone(sim.agents.get(k).ant) === 'outworld' && this.preyDist(sim.agents.get(k).ant) < 30);
        const grips = this.withRole('grip');
        const pick = free[0] || (grips.length >= 3 ? grips[Math.floor(this.rnd() * grips.length)] : null);
        if (pick) this.sendHome(pick[0], pick[1]);
      }
      // 被叫到的工蟻出門時，會再帶上碰到的同伴
      if (this.full < quota) for (const [id] of this.withRole('attack')) {
        const a = sim.agents.get(id).ant; if (!isHome(zone(a))) continue;
        for (const b of workers) {
          if (this.full >= quota) break;
          if (H.roles[b.id] || trips.has(b.id) || Math.hypot(b.x - a.x, b.y - a.y) > HUNT.relay || this.rnd() > d * 0.6 || !isHome(zone(b))) continue;
          call(b, 0.3 + this.rnd());
        }
      }
    }

    // 小群體一直追不上、咬不到：一起撤退
    if (this.alive && H.firstGrip && this.contact > HUNT.patience) {
      const on = this.withRole('attack', 'guard', 'recoil', 'inspect');
      if (on.length && on.length <= HUNT.minAllies && !this.withRole('grip', 'recruit').length) this.fallBack(on[0][0], on[0][1]);
    }

    // 每次從不同的一隻開始輪，找路的名額才不會總是給同幾隻
    const list = Object.entries(H.roles); const from = list.length ? (this.turn = ((this.turn || 0) + 5) % list.length) : 0;
    for (const [id, q] of [...list.slice(from), ...list.slice(0, from)]) {
      const ag = sim.agents.get(id); if (!ag) { delete H.roles[id]; continue; }
      const a = ag.ant;
      if (q.r === 'patrol') this.patrol(id, q, ag);
      else if (q.r === 'inspect') {
        const s = this.nearestSeg(a);
        this.chase(id, ag, s, 'inspect', d);
        if (this.preyDist(a) < a.size * 0.46 + P.r + 1.2) {
          if (!H.found) { H.found = this.now; this.out.important = true; }
          sim.clearTask(id); q.r = 'attack'; q.seg = s; q.fail = 0;      // 先攻擊，不先回巢
        }
      } else if (q.r === 'recruit') {
        // 回巢：途中碰得到的同伴才會被叫來。沿路留下氣味
        const last = this.trail[this.trail.length - 1];
        if (!last || last.id !== id || Math.hypot(last.x - a.x, last.y - a.y) > 2.6) this.trail.push({ id, x: a.x, y: a.y, t: H.t });
        const B = geom.broodPile; const goal = [(B.x0 + B.x1) / 2 + 8, (B.y0 + B.y1) / 2 - 3];
        const stops = [goal, ...this.stops()]; const to = stops[Math.min(q.leg || 0, stops.length - 1)];
        sim.setTask(id, ...to, `hunt:recruit:${q.leg || 0}`);
        if (isHome(zone(a))) for (const b of workers) {
          if (this.full >= quota) break;
          if (b.id === id || H.roles[b.id] || trips.has(b.id) || Math.hypot(b.x - a.x, b.y - a.y) > HUNT.callRange || this.rnd() > d * 2 || !isHome(zone(b))) continue;
          if (call(b, 0.3 + this.rnd() * 1.5)) q.got++;
        }
        // 叫夠了就帶頭回去；還不夠就再到別間房找
        if (Math.hypot(a.x - to[0], a.y - to[1]) < 5) { q.leg = (q.leg || 0) + 1; if (q.leg >= stops.length) q.done = true; }
        if (this.full >= quota || q.done) { sim.clearTask(id); H.roles[id] = { r: 'attack', wait: H.t + 0.2, thrown: q.thrown || 0 }; }
      } else if (q.r === 'attack') this.attack(id, q, ag, d);
      else if (q.r === 'retreat') {
        sim.setTask(id, ...geom.home, 'hunt:retreat');
        if (isHome(zone(a))) {
          this.free(id);
          if (!this.withRole('attack', 'grip', 'recruit', 'recoil', 'guard', 'retreat').length && H.t >= H.wary) {
            H.wary = H.t + HUNT.wary; H.tries = 0; H.lastCall = -99;
            Life.note(save, 'hunt', '工蟻太少，圍不住麵包蟲，先退回巢內', this.now); this.out.important = true; this.out.texts.push('工蟻圍不住麵包蟲，先退回巢內');
          }
        }
      } else if (q.r === 'guard') this.guard(id, q, ag);
      else if (q.r === 'cut') this.cut(id, q, ag, d);
      else if (q.r === 'carry') this.deliver(id, q, ag, d);
    }

    // 屍體旁人手不夠時，附近沒事的工蟻會加入
    if (H.state === 'dead' && H.meat.some((m) => m > 0) && this.withRole('cut', 'carry').length < Math.min(quota, 6) && this.rnd() < d * 0.6) {
      const pool = workers.filter((a) => !H.roles[a.id] && !trips.has(a.id) && zone(a) !== 'annex');
      const a = pool[Math.floor(this.rnd() * pool.length)];
      if (a) H.roles[a.id] = { r: 'cut', cut: 0 };
    }
    if (H.state !== 'alive' && !H.meat.some((m) => m > 0) && !this.withRole('carry').length) {
      this.release();
      Life.finishHunt(save, this.now);
      this.out.done = true; this.out.important = true;
    }
  }

  // 在旁邊圍著等：沒有空位可咬，或同伴還沒到齊
  guard(id, q, ag) {
    const { sim } = this; const H = this.save.hunt; const { ant } = ag;
    const tk = ag.task; const d = this.preyDist(ant);
    if (H.t >= q.until) {
      if (this.alliesNear(id) >= HUNT.minAllies) { sim.clearTask(id); H.roles[id] = { r: 'attack', thrown: q.thrown || 0 }; return; }
      this.regroup(id, q);
      if (q.r !== 'guard') { if (q.r !== 'recruit') sim.clearTask(id); return; }
    }
    if (tk && tk.key.startsWith('hunt:ring') && d > 5 && d < HUNT.ring[1] + 5) return;
    const m = H.seg[4]; const [r0, r1] = HUNT.ring;
    for (let k = 0; k < 8; k++) {
      const t = Math.atan2(ant.y - m[1], ant.x - m[0]) + (this.rnd() - 0.5) * (1 + k * 0.6); const r = r0 + this.rnd() * (r1 - r0);
      const x = m[0] + Math.cos(t) * r; const y = m[1] + Math.sin(t) * r;
      if (!this.inside(x, y, 3) || sim.field.clearance(x, y) < ag.need + 1) continue;
      if (this.withRole('guard', 'grip').some(([o]) => { if (o === id) return false; const g = sim.agents.get(o); const p = g.task && g.task.key.startsWith('hunt:ring') ? g.task : g.ant; return Math.hypot(p.x - x, p.y - y) < 4.5; })) continue;
      sim.setTask(id, x, y, `hunt:ring:${Math.round(x)},${Math.round(y)}`);
      return;
    }
  }

  // 蟻后的房間叫不夠人時，再去哪幾間找：葉巢是離入口近的兩間
  stops() {
    const p = partsOf(sceneOf(this.save)); const leaf = this.save.leaf;
    if (leaf && leaf.queen !== null) return builtRefs(leaf, 'open').filter((R) => roomRole(leaf, R) !== 'queen').slice(0, 2).map((R) => [...roomAt(leaf, R).c]);
    return p.acrylic ? HUNT_STOPS : [];
  }

  // 整個身體都在覓食區裡：不站進試管口、棉塞縫隙或透明管
  inside(x, y, pad = 0) { return x > O.x0 + pad && x < O.x1 - pad && y > O.y0 + pad && y < O.y1 - pad; }

  // 放獵物：每隻各自認一個位置，嘴巴對準那個位置才放下，不會全部擠在同一點
  deliver(id, q, ag, d) {
    const { save, sim, geom } = this; const H = save.hunt; const a = ag.ant;
    const base = Math.floor(save.colony.store.protein + 1e-6);
    const others = this.withRole('carry').filter(([k, o]) => k !== id && o.slot !== undefined).map(([, o]) => o.slot);
    const place = larderSlot(save, q.slot === undefined ? base : q.slot);
    const at = zoneAt(geom, a.x, a.y); const here = isHome(at) || at === 'annex'; const far = Math.hypot(a.x - place.at[0], a.y - place.at[1]);
    if (q.slot === undefined) {
      if (!(here && far < 20)) { if ((!ag.task || ag.task.key !== `hunt:carry:${place.id}`) && this.budget-- <= 0) return; sim.setTask(id, ...place.at, `hunt:carry:${place.id}`); return; }
      let k = base + others.length; while (others.includes(k)) k++;      // 已放好的份數，加上正要放的
      q.slot = k; q.near = 0; this.sim.clearTask(id); ag.idleLeft = 0;
    }
    const slot = larderSlot(save, q.slot); const stand = ag.plan.shape.mandible * ag.plan.L + 0.9;
    const key = `hunt:carry:${slot.id}:${q.slot}`;
    if (!ag.task || ag.task.key !== key) {
      if (this.budget-- <= 0) return;
      const rest = this.withRole('carry').filter(([k, o]) => k !== id && o.slot !== undefined);
      sim.setDishTask(id, { x: slot.x, y: slot.y }, key, [a.x, a.y], { stand, narrow: true, free: (x, y) => rest.every(([k]) => { const o = sim.agents.get(k).ant; return Math.hypot(o.x - x, o.y - y) > 3.2; }) });
    }
    q.near += d;
    const tk = ag.task; const mouth = Math.hypot(a.x + Math.cos(a.a) * stand - slot.x, a.y + Math.sin(a.a) * stand - slot.y);
    // 太擠靠不過去時，在旁邊放下就好，不會一直卡著
    if ((tk && tk.docked) || mouth < 0.8 || (q.near > 7 && here && Math.hypot(a.x - slot.x, a.y - slot.y) < a.size + 4)) {
      Life.storeMeat(save); H.delivered++;                 // 放好才算一份，角色同時改變，重開不會再算
      sim.clearTask(id); this.out.important = true;
      if (H.state === 'dead' && H.meat.some((m) => m > 0)) H.roles[id] = { r: 'cut', cut: 0 }; else delete H.roles[id];
    } else if (q.near > 14) { q.near = 0; q.slot = undefined; sim.clearTask(id); }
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

  // 還離得遠：先一路走到獵物旁邊，到了才挑位置。獵物換地方時邊走邊改道，不停下來
  approach(id, ag) {
    const { sim } = this; const { ant } = ag; const m = this.save.hunt.seg[4]; const tk = ag.task; const on = tk && tk.key.startsWith('hunt:near');
    if (this.preyDist(ant) < (on ? HUNT.close - 2 : HUNT.close) && zoneAt(this.geom, ant.x, ant.y) === 'outworld') return false;
    if (on && Math.hypot(tk.mx - m[0], tk.my - m[1]) < 6 && (ag.mode === 'walk' || ag.idleLeft < 0.2)) return true;
    if (this.budget-- <= 0) return true;
    const base = Math.atan2(ant.y - m[1], ant.x - m[0]); const [r0, r1] = HUNT.ring;
    for (let k = 0; k < 14; k++) {
      const t = base + (this.rnd() - 0.5) * (0.8 + k * 0.45); const r = r0 + this.rnd() * (r1 - r0) + (k > 8 ? 3 : 0);
      const x = m[0] + Math.cos(t) * r; const y = m[1] + Math.sin(t) * r;
      if (!this.inside(x, y, 3) || sim.field.clearance(x, y) < ag.need + 0.5) continue;
      sim.setTask(id, x, y, `hunt:near:${this.trip = (this.trip || 0) + 1}`);
      if (ag.task) { ag.task.mx = m[0]; ag.task.my = m[1]; }
      return true;
    }
    return true;
  }

  // 走向某一節旁邊的空位：不能穿牆，也不占用別隻的位置。獵物移動時跟著修正
  chase(id, ag, i, tag, d) {
    const { sim } = this; const s = this.save.hunt.seg[i];
    const stand = P.r + ag.plan.shape.mandible * ag.plan.L - 0.35;
    const key = `hunt:${tag}:${i}`;
    if (!ag.task || ag.task.key !== key) {
      if (this.budget-- <= 0) return WAIT;
      sim.setDishTask(id, { x: s[0], y: s[1] }, key, [ag.ant.x, ag.ant.y], { stand, free: (x, y) => { const c = ag.task.dish; const u = 0.44 * ag.plan.L / stand; return this.inside(x + (x - c.x) * u, y + (y - c.y) * u) && this.spotFree(id, x, y); }, narrow: true });
      if (ag.task) { ag.task.px = s[0]; ag.task.py = s[1]; ag.task.since = 0; }
      return ag.task;
    }
    const tk = ag.task;
    tk.dish.x = s[0]; tk.dish.y = s[1]; tk.x = s[0]; tk.y = s[1]; tk.since += d;
    tk.from = [ag.ant.x, ag.ant.y];
    if (tk.docked && Math.hypot(ag.ant.x - s[0], ag.ant.y - s[1]) > stand + 1) tk.docked = false;
    // 獵物移開了：走著的邊走邊改道；已經走到舊位置的也馬上再追，不先休息
    const lost = ag.mode === 'idle' && tk.spot !== undefined && Math.hypot(ag.ant.x - s[0], ag.ant.y - s[1]) > stand + 6.5;
    if ((lost || (ag.mode === 'walk' && tk.since > 0.4 && Math.hypot(tk.px - s[0], tk.py - s[1]) > 2.5)) && this.budget-- > 0) { tk.px = s[0]; tk.py = s[1]; tk.since = 0; sim.goToDish(ag); }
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
    if (this.approach(id, ag)) return;
    if (q.seg === undefined) { q.seg = this.pickSeg(id, ag.ant); q.fail = 0; }
    const tk = this.chase(id, ag, q.seg, 'attack', d); if (tk === WAIT) return;
    if (!tk || tk.spot === undefined) {               // 這一節旁邊沒有走得到的空位
      q.fail = (q.fail || 0) + d;
      if (q.fail > 1.2) { this.sim.clearTask(id); H.roles[id] = { r: 'guard', until: H.t + 1.5 + this.rnd() * 2, thrown: q.thrown || 0 }; }   // 先圍在旁邊等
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
      if (!H.firstGrip) { H.firstGrip = H.t; this.out.important = true; Life.note(this.save, 'hunt', '一隻工蟻發現麵包蟲，咬住牠並放出費洛蒙呼叫同伴', this.now); this.out.texts.push('工蟻咬住麵包蟲，放出費洛蒙呼叫同伴'); }
    } else if (ag.mode === 'idle' && tk.since > 8) { tk.since = 0; q.seg = undefined; this.sim.clearTask(id); }
  }

  // 分解：真的停在旁邊咬一會兒，才帶走一份
  cut(id, q, ag, d) {
    const H = this.save.hunt;
    if (!H.meat.some((m) => m > 0)) { this.free(id); return; }
    if (this.approach(id, ag)) return;
    if (q.seg === undefined || !H.meat[q.seg]) { q.seg = this.pickSeg(id, ag.ant, (i) => H.meat[i] > 0); q.cut = 0; }
    const tk = this.chase(id, ag, q.seg, 'cut', d); if (tk === WAIT) return;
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
  const crowd = (n.grip || 0) + (n.attack || 0) + (n.recoil || 0) + (n.guard || 0) + (n.inspect || 0);
  let text;
  if (H.state === 'removed') text = `已移除，剩 ${n.carry || 0} 隻把手上的食物搬回`;
  else if (H.state === 'dead') text = left ? `搬運中：還有 ${left} 份，已搬回 ${H.delivered} 份` : `最後 ${n.carry || 0} 份正在搬回巢裡`;
  else if (n.grip) text = `${crowd} 隻圍攻，${n.grip} 隻咬住\n體力 ${Math.ceil(H.hp / P.hp * 100)}%`;
  else if (n.attack || n.recoil || n.guard) text = `${crowd} 隻圍過去`;
  else if (n.recruit) text = '回巢召集同伴中';
  else if (n.inspect) text = '工蟻正在靠近查看';
  else if (H.t < H.wary) text = '工蟻退回巢內，暫時不靠近';
  else text = '還沒有工蟻發現';
  return { text, grips: n.grip || 0, left, state: H.state, hp: H.hp / P.hp, counts: n };
}
