// 生命週期、食物與覓食的結算模型（第 3、4 天）
// ・只依「實際經過時間」以固定步長（LIFE.tick 秒）推進，與動畫幀數無關。
// ・步數以生命週期起點為準對齊，因此一次結算、分段結算、存檔重開後再結算，結果完全相同。
// ・亂數由（族群編號、步數、用途）決定，同一份存檔重算必得同一結果。
// ・時間倒退時不回撥、不重複發放；休假期間不推進。
// 這個檔案不碰畫面與資料庫，可以在測試頁或 Node.js 直接執行。
import { LIFE, WORLD } from './config.js';
import { fnv1a } from './util.js';

const TICK_MS = LIFE.tick * 1000;
const KINDS = ['sugar', 'water'];
const DISH_KEY = { sugar: 'sugarWater', water: 'water' };
export const KIND_NAME = { sugar: '糖水', water: '飲水' };

// 由字串決定的 0～1 亂數
export function rand(...parts) {
  return parseInt(fnv1a(parts.join('|')), 16) / 4294967296;
}
const between = ([lo, hi], r) => lo + (hi - lo) * r;
// 食物量保留到小數第 6 位：存檔乾淨，又不會讓每步的小額消耗被捨去
const round3 = (v) => Math.round(v * 1e6) / 1e6;

// ---------- 初始資料 ----------
export function newLife(origin) {
  return {
    origin,                 // 生命週期起點（毫秒）。null 代表下次結算時以當下開始
    tick: 0,                // 已結算的步數
    pausedMs: 0,            // 休假累計時間（不計入成長）
    vacation: null,         // 休假中：{ since }
    lastActiveAt: origin,   // 玩家最後一次開著遊戲的時間（用來判斷長時間離線）
    layAcc: 0,
    firstEggLaid: false,
    nextId: 1,
    rot: 0,                 // 輪流派工的指標
    trips: [],              // 進行中的覓食趟次
    hunger: { sugar: 0, water: 0 },
    stats: {
      laid: 0, hatched: 0, pupated: 0, eclosed: 0, diedWorkers: 0, diedBrood: 0,
      filled: { sugar: 0, water: 0 }, taken: { sugar: 0, water: 0 }, delivered: { sugar: 0, water: 0 },
      eaten: { sugar: 0, water: 0 }, lost: { sugar: 0, water: 0 },
    },
    milestones: {},
  };
}

export function defaultFeeders() {
  return { sugar: { x: 392, y: 42, dist: null }, water: { x: 402, y: 76, dist: null } };
}

// ---------- 時間 ----------
export const tickTime = (L, k) => L.origin + L.pausedMs + k * TICK_MS;
export const tickAt = (L, now) => Math.floor((now - L.origin - L.pausedMs) / TICK_MS);

function event(save, type, text, t, offline) {
  const ev = { t, type, text };
  if (offline) ev.offline = true;
  save.events.push(ev);
  if (save.events.length > 200) save.events.splice(1, save.events.length - 200);
}

// ---------- 計數與上限 ----------
export function counts(save) {
  let queens = 0; let workers = 0;
  for (const a of save.colony.ants) { if (a.caste === 'queen') queens++; else workers++; }
  let eggs = 0; let larvae = 0; let pupae = 0;
  for (const b of save.colony.brood) { if (b.stage === 'egg') eggs++; else if (b.stage === 'larva') larvae++; else pupae++; }
  return { queens, workers, eggs, larvae, pupae, adults: queens + workers, brood: eggs + larvae + pupae };
}

export const storeCap = (save) => LIFE.storeBase + save.colony.ants.length;

function inTransit(L, kind) {
  let n = 0;
  for (const t of L.trips) if (t.kind === kind) n += t.taken === null ? LIFE.load : t.taken;
  return n;
}

export function spaceFactor(c) {
  const cap = LIFE.nestCapacity;
  return Math.max(0, Math.min(1, (cap - c.workers - 0.5 * c.brood) / (cap * 0.5)));
}

// ---------- 結算 ----------
// 回傳 { ticks, clockBack, vacation }
export function settle(save, now) {
  const L = save.life;
  if (!Number.isFinite(now)) return { ticks: 0, clockBack: false, vacation: false };
  if (L.origin === null || L.origin === undefined) { L.origin = now; L.lastActiveAt = now; }
  const clockBack = now < save.lastSettledAt;
  if (L.vacation) {
    save.lastSettledAt = Math.max(save.lastSettledAt, now);
    return { ticks: 0, clockBack, vacation: true };
  }
  const target = tickAt(L, now);
  let ticks = 0;
  for (let k = L.tick + 1; k <= target; k++) { step(save, k); L.tick = k; ticks++; }
  save.lastSettledAt = Math.max(save.lastSettledAt, now);
  return { ticks, clockBack, vacation: false };
}

// 玩家開著遊戲：記下時間（必須在 settle 之後呼叫，否則會影響離線期間的計算）
export function markActive(save, now) {
  if (Number.isFinite(now) && now > save.life.lastActiveAt) save.life.lastActiveAt = now;
}

function step(save, k) {
  const L = save.life;
  const C = save.colony;
  const dt = LIFE.tick;
  const t = tickTime(L, k);
  const seed = save.colonyId;
  const offline = (t - L.lastActiveAt) / 1000 > LIFE.offlineAfter;
  const eatF = offline ? LIFE.offlineEat : 1;
  const riskF = offline ? LIFE.offlineRisk : 1;
  const away = t - L.lastActiveAt > 60000;
  const store = C.store;
  const S = L.stats;

  // 1. 覓食趟次：到達食物時才從盤子扣（只扣一次），回巢時才放進存糧
  if (L.trips.length) {
    const keep = [];
    for (const tr of L.trips) {
      if (k === tr.dishTick) {
        const key = DISH_KEY[tr.kind];
        const take = Math.min(LIFE.load, save.food[key]);
        save.food[key] = round3(save.food[key] - take);
        tr.taken = take;
        S.taken[tr.kind] = round3(S.taken[tr.kind] + take);
      }
      if (k >= tr.endTick) {
        if (tr.taken > 0) {
          store[tr.kind] = round3(store[tr.kind] + tr.taken);
          S.delivered[tr.kind] = round3(S.delivered[tr.kind] + tr.taken);
          if (!L.milestones.firstDelivery) {
            L.milestones.firstDelivery = t;
            const idx = workerNumber(C, tr.antId);
            event(save, 'delivery', `工蟻${idx ? ` ${idx} 號` : ''}第一次把${KIND_NAME[tr.kind]}搬回巢內`, t, away);
          }
        }
        continue;
      }
      keep.push(tr);
    }
    L.trips = keep;
  }

  let c = counts(save);

  // 2. 蟻后產卵：建群後 3～5 分鐘產下第一顆，之後依速度累積；缺糖或空間不足時變慢
  const firstEgg = between(LIFE.firstEgg, rand(seed, 'first-egg'));
  if (k * dt >= firstEgg) {
    if (!L.firstEggLaid) {
      L.firstEggLaid = true;
      layEgg(save, t, away);
    } else {
      // 缺糖時產卵變慢，缺糖超過 1 小時停止產卵（避免幼蟲越堆越多）
      const fed = L.hunger.sugar > 3600 ? 0 : L.hunger.sugar > 0 ? 0.3 : 1;
      const sf = spaceFactor(c);
      if (sf < 1 && !L.milestones.space) {
        L.milestones.space = t;
        event(save, 'space', '試管空間快滿了，蟻后產卵變慢（之後可以搬進較大的巢）', t, away);
      }
      L.layAcc = round3(L.layAcc + LIFE.layPerHour * fed * sf * dt / 3600);
      while (L.layAcc >= 1) { L.layAcc = round3(L.layAcc - 1); layEgg(save, t, away); }
    }
  }

  // 3. 卵、幼蟲、蛹發育。幼蟲要吃糖才會長，挨餓太久可能死亡
  if (C.brood.length) {
    const next = [];
    for (const b of C.brood) {
      if (b.stage === 'larva') {
        const need = round3(LIFE.eat.larva.sugar * dt / 3600 * eatF);
        if (store.sugar >= need) {
          store.sugar = round3(store.sugar - need);
          S.eaten.sugar = round3(S.eaten.sugar + need);
          const w = round3(Math.min(store.water, LIFE.eat.larva.water * dt / 3600 * eatF));
          store.water = round3(store.water - w);
          S.eaten.water = round3(S.eaten.water + w);
          b.hungry = 0;
          b.age += dt;
        } else {
          b.hungry += dt;
          if (b.hungry > LIFE.larvaStarveDie && rand(seed, 'larva-die', b.id, k) < LIFE.dieChancePerHour * riskF * dt / 3600) {
            S.diedBrood++;
            event(save, 'death', '一隻幼蟲因為長時間沒有食物而死亡', t, away);
            continue;
          }
        }
      } else {
        b.age += dt;
      }
      if (b.age >= b.dur) {
        if (b.stage === 'egg') {
          b.stage = 'larva'; b.age = 0; b.dur = Math.round(between(LIFE.larva, rand(seed, 'larva', b.id)));
          S.hatched++;
          if (!L.milestones.firstLarva) { L.milestones.firstLarva = t; event(save, 'larva', '第一批卵孵化成幼蟲，工蟻開始餵食', t, away); }
        } else if (b.stage === 'larva') {
          b.stage = 'pupa'; b.age = 0; b.dur = Math.round(between(LIFE.pupa, rand(seed, 'pupa', b.id)));
          S.pupated++;
          if (!L.milestones.firstPupa) { L.milestones.firstPupa = t; event(save, 'pupa', '第一隻幼蟲吐絲結繭，進入蛹期', t, away); }
        } else {
          eclose(save, b, t, away);
          continue;
        }
      }
      next.push(b);
    }
    C.brood = next;
    c = counts(save);
  }

  // 4. 成蟲吃存糧；不夠時累積飢餓時間，太久可能死亡（不會少於核心族群）
  for (const kind of KINDS) {
    const need = round3((c.workers * LIFE.eat.worker[kind] + c.queens * LIFE.eat.queen[kind]) * dt / 3600 * eatF);
    const got = round3(Math.min(store[kind], need));
    store[kind] = round3(store[kind] - got);
    S.eaten[kind] = round3(S.eaten[kind] + got);
    L.hunger[kind] = got + 1e-9 < need ? L.hunger[kind] + dt : 0;
  }
  if (Math.max(L.hunger.sugar, L.hunger.water) > LIFE.adultStarveDie && c.workers > LIFE.coreWorkers) {
    const p = LIFE.dieChancePerHour * riskF * dt / 3600;
    const workers = C.ants.filter((a) => a.caste === 'worker');
    // 由最年輕的開始檢查，核心的 5 隻創始工蟻最後才會受影響
    for (let i = workers.length - 1; i >= 0 && counts(save).workers > LIFE.coreWorkers; i--) {
      if (rand(seed, 'worker-die', workers[i].id, k) < p) removeWorker(save, workers[i].id, t, away);
    }
  }

  // 5. 派工蟻外出覓食：存糧未滿、盤子有東西時才出門
  startTrips(save, k, t);
}

function workerNumber(C, id) {
  const ws = C.ants.filter((a) => a.caste === 'worker');
  const i = ws.findIndex((a) => a.id === id);
  return i >= 0 ? i + 1 : 0;
}

function layEgg(save, t, away) {
  const L = save.life;
  const id = 'b' + L.nextId++;
  save.colony.brood.push({ id, stage: 'egg', age: 0, dur: Math.round(between(LIFE.egg, rand(save.colonyId, 'egg', id))), hungry: 0 });
  L.stats.laid++;
  if (!L.milestones.firstEgg) { L.milestones.firstEgg = t; event(save, 'egg', '蟻后產下第一顆卵', t, away); }
}

function eclose(save, b, t, away) {
  const C = save.colony; const L = save.life; const seed = save.colonyId;
  const ids = new Set(C.ants.map((a) => a.id));
  let id = 'ant-' + fnv1a(seed + '|ant|' + b.id).slice(0, 8) + b.id.slice(1);
  while (ids.has(id)) id += 'x';
  const sp = [WORLD.tube.wetCottonEnd + 20, WORLD.tube.cy + 2];   // 卵堆旁（與 geometry.js 的 spawn 相同）
  C.ants.push({
    id, caste: 'worker',
    size: Math.round(between(LIFE.workerSize, rand(seed, 'size', b.id)) * 10) / 10,
    x: Math.round((sp[0] + (rand(seed, 'sx', b.id) - 0.5) * 6) * 100) / 100,
    y: Math.round((sp[1] + (rand(seed, 'sy', b.id) - 0.5) * 3) * 100) / 100,
    a: Math.round((rand(seed, 'sa', b.id) * 2 - 1) * Math.PI * 100) / 100,
    born: t,
  });
  L.stats.eclosed++;
  const w = counts(save).workers;
  if (!L.milestones.firstWorker) L.milestones.firstWorker = t;
  event(save, 'worker', `新工蟻羽化，工蟻增加到 ${w} 隻`, t, away);
  if (w >= 20 && !L.milestones.reached20) { L.milestones.reached20 = t; event(save, 'milestone', '工蟻達到 20 隻（第 5 天會開放搬家）', t, away); }
}

function removeWorker(save, id, t, away) {
  const L = save.life;
  for (const tr of L.trips) if (tr.antId === id && tr.taken > 0) L.stats.lost[tr.kind] = round3(L.stats.lost[tr.kind] + tr.taken);
  L.trips = L.trips.filter((tr) => tr.antId !== id);
  save.colony.ants = save.colony.ants.filter((a) => a.id !== id);
  L.stats.diedWorkers++;
  event(save, 'death', '一隻工蟻因為長時間缺乏食物或飲水而死亡', t, away);
}

function startTrips(save, k, t) {
  const L = save.life; const C = save.colony;
  const workers = C.ants.filter((a) => a.caste === 'worker');
  const max = Math.max(1, Math.floor(workers.length * LIFE.forageShare));
  if (L.trips.length >= max) return;
  const busy = new Set(L.trips.map((tr) => tr.antId));
  const ready = workers.filter((a) => !busy.has(a.id) && (!a.born || t - a.born >= LIFE.matureAfter * 1000));
  if (!ready.length) return;
  const cap = storeCap(save);
  while (L.trips.length < max && ready.length) {
    // 優先補比較缺的那一種
    let pick = null; let best = Infinity;
    for (const kind of KINDS) {
      if (save.food[DISH_KEY[kind]] <= 0) continue;
      const have = C.store[kind] + inTransit(L, kind);
      if (have + LIFE.load > cap) continue;
      const ratio = have / cap;
      if (ratio < best) { best = ratio; pick = kind; }
    }
    if (!pick) return;
    const ant = ready.splice(L.rot % ready.length, 1)[0];
    L.rot++;
    const dist = (save.feeders[pick] && save.feeders[pick].dist) || 150;
    const out = Math.max(1, Math.ceil(dist / LIFE.tripSpeed / LIFE.tick));
    L.trips.push({ antId: ant.id, kind: pick, startTick: k, dishTick: k + out, endTick: k + out + LIFE.drinkTicks + out, taken: null });
  }
}

// ---------- 玩家操作（呼叫前先 settle 到當下） ----------
// 加滿：重複點也只會補到滿，不會疊加
export function fillDish(save, kind) {
  const key = DISH_KEY[kind];
  const add = round3(Math.max(0, LIFE.dishCapacity - save.food[key]));
  if (add <= 0) return 0;
  save.food[key] = LIFE.dishCapacity;
  save.life.stats.filled[kind] = round3(save.life.stats.filled[kind] + add);
  return add;
}

export function moveFeeder(save, kind, x, y, dist) {
  save.feeders[kind] = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, dist: dist === null ? null : Math.round(dist * 10) / 10 };
}

export function startVacation(save, now) {
  settle(save, now);
  if (save.life.vacation) return false;
  save.life.vacation = { since: now };
  event(save, 'vacation', '開始休假：成長、消耗與事件暫停', now, false);
  return true;
}

export function endVacation(save, now) {
  const L = save.life;
  if (!L.vacation) return false;
  const paused = Math.max(0, now - L.vacation.since);
  // 休假期間不補算；若時鐘倒退，等時間追上才繼續
  L.pausedMs += paused;
  L.vacation = null;
  L.lastActiveAt = Math.max(L.lastActiveAt, now);
  save.lastSettledAt = Math.max(save.lastSettledAt, now);
  event(save, 'vacation', `結束休假（暫停了 ${fmtDur(paused / 1000)}，不補算）`, now, false);
  return true;
}

// ---------- 畫面用 ----------
// 覓食趟次目前的階段：out（前往食物）／drink（取食）／back（搬回）
export function tripPhase(save, trip, now) {
  const L = save.life;
  const f = (now - L.origin - L.pausedMs) / TICK_MS;
  if (f < trip.dishTick) return 'out';
  if (f < trip.dishTick + LIFE.drinkTicks) return 'drink';
  return 'back';
}

export function needs(save) {
  const out = [];
  const L = save.life; const c = counts(save);
  if (save.food.sugarWater <= 0) out.push({ key: 'sugar-dish', level: 'bad', text: '糖水盤空了', where: 'feed' });
  else if (save.food.sugarWater < LIFE.dishCapacity * 0.2) out.push({ key: 'sugar-dish', level: 'warn', text: '糖水盤快空了', where: 'feed' });
  if (save.food.water <= 0) out.push({ key: 'water-dish', level: 'bad', text: '飲水盤空了', where: 'feed' });
  else if (save.food.water < LIFE.dishCapacity * 0.2) out.push({ key: 'water-dish', level: 'warn', text: '飲水盤快空了', where: 'feed' });
  if (L.hunger.sugar > 0) out.push({ key: 'hungry', level: 'bad', text: '巢內沒有糖了，幼蟲停止發育', where: 'feed' });
  if (L.hunger.water > 0) out.push({ key: 'thirsty', level: 'bad', text: '巢內沒有水了', where: 'feed' });
  if (spaceFactor(c) < 1) out.push({ key: 'space', level: 'warn', text: '試管空間快滿了', where: 'colony' });
  return out;
}

export function hourlyUse(save) {
  const c = counts(save);
  return {
    sugar: round3(c.workers * LIFE.eat.worker.sugar + c.queens * LIFE.eat.queen.sugar + c.larvae * LIFE.eat.larva.sugar),
    water: round3(c.workers * LIFE.eat.worker.water + c.queens * LIFE.eat.queen.water + c.larvae * LIFE.eat.larva.water),
  };
}

// 下一隻工蟻大約多久後羽化（秒）；沒有蛹時回傳 null
export function nextEclosion(save) {
  let best = null;
  for (const b of save.colony.brood) if (b.stage === 'pupa') { const r = b.dur - b.age; if (best === null || r < best) best = r; }
  return best === null ? null : Math.max(0, best);
}

export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.round(sec / 60)} 分鐘`;
  const h = Math.floor(sec / 3600); const m = Math.round((sec % 3600) / 60);
  return m ? `${h} 小時 ${m} 分` : `${h} 小時`;
}
