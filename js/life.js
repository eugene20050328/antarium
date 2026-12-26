// 生命週期、食物、覓食與金幣的結算模型（第 3～5 天）
// ・只依「實際經過時間」以固定步長（LIFE.tick 秒）推進，與動畫幀數無關。
// ・步數以生命週期起點為準對齊，因此一次結算、分段結算、存檔重開後再結算，結果完全相同。
// ・亂數由（族群編號、步數、用途）決定，同一份存檔重算必得同一結果。
// ・時間倒退時不回撥、不重複發放；休假期間不推進。
// 這個檔案不碰畫面與資料庫，可以在測試頁或 Node.js 直接執行。
import { SECOND, LIFE, NESTS, ECON, HUNT, preyOf, ANNEX, PACE, LEAF, REFUSE, YARD, dishOf } from './config.js';
import { SITES, siteInfo, siteOf, nestAt, tubeClear, tubeOut } from './geometry.js';
import { clearAt, retube, settleNew } from './place.js';
import { isGarden, FACING, HOME_BOX, INNER, LEAF_BOX, OUTER, PLACE_NAME, roleName, SIDE_NAME, SLOT, areaOf, isOuter, outerDoor, outerPorts, builtCount, capSoon, isDark, kindOf, leafCap, nestCap, nestOf, openDoors, placed, planDoor, planLeaf, refOf, roomRole, siteNest, touching, turnNest, unfinished } from './leafnest.js';
import { addCrumbs, addWaste, dropCocoon, moveHeap, tidyAway, wasteCount } from './refuse.js';
import { farewell, watch } from './journal.js';
import { FLOORS, PROPS, addToPlan, moveYard, newYard, useYard, yardPrice } from './yard.js';
import { fnv1a, newAntId } from './util.js';
import { casteOf, forager, isAtta, speciesOf } from './species.js';

const TICK_MS = LIFE.tick * 1000;
const KINDS = ['sugar', 'water'];
const DISH_KEY = { sugar: 'sugarWater', water: 'water' };
export const KIND_NAME = { sugar: '糖水', water: '飲水' };
// 這一種螞蟻的食物怎麼叫：糖水盤／枝條
export const kindName = (save, kind) => (kind === 'sugar' ? speciesOf(save).food : KIND_NAME.water);
export const dishName = (save, kind) => (kind === 'sugar' ? speciesOf(save).foodDish : '飲水盤');
export const unitOf = (save, kind) => (kind === 'sugar' ? speciesOf(save).unit : '滴');
// 新工蟻多大。切葉蟻分三種體型，兵蟻要等族群夠大
function newSize(save, id) {
  const P = speciesOf(save); const seed = save.colonyId; if (!P.size) return Math.round(between(LIFE.workerSize, rand(seed, 'size', id)) * 10) / 10;
  // 多攪一次：編號只差一號時也要夠亂，不然有的窩一直沒有兵蟻
  const u = rand(rand(seed, 'caste', id), id, 'mix'); const k = u < P.share.minim ? 'minim' : u > 1 - P.share.major && counts(save).workers >= P.majorFrom ? 'major' : 'media'; return Math.round(between(P.size[k], rand(seed, 'size', id)) * 10) / 10;
}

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
      hunts: { won: 0, removed: 0, meat: 0, lost: 0 },
    },
    milestones: {},
    diary: [],              // 每天一筆：[第幾天, 蟻后以外的成蟲, 卵, 幼蟲, 蛹, 累計羽化, 累計死亡, 縫好幾間]。給之後的飼養手札用
  };
}

export function defaultFeeders() {
  return { sugar: { x: 392, y: 42, dist: null }, water: { x: 402, y: 76, dist: null } };
}

export function newEconomy(coins = 0) {
  return {
    coins,                                                   // 整數。永遠等於 earned 合計 − spent 合計
    earned: { delivery: 0, egg: 0, meat: 0, backpay: coins },
    spent: { sugar: 0, water: 0, worker: 0, nest: 0, prey: 0 },
    aidTick: { sugar: null, water: null },                   // 上次領急難補給的步數
  };
}
const earn = (save, key, n) => { if (n > 0) { save.economy.coins += n; save.economy.earned[key] += n; } };
const spend = (save, key, n) => { save.economy.coins -= n; save.economy.spent[key] += n; };

// ---------- 時間 ----------
export const tickTime = (L, k) => L.origin + L.pausedMs + k * TICK_MS;
export const tickAt = (L, now) => Math.floor((now - L.origin - L.pausedMs) / TICK_MS);

function event(save, type, text, t, offline) {
  const ev = { t, type, text };
  if (offline) ev.offline = true;
  save.events.push(ev); watch(save, type, text, t, !!offline);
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

// 目前住處可容納的工蟻數（搬家中以新巢計算）
export const nestType = (save) => (save.move ? save.move.type : save.colony.nest.type);
// 有石膏巢時，要等探路的工蟻回來通知（annex.open）才算進可用空間
export const annexOpen = (save) => !!(save.annex && save.annex.open);
// 葉巢能住多少看縫好幾間；全部搬過去之前，以舊的巢和葉巢較大的那個計算
export const nestCapacity = (save) => Math.max(NESTS[nestType(save)].capacity + (annexOpen(save) ? NESTS[save.annex.type].capacity : 0), save.leaf ? leafCap(save.leaf) : 0);
export const nestName = (save) => (annexOpen(save) ? '兩座巢' : isAtta(save) ? NESTS.soil.name : NESTS[nestType(save)].name);
// 蟻后產卵時看的空間：葉巢會自己越縫越大，所以把接下來兩間也算進去
const growCap = (save) => (save.leaf ? Math.max(nestCapacity(save), capSoon(save.leaf)) : nestCapacity(save));
// 食物盤容量：基本 60 滴；工蟻多了就能多放一些（每隻兩滴），否則大族群一下就搬光。大餵食區的碗和小水池裝得更多
export const dishCap = (save, kind) => Math.round((dishOf(save.feeders && save.feeders[kind]).cap || 1) * Math.max(LIFE.dishCapacity, Math.ceil((save.colony.ants.length - 1) / 10) * 10 * LIFE.dishPerAnt));

// 目前的成長速度：PACE 裡符合的最後一列
export const paceOf = (workers) => PACE.reduce((a, q) => (workers >= q.from ? q : a));

// 快住滿：八成五以上才提醒，不透露產卵從什麼時候開始變少
// 葉巢還有房間可以縫的時候不提醒，工蟻會自己接著縫
export const crowded = (save) => (!save.leaf || !unfinished(save.leaf)) && counts(save).workers >= nestCapacity(save) * 0.85;

export function spaceFactor(c, cap) {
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
      if (k >= tr.endTick && tr.taken > 0 && !offline && save.hunt && save.hunt.roles[tr.antId] && (tr.late || 0) < LIFE.lateMax) { tr.late = (tr.late || 0) + 1; tr.endTick = k + 2; }
      if (k >= tr.endTick) {
        if (tr.taken > 0) {
          store[tr.kind] = round3(store[tr.kind] + tr.taken);
          S.delivered[tr.kind] = round3(S.delivered[tr.kind] + tr.taken);
          earn(save, 'delivery', Math.floor(ECON.income.delivery * Math.min(1, tr.taken / LIFE.load) + 1e-9));
          if (!L.milestones.firstDelivery) {
            L.milestones.firstDelivery = t;
            const idx = workerNumber(C, tr.antId);
            event(save, 'delivery', `工蟻${idx ? ` ${idx} 號` : ''}第一次把${kindName(save, tr.kind)}搬回巢內`, t, away);
          }
        }
        continue;
      }
      keep.push(tr);
    }
    L.trips = keep;
  }

  // 補購的工蟻適應完成
  let settled = 0;
  for (const a of C.ants) if (a.adaptTick && k >= a.adaptTick) { delete a.adaptTick; settled++; }
  if (settled) event(save, 'adapted', `${settled} 隻補購的工蟻適應完成，開始工作`, t, away);

  let c = counts(save);

  // 2. 蟻后產卵：建群後 3～5 分鐘產下第一顆，之後依速度累積；缺糖或空間不足時變慢
  const firstEgg = between(LIFE.firstEgg, rand(seed, 'first-egg'));
  // 搬家途中蟻后不在巢裡時不產卵
  const queenAway = (!!save.move && siteOf(queenOf(save).x) === 'between') || (!!save.leaf && save.leaf.go && !away);
  if (k * dt >= firstEgg && !queenAway) {
    if (!L.firstEggLaid) {
      L.firstEggLaid = true;
      layEgg(save, t, away);
    } else {
      // 缺糖時產卵變慢，缺糖超過 1 小時停止產卵（避免幼蟲越堆越多）
      const fed = L.hunger.sugar > 3600 ? 0 : L.hunger.sugar > 0 ? 0.3 : 1;
      let sf = spaceFactor(c, growCap(save)); let silk = false;
      if (save.leaf && unfinished(save.leaf) && c.eggs + c.larvae < 5) { sf = 1; silk = c.eggs + c.larvae < 3; }   // 葉巢還沒縫完：再擠也留幾隻幼蟲吐絲；快沒有時先多產幾顆
      const mark = nestType(save) === 'test-tube' ? 'space' : save.leaf ? 'space-leaf' + placed(save.leaf).length : annexOpen(save) ? 'space-duo' : 'space-' + nestType(save);
      if (!L.milestones[mark] && crowded(save)) {
        L.milestones[mark] = t;
        event(save, 'space', `${nestName(save)}快住滿了${save.leaf && placed(save.leaf).length > 3 ? '' : save.leaf ? `，可以再買一座${isAtta(save) ? NESTS.soil.name : '葉巢'}` : '，可以買一座葉巢'}`, t, away);
      }
      L.layAcc = round3(L.layAcc + LIFE.layPerHour * (silk ? 1 : paceOf(c.workers).rate) * fed * sf * dt / 3600);
      while (L.layAcc >= 1) { L.layAcc = round3(L.layAcc - 1); layEgg(save, t, away); }
    }
  }

  // 3. 卵、幼蟲、蛹發育。幼蟲要吃糖才會長，挨餓太久可能死亡
  if (C.brood.length) {
    const next = []; let hadMeat = store.protein > 0;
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
          // 有獵物的蛋白質可吃時長得快一點
          const meat = LIFE.eat.larva.protein * dt / 3600 * eatF;
          if (store.protein >= meat) { store.protein = round3(store.protein - meat); b.age += dt * LIFE.proteinBoost; addCrumbs(save, meat, t); } else if (store.protein > 0) store.protein = 0;   // 剩下的渣不夠一口
          if (hadMeat && store.protein <= 0) { hadMeat = false; event(save, 'protein', '蛋白質吃完了，該補充獵物了', t, away); }
        } else {
          b.hungry += dt;
          if (b.hungry > LIFE.larvaStarveDie && rand(seed, 'larva-die', b.id, k) < LIFE.dieChancePerHour * riskF * dt / 3600) {
            S.diedBrood++;
            event(save, 'death', '一隻幼蟲因為長時間沒有食物而死亡', t, away);
            forgetBrood(save, b.id);
            continue;
          }
        }
      } else {
        b.age += dt;
      }
      if (b.age >= b.dur) {
        if (b.stage === 'egg') {
          b.stage = 'larva'; b.age = 0; b.dur = Math.round(between(LIFE.larva, rand(seed, 'larva', b.id)) / (b.pace || 1));
          S.hatched++;
          if (!L.milestones.firstLarva) { L.milestones.firstLarva = t; event(save, 'larva', '第一批卵孵化成幼蟲，工蟻開始餵食', t, away); }
        } else if (b.stage === 'larva') {
          b.stage = 'pupa'; b.age = 0; b.dur = Math.round(between(LIFE.pupa, rand(seed, 'pupa', b.id)) / (b.pace || 1));
          S.pupated++;
          if (!L.milestones.firstPupa) { L.milestones.firstPupa = t; event(save, 'pupa', '第一隻幼蟲吐絲結繭，進入蛹期', t, away); }
        } else {
          eclose(save, b, t, away);
          forgetBrood(save, b.id);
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

  // 空繭、獵物殼和屍體：離開畫面時視為慢慢搬好了
  if (away && save.refuse.items.length) tidyAway(save, t);

  // 5. 縫葉巢
  if (save.leaf) sew(save, t, away);
  if (k % DAY_TICKS === 0) writeDiary(save, k / DAY_TICKS);

  // 6. 派工蟻外出覓食：存糧未滿、盤子有東西時才出門
  startTrips(save, k, t);
}

// 每過 24 小時（休假不算）記一筆數量。留最近兩年，更早的每七天留一筆，存檔才不會越來越大
const DAY_TICKS = 86400 / LIFE.tick; const DIARY_MAX = 730;
function writeDiary(save, day) {
  const L = save.life; const c = counts(save); const D = L.diary;
  D.push([day, c.workers, c.eggs, c.larvae, c.pupae, L.stats.eclosed, L.stats.diedWorkers, save.leaf ? builtCount(save.leaf) : 0]);
  if (D.length > DIARY_MAX) { const i = D.findIndex((q) => q[0] % 7 !== 0 && q[0] < day - 30); if (i >= 0) D.splice(i, 1); else D.shift(); }
}

function workerNumber(C, id) {
  const ws = C.ants.filter((a) => a.caste === 'worker');
  const i = ws.findIndex((a) => a.id === id);
  return i >= 0 ? i + 1 : 0;
}

export const queenOf = (save) => save.colony.ants.find((a) => a.caste === 'queen');

// 卵、幼蟲或蛹不存在了（羽化或死亡）：從搬家紀錄移除
function forgetBrood(save, id) {
  for (const [ant, q] of Object.entries(save.tend.carry)) if (q.b === id) delete save.tend.carry[ant];
  const mv = save.move;
  if (!mv) return;
  mv.placed = mv.placed.filter((x) => x !== id);
  delete mv.loose[id];
  for (const ant of Object.keys(mv.carry)) if (mv.carry[ant] === id) delete mv.carry[ant];
}

// 新工蟻羽化的位置：跟著牠的繭在哪裡
function spawnPoint(save, b) {
  const mv = save.move; const broodId = b.id;
  if (!mv) {
    const by = Object.keys(save.tend.carry).find((k) => save.tend.carry[k].b === broodId);
    const c = by && save.colony.ants.find((q) => q.id === by);
    if (c) return [c.x, c.y];
    if (b.drop) return b.drop;
    if (b.at) return siteInfo(save, b.at).spawn;
  }
  if (!mv) return save.colony.nest.type === 'acrylic' ? SITES.nest.spawn : SITES.old.spawn;
  if (mv.placed.includes(broodId)) return SITES.nest.spawn;
  const carrier = Object.keys(mv.carry).find((k) => mv.carry[k] === broodId);
  const a = carrier && save.colony.ants.find((q) => q.id === carrier);
  if (a) return [a.x, a.y];
  return mv.loose[broodId] || SITES.old.spawn;
}

function layEgg(save, t, away) {
  const L = save.life;
  const id = 'b' + L.nextId++;
  const { rate } = paceOf(counts(save).workers);
  // pace：這顆從產下到羽化都用同一個速度（1 倍時不記，和舊存檔相同）
  save.colony.brood.push({ id, stage: 'egg', age: 0, dur: Math.round(between(LIFE.egg, rand(save.colonyId, 'egg', id)) / rate), hungry: 0, ...(rate < 1 ? { pace: rate } : {}), ...(save.leaf && save.leaf.queen !== null ? { at: 'L' + (save.leaf.go ? save.leaf.next : save.leaf.queen) } : {}) });   // 蟻后住在葉巢時，卵就產在她的房間
  L.stats.laid++;
  earn(save, 'egg', ECON.income.egg);
  if (save.move && siteOf(queenOf(save).x) === 'nest') save.move.placed.push(id);   // 蟻后已在新巢，卵就產在新巢
  if (!L.milestones.firstEgg) { L.milestones.firstEgg = t; event(save, 'egg', '蟻后產下第一顆卵', t, away); }
}

function eclose(save, b, t, away) {
  const C = save.colony; const L = save.life; const seed = save.colonyId;
  const ids = new Set(C.ants.map((a) => a.id));
  let id = 'ant-' + fnv1a(seed + '|ant|' + b.id).slice(0, 8) + b.id.slice(1);
  while (ids.has(id)) id += 'x';
  const sp = spawnPoint(save, b); dropCocoon(save, b, sp, t);
  C.ants.push({
    id, caste: 'worker',
    size: newSize(save, b.id),
    x: Math.round((sp[0] + (rand(seed, 'sx', b.id) - 0.5) * 6) * 100) / 100,
    y: Math.round((sp[1] + (rand(seed, 'sy', b.id) - 0.5) * 3) * 100) / 100,
    a: Math.round((rand(seed, 'sa', b.id) * 2 - 1) * Math.PI * 100) / 100,
    born: t,
    ...(b.at === 'annex' ? { base: 'annex' } : {}),      // 在石膏巢羽化的就住在石膏巢
    ...(b.at && b.at[0] === 'L' && C.nest.type !== 'leaf' ? { base: 'leaf' } : {}),
  });
  L.stats.eclosed++;
  const w = counts(save).workers;
  if (!L.milestones.firstWorker) L.milestones.firstWorker = t;
  event(save, 'worker', `新工蟻羽化，工蟻增加到 ${w} 隻`, t, away);
  if (!L.milestones.firstMajor && isAtta(save) && casteOf(C.ants[C.ants.length - 1]) === 'major') { L.milestones.firstMajor = t; event(save, 'milestone', '第一隻兵蟻出生', t, away); }
  if (w >= 20 && !L.milestones.reached20) { L.milestones.reached20 = t; event(save, 'milestone', save.leaf ? '工蟻達到 20 隻' : '工蟻達到 20 隻，可以買第一座葉巢了', t, away); }
}

export function removeWorker(save, id, t, away, text = '一隻工蟻因為長時間缺乏食物或飲水而死亡') {
  const L = save.life;
  for (const tr of L.trips) if (tr.antId === id && tr.taken > 0) L.stats.lost[tr.kind] = round3(L.stats.lost[tr.kind] + tr.taken);
  L.trips = L.trips.filter((tr) => tr.antId !== id);
  const mv = save.move; const dead = save.colony.ants.find((a) => a.id === id);
  if (mv && mv.carry[id]) { mv.loose[mv.carry[id]] = [round3(dead.x), round3(dead.y)]; delete mv.carry[id]; }   // 搬運中的卵留在原地，等別隻來搬
  if (mv && mv.scouts) { delete mv.scouts[id]; mv.told = mv.told.filter((x) => x !== id); if (mv.escort) mv.escort = mv.escort.filter((x) => x !== id); }
  if (save.annex) delete save.annex.scouts[id];
  if (save.leaf) save.leaf.escort = save.leaf.escort.filter((x) => x !== id);
  const load = save.tend.carry[id];
  if (load) { const b = save.colony.brood.find((q) => q.id === load.b); if (b) b.drop = [round3(dead.x), round3(dead.y)]; delete save.tend.carry[id]; }   // 幼蟲或蛹留在原地，等別隻來搬
  farewell(save, id, workerNumber(save.colony, id), t, text); save.colony.ants = save.colony.ants.filter((a) => a.id !== id); addWaste(save, 'ant', dead.x, dead.y, t, { r: dead.a, L: dead.size });
  L.stats.diedWorkers++;
  if (save.hunt) { const q = save.hunt.roles[id]; if (q && q.r === 'carry') save.hunt.dropped++; delete save.hunt.roles[id]; }
  event(save, 'death', text, t, away);
}

function startTrips(save, k, t) {
  const L = save.life; const C = save.colony;
  const workers = C.ants.filter((a) => a.caste === 'worker');
  const max = Math.min(LIFE.forageMax, Math.max(1, Math.floor(workers.length * LIFE.forageShare)));
  if (L.trips.length >= max) return;
  const busy = new Set(L.trips.map((tr) => tr.antId));
  if (save.move) for (const id of Object.keys(save.move.carry)) busy.add(id);   // 正在搬卵的不派去覓食
  if (save.move) for (const id of [...Object.keys(save.move.scouts || {}).filter((k) => save.move.scouts[k].s !== 'home'), ...(save.move.escort || [])]) busy.add(id);   // 探路與陪蟻后的也不派
  if (save.hunt) for (const id of Object.keys(save.hunt.roles)) busy.add(id);        // 參與狩獵的也不派
  for (const id of nestBusy(save)) busy.add(id);                                    // 探路與搬幼蟲、蛹的也不派
  let ready = workers.filter((a) => !busy.has(a.id) && !a.adaptTick && (!a.born || t - a.born >= LIFE.matureAfter * 1000));
  // 覓食由住在壓克力巢（離出口近）的工蟻負責，真的沒有人手才派石膏巢的
  if (save.annex) { const near = ready.filter((a) => a.base !== 'annex'); if (near.length) ready = near; }
  if (isAtta(save)) { const cut = ready.filter((a) => forager(save, a)); ready = cut.length ? cut : ready.filter((a) => a.size < 8); }      // 中型的出門剪葉子，微型的留在蘑菇田，兵蟻守門
  if (!ready.length) return;
  const cap = storeCap(save);
  let started = 0;
  while (L.trips.length < max && ready.length && started < LIFE.startPerTick) {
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
    started++;
    L.trips.push({ antId: ant.id, kind: pick, startTick: k, dishTick: k + out, endTick: k + out + LIFE.drinkTicks + out, taken: null });
  }
}

// ---------- 玩家操作（呼叫前先 settle 到當下） ----------
// 補充報價：{ add 補多少滴, cost 金幣, full 能不能補滿, aid 是否為免費的急難補給 }
export function fillQuote(save, kind) {
  const price = ECON.price[kind]; const E = save.economy;
  const have = save.food[DISH_KEY[kind]];
  const room = round3(Math.max(0, dishCap(save, kind) - have));
  if (room <= 0) return { add: 0, cost: 0, full: true, aid: false };
  const last = E.aidTick[kind];
  if (have < ECON.aid.whenBelow && E.coins < price * 10 && (last === null || save.life.tick - last >= ECON.aid.cooldown / LIFE.tick)) {
    return { add: ECON.aid.drops, cost: 0, full: false, aid: true };
  }
  const cost = Math.ceil(room * price - 1e-9);
  if (cost <= E.coins) return { add: room, cost, full: true, aid: false };
  const part = Math.min(room, Math.floor(E.coins / price));
  return { add: part, cost: part * price, full: false, aid: false };
}

// 補充：重複點也只會補到滿，不會疊加、不會重複扣款。回傳報價（add = 0 表示沒有補）
export function fillDish(save, kind) {
  const key = DISH_KEY[kind];
  const q = fillQuote(save, kind);
  if (q.add <= 0) return q;
  save.food[key] = q.full ? dishCap(save, kind) : round3(save.food[key] + q.add);
  save.life.stats.filled[kind] = round3(save.life.stats.filled[kind] + q.add);
  if (q.aid) save.economy.aidTick[kind] = save.life.tick; else spend(save, kind, q.cost);
  return q;
}

// ---------- 補購工蟻與搬家門檻 ----------
export function workforce(save) {
  let adapted = 0; let adapting = 0; let next = null;
  for (const a of save.colony.ants) if (a.caste === 'worker') {
    if (a.adaptTick) { adapting++; if (next === null || a.adaptTick < next) next = a.adaptTick; } else adapted++;
  }
  const need = ECON.moveWorkers;
  return {
    adapted, adapting, need,
    missing: Math.max(0, need - adapted),              // 現在還差幾隻已適應的才能搬
    lack: Math.max(0, need - adapted - adapting),      // 適應中的都算進去後，還要補購幾隻
    nextAdaptSec: next === null ? null : Math.max(0, (next - save.life.tick) * LIFE.tick),
  };
}
export const adaptLeft = (save, ant) => (ant.adaptTick ? Math.max(0, (ant.adaptTick - save.life.tick) * LIFE.tick) : 0);

// 回傳不能購買的原因；可以買則回傳 null
export function buyBlock(save, n) {
  if (!Number.isInteger(n) || n < 1) return '數量不正確';
  if (save.life.vacation) return '休假中不能購買';
  if (save.move || leafMoving(save)) return '搬家中不能購買';
  if (counts(save).workers + n > nestCapacity(save)) return `${nestName(save)}住不下（上限 ${nestCapacity(save)} 隻）`;
  const cost = n * ECON.price.worker;
  if (save.economy.coins < cost) return `金幣不足，還差 ${cost - save.economy.coins}`;
  return null;
}

// spots：放置位置 [[x, y], …]（覓食區內）。成功回傳 true
export function buyWorkers(save, n, now, spots) {
  if (buyBlock(save, n)) return false;
  spend(save, 'worker', n * ECON.price.worker);
  for (let i = 0; i < n; i++) {
    const [x, y] = spots[i % spots.length];
    const id = newAntId();
    save.colony.ants.push({
      id, caste: 'worker', size: Math.round(between(LIFE.workerSize, rand(id, 'size')) * 10) / 10,
      x, y, a: Math.PI, bought: now, adaptTick: save.life.tick + Math.ceil(ECON.adaptSeconds / LIFE.tick),
    });
  }
  event(save, 'buy', `補購 ${n} 隻工蟻（${n * ECON.price.worker} 金幣），適應約 ${fmtDur(ECON.adaptSeconds)}`, now, false);
  return true;
}

// ---------- 狩獵 ----------
export const note = (save, type, text, now) => event(save, type, text, now, false);

// 回傳不能放獵物的原因；可以放則回傳 null
// 族群還不夠大，這一種還沒開放
export const preyLocked = (save, kind) => counts(save).workers < preyOf(kind).need;
export function preyBlock(save, kind = 'mealworm') {
  if (!speciesOf(save).hunts) return `${speciesOf(save).name}不打獵`;
  if (save.hunt) return '一次只能放一隻獵物';
  if (save.move || leafMoving(save)) return '搬家中不能放獵物';
  if (save.life.vacation) return '休假中不能放獵物';
  if (preyLocked(save, kind)) return `族群 ${preyOf(kind).need} 隻以上才開放`;
  const short = preyOf(kind).price - save.economy.coins;
  return short > 0 ? `金幣不足，還差 ${short}` : null;
}

// body：{ seg, heading }，由 hunt.js 的 layPrey 算出
export function placePrey(save, body, now, kind = 'mealworm') {
  const P = preyOf(kind); if (preyBlock(save, kind) || !body || body.seg.length !== P.segs) return false;
  spend(save, 'prey', P.price);
  save.hunt = {
    id: `hunt-${save.life.nextHunt || 1}`, kind, placedAt: now,
    state: 'alive',        // alive 活著｜dead 已制伏、搬運中｜removed 已用鑷子移除、等手上的搬完
    t: 0,                  // 狩獵經過的秒數（暫停、關閉、半速都照實反映在這裡）
    seg: body.seg, heading: body.heading, hp: P.hp, stamina: 1, burst: 0, clamp: 0, clampReady: 0,
    touched: false, found: null, firstGrip: 0, maxGrip: 0, tries: 0, wary: 0, lost: 0,
    meat: [...P.meat], delivered: 0, dropped: 0, taken: 0,
    roles: {},             // 工蟻編號 → { r: 正在做什麼, … }
  };
  save.life.nextHunt = (save.life.nextHunt || 1) + 1;
  event(save, 'hunt', `在覓食區放入一隻${P.name}（${P.price} 金幣）`, now, false);
  return true;
}

// 一份肉放進巢裡
export function storeMeat(save) {
  save.colony.store.protein = round3(save.colony.store.protein + 1);
  earn(save, 'meat', ECON.income.meat);
}

// 用鑷子移除：獵物立刻消失，沒搬走的部分不算食物；已經咬在嘴上的照樣搬回去
export function removePrey(save, now) {
  const H = save.hunt;
  if (!H || H.state === 'removed') return false;
  H.taken = H.meat.reduce((p, q) => p + q, 0);
  H.meat = H.meat.map(() => 0);
  H.clamp = 0; H.burst = 0; delete H.air; delete H.under;
  for (const id of Object.keys(H.roles)) if (H.roles[id].r !== 'carry') delete H.roles[id];
  const wasAlive = H.state === 'alive';
  H.state = 'removed'; H.endedAlive = wasAlive;
  event(save, 'hunt', wasAlive ? `用鑷子移除${preyOf(H.kind).name}，工蟻停止追捕` : `用鑷子移除剩下的${preyOf(H.kind).name}`, now, false);
  if (!Object.keys(H.roles).length) finishHunt(save, now);
  return true;
}

export function finishHunt(save, now) {
  const H = save.hunt; if (!H) return;
  const S = save.life.stats.hunts;
  if (H.state === 'dead') S.won++; else S.removed++;
  S.meat += H.delivered; S.lost += H.lost;
  if (H.state === 'dead' || H.delivered) event(save, 'hunt', `狩獵結束：搬回 ${H.delivered} 份食物${H.lost ? `，損失 ${H.lost} 隻工蟻` : '，沒有損失'}`, now, false);
  // 制伏並分解完的獵物，留下頭和幾片外殼
  if (H.state === 'dead') for (const i of [0, Math.min(4, H.seg.length >> 1), H.seg.length - 1]) addWaste(save, 'husk', H.seg[i][0], H.seg[i][1], now);
  save.hunt = null;
}

// ---------- 第二座巢（石膏巢） ----------
// 正在探路，或正在搬幼蟲、蛹的工蟻
export function nestBusy(save) {
  const sc = save.annex ? save.annex.scouts : {};
  return [...Object.keys(sc).filter((k) => sc[k].s !== 'home'), ...Object.keys(save.tend.carry), ...(save.leaf ? save.leaf.escort : [])];
}

// 回傳不能接第二座巢的原因清單；空陣列代表可以
export function annexBlocks(save, type = 'plaster') {
  if (save.annex) return ['已經接上石膏巢了'];
  if (save.leaf) return ['已經有葉巢了'];
  if (save.move) return ['搬家還沒完成'];
  if (save.colony.nest.type !== 'acrylic') return ['要先搬進透明壓克力巢'];
  const out = [];
  if (save.life.vacation) out.push('休假中不能施工');
  if (save.hunt) out.push('狩獵還沒結束');
  const short = NESTS[type].price - save.economy.coins;
  if (short > 0) out.push(`金幣還差 ${short}`);
  return out;
}

// 付款並接上。扣款與設備紀錄在同一次變更裡完成，之後只看 save.annex，不會再扣款
export function buyAnnex(save, now, type = 'plaster') {
  if (annexBlocks(save, type).length) return false;
  spend(save, 'nest', NESTS[type].price);
  save.annex = {
    type, id: `${type}-1`, boughtAt: now,
    found: null,        // 第一隻探路的工蟻走進石膏巢的時間
    scouts: {},         // 探路的工蟻：編號 → { route, at, s: go｜back｜home }
    open: null,         // 探路的回來通知、開始有工蟻搬過去住的時間
  };
  save.colony.equipment.push({ id: save.annex.id, type, boughtAt: now, price: NESTS[type].price });
  event(save, 'annex', `購買${NESTS[type].name}（${NESTS[type].price} 金幣），接在壓克力巢下方`, now, false);
  return true;
}

// 兩座巢各有多少：依實際位置計算，合計必等於全群
export function annexCensus(save) {
  const mk = () => ({ queens: 0, workers: 0, brood: 0 });
  const out = { nest: mk(), annex: mk(), between: mk() };
  const at = {};
  for (const a of save.colony.ants) { const s = nestAt(a.x, a.y); at[a.id] = s; out[s][a.caste === 'queen' ? 'queens' : 'workers']++; }
  const held = {}; for (const [ant, q] of Object.entries(save.tend.carry)) held[q.b] = at[ant];
  for (const b of save.colony.brood) out[held[b.id] || (b.drop ? nestAt(...b.drop) : b.at === 'annex' ? 'annex' : 'nest')].brood++;
  return out;
}

// 住在石膏巢的工蟻目標數：族群小時少一點，人多了各半
export function annexTarget(save) {
  const n = counts(save).workers;
  const u = Math.max(0, Math.min(1, (n - ANNEX.shareFrom) / (ANNEX.shareTo - ANNEX.shareFrom)));
  return Math.floor(n * (ANNEX.shareMin + (ANNEX.shareMax - ANNEX.shareMin) * u));
}

// ---------- 葉巢 ----------
// 正在搬進葉巢，或蟻后正在換房間
export const leafMoving = (save) => !!save.leaf && (save.leaf.next !== null || (save.leaf.queen !== null && save.colony.nest.type !== 'leaf'));

// 哪幾側還能擺巢。回傳 { n, w, e, s, E, W }：空字串代表可以，其餘是不能的原因
export function sideBlocks(save) {
  const C = save.colony; const used = save.leaf ? placed(save.leaf).map((q) => q.nest.side) : []; const old = C.nest.type !== 'leaf';
  if (save.leaf) useYard(save); const gone = (side) => { const q = save.leaf && placed(save.leaf).find((k) => k.nest.side === side && k.nest.off); return q ? `這座在${PLACE_NAME[side]}` : ''; };
  const why = (side) => (used.includes(side) ? gone(side) || '已經有巢了' : side === 'e' && old && C.nest.type === 'acrylic' ? '壓克力巢在這裡' : side === 'w' && old && tubeOut(save) ? '試管在這裡' : '');
  const out = Object.fromEntries(['n', 'w', 'e', 's'].map((side) => [side, why(side)]));
  // 外側：接在右邊、左邊那一座的外面。土巢只接在餵食區旁邊
  if (isAtta(save)) { out.E = out.W = '土巢只接在餵食區旁'; return out; }
  for (const side of ['E', 'W']) {
    const q = save.leaf && placed(save.leaf).find((x) => x.nest.side === INNER[side]); const name = q ? PLACE_NAME[INNER[side]] : SIDE_NAME[INNER[side]];
    out[side] = used.includes(side) ? '已經有巢了' : !q || old ? `要先有${name}的巢` : q.nest.kind === 'dark' ? `${name}是蟻后巢` : q.nest.out ? `${name}的正在收` : q.nest.built < LEAF.roomsMin ? `${name}的再縫 ${LEAF.roomsMin - q.nest.built} 間` : save.leaf.nests.some((k) => k.off) && !clearAt(save, side) ? '外側沒有空位' : outerPorts(save.leaf, q.n, side).length ? '' : q.nest.built < q.nest.rooms.length ? `${name}的再多縫幾間` : '接不上';
  }
  return out;
}
export const freeSides = (save) => Object.entries(sideBlocks(save)).filter(([, v]) => !v).map(([k]) => k);

// 回傳不能買的原因清單；空陣列代表可以。kind：open 沒有蓋子的葉巢｜dark 有蓋子的蟻后巢
export function leafBlocks(save, kind = 'open') {
  const leaf = save.leaf; const price = NESTS[NEST_TYPE[kind]].price; const out = [];
  if (!leaf) {
    if (kind === 'dark') return ['要先有一座葉巢'];
    if (save.move) return ['搬家還沒完成'];
    if (save.annex && !save.annex.open) out.push('石膏巢還在探路');
  } else {
    if (kind === 'dark' && leaf.nests.some((q) => q.kind === 'dark')) return [leaf.nests.some((q) => q.kind === 'dark' && q.side) ? '已經有蟻后巢了' : '收在倉庫裡，擺出來就好'];
    if (!freeSides(save).length) return [['E', 'W'].every((k) => sideBlocks(save)[k] === '已經有巢了') ? '桌上擺滿了' : '四個方向都擺滿了'];
    if (save.colony.nest.type !== 'leaf') return ['全群住進葉巢後才能買'];
    const first = Math.max(...placed(leaf).filter((q) => q.nest.kind !== 'dark').map((q) => q.nest.built), 0); if (first < LEAF.openFrom) out.push(isAtta(save) ? `土巢再挖 ${LEAF.openFrom - first} 間才能買` : `葉巢再縫 ${LEAF.openFrom - first} 間才能買`);
    if (leaf.nests.some((q) => q.side && !q.built)) out.push(`新的巢還沒${speciesOf(save).make}好第一間`);
    if (leaf.nests.some((q) => q.out)) out.push('正在收一座巢');
  }
  if (save.life.vacation) out.push('休假中不能施工');
  if (save.hunt) out.push('狩獵還沒結束');
  if (!leaf && !isAtta(save)) { const w = workforce(save); if (w.missing > 0) out.push(`已適應的工蟻 ${w.adapted} / ${w.need} 隻`); }
  const short = price - save.economy.coins;
  if (short > 0) out.push(`金幣還差 ${short}`);
  return out;
}

export const SIG = (q) => fnv1a(JSON.stringify([q.side, q.rooms, q.pipes])).slice(0, 8);
// 相鄰的兩座之間找得到位置就接一條短管；兩邊的房間都縫好後就打通
export function arrangeDoors(leaf) {
  if (leaf.nests.some((q) => q.kind === 'soil')) { leaf.doors = []; return; }      // 土巢之間不打通
  const P = placed(leaf); const keep = (leaf.doors || []).filter((d) => { const a = nestOf(leaf, d.a); const b = nestOf(leaf, d.b); return a.side && b.side && a.side + b.side === d.s && touching(a.side, b.side); }); const has = (x, y) => keep.some((d) => { const k = [Math.floor(d.a / SLOT), Math.floor(d.b / SLOT)]; return k.includes(x) && k.includes(y); });
  for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
    if (!touching(P[i].nest.side, P[j].nest.side) || has(P[i].n, P[j].n) || [P[i], P[j]].some((q) => isOuter(q.nest.side) && q.nest.tube)) continue;      // 外側那一座自己有管子的，不再另外打通
    const d = isOuter(P[i].nest.side) ? outerDoor(leaf, P[j].n, P[i].n) : isOuter(P[j].nest.side) ? outerDoor(leaf, P[i].n, P[j].n) : planDoor(leaf, P[i].n, P[j].n); if (d) keep.push({ ...d, s: nestOf(leaf, d.a).side + nestOf(leaf, d.b).side });
  }
  leaf.doors = keep;
}

// 付款並接上空的巢。沒有指定方向時：住試管接在餵食區右邊，右邊有壓克力巢時接在下方
export function buyLeaf(save, now, { kind = 'open', side = null } = {}) {
  if (leafBlocks(save, kind).length) return false;
  const free = freeSides(save); const at = side || (!save.leaf ? (save.colony.nest.type === 'test-tube' ? 'e' : 's') : free[0]); if (!free.includes(at)) return false;
  const type = NEST_TYPE[kind]; const n = save.leaf ? save.leaf.nests.length : 0; const id = `leaf-${n + 1}`;
  useYard(save); const outer = isOuter(at) && outerPorts(save.leaf, placed(save.leaf).find((q) => q.nest.side === INNER[at]).n, at);
  const near = save.leaf && !outer ? placed(save.leaf).filter((q) => touching(q.nest.side, at)).length : 0; let pick = null;
  const make = (seed) => { const { rooms, pipes } = planLeaf(seed, at, kind); const by = outer && placed(save.leaf).find((q) => q.nest.side === INNER[at]).nest.off; const nest = { id, kind, side: at, home: at, ...(outer ? { gate: LEAF_BOX[at].gate[1] } : {}), ...(by ? { off: [...by] } : {}), boughtAt: now, rooms, pipes, sig: '', built: 0, site: true, work: 0, floor: kind !== 'soil', seen: null, out: null }; nest.sig = SIG(nest); return nest; };
  // 外側：先決定從裡面那一座的哪個高度開孔，再排房間
  if (outer) {
    const keep = LEAF_BOX[at].gate[1];
    for (const p of outer.filter((_, i) => i % 3 === 0).slice(0, 8)) { LEAF_BOX[at].gate[1] = p.t; try { const nest = make(`${save.colonyId}#${n}${at}`); if (outerDoor({ nests: [...save.leaf.nests, nest] }, Math.floor(p.R / SLOT), n)) { pick = nest; break; } } catch (err) { /* 這個高度排不下，換下一個 */ } }
    if (!pick) { LEAF_BOX[at].gate[1] = keep; return false; }
  }
  // 這一窩的房間與通道：買下時就定案，之後照著縫。相鄰的巢要接得起來，接不上就換一份配置
  for (let k = 0; k < (outer ? 0 : near ? 6 : 1); k++) {
    const nest = make(n ? `${save.colonyId}#${n}${k ? '.' + k : ''}` : save.colonyId);
    if (!near) { pick = nest; break; }
    const test = { nests: [...save.leaf.nests, nest] }; const links = placed(save.leaf).filter((q) => touching(q.nest.side, at) && planDoor(test, q.n, n)).length;
    if (!pick || links > pick.links) pick = Object.assign(nest, { links }); if (links === near) break;
  }
  delete pick.links;
  spend(save, 'nest', NESTS[type].price);
  if (!save.leaf) {
    save.leaf = {
      nests: [],                                              // 每一座巢。side 是 null 的收在倉庫裡
      doors: [],                                              // 相鄰的巢之間的短管
      on: null,                                               // 正在縫哪一座
      queen: null, next: null, go: false, escort: [],         // 蟻后住在哪一間、正要搬去哪一間、出發了沒、陪同的工蟻（房間代號＝第幾座 × 20 ＋ 第幾間）
      meat: 0,                                                // 已經搬進葉巢的獵物份數（只在搬家時用）
    };
    // 正在搬的幼蟲和蛹先放在原地，等葉巢縫好再直接搬過去
    for (const [ant, q] of Object.entries(save.tend.carry)) { const a = save.colony.ants.find((x) => x.id === ant); const b = save.colony.brood.find((x) => x.id === q.b); if (a && b) b.drop = [round3(a.x), round3(a.y)]; delete save.tend.carry[ant]; }
  }
  save.leaf.nests.push(pick); save.leaf.on = n; useYard(save); arrangeDoors(save.leaf); settleNew(save, n, now); useYard(save);
  save.colony.equipment.push({ id, type, boughtAt: now, price: NESTS[type].price });
  event(save, 'annex', `購買${NESTS[type].name}（${NESTS[type].price} 金幣），接在${outer ? PLACE_NAME[INNER[at]] + '那一座的外側' : '餵食區' + PLACE_NAME[at]}，裡面${kind === 'soil' ? '是一整盒土' : '只有枝條和葉子'}`, now, false);
  return true;
}

// ---------- 倉庫 ----------
// 不能收起來的原因；空陣列代表可以。收起來之前，住在裡面的會先搬到別座
export function storeBlocks(save, n) {
  const leaf = save.leaf; const nest = leaf && leaf.nests[n]; if (!nest || !nest.side) return ['不在桌上'];
  if (nest.out) return ['正在搬出來'];
  if (save.colony.nest.type !== 'leaf' || leaf.next !== null) return ['搬家中'];
  if (leaf.nests.some((q) => q.out)) return ['先等另一座收好'];
  if (placed(leaf).some((q) => q.nest.side === OUTER[nest.side] && !(q.nest.tube && q.nest.tube.to < 0))) return ['外側還接著一座，要先收外側的'];
  const rest = placed(leaf).filter((q) => q.n !== n); if (leaf.nests[0] === nest && nest.kind === 'soil') return ['蟻后的蘑菇田在這裡']; if (!rest.some((q) => q.nest.kind !== 'dark' && q.nest.built)) return ['只剩這一座可以住'];
  const out = []; const left = rest.reduce((k, q) => k + nestCap(q.nest), 0); const w = counts(save).workers; if (left < w) out.push(`別座只住得下 ${left} 隻`);
  if (save.life.vacation) out.push('休假中'); if (save.hunt) out.push('狩獵還沒結束');
  return out;
}
export function storeNest(save, n, now) {
  if (storeBlocks(save, n).length) return false;
  const nest = save.leaf.nests[n]; nest.out = now; if (save.leaf.on === n) save.leaf.on = null;
  event(save, 'move', `要把${PLACE_NAME[nest.side]}的${nestTitle(nest)}收進倉庫，裡面的螞蟻先搬到別座`, now, false); return true;
}
// 裡面都空了：收走。縫好的房間留著，之後擺出來還是原樣
export function finishStore(save, n, now) {
  const leaf = save.leaf; const nest = leaf.nests[n]; const side = nest.side; const at = PLACE_NAME[side]; const off = nest.off; if (off) { for (const r of nest.rooms) r.c = [round3(r.c[0] - off[0]), round3(r.c[1] - off[1])]; if (Number.isFinite(nest.gate)) nest.gate = round3(nest.gate - off[1]); if (nest.turn) { const H = HOME_BOX[side]; for (const r of nest.rooms) r.c = [round3(H.x0 + H.x1 - r.c[0]), round3(H.y0 + H.y1 - r.c[1])]; } delete nest.off; delete nest.tube; delete nest.turn; } nest.side = null; nest.out = null; nest.site = false; nest.floor = false; if (leaf.on === n) leaf.on = null; arrangeDoors(leaf);
  event(save, 'move', `${at}的${nestTitle(nest)}收進倉庫了`, now, false); return off || [0, 0];
}
// 收著的巢可以擺在原來那一側或對面
export const placeSides = (save, n) => {
  const nest = save.leaf.nests[n]; const free = freeSides(save);
  if (isOuter(nest.home)) { const q = free.includes(nest.home) && placed(save.leaf).find((x) => x.nest.side === INNER[nest.home]); return q && outerDoor({ nests: save.leaf.nests.map((x, i) => (i === n ? { ...x, side: x.home, ...(q.nest.off ? { rooms: x.rooms.map((r) => ({ ...r, c: [r.c[0] + q.nest.off[0], r.c[1] + q.nest.off[1]] })), gate: x.gate + q.nest.off[1] } : {}) } : x)) }, q.n, n) ? [nest.home] : []; }
  return [nest.home, FACING[nest.home]].filter((s) => free.includes(s));
};
export function placeBlocks(save, n) {
  const nest = save.leaf && save.leaf.nests[n]; if (!nest || nest.side) return ['不在倉庫裡'];
  if (save.life.vacation) return ['休假中']; if (save.hunt) return ['狩獵還沒結束']; if (save.leaf.nests.some((q) => q.out)) return ['先等另一座收好'];
  return placeSides(save, n).length ? [] : [isOuter(nest.home) ? sideBlocks(save)[nest.home] || '和裡面那座接不上' : `${SIDE_NAME[nest.home]}和${SIDE_NAME[FACING[nest.home]]}都有巢了`];
}
export function placeNest(save, n, side, now) {
  if (placeBlocks(save, n).length || !placeSides(save, n).includes(side)) return false;
  const nest = save.leaf.nests[n]; nest.rooms = turnNest(nest, side); nest.home = side; nest.side = side; useYard(save); nest.sig = SIG(nest); if (!nest.built) { nest.floor = nest.kind !== 'soil'; nest.site = true; nest.work = 0; } if (isOuter(side)) { const by = placed(save.leaf).find((q) => q.nest.side === INNER[side]).nest.off; if (by) { nest.off = [...by]; for (const r of nest.rooms) r.c = [round3(r.c[0] + by[0]), round3(r.c[1] + by[1])]; if (Number.isFinite(nest.gate)) nest.gate = round3(nest.gate + by[1]); useYard(save); } } arrangeDoors(save.leaf); settleNew(save, n, now); useYard(save);
  event(save, 'annex', `從倉庫拿出${nestTitle(nest)}，接在餵食區${PLACE_NAME[nest.side]}`, now, false); return true;
}
// ---------- 第二張桌子 ----------
// 不能買的原因；空陣列代表可以
export function secondBlocks(save) {
  if (isAtta(save) || save.second) return ['已經有了']; if (!save.leaf || save.colony.nest.type !== 'leaf') return ['全群住進葉巢後開放']; const w = counts(save).workers; if (w < SECOND.workers) return [`工蟻 ${SECOND.workers} 隻以上開放`]; const short = SECOND.price - save.economy.coins; return short > 0 ? [`金幣還差 ${short}`] : [];
}
// free：那張桌子原本就在（例如還原了比較舊的備份），接回來不收錢
export function buySecond(save, now, free = false) {
  if (!free && secondBlocks(save).length) return false; if (!free) spend(save, 'nest', SECOND.price); save.second = { species: 'atta-cephalotes', t: now }; event(save, 'annex', free ? '接回第二張桌子：切葉蟻' : `買了第二張桌子，養切葉蟻（${SECOND.price} 金幣）`, now, false); return true;
}
// ---------- 共用的錢包 ----------
// 兩張桌子共用金幣（製作人 12/26 決定）：錢包跟著人走。換桌子時整袋交出去，另一張打開時收下。
// 兩份存檔在不同的資料庫，不能同時寫，所以每一袋有編號：交出去的留底（purse），收下的記下編號（purseIn），中途關掉也不會變少或變多。
export function sendPurse(save, to, k) { const E = save.economy; const n = E.coins; E.coins = 0; E.spent.move = (E.spent.move || 0) + n; save.purse = { k, n, to }; return n; }
// me：這一張是第幾張；other：另一張桌子的存檔（沒有就是 null）。回傳收下多少
export function takePurse(save, me, other) {
  if (other === undefined) return 0;      // 讀不到另一張桌子：先不動，下次再對
  const E = save.economy; let got = 0; const add = (n) => { E.coins += n; E.earned.move = (E.earned.move || 0) + n; got += n; };
  if (save.purse) { if (!other || other.purseIn !== save.purse.k) add(save.purse.n); delete save.purse; }      // 交出去了但對方沒收到（換到一半就關掉）：拿回來
  const p = other && other.purse; if (p && p.to === me && save.purseIn !== p.k) { add(p.n); save.purseIn = p.k; } return got;
}
// 還原備份：錢以備份為準，之前交接過的那一袋不再收一次
export function skipPurse(save, me, other) { delete save.purse; const p = other && other.purse; if (p && p.to === me) save.purseIn = p.k; }
// ---------- 大餵食區 ----------
// 不能買（或重新佈置）的原因；空陣列代表可以。props：勾選的造景
export function yardBlocks(save, props = null) {
  if (!save.leaf || save.colony.nest.type !== 'leaf') return ['全群住進葉巢後才能買'];
  if (save.leaf.next !== null) return ['蟻后正在換房間']; if (save.leaf.nests.some((q) => q.out)) return ['正在收一座巢']; if (save.leaf.nests.some((q) => q.side && q.floor)) return ['新的巢還沒縫好第一間'];
  const out = []; if (save.life.vacation) out.push('休假中不能施工'); if (save.hunt) out.push('狩獵還沒結束');
  const short = yardPrice(save.yard, props || (save.yard ? save.yard.props : [])) - save.economy.coins; if (short > 0) out.push(`金幣還差 ${short}`);
  return out;
}
// 付款並換上：出廠時造景就擺好了。原本的餵食區收走，裡面的食物倒進新的碗和水池
export function buyYard(save, now, { floor = 'grass', props = [], seed = null, at = null } = {}) {
  if (!FLOORS.includes(floor) || !props.every((k) => PROPS.includes(k)) || yardBlocks(save, props).length) return false;
  const old = save.yard; const cost = yardPrice(old, props); const list = PROPS.filter((k) => props.includes(k)); const same = old && (seed === null || seed === old.seed); if (same && old.floor === floor && old.props.join() === list.join()) return false;
  const keep = same ? at || addToPlan(old, list) : null; if (same && !keep) return false;      // 原本的留在原位，放不下新的就要換個擺法
  spend(save, 'nest', cost); moveYard(save, newYard(floor, list, same ? old.seed : seed || yardSeed(), now, (old ? old.price : 0) + cost, keep)); retube(save); moveHeap(save);
  const names = list.map((k) => YARD.props[k].name).join('、'); event(save, 'annex', `${old ? '重新佈置餵食區' : '購買大餵食區'}（${cost} 金幣）：${YARD.floors[floor]}${names ? '，有' + names : ''}`, now, false);
  return true;
}
// 每一座的位置和山的形狀都由這個決定，每次抽都不一樣
export const yardSeed = () => Math.random().toString(16).slice(2, 8).padEnd(6, '0');

export const NEST_TYPE = { open: 'leaf', dark: 'dark', soil: 'soil' };
export const nestTitle = (nest) => NESTS[NEST_TYPE[nest.kind]].name;

export const roomWork = (nest, i) => (i ? LEAF.each : LEAF.first) * areaOf(nest.rooms[i]) / LEAF.base;
const crewPower = (n) => Math.min(LEAF.crew[2], LEAF.crew[0] + LEAF.crew[1] * n);
// 縫葉子一定要有幼蟲吐絲；餓太久的工蟻也沒力氣縫
export const sewing = (save, c = counts(save)) => !!save.leaf && !!siteNest(save.leaf) && (c.larvae > 0 || isAtta(save)) && save.life.hunger.sugar < 3600 && !save.life.vacation;

// 接下來縫哪一座：還沒有房間的 → 蟻后巢 → 縫到一半的 → 工蟻不夠住時的葉巢
function nextSite(save, c) {
  const leaf = save.leaf; const P = placed(leaf).filter(({ nest }) => !nest.out && nest.built < nest.rooms.length);
  const q = P.find(({ nest }) => !nest.built) || P.find(({ nest }) => nest.kind === 'dark') || P.find(({ nest }) => nest.site)
    || P.find(({ nest }) => nest.built < LEAF.roomsMin) || (leafCap(leaf) < 2 * (c.workers + 0.5 * c.brood) + 20 ? P[0] : null);
  if (!q) { leaf.on = null; return; }
  leaf.on = q.n; if (!q.nest.site) { q.nest.site = true; q.nest.work = 0; }
}
// 每一步：工蟻不夠住就接著縫下一間；縫夠了就算一間完成。開著或關著都用同一條規則
function sew(save, t, away) {
  const leaf = save.leaf; const c = counts(save);
  if (!siteNest(leaf)) nextSite(save, c);
  if (!sewing(save, c)) return;
  const { nest, n } = siteNest(leaf);
  nest.work = round3(nest.work + crewPower(c.workers) * LIFE.tick / 60);
  if (nest.work < roomWork(nest, nest.built)) return;
  const doors = openDoors(leaf).length; nest.built++; nest.site = false; nest.work = 0; leaf.on = null;
  const i = nest.built - 1; const K = kindOf(nest); const role = K.fixed[i] || K.nursery[i]; const name = nestTitle(nest);
  event(save, 'leaf', i === 0 ? `工蟻${speciesOf(save).make}好${name}的第一間${leaf.queen === null || (nest.kind === 'dark' && !isDark(leaf, leaf.queen)) ? '，蟻后可以搬進去了' : ''}` : `工蟻${speciesOf(save).make}好${name === NESTS.leaf.name || (isAtta(save) && placed(leaf).length < 2) ? '' : name + '的'}第 ${nest.built} 間${role ? `：${roleName(role)}` : nest.kind === 'soil' ? `：${isGarden(nest, i) ? '蘑菇田' : '休息室'}` : K.royal.includes(i) ? '，又大又安靜' : ''}`, t, away);
  if (openDoors(leaf).length > doors) event(save, 'leaf', '相鄰的兩座巢打通了，螞蟻不用再繞過餵食區', t, away);
}
// 切葉蟻挖出來的土：從挖了多少算出來，不另外存。回傳堆了幾顆
export function dirtCount(save) { if (!isAtta(save) || !save.leaf) return 0; let a = 0; for (const { nest } of placed(save.leaf)) { nest.rooms.forEach((q, i) => { if (i < nest.built) a += areaOf(q); else if (i === nest.built) a += areaOf(q) * nestShare(nest); }); } return Math.floor(a / 34); }
// 正在縫的那一間：第幾座、第幾間、縫了幾成、大約還要幾秒、是不是停工中
export function sewInfo(save) {
  const q = save.leaf && siteNest(save.leaf); if (!q) return null;
  const { nest, n } = q; const c = counts(save); const need = roomWork(nest, nest.built);
  return { n, i: nest.built, R: refOf(n, nest.built), share: Math.min(1, nest.work / need), left: (need - nest.work) / crewPower(c.workers) * 60, stopped: !sewing(save, c) };
}
// 某一座正在縫（或縫到一半）的房間縫了幾成
export const nestShare = (nest) => (nest.site ? Math.min(1, nest.work / roomWork(nest, nest.built)) : 0);

// 全群都住進葉巢：舊的巢收起來，之後只看 colony.nest
export function finishLeaf(save, now) {
  const C = save.colony; const c = counts(save);
  C.nest = { type: 'leaf', id: save.leaf.nests[0].id };
  for (const q of C.equipment) if (q.type !== 'leaf' && q.type !== 'dark' && q.type !== 'soil' && !q.stored) q.stored = now;
  for (const a of C.ants) delete a.base;
  save.annex = null; save.leaf.meat = 0;
  event(save, 'move', `全群住進葉巢，舊的巢收起來：蟻后 ${c.queens}、工蟻 ${c.workers}、卵 ${c.eggs}、幼蟲 ${c.larvae}、蛹 ${c.pupae}`, now, false);
}
export const leafRoomName = (save, i) => roleName(roomRole(save.leaf, i));

// 回傳不能搬家的原因清單；空陣列代表可以搬
export function moveBlocks(save, type = 'acrylic') {
  const out = [];
  if (save.move) return ['已經在搬家了'];
  if (save.leaf) return ['已經有葉巢了'];
  if (save.colony.nest.type === type) return ['已經住在這種巢裡'];
  if (save.life.vacation) out.push('休假中不能搬家');
  if (save.hunt) out.push('狩獵還沒結束');
  const w = workforce(save);
  if (w.missing > 0) out.push(`已適應的工蟻 ${w.adapted} / ${w.need} 隻`);
  const short = NESTS[type].price - save.economy.coins;
  if (short > 0) out.push(`金幣還差 ${short}`);
  return out;
}

// 付款並開始搬家。扣款和搬家紀錄在同一次變更裡完成，之後只看 save.move，不會再扣款。
export function startMove(save, now, type = 'acrylic') {
  if (moveBlocks(save, type).length) return false;
  spend(save, 'nest', NESTS[type].price);
  save.move = {
    type, id: `${type}-1`, price: NESTS[type].price, startedAt: now,
    found: null,        // 第一隻探路的工蟻走進新巢的時間
    scouts: {},         // 探路的工蟻：編號 → { route 路線, at 看到第幾間, s: go 去｜back 回程｜home 已回到試管 }
    started: null,      // 探路的回來、開始搬的時間
    told: [], open: false,   // 已經知道要搬的工蟻；open = 全群都知道
    escort: null,       // 陪蟻后走的工蟻
    queenGo: false,     // 蟻后是否已出發
    placed: [],         // 已放進新巢的卵、幼蟲、蛹編號
    carry: {},          // 正在搬運：工蟻編號 → 卵、幼蟲或蛹的編號
    loose: {},          // 掉在路上等待搬運：編號 → [x, y]
  };
  save.colony.equipment.push({ id: save.move.id, type, boughtAt: now, price: save.move.price });
  event(save, 'move', `購買${NESTS[type].name}（${save.move.price} 金幣）並開始搬家`, now, false);
  return true;
}

export function finishMove(save, now) {
  const mv = save.move;
  save.colony.nest = { type: mv.type, id: mv.id };
  save.move = null;
  const c = counts(save);
  event(save, 'move', `搬家完成，全群住進${NESTS[mv.type].name}：蟻后 ${c.queens}、工蟻 ${c.workers}、卵 ${c.eggs}、幼蟲 ${c.larvae}、蛹 ${c.pupae}`, now, false);
}

// 收走舊試管：試管和棉塞離開桌面，左牆的開孔用透明塞子封住。只記一次時間，之後都看這一筆
export function storeTube(save, now) {
  const q = save.colony.equipment.find((x) => x.type === 'test-tube');
  if (!q || q.stored || !tubeClear(save)) return false;
  q.stored = now;
  event(save, 'move', '全群都搬走了，舊試管收起來，開孔用塞子封住', now, false);
  return true;
}

// 搬家進度：每一隻個體、每一顆卵只算在一個地方，三處合計必等於全群
export function moveCensus(save) {
  const mk = () => ({ queens: 0, workers: 0, brood: 0 });
  const out = { old: mk(), between: mk(), nest: mk() };
  const at = {};
  for (const a of save.colony.ants) { const s = siteOf(a.x); at[a.id] = s; out[s][a.caste === 'queen' ? 'queens' : 'workers']++; }
  const mv = save.move; const placed = new Set(mv ? mv.placed : []);
  const carried = {}; if (mv) for (const [ant, b] of Object.entries(mv.carry)) carried[b] = at[ant];
  for (const b of save.colony.brood) {
    const s = !mv ? (save.colony.nest.type === 'acrylic' ? 'nest' : 'old')
      : placed.has(b.id) ? 'nest' : carried[b.id] || (mv.loose[b.id] ? siteOf(mv.loose[b.id][0]) : 'old');
    out[s].brood++;
  }
  return out;
}

export function moveFeeder(save, kind, x, y, dist) {
  const { k } = save.feeders[kind]; save.feeders[kind] = { ...(k ? { k } : {}), x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, dist: dist === null ? null : Math.round(dist * 10) / 10 };
}

export function startVacation(save, now) {
  settle(save, now);
  if (save.life.vacation || save.move || leafMoving(save) || save.hunt) return false;   // 搬家或狩獵中不能開始休假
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
  // 盤子空了不代表斷糧：工蟻會先搬回巢裡存著。連巢裡的一起算，撐不到一小時才提醒
  for (const kind of KINDS) { const q = supplyInfo(save, kind); if (q.hours < 1 && L.hunger[kind] <= 0) out.push({ key: `${kind}-dish`, level: q.dish <= 0 ? 'bad' : 'warn', text: `${kindName(save, kind)}快沒了`, where: 'feed' }); }
  if (L.hunger.sugar > 0) out.push({ key: 'hungry', level: 'bad', text: isAtta(save) ? '蘑菇田沒有養分了，幼蟲停止發育' : '巢內沒有糖了，幼蟲停止發育', where: 'feed' });
  if (L.hunger.water > 0) out.push({ key: 'thirsty', level: 'bad', text: '巢內沒有水了', where: 'feed' });
  // 蛋白質：工蟻多到能自己狩獵之後才提醒，正在狩獵時不提醒
  const meat = proteinInfo(save);
  if (speciesOf(save).hunts && !save.hunt && c.larvae && c.workers >= HUNT.remindFrom && meat.hours < 1) out.push({ key: 'protein', level: 'warn', text: meat.left > 0 ? '蛋白質快吃完了' : '蛋白質吃完了', where: 'feed' });
  if (crowded(save)) out.push({ key: 'space', level: 'warn', text: `${nestName(save)}快住滿了`, where: !save.leaf || placed(save.leaf).length < 4 ? 'shop' : 'colony' });
  if (save.leaf && !isAtta(save) && siteNest(save.leaf) && !c.larvae) out.push({ key: 'silk', level: 'warn', text: '沒有幼蟲吐絲，葉巢先停工', where: 'colony' });
  if (wasteCount(save).all >= REFUSE.full) out.push({ key: 'waste', level: 'warn', text: '垃圾堆滿了，可以清理', where: 'feed' });
  if (save.colony.nest.type === 'test-tube' && !leafBlocks(save).length) out.push({ key: 'move', level: 'good', text: '可以買葉巢了', where: 'shop' });
  return out;
}

export function hourlyUse(save) {
  const c = counts(save);
  return {
    sugar: round3(c.workers * LIFE.eat.worker.sugar + c.queens * LIFE.eat.queen.sugar + c.larvae * LIFE.eat.larva.sugar),
    water: round3(c.workers * LIFE.eat.worker.water + c.queens * LIFE.eat.queen.water + c.larvae * LIFE.eat.larva.water),
  };
}

// 糖水或飲水：盤子裡、巢裡（連正在搬回來的）各有多少，總共還能撐幾小時。share 是量表的長度，只看盤子：按了加滿就一定到底
export function supplyInfo(save, kind) {
  const dish = save.food[DISH_KEY[kind]]; const nest = save.colony.store[kind] + save.life.trips.reduce((n, t) => n + (t.kind === kind && t.taken > 0 ? t.taken : 0), 0);
  return { dish, nest, hours: (dish + nest) / Math.max(1e-6, hourlyUse(save)[kind]), share: Math.min(1, dish / dishCap(save, kind)) };
}

// 蛋白質還剩幾份、每小時吃多少、大約還能撐幾小時（沒有幼蟲時不會消耗，hours 為 Infinity）
export function proteinInfo(save) {
  const use = round3(counts(save).larvae * LIFE.eat.larva.protein); const left = save.colony.store.protein;
  return { left, use, hours: use > 0 ? left / use : Infinity };
}

// 下一隻工蟻大約多久後羽化（秒）；沒有蛹時回傳 null
export function nextEclosion(save) {
  let best = null;
  for (const b of save.colony.brood) if (b.stage === 'pupa') { const r = b.dur - b.age; if (best === null || r < best) best = r; }
  return best === null ? null : Math.max(0, best);
}

// 最快長成工蟻的那一顆：大約還要幾秒、走完幾成。還沒到的階段用平均時間估，所以是「約」
export function nextWorker(save) {
  const mean = (r) => (r[0] + r[1]) / 2; const fed = save.colony.store.protein > 0 ? 1 + LIFE.proteinBoost : 1; let best = null;
  for (const b of save.colony.brood) {
    const p = b.pace || 1; const E = mean(LIFE.egg) / p; const V = mean(LIFE.larva) / p / fed; const U = mean(LIFE.pupa) / p; const now = Math.max(0, b.dur - b.age) / (b.stage === 'larva' ? fed : 1);
    const left = b.stage === 'egg' ? now + V + U : b.stage === 'larva' ? now + U : now;
    if (!best || left < best.left) best = { left, share: Math.max(0, Math.min(1, 1 - left / (E + V + U))) };
  }
  return best;
}

export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec} 秒`;
  if (sec < 3600) return `${Math.round(sec / 60)} 分鐘`;
  const min = Math.round(sec / 60); const h = Math.floor(min / 60); const m = min % 60;
  return m ? `${h} 小時 ${m} 分` : `${h} 小時`;
}
