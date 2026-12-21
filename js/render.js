// Canvas 2D 繪圖：房間、桌面、試管、螞蟻
// 第 1 天為靜態繪圖；只在畫面需要更新時重畫，不逐幀繪製。
import { WORLD, MAX_DPR } from './config.js';
import { seededRandom } from './util.js';

const T = WORLD.tube;
const R_OUT = T.r + T.glass;

export class Renderer {
  constructor(canvas, camera) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.cam = camera;
    this.dpr = 1;
    this.grain = makeGrain();
    this.fibers = makeFibers();
  }

  resize(w, h) {
    this.dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    this.cv.width = Math.round(w * this.dpr);
    this.cv.height = Math.round(h * this.dpr);
    this.cv.style.width = w + 'px';
    this.cv.style.height = h + 'px';
  }

  draw(state) {
    const { ctx, cam } = this;
    const s = cam.scale;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    drawRoom(ctx, cam.vw, cam.vh);

    // 世界座標
    const [ox, oy] = cam.worldToScreen(0, 0);
    ctx.setTransform(this.dpr * s, 0, 0, this.dpr * s, this.dpr * ox, this.dpr * oy);
    drawDesk(ctx, this.grain, s);
    drawTubeBack(ctx, s, this.fibers, this.dpr);
    if (state && state.save) {
      const sel = state.selectedId;
      for (const a of state.save.colony.ants) drawAnt(ctx, a, s, a.id === sel);
    }
    drawTubeFront(ctx, s, this.fibers);

    // 選取標示（畫面座標，字體大小固定）
    if (state && state.save && state.selectedId) {
      const a = state.save.colony.ants.find((x) => x.id === state.selectedId);
      if (a) {
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const [sx, sy] = cam.worldToScreen(a.x, a.y);
        const rr = Math.max(22, a.size * 0.72 * s);
        ctx.strokeStyle = 'rgba(255, 214, 120, 0.95)';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.beginPath(); ctx.arc(sx, sy, rr, 0, Math.PI * 2); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  }

  // 依畫面距離找最近的個體；熱區半徑至少 22 CSS 像素（直徑 44）
  hitTest(sx, sy, save) {
    if (!save) return null;
    const s = this.cam.scale;
    const [wx, wy] = this.cam.screenToWorld(sx, sy);
    let best = null; let bestD = Infinity;
    for (const a of save.colony.ants) {
      const d = Math.hypot(a.x - wx, a.y - wy) * s;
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

// ---------- 螞蟻（第 1 天：簡單靜態繪圖） ----------
export function drawAnt(ctx, a, s, selected) {
  const L = a.size;
  const q = a.caste === 'queen';
  ctx.save();
  ctx.translate(a.x, a.y);
  ctx.rotate(a.a);

  // 遠景簡化：螢幕上小於 9 像素時只畫輪廓（資料不變）
  if (L * s < 9) {
    ctx.fillStyle = '#16110c';
    ctx.beginPath(); ctx.ellipse(-L * 0.22, 0, L * (q ? 0.3 : 0.25), L * (q ? 0.2 : 0.16), 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(L * 0.2, 0, L * 0.22, L * 0.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }

  const body = '#17120d';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 陰影
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.beginPath(); ctx.ellipse(L * 0.02 + 0.4, 0.6, L * 0.5, L * 0.16, 0, 0, Math.PI * 2); ctx.fill();

  // 足：三對，前足朝前、中足朝側、後足朝後
  ctx.strokeStyle = '#1d1712';
  ctx.lineWidth = Math.max(0.28, L * 0.034);
  const legs = [
    // [基部x, 膝x, 膝y, 足端x, 足端y]
    [0.16, 0.29, 0.19, 0.40, 0.31],
    [0.10, 0.08, 0.24, 0.02, 0.39],
    [0.04, -0.13, 0.22, -0.31, 0.36],
  ];
  for (const side of [-1, 1]) {
    for (const [bx, kx, ky, fx, fy] of legs) {
      ctx.beginPath();
      ctx.moveTo(bx * L, side * 0.04 * L);
      ctx.lineTo(kx * L, side * ky * L);
      ctx.lineTo(fx * L, side * fy * L);
      ctx.stroke();
    }
  }

  // 觸角（膝狀：柄節＋鞭節）
  ctx.lineWidth = Math.max(0.22, L * 0.024);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(L * 0.38, side * L * 0.045);
    ctx.lineTo(L * 0.47, side * L * 0.17);
    ctx.lineTo(L * 0.63, side * L * 0.13);
    ctx.stroke();
  }

  // 腹部（黑棘蟻腹部帶金色短毛的光澤）
  const gx = -L * 0.27; const grx = L * (q ? 0.29 : 0.235); const gry = L * (q ? 0.2 : 0.165);
  const gg = ctx.createRadialGradient(gx + grx * 0.25, -gry * 0.35, gry * 0.1, gx, 0, grx * 1.1);
  gg.addColorStop(0, '#6a5532');
  gg.addColorStop(0.35, '#2c2216');
  gg.addColorStop(1, body);
  ctx.fillStyle = gg;
  ctx.beginPath(); ctx.ellipse(gx, 0, grx, gry, 0, 0, Math.PI * 2); ctx.fill();

  // 腹柄與鉤刺
  ctx.fillStyle = body;
  ctx.beginPath(); ctx.ellipse(-L * 0.035, 0, L * 0.045, L * 0.06, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = body;
  ctx.lineWidth = Math.max(0.25, L * 0.028);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(-L * 0.035, side * L * 0.04);
    ctx.quadraticCurveTo(-L * 0.06, side * L * 0.14, -L * 0.14, side * L * 0.13);
    ctx.stroke();
    // 前伸腹節刺
    ctx.beginPath();
    ctx.moveTo(L * 0.03, side * L * 0.04);
    ctx.lineTo(L * 0.0, side * L * 0.1);
    ctx.stroke();
  }

  // 胸部
  const tg = ctx.createLinearGradient(0, -L * 0.1, 0, L * 0.1);
  tg.addColorStop(0, '#3a3128');
  tg.addColorStop(0.5, body);
  tg.addColorStop(1, '#0f0b08');
  ctx.fillStyle = tg;
  ctx.beginPath(); ctx.ellipse(L * 0.11, 0, L * (q ? 0.17 : 0.145), L * (q ? 0.11 : 0.08), 0, 0, Math.PI * 2); ctx.fill();
  if (q) {
    // 蟻后脫翅後的翅痕
    ctx.fillStyle = 'rgba(150,125,90,0.55)';
    for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(L * 0.1, side * L * 0.075, L * 0.03, L * 0.018, 0, 0, Math.PI * 2); ctx.fill(); }
  }

  // 頭
  const hg = ctx.createRadialGradient(L * 0.34, -L * 0.03, L * 0.01, L * 0.32, 0, L * 0.12);
  hg.addColorStop(0, '#4a3e30');
  hg.addColorStop(1, body);
  ctx.fillStyle = hg;
  ctx.beginPath(); ctx.ellipse(L * 0.32, 0, L * 0.105, L * 0.095, 0, 0, Math.PI * 2); ctx.fill();
  // 大顎
  ctx.strokeStyle = '#2a1f14';
  ctx.lineWidth = Math.max(0.25, L * 0.03);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(L * 0.41, side * L * 0.035);
    ctx.lineTo(L * 0.465, side * L * 0.01);
    ctx.stroke();
  }
  // 眼
  ctx.fillStyle = 'rgba(120,110,95,0.8)';
  for (const side of [-1, 1]) { ctx.beginPath(); ctx.arc(L * 0.33, side * L * 0.075, L * 0.018, 0, Math.PI * 2); ctx.fill(); }

  if (selected) {
    ctx.strokeStyle = 'rgba(255,214,120,0.6)';
    ctx.lineWidth = Math.max(0.3, 1.2 / s);
    ctx.beginPath(); ctx.ellipse(gx, 0, grx, gry, 0, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}
