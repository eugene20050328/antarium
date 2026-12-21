// 存檔格式：建立、驗證、轉換、結算
import {
  APP_VERSION, FORMAT_VERSION, SAVE_KIND, SPECIES, START_WORKERS, WORLD,
  MAX_EVENTS, NAME_MAX_LEN,
} from './config.js';
import { newColonyId, newAntId, seededRandom, cleanName, deepClone } from './util.js';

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
      nest: { type: 'test-tube', id: 'tube-1' },
      ants,
      brood: { eggs: 0, larvae: 0, pupae: 0 },
    },
    economy: { coins: 0 },
    food: { sugarWater: 0, water: 0, protein: 0 },
    events: [{ t: now, type: 'founded', text: `建立族群「${name}」：一后五工，住進試管` }],
    view: null,
    settings: {},
  };
}

export function countAnts(save) {
  let queens = 0; let workers = 0;
  for (const a of save.colony.ants) {
    if (a.caste === 'queen') queens++;
    else if (a.caste === 'worker') workers++;
  }
  const b = save.colony.brood;
  return { queens, workers, eggs: b.eggs, larvae: b.larvae, pupae: b.pupae, adults: queens + workers };
}

export function addEvent(save, type, text, now = Date.now()) {
  save.events.push({ t: now, type, text });
  if (save.events.length > MAX_EVENTS) save.events.splice(1, save.events.length - MAX_EVENTS); // 保留建群事件
}

// 時間結算。第 1 天沒有成長模擬，只推進「最後結算時間」。
// 時間倒退時不回撥、不重複發放；等時鐘追上後才繼續。
export function settle(save, now) {
  if (!Number.isFinite(now)) return { advancedMs: 0, clockBack: false };
  if (now < save.lastSettledAt) return { advancedMs: 0, clockBack: true };
  const advancedMs = now - save.lastSettledAt;
  save.lastSettledAt = now;
  return { advancedMs, clockBack: false };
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
export function validateSave(save) {
  const fmt = checkFormat(save);
  if (fmt.status !== 'ok') return fmt.status === 'older'
    ? { ok: false, status: 'older', errors: ['需要先轉換格式'] }
    : fmt;
  const e = [];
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
  if (c.species !== SPECIES.id) e.push('物種不符');
  if (!c.nest || c.nest.type !== 'test-tube' || typeof c.nest.id !== 'string') e.push('巢位資料無效');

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
      if (!isNum(a.x) || !isNum(a.y) || a.x < 0 || a.y < 0 || a.x > WORLD.w || a.y > WORLD.h) { e.push(`第 ${i + 1} 隻個體位置超出範圍`); break; }
      if (!isNum(a.a)) { e.push(`第 ${i + 1} 隻個體方向無效`); break; }
    }
    if (queens !== 1) e.push(`蟻后數量應為 1，實際為 ${queens}`);
  }
  const b = c.brood;
  if (!b || !isCount(b.eggs, 1e6) || !isCount(b.larvae, 1e6) || !isCount(b.pupae, 1e6)) e.push('卵、幼蟲或蛹的數量無效');

  if (!save.economy || !isCount(save.economy.coins, 1e12)) e.push('金幣數量無效');
  const f = save.food;
  if (!f || ![f.sugarWater, f.water, f.protein].every((v) => isNum(v) && v >= 0 && v <= 1e9)) e.push('食物數量無效');

  if (!Array.isArray(save.events) || save.events.length > MAX_EVENTS) e.push('事件紀錄無效');
  else if (!save.events.every((ev) => ev && isNum(ev.t) && typeof ev.type === 'string' && typeof ev.text === 'string')) e.push('事件紀錄內容無效');

  if (save.view !== null && save.view !== undefined) {
    const v = save.view;
    if (typeof v !== 'object' || !isNum(v.cx) || !isNum(v.cy) || !isNum(v.z)) e.push('鏡頭資料無效');
  }
  if (save.settings !== undefined && (typeof save.settings !== 'object' || save.settings === null)) e.push('設定資料無效');

  return { ok: e.length === 0, status: e.length ? 'invalid' : 'ok', errors: e };
}

// ---------- 格式轉換 ----------
// MIGRATIONS[n] 把 v(n) 轉成 v(n+1)。第 1 天只有 v1，因此是空的。
export const MIGRATIONS = {};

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
