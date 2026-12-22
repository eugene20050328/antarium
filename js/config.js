// 蟻境 Antarium — 全域設定
// 每次發布新版時，APP_VERSION 必須和 sw.js 的 VERSION 一致（tools/check_build.py 會檢查）。

export const APP_VERSION = '0.2.0';
export const FORMAT_VERSION = 1;          // 存檔格式版本；結構改變才調升
export const SAVE_KIND = 'antarium-save';
export const BACKUP_KIND = 'antarium-backup';

// 部署路徑（例如 /antarium/）。資料庫以路徑區分，
// 讓同一個 github.io 網域下的測試站、履歷網站或其他專案不會共用存檔。
const DOC_BASE = typeof document !== 'undefined' ? document.baseURI : 'http://localhost/antarium/';
export const BASE_PATH = new URL('./', DOC_BASE).pathname;
export const DB_NAME = 'antarium::' + BASE_PATH;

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
};
