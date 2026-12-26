// 測試用存檔：檢查 19／20 隻的邊界、比較少量與較多工蟻的狩獵、接第二座巢與大族群，不必等正式族群長大。
// 使用另一個資料庫（config.js 的 SANDBOX），不會讀寫正式族群。
import { WORLD, LIFE } from './config.js';
import { createAttaSave, createNewSave } from './schema.js';
import { SPECIES_OF, ATTA, casteOf } from './species.js';
import { newEconomy, rand, buyLeaf, sewInfo, dishCap, tickAt } from './life.js';
import { moveYard, newYard, useYard } from './yard.js';
import { addWaste, ensurePlace, putIn } from './refuse.js';
import { moment, nameAnt, star } from './journal.js';
import { bestRoom, builtRefs, roomAt, roomCap, roomFor } from './leafnest.js';

export const SANDBOX_KINDS = {
  w19: { workers: 19, coins: 400, name: '測試：19 隻' },
  w20: { workers: 20, coins: 400, name: '測試：20 隻' },
  h5: { workers: 5, coins: 200, name: '狩獵：5 隻' },
  h24: { workers: 24, coins: 200, name: '狩獵：24 隻', nest: 'acrylic' },
  x60: { workers: 60, coins: 700, name: '擴建：60 隻', nest: 'acrylic', pupae: 14 },
  n1: { workers: 24, coins: 500, name: '葉巢：第一間快縫好', leaf: 0 },
  n3: { workers: 46, coins: 500, name: '葉巢：蟻后快換房間', leaf: 3 },
  b0: { workers: 170, coins: 2000, name: '巢：買第二座', nests: [['s', 'open', 8]] },
  b1: { workers: 170, coins: 2000, name: '巢：蟻后巢第一間快好', nests: [['s', 'open', 8], ['e', 'dark', 0]] },
  b4: { workers: 300, coins: 2000, name: '巢：四個方向', nests: [['s', 'open', 10], ['e', 'dark', 5], ['w', 'open', 6], ['n', 'open', 3]] },
  c1: { workers: 90, coins: 900, name: '垃圾堆和屍體', nests: [['s', 'open', 7], ['e', 'dark', 4]], waste: true },
  y0: { workers: 150, coins: 2500, name: '餵食區：自己挑', nests: [['s', 'open', 8], ['e', 'dark', 5]] },
  y1: { workers: 170, coins: 1500, name: '大餵食區', nests: [['s', 'open', 8], ['e', 'dark', 5]], yard: ['grass', ['hill', 'pond', 'stones', 'log', 'plants']] },
  o1: { workers: 170, coins: 1500, name: '外側的巢', nests: [['e', 'open', 8], ['s', 'dark', 5], ['E', 'open', 0]], yard: ['sand', ['hill', 'pond', 'stones']] },
  o2: { workers: 210, coins: 1500, name: '外側的巢：縫好了', nests: [['e', 'open', 8], ['s', 'dark', 5], ['E', 'open', 6]], yard: ['sand', ['hill', 'pond', 'stones']] },
  p1: { workers: 184, coins: 1500, name: '手札和獵物', nests: [['s', 'open', 9], ['e', 'dark', 5]], yard: ['gravel', ['pond', 'stones', 'plants']], tale: true },
  x280: { workers: 280, coins: 900, name: '大族群：280 隻', nest: 'acrylic', annex: true, pupae: 16 },
  a0: { atta: 0, name: '切葉蟻：剛開始' },
  a1: { atta: 70, coins: 1500, built: 4, yard: ['rain', ['shrubs', 'log', 'piles', 'moss', 'stones']], name: '切葉蟻：第五間快挖好' },
  a2: { atta: 230, coins: 1500, built: 9, yard: ['rain', ['shrubs', 'log', 'piles', 'moss', 'stones']], second: 0, name: '切葉蟻：第二座土巢' },
};

export function makeSandboxSave(kind, now = Date.now()) {
  const K = SANDBOX_KINDS[kind]; useYard(null); if (K.atta !== undefined) return attaBox(kind, K, now);
  const T = WORLD.tube;
  const s = createNewSave(K.name, now);
  const [queen, ...rest] = s.colony.ants;
  const workers = [];
  for (let i = 0; i < K.workers; i++) {
    const col = i % 8; const row = Math.floor(i / 8);
    workers.push({
      ...(rest[i] || { id: 'ant-' + Math.random().toString(16).slice(2, 12).padEnd(10, '0'), caste: 'worker' }),
      size: 6.2 + (i % 13) / 10, x: T.wetCottonEnd + 34 + col * 9, y: T.cy - 5.5 + row * 5.2, a: row % 2 ? Math.PI : 0,
    });
    workers[i].size = Math.round(workers[i].size * 10) / 10;
    workers[i].y = Math.round(workers[i].y * 10) / 10;
  }
  s.colony.ants = [queen, ...workers];
  if (K.nest === 'acrylic') {
    // 已經住進壓克力巢：蟻后在自己的房間，工蟻分散在各房間
    s.colony.nest = { type: 'acrylic', id: 'acrylic-1' };
    s.colony.equipment.push({ id: 'acrylic-1', type: 'acrylic', boughtAt: now, price: 0 });
    s.colony.equipment[0].stored = now;      // 試管早就收走了
    queen.x = 531; queen.y = 48; queen.a = 0;
    const R = WORLD.acrylic.rooms;
    if (workers.length <= 24) workers.forEach((a, i) => { const q = R[i % R.length].r; a.x = (q[0] + q[2]) / 2 + ((i / R.length | 0) - 1.5) * 4; a.y = (q[1] + q[3]) / 2 + (R[i % R.length].id === 'brood' ? 8 : 0); a.a = 0; });
    else spread(workers, s, K, now);
  }
  // 有卵、幼蟲、蛹可以搬；蛹剛結繭，半小時內不會羽化，工蟻數不會自己變動
  const add = (stage, n, range) => {
    for (let i = 0; i < n; i++) s.colony.brood.push({ id: 'b' + s.life.nextId++, stage, age: 0, dur: range[1], hungry: 0 });
  };
  add('egg', 5, LIFE.egg); add('larva', 4, LIFE.larva); add('pupa', K.pupae || 3, LIFE.pupa);
  if (K.nest === 'acrylic') for (const b of s.colony.brood) if (b.stage !== 'egg') b.at = b.stage === 'larva' ? 'east' : K.annex ? 'annex' : 'south';
  const stock = Math.max(20, Math.round(K.workers * 0.8));
  s.colony.store = { sugar: stock, water: stock, protein: 0 };
  if (K.workers > 30) s.food.sugarWater = s.food.water = dishCap(s, 'sugar');
  s.economy = newEconomy(K.coins);
  s.life.firstEggLaid = true;
  for (const m of ['firstEgg', 'firstLarva', 'firstPupa', 'firstWorker', 'firstDelivery']) s.life.milestones[m] = now;
  if (K.leaf !== undefined) sewnNest(s, K.leaf, now);
  if (K.nests) manyNests(s, kind, K, now);
  if (K.yard) { moveYard(s, newYard(K.yard[0], K.yard[1], 'test' + kind, now, 0)); s.food.water = dishCap(s, 'water'); }
  if (K.waste) messy(s, now);
  if (K.tale) older(s, now);
  s.events.push({ t: now, type: 'sandbox', text: '這是測試存檔，與正式族群分開' });
  return s;
}

// 數量多的測試存檔：平均散在各房間，位置由編號決定（同一種測試每次開始都一樣）
function spread(workers, s, K, now) {
  if (K.annex) {
    s.annex = { type: 'plaster', id: 'plaster-1', boughtAt: now, found: now, scouts: {}, open: now };
    s.colony.equipment.push({ id: 'plaster-1', type: 'plaster', boughtAt: now, price: 0 });
  }
  const main = WORLD.acrylic.rooms.map(({ r: [x0, y0, x1, y1] }) => [(x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 - 5, (y1 - y0) / 2 - 5]);
  const side = WORLD.plaster.rooms.map((q) => [q.c[0], q.c[1], q.rx * 0.62, q.ry * 0.62]);
  workers.forEach((a, i) => {
    const down = K.annex && i % 2 === 1;
    const list = down ? side : main; const [cx, cy, rx, ry] = list[(i >> (K.annex ? 1 : 0)) % list.length];
    a.x = Math.round((cx + (rand(i, 'x-pos', i * 7) * 2 - 1) * rx) * 10) / 10; a.y = Math.round((cy + (rand(i, 'y-pos', i * 13) * 2 - 1) * ry) * 10) / 10;
    a.a = Math.round((rand(i, 'angle', i * 3) * 2 - 1) * 314) / 100;
    if (down) a.base = 'annex';
  });
}

// 正在縫的那一間只剩 70 秒
function almost(s) {
  const nest = s.leaf.nests[s.leaf.on]; const left = () => sewInfo(s).left; nest.work = 0; const full = left(); nest.work = 1; const per = full - left(); nest.work = Math.round((full - 70) / per * 1000) / 1000;
}
// 全群都已經住進葉巢：平均散在縫好的房間裡，蟻后在 queen 這一間，卵、幼蟲、蛹在各自的房間
function moveIn(s, queen, now) {
  const leaf = s.leaf; leaf.queen = queen; s.colony.nest = { type: 'leaf', id: leaf.nests[0].id }; for (const q of s.colony.equipment) if (q.type !== 'leaf' && q.type !== 'dark') q.stored = now;
  for (const a of s.colony.ants) delete a.base;
  const slots = []; builtRefs(leaf, 'open').forEach((R, i) => { const q = roomAt(leaf, R); const n = roomCap(q); for (let k = 0; k < n; k++) { const t = k * 2.39996; const r = 0.62 * Math.sqrt((k + 0.5) / n); slots.push([k, q.c[0] + Math.cos(t) * r * q.rx, q.c[1] + Math.sin(t) * r * q.ry + (i ? 0 : 0.5), i]); } });
  slots.sort((a, b) => a[0] - b[0] || a[3] - b[3]);
  // 蟻后巢裡先有幾隻在照顧
  for (const R of builtRefs(leaf, 'dark')) { const q = roomAt(leaf, R); for (let j = 0; j < 6; j++) { const t = (R === queen ? 0.15 + j * 0.14 : j / 6) * 2 * Math.PI * (R === queen ? 0.5 : 1); slots.unshift([-1, q.c[0] + Math.cos(t) * 0.6 * q.rx, q.c[1] + Math.sin(t) * 0.6 * q.ry, 0]); } }
  let k = 0; for (const a of s.colony.ants) if (a.caste === 'worker') { const p = slots[k++ % slots.length]; a.x = Math.round(p[1] * 10) / 10; a.y = Math.round(p[2] * 10) / 10; a.a = (k * 1.7) % 3; }
  const m = roomAt(leaf, queen); const q = s.colony.ants.find((a) => a.caste === 'queen'); q.x = m.c[0]; q.y = Math.round((m.c[1] - m.ry * 0.3) * 10) / 10; q.a = 0;
  for (const b of s.colony.brood) { const R = b.stage === 'egg' ? null : roomFor(leaf, b.stage); b.at = 'L' + (R === null ? queen : R); }
}

// 葉巢的測試存檔：第 n 間再一分鐘左右就縫好。n = 0 時全群還住在試管；n = 3 時已經住進去，縫好後蟻后會換房間
function sewnNest(s, n, now) {
  s.colonyId = 'col-00000000-0000-4000-8000-00000000000' + (n + 1);          // 每次開始都是同一份配置
  s.economy = newEconomy(500 + 240); buyLeaf(s, now); const nest = s.leaf.nests[0];
  if (n) { nest.built = n; nest.floor = false; nest.seen = now; moveIn(s, 0, now); }
  almost(s);
}

// 好幾座巢的測試存檔。nests：[哪一側, 哪一種, 縫好幾間]；0 間的那一座再一分鐘左右就縫好第一間
// 垃圾堆的測試存檔：角落已經有一小堆；巢裡掉著空繭和獵物殼，餵食區和休息的房間各有死掉的工蟻，還有一隻蛹半分鐘後羽化
function messy(s, now) {
  const leaf = s.leaf; const O = WORLD.outworld; s.colony.store.protein = 9; ensurePlace(s); for (let i = 0; i < 26; i++) { const k = i % 9 === 4 ? 'ant' : i % 3 === 1 ? 'husk' : 'cocoon'; putIn(s, addWaste(s, k, s.refuse.at[0], s.refuse.at[1], now, k === 'ant' ? { L: 6.6 } : {})); }
  const pupae = s.colony.brood.filter((b) => b.stage === 'pupa'); pupae[0].age = pupae[0].dur - 30; const p = roomAt(leaf, +pupae[0].at.slice(1)); const old = now - 3600e3;
  for (let i = 0; i < 4; i++) addWaste(s, 'cocoon', p.c[0] + Math.cos(i * 1.7) * p.rx * 0.5, p.c[1] + Math.sin(i * 1.7) * p.ry * 0.5, old + i);
  const d = roomAt(leaf, 2); for (let i = 0; i < 3; i++) addWaste(s, 'husk', d.c[0] + (i - 1) * 6, d.c[1] + 4, old + 10 + i);
  const r = roomAt(leaf, 5); addWaste(s, 'ant', O.x0 + 44, O.y0 + 40, old - 2, { L: 6.8 }); addWaste(s, 'ant', r.c[0] + 5, r.c[1] + 3, old - 1, { L: 6.4 });
}

// 手札的測試存檔：當作已經養了 24 天，每天的數量、重要時刻、有故事的螞蟻都有了
function older(s, now) {
  const L = s.life; const D = 86400000; const days = 24; const at = (d) => now - (days - d) * D - 3600e3; const W = s.colony.ants.filter((a) => a.caste === 'worker'); L.origin = now - days * D - 3 * 3600e3; L.tick = tickAt(L, now); s.createdAt = L.origin;
  const N = [5, 5, 6, 8, 11, 14, 18, 23, 29, 36, 44, 53, 63, 74, 86, 99, 112, 125, 138, 150, 160, 169, 176, 181]; L.diary = N.slice(1).map((n, i) => [i + 1, n, 5, 4, 3, n - 5 + Math.floor(i / 6), Math.floor(i / 6), Math.min(14, Math.floor(i * 0.7))]); L.stats.eclosed = 190; L.stats.diedWorkers = 11; Object.assign(L.stats.hunts, { won: 9, meat: 108, lost: 7 });
  W.forEach((a, i) => { a.born = Math.round(at(Math.max(1, N.findIndex((n) => n > i) < 0 ? days : N.findIndex((n) => n > i)))); });
  const J = s.journal; J.moments = []; const m = (k, x, d, sub, away) => moment(s, k, x, Math.round(at(d - 1) + 2 * 3600e3), away, sub);
  m('egg', '蟻后產下第一顆卵', 1); m('worker', '第一隻新工蟻出生', 3, '', true); m('prey-mealworm', '第一次抓到麵包蟲', 8, '最多 9 隻一起咬住，沒有損失'); m('n50', '工蟻達到 50 隻', 12, '', true); m('leaf', '蟻后搬進第一座葉巢', 13); m('n100', '工蟻達到 100 隻', 17, '', true); m('door', '兩座巢打通了', 20, '', true); m('yard', '換成大餵食區', 22);
  nameAnt(s, W[11].id, '小黑'); star(s, W[6].id, 'find:mealworm'); star(s, W[17].id, 'sew'); star(s, W[9].id, 'queen'); J.gone.push({ name: '阿勇', no: 31, w: 'name', l: '15 天', e: '抓麵包蟲時犧牲', d: 21 });
}

function manyNests(s, kind, K, now) {
  s.colonyId = 'col-00000000-0000-4000-8000-0000000000' + (/^[0-9a-f]+$/.test(kind) ? kind : kind.charCodeAt(0).toString(16) + kind.slice(1)); s.economy = newEconomy(9000); s.colony.nest = { type: 'leaf', id: 'leaf-1' }; for (const q of s.colony.equipment) q.stored = now;
  let last = -1;
  K.nests.forEach(([side, how, built], n) => {
    if (!n) { s.colony.nest = { type: 'test-tube', id: 'test-tube-1' }; buyLeaf(s, now, { side }); s.colony.nest = { type: 'leaf', id: 'leaf-1' }; } else if (!buyLeaf(s, now, { kind: how, side })) throw new Error(`測試存檔買不到第 ${n + 1} 座`);
    const nest = s.leaf.nests[n]; if (built) Object.assign(nest, { built, site: false, work: 0, floor: false, seen: now }); else last = n;
  });
  const leaf = s.leaf; leaf.on = last < 0 ? null : last; leaf.queen = 0; moveIn(s, bestRoom(leaf), now);
  if (last >= 0) almost(s);
  s.economy = newEconomy(K.coins);
}

// 切葉蟻的測試存檔。n 隻工蟻依體型分到各房間：微型在蘑菇田，兵蟻在兵蟻室
function attaBox(kind, K, now) {
  const s = createAttaSave(K.name, now); if (!K.atta) { s.economy = newEconomy(60); s.life.firstEggLaid = true; for (const [st, n, r] of [['egg', 3, LIFE.egg], ['larva', 2, LIFE.larva], ['pupa', 1, LIFE.pupa]]) for (let i = 0; i < n; i++) s.colony.brood.push({ id: 'b' + s.life.nextId++, stage: st, age: 0, dur: r[1], hungry: 0, at: 'L1' }); s.events.push({ t: now, type: 'sandbox', text: '這是測試存檔，與正式族群分開' }); return s; }
  s.colonyId = 'col-00000000-0000-4000-8000-00000000a' + kind.slice(1).padStart(3, '0'); const at = SPECIES_OF[ATTA].size; const C = s.colony; const q = C.ants[0]; C.ants = [q]; C.equipment = []; s.leaf = null; C.nest = { type: 'test-tube', id: 'x' }; s.economy = newEconomy(9000); buyLeaf(s, now, { kind: 'soil', side: 'e' }); C.nest = { type: 'leaf', id: 'leaf-1' };
  const nest = s.leaf.nests[0]; Object.assign(nest, { built: K.built, site: false, work: 0, floor: false, seen: now }); s.leaf.on = null; s.leaf.queen = 1; if (K.yard) { moveYard(s, newYard(K.yard[0], K.yard[1], 'test' + kind, now, 0)); }
  if (K.second !== undefined) { if (!buyLeaf(s, now, { kind: 'soil', side: 's' })) throw new Error('買不到第二座土巢'); } else if (K.built < nest.rooms.length) { nest.site = true; s.leaf.on = 0; }
  if (s.leaf.on !== null) almost(s); const g = nest.rooms[1]; Object.assign(q, { x: Math.round(g.c[0] * 10) / 10, y: Math.round((g.c[1] - g.ry * 0.26) * 10) / 10, a: 0 });
  const gardens = [1, 3, 5, 7].filter((i) => i < K.built); const rest = [0, 4, 6, 8].filter((i) => i < K.built); const put = (a, i, k, n) => { const r = nest.rooms[i]; const t = k * 2.39996; const d = (0.24 + 0.4 * Math.sqrt((k % n + 0.5) / n)) * (a.size > 8 ? 0.6 : 1); a.x = Math.round((r.c[0] + Math.cos(t) * d * r.rx) * 10) / 10; a.y = Math.round((r.c[1] + Math.sin(t) * d * r.ry) * 10) / 10; a.a = Math.round(((k * 1.7) % 6 - 3) * 100) / 100; };
  for (let i = 0; i < K.atta; i++) { const u = (i * 0.618) % 1; const [lo, hi] = u < 0.42 ? at.minim : u > 0.93 ? at.major : at.media; const a = { id: 'ant-a' + String(i).padStart(9, '0'), caste: 'worker', size: Math.round((lo + (hi - lo) * ((i * 0.37) % 1)) * 10) / 10, x: 0, y: 0, a: 0 }; const c = casteOf(a); const list = c === 'major' && rest.includes(4) ? [4] : c === 'minim' ? gardens : [...rest, ...gardens]; put(a, list[i % list.length], i, 30); C.ants.push(a); }
  for (const [st, n, r] of [['egg', 6, LIFE.egg], ['larva', 8, LIFE.larva], ['pupa', 5, LIFE.pupa]]) for (let i = 0; i < n; i++) { const R = st === 'egg' ? null : roomFor(s.leaf, st); C.brood.push({ id: 'b' + s.life.nextId++, stage: st, age: 0, dur: r[1], hungry: 0, at: 'L' + (R === null ? 1 : R) }); }
  const stock = Math.round(K.atta * 0.7); C.store = { sugar: stock, water: stock, protein: 0 }; s.food.sugarWater = dishCap(s, 'sugar'); s.food.water = dishCap(s, 'water'); s.economy = newEconomy(K.coins); s.life.firstEggLaid = true; for (const m of ['firstEgg', 'firstLarva', 'firstPupa', 'firstWorker', 'firstDelivery']) s.life.milestones[m] = now; s.events.push({ t: now, type: 'sandbox', text: '這是測試存檔，與正式族群分開' }); return s;
}
