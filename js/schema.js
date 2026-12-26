// 存檔格式：建立、驗證、轉換、結算
import { DESK,
  APP_VERSION, FORMAT_VERSION, SAVE_KIND, SPECIES, START_WORKERS, WORLD,
  MAX_EVENTS, NAME_MAX_LEN,
} from './config.js';
import { newColonyId, newAntId, seededRandom, cleanName, deepClone } from './util.js';
import { NEST_TYPE, buyLeaf, newLife, newEconomy, defaultFeeders } from './life.js';
import { feederAllowed } from './geometry.js';
import { LIFE, NESTS, ECON, HUNT, PREY, preyOf, LEAF, dishOf } from './config.js';
import { ATTA, SPECIES_OF } from './species.js';
import { HOME_BOX, INNER, LEAF_BOX, SLOT, isOuter } from './leafnest.js';
import { retube } from './place.js';
import { useYard, validYard } from './yard.js';
import { newRefuse, validRefuse } from './refuse.js';
import { newJournal, rebuild, validJournal, watch } from './journal.js';

const T = WORLD.tube;

// 第 1 天：建立一后五工，排在試管的乾燥區
export function createNewSave(name, now = Date.now()) {
  const colonyId = newColonyId();
  const rnd = seededRandom(colonyId);
  const ants = [];
  ants.push({
    id: newAntId(), caste: 'queen', size: 11,
    x: T.wetCottonEnd + 16, y: T.cy + 1.5, a: -0.12,
  });
  const slots = [
    [T.wetCottonEnd + 32, T.cy - 4.5, 0.35],
    [T.wetCottonEnd + 30, T.cy + 5, -2.6],
    [T.wetCottonEnd + 50, T.cy + 2.5, 3.0],
    [T.wetCottonEnd + 68, T.cy - 3.5, 0.1],
    [T.wetCottonEnd + 86, T.cy + 3.5, 2.7],
  ];
  for (let i = 0; i < START_WORKERS; i++) {
    const [x, y, a] = slots[i];
    ants.push({
      id: newAntId(), caste: 'worker',
      size: Math.round((6.4 + rnd() * 1.0) * 10) / 10,
      x: Math.round((x + (rnd() - 0.5) * 3) * 10) / 10,
      y: Math.round((y + (rnd() - 0.5) * 1.5) * 10) / 10,
      a: Math.round((a + (rnd() - 0.5) * 0.5) * 100) / 100,
    });
  }
  return {
    kind: SAVE_KIND,
    formatVersion: FORMAT_VERSION,
    gameVersion: APP_VERSION,
    colonyId,
    createdAt: now,
    savedAt: now,
    lastSettledAt: now,
    revision: 0,
    colony: {
      name,
      species: SPECIES.id,
      nest: { type: 'test-tube', id: 'tube-1' },   // 目前住處
      equipment: [{ id: 'tube-1', type: 'test-tube', boughtAt: now, price: 0 }],   // v3：擁有的巢
      ants,
      brood: [],                       // v2：每一顆卵、幼蟲、蛹各自計時
      store: { sugar: 10, water: 10, protein: 0 },  // v2：巢內存糧（滴）；v4：蛋白質（份）
    },
    economy: newEconomy(0),
    move: null,                        // v3：搬家進行中的紀錄（中途關閉也能接續）
    hunt: null,                        // v4：狩獵進行中的紀錄
    annex: null,                       // v5：接上的第二座巢
    leaf: null,                        // v6：葉巢（房間配置、縫到第幾間、蟻后住哪一間）
    tend: { carry: {} },               // v5：正在搬幼蟲或蛹的工蟻 → { b 編號, to 要搬去的房間 }
    refuse: newRefuse(),               // v8：垃圾堆（空繭、獵物殼、屍體）
    journal: newJournal(),             // v10：飼養手札（重要時刻、有故事的螞蟻）
    yard: null,                        // v9：大餵食區（地面、造景）。null 是原本的小盒子
    food: { sugarWater: LIFE.dishCapacity, water: LIFE.dishCapacity, protein: 0 },   // 覓食區盤子裡的量
    feeders: defaultFeeders(),
    life: newLife(now),
    events: [{ t: now, type: 'founded', text: `建立族群「${name}」：一后五工，住進試管` }],
    view: null,
    settings: {},
  };
}

// 第二張桌子：切葉蟻。蟻后已經在土裡挖好入口和第一間蘑菇田，帶著幾隻小工蟻
export function createAttaSave(name, now = Date.now()) {
  const s = createNewSave(name, now); const P = SPECIES_OF[ATTA]; const C = s.colony; C.species = ATTA; s.economy = newEconomy(NEW_COINS + 240); const rnd = seededRandom(s.colonyId + '|atta');
  const small = [[3.1, 5.4], [5.6], [3.3], [5.2], [3], [6], [3.4]].flat(); const q = C.ants[0]; q.size = P.queen; C.ants = [q, ...small.map((size) => ({ id: newAntId(), caste: 'worker', size, x: 0, y: 0, a: 0 }))]; useYard(s);
  buyLeaf(s, now, { kind: 'soil', side: 'e' }); const nest = s.leaf.nests[0]; Object.assign(nest, { built: 2, site: false, work: 0, floor: false, seen: now }); s.leaf.on = null; s.leaf.queen = 1; C.nest = { type: 'leaf', id: nest.id }; C.equipment = C.equipment.filter((k) => k.id === nest.id).map((k) => ({ ...k, price: 0 })); s.economy = newEconomy(NEW_COINS);
  const g = nest.rooms[1]; Object.assign(q, { x: r1(g.c[0]), y: r1(g.c[1] - g.ry * 0.26), a: 0 }); C.ants.slice(1).forEach((a, i) => { const t = i * 2.39996; const k = 0.3 + 0.07 * i; a.x = r1(g.c[0] + Math.cos(t) * g.rx * k * 0.8); a.y = r1(g.c[1] + g.ry * 0.12 + Math.sin(t) * g.ry * k * 0.62); a.a = Math.round((rnd() * 6 - 3) * 100) / 100; });
  s.feeders = defaultFeeders(); s.events = [{ t: now, type: 'founded', text: `建立族群「${name}」：切葉蟻一后${C.ants.length - 1}工，住進土巢` }]; C.store = { sugar: 12, water: 12, protein: 0 }; return s;
}
const NEW_COINS = 0;      // 兩張桌子共用金幣，從第一張帶過來
 const r1 = (v) => Math.round(v * 10) / 10;

export function countAnts(save) {
  let queens = 0; let workers = 0;
  for (const a of save.colony.ants) {
    if (a.caste === 'queen') queens++;
    else if (a.caste === 'worker') workers++;
  }
  let eggs = 0; let larvae = 0; let pupae = 0;
  for (const b of save.colony.brood) { if (b.stage === 'egg') eggs++; else if (b.stage === 'larva') larvae++; else if (b.stage === 'pupa') pupae++; }
  return { queens, workers, eggs, larvae, pupae, adults: queens + workers };
}

export function addEvent(save, type, text, now = Date.now()) {
  save.events.push({ t: now, type, text }); watch(save, type, text, now, false);
  if (save.events.length > MAX_EVENTS) save.events.splice(1, save.events.length - MAX_EVENTS); // 保留建群事件
}

// ---------- 驗證 ----------
const MIN_TIME = Date.UTC(2024, 0, 1);
const MAX_TIME = Date.UTC(2100, 0, 1);
const isTime = (v) => Number.isFinite(v) && v >= MIN_TIME && v <= MAX_TIME;
const isCount = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

// 回傳 { ok, status: 'ok' | 'newer' | 'older' | 'invalid', errors: [] }
export function checkFormat(save) {
  if (!save || typeof save !== 'object' || Array.isArray(save)) return { ok: false, status: 'invalid', errors: ['不是存檔物件'] };
  if (save.kind !== SAVE_KIND) return { ok: false, status: 'invalid', errors: ['不是《蟻境》存檔'] };
  if (!Number.isInteger(save.formatVersion) || save.formatVersion < 1) return { ok: false, status: 'invalid', errors: ['存檔格式版本無效'] };
  if (save.formatVersion > FORMAT_VERSION) return { ok: false, status: 'newer', errors: [`存檔格式 v${save.formatVersion} 比這個版本支援的 v${FORMAT_VERSION} 新`] };
  if (save.formatVersion < FORMAT_VERSION) return { ok: true, status: 'older', errors: [] };
  return { ok: true, status: 'ok', errors: [] };
}

// 完整驗證目前格式的存檔
// 巢和盤子的位置要用那一份存檔自己的擺法檢查；檢查完換回目前正在玩的擺法
export function validateSave(save) {
  const fine = !!save && typeof save === 'object' && validYard(save.yard === undefined ? null : save.yard); const before = useYard(fine ? save : null);
  try { return checkSave(save, fine); } finally { useYard(before); }
}
function checkSave(save, yardOk) {
  const fmt = checkFormat(save);
  if (fmt.status !== 'ok') return fmt.status === 'older'
    ? { ok: false, status: 'older', errors: ['需要先轉換格式'] }
    : fmt;
  const e = [];
  if (!yardOk || save.yard === undefined || (save.yard && (!save.colony || !save.colony.nest || save.colony.nest.type !== 'leaf'))) e.push('餵食區資料無效');
  if (save.second !== undefined && save.second !== null && (!save.second || !SPECIES_OF[save.second.species] || !isTime(save.second.t))) e.push('第二張桌子的資料無效');
  if (save.purse !== undefined && !(save.purse && typeof save.purse.k === 'string' && isCount(save.purse.n, 1e12) && [1, 2].includes(save.purse.to))) e.push('錢包資料無效'); if (save.purseIn !== undefined && typeof save.purseIn !== 'string') e.push('錢包資料無效');
  if (typeof save.gameVersion !== 'string' || !/^\d+\.\d+\.\d+/.test(save.gameVersion)) e.push('遊戲版本欄位無效');
  if (typeof save.colonyId !== 'string' || !/^col-[0-9a-f-]{16,64}$/i.test(save.colonyId)) e.push('族群編號無效');
  for (const k of ['createdAt', 'savedAt', 'lastSettledAt']) if (!isTime(save[k])) e.push(`時間欄位 ${k} 無效`);
  if (!isCount(save.revision, 1e12)) e.push('存檔序號無效');

  const c = save.colony;
  if (!c || typeof c !== 'object') {
    e.push('缺少族群資料');
    return { ok: false, status: 'invalid', errors: e };
  }
  const nm = cleanName(c.name, NAME_MAX_LEN);
  if (!nm.ok || nm.name !== c.name) e.push('族群名稱無效');
  if (!SPECIES_OF[c.species]) e.push('物種不符');
  if (c.species === ATTA && (!save.leaf || !save.leaf.nests || !save.leaf.nests.every((q) => q && q.kind === 'soil') || save.hunt || save.move || save.annex)) e.push('切葉蟻的巢資料無效');
  if (!c.nest || !NESTS[c.nest.type] || typeof c.nest.id !== 'string') e.push('巢位資料無效');
  if (!Array.isArray(c.equipment) || c.equipment.length < 1 || !c.equipment.every((q) => q && typeof q.id === 'string' && NESTS[q.type] && (q.stored === undefined || (isTime(q.stored) && !['leaf', 'dark', 'soil'].includes(q.type))))
    || new Set(c.equipment.map((q) => q.id)).size !== c.equipment.length || (c.nest && !c.equipment.some((q) => q.id === c.nest.id && (q.type === c.nest.type || (q.type === 'soil' && c.nest.type === 'leaf'))))) e.push('設備資料無效');

  if (!Array.isArray(c.ants)) e.push('個體清單無效');
  else {
    if (c.ants.length < 1 || c.ants.length > 200000) e.push(`個體數量不合理（${c.ants.length}）`);
    const ids = new Set();
    let queens = 0;
    for (let i = 0; i < c.ants.length; i++) {
      const a = c.ants[i];
      if (!a || typeof a !== 'object') { e.push(`第 ${i + 1} 隻個體資料無效`); break; }
      if (typeof a.id !== 'string' || !/^ant-[0-9a-z]{4,32}$/.test(a.id)) { e.push(`第 ${i + 1} 隻個體編號無效`); break; }
      if (ids.has(a.id)) { e.push(`個體編號重複：${a.id}`); break; }
      ids.add(a.id);
      if (a.caste === 'queen') queens++;
      else if (a.caste !== 'worker') { e.push(`第 ${i + 1} 隻個體階級無效`); break; }
      if (!isNum(a.size) || a.size < 2 || a.size > 20) { e.push(`第 ${i + 1} 隻個體大小無效`); break; }
      if (!isNum(a.x) || !isNum(a.y) || a.x < DESK.x0 || a.y < DESK.y0 || a.x > DESK.x1 || a.y > DESK.y1) { e.push(`第 ${i + 1} 隻個體位置超出範圍`); break; }
      if (!isNum(a.a)) { e.push(`第 ${i + 1} 隻個體方向無效`); break; }
      if (a.adaptTick !== undefined && (a.caste !== 'worker' || !isCount(a.adaptTick, 1e10) || a.adaptTick < 1)) { e.push(`第 ${i + 1} 隻個體適應時間無效`); break; }
      if (a.base !== undefined && (a.caste !== 'worker' || !((a.base === 'annex' && save.annex) || (a.base === 'leaf' && save.leaf && c.nest && c.nest.type !== 'leaf')))) { e.push(`第 ${i + 1} 隻個體住處無效`); break; }
    }
    if (queens !== 1) e.push(`蟻后數量應為 1，實際為 ${queens}`);
  }
  if (!Array.isArray(c.brood) || c.brood.length > 100000) e.push('卵、幼蟲或蛹的資料無效');
  else {
    const bids = new Set();
    for (const b of c.brood) {
      if (!b || typeof b.id !== 'string' || bids.has(b.id)) { e.push('卵、幼蟲或蛹的編號無效或重複'); break; }
      bids.add(b.id);
      if (!['egg', 'larva', 'pupa'].includes(b.stage)) { e.push('發育階段無效'); break; }
      if (b.pace !== undefined && !(isNum(b.pace) && b.pace > 0 && b.pace <= 1)) { e.push('成長速度無效'); break; }
      if (![b.age, b.dur, b.hungry].every((v) => isNum(v) && v >= 0 && v <= 1e9)) { e.push('發育時間無效'); break; }
      if (!(b.at === undefined || (['east', 'south'].includes(b.at) && c.nest && c.nest.type === 'acrylic') || (b.at === 'annex' && save.annex) || leafRoom(save, b.at)) || !(b.drop === undefined || (Array.isArray(b.drop) && isNum(b.drop[0]) && isNum(b.drop[1])))) { e.push('卵、幼蟲或蛹的位置無效'); break; }
    }
  }
  if (!c.store || ![c.store.sugar, c.store.water, c.store.protein].every((v) => isNum(v) && v >= 0 && v <= 1e9)) e.push('巢內存糧無效');

  const E = save.economy;
  if (!E || !isCount(E.coins, 1e12)) e.push('金幣數量無效');
  else if (!E.earned || !['delivery', 'egg', 'meat', 'backpay'].every((k) => isCount(E.earned[k], 1e12))
    || !E.spent || !['sugar', 'water', 'worker', 'nest', 'prey'].every((k) => isCount(E.spent[k], 1e12))
    || !E.aidTick || !['sugar', 'water'].every((k) => E.aidTick[k] === null || isCount(E.aidTick[k], 1e10))) e.push('收支紀錄無效');
  validateMove(save, e);
  validateHunt(save, e);
  validateTend(save, e);
  validateAnnex(save, e);
  validateLeaf(save, e);
  if (!validRefuse(save.refuse)) e.push('垃圾堆資料無效');
  if (!validJournal(save.journal)) e.push('手札資料無效');
  const f = save.food;
  if (!f || ![f.sugarWater, f.water, f.protein].every((v) => isNum(v) && v >= 0 && v <= 1e9)) e.push('食物數量無效');

  const fd = save.feeders;
  if (!fd || !['sugar', 'water'].every((k) => fd[k] && isNum(fd[k].x) && isNum(fd[k].y) && (fd[k].k === undefined || (!!save.yard && (fd[k].k === 'bowl' || (k === 'water' && fd[k].k === 'pond')))) && feederAllowed(fd[k].x, fd[k].y, dishOf(fd[k]).r, fd[k].k === 'pond') && (fd[k].dist === null || (isNum(fd[k].dist) && fd[k].dist > 0)))) e.push('食物盤位置無效');
  const L = save.life;
  if (!L || typeof L !== 'object') e.push('生命週期資料缺少');
  else {
    if (!(L.origin === null || isTime(L.origin))) e.push('生命週期起點無效');
    if (!isCount(L.tick, 1e10) || !isNum(L.pausedMs) || L.pausedMs < 0 || !isNum(L.layAcc) || L.layAcc < 0) e.push('生命週期計數無效');
    if (!(L.vacation === null || (L.vacation && isTime(L.vacation.since)))) e.push('休假資料無效');
    if (!isNum(L.lastActiveAt) && L.lastActiveAt !== null) e.push('最後活動時間無效');
    if (!L.hunger || !isNum(L.hunger.sugar) || !isNum(L.hunger.water)) e.push('飢餓資料無效');
    if (!Array.isArray(L.trips)) e.push('覓食資料無效');
    else if (Array.isArray(c.ants)) {
      const antIds = new Set(c.ants.map((a) => a.id));
      const seen = new Set();
      for (const tr of L.trips) {
        if (!tr || !antIds.has(tr.antId) || seen.has(tr.antId)) { e.push('覓食中的工蟻不存在或重複'); break; }
        seen.add(tr.antId);
        if (!['sugar', 'water'].includes(tr.kind) || !(tr.taken === null || (isNum(tr.taken) && tr.taken >= 0))) { e.push('覓食資料無效'); break; }
        if (![tr.startTick, tr.dishTick, tr.endTick].every((v) => Number.isInteger(v) && v >= 0) || !(tr.startTick < tr.dishTick && tr.dishTick < tr.endTick)) { e.push('覓食時間無效'); break; }
      }
    }
    if (!L.stats || typeof L.stats !== 'object') e.push('統計資料無效');
    if (!Array.isArray(L.diary) || L.diary.length > 800 || !L.diary.every((q, i) => Array.isArray(q) && q.length === 8 && q.every((v) => isCount(v, 1e9)) && (!i || q[0] > L.diary[i - 1][0]))) e.push('每日紀錄無效');
  }
  if (!Array.isArray(save.events) || save.events.length > MAX_EVENTS) e.push('事件紀錄無效');
  else if (!save.events.every((ev) => ev && isNum(ev.t) && typeof ev.type === 'string' && typeof ev.text === 'string')) e.push('事件紀錄內容無效');

  if (save.view !== null && save.view !== undefined) {
    const v = save.view;
    if (typeof v !== 'object' || !isNum(v.cx) || !isNum(v.cy) || !isNum(v.z)) e.push('鏡頭資料無效');
  }
  if (save.settings !== undefined && (typeof save.settings !== 'object' || save.settings === null)) e.push('設定資料無效');

  return { ok: e.length === 0, status: e.length ? 'invalid' : 'ok', errors: e };
}

// 搬家紀錄：搬運者與卵都要存在，同一顆卵只能在一個地方
function validateMove(save, e) {
  const mv = save.move;
  if (mv === null) return;
  const c = save.colony;
  if (!mv || typeof mv !== 'object' || !NESTS[mv.type] || typeof mv.id !== 'string' || !isTime(mv.startedAt)
    || !(mv.found === null || isTime(mv.found)) || typeof mv.queenGo !== 'boolean'
    || !Array.isArray(mv.placed) || !mv.carry || typeof mv.carry !== 'object' || !mv.loose || typeof mv.loose !== 'object') { e.push('搬家資料無效'); return; }
  if (c.nest && c.nest.type === mv.type) e.push('搬家目的地與目前住處相同');
  // 0.4.4 加入的探路紀錄；0.4.0 的存檔沒有這幾項
  if (mv.scouts !== undefined && (!mv.scouts || typeof mv.scouts !== 'object' || !Object.values(mv.scouts).every((q) => q && isCount(q.route, 2) && isCount(q.at, 3) && ['go', 'back', 'home'].includes(q.s))
    || !Array.isArray(mv.told) || !(mv.started === null || isTime(mv.started)) || typeof mv.open !== 'boolean' || !(mv.escort === null || Array.isArray(mv.escort)))) { e.push('探路資料無效'); return; }
  if (!Array.isArray(c.ants) || !Array.isArray(c.brood)) return;
  if (Array.isArray(c.equipment) && !c.equipment.some((q) => q && q.id === mv.id)) e.push('搬家目的地不在設備清單');
  const workers = new Set(c.ants.filter((a) => a && a.caste === 'worker').map((a) => a.id));
  const brood = new Set(c.brood.map((b) => b && b.id));
  const all = [...mv.placed, ...Object.values(mv.carry), ...Object.keys(mv.loose)];
  if (new Set(all).size !== all.length) e.push('同一顆卵、幼蟲或蛹出現在兩個地方');
  if (!all.every((id) => brood.has(id))) e.push('搬家紀錄裡有不存在的卵、幼蟲或蛹');
  if (![...Object.keys(mv.carry), ...Object.keys(mv.scouts || {}), ...(mv.told || []), ...(mv.escort || [])].every((id) => workers.has(id))) e.push('搬運的工蟻不存在');
  if (!Object.values(mv.loose).every((p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]))) e.push('搬家位置無效');
}

// 狩獵紀錄：獵物在覓食區內，參與的工蟻都存在
const ROLES = ['patrol', 'inspect', 'recruit', 'attack', 'guard', 'grip', 'recoil', 'retreat', 'cut', 'carry'];
function validateHunt(save, e) {
  const H = save.hunt;
  if (H === null) return;
  const P = preyOf(H && H.kind); const O = WORLD.outworld;
  if (!H || typeof H !== 'object' || typeof H.id !== 'string' || !PREY.includes(H.kind) || !['alive', 'dead', 'removed'].includes(H.state)
    || !['t', 'heading', 'hp', 'stamina', 'burst', 'clamp', 'clampReady', 'wary', 'firstGrip'].every((k) => isNum(H[k])) || H.t < 0 || H.hp < 0 || H.hp > P.hp
    || !['delivered', 'dropped', 'taken', 'lost', 'tries', 'maxGrip'].every((k) => isCount(H[k], 1e6)) || !H.roles || typeof H.roles !== 'object') { e.push('狩獵資料無效'); return; }
  const over = H.air ? 24 : 0;      // 0.13.16 跳在半空中存的檔，尾端可能在牆外；載入後會直接落地
  if (!Array.isArray(H.seg) || H.seg.length !== P.segs || !H.seg.every((p) => Array.isArray(p) && isNum(p[0]) && isNum(p[1]) && p[0] >= O.x0 - over && p[0] <= O.x1 + over && p[1] >= O.y0 - over && p[1] <= O.y1 + over)) e.push('獵物位置無效');
  if (!Array.isArray(H.meat) || H.meat.length !== P.segs || !H.meat.every((v, i) => isCount(v, P.meat[i]))) e.push('獵物份數無效');
  if (!(H.air === undefined || (P.rigid && H.air && [H.air.from, H.air.to].every((q) => Array.isArray(q) && q.length === 3 && q.every(isNum)) && [H.air.t, H.air.T, H.air.z].every(isNum))) || !(H.under === undefined || isCount(H.under, 60))) e.push('獵物動作無效');
  if (save.move) e.push('搬家與狩獵不能同時進行');
  if (Array.isArray(save.colony.ants)) {
    const workers = new Set(save.colony.ants.filter((a) => a && a.caste === 'worker').map((a) => a.id));
    if (!Object.entries(H.roles).every(([id, q]) => workers.has(id) && q && ROLES.includes(q.r))) e.push('參與狩獵的工蟻資料無效');
    if (!Object.values(H.roles).every((q) => q.r !== 'grip' || (Number.isInteger(q.seg) && q.seg >= 0 && q.seg < P.segs && isNum(q.ang) && isNum(q.st)))) e.push('咬住的位置無效');
  }
}

// 分房照顧：搬運的工蟻和被搬的幼蟲、蛹都要存在，同一顆只能在一隻嘴上
function validateTend(save, e) {
  const T1 = save.tend; const c = save.colony;
  if (!T1 || typeof T1 !== 'object' || !T1.carry || typeof T1.carry !== 'object' || !Object.values(T1.carry).every((q) => q && typeof q.b === 'string' && (['east', 'south', 'annex'].includes(q.to) || leafRoom(save, q.to)))) { e.push('照顧幼蟲與蛹的資料無效'); return; }
  if (!Array.isArray(c.ants) || !Array.isArray(c.brood)) return;
  const held = Object.values(T1.carry).map((q) => q.b); if (!held.length) return;
  const workers = new Set(c.ants.filter((a) => a && a.caste === 'worker').map((a) => a.id)); const brood = new Set(c.brood.map((b) => b && b.id));
  if (!c.nest || (c.nest.type !== 'acrylic' && !save.leaf) || save.move || (!save.annex && Object.values(T1.carry).some((q) => q.to === 'annex'))) e.push('搬運的目的地無效');
  if (!Object.keys(T1.carry).every((id) => workers.has(id))) e.push('搬幼蟲或蛹的工蟻不存在');
  if (new Set(held).size !== held.length || !held.every((id) => brood.has(id))) e.push('正在搬運的幼蟲或蛹無效或重複');
}

// 第二座巢：一定要先住進壓克力巢，探路的工蟻都要存在
function validateAnnex(save, e) {
  const nx = save.annex;
  if (nx === null) return;
  const c = save.colony;
  if (!nx || typeof nx !== 'object' || nx.type !== 'plaster' || typeof nx.id !== 'string' || !isTime(nx.boughtAt)
    || ![nx.found, nx.open].every((v) => v === null || isTime(v)) || !nx.scouts || typeof nx.scouts !== 'object'
    || !Object.values(nx.scouts).every((q) => q && isCount(q.route, 2) && isCount(q.at, 3) && ['go', 'back', 'home'].includes(q.s))) { e.push('第二座巢資料無效'); return; }
  if (!c.nest || c.nest.type !== 'acrylic' || save.move) e.push('第二座巢只能接在壓克力巢上');
  if (Array.isArray(c.equipment) && !c.equipment.some((q) => q && q.id === nx.id && q.type === nx.type)) e.push('第二座巢不在設備清單');
  if (!Array.isArray(c.ants) || !Array.isArray(c.brood)) return;
  const workers = new Set(c.ants.filter((a) => a && a.caste === 'worker').map((a) => a.id));
  if (!Object.keys(nx.scouts).every((id) => workers.has(id))) e.push('探路的工蟻不存在');
}

// 葉巢：房間都在盒子裡，縫好的才住得進去。房間代號＝第幾座 × 20 ＋ 第幾間
const leafRef = (save, R) => { const q = save.leaf && Array.isArray(save.leaf.nests) && save.leaf.nests[Math.floor(R / SLOT)]; return !!q && !!q.side && R % SLOT < q.built; };
const leafRoom = (save, key) => /^L\d{1,3}$/.test(key || '') && leafRef(save, +key.slice(1));
// 拖到別處的巢：離原本的位置多遠、管子接到誰、兩頭的開口在哪裡
const onDesk = (p) => Array.isArray(p) && p.length === 2 && isNum(p[0]) && isNum(p[1]) && p[0] > DESK.x0 && p[0] < DESK.x1 && p[1] > DESK.y0 && p[1] < DESK.y1;
const validEnd = (e, room) => !!e && onDesk(e.w) && Array.isArray(e.d) && e.d.length === 2 && Math.abs(e.d[0]) + Math.abs(e.d[1]) === 1 && (room ? Number.isInteger(e.R) && e.R >= 0 && e.R < SLOT : e.R === undefined);
const validPlace = (q) => (q.off === undefined || (!!q.side && Array.isArray(q.off) && q.off.length === 2 && q.off.every((v) => isNum(v) && Math.abs(v) < 2000)))
  && (q.turn === undefined || (q.turn === true && !!q.tube)) && (q.tube === undefined || (!!q.off && !!q.tube && Number.isInteger(q.tube.to) && q.tube.to >= -1 && validEnd(q.tube.a, q.tube.to >= 0) && validEnd(q.tube.b, true) && Array.isArray(q.tube.pts) && q.tube.pts.length > 1 && q.tube.pts.length < 60 && q.tube.pts.every(onDesk)));
function validNest(q) {
  const K = q && LEAF.kinds[q.kind]; const B = q && (q.side ? LEAF_BOX : HOME_BOX)[q.home]; if (!K || !B || !(q.side === null || q.side === q.home) || !validPlace(q)) return false;
  const n = K.sizes.length;
  return typeof q.id === 'string' && (isOuter(q.home) ? isNum(q.gate) && q.gate > B.y0 && q.gate < B.y1 : q.gate === undefined) && isTime(q.boughtAt) && typeof q.sig === 'string' && (q.seen === null || isTime(q.seen)) && (q.out === null || isTime(q.out))
    && Array.isArray(q.rooms) && q.rooms.length === n && q.rooms.every((r) => r && Array.isArray(r.c) && isNum(r.c[0]) && isNum(r.c[1]) && isNum(r.rx) && isNum(r.ry) && isNum(r.k) && r.rx > 8 && r.ry > 8 && r.c[0] - r.rx > B.x0 && r.c[0] + r.rx < B.x1 && r.c[1] - r.ry > B.y0 && r.c[1] + r.ry < B.y1)
    && Array.isArray(q.pipes) && q.pipes.every((p) => p && Number.isInteger(p.a) && Number.isInteger(p.b) && p.a >= -1 && p.a < p.b && p.b < n) && q.pipes.some((p) => p.a === -1 && p.b === 0)
    && isCount(q.built, n) && typeof q.site === 'boolean' && typeof q.floor === 'boolean' && isNum(q.work) && q.work >= 0 && !(q.site && q.built >= n);
}
function validateLeaf(save, e) {
  const leaf = save.leaf; const c = save.colony;
  if (leaf === null) { if (c.nest && c.nest.type === 'leaf') e.push('缺少葉巢資料'); return; }
  if (!leaf || typeof leaf !== 'object' || !Array.isArray(leaf.nests) || !leaf.nests.length || leaf.nests.length > 12 || !leaf.nests.every(validNest) || !isCount(leaf.meat, 1e6) || !(leaf.on === null || (isCount(leaf.on, leaf.nests.length - 1) && leaf.nests[leaf.on].side))
    || typeof leaf.go !== 'boolean' || !Array.isArray(leaf.escort) || ![leaf.queen, leaf.next].every((v) => v === null || isCount(v, SLOT * 12))
    || !Array.isArray(leaf.doors) || !leaf.doors.every((d) => d && isNum(d.t) && typeof d.s === 'string' && [d.a, d.b].every((R) => Number.isInteger(R) && leaf.nests[Math.floor(R / SLOT)] && leaf.nests[Math.floor(R / SLOT)].side && R % SLOT < leaf.nests[Math.floor(R / SLOT)].rooms.length))) { e.push('葉巢資料無效'); return; }
  const on = leaf.nests.filter((q) => q.side); if (!on.length || new Set(on.map((q) => q.side)).size !== on.length) e.push('葉巢的位置重複');
  { const B = on.map((q) => LEAF_BOX[q.side]); if (B.some((a, i) => B.some((b, j) => j > i && a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1))) e.push('葉巢疊在一起'); }
  // 管子：巢那一頭在自己的牆上、通到有的房間；另一頭接在餵食區或裡面那一座
  for (const q of on) { const T = q.tube; if (!T) { if (q.off && !isOuter(q.side) && q.off.some((v) => Math.abs(v) > 0.05)) e.push('搬開的巢沒有接管子'); continue; } const at = (w, B) => Math.min(Math.abs(w[0] - B.x0), Math.abs(w[0] - B.x1), Math.abs(w[1] - B.y0), Math.abs(w[1] - B.y1)) < 0.3; const P = T.to >= 0 ? leaf.nests[T.to] : null; if (!at(T.b.w, LEAF_BOX[q.side]) || T.b.R >= q.rooms.length || (P ? !P.side || P === q || !isOuter(q.side) || P.side !== INNER[q.side] || T.a.R >= P.rooms.length || !at(T.a.w, LEAF_BOX[P.side]) : T.to !== -1)) e.push('巢的管子接錯地方'); }
  if ([leaf.queen, leaf.next].some((v) => v !== null && !leafRef(save, v))) e.push('蟻后的房間還沒縫好');
  if (leaf.go && leaf.next === null) e.push('蟻后換房間的資料無效');
  if (c.nest && c.nest.type === 'leaf' && (leaf.queen === null || save.annex)) e.push('葉巢的住處資料無效');
  if (save.move) e.push('搬家與葉巢施工不能同時進行');
  if (Array.isArray(c.equipment) && !leaf.nests.every((n) => c.equipment.some((q) => q && q.id === n.id && q.type === NEST_TYPE[n.kind]))) e.push('葉巢不在設備清單');
  if (Array.isArray(c.ants)) { const workers = new Set(c.ants.filter((a) => a && a.caste === 'worker').map((a) => a.id)); if (!leaf.escort.every((id) => workers.has(id))) e.push('陪同蟻后的工蟻不存在'); }
}

// ---------- 格式轉換 ----------
// MIGRATIONS[n] 把 v(n) 轉成 v(n+1)。轉換一律在副本上進行。
export const MIGRATIONS = {
  // v1 → v2（0.3.0）：加入覓食區、巢內存糧、逐顆計時的卵／幼蟲／蛹與生命週期資料。
  // 生命週期從「更新後第一次開啟」開始計時（origin = null），不追算升級前的時間。
  1: (s) => {
    const brood = [];
    let n = 1;
    const old = s.colony.brood || {};
    for (const [stage, key] of [['egg', 'eggs'], ['larva', 'larvae'], ['pupa', 'pupae']]) {
      for (let i = 0; i < (old[key] || 0); i++) {
        const dur = { egg: 1140, larva: 1770, pupa: 2430 }[stage];
        brood.push({ id: 'b' + n++, stage, age: 0, dur, hungry: 0 });
      }
    }
    s.colony.brood = brood;
    s.colony.store = { sugar: 10, water: 10 };
    s.food = { sugarWater: LIFE.dishCapacity, water: LIFE.dishCapacity, protein: 0 };
    s.feeders = defaultFeeders();
    s.life = newLife(null);
    s.life.nextId = n;
    s.events.push({ t: s.savedAt, type: 'update', text: '加入覓食區、糖水與飲水；蟻后將在幾分鐘內開始產卵' });
    if (s.events.length > MAX_EVENTS) s.events.splice(1, s.events.length - MAX_EVENTS);
    s.formatVersion = 2;
    return s;
  },
  // v2 → v3（0.4.0）：加入金幣收支、設備清單與搬家紀錄。
  // 依升級前的產卵與搬運紀錄補發一次金幣；現有工蟻一律視為已適應。
  2: (s) => {
    const st = s.life.stats;
    const pay = st.laid * ECON.income.egg + Math.floor(st.delivered.sugar + st.delivered.water) * ECON.income.delivery;
    s.economy = newEconomy(pay);
    s.colony.equipment = [{ id: s.colony.nest.id, type: s.colony.nest.type, boughtAt: s.createdAt, price: 0 }];
    s.move = null;
    s.events.push({ t: s.savedAt, type: 'update', text: `加入金幣與搬家；依過去的產卵和搬運紀錄補發 ${pay} 金幣` });
    if (s.events.length > MAX_EVENTS) s.events.splice(1, s.events.length - MAX_EVENTS);
    s.formatVersion = 3;
    return s;
  },
  // v3 → v4（0.5.0）：加入狩獵與蛋白質。搬到一半的存檔照樣接著搬。
  3: (s) => {
    s.hunt = null;
    s.colony.store.protein = 0;
    s.economy.earned.meat = s.economy.earned.meat || 0;
    s.economy.spent.prey = s.economy.spent.prey || 0;
    s.life.stats.hunts = { won: 0, removed: 0, meat: 0, lost: 0 };
    s.formatVersion = 4;
    return s;
  },
  // v4 → v5（0.6.4）：加入第二座巢與分房照顧。原本堆在蟻后旁邊的幼蟲和蛹，開啟後由工蟻陸續搬到各自的房間。
  4: (s) => {
    s.annex = null;
    s.tend = { carry: {} };
    s.formatVersion = 5;
    return s;
  },
  // v5 → v6（0.9.7）：加入葉巢。原本的巢照住，買了葉巢才會搬。
  5: (s) => {
    s.leaf = null;
    s.life.diary = [];               // 每天的數量從更新後開始記
    s.formatVersion = 6;
    return s;
  },
  // v6 → v7（0.10.8）：可以有好幾座葉巢。原本那一座變成第一座，房間代號不變
  6: (s) => {
    const q = s.leaf;
    if (q) {
      s.leaf = {
        nests: [{ id: q.id, kind: 'open', side: q.side, home: q.side, boughtAt: q.boughtAt, rooms: q.rooms, pipes: q.pipes, sig: q.sig, built: q.built, site: q.site, work: q.work, floor: q.floor, seen: q.seen, out: null }],
        doors: [], on: q.site ? 0 : null, queen: q.queen, next: q.next, go: q.go, escort: q.escort, meat: q.meat,
      };
    }
    s.formatVersion = 7;
    return s;
  },
  // v7 → v8（0.11.13）：加入垃圾堆，一開始是空的
  7: (s) => {
    s.refuse = newRefuse();
    s.formatVersion = 8;
    return s;
  },
  // v8 → v9（0.12.14）：可以換大餵食區。原本的照用
  8: (s) => {
    s.yard = null;
    s.formatVersion = 9;
    return s;
  },
  // v9 → v10（0.13.16）：飼養手札。從現有的紀錄補出重要時刻
  9: (s) => {
    rebuild(s);
    s.formatVersion = 10;
    return s;
  },
  // v10 → v11（0.14.24）：巢可以離開原本的位置（off、tube）、餵食區只記有勾的造景。舊的擺法照舊，不用改
  10: (s) => { s.formatVersion = 11; return s; },
  // v11 → v12（0.14.29）：管子兩頭的開口可以沿著牆移動、外側的巢自己一座。擺過的位置不變，管子重新接成最短的
  11: (s) => { if (s.leaf) for (const q of s.leaf.nests) delete q.tube; const before = useYard(s); try { if (!retube(s)) throw new Error('管子接不起來'); } finally { useYard(before); } s.formatVersion = 12; return s; },
};

// 在副本上轉換；原物件不會被修改。失敗會丟出錯誤。
export function migrateSave(save, registry = MIGRATIONS, target = FORMAT_VERSION) {
  let copy = deepClone(save);
  let guard = 0;
  while (copy.formatVersion < target) {
    const fn = registry[copy.formatVersion];
    if (typeof fn !== 'function') throw new Error(`缺少 v${copy.formatVersion} → v${copy.formatVersion + 1} 的轉換程式`);
    const from = copy.formatVersion;
    copy = fn(copy);
    if (!copy || copy.formatVersion !== from + 1) throw new Error(`v${from} 轉換結果的版本號不正確`);
    if (++guard > 100) throw new Error('轉換次數異常');
  }
  return copy;
}

// 匯入或載入時的完整流程：檢查 → 必要時在副本上轉換 → 驗證
export function prepareSave(save, registry = MIGRATIONS) {
  const fmt = checkFormat(save);
  if (fmt.status === 'invalid' || fmt.status === 'newer') return { ok: false, status: fmt.status, errors: fmt.errors, save: null, migrated: false };
  let s = save;
  let migrated = false;
  if (fmt.status === 'older') {
    try {
      s = migrateSave(save, registry);
      migrated = true;
    } catch (err) {
      return { ok: false, status: 'invalid', errors: ['格式轉換失敗：' + err.message], save: null, migrated: false };
    }
  }
  const v = validateSave(s);
  return { ok: v.ok, status: v.status, errors: v.errors, save: v.ok ? s : null, migrated };
}
