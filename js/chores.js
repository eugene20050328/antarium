// 沒有被派出門、也不在搬東西的工蟻，在巢裡找事做：互相餵食、互相清潔、照顧蟻后、照顧卵和幼蟲、守門、巡邏。
// 大約一半的工蟻有事做，其餘休息（真的蟻群也有不少工蟻在休息）。
// 覓食、狩獵、搬家、縫巢隨時可以把牠們叫走：任務一被換掉，這裡就自動放手。
// 只影響畫面，不存檔，也不影響成長、存糧和縫巢的速度。
import { CHORES, WORLD } from './config.js';
import { zoneAt, inCorridor, partsOf, siteInfo, pilePoint, SITES } from './geometry.js';
import { LEAF_BOX } from './leafnest.js';

const TAU = Math.PI * 2; const { cos, sin, abs, min, max, round, hypot, atan2 } = Math;
const wrap = (a) => (((a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
const O = WORLD.outworld; const N = WORLD.acrylic; const T = WORLD.tube;

export class ChoreDirector {
  constructor(save, sim) { this.save = save; this.sim = sim; this.jobs = []; this.of = new Map(); this.n = 0; this.beat = 0; }

  clear() { for (const j of [...this.jobs]) this.end(j); }
  add(kind, ids, o = {}) { const j = { kind, ids, key: `chore:${kind}:${++this.n}`, t: 0, on: false, for: o.for || 20, ...o }; this.jobs.push(j); for (const id of ids) this.of.set(id, j); return j; }
  end(j) {
    const k = this.jobs.indexOf(j); if (k >= 0) this.jobs.splice(k, 1);
    for (const id of j.ids) { if (this.of.get(id) === j) this.of.delete(id); const ag = this.sim.agents.get(id); if (!ag) continue; ag.eager = false; if (ag.task && ag.task.key.startsWith(j.key)) this.sim.clearTask(id); }
  }

  // 每 0.25 秒一次。scene：目前的場景字串；quiet：玩家正要放東西進覓食區，巡邏和守門的先回巢，不擋位置
  tick(scene, quiet = false) {
    const { save, sim } = this; this.beat++;
    if (quiet) for (const j of [...this.jobs]) if (j.kind === 'guard' || j.kind === 'patrol') this.end(j);
    if (save.move) { if (this.jobs.length) this.clear(); return; }
    // 被叫走的、同伴不見了的、時間到的，都收工
    for (const j of [...this.jobs]) {
      j.t += 0.25; const ags = j.ids.map((id) => sim.agents.get(id));
      if (ags.some((ag) => !ag || ag.hold || !ag.task || !ag.task.key.startsWith(j.key)) || (j.home && ags.some((ag) => (ag.home || 'nest') !== j.home))) { this.end(j); continue; }
      if (j.kind === 'patrol') { this.walk(j, ags[0]); continue; }
      const who = ags[ags.length - 1]; const there = who.task.dish ? who.task.docked : who.mode === 'idle';
      if (j.watch && (hypot(j.watch.ant.x - j.at[0], j.watch.ant.y - j.at[1]) > 1.2 || abs(wrap(j.watch.ant.a - j.at[2])) > 0.35)) { this.end(j); continue; }      // 蟻后走開了
      if (!j.on) { if (there) { j.on = true; j.t = 0; for (const ag of ags) ag.eager = j.kind !== 'guard'; } else if (j.t > 22) this.end(j); } else if (j.t > j.for) this.end(j);
    }
    if (this.beat % 2) return;
    const all = save.colony.ants.filter((a) => a.caste === 'worker'); const out = new Set(save.life.trips.map((t) => t.antId)); const roles = save.hunt ? save.hunt.roles : {}; const carry = save.tend.carry;
    let busy = 0; const idle = [];
    for (const a of all) {
      const ag = sim.agents.get(a.id); if (!ag) continue; if (ag.task || ag.hold || out.has(a.id) || roles[a.id]) { busy++; continue; }
      if (a.adaptTick || carry[a.id] || ag.mode !== 'idle' && this.beat % 8) continue;
      if ((zoneAt(sim.geom, a.x, a.y) || 'nest') === (ag.home || 'nest') && !inCorridor(sim.geom, a.x, a.y)) idle.push(ag);
    }
    const want = round(all.length * CHORES.share) - busy; if (want <= 0 || idle.length < 2) return;
    const count = (k) => this.jobs.reduce((n, j) => n + (j.kind === k ? j.ids.length : 0), 0); const big = all.length;
    // 一次只派一點，不會全部同時起身
    for (let n = 0; n < max(1, min(4, Math.ceil(want / 16))); n++) {
      const made = (sim.rnd() < 0.4 && this.pair(idle)) || (count('queen') < min(CHORES.queen, Math.ceil(big / 6)) && this.queen(idle))
        || (count('brood') < min(CHORES.brood, Math.ceil(big / 5)) && this.brood(idle))
        || (!quiet && big >= CHORES.guardFrom && count('guard') < 2 * this.gates(scene).length && this.guard(idle, scene))
        || (!quiet && big >= CHORES.guardFrom && !save.hunt && count('patrol') < min(CHORES.patrol, 1 + Math.floor(big / 40)) && this.patrol(idle))
        || this.pair(idle);
      if (!made) break;
    }
  }

  take(idle, p, zone = null) {
    let best = -1; let bd = Infinity; idle.forEach((ag, i) => { if (zone && (ag.home || 'nest') !== zone) return; const d = hypot(ag.ant.x - p[0], ag.ant.y - p[1]) + this.sim.rnd() * 14; if (d < bd) { bd = d; best = i; } });
    return best < 0 ? null : idle.splice(best, 1)[0];
  }
  // 站在 (x, y) 前面、面向 face；position 要站得下，也不能站在別隻身上
  face(ag, x, y, face, key, gap = 0.25, skip = null) {
    const m = ag.plan.shape.mandible * ag.plan.L; const st = m + gap; const px = x - cos(face) * st; const py = y - sin(face) * st;
    if (!this.sim.poseValid(ag, px, py, face, face) || this.sim.gapAt(ag, px, py, face, face, skip) < 0) return false;
    this.sim.setDishTask(ag.ant.id, { x, y }, key, [x - cos(face) * 9, y - sin(face) * 9], { stand: st, narrow: true, free: (u, v) => abs(wrap(atan2(v - y, u - x) - face - Math.PI)) < 0.15 });
    return !!ag.task && ag.task.spot !== undefined;
  }
  giveUp(j) { this.end(j); return false; }
  span([a, b]) { return a + this.sim.rnd() * (b - a); }

  // 兩隻一組：嘴對嘴餵食，或一隻幫另一隻清潔身體
  pair(idle) {
    const { sim } = this; if (idle.length < 2) return false;
    for (let k = 0; k < 6; k++) {
      const i = Math.floor(sim.rnd() * idle.length); const A = idle[i]; const { ant } = A; if (A.mode !== 'idle' || sim.gapAt(A, ant.x, ant.y, ant.a, A.g) < 0) continue; const L = A.plan.L; const S = A.plan.shape; const feed = sim.rnd() < CHORES.feed;
      let x; let y; let f;
      if (feed) { const d = S.mandible * L; x = ant.x + cos(ant.a) * d; y = ant.y + sin(ant.a) * d; f = wrap(ant.a + Math.PI); } else {
        const s = sim.rnd() < 0.5 ? 1 : -1; const onBack = sim.rnd() < 0.65; const g = onBack ? A.g : ant.a; const d = onBack ? -S.gaster.c * L : S.thorax.c * L; const r = (onBack ? S.gaster.ry : S.thorax.ry) * L; const u = g + s * Math.PI / 2;
        x = ant.x + cos(g) * d + cos(u) * r; y = ant.y + sin(g) * d + sin(u) * r; f = wrap(u + Math.PI);
      }
      idle.splice(i, 1); const B = this.take(idle, [x, y], A.home || 'nest'); if (!B) { idle.push(A); return false; }
      if (hypot(B.ant.x - x, B.ant.y - y) > 55) { idle.push(A, B); continue; }
      const j = this.add(feed ? 'feed' : 'groom', [ant.id, B.ant.id], { for: this.span(feed ? [8, 18] : [12, 30]), home: A.home || 'nest' });
      if (!this.face(B, x, y, f, `${j.key}:b`, feed ? 0.15 : 0.05, (id) => id === ant.id)) { this.giveUp(j); idle.push(A); continue; }
      sim.stay(ant.id, `${j.key}:a`); return true;
    }
    return false;
  }

  // 圍著蟻后：餵食、清潔
  queen(idle) {
    const { sim, save } = this; const q = save.colony.ants.find((a) => a.caste === 'queen'); const Q = q && sim.agents.get(q.id); if (!Q || Q.mode !== 'idle' || Q.task) return false;
    const zone = zoneAt(sim.geom, q.x, q.y) || 'nest'; const L = Q.plan.L; const S = Q.plan.shape; const side = (g, d, r, s) => [q.x + cos(g) * d + cos(g + s * 1.571) * r, q.y + sin(g) * d + sin(g + s * 1.571) * r, g - s * 1.571];
    const spots = [[q.x + cos(q.a) * S.mandible * L, q.y + sin(q.a) * S.mandible * L, q.a + Math.PI], ...[1, -1].flatMap((s) => [side(Q.g, -S.gaster.c * L * 1.35, S.gaster.ry * L * 0.92, s), side(Q.g, -S.gaster.c * L * 0.55, S.gaster.ry * L * 0.88, s), side(q.a, S.thorax.c * L * 1.3, S.thorax.ry * L, s)])];
    const used = this.jobs.filter((j) => j.kind === 'queen').map((j) => j.k); const k = Math.floor(sim.rnd() * spots.length); if (used.includes(k)) return false;
    const [x, y, f] = spots[k]; const a = this.take(idle, [x, y], zone); if (!a) return false;
    const j = this.add('queen', [a.ant.id], { for: this.span([18, 50]), k, watch: Q, at: [q.x, q.y, q.a], home: a.home || 'nest' });
    if (!this.face(a, x, y, wrap(f), j.key, 0.1, (id) => id === q.id)) { this.giveUp(j); idle.push(a); return false; }
    Q.idleLeft = max(Q.idleLeft, min(12, Q.idleLeft + 3)); return true;
  }

  // 站在卵、幼蟲、蛹旁邊照顧
  brood(idle) {
    const { sim, save } = this; const main = { 'test-tube': 'old', acrylic: 'nest', leaf: save.leaf && save.leaf.queen !== null ? 'L' + save.leaf.queen : 'nest' }[save.colony.nest.type]; const held = new Set(Object.values(save.tend.carry).map((c) => c.b));
    const list = save.colony.brood.filter((b) => !b.drop && !held.has(b.id)); if (!list.length) return false; const b = list[Math.floor(sim.rnd() * list.length)]; const at = b.at || main; const P = (siteInfo(save, at) || SITES.nest).broodPile;
    const n = list.filter((q) => q.stage === b.stage && (q.at || main) === at).length; const m = pilePoint(P, b.stage, 0); const t = sim.rnd() * TAU;
    // 往外找到這一堆的邊緣：最外面的那一顆
    let e = m; let far = -Infinity; for (let i = 0; i < min(n, 40); i++) { const p = pilePoint(P, b.stage, i); const d = (p.x - m.x) * cos(t) + (p.y - m.y) * sin(t); if (d > far) { far = d; e = p; } }
    const x = e.x + cos(t) * 1; const y = e.y + sin(t) * 1; const a = this.take(idle, [x, y], zoneAt(sim.geom, e.x, e.y) || 'nest'); if (!a) return false;
    const j = this.add('brood', [a.ant.id], { for: this.span([15, 45]), stage: b.stage, home: a.home || 'nest' });
    if (!this.face(a, x, y, wrap(t + Math.PI), j.key, 0.1)) { this.giveUp(j); idle.push(a); return false; }
    return true;
  }

  // 巢口：站在外面兩側往外看
  gates(scene) {
    const p = partsOf(scene); const out = []; if (p.tube) out.push([O.x0, T.cy, 0]); if (p.acrylic) out.push([O.x1, (N.link[1] + N.link[3]) / 2, Math.PI]);
    if (p.leaf === 'e') out.push([O.x1, LEAF_BOX.e.gate[1], Math.PI]); else if (p.leaf === 's') out.push([LEAF_BOX.s.gate[0], O.y1, -Math.PI / 2]);
    return out;
  }
  guard(idle, scene) {
    const { sim } = this; const G = this.gates(scene); const k = Math.floor(sim.rnd() * G.length * 2); if (!G.length || this.jobs.some((j) => j.kind === 'guard' && j.k === k)) return false;
    const [gx, gy, f] = G[k >> 1]; const s = k & 1 ? 1 : -1; const x = gx + cos(f) * 12 - sin(f) * s * 9.5; const y = gy + sin(f) * 12 + cos(f) * s * 9.5; const a = this.take(idle, [gx, gy]); if (!a) return false;
    const j = this.add('guard', [a.ant.id], { for: this.span([50, 110]), k }); if (!this.face(a, x, y, wrap(f + s * 0.35), j.key, 3)) { this.giveUp(j); idle.push(a); return false; }
    return true;
  }

  // 出去走一圈
  patrol(idle) { const a = this.take(idle, [(O.x0 + O.x1) / 2, (O.y0 + O.y1) / 2]); if (!a) return false; const j = this.add('patrol', [a.ant.id], { legs: 3 + Math.floor(this.sim.rnd() * 4) }); this.sim.stay(a.ant.id, `${j.key}:0`); this.walk(j, a, true); return true; }
  walk(j, ag, first = false) {
    const { sim } = this; const tk = ag.task; if (!first && ag.mode === 'walk' && j.t < 40) return; if (!first && ag.mode === 'idle' && j.t < (j.rest || 0)) return;
    if (j.legs-- <= 0) { this.end(j); return; }
    const p = sim.field.randomOpen(ag.need + 2, sim.rnd, (x, y) => (zoneAt(sim.geom, x, y) || 'outworld') === 'outworld', 120, O); if (!p) { this.end(j); return; }
    j.t = 0; j.rest = 1 + sim.rnd() * 3; if (tk) sim.setTask(ag.ant.id, p[0], p[1], `${j.key}:${j.legs}`);
  }
}

// 名牌上寫的文字
export const CHORE_TEXT = { feed: '互相餵食', queen: '照顧蟻后', guard: '守在巢口', patrol: '外出巡邏' };
export function choreText(key, stage) { const [, kind, , who] = key.split(':'); return kind === 'groom' ? (who === 'a' ? '讓同伴清潔身體' : '幫同伴清潔身體') : kind === 'brood' ? `照顧${{ egg: '卵', larva: '幼蟲', pupa: '蛹' }[stage] || '卵'}` : CHORE_TEXT[kind] || ''; }
