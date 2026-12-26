// 飼養手札的資料：每一窩一本，記在 save.journal。
// ・moments：重要時刻，每一種只記第一次，所以不會越記越多（最多 MAX_MOMENTS 筆）。
// ・stars：有故事的螞蟻，一窩最多 MAX_STARS 隻；其他螞蟻不記，幾千隻時存檔也不會變大。
// ・gone：牠們離開時留下的一行，留最近 MAX_GONE 筆。
// 紀錄是跟著 save.events 一起發生的（watch），每天的數量在 save.life.diary。這個檔案不碰畫面。
import { PREY, preyOf } from './config.js';

export const MAX_STARS = 12; export const MAX_GONE = 20; const MAX_MOMENTS = 60; const DAY = 86400000;
export const STAR_NAME_MAX = 8;
export const newJournal = () => ({ moments: [], stars: [], gone: [] });

// 養到第幾天（建立的那一天是第 1 天，休假不算）
export const dayOf = (save, t) => Math.max(1, Math.floor((t - save.life.origin - save.life.pausedMs) / DAY) + 1);

// d 為 0：更新前發生的，不知道是哪一天。away：離開遊戲時發生的
export function moment(save, k, x, t, away = false, s = '') {
  const J = save.journal; if (!J || J.moments.some((m) => m.k === k)) return; J.moments.push({ k, x, d: t === null ? 0 : dayOf(save, t), t: t === null ? 0 : t, ...(s ? { s } : {}), ...(away ? { a: 1 } : {}) });
  J.moments.sort((a, b) => a.t - b.t); if (J.moments.length > MAX_MOMENTS) J.moments.splice(1, 1);
}
const SIZES = [20, 50, 100, 200, 300, 500, 1000, 2000, 3000];
// 每一筆紀錄發生時看一下是不是第一次。H：正在進行的狩獵（舊紀錄裡沒有，只知道是麵包蟲）
export function watch(save, type, text, t, away) {
  if (!save.journal) return; const H = save.hunt; let m;
  if (type === 'egg') moment(save, 'egg', '蟻后產下第一顆卵', t, away);
  else if (type === 'worker') { moment(save, 'worker', '第一隻新工蟻出生', t, away); m = /增加到 (\d+) 隻/.exec(text); const n = SIZES.filter((v) => m && +m[1] >= v).pop(); if (n) moment(save, 'n' + n, `工蟻達到 ${n} 隻`, t, away); } else if (type === 'hunt' && text.startsWith('狩獵結束') && (!H || H.state === 'dead')) {
    const kind = H ? H.kind : 'mealworm'; m = /損失 (\d+) 隻/.exec(text); moment(save, 'prey-' + kind, `第一次抓到${preyOf(kind).name}`, t, away, `${H && H.maxGrip ? `最多 ${H.maxGrip} 隻一起咬住，` : ''}${m ? `犧牲 ${m[1]} 隻` : '沒有損失'}`);
  } else if (text.startsWith('蟻后搬進有蓋子的')) moment(save, 'dark', '蟻后搬進蟻后巢', t, away); else if (text.startsWith('蟻后搬進葉巢')) moment(save, 'leaf', '蟻后搬進第一座葉巢', t, away);
  else if (text === '第一隻兵蟻出生') moment(save, 'major', text, t, away, '頭很大，負責守巢'); else if (type === 'leaf' && text.startsWith('工蟻挖好') && text.endsWith('：蘑菇田')) moment(save, 'garden', '種了第二片蘑菇田', t, away); else if (type === 'leaf' && text.endsWith('：垃圾房')) moment(save, 'dump', '挖好垃圾房', t, away);
  else if (text.includes('兩座巢打通了')) moment(save, 'door', '兩座巢打通了', t, away); else if (text.startsWith('購買大餵食區')) moment(save, 'yard', '換成大餵食區', t, away); else if (type === 'annex' && text.includes('那一座的外側')) moment(save, 'outer', '外側接上第一座巢', t, away);
}

// ---------- 有故事的螞蟻 ----------
export const starOf = (save, id) => (save.journal ? save.journal.stars.find((q) => q.id === id) : null) || null;
const WHY = { find: (k) => `第一個發現${preyOf(k).name}`, sew: () => '縫好第一間葉巢', queen: () => '陪蟻后搬家', spared: (k) => `被${preyOf(k).name}甩開，活了下來` };
export const whyText = (w) => { const [k, v] = w.split(':'); return k === 'name' ? '你取的名字' : WHY[k] ? WHY[k](v) : ''; };
const used = (save, w) => { const J = save.journal; return J.stars.some((q) => q.w.includes(w)) || J.gone.some((q) => q.w === w); };
// 同一個理由只給第一隻。滿了就不再加（取名的例外：換掉最早一隻沒有名字的）
export function star(save, id, w) {
  const J = save.journal; const a = J && save.colony.ants.find((q) => q.id === id && q.caste === 'worker'); if (!a || (w !== 'name' && used(save, w))) return false; let q = starOf(save, id);
  if (!q) { if (J.stars.length >= MAX_STARS) { const i = w === 'name' ? J.stars.findIndex((x) => !x.name) : -1; if (i < 0) return false; J.stars.splice(i, 1); } q = { id, w: [] }; J.stars.push(q); }
  if (!q.w.includes(w)) q.w.push(w); if (q.w.length > 3) q.w.splice(1, 1); return true;
}
export function nameAnt(save, id, name) {
  if (!name) { const q = starOf(save, id); if (q) { delete q.name; q.w = q.w.filter((w) => w !== 'name'); if (!q.w.length) save.journal.stars = save.journal.stars.filter((x) => x !== q); } return true; }
  if (!star(save, id, 'name')) return false; starOf(save, id).name = name; return true;
}
// 活最久的：螞蟻依出生順序排，最前面那一隻工蟻
export const eldest = (save) => save.colony.ants.find((a) => a.caste === 'worker') || null;
export const livedDays = (save, a, now) => (a.born ? Math.max(0, Math.floor((now - a.born) / DAY)) : null);
const lived = (n) => (n === null ? '很久' : n < 1 ? '不到一天' : `${n} 天`);
// 畫面上要不要有小光點。回傳顏色
export const GLOW = { name: '#f6b93b', find: '#5bb6ea', old: '#8ccf5a', else: '#ee8a6a' };
export function glowOf(save) {
  const m = new Map(); if (!save.journal) return m; const o = eldest(save); if (o && save.colony.ants.length > 12) m.set(o.id, GLOW.old);
  for (const q of save.journal.stars) m.set(q.id, q.name ? GLOW.name : q.w.some((w) => w.startsWith('find')) ? GLOW.find : GLOW.else); return m;
}
// 死掉時留一行。在從族群裡移除之前呼叫。no：現在是幾號
export function farewell(save, id, no, t, text) {
  const J = save.journal; if (!J) return; const q = starOf(save, id); const a = save.colony.ants.find((x) => x.id === id); const old = eldest(save) === a && save.colony.ants.length > 12; if (!a || (!q && !old)) return;
  const why = /飢餓|缺乏/.test(text) ? '餓死了' : (/被(.+)咬死/.exec(text) || [])[1] ? `被${/被(.+)咬死/.exec(text)[1]}咬死` : (/被(.+)踢死/.exec(text) || [])[1] ? `被${/被(.+)踢死/.exec(text)[1]}踢死` : save.hunt ? `抓${preyOf(save.hunt.kind).name}時犧牲` : '離開了';
  J.gone.push({ name: (q && q.name) || '', no, w: q ? (q.w.find((x) => x !== 'name') || q.w[0]) : 'old', l: lived(livedDays(save, a, t)), e: why, d: dayOf(save, t) }); if (J.gone.length > MAX_GONE) J.gone.shift(); J.stars = J.stars.filter((x) => x !== q);
}
// 手札第三頁的名單：活最久的一定在，其餘依取名、加入的先後
export function roster(save, now) {
  const no = new Map(); let n = 0; for (const a of save.colony.ants) if (a.caste === 'worker') no.set(a.id, [++n, a]); const o = eldest(save); const G = glowOf(save); const list = [...save.journal.stars].sort((a, b) => !!b.name - !!a.name);
  if (o && !list.some((q) => q.id === o.id)) list.splice(list.filter((q) => q.name).length, 0, { id: o.id, w: [] });
  return list.filter((q) => no.has(q.id)).map((q) => { const [k, a] = no.get(q.id); const why = [...(o && q.id === o.id ? ['活最久'] : []), ...q.w.filter((w) => w !== 'name' || q.w.length < 2).map(whyText)]; return { id: q.id, name: q.name || `${k} 號`, no: k, a, days: lived(livedDays(save, a, now)), why: why.slice(0, 2).join('、'), color: G.get(q.id) || GLOW.else }; });
}

// ---------- 存檔 ----------
const isText = (v, n) => typeof v === 'string' && v.length <= n; const isInt = (v, n) => Number.isInteger(v) && v >= 0 && v <= n;
export function validJournal(J) {
  return !!J && typeof J === 'object' && [J.moments, J.stars, J.gone].every(Array.isArray) && J.moments.length <= MAX_MOMENTS && J.stars.length <= MAX_STARS && J.gone.length <= MAX_GONE
    && J.moments.every((m) => m && isText(m.k, 24) && isText(m.x, 40) && isInt(m.d, 1e6) && Number.isFinite(m.t) && (m.s === undefined || isText(m.s, 60))) && new Set(J.moments.map((m) => m.k)).size === J.moments.length
    && J.stars.every((q) => q && isText(q.id, 80) && Array.isArray(q.w) && q.w.length > 0 && q.w.length <= 3 && q.w.every((w) => isText(w, 30)) && (q.name === undefined || (isText(q.name, STAR_NAME_MAX) && q.name.length > 0))) && new Set(J.stars.map((q) => q.id)).size === J.stars.length
    && J.gone.every((q) => q && isText(q.name, STAR_NAME_MAX) && isInt(q.no, 1e6) && isText(q.w, 30) && isText(q.l, 12) && isText(q.e, 30) && isInt(q.d, 1e6));
}
// 0.13 以前的存檔：從留下來的紀錄、里程碑、每天的數量補出重要時刻。查不到日期的寫「更早」
export function rebuild(save) {
  save.journal = newJournal(); const L = save.life; const M = L.milestones || {}; const hunt = save.hunt; save.hunt = null; const S = L.stats.hunts;
  if (M.firstEgg) moment(save, 'egg', '蟻后產下第一顆卵', M.firstEgg); if (M.firstWorker) moment(save, 'worker', '第一隻新工蟻出生', M.firstWorker); if (M.reached20) moment(save, 'n20', '工蟻達到 20 隻', M.reached20);
  // 每天的數量：第一次超過的那一天。更新前就超過的不補
  const D = L.diary; for (const n of SIZES) { const i = D.findIndex((q) => q[1] >= n); if (i > 0) { const t = L.origin + L.pausedMs + (D[i][0] - 0.5) * DAY; moment(save, 'n' + n, `工蟻達到 ${n} 隻`, Math.min(t, save.lastSettledAt || t)); } }
  if (save.leaf) {
    const at = (f) => save.leaf.nests.filter(f).map((q) => q.boughtAt).sort((a, b) => a - b)[0]; const one = at((q) => q.kind === 'open'); const dark = at((q) => q.kind === 'dark'); const out = at((q) => 'EW'.includes(q.home));
    if (one) moment(save, 'nest', '接上第一座葉巢', one); if (dark) moment(save, 'darkbuy', '接上蟻后巢', dark); if (out) moment(save, 'outer', '外側接上第一座巢', out);
  }
  if (save.yard) moment(save, 'yard', '換成大餵食區', save.yard.boughtAt);
  for (const e of save.events) if (!(e.type === 'worker' && /增加到/.test(e.text))) watch(save, e.type, e.text, e.t, !!e.offline);
  if (S.won > 0 && !save.journal.moments.some((m) => m.k === 'prey-mealworm')) { moment(save, 'prey-mealworm', '第一次抓到麵包蟲', null); save.journal.moments[0].t = (M.firstWorker || M.firstEgg || L.origin) + 1; save.journal.moments.sort((a, b) => a.t - b.t); }      // 不知道是哪一天，排在第一隻新工蟻後面
  save.hunt = hunt; return save.journal;
}
export const PREY_KEYS = PREY.map((k) => 'prey-' + k);
