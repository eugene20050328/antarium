// 導航：把可走區域轉成格網，算出每格到最近牆面的距離（淨空），再用 A* 找路。
// 淨空以歐氏距離計算（Felzenszwalb 距離轉換），格子大小 0.25 mm。
import { geomBounds, pointInPoly, regionAt } from './geometry.js';

const INF = 1e20;
const hyp = (a, b) => Math.sqrt(a * a + b * b);

// 一維平方距離轉換
function edt1d(f, n, d, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -INF; z[1] = INF;
  for (let q = 1; q < n; q++) {
    let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) * (q - v[k]) + f[v[k]];
  }
}

export class NavField {
  constructor(geom, cell = 0.25) {
    this.geom = geom;
    this.cell = cell;
    const b = geomBounds(geom, cell * 4);
    this.x0 = b.x0; this.y0 = b.y0;
    this.w = Math.ceil((b.x1 - b.x0) / cell);
    this.h = Math.ceil((b.y1 - b.y0) / cell);
    const { w, h } = this;
    const walk = new Uint8Array(w * h);
    const f = new Float64Array(w * h);
    // 逐區域在自己的外框內標記，場景再大也不會變慢
    for (const r of geom.regions) {
      const xs = r.poly.map((p) => p[0]); const ys = r.poly.map((p) => p[1]);
      const i0 = Math.max(0, Math.floor((Math.min(...xs) - this.x0) / cell) - 1); const i1 = Math.min(w - 1, Math.ceil((Math.max(...xs) - this.x0) / cell) + 1);
      const j0 = Math.max(0, Math.floor((Math.min(...ys) - this.y0) / cell) - 1); const j1 = Math.min(h - 1, Math.ceil((Math.max(...ys) - this.y0) / cell) + 1);
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * w + i;
        if (!walk[k] && pointInPoly(this.x0 + (i + 0.5) * cell, this.y0 + (j + 0.5) * cell, r.poly)) { walk[k] = 1; f[k] = INF; }
      }
    }
    // 二維距離轉換：先做每一行，再做每一列
    const n = Math.max(w, h);
    const tmpF = new Float64Array(n); const tmpD = new Float64Array(n);
    const v = new Int32Array(n); const z = new Float64Array(n + 1);
    for (let i = 0; i < w; i++) {
      for (let j = 0; j < h; j++) tmpF[j] = f[j * w + i];
      edt1d(tmpF, h, tmpD, v, z);
      for (let j = 0; j < h; j++) f[j * w + i] = tmpD[j];
    }
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) tmpF[i] = f[j * w + i];
      edt1d(tmpF, w, tmpD, v, z);
      for (let i = 0; i < w; i++) f[j * w + i] = tmpD[i];
    }
    // 淨空 = 到最近「不可走格中心」的距離 − 一整格（下限估計：牆面可能落在格子內任何位置）
    this.clear = new Float32Array(w * h);
    for (let k = 0; k < w * h; k++) this.clear[k] = walk[k] ? Math.max(0, Math.sqrt(f[k]) * cell - cell) : 0;
    this.walk = walk;
    this.obstacles = [];
  }

  // 圓形障礙物（食物盤）。直接用圓的距離計算，移動盤子時不必重建格網
  setObstacles(list) { this.obstacles = list || []; }

  // 某一格中心的淨空（含障礙物）
  cellClear(i, j) {
    let c = this.clear[j * this.w + i];
    if (c > 0 && this.obstacles.length) {
      const x = this.x0 + (i + 0.5) * this.cell; const y = this.y0 + (j + 0.5) * this.cell;
      for (const o of this.obstacles) c = Math.min(c, hyp(x - o.x, y - o.y) - o.r);
    }
    return c > 0 ? c : 0;
  }

  idx(i, j) { return j * this.w + i; }
  cellOf(x, y) { return [Math.floor((x - this.x0) / this.cell), Math.floor((y - this.y0) / this.cell)]; }
  center(i, j) { return [this.x0 + (i + 0.5) * this.cell, this.y0 + (j + 0.5) * this.cell]; }

  // 任意點的淨空下限：距離函數每移動 1 mm 最多變化 1 mm，
  // 所以取周圍四個格心的「格心淨空 − 到格心距離」中最大者
  // head = true：頭與大顎可以伸過食物盤的盤緣
  clearance(x, y, head = false) {
    let c = this.wallClearance(x, y);
    for (const o of this.obstacles) c = Math.min(c, hyp(x - o.x, y - o.y) - (head ? o.headR : o.r));
    return c > 0 ? c : 0;
  }

  wallClearance(x, y) {
    const fx = (x - this.x0) / this.cell - 0.5; const fy = (y - this.y0) / this.cell - 0.5;
    const i = Math.floor(fx); const j = Math.floor(fy);
    if (i < 0 || j < 0 || i + 1 >= this.w || j + 1 >= this.h) return 0;
    const c = this.clear; const w = this.w; const cell = this.cell;
    const ux = (fx - i) * cell; const uy = (fy - j) * cell;
    const vx = cell - ux; const vy = cell - uy;
    return Math.max(0,
      c[j * w + i] - hyp(ux, uy),
      c[j * w + i + 1] - hyp(vx, uy),
      c[(j + 1) * w + i] - hyp(ux, vy),
      c[(j + 1) * w + i + 1] - hyp(vx, vy));
  }

  // 個別螞蟻暫時避開的位置（卡住過的地方），只在 findPath 執行期間有效
  avoided(x, y) {
    const av = this._avoid;
    if (!av) return false;
    for (const c of av) if ((x - c.x) * (x - c.x) + (y - c.y) * (y - c.y) < c.r * c.r) return true;
    return false;
  }

  // 線段上每 1/4 格取樣，全部淨空都夠才算可直走
  segmentClear(ax, ay, bx, by, need) {
    const len = hyp(bx - ax, by - ay);
    if (!this._avoid) {
      // 淨空很大的地方可以一次跨遠一點：距離每移動 1 mm 最多變化 1 mm，再扣掉格網估計的誤差（0.45）
      const min = this.cell * 0.25; const ux = (bx - ax) / (len || 1); const uy = (by - ay) / (len || 1);
      for (let d = 0; ; ) {
        const c = this.clearance(ax + ux * d, ay + uy * d);
        if (c < need) return false;
        if (d >= len) return true;
        d = Math.min(len, d + Math.max(min, c - need - 0.45));
      }
    }
    const steps = Math.max(1, Math.ceil(len / (this.cell * 0.25)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const x = ax + (bx - ax) * t; const y = ay + (by - ay) * t;
      if (this.clearance(x, y) < need || this.avoided(x, y)) return false;
    }
    return true;
  }

  // 找離 (x,y) 最近、淨空足夠的格子（廣度搜尋）
  nearestOpen(x, y, need, maxCells = 4000) {
    // 起點在格網外時，先拉回最近的邊界格
    let [si, sj] = this.cellOf(x, y);
    si = Math.min(this.w - 1, Math.max(0, si)); sj = Math.min(this.h - 1, Math.max(0, sj));
    const seen = new Set();
    const q = [[si, sj]];
    seen.add(si + ',' + sj);
    while (q.length && seen.size < maxCells) {
      const [i, j] = q.shift();
      if (i >= 0 && j >= 0 && i < this.w && j < this.h && this.cellClear(i, j) >= need) return [i, j];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ni = i + di; const nj = j + dj; const key = ni + ',' + nj;
        if (!seen.has(key) && ni >= -2 && nj >= -2 && ni < this.w + 2 && nj < this.h + 2) { seen.add(key); q.push([ni, nj]); }
      }
    }
    return null;
  }

  // 隨機挑一個淨空足夠的位置；filter(x,y) 可限制範圍
  randomOpen(need, rnd, filter = null, tries = 200, box = null) {
    // box：只在這個範圍內抽樣（範圍小時命中率高很多）
    const [i0, j0] = box ? this.cellOf(box.x0, box.y0) : [0, 0];
    const [i1, j1] = box ? this.cellOf(box.x1, box.y1) : [this.w - 1, this.h - 1];
    const ci0 = Math.max(0, i0); const cj0 = Math.max(0, j0);
    const ci1 = Math.min(this.w - 1, i1); const cj1 = Math.min(this.h - 1, j1);
    for (let t = 0; t < tries; t++) {
      const i = ci0 + Math.floor(rnd() * (ci1 - ci0 + 1)); const j = cj0 + Math.floor(rnd() * (cj1 - cj0 + 1));
      if (this.cellClear(i, j) >= need) {
        const [x, y] = this.center(i, j);
        if (!filter || filter(x, y)) return [x, y];
      }
    }
    return null;
  }

  // A*：8 方向，靠牆的格子加一點成本，讓路線走在通道中間。回傳平滑後的路徑點。
  findPath(sx, sy, tx, ty, need, avoid = null) {
    this._avoid = avoid && avoid.length ? avoid : null;
    if (this.segmentClear(sx, sy, tx, ty, need)) { this._avoid = null; return [[tx, ty]]; }   // 能直走就不必搜尋
    if (!this._avoid) { const p = this.around(sx, sy, tx, ty, need); if (p) return p; }        // 只是被盤子擋住：從旁邊繞過去
    try { return this.findPathInner(sx, sy, tx, ty, need); } finally { this._avoid = null; }
  }

  // 中間只隔著食物盤時，挑盤子旁邊的一點繞過去，不必搜尋整片格網（結果一樣逐段檢查淨空）
  around(sx, sy, tx, ty, need) {
    if (!this.obstacles.length || this.clearance(sx, sy) < need || this.clearance(tx, ty) < need) return null;
    let best = null; let bl = Infinity;
    for (const o of this.obstacles) for (const gap of [1, 3.5]) for (let k = 0; k < 12; k++) {
      const t = (k / 12) * Math.PI * 2; const r = o.r + need + gap; const x = o.x + Math.cos(t) * r; const y = o.y + Math.sin(t) * r;
      const len = hyp(x - sx, y - sy) + hyp(tx - x, ty - y);
      if (len >= bl || this.clearance(x, y) < need || !this.segmentClear(sx, sy, x, y, need) || !this.segmentClear(x, y, tx, ty, need)) continue;
      best = [[x, y], [tx, ty]]; bl = len;
    }
    return best;
  }

  findPathInner(sx, sy, tx, ty, need) {
    const { w, h } = this;
    let start = this.cellOf(sx, sy);
    if (!this.okCell(start[0], start[1], need)) { start = this.nearestOpen(sx, sy, need); if (!start) return null; }
    let goal = this.cellOf(tx, ty);
    if (!this.okCell(goal[0], goal[1], need)) { goal = this.nearestOpen(tx, ty, need); if (!goal) return null; }
    const N = w * h;
    // 工作陣列重複使用；stamp 不等於這次編號的格子視為還沒碰過，不必每次清空
    if (!this.work) this.work = { g: new Float32Array(N), came: new Int32Array(N), stamp: new Uint32Array(N), closed: new Uint32Array(N), n: 0 };
    const { g, came, stamp, closed } = this.work;
    const run = ++this.work.n;
    const heap = new MinHeap();
    const s = this.idx(start[0], start[1]); const goalK = this.idx(goal[0], goal[1]);
    const hfun = (i, j) => { const dx = Math.abs(i - goal[0]); const dy = Math.abs(j - goal[1]); return (dx + dy) + (Math.SQRT2 - 2) * Math.min(dx, dy); };
    g[s] = 0; came[s] = -1; stamp[s] = run;
    heap.push(s, hfun(start[0], start[1]));
    const dirs = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    let found = false; let expanded = 0;
    while (heap.size) {
      const k = heap.pop();
      if (closed[k] === run) continue;
      closed[k] = run;
      if (k === goalK) { found = true; break; }
      if (++expanded > 400000) break;
      const i = k % w; const j = (k / w) | 0;
      for (const [di, dj, c] of dirs) {
        const ni = i + di; const nj = j + dj;
        if (!this.okCell(ni, nj, need)) continue;
        if (di && dj && (!this.okCell(i + di, j, need) || !this.okCell(i, j + dj, need))) continue; // 不切牆角
        const nk = nj * w + ni;
        if (closed[nk] === run) continue;
        const wallCost = Math.max(0, need + 1.2 - this.cellClear(ni, nj)) * 0.8;
        const ng = g[k] + c * (1 + wallCost);
        if (stamp[nk] !== run || ng < g[nk]) { g[nk] = ng; came[nk] = k; stamp[nk] = run; heap.push(nk, ng + hfun(ni, nj)); }
      }
    }
    if (!found) return null;
    const cells = [];
    for (let k = goalK; k !== -1; k = came[k]) cells.push(k);
    cells.reverse();
    const pts = cells.map((k) => this.center(k % w, (k / w) | 0));
    pts[pts.length - 1] = this.clearance(tx, ty) >= need ? [tx, ty] : pts[pts.length - 1];
    return this.smooth([sx, sy], pts, need);
  }

  okCell(i, j, need) {
    if (!(i >= 0 && j >= 0 && i < this.w && j < this.h && this.cellClear(i, j) >= need)) return false;
    return !this._avoid || !this.avoided(this.x0 + (i + 0.5) * this.cell, this.y0 + (j + 0.5) * this.cell);
  }

  // 拉直路線：能直走就跳過中間點
  smooth(from, pts, need) {
    const out = [];
    let cur = from;
    let i = 0;
    while (i < pts.length) {
      let j = pts.length - 1;
      while (j > i && !this.segmentClear(cur[0], cur[1], pts[j][0], pts[j][1], need)) j--;
      out.push(pts[j]);
      cur = pts[j];
      i = j + 1;
    }
    return out;
  }
}

class MinHeap {
  constructor() { this.k = []; this.p = []; }
  get size() { return this.k.length; }
  push(key, pri) {
    const k = this.k; const p = this.p;
    k.push(key); p.push(pri);
    let i = k.length - 1;
    while (i > 0) {
      const par = (i - 1) >> 1;
      if (p[par] <= p[i]) break;
      [k[par], k[i]] = [k[i], k[par]]; [p[par], p[i]] = [p[i], p[par]];
      i = par;
    }
  }
  pop() {
    const k = this.k; const p = this.p;
    const top = k[0];
    const lk = k.pop(); const lp = p.pop();
    if (k.length) {
      k[0] = lk; p[0] = lp;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1; const r = l + 1; let m = i;
        if (l < k.length && p[l] < p[m]) m = l;
        if (r < k.length && p[r] < p[m]) m = r;
        if (m === i) break;
        [k[m], k[i]] = [k[i], k[m]]; [p[m], p[i]] = [p[i], p[m]];
        i = m;
      }
    }
    return top;
  }
}

// 有走道圖的場景（壓克力巢）：先用 Dijkstra 決定經過哪些走道，再接上房內的短路線。
// lane：-1～1，在走道寬度允許的範圍內偏左或偏右，避免全部踩同一條線。回傳 null 表示不適用或走不通。
export function portalPath(field, geom, sx, sy, tx, ty, need, lane = 0, avoid = null, heading = null) {
  const P = geom.portals;
  if (!P) return null;
  const regionOf = (x, y) => { const id = regionAt(geom, x, y); const r = geom.regions.find((q) => q.id === id); return r ? (r.room || r.id) : null; };
  const A = regionOf(sx, sy); const B = regionOf(tx, ty);
  if (!A || !B || A === B) return null;
  // 節點：每條走道的兩端
  const nodes = [];
  P.forEach((q, i) => {
    const off = lane * Math.max(0, q.half - need - 0.6);
    const sh = ([x, y]) => (q.axis === 'h' ? [x, y + off] : [x + off, y]);
    nodes.push({ q: i, room: q.a, at: sh(q.pa) }, { q: i, room: q.b, at: sh(q.pb) });
  });
  const dist = (a, b) => hyp(a[0] - b[0], a[1] - b[1]);
  // 起點、終點在房內時可接該房的走道口；在走道內時可接該走道兩端
  const touch = (id, n) => n.room === id || P[n.q].id === id;
  // 在走道裡時優先從面朝的那一端出去，到房內再轉身，不在走道裡硬轉
  const inside = P.some((q) => q.id === A);
  const back = (n) => (inside && heading !== null && (n.at[0] - sx) * Math.cos(heading) + (n.at[1] - sy) * Math.sin(heading) < 0 ? 80 : 0);
  const D = nodes.map((n) => (touch(A, n) ? dist([sx, sy], n.at) + back(n) : Infinity));
  const prev = nodes.map(() => -1); const done = nodes.map(() => false);
  for (;;) {
    let k = -1;
    for (let i = 0; i < nodes.length; i++) if (!done[i] && D[i] < Infinity && (k < 0 || D[i] < D[k])) k = i;
    if (k < 0) break;
    done[k] = true;
    for (let i = 0; i < nodes.length; i++) {
      if (done[i] || !(nodes[i].room === nodes[k].room || nodes[i].q === nodes[k].q)) continue;
      const d = D[k] + dist(nodes[k].at, nodes[i].at);
      if (d < D[i]) { D[i] = d; prev[i] = k; }
    }
  }
  let end = -1; let best = Infinity;
  nodes.forEach((n, i) => { if (touch(B, n) && D[i] + dist(n.at, [tx, ty]) < best) { best = D[i] + dist(n.at, [tx, ty]); end = i; } });
  if (end < 0) return null;
  const via = [];
  for (let k = end; k >= 0; k = prev[k]) via.unshift(nodes[k].at);
  // 已經走過第一個對正點、可以直接走到對面，就不必折回去
  if (via.length >= 2) {
    const [p, q] = via; const L2 = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 || 1;
    if (((sx - p[0]) * (q[0] - p[0]) + (sy - p[1]) * (q[1] - p[1])) / L2 > 0 && field.segmentClear(sx, sy, q[0], q[1], need)) via.shift();
  }
  // 房內能直走就直走；被食物盤擋住才搜尋
  const out = []; let cur = [sx, sy];
  for (const g of [...via, [tx, ty]]) {
    if (field.segmentClear(cur[0], cur[1], g[0], g[1], need)) out.push(g);
    else {
      const seg = field.findPath(cur[0], cur[1], g[0], g[1], need, avoid);
      if (!seg || !seg.length) return null;
      out.push(...seg);
    }
    cur = out[out.length - 1];
  }
  return out;
}

// 兩點之間的實際路線長度（mm）；找不到路時回傳 null
export function routeLength(field, ax, ay, bx, by, need) {
  const pts = portalPath(field, field.geom, ax, ay, bx, by, need) || field.findPath(ax, ay, bx, by, need);
  if (!pts || !pts.length) return null;
  let len = 0; let x = ax; let y = ay;
  for (const [px, py] of pts) { len += hyp(px - x, py - y); x = px; y = py; }
  return len;
}
