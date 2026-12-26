// 內頁：餵食、族群、商店、設定，以及收在設定裡的備份與開發者資料。
// 平常只放圖示、量表和按鈕；說明收在標題旁的「？」，除錯用的數字收在「開發者資料」。
import { casteOf, isAtta, speciesOf } from './species.js';
import { attaCard } from './attadraw.js';
import { ECON, NESTS, HUNT, PREY, preyMeat, preyOf, LIFE, REFUSE, SECOND, MAX_LOCAL_BACKUPS, APP_VERSION, FORMAT_VERSION, DB_NAME, BASE_PATH } from './config.js';
import { fmtDateTime, fmtTime } from './util.js';
import { countAnts } from './schema.js';
import * as Life from './life.js';
import { huntStatus } from './hunt.js';
import { WASTE_NAME, cleanShare, wasteCount } from './refuse.js';
import { larderSlot } from './geometry.js';
import { drawNestPreview, drawPrey } from './render.js';
import { drawLeafNest, drawLid } from './leafdraw.js';
import { newYard, yardPrice } from './yard.js';
import { yardPreview } from './yarddraw.js';
import { LEAF_BOX, PLACE_NAME, SLOT, leafCap, nestCap, placed, planLeaf } from './leafnest.js';
import { moveBlocks } from './place.js';
import { h, kv } from './ui.js';
import { icon } from './icons.js';
import { makeBook } from './book.js';
import { insectArt } from './preydraw.js';

// 一般時間：超過兩天只寫幾天，不寫到分
export const lasting = (hours) => (hours >= 48 ? `${Math.round(hours / 24)} 天` : hours >= 10 ? `${Math.round(hours)} 小時` : Life.fmtDur(hours * 3600));
const bar = (kind, share) => h('div', { class: 'bar' + (share <= 0 ? ' empty' : '') }, h('i', { class: kind, style: `width:${Math.round(Math.max(0, Math.min(1, share)) * 100)}%` }));
const price = (n) => [icon('coin', 17), String(n)];
const btn = (cls, attrs, ...kids) => h('button', { type: 'button', ...attrs, class: 'btn ' + cls }, ...kids);
// 「已適應的工蟻 19 / 20 隻」這類原因只拿第一個，卡片上放得下
const first = (list) => (Array.isArray(list) ? list[0] : list) || '';

export function makePages(state, act) {
  // ---------- 餵食 ----------
  function feed() {
    const s = state.save; const L = s.life; const c = countAnts(s); const M = Life.proteinInfo(s); const pcs = Math.ceil(M.left - 1e-6); const P = HUNT.mealworm;
    const full = P.meat.reduce((p, q) => p + q, 0); const block = Life.preyBlock(s);
    const row = (ic, name, num, share, kind, note, button) => h('div', { class: 'feed-row' }, icon(ic, 42), h('div', { class: 'feed-mid' }, h('div', { class: 'feed-name' }, h('b', {}, name), h('span', { id: `num-${kind}` }, num)), bar(kind, share), note), button);
    const meatNote = s.hunt ? h('small', { id: 'proteinLine' }, huntStatus(s).text.split('\n')[0])
      : h('small', { id: 'proteinLine', class: c.larvae && M.hours < 1 ? 'warn-text' : '' }, !c.larvae ? '現在沒有幼蟲，不會消耗' : M.left > 0 ? `還能撐 ${lasting(M.hours)}` : '吃完了，該補充了');
    const P2 = speciesOf(s); const at = isAtta(s);
    const body = h('div', { class: 'feed' }, at ? null :
      row('worm', '蛋白質', `${pcs} 份`, M.left / HUNT.barFull, 'pro', meatNote,
        btn('pro', { id: 'btnPrey', disabled: state.readOnly || !!block, title: block || null, onclick: () => act.showPanel('prey') }, '放獵物')));
    for (const kind of ['sugar', 'water']) {
      const amt = kind === 'sugar' ? s.food.sugarWater : s.food.water; const cap = Life.dishCap(s, kind); const pond = s.feeders[kind].k === 'pond'; const q = Life.fillQuote(s, kind); const hungry = L.hunger[kind] > 0; const k = kind === 'sugar' ? 'sug' : 'wat';
      const label = amt >= cap ? ['已經滿了'] : q.aid ? [`免費領 ${q.add} ${Life.unitOf(s, kind)}`] : q.add <= 0 ? ['金幣不夠'] : q.full ? ['加滿', ...price(q.cost)] : [`補 ${Math.round(q.add)} ${Life.unitOf(s, kind)}`, ...price(q.cost)];
      const S = Life.supplyInfo(s, kind);
      body.append(row(kind === 'sugar' ? (at ? 'leaf' : 'honey') : 'water', Life.kindName(s, kind), hungry ? '沒有了' : `還能撐 ${lasting(S.hours)}`, S.share, at && kind === 'sugar' ? 'ok' : k,
        h('small', { class: hungry ? 'bad-text' : '' }, at && kind === 'sugar' ? `枝條 ${Math.floor(amt)}／${cap} 片・蘑菇田 ${Math.floor(S.nest)}` : `${pond ? '水池' : s.yard ? '碗裡' : '盤子'} ${Math.floor(amt)}／${cap}・巢裡 ${Math.floor(S.nest)}`),
        btn(k, { id: `btnFill-${kind}`, disabled: state.readOnly || q.add <= 0, onclick: () => act.fill(kind) }, ...label)));
    }
    // 清潔度：乾淨是滿格，垃圾堆越大越短；清理之後回到滿格
    const W = wasteCount(s); const neat = cleanShare(s);
    body.append(row('broom', '清潔度', W.all ? `垃圾 ${W.all} 件` : '100%', neat, W.all >= REFUSE.full ? 'neat dirty' : 'neat', h('small', { id: 'wasteLine' }, W.all ? Object.entries(WASTE_NAME).filter(([k]) => W[k]).map(([k, name]) => `${name} ${W[k]}`).join('・') : at ? '垃圾房是空的' : '角落沒有垃圾'), btn('ghost', { id: 'btnClean', disabled: state.readOnly || !W.all, onclick: () => act.cleanWaste() }, W.all ? '清理' : '很乾淨')));
    const lock = state.readOnly || !!s.move || !!s.hunt;
    body.append(h('div', { class: 'ghost-row' }, ...['sugar', 'water'].filter((k) => s.feeders[k].k !== 'pond').map((k) => btn('ghost', { id: `btnMove-${k}`, disabled: lock, onclick: () => act.startPlacing(k) }, icon('move', 16), `移動${Life.dishName(s, k)}`))));
    if (at) return { title: '餵食', kind: 'side', body, help: ['中型工蟻會剪下葉子扛回巢裡，微型工蟻把葉子切碎種成蘑菇。全窩都吃蘑菇，不吃葉子。', '葉子剪光了，蘑菇田裡的養分還能撐一陣子。', `金幣不夠時，每小時可以免費領一次 ${ECON.aid.drops} 片。`, '空繭和死掉的螞蟻會搬到垃圾房；垃圾房挖好之前，先堆在餵食區的角落。'] }; void P2;
    return { title: '餵食', kind: 'side', body, help: [
      `只有幼蟲吃蛋白質：現在 ${c.larvae} 隻，每隻每小時吃 ${LIFE.eat.larva.protein} 份。一隻${P.name}是 ${full} 份，大的獵物更多。`,
      '工蟻會自己出門，把糖水和水搬回巢裡存著，所以盤子空了不代表斷糧。',
      `金幣不夠時，每小時可以免費領一次 ${ECON.aid.drops} 滴。`,
      '空繭、獵物殼和死掉的螞蟻，工蟻會自己堆到離巢口最遠的角落。',
      '工蟻太少時圍不住獵物，掙扎時也可能有工蟻死掉。',
    ] };
  }

  // ---------- 族群 ----------
  const EVENT_ICON = { egg: 'egg', larva: 'larva', pupa: 'pupa', worker: 'ant', milestone: 'ant', buy: 'ant', adapted: 'ant', death: 'cross', hunt: 'hunt', protein: 'worm', space: 'home', move: 'home', annex: 'home', delivery: 'honey', vacation: 'moon', leaf: 'leaf', waste: 'broom' };
  // 舊版寫進存檔的紀錄也不顯示放慢的說明
  const plain = (text) => text.replace(/，(蟻后產卵變慢|幼蟲會長得比較慢)/, '');
  const news = (n) => state.save.events.filter((e) => EVENT_ICON[e.type]).slice(-n).reverse();
  function colony() {
    const s = state.save; const c = countAnts(s); const L = s.life; const cap = Life.nestCapacity(s); const wf = Life.workforce(s); const next = Life.nextWorker(s);
    const stage = (ic, n, name, big) => h('div', { class: 'stage' + (big ? ' big' : '') }, h('div', { class: 'ring' }, icon(ic, 40)), h('b', { id: `n-${ic}` }, String(n)), name);
    const go = () => h('span', { class: 'go' }, '›');
    const line = h('div', { class: 'stages' }, stage('queen', c.queens, '蟻后'), go(), stage('egg', c.eggs, '卵'), go(), stage('larva', c.larvae, '幼蟲'), go(), stage('pupa', c.pupae, '蛹'), go(), stage('ant', c.workers, '工蟻', true));
    const nextBox = h('div', { class: 'box' }, '下一隻新工蟻',
      h('div', { class: 'num', id: 'nextWorker' }, L.vacation ? '休假中' : !next ? '等蟻后產卵' : next.left < 60 ? '快出來了' : `約 ${lasting(next.left / 3600)}`),
      next && !L.vacation ? bar('ok', next.share) : null);
    const room = h('div', { class: 'box' }, '巢裡的空位', h('div', { class: 'num' }, `${c.workers}／${cap}`), bar(Life.crowded(s) ? 'pro' : 'sug', c.workers / cap),
      s.move ? moveNote(s) : s.leaf ? leafNote(s) : s.annex ? annexNote(s) : wf.adapting ? h('small', {}, `${wf.adapting} 隻正在適應`) : null);
    const list = news(3);
    // 不用 button 當容器：Safari 的 button 不會限制裡面文字的寬度，長句會超出去
    const box = h('div', { class: 'box news', id: 'goLog', role: 'button', tabindex: '0', onclick: () => act.showPanel('log') }, '最近發生的事', ...(list.length ? list.map((e) => h('div', { class: 'news-line' }, icon(EVENT_ICON[e.type], 15), h('span', {}, plain(e.text)))) : [h('small', {}, '還沒有')]));
    const book = h('button', { type: 'button', class: 'box book-door', id: 'goJournal', onclick: () => act.showPanel('journal') }, icon('book', 40), '飼養手札');
    if (isAtta(s)) { const n = { minim: 0, media: 0, major: 0 }; for (const a of s.colony.ants) if (a.caste === 'worker') n[casteOf(a)]++; nextBox.append(h('small', { id: 'castes' }, ...[['微型', n.minim], ['中型', n.media], ['兵蟻', n.major]].flatMap(([k, v]) => [h('span', { class: 'nowrap' }, `${k} ${v}`), ' ']))); }
    return { title: s.colony.name, kind: 'sheet', edit: state.readOnly ? null : act.renameColony, body: h('div', {}, line, h('div', { class: 'boxes' }, nextBox, room, box, book)), help: [
      `${speciesOf(s).name}（${speciesOf(s).sci}）。卵孵化成幼蟲，幼蟲結繭變成蛹，再羽化成工蟻。`,
      '巢越寬敞，族群越有發展的空間。快住滿時可以到商店看看。',
      ...(isAtta(s) ? ['工蟻分三種體型：微型照顧蘑菇田，中型剪葉子和搬土，兵蟻守在巢裡。兵蟻要到 40 隻以後才會出現。'] : []),
    ] };
  }
  function moveNote(s) {
    const m = Life.moveCensus(s);
    return h('small', { id: 'moveNote' }, s.move.scouts && !s.move.started ? '搬家中：工蟻正在探路' : `搬家中：${m.nest.queens + m.nest.workers} 隻已進新巢`);
  }
  // 葉巢：正在縫第幾間、大約還要多久；搬家時寫住進去幾隻
  function leafNote(s) {
    const q = Life.sewInfo(s); const out = [];
    if (Life.leafMoving(s) && s.colony.nest.type !== 'leaf') out.push(`${s.colony.ants.filter((a) => a.base === 'leaf').length} 隻已搬進葉巢`);
    if (q) out.push(q.stopped ? (isAtta(s) ? '先停工' : '沒有幼蟲吐絲，先停工') : `正在${speciesOf(s).make}${s.leaf.nests[q.n].kind === 'dark' ? '蟻后巢' : ''}第 ${q.i + 1} 間，${q.left < 90 ? '快好了' : `約 ${lasting(q.left / 3600)}`}`);
    else if (!out.length) out.push(`${placed(s.leaf).length > 1 ? `${placed(s.leaf).length} 座巢，` : isAtta(s) ? '土巢' : '葉巢'}有 ${placed(s.leaf).reduce((n, x) => n + x.nest.built, 0)} 間房`);
    return h('small', { id: 'leafNote' }, out.join('・'));
  }
  function annexNote(s) {
    const a = Life.annexCensus(s);
    return h('small', { id: 'annexHint' }, s.annex.open ? `壓克力巢 ${a.nest.workers}・石膏巢 ${a.annex.workers}` : '工蟻正在探路，回來後才會搬進石膏巢');
  }
  function log() {
    const ul = h('ul', { class: 'list events' });
    for (const ev of state.save.events.slice(-60).reverse()) ul.append(h('li', {}, h('time', {}, fmtDateTime(ev.t)), plain(ev.text), ev.offline ? h('span', { class: 'muted small' }, '（離線期間）') : null));
    return { title: '全部紀錄', kind: 'sheet', back: 'colony', body: ul };
  }

  // ---------- 放一隻獵物 ----------
  const preyPics = {};
  function preyArt(kind) {
    if (preyPics[kind]) return preyPics[kind]; const cv = h('canvas', { class: 'prey-art', width: 330, height: 330 }); const g = cv.getContext('2d'); const z = g.createRadialGradient(165, 145, 20, 165, 165, 250); z.addColorStop(0, '#fff8e6'); z.addColorStop(1, { mealworm: '#e8d3a0', cricket: '#d9c08e', roach: '#d6c4a6', hopper: '#c9cf9a', spider: '#cdbd9f' }[kind]); g.fillStyle = z; g.fillRect(0, 0, 330, 330);
    const k = 9.6; g.translate(165, 165); g.scale(k, k); if (kind === 'mealworm') { g.rotate(-0.55); g.translate(8, 0); const P = HUNT.mealworm; drawPrey(g, P.meat.map((_, i) => [-i * P.gap, Math.sin(i * 0.7) * 1.1]), P.meat, false); } else { const [t, x, y] = { cricket: [-0.62, -1.4, 1.6], roach: [-0.7, -1.4, 1.6], hopper: [-0.78, 1.4, 1], spider: [-0.75, 0, 0.6] }[kind]; g.translate(x, y); g.rotate(t); insectArt(g, kind, t); }
    return (preyPics[kind] = cv);
  }
  function prey() {
    const s = state.save; const w = countAnts(s).workers;
    return { title: '放一隻獵物', kind: 'sheet', coins: s.economy.coins, back: 'feed', body: h('div', { class: 'cards prey-cards' }, ...PREY.map((kind) => {
      const P = preyOf(kind); const why = Life.preyBlock(s, kind); const note = kind === 'roach' && !(s.yard && ['stones', 'plants'].some((k) => s.yard.props.includes(k))) ? '跑得很快，不好追' : P.note;
      const lock = Life.preyLocked(s, kind);
      if (lock) return h('div', { class: 'card locked', 'data-lock': kind }, h('div', { class: 'art' }, preyArt(kind)), h('b', {}, P.name), h('small', { class: 'prey-note' }, `${P.need} 隻以上開放`), h('div', { class: 'prey-facts' }), h('div', { class: 'card-btns' }, btn('main', { 'data-prey': kind, disabled: true, title: why }, icon('ant', 13), `${w} / ${P.need}`)));
      return h('div', { class: 'card' }, h('div', { class: 'art' }, preyArt(kind)), h('b', {}, P.name), h('small', { class: 'prey-note' }, note), h('div', { class: 'prey-facts' }, h('span', {}, icon('worm', 13), `${preyMeat(kind)} 份`)), h('div', { class: 'card-btns' }, btn('main', { 'data-prey': kind, disabled: state.readOnly || !!why, title: why || null, onclick: () => act.startPlacing('prey', kind) }, ...price(P.price))));
    })), help: ['族群越大，開放的獵物越多。難抓的獵物，工蟻會叫更多同伴一起來。', '工蟻不夠時圍不住獵物，會先退回巢裡。可以用鑷子把獵物拿走。', '蟋蟀和蚱蜢要咬住後腿才跳不動；有大石頭或小植物的時候，蟑螂會躲到底下；蜘蛛會反擊，工蟻可能受傷死掉。', '第一次抓到每一種，都會記在飼養手札裡。'] };
  }

  // ---------- 商店 ----------
  const art = {};
  function nestArt(type) {
    if (type === 'dark' && !art.dark) {
      // 蓋子半開：看得出有蓋子，也看得到裡面
      const cv = h('canvas', { class: 'nest-preview', id: 'darkPreview', width: 480, height: 360 }); const B = LEAF_BOX.e; const g = cv.getContext('2d'); const k = 480 / (B.x1 - B.x0 + 4);
      g.fillStyle = '#dcac6d'; g.fillRect(0, 0, 480, 360); g.setTransform(k, 0, 0, k, -(B.x0 - 2) * k, -(B.y0 + 14) * k); drawLeafNest(g, { id: 'shop-dark', kind: 'dark', side: 'e', sig: 'shopd', ...planLeaf('shop', 'e', 'dark'), built: 0, site: false }, k, 1, { mini: true }); drawLid(g, 'e', 0.62); art.dark = cv;
    }
    if (type === 'leaf' && !art.leaf) {
      // 買來的樣子：空的盒子，只有枝條和葉子
      const cv = h('canvas', { class: 'nest-preview', id: 'leafPreview', width: 480, height: 360 }); const B = LEAF_BOX.e; const g = cv.getContext('2d'); const k = 480 / (B.x1 - B.x0 + 4);
      g.fillStyle = '#dcac6d'; g.fillRect(0, 0, 480, 360); g.setTransform(k, 0, 0, k, -(B.x0 - 2) * k, -(B.y0 + 14) * k); drawLeafNest(g, { id: 'shop', kind: 'open', side: 'e', sig: 'shop', ...planLeaf('shop', 'e'), built: 0, site: false }, k, 1, { mini: true }); art.leaf = cv;
    }
    if (!art[type]) { const cv = h('canvas', { class: 'nest-preview', id: type === 'acrylic' ? 'nestPreview' : 'annexPreview' }); drawNestPreview(cv, type, false); cv.style.height = ''; art[type] = cv; }
    return art[type];
  }
  function card({ pic, name, note, noteId, warn, buttons, locked }) {
    return h('div', { class: 'card' + (locked ? ' locked' : '') }, h('div', { class: 'art' }, pic), h('b', {}, name), h('small', { id: noteId || null, class: warn ? 'warn-text' : '' }, note), h('div', { class: 'card-btns' }, ...buttons));
  }
  function shop() {
    const s = state.save; if (isAtta(s)) return shopAtta(s); const w = Life.workforce(s); const tube = s.colony.nest.type === 'test-tube'; const p = ECON.price.worker; const cards = []; const later = []; const top = [];
    if (s.move) {
      const m = Life.moveCensus(s); const all = s.colony.ants.length; const inNest = m.nest.queens + m.nest.workers;
      top.push(h('div', { class: 'box wide' }, h('div', { class: 'feed-name' }, h('b', {}, '搬家中'), h('span', {}, `${inNest}／${all}`)), bar('ok', inNest / all), moveNote(s)));
    } else {
      // 沒有蓋子的葉巢可以重複買；有蓋子的蟻后巢一窩一座
      const why = Life.leafBlocks(s);
      cards.push(card({ pic: nestArt('leaf'), name: NESTS.leaf.name, noteId: 'leafHint', warn: why.length > 0, note: why.length ? first(why) : s.leaf ? '再接一座，工蟻自己縫' : '空的，工蟻自己縫房間',
        buttons: [btn('main', { id: 'btnLeaf', disabled: state.readOnly || why.length > 0, onclick: () => act.beginLeaf('open') }, ...price(NESTS.leaf.price))] }));
      const no = Life.leafBlocks(s, 'dark'); const have = s.leaf && s.leaf.nests.some((q) => q.kind === 'dark');
      const dark = card({ pic: nestArt('dark'), name: NESTS.dark.name, noteId: 'darkHint', locked: !s.leaf, warn: !!s.leaf && !have && no.length > 0, note: no.length ? first(no) : '有蓋子，給蟻后和卵住', buttons: [btn('main', { id: 'btnDark', disabled: state.readOnly || no.length > 0, onclick: () => act.beginLeaf('dark') }, ...(have ? ['已經有了'] : price(NESTS.dark.price)))] });
      if (s.leaf) cards.push(dark); else later.push(dark);
    }
    // 大餵食區：買過之後可以重新佈置
    if (!s.move) {
      const no = Life.yardBlocks(s, s.yard ? s.yard.props : []); const early = !s.leaf; if (!art.yard) { const cv = yardPreview(newYard('grass', ['hill', 'pond', 'stones'], 'shop', 0, 0), 1.8); cv.className = 'nest-preview'; art.yard = cv; }
      const yard = card({ pic: art.yard, name: s.yard ? '佈置餵食區' : '大餵食區', noteId: 'yardHint', locked: early, warn: !early && no.length > 0, note: no.length ? first(no) : s.yard ? '換地面、換造景' : '自己挑地面和造景', buttons: [btn('main', { id: 'btnYard', disabled: state.readOnly || no.length > 0, onclick: () => act.beginYard() }, ...price(`${yardPrice(s.yard, s.yard ? s.yard.props : [])}+`))] });
      if (early) later.push(yard); else cards.push(yard);
    }
    // 舊的兩種巢不再販售；只有自動測試會打開，用來確認舊存檔搬到一半也能接著搬
    const oldShop = !s.move && !s.leaf && window.__ANTARIUM_OLD_SHOP;
    if (oldShop && tube) {
      const why = Life.moveBlocks(s);
      cards.push(card({ pic: nestArt('acrylic'), name: NESTS.acrylic.name.replace('透明', ''), noteId: 'moveHint', warn: why.length > 0, note: why.length ? first(why) : `可以搬了，住 ${NESTS.acrylic.capacity} 隻`,
        buttons: [btn('main', { id: 'btnMoveNest', disabled: state.readOnly || why.length > 0, onclick: act.beginMove }, ...price(NESTS.acrylic.price))] }));
    }
    if (!s.annex && window.__ANTARIUM_OLD_SHOP && !s.leaf) {
      const why = Life.annexBlocks(s); const early = tube || s.move;
      const plaster = card({ pic: nestArt('plaster'), name: NESTS.plaster.name.replace('仿生', ''), noteId: 'annexState', locked: early, warn: !early && why.length > 0, note: early ? '要先住進壓克力巢' : why.length ? first(why) : `多住 ${NESTS.plaster.capacity} 隻`,
        buttons: [btn('main', { id: 'btnAnnex', disabled: state.readOnly || why.length > 0, onclick: act.beginAnnex }, ...price(NESTS.plaster.price))] });
      if (early) later.push(plaster); else cards.push(plaster);
    }
    // 工蟻：住試管時先算好還差幾隻才能搬家
    const lack = tube && !s.move ? w.lack : 0; const why1 = Life.buyBlock(s, 1); const whyN = lack > 1 ? Life.buyBlock(s, lack) : why1;
    const wait = tube && !s.move && !lack && w.adapting > 0 && w.missing > 0;
    cards.push(card({ pic: icon('ant', 62), name: '工蟻', noteId: wait ? 'lackOk' : null, warn: !!why1, note: wait ? `${w.adapting} 隻適應完就夠了` : why1 || (w.adapting ? `${w.adapting} 隻適應中` : `${Life.fmtDur(ECON.adaptSeconds)}後上工`),
      buttons: [lack > 0 ? btn('main', { id: 'btnBuyLack', disabled: state.readOnly || !!whyN, onclick: () => act.buyAnts(lack, true) }, `補 ${lack} 隻`, ...price(lack * p)) : null,
        lack === 1 ? null : btn(lack > 0 ? 'ghost' : 'main', { id: 'btnBuy1', disabled: state.readOnly || !!why1, onclick: () => act.buyAnts(1) }, lack > 0 ? '1 隻' : null, ...price(p))] }));
    const prey = Life.preyBlock(s);
    cards.push(card({ pic: preyArt('cricket'), name: '獵物', warn: !!prey, note: prey || '五種，補充蛋白質', buttons: [btn('main', { id: 'btnShopPrey', disabled: state.readOnly || !!prey, onclick: () => act.showPanel('prey') }, '挑一種')] }));
    if (!tube) { const no = Life.secondBlocks(s); cards.push(card({ pic: attaArt(), name: '切葉蟻', noteId: 'secondHint', warn: !s.second && no.length > 0, note: s.second ? '在第二張桌子' : no.length ? first(no) : '再擺一張桌子', buttons: [s.second ? btn('main', { id: 'btnSecond', onclick: () => act.switchTable(2) }, '過去看看') : btn('main', { id: 'btnSecond', disabled: state.readOnly || no.length > 0, onclick: () => act.beginSecond() }, ...price(SECOND.price))] })); }
    return { title: '商店', kind: 'sheet', coins: s.economy.coins, body: h('div', {}, ...top, h('div', { class: 'cards' }, ...cards, ...later), s.leaf ? myNests(s) : null), help: [
      `金幣來自螞蟻：搬回 1 滴食物 +${ECON.income.delivery}、產下 1 顆卵 +${ECON.income.egg}、搬回 1 份獵物 +${ECON.income.meat}。`,
      `有 ${ECON.moveWorkers} 隻適應好的工蟻，就能買葉巢。裡面是空的，工蟻會用幼蟲吐的絲把葉子縫成房間。`,
      '買來的工蟻會從餵食區自己走回巢。自己羽化的不用適應。',
      '每一窩縫出來的房間和通道都不一樣。離開遊戲也會繼續縫，但一定要有幼蟲才有絲。',
      '巢可以接在餵食區的上下左右。相鄰的兩座縫好後會打通。蟻后巢有蓋子，在房間裡蓋著，走近看才會打開。',
      '大餵食區有原本的三倍半大。先選地面、勾造景，送來時就擺好了，之後也能再換。',
      '右邊和左邊的巢縫好四間後，外側還可以再接一座，螞蟻從裡面那一座走過去。',
      '按「換位置」就能用手指把巢和餵食區拖到任何地方，管子會自己接，裡面的螞蟻一起過去。',
      '暫時不用的巢可以收進倉庫，縫好的房間會留著，之後擺出來不用重買。',
    ] };
  }

  // 切葉蟻的商店：土巢、餵食區、工蟻
  function attaArt() { if (art.atta) return art.atta; const cv = h('canvas', { class: 'nest-preview', id: 'attaPreview', width: 480, height: 360 }); attaCard(cv.getContext('2d')); return (art.atta = cv); }
  // 卡片上只看得到上面八成：挑一份前三間都在裡面的
  function soilShow(B) { let q = null; for (let i = 0; i < 24; i++) { q = planLeaf('shop' + i, 'w', 'soil'); if (q.rooms.slice(0, 3).every((r) => r.c[1] - r.ry > B.y0 + 18 && r.c[1] + r.ry < B.y0 + 146)) break; } return q; }
  function shopAtta(s) {
    const w = Life.workforce(s); const p = ECON.price.worker; const why = Life.leafBlocks(s, 'soil'); const no = Life.yardBlocks(s, s.yard ? s.yard.props : []); const why1 = Life.buyBlock(s, 1);
    if (!art.soil) { const cv = h('canvas', { class: 'nest-preview', id: 'soilPreview', width: 480, height: 360 }); const g = cv.getContext('2d'); const B = LEAF_BOX.w; const k = 480 / (B.x1 - B.x0 + 4); g.fillStyle = '#dcac6d'; g.fillRect(0, 0, 480, 360); g.setTransform(k, 0, 0, k, -(B.x0 - 2) * k, -(B.y0 + 14) * k); drawLeafNest(g, { id: 'shop-soil', kind: 'soil', side: 'w', sig: '5a11', ...soilShow(B), built: 3, site: false }, k, 1, { mini: true }); art.soil = cv; }
    if (!art.rain) { const cv = yardPreview(newYard('rain', ['shrubs', 'log', 'piles', 'stones'], 'shop', 0, 0), 1.8); cv.className = 'nest-preview'; art.rain = cv; }
    const cards = [card({ pic: art.soil, name: NESTS.soil.name, noteId: 'leafHint', warn: why.length > 0, note: why.length ? first(why) : '再接一座，工蟻自己挖', buttons: [btn('main', { id: 'btnLeaf', disabled: state.readOnly || why.length > 0, onclick: () => act.beginLeaf('soil') }, ...price(NESTS.soil.price))] }),
      card({ pic: art.rain, name: s.yard ? '佈置餵食區' : '大餵食區', noteId: 'yardHint', warn: no.length > 0, note: no.length ? first(no) : s.yard ? '換地面、換造景' : '自己挑地面和造景', buttons: [btn('main', { id: 'btnYard', disabled: state.readOnly || no.length > 0, onclick: () => act.beginYard() }, ...price(`${yardPrice(s.yard, s.yard ? s.yard.props : [])}+`))] }),
      card({ pic: icon('ant', 62), name: '工蟻', warn: !!why1, note: why1 || (w.adapting ? `${w.adapting} 隻適應中` : `${Life.fmtDur(ECON.adaptSeconds)}後上工`), buttons: [btn('main', { id: 'btnBuy1', disabled: state.readOnly || !!why1, onclick: () => act.buyAnts(1) }, ...price(p))] }),
      card({ pic: nestArt('leaf'), name: '第一張桌子', note: '黑棘蟻', buttons: [btn('ghost', { id: 'btnTableOne', onclick: () => act.switchTable(1) }, '回去看看')] })];
    return { title: '商店', kind: 'sheet', coins: s.economy.coins, body: h('div', {}, h('div', { class: 'cards' }, ...cards), myNests(s)), help: [`金幣來自螞蟻：搬回 1 片葉子 +${ECON.income.delivery}、產下 1 顆卵 +${ECON.income.egg}。`, '土巢裡一開始都是土，工蟻一顆一顆咬出去，堆在餵食區。', '每一窩挖出來的房間和通道都不一樣。離開遊戲也會繼續挖。', '挖好四間以後，可以再接一座土巢。', '兩張桌子共用金幣，換到哪一張都帶著走。'] };
  }

  // 桌上的每一座巢和倉庫
  function myNests(s) {
    const q = Life.sewInfo(s); const rows = []; const alone = s.leaf.nests.length < 2;
    const row = (nest, n) => {
      const doing = q && q.n === n; const out = !!nest.out; const why = nest.side ? Life.storeBlocks(s, n) : Life.placeBlocks(s, n); const home = s.leaf.queen !== null && Math.floor(s.leaf.queen / SLOT) === n;
      const note = !nest.side ? `${speciesOf(s).make}好 ${nest.built} 間` : out ? '裡面的螞蟻正在搬出來' : doing ? (q.stopped ? '先停工' : `正在${speciesOf(s).make}第 ${q.i + 1} 間`) : `${speciesOf(s).make}好 ${nest.built} 間，住得下 ${nestCap(nest)} 隻`;
      return h('div', { class: 'nest-row' }, icon(nest.kind === 'dark' ? 'home' : 'leaf', 26), h('div', { class: 'grow' }, h('b', {}, nest.side ? `${PLACE_NAME[nest.side]}的${Life.nestTitle(nest)}` : Life.nestTitle(nest), home && nest.side ? h('span', { class: 'tag' }, '蟻后在這') : null), h('small', { id: n ? null : 'leafState' }, note, !alone && !out && why.length ? `（${why[0]}，還不能${nest.side ? '收' : '擺'}）` : null), nest.side && !out ? bar('ok', (nest.built + (doing ? q.share : 0)) / nest.rooms.length) : null),
        nest.side ? btn('ghost nest-act', { 'data-swap': n, disabled: state.readOnly || moveBlocks(s).length > 0, title: moveBlocks(s)[0] || null, onclick: () => act.beginArrange(n) }, '換位置') : null,
        alone ? null : btn('ghost nest-act', { 'data-nest': n, disabled: state.readOnly || why.length > 0, title: why[0] || null, onclick: () => (nest.side ? act.beginStore(n) : act.beginPlace(n)) }, out ? '搬出中' : nest.side ? '收起來' : '擺出來'));
    };
    s.leaf.nests.forEach((nest, n) => { if (nest.side) rows.push(row(nest, n)); }); const kept = s.leaf.nests.map((nest, n) => [nest, n]).filter(([nest]) => !nest.side);
    return h('div', { class: 'my-nests' }, h('h3', {}, '桌上的巢'), ...rows, kept.length ? h('h3', { id: 'storeTitle' }, '倉庫') : null, ...kept.map(([nest, n]) => row(nest, n)));
  }

  // ---------- 設定 ----------
  function settings() {
    const s = state.save; const o = state.offline; const labels = !(s.settings && s.settings.nestLabels === false); const vac = !!s.life.vacation; const last = s.settings && s.settings.lastExportAt;
    const tile = (id, ic, name, note, onclick, { on, disabled } = {}) => h('button', { type: 'button', class: 'tile' + (on ? ' on' : ''), id, disabled: !!disabled, onclick }, icon(ic, 34), h('b', {}, name), h('small', {}, note));
    const old = !last || Date.now() - last > 3 * 86400000;
    return { title: '設定', kind: 'sheet', body: h('div', {}, h('div', { class: 'tiles' },
      tile('btnExport', 'out', '匯出備份', h('span', { class: old ? 'warn-text' : '' }, last ? `上次 ${fmtDateTime(last).slice(5, 16)}` : '還沒匯出過'), act.exportViaShare),
      tile('goBackup', 'box', '還原備份', '匯入檔案、本機備份', () => act.showPanel('backup')),
      tile('btnCheckUpdate', 'sync', '檢查更新', `現在 ${APP_VERSION}`, act.checkUpdateNow),
      s.colony.nest.type !== 'test-tube' || s.leaf ? tile('btnLabels', 'tag', '房間名稱', labels ? '顯示中' : '已隱藏', act.toggleLabels, { on: labels, disabled: state.readOnly }) : null,
      tile(vac ? 'btnVacationEnd' : 'btnVacationStart', 'moon', vac ? '結束休假' : '休假', vac ? '螞蟻暫停中' : '出遠門時暫停', act.toggleVacation, { on: vac, disabled: state.readOnly || (!vac && (!!s.move || !!s.hunt || Life.leafMoving(s))) }),
      tile('goStatus', 'tool', '開發者資料', '測試和除錯用', () => act.showPanel('status'))),
    h('p', { class: 'foot' }, `${o.state === 'ready' ? '✓ 已可離線遊玩' : '離線還沒準備好'}・${state.lastSaveError ? '存檔失敗' : `上次儲存 ${fmtTime(state.lastSaveOk)}`}`)),
    help: ['每隔幾天匯出一次備份，選「儲存到檔案」。手機弄丟或刪掉遊戲時，靠它救回來。', '休假時螞蟻完全暫停，不吃、不長、不會死。平常短時間離開不用開。'] };
  }
  function backup() {
    const list = state.backups;
    return { title: '還原備份', kind: 'sheet', back: 'settings', body: h('div', {},
      h('div', { class: 'btn-row' }, btn('main', { id: 'btnImport', disabled: state.readOnly, onclick: act.pickImportFile }, icon('box', 18), '匯入備份檔'),
        btn('ghost', { id: 'btnManualBackup', disabled: !state.save, onclick: act.manualBackup }, '現在備份一份')),
      h('h3', {}, `存在手機裡的備份（最多 ${MAX_LOCAL_BACKUPS} 份）`), list.length ? act.backupButtons(list) : h('p', { class: 'small muted' }, '還沒有'),
      h('h3', {}, '匯出有問題時'), h('div', { class: 'btn-row' }, btn('ghost', { id: 'btnExportDl', onclick: act.exportViaDownload }, '改用下載'), btn('ghost', { id: 'btnExportText', onclick: act.exportAsText }, '顯示備份文字'))),
    help: ['匯入前會先檢查檔案，並把現在的進度備份起來。壞掉的檔案不會動到進度。', '手機裡的備份會跟著遊戲一起被刪掉，所以還是要匯出到「檔案」。'] };
  }

  // ---------- 開發者資料：驗收與除錯用的數字全部集中在這裡 ----------
  function status() {
    const o = state.offline; const s = state.save; const wrap = h('div', { class: 'dev' }); const small = (id, text, onclick) => btn('ghost', { id, onclick }, text);
    wrap.append(h('h3', {}, '版本與離線'), kv([['遊戲版本', APP_VERSION], ['存檔格式', `v${FORMAT_VERSION}`], ['離線快取', o.swVersion || '—'], ['離線狀態', act.offlineText()], ['核心資源', o.total ? `${o.total - (o.missing || []).length} / ${o.total}` : '—'], ['網路', navigator.onLine ? '連線中' : '離線']]));
    if (o.reason) wrap.append(h('p', { class: 'small bad-text' }, o.reason));
    if (o.missing && o.missing.length) wrap.append(h('p', { class: 'small bad-text' }, '缺少：' + o.missing.join('、')));
    wrap.append(h('div', { class: 'btn-row' }, small('btnRecache', '重新準備離線', act.recache)));
    if (s) {
      const L = s.life; const c = countAnts(s); const wf = Life.workforce(s); const use = Life.hourlyUse(s); const cap = Life.storeCap(s); const E = s.economy; const R = L.stats.hunts;
      wrap.append(h('h3', {}, '族群'), kv([['編號', s.colonyId], ['巢', NESTS[s.colony.nest.type].name + (s.annex ? `＋${NESTS[s.annex.type].name}` : '') + (s.leaf && s.colony.nest.type !== 'leaf' ? '＋葉巢' : '')], ...(s.leaf ? [['葉巢', `${s.leaf.nests.map((q) => `${q.side ? PLACE_NAME[q.side] : '倉庫'}${q.kind === 'dark' ? '（蟻后巢）' : ''} ${q.built}／${q.rooms.length} 間`).join('、')}；住得下 ${leafCap(s.leaf)} 隻，蟻后在 ${s.leaf.queen === null ? '—' : `第 ${Math.floor(s.leaf.queen / SLOT) + 1} 座第 ${(s.leaf.queen % SLOT) + 1} 間`}`]] : []), ['工蟻', `${c.workers}（已適應 ${wf.adapted}・適應中 ${wf.adapting}）`], ['卵／幼蟲／蛹', `${c.eggs}／${c.larvae}／${c.pupae}`],
        ['累計', `產卵 ${L.stats.laid}・羽化 ${L.stats.eclosed}・死亡 ${L.stats.diedWorkers + L.stats.diedBrood}`], ['建立時間', fmtDateTime(s.createdAt)], ['最後結算', fmtDateTime(s.lastSettledAt)], ['上次儲存', fmtDateTime(s.savedAt)], ['存檔序號', String(s.revision)]]));
      wrap.append(h('h3', {}, '食物'), kv([['巢內糖／水', `${s.colony.store.sugar.toFixed(1)}／${s.colony.store.water.toFixed(1)}，上限 ${cap}`], ['每小時消耗', `糖 ${use.sugar.toFixed(1)}・水 ${use.water.toFixed(1)} 滴`], ['獵物放在', larderText(s) || '—'], ['外出覓食', `${L.trips.length} 隻`],
        ['累計搬回', `糖 ${L.stats.delivered.sugar.toFixed(0)}・水 ${L.stats.delivered.water.toFixed(0)} 滴`], ['狩獵', `成功 ${R.won}・搬回 ${R.meat} 份・損失 ${R.lost} 隻`]]));
      wrap.append(h('h3', {}, '收支'), kv([['收入', `搬食物 ${E.earned.delivery}・產卵 ${E.earned.egg}・獵物 ${E.earned.meat}${E.earned.backpay ? `・補發 ${E.earned.backpay}` : ''}`], ['支出', `糖水 ${E.spent.sugar}・飲水 ${E.spent.water}・工蟻 ${E.spent.worker}・獵物 ${E.spent.prey}・巢 ${E.spent.nest}`], ...(E.earned.move || E.spent.move ? [['換桌子', `帶過來 ${E.earned.move || 0}・帶走 ${E.spent.move || 0}`]] : [])]));
    }
    wrap.append(h('h3', {}, '存檔'), kv([['執行模式', state.standalone ? '主畫面 App（正式）' : '瀏覽器預覽'], ['資料庫', DB_NAME], ['路徑', BASE_PATH], ['持久儲存', state.storage.persisted === null ? '不支援或未知' : state.storage.persisted ? '已允許' : '未允許'], ['已用空間', state.storage.usage === null ? '—' : `${Math.round(state.storage.usage / 1024)} KB`]]));
    if (state.sim) {
      const st = state.sim.stats; const mins = Math.max(0, (Date.now() - state.navCheck.since) / 60000);
      wrap.append(h('h3', {}, '移動檢查（本次開啟後）'), kv([['觀察時間', `${mins.toFixed(1)} 分鐘`], ['穿牆偵測', state.navCheck.frames ? h('span', { class: 'bad-text' }, `${state.navCheck.frames} 次（${state.navCheck.ants.size} 隻）`) : h('span', { class: 'ok-text' }, '0 次')], ['瞬移', st.teleports ? h('span', { class: 'bad-text' }, String(st.teleports)) : h('span', { class: 'ok-text' }, '0 次')],
        ['卡住後重新尋路', `${st.replans} 次（最長卡住 ${st.maxStuck.toFixed(1)} 秒）`], ['載入時位置修正', `${st.repairs} 隻`]]),
      h('div', { class: 'btn-row' }, small('btnDebugNav', state.debugNav ? '隱藏可走範圍與路線' : '顯示可走範圍與路線', act.toggleDebug), small('btnRefresh', '更新數字', () => act.showPanel('status', true))));
    }
    const link = (id, kind, text) => h('a', { class: 'btn ghost linkbtn', id, href: `${BASE_PATH}?sandbox=${kind}` }, text);
    wrap.append(h('h3', {}, '測試存檔'), h('p', { class: 'small muted' }, '使用另外的資料庫，不會動到正式族群。'),
      h('div', { class: 'btn-row' }, link('goW19', 'w19', '搬家：19 隻'), link('goW20', 'w20', '搬家：20 隻'), link('goH5', 'h5', '狩獵：5 隻'), link('goH24', 'h24', '狩獵：24 隻'), link('goX60', 'x60', '擴建：60 隻'), link('goX280', 'x280', '大族群：280 隻'), link('goN1', 'n1', '葉巢：第一間快縫好'), link('goN3', 'n3', '葉巢：蟻后快換房間'), link('goB0', 'b0', '巢：買第二座'), link('goB1', 'b1', '巢：蟻后巢快縫好'), link('goB4', 'b4', '巢：四個方向'), link('goC1', 'c1', '垃圾堆和屍體'), link('goY0', 'y0', '餵食區：自己挑'), link('goY1', 'y1', '大餵食區'), link('goO1', 'o1', '外側的巢'), link('goO2', 'o2', '外側的巢：縫好了'), link('goP1', 'p1', '手札和獵物'), link('goA0', 'a0', '切葉蟻：剛開始'), link('goA1', 'a1', '切葉蟻：70 隻'), link('goA2', 'a2', '切葉蟻：第二座土巢'), h('a', { class: 'btn ghost linkbtn', href: 'tests/index.html' }, '自我測試頁')));
    return { title: '開發者資料', kind: 'sheet', back: 'settings', body: wrap };
  }
  function larderText(s) {
    const n = {}; const total = Math.ceil(s.colony.store.protein - 1e-6);
    for (let i = 0; i < total; i++) { const p = larderSlot(s, i); n[p.name] = (n[p.name] || 0) + 1; }
    return Object.entries(n).map(([k, v]) => `${k} ${v} 份`).join('・');
  }
  return { feed, prey, journal: makeBook(state, act), colony, log, shop, settings, backup, status };
}
