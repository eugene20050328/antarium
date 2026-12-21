// IndexedDB 存檔：目前進度、最近三份備份、隔離區
// 所有寫入都在單一交易內完成；交易失敗時舊資料保持不變。
import { DB_NAME, MAX_LOCAL_BACKUPS } from './config.js';
import { checksumOf } from './util.js';

const DB_VERSION = 1;
const S_SLOTS = 'slots';
const S_BACKUPS = 'backups';
const S_QUAR = 'quarantine';

export class ConflictError extends Error {
  constructor(msg) { super(msg); this.name = 'ConflictError'; }
}

function reqP(req) {
  return new Promise((res, rej) => {
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

function txDone(tx) {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onabort = () => rej(tx.error || new Error('交易中止'));
    tx.onerror = () => { /* 交給 onabort */ };
  });
}

export class SaveStore {
  constructor(name = DB_NAME) {
    this.name = name;
    this.db = null;
  }

  open() {
    if (this.db) return Promise.resolve(this.db);
    if (!('indexedDB' in self)) return Promise.reject(new Error('這個瀏覽器不支援 IndexedDB'));
    return new Promise((res, rej) => {
      let req;
      try { req = indexedDB.open(this.name, DB_VERSION); } catch (e) { rej(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(S_SLOTS)) db.createObjectStore(S_SLOTS);
        if (!db.objectStoreNames.contains(S_BACKUPS)) db.createObjectStore(S_BACKUPS, { keyPath: 'id', autoIncrement: true });
        if (!db.objectStoreNames.contains(S_QUAR)) db.createObjectStore(S_QUAR, { keyPath: 'id', autoIncrement: true });
      };
      req.onsuccess = () => {
        this.db = req.result;
        this.db.onversionchange = () => { this.db.close(); this.db = null; };
        res(this.db);
      };
      req.onerror = () => rej(req.error || new Error('無法開啟存檔資料庫'));
      req.onblocked = () => rej(new Error('存檔資料庫被其他視窗佔用，請關閉其他《蟻境》分頁後重試'));
    });
  }

  close() {
    if (this.db) { this.db.close(); this.db = null; }
  }

  // 讀取目前進度。回傳 { exists, save, checksumOk, raw }
  async readCurrent() {
    const db = await this.open();
    const tx = db.transaction(S_SLOTS, 'readonly');
    const rec = await reqP(tx.objectStore(S_SLOTS).get('current'));
    if (rec === undefined) return { exists: false, save: null, checksumOk: false, raw: null };
    let checksumOk = false;
    try {
      checksumOk = !!rec && typeof rec === 'object' && rec.checksum === checksumOf(rec.save);
    } catch (e) { checksumOk = false; }
    return { exists: true, save: rec && rec.save, checksumOk, raw: rec };
  }

  // 寫入目前進度。
  // expectRevision：預期資料庫裡現有的序號；null 代表預期沒有任何存檔。
  // force：只在已把舊資料放進隔離區後使用。
  // 回傳實際寫入的存檔副本（含新序號與存檔時間）。
  async writeCurrent(save, { expectRevision = undefined, force = false, now = Date.now() } = {}) {
    const db = await this.open();
    const tx = db.transaction(S_SLOTS, 'readwrite');
    const store = tx.objectStore(S_SLOTS);
    const done = txDone(tx);
    let written = null;
    let conflict = null;
    const getReq = store.get('current');
    getReq.onsuccess = () => {
      const existing = getReq.result;
      const existingRev = existing && existing.save && Number.isInteger(existing.save.revision) ? existing.save.revision : -1;
      if (!force && expectRevision !== undefined) {
        if (expectRevision === null && existing !== undefined) conflict = '已經有存檔，為避免覆蓋已停止寫入';
        else if (expectRevision !== null && existingRev !== expectRevision) conflict = '另一個視窗或分頁已更新存檔';
      }
      if (conflict) { tx.abort(); return; }
      const copy = JSON.parse(JSON.stringify(save));
      copy.revision = Math.max(existingRev, Number.isInteger(copy.revision) ? copy.revision : 0) + 1;
      copy.savedAt = now;
      written = copy;
      store.put({ save: copy, checksum: checksumOf(copy), writtenAt: now }, 'current');
    };
    try {
      await done;
    } catch (err) {
      if (conflict) throw new ConflictError(conflict);
      throw err;
    }
    return written;
  }

  // 新增備份（呼叫前應先驗證）。只保留最近 MAX_LOCAL_BACKUPS 份。
  async addBackup(save, reason, now = Date.now()) {
    const db = await this.open();
    const tx = db.transaction(S_BACKUPS, 'readwrite');
    const store = tx.objectStore(S_BACKUPS);
    const done = txDone(tx);
    const copy = JSON.parse(JSON.stringify(save));
    const rec = {
      createdAt: now,
      reason,
      colonyId: copy.colonyId,
      name: copy.colony && copy.colony.name,
      revision: copy.revision,
      gameVersion: copy.gameVersion,
      formatVersion: copy.formatVersion,
      save: copy,
      checksum: checksumOf(copy),
    };
    const addReq = store.add(rec);
    addReq.onsuccess = () => {
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const keys = keysReq.result.sort((a, b) => a - b);
        const extra = keys.length - MAX_LOCAL_BACKUPS;
        for (let i = 0; i < extra; i++) store.delete(keys[i]);
      };
    };
    await done;
    return rec;
  }

  // 最新的在前
  async listBackups() {
    const db = await this.open();
    const tx = db.transaction(S_BACKUPS, 'readonly');
    const all = await reqP(tx.objectStore(S_BACKUPS).getAll());
    return all
      .map((r) => ({ ...r, checksumOk: r.checksum === checksumOf(r.save) }))
      .sort((a, b) => b.id - a.id);
  }

  async quarantine(raw, reason, now = Date.now()) {
    const db = await this.open();
    const tx = db.transaction(S_QUAR, 'readwrite');
    const done = txDone(tx);
    tx.objectStore(S_QUAR).add({ createdAt: now, reason, raw });
    await done;
  }

  async countQuarantine() {
    const db = await this.open();
    const tx = db.transaction(S_QUAR, 'readonly');
    return reqP(tx.objectStore(S_QUAR).count());
  }

  // 只給自我測試使用
  static deleteDatabase(name) {
    return new Promise((res, rej) => {
      const req = indexedDB.deleteDatabase(name);
      req.onsuccess = () => res();
      req.onerror = () => rej(req.error);
      req.onblocked = () => res();
    });
  }
}
