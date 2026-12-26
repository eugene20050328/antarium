// 共用幾何：可走區域與螞蟻身體尺寸
// 繪圖（render.js）、移動（sim.js）與測試都讀這一份資料，不各自寫死數字。
import { ATTA_SHAPE, attaNow, casteOf } from './species.js';
import { DESK, WORLD, DISH, HUNT, LEAF, dishOf } from './config.js';
import { flatAt, useYard, yardHoles, yardKey } from './yard.js';
import { areaOf, DIG_GROW, digStep, GATE, INNER, LEAF_BOX, PIPE_HALF, isOuter, roleName, SLOT, builtRefs, doorLine, isDark, leafDepth, nestCap, nestOf, openDoors, pipeLine, pipePoly, placed, refOf, roomAt, roomFor, roomPoly as leafRoomPoly, roomRole, roomsFor, tubeEnd } from './leafnest.js';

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
    ...TUBE_HOME,
    // 棉塞縫隙的兩端對正點：進出前先走到這條線上，身體才會筆直進縫，不會斜卡在縫口
    gate: { nest: [T.plugStart - 7, T.cy + T.r - T.plugGap / 2], outworld: [O.x0 + 9, T.cy + T.r - T.plugGap / 2] },
    approach: [O.x0 + 9, T.cy + T.r - T.plugGap / 2],
  };
}

// ---------- 透明壓克力巢 ----------
const N = WORLD.acrylic;
const PL = WORLD.plaster;

// 房間切掉小斜角，走道為直角矩形
function roomPoly([x0, y0, x1, y1], c = 2) {
  return [[x0 + c, y0], [x1 - c, y0], [x1, y0 + c], [x1, y1 - c], [x1 - c, y1], [x0 + c, y1], [x0, y1 - c], [x0, y0 + c]];
}
export const nestRooms = () => N.rooms.map((q) => ({ id: q.id, name: q.name, poly: roomPoly(q.r) }));
export const nestCorridors = () => N.corridors.map((q) => ({ id: q.id, poly: rectPoly(...q.r) }));

// 每個住處的活動範圍。old = 試管，nest = 壓克力巢
const TUBE_HOME = {
  queenZone: { x0: T.wetCottonEnd + 6, x1: T.wetCottonEnd + 42 },
  broodPile: { x0: T.wetCottonEnd + 4, x1: T.wetCottonEnd + 30, y0: T.cy - 1, y1: T.cy + T.r - 1.5 },
  home: [T.wetCottonEnd + 38, T.cy + 4],
  spawn: [T.wetCottonEnd + 20, T.cy + 2],
};
const ACRYLIC_HOME = {
  queenZone: { x0: 512, x1: 550, y0: 41, y1: 58 },
  broodPile: { x0: 514, x1: 549, y0: 60, y1: 76 },   // 卵、幼蟲、蛹堆在蟻后旁邊
  home: [479, 23],                                   // 搬回的食物放在儲藏室
  spawn: [531, 62],
};
// 石膏巢：蛹集中在蛹室；蟻后不住這裡
const PLASTER_HOME = {
  name: '石膏巢的大蛹室',
  queenZone: null,
  broodPile: { x0: 478, x1: 511, y0: 150, y1: 168, solo: 'pupa' },
  home: [530, 205],
  spawn: [494, 158],
};
// 分房照顧用的另外兩間：solo 是這一間主要放的階段，會堆在正中間
const EAST_ROOM = { name: '幼蟲室', broodPile: { x0: 571, x1: 591, y0: 48, y1: 69, solo: 'larva' }, spawn: [581, 58] };
const SOUTH_ROOM = { name: '蛹室', broodPile: { x0: 572, x1: 591, y0: 90, y1: 101, solo: 'pupa' }, spawn: [580, 95] };
// 固定的幾個住處。葉巢的房間每一窩不同，用 siteInfo 取得
export const SITES = { old: TUBE_HOME, nest: ACRYLIC_HOME, east: EAST_ROOM, south: SOUTH_ROOM, annex: PLASTER_HOME };

// ---------- 葉巢 ----------
// 住處代號：L 加上房間代號（第幾座 × 20 ＋ 第幾間）
export const isLeafRoom = (key) => /^L\d{1,3}$/.test(key || '');
export function siteInfo(save, key) {
  if (!isLeafRoom(key)) return SITES[key];
  const R = +key.slice(1); const leaf = save.leaf; const { c: [x, y], rx, ry } = roomAt(leaf, R); const role = roomRole(leaf, R); const solo = role === 'pupa' || role === 'larva' ? role : undefined;
  return {
    name: roleName(role),
    queenZone: { x0: x - rx * 0.5, x1: x + rx * 0.5, y0: y - ry * 0.5, y1: y - ry * 0.02 },
    broodPile: { x0: x - rx * 0.56, x1: x + rx * 0.56, y0: y + ry * 0.12, y1: y + ry * 0.62, ...(solo ? { solo } : {}) },
    home: [x, y + ry * 0.1], spawn: [x, y + ry * 0.2],
  };
}
// 葉巢目前的主要住處：蟻后的房間；食物搬到儲藏室
export function leafHome(save) {
  const leaf = save.leaf; const q = leaf.next === null ? leaf.queen : leaf.next; const main = siteInfo(save, 'L' + (q === null ? 0 : q)); const store = roomFor(leaf, 'store');
  const now = leaf.go || leaf.queen === null ? main : siteInfo(save, 'L' + leaf.queen);      // 還沒出發時，蟻后待在原本的房間
  const c = store !== null && roomAt(leaf, store).c; return { ...main, queenZone: now.queenZone, home: store === null ? main.home : [c[0], c[1] + 2] };
}

// 位置屬於哪裡：試管內 old／壓克力巢內 nest／兩者之間（管口、覓食區、連接管）between
export function siteOf(x) {
  if (x <= T.plugStart) return 'old';
  if (x >= N.x0 + 8) return 'nest';
  return 'between';
}

// 有石膏巢時，位置屬於哪一座：nest 壓克力巢／annex 石膏巢／between 其他地方（覓食區、管子裡、試管）
export function nestAt(x, y) {
  if (x >= PL.x0 && y >= PL.y0 + 6) return 'annex';
  return x >= N.x0 + 8 && y <= N.y1 ? 'nest' : 'between';
}

// ---------- 仿生石膏巢 ----------
// 洞室：略微不規則的橢圓。每一間的起伏固定，不會每次開啟都不同
function blobPoly([cx, cy], rx, ry, seed) {
  const pts = [];
  for (let k = 0; k < 36; k++) {
    const t = (k / 36) * Math.PI * 2;
    const m = 1 + 0.045 * Math.sin(2 * t + seed * 1.7) + 0.03 * Math.sin(3 * t + seed * 2.9);
    pts.push([cx + Math.cos(t) * rx * m, cy + Math.sin(t) * ry * m]);
  }
  return pts;
}
// 隧道：邊緣只往外起伏，所以寬度不會小於設定值
function tunnelPoly({ axis, r: [x0, y0, x1, y1] }, seed) {
  const n = 10; const p = []; const q = [];
  for (let k = 0; k <= n; k++) {
    const u = k / n; const w1 = 0.7 * (1 + Math.sin(u * 7 + seed)); const w2 = 0.7 * (1 + Math.sin(u * 6 + seed * 2 + 1));
    if (axis === 'h') { const x = x0 + (x1 - x0) * u; p.push([x, y0 - w1]); q.push([x, y1 + w2]); } else { const y = y0 + (y1 - y0) * u; p.push([x0 - w1, y]); q.push([x1 + w2, y]); }
  }
  const out = [...p, ...q.reverse()];
  return axis === 'h' ? out : out.reverse();   // 所有多邊形同一個繞行方向，疊在一起時才不會互相抵銷出現破洞
}
export const plasterRooms = () => PL.rooms.map((q, i) => ({ id: q.id, name: q.name, c: q.c, poly: blobPoly(q.c, q.rx, q.ry, i + 1) }));
export const plasterTunnels = () => PL.corridors.map((q, i) => ({ id: q.id, poly: tunnelPoly(q, i + 1) }));

// 隧道兩端的對正點：從隧道口再往洞室裡 4 mm
function plasterPortals() {
  const inn = 4;
  const out = PL.corridors.map(({ id, axis, a, b, r: [x0, y0, x1, y1] }) => {
    const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
    return axis === 'h' ? { id, axis, half: (y1 - y0) / 2, a, b, pa: [x0 - inn, cy], pb: [x1 + inn, cy] }
      : { id, axis, half: (x1 - x0) / 2, a, b, pa: [cx, y0 - inn], pb: [cx, y1 + inn] };
  });
  const [x0, y0, x1, y1] = PL.link; const cx = (x0 + x1) / 2;
  out.push({ id: 'link2', axis: 'v', half: (x1 - x0) / 2, a: 'south', b: 'p-hall', pa: [cx, y0 + 2 - PORTAL_IN], pb: [cx, y1 + inn] });
  return out;
}

// 走道兩端的對正點：進走道前先走到房內這一點，身體才會筆直進去。
// 長路線先在「房間—走道」圖上決定要經過哪些走道，不必每次搜尋整個巢。
const PORTAL_IN = 7.5;   // 對正點在走道口往房內多少 mm
function acrylicPortals(tube) {
  const O = WORLD.outworld;
  const rooms = N.rooms.map((q) => ({ id: q.id, r: q.r }));
  const at = (x, y) => (rooms.find((q) => x >= q.r[0] && x <= q.r[2] && y >= q.r[1] && y <= q.r[3]) || {}).id;
  const out = N.corridors.map(({ id, r: [x0, y0, x1, y1] }) => {
    const cx = (x0 + x1) / 2; const cy = (y0 + y1) / 2;
    const horiz = !!at(x0 + 1, cy) && !!at(x1 - 1, cy);
    // 走道兩端各伸進房間 2 mm
    return horiz ? { id, axis: 'h', half: (y1 - y0) / 2, a: at(x0 + 1, cy), b: at(x1 - 1, cy), pa: [x0 + 2 - PORTAL_IN, cy], pb: [x1 - 2 + PORTAL_IN, cy] }
      : { id, axis: 'v', half: (x1 - x0) / 2, a: at(cx, y0 + 1), b: at(cx, y1 - 1), pa: [cx, y0 + 2 - PORTAL_IN], pb: [cx, y1 - 2 + PORTAL_IN] };
  });
  const cy = (N.link[1] + N.link[3]) / 2;
  out.push({ id: 'link', axis: 'h', half: (N.link[3] - N.link[1]) / 2, a: 'outworld', b: 'hall', pa: [O.x1 - PORTAL_IN - 1, cy], pb: [N.link[2] - 2 + PORTAL_IN, cy] });
  if (tube) out.push({ id: 'tube', axis: 'h', half: T.r, a: 'tube-dry', b: 'outworld', pa: [O.x0 - 8, T.cy], pb: [O.x0 + PORTAL_IN, T.cy] });
  return out;
}

// 拔掉棉塞、接上壓克力巢之後的場景：試管 ─ 覓食區 ─ 透明管 ─ 壓克力巢
// tube = false：搬完後試管已經收走，左牆的開孔用透明塞子封住
export function acrylicGeometry(tube = true) {
  const O = WORLD.outworld;
  return {
    id: tube ? 'acrylic' : 'nest',
    name: '壓克力巢＋覓食區',
    regions: [
      ...(tube ? [
        { id: 'tube-dry', zone: 'old', name: '試管乾燥區', poly: rectPoly(T.wetCottonEnd, T.cy - T.r, T.plugStart, T.cy + T.r) },
        { id: 'tube-mouth', room: 'tube-dry', zone: 'passage', name: '試管口', poly: rectPoly(T.plugStart - 2, T.cy - T.r, O.x0 + 2, T.cy + T.r) },
      ] : []),
      { id: 'link', zone: 'passage', name: '透明管', poly: rectPoly(...N.link) },
      { id: 'outworld', zone: 'outworld', name: '覓食區', poly: rectPoly(O.x0, O.y0, O.x1, O.y1) },
      ...nestRooms().map((r) => ({ ...r, zone: 'nest' })),
      ...nestCorridors().map((r) => ({ ...r, zone: 'nest', corridor: true, name: '走道' })),
    ],
    barriers: [],
    portals: acrylicPortals(tube),
    ...ACRYLIC_HOME,
    homes: tube ? { old: TUBE_HOME, nest: ACRYLIC_HOME } : { nest: ACRYLIC_HOME },
    approach: [O.x1 - 8, (N.link[1] + N.link[3]) / 2],   // 從巢裡出來的方向（決定工蟻停在盤子哪一側）
  };
}

// 壓克力巢底下再接一座石膏巢
export function duoGeometry(tube = false) {
  const g = acrylicGeometry(tube);
  return {
    ...g,
    id: tube ? 'duo-tube' : 'duo',
    name: '壓克力巢＋石膏巢＋覓食區',
    regions: [
      ...g.regions,
      { id: 'link2', zone: 'passage', name: '透明管', poly: rectPoly(...PL.link) },
      ...plasterRooms().map((r) => ({ id: r.id, name: r.name, poly: r.poly, zone: 'annex' })),
      ...plasterTunnels().map((r) => ({ ...r, zone: 'annex', corridor: true, name: '隧道' })),
    ],
    portals: [...g.portals, ...plasterPortals()],
    homes: { ...g.homes, annex: PLASTER_HOME },
  };
}

// 試管還接在覓食區上嗎：搬完家、試管裡沒有螞蟻之後才會收走（設備清單的試管記下 stored 時間）
export const tubeOut = (save) => !(save && save.colony.equipment.some((q) => q.type === 'test-tube' && q.stored));

// 目前這份存檔使用哪個場景：
// tube 住試管｜acrylic 壓克力巢＋試管（搬家中、還沒收走）｜nest 壓克力巢｜duo 再加石膏巢｜duo-tube 石膏巢已接上但試管還沒收走
// 接上葉巢後，每一座在後面加上「+接在哪一側、第幾座.縫好幾間、有沒有正在縫@這一座的代號」；tubes 是拔掉棉塞的試管，bare 是只剩葉巢
export function sceneOf(save) {
  const out = tubeOut(save); const leaf = save && save.leaf;
  if (save && !leaf && save.annex) return out ? 'duo-tube' : 'duo';
  if (!leaf) return save && (save.move || save.colony.nest.type === 'acrylic') ? (out ? 'acrylic' : 'nest') : 'tube';
  const base = save.colony.nest.type === 'leaf' ? 'bare' : save.annex ? (out ? 'duo-tube' : 'duo') : save.colony.nest.type === 'acrylic' ? (out ? 'acrylic' : 'nest') : 'tubes';
  return `${base}+${placed(leaf).map(({ nest: q, n }) => `${q.side}${n}${q.kind === 'dark' ? 'd' : ''}.${q.built}${q.floor ? 'f' : ''}${q.site ? 's' + (q.kind === 'soil' ? digStep(shareOf(q)) : '') : ''}@${q.sig}${q.off ? ':' + q.off + (q.tube ? `,${q.tube.to < 0 ? '*' : q.tube.to},${q.tube.a.w},${q.tube.b.w},${q.tube.pts.length}` : '') + (q.turn ? 't' : '') : ''}`).join('/')}${yardKey(save.yard)}`;
}
// 這個場景擺了哪些東西
export function partsOf(scene) {
  const [base, extra] = scene.split('+');
  return { base, tube: ['tube', 'tubes', 'acrylic', 'duo-tube'].includes(base), plug: base === 'tube', acrylic: ['acrylic', 'nest', 'duo', 'duo-tube'].includes(base), plaster: base.startsWith('duo'), leaf: extra ? extra.split('/').filter((q) => LEAF_BOX[q[0]] && (!isOuter(q[0]) || q.includes('*'))).map((q) => q[0]).join('') : null, outer: extra ? extra.split('/').map((q) => q[0]).filter(isOuter).join('') : '', yard: scene.includes('~') };      // leaf：葉巢接在餵食區哪幾側，例如 'es'（外側的巢直接接到餵食區時也算）；outer：接在外側的
}
// 桌面後緣在哪裡：左邊或上方有巢、餵食區變大時，桌子要往後延伸
export const deskTop = (scene) => { const p = partsOf(scene); return /[wn]/.test(p.leaf || '') ? (p.yard ? -220 : -188) : p.yard ? -34 : 0; };
// 桌面的範圍。巢被拖到遠的地方，桌子就跟著變大；full：正在擺放時整張桌子都看得到
export function deskRect(scene, leaf = null, full = false) {
  const P = partsOf(scene); const top = deskTop(scene); const pad = Math.max(top ? 70 : 0, P.outer ? 430 : P.yard ? 290 : /e\d*d/.test(scene) ? 34 : 0); const r = { x0: -pad, y0: top, x1: WORLD.w + pad, y1: WORLD.h };
  const grow = (x0, y0, x1, y1) => { r.x0 = Math.min(r.x0, x0); r.y0 = Math.min(r.y0, y0); r.x1 = Math.max(r.x1, x1); r.y1 = Math.max(r.y1, y1); }; if (full) grow(DESK.x0, DESK.y0, DESK.x1, DESK.y1);
  if (leaf) for (const { nest: q } of placed(leaf)) if (q.off) { const B = LEAF_BOX[q.side]; grow(B.x0 - 45, B.y0 - 30, B.x1 + 45, B.y1 + 30); if (q.tube) for (const [x, y] of q.tube.pts) grow(x - 30, y - 24, x + 30, y + 24); } return r;
}
const oldGeometry = (scene) => (scene === 'duo' || scene === 'duo-tube' ? duoGeometry(scene === 'duo-tube') : scene === 'acrylic' || scene === 'nest' ? acrylicGeometry(scene === 'acrylic') : tubeGeometry());
// save 只有葉巢的場景才需要
export function sceneGeometry(scene, save = null) {
  if (save) useYard(save);
  const p = partsOf(scene); if (!p.leaf) return oldGeometry(scene);
  let g;
  if (p.acrylic) g = oldGeometry(p.base);
  else {
    // 只有覓食區，或覓食區加上拔掉棉塞的試管
    const a = acrylicGeometry(p.tube); const keep = new Set(['tube-dry', 'tube-mouth', 'outworld', 'tube']);
    g = { ...a, regions: a.regions.filter((r) => keep.has(r.id)), portals: a.portals.filter((q) => keep.has(q.id)), homes: p.tube ? { old: TUBE_HOME } : {}, ...(p.tube ? TUBE_HOME : {}), approach: [WORLD.outworld.x0 + 9, T.cy] };
  }
  const leaf = save.leaf; const L = leafParts(leaf); const home = leafHome(save); const holes = yardHoles(save.yard || null); const moved = leaf.queen !== null; const store = roomFor(leaf, 'store');
  return {
    ...g, id: scene, name: '葉巢＋覓食區', regions: [...g.regions, ...L.regions], portals: [...g.portals, ...L.portals], homes: { ...g.homes, leaf: home }, nests: L.nests, ...(save.yard ? { yard: true, holes } : {}),
    ...(moved ? { queenZone: home.queenZone, broodPile: home.broodPile, home: home.home, spawn: home.spawn, approach: L.approach[store === null ? Math.floor((leaf.queen || 0) / SLOT) : Math.floor(store / SLOT)] || L.approach.find(Boolean) } : {}),
  };
}

// 覓食區的牆上，通往某一側的開口
export function gateOf(side) { if (!GATE[side]) side = INNER[side]; const { gate, dir: [dx, dy] } = GATE[side]; const O = WORLD.outworld; return { x: dx ? (dx > 0 ? O.x1 : O.x0) : gate[0], y: dx ? gate[1] : dy > 0 ? O.y1 : O.y0, dx, dy }; }

// 葉巢的可走範圍：每一座縫好的房間與通道，加上正在縫的那一間（site：可以進去施工，但不在那裡休息），以及相鄰兩座打通的短管。
// 一座巢的第一間還沒縫好時（floor），整個盒子的地面都能走
// 正在縫（挖）的那一間做了幾成。和 life.js 的 nestShare 同一個算法
const shareOf = (nest) => (nest.site ? Math.min(1, nest.work / ((nest.built ? LEAF.each : LEAF.first) * areaOf(nest.rooms[nest.built]) / LEAF.base)) : 0);
function leafParts(leaf) {
  const regions = []; const portals = []; const approach = []; const nests = [];
  for (const { nest, n: k } of placed(leaf)) {
    const B = LEAF_BOX[nest.side]; const n = nest.built + (nest.site ? 1 : 0); const id = (i) => 'L' + refOf(k, i);
    const { x: gx, y: gy, dx, dy } = gateOf(nest.side); approach[k] = [gx - dx * 8, gy - dy * 8]; nests.push({ n: k, box: B, dark: nest.kind === 'dark', weight: nest.out ? 0 : nestCap(nest) });
    for (let i = 0; i < n; i++) regions.push({ id: id(i), zone: 'leaf', name: roleName(roomRole(leaf, refOf(k, i))), poly: leafRoomPoly(nest.kind === 'soil' && i >= nest.built ? { ...nest.rooms[i], rx: nest.rooms[i].rx * DIG_GROW[digStep(shareOf(nest))], ry: nest.rooms[i].ry * DIG_GROW[digStep(shareOf(nest))] } : nest.rooms[i]), ...(i >= nest.built ? { corridor: true, site: true } : {}) });
    nest.pipes.forEach((p, i) => {
      if (p.b >= n || (p.a < 0 && (isOuter(nest.side) || nest.tube))) return;       // 接在外側的從裡面那一座走進來，拖到別處的走彎管（都在下面）
      const L = pipeLine(nest, p); const c = Math.cos(L.t); const s = Math.sin(L.t); const h = PIPE_HALF;
      if (p.a < 0) {
        const Z = [L.mouth[0] + dx * 3, L.mouth[1] + dy * 3]; const A = [gx - dx * 2, gy - dy * 2]; const [x0, x1] = dx ? [Math.min(A[0], Z[0]), Math.max(A[0], Z[0])] : [gx - h, gx + h]; const [y0, y1] = dx ? [gy - h, gy + h] : [Math.min(A[1], Z[1]), Math.max(A[1], Z[1])];
        regions.push({ id: 'leaf-in' + k, zone: 'passage', corridor: true, name: '透明管', poly: rectPoly(x0, y0, x1, y1) });
        portals.push({ id: 'leaf-in' + k, axis: dx ? 'h' : 'v', half: h, a: 'outworld', b: id(0), pa: [gx - dx * (PORTAL_IN + 1), gy - dy * (PORTAL_IN + 1)], pb: L.to });
        return;
      }
      regions.push({ id: `LP${k}.${i}`, zone: 'leaf', corridor: true, name: '通道', poly: pipePoly(nest, p, nest.kind === 'soil' && p.b >= nest.built), ...(p.b >= nest.built ? { site: true } : {}) });
      portals.push({ id: `LP${k}.${i}`, axis: 'n', nx: -s, ny: c, half: h, a: id(p.a), b: id(p.b), pa: L.from, pb: L.to });
    });
    if (nest.floor) regions.push({ id: 'leaf-floor' + k, room: id(0), zone: 'leaf', corridor: true, site: true, name: '巢的地面', poly: rectPoly(B.x0 + 2, B.y0 + 2, B.x1 - 2, B.y1 - 2) });
  }
  for (const { nest, n: k } of placed(leaf)) if (nest.tube) bentTube(regions, portals, leaf, k, nest.tube);
  // 相鄰的巢打通：短管兩端各有一個轉彎的地方，再接通道到房間
  openDoors(leaf).forEach((d, k) => {
    const L = doorLine(leaf, d); const h = PIPE_HALF; const [p, q] = [L.a, L.b];
    for (const [e, tag] of [[p, 'a'], [q, 'b']]) {
      const c = Math.cos(e.t); const s = Math.sin(e.t); const A = [e.m[0] - c * 3, e.m[1] - s * 3]; const id = `LD${k}${tag}`;
      regions.push({ id, zone: 'leaf', corridor: true, name: '通道', poly: turnPoly(e.P) });
      regions.push({ id: id + 'p', zone: 'leaf', corridor: true, name: '通道', poly: [[A[0] + s * h, A[1] - c * h], [e.P[0] + s * h, e.P[1] - c * h], [e.P[0] - s * h, e.P[1] + c * h], [A[0] - s * h, A[1] + c * h]] });
      portals.push({ id: id + 'p', axis: 'n', nx: -s, ny: c, half: h, a: 'L' + e.R, b: id, pa: e.to, pb: e.P });
    }
    const x0 = Math.min(p.P[0], q.P[0]); const x1 = Math.max(p.P[0], q.P[0]); const y0 = Math.min(p.P[1], q.P[1]); const y1 = Math.max(p.P[1], q.P[1]);
    regions.push({ id: 'LD' + k, zone: 'leaf', corridor: true, name: '透明管', poly: L.axis === 'h' ? rectPoly(x0, y0 - h, x1, y1 + h) : rectPoly(x0 - h, y0, x1 + h, y1) });
    portals.push({ id: 'LD' + k, axis: L.axis, half: h, a: `LD${k}a`, b: `LD${k}b`, pa: p.P, pb: q.P });
  });
  return { regions, portals, approach, nests };
}
// 拖到別處的巢：從餵食區的門到巢口是一條彎管。每一小段是一個長方形，轉彎的地方補一個圓；走道圖一段接一段
export const BEND_R = PIPE_HALF; const strip = ([ax, ay], [bx, by], h) => { const l = Math.hypot(bx - ax, by - ay) || 1; const nx = -(by - ay) / l * h; const ny = (bx - ax) / l * h; return [[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]; };
// 巢裡面那一頭：牆內先轉個彎，再走一小段通道到房間（和相鄰兩座打通的做法一樣）
function tubeRoom(regions, portals, e, R, id) {
  const h = PIPE_HALF; const c = Math.cos(e.t); const s = Math.sin(e.t); regions.push({ id, zone: 'leaf', corridor: true, name: '通道', poly: turnPoly(e.P) }); regions.push({ id: id + 'p', zone: 'leaf', corridor: true, name: '通道', poly: strip([e.m[0] - c * 3, e.m[1] - s * 3], e.P, h) });
  portals.push({ id: id + 'p', axis: 'n', nx: -s, ny: c, half: h, a: 'L' + R, b: id, pa: e.to, pb: e.P });
}
function bentTube(regions, portals, leaf, k, tube) {
  const h = PIPE_HALF; const nest = leaf.nests[k]; const Z = tubeEnd(nest, tube.b); tubeRoom(regions, portals, Z, refOf(k, tube.b.R), 'LI' + k); let first; let from; let pa;
  if (tube.to < 0) { const { x, y, dx, dy } = gateOf(nest.side); first = [x - dx * 2, y - dy * 2]; from = 'outworld'; pa = [x - dx * (PORTAL_IN + 1), y - dy * (PORTAL_IN + 1)]; } else { const A = tubeEnd(leaf.nests[tube.to], tube.a); tubeRoom(regions, portals, A, refOf(tube.to, tube.a.R), 'LO' + k); first = pa = A.P; from = 'LO' + k; }
  const P = [first, ...tube.pts, Z.P]; const n = P.length; const rid = (i) => (i === n - 2 ? 'leaf-in' + k : `TB${k}.${i}`);
  for (let i = 0; i < n - 1; i++) regions.push({ id: rid(i), zone: 'passage', corridor: true, name: '透明管', poly: strip(P[i], P[i + 1], h) });
  for (let i = 1; i < n - 1; i++) regions.push({ id: `TC${k}.${i}`, zone: 'passage', corridor: true, name: '透明管', poly: turnPoly(P[i], h) });
  for (let i = 0; i < n - 1; i++) { const [ax, ay] = P[i]; const [bx, by] = P[i + 1]; const l = Math.hypot(bx - ax, by - ay) || 1; portals.push({ id: rid(i), axis: 'n', nx: -(by - ay) / l, ny: (bx - ax) / l, half: h, a: i ? `TC${k}.${i}` : from, b: i === n - 2 ? 'LI' + k : `TC${k}.${i + 1}`, pa: i ? P[i] : pa, pb: P[i + 1] }); }
}
// 在不在彎管裡
export function inTube(leaf, x, y, pad = 8) { return placed(leaf).some(({ nest: q }) => q.tube && q.tube.pts.some((p, i) => { if (!i) return false; const [ax, ay] = q.tube.pts[i - 1]; const vx = p[0] - ax; const vy = p[1] - ay; const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy || 1))); return Math.hypot(ax + vx * t - x, ay + vy * t - y) < pad; })); }
// 轉彎的地方：一個小圓，蟻后也轉得過去
export const TURN_R = 7.6;
export const turnPoly = ([x, y], r = TURN_R) => Array.from({ length: 20 }, (_, i) => [x + Math.cos((i / 20) * Math.PI * 2) * r, y + Math.sin((i / 20) * Math.PI * 2) * r]);

// 有任何螞蟻還在舊的巢（試管、壓克力巢、石膏巢或它們的管子）裡嗎
export function outsideLeaf(a, leaf) {
  const O = WORLD.outworld; const m = a.size * 0.62 + 0.5; const all = placed(leaf).map((q) => q.nest.side); const on = all.filter((k) => !isOuter(k));
  if (all.some((k) => { const B = LEAF_BOX[k]; return isOuter(k) && a.x > B.x0 - 14 && a.x < B.x1 + 14 && a.y > B.y0 - 1 && a.y < B.y1 + 1; })) return false;
  if (inTube(leaf, a.x, a.y)) return false;
  for (const side of on) {
    const B = LEAF_BOX[side]; if (a.x > B.x0 - 1 && a.x < B.x1 + 1 && a.y > B.y0 - 1 && a.y < B.y1 + 1) return false;                         // 葉巢裡
    if (GATE[side].port !== side) continue; const { x, y, dx, dy } = gateOf(side); const u = (a.x - x) * dx + (a.y - y) * dy; const v = Math.abs((a.x - x) * dy) + Math.abs((a.y - y) * dx); const len = Math.abs((B.gate[0] - x) * dx + (B.gate[1] - y) * dy);
    if (u >= -1 && u <= len + 1 && v < (dx ? (side === 'e' ? 40 : 8) : 8)) return false;
  }
  // 覓食區裡，而且身體沒有卡在別的管口
  return !(a.x > O.x0 + (on.some((k) => GATE[k].port === 'w') ? 0 : m) && a.x < O.x1 - (on.some((k) => GATE[k].port === 'e') ? 0 : m) && a.y > O.y0 && a.y < O.y1 + (on.some((k) => GATE[k].port === 's') ? 1 : 0));
}

// 試管可以收走了嗎：全群已住進新巢，而且沒有任何螞蟻的身體還在試管或管口
export function tubeClear(save) {
  if (!tubeOut(save) || save.move || save.colony.nest.type !== 'acrylic') return false;
  return save.colony.ants.every((a) => a.x > WORLD.outworld.x0 + a.size * 0.62 + 0.5);
}

// 是不是在走道裡（螞蟻不會停在走道休息）
export function inCorridor(geom, x, y) {
  for (const r of geom.regions) if (inPoly(x, y, r.poly)) return !!r.corridor;
  return false;
}

export function zoneAt(geom, x, y) {
  for (const r of geom.regions) if (inPoly(x, y, r.poly)) return r.zone || 'nest';
  return null;
}

// 盤子會不會擋住棉塞縫隙的出口（對正線附近要留空）
export function blocksGate(x, y, scene = 'tube', R = DISH.r) {
  const O = WORLD.outworld; const parts = partsOf(scene);
  for (const side of parts.leaf || '') {      // 通往葉巢的開口
    const g = gateOf(side); if (g.dy && Math.hypot(x - g.x, Math.max(0, g.dy > 0 ? O.y1 - 8 - y : y - O.y0 - 8)) < R + 6) return true;
    if (g.dx < 0 && Math.hypot(Math.max(0, x - (O.x0 + 8)), y - g.y) < R + 6) return true;
    if (g.dx > 0 && Math.hypot(Math.max(0, O.x1 - 8 - x), y - g.y) < R + 6) return true;
  }
  if (scene !== 'tube') {
    // 右牆的透明管口要留給蟻后通過；試管還在時，左邊的試管口也要留
    const cy = (N.link[1] + N.link[3]) / 2;
    return (parts.acrylic && Math.hypot(Math.max(0, O.x1 - 8 - x), y - cy) < R + 6) || (parts.tube && Math.hypot(Math.max(0, x - (O.x0 + 8)), y - T.cy) < R + 6);
  }
  const g = tubeGeometry().gate.outworld;
  const dx = Math.max(0, x - g[0]);
  return Math.hypot(dx, y - g[1]) < R + 4.4;
}

// 食物盤可以放的範圍（盤緣離牆至少 1.4 mm；大餵食區裡還要在平地上）
// fixed：小水池是挖在地上的，旁邊本來就靠著石頭
export function feederAllowed(x, y, r = DISH.r, fixed = false) {
  const O = WORLD.outworld; const e = r + 1.4;
  return x >= O.x0 + e && x <= O.x1 - e && y >= O.y0 + e && y <= O.y1 - e && (fixed || flatAt(x, y, r));
}

// 盤子擋到出入口時，移到最近的空位（不擋任何出入口、離另一個盤子夠遠，盡量避開站著的螞蟻）。沒有擋到就回傳 null
export function freeFeeders(feeders, scene, ants = []) {
  const bad = (q) => !q || !feederAllowed(q.x, q.y, dishOf(q).r, q.k === 'pond') || (q.k !== 'pond' && blocksGate(q.x, q.y, scene, dishOf(q).r)); const O = WORLD.outworld; if (!bad(feeders.sugar) && !bad(feeders.water)) return null;
  const out = { ...feeders };
  for (const k of ['sugar', 'water']) {
    if (!bad(out[k])) continue; const other = out[k === 'sugar' ? 'water' : 'sugar']; const keep = !bad(other); const from = out[k]; const r = dishOf(from).r; const apart = r + dishOf(other).r + 11; let best = null;
    for (let y = O.y0 + 12; y <= O.y1 - 12; y += 2) for (let x = O.x0 + 12; x <= O.x1 - 12; x += 2) {
      if (!feederAllowed(x, y, r) || blocksGate(x, y, scene, r) || (keep && Math.hypot(x - other.x, y - other.y) < apart)) continue;
      const near = ants.some((a) => Math.hypot(a.x - x, a.y - y) < r + a.size); const d = Math.hypot(x - from.x, y - from.y) + (near ? 60 : 0); if (!best || d < best.d) best = { x, y, d };
    }
    if (best) out[k] = { ...(from && from.k ? { k: from.k } : {}), x: best.x, y: best.y, dist: null };
  }
  return out;
}

// 食物盤 → 障礙物。頭可以伸過盤緣喝，身體其他部位不行。
export function dishObstacles(feeders) {
  return ['sugar', 'water'].filter((k) => feeders && feeders[k])
    .map((k) => ({ id: 'dish-' + k, kind: k, x: feeders[k].x, y: feeders[k].y, r: dishOf(feeders[k]).bodyR, headR: dishOf(feeders[k]).headR }));
}

// 卵、幼蟲、蛹各自成堆：第 slot 個在堆中的位置（由中心往外排，數量越多堆越大）
const PILES = { egg: { at: 0.16, gap: 0.62 }, larva: { at: 0.44, gap: 1.35 }, pupa: { at: 0.78, gap: 1.5 } };
export function pilePoint(pile, stage, slot) {
  const P = PILES[stage];
  const r = P.gap * Math.sqrt(slot); const t = slot * 2.39996;
  const clampTo = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  return {
    x: clampTo(pile.x0 + (pile.x1 - pile.x0) * (pile.solo === stage ? 0.5 : P.at) + Math.cos(t) * r * 1.15, pile.x0, pile.x1),
    y: clampTo(pile.y0 + (pile.y1 - pile.y0) * 0.6 + Math.sin(t) * r * 0.9, pile.y0, pile.y1),
  };
}

// 搬回來的獵物堆在哪裡：一份占一個位置，先放儲藏室；放滿後改放其他有空的房間（前廳要走動，幼蟲室和蛹室要放幼蟲和蛹，所以不放）。
// 位置只由「第幾份」決定，所以不必另外存檔，重開後還是同一堆。
const LARDERS = {
  tube: [{ id: 'tube', name: '試管內', at: [268, 57] }],
  acrylic: [
    { id: 'store', name: '儲藏室', at: [483, 24] }, { id: 'north', name: '北室', at: [564, 22] }, { id: 'rest', name: '休息室', at: [477, 94] },
  ],
};
LARDERS.duo = [...LARDERS.acrylic, { id: 'p-west', name: '西穴', at: [473, 214] }, { id: 'p-east', name: '東穴', at: [584, 202] }];
const oldLarders = (save) => LARDERS[save.annex ? 'duo' : !save.move && save.colony.nest.type === 'acrylic' ? 'acrylic' : 'tube'];
// 葉巢：先放獵物室，再放儲藏室，最後放休息室。只縫好一間時，放在那一間的角落。蟻后巢不放獵物
export function leafLarders(save) {
  const leaf = save.leaf; const at = (R, dx, dy) => { const q = roomAt(leaf, R); return { id: 'L' + R, name: roleName(roomRole(leaf, R)), at: [q.c[0] + q.rx * dx, q.c[1] + q.ry * dy] }; };
  const out = []; const D = new Map(placed(leaf).map(({ nest, n }) => [n, leafDepth(nest)]));
  for (const role of ['larder', 'store']) for (const R of roomsFor(leaf, role)) out.push(role === 'store' ? at(R, 0, -0.35) : at(R, 0, 0));
  for (const R of builtRefs(leaf, 'open')) if (!nestOf(leaf, R).out && roomRole(leaf, R) === 'rest' && D.get(Math.floor(R / SLOT))[R % SLOT] < Infinity) out.push(at(R, 0.35, 0.1));
  if (!out.length) { const R = builtRefs(leaf, 'open')[0]; if (R !== undefined) out.push(at(R, 0.5, -0.38)); }
  return out;
}
export const larders = (save) => (save.leaf && save.leaf.queen !== null ? leafLarders(save) : oldLarders(save));
export function larderSlot(save, index, list = larders(save)) {
  const n = Math.floor(index / HUNT.pile);
  const room = list[Math.min(n, list.length - 1)]; const k = n < list.length ? index % HUNT.pile : HUNT.pile - 1;
  const r = 1.5 * Math.sqrt(k); const t = k * 2.39996;
  return { ...room, full: n >= list.length, x: room.at[0] + Math.cos(t) * r * 1.1, y: room.at[1] + Math.sin(t) * r * 0.85, rot: t * 1.7 };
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

// 區域外框先算好，不在外框內就不用逐邊檢查
const boxes = new WeakMap();
function boxOf(poly) {
  let b = boxes.get(poly);
  if (!b) { const xs = poly.map((p) => p[0]); const ys = poly.map((p) => p[1]); b = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; boxes.set(poly, b); }
  return b;
}

function inPoly(x, y, poly) { const b = boxOf(poly); return x >= b[0] && y >= b[1] && x <= b[2] && y <= b[3] && pointInPoly(x, y, poly); }

export function inWalkable(geom, x, y) {
  if (geom.holes) for (const [a, b, r] of geom.holes) if (Math.hypot(a - x, b - y) < r) return false;
  for (const r of geom.regions) if (inPoly(x, y, r.poly)) return true;
  return false;
}

export function regionAt(geom, x, y) {
  for (const r of geom.regions) if (inPoly(x, y, r.poly)) return r.id;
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

// 這一隻的身體比例：看目前是哪一種螞蟻、哪一個階級
export const shapeOf = (ant) => (attaNow() ? ATTA_SHAPE[casteOf(ant)] : ANT_SHAPE[ant.caste === 'queen' ? 'queen' : 'worker']);
// front：胸、頭、大顎，跟著頭的方向（剛性）。
// back：腹部與尾端，像拖車一樣接在腰上，有自己的方向；與頭胸的夾角不超過 ANT_MOTION.maxBend。
export function bodyPlan(ant) {
  const L = ant.size;
  const S = shapeOf(ant);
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
