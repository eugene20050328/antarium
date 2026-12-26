// 蟻境 Antarium — 全域設定
// 每次發布新版時，APP_VERSION 必須和 sw.js 的 VERSION 一致（tools/check_build.py 會檢查）。

export const APP_VERSION = '0.14.29';
export const FORMAT_VERSION = 12;          // 存檔格式版本；結構改變才調升（v2：覓食區、存糧、生命週期；v3：金幣收支、壓克力巢、搬家；v4：狩獵、蛋白質；v5：第二座巢；v6：葉巢；v7：好幾座葉巢、有蓋子的蟻后巢、倉庫；v8：垃圾堆）
export const SAVE_KIND = 'antarium-save';
export const BACKUP_KIND = 'antarium-backup';

// 部署路徑（例如 /antarium/）。資料庫以路徑區分，
// 讓同一個 github.io 網域下的測試站、履歷網站或其他專案不會共用存檔。
const DOC_BASE = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/antarium/';
export const BASE_PATH = new URL('./', DOC_BASE).pathname;
// 測試模式（網址帶 ?sandbox=w19、w20、h5、h24、x60、x280、n1、n3、b0、b1、b4、c1、y0、y1、o1、o2、p1、a0、a1 或 a2）：使用完全分開的資料庫，正式族群不受影響
const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('sandbox') : null;
export const SANDBOX = ['w19', 'w20', 'h5', 'h24', 'x60', 'x280', 'n1', 'n3', 'b0', 'b1', 'b4', 'c1', 'y0', 'y1', 'o1', 'o2', 'p1', 'a0', 'a1', 'a2'].includes(Q) ? Q : null;
// 第幾張桌子：每一張是一份獨立的存檔（自己的資料庫、備份和金幣）。網址帶 ?table=2，或上次停在第二張
export const TABLE_KEY = 'antarium-table::' + BASE_PATH;
const TQ = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('table') : null;
const lastTable = () => { try { return localStorage.getItem(TABLE_KEY); } catch { return null; } };
export const TABLE = (TQ || (SANDBOX ? null : lastTable())) === '2' ? 2 : 1;
export const DB_BASE = SANDBOX ? `antarium-sandbox::${BASE_PATH}::${SANDBOX}` : 'antarium::' + BASE_PATH;
export const DB_NAME = DB_BASE + (TABLE === 2 ? '::t2' : '');
export const SECOND = { price: 500, workers: 60 };      // 買第二張桌子（切葉蟻）

export const MAX_LOCAL_BACKUPS = 3;
export const MAX_EVENTS = 200;
export const NAME_MAX_LEN = 20;
export const PERIODIC_SAVE_MS = 60 * 1000;
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

// 物種與起始族群
export const SPECIES = {
  id: 'polyrhachis-dives',
  name: '黑棘蟻',
  sci: 'Polyrhachis dives',
};
export const START_WORKERS = 5;

// 世界座標（單位約為公釐）。桌面範圍與試管位置。
// 桌子最大的範圍（mm）：巢可以拖到這裡面的任何地方
export const DESK = { x0: -520, y0: -470, x1: 1090, y1: 640 };
export const WORLD = {
  w: 640,
  h: 400,
  tube: {
    x0: 150,      // 封閉端（水）
    x1: 340,      // 開口端（棉塞）
    cy: 52,       // 靠近桌子後緣，畫面上方能看到牆面
    r: 10,        // 內半徑
    glass: 1.6,   // 玻璃厚度
    waterEnd: 192,   // 水柱終點
    wetCottonEnd: 210,
    plugStart: 318,
    plugGap: 4,      // 棉塞下緣與玻璃之間的縫（mm）：工蟻擠得過，蟻后過不去
  },
  // 覓食區：透明盒，試管口從左側插入
  outworld: { x0: 344, y0: 24, x1: 434, y1: 92, wall: 1.6 },
  // 透明壓克力巢：外框與每一間房、每一條走道（公釐）。
  // 繪圖、商品預覽、尋路都讀這一份，所以預覽和到貨一定相同。
  acrylic: {
    x0: 452, y0: 5, x1: 603, y1: 111,
    link: [432, 53, 462, 63],       // 覓食區右牆 → 前廳的透明管（寬 10）
    rooms: [
      { id: 'hall', name: '前廳', r: [460, 43, 490, 73] },
      { id: 'store', name: '儲藏室', r: [460, 12, 494, 33] },
      { id: 'rest', name: '休息室', r: [460, 83, 494, 104] },
      { id: 'brood', name: '蟻后與卵室', r: [508, 38, 554, 78] },
      { id: 'east', name: '幼蟲室', r: [566, 41, 596, 75] },
      { id: 'north', name: '北室', r: [546, 12, 596, 31] },
      { id: 'south', name: '蛹室', r: [546, 85, 596, 104] },
    ],
    // 走道至少 9 mm：蟻后可以走、可以轉彎（0.3.1 實測 7 mm 會卡在轉角）
    corridors: [
      { id: 'c-hall-store', r: [470, 31, 479, 45] },
      { id: 'c-hall-rest', r: [470, 71, 479, 85] },
      { id: 'c-hall-brood', r: [488, 53, 510, 63] },
      { id: 'c-brood-east', r: [552, 53, 568, 62] },
      { id: 'c-store-north', r: [492, 18, 548, 27] },
      { id: 'c-rest-south', r: [492, 89, 548, 98] },
      { id: 'c-north-east', r: [576, 29, 585, 43] },
      { id: 'c-south-east', r: [576, 73, 585, 87] },
    ],
  },
  // 仿生石膏巢：接在壓克力巢下方。洞室是不規則的橢圓（c 中心、rx／ry 半徑），隧道邊緣略微起伏。
  // 一樣由繪圖、商品預覽與尋路共用；隧道最窄處至少 9 mm。
  plaster: {
    x0: 446, y0: 128, x1: 612, y1: 240,
    link: [556, 102, 566, 142],      // 蛹室（south）下緣 → 石膏巢前室的透明管（寬 10）
    rooms: [
      { id: 'p-hall', name: '石膏前室', c: [561, 151], rx: 20, ry: 13 },
      { id: 'p-brood', name: '大蛹室', c: [494, 157], rx: 30, ry: 19 },
      { id: 'p-east', name: '東穴', c: [582, 197], rx: 18, ry: 21 },
      { id: 'p-mid', name: '中央大室', c: [530, 205], rx: 26, ry: 20 },
      { id: 'p-west', name: '西穴', c: [474, 211], rx: 20, ry: 19 },
    ],
    // axis：h 橫、v 直；a、b 為左（上）右（下）兩端的洞室
    corridors: [
      { id: 'pc-brood-hall', axis: 'h', a: 'p-brood', b: 'p-hall', r: [519, 146, 546, 156] },
      { id: 'pc-hall-east', axis: 'v', a: 'p-hall', b: 'p-east', r: [568, 158, 577, 183] },
      { id: 'pc-mid-east', axis: 'h', a: 'p-mid', b: 'p-east', r: [551, 196, 569, 206] },
      { id: 'pc-west-mid', axis: 'h', a: 'p-west', b: 'p-mid', r: [489, 204, 509, 214] },
      { id: 'pc-brood-west', axis: 'v', a: 'p-brood', b: 'p-west', r: [473, 169, 482, 196] },
      { id: 'pc-brood-mid', axis: 'v', a: 'p-brood', b: 'p-mid', r: [508, 168, 517, 194] },
    ],
  },
};

// 繪圖：裝置像素比上限（降低舊手機負擔，不影響遊戲資料）
export const MAX_DPR = 2;

// 3D 房間（模型與貼圖由 dev/make_room.py 產生）。單位是公尺，角度是度
export const ROOM = {
  // 桌子必須與 dev/make_room.py 相同。useW／useD：巢最多占桌面多大；maxK：最多放大到每 mm 幾公尺（只是展示用的比例）
  table: { z: 0.74, w: 1.7, d: 1.0, cy: 0.02, useW: 1.42, useD: 0.84, maxK: 0.0054 },
  view: {
    home: { az: 0, el: 30, d: 3.45, x: 0, y: 0.05, z: 0.96 },   // 一開始站的位置：方位、仰角、距離、看著哪裡
    el: [14, 72], d: [1.5, 3.9], turn: 0.32, spin: 260,         // 可調的範圍；手指滑 1 點轉幾度；放開後最快每秒滑幾度
    fov: 39, fovX: 62, wallMargin: 0.12,
  },
};

// 螞蟻移動（世界單位：公釐、秒）。移動只依時間計算，與鏡頭縮放無關。
export const ANT_MOTION = {
  worker: { speed: 9, turnRate: 3.6, idleMin: 1.2, idleMax: 6 },
  queen: { speed: 3.5, turnRate: 1.8, idleMin: 6, idleMax: 22 },
  reverseFactor: 0.45,     // 倒退速度比例
  margin: 0.15,            // 身體與牆面的安全距離
  simStep: 1 / 30,         // 固定模擬步長
  maxBend: 35 * Math.PI / 180,   // 腰最多彎幾度（頭胸與腹部的夾角）
  relaxRate: 1.2,          // 停下或倒退時腹部回正的速度（弧度／秒）
};

// 食物盤（公釐）。繪圖、障礙物與取食位置都讀這一份。
export const DISH = {
  r: 4.6,          // 外緣半徑
  liquid: 3.6,     // 液面半徑
  bodyR: 4.2,      // 身體（頭以外）不能進入的半徑：離液面至少 0.6 mm
  headR: 2.9,      // 頭與大顎可以伸過盤緣，但最多到這裡
  mouthR: 3.3,     // 取食時大顎停在離盤心這麼遠的地方（剛好碰到液面）
};
// 新餵食區用大一點的碗，水可以改成小水池。cap：裝得下原本盤子的幾倍
const BIG = {
  bowl: { r: 7.6, liquid: 6.3, bodyR: 7.1, headR: 5.6, mouthR: 6.0, cap: 1.5 },
  pond: { r: 17.4, liquid: 14.8, bodyR: 15.2, headR: 13.6, mouthR: 14.1, cap: 3 },
};
export const dishOf = (f) => (f && BIG[f.k]) || DISH;

// ---------- 0.12.14：大餵食區與造景。遊戲參數，全部集中在這裡 ----------
export const YARD = {
  w: 166, h: 132,                        // 大小（mm）。原本的是 90 × 68
  price: 240, redo: 60,                  // 第一次購買；之後重新佈置（另加新勾選的造景）
  grow: { x: 38, y: 32 },                // 四座巢各往外移多少，相鄰的短管跟著變長
  lift: 0.62,                            // 高 1 mm 的地方，畫面上往上抬幾 mm
  climb: 0.75, minPace: 0.5,             // 上坡變慢的程度、最慢剩幾成
  floors: { grass: '草地', sand: '沙地', litter: '落葉林地', gravel: '碎石地', rain: '雨林地' }, floorTag: { grass: '草地', sand: '沙地', litter: '落葉', gravel: '碎石', rain: '雨林' },
  props: {
    shrubs: { name: '灌木', note: '有高有低', price: 40 },
    log: { name: '枯木', note: '走得上去', price: 30 },
    piles: { name: '落葉堆', note: '好幾堆', price: 20 },
    moss: { name: '青苔', note: '保持潮濕', price: 20 },
    stones: { name: '石頭', note: '有大有小', price: 20 },
    pond: { name: '小水池', note: '裝得更多', price: 60 },
    hill: { name: '小山', note: '爬得上去', price: 60 },
    twigs: { name: '細樹枝', note: '有蚜蟲', price: 30 },
    plants: { name: '花叢', note: '會開花', price: 30 },
  },
  // 依原生環境推薦：地面和造景
  home: { dives: { name: '黑棘蟻', place: '疏林和灌叢', floor: 'grass', props: ['shrubs', 'log', 'twigs', 'plants'] }, atta: { name: '切葉蟻', place: '熱帶雨林', floor: 'rain', props: ['shrubs', 'log', 'piles', 'moss', 'stones'] } },
  // 每一樣放在哪裡由系統隨機安排（yard.js 的 planYard），這裡只定大小的範圍（mm）
  size: { hill: [36, 46], tall: [16.5, 20.5], log: [74, 96], thick: [9.4, 11.6], big: [8.8, 11.4], stones: [10, 14], plants: [5, 8], shrub: [9, 17], shrubs: [2, 4], pile: [4.4, 9.4], piles: [4, 7], moss: [5.5, 10.5], mosses: [5, 8], twig: [34, 52] },
};

// ---------- 成長速度（所有螞蟻共用這一張表） ----------
// 工蟻達到 from 隻之後，產卵與發育的速度變成 rate 倍。掉回門檻以下時恢復，讓族群救得回來。
// 速度在產卵時決定，之後不變：已經在巢裡的卵、幼蟲、蛹照原本的時間長完
export const PACE = [{ from: 0, rate: 1 }, { from: 100, rate: 0.5 }, { from: 1000, rate: 0.25 }];

// ---------- 第 3、4 天：食物與生命週期（遊戲參數，全部集中在這裡） ----------
// 單位：時間為秒，食物為「滴」。這些是遊戲節奏，不是真實生物數據。
export const LIFE = {
  tick: 10,                    // 結算步長（秒）。只依實際經過時間，不依動畫幀數
  firstEgg: [180, 300],        // 建群後首次產卵：3～5 分鐘
  layPerHour: 6.2,             // 蟻后正常產卵速度（顆／小時）
  egg: [960, 1320],            // 卵期 16～22 分鐘 → 首批孵化約 20～27 分鐘
  larva: [1560, 1980],         // 幼蟲期 26～33 分鐘 → 首批化蛹約 46～60 分鐘
  pupa: [2160, 2700],          // 蛹期 36～45 分鐘 → 首批羽化約 1.4～1.7 小時
  workerSize: [6.2, 7.4],      // 新工蟻體長範圍（mm）
  matureAfter: 600,            // 新工蟻羽化 10 分鐘後才開始外出覓食
  coreWorkers: 5,              // 核心族群：缺乏照護時不會少於蟻后＋5 隻工蟻
  // 每小時消耗（滴）
  eat: { worker: { sugar: 0.2, water: 0.2 }, queen: { sugar: 0.6, water: 0.3 }, larva: { sugar: 0.5, water: 0.1, protein: 0.25 } },
  proteinBoost: 0.25,          // 有蛋白質可吃時，幼蟲發育快 25%
  storeBase: 8,                // 巢內存糧上限 = storeBase + 每隻成蟲 1 滴
  dishCapacity: 60,            // 糖水盤、飲水盤的基本容量；工蟻多了之後改成每隻 dishPerAnt 滴（見 life.js 的 dishCap）
  dishPerAnt: 2,
  load: 1,                     // 每趟搬運的量
  forageShare: 0.25,           // 最多幾成工蟻同時外出覓食（至少 1 隻）
  forageMax: 16,               // 同時外出覓食的上限：再多也只會擠在盤子旁邊
  startPerTick: 2,             // 每 10 秒最多幾隻出門：陸續出發，不會擠成一團
  tripSpeed: 6.75,             // 結算用的往返速度（mm/秒），比畫面上的步行稍慢
  drinkTicks: 1,               // 在食物旁停留的步數
  lateMax: 30,                 // 喝飽後遇到獵物的工蟻，最多晚幾次（每次 2 步）才算回到巢裡
  // 長時間沒打開：超過 2 小時後消耗與死亡風險降低
  offlineAfter: 7200, offlineEat: 0.35, offlineRisk: 0.2,
  // 缺乏照護
  larvaStarveDie: 6 * 3600,    // 幼蟲連續挨餓 6 小時後開始可能死亡
  adultStarveDie: 12 * 3600,   // 成蟲連續缺糖或缺水 12 小時後開始可能死亡
  dieChancePerHour: 0.08,
};

// ---------- 第 5 天：金幣、補購與巢（價格與適應時間都是暫定值，全部集中在這裡） ----------
export const NESTS = {
  'test-tube': { name: '試管', capacity: 40, price: 0 },
  acrylic: { name: '透明壓克力巢', capacity: 150, price: 240 },   // capacity：可容納的工蟻數，接近時產卵變慢
  plaster: { name: '仿生石膏巢', capacity: 150, price: 480 },     // 第二座巢：接在壓克力巢下方，兩座一起住
  soil: { name: '土巢', capacity: 0, price: 240 },                  // 切葉蟻的：買來是一整盒土，由工蟻自己挖
  leaf: { name: '葉巢', capacity: 0, price: 240 },               // 買來是空的，由工蟻自己縫；能住多少看縫好幾間（leafnest.js 的 leafCap）
  dark: { name: '蟻后巢', capacity: 0, price: 300 },             // 有蓋子的葉巢：給蟻后、卵、幼蟲、蛹和照顧牠們的工蟻
};
export const ECON = {
  income: { delivery: 4, egg: 8, meat: 2 }, // 每搬回 1 滴食物或水、每產下 1 顆卵、每搬回 1 份獵物的收入
  price: { sugar: 2, water: 1, worker: 20 }, // 糖水與飲水每滴、補購工蟻每隻
  adaptSeconds: 1800,                      // 補購的工蟻要適應 30 分鐘
  moveWorkers: 20,                         // 搬家門檻：已適應的工蟻數
  aid: { drops: 15, whenBelow: 5, cooldown: 3600 },  // 急難補給：盤子快空又買不起 10 滴時，每小時可免費領 15 滴
};

// ---------- 第 6 天：狩獵（麵包蟲）。都是遊戲參數，不是真實生物數據 ----------
export const HUNT = {
  mealworm: {
    name: '麵包蟲', price: 20,
    segs: 9, gap: 2, r: 1.55,       // 身體 9 節、每節間隔 2 mm、半徑 1.55 mm（全長約 19 mm）
    crawl: 3, flee: 6.5, turn: 2.4, // 平常與受驚時的爬行速度（mm/秒）、轉向速度（弧度/秒）
    radius: 5, bend: 0.5,           // 轉彎半徑（mm）、每一節最多彎多少（弧度，約 29 度）
    hp: 100, heal: 0.6,             // 體力；沒有被咬時每秒恢復
    bite: 0.5,                      // 每隻咬住的工蟻每秒造成的損耗
    holdPerGrip: 0.14,              // 每隻咬住的工蟻減少多少速度（約 7 隻就能按住）
    wriggle: 15,                    // 掙扎時身體左右擺動的速度（mm/秒）
    throwBase: 0.9, throwShare: 0.55, // 掙扎一次甩開工蟻的機率：同伴越多、牠越累，越甩不開
    kill: 0.03,                     // 被甩開時死亡的機率（族群大於 safeWorkers 才會發生）
    meat: [1, 1, 2, 2, 2, 1, 1, 1, 1],  // 每一節可以分成幾份（共 12 份）
    note: '慢慢爬，會扭動', need: 0, call: 30,
    roam: { v: 3.6, dash: 5.5, sec: 5, rest: [0.6, 2], far: [22, 55] },      // 沒被發現時：v 平常走多快、剛放進去的 sec 秒走 dash 這麼快、走到之後停幾秒、一次走多遠（mm）
  },
  // 0.13.16 的四種。rigid：身體不會彎，整隻一起轉；rs 是每一段的半徑，head 是第一段離身體中心多遠（畫圖用）
  // need：族群達到幾隻工蟻才開放（麵包蟲不限，新的一窩才有蛋白質）；call：最多叫幾隻一起來，難的多叫一些；hind 是後腿所在的那幾段
  cricket: {
    name: '蟋蟀', price: 35, note: '後腿一蹬就跳開', need: 20, call: 35, rigid: true,
    segs: 5, gap: 2.75, r: 2.5, rs: [1.9, 2.3, 2.5, 2.4, 1.8], head: 5.5, hind: [2, 3, 4],
    roam: { v: 7, dash: 13, sec: 4, rest: [0.8, 2.6], far: [24, 60] },
    crawl: 4, flee: 8, turn: 2.6, hp: 165, heal: 0.6, bite: 0.5, holdPerGrip: 0.11, throwBase: 0.8, throwShare: 0.5, kill: 0.035,
    // 跳：後腿被 hold 隻以上咬住就跳不動；reach 最短～最遠（mm），rest 兩次之間隔幾秒，tire 每跳一次少多少耐力
    jump: { hold: 3, reach: [22, 40], rest: [2.6, 5.5], tire: 0.09 },
    meat: [3, 4, 5, 5, 3],
  },
  roach: {
    name: '蟑螂', price: 45, note: '跑得快，會躲起來', need: 30, call: 40, rigid: true,
    segs: 5, gap: 2.4, r: 3, rs: [2.2, 2.8, 3, 2.7, 1.8], head: 4,
    roam: { v: 11, dash: 22, sec: 4, rest: [0.4, 1.8], far: [26, 80], wall: true },      // wall：喜歡貼著牆邊走
    crawl: 6, flee: 17, turn: 4.2, hp: 200, heal: 0.7, bite: 0.5, holdPerGrip: 0.1, throwBase: 0.8, throwShare: 0.5, kill: 0.03,
    alert: 15, hide: { stay: [7, 13], again: 14, leave: 5 },       // 躲在石頭下幾秒、隔多久才再找地方躲、被幾隻咬住就衝出來
    meat: [4, 6, 6, 5, 3],
  },
  hopper: {
    name: '蚱蜢', price: 70, note: '跳得最遠，會踢開螞蟻', need: 40, call: 45, rigid: true,
    segs: 6, gap: 3.4, r: 2.1, rs: [1.6, 2, 2.1, 2.1, 1.9, 1.5], head: 8.6, hind: [1, 2, 3],
    crawl: 3.5, flee: 7, turn: 2.2, hp: 270, heal: 0.7, bite: 0.5, holdPerGrip: 0.075, throwBase: 0.8, throwShare: 0.42, kill: 0.03,
    jump: { hold: 4, reach: [34, 62], rest: [3.5, 7], tire: 0.1, kick: 0.05 },      // kick：起跳時後腿踢到的工蟻死亡的機率
    meat: [5, 7, 7, 7, 6, 4],
  },
  spider: {
    name: '蜘蛛', price: 80, note: '會撲過來反擊', need: 60, call: 50, rigid: true,
    segs: 5, gap: 2.6, r: 2.7, rs: [2.1, 2.3, 2.6, 2.9, 1.9], head: 3,
    roam: { v: 9, dash: 17, sec: 3.5, rest: [1, 3.2], far: [24, 60] },
    crawl: 5, flee: 9, turn: 3.4, hp: 250, heal: 0.8, bite: 0.5, holdPerGrip: 0.09, throwBase: 0.85, throwShare: 0.45, kill: 0.03,
    // 反擊：前方 reach 以內、左右 arc 弧度以內的工蟻；every 隔幾秒，咬住的越多隔越久；還沒被碰過時，watch 以內的先盯著、first 以內的就撲；brave：來不到這麼多隻時，被反擊就先退開
    strike: { every: [2.3, 4.2], reach: 11, first: 9, watch: 22, arc: 1.25, lunge: 4.5, kill: 0.2, brave: 14 },
    meat: [5, 6, 7, 8, 4],
  },
  detect: 11,          // 頭部離獵物多近才會發現（mm）
  // 召集：先咬住，並在原地放出費洛蒙；附近的同伴聞到就直接圍過來。
  // 現場人手不夠時，才由一隻跑回巢裡叫人，沿路留下氣味；其他隻留在現場
  scent: { every: 1.1, life: 8, r0: 4, spread: 9, max: 70, drift: 6, reach: 85, room: 0.4 },
  // ↑ 每幾秒放一次、維持幾秒、起始半徑、每秒擴散多少、最大半徑（mm）。
  //   drift／reach：從巢口慢慢飄進巢裡，每秒幾 mm、最遠到哪裡；room：聞得到時每秒過來的機會，離巢口越遠越小
  callAfter: 12,      // 第一次咬住後，過幾秒人手還不夠就派一隻回巢
  callAgain: 14,       // 上一隻回去叫人之後，至少隔幾秒才再派一隻
  callRange: 17,       // 回巢叫人時，離多近的同伴會被叫來（mm）
  relay: 7,            // 被叫到的工蟻出門途中，會再帶上離這麼近的同伴（mm）
  // 最多幾隻一起參與：工蟻少時約六成，23 隻以上每多 4 隻多 1 隻，最多 30 隻
  share: 0.6, shareTo: 23, moreEvery: 4, maxHunters: 30,
  barFull: 48,         // 蛋白質量表到這麼多份算滿（只影響畫面）
  remindFrom: 12,      // 工蟻至少幾隻，才提醒缺蛋白質（太少時抓不到獵物）
  minAllies: 3,        // 被甩開後，身邊至少有幾隻同伴才會再上
  close: 17,           // 離獵物這麼近才開始挑咬的位置，之前先一路走過去（mm）
  plans: 6,            // 每 0.2 秒最多替幾隻找路
  patience: 20,        // 小群體連續幾秒都咬不到，就一起撤退
  giveUp: 3,           // 同伴不夠時，被甩開幾次就撤退
  spare: 20,           // 閒著的工蟻至少幾隻時，狩獵就不叫走正在縫巢、照顧卵和幼蟲的
  maxTries: 2,         // 人手不夠時最多回巢召集幾次，再不夠就放棄
  ring: [9, 13],       // 沒有空位可咬的工蟻，在離獵物這麼遠的地方圍著等（mm）
  gate: 6,             // 獵物不會停在出入口這麼近的地方（mm）
  wary: 90,            // 放棄後幾秒內不再靠近
  elbow: 2.3,          // 兩隻工蟻咬住的位置至少隔多遠（mm）
  cutSeconds: 2.5,     // 停在旁邊咬多久才能帶走一份
  pile: 24,            // 儲藏室最多堆幾份獵物；放滿後改放其他有空的房間
  safeWorkers: 8,      // 工蟻不多於這個數字時，狩獵不會造成死亡
  clampSeconds: 5, clampCooldown: 12,   // 鑷子夾住的時間與再次使用的間隔（狩獵時間）
  speeds: [1, 0.5, 0.25],
  slab: 5.5,           // 半徑這麼大的石頭，蟑螂才鑽得進去（mm）
};
export const PREY = ['mealworm', 'cricket', 'roach', 'hopper', 'spider'];
export const preyOf = (kind) => HUNT[PREY.includes(kind) ? kind : 'mealworm'];
export const preyMeat = (kind) => preyOf(kind).meat.reduce((p, q) => p + q, 0);

// ---------- 0.6.4：第二座巢。遊戲參數，全部集中在這裡 ----------
export const ANNEX = {
  scouts: 3, reports: 2,         // 先由 3 隻探路，至少 2 隻回來通知後才有工蟻搬過去住
  shareMin: 0.25, shareMax: 0.5, // 住在石膏巢的工蟻比例：40 隻時 25%，150 隻以上 50%
  shareFrom: 40, shareTo: 150,
};

// 卵、幼蟲、蛹分房照顧：卵留在蟻后旁邊，孵化後搬到幼蟲室，結繭後搬到蛹室（有石膏巢時搬到大蛹室）。
// 每一種依序考慮這些房間，前一間放滿就改放下一間有空的。
export const TEND = {
  larva: ['east', 'south'],
  pupa: ['annex', 'south', 'east'],
  pile: 18,                      // 一間最多放幾顆
  carriers: 4,                   // 同時最多幾隻在搬
  minLeft: 180,                  // 3 分鐘內就要進入下一階段的先不搬
};

// ---------- 0.9.7：葉巢。黑棘蟻把葉子拉攏，用幼蟲吐的絲縫成房間和通道 ----------
export const LEAF = {
  kinds: {
    // 沒有蓋子的葉巢：工蟻住，也放食物和獵物
    open: {
      // 每一間的半長、半寬（mm），依縫的順序；實際大小每一窩會再差一點。3 和 7 最大，也最深
      sizes: [[18, 13.5], [18, 13.5], [18, 13], [23, 18.5], [18, 13.5], [18, 13.5], [18, 13.5], [26, 20.5], [18, 13.5], [18, 13.5]],
      royal: [3, 7],
      fixed: { 1: 'store', 2: 'larder' },     // 固定用途的房間，蟻后不會搬進去
      nursery: { 4: 'pupa', 5: 'larva' },     // 縫好後放蛹和幼蟲；有蟻后巢時改放那邊
      // 每一間可以接在哪幾間後面。3 和 7 是又大又深的房間，蟻后之後會搬過去
      parents: [null, [0], [0], [1, 2], [1, 2, 3], [1, 2, 3], [3, 4, 5], [3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 7], [1, 2, 3, 4, 5, 6, 7, 8]],
    },
    // 有蓋子的蟻后巢：房間少一點、大一點。2 和 4 是蟻后的房間，1 放幼蟲、3 放蛹
    dark: {
      sizes: [[19, 14.5], [20, 15.5], [25, 20], [20, 15.5], [29, 22.5]],
      royal: [2, 4], fixed: {}, nursery: { 1: 'larva', 3: 'pupa' },
      parents: [null, [0], [0, 1], [1, 2], [1, 2, 3]],
    },
    // 切葉蟻的土巢：1、3、5、7 是蘑菇田（1 是蟻后的），2 是垃圾房，4 是兵蟻室，其他休息
    soil: {
      sizes: [[14, 11], [23, 18], [16.5, 13], [21, 16.5], [16, 12.5], [22, 17], [16, 12.5], [22, 17], [16, 12.5]],
      royal: [1, 3, 5, 7], fixed: { 0: 'hall', 2: 'waste', 4: 'guard' }, nursery: { 3: 'larva', 5: 'pupa' },
      parents: [null, [0], [0, 1], [0, 1, 2], [0, 1, 2, 3], [1, 2, 3, 4], [0, 1, 2, 3, 4, 5], [2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6, 7]],
    },
  },
  darkRoom: 0.35,                         // 蟻后巢只給照顧的工蟻住：同樣的地板只算三成五
  perWorker: 28,                          // 每隻工蟻要多少地板（mm²）
  scouts: 3,                              // 先進去看看的工蟻數
  // 縫一間要多少「工蟻分鐘」：第一間、之後每一間（以 base 這麼大的房間為準，越大越久）
  first: 100, each: 220, base: 763,
  crew: [4, 0.16, 24],                    // 多少工蟻輪流縫：4 ＋ 工蟻數 × 0.16，最多 24（決定快慢，不是畫面上站著的隻數）
  weavers: [1, 2],                        // 畫面上同時咬著幼蟲吐絲的幾隻（少～多）
  haul: [36, 7],                          // 縫第一間時：每幾隻工蟻多拖一片葉子、最多同時拖幾片（一片由 1～3 隻合力）
  tug: [24, 8],                           // 之後的房間：每幾隻工蟻多一隻從裡面拉葉子、最多幾隻
  roomsMin: 4,                            // 至少會縫幾間
  openFrom: 4,                            // 第一座葉巢縫好幾間、全群都住進來之後，才能再買別的巢
  carriers: 10,                           // 搬家時同時最多幾隻在搬卵、幼蟲、蛹
  pile: 26,                               // 一間最多放幾顆幼蟲或蛹
};

// ---------- 0.11.13：垃圾堆和屍體 ----------
export const REFUSE = {
  gap: 1.12,                     // 垃圾堆裡一件和一件隔多遠（mm），數量越多堆越大
  max: 70,                       // 垃圾堆最多畫幾件；再多就把最舊的壓到底下
  full: 50,                      // 幾件以上提醒可以清理
  loose: 40,                     // 還沒搬走的最多幾件
  husk: 3,                       // 幼蟲每吃掉幾份獵物，剩下一片外殼
  wait: { cocoon: 25, husk: 15, ant: 60 },   // 出現幾秒後才會有工蟻去搬
  carriers: 4,                   // 同時最多幾隻在搬
  giveUp: 60,                    // 走這麼久還到不了就先放下（秒）
  away: 600,                     // 離開畫面時，放這麼久的視為已經搬好（秒）
  inset: 11,                     // 垃圾堆的中心離盒壁多遠（mm）
  offGate: 17, offDish: 9,       // 離出入口、盤緣至少多遠（mm）
};

// 族群變大時，大部分工蟻多半在休息：工蟻超過這個數字後，休息時間依比例拉長，
// 同時走動的數量不會跟著無限增加（畫面看起來合理，手機負擔也不會等比例變重）
export const CALM_FROM = 45;
export const NURSES = 14;        // 每座巢大約最多幾隻待在卵堆旁（小族群為四成）

// ---------- 0.9.8：閒著的工蟻找事做（只影響畫面，不影響成長與存糧） ----------
export const CHORES = {
  share: 0.5,                    // 大約幾成的工蟻有事做，其餘休息
  queen: 5, brood: 14,           // 最多幾隻圍著蟻后、幾隻照顧卵和幼蟲
  guardFrom: 20, patrol: 5,      // 工蟻幾隻以上才有守門和巡邏；最多幾隻在外面巡邏
  feed: 0.55,                    // 兩隻一組時，幾成是互相餵食，其餘是清潔
};
