// 蟻境 Antarium — 全域設定
// 每次發布新版時，APP_VERSION 必須和 sw.js 的 VERSION 一致（tools/check_build.py 會檢查）。

export const APP_VERSION = '0.5.4';
export const FORMAT_VERSION = 4;          // 存檔格式版本；結構改變才調升（v2：覓食區、存糧、生命週期；v3：金幣收支、壓克力巢、搬家；v4：狩獵、蛋白質）
export const SAVE_KIND = 'antarium-save';
export const BACKUP_KIND = 'antarium-backup';

// 部署路徑（例如 /antarium/）。資料庫以路徑區分，
// 讓同一個 github.io 網域下的測試站、履歷網站或其他專案不會共用存檔。
const DOC_BASE = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/antarium/';
export const BASE_PATH = new URL('./', DOC_BASE).pathname;
// 測試模式（網址帶 ?sandbox=w19、w20、h5 或 h24）：使用完全分開的資料庫，正式族群不受影響
const Q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('sandbox') : null;
export const SANDBOX = ['w19', 'w20', 'h5', 'h24'].includes(Q) ? Q : null;
export const DB_NAME = SANDBOX ? `antarium-sandbox::${BASE_PATH}::${SANDBOX}` : 'antarium::' + BASE_PATH;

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
      { id: 'brood', name: '蟻后與育幼室', r: [508, 38, 554, 78] },
      { id: 'east', name: '東室', r: [566, 41, 596, 75] },
      { id: 'north', name: '北室', r: [546, 12, 596, 31] },
      { id: 'south', name: '南室', r: [546, 85, 596, 104] },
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
};

// 繪圖：裝置像素比上限（降低舊手機負擔，不影響遊戲資料）
export const MAX_DPR = 2;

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
  dishCapacity: 60,            // 糖水盤、飲水盤的容量
  load: 1,                     // 每趟搬運的量
  forageShare: 0.25,           // 最多幾成工蟻同時外出覓食（至少 1 隻）
  tripSpeed: 6.75,             // 結算用的往返速度（mm/秒），比畫面上的步行稍慢
  drinkTicks: 1,               // 在食物旁停留的步數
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
    hp: 100, heal: 0.25,            // 體力；沒有被咬時每秒恢復
    bite: 0.5,                      // 每隻咬住的工蟻每秒造成的損耗
    holdPerGrip: 0.14,              // 每隻咬住的工蟻減少多少速度（約 7 隻就能按住）
    wriggle: 15,                    // 掙扎時身體左右擺動的速度（mm/秒）
    throwBase: 0.9, throwShare: 0.55, // 掙扎一次甩開工蟻的機率：同伴越多、牠越累，越甩不開
    kill: 0.03,                     // 被甩開時死亡的機率（族群大於 safeWorkers 才會發生）
    meat: [1, 1, 2, 2, 2, 1, 1, 1, 1],  // 每一節可以分成幾份（共 12 份）
  },
  detect: 11,          // 頭部離獵物多近才會發現（mm）
  callRange: 13,       // 召集時，離多近的同伴會被叫來（mm）
  perRecruiter: 5,     // 一次回巢最多召集幾隻
  share: 0.6, maxHunters: 14,   // 最多幾成工蟻參與、最多幾隻
  minAllies: 3,        // 被甩開後，身邊至少有幾隻同伴才會再上
  maxTries: 1,         // 退回巢內後再召集幾次
  wary: 90,            // 放棄後幾秒內不再靠近
  elbow: 2.3,          // 兩隻工蟻咬住的位置至少隔多遠（mm）
  cutSeconds: 2.5,     // 停在旁邊咬多久才能帶走一份
  safeWorkers: 8,      // 工蟻不多於這個數字時，狩獵不會造成死亡
  clampSeconds: 5, clampCooldown: 12,   // 鑷子夾住的時間與再次使用的間隔（狩獵時間）
  speeds: [1, 0.5, 0.25],
};
