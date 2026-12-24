// 拉葉子：工蟻真的走到葉子旁邊，咬住葉緣，把它拖到牆邊放好，再回頭找下一片。
// ・縫第一間時整個盒子的地面都能走：幾隻工蟻合力，把散落的葉子一片一片拖過來。
// ・之後的房間從裡面縫：工蟻站在牆邊咬住葉子的一端，把它從外面拉進來。
// 沒有葉子可以拉的時候就不派工蟻來站著。只影響畫面，不存檔；縫多快由 life.js 依實際時間結算。
import { LEAF } from './config.js';
import { LEAF_BOX, reach } from './leafnest.js';
import { detailOf, leafEdge } from './leafdraw.js';

const TAU = Math.PI * 2; const { cos, sin, abs, min, max, floor, hypot } = Math;
const wrap = (a) => (((a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
const GRIP = { 1: [0], 2: [-3.4, 3.4], 3: [-5.2, 0, 5.2] };       // 幾隻一起拖時，各自咬在葉緣的哪裡（mm）
const SPEED = { 1: 5, 2: 6.2, 3: 7.2 };                             // 拖著葉子走多快（mm/秒）：越多隻越快
const TURN = 1;                                                  // 葉子轉向的速度（弧度/秒）
const PULL = 7;                                                     // 從裡面把一片拉到定位要幾秒

export class LeafHaul {
  constructor(dir) { this.dir = dir; this.room = -1; this.reset(); }

  reset() {
    if (this.jobs) for (const q of this.jobs.values()) this.free(q);
    this.jobs = new Map();       // 第幾片葉子 → { j, inside, s: go｜drag｜pull｜hold, pos, team, ... }
    this.placed = new Set();     // 已經拖到牆邊、還沒縫到的
    this.lay = new Map();        // 拖到一半放下的 → 停在哪裡
    this.last = 1; this.count = this.count || [0, 0, 0];      // 縫到時：已經拖到定位的、來不及從外面拖的、來不及從裡面拉的（測試用）
  }

  // 正在拉葉子的工蟻 → 第幾片（畫面與測試用）
  get size() { let n = 0; for (const q of this.jobs.values()) n += q.team.length; return n; }
  has(id) { for (const q of this.jobs.values()) if (q.team.includes(id)) return true; return false; }
  ids() { const out = []; for (const q of this.jobs.values()) out.push(...q.team); return out; }

  // 放開葉子，恢復自由。keep：這隻已經有別的事要做，不要清掉牠的任務
  let(id) {
    const { sim } = this.dir; const ag = sim.agents.get(id); if (!ag) return;
    const hunt = this.dir.save.hunt && this.dir.save.hunt.roles[id];
    if (ag.hold && !(hunt && (hunt.r === 'grip' || hunt.r === 'recoil'))) { ag.hold = false; ag.mode = 'idle'; ag.idleLeft = 0.2; ag.moving = false; }
    ag.reversing = false; this.dir.drop(id);
  }
  leave(id) { for (const q of this.jobs.values()) { const k = q.team.indexOf(id); if (k >= 0) { q.team.splice(k, 1); q.grip.splice(k, 1); this.let(id); } } }
  free(q) { for (const id of [...q.team]) this.let(id); q.team = []; q.grip = []; }
  end(q) { this.free(q); this.jobs.delete(q.j); }

  // 每 0.25 秒：派工、換班。on 為 false 時全部放手（狩獵、停工）
  tick(info, on, ok, pick, workers, sewAt) {
    const { save, sim } = this.dir; const leaf = save.leaf;
    if (!info || info.i !== this.room) { this.reset(); this.room = info ? info.i : -1; if (!info) return; this.last = info.share; }
    for (const q of this.jobs.values()) for (const id of [...q.team]) if (!on || !ok.has(id) || this.dir.busy(id) || this.dir.weave.has(id)) this.leave(id);
    const D = detailOf(leaf); const wall = D.rooms[info.i].wall; const open = leaf.floor && info.i === 0;
    for (const q of [...this.jobs.values()]) {
      const p = wall[q.j];
      if (info.share >= p.at || !q.team.length || (q.inside ? false : !open)) {
        if (q.s === 'drag' && info.share < p.at && open) this.lay.set(q.j, { ...q.pos });     // 半路放下，之後由別隻接著拖
        this.end(q); continue;
      }
      q.t += 0.25;
      if (q.s === 'go') this.gather(q, p); else if (q.s === 'hold' && q.t > (q.inside ? 110 : 24)) this.end(q);
    }
    for (const p of wall) if (!p.covered && p.at <= info.share && p.at > this.last) { const j = wall.indexOf(p); this.count[this.placed.has(j) ? 0 : open && D.plan[j] ? 1 : 2]++; }
    this.last = info.share;
    for (const j of [...this.placed, ...this.lay.keys()]) if (info.share >= wall[j].at) { this.placed.delete(j); this.lay.delete(j); }
    if (!on || this.dir.beat % 2) return;
    // 最多拖到多前面：讓整間縫完以前都有葉子可以拉
    const most = open ? min(LEAF.haul[1], 2 + floor(workers / LEAF.haul[0])) : min(3, 2 + floor(workers / 60)); const hold = open ? 2 : min(LEAF.tug[1], 1 + floor(workers / LEAF.tug[0]));
    const list = [...this.jobs.values()]; const count = (inside) => list.filter((q) => q.inside === inside && q.s !== 'hold').length; let best = null; const rate = (1 - info.share) / max(1, info.left);
    const held = list.filter((q) => q.s === 'hold').sort((p, q) => wall[q.j].at - wall[p.j].at); if (held.length > hold) this.end(held[0]);      // 咬著等的太多，離接縫最遠的先放開
    wall.forEach((p, j) => {
      if (p.covered || p.at <= info.share + 0.012 || p.at > info.share + (open ? 0.9 : 0.4) || this.placed.has(j) || this.jobs.has(j)) return;
      const src = open && D.plan[j] ? this.lay.get(j) || D.plan[j] : null; const inside = !src;
      const eta = inside ? 12 : 22 + hypot(src.x - p.x, src.y - p.y) / 6.5; if (p.at < info.share + eta * rate) return;      // 趕不上的不派，免得拖到一半就縫過去了
      if (count(inside) >= (inside && open ? min(2, most) : most)) return;
      // 和別片、和正在吐絲的保持距離，才不會擠成一團
      if (list.some((q) => q.inside === inside && hypot(wall[q.j].x - p.x, wall[q.j].y - p.y) < (inside ? 5.6 : q.s === 'hold' ? 6 : 10.5))) return;
      if (inside && sewAt.some((q) => hypot(q[0] - p.x, q[1] - p.y) < 7)) return;
      if (!best || p.at < best.at) best = { at: p.at, j, inside, src };
    });
    if (!best) return;
    const n = best.inside ? 1 : workers >= 60 ? 3 : workers >= 26 ? 2 : 1; const p = wall[best.j];
    const q = { j: best.j, inside: best.inside, s: 'go', t: 0, team: [], grip: [], k: 0, pos: best.src ? { x: best.src.x, y: best.src.y, a: best.src.a } : null };
    const at = best.inside ? this.wallAt(leaf, info.i, p) : [q.pos.x, q.pos.y];
    this.jobs.set(best.j, q);
    for (const u of GRIP[n]) { const a = pick(at); if (!a) break; q.team.push(a.id); q.grip.push(u); }
    if (!q.team.length) { this.jobs.delete(best.j); return; }
    if (q.team.length < n) q.grip = [...GRIP[q.team.length]];
    if (!best.inside) { q.side = (D.plan[best.j] || {}).side; q.h = q.pos.a - q.side * Math.PI / 2; this.lay.delete(best.j); }
    this.gather(q, p);
  }

  // 牆內側、對著這片葉子的位置與往外的方向
  wallAt(leaf, i, p) { const r = leaf.rooms[i]; const t = Math.atan2(p.y - r.c[1], p.x - r.c[0]); const R = reach(r, t) - 0.7; return [r.c[0] + cos(t) * R, r.c[1] + sin(t) * R, t]; }

  // 咬住葉緣 u 處時，腰的位置：hd 是面向葉子的方向
  stand(q, ag, u) {
    const { p, pos, h } = { p: q.p, pos: q.pos, h: q.h }; const e = leafEdge(p, u, q.side); const s = ag.plan.shape.mandible * ag.plan.L - 0.5;
    const ex = pos.x + cos(pos.a) * u - cos(h) * e; const ey = pos.y + sin(pos.a) * u - sin(h) * e;
    return { ex, ey, s, x: ex - cos(h) * s, y: ey - sin(h) * s };
  }

  // 走過去咬住
  gather(q, p) {
    const { sim, save } = this.dir; q.p = p; let ready = 0;
    if (q.inside) {
      const [x, y, t] = this.wallAt(save.leaf, this.room, p); const id = q.team[0]; const ag = sim.agents.get(id); if (!ag) return;
      sim.setDishTask(id, { x, y }, `leaf:pull:${this.room}:${q.j}`, [x - cos(t) * 9, y - sin(t) * 9], { stand: ag.plan.shape.mandible * ag.plan.L + 0.1, narrow: true, free: () => true });
      if (ag.task && ag.task.docked) { q.s = 'pull'; q.t = 0; q.at = [x, y]; q.pos = null; } else if (q.t > 40) this.end(q);
      return;
    }
    q.team.forEach((id, k) => {
      const ag = sim.agents.get(id); if (!ag) return; const g = this.stand(q, ag, q.grip[k]);
      sim.setDishTask(id, { x: g.ex, y: g.ey }, `leaf:get:${this.room}:${q.j}:${k}`, [g.ex - cos(q.h) * 9, g.ey - sin(q.h) * 9], { stand: g.s, narrow: true, free: (x, y) => abs(wrap(Math.atan2(y - g.ey, x - g.ex) - q.h - Math.PI)) < 0.15 });
      if (ag.task && ag.task.docked) ready++;
    });
    if (ready < q.team.length && !(ready && q.t > 9)) return;
    if (!ready) { if (q.t > 30) this.end(q); return; }
    for (const id of [...q.team]) { const ag = sim.agents.get(id); if (!ag || !ag.task || !ag.task.docked) this.leave(id); }
    // 都咬住了：算好要走的路線，一起拖
    q.s = 'drag'; q.t = 0; q.path = this.route(q, p); q.d = 0; q.err = {}; q.h1 = p.a - q.side * Math.PI / 2;
    q.team.forEach((id, k) => { const ag = sim.agents.get(id); const g = this.stand(q, ag, q.grip[k]); q.err[id] = [ag.ant.x - g.x, ag.ant.y - g.y, wrap(ag.ant.a - q.h), wrap(ag.g - q.h)]; ag.hold = true; ag.mode = 'idle'; ag.moving = false; ag.task.key = `leaf:drag:${this.room}:${q.j}`; });
  }

  // 沿著房間外圍走到對面，最後直直靠上去；不會踩過還沒縫好的房間和入口
  route(q, p) {
    const { save } = this.dir; const leaf = save.leaf; const r = leaf.rooms[0]; const D = detailOf(leaf); const B = LEAF_BOX[leaf.side]; const M = 11;
    const rel = (x, y) => wrap(Math.atan2(y - r.c[1], x - r.c[0]) - D.from0); const a0 = rel(q.pos.x, q.pos.y); const a1 = rel(p.x, p.y); const r0 = hypot(q.pos.x - r.c[0], q.pos.y - r.c[1]);
    const far = (d) => reach(r, D.from0 + d) + 13; const pts = [[q.pos.x, q.pos.y]];
    for (let k = 1; k <= 36; k++) {
      const u = k / 36; const d = a0 + (a1 - a0) * u; const R = max(r0 + (far(a1) - r0) * u, far(d)); const t = D.from0 + d;
      pts.push([max(B.x0 + M, min(B.x1 - M, r.c[0] + cos(t) * R)), max(B.y0 + M, min(B.y1 - M, r.c[1] + sin(t) * R))]);
    }
    pts.push([p.x + p.ox * 7, p.y + p.oy * 7], [p.x, p.y]); const len = [0];
    for (let k = 1; k < pts.length; k++) len.push(len[k - 1] + hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    return { pts, len, total: len[len.length - 1] };
  }
  at(path, d) {
    let k = 1; while (k < path.len.length - 1 && path.len[k] < d) k++;
    const a = path.pts[k - 1]; const b = path.pts[k]; const u = max(0, min(1, (d - path.len[k - 1]) / (path.len[k] - path.len[k - 1] || 1))); return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
  }

  // 每一步（1/30 秒）：葉子移動，咬著它的工蟻跟著走
  step(h) {
    let moved = false;
    for (const q of [...this.jobs.values()]) {
      if (q.s === 'pull') { const ag = this.dir.sim.agents.get(q.team[0]); if (ag && ag.task && ag.task.docked) { q.k = min(1, q.k + h / PULL); moved = true; if (q.k >= 1) this.next(q, ag); } continue; }
      if (q.s !== 'drag') continue;
      moved = true; this.drag(q, h);
    }
    return moved;
  }

  // 拉好一片：旁邊還有沒拉的，不用換位置就接著拉；沒有就咬著等同伴縫過來
  next(q, ag) {
    this.placed.add(q.j); const { save } = this.dir; const wall = detailOf(save.leaf).rooms[this.room].wall; let to = -1; let bd = 4.6;
    wall.forEach((p, j) => { if (p.covered || p.at <= this.last || this.placed.has(j) || this.jobs.has(j) || (save.leaf.floor && detailOf(save.leaf).plan[j])) return; const d = hypot(p.x - q.at[0], p.y - q.at[1]) - 3.2; if (d < bd) { bd = d; to = j; } });
    q.t = 0; if (to < 0) { q.s = 'hold'; return; }
    this.jobs.delete(q.j); q.j = to; q.p = wall[to]; q.k = 0; this.jobs.set(to, q); ag.task.key = `leaf:pull:${this.room}:${to}`;
  }

  drag(q, h) {
    const { sim } = this.dir; const left = q.path.total - q.d; const near = left < 9;
    const [ax, ay] = this.at(q.path, q.d + 4); const want = near ? q.h1 : Math.atan2(ay - q.pos.y, ax - q.pos.x); const diff = wrap(want - q.h);
    const turn = max(-TURN * h, min(TURN * h, diff)); const v = SPEED[max(1, q.team.length)] * max(0, 1 - abs(diff) / (near ? 0.5 : 1.1)); const d = min(q.path.total, q.d + v * h);
    const pos = { ...q.pos }; const h0 = q.h; const [x, y] = this.at(q.path, d);
    q.h = wrap(q.h + turn); q.pos = { x, y, a: q.h + q.side * Math.PI / 2 }; q.d = d;
    for (const id of [...q.team]) {
      const ag = sim.agents.get(id); if (!ag) continue; const { ant } = ag; const k = q.team.indexOf(id); const g = this.stand(q, ag, q.grip[k]); const e = q.err[id]; const f = Math.exp(-2.2 * h);
      for (let i = 0; i < 4; i++) e[i] *= f;
      const nx = g.x + e[0]; const ny = g.y + e[1]; const na = wrap(q.h + e[2]); const ng = wrap(q.h + e[3]);
      if (!sim.poseValid(ag, nx, ny, na, ng)) { if (q.team.length > 1) { this.leave(id); continue; } q.pos = pos; q.h = h0; this.lay.set(q.j, pos); this.end(q); return; }
      const go = hypot(nx - ant.x, ny - ant.y); ant.x = nx; ant.y = ny; ant.a = na; ag.g = ng; ag.moving = go > 0.02; ag.gait += (go + abs(turn) * 1.2) / ag.stride;
    }
    if (left < 0.05 && abs(diff) < 0.02) this.settle(q);
  }

  // 放好了：留一隻咬住，等同伴縫過來；其他的回去找下一片
  settle(q) {
    const { sim } = this.dir; this.placed.add(q.j); const mid = q.team[floor(q.team.length / 2)]; const u = q.grip[floor(q.team.length / 2)];
    for (const id of [...q.team]) if (id !== mid) this.leave(id);
    const ag = sim.agents.get(mid); if (!ag) { this.end(q); return; }
    ag.hold = false; ag.mode = 'idle'; ag.moving = false; q.s = 'hold'; q.t = 0; const g = this.stand(q, ag, u);
    if (ag.task) { ag.task = null; sim.setDishTask(mid, { x: g.ex, y: g.ey }, `leaf:hold:${this.room}:${q.j}`, [g.ex - cos(q.h) * 9, g.ey - sin(q.h) * 9], { stand: g.s, narrow: true, free: (x, y) => abs(wrap(Math.atan2(y - g.ey, x - g.ex) - q.h - Math.PI)) < 0.15 }); }
  }

  // 畫面用：這片葉子現在在哪裡。沒有被移動過的回傳 null
  where(j) {
    const q = this.jobs.get(j);
    if (q && !q.inside && q.s !== 'hold') return { ...q.pos, held: q.s === 'drag' };
    if (q && q.inside && q.s === 'pull') {
      // 一開始只有葉尖搭在牆邊，整片朝外；被咬住拉進來，慢慢轉成貼著牆
      const p = q.p; const e = q.k * q.k * (3 - 2 * q.k); const [mx, my] = q.at; const t = Math.atan2(p.oy, p.ox); const s = wrap(p.a - t) > 0 ? 1 : -1; const a = p.a - s * 1.25 * (1 - e); const c = abs(wrap(a - t)) < Math.PI / 2 ? 1 : -1; const L = p.L * 0.46;
      const out = (1 - min(1, q.k * 5)) * 5; const x0 = mx + cos(a) * L * c + p.ox * out; const y0 = my + sin(a) * L * c + p.oy * out;
      return { x: x0 + (p.x - x0) * e, y: y0 + (p.y - y0) * e, a, alpha: min(1, q.k * 7), held: true, inside: true };
    }
    if (q && q.inside && q.s === 'hold') return { x: q.p.x, y: q.p.y, a: q.p.a, inside: true };
    return this.lay.get(j) || null;
  }
}
