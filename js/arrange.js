// 擺放模式：從商店按「換位置」進來。用一根手指拖巢或餵食區，每一座都是自己動，管子跟著變長變短；兩根手指縮放和移動畫面。
// 在一份副本上試擺，按「放好了」才真的搬（main.js 的 endArrange）；按「取消」什麼都不變。規則都在 place.js。
import { NESTS } from './config.js';
import { LEAF_BOX, PLACE_NAME, placed } from './leafnest.js';
import { applyPlaces, centerOf, planPlace, planYard, yardBox } from './place.js';
import { dishObstacles, sceneGeometry, sceneOf } from './geometry.js';
import { AntSim } from './sim.js';
import { NavField } from './nav.js';
import { useYard } from './yard.js';

const spotOf = (q) => JSON.stringify([q.off || null, q.tube || null, !!q.turn]);
export class Arrange {
  constructor(save, sel = null) { this.real = save; this.save = JSON.parse(JSON.stringify(save)); this.sel = sel; this.drag = null; this.v = 0; this.rebuild(); }
  // 每放好一次，螞蟻重新站到新的位置
  rebuild() { const D = this.save; useYard(D); const g = sceneGeometry(sceneOf(D), D); const f = new NavField(g); f.setObstacles(dishObstacles(D.feeders)); this.sim = new AntSim(g, D.colony.ants, { seed: 'arrange' + this.v, field: f }); this.v++; }
  get changed() { return placed(this.save.leaf).some(({ nest, n }) => spotOf(this.real.leaf.nests[n]) !== spotOf(nest)); }

  // 手指下面是哪一樣：第幾座巢、'yard' 或 null
  hit(x, y) { useYard(this.save); const on = (b, m) => x > b.x0 - m && x < b.x1 + m && y > b.y0 - m && y < b.y1 + m; const q = placed(this.save.leaf).find(({ nest }) => on(LEAF_BOX[nest.side], 4)); return q ? q.n : on(yardBox(), 4) ? 'yard' : null; }
  grab(x, y) { const what = this.hit(x, y); if (what === null) return false; this.sel = what; this.drag = { what, from: [x, y], by: [0, 0], plan: null, look: null, why: '', c: what === 'yard' ? null : centerOf(this.save, what) }; return true; }
  move(x, y) { const d = this.drag; if (d) { d.by = [x - d.from[0], y - d.from[1]]; d.stale = true; } }
  // 畫之前才算，手指移動得再快，一幀也只算一次
  think() {
    const d = this.drag; if (!d || !d.stale) return; d.stale = false; const D = this.save; if (Math.hypot(...d.by) < 1.5) { d.plan = null; d.why = ''; d.at = d.by; return; }
    const p = d.what === 'yard' ? planYard(D, d.by) : planPlace(D, d.what, [d.c[0] + d.by[0], d.c[1] + d.by[1]]); useYard(D); d.why = p.why || ''; d.plan = p.why ? null : p; if (d.plan) d.look = p; d.at = !d.plan ? d.by : d.what === 'yard' ? p.by : [p.at[0] - d.c[0], p.at[1] - d.c[1]];
  }
  // 放開手指。回傳不能放的原因；空字串是放好了
  drop() {
    const d = this.drag; if (!d) return ''; this.think(); this.drag = null; if (d.why) return d.why; if (!d.plan) return '';
    if (!applyPlaces(this.save, d.plan, 0)) return '這裡放不下'; this.moved = d.what === 'yard' ? d.plan.by : [0, 0]; this.rebuild(); return '';
  }
  cancel() { this.drag = null; }
  // 正式搬：每一座最後在哪裡、管子怎麼接。沒有動過就回傳 null
  result() { return this.changed ? { nests: placed(this.save.leaf).map(({ nest, n }) => ({ n, off: nest.off || null, tube: nest.tube || null, turn: !!nest.turn })), doors: this.save.leaf.doors } : null; }
  title(n) { useYard(this.save); const q = this.save.leaf.nests[n]; return PLACE_NAME[q.side] + '的' + NESTS[q.kind === 'dark' ? 'dark' : 'leaf'].name; }
}
