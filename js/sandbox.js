// 測試用存檔：檢查 19／20 隻的邊界、比較少量與較多工蟻的狩獵、接第二座巢與大族群，不必等正式族群長大。
// 使用另一個資料庫（config.js 的 SANDBOX），不會讀寫正式族群。
import { WORLD, LIFE } from './config.js';
import { createNewSave } from './schema.js';
import { newEconomy, rand } from './life.js';

export const SANDBOX_KINDS = {
  w19: { workers: 19, coins: 400, name: '測試：19 隻' },
  w20: { workers: 20, coins: 400, name: '測試：20 隻' },
  h5: { workers: 5, coins: 200, name: '狩獵：5 隻' },
  h24: { workers: 24, coins: 200, name: '狩獵：24 隻', nest: 'acrylic' },
  x60: { workers: 60, coins: 700, name: '擴建：60 隻', nest: 'acrylic', pupae: 14 },
  x280: { workers: 280, coins: 900, name: '大族群：280 隻', nest: 'acrylic', annex: true, pupae: 16 },
};

export function makeSandboxSave(kind, now = Date.now()) {
  const K = SANDBOX_KINDS[kind];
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
  if (K.workers > 60) { s.food.sugarWater = s.food.water = Math.ceil(K.workers / 10) * 10; }
  s.economy = newEconomy(K.coins);
  s.life.firstEggLaid = true;
  for (const m of ['firstEgg', 'firstLarva', 'firstPupa', 'firstWorker', 'firstDelivery']) s.life.milestones[m] = now;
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
