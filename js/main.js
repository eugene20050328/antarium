// 蟻境 Antarium — 遊戲主程式：畫面、存檔、面板與流程
import {
  APP_VERSION, FORMAT_VERSION, DB_NAME, BASE_PATH, NAME_MAX_LEN, PERIODIC_SAVE_MS, LIFE, DISH, NESTS, ECON, HUNT, WORLD,
  MAX_IMPORT_BYTES, SPECIES, MAX_LOCAL_BACKUPS, SANDBOX,
} from './config.js';
import { shortId, fmtTime, fmtDateTime, cleanName, deepClone } from './util.js';
import { createNewSave, countAnts, addEvent, checkFormat, prepareSave } from './schema.js';
import * as Life from './life.js';
import { SaveStore, ConflictError } from './storage.js';
import { buildExport, parseImport } from './backup.js';
import { Camera, Gestures } from './camera.js';
import { Renderer, drawNestPreview } from './render.js';
import { sceneOf, sceneGeometry, bodyPlan, feederAllowed, zoneAt, dishObstacles, blocksGate, bodyCircles, nestAt, larderSlot, tubeOut, SITES } from './geometry.js';
import { NavField, routeLength } from './nav.js';
import { AntSim } from './sim.js';
import { MoveDirector, tripHome } from './move.js';
import { NestDirector } from './annex.js';
import { makeSandboxSave } from './sandbox.js';
import { HuntDirector, huntStatus, layPrey } from './hunt.js';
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
  storage: { persisted: null, usage: null, quota: null },
  scene: null,             // 'tube' 試管、'acrylic' 搬家中、'nest' 壓克力巢（試管已收走）、'duo' 再接上石膏巢（見 geometry.js 的 sceneOf）
  putAway: 0,              // 收走舊試管的短動畫開始時間（只在畫面上）
  enteredAt: 0,            // 進入遊戲畫面的時間
  geom: null,              // 場景幾何
  mover: null,             // 搬家進行中的指揮
  keeper: null,            // 巢內工作的指揮（分房照顧幼蟲與蛹、第二座巢的探路與入住）
  viewAt: -1,              // 「視角」按鈕目前輪到第幾個
  hunter: null,            // 狩獵進行中的指揮
  huntSpeed: 0,            // HUNT.speeds 的第幾個（只影響觀看，不影響成長）
  huntPaused: false,
  lifted: null,            // 鑷子夾走獵物的短動畫（只在畫面上）
  field: null,             // 導航淨空場
  sim: null,               // 螞蟻移動模擬（不存檔，存檔只記位置與方向）
  debugNav: false,         // 顯示可走範圍與路線（開發驗收用，不存檔）
  placing: null,           // 正在放置的食物盤：'sugar' | 'water'
  carry: new Map(),        // 正在搬運的工蟻 → 'sugar' | 'water'（畫面用）
  frozen: false,           // 只給自動測試使用：暫停結算與移動
  draws: 0,                // 實際重畫的次數（測試用）
  navCheck: { frames: 0, ants: new Set(), since: Date.now() },
};
window.__antarium = { state, store, camera, room, goRoom, goTable, version: APP_VERSION }; // 方便驗收時從主控台檢查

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
    if (fresh.some((e) => e.type === 'protein')) toast('蛋白質吃完了，幼蟲會長得比較慢', 4000);
  }
  syncTasks();
  updateHud();
  if (['feed', 'colony', 'shop'].includes(state.openPanelName)) refreshPanelSoon();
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
      const f = save.feeders[tr.kind];
      if (ph === 'back') { const home = dropSpot(tripHome(save, state.geom), tr.antId); sim.setTask(tr.antId, ...home, `${tr.kind}:back:${home[0]}`); }
      else sim.setDishTask(tr.antId, f, `${tr.kind}:out:${f.x},${f.y}`, state.geom.approach);
      if (ph === 'back' && tr.taken > 0) state.carry.set(tr.antId, tr.kind);
      active.add(tr.antId);
    }
  }
  if (save.move) return;          // 搬家時其他螞蟻由 stepMove 指揮
  const hunting = save.hunt ? save.hunt.roles : {};   // 參與狩獵的由 hunt.js 指揮
  for (const a of save.colony.ants) if (!active.has(a.id) && !hunting[a.id]) { const tk = sim.taskOf(a.id); if (tk && !/^(annex|tend):/.test(tk.key)) sim.clearTask(a.id); }   // annex:、tend: 由 annex.js 指揮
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
  if (has && on) { $('#toolbar').hidden = true; $('#btnExpand').hidden = true; } else setToolbar(!(state.save && state.save.settings && state.save.settings.toolbarCollapsed));
  updateHuntBar();
}

function updateHuntBar() {
  const s = state.save; if (!s || !s.hunt || $('#huntBar').hidden) return;
  const st = huntStatus(s); const H = s.hunt;
  $('#huntText').textContent = (state.huntPaused ? '已暫停・' : '') + st.text;
  $('#huntPause .ic').textContent = state.huntPaused ? '▶' : '⏸';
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
  state.lifted = { seg: s.hunt.seg.map((p) => [...p]), meat: [...s.hunt.meat], dead: s.hunt.state !== 'alive', t0: performance.now() };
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
  const rate = playRate();
  if (!state.frozen && rate > 0 && state.sim.step(dt * rate)) {
    state.mutations++;          // 位置有變，下一次定期存檔會寫入
    checkPenetration();
  }
  if (!state.frozen) stepHunt(dt * rate);
  lifeTick += dt;
  if (lifeTick >= 1) { lifeTick = 0; if (!state.frozen) runLife(); }
  moveTick += dt;
  if (moveTick >= 0.25) { moveTick = 0; if (!state.frozen) { stepMove(); stepNest(); } }
  // 螞蟻每秒移動 30 次，螢幕每秒更新 60 次。畫面沒有變化的那一次不重畫，減少發熱；
  // 拖曳、縮放時 requestRender 會標記需要重畫，仍然每次都畫。
  // 房間裡的巢很小，每秒畫 10 次就夠；近看時一陣子沒有碰螢幕，也改成每秒 20 次。
  const gap = state.view === 'room' ? 95 : t - touchedAt > CALM_AFTER && !state.save.hunt && !state.putAway ? 48 : 0;
  if (viewDirty || (state.sim.stats.ticks !== drawnTick && t - drawnAt >= gap) || t - drawnAt > 1000) {
    viewDirty = false; drawnTick = state.sim.stats.ticks; drawnAt = t;
    drawView();
  }
  selTick += dt;
  if (selTick > 0.5) { selTick = 0; if (state.selectedId) updateSelCard(); updateHuntBar(); }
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
  if (state.phase === 'play' && state.view === 'room') room.draw(state.save, [...renderer.broodSpots(state.save, false), ...renderer.broodSpots(state.save, true)]);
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

function viewportSize() {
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
  camera.setViewport(w, h, shortScreen ? 50 : 60, shortScreen ? 54 : 62);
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
    requestRender();
    state.viewAt = -1;
    if (ended && state.phase === 'play') markViewChanged();
  },
  onTap: (x, y) => {
    if (state.placing) { const [wx, wy] = camera.screenToWorld(x, y); placeAt(wx, wy); return; }
    const dish = renderer.hitDish(x, y, state.save);
    if (dish) { showPanel('feed'); return; }
    const ant = renderer.hitTest(x, y, state.save, state.sim);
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
function syncView() { if (state.save) state.save.view = camera.getState(); }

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
  await enterPlay(deepClone(prep.save), { fromDisk: true });
}

// 場景幾何與導航場各只建立一次，之後重複使用
const scenes = {};
function getScene(name) {
  if (!scenes[name]) { const geom = sceneGeometry(name); scenes[name] = { geom, field: new NavField(geom) }; }
  return scenes[name];
}
function setScene(save) {
  state.scene = sceneOf(save);
  ({ geom: state.geom, field: state.field } = getScene(state.scene));
}

async function enterPlay(save, { fromDisk = false, toastMsg = '' } = {}) {
  state.save = save;
  state.phase = 'play';
  state.recovery = null;
  state.lastSaveOk = save.savedAt;
  state.lastSaveError = null;
  state.mutations = 0; state.savedMutations = 0;
  if (state.selectedId && !save.colony.ants.some((a) => a.id === state.selectedId)) state.selectedId = null;

  setScene(save);
  camera.setFit(save.move ? 'move' : state.scene !== 'tube' ? 'nest' : 'tube'); state.viewAt = -1;
  if (save.view) camera.setState(save.view); else camera.reset();

  // 移動模擬：位置與方向直接寫在存檔的個體上；路線等暫時狀態不存檔
  // 食物盤到巢的路線長度（結算模型用來決定往返時間）
  let distFixed = false;
  state.field.setObstacles(dishObstacles(save.feeders));
  // 舊版可以把盤子放在縫隙出口正前方；現在盤子是障礙物，會擋住工蟻，因此移回預設位置
  const defaults = Life.defaultFeeders();
  if (['sugar', 'water'].some((k) => blocksGate(save.feeders[k].x, save.feeders[k].y, state.scene) || !feederDist(save.feeders[k].x, save.feeders[k].y))) {
    save.feeders = defaults;
    state.field.setObstacles(dishObstacles(save.feeders));
    addEvent(save, 'feeder', '食物盤擋住了出入口，已移回預設位置');
    distFixed = true;
  }
  for (const kind of ['sugar', 'water']) {
    const f = save.feeders[kind];
    if (f.dist === null) { f.dist = feederDist(f.x, f.y); distFixed = true; }
  }
  const t0 = performance.now();
  const clock = Life.settle(save, Date.now());
  Life.markActive(save, Date.now());
  state.lastSettleMs = performance.now() - t0;
  if (clock.clockBack) toast('偵測到裝置時間比上次結算早，成長暫停到時間追上為止');
  if (clock.ticks > 0 || distFixed) touch();
  state.sim = new AntSim(state.geom, save.colony.ants, { seed: save.colonyId + ':' + Date.now(), field: state.field });
  state.mover = save.move ? new MoveDirector(save, state.sim) : null;
  state.keeper = save.colony.nest.type === 'acrylic' && !save.move ? new NestDirector(save, state.sim) : null;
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
  room.zoom(state.view !== 'room');
  $('#hud').hidden = false;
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
function roomReady() {
  const img = $('#roomImg');
  if (img.complete && img.naturalWidth) return Promise.resolve(true);
  if (img.complete) img.src = 'img/room.jpg';            // 上次讀取失敗，再試一次
  return new Promise((done) => {
    const t = setTimeout(() => done(false), 6000);
    img.addEventListener('load', () => { clearTimeout(t); done(true); }, { once: true });
    img.addEventListener('error', () => { clearTimeout(t); done(false); }, { once: true });
  });
}

// 拉近桌子（或退回房間）：房間的圖放大、淡出，底下就是近看的畫面
let roomTimer = 0;
function goTable(instant = false) {
  if (state.phase !== 'play' || state.view === 'table') return;
  const el = $('#room');
  state.view = 'table'; touchedAt = performance.now();
  if (instant) { el.hidden = true; } else { el.classList.add('moving'); room.zoom(true); clearTimeout(roomTimer); requestAnimationFrame(() => el.classList.add('off')); roomTimer = setTimeout(() => { el.hidden = true; el.classList.remove('moving', 'off'); }, 460); }
  if (instant) room.zoom(true);
  document.body.classList.remove('in-room');
  hidePanel(); updateHud(); updateSelCard();
  if (state.save.hunt) showHuntBar(true); else updateHuntBar();   // 回來接著打，直接給狩獵的按鈕
  requestRender(); startLoop();
}

async function goRoom(instant = false) {
  if (state.phase !== 'play' || state.view === 'room') return;
  if (!(await roomReady())) { toast('房間的圖還沒下載好，請連上網路後再試'); return; }
  if (state.phase !== 'play') return;
  if (state.placing) stopPlacing();
  const el = $('#room');
  hidePanel(); state.selectedId = null; state.view = 'room';
  clearTimeout(roomTimer);
  el.classList.remove('moving'); el.classList.toggle('off', !instant); room.zoom(!instant); el.hidden = false;
  room.layout(laidOut.w, laidOut.h);
  updateHud(); drawView();
  if (instant) { document.body.classList.add('in-room'); return; }
  void el.offsetWidth;                                    // 先套用拉近的位置，再開始退遠
  el.classList.add('moving'); el.classList.remove('off'); room.zoom(false);
  roomTimer = setTimeout(() => { el.classList.remove('moving'); document.body.classList.add('in-room'); }, 460);
}

// 桌子上方的名牌：名字、品種、工蟻數量，以及現在缺什麼
function updateRoom() {
  if (!state.save || state.view !== 'room') return;
  const s = state.save; const c = countAnts(s);
  $('#roomCoins').textContent = `金幣 ${s.economy.coins}`;
  const lines = [];
  if (state.readOnly) lines.push(['need', '唯讀：不會存檔']); else if (state.lastSaveError) lines.push(['need', '⚠ 存檔失敗']);
  if (s.life.vacation) lines.push(['', '休假中']);
  if (s.move) lines.push(['good', '搬家中']);
  if (s.hunt) lines.push(['good', '狩獵先暫停，進去就繼續']);
  const rank = { bad: 0, good: 1, warn: 2 };
  for (const n of Life.needs(s).sort((a, b) => rank[a.level] - rank[b.level])) lines.push([n.level === 'good' ? 'good' : 'need', (n.level === 'good' ? '' : '⚠ ') + n.text]);
  const card = $('#tableCard'); const text = JSON.stringify([s.colony.name, c.workers, lines]);
  if (card.dataset.text === text) return;                 // 內容沒變就不動畫面
  card.dataset.text = text; card.textContent = '';
  card.append(h('b', {}, s.colony.name), h('span', {}, `${SPECIES.name}・工蟻 ${c.workers}`), ...lines.slice(0, 3).map(([k, t]) => h('span', { class: k }, t)));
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
  const fresh = deepClone(save);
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
  $('#room').hidden = true; document.body.classList.remove('in-room'); state.view = null;   // 下次進入遊戲再從房間開始
  const sc = $('#screen');
  sc.innerHTML = '';
  sc.append(card);
  sc.hidden = false;
  $('#hud').hidden = true;
  $('#toolbar').hidden = true;
  $('#huntBar').hidden = true;
  $('#btnExpand').hidden = true;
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
function updateHud() {
  if (!state.save) return;
  const c = countAnts(state.save);
  $('#hudName').textContent = state.save.colony.name;
  $('#hudId').textContent = shortId(state.save.colonyId);
  $('#hudCounts').textContent = `蟻后 ${c.queens}｜工蟻 ${c.workers}` + (Life.workforce(state.save).adapting ? `（適應中 ${Life.workforce(state.save).adapting}）` : '');
  $('#hudCoins').textContent = `金幣 ${state.save.economy.coins}`;
  const L = state.save.life;
  const out = L.trips.length;
  $('#hudBrood').textContent = `卵 ${c.eggs}・幼蟲 ${c.larvae}・蛹 ${c.pupae}` + (L.vacation ? '｜休假中' : state.save.move ? '｜搬家中' : state.save.hunt ? '｜狩獵中' : out ? `｜覓食 ${out} 隻` : '');
  // 巢裡的存糧：三種食物放在同一行，用完的會變色
  const P = Life.proteinInfo(state.save); const st = state.save.colony.store;
  const food = $('#hudFood'); food.textContent = '';
  food.append('巢內 ', h('span', { class: L.hunger.sugar > 0 ? 'bad-text' : '' }, `糖 ${Math.floor(st.sugar)}`), '・', h('span', { class: L.hunger.water > 0 ? 'bad-text' : '' }, `水 ${Math.floor(st.water)}`), '・',
    h('span', { class: c.larvae && P.hours < 1 ? 'warn-text' : '' }, `蛋白質 ${Math.ceil(P.left - 1e-6)}`));
  updateNeedsChip();
  updateRoom();
  const el = $('#hudSave');
  el.className = 'colony-save';
  if (state.readOnly) { el.textContent = '唯讀：不會存檔'; el.classList.add('warn'); }
  else if (state.lastSaveError) { el.textContent = '⚠ 存檔失敗，請重試'; el.classList.add('bad'); }
  else el.textContent = '上次儲存 ' + fmtTime(state.lastSaveOk);
}

function updateSelCard() {
  const card = $('#selCard');
  const a = state.save && state.selectedId && state.save.colony.ants.find((x) => x.id === state.selectedId);
  if (!a || state.phase !== 'play') { card.hidden = true; return; }
  let label = '蟻后';
  if (a.caste === 'worker') {
    const idx = state.save.colony.ants.filter((x) => x.caste === 'worker').indexOf(a) + 1;
    label = `工蟻 ${idx} 號`;
  }
  const p = state.sim && state.sim.pose(a.id);
  let doing = !p ? '' : p.reversing && p.moving ? '倒退中' : p.moving ? '行走中' : p.mode === 'walk' ? '調整方向' : '休息中';
  const trip = state.save.life.trips.find((tr) => tr.antId === a.id);
  if (trip && !state.save.life.vacation) {
    const ph = Life.tripPhase(state.save, trip, Date.now());
    const nm = Life.KIND_NAME[trip.kind];
    doing = ph === 'out' ? `前往${nm}` : ph === 'drink' ? `取${nm}中` : trip.taken > 0 ? `把${nm}搬回巢內` : `${nm}盤空了，空手回巢`;
  } else if (a.caste === 'worker' && p && !p.moving && ['nest', 'annex'].includes(zoneAt(state.geom, a.x, a.y)) && nearBrood(a)) doing = `照顧${nearBrood(a)}`;
  const nx = state.save.annex;
  if (state.keeper && !trip) {
    const task = state.sim && state.sim.taskOf(a.id); const key = (task && task.key) || '';
    const load = state.save.tend.carry[a.id]; const b = load && state.save.colony.brood.find((q) => q.id === load.b);
    if (b) doing = `把${b.stage === 'pupa' ? '蛹' : '幼蟲'}搬到${SITES[load.to].name}`;
    else if (key.startsWith('tend:pick')) doing = '去搬幼蟲或蛹';
    else if (key.startsWith('annex:scout')) doing = '探路，查看石膏巢';
    else if (key === 'annex:report') doing = '回去通知同伴';
    else if (p && p.moving && a.base === 'annex' && nestAt(a.x, a.y) !== 'annex') doing = '前往石膏巢';
  }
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
  if (role) doing = { patrol: '外出巡邏', inspect: '靠近查看獵物', recruit: '回巢召集同伴', attack: '趕去圍捕', guard: '圍在旁邊', grip: '咬住麵包蟲', recoil: '被甩開，退後', retreat: '撤回巢內', cut: '分解獵物', carry: '把獵物搬回巢內' }[role.r] || doing;
  if (a.adaptTick) doing = `適應中，還要約 ${Life.fmtDur(Life.adaptLeft(state.save, a))}`;
  const age = a.born ? `羽化 ${Life.fmtDur((Date.now() - a.born) / 1000)}・` : '';
  card.innerHTML = '';
  const lives = nx && nx.open && a.caste === 'worker' ? `・住${a.base === 'annex' ? '石膏巢' : '壓克力巢'}` : '';
  card.append(h('b', {}, label + (doing ? `・${doing}` : '')), h('div', { class: 'muted' }, `${age}體長約 ${a.size} mm${lives}`));
  card.hidden = false;
}

// 停在哪一種旁邊：卵、幼蟲或蛹；不在旁邊時回傳空字串
function nearBrood(a) {
  const save = state.save; const has = {};
  for (const b of save.colony.brood) if (!b.drop) { const k = b.at || (state.scene === 'tube' || save.move ? 'old' : 'nest'); (has[k] = has[k] || {})[b.stage] = 1; }
  for (const [k, n] of Object.entries(has)) {
    const P = SITES[k].broodPile;
    if (a.x > P.x0 - 6 && a.x < P.x1 + 12 && a.y > P.y0 - 14 && a.y < P.y1 + 6) return n.egg ? '卵堆' : n.larva ? '幼蟲' : '蛹';
  }
  return '';
}

function setToolbar(expanded) {
  $('#toolbar').hidden = !expanded;
  $('#btnExpand').hidden = expanded;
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

// ---------- 面板 ----------
function showPanel(name, keepScroll = false) {
  const body = $('#panelBody');
  const top = keepScroll && state.openPanelName === name ? body.scrollTop : 0;
  state.openPanelName = name;
  for (const b of document.querySelectorAll('.tool[data-panel]')) b.classList.toggle('on', b.dataset.panel === name);
  if (name === 'feed') openPanel('餵食與覓食區', feedPanel());
  else if (name === 'colony') openPanel('族群', colonyPanel());
  else if (name === 'shop') openPanel('商店與搬家', shopPanel());
  else if (name === 'backup') openPanel('備份與還原', backupPanel());
  else if (name === 'status') openPanel('狀態與版本', statusPanel());
  if (top) body.scrollTop = top;
}

// ---------- 第 3 天：餵食與覓食區 ----------
function feederDist(x, y) {
  const need = bodyPlan({ size: 6.8, caste: 'worker' }).pathRadius + 0.15;
  return routeLength(state.field, ...state.geom.home, x, y, need);
}

function feedPanel() {
  const s = state.save;
  if (!s) return h('p', {}, '尚未建立族群');
  const L = s.life;
  const cap = Life.storeCap(s);
  const use = Life.hourlyUse(s);
  const wrap = h('div', {}, h('p', { class: 'small' }, '金幣 ', h('b', {}, String(s.economy.coins))));
  // 蛋白質放最上面：剩多少、還能撐多久、去哪裡補
  const block = Life.preyBlock(s); const P = HUNT.mealworm; const R = L.stats.hunts;
  const M = Life.proteinInfo(s); const pcs = Math.ceil(M.left - 1e-6); const full = P.meat.reduce((p, q) => p + q, 0);
  const larvae = countAnts(s).larvae;
  const lasts = larvae && M.left > 0 ? `，大約還能撐 ${M.hours >= 48 ? `${Math.round(M.hours / 24)} 天` : Life.fmtDur(M.hours * 3600)}` : '';
  wrap.append(...[h('h3', {}, '蛋白質（來自獵物）'),
    h('p', { class: 'small', id: 'proteinLine' }, `剩 ${pcs} 份`, M.left > 0 || !larvae ? null : h('b', { class: 'warn-text' }, '（吃完了，幼蟲長得比較慢）'), lasts),
    h('p', { class: 'small muted', id: 'proteinUse' }, larvae ? `現在有 ${larvae} 隻幼蟲，每隻每小時吃 ${LIFE.eat.larva.protein} 份` : '只有幼蟲會吃，現在沒有幼蟲，不會消耗', h('br'), `一隻${P.name}是 ${full} 份`),
    s.hunt ? h('p', { class: 'small' }, huntStatus(s).text) : null,
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', id: 'btnPrey', disabled: state.readOnly || !!block, onclick: () => startPlacing('prey') }, `放入${P.name}（${P.price} 金幣）`)),
    block && !s.hunt ? h('p', { class: 'small muted' }, block) : null,
    s.hunt ? null : h('p', { class: 'small muted' }, `發現的工蟻會先咬住、放出費洛蒙，附近的同伴就會圍過來；工蟻太少時可能圍不住，掙扎時可能有工蟻死亡。`)].filter(Boolean));
  for (const kind of ['sugar', 'water']) {
    const amt = kind === 'sugar' ? s.food.sugarWater : s.food.water;
    const nm = Life.KIND_NAME[kind];
    const q = Life.fillQuote(s, kind);
    wrap.append(h('h3', {}, `${nm}盤`),
      h('p', { class: 'small' }, `剩 ${Math.floor(amt)} / ${Life.dishCap(s)} 滴`, amt <= 0 ? h('b', { class: 'bad-text' }, '（空了）') : null),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn primary', id: `btnFill-${kind}`, disabled: state.readOnly || q.add <= 0, onclick: () => fill(kind) }, fillLabel(q, amt, Life.dishCap(s))),
        h('button', { type: 'button', class: 'btn', id: `btnMove-${kind}`, disabled: state.readOnly || !!s.move || !!s.hunt, onclick: () => startPlacing(kind) }, '移動位置')));
  }
  wrap.append(h('h3', {}, '巢內存糧'), kv([
    ['蛋白質', `${pcs} 份${pcs ? '（幼蟲長得較快）' : ''}`],
    pcs ? ['放在', larderText(s)] : null,
    ['狩獵', `成功 ${R.won} 次・搬回 ${R.meat} 份・損失 ${R.lost} 隻`],
    ['糖', `${L.hunger.sugar > 0 ? '0（缺糖）' : s.colony.store.sugar.toFixed(1)} / ${cap} 滴`],
    ['水', `${L.hunger.water > 0 ? '0（缺水）' : s.colony.store.water.toFixed(1)} / ${cap} 滴`],
    ['每小時消耗約', `糖 ${use.sugar.toFixed(1)}・水 ${use.water.toFixed(1)} 滴`],
    ['外出覓食', `${L.trips.length} 隻`],
    ['累計搬回', `糖 ${L.stats.delivered.sugar.toFixed(0)}・水 ${L.stats.delivered.water.toFixed(0)} 滴`],
  ].filter(Boolean)));
  wrap.append(h('p', { class: 'small muted' }, `工蟻會到覓食區取食，再搬回巢內存放；存糧滿了就不出門。糖水每滴 ${ECON.price.sugar} 金幣、飲水每滴 ${ECON.price.water} 金幣，只收補進去的量。金幣不夠時會補到買得起的量；真的用完時，每小時可領一次免費的急難補給。工蟻超過 ${LIFE.dishCapacity} 隻後，盤子能放的量會跟著增加。`));
  return wrap;
}

// 獵物目前放在哪幾間
function larderText(s) {
  const n = {}; const total = Math.ceil(s.colony.store.protein - 1e-6);
  for (let i = 0; i < total; i++) { const p = larderSlot(s, i); n[p.name] = (n[p.name] || 0) + 1; }
  return Object.entries(n).map(([k, v]) => `${k} ${v} 份`).join('・');
}

function fillLabel(q, amt, cap) {
  if (amt >= cap) return '已經是滿的';
  if (q.aid) return `領取急難補給（${q.add} 滴，免費）`;
  if (q.add <= 0) return '金幣不足';
  return q.full ? `加滿（${q.cost} 金幣）` : `補 ${q.add} 滴（${q.cost} 金幣）`;
}

async function fill(kind) {
  if (!state.save || state.readOnly) return;
  Life.settle(state.save, Date.now());
  const r = Life.fillDish(state.save, kind);
  if (r.add > 0) {
    touch();
    await saveNow('fill');
    updateHud();
    toast(r.aid ? `已領取急難補給：${Life.KIND_NAME[kind]} ${r.add} 滴` : `${r.full ? '已加滿' : '已補充'}${Life.KIND_NAME[kind]}盤（${Math.round(r.add)} 滴，花費 ${r.cost} 金幣）`);
  }
  if (state.openPanelName === 'feed') showPanel('feed', true);
}

function startPlacing(kind) {
  goTable();
  state.placing = kind;
  hidePanel();
  const prey = kind === 'prey';
  banner('placing', {
    kind: 'info',
    text: prey ? `點一下覓食區內的位置，把${HUNT.mealworm.name}放進去（${HUNT.mealworm.price} 金幣；拖曳仍然是移動畫面）` : `點一下覓食區內的位置，把${Life.KIND_NAME[kind]}盤放過去（拖曳仍然是移動畫面）`,
    actions: [{ label: '取消', onClick: stopPlacing }],
  });
  requestRender();
}

function stopPlacing() {
  state.placing = null;
  banner('placing', {});
  requestRender();
}

async function placePreyAt(wx, wy) {
  const s = state.save;
  if (zoneAt(state.geom, wx, wy) !== 'outworld') { toast('只能放在覓食區（透明盒）裡'); return; }
  const body = layPrey(s.feeders, wx, wy);
  if (!body) { toast('這裡放不下，離盒壁和盤子遠一點'); return; }
  if (s.colony.ants.some((a) => body.seg.some((p) => Math.hypot(a.x - p[0], a.y - p[1]) < 4))) { toast('那裡有螞蟻，換個位置或等牠走開'); return; }
  Life.settle(s, Date.now());
  const why = Life.preyBlock(s);
  if (why || !Life.placePrey(s, body, Date.now())) { stopPlacing(); toast(why || '沒有放入'); return; }
  stopPlacing();
  state.hunter = new HuntDirector(s, state.sim, state.geom);
  state.huntPaused = false; state.huntSpeed = 0;
  touch(); updateHud(); showHuntBar(true); startLoop();
  await saveNow('prey');
  toast('已放入麵包蟲，等工蟻發現');
}

async function placeAt(wx, wy) {
  const kind = state.placing;
  if (kind === 'prey') { await placePreyAt(wx, wy); return; }
  if (!feederAllowed(wx, wy)) { toast('只能放在覓食區（透明盒）裡，離盒壁遠一點'); return; }
  const other = state.save.feeders[kind === 'sugar' ? 'water' : 'sugar'];
  if (Math.hypot(other.x - wx, other.y - wy) < 11) { toast('離另一個盤子太近了'); return; }
  if (blocksGate(wx, wy, state.scene)) { toast('會擋住工蟻的出入口，請放遠一點'); return; }
  const under = state.save.colony.ants.some((a) => bodyCircles(a, a.a, state.sim.backFn(state.sim.agents.get(a.id)))
    .some((c) => Math.hypot(c.x - wx, c.y - wy) < DISH.r + c.r + 0.3));
  if (under) { toast('那裡有螞蟻，等牠走開再放'); return; }
  // 先用新位置試算，兩個盤子都走得到才真的移動
  const moved = { ...state.save.feeders, [kind]: { x: wx, y: wy } };
  state.field.setObstacles(dishObstacles(moved));
  const dist = feederDist(wx, wy);
  if (!dist || !feederDist(other.x, other.y)) {
    state.field.setObstacles(dishObstacles(state.save.feeders));
    toast('放在那裡工蟻會走不到'); return;
  }
  Life.settle(state.save, Date.now());
  Life.moveFeeder(state.save, kind, wx, wy, dist);
  state.field.setObstacles(dishObstacles(state.save.feeders));
  addEvent(state.save, 'feeder', `把${Life.KIND_NAME[kind]}盤移到新位置`);
  touch();
  stopPlacing();
  syncTasks();
  await saveNow('move-feeder');
  toast(`${Life.KIND_NAME[kind]}盤已移動，工蟻會改走新路線`);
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
  chip.textContent = (top.level === 'good' ? '' : '⚠ ') + top.text + (list.length > 1 ? ` 等 ${list.length} 項` : '');
  chip.className = 'glass chip ' + (top.level === 'bad' ? 'bad' : top.level === 'good' ? 'ok' : 'warn');
  chip.dataset.where = top.where;
  chip.hidden = false;
}

// ---------- 第 4 天：成長與休假 ----------
function growthSection(s) {
  const L = s.life; const c = countAnts(s);
  const wrap = h('div', {});
  const next = Life.nextEclosion(s);
  const cap = Life.nestCapacity(s);
  const sf = Life.spaceFactor({ ...c, brood: c.eggs + c.larvae + c.pupae }, cap);
  wrap.append(h('h3', {}, '成長'), kv([
    ['卵／幼蟲／蛹', `${c.eggs}／${c.larvae}／${c.pupae}`],
    ['下一隻新工蟻', L.vacation ? '休假中暫停' : next === null ? (c.larvae ? '幼蟲還沒化蛹' : '還沒有蛹') : `約 ${Life.fmtDur(next)} 後羽化`],
    ['巢內空間', `工蟻 ${c.workers} / ${cap}` + (sf < 1 ? '（快滿了，產卵變慢）' : '')],
    ['累計', `產卵 ${L.stats.laid}・羽化 ${L.stats.eclosed}・死亡 ${L.stats.diedWorkers + L.stats.diedBrood}`],
  ]));
  wrap.append(h('h3', {}, '休假模式'));
  if (L.vacation) {
    wrap.append(h('p', { class: 'small' }, `休假中（從 ${fmtDateTime(L.vacation.since)} 開始）：成長、壽命、消耗與事件都暫停，結束後不補算。`),
      h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', id: 'btnVacationEnd', disabled: state.readOnly, onclick: toggleVacation }, '結束休假')));
  } else {
    wrap.append(h('p', { class: 'small muted' }, '要好幾天不能照顧時使用。休假期間族群完全暫停，回來後從暫停的地方繼續。平常短時間離開不需要開啟，離開超過 2 小時消耗和死亡風險會自動降低。'),
      h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', id: 'btnVacationStart', disabled: state.readOnly || !!s.move || !!s.hunt, onclick: toggleVacation }, '開始休假')));
    if (s.move || s.hunt) wrap.append(h('p', { class: 'small muted' }, '搬家或狩獵結束後才能開始休假。'));
  }
  return wrap;
}

async function toggleVacation() {
  const s = state.save;
  if (!s || state.readOnly) return;
  if (!s.life.vacation) {
    const ok = await modal({ title: '開始休假？', body: '<p>休假期間成長、壽命、消耗與事件全部暫停；結束休假後從暫停的地方繼續，不會補算休假的時間。</p>', buttons: [{ label: '取消', value: false }, { label: '開始休假', kind: 'primary', value: true }], dismissValue: false });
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
  showPanel('colony', true);
}

// ---------- 第 5 天：商店、補購工蟻與搬家 ----------
function moveTable(s) {
  const c = Life.moveCensus(s);
  const line = (q) => `蟻后 ${q.queens}・工蟻 ${q.workers}・卵與幼蟲蛹 ${q.brood}`;
  const n = Life.counts(s);
  return kv([
    ['試管', line(c.old)],
    ['路上與覓食區', line(c.between)],
    ['新巢', line(c.nest)],
    ['合計', `蟻后 ${n.queens}・工蟻 ${n.workers}・卵與幼蟲蛹 ${n.brood}`],
  ]);
}

function shopPanel() {
  const s = state.save;
  if (!s) return h('p', {}, '尚未建立族群');
  const E = s.economy; const w = Life.workforce(s); const nest = NESTS.acrylic;
  const wrap = h('div', {});
  wrap.append(h('p', {}, '金幣 ', h('b', { id: 'shopCoins' }, String(E.coins))));

  // 住處與搬家
  if (s.move) {
    wrap.append(h('h3', {}, '搬家進行中'), moveTable(s),
      h('p', { class: 'small muted' }, '螞蟻會自己走過覓食區和透明管。關掉遊戲時會停在原地，下次打開從同一個位置接著搬，不會再扣款。'));
  } else if (s.colony.nest.type === 'acrylic') {
    const on = !(s.settings && s.settings.nestLabels === false);
    const n = Life.counts(s);
    wrap.append(h('h3', {}, '目前住處'), s.annex ? annexTable(s) : kv([['巢', nest.name], ['工蟻', `${n.workers} / ${nest.capacity} 隻`]]),
      h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', id: 'btnLabels', disabled: state.readOnly, onclick: toggleLabels }, on ? '隱藏房間名稱' : '顯示房間名稱')));
    if (!s.annex) wrap.append(...annexOffer(s, n.workers));
  } else {
    const blocks = Life.moveBlocks(s);
    const cv = h('canvas', { class: 'nest-preview', id: 'nestPreview' });
    wrap.append(h('h3', {}, `${nest.name}（${nest.price} 金幣）`), cv,
      h('p', { class: 'small muted' }, `${WORLD.acrylic.rooms.length} 間房，中間以走道相連，可容納工蟻 ${nest.capacity} 隻。圖中的房間和走道就是買到的樣子。`),
      kv([
        ['已適應的工蟻', `${w.adapted} / ${w.need} 隻`],
        ['適應中', w.adapting ? `${w.adapting} 隻（最快約 ${Life.fmtDur(w.nextAdaptSec)} 後完成）` : '0 隻'],
        ['金幣', `${E.coins} / ${nest.price}`],
      ]),
      h('p', { class: blocks.length ? 'small warn-text' : 'small ok-text', id: 'moveHint' },
        blocks.length ? '還不能搬：' + blocks.join('；') : '條件都達到了，可以搬家。'),
      h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', id: 'btnMoveNest', disabled: state.readOnly || blocks.length > 0, onclick: beginMove }, `購買並搬家（${nest.price} 金幣）`)));
    requestAnimationFrame(() => { if (cv.isConnected) drawNestPreview(cv); });
  }

  // 補購工蟻
  const p = ECON.price.worker;
  wrap.append(h('h3', {}, `補購工蟻（每隻 ${p} 金幣）`));
  const row = h('div', { class: 'btn-row' });
  const lack = s.colony.nest.type === 'test-tube' ? w.lack : 0;
  if (lack > 0) {
    const why = Life.buyBlock(s, lack);
    row.append(h('button', { type: 'button', class: 'btn primary', id: 'btnBuyLack', disabled: state.readOnly || !!why, onclick: () => buyAnts(lack, true) }, `補足差額 ${lack} 隻（${lack * p} 金幣）`));
    if (why) wrap.append(h('p', { class: 'small muted' }, `補足差額：${why}`));
  } else if (w.adapting && w.missing > 0) {
    wrap.append(h('p', { class: 'small ok-text', id: 'lackOk' }, `適應中的 ${w.adapting} 隻完成後就夠 ${w.need} 隻，不用再買。`));
  }
  const why1 = Life.buyBlock(s, 1);
  row.append(h('button', { type: 'button', class: 'btn', id: 'btnBuy1', disabled: state.readOnly || !!why1, onclick: () => buyAnts(1) }, `買 1 隻（${p} 金幣）`));
  wrap.append(row);
  if (why1) wrap.append(h('p', { class: 'small muted' }, why1));
  wrap.append(h('p', { class: 'small muted' }, `買來的工蟻先放在覓食區，自己走回巢。適應期 ${Life.fmtDur(ECON.adaptSeconds)}，結束後才會工作，也才算進搬家門檻；自己羽化的工蟻不用適應。`));

  // 收支與參數
  wrap.append(h('h3', {}, '收支'), kv([
    ['搬回食物', `+${E.earned.delivery}`], ['產卵', `+${E.earned.egg}`], ['搬回獵物', `+${E.earned.meat}`],
    E.earned.backpay ? ['升級補發', `+${E.earned.backpay}`] : null,
    ['糖水', `−${E.spent.sugar}`], ['飲水', `−${E.spent.water}`], ['補購工蟻', `−${E.spent.worker}`], ['麵包蟲', `−${E.spent.prey}`], ['巢', `−${E.spent.nest}`],
  ].filter(Boolean)));
  wrap.append(h('h3', {}, '參數表（暫定）'), kv([
    ['每搬回 1 滴', `+${ECON.income.delivery} 金幣`], ['每產下 1 顆卵', `+${ECON.income.egg} 金幣`],
    ['糖水／飲水每滴', `${ECON.price.sugar}／${ECON.price.water} 金幣`], ['工蟻每隻', `${p} 金幣`],
    [`${HUNT.mealworm.name}每隻`, `${HUNT.mealworm.price} 金幣，搬回 1 份 +${ECON.income.meat}`],
    ['適應時間', Life.fmtDur(ECON.adaptSeconds)], ['搬家門檻', `已適應工蟻 ${ECON.moveWorkers} 隻`],
    [nest.name, `${nest.price} 金幣，容納 ${nest.capacity} 隻`],
    [NESTS.plaster.name, `${NESTS.plaster.price} 金幣，再多容納 ${NESTS.plaster.capacity} 隻`],
  ]));
  return wrap;
}

function annexTable(s) {
  const c = Life.annexCensus(s); const n = Life.counts(s); const open = !!s.annex.open;
  const line = (q) => `工蟻 ${q.workers}・卵與幼蟲蛹 ${q.brood}`;
  return h('div', {}, kv([
    ['壓克力巢', `蟻后 ${c.nest.queens}・${line(c.nest)}`],
    ['石膏巢', line(c.annex)],
    ['管子與覓食區', line(c.between)],
    ['合計', `工蟻 ${n.workers} / ${Life.nestCapacity(s)}・卵與幼蟲蛹 ${n.brood}`],
  ]), h('p', { class: 'small muted', id: 'annexHint' }, open ? '工蟻會依族群大小分住兩座巢，蛹也會搬到石膏巢的大蛹室。覓食由住在壓克力巢的工蟻負責。' : '3 隻工蟻正在探路。至少 2 隻回來通知後，才會開始搬進石膏巢，空間也才算進上限。'));
}

function annexOffer(s, workers) {
  const nest = NESTS.plaster; const blocks = Life.annexBlocks(s);
  const cv = h('canvas', { class: 'nest-preview', id: 'annexPreview' });
  requestAnimationFrame(() => { if (cv.isConnected) drawNestPreview(cv, 'plaster'); });
  return [h('h3', {}, `擴建：${nest.name}（${nest.price} 金幣）`), cv,
    h('p', { class: 'small muted' }, `${WORLD.plaster.rooms.length} 間洞室，用透明管接在壓克力巢的蛹室下方。兩座巢一起住，可容納的工蟻從 ${NESTS.acrylic.capacity} 隻增加到 ${NESTS.acrylic.capacity + nest.capacity} 隻。圖中的洞室和隧道就是買到的樣子。`),
    h('p', { class: blocks.length ? 'small warn-text' : 'small ok-text', id: 'annexState' }, blocks.length ? '還不能擴建：' + blocks.join('；') : workers < NESTS.acrylic.capacity * 0.4 ? `可以擴建。目前只有 ${workers} 隻工蟻，壓克力巢還很寬，不急著買。` : '條件都達到了，可以擴建。'),
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn primary', id: 'btnAnnex', disabled: state.readOnly || blocks.length > 0, onclick: beginAnnex }, `購買並接上（${nest.price} 金幣）`))];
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
        h('p', { class: 'small muted' }, '會用透明管接在壓克力巢下方。先由 3 隻工蟻探路，回來通知同伴後，才有工蟻慢慢搬過去住，並把蛹搬到比較寬敞的大蛹室。蟻后、卵和幼蟲留在壓克力巢。')),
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
  showPanel('shop', true);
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
    body: h('div', {}, h('p', {}, `花費 ${cost} 金幣，買完剩 ${state.save.economy.coins - cost} 金幣。`), h('p', { class: 'small muted' }, `適應約 ${Life.fmtDur(ECON.adaptSeconds)}，期間會吃東西但不工作。`)),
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
  toast(`已補購 ${count} 隻工蟻，放在覓食區`);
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
        h('p', { class: 'small muted' }, '會拔掉試管的棉塞，3 隻工蟻先去探路，回來通知同伴後，再把卵、幼蟲、蛹一顆一顆搬過去，最後蟻后由工蟻陪著走過去。整個過程約 3～5 分鐘，中途可以關掉再回來接著搬。')),
      buttons: [{ label: '取消', value: false }, { label: '購買並搬家', kind: 'primary', value: true }], dismissValue: false,
    });
    if (!ok || state.save !== s) return;
    try { await backupCurrent('before-move'); await refreshBackups(); } catch (err) { toast('備份失敗，先不搬家：' + err.message); return; }
    Life.settle(s, Date.now());
    if (state.save !== s || !Life.startMove(s, Date.now())) { toast('條件已改變，沒有搬家也沒有扣款'); return; }
    // 換成拔掉棉塞、接上新巢的場景；螞蟻留在原地
    setScene(s);
    state.field.setObstacles(dishObstacles(s.feeders));
    if (['sugar', 'water'].some((k) => blocksGate(s.feeders[k].x, s.feeders[k].y, state.scene))) {
      s.feeders = Life.defaultFeeders();
      state.field.setObstacles(dishObstacles(s.feeders));
      addEvent(s, 'feeder', '食物盤擋住了新巢的通道，已移回預設位置');
    }
    for (const k of ['sugar', 'water']) s.feeders[k].dist = feederDist(s.feeders[k].x, s.feeders[k].y);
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
  state.openPanelName = null;
  for (const b of document.querySelectorAll('.tool[data-panel]')) b.classList.remove('on');
  closePanel();
}

function colonyPanel() {
  const s = state.save;
  if (!s) return h('p', {}, '尚未建立族群');
  const c = countAnts(s); const wf = Life.workforce(s);
  const wrap = h('div', {});
  wrap.append(h('h3', {}, s.colony.name),
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', id: 'btnRename', disabled: state.readOnly, onclick: renameColony }, '修改名稱')),
    kv([
      ['族群編號', s.colonyId],
      ['物種', `${SPECIES.name}（${SPECIES.sci}）`],
      ['巢位', NESTS[s.colony.nest.type].name + (s.move ? `（正在搬往${NESTS[s.move.type].name}）` : s.annex ? `＋${NESTS[s.annex.type].name}` : '')],
      ['金幣', String(s.economy.coins)],
      ['蟻后', String(c.queens)],
      ['工蟻', `${c.workers}（已適應 ${wf.adapted}・適應中 ${wf.adapting}）`],
      ['卵／幼蟲／蛹', `${c.eggs}／${c.larvae}／${c.pupae}`],
      ['成蟲合計', String(c.adults)],
      ['建立時間', fmtDateTime(s.createdAt)],
      ['上次儲存', fmtDateTime(s.savedAt)],
      ['最後結算', fmtDateTime(s.lastSettledAt)],
      ['存檔序號', String(s.revision)],
    ]),
    growthSection(s),
    h('h3', {}, '事件紀錄'));
  const ul = h('ul', { class: 'list events' });
  for (const ev of s.events.slice(-30).reverse()) ul.append(h('li', {}, h('time', {}, fmtDateTime(ev.t)), ev.text, ev.offline ? h('span', { class: 'muted small' }, '（離線期間）') : null));
  wrap.append(ul);
  return wrap;
}

function backupPanel() {
  const wrap = h('div', {});
  const s = state.save;
  const last = s && s.settings && s.settings.lastExportAt;
  wrap.append(h('h3', {}, '匯出到「檔案」App'),
    h('p', { class: 'small muted' }, '建議每天匯出一次。iPhone 會開啟分享選單，請選「儲存到檔案」。'),
    h('p', { class: 'small' }, '上次匯出：', last ? fmtDateTime(last) : h('span', { class: 'warn-text' }, '從未')),
    h('div', { class: 'btn-col' },
      h('button', { type: 'button', class: 'btn primary', id: 'btnExport', onclick: exportViaShare }, '匯出備份'),
      h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'btn small', id: 'btnExportDl', onclick: exportViaDownload }, '改用下載'),
        h('button', { type: 'button', class: 'btn small', id: 'btnExportText', onclick: exportAsText }, '顯示備份文字'))),
    h('h3', {}, '匯入備份檔'),
    h('p', { class: 'small muted' }, '會先檢查檔案並顯示摘要，確認後才還原；還原前自動備份目前進度。損毀的檔案不會改動目前進度。'),
    h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn', id: 'btnImport', disabled: state.readOnly, onclick: pickImportFile }, '選擇備份檔…')),
    h('h3', {}, `本機備份（最多 ${MAX_LOCAL_BACKUPS} 份）`));
  if (state.backups.length) wrap.append(backupButtons(state.backups, (b) => confirmLocalRestore(b)));
  else wrap.append(h('p', { class: 'small muted' }, '目前沒有本機備份。'));
  wrap.append(h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn small', id: 'btnManualBackup', disabled: !s, onclick: async () => {
    try { await backupCurrent('manual'); await refreshBackups(); toast('已建立本機備份'); } catch (err) { toast('備份失敗：' + err.message); }
    showPanel('backup');
  } }, '立即建立本機備份')));
  wrap.append(h('p', { class: 'small muted' }, '本機備份與存檔放在同一支手機上；手機遺失或刪除 App 時會一起消失，所以仍需要匯出到「檔案」。'));
  return wrap;
}

function statusPanel() {
  const o = state.offline;
  const [offText] = OFFLINE_TEXT[o.state] || ['—'];
  const wrap = h('div', {});
  wrap.append(h('h3', {}, '版本'), kv([
    ['遊戲版本', APP_VERSION],
    ['存檔格式版本', `v${FORMAT_VERSION}`],
    ['離線快取版本', o.swVersion || '—'],
  ]));
  wrap.append(h('h3', {}, '離線'), kv([
    ['離線狀態', offText],
    ['核心資源', o.total ? `${o.total - (o.missing || []).length} / ${o.total}` : '—'],
    ['網路', navigator.onLine ? '連線中' : '離線'],
  ]));
  if (o.reason) wrap.append(h('p', { class: 'small bad-text' }, o.reason));
  if (o.missing && o.missing.length) wrap.append(h('p', { class: 'small bad-text' }, '缺少：' + o.missing.join('、')));
  wrap.append(h('div', { class: 'btn-row' },
    h('button', { type: 'button', class: 'btn small', onclick: () => pwa.recache() }, '重新準備離線'),
    h('button', { type: 'button', class: 'btn small', id: 'btnCheckUpdate', onclick: checkUpdateNow }, '檢查更新')));
  wrap.append(h('h3', {}, '存檔'), kv([
    ['執行模式', state.standalone ? '主畫面 App（正式）' : '瀏覽器預覽'],
    ['資料庫', DB_NAME],
    ['部署路徑', BASE_PATH],
    ['持久儲存', state.storage.persisted === null ? '不支援或未知' : (state.storage.persisted ? '已允許' : '未允許')],
    ['已用空間', state.storage.usage === null ? '—' : `${Math.round(state.storage.usage / 1024)} KB`],
  ]));
  if (state.sim) {
    const st = state.sim.stats;
    const mins = Math.max(0, (Date.now() - state.navCheck.since) / 60000);
    wrap.append(h('h3', {}, '移動檢查（本次開啟後）'), kv([
      ['觀察時間', `${mins.toFixed(1)} 分鐘`],
      ['穿牆偵測', state.navCheck.frames ? h('span', { class: 'bad-text' }, `${state.navCheck.frames} 次（${state.navCheck.ants.size} 隻）`) : h('span', { class: 'ok-text' }, '0 次')],
      ['瞬移', st.teleports ? h('span', { class: 'bad-text' }, String(st.teleports)) : h('span', { class: 'ok-text' }, '0 次')],
      ['卡住後重新尋路', `${st.replans} 次（最長卡住 ${st.maxStuck.toFixed(1)} 秒）`],
      ['載入時位置修正', `${st.repairs} 隻`],
    ]), h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn small', id: 'btnDebugNav', onclick: () => { state.debugNav = !state.debugNav; requestRender(); showPanel('status'); } },
        state.debugNav ? '隱藏可走範圍與路線' : '顯示可走範圍與路線'),
      h('button', { type: 'button', class: 'btn small', onclick: () => showPanel('status') }, '更新數字')),
    h('p', { class: 'small muted' }, '藍色虛線是可走範圍，黃線是路線，綠圈是身體檢查點（變紅代表穿牆）。只影響畫面，不影響存檔。'));
  }
  wrap.append(h('h3', {}, '開發者驗收'),
    h('p', { class: 'small muted' }, '自我測試使用獨立的測試資料庫，不會讀寫正式族群。'),
    h('p', { class: 'small muted' }, '以下使用另外的存檔，可以直接檢查搬家門檻、狩獵、接第二座巢與大族群，不會動到正式族群。'),
    h('div', { class: 'btn-row' }, h('a', { class: 'btn linkbtn', id: 'goW19', href: BASE_PATH + '?sandbox=w19' }, '測試：19 隻工蟻'), h('a', { class: 'btn linkbtn', id: 'goW20', href: BASE_PATH + '?sandbox=w20' }, '測試：20 隻工蟻')),
    h('div', { class: 'btn-row' }, h('a', { class: 'btn linkbtn', id: 'goH5', href: BASE_PATH + '?sandbox=h5' }, '狩獵：5 隻工蟻'), h('a', { class: 'btn linkbtn', id: 'goH24', href: BASE_PATH + '?sandbox=h24' }, '狩獵：24 隻工蟻')),
    h('div', { class: 'btn-row' }, h('a', { class: 'btn linkbtn', id: 'goX60', href: BASE_PATH + '?sandbox=x60' }, '擴建：60 隻工蟻'), h('a', { class: 'btn linkbtn', id: 'goX280', href: BASE_PATH + '?sandbox=x280' }, '大族群：280 隻工蟻')),
    h('div', { class: 'btn-row' }, h('a', { class: 'btn small', href: 'tests/index.html', style: 'text-decoration:none;display:inline-flex;align-items:center' }, '開啟自我測試頁')));
  return wrap;
}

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
$('#panelClose').addEventListener('click', hidePanel);
for (const b of document.querySelectorAll('.tool[data-panel]')) {
  b.addEventListener('click', () => (state.openPanelName === b.dataset.panel ? hidePanel() : showPanel(b.dataset.panel)));
}
const VIEWS = [['nest', '壓克力巢'], ['annex', '石膏巢'], ['all', '全部']];
$('#tableBtn').addEventListener('click', () => goTable());
$('#tableCard').addEventListener('click', () => goTable());
$('#btnRoom').addEventListener('click', () => goRoom());
$('#btnFit').addEventListener('click', () => {
  if (state.save && state.save.annex) {
    // 接上第二座巢後，每按一次換一個地方看
    state.viewAt = (state.viewAt + 1) % VIEWS.length;
    camera.show(VIEWS[state.viewAt][0]); toast('視角：' + VIEWS[state.viewAt][1], 1200);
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
