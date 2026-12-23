// 共用幾何：可走區域與螞蟻身體尺寸
// 繪圖（render.js）、移動（sim.js）與測試都讀這一份資料，不各自寫死數字。
import { WORLD, DISH } from './config.js';

const T = WORLD.tube;

export const rectPoly = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

// ---------- 場景 ----------
// 可走區域 = 多個多邊形的聯集。barriers 只用於繪圖標示與測試說明。
export function tubeGeometry() {
  const O = WORLD.outworld;
  return {
    id: 'test-tube',
    name: '試管＋覓食區',
    regions: [
      { id: 'tube-dry', zone: 'nest', name: '試管乾燥區', poly: rectPoly(T.wetCottonEnd, T.cy - T.r, T.plugStart, T.cy + T.r) },
      // 棉塞下緣與玻璃之間的縫，一路通到覓食盒（穿過盒子左牆的開孔）
      { id: 'plug-gap', zone: 'passage', name: '棉塞縫隙', poly: rectPoly(T.plugStart - 2, T.cy + T.r - T.plugGap, O.x0 + 2, T.cy + T.r) },
      { id: 'outworld', zone: 'outworld', name: '覓食區', poly: rectPoly(O.x0, O.y0, O.x1, O.y1) },
    ],
    barriers: [
      { id: 'tube-wall-top', name: '上管壁', kind: 'wall', a: [T.x0, T.cy - T.r], b: [T.x1, T.cy - T.r] },
      { id: 'tube-wall-bottom', name: '下管壁', kind: 'wall', a: [T.x0, T.cy + T.r], b: [T.x1, T.cy + T.r] },
      { id: 'wet-cotton', name: '濕棉（封閉端）', kind: 'cotton', a: [T.wetCottonEnd, T.cy - T.r], b: [T.wetCottonEnd, T.cy + T.r] },
      { id: 'plug', name: '棉塞（開口端，下緣留縫）', kind: 'cotton', a: [T.plugStart, T.cy - T.r], b: [T.plugStart, T.cy + T.r - T.plugGap] },
    ],
    // 蟻后偏好待在靠近水源的一側；卵、幼蟲、蛹堆在蟻后身邊
    queenZone: { x0: T.wetCottonEnd + 6, x1: T.wetCottonEnd + 42 },
    broodPile: { x0: T.wetCottonEnd + 4, x1: T.wetCottonEnd + 30, y0: T.cy - 1, y1: T.cy + T.r - 1.5 },
    // 棉塞縫隙的兩端對正點：進出前先走到這條線上，身體才會筆直進縫，不會斜卡在縫口
    gate: { nest: [T.plugStart - 7, T.cy + T.r - T.plugGap / 2], outworld: [O.x0 + 9, T.cy + T.r - T.plugGap / 2] },
    home: [T.wetCottonEnd + 38, T.cy + 4],     // 搬回的食物放這裡
    spawn: [T.wetCottonEnd + 20, T.cy + 2],    // 新工蟻羽化的位置
  };
}

export function zoneAt(geom, x, y) {
  for (const r of geom.regions) if (pointInPoly(x, y, r.poly)) return r.zone || 'nest';
  return null;
}

// 盤子會不會擋住棉塞縫隙的出口（對正線附近要留空）
export function blocksGate(x, y) {
  const g = tubeGeometry().gate.outworld;
  const dx = Math.max(0, x - g[0]);
  return Math.hypot(dx, y - g[1]) < DISH.r + 4.4;
}

// 食物盤可以放的範圍（離牆至少 6 mm）
export function feederAllowed(x, y) {
  const O = WORLD.outworld;
  return x >= O.x0 + 6 && x <= O.x1 - 6 && y >= O.y0 + 6 && y <= O.y1 - 6;
}

// 食物盤 → 障礙物。頭可以伸過盤緣喝，身體其他部位不行。
export function dishObstacles(feeders) {
  return ['sugar', 'water'].filter((k) => feeders && feeders[k])
    .map((k) => ({ id: 'dish-' + k, kind: k, x: feeders[k].x, y: feeders[k].y, r: DISH.bodyR, headR: DISH.headR }));
}

// 卵、幼蟲、蛹各自成堆：第 slot 個在堆中的位置（由中心往外排，數量越多堆越大）
const PILES = { egg: { at: 0.16, gap: 0.62 }, larva: { at: 0.44, gap: 1.35 }, pupa: { at: 0.78, gap: 1.5 } };
export function pilePoint(pile, stage, slot) {
  const P = PILES[stage];
  const r = P.gap * Math.sqrt(slot); const t = slot * 2.39996;
  const clampTo = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return {
    x: clampTo(pile.x0 + (pile.x1 - pile.x0) * P.at + Math.cos(t) * r * 1.15, pile.x0, pile.x1),
    y: clampTo(pile.y0 + (pile.y1 - pile.y0) * 0.6 + Math.sin(t) * r * 0.9, pile.y0, pile.y1),
  };
}

// 測試用迷宮：兩間房、一條窄道（工蟻可過、蟻后過不去）、一條有兩個轉角的寬道。
// 只給自我測試與導航測試場使用，不會出現在正式族群。
export function testMazeGeometry() {
  const ox = 100; const oy = 100;
  const R = (x0, y0, x1, y1) => rectPoly(ox + x0, oy + y0, ox + x1, oy + y1);
  return {
    id: 'test-maze',
    name: '測試迷宮',
    regions: [
      { id: 'room-a', name: 'A 室', poly: R(0, 0, 40, 40) },
      { id: 'narrow-h', name: '窄道（橫）', poly: R(40, 8, 90, 12.5) },
      { id: 'narrow-v', name: '窄道（直）', poly: R(85.5, 8, 90, 70) },
      { id: 'room-b', name: 'B 室', poly: R(70, 70, 120, 110) },
      { id: 'wide-v', name: '寬道（直）', poly: R(14, 40, 23, 93) },
      { id: 'wide-h', name: '寬道（橫）', poly: R(14, 84, 70, 93) },
    ],
    narrowIds: ['narrow-h', 'narrow-v'],
    barriers: [],
    queenZone: null,
  };
}

export function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function inWalkable(geom, x, y) {
  for (const r of geom.regions) if (pointInPoly(x, y, r.poly)) return true;
  return false;
}

export function regionAt(geom, x, y) {
  for (const r of geom.regions) if (pointInPoly(x, y, r.poly)) return r.id;
  return null;
}

export function geomBounds(geom, pad = 0) {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const r of geom.regions) for (const [x, y] of r.poly) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return { x0: x0 - pad, y0: y0 - pad, x1: x1 + pad, y1: y1 + pad };
}

// ---------- 螞蟻身體 ----------
// 身體比例（以體長 L 為單位）。繪圖與碰撞檢查都讀這一份。
// 以「腰（腹柄）」為原點，頭朝 +x；c = 中心位置，rx = 半長，ry = 半寬。
// 黑棘蟻工蟻約為：頭 0.22、胸 0.26、腹 0.40（其餘為腹柄與大顎）。
export const ANT_SHAPE = {
  worker: {
    thorax: { c: 0.125, rx: 0.13, ry: 0.075 },
    head: { c: 0.33, rx: 0.11, ry: 0.1 },
    mandible: 0.455,
    gaster: { c: 0.22, rx: 0.2, ry: 0.16 },
  },
  queen: {
    thorax: { c: 0.13, rx: 0.14, ry: 0.1 },
    head: { c: 0.345, rx: 0.1, ry: 0.092 },
    mandible: 0.46,
    gaster: { c: 0.25, rx: 0.25, ry: 0.19 },
  },
};

// front：胸、頭、大顎，跟著頭的方向（剛性）。
// back：腹部與尾端，像拖車一樣接在腰上，有自己的方向；與頭胸的夾角不超過 ANT_MOTION.maxBend。
export function bodyPlan(ant) {
  const L = ant.size;
  const S = ANT_SHAPE[ant.caste === 'queen' ? 'queen' : 'worker'];
  const G = S.gaster;
  return {
    L,
    shape: S,
    front: [
      { id: 'petiole', d: 0, r: 0.045 * L },
      { id: 'thorax', d: S.thorax.c * L, r: S.thorax.ry * L },
      { id: 'thorax-front', d: (S.thorax.c + S.thorax.rx * 0.6) * L, r: S.thorax.ry * 0.9 * L },
      { id: 'head', d: S.head.c * L, r: S.head.ry * L },
      { id: 'mandible', d: S.mandible * L, r: 0.03 * L },
    ],
    back: [
      { id: 'gaster-front', d: (G.c - G.rx * 0.55) * L, r: G.ry * 0.8 * L },
      { id: 'gaster', d: G.c * L, r: G.ry * L },
      { id: 'gaster-rear', d: (G.c + G.rx * 0.55) * L, r: G.ry * 0.75 * L },
      { id: 'tail', d: (G.c + G.rx * 0.95) * L, r: 0.035 * L },
    ],
    gaster: { d: G.c * L, rx: G.rx * L, ry: G.ry * L },
    // 尋路時腰部需要的淨空 = 身體最寬處（腹部）的一半
    pathRadius: G.ry * L,
  };
}

// 身體筆直時，腰後方 d 處的位置
export function straightBack(ant, g) {
  const cg = Math.cos(g); const sg = Math.sin(g);
  return (d) => ({ x: ant.x - cg * d, y: ant.y - sg * d });
}

// 依姿勢算出各部位的圓心：a 是頭的方向；backAt(d) 回傳腰後方沿身體 d 處的點
export function bodyCircles(ant, a, backAt, plan = bodyPlan(ant)) {
  const out = [];
  const ca = Math.cos(a); const sa = Math.sin(a);
  for (const p of plan.front) out.push({ id: p.id, x: ant.x + ca * p.d, y: ant.y + sa * p.d, r: p.r });
  for (const p of plan.back) { const q = backAt(p.d); out.push({ id: p.id, x: q.x, y: q.y, r: p.r }); }
  return out;
}

const HEAD_PARTS = new Set(['head', 'mandible']);
export const isHeadPart = (id) => HEAD_PARTS.has(id);

// 精確檢查（不靠格網）：每個部位的圓周取 8 點，任何一點在可走區域外就算穿牆；碰到食物盤也算
export function bodyOutside(geom, circles, obstacles = []) {
  const bad = [];
  for (const c of circles) {
    if (obstacles.some((o) => Math.hypot(c.x - o.x, c.y - o.y) < (isHeadPart(c.id) ? o.headR : o.r) + c.r - 1e-6)) { bad.push(c.id); continue; }
    for (let k = 0; k < 8; k++) {
      const t = (k / 8) * Math.PI * 2;
      if (!inWalkable(geom, c.x + Math.cos(t) * c.r, c.y + Math.sin(t) * c.r)) { bad.push(c.id); break; }
    }
  }
  return bad;
}
