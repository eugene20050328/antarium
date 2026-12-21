// 離線快取與更新：註冊 Service Worker、確認核心資源、提示新版本
import { APP_VERSION } from './config.js';

export function isStandalone() {
  return window.navigator.standalone === true
    || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
}

function ask(worker, msg, timeout = 5000) {
  return new Promise((res, rej) => {
    const ch = new MessageChannel();
    const t = setTimeout(() => rej(new Error('Service Worker 沒有回應')), timeout);
    ch.port1.onmessage = (e) => { clearTimeout(t); res(e.data); };
    worker.postMessage(msg, [ch.port2]);
  });
}

// status: unsupported | installing | ready | incomplete | mismatch | error
export class PWA {
  constructor({ onStatus, onUpdateReady, onUpdateFailed }) {
    this.onStatus = onStatus;
    this.onUpdateReady = onUpdateReady;
    this.onUpdateFailed = onUpdateFailed;
    this.reg = null;
    this.status = { state: 'installing', missing: [], total: 0, swVersion: null };
    this.reloadRequested = false;
    this.lastCheck = 0;
  }

  set(state, extra = {}) {
    this.status = { ...this.status, state, ...extra };
    this.onStatus(this.status);
  }

  async init() {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) {
      this.set('unsupported', { reason: window.isSecureContext ? '瀏覽器不支援 Service Worker' : '需要 HTTPS 網址才能離線' });
      return;
    }
    try {
      this.reg = await navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
    } catch (err) {
      this.set('error', { reason: '無法註冊離線功能：' + err.message });
      return;
    }
    const reg = this.reg;
    if (reg.waiting && navigator.serviceWorker.controller) this.onUpdateReady(reg.waiting);
    reg.addEventListener('updatefound', () => this.track(reg.installing));
    if (reg.installing) this.track(reg.installing);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (this.reloadRequested) { window.location.reload(); return; }
      this.refresh();
    });
    await this.refresh();
  }

  track(worker) {
    if (!worker) return;
    const isUpdate = !!navigator.serviceWorker.controller;
    if (!isUpdate) this.set('installing');
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && isUpdate) this.onUpdateReady(worker);
      else if (worker.state === 'activated' && !isUpdate) this.refresh();
      else if (worker.state === 'redundant') {
        if (isUpdate && this.reg && this.reg.waiting !== worker) this.onUpdateFailed();
        else if (!isUpdate) this.set('error', { reason: '離線資源下載失敗，請確認網路後按「重新準備」' });
      }
    });
  }

  async refresh() {
    const reg = this.reg;
    if (!reg) return this.status;
    const target = reg.active;
    if (!target) { this.set('installing'); return this.status; }
    try {
      const r = await ask(target, { type: 'STATUS' });
      if (r.version !== APP_VERSION) this.set('mismatch', { swVersion: r.version, missing: r.missing, total: r.total });
      else if (r.missing.length) this.set('incomplete', { swVersion: r.version, missing: r.missing, total: r.total });
      else this.set('ready', { swVersion: r.version, missing: [], total: r.total });
    } catch (err) {
      this.set('error', { reason: err.message });
    }
    return this.status;
  }

  async recache() {
    if (!this.reg || !this.reg.active) { await this.init(); return; }
    this.set('installing');
    try {
      const r = await ask(this.reg.active, { type: 'RECACHE' }, 30000);
      if (r.missing.length) this.set('incomplete', { missing: r.missing, total: r.total });
      else await this.refresh();
    } catch (err) {
      this.set('error', { reason: err.message });
    }
  }

  async checkForUpdate() {
    if (!this.reg) return 'no-sw';
    if (!navigator.onLine) return 'offline';
    this.lastCheck = Date.now();
    try {
      await this.reg.update();
    } catch (err) {
      return 'error';
    }
    if (this.reg.installing) return 'downloading';
    if (this.reg.waiting) return 'ready';
    return 'latest';
  }

  // 玩家已存檔並確認後才呼叫
  applyUpdate() {
    const w = this.reg && this.reg.waiting;
    if (!w) return false;
    this.reloadRequested = true;
    w.postMessage({ type: 'SKIP_WAITING' });
    setTimeout(() => window.location.reload(), 4000); // 保險：若沒有收到 controllerchange
    return true;
  }
}
