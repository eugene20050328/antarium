// 鏡頭與觸控手勢：單指拖曳、輕點選取、雙指縮放
// 鏡頭只改變觀看方式，不改變遊戲座標。
import { WORLD } from './config.js';

const T = WORLD.tube;
// 起始畫面要容納的世界範圍（試管與四周）
const O = WORLD.outworld;
// 「視角」按鈕對應的範圍：住試管時看試管與覓食區；搬家時看全部；搬完看覓食區與新巢
const FITS = {
  tube: { x0: T.x0 - 18, x1: O.x1 + 14, h: 78, y: 55 },
  move: { x0: T.wetCottonEnd - 12, x1: WORLD.acrylic.x1 + 8, h: 110, y: 58 },
  nest: { x0: O.x0 - 8, x1: WORLD.acrylic.x1 + 8, h: 110, y: 58 },
  // 接上石膏巢後，「視角」輪流看：壓克力巢 → 石膏巢 → 全部
  annex: { x0: WORLD.plaster.x0 - 12, x1: WORLD.plaster.x1 + 12, h: 122, y: 184 },
  all: { x0: O.x0 - 8, x1: WORLD.plaster.x1 + 8, h: 244, y: 122 },
};
const Z_MIN = 0.35;
const Z_MAX = 9;

export class Camera {
  constructor() {
    this.fit = FITS.tube; this.fitName = 'tube';
    this.reset();
    this.vw = 1; this.vh = 1;
    this.insetTop = 0; this.insetBottom = 0;
  }

  setViewport(w, h, insetTop = 0, insetBottom = 0) {
    this.vw = Math.max(1, w); this.vh = Math.max(1, h);
    this.insetTop = insetTop; this.insetBottom = insetBottom;
    this.clamp();
  }

  // 依目前可用寬高計算基準比例，不寫死螢幕像素
  get base() {
    const usableH = Math.max(80, this.vh - this.insetTop - this.insetBottom);
    return Math.min(this.vw / (this.fit.x1 - this.fit.x0), usableH / this.fit.h);
  }

  get scale() { return this.base * this.z; }

  // 畫面中心稍微往下，讓出上方資訊列
  get centerY() { return this.insetTop + (this.vh - this.insetTop - this.insetBottom) / 2; }

  worldToScreen(wx, wy) {
    const s = this.scale;
    return [(wx - this.cx) * s + this.vw / 2, (wy - this.cy) * s + this.centerY];
  }

  screenToWorld(sx, sy) {
    const s = this.scale;
    return [(sx - this.vw / 2) / s + this.cx, (sy - this.centerY) / s + this.cy];
  }

  zoomAt(sx, sy, factor) {
    const [wx, wy] = this.screenToWorld(sx, sy);
    this.z = Math.min(Z_MAX, Math.max(Z_MIN, this.z * factor));
    const s = this.scale;
    this.cx = wx - (sx - this.vw / 2) / s;
    this.cy = wy - (sy - this.centerY) / s;
    this.clamp();
  }

  panBy(dxScreen, dyScreen) {
    const s = this.scale;
    this.cx -= dxScreen / s;
    this.cy -= dyScreen / s;
    this.clamp();
  }

  // 要讓 1 mm 變成 px 點，倍率是多少
  zoomFor(px) { return Math.min(Z_MAX, Math.max(Z_MIN, px / this.base)); }

  reset() {
    this.cx = (this.fit.x0 + this.fit.x1) / 2;
    this.cy = this.fit.y;
    this.z = 1;
  }

  // 葉巢會越縫越大，範圍由外面算好傳進來
  setBox(name, box, keep = false) {
    const same = this.fitName === name && FITS[name] && Object.keys(box).every((k) => FITS[name][k] === box[k]); FITS[name] = box; if (same) return;
    this.fitName = null; this.setFit(name, keep);
  }

  // 只移動鏡頭、不換基準：用來在幾個固定視角之間切換。可以給名稱或範圍
  show(name) {
    const F = typeof name === 'string' ? FITS[name] : name; if (!F) return;
    const usableH = Math.max(80, this.vh - this.insetTop - this.insetBottom);
    this.z = Math.min(this.vw / (F.x1 - F.x0), usableH / F.h) / this.base;
    this.cx = (F.x0 + F.x1) / 2; this.cy = F.y;
    this.clamp();
  }

  // 換場景的基準範圍；keep = true 時畫面上的大小與位置不變，只換之後「視角」回到哪裡
  setFit(name, keep = false) {
    if (!FITS[name] || this.fitName === name) return;
    const s = this.scale;
    this.fit = FITS[name]; this.fitName = name;
    if (keep) { this.z = s / this.base; this.clamp(); }
  }

  // 桌上東西擺到哪裡，鏡頭就能看到哪裡（mm）
  setReach(box) { this.reach = box; this.clamp(); }

  clamp() {
    if (!Number.isFinite(this.z)) this.z = 1;
    this.z = Math.min(Z_MAX, Math.max(Z_MIN, this.z));
    this.cx = Math.min((this.reach ? Math.max(WORLD.w, this.reach[2]) : WORLD.w) + 40, Math.max((this.reach ? Math.min(0, this.reach[0]) : 0) - 40, Number.isFinite(this.cx) ? this.cx : 290));
    this.cy = Math.min((this.reach ? Math.max(WORLD.h, this.reach[3]) : WORLD.h) + 60, Math.max(-60 + (this.reach ? Math.min(this.top || 0, this.reach[1]) : this.top || 0), Number.isFinite(this.cy) ? this.cy : 55));
  }

  getState() { return { cx: Math.round(this.cx * 100) / 100, cy: Math.round(this.cy * 100) / 100, z: Math.round(this.z * 1000) / 1000 }; }

  setState(v) {
    if (!v) return;
    if (Number.isFinite(v.cx)) this.cx = v.cx;
    if (Number.isFinite(v.cy)) this.cy = v.cy;
    if (Number.isFinite(v.z)) this.z = v.z;
    this.clamp();
  }
}

const TAP_SLOP = 9;       // CSS 像素：超過就算拖曳
const TAP_MAX_MS = 600;

export class Gestures {
  constructor(el, camera, { onTap, onChange, isBlocked, onGrab, onDrag, onDrop }) {
    this.onGrab = onGrab || (() => false); this.onDrag = onDrag; this.onDrop = onDrop; this.held = false;      // 擺放模式：手指按在巢上是拿起來，不是移動畫面
    this.el = el;
    this.cam = camera;
    this.onTap = onTap;
    this.onChange = onChange;
    this.isBlocked = isBlocked || (() => false);
    this.pts = new Map();
    this.snapshot = null;   // 手勢開始時的鏡頭，用來取消誤拖
    this.tap = null;
    this.pinch = null;
    this.last = null;

    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', () => this.cancel(true));
    el.addEventListener('lostpointercapture', (e) => { if (this.pts.has(e.pointerId)) this.up(e); });
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.isBlocked()) return;
      const r = el.getBoundingClientRect();
      this.cam.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * 0.0015));
      this.onChange();
    }, { passive: false });
  }

  local(e) {
    const r = this.el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  down(e) {
    if (this.isBlocked()) return;
    e.preventDefault();
    try { this.el.setPointerCapture(e.pointerId); } catch (_) { /* 舊瀏覽器 */ }
    const p = this.local(e);
    if (this.pts.size === 0) this.snapshot = this.cam.getState();
    this.pts.set(e.pointerId, p);
    if (this.pts.size === 1) {
      this.tap = { x: p.x, y: p.y, t: performance.now(), id: e.pointerId };
      this.last = p;
      this.pinch = null; this.held = !!this.onGrab(p.x, p.y); if (this.held) this.tap = null;
    } else if (this.pts.size === 2) {
      if (this.held) { this.held = false; this.onDrop(true); }
      this.tap = null;
      this.startPinch();
    } else {
      this.tap = null;
    }
  }

  startPinch() {
    const [a, b] = [...this.pts.values()];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const dist = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
    const [wx, wy] = this.cam.screenToWorld(mid.x, mid.y);
    this.pinch = { dist, z: this.cam.z, wx, wy };
  }

  move(e) {
    if (!this.pts.has(e.pointerId)) return;
    if (this.isBlocked()) { this.cancel(true); return; }
    e.preventDefault();
    const p = this.local(e);
    this.pts.set(e.pointerId, p);
    if (this.held) { this.onDrag(p.x, p.y); this.last = p; return; }
    if (this.pts.size === 1) {
      if (this.tap && Math.hypot(p.x - this.tap.x, p.y - this.tap.y) > TAP_SLOP) this.tap = null;
      if (!this.tap) {
        const prev = this.last || p;
        this.cam.panBy(p.x - prev.x, p.y - prev.y);
        this.onChange();
      }
      this.last = p;
    } else if (this.pts.size === 2 && this.pinch) {
      const [a, b] = [...this.pts.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const dist = Math.max(10, Math.hypot(a.x - b.x, a.y - b.y));
      this.cam.z = this.pinch.z * (dist / this.pinch.dist);
      this.cam.clamp();
      const s = this.cam.scale;
      this.cam.cx = this.pinch.wx - (mid.x - this.cam.vw / 2) / s;
      this.cam.cy = this.pinch.wy - (mid.y - this.cam.centerY) / s;
      this.cam.clamp();
      this.onChange();
    }
  }

  up(e) {
    if (!this.pts.has(e.pointerId)) return;
    const p = this.local(e);
    const tap = this.tap;
    this.pts.delete(e.pointerId);
    if (this.held) { this.held = false; this.last = null; this.snapshot = null; this.onDrop(false); return; }
    if (tap && tap.id === e.pointerId && this.pts.size === 0
      && performance.now() - tap.t < TAP_MAX_MS
      && Math.hypot(p.x - tap.x, p.y - tap.y) <= TAP_SLOP
      && !this.isBlocked()) {
      this.onTap(p.x, p.y);
    }
    this.tap = null;
    if (this.pts.size === 1) {
      // 雙指放開一指：改回單指拖曳，以剩下手指的位置為起點
      this.last = [...this.pts.values()][0];
      this.pinch = null;
    } else if (this.pts.size === 0) {
      this.pinch = null;
      this.snapshot = null;
      this.onChange(true);
    }
  }

  // 取消進行中的手勢；revert = true 時把鏡頭還原到手勢開始前
  cancel(revert) {
    if (this.held) { this.held = false; this.onDrop(true); }
    if (this.pts.size === 0 && !this.snapshot) return;
    for (const id of this.pts.keys()) {
      try { this.el.releasePointerCapture(id); } catch (_) { /* 已釋放 */ }
    }
    if (revert && this.snapshot) this.cam.setState(this.snapshot);
    this.pts.clear();
    this.tap = null; this.pinch = null; this.snapshot = null; this.last = null;
    this.onChange(true);
  }
}
