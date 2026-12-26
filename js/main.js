// 蟻境 Antarium — 遊戲主程式：畫面、存檔、面板與流程
import {
  APP_VERSION, FORMAT_VERSION, DB_NAME, BASE_PATH, NAME_MAX_LEN, PERIODIC_SAVE_MS, LIFE, NESTS, ECON, HUNT, preyOf, DESK, WORLD, YARD, TABLE, TABLE_KEY, DB_BASE, SECOND,
  MAX_IMPORT_BYTES, SPECIES, MAX_LOCAL_BACKUPS, SANDBOX,
  REFUSE, dishOf,
} from './config.js';
import { FLOORS, PROPS, addToPlan, flatAt, groundAt, has, liftAt, newYard, useYard, yardFeeders, yardPrice } from './yard.js';
import { iconOf, yardPreview } from './yarddraw.js';
import { shortId, fmtTime, fmtDateTime, cleanName, deepClone } from './util.js';
import { createAttaSave, validateSave, createNewSave, countAnts, addEvent, checkFormat, prepareSave } from './schema.js';
import * as Life from './life.js';
import { SaveStore, ConflictError } from './storage.js';
import { buildExport, parseImport } from './backup.js';
import { Camera, Gestures } from './camera.js';
import { Renderer } from './render.js';
import { deskRect, sceneOf, partsOf, sceneGeometry, bodyPlan, feederAllowed, zoneAt, dishObstacles, freeFeeders, blocksGate, bodyCircles, nestAt, tubeOut, siteInfo } from './geometry.js';
import { LEAF_BOX, PLACE_NAME, SIDE_NAME, openDoors, placed, roomAt, touching } from './leafnest.js';
import { STAR_NAME_MAX, eldest, glowOf, nameAnt, starOf, whyText } from './journal.js';
import { applyPlaces, moveBlocks } from './place.js';
import { ATTA, CASTE_NAME, DIVES, SPECIES_OF, casteOf, isAtta, speciesOf } from './species.js';
import { Arrange } from './arrange.js';
import { directorFor, tidyFloor } from './weave.js';
import { NavField, routeLength } from './nav.js';
import { AntSim } from './sim.js';
import { MoveDirector, tripHome } from './move.js';
import { NestDirector } from './annex.js';
import { ChoreDirector, choreText } from './chores.js';
import { RefuseDirector, cleanPile, cleanShare, ensurePlace, pileRadius, sweepLost, wasteCount, wasteText } from './refuse.js';
import { makeSandboxSave } from './sandbox.js';
import { HuntDirector, huntStatus, layPrey, setPreyGates } from './hunt.js';
import { makePages } from './pages.js';
import { installIcons, icon, setIcon } from './icons.js';
import { RoomView } from './room.js';
import { PWA, isStandalone } from './pwa.js';
import {
  $, h, toast, modal, closeModal, askName, banner, openPanel, closePanel, kv,
} from './ui.js';

const REASONS = {
  launch: '啟動時自動備份',
  manual: '手動建立',
  'before-import': '匯入前自動備份',
  'before-restore': '還原前自動備份',
  'before-update': '更新前自動備份',
  'version-change': '版本變更時備份',
  'before-migration': '格式轉換前備份',
  'before-move': '搬家前自動備份',
  'before-annex': '接第二座巢前自動備份',
  'before-leaf': '買巢前自動備份',
  'before-yard': '換餵食區前自動備份',
  'before-swap': '巢換位置前自動備份',
};
const LAUNCH_BACKUP_GAP = 30 * 60 * 1000;

const store = new SaveStore(DB_NAME);
const camera = new Camera();
const canvas = $('#stage');
const renderer = new Renderer(canvas, camera);
const room = new RoomView($('#room'));

const state = {
  phase: 'loading',        // loading | welcome | recovery | play | fatal
  view: null,              // 'room' 房間、'table' 近看桌上的巢（不存檔，每次打開都從房間開始）
  save: null,              // 目前的族群（記憶體中的工作副本）
  readOnly: false,
  readOnlyReason: '',
  mutations: 0,            // 每次變更 +1
  savedMutations: 0,       // 最近一次成功存檔時的計數
  lastSaveOk: null,
  lastSaveError: null,
  selectedId: null,
  portrait: false,
  standalone: isStandalone(),
  offline: { state: 'installing' },
  recovery: null,
  backups: [],
  openPanelName: null,
  help: false,             // 內頁的「？」說明是否展開
  storage: { persisted: null, usage: null, quota: null },
  scene: null,             // 'tube' 試管、'acrylic' 搬家中、'nest' 壓克力巢（試管已收走）、'duo' 再接上石膏巢（見 geometry.js 的 sceneOf）
  askedUpdate: -1e9,       // 玩家上一次按「檢查更新」的時間
  putAway: 0,              // 收走舊試管的短動畫開始時間（只在畫面上）
  enteredAt: 0,            // 進入遊戲畫面的時間
  geom: null,              // 場景幾何
  mover: null,             // 搬家進行中的指揮
  keeper: null,            // 巢內工作的指揮（分房照顧幼蟲與蛹、第二座巢的探路與入住）
  weaver: null,            // 葉巢的指揮（縫葉子、蟻后換房間、工蟻搬進來）
  leaving: null,           // 正在收走哪些舊的巢（只在畫面上）
  viewAt: -1,              // 「視角」按鈕目前輪到第幾個
  hunter: null,            // 狩獵進行中的指揮
  huntSpeed: 0,            // HUNT.speeds 的第幾個（只影響觀看，不影響成長）
  huntPaused: false,
  lifted: null,            // 鑷子夾走獵物的短動畫（只在畫面上）
  field: null,             // 導航淨空場
  sim: null,               // 螞蟻移動模擬（不存檔，存檔只記位置與方向）
  debugNav: false,         // 顯示可走範圍與路線（開發驗收用，不存檔）
  placing: null,           // 正在放置的食物盤：'sugar' | 'water'
  refuse: null,            // 搬空繭、獵物殼和屍體的指揮
  swept: null,             // 清理垃圾堆的短動畫（只在畫面上）
  carry: new Map(),        // 正在搬運的工蟻 → 'sugar' | 'water'（畫面用）
  frozen: false,           // 只給自動測試使用：暫停結算與移動
  draws: 0,                // 實際重畫的次數（測試用）
  navCheck: { frames: 0, ants: new Set(), since: Date.now() },
};
window.__antarium = { state, store, camera, room, goRoom, goTable, showPanel, version: APP_VERSION }; // 方便驗收時從主控台檢查

// ---------- 繪圖排程 ----------
// 螞蟻在動時用逐幀迴圈；切到背景、轉成直向或離開遊戲畫面就停止。
let rafId = 0;
let loopId = 0;
let lastT = 0;
let selTick = 0;
let lifeTick = 0;
let moveTick = 0;
let huntSaveAt = 0;
let checkFrom = 0;

// 每秒一次：依實際時間結算生命週期與覓食，再把結果交給畫面
function runLife() {
  if (state.phase !== 'play' || !state.save) return;
  const save = state.save;
  const before = { ants: save.colony.ants.length, events: save.events.length };
  const r = Life.settle(save, Date.now());
  if (!save.life.vacation && !document.hidden) Life.markActive(save, Date.now());
  if (r.ticks > 0) {
    touch();
    if (save.colony.ants.length !== before.ants || state.sim.ants !== save.colony.ants) state.sim.setAnts(save.colony.ants);
    if (state.selectedId && !save.colony.ants.some((a) => a.id === state.selectedId)) { state.selectedId = null; updateSelCard(); }
    // 有重要事件（羽化、死亡、第一次搬回）就立刻存檔
    const fresh = save.events.slice(before.events);
    if (fresh.some((e) => e.type !== 'update')) saveNow('life-event');
    if (fresh.some((e) => e.type === 'protein')) toast('蛋白質吃完了，該補充獵物了', 4000);
  }
  syncTasks();
  updateHud();
  if (['feed', 'colony', 'shop', 'settings'].includes(state.openPanelName)) refreshPanelSoon();
}

// 搬食物回來的工蟻散開放，不全部擠在同一點，也不站到獵物堆上（只影響畫面）
function dropSpot(home, id) {
  const n = parseInt(String(id).replace(/[^0-9a-f]/gi, '').slice(-4), 16) || 0;
  const x = home[0] - 3 + ((n % 11) - 8) * 0.9; const y = home[1] + ((Math.floor(n / 11) % 9) - 4) * 1.3;
  return state.field.clearance(x, y) > 4 ? [Math.round(x * 10) / 10, Math.round(y * 10) / 10] : home;
}

// 結算模型裡的覓食趟次 → 畫面上的螞蟻任務
function syncTasks() {
  const save = state.save; const sim = state.sim;
  if (!sim) return;
  const now = Date.now();
  const active = new Set();
  state.carry.clear();
  if (!save.life.vacation) {
    for (const tr of save.life.trips) {
      const ph = Life.tripPhase(save, tr, now);
      if (save.hunt && save.hunt.roles[tr.antId]) { if (tr.taken > 0) state.carry.set(tr.antId, tr.kind); active.add(tr.antId); continue; }      // 喝飽了又遇到獵物：先由 hunt.js 指揮，打完再回家
      const f = save.feeders[tr.kind];
      if (ph === 'back') { const home = dropSpot(tripHome(save, state.geom), tr.antId); sim.setTask(tr.antId, ...home, `${tr.kind}:back:${home[0]}`); }
      else sim.setDishTask(tr.antId, f, `${tr.kind}:out:${f.x},${f.y}`, state.geom.approach);
      if (ph === 'back' && tr.taken > 0) state.carry.set(tr.antId, tr.kind);
      active.add(tr.antId);
    }
  }
  if (save.move) return;          // 搬家時其他螞蟻由 stepMove 指揮
  const hunting = save.hunt ? save.hunt.roles : {};   // 參與狩獵的由 hunt.js 指揮
  for (const a of save.colony.ants) if (!active.has(a.id) && !hunting[a.id]) { const tk = sim.taskOf(a.id); if (tk && !/^(annex|tend|leaf|chore|waste):/.test(tk.key)) sim.clearTask(a.id); }   // annex:、tend: 由 annex.js 指揮，leaf: 由 weave.js 指揮，waste: 由 refuse.js 指揮
}

// ---------- 狩獵 ----------
// 播放倍率：暫停 0、正常 1、半速、四分之一速。只有放著獵物時才有作用
// 在房間時看不到狩獵的細節，所以先停在原地，回到桌子再接著打
const playRate = () => (!state.save.hunt ? 1 : state.huntPaused || state.view === 'room' ? 0 : HUNT.speeds[state.huntSpeed]);

function stepHunt(dt) {
  if (!state.save.hunt || !state.hunter || dt <= 0) return;
  const r = state.hunter.step(dt, Date.now());
  if (r.changed) touch();
  for (const text of r.texts) toast(text, 3000);
  if (r.done) { endHunt(); return; }
  // 重要的變化（發現、制伏、咬下或放好一份、死亡）立刻存檔；其餘每 5 秒存一次
  if (r.important || Date.now() - huntSaveAt > 5000) { huntSaveAt = Date.now(); saveNow('hunt'); }
}

function endHunt() {
  state.hunter = null; state.huntPaused = false; state.huntSpeed = 0;
  const last = state.save.events[state.save.events.length - 1];
  if (last && last.type === 'hunt') toast(last.text, 4000);
  touch(); syncTasks(); updateHud(); showHuntBar(false); saveNow('hunt-end');
  if (state.openPanelName) showPanel(state.openPanelName, true);
}

function showHuntBar(on) {
  const has = !!(state.save && state.save.hunt);
  $('#btnHunt').hidden = !has;
  $('#huntBar').hidden = !(has && on);
  if (has && on) { $('#toolbar').hidden = true; $('#btnExpand').hidden = true; $('#btnCollapse').hidden = true; } else setToolbar(!(state.save && state.save.settings && state.save.settings.toolbarCollapsed));
  updateHuntBar();
}

function updateHuntBar() {
  const s = state.save; if (!s || !s.hunt || $('#huntBar').hidden) return;
  const st = huntStatus(s); const H = s.hunt;
  $('#huntText').textContent = (state.huntPaused ? '已暫停・' : '') + st.text;
  const ic = state.huntPaused ? 'play' : 'pause'; const pi = $('#huntPause .ic'); if (pi.dataset.i !== ic) { pi.dataset.i = ic; setIcon(pi, ic, 22); }
  $('#huntPause .lb').textContent = state.huntPaused ? '繼續' : '暫停';
  $('#huntSpeed .ic').textContent = ['1×', '½×', '¼×'][state.huntSpeed];
  const cool = Math.ceil(H.clampReady - H.t);
  $('#huntClamp').disabled = H.state !== 'alive' || cool > 0;
  $('#huntClamp .lb').textContent = H.clamp > 0 ? `夾住 ${Math.ceil(H.clamp)}` : cool > 0 && H.state === 'alive' ? `等 ${cool}` : '夾住';
  $('#huntRemove').disabled = H.state === 'removed';
}

let removeArmed = 0;
function onHuntRemove() {
  const lb = $('#huntRemove .lb');
  if (!removeArmed) {
    // 防止誤觸：3 秒內再按一次才移除
    lb.textContent = '再按一次';
    removeArmed = setTimeout(() => { removeArmed = 0; lb.textContent = '移除'; }, 3000);
    return;
  }
  clearTimeout(removeArmed); removeArmed = 0; lb.textContent = '移除';
  const s = state.save;
  if (!s || !s.hunt || !state.hunter || state.readOnly) return;
  state.lifted = { kind: s.hunt.kind, state: s.hunt.state, heading: s.hunt.heading, seg: s.hunt.seg.map((p) => [...p]), meat: [...s.hunt.meat], t0: performance.now() };
  if (!state.hunter.remove(Date.now())) return;
  state.huntPaused = false;
  touch();
  if (!s.hunt) endHunt(); else { toast('已用鑷子移除，工蟻停止追捕'); saveNow('hunt-remove'); updateHuntBar(); }
  requestRender();
}

// 搬家：每 0.25 秒依現場位置決定下一步。只在畫面進行中時執行
function stepMove() {
  if (!state.save.move || !state.mover) return;
  const before = { found: state.save.move.found, queenGo: state.save.move.queenGo, started: state.save.move.started };
  const r = state.mover.tick(Date.now());
  if (r.changed) touch();
  if (r.done) {
    state.mover = null;
    state.keeper = new NestDirector(state.save, state.sim);
    state.enteredAt = performance.now() + 2500;      // 先看到搬家完成，再收試管
    camera.setFit('nest', true);
    syncView();
    syncTasks();
    updateHud();
    saveNow('move-done');
    toast('搬家完成，全群住進透明壓克力巢', 4000);
    if (state.openPanelName) showPanel(state.openPanelName, true);
  } else if (r.changed && (before.found !== state.save.move.found || before.queenGo !== state.save.move.queenGo || before.started !== state.save.move.started)) {
    if (!before.started && state.save.move.started) toast('探路的工蟻回來通知同伴，開始搬家', 3000);
    if (!before.queenGo && state.save.move.queenGo) toast('蟻后出發前往新巢');
    saveNow('move-stage');
  }
}

// 搬完家後收走舊試管：試管裡沒有螞蟻時才收，左牆的開孔用塞子封住
function putTubeAway() {
  const s = state.save;
  if (s.hunt || !tubeOut(s) || performance.now() - state.enteredAt < 1200 || !Life.storeTube(s, Date.now())) return;
  setScene(s);
  state.field.setObstacles(dishObstacles(s.feeders));
  state.sim.setScene(state.geom, state.field);
  state.putAway = performance.now();
  touch(); syncTasks(); requestRender();
  saveNow('tube-stored');
  toast('全群都搬走了，舊試管收起來', 3500);
}

// 分房照顧與第二座巢：每 0.25 秒依現場位置決定下一步
function stepNest() {
  if (!state.keeper) return;
  putTubeAway();
  const r = state.keeper.tick(Date.now());
  if (r.changed) touch();
  if (r.found) { addEvent(state.save, 'annex', '第一隻工蟻走進石膏巢探路'); toast('工蟻走進石膏巢探路'); saveNow('annex-found'); }
  if (r.opened) {
    addEvent(state.save, 'annex', '探路的工蟻回來通知，開始有工蟻搬進石膏巢');
    toast('探路完成，工蟻開始搬進石膏巢', 3500);
    updateHud(); saveNow('annex-open');
    if (state.openPanelName) showPanel(state.openPanelName, true);
  }
}

// 葉巢：每 0.25 秒依現場位置決定下一步
function stepLeaf() {
  const s = state.save; if (!s.leaf || !state.weaver || s.life.vacation) return;
  const old = partsOf(state.scene); const r = state.weaver.tick(Date.now());
  if (r.changed) touch();
  if (r.seen) { addEvent(s, 'annex', '第一隻工蟻走進新的巢查看'); saveNow('leaf-seen'); }
  if (r.room && r.room.s === 'start') { toast(r.room.dark ? '蟻后巢可以住了，開始幫蟻后搬家' : '工蟻縫好更好的房間，開始幫蟻后搬家', 3500); saveNow('leaf-shift'); }
  if (r.room && r.room.s === 'go') saveNow('leaf-go');
  if (r.room && r.room.s === 'done') {
    const text = r.room.first ? '蟻后搬進葉巢了' : r.room.dark ? '蟻后搬進有蓋子的蟻后巢了' : '蟻后搬到更深的房間了'; addEvent(s, 'move', text); toast(text, 4000);
    updateHud(); saveNow('leaf-queen'); requestRender();
  }
  if (r.done) {
    state.leaving = old; state.putAway = performance.now(); touch(); updateHud(); saveNow('leaf-done'); toast('全群住進葉巢，舊的巢收起來了', 4000);
  }
  if (r.stored !== undefined) { const nest = s.leaf.nests[r.stored]; state.gone = { nest, side: nest.home, from: r.from }; state.leaving = {}; state.putAway = performance.now(); touch(); saveNow('leaf-stored'); toast(`${Life.nestTitle(nest)}收進倉庫了`, 3000); }
  if (sceneOf(s) !== state.scene) { const doors = state.doors; leafScene(); if (state.doors > doors) toast('兩座巢打通了，螞蟻不用再繞過餵食區', 4000); }
  if ((r.done || r.room || r.stored !== undefined) && state.openPanelName) showPanel(state.openPanelName, true);
}

// 縫好一間、開始縫下一間、收走舊巢之後：換成新的可走範圍。螞蟻留在原地
function leafScene() {
  const s = state.save;
  setScene(s); state.field.setObstacles(dishObstacles(s.feeders)); state.sim.setScene(state.geom, state.field); state.weaver.refresh(true);
  for (const k of ['sugar', 'water']) { const d = feederDist(s.feeders[k]); if (d) s.feeders[k].dist = Math.round(d * 10) / 10; }
  setLeafFit(true); syncView(); touch(); syncTasks(); requestRender();
  if (state.viewAt === 0) followAll();       // 正在看「全部」而且沒有自己移動過鏡頭：跟著新的範圍走
}

// 鏡頭在半秒內滑到「全部」的位置；手指一碰就停
let glideId = 0;
function followAll() {
  cancelAnimationFrame(glideId); const a = { cx: camera.cx, cy: camera.cy, z: camera.z }; camera.reset(); const b = { cx: camera.cx, cy: camera.cy, z: camera.z }; const t0 = performance.now();
  if (state.view !== 'table' || state.portrait) { syncView(); return; }
  Object.assign(camera, a); renderer.fast = true;
  const step = () => {
    if (state.viewAt !== 0 || state.phase !== 'play') { renderer.fast = false; return; }
    const u = Math.min(1, (performance.now() - t0) / 550); const e = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
    for (const k of ['cx', 'cy', 'z']) camera[k] = a[k] + (b[k] - a[k]) * e;
    requestRender();
    if (u < 1) glideId = requestAnimationFrame(step); else { renderer.fast = false; syncView(); }
  };
  glideId = requestAnimationFrame(step);
}

// 「視角」要容納的範圍：覓食區加上每一座縫好的房間；空盒子時看整個盒子
function nestBox(nest) {
  const B = LEAF_BOX[nest.side]; const n = nest.built + (nest.site ? 1 : 0); const m = 13;
  if (!nest.built || nest.kind === 'dark') return [B.x0, B.y0, B.x1, B.y1];
  const q = nest.rooms.slice(0, n); return [Math.max(B.x0, Math.min(...q.map((r) => r.c[0] - r.rx)) - m), Math.max(B.y0, Math.min(...q.map((r) => r.c[1] - r.ry)) - m), Math.min(B.x1, Math.max(...q.map((r) => r.c[0] + r.rx)) + m), Math.min(B.y1, Math.max(...q.map((r) => r.c[1] + r.ry)) + m)];
}
const leafBox = (leaf) => { const q = placed(leaf).map(({ nest }) => nestBox(nest)); for (const { nest } of placed(leaf)) if (nest.tube) for (const [x, y] of nest.tube.pts) q.push([x - 6, y - 6, x + 6, y + 6]); return [Math.min(...q.map((b) => b[0])), Math.min(...q.map((b) => b[1])), Math.max(...q.map((b) => b[2])), Math.max(...q.map((b) => b[3]))]; };
const fitBox = (x0, y0, x1, y1, pad = 9) => ({ x0: x0 - pad, x1: x1 + pad, h: y1 - y0 + 2 * pad, y: (y0 + y1) / 2 });
function setLeafFit(keep) {
  const s = state.save; const O = WORLD.outworld; const p = partsOf(state.scene); const [x0, y0, x1, y1] = leafBox(s.leaf);
  const all = [Math.min(O.x0, x0, p.tube ? WORLD.tube.wetCottonEnd - 8 : O.x0), Math.min(O.y0, y0, p.acrylic ? WORLD.acrylic.y0 : O.y0), Math.max(O.x1, x1, p.acrylic ? WORLD.acrylic.x1 : 0, p.plaster ? WORLD.plaster.x1 : 0), Math.max(O.y1, y1, p.acrylic ? WORLD.acrylic.y1 : 0, p.plaster ? WORLD.plaster.y1 : 0)];
  camera.top = deskRect(state.scene, s.leaf).y0; camera.setReach(all); camera.setBox('leaf', fitBox(...all), keep);
}
// 按「視角」輪流看的地方
function views() {
  const s = state.save; if (!s.leaf) return s.annex ? [['壓克力巢', 'nest'], ['石膏巢', 'annex'], ['全部', 'all']] : [];
  const O = WORLD.outworld; const p = partsOf(state.scene); const leaf = s.leaf; const out = [['全部', 'leaf']]; const on = placed(leaf);
  if (s.yard) out.push(['餵食區', fitBox(O.x0, O.y0, O.x1, O.y1, 5)]);
  if (p.base !== 'bare' || on.length > 1) for (const { nest } of on) out.push([on.length > 1 ? `${PLACE_NAME[nest.side]}的${Life.nestTitle(nest)}` : Life.nestName(s), fitBox(...nestBox(nest), 5)]);
  const room = (R) => { const q = roomAt(leaf, R); return fitBox(q.c[0] - q.rx, q.c[1] - q.ry, q.c[0] + q.rx, q.c[1] + q.ry, 14); };
  const sew = Life.sewInfo(s); if (sew) out.push([`正在${speciesOf(s).make}的房間`, room(sew.R)]);
  if (leaf.queen !== null) out.push(['蟻后的房間', room(leaf.queen)]);
  if (p.acrylic) out.push(['壓克力巢', 'nest']); if (p.plaster) out.push(['石膏巢', 'annex']);
  return out;
}

let panelTimer = 0;
function refreshPanelSoon() {
  if (panelTimer) return;
  panelTimer = setTimeout(() => { panelTimer = 0; if (state.openPanelName && !state.placing) showPanel(state.openPanelName, true); }, 4000);
}

function loopActive() { return state.phase === 'play' && !!state.sim && !document.hidden && !state.portrait; }

function startLoop() {
  if (loopId || !loopActive()) return;
  lastT = performance.now();
  loopId = requestAnimationFrame(frame);
}

function frame(t) {
  loopId = 0;
  if (!loopActive()) return;
  if (needsLayout()) layout();
  const dt = Math.min(0.1, Math.max(0, (t - lastT) / 1000));
  lastT = t;
  const rate = playRate(); const still = state.frozen || !!state.arrange;      // 擺放巢的時候螞蟻先停，之後照時間補上
  if (!still && rate > 0 && state.sim.step(dt * rate)) {
    state.mutations++;          // 位置有變，下一次定期存檔會寫入
    checkPenetration();
  }
  if (!still) stepHunt(dt * rate);
  lifeTick += dt;
  if (lifeTick >= 1) { lifeTick = 0; if (!still) runLife(); }
  moveTick += dt;
  if (moveTick >= 0.25) { moveTick = 0; if (!still) { stepMove(); stepNest(); stepLeaf(); state.chores.tick(state.scene, !!state.placing); stepRefuse(); } }
  // 螞蟻每秒移動 30 次，螢幕每秒更新 60 次。畫面沒有變化的那一次不重畫，減少發熱；
  // 拖曳、縮放時 requestRender 會標記需要重畫，仍然每次都畫。
  // 房間裡的巢很小，每秒畫 10 次就夠（沒碰螢幕時 5 次）；內頁蓋住大半畫面時也是 10 次；近看時一陣子沒有碰螢幕，改成每秒 20 次。
  const gap = state.view === 'room' ? (t - touchedAt > CALM_AFTER ? 190 : 95) : $('#dim').hidden === false ? 95 : t - touchedAt > CALM_AFTER && !state.save.hunt && !state.putAway ? 48 : 0;
  if (viewDirty || (state.sim.stats.ticks !== drawnTick && t - drawnAt >= gap) || t - drawnAt > 1000) {
    viewDirty = false; drawnTick = state.sim.stats.ticks; drawnAt = t; followAnt(t);
    drawView();
  }
  selTick += dt;
  if (selTick > 0.5) { selTick = 0; state.glow = glowOf(state.save); if (state.selectedId) updateSelCard(); updateHuntBar(); }
  loopId = requestAnimationFrame(frame);
}

// 以精確幾何檢查每一隻螞蟻是否有身體部位跑到可走範圍外（正常應永遠是 0）
function checkPenetration() {
  // 每一幀輪流檢查 16 隻，個體再多也不會拖慢畫面
  const ants = state.save.colony.ants;
  for (let n = 0; n < Math.min(16, ants.length); n++) {
    const a = ants[checkFrom++ % ants.length];
    if (state.sim.outsideQuick(a.id).length) {
      state.navCheck.frames++;
      if (!state.navCheck.ants.has(a.id)) console.warn('[antarium] 穿牆偵測', a.id, a.x, a.y);
      state.navCheck.ants.add(a.id);
    }
  }
}

const CALM_AFTER = 30000;       // 多久沒碰螢幕就放慢重畫（毫秒）
let touchedAt = performance.now();
for (const ev of ['pointerdown', 'pointermove', 'keydown']) window.addEventListener(ev, () => { touchedAt = performance.now(); }, { capture: true, passive: true });

function drawView() {
  if (state.phase === 'play' && state.view === 'room') room.draw(state.save, [...renderer.broodSpots(state.save, false, state.weaver), ...renderer.broodSpots(state.save, true, state.weaver)]);
  else if (state.arrange && state.phase === 'play') renderer.drawArrange(state.arrange, state.lid === undefined ? 1 : state.lid);
  else renderer.draw(state.phase === 'play' ? state : null);
  state.draws++;
}

let viewDirty = true; let drawnTick = -1; let drawnAt = 0;
function requestRender() {
  viewDirty = true;
  if (loopId) return;             // 迴圈中，下一幀就會重畫
  if (rafId || document.hidden || state.portrait) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    // 每次重畫前先比對尺寸；不一致就重新排版（排版後會再排一次重畫）
    if (needsLayout()) { layout(); return; }
    drawView();
  });
}

// 以畫面容器的實際排版尺寸為準。
// iPhone 從主畫面圖示開啟或轉向時，innerWidth／innerHeight 可能暫時是舊值，
// 而且之後不一定會再送出 resize 事件（0.1.0 真機發現：畫布只剩左邊 414 點寬）。
const appEl = $('#app');
let laidOut = { w: 0, h: 0, dpr: 0 };

// iPhone 橫向時沒有狀態列，但有時仍留著它的高度（約 20 點），畫面最上面就多出一條空白。
// 從主畫面圖示開啟、又量到少了這一截時，把整個畫面往上補滿；按鈕的位置不變。
const standalone = navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
let topGap = 0;
function fillTop() {
  const w = window.innerWidth; const h = window.innerHeight; const miss = Math.min(window.screen.width, window.screen.height) - h;
  const g = (standalone || window.__antariumStandalone) && w > h && miss >= 8 && miss <= 44 ? Math.round(miss) : 0;
  if (g !== topGap) { topGap = g; document.documentElement.style.setProperty('--gap', g + 'px'); }
}

function viewportSize() {
  fillTop();
  const r = appEl.getBoundingClientRect();
  let w = Math.round(r.width); let h = Math.round(r.height);
  if (!(w > 0 && h > 0)) { w = window.innerWidth; h = window.innerHeight; }
  return [w, h];
}

function needsLayout() {
  const [w, h] = viewportSize();
  return w !== laidOut.w || h !== laidOut.h || (window.devicePixelRatio || 1) !== laidOut.dpr;
}

function layout() {
  const [w, h] = viewportSize();
  const wasPortrait = state.portrait;
  state.portrait = h > w;
  document.body.classList.toggle('portrait', state.portrait);
  if (state.portrait && !wasPortrait) onEnterPortrait();
  if (state.portrait) return;                     // 直向時不改動鏡頭
  const shortScreen = h <= 360;
  if (state.arrange) camera.setViewport(w, h, 6 + topGap, 62); else camera.setViewport(w, h, (shortScreen ? 50 : 60) + topGap, shortScreen ? 54 : 62);
  renderer.resize(w, h);
  room.layout(w, h);
  laidOut = { w, h, dpr: window.devicePixelRatio || 1 };
  if (wasPortrait) onLeavePortrait();
  requestRender();
}

// 開啟、轉向、回到前景後的 2 秒內多檢查幾次，尺寸不對就重排
let layoutTimers = [];
function layoutSoon() {
  layoutTimers.forEach(clearTimeout);
  layoutTimers = [0, 80, 250, 600, 1200, 2000].map((ms) => setTimeout(() => {
    if (needsLayout() || state.portrait !== (viewportSize()[1] > viewportSize()[0])) layout();
  }, ms));
}

function onEnterPortrait() {
  gestures.cancel(true);       // 取消誤拖，鏡頭回到手勢前
  if (state.phase === 'play') {
    // 迴圈停止後狩獵與搬家都停在原地；日常時間照常以時鐘計算。
    syncView();
    if (isDirty()) saveNow('portrait');
  }
}

function onLeavePortrait() { requestRender(); startLoop(); }

const gestures = new Gestures(canvas, camera, {
  isBlocked: () => state.portrait || state.phase !== 'play' || state.view === 'room' || !$('#modal').hidden,
  onChange: (ended) => {
    renderer.fast = !ended; state.follow = null;
    requestRender();
    state.viewAt = -1;
    if (ended && state.phase === 'play' && !state.arrange) markViewChanged();
  },
  // 擺放模式：按在巢或餵食區上就拿起來
  onGrab: (x, y) => { if (!state.arrange) return false; const ok = state.arrange.grab(...camera.screenToWorld(x, y)); if (ok) requestRender(); return ok; },
  onDrag: (x, y) => { if (state.arrange) { state.arrange.move(...camera.screenToWorld(x, y)); requestRender(); } },
  onDrop: (cancelled) => {
    const A = state.arrange; if (!A) return; if (cancelled) { A.cancel(); requestRender(); return; }
    const why = A.drop(); if (why) toast(`${why}，放回原位`, 2000); else if (A.moved) { camera.cx -= A.moved[0]; camera.cy -= A.moved[1]; camera.clamp(); A.moved = null; } requestRender();
  },
  onTap: (x, y) => {
    if (state.arrange) return;
    if (state.placing) { const [wx, wy] = camera.screenToWorld(x, y); placeAt(wx, wy); return; }
    const dish = renderer.hitDish(x, y, state.save);
    if (dish) { showPanel('feed'); return; }
    const ant = renderer.hitTest(x, y, state.save, state.sim);
    // 點在垃圾堆上：手指正下方就是螞蟻才選螞蟻，不然打開清理
    if (renderer.hitPile(x, y, state.save)) { const [ax, ay] = ant ? camera.worldToScreen(ant.x, ant.y) : [1e9, 0]; if (Math.hypot(ax - x, ay - y) > Math.max(9, ant ? ant.size * 0.22 * camera.scale : 0)) { showPanel('feed'); return; } }
    state.selectedId = ant ? ant.id : null;
    updateSelCard();
    requestRender();
  },
});

// Safari 的頁面縮放手勢
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) {
  document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}
window.addEventListener('resize', () => { layout(); layoutSoon(); });
window.addEventListener('orientationchange', layoutSoon);
window.addEventListener('pageshow', layoutSoon);
if (window.visualViewport) window.visualViewport.addEventListener('resize', layoutSoon);
if (window.ResizeObserver) new ResizeObserver(() => { if (needsLayout()) layout(); }).observe(appEl);

// ---------- 存檔 ----------
function isDirty() { return state.mutations !== state.savedMutations; }
function touch() { state.mutations++; }

let viewTimer = 0;
function markViewChanged() {
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => {
    const v = camera.getState();
    const old = state.save && state.save.view;
    if (!old || old.cx !== v.cx || old.cy !== v.cy || old.z !== v.z) { syncView(); touch(); }
  }, 300);
}
// 葉巢會變大，「全部」的範圍也跟著變：記下當時縫到第幾間，再打開時不一樣就重新對準，不會偏到旁邊
const viewKey = (s) => (s.leaf ? placed(s.leaf).map(({ nest: q }) => `${q.sig}${q.built}${q.site}`).join('/') + s.colony.nest.type : undefined);
function syncView() { if (state.save) { const k = viewKey(state.save); state.save.view = { ...camera.getState(), ...(k ? { fit: k } : {}) }; } }
function loadView(s) { if (s.view && s.view.fit === viewKey(s)) camera.setState(s.view); else camera.reset(); }

// 依序寫入；同時間只有一個寫入在進行。
// 排隊中的存檔尚未開始時，新的請求直接併入它（開始時才取當下的資料）。
let saveChain = Promise.resolve(true);
let queuedSave = null;
function saveNow(reason = 'auto') {
  if (!state.save || state.readOnly || state.phase !== 'play') return Promise.resolve(false);
  if (queuedSave) return queuedSave;
  const p = saveChain.then(() => doSave(reason));
  queuedSave = p;
  saveChain = p.catch(() => false);
  return p;
}

async function doSave(reason) {
  queuedSave = null;
  if (!state.save || state.readOnly || state.phase !== 'play') return false;
  const ok = await (async () => {
    const mutationsAtStart = state.mutations;
    Life.settle(state.save, Date.now());
    if (state.sim && state.sim.ants !== state.save.colony.ants) state.sim.setAnts(state.save.colony.ants);
    try {
      const written = await store.writeCurrent(state.save, { expectRevision: state.save.revision });
      state.save.revision = written.revision;
      state.save.savedAt = written.savedAt;
      state.lastSaveOk = written.savedAt;
      state.lastSaveError = null;
      state.savedMutations = mutationsAtStart;
      banner('saveError', {});
      return true;
    } catch (err) {
      if (err instanceof ConflictError) {
        enterReadOnly(err.message + '。為避免覆蓋，已停止寫入。');
        modal({
          title: '存檔已被其他視窗更新',
          body: `<p>${err.message}。為避免互相覆蓋，這個視窗已改為唯讀。</p><p class="muted small">請關閉其他《蟻境》分頁或視窗，然後重新載入。</p>`,
          buttons: [{ label: '重新載入', kind: 'primary', value: true, onClick: () => location.reload() }],
        });
      } else {
        state.lastSaveError = (err && err.message) || String(err);
        banner('saveError', {
          kind: 'bad',
          text: `存檔失敗（${state.lastSaveError}）。資料庫仍保留上一份成功的存檔，畫面上較新的變更尚未保存。`,
          actions: [{ label: '重試', kind: 'primary', onClick: () => saveNow('retry') }, { label: '匯出', onClick: () => showPanel('backup') }],
        });
      }
      return false;
    } finally {
      updateHud();
    }
  })();
  console.info('[antarium] save', reason, ok ? 'ok' : 'failed');
  return ok;
}

function enterReadOnly(reason) {
  state.readOnly = true;
  state.readOnlyReason = reason;
  banner('readonly', { kind: 'warn', text: '唯讀模式：' + reason, actions: [{ label: '重新載入', onClick: () => location.reload() }] });
}

async function backupCurrent(reason) {
  if (!state.save) return null;
  syncView();
  const snap = deepClone(state.save);
  return store.addBackup(snap, reason);
}

async function refreshBackups() {
  try {
    const list = await store.listBackups();
    state.backups = list.map((b) => {
      const p = b.checksumOk ? prepareSave(b.save) : { ok: false, errors: ['校驗碼不符'] };
      return { ...b, valid: p.ok, prepared: p.ok ? p.save : null, problems: p.errors };
    });
  } catch (err) {
    state.backups = [];
  }
  return state.backups;
}

// ---------- 啟動 ----------
async function boot() {
  installIcons(); setIcon($('#huntPause .ic'), 'pause', 22);
  layout();
  layoutSoon();
  updateModeChip();
  pwa.init().then(() => {
    updateOfflineChip();
    // 啟動後連網時檢查一次更新（只下載，不會自動套用）
    setTimeout(() => { if (navigator.onLine) pwa.checkForUpdate(); }, 5000);
  });
  await loadFromDisk();
}

// 測試模式：建立測試存檔。force = 重新建立（只清掉測試資料庫裡的這一份）
async function startSandbox(force = false) {
  const save = makeSandboxSave(SANDBOX);
  const w = await store.writeCurrent(save, force ? { force: true } : { expectRevision: null });
  save.revision = w.revision; save.savedAt = w.savedAt;
  state.selectedId = null; state.readOnly = false; hidePanel();
  await enterPlay(save, { toastMsg: '已建立測試存檔，與正式族群分開' });
}

async function sandboxMenu() {
  const r = await modal({
    title: '測試模式', body: '<p>這裡是測試存檔，正式族群沒有被改動。</p>',
    buttons: [{ label: '取消', value: null }, { label: '重新建立測試檔', value: 'reset' }, { label: '回到正式族群', kind: 'primary', value: 'exit' }],
  });
  if (r === 'reset') startSandbox(true);
  else if (r === 'exit') { if (state.phase === 'play') { syncView(); touch(); await saveNow('leave-sandbox'); } location.href = BASE_PATH; }
}

async function loadFromDisk() {
  showScreen(loadingCard());
  let cur;
  try {
    await store.open();
    cur = await store.readCurrent();
  } catch (err) {
    state.phase = 'fatal';
    showScreen(fatalCard(err));
    return;
  }
  await refreshBackups();

  if (!cur.exists && SANDBOX) return startSandbox();
  if (/[?&]table=/.test(location.search)) history.replaceState(null, '', BASE_PATH + (SANDBOX ? `?sandbox=${SANDBOX}${TABLE === 2 ? '&table=2' : ''}` : ''));
  if (!SANDBOX) try { localStorage.setItem(TABLE_KEY, String(TABLE)); } catch { /* 沒關係 */ }
  if (!cur.exists) {
    state.phase = 'welcome';
    showScreen(welcomeCard());
    return;
  }
  if (!cur.checksumOk) {
    return enterRecovery({ title: '存檔讀取失敗', reasons: ['存檔的校驗碼不符，內容可能已損毀。'], raw: cur.raw, canCreate: true });
  }
  const fmt = checkFormat(cur.save);
  if (fmt.status === 'newer') {
    return enterRecovery({
      title: '這份存檔來自較新的遊戲版本',
      reasons: [...fmt.errors, `目前程式版本 ${APP_VERSION} 無法安全讀取，因此沒有做任何寫入。`],
      raw: cur.raw, canCreate: false, suggestUpdate: true,
    });
  }
  const prep = prepareSave(cur.save);
  if (!prep.ok) {
    return enterRecovery({ title: '存檔讀取失敗', reasons: prep.errors, raw: cur.raw, canCreate: true });
  }
  if (prep.migrated) {
    // 舊格式：先備份原檔，再把副本轉換後寫入
    try {
      await store.addBackup(cur.save, 'before-migration');
      const written = await store.writeCurrent(prep.save, { expectRevision: cur.save.revision });
      prep.save.revision = written.revision; prep.save.savedAt = written.savedAt;
    } catch (err) {
      return enterRecovery({ title: '存檔格式轉換失敗', reasons: [err.message, '原本的存檔沒有被覆蓋。'], raw: cur.raw, canCreate: false });
    }
  }
  const mine = deepClone(prep.save); const got = Life.takePurse(mine, TABLE, await otherTable(mine)); await enterPlay(mine, { fromDisk: true }); if (got) { touch(); updateHud(); await saveNow('purse'); }
}

// 場景幾何與導航場各只建立一次，之後重複使用
const scenes = {};
function getScene(name, save) {
  if (!scenes[name]) {
    // 葉巢每縫一間就換一份，舊的不留，免得占記憶體
    for (const k of Object.keys(scenes)) if (k.includes('+')) delete scenes[k];
    const geom = sceneGeometry(name, save); scenes[name] = { geom, field: new NavField(geom) };
  }
  return scenes[name];
}
function stepRefuse() {
  const r = state.refuse.tick(Date.now()); if (r.changed) touch();
  if (r.first) { addEvent(state.save, 'waste', '工蟻開始把空繭和吃剩的外殼，堆到覓食區的角落'); saveNow('waste'); }
}
function setScene(save) {
  state.scene = sceneOf(save); state.doors = save.leaf ? openDoors(save.leaf).length : 0;
  ({ geom: state.geom, field: state.field } = getScene(state.scene, save)); setPreyGates(save);
  // 收走的巢裡掉的東西直接算在垃圾堆；垃圾堆擋到新的出入口時，工蟻會換一個角落重新堆
  const lost = sweepLost(save, state.geom); const moved = wasteCount(save).all > 0 && ensurePlace(save, state.scene); if (lost || moved) touch();
}

async function enterPlay(save, { fromDisk = false, toastMsg = '' } = {}) {
  // 還原了買第二張桌子之前的備份：那張桌子還在，接回來
  if (TABLE === 1 && !SANDBOX && !save.second && !isAtta(save)) try { if (localStorage.getItem(TABLE_KEY + '::made')) Life.buySecond(save, Date.now(), true); } catch { /* 沒關係 */ }
  state.save = save;
  state.phase = 'play';
  state.recovery = null;
  state.lastSaveOk = save.savedAt;
  state.lastSaveError = null;
  state.mutations = 0; state.savedMutations = 0;
  if (state.selectedId && !save.colony.ants.some((a) => a.id === state.selectedId)) state.selectedId = null;

  useYard(save);                                    // 桌上的東西照這一份存檔的擺法
  if (tidyFloor(save)) touch();                     // 關閉期間縫好第一間：原本在外面地上的工蟻排進房間裡
  setScene(save);
  if (save.leaf) setLeafFit(false); else { camera.setReach(null); camera.setFit(save.move ? 'move' : state.scene !== 'tube' ? 'nest' : 'tube'); } state.viewAt = save.leaf ? 0 : -1;
  loadView(save);

  // 移動模擬：位置與方向直接寫在存檔的個體上；路線等暫時狀態不存檔
  // 食物盤到巢的路線長度（結算模型用來決定往返時間）
  let distFixed = false;
  state.field.setObstacles(dishObstacles(save.feeders));
  // 盤子是障礙物，擋在出入口前面工蟻會走不到，所以往旁邊移開
  if (['sugar', 'water'].some((k) => !feederDist(save.feeders[k]))) save.feeders = save.yard ? yardFeeders(save.yard) : { sugar: { ...Life.defaultFeeders().sugar }, water: { ...Life.defaultFeeders().water } };
  distFixed = clearDishes(save, '食物盤擋住了出入口，已往旁邊移開');
  for (const kind of ['sugar', 'water']) {
    const f = save.feeders[kind];
    if (f.dist === null) { f.dist = feederDist(f); distFixed = true; }
  }
  const t0 = performance.now();
  const clock = Life.settle(save, Date.now());
  Life.markActive(save, Date.now());
  state.lastSettleMs = performance.now() - t0;
  // 關閉期間多縫了幾間：換成最新的可走範圍，在外面地上的工蟻排進房間裡
  if (save.leaf) {
    if (tidyFloor(save)) touch();
    if (sceneOf(save) !== state.scene) { setScene(save); state.field.setObstacles(dishObstacles(save.feeders)); setLeafFit(false); touch(); }
    loadView(save);
  }
  if (clock.clockBack) toast('偵測到裝置時間比上次結算早，成長暫停到時間追上為止');
  if (clock.ticks > 0 || distFixed) touch();
  state.sim = new AntSim(state.geom, save.colony.ants, { seed: save.colonyId + ':' + Date.now(), field: state.field });
  state.mover = save.move ? new MoveDirector(save, state.sim) : null;
  state.chores = new ChoreDirector(save, state.sim); state.refuse = new RefuseDirector(save, state.sim); state.swept = null;
  state.keeper = save.colony.nest.type === 'acrylic' && !save.move && !save.leaf ? new NestDirector(save, state.sim) : null;
  state.weaver = save.leaf ? directorFor(save, state.sim) : null; state.leaving = null; renderer.fast = false;
  state.hunter = save.hunt ? new HuntDirector(save, state.sim, state.geom) : null;
  state.huntPaused = false; state.huntSpeed = 0; state.lifted = null;
  state.putAway = 0; state.enteredAt = performance.now();
  state.navCheck = { frames: 0, ants: new Set(), since: Date.now() };
  const repaired = state.sim.stats.repairs;

  // 先等房間的圖載入（通常早就在離線快取裡）；真的讀不到就直接進桌子，不影響飼養
  if (state.view === null) state.view = SANDBOX || window.__ANTARIUM_VIEW === 'table' || !(await roomReady()) ? 'table' : 'room';
  hideScreen();
  $('#room').hidden = state.view !== 'room';
  document.body.classList.toggle('in-room', state.view === 'room');
  room.snap();
  $('#hud').hidden = false; $('#corner').hidden = false; document.body.classList.add('playing');
  showHuntBar(true);
  updateHud();
  updateSelCard();
  layout();
  syncTasks();
  requestRender();
  startLoop();
  if (state.mutations) saveNow('enter');

  if (repaired) {
    addEvent(save, 'repair', `載入時把 ${repaired} 隻螞蟻移到旁邊可走的位置（原位置在牆內或食物盤裡）`);
    touch();
    await saveNow('repair');
  }

  // 遊戲程式改版：先備份，再記下版本
  if (save.gameVersion !== APP_VERSION) {
    const from = save.gameVersion;
    try { await backupCurrent('version-change'); } catch (err) { /* 備份失敗仍可繼續遊玩 */ }
    save.gameVersion = APP_VERSION;
    addEvent(save, 'update', `程式更新：${from} → ${APP_VERSION}`);
    touch();
    await saveNow('version-change');
    toast(`已更新至 ${APP_VERSION}，族群資料已保留`);
  } else if (fromDisk) {
    // 啟動時的定期備份（與上一份相隔至少 30 分鐘）
    const latest = state.backups[0];
    if (!latest || latest.colonyId !== save.colonyId || Date.now() - latest.createdAt > LAUNCH_BACKUP_GAP) {
      try { await backupCurrent('launch'); await refreshBackups(); } catch (err) { /* 忽略 */ }
    }
  }
  if (toastMsg) toast(toastMsg);
  refreshStorageInfo();
}

// ---------- 房間與桌子 ----------
// 模型和貼圖通常早就在離線快取裡；太久或裝置不支援時回傳 false，直接進桌子
function roomReady() {
  return Promise.race([room.load().catch((err) => { console.warn('[antarium] 房間', err); return false; }), new Promise((done) => setTimeout(() => done(false), 8000))]);
}

// 拉近桌子（或退回房間）：房間的圖放大、淡出，底下就是近看的畫面
let roomTimer = 0;
// 蟻后巢的蓋子：從房間進來時蓋著，停一下再掀開；回房間時又是蓋著的
let lidId = 0;
function openLid(instant) {
  cancelAnimationFrame(lidId); state.lid = 1; if (instant || !state.save.leaf || !placed(state.save.leaf).some((q) => q.nest.kind === 'dark')) return;
  state.lid = 0; const t0 = performance.now() + 420;
  const step = () => { const u = Math.max(0, Math.min(1, (performance.now() - t0) / 850)); state.lid = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u); requestRender(); if (u < 1 && state.view === 'table' && state.phase === 'play') lidId = requestAnimationFrame(step); else { state.lid = 1; requestRender(); } };
  lidId = requestAnimationFrame(step);
}

function goTable(instant = false) {
  if (state.phase !== 'play' || state.view === 'table') return;
  const el = $('#room');
  state.view = 'table'; touchedAt = performance.now(); clearTimeout(roomTimer); openLid(instant);
  if (instant) { el.hidden = true; el.classList.remove('moving', 'off'); }
  else { el.classList.add('moving'); room.zoom(true); setTimeout(() => { if (state.view === 'table') el.classList.add('off'); }, 200); roomTimer = setTimeout(() => { el.hidden = true; el.classList.remove('moving', 'off'); }, 520); }
  document.body.classList.remove('in-room');
  hidePanel(); updateHud(); updateSelCard();
  if (state.save.hunt) showHuntBar(true); else updateHuntBar();   // 回來接著打，直接給狩獵的按鈕
  requestRender(); startLoop();
}

async function goRoom(instant = false) {
  if (state.phase !== 'play' || state.view === 'room') return;
  if (!(await roomReady())) { toast('房間還沒下載好，請連上網路後再試'); return; }
  if (state.phase !== 'play') return;
  if (state.placing) stopPlacing(); if (state.arrange) endArrange(false);
  const el = $('#room');
  hidePanel(); state.selectedId = null; state.view = 'room'; clearTimeout(roomTimer);
  el.classList.remove('moving'); el.classList.toggle('off', !instant); el.hidden = false;
  room.layout(laidOut.w, laidOut.h); updateHud(); drawView();
  if (instant) { room.snap(); document.body.classList.add('in-room'); return; }
  void el.offsetWidth;                                    // 先套用起點，再開始退遠
  el.classList.add('moving'); el.classList.remove('off'); room.zoom(false);
  roomTimer = setTimeout(() => { el.classList.remove('moving'); document.body.classList.add('in-room'); }, 480);
}

// 桌子上方的名牌：名字、品種、工蟻數量，以及現在缺什麼
// 房間左下角：換到另一張桌子
function updateTable(s) {
  const b = $('#btnTable'); const other = TABLE === 2 ? SPECIES_OF[DIVES].name : s.second ? SPECIES_OF[s.second.species].name : ''; b.hidden = !other; if (!other || b.dataset.to === other) return; b.dataset.to = other; b.replaceChildren(h('small', {}, '換一張桌子'), `${other} ›`);
}
// 另一張桌子的存檔（只讀）。沒有就是 null，讀不到是 undefined。沒有第二張桌子時不去開它的資料庫
async function otherTable(save = null) {
  if (TABLE === 1 && !(save && save.second)) { try { if (!localStorage.getItem(TABLE_KEY + '::made') || SANDBOX) return null; } catch { return null; } }
  const o = new SaveStore(DB_BASE + (TABLE === 2 ? '' : '::t2')); try { const c = await o.readCurrent(); return !c.exists ? null : c.checksumOk ? c.save : undefined; } catch { return undefined; } finally { o.close(); }
}
// 換桌子：先存檔，再打開另一張桌子的存檔。沒看的那一張照樣長大，回去時補算
async function switchTable(n = TABLE === 2 ? 1 : 2) {
  if (n === TABLE || leafPending === 'switch') return; const s = state.save;
  if (state.phase === 'play' && !state.readOnly && s) {
    leafPending = 'switch'; Life.settle(s, Date.now()); syncView(); Life.sendPurse(s, n, `${TABLE}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`); touch();
    if (!(await saveNow('switch-table'))) { Life.takePurse(s, TABLE, null); updateHud(); leafPending = false; toast('存檔失敗，先不換桌子'); return; }
  }
  if (!SANDBOX) try { localStorage.setItem(TABLE_KEY, String(n)); } catch { /* 不能記就只靠網址 */ }
  document.body.classList.add('leaving'); location.href = BASE_PATH + '?' + (SANDBOX ? `sandbox=${SANDBOX}&` : '') + `table=${n}`;
}
// 買第二張桌子：切葉蟻的存檔先寫好，再從這一窩扣錢
async function beginSecond() {
  const s = state.save; if (!s || state.readOnly || leafPending || Life.secondBlocks(s).length) return; leafPending = true; let other = null;
  try {
    const name = h('input', { type: 'text', class: 'field', id: 'secondName', maxlength: String(NAME_MAX_LEN), value: '切葉蟻一號', autocomplete: 'off' });
    const ok = await modal({ title: '第二張桌子：切葉蟻', id: 'secondConfirm', body: h('div', {}, h('p', {}, `花費 ${SECOND.price} 金幣，剩 ${s.economy.coins - SECOND.price}。蟻后已經挖好第一間蘑菇田，帶著 8 隻工蟻。`), h('label', { class: 'small' }, '幫這一窩取名字', name), h('p', { class: 'small muted' }, '兩張桌子共用金幣。換到另一張時，這一窩照樣長大。')), buttons: [{ label: '取消', value: false }, { label: '購買', kind: 'primary', value: true }], dismissValue: false });
    if (!ok || state.save !== s) return; const nm = cleanName(name.value, NAME_MAX_LEN); if (!nm.ok) { toast(nm.error || '名字不能用，換一個'); return; }
    other = new SaveStore(DB_BASE + '::t2'); const cur = await other.readCurrent(); if (!cur.exists) { const fresh = createAttaSave(nm.name, Date.now()); useYard(s); const v = validateSave(fresh); if (!v.ok) throw new Error(v.errors[0]); await other.writeCurrent(fresh, { expectRevision: null }); }
    Life.settle(s, Date.now()); if (!Life.buySecond(s, Date.now(), cur.exists)) { toast('條件已改變，沒有購買也沒有扣款'); return; }
    try { localStorage.setItem(TABLE_KEY + '::made', '1'); } catch { /* 沒關係 */ } touch(); updateHud(); hidePanel(); await saveNow('second-table'); if (await modal({ title: '新桌子擺好了', id: 'secondDone', body: h('p', {}, '之後在「房間」左下角可以換桌子。'), buttons: [{ label: '等一下再看', value: false }, { label: '過去看看', kind: 'primary', value: true }], dismissValue: false })) await switchTable(2);
  } catch (err) { toast('沒有買成：' + err.message, 5000); } finally { if (other) other.close(); leafPending = false; useYard(state.save); }
}
function updateRoom() {
  if (!state.save || state.view !== 'room') return;
  const s = state.save; const c = countAnts(s);
  $('#roomCoins').textContent = String(s.economy.coins);
  const lines = [];
  if (state.readOnly) lines.push(['need', '唯讀：不會存檔']); else if (state.lastSaveError) lines.push(['need', '⚠ 存檔失敗']);
  if (s.life.vacation) lines.push(['', '休假中']);
  if (s.move || Life.leafMoving(s)) lines.push(['good', '搬家中']);
  const sew = Life.sewInfo(s); if (sew && !sew.stopped) lines.push(['good', `正在${speciesOf(s).make}${Life.nestTitle(s.leaf.nests[sew.n])}的第 ${sew.i + 1} 間`]);
  if (s.hunt) lines.push(['good', '狩獵先暫停，進去就繼續']);
  const rank = { bad: 0, good: 1, warn: 2 };
  for (const n of Life.needs(s).sort((a, b) => rank[a.level] - rank[b.level])) lines.push([n.level === 'good' ? 'good' : 'need', (n.level === 'good' ? '' : '⚠ ') + n.text]);
  updateTable(s); const card = $('#tableCard'); const text = JSON.stringify([s.colony.name, c.workers, lines]);
  if (card.dataset.text === text) return;                 // 內容沒變就不動畫面
  card.dataset.text = text; card.textContent = '';
  card.append(h('b', {}, s.colony.name), h('span', {}, `${speciesOf(s).name}・工蟻 ${c.workers}`), ...lines.slice(0, 3).map(([k, t]) => h('span', { class: k }, t)));
  room.place();
}

// ---------- 新建、改名、還原 ----------
function validateName(v) { return cleanName(v, NAME_MAX_LEN); }

async function createColony({ forceAfterQuarantine = false } = {}) {
  const name = await askName({
    title: '替第一窩命名',
    label: `一隻黑棘蟻蟻后和五隻工蟻會住進試管。名稱最多 ${NAME_MAX_LEN} 個字，之後可以修改。`,
    placeholder: '例如：試管一號',
    validate: validateName,
  });
  if (!name) return;
  const save = createNewSave(name);
  try {
    let written;
    if (forceAfterQuarantine) {
      if (state.recovery && state.recovery.raw) await store.quarantine(state.recovery.raw, 'replaced-by-new-colony');
      written = await store.writeCurrent(save, { force: true });
    } else {
      written = await store.writeCurrent(save, { expectRevision: null });
    }
    save.revision = written.revision; save.savedAt = written.savedAt;
  } catch (err) {
    if (err instanceof ConflictError) {
      await modal({ title: '已經有存檔', body: '<p>資料庫裡已經有族群存檔，為避免覆蓋，沒有建立新族群。將重新讀取。</p>' });
      return loadFromDisk();
    }
    await modal({ title: '建立失敗', body: `<p>無法寫入存檔：${err.message}</p><p class="muted small">沒有任何資料被改動。</p>` });
    return;
  }
  requestPersist();
  await refreshBackups();
  await enterPlay(save, { toastMsg: `「${name}」已建立並儲存` });
}

async function renameColony() {
  if (!state.save || state.readOnly) return;
  const old = state.save.colony.name;
  const name = await askName({
    title: '修改族群名稱',
    label: `最多 ${NAME_MAX_LEN} 個字。`,
    initial: old,
    validate: validateName,
  });
  if (!name || name === old) return;
  state.save.colony.name = name;
  addEvent(state.save, 'rename', `更名：「${old}」→「${name}」`);
  touch();
  updateHud();
  const ok = await saveNow('rename');
  if (ok) toast('名稱已儲存');
  if (state.openPanelName) showPanel(state.openPanelName);
}

// 用備份取代目前進度。先備份目前的進度，失敗就整個中止。
async function restoreFrom(save, source) {
  const fresh = deepClone(save); Life.skipPurse(fresh, TABLE, await otherTable(state.save || fresh)); if (state.save && state.save.purseIn && !fresh.purseIn) fresh.purseIn = state.save.purseIn;
  addEvent(fresh, 'restore', source === 'import' ? '從匯入的備份檔還原' : '從本機備份還原');
  try {
    if (state.phase === 'play' && state.save) {
      await backupCurrent(source === 'import' ? 'before-import' : 'before-restore');
      const written = await store.writeCurrent(fresh, { expectRevision: state.save.revision });
      fresh.revision = written.revision; fresh.savedAt = written.savedAt;
    } else if (state.phase === 'recovery' && state.recovery) {
      if (state.recovery.raw) await store.quarantine(state.recovery.raw, 'replaced-by-restore');
      const written = await store.writeCurrent(fresh, { force: true });
      fresh.revision = written.revision; fresh.savedAt = written.savedAt;
    } else {
      const written = await store.writeCurrent(fresh, { expectRevision: null });
      fresh.revision = written.revision; fresh.savedAt = written.savedAt;
    }
  } catch (err) {
    await modal({ title: '還原失敗', body: `<p>${err.message}</p><p class="muted small">目前的進度沒有被改動。</p>` });
    return false;
  }
  closePanel(); state.openPanelName = null;
  state.readOnly = false; banner('readonly', {});
  await refreshBackups();
  await enterPlay(fresh, { toastMsg: `已還原「${fresh.colony.name}」` });
  return true;
}

function summaryTable(s) {
  return kv([
    ['族群名稱', s.name],
    ['族群編號', shortId(s.colonyId)],
    ['個體', `蟻后 ${s.queens}・工蟻 ${s.workers}・卵 ${s.eggs}・幼蟲 ${s.larvae}・蛹 ${s.pupae}`],
    ['存檔時間', fmtDateTime(s.savedAt)],
    ['建立時間', fmtDateTime(s.createdAt)],
    ['遊戲版本', s.gameVersion],
    ['存檔格式', `v${s.formatVersion}`],
  ]);
}

// 匯入：先檢查 → 顯示摘要 → 玩家確認 → 備份目前進度 → 寫入
async function handleImportFile(file) {
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) {
    await modal({ title: '無法匯入', body: `<p>檔案太大（${Math.round(file.size / 1024)} KB），不像是《蟻境》備份。</p><p class="muted small">目前進度沒有被改動。</p>` });
    return;
  }
  let text;
  try { text = await file.text(); } catch (err) {
    await modal({ title: '無法讀取檔案', body: `<p>${err.message}</p><p class="muted small">目前進度沒有被改動。</p>` });
    return;
  }
  const r = parseImport(text);
  if (!r.ok) {
    const ul = h('ul', {}, r.errors.map((e) => h('li', {}, e)));
    await modal({ title: '無法匯入這個檔案', id: 'importError', body: h('div', {}, ul, h('p', { class: 'muted small' }, '目前進度沒有被改動。')) });
    return;
  }
  // 兩張桌子養不同的螞蟻：備份要在自己那一張匯入
  const mine = TABLE === 2 ? ATTA : SANDBOX && state.save ? speciesOf(state.save).id : DIVES;
  if (speciesOf(r.save).id !== mine) { await modal({ title: '這是另一張桌子的備份', id: 'importError', body: h('div', {}, h('p', {}, `檔案裡是「${r.save.colony.name}」（${speciesOf(r.save).name}），這張桌子養的是${SPECIES_OF[mine].name}。`), h('p', { class: 'muted small' }, '先換到那一張桌子，再匯入。目前進度沒有被改動。')) }); return; }
  const s = r.summary;
  const body = h('div', {}, h('p', {}, `檔案：${file.name}`), summaryTable(s));
  if (state.phase === 'play' && state.save) {
    const same = state.save.colonyId === s.colonyId;
    body.append(h('p', { class: same ? 'small' : 'note' },
      same ? `與目前族群是同一窩（${shortId(s.colonyId)}）。`
        : `注意：這是另一窩（目前是「${state.save.colony.name}」${shortId(state.save.colonyId)}），匯入後會取代目前族群。`));
    body.append(h('p', { class: 'small muted' }, `還原前會自動把目前進度存成一份本機備份（最多保留 ${MAX_LOCAL_BACKUPS} 份）。`));
  }
  if (r.migrated) body.append(h('p', { class: 'small muted' }, '這份備份是舊格式，已在副本上轉換並通過檢查。'));
  const ok = await modal({
    title: '確認匯入備份', id: 'importConfirm', body,
    buttons: [{ label: '取消', value: false }, { label: '確認匯入', kind: 'primary', value: true }],
    dismissValue: false,
  });
  if (ok) await restoreFrom(r.save, 'import');
}

function pickImportFile() {
  const input = $('#fileInput');
  input.value = '';
  input.onchange = () => handleImportFile(input.files && input.files[0]);
  input.click();
}

// ---------- 匯出 ----------
function currentExport() {
  syncView();
  return buildExport(deepClone(state.save || state.recovery.raw.save));
}

function downloadText(text, filename) {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

function markExported() {
  if (!state.save || state.readOnly) return;
  state.save.settings = state.save.settings || {};
  state.save.settings.lastExportAt = Date.now();
  touch();
  saveNow('export-mark');
}

// 必須在點擊當下同步呼叫 navigator.share（iOS 需要使用者手勢）
function exportViaShare() {
  const { text, filename } = currentExport();
  let file = null;
  try { file = new File([text], filename, { type: 'application/json' }); } catch (e) { file = null; }
  if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: filename })
      .then(() => { markExported(); toast('已開啟分享選單；請選「儲存到檔案」'); })
      .catch((err) => {
        if (err && err.name === 'AbortError') toast('已取消匯出');
        else { downloadText(text, filename); markExported(); toast('分享失敗，已改用下載'); }
      });
  } else {
    downloadText(text, filename);
    markExported();
    toast('已下載備份檔：' + filename);
  }
}

function exportViaDownload() {
  const { text, filename } = currentExport();
  downloadText(text, filename);
  markExported();
  toast('已下載備份檔：' + filename);
}

function exportAsText() {
  const { text, filename } = currentExport();
  const ta = h('textarea', { class: 'field', readonly: true }, text);
  modal({
    title: '備份文字',
    body: h('div', {}, h('p', { class: 'small muted' }, `若無法儲存檔案：全選並拷貝以下內容，貼到「備忘錄」或「檔案」中另存為 ${filename}。`), ta),
    buttons: [
      { label: '拷貝', value: 'copy', onClick: async () => { try { await navigator.clipboard.writeText(text); toast('已拷貝'); } catch (e) { ta.select(); toast('請手動全選拷貝'); } return false; } },
      { label: '關閉', kind: 'primary', value: true },
    ],
  });
}

// ---------- 畫面：讀取、歡迎、復原、錯誤 ----------
function showScreen(card) {
  $('#room').hidden = true; document.body.classList.remove('in-room', 'playing'); state.view = null;   // 下次進入遊戲再從房間開始
  const sc = $('#screen');
  sc.innerHTML = '';
  sc.append(card);
  sc.hidden = false;
  $('#hud').hidden = true;
  $('#toolbar').hidden = true;
  $('#huntBar').hidden = true;
  $('#corner').hidden = true;
  $('#selCard').hidden = true;
  closePanel();
}
function hideScreen() { $('#screen').hidden = true; }

function loadingCard() {
  return h('div', { class: 'screen-card' }, h('h1', { class: 'title' }, '蟻境 ', h('small', {}, 'Antarium')), h('p', { class: 'muted' }, '讀取存檔中…'));
}

function modeNote() {
  if (state.standalone) return h('p', { class: 'small ok-text' }, '目前從主畫面圖示開啟：這裡的存檔就是正式飼養用的存檔。');
  return h('div', { class: 'note' },
    h('b', {}, '目前是瀏覽器預覽。'),
    ' Safari 分頁和「主畫面」App 的存檔彼此分開、不會互通。正式飼養請先「加入主畫面」，連網從圖示開啟一次、看到「已可離線遊玩」後，再從圖示建立族群。');
}

function backupButtons(list, onPick) {
  const ul = h('ul', { class: 'list' });
  for (const b of list) {
    const li = h('li', { class: 'backup-item' },
      h('div', { class: 'info' },
        h('div', {}, h('b', {}, b.name || '（無名稱）'), ' ', h('span', { class: 'muted small' }, shortId(b.colonyId))),
        h('div', { class: 'small muted' }, `${fmtDateTime(b.createdAt)}・${REASONS[b.reason] || b.reason}・序號 ${b.revision}・v${b.gameVersion}`),
        b.valid ? null : h('div', { class: 'small bad-text' }, '無效：' + (b.problems || []).join('；'))),
      h('button', { type: 'button', class: 'btn small', disabled: !b.valid, onclick: () => onPick(b) }, '還原'));
    ul.append(li);
  }
  return ul;
}

function welcomeCard() {
  if (TABLE === 2) return h('div', { class: 'screen-card' }, h('h1', { class: 'title' }, '第二張桌子'), h('p', {}, '這裡還沒有切葉蟻。有備份的話可以匯入。'), h('div', { class: 'btn-col' }, h('button', { type: 'button', class: 'btn primary', id: 'btnTableBack', onclick: () => switchTable(1) }, '回第一張桌子'), h('button', { type: 'button', class: 'btn', id: 'btnImportWelcome', onclick: pickImportFile }, '匯入備份檔')));
  const valid = state.backups.filter((b) => b.valid);
  const left = h('div', {},
    h('h1', { class: 'title' }, '蟻境 ', h('small', {}, 'Antarium')),
    h('p', {}, '從一隻黑棘蟻蟻后和五隻工蟻開始。'),
    modeNote(),
    h('div', { class: 'btn-col' },
      h('button', { type: 'button', class: 'btn primary', id: 'btnCreate', onclick: () => createColony() }, '建立新族群'),
      h('button', { type: 'button', class: 'btn', id: 'btnImportWelcome', onclick: pickImportFile }, '匯入備份檔')),
    h('p', { class: 'small muted' }, `版本 ${APP_VERSION}・存檔格式 v${FORMAT_VERSION}`));
  const right = h('div', {});
  if (valid.length) {
    right.append(h('h3', {}, '本機備份'), h('p', { class: 'small muted' }, '找不到目前進度，但有本機備份：'),
      backupButtons(state.backups, (b) => confirmLocalRestore(b)));
  }
  return h('div', { class: 'screen-card' }, h('div', { class: 'screen-cols' }, left, valid.length ? right : null));
}

function enterRecovery(info) {
  state.phase = 'recovery';
  state.recovery = info;
  state.save = null;
  showScreen(recoveryCard());
}

function recoveryCard() {
  const r = state.recovery;
  const valid = state.backups.filter((b) => b.valid);
  const card = h('div', { class: 'screen-card', id: 'recoveryCard' },
    h('h1', { class: 'title' }, r.title),
    h('div', { class: 'note bad' }, h('ul', {}, r.reasons.map((x) => h('li', {}, x)))),
    h('p', {}, '原本的資料仍保留在手機上，沒有被覆蓋。你可以：'));
  const acts = h('div', { class: 'btn-row' });
  if (r.suggestUpdate) acts.append(h('button', { type: 'button', class: 'btn primary', onclick: checkUpdateNow }, '檢查遊戲更新'));
  acts.append(h('button', { type: 'button', class: 'btn', onclick: pickImportFile }, '匯入備份檔'));
  acts.append(h('button', { type: 'button', class: 'btn', onclick: () => downloadText(JSON.stringify(r.raw, null, 2), `antarium_raw_${Date.now()}.json`) }, '匯出原始資料'));
  acts.append(h('button', { type: 'button', class: 'btn', onclick: () => loadFromDisk() }, '重新讀取'));
  card.append(acts);
  if (valid.length) card.append(h('h3', {}, '從本機備份還原'), backupButtons(state.backups, (b) => confirmLocalRestore(b)));
  if (r.canCreate) {
    card.append(h('p', { class: 'small muted' }, '若確定不要這份資料，可以另建新族群。原資料會先移到「隔離區」保存，不會刪除。'),
      h('button', { type: 'button', class: 'btn danger', onclick: async () => {
        const ok = await modal({ title: '放棄原資料並建立新族群？', body: '<p>原資料會先移到隔離區保存，然後建立新的一后五工族群。</p>', buttons: [{ label: '取消', value: false }, { label: '繼續', kind: 'danger', value: true }], dismissValue: false });
        if (ok) createColony({ forceAfterQuarantine: true });
      } }, '放棄原資料，建立新族群'));
  }
  return card;
}

function fatalCard(err) {
  return h('div', { class: 'screen-card' },
    h('h1', { class: 'title' }, '無法開啟存檔資料庫'),
    h('div', { class: 'note bad' }, String((err && err.message) || err)),
    h('p', {}, '沒有任何資料被改動。可能原因：無痕瀏覽、儲存空間不足，或其他《蟻境》視窗正在使用資料庫。'),
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', onclick: () => location.reload() }, '重新載入')));
}

async function confirmLocalRestore(b) {
  const body = h('div', {}, summaryTable({
    name: b.prepared.colony.name, colonyId: b.prepared.colonyId,
    ...countAnts(b.prepared), savedAt: b.prepared.savedAt, createdAt: b.prepared.createdAt,
    gameVersion: b.prepared.gameVersion, formatVersion: b.formatVersion,
  }), h('p', { class: 'small muted' }, state.phase === 'play' ? '還原前會先把目前進度存成一份本機備份。' : '目前損毀的資料會先移到隔離區保存。'));
  const ok = await modal({ title: '還原這份本機備份？', body, buttons: [{ label: '取消', value: false }, { label: '還原', kind: 'primary', value: true }], dismissValue: false });
  if (ok) await restoreFrom(b.prepared, 'local');
}

// ---------- 遊戲中介面 ----------
function meter(sel, share, low, label) {
  const el = $(sel); el.classList.toggle('low', low); el.setAttribute('aria-label', label); el.title = label;
  el.querySelector('i').style.width = `${Math.round(Math.max(0, Math.min(1, share)) * 100)}%`;
}

function updateHud() {
  if (!state.save) return;
  const c = countAnts(state.save);
  const L = state.save.life; const P = Life.proteinInfo(state.save); const wf = Life.workforce(state.save);
  $('#hudName').textContent = state.save.colony.name;
  $('#hudCoins').textContent = String(state.save.economy.coins);
  const cap = Life.nestCapacity(state.save); $('#hudCounts').textContent = `${c.workers}／${cap} 隻`;
  $('#hudDoing').textContent = L.vacation ? '休假中' : state.save.move || Life.leafMoving(state.save) ? '搬家中' : state.save.hunt ? '狩獵中' : wf.adapting ? `${wf.adapting} 隻適應中` : '';
  // 切葉蟻：葉子和蘑菇田，沒有蛋白質這一條
  const at = isAtta(state.save); $('#mSugar use').setAttribute('href', at ? '#i-leaf' : '#i-honey'); $('#mSugar .bar i').className = at ? 'ok' : 'sug'; $('#mProtein').hidden = at; $('#mProtein').style.display = at ? 'none' : '';
  // 四條量表和「餵食」那一頁完全相同：糖水、飲水（盤子裡的量）、蛋白質、清潔度。盤子加巢裡總共撐不到一小時才變紅閃爍
  for (const [id, k] of [['#mSugar', 'sugar'], ['#mWater', 'water']]) { const q = Life.supplyInfo(state.save, k); meter(id, q.share, q.hours < 1 || L.hunger[k] > 0, `${Life.kindName(state.save, k)}還能撐 ${q.hours.toFixed(1)} 小時`); }
  meter('#mProtein', P.left / HUNT.barFull, c.larvae > 0 && c.workers >= HUNT.remindFrom && P.hours < 1, `蛋白質 ${Math.ceil(P.left - 1e-6)}`);
  const trash = wasteCount(state.save).all; meter('#mClean', cleanShare(state.save), trash >= REFUSE.full, `清潔度 ${Math.round(cleanShare(state.save) * 100)}%，垃圾 ${trash} 件`);
  updateNeedsChip();
  updateRoom();
  // 存檔正常時不顯示，出問題才跳出來
  const el = $('#hudSave'); el.hidden = !(state.readOnly || state.lastSaveError); el.textContent = state.readOnly ? '唯讀：不會存檔' : state.lastSaveError ? '⚠ 存檔失敗' : '';
}

function updateSelCard() {
  const card = $('#selCard');
  const a = state.save && state.selectedId && state.save.colony.ants.find((x) => x.id === state.selectedId);
  if (!a || state.phase !== 'play') { card.hidden = true; return; }
  let label = '蟻后'; const tale = starOf(state.save, a.id);
  if (a.caste === 'worker') {
    const idx = state.save.colony.ants.filter((x) => x.caste === 'worker').indexOf(a) + 1;
    const kind = isAtta(state.save) ? CASTE_NAME[casteOf(a)] : '工蟻'; label = tale && tale.name ? `${tale.name}（${idx} 號）` : `${kind} ${idx} 號`;
  }
  const p = state.sim && state.sim.pose(a.id);
  let doing = !p ? '' : p.reversing && p.moving ? '倒退中' : p.moving ? '行走中' : p.mode === 'walk' ? '調整方向' : '休息中';
  const trip = state.save.life.trips.find((tr) => tr.antId === a.id);
  if (trip && !state.save.life.vacation) {
    const ph = Life.tripPhase(state.save, trip, Date.now());
    const nm = Life.kindName(state.save, trip.kind); const cut = isAtta(state.save) && trip.kind === 'sugar';
    doing = cut ? (ph === 'out' ? '去剪葉子' : ph === 'drink' ? '正在剪葉子' : trip.taken > 0 ? '把葉子扛回蘑菇田' : '葉子剪光了，空手回巢') : ph === 'out' ? `前往${nm}` : ph === 'drink' ? `取${nm}中` : trip.taken > 0 ? `把${nm}搬回巢內` : `${nm}盤空了，空手回巢`;
  } else if (a.caste === 'worker' && p && !p.moving && ['nest', 'annex', 'leaf'].includes(zoneAt(state.geom, a.x, a.y)) && nearBrood(a)) doing = `照顧${nearBrood(a)}`;
  const nx = state.save.annex;
  if (state.keeper && !trip) {
    const task = state.sim && state.sim.taskOf(a.id); const key = (task && task.key) || '';
    const load = state.save.tend.carry[a.id]; const b = load && state.save.colony.brood.find((q) => q.id === load.b);
    if (b) doing = `把${b.stage === 'pupa' ? '蛹' : '幼蟲'}搬到${siteInfo(state.save, load.to).name}`;
    else if (key.startsWith('tend:pick')) doing = '去搬幼蟲或蛹';
    else if (key.startsWith('annex:scout')) doing = '探路，查看石膏巢';
    else if (key === 'annex:report') doing = '回去通知同伴';
    else if (p && p.moving && a.base === 'annex' && nestAt(a.x, a.y) !== 'annex') doing = '前往石膏巢';
  }
  if (state.weaver && !trip) {
    const key = ((state.sim && state.sim.taskOf(a.id)) || {}).key || ''; const load = state.save.tend.carry[a.id]; const b = load && state.save.colony.brood.find((q) => q.id === load.b); const m = state.weaver.haul.get(a.id);
    if (b) doing = `把${{ egg: '卵', larva: '幼蟲', pupa: '蛹' }[b.stage]}搬到${siteInfo(state.save, load.to).name}`;
    else if (key.startsWith('leaf:dig')) doing = '在挖新的房間'; else if (key.startsWith('leaf:dump')) doing = '把挖出來的土搬出去'; else if (key.startsWith('leaf:get')) doing = '去拿葉子'; else if (key.startsWith('leaf:hold')) doing = '咬住葉子，等同伴縫過來';
    else if (key.startsWith('leaf:pull') || key.startsWith('leaf:drag')) doing = '把葉子拉過來'; else if (key.startsWith('leaf:sew')) doing = '咬著幼蟲吐絲，把葉子縫起來';
    else if (key.startsWith('leaf:larva')) doing = '去帶一隻會吐絲的幼蟲'; else if (key.startsWith('leaf:back')) doing = '把幼蟲帶回去';
    else if (key.startsWith('leaf:look')) doing = '查看新的巢'; else if (key.startsWith('leaf:pick')) doing = '去搬卵、幼蟲或蛹';
    else if (key.startsWith('leaf:escort')) doing = '陪著蟻后'; else if (key.startsWith('leaf:queen')) doing = '搬去新房間';
    else if (m) doing = m.s === 'back' ? '把獵物搬到葉巢' : '回去拿獵物'; else if (p && p.moving && a.base === 'leaf' && zoneAt(state.geom, a.x, a.y) !== 'leaf') doing = '搬進葉巢';
  }
  const job = !trip && state.chores.of.get(a.id); if (job) doing = choreText(((state.sim && state.sim.taskOf(a.id)) || {}).key || '', job.stage) || doing;
  const bin = !trip && state.refuse.jobs.get(a.id); if (bin) doing = wasteText(((state.sim && state.sim.taskOf(a.id)) || {}).key || '', bin.w.k) || doing;
  const mv = state.save.move;
  if (mv && !trip) {
    const task = state.sim && state.sim.taskOf(a.id);
    const held = mv.carry[a.id] && state.save.colony.brood.find((b) => b.id === mv.carry[a.id]);
    if (held) doing = `把${{ egg: '卵', larva: '幼蟲', pupa: '蛹' }[held.stage]}搬往新巢`;
    else if (task && task.key.startsWith('move:pick')) doing = '回試管搬運';
    else if (task && task.key.startsWith('move:scout')) doing = '探路，查看新巢';
    else if (task && task.key === 'move:report') doing = '回試管通知同伴';
    else if (task && task.key.startsWith('move:escort')) doing = '陪著蟻后';
    else if (task && task.key.startsWith('move:')) doing = '前往新巢';
  }
  const role = state.save.hunt && state.save.hunt.roles[a.id];
  if (role) doing = { patrol: '外出巡邏', inspect: '靠近查看獵物', recruit: '回巢召集同伴', attack: '趕去圍捕', guard: '圍在旁邊', grip: `咬住${preyOf(state.save.hunt.kind).name}`, recoil: '被甩開，退後', retreat: '撤回巢內', cut: '分解獵物', carry: '把獵物搬回巢內' }[role.r] || doing;
  if (a.adaptTick) doing = `適應中，還要約 ${Life.fmtDur(Life.adaptLeft(state.save, a))}`;
  const lived = a.born ? (Date.now() - a.born) / 1000 : 0; const age = a.born ? `羽化 ${lived > 172800 ? `${Math.floor(lived / 86400)} 天` : Life.fmtDur(lived)}・` : '';
  const lives = nx && nx.open && a.caste === 'worker' ? `・住${a.base === 'annex' ? '石膏巢' : a.base === 'leaf' ? '葉巢' : '壓克力巢'}` : '';
  const why = tale ? tale.w.filter((w) => w !== 'name').map(whyText).join('、') : ''; const old = !why && a === eldest(state.save) && state.save.colony.ants.length > 12;
  // 按鈕留著不重建：這張卡每半秒更新一次，重建會讓手指按下去的那一下失效
  let info = card.querySelector('.sel-info'); let pen = card.querySelector('.sel-name'); if (!info) { card.textContent = ''; info = h('div', { class: 'sel-info' }); pen = h('button', { type: 'button', class: 'sel-name', id: 'btnNameAnt', onclick: () => nameSelected(state.selectedId) }, icon('pen', 15), h('span', {}, '取名')); card.append(info, pen); }
  info.replaceChildren(h('b', {}, label + (doing ? `・${doing}` : '')), h('div', { class: 'muted' }, `${age}體長約 ${a.size} mm${lives}`), ...(why || old ? [h('div', { class: 'tale' }, why || '活最久的一隻')] : [])); pen.hidden = a.caste !== 'worker' || state.readOnly; pen.lastChild.textContent = tale && tale.name ? '改名' : '取名';
  card.hidden = false;
}

// 停在哪一種旁邊：卵、幼蟲或蛹；不在旁邊時回傳空字串
function nearBrood(a) {
  const save = state.save; const has = {};
  for (const b of save.colony.brood) if (!b.drop) { const k = b.at || (save.move || save.colony.nest.type === 'test-tube' ? 'old' : 'nest'); (has[k] = has[k] || {})[b.stage] = 1; }
  for (const [k, n] of Object.entries(has)) {
    const P = siteInfo(save, k).broodPile;
    if (a.x > P.x0 - 6 && a.x < P.x1 + 12 && a.y > P.y0 - 14 && a.y < P.y1 + 6) return n.egg ? '卵堆' : n.larva ? '幼蟲' : '蛹';
  }
  return '';
}

// 替選中的工蟻取名：記進手札，身上會有小光點
async function nameSelected(id) {
  const s = state.save; const q = starOf(s, id); const input = h('input', { type: 'text', class: 'field', id: 'antName', maxlength: STAR_NAME_MAX, value: (q && q.name) || '', autocomplete: 'off', placeholder: '最多八個字' });
  const ok = await modal({ title: '替牠取個名字', id: 'nameAntDialog', body: h('div', {}, input, h('p', { class: 'small muted' }, '記進手札，身上會有一個小光點，之後都找得到。')), buttons: [{ label: '取消', value: false }, { label: '確定', kind: 'primary', value: true }], dismissValue: false });
  if (!ok || state.save !== s) return; const name = [...input.value.replace(/[\u0000-\u001f]/g, '').trim()].slice(0, STAR_NAME_MAX).join(''); if (!s.colony.ants.some((a) => a.id === id)) { toast('牠已經不在了'); return; }
  if (!nameAnt(s, id, name)) { toast('手札記滿了，先把別隻的名字拿掉'); return; } state.glow = glowOf(s); touch(); updateSelCard(); requestRender(); await saveNow('name-ant');
}
// 手札裡按「找牠」：鏡頭飛過去、選起來，並跟著牠走；手指拖曳就停
function findAnt(id) {
  const a = state.save && state.save.colony.ants.find((q) => q.id === id); if (!a) { toast('牠已經不在了'); return; } hidePanel(); goTable(); state.selectedId = id; state.viewAt = -1; state.follow = { id, t0: performance.now(), from: { cx: camera.cx, cy: camera.cy, z: camera.z } }; updateSelCard(); requestRender(); startLoop();
}
// 每一次重畫前：跟著的那一隻放在畫面中間
function followAnt(now) {
  const F = state.follow; if (!F) return; const a = state.selectedId === F.id && state.view === 'table' && state.save.colony.ants.find((q) => q.id === F.id); if (!a) { state.follow = null; renderer.fast = false; return; }
  const want = { cx: a.x, cy: a.y - liftAt(a.x, a.y), z: Math.max(F.from.z, F.z || (F.z = camera.zoomFor(9))) }; const u = Math.min(1, (now - F.t0) / 900); const e = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
  for (const k of ['cx', 'cy', 'z']) camera[k] = F.from[k] + (want[k] - F.from[k]) * e; camera.clamp(); if (u >= 1 && renderer.fast) { renderer.fast = false; } else if (u < 1) renderer.fast = true;
}

function setToolbar(expanded) {
  $('#toolbar').hidden = !expanded;
  $('#btnExpand').hidden = expanded; $('#btnCollapse').hidden = !expanded;
}

const OFFLINE_TEXT = {
  unsupported: ['此環境無法離線', 'bad'],
  installing: ['準備離線中…', 'warn'],
  ready: ['已可離線遊玩', 'ok'],
  incomplete: ['離線資源不完整', 'bad'],
  mismatch: ['版本不一致，請重新啟動', 'warn'],
  error: ['離線準備失敗', 'bad'],
};
function updateOfflineChip() {
  const st = state.offline.state;
  const [text, kind] = OFFLINE_TEXT[st] || ['—', ''];
  const chip = $('#offlineChip');
  if (st === 'ready' && chip.dataset.state === 'installing' && state.phase === 'play') toast('已可離線遊玩');
  chip.textContent = (st === 'ready' ? '✓ ' : '') + text;
  chip.className = 'glass chip ' + kind;
  chip.dataset.state = st;
  if (state.openPanelName === 'status') showPanel('status');
}

function updateModeChip() {
  const chip = $('#modeChip');
  chip.textContent = state.standalone ? '主畫面 App' : '瀏覽器預覽';
  chip.className = 'glass chip mode' + (state.standalone ? '' : ' preview');
}

// ---------- 內頁 ----------
// 內容在 pages.js；這裡只負責打開、更新與關閉
function showPanel(name, keepScroll = false) {
  if (!state.save) return;
  const body = $('#panelBody'); const same = state.openPanelName === name; const top = keepScroll && same ? body.scrollTop : 0;
  if (!same) state.help = false;
  state.openPanelName = name;
  const page = pages[name]();
  const tab = { log: 'colony', journal: 'colony', prey: 'feed', backup: 'settings', status: 'settings' }[name] || name;
  for (const b of document.querySelectorAll('.tool[data-panel]')) b.classList.toggle('on', b.dataset.panel === tab);
  openPanel(page, { help: state.help, onHelp: () => { state.help = !state.help; showPanel(name, true); }, onBack: page.back ? () => showPanel(page.back) : null });
  if (top) body.scrollTop = top;
}

// ---------- 第 3 天：餵食與覓食區 ----------
function feederDist(f) {
  const need = bodyPlan({ size: 6.8, caste: 'worker' }).pathRadius + 0.15; if (!f.k) return routeLength(state.field, ...state.geom.home, f.x, f.y, need);
  // 大碗和水池：量到靠巢口那一側的岸邊
  const [ax, ay] = state.geom.approach || state.geom.home; const t = Math.atan2(ay - f.y, ax - f.x); const r = dishOf(f).bodyR + 3.4;
  for (const o of [0, 0.7, -0.7, 1.5, -1.5, 2.4, -2.4, 3.1]) { const d = routeLength(state.field, ...state.geom.home, f.x + Math.cos(t + o) * r, f.y + Math.sin(t + o) * r, need); if (d) return d; }
  return null;
}




async function fill(kind) {
  if (!state.save || state.readOnly) return;
  Life.settle(state.save, Date.now());
  const r = Life.fillDish(state.save, kind);
  if (r.add > 0) {
    touch();
    await saveNow('fill');
    updateHud();
    toast(r.aid ? `已領取急難補給：${Life.kindName(state.save, kind)} ${r.add} ${Life.unitOf(state.save, kind)}` : `${r.full ? '已加滿' : '已補充'}${Life.kindName(state.save, kind)}（${Math.round(r.add)} ${Life.unitOf(state.save, kind)}，花費 ${r.cost} 金幣）`);
  }
  if (state.openPanelName === 'feed') showPanel('feed', true);
}

// 用小刷子把垃圾堆清掉
async function cleanWaste() {
  const s = state.save; const gone = cleanPile(s); if (!gone.length) return;
  state.swept = { items: gone, t0: performance.now() }; addEvent(s, 'waste', `清理了垃圾堆，拿走 ${gone.length} 件`); touch();
  goTable(); hidePanel(); updateHud(); requestRender(); startLoop(); toast('垃圾堆清乾淨了'); await saveNow('clean');
}

function startPlacing(kind, which = 'mealworm') {
  goTable(); state.preyKind = which; if (state.follow) { state.follow = null; renderer.fast = false; }
  state.placing = kind; document.body.classList.add('placing');
  hidePanel();
  const prey = kind === 'prey';
  banner('placing', {
    kind: 'info',
    text: `點一下${state.save.yard ? '平地' : '沙地'}，把${prey ? preyOf(which).name : Life.dishName(state.save, kind)}放過去`,
    actions: [{ label: '取消', onClick: stopPlacing }],
  });
  requestRender();
}

function stopPlacing() {
  state.placing = null; document.body.classList.remove('placing');
  banner('placing', {});
  requestRender();
}

async function placePreyAt(wx, wy) {
  const s = state.save;
  if (zoneAt(state.geom, wx, wy) !== 'outworld') { toast('只能放在覓食區（透明盒）裡'); return; }
  [wx, wy] = groundAt(wx, wy);
  const kind = state.preyKind || 'mealworm'; const P = preyOf(kind); const any = () => true;
  if (!layPrey(s.feeders, wx, wy, any, kind)) { toast(flatAt(wx, wy, 2) ? '這裡放不下，離盒壁和盤子遠一點' : '這裡不平，換到平地上'); return; }
  // 點的地方剛好有螞蟻：換個方向，或往旁邊挪一點
  const near = s.colony.ants.filter((a) => Math.hypot(a.x - wx, a.y - wy) < 40); const clear = (seg) => near.every((a) => seg.every((p) => Math.hypot(a.x - p[0], a.y - p[1]) >= 2.4 + P.r)); let body = null;
  for (let k = 0; k < 33 && !body; k++) { const r = Math.ceil(k / 8) * 3; const t = k * 0.785; body = layPrey(s.feeders, wx + Math.cos(t) * r, wy + Math.sin(t) * r, clear, kind); }
  if (!body) { toast('那裡有螞蟻，換個位置或等牠走開'); return; }
  Life.settle(s, Date.now());
  const why = Life.preyBlock(s, kind);
  if (why || !Life.placePrey(s, body, Date.now(), kind)) { stopPlacing(); toast(why || '沒有放入'); return; }
  stopPlacing();
  state.hunter = new HuntDirector(s, state.sim, state.geom);
  state.huntPaused = false; state.huntSpeed = 0;
  touch(); updateHud(); showHuntBar(true); startLoop();
  await saveNow('prey');
  toast(`已放入${P.name}，等工蟻發現`);
}

async function placeAt(wx, wy) {
  const kind = state.placing;
  if (kind === 'prey') { await placePreyAt(wx, wy); return; }
  [wx, wy] = groundAt(wx, wy); const mine = state.save.feeders[kind]; const { r } = dishOf(mine);
  if (!feederAllowed(wx, wy, r)) { toast(zoneAt(state.geom, wx, wy) === 'outworld' && !flatAt(wx, wy, r) ? '這裡不平，換到平地上' : '只能放在覓食區（透明盒）裡，離盒壁遠一點'); return; }
  const other = state.save.feeders[kind === 'sugar' ? 'water' : 'sugar'];
  if (Math.hypot(other.x - wx, other.y - wy) < r + dishOf(other).r + 1.8) { toast('離另一個盤子太近了'); return; }
  if (blocksGate(wx, wy, state.scene, r)) { toast('會擋住工蟻的出入口，請放遠一點'); return; }
  const R = state.save.refuse; const n = wasteCount(state.save).all; if (n && Math.hypot(R.at[0] - wx, R.at[1] - wy) < r + pileRadius(n)) { toast('那裡是垃圾堆，換個位置或先清理'); return; }
  const under = state.save.colony.ants.some((a) => bodyCircles(a, a.a, state.sim.backFn(state.sim.agents.get(a.id)))
    .some((c) => Math.hypot(c.x - wx, c.y - wy) < r + c.r + 0.3));
  if (under) { toast('那裡有螞蟻，等牠走開再放'); return; }
  // 先用新位置試算，兩個盤子都走得到才真的移動
  const moved = { ...state.save.feeders, [kind]: { ...mine, x: wx, y: wy } };
  state.field.setObstacles(dishObstacles(moved));
  const dist = feederDist({ ...mine, x: wx, y: wy });
  if (!dist || !feederDist(other)) {
    state.field.setObstacles(dishObstacles(state.save.feeders));
    toast('放在那裡工蟻會走不到'); return;
  }
  Life.settle(state.save, Date.now());
  Life.moveFeeder(state.save, kind, wx, wy, dist);
  state.field.setObstacles(dishObstacles(state.save.feeders));
  addEvent(state.save, 'feeder', `把${Life.dishName(state.save, kind)}移到新位置`);
  touch();
  stopPlacing();
  syncTasks();
  await saveNow('move-feeder');
  toast(`${Life.dishName(state.save, kind)}已移動，工蟻會改走新路線`);
}

function updateNeedsChip() {
  const chip = $('#needsChip');
  const list = state.save ? Life.needs(state.save) : [];
  if (state.save && state.save.move) {
    const c = Life.moveCensus(state.save); const all = state.save.colony.ants.length;
    const early = state.save.move.scouts && !state.save.move.started;
    list.unshift({ level: 'good', text: early ? '搬家中：工蟻正在探路' : `搬家中：${c.nest.queens + c.nest.workers} / ${all} 隻已進新巢`, where: 'shop' });
  }
  if (!list.length || state.phase !== 'play') { chip.hidden = true; return; }
  const top = list.find((n) => n.level === 'bad') || list.find((n) => n.level === 'good') || list[0];
  const text = top.text + (list.length > 1 ? ` 等 ${list.length} 項` : '');
  if (chip.dataset.text !== text) { chip.dataset.text = text; chip.textContent = ''; if (top.level !== 'good') chip.append(icon('warn', 17)); chip.append(text); }
  chip.className = 'glass chip ' + (top.level === 'bad' ? 'bad' : top.level === 'good' ? 'ok' : 'warn');
  chip.dataset.where = top.where;
  chip.hidden = false;
}


async function toggleVacation() {
  const s = state.save;
  if (!s || state.readOnly) return;
  if (!s.life.vacation) {
    const ok = await modal({ title: '開始休假？', body: '<p>螞蟻會完全暫停，不吃、不長、不會死。回來後到「設定」結束休假。</p>', buttons: [{ label: '取消', value: false }, { label: '開始休假', kind: 'primary', value: true }], dismissValue: false });
    if (!ok) return;
    Life.startVacation(s, Date.now());
    toast('已開始休假');
  } else {
    Life.settle(s, Date.now());
    Life.endVacation(s, Date.now());
    toast('休假結束，族群繼續成長');
  }
  touch();
  syncTasks();
  await saveNow('vacation');
  updateHud();
  showPanel('settings', true);
}





let leafPending = false;
// 選要接在餵食區的哪一側。free：可以選的；why：不能選的原因
function sidePicker(free, why, first, first0 = false, tip = {}) {
  let side = first; const box = h('div', { class: 'side-pick' });
  const wide = why.E !== undefined && !!state.save.leaf && !first0; const keys = wide ? ['n', 'W', 'w', 'e', 'E', 's'] : ['n', 'w', 'e', 's']; if (wide) box.classList.add('wide');
  const draw = () => { box.innerHTML = ''; for (const k of keys) { const ok = free.includes(k); box.append(h('button', { type: 'button', class: `side ${k}${side === k ? ' on' : ''}`, 'data-side': k, disabled: !ok, onclick: () => { side = k; draw(); } }, h('b', {}, SIDE_NAME[k]), ok ? (tip[k] ? h('small', {}, tip[k]) : null) : h('small', {}, why[k] || '擺不下'))); } box.append(h('div', { class: 'side mid' }, '餵食區')); };
  draw(); return { box, get: () => side };
}
function clearDishes(save, text) {
  const next = freeFeeders(save.feeders, state.scene, save.colony.ants); if (next) { save.feeders = next; addEvent(save, 'feeder', text); }
  state.field.setObstacles(dishObstacles(save.feeders)); return !!next;
}
// 擺法改變之後（買了新的、從倉庫拿出來）：重算可走範圍，盤子擋到出入口就移開
function nestsChanged() {
  const s = state.save; setScene(s);
  state.field.setObstacles(dishObstacles(s.feeders));
  clearDishes(s, '食物盤擋住了新巢的通道，已往旁邊移開');
  for (const k of ['sugar', 'water']) s.feeders[k].dist = feederDist(s.feeders[k]);
  state.sim.setScene(state.geom, state.field); state.sim.setAnts(s.colony.ants);
  if (state.weaver) state.weaver.leaves.reset(); state.keeper = null; state.weaver = directorFor(s, state.sim);
  setLeafFit(false); camera.reset(); state.viewAt = 0; syncView(); goTable();
  touch(); syncTasks(); updateHud(); hidePanel(); requestRender(); startLoop();
}
async function beginLeaf(kind = 'open') {
  const s = state.save;
  if (!s || state.readOnly || leafPending || Life.leafBlocks(s, kind).length) return;
  leafPending = true;
  try {
    const dark = kind === 'dark'; const nest = NESTS[Life.NEST_TYPE[kind]]; const first = !s.leaf; const free = Life.freeSides(s); const why = Life.sideBlocks(s);
    // 先建議和現在的巢相鄰的位置，之後可以打通
    const on = s.leaf ? placed(s.leaf).map((q) => q.nest.side) : []; const near = free.find((k) => on.some((q) => touching(q, k))); const pick = sidePicker(free, why, first ? (s.colony.nest.type === 'test-tube' ? 'e' : 's') : near || free[0], first);
    const soil = isAtta(s); const text = soil ? '一整盒土，工蟻自己挖。挖出來的土會搬到餵食區。' : first ? `裡面只有枝條和葉子，工蟻會自己把葉子縫成房間。縫好第一間，蟻后就搬過去；${s.colony.nest.type === 'test-tube' ? '試管' : '現在的巢'}等全部搬完才收走。`
      : dark ? '給蟻后、卵、幼蟲和蛹住，蓋著蓋子比較暗。縫好第一間，蟻后就會搬過去。' : '裡面是空的，工蟻會自己縫。相鄰的兩座縫好後會打通。';
    const ok = await modal({
      title: `購買一座${nest.name}？`, id: 'leafConfirm',
      body: h('div', {}, h('p', {}, `花費 ${nest.price} 金幣，剩 ${s.economy.coins - nest.price} 金幣。${s.leaf ? '接在哪裡？' : '接在餵食區的哪一邊？'}`), pick.box, h('p', { class: 'small muted' }, text)),
      buttons: [{ label: '取消', value: false }, { label: '購買', kind: 'primary', value: true }], dismissValue: false,
    });
    if (!ok || state.save !== s) return;
    try { await backupCurrent('before-leaf'); await refreshBackups(); } catch (err) { toast('備份失敗，先不購買：' + err.message); return; }
    Life.settle(s, Date.now());
    if (state.save !== s || !Life.buyLeaf(s, Date.now(), { kind, side: pick.get() })) { toast('條件已改變，沒有購買也沒有扣款'); return; }
    nestsChanged();
    await saveNow('leaf');
    toast(`${nest.name}接好了，工蟻出發去${speciesOf(s).make}第一間`, 4000);
  } finally { leafPending = false; }
}
// 收進倉庫：裡面的螞蟻先搬到別座
async function beginStore(n) {
  const s = state.save; if (!s || state.readOnly || leafPending || Life.storeBlocks(s, n).length) return; leafPending = true;
  try {
    const nest = s.leaf.nests[n];
    const ok = await modal({ title: `把${PLACE_NAME[nest.side]}的${Life.nestTitle(nest)}收進倉庫？`, id: 'storeConfirm', body: h('p', {}, '裡面的螞蟻、卵、幼蟲和蛹會先搬到別座，都搬走後才收起來。縫好的房間會留著，之後擺出來不用重買。'), buttons: [{ label: '取消', value: false }, { label: '收起來', kind: 'primary', value: true }], dismissValue: false });
    if (!ok || state.save !== s || !Life.storeNest(s, n, Date.now())) return;
    state.weaver.refresh(true); touch(); hidePanel(); updateHud(); requestRender(); await saveNow('leaf-store'); toast('開始搬了，都走空後就收起來', 3500);
  } finally { leafPending = false; }
}
// 從倉庫拿出來
async function beginPlace(n) {
  const s = state.save; if (!s || state.readOnly || leafPending || Life.placeBlocks(s, n).length) return; leafPending = true;
  try {
    const nest = s.leaf.nests[n]; const free = Life.placeSides(s, n); const why = Life.sideBlocks(s); for (const k of Object.keys(why)) if (!why[k] && !free.includes(k)) why[k] = '形狀接不上'; const pick = sidePicker(free, why, free[0]);
    const ok = await modal({ title: `擺出${Life.nestTitle(nest)}`, id: 'placeConfirm', body: h('div', {}, h('p', {}, '接在哪裡？'), pick.box), buttons: [{ label: '取消', value: false }, { label: '擺出來', kind: 'primary', value: true }], dismissValue: false });
    if (!ok || state.save !== s || !Life.placeNest(s, n, pick.get(), Date.now())) return;
    nestsChanged(); await saveNow('leaf-place'); toast(`${Life.nestTitle(nest)}擺好了`, 3000);
  } finally { leafPending = false; }
}

// 換位置：進擺放模式，用手指把巢或餵食區拖到喜歡的地方
function beginArrange(n = null) {
  const s = state.save; if (!s || state.readOnly || leafPending || state.arrange || moveBlocks(s).length) return; Life.settle(s, Date.now()); syncTasks(); if (moveBlocks(s).length) return;
  goTable(); hidePanel(); if (state.follow) { state.follow = null; renderer.fast = false; } state.selectedId = null; updateSelCard(); cancelAnimationFrame(glideId);
  state.arrange = new Arrange(s, n); document.body.classList.add('arranging'); layout(); const b = arrangeSpan(state.arrange.save); camera.setReach([DESK.x0 - 700, DESK.y0 - 600, DESK.x1 + 700, DESK.y1 + 600]); camera.show(fitBox(...b, 70)); arrangeBar(); requestRender(); startLoop();
}
const arrangeSpan = (save) => { useYard(save); const O = WORLD.outworld; const q = [[O.x0, O.y0, O.x1, O.y1], ...placed(save.leaf).map(({ nest }) => { const B = LEAF_BOX[nest.side]; return [B.x0, B.y0, B.x1, B.y1]; })]; return [Math.min(...q.map((b) => b[0])), Math.min(...q.map((b) => b[1])), Math.max(...q.map((b) => b[2])), Math.max(...q.map((b) => b[3]))]; };
function arrangeBar() { banner('arrange', { kind: 'info', text: '用手指拖巢或餵食區，管子會自己接', actions: [{ label: '取消', onClick: () => endArrange(false) }, { label: '放好了', kind: 'primary', onClick: () => endArrange(true) }] }); }
async function endArrange(keep) {
  const A = state.arrange; if (!A) return; const s = state.save; state.arrange = null; document.body.classList.remove('arranging'); banner('arrange', {}); layout(); useYard(s); const plan = keep && A.real === s ? A.result() : null;
  const back = () => { useYard(s); setLeafFit(false); camera.reset(); state.viewAt = 0; syncView(); touch(); requestRender(); startLoop(); }; if (!plan) { back(); return; }
  leafPending = true;
  try {
    try { await backupCurrent('before-swap'); await refreshBackups(); } catch (err) { toast('備份失敗，先不搬：' + err.message); back(); return; }
    Life.settle(s, Date.now()); syncTasks(); if (state.save !== s || moveBlocks(s).length || !applyPlaces(s, plan, Date.now(), '重新擺了巢和餵食區的位置')) { toast('沒有搬成，再試一次'); back(); return; }
    if (canvas.animate) canvas.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 350, easing: 'ease-out' });
    state.sim.agents.clear();      // 整隻一起移到新的地方：重新依存檔建立
    nestsChanged(); await saveNow('leaf-swap'); toast('擺好了', 2500);
  } finally { leafPending = false; }
}

// 購買大餵食區：選地面、勾造景，下面的圖馬上跟著變。確認後送來的就是圖上的樣子
async function beginYard() {
  const s = state.save; if (!s || state.readOnly || leafPending) return; if (Life.yardBlocks(s, s.yard ? s.yard.props : []).filter((t) => !t.startsWith('金幣')).length) return; leafPending = true;
  try {
    const old = s.yard; const home = YARD.home[s.colony.species] || YARD.home.dives; let floor = old ? old.floor : home.floor; const on = new Set(old ? old.props : ['hill', 'pond']); let seed = old ? old.seed : Life.yardSeed(); const pic = h('div', { class: 'yard-pic' }); const dice = h('button', { type: 'button', class: 'btn ghost', id: 'yardDice', onclick: () => { seed = Life.yardSeed(); draw(); } }, '換個擺法'); const sum = h('p', { class: 'yard-sum', id: 'yardSum' }); const floors = h('div', { class: 'yard-floors' }); const props = h('div', { class: 'yard-props' }); let timer = 0; let keep = null;
    const list = () => PROPS.filter((k) => on.has(k)); const changed = () => !old || old.seed !== seed || old.floor !== floor || old.props.join() !== list().join();
    // 原本的留在原位，只加新勾選的；放不下就整個重新排
    const plan = () => { keep = old && old.seed === seed ? addToPlan(old, list()) : null; if (old && old.seed === seed && !keep) seed = Life.yardSeed(); };
    const paint = () => { clearTimeout(timer); timer = setTimeout(() => { if (!pic.isConnected) return; const c = yardPreview(newYard(floor, list(), seed, 0, 0, keep), 2.6); c.id = 'yardPreview'; c.dataset.seed = seed; pic.replaceChildren(c); }, 30); };
    const best = () => floor === home.floor && list().join() === PROPS.filter((k) => home.props.includes(k)).join();
    const hint = h('button', { type: 'button', class: 'yard-home', id: 'yardHome', onclick: () => { floor = home.floor; on.clear(); for (const k of home.props) on.add(k); draw(); } }, icon('leaf', 26), h('span', {}, h('b', {}, '依牠的老家推薦'), h('small', {}, `${home.name}：${home.place}`)));
    const draw = () => {
      plan(); hint.classList.toggle('on', best());
      floors.replaceChildren(...FLOORS.map((k) => h('button', { type: 'button', class: 'pick' + (k === floor ? ' on' : ''), 'data-floor': k, role: 'radio', 'aria-checked': String(k === floor), onclick: () => { floor = k; draw(); } }, YARD.floorTag[k])));
      props.replaceChildren(...PROPS.map((k) => { const P = YARD.props[k]; const paid = has(old, k); return h('button', { type: 'button', class: 'pick prop-tile' + (on.has(k) ? ' on' : ''), 'data-prop': k, role: 'checkbox', 'aria-checked': String(on.has(k)), 'aria-label': `${P.name}，${P.note}`, onclick: () => { if (on.has(k)) on.delete(k); else on.add(k); draw(); } }, iconOf(k), h('span', {}, h('b', {}, P.name), h('small', {}, paid ? '已有' : `+${P.price}`))); }));
      const cost = yardPrice(old, list()); const left = s.economy.coins - cost; const ok = document.querySelector('#yardConfirm .btn.primary');
      sum.textContent = !changed() ? '和現在的一樣' : left < 0 ? `共 ${cost} 金幣，還差 ${-left}` : `共 ${cost} 金幣，買完剩 ${left}`; sum.classList.toggle('warn-text', left < 0); if (ok) ok.disabled = left < 0 || !changed(); paint();
    };
    const wait = modal({
      title: old ? '重新佈置餵食區' : '購買大餵食區', id: 'yardConfirm',
      body: h('div', { class: 'yard-form' }, h('div', { class: 'yard-left' }, pic, sum), h('div', { class: 'yard-right' }, hint, h('h4', {}, '地面'), floors, h('h4', {}, '造景（可以複選）'), props)),
      buttons: [{ label: '取消', value: false }, { label: old ? '確認更換' : '確認購買', kind: 'primary', value: true }], dismissValue: false,
    });
    document.querySelector('#yardConfirm .acts').firstChild.after(dice);
    draw(); const ok = await wait; clearTimeout(timer);
    if (!ok || state.save !== s) return;
    try { await backupCurrent('before-yard'); await refreshBackups(); } catch (err) { toast('備份失敗，先不購買：' + err.message); return; }
    Life.settle(s, Date.now());
    if (state.save !== s || !Life.buyYard(s, Date.now(), { floor, props: list(), seed, at: keep })) { toast('條件已改變，沒有購買也沒有扣款'); return; }
    renderer.broodPos.clear(); nestsChanged(); state.chores = new ChoreDirector(s, state.sim); state.refuse = new RefuseDirector(s, state.sim); state.swept = null;
    const v = views(); const at = v.findIndex(([name]) => name === '餵食區'); if (at >= 0) { camera.show(v[at][1]); state.viewAt = at; syncView(); }
    await saveNow('yard'); toast(old ? '餵食區換好了' : '大餵食區送來了，螞蟻正在熟悉新環境', 4000);
  } finally { leafPending = false; }
}

let annexPending = false;
async function beginAnnex() {
  const s = state.save;
  if (!s || state.readOnly || annexPending || Life.annexBlocks(s).length) return;
  annexPending = true;
  try {
    const nest = NESTS.plaster;
    const ok = await modal({
      title: '購買石膏巢並接上？', id: 'annexConfirm',
      body: h('div', {}, h('p', {}, `花費 ${nest.price} 金幣，剩 ${s.economy.coins - nest.price} 金幣。`),
        h('p', { class: 'small muted' }, '先由 3 隻工蟻去探路，回來後才會慢慢搬過去。蟻后留在壓克力巢。')),
      buttons: [{ label: '取消', value: false }, { label: '購買並接上', kind: 'primary', value: true }], dismissValue: false,
    });
    if (!ok || state.save !== s) return;
    try { await backupCurrent('before-annex'); await refreshBackups(); } catch (err) { toast('備份失敗，先不擴建：' + err.message); return; }
    Life.settle(s, Date.now());
    if (state.save !== s || !Life.buyAnnex(s, Date.now())) { toast('條件已改變，沒有擴建也沒有扣款'); return; }
    // 換成接上石膏巢的場景；螞蟻留在原地
    setScene(s);
    state.field.setObstacles(dishObstacles(s.feeders));
    state.sim.setScene(state.geom, state.field);
    state.sim.setAnts(s.colony.ants);
    state.keeper = new NestDirector(s, state.sim);
    camera.show('all'); state.viewAt = 2; syncView(); goTable();
    touch(); syncTasks(); updateHud(); hidePanel(); requestRender(); startLoop();
    await saveNow('annex');
    toast('已接上石膏巢。按「視角」可以輪流看兩座巢', 4500);
  } finally { annexPending = false; }
}

async function toggleLabels() {
  const s = state.save;
  s.settings = s.settings || {};
  s.settings.nestLabels = s.settings.nestLabels === false;
  touch(); requestRender();
  showPanel('settings', true);
  await saveNow('labels');
}

// 覓食區內的空位：避開食物盤、牆邊與其他螞蟻
function deliverySpots(n) {
  const O = WORLD.outworld; const spots = [];
  const ants = state.save.colony.ants;
  for (let pass = 0; pass < 2 && spots.length < n; pass++) {
    for (let x = O.x1 - 9; x > O.x0 + 20 && spots.length < n; x -= 9) for (let y = O.y0 + 7; y < O.y1 - 6 && spots.length < n; y += 6) {
      if (state.field.clearance(x, y) < 5 || spots.some((q) => q[0] === x && q[1] === y)) continue;
      if (pass === 0 && ants.some((a) => Math.hypot(a.x - x, a.y - y) < 7)) continue;
      spots.push([x, y]);
    }
  }
  return spots;
}

// fillGap：補足差額。確認後再算一次，避免等待時差額已經改變而多買
async function buyAnts(n, fillGap = false) {
  if (!state.save || state.readOnly) return;
  const cost = n * ECON.price.worker;
  const ok = await modal({
    title: `補購 ${n} 隻工蟻？`,
    body: h('div', {}, h('p', {}, `花費 ${cost} 金幣，買完剩 ${state.save.economy.coins - cost} 金幣。`), h('p', { class: 'small muted' }, `${Life.fmtDur(ECON.adaptSeconds)}後開始工作。`)),
    buttons: [{ label: '取消', value: false }, { label: `購買 ${n} 隻`, kind: 'primary', value: true }], dismissValue: false,
  });
  if (!ok || !state.save) return;
  const s = state.save;
  Life.settle(s, Date.now());
  const count = fillGap ? Math.min(n, Life.workforce(s).lack) : n;
  if (count < 1) { toast('工蟻已經夠了，沒有購買'); showPanel('shop', true); return; }
  const why = Life.buyBlock(s, count);
  if (why) { toast(why); showPanel('shop', true); return; }
  Life.buyWorkers(s, count, Date.now(), deliverySpots(count));
  state.sim.setAnts(s.colony.ants);
  touch(); updateHud(); requestRender();
  await saveNow('buy-workers');
  toast(`買了 ${count} 隻工蟻，正從餵食區走回巢`);
  showPanel('shop', true);
}

let movePending = false;
async function beginMove() {
  const s = state.save;
  if (!s || state.readOnly || movePending || Life.moveBlocks(s).length) return;
  movePending = true;
  try {
    const nest = NESTS.acrylic;
    const ok = await modal({
      title: '購買壓克力巢並搬家？', id: 'moveConfirm',
      body: h('div', {}, h('p', {}, `花費 ${nest.price} 金幣，剩 ${s.economy.coins - nest.price} 金幣。`),
        h('p', { class: 'small muted' }, '3 隻工蟻先去探路，再把卵和幼蟲一顆一顆搬過去，最後蟻后才走。大約 3～5 分鐘，中途可以關掉。')),
      buttons: [{ label: '取消', value: false }, { label: '購買並搬家', kind: 'primary', value: true }], dismissValue: false,
    });
    if (!ok || state.save !== s) return;
    try { await backupCurrent('before-move'); await refreshBackups(); } catch (err) { toast('備份失敗，先不搬家：' + err.message); return; }
    Life.settle(s, Date.now());
    if (state.save !== s || !Life.startMove(s, Date.now())) { toast('條件已改變，沒有搬家也沒有扣款'); return; }
    // 換成拔掉棉塞、接上新巢的場景；螞蟻留在原地
    setScene(s);
    state.field.setObstacles(dishObstacles(s.feeders));
    clearDishes(s, '食物盤擋住了新巢的通道，已往旁邊移開');
    for (const k of ['sugar', 'water']) s.feeders[k].dist = feederDist(s.feeders[k]);
    state.sim.setScene(state.geom, state.field);
    state.sim.setAnts(s.colony.ants);
    state.mover = new MoveDirector(s, state.sim);
    camera.setFit('move'); camera.reset(); syncView(); goTable();
    touch(); syncTasks(); updateHud(); hidePanel(); requestRender(); startLoop();
    await saveNow('move-start');
    toast('開始搬家：工蟻先出發探路', 3000);
  } finally { movePending = false; }
}

function hidePanel() {
  state.openPanelName = null; state.help = false;
  for (const b of document.querySelectorAll('.tool[data-panel]')) b.classList.remove('on');
  closePanel();
}




async function manualBackup() {
  try { await backupCurrent('manual'); await refreshBackups(); toast('已備份一份在手機裡'); } catch (err) { toast('備份失敗：' + err.message); }
  showPanel('backup');
}
const pages = makePages(state, {
  showPanel, startPlacing, fill, renameColony, beginMove, beginAnnex, beginLeaf, beginStore, beginPlace, beginArrange, beginSecond, switchTable, beginYard, findAnt, buyAnts, cleanWaste, toggleLabels, toggleVacation, exportViaShare, exportViaDownload, exportAsText, pickImportFile, checkUpdateNow, manualBackup,
  backupButtons: (list) => backupButtons(list, confirmLocalRestore), offlineText: () => (OFFLINE_TEXT[state.offline.state] || ['—'])[0], recache: () => pwa.recache(),
  toggleDebug: () => { state.debugNav = !state.debugNav; requestRender(); showPanel('status', true); },
});

async function refreshStorageInfo() {
  try {
    if (navigator.storage && navigator.storage.persisted) state.storage.persisted = await navigator.storage.persisted();
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      state.storage.usage = e.usage; state.storage.quota = e.quota;
    }
  } catch (e) { /* 忽略 */ }
}

async function requestPersist() {
  try { if (navigator.storage && navigator.storage.persist) state.storage.persisted = await navigator.storage.persist(); } catch (e) { /* 忽略 */ }
}

// ---------- 更新 ----------
const pwa = new PWA({
  onStatus: (st) => { state.offline = st; updateOfflineChip(); },
  onUpdateReady: () => {
    if (state.openPanelName === 'settings' && performance.now() - state.askedUpdate < 60e3) hidePanel();   // 剛按了「檢查更新」：關掉內頁才看得到提示；自己在背景檢查時不打斷
    banner('update', {
      kind: 'info',
      text: '新版本已完整下載。先存檔再重新啟動即可套用；族群資料不會被清除。',
      actions: [
        { label: '存檔並重新啟動', kind: 'primary', onClick: applyUpdate },
        { label: '稍後', onClick: () => banner('update', {}) },
      ],
    });
  },
  onUpdateFailed: () => {
    if (state.openPanelName === 'settings' && performance.now() - state.askedUpdate < 60e3) hidePanel();
    banner('update', { kind: 'warn', text: '新版本下載失敗，已保留目前版本，可以照常遊玩。', actions: [{ label: '知道了', onClick: () => banner('update', {}) }] });
  },
});

async function applyUpdate() {
  if (state.phase === 'play' && state.save && !state.readOnly) {
    syncView(); touch();
    const ok = await saveNow('before-update');
    if (!ok) { toast('存檔失敗，暫不更新'); return; }
    try { await backupCurrent('before-update'); } catch (err) { toast('備份失敗，暫不更新'); return; }
  }
  banner('update', { kind: 'info', text: '正在重新啟動…' });
  if (!pwa.applyUpdate()) location.reload();
}

async function checkUpdateNow() {
  state.askedUpdate = performance.now();
  const r = await pwa.checkForUpdate();
  const msg = { offline: '目前離線，無法檢查更新', 'no-sw': '這個環境沒有離線功能', error: '檢查更新失敗', downloading: '發現新版本，正在下載…', ready: '新版本已下載完成', latest: '已經是最新版本' }[r];
  toast(msg || r);
}

// ---------- 背景、定期存檔 ----------
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    gestures.cancel(false);
    if (state.phase === 'play') { syncView(); if (isDirty() || state.save.view) { touch(); saveNow('background'); } }
  } else {
    layoutSoon();
    requestRender();
    startLoop();
    if (state.phase === 'play') runLife();
    if (pwa.reg && Date.now() - pwa.lastCheck > 30 * 60 * 1000) pwa.checkForUpdate();
  }
});
window.addEventListener('pagehide', () => {
  if (state.phase === 'play') { syncView(); touch(); saveNow('pagehide'); }
});
setInterval(() => {
  if (state.phase === 'play' && !document.hidden && isDirty()) saveNow('periodic');
}, PERIODIC_SAVE_MS);
window.addEventListener('online', () => { if (state.openPanelName === 'status') showPanel('status'); });
window.addEventListener('offline', () => { if (state.openPanelName === 'status') showPanel('status'); });

// ---------- 按鈕 ----------
$('#colonyChip').addEventListener('click', () => (state.openPanelName === 'colony' ? hidePanel() : showPanel('colony')));
$('#offlineChip').addEventListener('click', () => { if (state.phase === 'play') showPanel('status'); else pwa.refresh(); });
$('#dim').addEventListener('click', hidePanel);
$('#panelClose').addEventListener('click', hidePanel);
for (const b of document.querySelectorAll('.tool[data-panel]')) {
  b.addEventListener('click', () => (state.openPanelName === b.dataset.panel ? hidePanel() : showPanel(b.dataset.panel)));
}
room.onTable = () => goTable();
room.onTurned = () => { $('#roomHint').textContent = '點一下桌子，進去看螞蟻'; };
$('#btnRoomView').addEventListener('click', () => room.reset()); $('#btnTable').addEventListener('click', () => switchTable());
$('#tableCard').addEventListener('click', () => goTable());
$('#btnRoom').addEventListener('click', () => goRoom());
$('#btnFit').addEventListener('click', () => {
  const list = state.save ? views() : [];
  if (list.length) {
    // 有兩座巢或葉巢時，每按一次換一個地方看
    state.follow = null; state.viewAt = (state.viewAt + 1) % list.length;
    camera.show(list[state.viewAt][1]); toast('視角：' + list[state.viewAt][0], 1200);
  } else camera.reset();
  markViewChanged(); requestRender();
});
function rememberToolbar(collapsed) {
  if (!state.save || state.readOnly) return;
  state.save.settings = state.save.settings || {};
  state.save.settings.toolbarCollapsed = collapsed;
  touch();
}
$('#huntPause').addEventListener('click', () => {
  state.huntPaused = !state.huntPaused;
  if (state.huntPaused) saveNow('hunt-pause');
  updateHuntBar();
});
$('#huntSpeed').addEventListener('click', () => { state.huntSpeed = (state.huntSpeed + 1) % HUNT.speeds.length; updateHuntBar(); });
$('#huntClamp').addEventListener('click', () => { if (state.hunter && state.hunter.clampPrey()) { touch(); updateHuntBar(); } });
$('#huntRemove').addEventListener('click', onHuntRemove);
$('#huntMenu').addEventListener('click', () => showHuntBar(false));
$('#btnHunt').addEventListener('click', () => { hidePanel(); showHuntBar(true); });
$('#btnCollapse').addEventListener('click', () => { setToolbar(false); rememberToolbar(true); });
$('#btnExpand').addEventListener('click', () => { setToolbar(true); rememberToolbar(false); });

$('#sandboxChip').hidden = !SANDBOX; document.body.classList.toggle('sandbox', !!SANDBOX);
$('#sandboxChip').addEventListener('click', sandboxMenu);
window.__antarium.pwa = pwa;
window.__antarium.saveNow = saveNow;
window.__antarium.Life = Life;
// 只給自動測試使用：暫停／恢復結算與移動（不影響正式遊玩）
window.__antarium.freeze = (v) => { state.frozen = !!v; };
$('#needsChip').addEventListener('click', (e) => showPanel(e.currentTarget.dataset.where || 'feed'));
boot().catch((err) => {
  console.error(err);
  state.phase = 'fatal';
  showScreen(fatalCard(err));
});
