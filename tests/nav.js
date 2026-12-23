// 導航測試場：用遊戲同一套幾何、尋路、移動與繪圖程式，在迷宮（窄道、轉角）或試管裡觀察。
// 不建立、不讀寫任何存檔。速度切換只在這一頁有效，遊戲本身沒有加速。
import { tubeGeometry, acrylicGeometry, testMazeGeometry, bodyCircles, bodyOutside, regionAt } from '../js/geometry.js';
import { WORLD } from '../js/config.js';
import { NavField } from '../js/nav.js';
import { AntSim } from '../js/sim.js';
import { drawAnt } from '../js/render.js';
import { Camera, Gestures } from '../js/camera.js';

const cv = document.getElementById('cv');
const ctx = cv.getContext('2d', { alpha: false });
const cam = new Camera();
let dpr = 1;
let scene = 'maze';
let geom; let field; let ants; let sim;
let debug = true;
let speed = 1;
let pen = { ticks: 0, ants: new Set() };
let queenInNarrow = 0;
const fields = {};
let lastSpeedCheck = { t: 0, pos: new Map(), max: 0 };

function makeAnts(g) {
  const out = [];
  const [sx, sy] = g.id === 'test-maze' ? [118, 118] : g.id === 'acrylic' ? [522, 58] : [226, 53];
  out.push({ id: 'ant-queen', caste: 'queen', size: 11, x: sx, y: sy, a: 0 });
  const n = g.id === 'test-maze' ? 8 : 5;
  for (let i = 0; i < n; i++) out.push({ id: 'ant-w' + i, caste: 'worker', size: +(6.4 + ((i * 3) % 11) / 10).toFixed(1), x: sx + 6 + (i % 4) * 4, y: sy + (i % 2 ? 4 : -4), a: i * 0.7 });
  return out;
}

function setup() {
  geom = scene === 'maze' ? testMazeGeometry() : scene === 'nest' ? acrylicGeometry() : tubeGeometry();
  field = fields[scene] || (fields[scene] = new NavField(geom));
  ants = makeAnts(geom);
  sim = new AntSim(geom, ants, { seed: 'arena-' + Date.now(), field });
  pen = { ticks: 0, ants: new Set() };
  queenInNarrow = 0;
  fit();
}

function fit() {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const r of geom.regions) for (const [x, y] of r.poly) { b.x0 = Math.min(b.x0, x); b.y0 = Math.min(b.y0, y); b.x1 = Math.max(b.x1, x); b.y1 = Math.max(b.y1, y); }
  const w = b.x1 - b.x0 + 16; const h = b.y1 - b.y0 + 16;
  const base = cam.base;
  cam.z = Math.min(cam.vw / (w * base), (cam.vh - 110) / (h * base));
  cam.cx = (b.x0 + b.x1) / 2; cam.cy = (b.y0 + b.y1) / 2;
  cam.clamp();
}

function resize() {
  const r = document.body.getBoundingClientRect();
  const w = Math.round(r.width); const h = Math.round(r.height);
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px';
  cam.setViewport(w, h, 50, 56);
}

function draw() {
  const s = cam.scale;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#1d1712'; ctx.fillRect(0, 0, cv.width, cv.height);
  const [ox, oy] = cam.worldToScreen(0, 0);
  ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * ox, dpr * oy);
  // 可走區域（與移動檢查用的是同一份多邊形）
  ctx.fillStyle = '#7d5a3a';
  for (const r of geom.regions) { ctx.beginPath(); r.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); }
  if (geom.narrowIds) {
    ctx.fillStyle = 'rgba(240,192,96,0.18)';
    for (const r of geom.regions) if (geom.narrowIds.includes(r.id)) { ctx.beginPath(); r.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.fill(); }
  }
  for (const a of ants) if (a.caste === 'queen') drawAnt(ctx, a, s, false, sim.pose(a.id));
  for (const a of ants) if (a.caste !== 'queen') drawAnt(ctx, a, s, false, sim.pose(a.id));
  if (debug) {
    ctx.lineWidth = 1.2 / s;
    for (const a of ants) {
      const ag = sim.agents.get(a.id);
      if (ag.mode === 'walk' && ag.poly) {
        ctx.strokeStyle = 'rgba(255,230,120,0.7)';
        ctx.beginPath(); ctx.moveTo(a.x, a.y);
        for (let i = ag.seg + 1; i < ag.poly.length; i++) ctx.lineTo(ag.poly[i][0], ag.poly[i][1]);
        ctx.stroke();
      }
      const circles = bodyCircles(a, a.a, sim.backFn(ag), ag.plan);
      const bad = new Set(bodyOutside(geom, circles, field.obstacles));
      for (const c of circles) {
        ctx.strokeStyle = bad.has(c.id) ? 'rgba(255,60,60,1)' : 'rgba(90,255,140,0.85)';
        ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
      }
      for (const c of ag.avoid || []) {
        ctx.strokeStyle = 'rgba(255,120,60,0.8)';
        ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }
}

function updateStats() {
  const st = sim.stats;
  const el = document.getElementById('stats');
  const c = (v, good = 0) => `<span class="${v === good ? 'ok' : 'bad'}">${v}</span>`;
  el.innerHTML = `模擬時間 ${sim.time.toFixed(0)} 秒・縮放 ${cam.z.toFixed(2)}×<br>`
    + `穿牆偵測 ${c(pen.ticks)}・瞬移 ${c(st.teleports)}・蟻后進窄道 ${c(queenInNarrow)}<br>`
    + `卡住→重新尋路 ${st.replans}（最長 ${st.maxStuck.toFixed(1)} 秒）・避開標記 ${st.avoidMarks || 0}<br>`
    + `最高移速 ${lastSpeedCheck.max.toFixed(1)} mm/秒（上限：工蟻 9、蟻后 3.5，與縮放無關）`;
}

function say(t) {
  const m = document.getElementById('msg');
  m.textContent = t; m.style.display = 'block';
  clearTimeout(say.t); say.t = setTimeout(() => { m.style.display = 'none'; }, 3000);
}

let last = performance.now();
function frame(t) {
  const dt = Math.min(0.1, (t - last) / 1000); last = t;
  if (!document.hidden) {
    for (let k = 0; k < speed; k++) {
      sim.step(dt);
      for (const a of ants) {
        if (sim.outsideParts(a.id).length) { pen.ticks++; pen.ants.add(a.id); }
        if (a.caste === 'queen' && geom.narrowIds && geom.narrowIds.includes(regionAt(geom, a.x, a.y))) queenInNarrow++;
      }
    }
    // 每 1 秒（模擬時間）量一次世界座標的移動速度
    if (sim.time - lastSpeedCheck.t >= 1) {
      let mx = 0;
      for (const a of ants) {
        const p = lastSpeedCheck.pos.get(a.id);
        if (p) mx = Math.max(mx, Math.hypot(a.x - p[0], a.y - p[1]) / (sim.time - lastSpeedCheck.t));
        lastSpeedCheck.pos.set(a.id, [a.x, a.y]);
      }
      lastSpeedCheck.max = mx;
      lastSpeedCheck.t = sim.time;
      updateStats();
    }
    draw();
  }
  requestAnimationFrame(frame);
}

new Gestures(cv, cam, { onTap: () => {}, onChange: () => {}, isBlocked: () => innerHeight > innerWidth });
window.addEventListener('resize', () => { resize(); });
for (const ev of ['gesturestart', 'gesturechange']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });

const btn = (id, fn) => document.getElementById(id).addEventListener('click', fn);
for (const [id, name] of [['bMaze', 'maze'], ['bTube', 'tube'], ['bNest', 'nest']]) btn(id, () => { scene = name; setup(); for (const k of ['bMaze', 'bTube', 'bNest']) document.getElementById(k).classList.toggle('on', k === id); });
// 壓克力巢：蟻后輪流前往每一間房
let tour = 0;
btn('bTour', () => {
  if (scene !== 'nest') { say('請先切到「壓克力巢」'); return; }
  const q = WORLD.acrylic.rooms[tour++ % WORLD.acrylic.rooms.length];
  say(sim.goTo('ant-queen', (q.r[0] + q.r[2]) / 2, (q.r[1] + q.r[3]) / 2) ? `蟻后前往：${q.name}` : '找不到路');
});
btn('bNarrow', () => {
  if (scene !== 'maze') { say('請先切到「迷宮」'); return; }
  const w = ants.filter((a) => a.caste === 'worker').sort((p, q) => p.size - q.size)[0];
  say(sim.goTo(w.id, 188, 150) ? `體長 ${w.size} mm 的工蟻前往窄道` : '找不到路');
});
btn('bQueen', () => {
  if (scene !== 'maze') { say('請先切到「迷宮」'); return; }
  say(sim.goTo('ant-queen', 188, 150) ? '蟻后出發（不應進入窄道）' : '蟻后身體太寬，找不到進窄道的路（正確）');
});
btn('bBad', () => {
  const w = ants.find((a) => a.caste === 'worker');
  const target = scene === 'maze' ? [200, 190] : scene === 'nest' ? [581, 95] : [312, 46];
  sim.forcePath(w.id, [target], target);
  say('已給一隻工蟻穿牆的直線路線：應卡住後重新尋路，不會穿過去');
});
btn('bDebug', (e) => { debug = !debug; e.currentTarget.classList.toggle('on', debug); });
btn('bSpeed', (e) => { speed = speed === 1 ? 4 : 1; e.currentTarget.textContent = `速度 ${speed}×`; });
btn('bReset', () => setup());

resize();
setup();
requestAnimationFrame(frame);
window.__arena = { get sim() { return sim; }, get pen() { return pen; }, get queenInNarrow() { return queenInNarrow; }, cam, setScene: (s) => { scene = s; setup(); } };
