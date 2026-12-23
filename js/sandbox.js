// 測試用存檔：檢查 19／20 隻的邊界、比較少量與較多工蟻的狩獵，不必等正式族群長大。
// 使用另一個資料庫（config.js 的 SANDBOX），不會讀寫正式族群。
import { WORLD, LIFE } from './config.js';
import { createNewSave } from './schema.js';
import { newEconomy } from './life.js';

export const SANDBOX_KINDS = {
  w19: { workers: 19, coins: 400, name: '測試：19 隻' },
  w20: { workers: 20, coins: 400, name: '測試：20 隻' },
  h5: { workers: 5, coins: 200, name: '狩獵：5 隻' },
  h24: { workers: 24, coins: 200, name: '狩獵：24 隻', nest: 'acrylic' },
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
    // 已經住進壓克力巢：蟻后在育幼室，工蟻分散在各房間
    s.colony.nest = { type: 'acrylic', id: 'acrylic-1' };
    s.colony.equipment.push({ id: 'acrylic-1', type: 'acrylic', boughtAt: now, price: 0 });
    queen.x = 531; queen.y = 48; queen.a = 0;
    const R = WORLD.acrylic.rooms;
    workers.forEach((a, i) => { const q = R[i % R.length].r; a.x = (q[0] + q[2]) / 2 + ((i / R.length | 0) - 1.5) * 4; a.y = (q[1] + q[3]) / 2 + (R[i % R.length].id === 'brood' ? 8 : 0); a.a = 0; });
  }
  // 有卵、幼蟲、蛹可以搬；蛹剛結繭，半小時內不會羽化，工蟻數不會自己變動
  const add = (stage, n, range) => {
    for (let i = 0; i < n; i++) s.colony.brood.push({ id: 'b' + s.life.nextId++, stage, age: 0, dur: range[1], hungry: 0 });
  };
  add('egg', 5, LIFE.egg); add('larva', 4, LIFE.larva); add('pupa', 3, LIFE.pupa);
  s.colony.store = { sugar: 20, water: 20, protein: 0 };
  s.economy = newEconomy(K.coins);
  s.life.firstEggLaid = true;
  for (const m of ['firstEgg', 'firstLarva', 'firstPupa', 'firstWorker', 'firstDelivery']) s.life.milestones[m] = now;
  s.events.push({ t: now, type: 'sandbox', text: '這是測試存檔，與正式族群分開' });
  return s;
}
