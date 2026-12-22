// Canvas 2D 繪圖：房間、桌面、試管、螞蟻
// 不動的背景（房間、桌面、試管後半）與前景（棉塞、玻璃反光）畫在離屏畫布上，
// 只有鏡頭或畫面尺寸改變時才重畫；每一幀只重畫螞蟻。
// 試管的濕棉、棉塞位置與可走區域都來自同一份設定（config.js 的 WORLD.tube → geometry.js）。
import { WORLD, MAX_DPR } from './config.js';
import { seededRandom } from './util.js';
import { bodyCircles, bodyOutside, ANT_SHAPE } from './geometry.js';

const T = WORLD.tube;
const R_OUT = T.r + T.glass;

function makeLayer(alpha) {
  const c = document.createElement('canvas');
  return { c, ctx: c.getContext('2d', { alpha }), key: '' };
}

export class Renderer {
  constructor(canvas, camera) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cam = camera;
    this.dpr = 1;
    this.grain = makeGrain();
    this.fibers = makeFibers();
    this.back = makeLayer(false);
    this.front = makeLayer(true);
  }

  resize(w, h) {
    this.dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const W = Math.round(w * this.dpr); const H = Math.round(h * this.dpr);
    this.cv.width = W; this.cv.height = H;
    this.cv.style.width = w + 'px';
    this.cv.style.height = h + 'px';
    for (const L of [this.back, this.front]) { L.c.width = W; L.c.height = H; L.key = ''; }
  }

  worldTransform(ctx) {
    const s = this.cam.scale;
    const [ox, oy] = this.cam.worldToScreen(0, 0);
    ctx.setTransform(this.dpr * s, 0, 0, this.dpr * s, this.dpr * ox, this.dpr * oy);
  }

  // 鏡頭沒變就沿用上次的背景與前景
  ensureLayers() {
    const c = this.cam;
    const key = `${this.cv.width}x${this.cv.height}|${c.cx.toFixed(3)},${c.cy.toFixed(3)},${c.scale.toFixed(4)}`;
    if (this.back.key === key) return;
    const s = c.scale;
    const b = this.back.ctx;
    b.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    drawRoom(b, c.vw, c.vh);
    this.worldTransform(b);
    drawDesk(b, this.grain, s);
    drawTubeBack(b, s, this.fibers, this.dpr);
    const f = this.front.ctx;
    f.setTransform(1, 0, 0, 1, 0, 0);
    f.clearRect(0, 0, this.front.c.width, this.front.c.height);
    this.worldTransform(f);
    drawTubeFront(f, s, this.fibers);
    this.back.key = key; this.front.key = key;
  }

  // state：{ save, selectedId, sim, debugNav }
  draw(state) {
    const { ctx, cam } = this;
    const s = cam.scale;
    this.ensureLayers();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.back.c, 0, 0);
    const sim = state && state.sim;
    if (state && state.save) {
      this.worldTransform(ctx);
      const sel = state.selectedId;
      // 蟻后先畫，工蟻疊在上面
      const ants = state.save.colony.ants;
      for (const a of ants) if (a.caste === 'queen') drawAnt(ctx, a, s, a.id === sel, sim && sim.pose(a.id));
      for (const a of ants) if (a.caste !== 'queen') drawAnt(ctx, a, s, a.id === sel, sim && sim.pose(a.id));
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.front.c, 0, 0);

    if (state && state.debugNav && sim) this.drawDebug(state);

    // 選取標示（畫面座標，線寬固定）
    if (state && state.save && state.selectedId) {
      const a = state.save.colony.ants.find((x) => x.id === state.selectedId);
      if (a) {
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const p = sim && sim.pose(a.id);
        const mx = p ? (a.x + p.gx) / 2 : a.x; const my = p ? (a.y + p.gy) / 2 : a.y;
        const [sx, sy] = cam.worldToScreen(mx, my);
        const rr = Math.max(22, a.size * 0.72 * s);
        ctx.strokeStyle = 'rgba(255, 214, 120, 0.95)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.arc(sx, sy, rr, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  // 開發驗收用：可走區域、路線、身體檢查圓（綠色 = 在範圍內，紅色 = 穿牆）
  drawDebug(state) {
    const { ctx } = this;
    const sim = state.sim; const s = this.cam.scale;
    this.worldTransform(ctx);
    ctx.lineWidth = 1.5 / s;
    ctx.strokeStyle = 'rgba(80,220,255,0.95)';
    ctx.setLineDash([4 / s, 3 / s]);
    for (const r of sim.geom.regions) {
      ctx.beginPath();
      r.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath(); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const a of state.save.colony.ants) {
      const ag = sim.agents.get(a.id);
      if (!ag) continue;
      if (ag.mode === 'walk' && ag.poly) {
        ctx.strokeStyle = 'rgba(255,230,120,0.8)';
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        for (let i = ag.seg + 1; i < ag.poly.length; i++) ctx.lineTo(ag.poly[i][0], ag.poly[i][1]);
        ctx.stroke();
      }
      const circles = bodyCircles(a, a.a, sim.backFn(ag), ag.plan);
      const bad = new Set(bodyOutside(sim.geom, circles));
      for (const c of circles) {
        ctx.strokeStyle = bad.has(c.id) ? 'rgba(255,60,60,1)' : 'rgba(90,255,140,0.9)';
        ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }

  // 依畫面距離找最近的個體；熱區半徑至少 22 CSS 像素（直徑 44）
  hitTest(sx, sy, save, sim) {
    if (!save) return null;
    const s = this.cam.scale;
    const [wx, wy] = this.cam.screenToWorld(sx, sy);
    let best = null; let bestD = Infinity;
    for (const a of save.colony.ants) {
      const p = sim && sim.pose(a.id);
      const mx = p ? (a.x + p.gx) / 2 : a.x; const my = p ? (a.y + p.gy) / 2 : a.y;
      const d = Math.hypot(mx - wx, my - wy) * s;
      const lim = Math.max(22, a.size * 0.6 * s);
      if (d <= lim && d < bestD) { best = a; bestD = d; }
    }
    return best;
  }
}

// ---------- 房間（畫面座標，靜態） ----------
function drawRoom(ctx, w, h) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#2b241d');
  g.addColorStop(1, '#14110d');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}

// ---------- 桌面 ----------
function makeGrain() {
  const rnd = seededRandom('antarium-desk');
  const lines = [];
  for (let i = 0; i < 70; i++) {
    const y = rnd() * WORLD.h;
    const amp = 1 + rnd() * 4;
    const freq = 0.004 + rnd() * 0.01;
    const ph = rnd() * 6.28;
    const dark = rnd() < 0.7;
    lines.push({ y, amp, freq, ph, w: 0.4 + rnd() * 1.4, alpha: 0.05 + rnd() * 0.12, dark });
  }
  const knots = [];
  for (let i = 0; i < 3; i++) knots.push({ x: 60 + rnd() * 520, y: 40 + rnd() * 320, r: 4 + rnd() * 5 });
  return { lines, knots };
}

function drawDesk(ctx, grain, s) {
  const W = WORLD.w; const H = WORLD.h;

  // 牆面（桌子後方）
  const wall = ctx.createLinearGradient(0, -260, 0, 0);
  wall.addColorStop(0, '#1e1914');
  wall.addColorStop(1, '#4a3f33');
  ctx.fillStyle = wall;
  ctx.fillRect(-400, -260, W + 800, 260);
  // 檯燈打在牆上的光
  const wl = ctx.createRadialGradient((T.x0 + T.x1) / 2 + 20, -8, 4, (T.x0 + T.x1) / 2 + 20, -8, 150);
  wl.addColorStop(0, 'rgba(255,225,175,0.28)');
  wl.addColorStop(1, 'rgba(255,225,175,0)');
  ctx.fillStyle = wl;
  ctx.fillRect(-400, -260, W + 800, 260);
  // 牆面細紋（灰泥）
  ctx.strokeStyle = 'rgba(255,240,220,0.035)';
  ctx.lineWidth = 0.6;
  for (let y = -250; y < 0; y += 9) { ctx.beginPath(); ctx.moveTo(-400, y); ctx.lineTo(W + 400, y + 3); ctx.stroke(); }
  // 牆角陰影
  const ao = ctx.createLinearGradient(0, -10, 0, 0);
  ao.addColorStop(0, 'rgba(0,0,0,0)');
  ao.addColorStop(1, 'rgba(0,0,0,0.45)');
  ctx.fillStyle = ao;
  ctx.fillRect(-400, -10, W + 800, 10);

  // 桌子在地面上的陰影
  const fl = ctx.createLinearGradient(0, H, 0, H + 70);
  fl.addColorStop(0, 'rgba(0,0,0,0.55)');
  fl.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = fl;
  ctx.fillRect(-10, H + 10, W + 20, 70);

  // 桌面
  const top = ctx.createLinearGradient(0, 0, 0, H);
  top.addColorStop(0, '#7a4d2b');
  top.addColorStop(0.5, '#8d5c35');
  top.addColorStop(1, '#7f5230');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, H);

  // 木紋
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  for (const L of grain.lines) {
    ctx.strokeStyle = L.dark ? `rgba(40,20,8,${L.alpha})` : `rgba(255,220,170,${L.alpha * 0.6})`;
    ctx.lineWidth = L.w;
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const y = L.y + Math.sin(x * L.freq + L.ph) * L.amp;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (const k of grain.knots) {
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = `rgba(45,22,8,${0.12 - i * 0.02})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.ellipse(k.x, k.y, k.r * 2.4 + i * 3, k.r + i * 1.6, 0, 0, Math.PI * 2); ctx.stroke();
    }
  }
  // 拼板縫
  ctx.strokeStyle = 'rgba(30,14,5,0.35)';
  ctx.lineWidth = 0.8;
  for (const y of [140, 280]) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  // 檯燈光暈
  const lx = (T.x0 + T.x1) / 2 + 20; const ly = T.cy + 15;
  const light = ctx.createRadialGradient(lx, ly, 10, lx, ly, 260);
  light.addColorStop(0, 'rgba(255,236,200,0.30)');
  light.addColorStop(0.5, 'rgba(255,220,170,0.10)');
  light.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, W, H);
  // 桌面靠牆處較暗（牆角的環境光遮蔽）
  const deskAo = ctx.createLinearGradient(0, 0, 0, 16);
  deskAo.addColorStop(0, 'rgba(20,8,0,0.45)');
  deskAo.addColorStop(1, 'rgba(20,8,0,0)');
  ctx.fillStyle = deskAo;
  ctx.fillRect(0, 0, W, 16);
  // 四角變暗
  const vig = ctx.createRadialGradient(W / 2, H / 2, 120, W / 2, H / 2, 420);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.38)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // 桌緣（正面厚度）
  const edge = ctx.createLinearGradient(0, H, 0, H + 12);
  edge.addColorStop(0, '#5c3a21');
  edge.addColorStop(0.25, '#6e4627');
  edge.addColorStop(1, '#3a2414');
  ctx.fillStyle = edge;
  ctx.fillRect(0, H, W, 12);
  ctx.fillStyle = 'rgba(255,210,160,0.18)';
  ctx.fillRect(0, H, W, 0.8);
}

// ---------- 試管 ----------
function capsulePath(ctx, x0, x1, cy, r) {
  ctx.beginPath();
  ctx.moveTo(x1, cy - r);
  ctx.lineTo(x0, cy - r);
  ctx.arc(x0, cy, r, -Math.PI / 2, Math.PI / 2, true);
  ctx.lineTo(x1, cy + r);
  ctx.closePath();
}

function makeFibers() {
  const rnd = seededRandom('antarium-cotton');
  const wet = []; const plug = [];
  for (let i = 0; i < 60; i++) {
    wet.push({ x: T.waterEnd + rnd() * (T.wetCottonEnd - T.waterEnd), y: T.cy + (rnd() * 2 - 1) * (T.r - 1.5), r: 1.6 + rnd() * 2.8, l: rnd() });
  }
  for (let i = 0; i < 80; i++) {
    plug.push({ x: T.plugStart + rnd() * (T.x1 + 9 - T.plugStart), y: T.cy + (rnd() * 2 - 1) * (T.r - 1), r: 1.8 + rnd() * 3.2, l: rnd() });
  }
  return { wet, plug };
}

function drawTubeBack(ctx, s, fibers, dpr) {
  // 投影：把形狀畫在畫面外，只讓陰影落在桌上（陰影位移以畫布像素計算）
  ctx.save();
  const OFF = 4000 / s;
  ctx.shadowColor = 'rgba(20,10,0,0.32)';
  ctx.shadowBlur = Math.min(60, 6 * s * dpr);
  ctx.shadowOffsetX = (OFF + 1.5) * s * dpr;
  ctx.shadowOffsetY = 7.5 * s * dpr;
  ctx.fillStyle = '#000';
  capsulePath(ctx, T.x0 - OFF, T.x1 - OFF, T.cy, R_OUT * 0.92);
  ctx.fill();
  ctx.restore();

  // 透過玻璃看到的桌面（稍微變冷、變亮）
  ctx.save();
  capsulePath(ctx, T.x0, T.x1, T.cy, R_OUT);
  ctx.clip();
  ctx.fillStyle = 'rgba(205,225,230,0.16)';
  ctx.fillRect(T.x0 - R_OUT, T.cy - R_OUT, T.x1 - T.x0 + 2 * R_OUT, 2 * R_OUT);

  // 內部底面的弧形陰影（圓柱感）
  const inner = ctx.createLinearGradient(0, T.cy - T.r, 0, T.cy + T.r);
  inner.addColorStop(0, 'rgba(0,0,0,0.12)');
  inner.addColorStop(0.3, 'rgba(255,255,255,0.04)');
  inner.addColorStop(0.75, 'rgba(0,0,0,0.02)');
  inner.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = inner;
  ctx.fillRect(T.x0 - T.r, T.cy - T.r, T.x1 - T.x0 + T.r, 2 * T.r);

  // 水
  const water = ctx.createLinearGradient(0, T.cy - T.r, 0, T.cy + T.r);
  water.addColorStop(0, 'rgba(70,140,175,0.75)');
  water.addColorStop(0.45, 'rgba(120,190,215,0.62)');
  water.addColorStop(1, 'rgba(40,105,140,0.8)');
  ctx.fillStyle = water;
  ctx.beginPath();
  ctx.moveTo(T.x0, T.cy - T.r);
  ctx.lineTo(T.waterEnd - 1.5, T.cy - T.r);
  ctx.quadraticCurveTo(T.waterEnd + 2.5, T.cy, T.waterEnd - 1.5, T.cy + T.r);
  ctx.lineTo(T.x0, T.cy + T.r);
  ctx.arc(T.x0, T.cy, T.r, Math.PI / 2, -Math.PI / 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(T.x0, T.cy - T.r * 0.55, T.waterEnd - T.x0 - 3, 1.1);

  // 濕棉（吸水，偏灰藍）
  ctx.fillStyle = 'rgba(200,214,222,0.95)';
  ctx.fillRect(T.waterEnd - 1, T.cy - T.r, T.wetCottonEnd - T.waterEnd + 1, 2 * T.r);
  for (const f of fibers.wet) {
    const c = 170 + Math.round(f.l * 60);
    ctx.fillStyle = `rgba(${c - 12},${c},${c + 10},0.75)`;
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
  }
  // 濕棉與乾燥區的交界
  ctx.fillStyle = 'rgba(120,150,170,0.25)';
  ctx.fillRect(T.wetCottonEnd - 1.2, T.cy - T.r, 1.4, 2 * T.r);
  ctx.restore();
}

function drawTubeFront(ctx, s, fibers) {
  // 乾棉塞（伸出管口）
  ctx.save();
  ctx.beginPath();
  ctx.rect(T.plugStart, T.cy - T.r, T.x1 - T.plugStart, 2 * T.r);
  ctx.ellipse(T.x1 + 3, T.cy, 7, T.r + 1.2, 0, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = '#e9e4da';
  ctx.fillRect(T.plugStart, T.cy - T.r - 2, T.x1 + 12 - T.plugStart, 2 * T.r + 4);
  for (const f of fibers.plug) {
    const c = 205 + Math.round(f.l * 50);
    ctx.fillStyle = `rgba(${c},${c - 4},${c - 12},0.9)`;
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill();
  }
  const sh = ctx.createLinearGradient(0, T.cy - T.r, 0, T.cy + T.r);
  sh.addColorStop(0, 'rgba(0,0,0,0.10)');
  sh.addColorStop(0.4, 'rgba(255,255,255,0.10)');
  sh.addColorStop(1, 'rgba(60,40,20,0.28)');
  ctx.fillStyle = sh;
  ctx.fillRect(T.plugStart, T.cy - T.r - 2, T.x1 + 12 - T.plugStart, 2 * T.r + 4);
  ctx.restore();

  // 玻璃管壁
  const lw = T.glass;
  ctx.lineWidth = lw;
  const wallG = ctx.createLinearGradient(0, T.cy - R_OUT, 0, T.cy + R_OUT);
  wallG.addColorStop(0, 'rgba(235,248,252,0.75)');
  wallG.addColorStop(0.5, 'rgba(200,225,232,0.25)');
  wallG.addColorStop(1, 'rgba(150,180,190,0.7)');
  ctx.strokeStyle = wallG;
  capsulePath(ctx, T.x0, T.x1, T.cy, T.r + lw / 2);
  ctx.stroke();

  // 管口唇緣
  ctx.strokeStyle = 'rgba(225,242,248,0.85)';
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.ellipse(T.x1, T.cy, 1.8, R_OUT + 0.3, 0, 0, Math.PI * 2); ctx.stroke();

  // 反光
  ctx.save();
  capsulePath(ctx, T.x0, T.x1, T.cy, R_OUT);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  roundRect(ctx, T.x0 + 2, T.cy - R_OUT * 0.66, T.x1 - T.x0 - 8, 1.6, 0.8);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  roundRect(ctx, T.x0 + 6, T.cy - R_OUT * 0.46, T.x1 - T.x0 - 20, 2.6, 1.3);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  roundRect(ctx, T.x0 + 10, T.cy + R_OUT * 0.62, T.x1 - T.x0 - 30, 1.0, 0.5);
  ctx.fill();
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}


// ---------- 螞蟻 ----------
// 半寫實：頭、胸、腹三段，六足三腳交替步態，膝狀觸角。
// 前半身（胸、頭）跟著頭的方向；腹部位置與方向來自移動模擬（沿走過的路線，身體可彎）。
// 步態相位依走過的距離推進，所以縮放或幀率不同時，腳步和移動距離仍一致。
const BODY = '#15110d';
const LEG = '#1c1711';
// 足：[成對編號, 基部 x, 基部 y, 足端 x, 足端 y]（以體長為單位，y 取正側）
const LEGS = [
  [0, 0.2, 0.05, 0.42, 0.27],
  [1, 0.13, 0.06, 0.06, 0.35],
  [2, 0.06, 0.055, -0.24, 0.32],
];

const frac = (v) => v - Math.floor(v);

export function drawAnt(ctx, a, s, selected, pose) {
  const L = a.size;
  const q = a.caste === 'queen';
  const S = ANT_SHAPE[q ? 'queen' : 'worker'];
  const gx = pose ? pose.gx : a.x - Math.cos(a.a) * S.gaster.c * L;
  const gy = pose ? pose.gy : a.y - Math.sin(a.a) * S.gaster.c * L;
  const ga = pose ? pose.ga : a.a;
  const gait = pose ? pose.gait : 0.2;
  const ap = pose ? pose.antPhase : 0;
  const grx = S.gaster.rx * L; const gry = S.gaster.ry * L;

  // 遠景簡化：螢幕上小於 9 像素時只畫輪廓（資料不變）
  if (L * s < 9) {
    ctx.fillStyle = BODY;
    ctx.save(); ctx.translate(gx, gy); ctx.rotate(ga);
    ctx.beginPath(); ctx.ellipse(0, 0, grx, gry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.a);
    ctx.beginPath(); ctx.ellipse(0.24 * L, 0, 0.24 * L, 0.09 * L, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 陰影
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.save(); ctx.translate(gx + 0.35, gy + 0.55); ctx.rotate(ga);
  ctx.beginPath(); ctx.ellipse(0, 0, grx * 1.05, gry * 1.05, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  ctx.save(); ctx.translate(a.x + 0.35, a.y + 0.55); ctx.rotate(a.a);
  ctx.beginPath(); ctx.ellipse(0.2 * L, 0, 0.25 * L, 0.1 * L, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore();

  // 足（在胸部座標系）
  ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.a);
  drawLegs(ctx, L, q, gait);
  ctx.restore();

  // 腹部
  ctx.save(); ctx.translate(gx, gy); ctx.rotate(ga);
  drawGaster(ctx, L, q, grx, gry, selected, s);
  ctx.restore();

  // 腹柄、胸、頭、觸角
  ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.a);
  drawFront(ctx, L, q, ap, S);
  ctx.restore();
}

function drawLegs(ctx, L, q, gait) {
  const stride = 0.2 * L;
  const reach = q ? 0.88 : 1;
  for (const side of [-1, 1]) {
    for (const [pair, bx, by, tx, ty] of LEGS) {
      // 三腳交替：左前、右中、左後一組；右前、左中、右後一組
      const groupA = (side < 0 && pair !== 1) || (side > 0 && pair === 1);
      const u = frac(gait + (groupA ? 0 : 0.5));
      let dx; let lift;
      if (u < 0.55) { const t = u / 0.55; dx = stride * (0.5 - t); lift = 0; } else { const t = (u - 0.55) / 0.45; dx = stride * (-0.5 + t); lift = Math.sin(Math.PI * t); }
      const B = [bx * L, side * by * L];
      const P = [tx * L * reach + dx, side * (ty * L * reach - lift * 0.035 * L)];
      const kneeOut = (pair === 0 ? 0.02 : pair === 2 ? -0.03 : 0) * L;
      const K = [B[0] + (P[0] - B[0]) * 0.42 + kneeOut, B[1] + (P[1] - B[1]) * 0.42 + side * (0.075 - 0.025 * lift) * L];
      ctx.strokeStyle = LEG;
      ctx.lineWidth = 0.05 * L;
      ctx.beginPath(); ctx.moveTo(B[0], B[1]); ctx.lineTo(K[0], K[1]); ctx.stroke();
      ctx.lineWidth = 0.034 * L;
      ctx.beginPath(); ctx.moveTo(K[0], K[1]); ctx.lineTo(P[0], P[1]); ctx.stroke();
      // 跗節
      const vx = P[0] - K[0]; const vy = P[1] - K[1]; const vl = Math.hypot(vx, vy) || 1;
      ctx.lineWidth = 0.018 * L;
      ctx.beginPath(); ctx.moveTo(P[0], P[1]); ctx.lineTo(P[0] + (vx / vl) * 0.07 * L, P[1] + (vy / vl) * 0.07 * L); ctx.stroke();
    }
  }
}

function drawGaster(ctx, L, q, rx, ry, selected, s) {
  // 黑棘蟻腹部有金色短毛，看起來帶金屬光澤
  const g = ctx.createRadialGradient(rx * 0.2, -ry * 0.35, ry * 0.08, 0, 0, rx * 1.1);
  g.addColorStop(0, '#9a7a40');
  g.addColorStop(0.3, '#4a3a22');
  g.addColorStop(0.7, '#1e1810');
  g.addColorStop(1, BODY);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
  // 腹節
  ctx.strokeStyle = 'rgba(0,0,0,0.45)';
  ctx.lineWidth = 0.012 * L;
  for (const k of [0.35, -0.1, -0.5]) {
    ctx.beginPath(); ctx.arc(rx * k - ry * 1.15, 0, ry * 1.2, -0.72, 0.72); ctx.stroke();
  }
  // 輪廓微光
  ctx.strokeStyle = 'rgba(210,180,120,0.18)';
  ctx.lineWidth = 0.012 * L;
  ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, -2.4, -0.4); ctx.stroke();
  if (selected) {
    ctx.strokeStyle = 'rgba(255,214,120,0.6)';
    ctx.lineWidth = Math.max(0.3, 1.2 / s);
    ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.stroke();
  }
}

function drawFront(ctx, L, q, ap, S) {
  const th = S.thorax; const hd = S.head;
  // 腹柄與一對向後彎的鉤刺（黑棘蟻的特徵）
  ctx.fillStyle = BODY;
  ctx.beginPath(); ctx.ellipse(0, 0, 0.045 * L, 0.06 * L, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = BODY;
  ctx.lineWidth = 0.026 * L;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, side * 0.04 * L);
    ctx.quadraticCurveTo(-0.01 * L, side * 0.17 * L, -0.12 * L, side * 0.16 * L);
    ctx.stroke();
  }
  // 胸部，前胸與並胸腹節各有一對短刺
  const tx = th.c * L; const trx = th.rx * L; const my = th.ry * L;
  const tg = ctx.createLinearGradient(0, -my, 0, my);
  tg.addColorStop(0, '#3e3329');
  tg.addColorStop(0.45, BODY);
  tg.addColorStop(1, '#0e0a07');
  ctx.fillStyle = tg;
  ctx.beginPath();
  // 前寬後窄的胸部輪廓
  ctx.moveTo(tx - trx, 0);
  ctx.bezierCurveTo(tx - trx, -my * 0.9, tx + trx * 0.2, -my * 1.15, tx + trx, -my * 0.55);
  ctx.quadraticCurveTo(tx + trx * 1.12, 0, tx + trx, my * 0.55);
  ctx.bezierCurveTo(tx + trx * 0.2, my * 1.15, tx - trx, my * 0.9, tx - trx, 0);
  ctx.fill();
  ctx.strokeStyle = BODY;
  ctx.lineWidth = 0.022 * L;
  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(tx + trx * 0.75, side * my * 0.7); ctx.lineTo(tx + trx * 1.15, side * my * 1.45); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(tx - trx * 0.75, side * my * 0.6); ctx.lineTo(tx - trx * 1.05, side * my * 1.3); ctx.stroke();
  }
  if (q) {
    // 蟻后脫翅後留下的翅痕
    ctx.fillStyle = 'rgba(160,135,95,0.55)';
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(tx, side * my * 0.75, 0.03 * L, 0.018 * L, 0, 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.strokeStyle = 'rgba(210,180,120,0.15)';
  ctx.lineWidth = 0.01 * L;
  ctx.beginPath(); ctx.ellipse(tx, 0, trx, my, 0, -2.6, -0.5); ctx.stroke();

  // 頭：後緣較寬、前端較窄
  const hx = hd.c * L; const hrx = hd.rx * L; const hry = hd.ry * L;
  const hg = ctx.createRadialGradient(hx + hrx * 0.2, -hry * 0.3, 0.01 * L, hx, 0, hrx * 1.3);
  hg.addColorStop(0, '#4e4234');
  hg.addColorStop(1, BODY);
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.moveTo(hx - hrx, 0);
  ctx.bezierCurveTo(hx - hrx, -hry * 1.15, hx + hrx * 0.6, -hry * 1.1, hx + hrx, -hry * 0.35);
  ctx.lineTo(hx + hrx, hry * 0.35);
  ctx.bezierCurveTo(hx + hrx * 0.6, hry * 1.1, hx - hrx, hry * 1.15, hx - hrx, 0);
  ctx.fill();
  // 大顎
  ctx.fillStyle = '#251b12';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(hx + hrx * 0.8, side * hry * 0.5);
    ctx.quadraticCurveTo(S.mandible * L, side * hry * 0.45, (S.mandible + 0.01) * L, side * 0.008 * L);
    ctx.lineTo(hx + hrx * 0.95, side * hry * 0.18);
    ctx.closePath(); ctx.fill();
  }
  // 複眼
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#4e4638';
    ctx.beginPath(); ctx.ellipse(hx + hrx * 0.1, side * hry * 0.8, 0.026 * L, 0.018 * L, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,240,210,0.35)';
    ctx.beginPath(); ctx.arc(hx + hrx * 0.15, side * hry * 0.76, 0.007 * L, 0, Math.PI * 2); ctx.fill();
  }
  // 觸角：柄節往外、鞭節往前彎，像手肘；會輕輕擺動
  ctx.strokeStyle = '#2a2018';
  for (const side of [-1, 1]) {
    const bx = hx + hrx * 0.55; const by = side * hry * 0.45;
    const ts = side * (0.55 + 0.12 * Math.sin(ap + side * 0.8));
    const ex = bx + Math.cos(ts) * 0.19 * L; const ey = by + Math.sin(ts) * 0.19 * L;
    const tf = ts - side * (0.85 + 0.25 * Math.sin(1.3 * ap + side));
    const fx = ex + Math.cos(tf) * 0.27 * L; const fy = ey + Math.sin(tf) * 0.27 * L;
    const cx = ex + Math.cos(tf + side * 0.15) * 0.14 * L; const cy = ey + Math.sin(tf + side * 0.15) * 0.14 * L;
    ctx.lineWidth = 0.024 * L;
    ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.lineWidth = 0.018 * L;
    ctx.beginPath(); ctx.moveTo(ex, ey); ctx.quadraticCurveTo(cx, cy, fx, fy); ctx.stroke();
    // 末端膨大
    ctx.lineWidth = 0.028 * L;
    ctx.beginPath(); ctx.moveTo(fx - Math.cos(tf) * 0.07 * L, fy - Math.sin(tf) * 0.07 * L); ctx.lineTo(fx, fy); ctx.stroke();
  }
}
