// 葉巢換位置：整座連同裡面的螞蟻、卵、幼蟲、蛹和糧食一起換到另一側；那一側已經有巢就兩座對調。
// ・房間代號不變（第幾座、第幾間都一樣），所以誰住哪裡、縫了幾間、蟻后在哪一間都照舊。
// ・左右四個位置的盒子一樣大，房間的形狀和排列直接搬過去；上下和左右的盒子不一樣大，同樣幾間房重新排一次。
// 這個檔案只算資料，不碰畫面。
import { LEAF, WORLD } from './config.js';
import { INNER, LEAF_BOX, SIDE_NAME, SLOT, isOuter, layoutFits, outerDoor, outerPorts, placed, planDoor, planLeaf, touching } from './leafnest.js';
import { SIG, arrangeDoors, nestTitle, note, roomWork } from './life.js';
import { useYard } from './yard.js';

const { hypot, min, max, PI } = Math; const r1 = (v) => Math.round(v * 10) / 10; const r2 = (v) => Math.round(v * 100) / 100;
const wrap = (a) => (((a + PI) % (2 * PI)) + 2 * PI) % (2 * PI) - PI;
export const SIDES = ['n', 'w', 'e', 's', 'E', 'W'];
const at = (leaf, side) => { const q = placed(leaf).find((x) => x.nest.side === side); return q ? q.n : null; };

// 現在能不能換位置；空陣列代表可以
export function moveBlocks(save, n) {
  const leaf = save.leaf; const nest = leaf && leaf.nests[n]; if (!nest || !nest.side) return ['不在桌上'];
  if (save.colony.nest.type !== 'leaf') return ['全群住進葉巢後才能換']; if (leaf.next !== null) return ['蟻后正在換房間'];
  if (leaf.nests.some((q) => q.out)) return ['正在收一座巢']; if (leaf.nests.some((q) => q.side && q.floor)) return ['新的巢先縫好第一間'];
  if (save.life.vacation) return ['休假中']; if (save.hunt) return ['狩獵還沒結束'];
  return SIDES.some((s) => !moveWhy(save, n, s)) ? [] : ['沒有別的位置可以換'];
}
// 換過去之後，每一座在哪一側
function after(leaf, n, side) { const to = leaf.nests.map((q) => q.side); const other = at(leaf, side); if (other !== null) to[other] = to[n]; to[n] = side; return to; }
// 不能換到某一側的原因；空字串代表可以
export function moveWhy(save, n, side) {
  const leaf = save.leaf; if (leaf.nests[n].side === side) return '現在在這裡';
  const to = after(leaf, n, side);
  for (const k of ['E', 'W']) {
    const o = to.indexOf(k); if (o < 0) continue; const i = to.indexOf(INNER[k]); const name = SIDE_NAME[INNER[k]];
    if (i < 0) return o === n ? `要先有${name}的巢` : '外側還接著一座'; const q = leaf.nests[i];
    if (q.kind === 'dark') return `${name}會是蟻后巢`; if (q.built < LEAF.roomsMin) return `${name}那座要縫好 ${LEAF.roomsMin} 間`;
    if (q.side === to[i] && leaf.nests[o].side !== k && !outerPorts({ nests: leaf.nests.map((x, j) => (j === o ? { ...x, side: null } : x)) }, i, k).length) return q.built < q.rooms.length ? `${name}那座再多縫幾間` : '接不上';
  }
  return '';
}
export const swapWith = (save, n, side) => { const o = at(save.leaf, side); return o === null || o === n ? null : o; };

// 房間原樣搬到另一側：同方向就平移，對面就轉半圈；第一間對不準開口時整組一起挪一點。放不下回傳 null
function carry(nest, from, side) {
  const A = from.box; const B = LEAF_BOX[side]; if (r1(A.x1 - A.x0) !== r1(B.x1 - B.x0)) return null;
  const turn = A.dir[0] * B.dir[0] + A.dir[1] * B.dir[1] < 0; let rooms = nest.rooms.map((q) => ({ ...q, c: turn ? [r1(B.x0 + A.x1 - q.c[0]), r1(B.y0 + A.y1 - q.c[1])] : [r1(q.c[0] + B.x0 - A.x0), r1(q.c[1] + B.y0 - A.y0)] }));
  let slip = [0, 0]; if (!isOuter(side)) { const k = B.dir[0] ? 1 : 0; const off = B.gate[k] - rooms[0].c[k]; if (Math.abs(off) > 4) { slip[k] = r1(off); rooms = rooms.map((q) => ({ ...q, c: [r1(q.c[0] + slip[0]), r1(q.c[1] + slip[1])] })); } }
  if (!layoutFits(side, rooms, nest.pipes)) return null;
  return { rooms, pipes: nest.pipes, map: (x, y) => (turn ? [B.x0 + A.x1 - x + slip[0], B.y0 + A.y1 - y + slip[1]] : [x + B.x0 - A.x0 + slip[0], y + B.y0 - A.y0 + slip[1]]), turn };
}

// 真的換。回傳 false 代表接不上，什麼都沒有改變
export function moveNest(save, n, side, now) {
  if (moveBlocks(save, n).length || moveWhy(save, n, side)) return false;
  useYard(save); const leaf = save.leaf; const boxes = Object.fromEntries(SIDES.map((k) => [k, { ...LEAF_BOX[k], gate: [...LEAF_BOX[k].gate] }])); const old = leaf.nests; const oldDoors = leaf.doors; const to = after(leaf, n, side);
  // 要重擺的：換位置的兩座，還有裡面那一座換人的外側巢
  const redo = old.map((q, i) => i).filter((i) => to[i] && (to[i] !== old[i].side || (isOuter(to[i]) && to.indexOf(INNER[to[i]]) !== at(leaf, INNER[to[i]])))).sort((a, b) => isOuter(to[a]) - isOuter(to[b]) || (a === n ? -1 : 1));
  let next = null; let maps = null;
  // 每一座挑一份配置。round 大於 0：外側那座接不上，裡面那座換一份配置再試
  const build = (round) => { next = old.map((q, i) => (redo.includes(i) ? { ...q, side: null } : q)); maps = new Map(); const T = { nests: next }; for (const i of redo) {
    const q = old[i]; const s = to[i]; const from = { box: boxes[q.side] }; const same = round && !isOuter(s) ? null : carry(q, from, s); let pick = null;
    const put = (c, gate) => { next[i] = { ...q, side: s, home: s, rooms: c.rooms, pipes: c.pipes }; delete next[i].gate; if (gate !== undefined) next[i].gate = gate; return next[i]; };
    const plan = (k) => { const c = planLeaf(`${save.colonyId}#${i}m${s}${k || ''}`, s, q.kind); return { rooms: c.rooms, pipes: c.pipes }; };
    if (isOuter(s)) {
      const inner = to.indexOf(INNER[s]); const ports = outerPorts(T, inner, s); const test = (c, p) => { LEAF_BOX[s].gate[1] = p.t; put(c, p.t); return outerDoor(T, inner, i); };
      if (same) for (const p of ports) if (test(same, p)) { pick = [same, p.t]; break; }
      for (let k = 0; !pick && k < 3; k++) for (const p of ports.filter((_, j) => j % 3 === k).slice(0, 5)) { LEAF_BOX[s].gate[1] = p.t; let c; try { c = plan(k + ':' + p.t); } catch { continue; } if (test(c, p)) { pick = [c, p.t]; break; } }
    } else {
      const near = placed(T).filter((x) => !isOuter(x.nest.side) && touching(x.nest.side, s)); let best = -1;
      for (let k = same ? -1 : round * 7; k < round * 7 + 7 && best < near.length; k++) { let c; try { c = k < 0 ? same : plan(k); } catch { continue; } put(c); const links = near.filter((x) => planDoor(T, x.n, i)).length; if (links > best) { best = links; pick = [c]; } }
    }
    if (!pick) return false;
    const c = pick[0]; const nest = put(c, pick[1]); if (isOuter(s)) LEAF_BOX[s].gate[1] = pick[1];
    if (nest.site && nest.built < nest.rooms.length) nest.work = Math.round(q.work * roomWork(nest, q.built) / roomWork(q, q.built) * 1000) / 1000;      // 縫到一半的那一間，縫了幾成照舊
    nest.sig = SIG(nest); maps.set(i, { from: from.box, old: q, now: nest, map: c.map, turn: c.turn });
  } return true; };
  let ok = false; const inside = redo.some((i) => !isOuter(to[i])) && redo.some((i) => isOuter(to[i])); for (let round = 0; !ok && round < (inside ? 6 : 1); round++) ok = build(round);
  if (!ok) { useYard(save); return false; }
  leaf.nests = next; leaf.doors = oldDoors.filter((d) => [d.a, d.b].every((R) => !redo.includes(Math.floor(R / SLOT)))); useYard(save); arrangeDoors(leaf);
  // ---------- 裡面的東西跟著走 ----------
  const O = WORLD.outworld; const inYard = (x, y) => x > O.x0 && x < O.x1 && y > O.y0 && y < O.y1; const away = (B, x, y) => hypot(max(B.x0 - x, 0, x - B.x1), max(B.y0 - y, 0, y - B.y1));
  // 走在接管裡的，歸給離得最近的那一座
  const whose = (x, y) => { if (inYard(x, y)) return null; let best = null; for (const [i, q] of old.entries()) if (q.side) { const d = away(boxes[q.side], x, y); if (!best || d < best.d) best = { i, d }; } return best && maps.has(best.i) ? { ...maps.get(best.i), out: best.d > 0 } : null; };
  // 換到新位置：回傳 [x, y, 方向]。走道和接管裡的放進最近的房間
  const go = (x, y, a = 0) => {
    const m = whose(x, y); if (!m) return null; const rooms = m.old.rooms; let i = 0; let bd = Infinity; for (let k = 0; k < max(1, m.old.built); k++) { const q = rooms[k]; const d = hypot((x - q.c[0]) / q.rx, (y - q.c[1]) / q.ry); if (d < bd) { bd = d; i = k; } }
    if (m.map && !m.out && !(isOuter(m.now.side) !== isOuter(m.old.side) && i === 0 && bd > 0.9)) { const [u, v] = m.map(x, y); return [u, v, m.turn ? wrap(a + PI) : a]; }
    const q = rooms[i]; const w = m.now.rooms[i]; const k = min(1, 0.72 / max(bd, 1e-6)); return [w.c[0] + (x - q.c[0]) / q.rx * k * w.rx, w.c[1] + (y - q.c[1]) / q.ry * k * w.ry, a];
  };
  for (const a of save.colony.ants) { const p = go(a.x, a.y, a.a); if (p) { a.x = r2(p[0]); a.y = r2(p[1]); a.a = p[2]; } }
  for (const w of save.refuse.items) if (w.n === null) { const p = go(w.x, w.y); if (p) { w.x = r2(p[0]); w.y = r2(p[1]); } }
  for (const b of save.colony.brood) if (b.drop) { const p = go(...b.drop); if (p) b.drop = [r2(p[0]), r2(p[1])]; }
  const other = redo.find((i) => i !== n && to[i] === old[n].side);
  note(save, 'annex', other !== undefined ? `${SIDE_NAME[old[n].side]}和${SIDE_NAME[side]}的巢對調` : `${nestTitle(old[n])}從${SIDE_NAME[old[n].side]}換到${SIDE_NAME[side]}`, now);
  return true;
}
