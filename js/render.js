// Canvas 2D 繪圖：房間、桌面、試管、螞蟻
// 不動的背景（房間、桌面、試管後半）與前景（棉塞、玻璃反光）畫在離屏畫布上，
// 只有鏡頭或畫面尺寸改變時才重畫；每一幀只重畫螞蟻。
// 試管的濕棉、棉塞位置與可走區域都來自同一份設定（config.js 的 WORLD.tube → geometry.js）。
import { DESK, WORLD, MAX_DPR, HUNT, REFUSE, YARD, dishOf, preyOf } from './config.js';
import { gradAt, heightAt, liftAt, theYard, holeAt, useYard } from './yard.js';
import { turnRooms, yardBox } from './place.js';
import { drawBowl, drawHillAnt, drawPond, coverOver, drawYardGround, stoneOver } from './yarddraw.js';
import { drawGap, drawInsect, drawUnder } from './preydraw.js';
import { drawBranch, drawDirt, setGarden } from './soildraw.js';
import { attaNow, casteOf, isAtta } from './species.js';
import { LEG_COLOR, attaFeelers, attaFront, attaGaster, attaLegs, drawLeafBit, drawPellet } from './attadraw.js';
import { deskRect, shapeOf, gateOf, siteInfo, sceneOf, partsOf, larders, leafLarders, larderSlot, nestRooms, nestCorridors, plasterRooms, plasterTunnels } from './geometry.js';
import { dirtCount, dishCap, nestShare, sewInfo } from './life.js';
import { GATE, LEAF_BOX, nestAtPoint, placed } from './leafnest.js';
import { dirtSpot, pileRadius, piled } from './refuse.js';
import { drawDoors, drawEnds, drawLinks, drawShade, drawLeafNest, drawLeafLink, drawLid, drawSewing, drawSilk, leafKey, roomNames } from './leafdraw.js';
// 每一座正在縫的房間縫了幾成
export const sharesOf = (leaf) => Object.fromEntries(placed(leaf).filter((q) => q.nest.site).map((q) => [q.n, nestShare(q.nest)]));
import { seededRandom, fnv1a } from './util.js';
import { bodyCircles, bodyOutside, pilePoint, ANT_SHAPE } from './geometry.js';

const T = WORLD.tube;
const O = WORLD.outworld;
const N = WORLD.acrylic;
const PL = WORLD.plaster;
const R_OUT = T.r + T.glass;
const MOUTH = O.x0;                     // 管口與盒子內壁切齊
const GAP_Y = T.cy + T.r - T.plugGap;   // 棉塞下緣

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
    this.sand = makeSand();
    this.broodPos = new Map();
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
    drawAnt.base = { s: this.dpr * s, x: this.dpr * ox, y: this.dpr * oy };   // 遠看的分格小圖用
  }

  // 鏡頭沒變就沿用上次的背景與前景
  // fast：手指正在拖曳或縮放，葉巢先貼縮圖，停下來再畫清楚
  ensureLayers(scene = 'tube', labels = true, leaf = null, shares = {}) {
    const c = this.cam; const P = partsOf(scene);
    const open = P.acrylic; const duo = P.plaster; const tube = P.tube; const fast = !!leaf && this.fast;
    const V = this.arrange || null; const dirt = attaNow() ? this.dirt : null; const key = `${dirt ? 'D' + dirt : ''}${V ? 'A' + V.key : ''}${scene}${labels ? '+' : '-'}${fast ? 'f' : ''}${leafKey(leaf, shares)}|${this.cv.width}x${this.cv.height}|${c.cx.toFixed(3)},${c.cy.toFixed(3)},${c.scale.toFixed(4)}`;
    if (this.back.key === key) return;
    const s = c.scale;
    const b = this.back.ctx;
    b.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    drawRoom(b, c.vw, c.vh);
    this.worldTransform(b);
    const [vx0, vy0] = c.screenToWorld(0, 0); const [vx1, vy1] = c.screenToWorld(c.vw, c.vh);
    drawDesk(b, this.grain, s, V ? { x0: DESK.x0 - 900, y0: DESK.y0 - 700, x1: DESK.x1 + 900, y1: DESK.y1 + 700 } : deskRect(scene, leaf));
    if (!V || !V.yard) drawOutworld(b, s, this.dpr, this.sand, open, tube, V && V.bare ? '' : P.leaf || '', { fast, view: [vx0, vy0, vx1, vy1] });
    if (dirt && (!V || !V.yard)) drawDirt(b, dirt, dirt[2]);
    if (tube && !P.plug) drawLoosePlug(b, this.fibers);
    if (open) { drawNest(b, s, this.dpr, labels); drawLink(b); }
    if (leaf) {
      for (const { nest, n } of placed(leaf)) drawLeafNest(b, nest, s, this.dpr, { names: labels ? roomNames(leaf, n) : null, share: shares[n] || 0, fast });
      if (!(V && V.bare)) drawLinks(b, leaf);
      for (const { nest } of placed(leaf)) if (nest.kind === 'dark') drawShade(b, nest);
    }
    if (duo) { drawPlaster(b, s, this.dpr, labels); drawLink2(b); }
    if (tube) drawTubeBack(b, s, this.fibers, this.dpr);
    const f = this.front.ctx;
    f.setTransform(1, 0, 0, 1, 0, 0);
    f.clearRect(0, 0, this.front.c.width, this.front.c.height);
    this.worldTransform(f);
    const sides = P.leaf || ''; const own = !P.yard;                    // 大餵食區是新的，牆上沒有舊的開孔
    if (tube) drawTubeFront(f, s, this.fibers, !P.plug); else if (own && !usesDoor(sides, 'w') && !attaNow()) drawCork(f);
    const right = own && !!leaf && !open && this.hole && !usesDoor(sides, 'e'); if (right) drawCorkRight(f);      // 壓克力巢收走後，右牆的開孔也封住
    if (open) drawNestGloss(f);
    if (duo) drawPlasterGloss(f);
    // 三塊互不重疊：試管（或塞子）、壓克力巢與透明管、石膏巢
    const R = R_OUT + 6;
    this.frontRects = tube ? [[T.x0 - R, T.cy - R, O.x0 + 8, T.cy + R]] : own ? [[O.x0 - 8, T.cy - R, O.x0 + 8, T.cy + R]] : [];
    if (right) this.frontRects.push([O.x1 - 2, N.link[1] - 4, O.x1 + 8, N.link[3] + 4]);
    if (open) this.frontRects.push([O.x1 - 1, N.y0 - 2, N.x1 + 2, N.y1 + 2]);
    if (duo) this.frontRects.push([PL.x0 - 4, N.y1 + 2, PL.x1 + 4, PL.y1 + 4]);
    this.back.key = key; this.front.key = key;
  }

  // 切葉蟻的土堆：在哪裡、畫幾顆。位置只在擺法或盤子改變時重算
  dirtOf(save) { const k = [sceneOf(save), save.feeders.sugar.x, save.feeders.sugar.y, save.feeders.water.x, save.feeders.water.y, save.refuse.at].join(); if (this.dirtKey !== k) { this.dirtKey = k; this.dirtAt = dirtSpot(save); } const [x, y, most] = this.dirtAt; return [x, y, Math.min(most, Math.floor(dirtCount(save) / 3) * 3)]; }
  // 擺放模式：拿起來的那一座（或餵食區）跟著手指，所有的管子照「放在這裡會怎麼接」即時畫出來
  drawArrange(A, lid = 1) {
    A.think(); const D = A.save; useYard(D); if (isAtta(D)) { setGarden(D); this.dirt = this.dirtOf(D); } const { ctx, cam } = this; const s = cam.scale; const d = A.drag; const yard = !!d && d.what === 'yard'; const hold = d && !yard ? d.what : -1; const plan = d && d.plan; const look = d && d.look; const all = placed(D.leaf);
    const FLAG = { to: -1, pts: [], a: { w: [0, 0], d: [0, 0] }, b: { w: [0, 0], d: [0, 0], R: -1 } }; const flip = D.leaf.nests.map((q, i) => !!look && !!look.D.leaf.nests[i].turn !== !!q.turn); const nests = D.leaf.nests.map((q, i) => (!d ? q : { ...q, ...(flip[i] && i !== hold ? { turn: !q.turn, rooms: turnRooms(q.rooms, LEAF_BOX[q.side]) } : {}), ...(q.kind === 'soil' ? {} : { tube: (look ? look.D.leaf.nests[i].tube : q.tube) ? FLAG : undefined }) })); const leaf = { ...D.leaf, nests: nests.map((q, i) => (i === hold ? { ...q, side: null } : q)) };
    this.arrange = { key: d ? `${A.v}|${hold}|${yard}|${nests.map((q, i) => (q.tube ? 1 : 0) + (flip[i] ? 2 : 0)).join('')}` : `${A.v}`, yard, bare: !!d }; this.fast = true; try { this.ensureLayers(sceneOf(D), false, leaf, {}); } finally { this.fast = false; } this.arrange = null;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(this.back.c, 0, 0); this.worldTransform(ctx); const O2 = WORLD.outworld; const inYard = (a) => a.x > O2.x0 && a.x < O2.x1 && a.y > O2.y0 && a.y < O2.y1; const inBox = (a, n) => { const B = LEAF_BOX[D.leaf.nests[n].side]; return a.x > B.x0 && a.x < B.x1 && a.y > B.y0 && a.y < B.y1; };
    const dishes = () => { for (const k of ['sugar', 'water']) drawDish(ctx, k, D.feeders[k], D.food, false, s, dishCap(D, k)); }; const ants = (want) => { for (const a of D.colony.ants) if (want(a)) { const pose = A.sim.pose(a.id); if (inYard(a) && raise(a) !== a) drawAnt(ctx, raise(a), s, false, pose && { ...pose, gy: pose.gy - liftAt(pose.gx, pose.gy), ga: tilt(pose.gx, pose.gy, pose.ga) }); else drawAnt(ctx, a, s, false, pose); } }; drawAnt.crowd = true;
    const shut = (n) => { const q = D.leaf.nests[n]; if (q.kind === 'dark') drawLid(ctx, q.side, lid); }; const frame = (B, c, w = 2) => { ctx.save(); ctx.strokeStyle = c; ctx.lineWidth = w / s; ctx.setLineDash([7 / s, 5 / s]); ctx.strokeRect(B.x0 - 3, B.y0 - 3, B.x1 - B.x0 + 6, B.y1 - B.y0 + 6); ctx.restore(); }; const grip = (B, c) => { const x = (B.x0 + B.x1) / 2; const y = (B.y0 + B.y1) / 2; const r = 15 / s; ctx.save(); ctx.fillStyle = 'rgba(60,40,16,0.72)'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = c; ctx.lineWidth = 2 / s; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; for (let k = 0; k < 4; k++) { ctx.save(); ctx.translate(x, y); ctx.rotate(k * Math.PI / 2); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(r * 0.62, 0); ctx.moveTo(r * 0.38, -r * 0.22); ctx.lineTo(r * 0.62, 0); ctx.lineTo(r * 0.38, r * 0.22); ctx.stroke(); ctx.restore(); } ctx.restore(); };
    const YB = yardBox(); if (!d) { dishes(); ants(() => true); for (const { n } of all) shut(n); for (const { nest } of all) { frame(LEAF_BOX[nest.side], 'rgba(255,246,220,0.75)'); grip(LEAF_BOX[nest.side], '#fff3cf'); } frame(YB, 'rgba(255,246,220,0.75)'); grip(YB, '#fff3cf'); return; }
    // 拿在手上的：別座先畫好，再畫影子和它自己、管子（放不下的地方不畫它的管子），最後是它裡面的螞蟻
    const bad = !!d.why; const by = d.at || d.by; const tone = bad ? '#ff7a5c' : '#ffd65f'; const HB = yard ? YB : LEAF_BOX[D.leaf.nests[hold].side]; // 遠看的螞蟻小圖直接給完整的座標轉換（drawAnt.base），所以移動和轉半圈也要告訴它：s 是負的就是轉半圈
    const shift = (dx, dy, f, k = 1) => { const b = drawAnt.base; drawAnt.base = { s: b.s * k, x: b.x + b.s * dx, y: b.y + b.s * dy }; ctx.save(); ctx.translate(dx, dy); if (k < 0) ctx.rotate(Math.PI); f(); ctx.restore(); drawAnt.base = b; };
    const held = (f) => shift(...by, f); const spin = (n, f) => { const B = LEAF_BOX[D.leaf.nests[n].side]; if (flip[n]) shift(B.x0 + B.x1, B.y0 + B.y1, f, -1); else f(); };
    if (!yard) { dishes(); ants(inYard); } for (const { n } of all) if (n !== hold) spin(n, () => ants((a) => !inYard(a) && inBox(a, n))); for (const { n } of all) if (n !== hold) shut(n);
    held(() => { ctx.save(); ctx.globalAlpha = 0.24; ctx.fillStyle = '#2a1804'; ctx.fillRect(HB.x0 + 7, HB.y0 + 9.8, HB.x1 - HB.x0, HB.y1 - HB.y0); ctx.restore(); if (yard) drawOutworld(ctx, s, this.dpr, this.sand, false, false, '', { fast: true }); else spin(hold, () => drawLeafNest(ctx, nests[hold], s, this.dpr, { fast: true })); });
    const live = plan ? plan.D : { ...D, leaf: { ...D.leaf, nests: D.leaf.nests.map((q, i) => (bad && (i === hold || yard || (q.tube && q.tube.to === hold)) ? { ...q, side: null } : q)), doors: bad ? D.leaf.doors.filter((q) => !yard && ![q.a, q.b].some((R) => Math.floor(R / 20) === hold)) : D.leaf.doors } };
    if (!(bad && yard)) { ctx.save(); if (yard && plan) ctx.translate(...by); useYard(live); const p = partsOf(sceneOf({ ...D, yard: live.yard, leaf: live.leaf })); drawHoles(ctx, p.leaf || ''); drawLinks(ctx, live.leaf, true); ctx.restore(); useYard(D); }
    if (yard) held(() => { dishes(); ants(inYard); }); else held(() => spin(hold, () => ants((a) => !inYard(a) && inBox(a, hold))));
    held(() => { if (!yard) shut(hold); frame(HB, tone, 3); });
    if (bad) { const x = (HB.x0 + HB.x1) / 2 + by[0]; const y = (HB.y0 + HB.y1) / 2 + by[1]; ctx.save(); ctx.font = `700 ${15 / s}px sans-serif`; const w = ctx.measureText(d.why).width; ctx.fillStyle = 'rgba(150,44,24,0.92)'; ctx.beginPath(); ctx.rect(x - w / 2 - 10 / s, y - 14 / s, w + 20 / s, 28 / s); ctx.fill(); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(d.why, x, y); ctx.restore(); }
  }

  // 前景（玻璃、塞子、反光）只貼有東西又看得到的那幾塊，不必每次都疊一整張透明圖
  drawFront(ctx) {
    const W = this.cv.width; const H = this.cv.height; const c = this.cam; const k = this.dpr * c.scale; const [ox, oy] = c.worldToScreen(0, 0);
    for (const [x0, y0, x1, y1] of this.frontRects) {
      const l = Math.max(0, Math.floor(this.dpr * ox + x0 * k)); const t = Math.max(0, Math.floor(this.dpr * oy + y0 * k));
      const r = Math.min(W, Math.ceil(this.dpr * ox + x1 * k)); const b = Math.min(H, Math.ceil(this.dpr * oy + y1 * k));
      if (r > l && b > t) ctx.drawImage(this.front.c, l, t, r - l, b - t, l, t, r - l, b - t);
    }
  }

  // 獵物：麵包蟲一節一節畫，其他四種整隻畫
  drawQuarry(ctx, H) {
    if (!preyOf(H.kind).rigid) { drawPrey(ctx, H.seg, H.meat, H.state === 'dead', 1); return; }
    const yard = H.under !== undefined && theYard(); const at = yard && holeAt(yard, H.under); const q = at && at.k === 'stones' && at.q; const x = q && WORLD.outworld.x0 + q[0]; const y = q && WORLD.outworld.y0 + q[1];
    if (q) drawGap(ctx, x, y, q[2], H.heading); drawInsect(ctx, H, this.cam.scale * this.dpr); if (q) { drawUnder(ctx, x, y, q[2], H.heading); stoneOver(ctx, at.i); } else if (at) coverOver(ctx, at.k, at.i);
  }

  // state：{ save, selectedId, sim, debugNav }
  draw(state) {
    const { ctx, cam } = this;
    const s = cam.scale;
    const save = state && state.save;
    const sewn = save && save.leaf ? sewInfo(save) : null; const weaver = (state && state.weaver) || null;
    this.hole = !!save && save.colony.equipment.some((q) => q.type === 'acrylic');
    if (save && isAtta(save)) { setGarden(save); this.dirt = this.dirtOf(save); }
    this.ensureLayers(sceneOf(save), !(save && save.settings && save.settings.nestLabels === false), save && save.leaf, save && save.leaf ? sharesOf(save.leaf) : {});
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.back.c, 0, 0);
    const sim = state && state.sim;
    if (state && state.save) {
      this.worldTransform(ctx);
      const sel = state.selectedId;
      // 蟻后先畫，工蟻疊在上面
      const ants = state.save.colony.ants;
      // 食物盤、卵堆在螞蟻底下
      if (state.save.feeders) for (const kind of ['sugar', 'water']) drawDish(ctx, kind, state.save.feeders[kind], state.save.food, state.placing === kind, s, dishCap(state.save, kind));
      if (save.leaf) for (const { nest, n } of placed(save.leaf)) if (nest.site && nest.kind !== 'soil') drawSewing(ctx, nest, nestShare(nest), sewn && sewn.n === n && weaver ? weaver.leaves : null, s * this.dpr);
      drawLarder(ctx, state.save, weaver);
      const bin = state.refuse || null; const held = bin ? bin.carried() : new Map(); this.drawRefuse(ctx, state.save, s, bin, held);
      this.drawBrood(ctx, state.save, false, weaver);
      const H = state.save.hunt;
      if (H && state.hunter) drawScent(ctx, state.hunter, H.t);
      if (H && H.state !== 'removed') this.drawQuarry(ctx, H);
      const carry = state.carry || null;
      // 畫面外的螞蟻不畫（位置照常更新）
      const [vx0, vy0] = cam.screenToWorld(0, 0); const [vx1, vy1] = cam.screenToWorld(cam.vw, cam.vh);
      const seen = (a) => a.x > vx0 - 12 && a.x < vx1 + 12 && a.y > vy0 - 12 && a.y < vy1 + 12;
      const glow = state.glow || NO_GLOW;
      drawAnt.crowd = (this.drawn || 0) > 24;     // 依上一次畫面裡的數量決定
      this.drawn = 0;
      for (const a of ants) if (a.caste === 'queen') drawAnt(ctx, a, s, a.id === sel, sim && sim.pose(a.id));
      for (const a of ants) if (a.caste !== 'queen' && seen(a)) {
        this.drawn++; const pose = sim && sim.pose(a.id); const up = raise(a);
        if (up === a) drawAnt(ctx, a, s, a.id === sel, pose);
        else if (!attaNow() && a.size * s >= (drawAnt.crowd ? 62 : 30)) drawHillAnt(ctx, a, pose, PARTS, a.id === sel, s);      // 拉近看：站在坡面上
        else drawAnt(ctx, up, s, a.id === sel, pose && { ...pose, gy: pose.gy - liftAt(pose.gx, pose.gy), ga: tilt(pose.gx, pose.gy, pose.ga) });
        if (carry && carry.has(a.id)) { if (attaNow() && carry.get(a.id) === 'sugar') carryLeaf(ctx, up, s); else drawDroplet(ctx, up, carry.get(a.id)); }
        if (glow.size && glow.has(a.id)) drawGlow(ctx, a, pose, glow.get(a.id), s);
      }
      if (state.save.move || Object.keys(state.save.tend.carry).length || (weaver && weaver.weave.size)) this.drawBrood(ctx, state.save, true, weaver);   // 正在搬運、吐絲的畫在工蟻嘴邊
      for (const w of state.save.refuse.items) if (held.has(w.id)) { const p = bin.spot(w, held.get(w.id)); drawWaste(ctx, w, p && { ...p, y: p.y - liftAt(p.x, p.y) }); }      // 咬在嘴邊的
      // 互相餵食：嘴邊一小滴糖水
      if (state.chores) for (const j of state.chores.jobs) if (j.on && j.kind === 'feed') { const a = ants.find((q) => q.id === j.ids[1]); if (a && seen(a)) drawDroplet(ctx, raise(a), 'sugar', 0.055); }
      if (weaver && weaver.pellets) for (const id of weaver.pellets()) { const a = ants.find((q) => q.id === id); if (a && seen(a)) { const u = raise(a); const d = u.size * styleOf(a).S.mandible + 0.5; drawPellet(ctx, u.x + Math.cos(u.a) * d, u.y + Math.sin(u.a) * d, Math.max(0.75, a.size * 0.17), id.charCodeAt(id.length - 1)); } }
      if (weaver) for (const a of ants) {
        const w = weaver.weave.get(a.id); const tk = w && w.s === 'sew' && sim && sim.taskOf(a.id);
        if (tk && tk.docked) drawSilk(ctx, a.x + Math.cos(a.a) * a.size * 0.62, a.y + Math.sin(a.a) * a.size * 0.62, a.a, performance.now() / 1000, a.size * 9);
        const m = weaver.haul.get(a.id); if (m && m.s === 'back') drawMeat(ctx, a);
      }
      if (H) {
        for (const a of ants) if (H.roles[a.id] && H.roles[a.id].r === 'carry') drawMeat(ctx, raise(a));
        if (H.clamp > 0) { const k = midOf(H.kind); drawTweezers(ctx, H.seg[k], H.seg[k - 1], 1, gripOf(H.kind, k)); }
      }
      // 蟻后巢的蓋子：近看時打開。lid：0 蓋著、1 打開（main.js 的 openLid）
      if (save.leaf) for (const { nest } of placed(save.leaf)) if (nest.kind === 'dark') drawLid(ctx, nest.side, state.lid === undefined ? 1 : state.lid);
      if (state.swept) {
        // 清理：整堆往上飄走並淡出，0.7 秒
        const u = (performance.now() - state.swept.t0) / 700;
        if (u >= 1) state.swept = null; else { ctx.save(); ctx.globalAlpha = 1 - u * u; ctx.translate(0, -12 * u * u); for (const w of state.swept.items) drawWaste(ctx, w, w); ctx.restore(); }
      }
      if (state.lifted) {
        // 鑷子夾起來帶走：0.6 秒的收尾畫面，不影響任何資料
        const u = (performance.now() - state.lifted.t0) / 600;
        if (u >= 1) state.lifted = null;
        else {
          ctx.save(); ctx.globalAlpha = 1 - u * u; ctx.translate(0, -14 * u * u);
          this.drawQuarry(ctx, state.lifted); const K = midOf(state.lifted.kind);
          const live = state.lifted.meat.findIndex((m) => m > 0); const k = Math.max(1, live < 0 ? K : Math.min(K, Math.max(live, 1)));
          drawTweezers(ctx, state.lifted.seg[k], state.lifted.seg[k - 1], 1, gripOf(state.lifted.kind, k));
          ctx.restore();
        }
      }
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.drawFront(ctx);
    if (state && state.putAway) {
      // 收走舊試管：1.4 秒往左滑出去並淡出。只是畫面，資料在開始時就記好了
      const u = (performance.now() - state.putAway) / 1400;
      if (u >= 1) { state.putAway = 0; state.gone = null; }
      else {
        this.worldTransform(ctx); const gone = state.leaving || { tube: true };
        if (gone.tube) {
          ctx.save(); ctx.globalAlpha = Math.min(1, 2 - 2 * u); ctx.translate(-170 * u * u, 0);
          drawLoosePlug(ctx, this.fibers); drawTubeBack(ctx, s, this.fibers, 0); drawTubeFront(ctx, s, this.fibers, true);
          ctx.restore();
        }
        if (state.gone) { const { nest, side, from } = state.gone; const [dx, dy] = LEAF_BOX[side].dir; ctx.save(); ctx.globalAlpha = Math.min(1, 2 - 2 * u); ctx.translate(dx * 170 * u * u + (from ? from[0] : 0), dy * 170 * u * u + (from ? from[1] : 0)); drawLeafNest(ctx, { ...nest, side, site: false }, s, this.dpr, { fast: true }); ctx.restore(); }
        if (gone.acrylic) { ctx.save(); ctx.globalAlpha = Math.min(1, 2 - 2 * u); ctx.translate(190 * u * u, 0); drawNest(ctx, s, this.dpr, false); drawLink(ctx); if (gone.plaster) { drawPlaster(ctx, s, this.dpr, false); drawLink2(ctx); } ctx.restore(); }
      }
    }

    if (state && state.debugNav && sim) this.drawDebug(state);

    // 選取標示（畫面座標，線寬固定）
    if (state && state.save && state.selectedId) {
      const a = state.save.colony.ants.find((x) => x.id === state.selectedId);
      if (a) {
        ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        const p = sim && sim.pose(a.id);
        const mx = p ? (a.x + p.gx) / 2 : a.x; const my = p ? (a.y + p.gy) / 2 : a.y;
        const [sx, sy] = cam.worldToScreen(mx, my - liftAt(mx, my));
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
    for (const o of sim.field.obstacles) { ctx.beginPath(); ctx.arc(o.x, o.y, o.r, 0, Math.PI * 2); ctx.stroke(); }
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
      const bad = new Set(bodyOutside(sim.geom, circles, sim.field.obstacles));
      for (const c of circles) {
        ctx.strokeStyle = bad.has(c.id) ? 'rgba(255,60,60,1)' : 'rgba(90,255,140,0.9)';
        ctx.beginPath(); ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }

  // 點到食物盤：熱區至少 22 CSS 像素
  hitDish(sx, sy, save) {
    if (!save || !save.feeders) return null;
    const s = this.cam.scale;
    const [wx, wy] = this.cam.screenToWorld(sx, sy);
    for (const kind of ['sugar', 'water']) {
      const f = save.feeders[kind];
      if (Math.hypot(f.x - wx, f.y - wy) * s <= Math.max(22, (dishOf(f).r + 0.4) * s)) return kind;
    }
    return null;
  }

  // 點到垃圾堆
  hitPile(sx, sy, save) {
    if (!save || !save.refuse.at) return false; const n = piled(save).length; if (!n) return false;
    const [wx, wy] = this.cam.screenToWorld(sx, sy); const [x, y] = save.refuse.at; return Math.hypot(x - wx, y - wy) * this.cam.scale <= Math.max(22, pileRadius(n) * this.cam.scale);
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
      const d = Math.hypot(mx - wx, my - liftAt(mx, my) - wy) * s;
      const lim = Math.max(22, a.size * 0.6 * s);
      if (d <= lim && d < bestD) { best = a; bestD = d; }
    }
    return best;
  }
}

// ---------- 房間（畫面座標，靜態） ----------
function drawRoom(ctx, w, h) {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#f3ead6');
  g.addColorStop(1, '#d9c39c');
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

// rect：桌面的範圍。左邊或上方有巢、巢被拖遠時，桌子跟著變大
function drawDesk(ctx, grain, s, rect) {
  const W = rect.x1 - rect.x0; const H = rect.y1 - rect.y0; ctx.save(); ctx.translate(rect.x0, rect.y0);

  // 牆面（桌子後方）
  const wall = ctx.createLinearGradient(0, -260, 0, 0);
  wall.addColorStop(0, '#f6eedc');
  wall.addColorStop(1, '#e8dabb');
  ctx.fillStyle = wall;
  ctx.fillRect(-400, -260, W + 800, 260);
  // 窗戶照在牆上的光
  const wl = ctx.createRadialGradient((T.x0 + T.x1) / 2 + 20, -8, 4, (T.x0 + T.x1) / 2 + 20, -8, 150);
  wl.addColorStop(0, 'rgba(255,250,232,0.55)');
  wl.addColorStop(1, 'rgba(255,250,232,0)');
  ctx.fillStyle = wl;
  ctx.fillRect(-400, -260, W + 800, 260);
  // 牆面細紋（灰泥）
  ctx.strokeStyle = 'rgba(150,115,60,0.05)';
  ctx.lineWidth = 0.6;
  for (let y = -250; y < 0; y += 9) { ctx.beginPath(); ctx.moveTo(-400, y); ctx.lineTo(W + 400, y + 3); ctx.stroke(); }
  // 牆角陰影
  const ao = ctx.createLinearGradient(0, -10, 0, 0);
  ao.addColorStop(0, 'rgba(0,0,0,0)');
  ao.addColorStop(1, 'rgba(90,55,15,0.28)');
  ctx.fillStyle = ao;
  ctx.fillRect(-400, -10, W + 800, 10);

  // 桌子在地面上的陰影
  const fl = ctx.createLinearGradient(0, H, 0, H + 70);
  fl.addColorStop(0, 'rgba(90,55,15,0.32)');
  fl.addColorStop(1, 'rgba(90,55,15,0)');
  ctx.fillStyle = fl;
  ctx.fillRect(-10, H + 10, W + 20, 70);

  // 桌面
  const top = ctx.createLinearGradient(0, 0, 0, H);
  top.addColorStop(0, '#d7a565');
  top.addColorStop(0.5, '#e2b577');
  top.addColorStop(1, '#d9a96a');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, H);

  // 木紋
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
  for (let row = 0; row < H; row += WORLD.h) for (const L of grain.lines) {
    ctx.strokeStyle = L.dark ? `rgba(140,85,30,${L.alpha})` : `rgba(255,240,208,${L.alpha})`;
    ctx.lineWidth = L.w;
    ctx.beginPath();
    for (let u = 0; u < W + 16; u += 16) {
      const x = Math.min(u, W); const y = row + L.y + Math.sin(x * L.freq + L.ph) * L.amp;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  for (const k of grain.knots) {
    for (let i = 0; i < 4; i++) {
      ctx.strokeStyle = `rgba(130,78,28,${0.16 - i * 0.03})`;
      ctx.lineWidth = 0.7;
      ctx.beginPath(); ctx.ellipse(k.x, k.y, k.r * 2.4 + i * 3, k.r + i * 1.6, 0, 0, Math.PI * 2); ctx.stroke();
    }
  }
  // 拼板縫
  ctx.strokeStyle = 'rgba(120,72,26,0.3)';
  ctx.lineWidth = 0.7;
  for (let y = 140; y < H - 60; y += 140) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }

  // 窗光
  const lx = (T.x0 + T.x1) / 2 + 20; const ly = T.cy + 15;
  const light = ctx.createRadialGradient(lx, ly, 10, lx, ly, 260);
  light.addColorStop(0, 'rgba(255,248,226,0.30)');
  light.addColorStop(0.5, 'rgba(255,240,206,0.12)');
  light.addColorStop(1, 'rgba(255,240,206,0)');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, W, H);
  // 桌面靠牆處較暗（牆角的環境光遮蔽）
  const deskAo = ctx.createLinearGradient(0, 0, 0, 16);
  deskAo.addColorStop(0, 'rgba(110,65,18,0.3)');
  deskAo.addColorStop(1, 'rgba(110,65,18,0)');
  ctx.fillStyle = deskAo;
  ctx.fillRect(0, 0, W, 16);
  // 四角變暗
  const vig = ctx.createRadialGradient(W / 2, H / 2, 120, W / 2, H / 2, 420);
  vig.addColorStop(0, 'rgba(120,75,25,0)');
  vig.addColorStop(1, 'rgba(120,75,25,0.16)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // 桌緣（正面厚度）
  const edge = ctx.createLinearGradient(0, H, 0, H + 12);
  edge.addColorStop(0, '#b98848');
  edge.addColorStop(0.25, '#c69654');
  edge.addColorStop(1, '#9c6f36');
  ctx.fillStyle = edge;
  ctx.fillRect(0, H, W, 12);
  ctx.fillStyle = 'rgba(255,240,205,0.6)';
  ctx.fillRect(0, H, W, 0.8);
  ctx.restore();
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
  if (dpr) tubeShadow(ctx, s, dpr);
  // 透過玻璃看到的桌面（稍微變冷、變亮）
  ctx.save();
  capsulePath(ctx, T.x0, MOUTH, T.cy, R_OUT);
  ctx.clip();
  ctx.fillStyle = 'rgba(205,225,230,0.16)';
  ctx.fillRect(T.x0 - R_OUT, T.cy - R_OUT, MOUTH - T.x0 + 2 * R_OUT, 2 * R_OUT);

  // 內部底面的弧形陰影（圓柱感）
  const inner = ctx.createLinearGradient(0, T.cy - T.r, 0, T.cy + T.r);
  inner.addColorStop(0, 'rgba(0,0,0,0.12)');
  inner.addColorStop(0.3, 'rgba(255,255,255,0.04)');
  inner.addColorStop(0.75, 'rgba(0,0,0,0.02)');
  inner.addColorStop(1, 'rgba(0,0,0,0.16)');
  ctx.fillStyle = inner;
  ctx.fillRect(T.x0 - T.r, T.cy - T.r, MOUTH - T.x0 + T.r, 2 * T.r);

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

// 投影：把形狀畫在畫面外，只讓陰影落在桌上（陰影位移以畫布像素計算）
function tubeShadow(ctx, s, dpr) {
  ctx.save();
  const OFF = 4000 / s;
  // 只落在盒子外面：管口穿過盒壁，陰影不會畫到沙地上
  ctx.beginPath(); ctx.rect(T.x0 - 60, T.cy - 60, O.x0 - O.wall - T.x0 + 60, 120); ctx.clip();
  ctx.shadowColor = 'rgba(20,10,0,0.32)';
  ctx.shadowBlur = Math.min(60, 6 * s * dpr);
  ctx.shadowOffsetX = (OFF + 1.5) * s * dpr;
  ctx.shadowOffsetY = 7.5 * s * dpr;
  ctx.fillStyle = '#000';
  capsulePath(ctx, T.x0 - OFF, T.x1 - OFF, T.cy, R_OUT * 0.92);
  ctx.fill();
  ctx.restore();
}

function drawTubeFront(ctx, s, fibers, open) {
  // 乾棉塞（伸出管口）。搬家時已拔掉
  if (!open) drawPlug(ctx, fibers);
  drawTubeGlass(ctx);
}

function drawPlug(ctx, fibers) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(T.plugStart, T.cy - T.r, T.x1 - T.plugStart, 2 * T.r);
  ctx.ellipse(T.x1 + 3, T.cy, 7, T.r + 1.2, 0, 0, Math.PI * 2);
  ctx.clip();
  // 下緣留一條縫：工蟻從這裡進出覓食區（與 geometry.js 的 plug-gap 同一尺寸）
  ctx.beginPath();
  ctx.rect(T.plugStart - 1, T.cy - T.r - 3, 40, GAP_Y - (T.cy - T.r - 3));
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
}

function drawTubeGlass(ctx) {
  // 玻璃管壁
  const lw = T.glass;
  ctx.lineWidth = lw;
  const wallG = ctx.createLinearGradient(0, T.cy - R_OUT, 0, T.cy + R_OUT);
  wallG.addColorStop(0, 'rgba(235,248,252,0.75)');
  wallG.addColorStop(0.5, 'rgba(200,225,232,0.25)');
  wallG.addColorStop(1, 'rgba(150,180,190,0.7)');
  ctx.strokeStyle = wallG;
  capsulePath(ctx, T.x0, MOUTH, T.cy, T.r + lw / 2);
  ctx.stroke();

  // 管口唇緣
  // 管子穿過盒壁，管口與內壁切齊：唇緣只是一道細邊，走過去的螞蟻不會被粗圈蓋住
  ctx.fillStyle = 'rgba(232,246,251,0.32)'; ctx.fillRect(MOUTH - 0.7, T.cy - T.r, 0.7, 2 * T.r);
  ctx.fillStyle = 'rgba(232,246,251,0.95)';
  for (const y of [T.cy - R_OUT - 0.5, T.cy + T.r - 0.1]) { roundRect(ctx, MOUTH - 1.5, y, 2.1, T.glass + 0.6, 0.7); ctx.fill(); }

  // 反光
  ctx.save();
  capsulePath(ctx, T.x0, MOUTH, T.cy, R_OUT);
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
// 站在山坡或枯木上：畫面上往上抬，方向也照坡面轉。平地上直接回傳原本那一隻
const tilt = (x, y, a) => { const [dx, dy] = gradAt(x, y, 1.6); return dx || dy ? Math.atan2(Math.sin(a) - YARD.lift * (dx * Math.cos(a) + dy * Math.sin(a)), Math.cos(a)) : a; };
function raise(a) { const h = theYard() ? heightAt(a.x, a.y) : 0; return h < 0.05 ? a : { ...a, y: a.y - h * YARD.lift, a: tilt(a.x, a.y, a.a), size: a.size * (1 + h * 0.004) }; }

// 黑棘蟻和切葉蟻（依階級）的畫法放在同一個格式裡：身體比例、腳、腹部、頭胸、觸角
const styles = new Map();
function styleOf(a) {
  const q = a.caste === 'queen'; const kind = attaNow() ? casteOf(a) : q ? 'q' : 'w'; let st = styles.get(kind); if (st) return st; const S = shapeOf(a);
  st = attaNow() ? { kind, S, L: { minim: 3.2, media: 5.8, major: 9.3, queen: 12.6 }[kind], legs: attaLegs(kind), reach: 1, leg: LEG_COLOR, body: '#5a2a14', gaster: (g, L) => attaGaster(g, L, kind), front: (g, L) => attaFront(g, L, kind), feel: (g, L, ap) => attaFeelers(g, L, kind, ap), box: 0.62, back: 0.56, near: S.mandible + 0.05, far: Math.max(S.mandible, S.hx + S.hl * 0.42 + 0.17) + 0.06 }
    : { kind, S, L: 6.8, legs: LEGS, reach: q ? 0.88 : 1, leg: [LEG], body: BODY, gaster: (g, L, rx, ry, sel, s) => drawGaster(g, L, q, rx, ry, sel, s), front: (g, L) => drawFrontBody(g, L, q, S), feel: (g, L, ap) => drawAntennae(g, L, ap, S), box: 0.48, back: 0.5, near: 0.58, far: 0.86 };
  styles.set(kind, st); return st;
}
const ringOn = (ctx, rx, ry, s) => { ctx.strokeStyle = 'rgba(255,214,120,0.6)'; ctx.lineWidth = Math.max(0.3, 1.2 / s); ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.stroke(); };

export function drawAnt(ctx, a, s, selected, pose) {
  const L = a.size;
  const q = a.caste === 'queen'; const st = styleOf(a);
  const S = st.S;
  const gx = pose ? pose.gx : a.x - Math.cos(a.a) * S.gaster.c * L;
  const gy = pose ? pose.gy : a.y - Math.sin(a.a) * S.gaster.c * L;
  const ga = pose ? pose.ga : a.a;
  const gait = pose ? pose.gait : 0.2;
  const ap = pose ? pose.antPhase : 0;
  const grx = S.gaster.rx * L; const gry = S.gaster.ry * L;

  // 遠景簡化：螢幕上小於 9 像素時只畫輪廓（資料不變）
  if (L * s < 9) {
    ctx.fillStyle = st.body;
    ctx.save(); ctx.translate(gx, gy); ctx.rotate(ga);
    ctx.beginPath(); ctx.ellipse(0, 0, grx, gry, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.a);
    ctx.beginPath(); ctx.ellipse(0.24 * L, 0, 0.24 * L, 0.09 * L, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    return;
  }
  // 遠看（螢幕上小於約 26 像素）：腳步與觸角都用預先畫好的分格小圖，一隻只要貼兩張圖。
  // 拉近但畫面裡螞蟻很多時：身體和腳用較細的分格，觸角照常逐幀畫。
  const far = L * s < 26;
  if (!q && !selected && drawAnt.base && (far || (drawAnt.crowd && L * s < 110))) {
    const F = antFrames(s, far, st); const k = L / F.L;
    const n = Math.floor(frac(gait) * F.gaits) % F.gaits + (far ? F.gaits * (Math.floor(frac(ap / 6.2832) * F.feels) % F.feels) : 0);
    const i = n % F.cols; const j = (n / F.cols) | 0;
    const cg = Math.cos(ga) * k; const sg = Math.sin(ga) * k; const ca = Math.cos(a.a) * k; const sa = Math.sin(a.a) * k;
    // 直接給完整的座標轉換，不必每隻存取一次繪圖狀態
    const b = drawAnt.base;
    ctx.setTransform(b.s * ca, b.s * sa, -b.s * sa, b.s * ca, b.s * a.x + b.x, b.s * a.y + b.y);
    ctx.drawImage(F.c, i * F.fw, j * F.fh, F.fw, F.fh, F.fx, F.fy, F.fW, F.fH);
    if (!far) { ctx.lineCap = 'round'; ctx.lineJoin = 'round'; st.feel(ctx, F.L, ap); }
    ctx.setTransform(b.s * cg, b.s * sg, -b.s * sg, b.s * cg, b.s * gx + b.x, b.s * gy + b.y);
    ctx.drawImage(F.c, 0, F.gy, F.gw, F.gh, F.gx, F.gY, F.gW, F.gH);
    ctx.setTransform(b.s, 0, 0, b.s, b.x, b.y);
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
  drawLegs(ctx, L, st, gait);
  ctx.restore();

  if (!q && !selected && L * s < 34) {
    const sp = antSprite(L, s, st);
    ctx.save(); ctx.translate(gx, gy); ctx.rotate(ga);
    ctx.drawImage(sp.gaster.c, sp.gaster.x, sp.gaster.y, sp.gaster.w, sp.gaster.h);
    ctx.restore();
    ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.a);
    ctx.drawImage(sp.front.c, sp.front.x, sp.front.y, sp.front.w, sp.front.h);
    st.feel(ctx, L, ap);
    ctx.restore();
    return;
  }

  // 腹部
  ctx.save(); ctx.translate(gx, gy); ctx.rotate(ga);
  st.gaster(ctx, L, grx, gry, selected, s); if (selected && attaNow()) ringOn(ctx, grx, gry, s);
  ctx.restore();

  // 腹柄、胸、頭、觸角
  ctx.save(); ctx.translate(a.x, a.y); ctx.rotate(a.a);
  st.front(ctx, L); st.feel(ctx, L, ap);
  ctx.restore();
}

// 扛著葉子：葉片咬在嘴上，舉在頭的前上方；有些葉子上坐著一隻微型工蟻
function carryLeaf(ctx, a, s) {
  const n = parseInt(a.id.slice(-3), 36) || 0; const k = 0.62; const x = a.x + Math.cos(a.a) * a.size * k; const y = a.y + Math.sin(a.a) * a.size * k; const size = Math.max(4.6, a.size * (0.9 + (n % 4) * 0.07)); drawLeafBit(ctx, x, y, a.a + (n % 3 - 1) * 0.4, size, n);
  if (n % 4 === 0 && a.size > 4.2) drawAnt(ctx, { x: x + Math.cos(a.a) * 0.4, y: y + Math.sin(a.a) * 0.4, a: a.a + 2.2, size: 2.4, caste: 'worker', id: 'rider' }, s, false, null);
}

function drawLegs(ctx, L, st, gait) {
  const stride = 0.2 * L;
  const { reach } = st;
  // 六隻腳分成粗、中、細三段，各用一條路徑一次畫完（外觀相同，筆畫數由 18 減為 3）
  const seg = [];
  for (const side of [-1, 1]) {
    for (const [pair, bx, by, tx, ty] of st.legs) {
      // 三腳交替：左前、右中、左後一組；右前、左中、右後一組
      const groupA = (side < 0 && pair !== 1) || (side > 0 && pair === 1);
      const u = frac(gait + (groupA ? 0 : 0.5));
      let dx; let lift;
      if (u < 0.55) { const t = u / 0.55; dx = stride * (0.5 - t); lift = 0; } else { const t = (u - 0.55) / 0.45; dx = stride * (-0.5 + t); lift = Math.sin(Math.PI * t); }
      const B0 = bx * L; const B1 = side * by * L;
      const P0 = tx * L * reach + dx; const P1 = side * (ty * L * reach - lift * 0.035 * L);
      const kneeOut = (pair === 0 ? 0.02 : pair === 2 ? -0.03 : 0) * L;
      const K0 = B0 + (P0 - B0) * 0.42 + kneeOut; const K1 = B1 + (P1 - B1) * 0.42 + side * (0.075 - 0.025 * lift) * L;
      const vl = Math.hypot(P0 - K0, P1 - K1) || 1;
      seg.push([B0, B1, K0, K1, P0, P1, P0 + ((P0 - K0) / vl) * 0.07 * L, P1 + ((P1 - K1) / vl) * 0.07 * L]);
    }
  }
  for (const [n, color] of st.leg.entries()) { ctx.strokeStyle = color; for (const [w, i] of n ? [[0.016, 0], [0.012, 2]] : attaNow() ? [[0.036, 0], [0.027, 2], [0.016, 4]] : [[0.05, 0], [0.034, 2], [0.018, 4]]) {
    ctx.lineWidth = w * L;
    ctx.beginPath();
    for (const g of seg) { ctx.moveTo(g[i], g[i + 1]); ctx.lineTo(g[i + 2], g[i + 3]); }
    ctx.stroke();
  } }
}

// 遠看時（螢幕上小於約 34 px）腹部與頭胸改用預先畫好的小圖，只有腳和觸角逐幀畫。
// 用的是同一組繪圖函式，外觀相同；個體很多時負擔小很多。
const spriteCache = new Map();
function antSprite(L, s, st) {
  const bucket = Math.ceil(Math.log(s) / Math.log(1.2));
  const key = `${st.kind}${L}|${bucket}`;
  let sp = spriteCache.get(key);
  if (sp) return sp;
  if (spriteCache.size > 160) spriteCache.clear();
  const k = Math.pow(1.2, bucket) * MAX_DPR;            // 每 mm 幾個像素
  const { S } = st; const grx = S.gaster.rx * L; const gry = S.gaster.ry * L;
  const mk = (x0, y0, x1, y1, fn) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil((x1 - x0) * k)); c.height = Math.max(1, Math.ceil((y1 - y0) * k));
    const g = c.getContext('2d'); g.setTransform(k, 0, 0, k, -x0 * k, -y0 * k); g.lineCap = 'round'; g.lineJoin = 'round';
    fn(g);
    return { c, x: x0, y: y0, w: c.width / k, h: c.height / k };
  };
  sp = {
    gaster: mk(-grx * 1.15, -gry * 1.15, grx * 1.15, gry * 1.15, (g) => st.gaster(g, L, grx, gry, false, s)),
    front: mk(-0.16 * L, -0.26 * L, Math.max(0.52, st.near) * L, 0.26 * L, (g) => st.front(g, L)),
  };
  spriteCache.set(key, sp);
  return sp;
}

// 分格小圖：步態 × 觸角的每一格都用同一組繪圖函式畫在一張大圖上，不同體長用縮放。
// 全部放在同一張圖，手機的繪圖晶片可以一次處理完，不必一直換圖。
const frameCache = new Map();
function antFrames(s, far, st) {
  const bucket = Math.round(Math.log(s) / Math.log(1.12)); const key = st.kind + (far ? 'f' : 'n') + bucket;
  let f = frameCache.get(key); if (f) return f;
  if (frameCache.size > 9) frameCache.clear();
  const gaits = far ? 8 : 16; const feels = far ? 4 : 1; const cols = far ? 8 : 4; const rows = gaits * feels / cols;
  const { L, S } = st; const k = Math.pow(1.12, bucket) * MAX_DPR; const grx = S.gaster.rx * L; const gry = S.gaster.ry * L;
  const F = { x: -st.back * L, y: -st.box * L, w: (st.back + (far ? st.far : st.near)) * L, h: 2 * st.box * L };   // 頭胸、腳（遠看含觸角）的範圍（公釐）
  const Gb = { x: -grx * 1.35, y: -gry * 1.45, w: grx * 2.7, h: gry * 2.9 };           // 腹部的範圍
  const fw = Math.ceil(F.w * k) + 2; const fh = Math.ceil(F.h * k) + 2; const gw = Math.ceil(Gb.w * k) + 2; const gh = Math.ceil(Gb.h * k) + 2;
  const c = document.createElement('canvas'); c.width = Math.max(fw * cols, gw); c.height = fh * rows + gh;
  const g = c.getContext('2d');
  const cell = (px, py, b, fn) => { g.setTransform(k, 0, 0, k, px + 1 - b.x * k, py + 1 - b.y * k); g.lineCap = 'round'; g.lineJoin = 'round'; fn(); };
  const shade = (x, rx, ry) => { g.fillStyle = 'rgba(0,0,0,0.16)'; g.beginPath(); g.ellipse(x, 0, rx, ry, 0, 0, Math.PI * 2); g.fill(); };
  for (let n = 0; n < gaits * feels; n++) cell((n % cols) * fw, ((n / cols) | 0) * fh, F, () => {
    shade(0.2 * L, 0.3 * L, 0.14 * L);
    drawLegs(g, L, st, (n % gaits + 0.5) / gaits);
    st.front(g, L);
    if (far) st.feel(g, L, (((n / gaits) | 0) / feels) * 6.2832);
  });
  cell(0, fh * rows, Gb, () => { shade(0, grx * 1.25, gry * 1.35); st.gaster(g, L, grx, gry, false, s); });
  const p = 1 / k;   // 每像素幾公釐
  f = { L, c, gaits, feels, cols, fw, fh, gw, gh, gy: fh * rows, fx: F.x - p, fy: F.y - p, fW: fw * p, fH: fh * p, gx: Gb.x - p, gY: Gb.y - p, gW: gw * p, gH: gh * p };
  frameCache.set(key, f);
  return f;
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

// 山坡上的螞蟻用同一套身體畫法（yarddraw.js）
const PARTS = { LEGS, gaster: drawGaster, front: drawFrontBody, antennae: drawAntennae };

function drawFrontBody(ctx, L, q, S) {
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
}

// 觸角：柄節往外、鞭節往前彎，像手肘；會輕輕擺動
function drawAntennae(ctx, L, ap, S) {
  const hx = S.head.c * L; const hrx = S.head.rx * L; const hry = S.head.ry * L;
  ctx.strokeStyle = '#2a2018';
  const p = [];
  for (const side of [-1, 1]) {
    const bx = hx + hrx * 0.55; const by = side * hry * 0.45;
    const ts = side * (0.55 + 0.12 * Math.sin(ap + side * 0.8));
    const ex = bx + Math.cos(ts) * 0.19 * L; const ey = by + Math.sin(ts) * 0.19 * L;
    const tf = ts - side * (0.85 + 0.25 * Math.sin(1.3 * ap + side));
    p.push([bx, by, ex, ey, ex + Math.cos(tf + side * 0.15) * 0.14 * L, ey + Math.sin(tf + side * 0.15) * 0.14 * L, ex + Math.cos(tf) * 0.27 * L, ey + Math.sin(tf) * 0.27 * L, tf]);
  }
  // 左右兩側同一種粗細的一次畫完：柄節 → 鞭節 → 末端膨大
  ctx.lineWidth = 0.024 * L; ctx.beginPath();
  for (const q of p) { ctx.moveTo(q[0], q[1]); ctx.lineTo(q[2], q[3]); }
  ctx.stroke();
  ctx.lineWidth = 0.018 * L; ctx.beginPath();
  for (const q of p) { ctx.moveTo(q[2], q[3]); ctx.quadraticCurveTo(q[4], q[5], q[6], q[7]); }
  ctx.stroke();
  ctx.lineWidth = 0.028 * L; ctx.beginPath();
  for (const q of p) { ctx.moveTo(q[6] - Math.cos(q[8]) * 0.07 * L, q[7] - Math.sin(q[8]) * 0.07 * L); ctx.lineTo(q[6], q[7]); }
  ctx.stroke();
}


// ---------- 覓食區（透明盒） ----------
function makeSand() {
  const rnd = seededRandom('antarium-sand');
  const g = [];
  for (let i = 0; i < 520; i++) g.push({ x: rnd(), y: rnd(), r: 0.2 + rnd() * 0.55, l: rnd() });
  return g;
}

// sides：葉巢接在哪幾側
function drawOutworld(ctx, s, dpr, sand, open, tube, sides = '', { fast = false, view = null } = {}) {
  const w = O.wall;
  // 投影
  ctx.save();
  const OFF = 4000 / s;
  ctx.shadowColor = 'rgba(20,10,0,0.3)';
  ctx.shadowBlur = Math.min(60, 7 * s * dpr);
  ctx.shadowOffsetX = (OFF + 2) * s * dpr;
  ctx.shadowOffsetY = 6 * s * dpr;
  ctx.fillStyle = '#000';
  ctx.fillRect(O.x0 - w - OFF, O.y0 - w, O.x1 - O.x0 + 2 * w, O.y1 - O.y0 + 2 * w);
  ctx.restore();
  // 底部：細沙；大餵食區是選好的地面和造景
  const yard = theYard();
  if (yard) drawYardGround(ctx, s * dpr, fast, view);
  else {
  const fl = ctx.createLinearGradient(0, O.y0, 0, O.y1);
  fl.addColorStop(0, '#b89a6c');
  fl.addColorStop(1, '#a88a5e');
  ctx.fillStyle = fl;
  ctx.fillRect(O.x0, O.y0, O.x1 - O.x0, O.y1 - O.y0);
  for (const g of sand) {
    ctx.fillStyle = g.l < 0.5 ? `rgba(90,62,30,${0.25 + g.l * 0.3})` : `rgba(255,240,210,${0.15 + (g.l - 0.5) * 0.4})`;
    ctx.beginPath(); ctx.arc(O.x0 + g.x * (O.x1 - O.x0), O.y0 + g.y * (O.y1 - O.y0), g.r, 0, Math.PI * 2); ctx.fill();
  }
  }
  // 內側陰影（盒壁擋光）
  const ins = ctx.createLinearGradient(0, O.y0, 0, O.y0 + 8);
  ins.addColorStop(0, 'rgba(40,25,10,0.35)'); ins.addColorStop(1, 'rgba(40,25,10,0)');
  ctx.fillStyle = ins; ctx.fillRect(O.x0, O.y0, O.x1 - O.x0, 8);
  // 壓克力盒壁
  ctx.lineWidth = w;
  ctx.strokeStyle = 'rgba(225,240,245,0.55)';
  ctx.strokeRect(O.x0 - w / 2, O.y0 - w / 2, O.x1 - O.x0 + w, O.y1 - O.y0 + w);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 0.5;
  ctx.strokeRect(O.x0 - w - 0.25, O.y0 - w - 0.25, O.x1 - O.x0 + 2 * w + 0.5, O.y1 - O.y0 + 2 * w + 0.5);
  // 左牆上的開孔：試管還在時由管子穿過；收走後用透明塞子封住（drawCork）
  if (tube) {
    ctx.fillStyle = '#a5875b'; ctx.fillRect(O.x0 - w - 0.4, T.cy - R_OUT, w + 0.6, 2 * R_OUT);
    ctx.fillStyle = 'rgba(40,25,10,0.3)'; ctx.fillRect(O.x0 - w - 0.4, T.cy - R_OUT, w + 0.6, 1.1);
  }
  ctx.fillStyle = '#a88a5e';
  if (open) ctx.fillRect(O.x1 - 0.2, N.link[1], w + 0.6, N.link[3] - N.link[1]);
  drawHoles(ctx, sides);
}
// 餵食區牆上通往各座巢的開孔
function drawHoles(ctx, sides) { const w = O.wall; ctx.fillStyle = '#a88a5e'; for (const side of sides) { const g = gateOf(side); if (g.dx) ctx.fillRect(g.dx > 0 ? g.x - 0.2 : g.x - w - 0.4, g.y - 5, w + 0.6, 10); else ctx.fillRect(g.x - 5, g.dy > 0 ? g.y - 0.2 : g.y - w - 0.4, 10, w + 0.6); } }

// 有沒有哪一座還接在原本的那個門（拖到別處的，開口跟著換了地方）
const usesDoor = (sides, side) => { const y = side === 'w' ? T.cy : (N.link[1] + N.link[3]) / 2; return [...sides].some((k) => { const g = gateOf(k); return (GATE[k] && GATE[k].port === side) || (g.dx === (side === 'w' ? -1 : 1) && Math.abs(g.y - y) < 15); }); };

// 封住舊試管開孔的透明塞子
function drawCork(ctx) {
  const y0 = T.cy - R_OUT; const hgt = 2 * R_OUT; const x = O.x0 - O.wall;
  ctx.fillStyle = 'rgba(20,10,0,0.22)'; roundRect(ctx, x - 3, y0 + 1.6, 3.4, hgt, 1.2); ctx.fill();
  const g = ctx.createLinearGradient(0, y0, 0, y0 + hgt);
  g.addColorStop(0, 'rgba(243,250,252,0.97)'); g.addColorStop(0.5, 'rgba(208,226,233,0.94)'); g.addColorStop(1, 'rgba(170,194,204,0.96)');
  ctx.fillStyle = g; ctx.fillRect(x - 0.2, y0, O.wall + 0.4, hgt);
  roundRect(ctx, x - 2.6, y0 - 1, 2.8, hgt + 2, 1); ctx.fill();
  ctx.strokeStyle = 'rgba(95,122,134,0.55)'; ctx.lineWidth = 0.25; ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fillRect(x - 2, y0 + 1.4, 0.5, hgt * 0.42);
}
// 右牆的開孔（壓克力巢收走之後）
function drawCorkRight(ctx) {
  const y0 = N.link[1] - 1.4; const hgt = N.link[3] - N.link[1] + 2.8; const x = O.x1;
  const g = ctx.createLinearGradient(0, y0, 0, y0 + hgt); g.addColorStop(0, 'rgba(243,250,252,0.97)'); g.addColorStop(0.5, 'rgba(208,226,233,0.94)'); g.addColorStop(1, 'rgba(170,194,204,0.96)');
  ctx.fillStyle = g; ctx.fillRect(x - 0.2, y0, O.wall + 0.4, hgt); roundRect(ctx, x + O.wall - 0.2, y0 - 1, 2.8, hgt + 2, 1); ctx.fill();
  ctx.strokeStyle = 'rgba(95,122,134,0.55)'; ctx.lineWidth = 0.25; ctx.stroke(); ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.fillRect(x + O.wall + 1.4, y0 + 1.4, 0.5, hgt * 0.42);
}


// 費洛蒙：從咬住的位置慢慢擴散、變淡；回巢叫人的沿路留下小點。位置與時間來自 hunt.js
const SCENT = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(236,255,232,0.5)'); g.addColorStop(0.62, 'rgba(226,255,224,0.3)'); g.addColorStop(0.9, 'rgba(236,255,232,0.62)'); g.addColorStop(1, 'rgba(236,255,232,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return c;
})();
function drawScent(ctx, hunter, t) {
  const S = HUNT.scent;
  if (hunter.puffs.length) {
    ctx.save(); ctx.beginPath(); ctx.rect(O.x0, O.y0, O.x1 - O.x0, O.y1 - O.y0); ctx.clip();
    for (const p of hunter.puffs) {
      const u = Math.max(0, Math.min(1, (t - p.t) / S.life)); const r = hunter.puffRadius(p);
      ctx.globalAlpha = 0.6 * (1 - u) * (1 - u) + 0.06 * (1 - u); ctx.drawImage(SCENT, p.x - r, p.y - r, 2 * r, 2 * r);
    }
    ctx.restore();
  }
  ctx.fillStyle = '#e9ffdf';
  for (const p of hunter.trail) { ctx.globalAlpha = 0.6 * Math.max(0, 1 - (t - p.t) / 26); ctx.beginPath(); ctx.arc(p.x, p.y, 0.42, 0, Math.PI * 2); ctx.fill(); }
  ctx.globalAlpha = 1;
}

// 瓶蓋做的食物盤：液面高低代表剩餘量
function drawDish(ctx, kind, f, food, placing, s, cap) {
  if (!f) return;
  const { r: R, liquid } = dishOf(f);
  const amount = kind === 'sugar' ? food.sugarWater : food.water;
  const frac = Math.max(0, Math.min(1, amount / cap));
  if (kind === 'sugar' && attaNow()) { drawBranch(ctx, f, frac); if (!placing) return; }
  if (f.k === 'pond') { drawPond(ctx, f, frac); return; }
  if (f.k) drawBowl(ctx, kind, f, frac); else {
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.beginPath(); ctx.ellipse(f.x + 0.5, f.y + 0.8, R + 0.4, R + 0.3, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = kind === 'sugar' ? '#f2efe8' : '#e9f1f4';
  ctx.beginPath(); ctx.arc(f.x, f.y, R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(120,110,100,0.6)'; ctx.lineWidth = 0.35;
  ctx.beginPath(); ctx.arc(f.x, f.y, R, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.arc(f.x, f.y, R - 0.9, 0, Math.PI * 2); ctx.stroke();
  if (frac > 0) {
    const col = kind === 'sugar' ? [214, 150, 50] : [90, 165, 215];
    const g = ctx.createRadialGradient(f.x - 1, f.y - 1, 0.3, f.x, f.y, R - 1);
    g.addColorStop(0, `rgba(${col[0] + 30},${col[1] + 40},${col[2] + 30},${0.35 + 0.55 * frac})`);
    g.addColorStop(1, `rgba(${col[0]},${col[1]},${col[2]},${0.3 + 0.6 * frac})`);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(f.x, f.y, liquid * (0.94 + 0.06 * frac), 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath(); ctx.ellipse(f.x - 1.2, f.y - 1.3, 0.9, 0.45, -0.6, 0, Math.PI * 2); ctx.fill();
  }
  }
  if (placing) {
    ctx.strokeStyle = 'rgba(255,214,120,0.95)'; ctx.lineWidth = 1.6 / s;
    ctx.setLineDash([4 / s, 3 / s]);
    ctx.beginPath(); ctx.arc(f.x, f.y, R + 2, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeRect(O.x0 + 6, O.y0 + 6, O.x1 - O.x0 - 12, O.y1 - O.y0 - 12);
    ctx.setLineDash([]);
  }
}

function drawDroplet(ctx, a, kind, r = 0.1) {
  const L = a.size; const d = 0.5 * L;
  const x = a.x + Math.cos(a.a) * d; const y = a.y + Math.sin(a.a) * d;
  ctx.fillStyle = kind === 'sugar' ? 'rgba(235,170,60,0.92)' : 'rgba(120,190,235,0.92)';
  ctx.beginPath(); ctx.arc(x, y, r * L, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.beginPath(); ctx.arc(x - 0.3 * r * L, y - 0.3 * r * L, 0.3 * r * L, 0, Math.PI * 2); ctx.fill();
}

// 卵、幼蟲、蛹各自成堆。每一顆占一個位置（slot），羽化或孵化後空出來給下一顆，所以不會整堆跳動。
// 搬家時分成舊巢與新巢兩處；正在搬運的跟著工蟻走。
Renderer.prototype.layoutBrood = function layoutBrood(brood, siteFor, save) {
  const alive = new Map(brood.map((b) => [b.id, b.stage]));
  const used = {};
  const slots = (site, stage) => (used[site + stage] = used[site + stage] || new Set());
  for (const [id, p] of this.broodPos) {
    if (alive.get(id) === p.stage && siteFor(id) === p.site) slots(p.site, p.stage).add(p.slot); else this.broodPos.delete(id);
  }
  for (const b of brood) {
    const site = siteFor(b.id);
    const info = this.broodPos.has(b.id) ? null : siteInfo(save, site); if (!info) continue;
    const u0 = slots(site, b.stage);
    let slot = 0;
    while (u0.has(slot)) slot++;
    u0.add(slot);
    const u = (parseInt(fnv1a('brood|' + b.id + '|' + b.stage), 16) & 0xffff) / 0xffff;
    this.broodPos.set(b.id, { site, stage: b.stage, slot, ...pilePoint(info.broodPile, b.stage, slot), rot: b.stage === 'egg' ? u * 6.28 : (u - 0.5) * 1.6 });
  }
};

// carried：只要正在搬運的（true）或只要放著的（false）。回傳 [個體, 位置]，近看與房間共用
Renderer.prototype.broodSpots = function broodSpots(save, carried, weaver = null) {
  const brood = save.colony.brood; const mv = save.move; const out = [];
  const placed = mv && new Set(mv.placed);
  const holder = new Map(); if (mv) for (const [ant, id] of Object.entries(mv.carry)) holder.set(id, ant); else for (const [ant, q] of Object.entries(save.tend.carry)) holder.set(q.b, ant);
  if (weaver) for (const [ant, w] of weaver.weave) if (w.s !== 'fetch') holder.set(w.b, ant);      // 咬著吐絲的幼蟲
  const main = save.colony.nest.type === 'acrylic' ? 'nest' : save.colony.nest.type === 'leaf' ? 'L' + save.leaf.queen : 'old';
  const side = new Map(); if (!mv) for (const b of brood) if (b.drop) side.set(b.id, 'loose'); else if (b.at) side.set(b.id, b.at);
  const siteFor = (id) => (!mv ? (holder.has(id) ? 'hand' : side.get(id) || main) : holder.has(id) ? 'hand' : placed.has(id) ? 'nest' : mv.loose[id] ? 'loose' : 'old');
  if (!carried) this.layoutBrood(brood, siteFor, save);
  for (const b of brood) {
    let p = this.broodPos.get(b.id);
    if (carried !== holder.has(b.id)) continue;
    if (holder.has(b.id)) {
      const a = save.colony.ants.find((q) => q.id === holder.get(b.id));
      if (!a) continue;
      const d = (0.5 + (b.stage === 'egg' ? 0.03 : 0.1)) * a.size;
      p = { x: a.x + Math.cos(a.a) * d, y: a.y + Math.sin(a.a) * d, rot: a.a + Math.PI / 2 };
    } else if (b.drop) p = { x: b.drop[0], y: b.drop[1], rot: 0 };
    else if (mv && mv.loose[b.id]) p = { x: mv.loose[b.id][0], y: mv.loose[b.id][1], rot: 0 };
    if (p) out.push([b, p]);
  }
  return out;
};

Renderer.prototype.drawBrood = function drawBrood(ctx, save, carriedOnly, weaver = null) {
  for (const [b, p] of this.broodSpots(save, carriedOnly, weaver)) {
    const prog = Math.min(1, b.age / (b.dur || 1));
    ctx.save(); ctx.translate(p.x, p.y - liftAt(p.x, p.y)); ctx.rotate(p.rot);
    if (b.stage === 'egg') {
      ctx.fillStyle = 'rgba(250,247,238,0.95)';
      // 卵長約 1.1 mm：黑棘蟻沒有查到實測值，依同族弓背蟻的 1～1.5 mm 推估
      ctx.beginPath(); ctx.ellipse(0, 0, 0.55, 0.27, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(150,130,95,0.55)'; ctx.lineWidth = 0.05; ctx.stroke();
    } else if (b.stage === 'larva') {
      const rx = 0.55 + 1.55 * prog; const ry = 0.38 + 0.62 * prog;
      ctx.fillStyle = 'rgba(246,238,215,0.96)';
      ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(180,160,120,0.6)'; ctx.lineWidth = 0.08;
      for (let i = -2; i <= 2; i++) { ctx.beginPath(); ctx.moveTo(i * rx * 0.3, -ry * 0.85); ctx.lineTo(i * rx * 0.3, ry * 0.85); ctx.stroke(); }
      if (b.hungry > 0) { ctx.fillStyle = 'rgba(150,120,80,0.35)'; ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); ctx.fill(); }
    } else {
      // 繭：長度約為工蟻體長的六成，一端有較深的斑點
      ctx.fillStyle = '#dcc39a';
      ctx.beginPath(); ctx.ellipse(0, 0, 2.0, 1.0, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(92,64,32,0.6)'; ctx.lineWidth = 0.16; ctx.stroke();
      ctx.fillStyle = 'rgba(90,60,30,0.45)';
      ctx.beginPath(); ctx.ellipse(1.6, 0, 0.38, 0.55, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(255,240,210,0.35)'; ctx.lineWidth = 0.1;
      ctx.beginPath(); ctx.ellipse(0, 0, 2.0, 1.0, 0, -2.5, -0.6); ctx.stroke();
    }
    ctx.restore();
  }
};

// ---------- 透明壓克力巢 ----------
const polyPath = (ctx, list, dx = 0, dy = 0) => {
  ctx.beginPath();
  for (const q of list) { q.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x + dx, y + dy) : ctx.moveTo(x + dx, y + dy))); ctx.closePath(); }
};
const NEST_ROOMS = nestRooms(); const NEST_ALL = [...NEST_ROOMS, ...nestCorridors()];
const NEST_GRIT = (() => {
  const rnd = seededRandom('antarium-nest'); const g = [];
  for (let i = 0; i < 700; i++) g.push({ x: N.x0 + rnd() * (N.x1 - N.x0), y: N.y0 + rnd() * (N.y1 - N.y0), r: 0.12 + rnd() * 0.32, l: rnd() });
  return g;
})();

// 房間、走道、牆面全部來自 config.js 的 WORLD.acrylic，與尋路用的是同一份尺寸。
// 商店裡的商品預覽也呼叫這個函式。
export function drawNest(ctx, s, dpr, labels) {
  const W = N.x1 - N.x0; const H = N.y1 - N.y0;
  // 投影：只畫在外框之外，透明的本體底下維持桌面原本的亮度
  ctx.save();
  const OFF = 4000 / s;
  ctx.beginPath(); ctx.rect(N.x0 - 60, N.y0 - 60, W + 120, H + 120); ctx.rect(N.x0 + 1, N.y0 + 1, W - 2, H - 2); ctx.clip('evenodd');
  ctx.shadowColor = 'rgba(20,10,0,0.36)';
  ctx.shadowBlur = Math.min(60, 8 * s * dpr);
  ctx.shadowOffsetX = (OFF + 2.5) * s * dpr; ctx.shadowOffsetY = 6 * s * dpr;
  ctx.fillStyle = '#000';
  roundRect(ctx, N.x0 - OFF, N.y0, W, H, 3); ctx.fill();
  ctx.restore();
  // 壓克力塊本體：茶色透明，透出桌面的木紋；要比房間的地面暗很多，才分得出牆和走道
  roundRect(ctx, N.x0, N.y0, W, H, 3);
  const body = ctx.createLinearGradient(N.x0, N.y0, N.x1, N.y1);
  body.addColorStop(0, 'rgba(112,88,62,0.5)'); body.addColorStop(0.5, 'rgba(98,76,54,0.56)'); body.addColorStop(1, 'rgba(108,84,60,0.52)');
  ctx.fillStyle = body; ctx.fill();
  // 側面厚度與亮邊
  ctx.strokeStyle = 'rgba(235,250,255,0.75)'; ctx.lineWidth = 0.9; roundRect(ctx, N.x0 + 0.45, N.y0 + 0.45, W - 0.9, H - 0.9, 2.6); ctx.stroke();
  ctx.strokeStyle = 'rgba(40,70,85,0.35)'; ctx.lineWidth = 0.5; roundRect(ctx, N.x0 + 1.6, N.y0 + 1.6, W - 3.2, H - 3.2, 2); ctx.stroke();
  // 挖空處的邊緣：先畫粗線再填滿，只有外輪廓會留下來
  ctx.lineJoin = 'round';
  polyPath(ctx, NEST_ALL); ctx.strokeStyle = 'rgba(38,58,68,0.55)'; ctx.lineWidth = 2.6; ctx.stroke();
  polyPath(ctx, NEST_ALL); ctx.strokeStyle = 'rgba(238,250,255,0.92)'; ctx.lineWidth = 1.3; ctx.stroke();
  // 地面：淺色石膏底，上緣與左緣有牆的陰影
  ctx.save();
  polyPath(ctx, NEST_ALL); ctx.clip();
  ctx.fillStyle = '#9d907a'; ctx.fillRect(N.x0, N.y0, W, H);
  polyPath(ctx, NEST_ALL, 0.9, 1.5); ctx.fillStyle = '#d9cdb6'; ctx.fill();
  for (const g of NEST_GRIT) {
    ctx.fillStyle = g.l < 0.5 ? 'rgba(110,90,60,0.22)' : 'rgba(255,252,240,0.4)';
    ctx.beginPath(); ctx.arc(g.x, g.y, g.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // 固定螺絲
  for (const [x, y] of [[N.x0 + 4, N.y0 + 4], [N.x1 - 4, N.y0 + 4], [N.x0 + 4, N.y1 - 4], [N.x1 - 4, N.y1 - 4]]) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.arc(x + 0.3, y + 0.5, 1.9, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b9c2c6'; ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#59636a'; ctx.lineWidth = 0.45; ctx.beginPath(); ctx.moveTo(x - 1.1, y - 0.6); ctx.lineTo(x + 1.1, y + 0.6); ctx.stroke();
  }
  if (labels) {
    // 字級至少約 10 px；畫在螞蟻底下
    const fs = Math.max(2.6, Math.min(4.2, 10 / s));
    ctx.font = `600 ${fs}px -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
    ctx.textBaseline = 'top'; ctx.fillStyle = 'rgba(70,52,30,0.72)';
    for (const q of N.rooms) ctx.fillText(q.name, q.r[0] + 2.2, q.r[1] + 1.8);
  }
}

// 覓食區 → 前廳的透明管
function drawLink(ctx) {
  const [, y0, , y1] = N.link; const x0 = O.x1 + O.wall; const x1 = N.x0;
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x0, y1 + 0.6, x1 - x0, 3.2);
  ctx.fillStyle = '#cbbfa6'; ctx.fillRect(x0 - O.wall, y0, x1 - x0 + O.wall + 1, y1 - y0);
  // 巢的外牆開口：接到前廳
  ctx.fillStyle = '#d3c7af'; ctx.fillRect(x1 - 0.2, y0, N.rooms[0].r[0] - x1 + 1.4, y1 - y0);
  ctx.fillStyle = 'rgba(40,30,15,0.22)'; ctx.fillRect(x0 - O.wall, y0, N.rooms[0].r[0] - x0 + O.wall, 1.3);
  ctx.fillStyle = 'rgba(232,248,254,0.9)';
  ctx.fillRect(x0, y0 - 1.2, N.rooms[0].r[0] - x0, 1.2); ctx.fillRect(x0, y1, N.rooms[0].r[0] - x0, 1.2);
  // 兩端套環
  ctx.fillStyle = 'rgba(150,180,192,0.95)';
  for (const x of [x0, x1 - 1.6]) { ctx.fillRect(x, y0 - 2.2, 1.6, 2); ctx.fillRect(x, y1 + 0.2, 1.6, 2); }
}

function drawNestGloss(ctx) {
  // 上蓋的淡淡反光：斜向兩道
  ctx.save();
  roundRect(ctx, N.x0, N.y0, N.x1 - N.x0, N.y1 - N.y0, 3); ctx.clip();
  for (const [x, w, a] of [[470, 16, 0.07], [494, 5, 0.06], [566, 11, 0.05]]) {
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath(); ctx.moveTo(x + 34, N.y0); ctx.lineTo(x + 34 + w, N.y0); ctx.lineTo(x - 34 + w, N.y1); ctx.lineTo(x - 34, N.y1); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  // 透明管的高光
  ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fillRect(O.x1 + 2.5, N.link[1] + 1.6, N.x0 - O.x1 - 4, 0.7);
}

// 拔下來的棉塞放在桌上
function drawLoosePlug(ctx, fibers) {
  ctx.save(); ctx.translate(-22, 33);
  ctx.fillStyle = 'rgba(20,10,0,0.28)'; ctx.beginPath(); ctx.ellipse(T.plugStart + 16, T.cy + 4, 19, 10, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(T.plugStart + 15, T.cy, 17, 9.4, 0, 0, Math.PI * 2); ctx.clip();
  ctx.fillStyle = '#e2dccf'; ctx.fillRect(T.plugStart - 4, T.cy - 12, 40, 24);
  for (const f of fibers.plug) { const c = 200 + Math.round(f.l * 50); ctx.fillStyle = `rgba(${c},${c - 4},${c - 12},0.9)`; ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2); ctx.fill(); }
  // 上亮下暗的漸層：棉塞是圓的，沒有分界線
  const sh = ctx.createRadialGradient(T.plugStart + 11, T.cy - 5, 2, T.plugStart + 15, T.cy, 18);
  sh.addColorStop(0, 'rgba(255,255,255,0.22)'); sh.addColorStop(0.5, 'rgba(120,100,75,0.05)'); sh.addColorStop(1, 'rgba(70,50,28,0.34)');
  ctx.fillStyle = sh; ctx.fillRect(T.plugStart - 4, T.cy - 12, 40, 24);
  ctx.restore();
}

// ---------- 仿生石膏巢 ----------
const PL_ROOMS = plasterRooms(); const PL_ALL = [...PL_ROOMS, ...plasterTunnels()];
const PL_GRIT = (() => {
  const rnd = seededRandom('antarium-plaster'); const g = [];
  for (let i = 0; i < 900; i++) g.push({ x: PL.x0 + rnd() * (PL.x1 - PL.x0), y: PL.y0 + rnd() * (PL.y1 - PL.y0), r: 0.12 + rnd() * rnd() * 0.75, l: rnd() });
  return g;
})();

// 洞室與隧道全部來自 config.js 的 WORLD.plaster，與尋路用的是同一份尺寸
export function drawPlaster(ctx, s, dpr, labels) {
  const W = PL.x1 - PL.x0; const H = PL.y1 - PL.y0;
  ctx.save();
  const OFF = 4000 / s;
  ctx.shadowColor = 'rgba(20,10,0,0.42)'; ctx.shadowBlur = Math.min(60, 8 * s * dpr);
  ctx.shadowOffsetX = (OFF + 2.5) * s * dpr; ctx.shadowOffsetY = 6 * s * dpr;
  ctx.fillStyle = '#000'; roundRect(ctx, PL.x0 - OFF, PL.y0, W, H, 4); ctx.fill();
  ctx.restore();
  // 石膏塊：米白、微微不勻
  ctx.save();
  roundRect(ctx, PL.x0, PL.y0, W, H, 4); ctx.clip();
  const body = ctx.createLinearGradient(PL.x0, PL.y0, PL.x1, PL.y1);
  body.addColorStop(0, '#f1eadb'); body.addColorStop(0.55, '#e4dac6'); body.addColorStop(1, '#d3c7af');
  ctx.fillStyle = body; ctx.fillRect(PL.x0, PL.y0, W, H);
  for (const g of PL_GRIT) {
    ctx.fillStyle = g.l < 0.6 ? `rgba(150,130,98,${0.14 + g.l * 0.18})` : 'rgba(255,253,246,0.55)';
    ctx.beginPath(); ctx.ellipse(g.x, g.y, g.r * 1.15, g.r, g.l * 3, 0, Math.PI * 2); ctx.fill();
  }
  // 挖空處：邊緣先有一圈磨圓的亮邊，再往下暗
  ctx.lineJoin = 'round';
  polyPath(ctx, PL_ALL); ctx.strokeStyle = 'rgba(255,252,242,0.85)'; ctx.lineWidth = 3.4; ctx.stroke();
  polyPath(ctx, PL_ALL); ctx.strokeStyle = 'rgba(120,98,66,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
  polyPath(ctx, PL_ALL); ctx.clip();
  ctx.fillStyle = '#7f6d50'; ctx.fillRect(PL.x0, PL.y0, W, H);
  polyPath(ctx, PL_ALL, 0.7, 1.1); ctx.fillStyle = '#a08d6b'; ctx.fill();
  polyPath(ctx, PL_ALL, 1.4, 2.3); ctx.fillStyle = '#b7a47f'; ctx.fill();
  for (const g of PL_GRIT) {
    ctx.fillStyle = g.l < 0.5 ? 'rgba(96,74,42,0.24)' : 'rgba(255,248,226,0.3)';
    ctx.beginPath(); ctx.arc(g.x, g.y, g.r * 0.7, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // 外緣倒角
  ctx.strokeStyle = 'rgba(255,253,246,0.8)'; ctx.lineWidth = 0.9; roundRect(ctx, PL.x0 + 0.5, PL.y0 + 0.5, W - 1, H - 1, 3.6); ctx.stroke();
  ctx.strokeStyle = 'rgba(110,88,56,0.4)'; ctx.lineWidth = 0.6; roundRect(ctx, PL.x0 + 1.7, PL.y0 + 1.7, W - 3.4, H - 3.4, 3); ctx.stroke();
  if (labels) {
    const fs = Math.max(2.6, Math.min(4.2, 10 / s));
    ctx.font = `600 ${fs}px -apple-system, "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif`;
    ctx.textBaseline = 'top'; ctx.textAlign = 'center'; ctx.fillStyle = 'rgba(66,46,22,0.74)';
    for (const q of PL.rooms) ctx.fillText(q.name, q.c[0], q.c[1] - q.ry + 3.2);
    ctx.textAlign = 'start';
  }
}

// 蛹室（south）下緣 → 石膏前室的直立透明管
function drawLink2(ctx) {
  const [x0, , x1] = PL.link; const y0 = WORLD.acrylic.rooms.find((q) => q.id === 'south').r[3]; const y1 = PL.rooms[0].c[1] - PL.rooms[0].ry + 1.2;
  ctx.fillStyle = 'rgba(0,0,0,0.25)'; ctx.fillRect(x1 + 0.8, N.y1, 2.4, PL.y0 - N.y1);
  ctx.fillStyle = '#d3c7af'; ctx.fillRect(x0, y0 - 1.4, x1 - x0, N.y1 - y0 + 1.6);          // 壓克力巢外牆的開口
  ctx.fillStyle = '#cbbfa6'; ctx.fillRect(x0, N.y1 - 0.2, x1 - x0, PL.y0 - N.y1 + 0.6);
  ctx.fillStyle = '#b7a47f'; ctx.fillRect(x0, PL.y0, x1 - x0, y1 - PL.y0);                   // 石膏塊裡的入口
  ctx.fillStyle = 'rgba(40,30,15,0.2)'; ctx.fillRect(x0, y0, 1.2, y1 - y0);
  ctx.fillStyle = 'rgba(232,248,254,0.9)';
  ctx.fillRect(x0 - 1.2, y0 + 0.4, 1.2, PL.y0 - y0 + 1); ctx.fillRect(x1, y0 + 0.4, 1.2, PL.y0 - y0 + 1);
  ctx.fillStyle = 'rgba(120,98,66,0.5)'; ctx.fillRect(x0 - 0.8, PL.y0 + 1.4, 0.8, y1 - PL.y0 - 1.4); ctx.fillRect(x1, PL.y0 + 1.4, 0.8, y1 - PL.y0 - 1.4);
  ctx.fillStyle = 'rgba(150,180,192,0.95)';
  for (const y of [N.y1, PL.y0 - 1.6]) { ctx.fillRect(x0 - 2.2, y, 2, 1.6); ctx.fillRect(x1 + 0.2, y, 2, 1.6); }
}

function drawPlasterGloss(ctx) {
  // 玻璃上蓋的淡淡反光
  ctx.save();
  roundRect(ctx, PL.x0, PL.y0, PL.x1 - PL.x0, PL.y1 - PL.y0, 4); ctx.clip();
  for (const [x, w, a] of [[484, 14, 0.06], [506, 4, 0.05], [590, 10, 0.05]]) {
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.beginPath(); ctx.moveTo(x + 34, PL.y0); ctx.lineTo(x + 34 + w, PL.y0); ctx.lineTo(x - 34 + w, PL.y1); ctx.lineTo(x - 34, PL.y1); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.fillRect(PL.link[0] + 1.6, N.y1 + 2.4, 0.7, PL.y0 - N.y1 - 4.4);
}

// 商店用的商品預覽：同一個繪圖函式縮小，範圍為整座巢
export function drawNestPreview(canvas, type = 'acrylic', labels = true) {
  const B = type === 'plaster' ? PL : N;
  const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
  const w = canvas.clientWidth || 300; const s = w / (B.x1 - B.x0 + 12); const hgt = Math.round((B.y1 - B.y0 + 16) * s);
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); canvas.style.height = hgt + 'px';
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#dcac6d'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr * s, 0, 0, dpr * s, -(B.x0 - 6) * s * dpr, -(B.y0 - 6) * s * dpr);
  (type === 'plaster' ? drawPlaster : drawNest)(ctx, s, dpr, labels);
}

const NO_GLOW = new Map();
// 有故事的螞蟻：腹部上一個小光點。看全部時也看得到，所以離得遠的時候畫大一點
function drawGlow(ctx, a, pose, color, s) {
  const gx = pose ? pose.gx : a.x - Math.cos(a.a) * 0.22 * a.size; const gy = pose ? pose.gy : a.y - Math.sin(a.a) * 0.22 * a.size; const y = gy - (theYard() ? liftAt(gx, gy) : 0); const r = Math.max(0.42, 1.6 / s); const R = Math.max(1.7, 4.6 / s);
  const g = ctx.createRadialGradient(gx, y, 0, gx, y, R); g.addColorStop(0, color + 'e0'); g.addColorStop(0.4, color + '70'); g.addColorStop(1, color + '00'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, y, R, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#fffbe8'; ctx.beginPath(); ctx.arc(gx, y, r, 0, Math.PI * 2); ctx.fill();
}
const midOf = (kind) => { const P = preyOf(kind); return P.rigid ? P.segs >> 1 : 4; };
const gripOf = (kind, i) => { const P = preyOf(kind); return P.rs ? P.rs[i] : P.r; };
// ---------- 麵包蟲 ----------
// 每一節的位置來自 save.hunt.seg；已經搬走的節不畫
export function drawPrey(ctx, seg, meat, dead) {
  const n = seg.length; const R = HUNT.mealworm.r; const gap = HUNT.mealworm.gap;
  const dir = (i) => { const a = seg[Math.max(0, i - 1)]; const b = seg[Math.min(n - 1, i + 1)]; return Math.atan2(a[1] - b[1], a[0] - b[0]); };
  const taper = (i) => (i === 0 ? 0.82 : i === n - 1 ? 0.7 : i === n - 2 ? 0.9 : 1);
  const here = (i) => !dead || meat[i] > 0;
  ctx.fillStyle = 'rgba(40,20,5,0.28)';
  for (let i = 0; i < n; i++) if (here(i)) { ctx.beginPath(); ctx.ellipse(seg[i][0] + 0.5, seg[i][1] + 0.9, gap * 0.85, R * taper(i), dir(i), 0, Math.PI * 2); ctx.fill(); }
  // 胸部三對短足
  ctx.strokeStyle = '#7a4a1c'; ctx.lineWidth = 0.32; ctx.lineCap = 'round';
  for (const i of [1, 2, 3]) if (here(i)) {
    const t = dir(i); const c = Math.cos(t); const q = Math.sin(t);
    for (const side of [-1, 1]) {
      const bx = seg[i][0] - q * R * 0.8 * side; const by = seg[i][1] + c * R * 0.8 * side;
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx - q * 0.9 * side + c * 0.55, by + c * 0.9 * side + q * 0.55); ctx.stroke();
    }
  }
  for (let i = n - 1; i >= 0; i--) {
    if (!here(i)) continue;
    const ry = R * taper(i); const half = dead && meat[i] < HUNT.mealworm.meat[i];
    ctx.save(); ctx.translate(seg[i][0], seg[i][1]); ctx.rotate(dir(i));
    const g = ctx.createLinearGradient(0, -ry, 0, ry);
    const [c0, c1, c2] = dead ? ['#cfae73', '#b48a4a', '#8a6430'] : ['#f0c877', '#d29a42', '#96631f'];
    g.addColorStop(0, c0); g.addColorStop(0.45, i === 0 ? '#a86a28' : c1); g.addColorStop(1, c2);
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.ellipse(0, 0, gap * (half ? 0.5 : 0.85), ry, 0, 0, Math.PI * 2); ctx.fill();
    // 節與節之間的深色環紋
    ctx.strokeStyle = 'rgba(95,55,15,0.55)'; ctx.lineWidth = 0.24;
    ctx.beginPath(); ctx.ellipse(-gap * 0.42, 0, 0.35, ry * 0.92, 0, Math.PI * 0.5, Math.PI * 1.5); ctx.stroke();
    ctx.fillStyle = 'rgba(255,245,210,0.4)';
    ctx.beginPath(); ctx.ellipse(gap * 0.1, -ry * 0.45, gap * 0.45, ry * 0.16, 0, 0, Math.PI * 2); ctx.fill();
    if (i === 0) {
      ctx.fillStyle = '#5b3410'; ctx.beginPath(); ctx.ellipse(gap * 0.62, 0, 0.55, ry * 0.62, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#5b3410'; ctx.lineWidth = 0.2;
      for (const side of [-1, 1]) { ctx.beginPath(); ctx.moveTo(gap * 0.8, side * 0.45); ctx.lineTo(gap * 1.15, side * 0.8); ctx.stroke(); }
    } else if (i === n - 1) {
      ctx.fillStyle = '#6b3f14'; ctx.beginPath(); ctx.ellipse(-gap * 0.8, 0, 0.35, 0.3, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
}

// 巢裡存放的獵物：數量來自存糧的蛋白質，被幼蟲吃掉就會變少；最後一份依剩下的比例縮小
function drawLarder(ctx, save, weaver = null) {
  const left = save.colony.store.protein; const all = Math.ceil(left - 1e-6);
  const pile = (list, n, part) => { n = Math.min(n, list.length * HUNT.pile); for (let i = 0; i < n; i++) { const p = larderSlot(save, i, list); meatPiece(ctx, p.x, p.y, p.rot, part && i === n - 1 ? 0.45 + 0.55 * Math.min(1, left - all + 1) : 1); } };
  if (!save.leaf || save.colony.nest.type === 'leaf') { pile(larders(save), all, true); return; }
  // 正在搬進葉巢：舊巢還有幾份、葉巢已經放了幾份、還有幾份在路上
  const here = Math.min(all, save.leaf.meat); let held = 0; if (weaver) for (const h of weaver.haul.values()) if (h.s === 'back') held++;
  pile(larders({ ...save, leaf: null }), Math.max(0, all - here - held), true); if (here) pile(leafLarders(save), here, false);
}

// ---------- 垃圾堆 ----------
// 整堆先畫在一張小圖上，有增減或換了縮放才重畫；還沒搬走的、剛放下的另外畫
Renderer.prototype.drawRefuse = function drawRefuse(ctx, save, s, bin, held) {
  const R = save.refuse; if (!R.items.length) return; const still = []; const now = [];
  for (const w of R.items) if (!held.has(w.id)) (w.n !== null && !(bin && bin.ease.has(w.id)) ? still : now).push(w);
  if (still.length) {
    const r = pileRadius(REFUSE.max) + 4; const k = Math.min(24, Math.pow(1.5, Math.ceil(Math.log(s * this.dpr) / Math.log(1.5)))); const key = `${k.toFixed(2)}|${R.at}|${still.map((w) => w.id).join()}`;
    if (!this.heap || this.heap.key !== key) {
      const c = (this.heap && this.heap.c) || document.createElement('canvas'); c.width = c.height = Math.ceil(2 * r * k); const g = c.getContext('2d'); g.setTransform(k, 0, 0, k, (r - R.at[0]) * k, (r - R.at[1]) * k); g.lineCap = 'round'; g.lineJoin = 'round';
      drawHeap(g, R.at, still); this.heap = { key, c };
    }
    ctx.save(); if (R.at[0] > O.x0 && R.at[0] < O.x1 && R.at[1] > O.y0 && R.at[1] < O.y1) { ctx.beginPath(); ctx.rect(O.x0, O.y0, O.x1 - O.x0, O.y1 - O.y0); ctx.clip(); } ctx.drawImage(this.heap.c, R.at[0] - r, R.at[1] - r, 2 * r, 2 * r); ctx.restore();
  }
  for (const w of now) { const p = bin ? bin.spot(w, null) : w; const up = p ? liftAt(p.x, p.y) : 0; drawWaste(ctx, w, up ? { ...p, y: p.y - up } : p); }
};

// 底下先有一層碎屑，再把每一件由舊到新疊上去
export function drawHeap(ctx, at, items) {
  const rad = pileRadius(items.length); const g = ctx.createRadialGradient(at[0], at[1], 0, at[0], at[1], rad + 2.5);
  g.addColorStop(0, 'rgba(74,50,26,0.42)'); g.addColorStop(0.7, 'rgba(74,50,26,0.24)'); g.addColorStop(1, 'rgba(74,50,26,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(at[0], at[1], rad + 2.5, 0, Math.PI * 2); ctx.fill();
  const rnd = seededRandom('crumbs'); for (let i = 0; i < 24 + items.length * 3; i++) { const t = rnd() * 6.283; const d = Math.sqrt(rnd()) * (rad + 1.5); ctx.fillStyle = ['rgba(66,42,20,0.75)', 'rgba(188,142,86,0.85)', 'rgba(120,78,38,0.8)'][i % 3]; ctx.beginPath(); ctx.ellipse(at[0] + Math.cos(t) * d, at[1] + Math.sin(t) * d, 0.16 + rnd() * 0.3, 0.1 + rnd() * 0.16, t * 3, 0, Math.PI * 2); ctx.fill(); }
  for (const w of [...items].sort((a, b) => +a.id.slice(1) - +b.id.slice(1))) drawWaste(ctx, w, w);
}

function drawWaste(ctx, w, p) {
  ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.lineCap = 'round'; ctx.lineJoin = 'round'; const v = parseInt(w.id.slice(1), 10) || 0;
  if (w.k === 'ant') drawDeadAnt(ctx, w.L); else if (w.k === 'cocoon') drawShell(ctx, v); else drawHusk(ctx, v);
  ctx.restore();
}
// 空繭：一頭被咬開，看得到裡面是空的
function drawShell(ctx, v) {
  ctx.fillStyle = 'rgba(30,18,6,0.22)'; ctx.beginPath(); ctx.ellipse(0.2, 0.3, 2.05, 1.05, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = ['#d8c19c', '#cdb389', '#e0ccaa'][v % 3]; ctx.beginPath(); ctx.moveTo(1.15, -0.86); ctx.bezierCurveTo(-0.4, -1.25, -2.1, -0.9, -2.05, 0.05); ctx.bezierCurveTo(-2, 0.95, -0.3, 1.2, 1.2, 0.84); ctx.lineTo(0.95, 0.5); ctx.lineTo(1.5, 0.28); ctx.lineTo(1.05, 0); ctx.lineTo(1.55, -0.3); ctx.lineTo(0.95, -0.5); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(92,64,32,0.55)'; ctx.lineWidth = 0.12; ctx.stroke();
  ctx.fillStyle = 'rgba(66,42,18,0.75)'; ctx.beginPath(); ctx.ellipse(0.78, 0, 0.36, 0.62, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,244,220,0.45)'; ctx.lineWidth = 0.12; ctx.beginPath(); ctx.ellipse(-0.35, 0, 1.45, 0.75, 0, -2.6, -1.1); ctx.stroke();
}
// 獵物殼：頭殼、一節一節的外殼、斷掉的腳
function drawHusk(ctx, v) {
  const kind = v % 3; ctx.fillStyle = 'rgba(30,18,6,0.2)'; ctx.beginPath(); ctx.ellipse(0.15, 0.25, 1.2, 0.95, 0, 0, Math.PI * 2); ctx.fill();
  if (kind === 0) {
    ctx.fillStyle = '#9a5a24'; ctx.beginPath(); ctx.ellipse(0, 0, 1.05, 1.15, 0, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#5e3412'; ctx.beginPath(); ctx.ellipse(-0.45, 0, 0.45, 0.72, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,222,170,0.5)'; ctx.lineWidth = 0.14; ctx.beginPath(); ctx.arc(0.1, 0, 0.8, -2, -0.7); ctx.stroke();
  } else if (kind === 1) {
    for (const [d, c] of [[-0.62, '#b9772f'], [0.05, '#c98c42'], [0.72, '#a9652a']]) { ctx.strokeStyle = c; ctx.lineWidth = 0.62; ctx.beginPath(); ctx.arc(d - 0.9, 0, 1.25, -0.85, 0.85); ctx.stroke(); }
    ctx.strokeStyle = 'rgba(80,44,14,0.5)'; ctx.lineWidth = 0.1; for (const d of [-0.3, 0.38]) { ctx.beginPath(); ctx.arc(d - 0.9, 0, 1.25, -0.85, 0.85); ctx.stroke(); }
  } else {
    ctx.strokeStyle = '#b06c2a'; ctx.lineWidth = 0.75; ctx.beginPath(); ctx.arc(-0.7, 0.1, 1.2, -1, 0.7); ctx.stroke(); ctx.strokeStyle = '#6e3f16'; ctx.lineWidth = 0.2; ctx.beginPath(); ctx.moveTo(-0.9, -0.7); ctx.lineTo(-0.1, 0.25); ctx.lineTo(-0.9, 0.9); ctx.moveTo(1.1, -0.9); ctx.lineTo(0.95, 0); ctx.lineTo(1.4, 0.5); ctx.stroke();
  }
}
// 死去的螞蟻：側躺、腳縮起來、身體蜷著，顏色比較灰
const deadCache = new Map();
function drawDeadAnt(ctx, L) {
  const key = Math.round(L * 5); let c = deadCache.get(key);
  if (!c) {
    c = document.createElement('canvas'); c.width = c.height = 220; const g = c.getContext('2d'); const k = 200 / L; g.setTransform(k, 0, 0, k, 110, 110); g.lineCap = 'round'; g.lineJoin = 'round'; const S = ANT_SHAPE.worker;
    g.fillStyle = 'rgba(20,10,0,0.22)'; g.beginPath(); g.ellipse(0.02 * L, 0.05 * L, 0.42 * L, 0.2 * L, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#2f261d'; for (const [w, i] of [[0.045, 0], [0.026, 1]]) { g.lineWidth = w * L; g.beginPath(); for (const [bx, kx, ky, tx, ty] of [[0.13, 0.2, 0.2, 0.05, 0.13], [0.09, 0.07, 0.23, -0.04, 0.12], [0.05, -0.08, 0.21, -0.02, 0.07], [0.14, 0.24, -0.17, 0.1, -0.13], [0.09, 0.05, -0.2, 0.0, -0.09], [0.05, -0.1, -0.17, -0.06, -0.06]]) { if (i) { g.moveTo(kx * L, ky * L); g.lineTo(tx * L, ty * L); } else { g.moveTo(bx * L, 0); g.lineTo(kx * L, ky * L); } } g.stroke(); }
    g.save(); g.rotate(0.62); g.translate(-S.gaster.c * L * 0.94, 0); drawGaster(g, L, false, S.gaster.rx * L, S.gaster.ry * L * 0.92, false, 10); g.restore();
    g.save(); g.rotate(-0.34); drawFrontBody(g, L, false, S); g.strokeStyle = '#2f261d'; g.lineWidth = 0.02 * L; g.beginPath(); g.moveTo(0.36 * L, 0.05 * L); g.quadraticCurveTo(0.44 * L, 0.18 * L, 0.3 * L, 0.2 * L); g.moveTo(0.36 * L, -0.05 * L); g.quadraticCurveTo(0.46 * L, -0.12 * L, 0.38 * L, -0.2 * L); g.stroke(); g.restore();
    g.globalCompositeOperation = 'source-atop'; g.fillStyle = 'rgba(150,132,108,0.4)'; g.fillRect(-L, -L, 2 * L, 2 * L); deadCache.set(key, c);
  }
  ctx.drawImage(c, -0.55 * L, -0.55 * L, 1.1 * L, 1.1 * L);
}
export function drawMiniHeap(ctx, save) { const P = piled(save); if (P.length) drawHeap(ctx, save.refuse.at, P); }

// 工蟻嘴上的一份獵物
function drawMeat(ctx, a) {
  const d = 0.55 * a.size;
  meatPiece(ctx, a.x + Math.cos(a.a) * d, a.y + Math.sin(a.a) * d, a.a, 1);
}

function meatPiece(ctx, x, y, rot, k) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); if (k !== 1) ctx.scale(k, k);
  ctx.fillStyle = '#c79a55'; ctx.beginPath(); ctx.ellipse(0, 0, 0.85, 1.15, 0.2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(95,55,15,0.7)'; ctx.lineWidth = 0.2; ctx.beginPath(); ctx.moveTo(-0.25, -0.95); ctx.quadraticCurveTo(0.2, 0, -0.25, 0.95); ctx.stroke();
  ctx.restore();
}

// 鑷子：兩片金屬從右上方伸下來，夾在那一節兩側
function drawTweezers(ctx, p, next, grow = 1, r = HUNT.mealworm.r) {
  const t = Math.atan2(next[1] - p[1], next[0] - p[0]); const nx = -Math.sin(t); const ny = Math.cos(t); const R = r + 0.25;
  const hx = p[0] + 46; const hy = p[1] - 58;
  for (const [side, off] of [[-1, -1.6], [1, 1.6]]) {
    const x = p[0] + nx * R * side; const y = p[1] + ny * R * side;
    const g = ctx.createLinearGradient(hx, hy, x, y); g.addColorStop(0, '#d9dee2'); g.addColorStop(0.7, '#9aa4ab'); g.addColorStop(1, '#cfd6da');
    ctx.strokeStyle = 'rgba(0,0,0,0.25)'; ctx.lineCap = 'round'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(x + 0.8, y + 1.2); ctx.lineTo(hx + off + 0.8, hy + 1.2); ctx.stroke();
    ctx.strokeStyle = g; ctx.lineWidth = 1.3;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(hx + off, hy); ctx.stroke();
  }
}

// ---------- 房間裡桌上的縮小模型 ----------
// 用同一套函式畫單一件物品的俯視圖；只畫物品本身，影子由 room.js 依桌面的透視另外畫
let miniParts = null;
export function drawPiece(ctx, id, s, open = true, save = null, n = 0) {
  miniParts = miniParts || { sand: makeSand(), fibers: makeFibers() };
  const { sand, fibers } = miniParts;
  ctx.save();
  if (id === 'tube') { drawTubeBack(ctx, s, fibers, 0); drawTubeFront(ctx, s, fibers, true); } else if (id === 'plug') drawLoosePlug(ctx, fibers);
  else if (id === 'out') { ctx.beginPath(); ctx.rect(O.x0 - O.wall - 0.5, O.y0 - O.wall - 0.5, O.x1 - O.x0 + 2 * O.wall + 1, O.y1 - O.y0 + 2 * O.wall + 1); ctx.clip(); const P = save && partsOf(sceneOf(save)); drawOutworld(ctx, s, 1, sand, P ? P.acrylic : open, false, (P && P.leaf) || ''); } else if (id === 'nest') { roundRect(ctx, N.x0, N.y0, N.x1 - N.x0, N.y1 - N.y0, 3); ctx.clip(); drawNest(ctx, s, 1, false); drawNestGloss(ctx); } else if (id === 'plaster') { roundRect(ctx, PL.x0, PL.y0, PL.x1 - PL.x0, PL.y1 - PL.y0, 4); ctx.clip(); drawPlaster(ctx, s, 1, false); } else if (id === 'link') drawLink(ctx);
  else if (id === 'link2') drawLink2(ctx); else if (id === 'leaflink') drawLeafLink(ctx, save.leaf.nests[n].side, save.leaf.nests[n].tube);
  else if (id === 'door') drawDoors(ctx, save.leaf);
  else if (id === 'leaf') { setGarden(save); const q = save.leaf.nests[n]; if (q.kind === 'dark') drawLid(ctx, q.side, 0); else { drawLeafNest(ctx, q, s, 1, { share: nestShare(q), mini: true }); drawEnds(ctx, save.leaf, n); drawDoors(ctx, save.leaf); } }
  ctx.restore();
}
export function drawMiniDish(ctx, kind, f, food, cap) { drawDish(ctx, kind, f, food, false, 4, cap); }
