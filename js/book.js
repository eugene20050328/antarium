// 飼養手札的畫面：一本攤開的書，三個書籤（物種、成長、螞蟻）。資料在 journal.js 和 save.life.diary，這裡只負責畫。
import { h } from './ui.js';
import { icon } from './icons.js';
import { drawAnt } from './render.js';
import { dayOf, roster, whyText } from './journal.js';
import * as Life from './life.js';
import { ATTA_SHAPE, isAtta } from './species.js';
import { attaStill, drawLeafBit } from './attadraw.js';

const NS = 'http://www.w3.org/2000/svg'; const { cos, sin, max, min, round, floor, ceil } = Math;
const el = (name, attrs, ...kids) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v); e.append(...kids.filter((k) => k !== null).map((k) => (typeof k === 'string' ? document.createTextNode(k) : k))); return e; };
const DPR = () => min(3, window.devicePixelRatio || 1);
function canvas(w, ht, paint) { const c = h('canvas', { width: round(w * DPR()), height: round(ht * DPR()), style: `width:${w}px;height:${ht}px` }); const g = c.getContext('2d'); g.scale(DPR(), DPR()); paint(g); return c; }
// 照真正的身體比例畫一隻。s：1 mm 幾點
function portrait(g, x, y, a, size, caste, s, gait = 0.2) {
  const k = caste === 'queen' ? 0.25 : 0.22; const old = [drawAnt.crowd, drawAnt.base]; drawAnt.crowd = false; drawAnt.base = null; g.save(); g.translate(x, y); g.scale(s, s); drawAnt(g, { x: 0, y: 0, a, size, caste }, s * DPR(), false, { gx: -cos(a) * k * size, gy: -sin(a) * k * size, ga: a, gait, antPhase: gait }); g.restore(); [drawAnt.crowd, drawAnt.base] = old;
}
const FONT = '-apple-system, "PingFang TC", "Noto Sans TC", sans-serif';

// 物種介紹：一種螞蟻一頁。體長是文獻的範圍
const FACTS = {
  'polyrhachis-dives': {
    name: '黑棘蟻', sci: 'Polyrhachis dives', queen: 9.1, worker: 6.6,
    rows: [['分布', '台灣、東南亞、沖繩、澳洲北部'], ['環境', '低海拔的疏林、灌叢、草地、農地，還有紅樹林邊'], ['築巢', '多半在樹和灌木的低枝上，用幼蟲吐的絲把葉子縫起來'], ['一窩', '兩百多到一萬隻，常有好幾隻蟻后'], ['食物', '蜜露、植物汁液、小昆蟲'], ['體長', '工蟻 5～8 公釐，蟻后約 9 公釐'], ['習性', '沒有兵蟻；受驚時腹部往前翹']],
    source: '資料：AntWiki、Wong 與 Guénard（Asian Myrmecology 13）、花蓮縣第 65 屆科展',
  },
  'atta-cephalotes': {
    name: '切葉蟻', sci: 'Atta cephalotes', castes: [['queen', 22, '蟻后', '一窩一隻'], ['major', 14, '兵蟻', '守門、打架'], ['media', 8, '中型工蟻', '剪葉子、扛葉子'], ['minim', 3, '微型工蟻', '照顧蘑菇、幼蟲']],
    rows: [['分布', '墨西哥到南美洲'], ['環境', '熱帶雨林'], ['築巢', '挖在土裡，一間一間的房間，用通道連起來'], ['食物', '自己種的蘑菇；葉子是拿來養蘑菇的'], ['一窩', '可以到幾百萬隻，只有一隻蟻后'], ['體長', '工蟻 2～14 公釐，差了七倍'], ['習性', '有專門的垃圾房；最小的工蟻會坐在葉子上回家']],
    source: '資料：San Diego Zoo、堪薩斯大學、Antstore 飼養資料',
  },
};
// 四個階級，同一個比例
function castes(F, w, ht) {
  const H = min(ht, 340); const f = max(11, min(15, w / 16)); const k = min(w * 0.58 / 30, (H - 26) / 47); const row = F.castes.map(([, L]) => max(L * 0.96 * k, f * 2.6)); const gap = max(0, (H - 24 - row.reduce((a, b) => a + b, 0)) / 4);
  return canvas(w, H, (g) => {
    let y = 0; F.castes.forEach(([kind, L, name, what], i) => {
      const S = ATTA_SHAPE[kind]; const m = y + row[i] / 2; const cx = w * 0.29 - (S.mandible - S.gaster.c - S.gaster.rx) / 2 * L * k; attaStill(g, cx, m, -0.1, L * k, kind); if (kind === 'media') drawLeafBit(g, cx + 0.74 * L * k, m - 0.08 * L * k, -0.2, L * k * 0.8, 1);
      g.fillStyle = '#46371f'; g.font = `700 ${f}px ${FONT}`; g.fillText(name, w * 0.61, m - 1); g.font = `${f - 2}px ${FONT}`; g.fillStyle = '#7a6748'; g.fillText(what, w * 0.61, m + f + 1); y += row[i] + gap;
    });
    const yy = H - 6; g.strokeStyle = '#46371f'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(2, yy); g.lineTo(2 + 10 * k, yy); g.moveTo(2, yy - 4); g.lineTo(2, yy + 4); g.moveTo(2 + 10 * k, yy - 4); g.lineTo(2 + 10 * k, yy + 4); g.stroke(); g.fillStyle = '#46371f'; g.font = `${f - 1}px ${FONT}`; g.fillText('10 公釐', 8 + 10 * k, yy + 4);
  });
}
function species(s, w, ht) {
  if (FACTS[s.colony.species] && FACTS[s.colony.species].castes) { const F = FACTS[s.colony.species]; return [[castes(F, w, ht)], facts(F)]; }
  const F = FACTS[s.colony.species] || FACTS['polyrhachis-dives']; const k = min(19, w / 14.2, ht / 18.4); const W = w; const H = min(ht, k * 18.6);
  const pic = canvas(W, H, (g) => {
    const x = W * 0.46; portrait(g, x, k * 6, -0.42, F.queen, 'queen', k); portrait(g, x, k * 13.2, -0.3, F.worker, 'worker', k, 0.6); const f = max(11, k * 0.72); g.fillStyle = '#46371f'; g.font = `700 ${f + 1}px ${FONT}`; g.fillText('蟻后', 0, f + 4); g.fillText('工蟻', 0, k * 10.2);
    g.font = `${f - 1}px ${FONT}`; g.lineWidth = 1; const tag = (x0, y0, x1, y1, t, right) => { g.strokeStyle = '#a65c24'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.fillStyle = '#a65c24'; g.beginPath(); g.arc(x0, y0, 2, 0, 7); g.fill(); g.fillStyle = '#46371f'; g.textAlign = right ? 'right' : 'left'; g.fillText(t, x1 + (right ? -4 : 4), y1 + 4); g.textAlign = 'left'; };
    tag(x - k * 1.4, k * 13.7, x - k * 2.7, k * 16.3, '金色細毛', true); tag(x + k * 0.1, k * 13, x + k * 2.4, k * 16.3, '背上有棘刺');
    const r = W - 4; const y = H - 5; g.strokeStyle = '#46371f'; g.lineWidth = 1.5; g.beginPath(); g.moveTo(r - 5 * k, y); g.lineTo(r, y); g.moveTo(r - 5 * k, y - 4); g.lineTo(r - 5 * k, y + 4); g.moveTo(r, y - 4); g.lineTo(r, y + 4); g.stroke(); g.fillStyle = '#46371f'; g.textAlign = 'right'; g.fillText('5 公釐', r - 5 * k - 6, y + 4);
  });
  return [[pic], facts(F)];
}
const facts = (F) => [h('h3', { class: 'book-title' }, F.name, h('i', {}, F.sci)), h('dl', { class: 'facts' }, ...F.rows.flatMap(([a, b]) => [h('dt', {}, a), h('dd', {}, b)])), h('p', { class: 'book-src' }, F.source)];

const nice = (v, list) => list.find((q) => q >= v) || list[list.length - 1];
// 每天的工蟻數（最右邊是現在），加上重要時刻的編號
function chart(s, w, ht, marks, now) {
  const today = (now - s.life.origin - s.life.pausedMs) / 86400000; const P = s.life.diary.map((q) => [q[0], q[1]]).filter((q) => q[0] < today - 0.02); P.push([today, Life.counts(s).workers]); if (P.length < 2) P.unshift([max(0, today - 1), P[0][1]]);
  const x0 = P[0][0]; const x1 = P[P.length - 1][0]; const top = max(10, ...P.map((q) => q[1])); const stepY = nice(top / 4, [2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000]); const maxY = ceil(top * 1.04 / stepY) * stepY; const L = 30; const R = 40; const T = 10; const B = 24;
  const X = (d) => L + (d - x0) / max(0.5, x1 - x0) * (w - L - R); const Y = (v) => ht - B - v / maxY * (ht - B - T); const svg = el('svg', { width: w, height: ht, class: 'curve', role: 'img', 'aria-label': `工蟻數量，現在 ${P[P.length - 1][1]} 隻` });
  for (let v = 0; v <= maxY; v += stepY) svg.append(el('line', { x1: L, x2: w - R, y1: Y(v), y2: Y(v), class: 'grid' }), el('text', { x: L - 5, y: Y(v) + 4, 'text-anchor': 'end' }, String(v)));
  const stepX = nice((x1 - x0) / max(2, floor((w - L - R) / 50)), [1, 2, 3, 5, 7, 10, 14, 21, 30, 60, 90, 180, 365]); for (let d = ceil(x0 / stepX) * stepX; d <= x1 + 0.001; d += stepX) svg.append(el('text', { x: X(d), y: ht - 6, 'text-anchor': 'middle' }, `第 ${d + 1} 天`));
  const line = P.map(([d, v], i) => `${i ? 'L' : 'M'}${X(d).toFixed(1)} ${Y(v).toFixed(1)}`).join(''); svg.append(el('path', { d: `${line}L${X(x1).toFixed(1)} ${Y(0)}L${X(x0)} ${Y(0)}Z`, class: 'area' }), el('path', { d: line, class: 'line' }));
  const at = (d) => { const i = P.findIndex((q) => q[0] >= d); if (i <= 0) return P[max(0, i)][1]; const [a, u] = P[i - 1]; const [b, v] = P[i]; return u + (v - u) * (d - a) / max(1e-6, b - a); }; let last = -99;
  for (const [n, d] of marks) { const x = X(d); if (d < x0 || d > x1 || x - last < 17 || x > w - R - 9) continue; last = x; const y = Y(at(d)); svg.append(el('circle', { cx: x, cy: y, r: 9.5, class: 'gap' }), el('circle', { cx: x, cy: y, r: 7.5, class: 'dot' }), el('text', { x, y: y + 3.8, 'text-anchor': 'middle', class: 'num' }, String(n))); }
  svg.append(el('circle', { cx: X(x1), cy: Y(P[P.length - 1][1]), r: 6.5, class: 'gap' }), el('circle', { cx: X(x1), cy: Y(P[P.length - 1][1]), r: 4.5, class: 'dot' }), el('text', { x: X(x1) + 8, y: Y(P[P.length - 1][1]) + 5, class: 'now' }, String(P[P.length - 1][1]))); return svg;
}
function growth(s, w, ht) {
  const now = Date.now(); const J = s.journal; const L = s.life; const R = L.stats.hunts; const list = J.moments.map((m, i) => ({ ...m, n: i + 1 }));
  const tile = (ic, a, b) => h('div', { class: 'book-tile' }, icon(ic, 17), h('small', {}, a), h('b', {}, b));
  const left = [h('h3', {}, '工蟻數量'), chart(s, w, max(120, ht - 112), list.filter((m) => m.d).map((m) => [m.n, (m.t - L.origin - L.pausedMs) / 86400000]), now), h('div', { class: 'book-tiles' }, tile('egg', '羽化', String(L.stats.eclosed)), isAtta(s) ? tile('leaf', '搬回葉子', String(round(L.stats.delivered.sugar))) : tile('hunt', '捕獵', `${R.won} 次`), isAtta(s) ? tile('cross', '死亡', String(L.stats.diedWorkers)) : tile('ant', '犧牲', String(R.lost)))];
  const right = [h('h3', {}, '重要時刻'), list.length ? h('div', { class: 'moments' }, ...list.map((m) => h('div', { class: 'moment' }, h('span', { class: 'n' }, String(m.n)), h('div', {}, h('b', {}, m.x), h('small', {}, m.d ? `第 ${m.d} 天` : '更早', m.a ? h('em', {}, icon('moon', 12), '你不在時發生') : null, m.s ? h('span', {}, m.s) : null))))) : h('p', { class: 'small muted' }, '還沒有。第一顆卵、第一隻新工蟻都會記在這裡。')];
  return [left, right];
}
function ants(s, act) {
  const now = Date.now(); const list = roster(s, now); const J = s.journal;
  const row = (q, i) => h('div', { class: 'star-row' }, canvas(52, 44, (g) => { portrait(g, 24, 23, -0.35, 6.6, 'worker', 5.4, i * 0.27 % 1); const x = 24 - cos(-0.35) * 1.45 * 5.4; const y = 23 - sin(-0.35) * 1.45 * 5.4; const z = g.createRadialGradient(x, y, 0, x, y, 8); z.addColorStop(0, q.color + 'd0'); z.addColorStop(0.4, q.color + '66'); z.addColorStop(1, q.color + '00'); g.fillStyle = z; g.beginPath(); g.arc(x, y, 8, 0, 7); g.fill(); g.fillStyle = '#fffbe8'; g.beginPath(); g.arc(x, y, 1.5, 0, 7); g.fill(); }),
    h('div', { class: 'grow' }, h('b', {}, q.name), h('small', {}, `${q.name.startsWith(String(q.no)) ? '' : `${q.no} 號・`}${q.days}`), h('span', {}, q.why)), h('button', { type: 'button', class: 'btn ghost', 'data-find': q.id, onclick: () => act.findAnt(q.id) }, '找牠'));
  const left = [h('h3', {}, '有故事的螞蟻'), h('div', { class: 'stars' }, ...list.map(row))];
  const right = [h('div', { class: 'book-hint' }, icon('pen', 18), h('span', {}, '點一下桌上的工蟻，再按「取名」，牠就會記在這裡。')), h('h3', {}, '已經離開'), J.gone.length ? h('ul', { class: 'gone' }, ...J.gone.slice().reverse().map((q) => h('li', {}, h('b', {}, q.name || `${q.no} 號`), h('span', {}, `${q.w === 'old' ? '活最久' : q.w === 'name' ? `${q.no} 號` : whyText(q.w)}，活了${/^\d/.test(q.l) ? ' ' : ''}${q.l}`), h('small', {}, `第 ${q.d} 天${q.e}`)))) : h('p', { class: 'small muted' }, '大家都還在。')];
  return [left, right];
}

const TABS = [['species', 'leaf', '物種'], ['growth', 'egg', '成長'], ['ants', 'ant', '螞蟻']];
export function makeBook(state, act) {
  return () => {
    const s = state.save; const tab = state.bookTab || 'growth'; const small = window.innerWidth < 700 || window.innerHeight < 380;
    const W = min(616, window.innerWidth - 104 - (state.safe || 0)); const H = min(390, window.innerHeight - 20); const pw = W / 2 - 7 - (small ? 24 : 36); const ph = H - 14 - (small ? 20 : 30);
    const [left, right] = tab === 'species' ? species(s, pw, ph) : tab === 'growth' ? growth(s, pw - 6, ph) : ants(s, act); const page = (side, kids) => h('div', { class: `leafpage ${side}` }, h('div', { class: 'leaf-in' }, ...kids));
    return { title: '飼養手札', kind: 'sheet book', back: 'colony', body: h('div', { class: 'book', style: `width:${W}px;height:${H}px`, 'data-tab': tab }, page('l', left), page('r', right), h('div', { class: 'book-tabs' }, ...TABS.map(([k, ic, name]) => h('button', { type: 'button', class: k === tab ? 'on' : '', id: `tab-${k}`, onclick: () => { state.bookTab = k; act.showPanel('journal'); } }, icon(ic, 18), name)))) };
  };
}
export { dayOf };
