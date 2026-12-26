// 《蟻境》自我測試：只使用暫時資料庫，不碰正式存檔
import { APP_VERSION, FORMAT_VERSION, DB_NAME, MAX_LOCAL_BACKUPS } from '../js/config.js';
import { createNewSave, validateSave, countAnts, migrateSave, prepareSave, addEvent } from '../js/schema.js';
import { buildExport, parseImport } from '../js/backup.js';
import { SaveStore, ConflictError } from '../js/storage.js';
import { cleanName, deepClone, checksumOf } from '../js/util.js';
import { WORLD } from '../js/config.js';
import { tubeGeometry, testMazeGeometry, inWalkable, regionAt, bodyPlan, bodyCircles, isHeadPart, dishObstacles, freeFeeders, blocksGate, pilePoint } from '../js/geometry.js';
import { NavField, routeLength } from '../js/nav.js';
import * as Life from '../js/life.js';
import { LIFE, DISH, ANT_MOTION } from '../js/config.js';
import { AntSim } from '../js/sim.js';
import { NESTS, ECON } from '../js/config.js';
import { acrylicGeometry } from '../js/geometry.js';
import { MoveDirector, tripHome } from '../js/move.js';
import { SANDBOX_KINDS, makeSandboxSave } from '../js/sandbox.js';
import { HUNT } from '../js/config.js';
import { HuntDirector, layPrey, preyFree, rigidSeg } from '../js/hunt.js';
import { NestDirector } from '../js/annex.js';
import { duoGeometry, plasterRooms, plasterTunnels, larderSlot, sceneOf, nestAt } from '../js/geometry.js';
import { TEND } from '../js/config.js';
import { huntQuota } from '../js/hunt.js';
import { sceneGeometry, tubeOut, tubeClear, zoneAt, larders } from '../js/geometry.js';
import { RoomView, piecesOf, fitOf } from '../js/room.js';
import { ROOM, PACE } from '../js/config.js';
import { Renderer } from '../js/render.js';
import { Camera } from '../js/camera.js';
import { LEAF } from '../js/config.js';
import { PLACE_NAME, LEAF_BOX, SLOT, planLeaf, bestRoom, leafCap, roomRole, roomAt, planDoor, openDoors, placed, isDark, nestAtPoint } from '../js/leafnest.js';
import { LeafDirector, tidyFloor } from '../js/weave.js';
import { ChoreDirector, choreText } from '../js/chores.js';
import { RefuseDirector, addWaste, cleanPile, cleanShare, ensurePlace, newRefuse, piled, wasteCount } from '../js/refuse.js';
import { REFUSE } from '../js/config.js';
import { detailOf, leafEdge } from '../js/leafdraw.js';
import { YARD, dishOf } from '../js/config.js';
import { FLOORS, PROPS, addToPlan, flatAt, gradAt, groundAt, heightAt, liftAt, newYard, paceAt, theYard, useYard, validYard, woodAt, woodsOf, yardHoles, yardPrice } from '../js/yard.js';
import { drawInsect, feetOf, legsOf } from '../js/preydraw.js';
import { ATTA, casteOf, isAtta, liveSpecies } from '../js/species.js';
import { createAttaSave } from '../js/schema.js';
import { directorFor } from '../js/weave.js';
import { dirtSpot } from '../js/refuse.js';
import { outerDoor, INNER, isOuter, touching } from '../js/leafnest.js';
import { applyPlaces, centerOf, findSpot, moveBlocks, planPlace, planYard, setPlace, tubeLen, yardBox } from '../js/place.js';
import { PREY, preyMeat, preyOf } from '../js/config.js';
import { glowOf, moment, nameAnt, roster, star, starOf } from '../js/journal.js';

const results = [];
function rec(name, ok, detail = '') { results.push({ name, ok: !!ok, detail }); }
async function t(name, fn) {
  try {
    const r = await fn();
    if (r === true || r === undefined) rec(name, true);
    else rec(name, false, String(r));
  } catch (err) {
    rec(name, false, '例外：' + (err && err.message ? err.message : err));
  }
}
const expect = (cond, msg) => { if (!cond) throw new Error(msg); };

async function run() {
  results.length = 0;
  const testDb = 'antarium-selftest-' + Date.now() + '-' + Math.floor(Math.random() * 1e6);

  await t('測試資料庫與正式資料庫名稱不同', () => expect(testDb !== DB_NAME && !testDb.startsWith('antarium::'), '名稱衝突'));

  await t('新族群：一后五工、編號不重複、通過驗證', () => {
    const s = createNewSave('試管一號');
    const c = countAnts(s);
    expect(c.queens === 1 && c.workers === 5, `蟻后 ${c.queens}、工蟻 ${c.workers}`);
    expect(new Set(s.colony.ants.map((a) => a.id)).size === 6, '個體編號重複');
    const v = validateSave(s);
    expect(v.ok, v.errors.join('；'));
    expect(s.formatVersion === FORMAT_VERSION && s.gameVersion === APP_VERSION, '版本欄位錯誤');
  });

  await t('兩次建立的族群編號不同', () => expect(createNewSave('A').colonyId !== createNewSave('A').colonyId, '編號相同'));

  await t('名稱檢查：去空白、拒絕空白／過長／控制字元', () => {
    expect(cleanName('  試管一號 ', 20).name === '試管一號', '未去除空白');
    expect(!cleanName('   ', 20).ok, '接受空白名稱');
    expect(!cleanName('一二三四五六七八九十一二三四五六七八九十一', 20).ok, '接受 21 字');
    expect(cleanName('一二三四五六七八九十一二三四五六七八九十', 20).ok, '拒絕 20 字');
    expect(!cleanName('a\u0007b', 20).ok, '接受控制字元');
  });

  const bad = (mut) => { const s = createNewSave('測試'); mut(s); return validateSave(s); };
  await t('驗證拒絕：兩隻蟻后', () => expect(!bad((s) => { s.colony.ants[1].caste = 'queen'; }).ok, '未拒絕'));
  await t('驗證拒絕：沒有蟻后', () => expect(!bad((s) => { s.colony.ants[0].caste = 'worker'; }).ok, '未拒絕'));
  await t('驗證拒絕：個體編號重複', () => expect(!bad((s) => { s.colony.ants[2].id = s.colony.ants[1].id; }).ok, '未拒絕'));
  await t('驗證拒絕：發育時間為負數的卵', () => expect(!bad((s) => { s.colony.brood.push({ id: 'b9', stage: 'egg', age: -1, dur: 100, hungry: 0 }); }).ok, '未拒絕'));
  await t('驗證拒絕：負數的存糧', () => expect(!bad((s) => { s.colony.store.sugar = -0.5; }).ok, '未拒絕'));
  await t('驗證拒絕：食物盤放在覓食區外', () => expect(!bad((s) => { s.feeders.sugar.x = 250; }).ok, '未拒絕'));
  await t('驗證拒絕：個體位置超出桌面', () => expect(!bad((s) => { s.colony.ants[3].x = 99999; }).ok, '未拒絕'));
  await t('驗證拒絕：較新的存檔格式', () => {
    const v = bad((s) => { s.formatVersion = FORMAT_VERSION + 1; });
    expect(!v.ok && v.status === 'newer', '狀態應為 newer');
  });
  await t('驗證拒絕：不是蟻境存檔', () => expect(!validateSave({ kind: 'x' }).ok, '未拒絕'));

  await t('格式轉換在副本上進行，原檔不變；缺轉換程式時失敗', () => {
    const s = createNewSave('轉換');
    const before = JSON.stringify(s);
    const reg = { [FORMAT_VERSION]: (x) => ({ ...x, formatVersion: FORMAT_VERSION + 1, extra: 1 }) };
    const out = migrateSave(s, reg, FORMAT_VERSION + 1);
    expect(out.formatVersion === FORMAT_VERSION + 1 && out.extra === 1, '轉換結果錯誤');
    expect(JSON.stringify(s) === before, '原檔被修改');
    let threw = false;
    try { migrateSave(s, {}, FORMAT_VERSION + 1); } catch (e) { threw = true; }
    expect(threw, '缺少轉換程式卻沒有失敗');
  });

  await t('匯出後匯入：名稱、族群編號、個體完全相同', () => {
    const s = createNewSave('試管一號');
    const { text, filename } = buildExport(s);
    expect(/\.json$/.test(filename), '檔名不是 .json');
    const r = parseImport(text);
    expect(r.ok, r.errors.join('；'));
    expect(r.save.colonyId === s.colonyId && r.save.colony.name === '試管一號', '內容不同');
    expect(JSON.stringify(r.save.colony.ants) === JSON.stringify(s.colony.ants), '個體不同');
  });

  const good = buildExport(createNewSave('樣本')).text;
  await t('匯入拒絕：截斷的檔案', () => expect(!parseImport(good.slice(0, Math.floor(good.length / 2))).ok, '未拒絕'));
  await t('匯入拒絕：空檔案', () => expect(!parseImport('').ok, '未拒絕'));
  await t('匯入拒絕：被修改的內容（校驗碼不符）', () => {
    const env = JSON.parse(good);
    env.save.colony.name = '被改過';
    const r = parseImport(JSON.stringify(env));
    expect(!r.ok && /校驗碼/.test(r.errors.join('')), '未拒絕');
  });
  await t('匯入拒絕：校驗碼正確但有兩隻蟻后', () => {
    const env = JSON.parse(good);
    env.save.colony.ants[1].caste = 'queen';
    env.checksum = checksumOf(env.save);
    expect(!parseImport(JSON.stringify(env)).ok, '未拒絕');
  });
  await t('匯入拒絕：其他 JSON 檔', () => expect(!parseImport('{"hello":"world"}').ok, '未拒絕'));
  await t('匯入拒絕：來自較新版本', () => {
    const env = JSON.parse(good);
    env.save.formatVersion = FORMAT_VERSION + 5;
    env.checksum = checksumOf(env.save);
    const r = parseImport(JSON.stringify(env));
    expect(!r.ok && r.status === 'newer', '狀態應為 newer');
  });

  // ---- 第 2 天：幾何、尋路、移動 ----
  const tube = tubeGeometry();
  const maze = testMazeGeometry();
  const tubeField = new NavField(tube);
  const mazeField = new NavField(maze);
  const T = WORLD.tube;
  const yieldUI = () => new Promise((r) => setTimeout(r, 0));

  await t('可走區域與試管繪圖用同一份尺寸（濕棉、棉塞、管壁）', () => {
    const [[x0, y0], , [x1, y1]] = tube.regions[0].poly;
    expect(x0 === T.wetCottonEnd && x1 === T.plugStart && y0 === T.cy - T.r && y1 === T.cy + T.r, '尺寸不一致');
    expect(!inWalkable(tube, T.wetCottonEnd - 0.5, T.cy) && !inWalkable(tube, T.plugStart + 0.5, T.cy), '濕棉或棉塞可走');
    expect(!inWalkable(tube, 250, T.cy - T.r - 0.5) && !inWalkable(tube, 250, T.cy + T.r + 0.5), '管壁外可走');
  });

  await t('淨空場是下限：隨機 600 點，淨空半徑內全部在可走區域', () => {
    let bad = 0;
    for (const [g, f] of [[tube, tubeField], [maze, mazeField]]) {
      for (let n = 0; n < 300; n++) {
        const x = f.x0 + Math.random() * f.w * f.cell; const y = f.y0 + Math.random() * f.h * f.cell;
        const c = f.clearance(x, y);
        if (c <= 0) continue;
        for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; if (!inWalkable(g, x + Math.cos(a) * c, y + Math.sin(a) * c)) { bad++; break; } }
      }
    }
    expect(bad === 0, `${bad} 點超出`);
  });

  await t('窄道：工蟻規劃得到路線，蟻后身體太寬規劃不到', () => {
    const w = bodyPlan({ size: 6.6, caste: 'worker' }); const q = bodyPlan({ size: 11, caste: 'queen' });
    const pw = mazeField.findPath(120, 120, 188, 150, w.pathRadius + 0.15);
    const pq = mazeField.findPath(120, 120, 188, 150, q.pathRadius + 0.15);
    expect(pw && pw.length, '工蟻沒有路線');
    expect(!pq || pq.every(([x, y]) => !maze.narrowIds.includes(regionAt(maze, x, y))), '蟻后的路線進入窄道');
  });

  const runSim = async (geom, field, ants, secs, seed, setup) => {
    const sim = new AntSim(geom, ants, { seed, field });
    if (setup) setup(sim);
    let pen = 0; let maxStep = 0; let queenNarrow = 0;
    const prev = new Map(ants.map((a) => [a.id, [a.x, a.y]]));
    const h = 1 / 30;
    for (let i = 0; i * h < secs; i++) {
      sim.step(h);
      if (i % 3 === 0) for (const a of ants) if (sim.outsideParts(a.id).length) pen++;
      for (const a of ants) {
        const [px, py] = prev.get(a.id);
        maxStep = Math.max(maxStep, Math.hypot(a.x - px, a.y - py));
        prev.set(a.id, [a.x, a.y]);
        if (a.caste === 'queen' && geom.narrowIds && geom.narrowIds.includes(regionAt(geom, a.x, a.y))) queenNarrow++;
      }
      if (i % 900 === 0) await yieldUI();
    }
    return { sim, pen, maxStep, queenNarrow };
  };
  const colony = (geom, n) => {
    const [sx, sy] = geom.id === 'test-maze' ? [118, 118] : [226, 53];
    const out = [{ id: 'ant-queen0', caste: 'queen', size: 11, x: sx, y: sy, a: 0 }];
    for (let i = 0; i < n; i++) out.push({ id: 'ant-w' + i, caste: 'worker', size: +(6.4 + (i % 5) * 0.2).toFixed(1), x: sx + 6 + (i % 4) * 4, y: sy + (i % 2 ? 4 : -4), a: i * 0.7 });
    return out;
  };

  await t('試管：一后五工隨機走動 3 分鐘，穿牆 0、瞬移 0、沒有卡住', async () => {
    const r = await runSim(tube, tubeField, colony(tube, 5), 180, 'st-tube');
    expect(r.pen === 0, `穿牆 ${r.pen}`);
    expect(r.sim.stats.teleports === 0 && r.maxStep <= 9 / 30 + 1e-6, `單步最大位移 ${r.maxStep.toFixed(3)} mm`);
    expect(r.sim.stats.maxStuck < 10, `最長卡住 ${r.sim.stats.maxStuck} 秒`);
  });

  await t('迷宮：一后八工走 2 分鐘（窄道、轉角），穿牆 0、蟻后不進窄道', async () => {
    const r = await runSim(maze, mazeField, colony(maze, 8), 120, 'st-maze');
    expect(r.pen === 0, `穿牆 ${r.pen}`);
    expect(r.queenNarrow === 0, '蟻后進入窄道');
    expect(r.sim.stats.teleports === 0, '瞬移');
    expect(r.sim.stats.maxStuck < 15, `最長卡住 ${r.sim.stats.maxStuck} 秒`);
  });

  await t('工蟻實際走過窄道與轉角到達目的地，全程不穿牆', async () => {
    const ants = [{ id: 'ant-w', caste: 'worker', size: 6.6, x: 120, y: 120, a: 0 }];
    const sim = new AntSim(maze, ants, { seed: 'st-narrow', field: mazeField });
    expect(sim.goTo('ant-w', 188, 150), '找不到路線');
    let arrivedAt = null; let pen = 0; const seen = new Set();
    for (let i = 0; i < 30 * 40 && arrivedAt === null; i++) {
      sim.step(1 / 30);
      if (sim.outsideParts('ant-w').length) pen++;
      seen.add(regionAt(maze, ants[0].x, ants[0].y));
      if (Math.hypot(ants[0].x - 188, ants[0].y - 150) < 3) arrivedAt = i / 30;
    }
    expect(pen === 0, `穿牆 ${pen}`);
    expect(arrivedAt !== null, `40 秒內沒有到達，停在 (${ants[0].x.toFixed(1)}, ${ants[0].y.toFixed(1)})`);
    expect(seen.has('narrow-h') && seen.has('narrow-v'), '沒有經過窄道');
  });

  await t('給穿牆的錯誤路線：不會穿過去，卡住後重新尋路', async () => {
    const ants = [{ id: 'ant-w', caste: 'worker', size: 7, x: 120, y: 120, a: 0 }];
    const r = await runSim(maze, mazeField, ants, 40, 'st-bad', (sim) => sim.forcePath('ant-w', [[200, 190]], [200, 190]));
    expect(r.pen === 0, `穿牆 ${r.pen}`);
    expect(r.sim.stats.replans >= 1, '沒有重新尋路');
    expect(r.maxStep <= 9 / 30 + 1e-6, '瞬移');
  });

  await t('移動只依時間：同一種子兩次結果完全相同；一次給 5 秒也只走 0.25 秒', () => {
    const run = () => { const a = colony(tube, 5); const sim = new AntSim(tube, a, { seed: 'det', field: tubeField }); for (let i = 0; i < 300; i++) sim.step(1 / 30); return JSON.stringify(a); };
    expect(run() === run(), '結果不同');
    const a = colony(tube, 5); const sim = new AntSim(tube, a, { seed: 'cap', field: tubeField });
    for (let i = 0; i < 60; i++) sim.step(1 / 30);
    const before = a.map((x) => [x.x, x.y]);
    sim.step(5);
    const maxMove = Math.max(...a.map((x, i) => Math.hypot(x.x - before[i][0], x.y - before[i][1])));
    expect(maxMove <= 9 * 0.25 + 0.01, `移動 ${maxMove.toFixed(2)} mm`);
  });

  await t('第 1 天的存檔位置在新身體模型下不需修正（100 窩）', () => {
    let repairs = 0;
    for (let k = 0; k < 100; k++) repairs += new AntSim(tube, createNewSave('t').colony.ants, { field: tubeField }).stats.repairs;
    expect(repairs === 0, `需要修正 ${repairs} 隻`);
  });

  await t('位置不合法的舊資料：載入時移回可走範圍（不是走路時瞬移）', () => {
    const s = createNewSave('修正');
    s.colony.ants[1].x = T.plugStart + 5;   // 放進棉塞裡
    const sim = new AntSim(tube, s.colony.ants, { field: tubeField });
    expect(sim.stats.repairs === 1, `修正 ${sim.stats.repairs} 隻`);
    expect(sim.outsideParts(s.colony.ants[1].id).length === 0, '修正後仍在範圍外');
    expect(validateSave(s).ok, '修正後存檔不合法');
  });

  // ---- 0.3.1：腰的彎曲、食物盤、卵堆 ----
  await t('腰的彎曲不超過 35 度：蟻后與工蟻走動 3 分鐘（含原地轉身）', async () => {
    const ants = colony(tube, 5);
    const sim = new AntSim(tube, ants, { seed: 'st-bend', field: tubeField });
    let mx = 0;
    for (let i = 0; i < 30 * 180; i++) {
      sim.step(1 / 30);
      for (const a of ants) mx = Math.max(mx, sim.pose(a.id).bend);
      if (i % 900 === 0) await yieldUI();
    }
    expect(mx <= ANT_MOTION.maxBend + 1e-6, `最大 ${(mx * 180 / Math.PI).toFixed(1)} 度`);
    expect(sim.stats.maxStuck < 10, `最長卡住 ${sim.stats.maxStuck} 秒`);
  });

  await t('工蟻停在盤緣取食：只有頭伸過盤緣，身體不進液體，之後能回巢', async () => {
    const field = new NavField(tube);
    for (const [x, y] of [[392, 42], [420, 84], [352, 30]]) {
      field.setObstacles(dishObstacles({ sugar: { x, y } }));
      const ants = [6.2, 7.4].map((size, i) => ({ id: 'ant-d' + i, caste: 'worker', size, x: 240 + i * 12, y: 53, a: 0 }));
      const sim = new AntSim(tube, ants, { seed: 'st-dish' + x, field });
      ants.forEach((a) => sim.setDishTask(a.id, { x, y }, 'out', tube.approach));
      let minBody = Infinity; let pen = 0;
      const run = (secs) => { for (let i = 0; i < 30 * secs; i++) {
        sim.step(1 / 30);
        for (const a of ants) {
          if (sim.outsideParts(a.id).length) pen++;
          for (const c of bodyCircles(a, a.a, sim.backFn(sim.agents.get(a.id)))) if (!isHeadPart(c.id)) minBody = Math.min(minBody, Math.hypot(c.x - x, c.y - y) - c.r);
        }
      } };
      run(40);
      for (const a of ants) {
        const m = bodyPlan(a).shape.mandible * a.size;
        const d = Math.hypot(a.x + Math.cos(a.a) * m - x, a.y + Math.sin(a.a) * m - y);
        expect(sim.taskOf(a.id).docked && d < DISH.liquid, `盤子 (${x}, ${y})：體長 ${a.size} 的工蟻沒有喝到，大顎離盤心 ${d.toFixed(1)}`);
      }
      ants.forEach((a) => sim.setTask(a.id, ...tube.home, 'back'));
      run(40);
      expect(minBody >= DISH.liquid, `身體離盤心最近 ${minBody.toFixed(2)}，進到液體裡`);
      expect(pen === 0, `穿牆或踩進盤子 ${pen} 次`);
      for (const a of ants) expect(regionAt(tube, a.x, a.y) === 'tube-dry', `體長 ${a.size} 的工蟻沒有回到試管`);
      await yieldUI();
    }
  });

  await t('盤子不能擋住棉塞縫隙的出口', () => {
    expect(blocksGate(352, 60) && blocksGate(355, 55), '出口前方可以放');
    expect(!blocksGate(392, 42) && !blocksGate(402, 76), '預設位置被判定為擋住');
  });

  await t('卵、幼蟲、蛹各自成堆，數量越多堆越大，不會跑出範圍', () => {
    const P = tube.broodPile; const c = {};
    for (const st of ['egg', 'larva', 'pupa']) {
      c[st] = pilePoint(P, st, 0);
      const r = (n) => { const p = pilePoint(P, st, n); return Math.hypot(p.x - c[st].x, p.y - c[st].y); };
      expect(r(1) < r(6), `${st} 沒有由中心往外排`);
      for (let i = 0; i < 40; i++) { const p = pilePoint(P, st, i); expect(p.x >= P.x0 && p.x <= P.x1 && p.y >= P.y0 && p.y <= P.y1, `${st} 第 ${i} 個超出範圍`); }
    }
    expect(c.egg.x + 4 < c.larva.x && c.larva.x + 4 < c.pupa.x, '三堆沒有分開');
  });

  // ---- 第 3、4 天：覓食、生命週期與離線結算（測試時鐘，不改手機時間） ----
  const H = 3600e3;
  const T0 = Date.UTC(2026, 11, 22, 10, 0, 0);
  const wNeed = bodyPlan({ size: 6.8, caste: 'worker' }).pathRadius + 0.15;
  const base = createNewSave('時鐘測試', T0);
  for (const k of ['sugar', 'water']) base.feeders[k].dist = routeLength(tubeField, ...tube.home, base.feeders[k].x, base.feeders[k].y, wNeed);
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const growth = []; const moves = [];

  await t('工蟻擠得過棉塞縫隙，蟻后過不去', () => {
    const qNeed = bodyPlan({ size: 11, caste: 'queen' }).pathRadius + 0.15;
    const bigW = bodyPlan({ size: 7.4, caste: 'worker' }).pathRadius + 0.15;
    expect(routeLength(tubeField, ...tube.home, 392, 42, bigW) > 0, '最大的工蟻出不去');
    expect(routeLength(tubeField, ...tube.home, 392, 42, qNeed) === null, '蟻后出得去');
  });

  await t('移動食物盤後路線跟著改變', () => {
    const a = tubeField.findPath(...tube.home, 392, 42, wNeed);
    const b = tubeField.findPath(...tube.home, 420, 84, wNeed);
    const la = routeLength(tubeField, ...tube.home, 392, 42, wNeed); const lb = routeLength(tubeField, ...tube.home, 420, 84, wNeed);
    expect(JSON.stringify(a[a.length - 1]) !== JSON.stringify(b[b.length - 1]) && Math.abs(la - lb) > 5, `路線長度 ${la.toFixed(0)} → ${lb.toFixed(0)}`);
    const s = clone(base); Life.moveFeeder(s, 'sugar', 420, 84, lb);
    expect(validateSave(s).ok && s.feeders.sugar.dist === Math.round(lb * 10) / 10, '移動後存檔不正確');
  });

  // 正常照顧：每小時打開一次並加滿
  const careRun = (hours) => {
    const s = clone(base);
    for (let m = 1; m <= hours * 60; m++) {
      const now = T0 + m * 60e3;
      Life.settle(s, now);
      if (m % 60 === 0) { Life.fillDish(s, 'sugar'); Life.fillDish(s, 'water'); }
      Life.markActive(s, now);
    }
    return s;
  };
  const care = careRun(5);
  await yieldUI();
  const M = care.life.milestones; const at = (v) => (v - T0) / 60e3;
  await t('生命週期時程（正常照顧）：3～5 分鐘見卵、15～30 分孵化、45～60 分化蛹、1～2 小時羽化、3～5 小時達 20 工', () => {
    const r = [at(M.firstEgg), at(M.firstLarva), at(M.firstPupa), at(M.firstWorker), at(M.reached20)];
    const ok = r[0] >= 3 && r[0] <= 5 && r[1] >= 15 && r[1] <= 30 && r[2] >= 45 && r[2] <= 60 && r[3] >= 60 && r[3] <= 120 && r[4] >= 180 && r[4] <= 300;
    expect(ok, `實際：卵 ${r[0].toFixed(1)}、孵化 ${r[1].toFixed(1)}、化蛹 ${r[2].toFixed(1)}、羽化 ${r[3].toFixed(1)}、20 工 ${r[4] ? r[4].toFixed(0) : '未達'} 分鐘`);
  });

  for (const hours of [1, 5, 24]) {
    await t(`走過 ${hours} 小時：一次結算、分段結算、每段存檔重開結算，結果完全相同`, async () => {
      const end = T0 + hours * H;
      const a = clone(base); Life.settle(a, end);
      const b = clone(base); let tt = T0; let i = 0;
      while (tt < end) { tt = Math.min(end, tt + 37e3 + (i++ * 7919) % 900e3); Life.settle(b, tt); }
      let c = clone(base); tt = T0; i = 0;
      while (tt < end) { tt = Math.min(end, tt + 600e3 + ((i++ * 104729) % 3) * H / 3); Life.settle(c, tt); c = clone(c); }
      const ja = JSON.stringify(a);
      expect(ja === JSON.stringify(b), '分段結算結果不同');
      expect(ja === JSON.stringify(c), '存檔重開結算結果不同');
      expect(validateSave(a).ok, '結算後存檔不合法');
      const st = a.colony.store; const n = Life.counts(a);
      expect([st.sugar, st.water, a.food.sugarWater, a.food.water].every((v) => v >= 0), '出現負數');
      growth.push({ h: hours, ...n, sugar: st.sugar, water: st.water, dishS: a.food.sugarWater, dishW: a.food.water });
      await yieldUI();
    });
  }

  await t('短時間反覆開啟（每秒結算 1 次，共 30 分鐘）與一次結算相同', () => {
    const a = clone(base); Life.settle(a, T0 + 1800e3);
    const b = clone(base); for (let k = 1; k <= 1800; k++) Life.settle(b, T0 + k * 1000);
    expect(JSON.stringify(a) === JSON.stringify(b), '結果不同');
  });

  await t('時間倒退：不回撥、不重複發放；時鐘追上後照常', () => {
    const a = clone(base); Life.settle(a, T0 + 2 * H);
    const snap = JSON.stringify(a.colony) + JSON.stringify(a.food) + a.life.tick;
    const r = Life.settle(a, T0 + 0.5 * H);
    expect(r.clockBack && r.ticks === 0, '倒退時有結算');
    expect(snap === JSON.stringify(a.colony) + JSON.stringify(a.food) + a.life.tick, '倒退時資料改變');
    Life.settle(a, T0 + 2 * H);
    expect(snap === JSON.stringify(a.colony) + JSON.stringify(a.food) + a.life.tick, '回到原時間時重複發放');
    const b = clone(base); Life.settle(b, T0 + 3 * H); Life.settle(a, T0 + 3 * H);
    expect(JSON.stringify(a.colony) === JSON.stringify(b.colony), '追上後結果不同');
  });

  await t('休假 10 小時：期間不成長、不消耗、沒有事件；結束後不補算', () => {
    const a = clone(base); Life.settle(a, T0 + 1 * H);
    Life.startVacation(a, T0 + 1 * H);
    const snap = JSON.stringify(a.colony) + JSON.stringify(a.food); const ev = a.events.length;
    for (let k = 1; k <= 10; k++) Life.settle(a, T0 + (1 + k) * H);
    expect(snap === JSON.stringify(a.colony) + JSON.stringify(a.food) && a.events.length === ev, '休假期間有變化');
    Life.endVacation(a, T0 + 11 * H);
    Life.settle(a, T0 + 12 * H);
    const b = clone(base); Life.settle(b, T0 + 1 * H); Life.settle(b, T0 + 2 * H);
    // 羽化時間（born）是實際時間，會晚 10 小時；比較時只看成長本身
    const norm = (s) => JSON.stringify({ ...s.colony, ants: s.colony.ants.map(({ born, ...r }) => r) });
    expect(norm(a) === norm(b), '休假後的進度不等於「少 10 小時」');
    expect(a.colony.ants.filter((x) => x.born).every((x, i) => x.born - b.colony.ants.filter((y) => y.born)[i].born === 10 * H), '羽化時間沒有順延 10 小時');
  });

  await t('三天沒有食物也沒有開啟：保住蟻后與 5 隻工蟻，沒有負數', () => {
    const a = clone(base); a.food.sugarWater = 0; a.food.water = 0; a.colony.store = { sugar: 0, water: 0, protein: 0 };
    Life.settle(a, T0 + 72 * H);
    const n = Life.counts(a);
    expect(n.queens === 1 && n.workers >= LIFE.coreWorkers, `蟻后 ${n.queens}、工蟻 ${n.workers}`);
    expect([a.colony.store.sugar, a.colony.store.water, a.food.sugarWater, a.food.water].every((v) => v >= 0), '出現負數');
  });

  await t('食物只扣一次：盤子、搬運中、存糧、消耗的數量完全對得上', () => {
    const a = careRun(8); const S = a.life.stats;
    for (const k of ['sugar', 'water']) {
      const dish = k === 'sugar' ? a.food.sugarWater : a.food.water;
      const transit = a.life.trips.filter((tr) => tr.kind === k && tr.taken).reduce((x, tr) => x + tr.taken, 0);
      expect(Math.abs(LIFE.dishCapacity + S.filled[k] - dish - S.taken[k]) < 1e-6, `${k} 盤子數量不符`);
      expect(Math.abs(S.taken[k] - S.delivered[k] - transit - S.lost[k]) < 1e-6, `${k} 搬運數量不符`);
      expect(Math.abs(10 + S.delivered[k] - S.eaten[k] - a.colony.store[k]) < 1e-6, `${k} 存糧數量不符`);
    }
  });

  await t('搬運途中存檔重開：不複製食物、不遺失工蟻', () => {
    const a = clone(base); let tt = T0; let found = null;
    while (!found && tt < T0 + H) { tt += 10e3; Life.settle(a, tt); found = a.life.trips.find((tr) => tr.taken > 0 && a.life.tick < tr.endTick); }
    expect(found, '找不到搬運中的時刻');
    const reopened = clone(a);
    const ants = reopened.colony.ants.length;
    const c = clone(a); Life.settle(c, tt + 120e3); Life.settle(reopened, tt + 120e3);
    expect(JSON.stringify(c) === JSON.stringify(reopened), '重開後結果不同');
    expect(reopened.colony.ants.length === ants && reopened.life.stats.delivered[found.kind] >= found.taken, '工蟻或食物對不上');
  });

  await t('加滿重複按：只補到滿，不會疊加', () => {
    const a = clone(base); a.food.sugarWater = 12; a.economy = Life.newEconomy(500);
    const x1 = Life.fillDish(a, 'sugar'); const x2 = Life.fillDish(a, 'sugar'); const x3 = Life.fillDish(a, 'sugar');
    expect(x1.add === LIFE.dishCapacity - 12 && x2.add === 0 && x3.add === 0 && a.food.sugarWater === LIFE.dishCapacity, `${x1.add}/${x2.add}/${x3.add}`);
  });

  await t('舊存檔（格式 v1）升級到最新格式：名稱、編號、個體不變，生命週期從開啟時開始', () => {
    const v1 = clone(base); v1.formatVersion = 1;
    delete v1.move; delete v1.colony.equipment; v1.economy = { coins: 0 }; delete v1.feeders; delete v1.life; delete v1.colony.store; v1.colony.brood = { eggs: 0, larvae: 0, pupae: 0 };
    const before = JSON.stringify({ n: v1.colony.name, id: v1.colonyId, ants: v1.colony.ants });
    const p = prepareSave(v1);
    expect(p.ok && p.migrated && p.save.formatVersion === FORMAT_VERSION, p.errors.join('；'));
    expect(before === JSON.stringify({ n: p.save.colony.name, id: p.save.colonyId, ants: p.save.colony.ants }), '內容改變');
    expect(p.save.life.origin === null && v1.formatVersion === 1, '起點或原檔不正確');
  });

  // ---- 第 5 天：金幣、補購、壓克力巢與搬家 ----
  const balanced = (s) => { const E = s.economy; const sum = (o) => Object.values(o).reduce((p, q) => p + q, 0); return E.coins === sum(E.earned) - sum(E.spent) && E.coins >= 0; };
  const rich = (n, coins = 400) => { const s = makeSandboxSave('w20', T0); s.colony.ants = s.colony.ants.slice(0, n + 1); s.economy = Life.newEconomy(coins); return s; };

  await t('舊存檔（格式 v2）升級到 v3：個體與成長不變，依過去紀錄補發一次金幣，工蟻都算已適應', () => {
    const v2 = clone(care); v2.formatVersion = 2; v2.economy = { coins: 0 }; delete v2.move; delete v2.hunt; delete v2.colony.equipment;
    const keep = JSON.stringify({ id: v2.colonyId, c: v2.colony.ants, b: v2.colony.brood, l: v2.life });
    delete v2.life.stats.hunts; delete v2.colony.store.protein;
    const p = prepareSave(v2);
    expect(p.ok && p.migrated && p.save.formatVersion === FORMAT_VERSION, p.errors.join('；'));
    expect(keep === JSON.stringify({ id: p.save.colonyId, c: p.save.colony.ants, b: p.save.colony.brood, l: p.save.life }), '個體或成長資料改變');
    const st = v2.life.stats; const pay = st.laid * ECON.income.egg + Math.floor(st.delivered.sugar + st.delivered.water) * ECON.income.delivery;
    expect(p.save.economy.coins === pay && pay > 0 && balanced(p.save), `補發 ${p.save.economy.coins}，應為 ${pay}`);
    expect(Life.workforce(p.save).adapting === 0, '有工蟻變成適應中');
    expect(prepareSave(p.save).save.economy.coins === pay, '再次載入又補發');
  });

  await t('收支帳永遠對得上：金幣 = 收入合計 − 支出合計', () => {
    expect(balanced(care), `照顧 5 小時後 ${JSON.stringify(care.economy)}`);
    expect(care.economy.earned.egg === care.life.stats.laid * ECON.income.egg, '產卵收入不符');
    expect(care.economy.earned.delivery > 0 && care.economy.spent.sugar > 0, '沒有工作收入或補給支出');
  });

  await t('正常照護、不補購：到 20 隻已適應工蟻時買得起壓克力巢（6 窩）', () => {
    const got = [];
    for (let i = 0; i < 6; i++) {
      const s = createNewSave('平衡' + i, T0); s.feeders = clone(base.feeders);
      let m = 0;
      while (Life.workforce(s).adapted < 20 && m < 400) { m++; const now = T0 + m * 60e3; Life.settle(s, now); if (m % 60 === 0) { Life.fillDish(s, 'sugar'); Life.fillDish(s, 'water'); } Life.markActive(s, now); }
      expect(Life.moveBlocks(s).length === 0, `第 ${i + 1} 窩：${Life.moveBlocks(s).join('；')}`);
      got.push(s.economy.coins);
    }
    expect(Math.min(...got) >= NESTS.acrylic.price, `金幣 ${got.join('、')}`);
  });

  await t('搬家門檻：19 隻不能、20 隻可以；金幣差 1 也不能', () => {
    const p = NESTS.acrylic.price;
    expect(Life.moveBlocks(rich(19)).length === 1 && !Life.startMove(rich(19), T0), '19 隻可以搬');
    expect(Life.moveBlocks(rich(20)).length === 0, '20 隻不能搬');
    expect(Life.moveBlocks(rich(20, p - 1)).length === 1 && !Life.startMove(rich(20, p - 1), T0), '金幣不足仍可以搬');
    expect(Life.startMove(rich(20, p), T0), '金幣剛好卻不能搬');
  });

  await t('補足差額只算還缺的；適應中的不重複購買；滿 30 分鐘才算已適應', () => {
    const s = rich(17); Life.settle(s, T0 + 60e3);
    let w = Life.workforce(s);
    expect(w.lack === 3 && w.missing === 3, `差額 ${w.lack}`);
    expect(Life.buyWorkers(s, w.lack, T0 + 60e3, [[420, 60], [420, 70], [420, 80]]), '不能購買');
    w = Life.workforce(s);
    expect(w.adapted === 17 && w.adapting === 3 && w.lack === 0 && w.missing === 3 && s.economy.coins === 340, JSON.stringify(w));
    expect(Life.moveBlocks(s).length === 1, '適應中就能搬');
    const v = validateSave(s); expect(v.ok, v.errors.join('；'));
    const at = s.life.tick * LIFE.tick * 1000 + ECON.adaptSeconds * 1000;
    Life.settle(s, T0 + at - 10e3); expect(Life.workforce(s).adapting === 3, '提早適應完成');
    Life.settle(s, T0 + at); expect(Life.workforce(s).adapted === 20 && Life.moveBlocks(s).length === 0, '時間到了仍不能搬');
    expect(balanced(s), '收支不符');
  });

  await t('適應中的工蟻不外出、休假時適應暫停；金幣或空間不足時不能買', () => {
    const s = rich(10); Life.buyWorkers(s, 5, T0, [[420, 60]]);
    const fresh = new Set(s.colony.ants.filter((a) => a.adaptTick).map((a) => a.id));
    for (let k = 1; k <= 25; k++) { Life.settle(s, T0 + k * 60e3); expect(!s.life.trips.some((tr) => fresh.has(tr.antId)), '適應中就外出覓食'); }
    Life.startVacation(s, T0 + 25 * 60e3); Life.settle(s, T0 + 10 * H); expect(Life.workforce(s).adapting === 5, '休假中仍在適應');
    expect(Life.buyBlock(s, 1), '休假中可以買');
    expect(Life.buyBlock(rich(10, 19), 1) && !Life.buyWorkers(rich(10, 19), 1, T0, [[420, 60]]), '金幣不足可以買');
    expect(Life.buyBlock(rich(20, 9999), 21) && !Life.buyBlock(rich(20, 9999), 20), '超過試管容量仍可以買');
  });

  await t('補給扣款：連按只扣一次；買不起時補到買得起的量；急難補給每小時一次', () => {
    const s = rich(10, 100); s.food.sugarWater = 30;
    const a = Life.fillDish(s, 'sugar'); const b = Life.fillDish(s, 'sugar');
    expect(a.cost === 60 && b.add === 0 && s.economy.coins === 40, `扣了 ${100 - s.economy.coins}`);
    s.food.sugarWater = 0; const c = Life.fillDish(s, 'sugar');
    expect(c.add === 20 && c.cost === 40 && s.economy.coins === 0 && !c.aid, JSON.stringify(c));
    s.food.sugarWater = 0; const d = Life.fillDish(s, 'sugar'); s.food.sugarWater = 0; const e = Life.fillDish(s, 'sugar');
    expect(d.aid && d.add === ECON.aid.drops && d.cost === 0 && e.add === 0, '急難補給次數不對');
    expect(balanced(s), '收支不符');
  });

  const nestG = acrylicGeometry(); const nestF = new NavField(nestG);          // 搬家中：試管還在
  const bareG = acrylicGeometry(false); const bareF = new NavField(bareG);     // 搬完：試管已收走，左牆封住
  bareF.setObstacles(dishObstacles(base.feeders));
  nestF.setObstacles(dishObstacles(base.feeders));
  const center = (q) => [(q.r[0] + q.r[2]) / 2, (q.r[1] + q.r[3]) / 2];
  await t('壓克力巢：至少 5 間分隔的房間、走道比房間窄；蟻后與工蟻都到得了每一間', () => {
    const A = WORLD.acrylic; const side = (q) => Math.min(q.r[2] - q.r[0], q.r[3] - q.r[1]);
    expect(A.rooms.length >= 5, `只有 ${A.rooms.length} 間`);
    const minRoom = Math.min(...A.rooms.map(side)); const wide = A.corridors.map(side);
    expect(Math.min(...wide) >= 9 && Math.max(...wide) < minRoom * 0.6, `走道 ${Math.min(...wide)}～${Math.max(...wide)}、最小房間 ${minRoom}`);
    for (let i = 0; i < A.rooms.length; i++) for (let j = i + 1; j < A.rooms.length; j++) {
      const [p, q] = [A.rooms[i].r, A.rooms[j].r];
      expect(Math.max(q[0] - p[2], p[0] - q[2], q[1] - p[3], p[1] - q[3]) >= 5, `${A.rooms[i].name}與${A.rooms[j].name}之間的牆太薄`);
    }
    for (const need of [bodyPlan({ size: 11, caste: 'queen' }).pathRadius + 0.15, bodyPlan({ size: 7.4, caste: 'worker' }).pathRadius + 0.15]) {
      for (const q of A.rooms) expect(routeLength(nestF, 240, 53, ...center(q), need) > 0, `到不了${q.name}`);
    }
  });

  await t('壓克力巢：蟻后實際走遍每一間房，不穿牆、不瞬移、不卡住', async () => {
    const ants = [{ id: 'ant-q', caste: 'queen', size: 11, x: 531, y: 50, a: 0 }, ...[0, 1, 2, 3, 4, 5].map((i) => ({ id: 'ant-w' + i, caste: 'worker', size: 6.2 + i * 0.2, x: 475 + (i % 3) * 3, y: 52 + i * 2, a: i }))];
    const sim = new AntSim(nestG, ants, { seed: 'tour', field: nestF });
    let pen = 0; const rooms = WORLD.acrylic.rooms; let sec = 0;
    for (const q of rooms) {
      const p = center(q); let ok = false;
      sim.setTask('ant-q', ...p, q.id);
      for (let k = 0; k < 30 * 120 && !ok; k++) { sim.step(1 / 30); sec += 1 / 30; if (k % 10 === 0) for (const a of ants) if (sim.outsideParts(a.id).length) pen++; ok = Math.hypot(ants[0].x - p[0], ants[0].y - p[1]) < 6; }
      expect(ok, `120 秒內沒有走到${q.name}`);
      await yieldUI();
    }
    expect(pen === 0 && sim.stats.teleports === 0, `穿牆 ${pen}、瞬移 ${sim.stats.teleports}`);
    expect(sim.stats.maxStuck < 10, `卡住 ${sim.stats.maxStuck} 秒`);
  });

  // 完整搬家：每隔一段時間當作關閉再開啟（存檔 → 轉成文字 → 驗證 → 重新載入）
  const runMove = async (s, { reopenEvery = 20, limit = 900, kill = null } = {}) => {
    const out = { pen: 0, reopen: 0, secs: 0, finished: false, repairs: 0, sites: new Set() };
    expect(Life.startMove(s, T0), Life.moveBlocks(s).join('；'));
    expect(!Life.startMove(s, T0), '可以重複付款');
    const mk = () => { const sim = new AntSim(nestG, s.colony.ants, { seed: 'm' + out.reopen, field: nestF }); return { sim, dir: new MoveDirector(s, sim) }; };
    let { sim, dir } = mk();
    for (let k = 1; k <= limit * 30; k++) {
      sim.step(1 / 30);
      const now = T0 + Math.round(k * 1000 / 30);
      if (k % 8 === 0 && dir.tick(now).done) { out.finished = true; out.secs = k / 30; }
      if (k % 30 === 0) {
        Life.settle(s, now); Life.markActive(s, now);
        if (sim.ants !== s.colony.ants || sim.agents.size !== s.colony.ants.length) sim.setAnts(s.colony.ants);
        for (const tr of s.life.trips) { const home = tripHome(s, nestG); if (Life.tripPhase(s, tr, now) === 'back') sim.setTask(tr.antId, ...home, tr.kind + ':back' + home[0]); else sim.setDishTask(tr.antId, s.feeders[tr.kind], tr.kind + ':out', nestG.approach); }
        if (kill && s.move && Object.keys(s.move.carry).length && !out.killed) { out.killed = Object.keys(s.move.carry)[0]; kill(s, out.killed); sim.setAnts(s.colony.ants); }
        const c = Life.moveCensus(s); const n = Life.counts(s); const sum = (q) => c.old[q] + c.between[q] + c.nest[q];
        for (const site of ['old', 'between', 'nest']) if (c[site].workers) out.sites.add(site);
        expect(sum('queens') === 1 && n.queens === 1, `第 ${k / 30} 秒：蟻后 ${sum('queens')}`);
        expect(sum('workers') === n.workers && sum('brood') === n.brood, `第 ${k / 30} 秒：合計不符`);
        for (const a of s.colony.ants) if (sim.outsideParts(a.id).length) out.pen++;
      }
      if (out.finished) break;
      if (k % (reopenEvery * 30) === 0) {
        const p = prepareSave(clone(s)); expect(p.ok, `第 ${k / 30} 秒的存檔無效：${p.errors.join('；')}`);
        s = p.save; out.reopen++; ({ sim, dir } = mk()); out.repairs += sim.stats.repairs;
        await yieldUI();
      }
    }
    out.save = s;
    return out;
  };
  for (const every of [20, 7]) {
    await t(`搬家：每 ${every} 秒關閉再開啟一次，蟻后始終 1 隻、三處合計正確、金幣只扣一次`, async () => {
      const s = makeSandboxSave('w20', T0); s.feeders = clone(base.feeders);
      const id = s.colonyId; const names = s.colony.ants.map((a) => a.id).sort().join(); const brood = s.colony.brood.map((b) => b.id);
      const r = await runMove(s, { reopenEvery: every });
      const e = r.save;
      expect(r.finished, '15 分鐘內沒有搬完');
      expect(e.colony.nest.type === 'acrylic' && e.move === null && validateSave(e).ok, '搬完後存檔不正確');
      expect(e.colonyId === id && names === e.colony.ants.map((a) => a.id).sort().join(), '族群編號或個體改變');
      expect(brood.every((b) => e.colony.brood.some((q) => q.id === b)), '卵、幼蟲或蛹遺失');
      expect(e.economy.spent.nest === NESTS.acrylic.price && balanced(e), `巢扣款 ${e.economy.spent.nest}`);
      expect(r.pen === 0 && r.repairs === 0, `穿牆 ${r.pen}、位置修正 ${r.repairs}`);
      expect(r.sites.size === 3 && r.reopen >= 5, `重開 ${r.reopen} 次，經過 ${[...r.sites].join('/')}`);
      moves.push(`每 ${every} 秒重開：${r.secs.toFixed(0)} 秒搬完，重開 ${r.reopen} 次`);
    });
  }

  await t('探路（D07、D08）：3 隻各看至少 3 間房，都看過育幼室；至少 2 隻回到試管前，沒有任何一顆被搬走', async () => {
    const s = makeSandboxSave('w20', T0); s.feeders = clone(base.feeders); Life.startMove(s, T0);
    const sim = new AntSim(nestG, s.colony.ants, { seed: 'scout', field: nestF }); const dir = new MoveDirector(s, sim);
    const seen = {}; let started = 0; let early = 0; let homeAtStart = 0; let turned = 0; const reached = {};
    for (let k = 1; k <= 30 * 150; k++) {
      sim.step(1 / 30); if (k % 8) continue;
      dir.tick(T0 + Math.round(k * 1000 / 30)); const mv = s.move;
      for (const [id, q] of Object.entries(mv.scouts)) {
        const a = s.colony.ants.find((z) => z.id === id); const room = WORLD.acrylic.rooms.find((z) => a.x > z.r[0] && a.x < z.r[2] && a.y > z.r[1] && a.y < z.r[3]);
        if (q.s === 'go' && room) { (seen[id] = seen[id] || new Set()).add(room.id); reached[id] = true; }
        if (q.s !== 'go' && !reached[id]) turned++;
      }
      if (!mv.started && (Object.keys(mv.carry).length || mv.placed.length)) early++;
      if (mv.started && !started) { started = k / 30; homeAtStart = Object.values(mv.scouts).filter((q) => q.s === 'home').length; }
      if (started && k / 30 > started + 10) break;
    }
    const lists = Object.values(seen).map((x) => [...x]);
    const w = makeSandboxSave('w20', T0); expect(tripHome(w, nestG) === nestG.home, '沒有搬家時的存放位置不對'); Life.startMove(w, T0); expect(tripHome(w, nestG)[0] < 300, '探路時食物被搬進新巢'); w.move.started = T0; expect(tripHome(w, nestG) === nestG.home, '開始搬後仍搬回試管');
    expect(lists.length === 3 && lists.every((x) => x.length >= 3 && x.includes('brood')), `看過：${lists.map((x) => x.join('+')).join('／')}`);
    expect(turned === 0 && early === 0 && homeAtStart >= 2, `半路折返 ${turned}、提早搬 ${early}、開始時回來 ${homeAtStart} 隻`);
    expect(Object.keys(s.move.carry).length + s.move.placed.length > 0, '通知後沒有開始搬');
    moves.push(`探路：${started.toFixed(0)} 秒開始搬，看過 ${lists.map((x) => x.length).join('、')} 間`);
  });

  await t('蟻后搬家時有兩隻工蟻陪著；沒有探路紀錄的 0.4.0 存檔可以接著搬完', async () => {
    const s = makeSandboxSave('w20', T0); s.feeders = clone(base.feeders); Life.startMove(s, T0);
    const run = async (save, watch) => {
      const sim = new AntSim(nestG, save.colony.ants, { seed: 'escort', field: nestF }); const dir = new MoveDirector(save, sim); let near = 0; let all = 0;
      for (let k = 1; k <= 30 * 500; k++) {
        sim.step(1 / 30); if (k % 8) continue;
        const q = save.colony.ants[0]; const mv = save.move;
        if (watch && mv.queenGo && q.x < 455) { all++; if (mv.escort.filter((id) => { const a = save.colony.ants.find((z) => z.id === id); return Math.hypot(a.x - q.x, a.y - q.y) < 22; }).length === 2) near++; }
        if (dir.tick(T0 + Math.round(k * 1000 / 30)).done) return { done: true, near: all ? near / all : 0 };
        if (k % 1800 < 8) await yieldUI();
      }
      return { done: false, near: 0 };
    };
    const r = await run(s, true); expect(r.done && r.near > 0.7, `完成 ${r.done}，兩隻都在身邊的時間 ${(r.near * 100).toFixed(0)}%`);
    const old = makeSandboxSave('w20', T0); old.feeders = clone(base.feeders); Life.startMove(old, T0); old.move.found = T0;
    for (const k of ['scouts', 'told', 'open', 'started', 'escort']) delete old.move[k];
    old.move.placed = ['b1', 'b2']; old.move.carry = { [old.colony.ants[2].id]: 'b3' };
    const p = prepareSave(old); expect(p.ok, p.errors.join('；')); expect((await run(p.save, false)).done, '0.4.0 的存檔搬不完');
    moves.push(`蟻后身邊有兩隻工蟻的時間 ${(r.near * 100).toFixed(0)}%`);
  });

  await t('搬家：沒有卵也能完成；搬運的工蟻死亡時，手上的卵留在路上由別隻接手', async () => {
    const a = makeSandboxSave('w20', T0); a.feeders = clone(base.feeders); a.colony.brood = []; a.life.stats.laid = 0;
    expect((await runMove(a)).finished, '沒有卵時搬不完');
    const b = makeSandboxSave('w20', T0); b.feeders = clone(base.feeders); const ids = b.colony.brood.map((q) => q.id);
    const r = await runMove(b, { kill: (s, id) => Life.removeWorker(s, id, T0, false) });
    expect(r.finished && r.killed && ids.every((q) => r.save.colony.brood.some((x) => x.id === q)), '卵遺失或沒有搬完');
    expect(Life.counts(r.save).workers === 19, '工蟻數不符');
  });

  await t('驗證拒絕：同一顆卵在兩個地方、搬運的工蟻不存在、收支欄位遺失', () => {
    const mk = (f) => { const s = makeSandboxSave('w20', T0); Life.startMove(s, T0); f(s); return validateSave(s).ok; };
    expect(mk(() => {}), '正常的搬家存檔被拒絕');
    expect(!mk((s) => { s.move.placed.push('b1'); s.move.carry[s.colony.ants[3].id] = 'b1'; }), '同一顆卵在兩處沒有被拒絕');
    expect(!mk((s) => { s.move.carry['ant-0000000000'] = 'b1'; }), '不存在的工蟻沒有被拒絕');
    expect(!mk((s) => { s.move.placed.push('b999'); }), '不存在的卵沒有被拒絕');
    expect(!mk((s) => { delete s.economy.spent; }), '收支遺失沒有被拒絕');
  });

  await t('搬完後空間瓶頸改以壓克力巢計算，產卵恢復正常', () => {
    const s = rich(20); for (let i = 0; i < 18; i++) s.colony.ants.push({ ...s.colony.ants[1], id: `ant-more${i}` });
    expect(Life.spaceFactor(Life.counts(s), Life.nestCapacity(s)) < 0.2, '試管沒有空間瓶頸');
    s.colony.nest = { type: 'acrylic', id: 'acrylic-1' };
    expect(Life.spaceFactor(Life.counts(s), Life.nestCapacity(s)) === 1, '搬完後仍然受限');
  });

  await t('測試存檔（19／20 隻）合法，而且使用另一個資料庫', () => {
    for (const k of ['w19', 'w20', 'h5', 'h24']) { const s = makeSandboxSave(k, T0); expect(validateSave(s).ok && Life.workforce(s).adapted === { w19: 19, w20: 20, h5: 5, h24: 24 }[k], validateSave(s).errors.join('；')); }
    expect(DB_NAME.startsWith('antarium::'), '這一頁不應在測試模式');
  });

  // ---- 第 6 天：麵包蟲狩獵（用固定的亂數種子，每次結果相同） ----
  await t('舊存檔（格式 v3，搬家搬到一半）升級到 v4：搬家紀錄、金幣與個體不變', () => {
    const v3 = makeSandboxSave('w20', T0); Life.startMove(v3, T0); v3.move.found = T0; v3.move.placed = ['b1']; v3.move.carry = { [v3.colony.ants[4].id]: 'b2' };
    v3.formatVersion = 3; delete v3.hunt; delete v3.colony.store.protein; delete v3.economy.earned.meat; delete v3.economy.spent.prey; delete v3.life.stats.hunts;
    const keep = JSON.stringify([v3.move, v3.economy.coins, v3.colony.ants, v3.colony.brood]);
    const p = prepareSave(v3);
    expect(p.ok && p.migrated && p.save.formatVersion === FORMAT_VERSION, p.errors.join('；'));
    expect(keep === JSON.stringify([p.save.move, p.save.economy.coins, p.save.colony.ants, p.save.colony.brood]) && balanced(p.save), '內容改變');
  });

  const scenes = { h5: [tube, tubeField], h24: [bareG, bareF] };
  const pieces = (H) => H.meat.reduce((p, q) => p + q, 0) + Object.values(H.roles).filter((q) => q.r === 'carry').length + H.delivered + H.dropped + H.taken;
  const huntSave = (kind) => { const s = makeSandboxSave(kind, T0); s.colonyId = 'col-00000000-0000-4000-8000-000000000001'; s.feeders = clone(base.feeders); s.colony.ants.forEach((a, i) => { a.id = 'ant-hunt' + String(i).padStart(3, '0'); }); return s; };
  const runHunt = async (s, kind, at, { limit = 420, reopen = 0, until = null, rate = 1 } = {}) => {
    const [geom, field] = scenes[kind]; field.setObstacles(dishObstacles(s.feeders));
    const o = { secs: 0, ended: false, found: 0, grip: 0, dead: 0, maxGrip: 0, pen: 0, out: 0, reopened: 0, start: Life.counts(s).workers, texts: [], lost: 0 };
    let sim = new AntSim(geom, s.colony.ants, { seed: 'hunt', field });
    expect(Life.placePrey(s, layPrey(s.feeders, ...at), T0), Life.preyBlock(s) || '放不下');
    let dir = new HuntDirector(s, sim, geom);
    for (let k = 1; k <= limit * 30 && !o.ended; k++) {
      const now = T0 + Math.round(k * 1000 / 30);
      sim.step(rate / 30);
      const H = s.hunt; const r = dir.step(rate / 30, now); o.texts.push(...r.texts);
      if (H.found && !o.found) o.found = k / 30;
      if (H.firstGrip && !o.grip) o.grip = k / 30;
      if (H.state === 'dead' && !o.dead) o.dead = k / 30;
      o.maxGrip = H.maxGrip; o.lost = H.lost; o.delivered = H.delivered; o.hp = H.hp;
      expect(pieces(H) === 12, `第 ${k / 30} 秒份數變成 ${pieces(H)}`);
      if (H.state === 'alive' && !H.seg.every((p) => preyFree(s.feeders, p[0], p[1], 1.5))) o.out++;
      if (r.done) { o.ended = true; o.secs = k / 30; }
      if (k % 30 === 0) {
        Life.settle(s, now); if (sim.ants !== s.colony.ants || sim.agents.size !== s.colony.ants.length) sim.setAnts(s.colony.ants);
        const act = new Set();
        for (const tr of s.life.trips) { act.add(tr.antId); if (Life.tripPhase(s, tr, now) === 'back') sim.setTask(tr.antId, ...geom.home, tr.kind + ':back'); else sim.setDishTask(tr.antId, s.feeders[tr.kind], tr.kind + ':out', geom.approach); }
        for (const a of s.colony.ants) if (!act.has(a.id) && !(s.hunt && s.hunt.roles[a.id]) && sim.taskOf(a.id)) sim.clearTask(a.id);
      }
      if (k % 10 === 0) for (const a of s.colony.ants) if (sim.outsideParts(a.id).length) o.pen++;
      if (until && s.hunt && until(s.hunt, k / 30)) break;
      if (reopen && k % (reopen * 30) === 0 && s.hunt) {
        const p = prepareSave(clone(s)); expect(p.ok, `第 ${k / 30} 秒的存檔無效：${p.errors.join('；')}`);
        s = p.save; o.reopened++; sim = new AntSim(geom, s.colony.ants, { seed: 'hunt' + k, field }); expect(sim.stats.repairs === 0, '重開時位置被修正'); dir = new HuntDirector(s, sim, geom);
      }
      if (k % 1800 === 0) await yieldUI();
    }
    Object.assign(o, { save: s, sim, dir });
    return o;
  };

  const hunts = {};
  await t('狩獵：24 隻工蟻能發現、召集、圍捕並把 12 份全部搬回；不穿牆，獵物不離開覓食區', async () => {
    const r = hunts.big = await runHunt(huntSave('h24'), 'h24', [385, 60]);
    expect(r.ended && r.delivered === 12, `結果：${r.ended ? '結束' : '未結束'}、搬回 ${r.delivered}、體力 ${Math.round(r.hp)}`);
    expect(r.found > 0 && r.grip > r.found && r.dead > r.grip, `順序不對：發現 ${r.found}、咬住 ${r.grip}、制伏 ${r.dead}`);
    expect(r.maxGrip >= 3 && r.pen === 0 && r.out === 0, `同時咬住 ${r.maxGrip}、穿牆 ${r.pen}、獵物出界 ${r.out}`);
    expect(r.save.hunt === null && r.save.colony.store.protein > 11 && r.save.economy.earned.meat === 24 && r.save.economy.spent.prey === HUNT.mealworm.price && balanced(r.save), '收入或存糧不符');
    expect(Life.counts(r.save).workers === r.start - r.lost, `損失 ${r.lost} 隻，工蟻 ${r.start} → ${Life.counts(r.save).workers}`);
  });
  await t('狩獵：只有 5 隻工蟻時圍不住，會退回巢內；沒有死亡、沒有食物', async () => {
    const r = hunts.small = await runHunt(huntSave('h5'), 'h5', [385, 60], { limit: 300 });
    expect(!r.dead && r.delivered === 0, `5 隻也制伏了（${r.dead} 秒）`);
    expect(r.grip > 0 && r.texts.some((x) => /退回/.test(x)), `沒有嘗試或沒有撤退：${r.texts.join('；')}`);
    expect(r.lost === 0 && Life.counts(r.save).workers === 5 && r.pen === 0, '有工蟻死亡或穿牆');
    expect(r.maxGrip < hunts.big.maxGrip, `同時咬住 ${r.maxGrip} 隻，不比 24 隻時少（${hunts.big.maxGrip}）`);
  });
  await t('狩獵：放在牆角時，發現與接觸時間改變；牆擋住的位置不能站，能圍的空位比較少', async () => {
    const r = hunts.corner = await runHunt(huntSave('h24'), 'h24', [427, 87]);
    expect(Math.abs(r.found - hunts.big.found) > 3, `發現時間 ${hunts.big.found.toFixed(0)} → ${r.found.toFixed(0)} 秒`);
    expect(r.pen === 0 && r.out === 0, `穿牆 ${r.pen}、獵物出界 ${r.out}`);
    // 同樣的身體，平放在中央，或貼著右下角的兩面牆
    const free = (x, y) => {
      const s = huntSave('h24'); const sim = new AntSim(bareG, s.colony.ants, { seed: 'x', field: bareF }); Life.placePrey(s, { seg: HUNT.mealworm.meat.map((_, i) => [x - i * HUNT.mealworm.gap, y]), heading: 0 }, T0);
      const ag = sim.agents.get(s.colony.ants[3].id); const L = ag.plan.L; let n = 0;
      for (const p of s.hunt.seg) for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2; const st = HUNT.mealworm.r + ag.plan.shape.mandible * L - 0.35; const x = p[0] + Math.cos(a) * st; const y = p[1] + Math.sin(a) * st; if (s.hunt.seg.every((q) => Math.hypot(q[0] - x, q[1] - y) >= HUNT.mealworm.r + 1) && sim.poseValid(ag, x, y, a + Math.PI, a + Math.PI)) n++; }
      return n;
    };
    const c = free(385, 60); const w = free(432, 90); hunts.spots = [c, w];
    expect(w > 0 && w < c * 0.7, `可站的位置：中央 ${c}、牆角 ${w}`);
  });
  await t('狩獵：每 9 秒關閉再開啟一次，份數、損失與金幣都不會重複計算', async () => {
    const r = await runHunt(huntSave('h24'), 'h24', [385, 60], { reopen: 9, limit: 600 });
    expect(r.ended && r.delivered === 12 && r.reopened >= 6, `搬回 ${r.delivered}、重開 ${r.reopened} 次`);
    expect(r.save.economy.earned.meat === 24 && r.save.economy.spent.prey === HUNT.mealworm.price && balanced(r.save), JSON.stringify(r.save.economy));
    expect(Life.counts(r.save).workers === r.start - r.lost && r.pen === 0, `損失 ${r.lost}，工蟻 ${Life.counts(r.save).workers}`);
    expect(r.save.life.stats.hunts.won === 1 && r.save.life.stats.hunts.meat === 12, '統計重複');
  });
  await t('用鑷子移除：追捕立刻停止、沒有食物；重開後也不會補發或再扣', async () => {
    const r = await runHunt(huntSave('h24'), 'h24', [385, 60], { until: (H) => Object.values(H.roles).filter((q) => q.r === 'grip').length >= 2 });
    const s = r.save; const n = Life.counts(s).workers; expect(s.hunt && s.hunt.state === 'alive', '還沒咬住就結束');
    expect(r.dir.remove(T0 + 200e3) && s.hunt === null, '移除後仍在狩獵');
    expect([...r.sim.agents.values()].every((ag) => !ag.hold && !(ag.task && /^hunt:/.test(ag.task.key))), '還有工蟻在追');
    expect(s.colony.store.protein === 0 && s.economy.earned.meat === 0 && balanced(s), '得到了食物或金幣');
    const p = prepareSave(clone(s)); expect(p.ok && p.save.hunt === null && Life.counts(p.save).workers === n, '重開後不同');
    expect(Life.preyBlock(s) === null, '移除後不能再放');
  });
  await t('搬運到一半移除：已經咬在嘴上的照樣搬回，其餘不算', async () => {
    const r = await runHunt(huntSave('h24'), 'h24', [385, 60], { until: (H) => H.delivered >= 1 && Object.values(H.roles).some((q) => q.r === 'carry') });
    let s = r.save; const H = s.hunt; expect(H && H.state === 'dead', '沒有進入搬運');
    const got = H.delivered + Object.values(H.roles).filter((q) => q.r === 'carry').length;
    r.dir.remove(T0 + 300e3); expect(s.hunt && s.hunt.state === 'removed' && pieces(s.hunt) === 12, '狀態不對');
    s = prepareSave(clone(s)).save; const sim = new AntSim(bareG, s.colony.ants, { seed: 'rm', field: bareF }); const dir = new HuntDirector(s, sim, bareG);
    for (let k = 0; k < 90 * 30 && s.hunt; k++) { sim.step(1 / 30); dir.step(1 / 30, T0 + 301e3); }
    expect(s.hunt === null && s.life.stats.hunts.meat === got && s.economy.earned.meat === got * 2, `應搬回 ${got}，實際 ${s.life.stats.hunts.meat}`);
  });
  await t('暫停與慢速只影響狩獵：暫停時獵物與工蟻不動，日常成長照實際時間', async () => {
    const r = await runHunt(huntSave('h24'), 'h24', [385, 60], { until: (H) => H.t > 5 });
    const s = r.save; const snap = JSON.stringify([s.hunt, s.colony.ants.map((a) => [a.x, a.y])]);
    const tick = s.life.tick; r.sim.step(0); r.dir.step(0, T0 + 60e3); Life.settle(s, T0 + 600e3);
    expect(snap === JSON.stringify([s.hunt, s.colony.ants.map((a) => [a.x, a.y])]), '暫停時有變化');
    expect(s.life.tick > tick + 50, '暫停時成長也停了');
    const t0 = s.hunt.t; for (let k = 0; k < 120; k++) { r.sim.step(0.25 / 30); r.dir.step(0.25 / 30, T0 + 700e3); }
    expect(Math.abs(s.hunt.t - t0 - 1) < 0.05, `四分之一速：4 秒過了 ${(s.hunt.t - t0).toFixed(2)} 秒`);
  });
  await t('放獵物的條件：一次一隻、金幣足夠、不和搬家或休假同時；放在盤子或牆上會被拒絕', () => {
    const s = huntSave('h24'); expect(Life.placePrey(s, layPrey(s.feeders, 385, 60), T0) && !Life.placePrey(s, layPrey(s.feeders, 385, 60), T0), '放了兩隻');
    expect(s.economy.spent.prey === HUNT.mealworm.price && Life.moveBlocks(s).length > 0 && !Life.startVacation(s, T0), '狩獵中可以搬家或休假');
    const m = makeSandboxSave('w20', T0); Life.startMove(m, T0); expect(Life.preyBlock(m), '搬家中可以放');
    const p = huntSave('h24'); p.economy = Life.newEconomy(HUNT.mealworm.price - 1); expect(Life.preyBlock(p), '金幣不足可以放');
    expect(layPrey(s.feeders, s.feeders.sugar.x, s.feeders.sugar.y) === null && layPrey(s.feeders, 345, 25) === null, '可以放在盤子或牆上');
    const v = huntSave('h24'); Life.placePrey(v, layPrey(v.feeders, 385, 60), T0); expect(validateSave(v).ok, validateSave(v).errors.join('；'));
    v.hunt.roles['ant-nobody'] = { r: 'grip', seg: 0, ang: 0, st: 4 }; expect(!validateSave(v).ok, '不存在的工蟻沒有被拒絕');
  });
  await t('蛋白質讓幼蟲長得較快；沒有蛋白質時和以前完全相同', () => {
    const mk = (p) => { const s = clone(care); s.colony.store.protein = p; s.food.sugarWater = 60; Life.settle(s, T0 + 5.5 * H); return s; };
    const a = mk(0); const b = mk(20); const age = (s) => s.colony.brood.filter((x) => x.stage === 'larva').reduce((q, x) => q + x.age, 0) + s.life.stats.pupated * 5000;
    expect(b.colony.store.protein < 20 && age(b) > age(a), `沒有變快（${age(a)}／${age(b)}）`);
  });

  // ---------- 0.6.5：先咬住再呼叫、來的數量、蛋白質提醒、放獵物、收走舊試管 ----------
  // 指定工蟻數的壓克力巢；out 隻先放在覓食區
  const crowd = (n, out = 0) => {
    const s = huntSave('h24'); const R = WORLD.acrylic.rooms.filter((q) => q.id !== 'brood');
    s.colony.ants = [s.colony.ants[0]];
    for (let i = 0; i < n; i++) { const q = R[i % R.length].r; s.colony.ants.push({ id: 'ant-crowd' + String(i).padStart(3, '0'), caste: 'worker', size: 6.2 + (i % 12) / 10, x: i < out ? 352 + i * 9 : (q[0] + q[2]) / 2 + ((i / R.length | 0) % 4 - 1.5) * 5, y: i < out ? 86 : (q[1] + q[3]) / 2 + ((i / R.length / 4 | 0) - 0.5) * 6, a: 0 }); }
    return s;
  };
  await t('狩獵：發現後馬上咬住，並在原地放出費洛蒙；這之前沒有工蟻先跑回巢裡', async () => {
    const s = crowd(24); const [geom, field] = scenes.h24; field.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(geom, s.colony.ants, { seed: 'bite', field });
    Life.placePrey(s, layPrey(s.feeders, 385, 60), T0); const dir = new HuntDirector(s, sim, geom); let found = 0; let early = false; let puff = 0;
    for (let k = 1; k <= 30 * 240 && !s.hunt.firstGrip; k++) { sim.step(1 / 30); dir.step(1 / 30, T0 + k * 33); if (s.hunt.found && !found) found = s.hunt.t; if (Object.values(s.hunt.roles).some((q) => q.r === 'recruit')) early = true; }
    for (let k = 0; k < 6; k++) { dir.step(1 / 30, T0 + 200e3); puff = Math.max(puff, dir.puffs.length); }
    expect(found && s.hunt.firstGrip - found < 5, `發現後 ${(s.hunt.firstGrip - found).toFixed(1)} 秒才咬住`); expect(!early, '還沒咬住就有工蟻回巢叫人'); expect(puff > 0, '沒有放出費洛蒙');
    hunts.bite = s.hunt.firstGrip - found;
  });
  await t('狩獵：覓食區的同伴聞到費洛蒙就直接圍過來，不必有工蟻回巢叫', async () => {
    const s = crowd(24, 6); const [geom, field] = scenes.h24; field.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(geom, s.colony.ants, { seed: 'smell', field });
    Life.placePrey(s, layPrey(s.feeders, 385, 50), T0); const H = s.hunt; const dir = new HuntDirector(s, sim, geom); const near = s.colony.ants.slice(1, 7).map((a) => a.id);
    for (const id of near) { sim.agents.get(id).idleLeft = 60; }                                     // 先停在原地休息，還沒發現獵物
    H.roles[near[2]] = { r: 'inspect' }; const joined = new Set(); let called = 0;
    for (let k = 1; k <= 30 * 60 && joined.size < 6; k++) { sim.step(1 / 30); dir.step(1 / 30, T0 + k * 33); for (const id of near) if (H.roles[id] && H.roles[id].r !== 'patrol') joined.add(id); if (H.tries && !called) called = joined.size; }
    expect(joined.size >= 4 && (!called || called >= 4), `只有 ${joined.size} 隻過來${called ? `，回巢叫人之前 ${called} 隻` : ''}`);
  });
  await t('狩獵：人手依族群大小增加（43 隻時 15～20 隻，最多 30 隻），回巢叫人時其他隻留在現場', async () => {
    expect(huntQuota(5) === 3 && huntQuota(43) >= 15 && huntQuota(43) <= 20 && huntQuota(280) === HUNT.maxHunters, `5 → ${huntQuota(5)}、43 → ${huntQuota(43)}、280 → ${huntQuota(280)}`);
    const s = crowd(43); let most = 0; let left = Infinity; let tail = 0;
    const r = await runHunt(s, 'h24', [385, 60], { until: (H) => {
      const n = {}; for (const q of Object.values(H.roles)) n[q.r] = (n[q.r] || 0) + 1; const on = (n.grip || 0) + (n.attack || 0) + (n.recoil || 0) + (n.guard || 0);
      if (H.state === 'alive') most = Math.max(most, on); if (n.recruit && on >= 3) left = Math.min(left, on);
      return false;
    } });
    expect(r.ended && r.delivered === 12 && most >= 15 && most <= 20 && r.pen === 0, `最多 ${most} 隻圍攻、搬回 ${r.delivered}、穿牆 ${r.pen}`);
    hunts.most = most; hunts.crowdGrip = r.maxGrip; tail = left; return tail >= 3 ? true : '回巢叫人時現場沒有留人';
  });
  await t('狩獵：咬住或分解時整個身體都在覓食區裡，不站進出入口；獵物不停在出入口前', async () => {
    const O = WORLD.outworld; const gates = [[O.x1, 58], [O.x0, WORLD.tube.cy + WORLD.tube.r - 2]];
    for (const g of gates) expect(!preyFree(base.feeders, g[0] + (g[0] > 400 ? -4 : 4), g[1]), '獵物可以停在出入口前');
    for (const [kind, s, at] of [['h24', crowd(30), [420, 50]], ['h5', Object.assign(makeSandboxSave('w20', T0), {}), [352, 52]]]) {
      s.feeders = clone(base.feeders); let bad = 0; const [geom, field] = scenes[kind]; field.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(geom, s.colony.ants, { seed: 'gate', field });
      expect(Life.placePrey(s, layPrey(s.feeders, ...at), T0), '放不下'); const dir = new HuntDirector(s, sim, geom);
      for (let k = 1; k <= 30 * 300 && s.hunt; k++) {
        sim.step(1 / 30); dir.step(1 / 30, T0 + k * 33); if (!s.hunt || k % 5) continue;
        for (const [id, q] of Object.entries(s.hunt.roles)) { const ag = sim.agents.get(id); if (!ag || !(q.r === 'cut' && ag.task && ag.task.docked)) continue; if (bodyCircles(ag.ant, ag.ant.a, sim.backFn(ag)).some((c) => c.x < O.x0 || c.x > O.x1)) bad++; }
        if (k % 3000 === 0) await yieldUI();
      }
      expect(!bad && !s.hunt, `站進出入口 ${bad} 次${s.hunt ? '、沒有結束' : ''}`);
    }
  });
  await t('狩獵：趕過去的、制伏後回家的工蟻都不會停在半路上（91 隻）', async () => {
    const s = crowd(91); const [geom, field] = scenes.h24; field.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(geom, s.colony.ants, { seed: 'halt', field });
    Life.placePrey(s, layPrey(s.feeders, 365, 32), T0); const dir = new HuntDirector(s, sim, geom); const was = new Set(); const st = new Map(); let halt = 0; const where = []; let helpers = 0; let dead = 0;
    for (let k = 1; k <= 30 * 300 && s.hunt; k++) {
      sim.step(1 / 30); dir.step(1 / 30, T0 + k * 33); if (!s.hunt) break; const H = s.hunt;
      if (H.state === 'alive') { for (const [id, q] of Object.entries(H.roles)) if (q.r !== 'patrol') was.add(id); } else if (!dead) dead = k;
      if (k % 6 === 0) for (const a of s.colony.ants) {
        if (!was.has(a.id)) continue; const q = H.roles[a.id]; const near = Math.min(...H.seg.map((p) => Math.hypot(p[0] - a.x, p[1] - a.y)));
        const going = q ? ['attack', 'guard', 'cut', 'inspect', 'recruit'].includes(q.r) && near > 16 : dead && k - dead < 600 && zoneAt(geom, a.x, a.y) !== 'nest';
        const o = st.get(a.id); if (going && o && Math.hypot(a.x - o.x, a.y - o.y) < 0.6) { if (k - o.k > 60 && !o.hit) { o.hit = true; halt++; where.push(`${q ? q.r : '回家'} 離獵物 ${near.toFixed(1)}`); } } else st.set(a.id, { x: a.x, y: a.y, k });
      }
      if (k % 3000 === 0) await yieldUI();
    }
    helpers = was.size; expect(!s.hunt && helpers >= 20, `參與 ${helpers} 隻${s.hunt ? '、沒有結束' : ''}`); expect(!halt, `${halt} 隻在半路停了 2 秒以上（${where.join('、')}）`);
  });
  await t('放獵物：每隻各自對準一個位置，嘴巴到了才放下，不會全部擠在同一點', async () => {
    const s = crowd(24); s.hunt = null; bareF.setObstacles(dishObstacles(s.feeders)); Life.placePrey(s, layPrey(s.feeders, 420, 40), T0); s.hunt.state = 'dead'; s.hunt.hp = 0;
    for (const a of s.colony.ants.slice(1, 13)) { a.x = 465 + (a.id.charCodeAt(11) % 5) * 5; a.y = 50 + (a.id.charCodeAt(11) % 3) * 6; s.hunt.roles[a.id] = { r: 'carry' }; } s.hunt.meat = s.hunt.meat.map(() => 0);
    const sim = new AntSim(bareG, s.colony.ants, { seed: 'drop', field: bareF }); const dir = new HuntDirector(s, sim, bareG); const far = []; const at = []; let had = new Set(Object.keys(s.hunt.roles));
    for (let k = 1; k <= 30 * 120 && s.hunt; k++) {
      sim.step(1 / 30); const slots = Object.fromEntries(Object.entries(s.hunt.roles).map(([id, q]) => [id, q.slot])); dir.step(1 / 30, T0 + k * 33); const now = new Set(s.hunt ? Object.keys(s.hunt.roles) : []);
      for (const id of had) if (!now.has(id)) { const a = s.colony.ants.find((q) => q.id === id); const p = larderSlot(s, slots[id]); far.push(Math.hypot(a.x + Math.cos(a.a) * a.size * 0.455 - p.x, a.y + Math.sin(a.a) * a.size * 0.455 - p.y)); at.push(slots[id]); }
      had = now;
    }
    const mid = [...far].sort((x, y) => x - y)[far.length >> 1];
    expect(!s.hunt && far.length === 12 && new Set(at).size === 12, `放下 ${far.length} 份、位置 ${new Set(at).size} 種`); expect(mid < 2, `嘴巴離位置的中位數 ${mid.toFixed(1)} mm`);
  });
  await t('蛋白質：算得出還能撐多久；吃完時記一次事件；工蟻太少時不催促狩獵', () => {
    const s = crowd(24); s.colony.brood = s.colony.brood.filter((b) => b.stage === 'larva'); s.colony.store.protein = 1.2; const n = Life.counts(s).larvae; const P = Life.proteinInfo(s);
    expect(n === 4 && Math.abs(P.use - 1) < 1e-6 && Math.abs(P.hours - 1.2) < 1e-6, JSON.stringify(P)); expect(!Life.needs(s).some((q) => q.key === 'protein'), '還夠就提醒');
    s.colony.brood.filter((b) => b.stage === 'larva').forEach((b) => { b.dur = 1e6; }); s.life.origin = T0; Life.settle(s, T0 + 0.4 * 3600e3);
    const low = Life.proteinInfo(s); expect(low.left > 0 && low.left < 1.2 && Life.needs(s).some((q) => q.key === 'protein'), `剩 ${low.left} 份沒有提醒`);
    for (let k = 1; k <= 8; k++) { s.food.sugarWater = s.food.water = 60; Life.settle(s, T0 + (0.4 + k) * 3600e3); }
    expect(s.colony.store.protein === 0 && s.events.filter((e) => e.type === 'protein').length === 1, `剩 ${s.colony.store.protein}、事件 ${s.events.filter((e) => e.type === 'protein').length}`);
    expect(Life.needs(s).some((q) => q.key === 'protein' && /吃完/.test(q.text)), '吃完沒有提醒');
    const few = crowd(8); few.colony.store.protein = 0; expect(!Life.needs(few).some((q) => q.key === 'protein'), '8 隻也催促'); expect(Life.fmtDur(43199) === '12 小時', Life.fmtDur(43199));
  });
  await t('收走舊試管：搬家中、還住試管、或有螞蟻在管裡時不收；收走後只記一次，左牆封住、存檔有效', () => {
    const w = makeSandboxSave('w20', T0); expect(tubeOut(w) && !Life.storeTube(w, T0) && sceneOf(w) === 'tube', '住試管時被收走');
    w.economy = Life.newEconomy(500); Life.startMove(w, T0); expect(!Life.storeTube(w, T0) && sceneOf(w) === 'acrylic', '搬家中被收走');
    const s = crowd(12); delete s.colony.equipment.find((q) => q.type === 'test-tube').stored; const a = s.colony.ants[1]; const keep = [a.x, a.y];
    expect(sceneOf(s) === 'acrylic' && tubeClear(s), '場景不對'); a.x = 300; a.y = 58; expect(!Life.storeTube(s, T0), '有螞蟻在管裡卻收走'); [a.x, a.y] = keep;
    const slot = JSON.stringify(larders(s)); expect(Life.storeTube(s, T0) && !Life.storeTube(s, T0 + 5), '沒有收走或收了兩次');
    expect(sceneOf(s) === 'nest' && !tubeOut(s) && validateSave(s).ok && JSON.stringify(larders(s)) === slot, validateSave(s).errors.join('；'));
    const g = sceneGeometry('nest'); expect(zoneAt(g, 300, 58) === null && bareF.clearance(WORLD.outworld.x0 + 0.2, WORLD.tube.cy) < 0.3 && nestF.clearance(WORLD.outworld.x0 + 0.2, WORLD.tube.cy) > 3, '左牆沒有封住');
    expect(!sceneGeometry('duo').regions.some((r) => r.zone === 'old') && sceneGeometry('duo-tube').regions.some((r) => r.zone === 'old'), '石膏巢場景不對');
  });

  // ---- IndexedDB（暫時資料庫） ----
  // ---------- 0.6.4：分房照顧、獵物存放與第二座巢 ----------
  const duoG = duoGeometry(); const duoF = new NavField(duoG); const nests = [];
  // 讓巢內工作跑一段時間；reopen：每隔幾秒當作關閉再開啟
  const runNest = async (s, secs, { reopen = 0, seed = 'n', until = null } = {}) => {
    const scene = sceneOf(s); const g = scene === 'duo' ? duoG : bareG; const f = scene === 'duo' ? duoF : bareF;
    f.setObstacles(dishObstacles(s.feeders));
    const o = { pen: 0, repairs: 0, reopens: 0, jump: 0, seen: {}, tasks: 0 };
    const mk = () => { const sim = new AntSim(g, s.colony.ants, { seed: seed + o.reopens, field: f }); return { sim, dir: new NestDirector(s, sim) }; };
    let { sim, dir } = mk(); const prev = new Map(); const n0 = Life.counts(s);
    for (let k = 1; k <= secs * 30; k++) {
      sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30);
      if (k % 8 === 0) { const r = dir.tick(now); if (r.opened) o.openAt = k / 30; }
      for (const a of s.colony.ants) { const p = prev.get(a.id); if (p) o.jump = Math.max(o.jump, Math.hypot(a.x - p[0], a.y - p[1])); prev.set(a.id, [a.x, a.y]); }
      if (k % 15 === 0) {
        for (const a of s.colony.ants) if (sim.outsideParts(a.id).length) o.pen++;
        if (s.annex) for (const [id, q] of Object.entries(s.annex.scouts)) if (q.s === 'go') { const a = s.colony.ants.find((z) => z.id === id); const r = regionAt(duoG, a.x, a.y); if (/^p-/.test(r)) (o.seen[id] = o.seen[id] || new Set()).add(r); }
        const held = Object.values(s.tend.carry).map((q) => q.b); expect(new Set(held).size === held.length, '同一顆被兩隻同時搬'); o.tasks = Math.max(o.tasks, held.length);
        const n = Life.counts(s); expect(n.workers === n0.workers && n.queens === 1 && n.brood === n0.brood, `第 ${k / 30} 秒數量改變`);
      }
      if (until && until(s)) { o.secs = k / 30; break; }
      if (reopen && k % (reopen * 30) === 0) { const p = prepareSave(clone(s)); expect(p.ok, `第 ${k / 30} 秒的存檔無效：${p.errors.join('；')}`); s = p.save; o.reopens++; ({ sim, dir } = mk()); o.repairs += sim.stats.repairs; await yieldUI(); }
    }
    o.save = s; o.tele = sim.stats.teleports; return o;
  };
  const inNest = (n, brood = []) => {
    const s = makeSandboxSave('h24', T0); s.feeders = clone(base.feeders); s.economy = Life.newEconomy(900);
    s.colony.ants = s.colony.ants.slice(0, n + 1);
    s.colony.brood = brood.map(([stage, at], i) => ({ id: 'q' + i, stage, age: 0, dur: 2400, hungry: 0, ...(at ? { at } : {}) }));
    return s;
  };
  const rooms = (s) => { const n = {}; for (const b of s.colony.brood) { const k = `${b.stage}@${b.drop ? 'drop' : b.at || 'nest'}`; n[k] = (n[k] || 0) + 1; } return n; };

  await t('石膏巢：五間洞室和六條隧道都走得到，隧道最窄處至少 9 mm，尋路與繪圖用同一份形狀', () => {
    const need = bodyPlan({ size: 7.4, caste: 'worker' }).pathRadius + 0.15; const out = [];
    duoF.setObstacles([]);
    for (const r of WORLD.plaster.rooms) { const d = routeLength(duoF, ...nestG.home, ...r.c, need); expect(d > 100, `走不到 ${r.name}`); out.push(Math.round(d)); }
    for (const p of duoG.portals.slice(-7)) expect(duoF.segmentClear(...p.pa, ...p.pb, 4), `${p.id} 太窄`);
    expect(plasterRooms().length === 5 && plasterTunnels().length === 6 && [...plasterRooms(), ...plasterTunnels()].every((q) => JSON.stringify(duoG.regions.find((r) => r.id === q.id).poly) === JSON.stringify(q.poly)), '形狀不一致');
    nests.push(`儲藏室到五間洞室：${out.join('、')} mm`);
  });

  await t('v4 → v5：加入第二座巢與分房照顧，族群、金幣與狩獵紀錄不變', () => {
    const s = inNest(24, [['egg'], ['larva'], ['pupa']]); const v4 = clone(s); delete v4.annex; delete v4.tend; v4.formatVersion = 4; const raw = JSON.stringify(v4);
    const p = prepareSave(v4); expect(p.ok && p.migrated && p.save.formatVersion === FORMAT_VERSION, p.errors.join('；'));
    expect(p.save.annex === null && Object.keys(p.save.tend.carry).length === 0 && JSON.stringify(v4) === raw, '轉換結果不對或改到原檔');
    expect(JSON.stringify(p.save.colony) === JSON.stringify(s.colony) && JSON.stringify(p.save.economy) === JSON.stringify(s.economy), '族群或金幣改變');
  });

  await t('分房照顧：卵留在蟻后旁邊，幼蟲搬到幼蟲室，蛹搬到蛹室；每 6 秒重開一次也不會多或少', async () => {
    const s = inNest(24, [...Array(4).fill(['egg']), ...Array(5).fill(['larva']), ...Array(5).fill(['pupa'])]);
    const done = (q) => rooms(q)['larva@east'] === 5 && rooms(q)['pupa@south'] === 5 && !Object.keys(q.tend.carry).length;
    const r = await runNest(s, 260, { reopen: 6, until: done });
    expect(done(r.save) && rooms(r.save)['egg@nest'] === 4, JSON.stringify(rooms(r.save)));
    expect(r.pen === 0 && r.repairs === 0 && r.tele === 0 && r.jump < 0.5, `穿牆 ${r.pen}、修正 ${r.repairs}、最大移動 ${r.jump.toFixed(2)}`);
    expect(r.tasks <= TEND.carriers, `同時 ${r.tasks} 隻在搬`);
    nests.push(`分房：10 顆在 ${r.secs.toFixed(0)} 秒內搬完，重開 ${r.reopens} 次`);
  });

  await t('幼蟲室放滿 18 顆後，後面的改放其他有空的房間', async () => {
    const s = inNest(24, [...Array(18).fill(['larva', 'east']), ['larva'], ['larva'], ['larva']]);
    const r = await runNest(s, 200, { until: (q) => (rooms(q)['larva@south'] || 0) === 3 });
    expect(rooms(r.save)['larva@east'] === 18 && rooms(r.save)['larva@south'] === 3, JSON.stringify(rooms(r.save)));
  });

  await t('搬到一半工蟻死亡：幼蟲留在原地，由別隻接著搬完', async () => {
    const s = inNest(24, [['larva']]); const r = await runNest(s, 60, { until: (q) => Object.keys(q.tend.carry).length === 1 });
    const id = Object.keys(r.save.tend.carry)[0]; expect(id, '沒有工蟻去搬'); Life.removeWorker(r.save, id, T0, false);
    const b = r.save.colony.brood[0]; expect(b.drop && !Object.keys(r.save.tend.carry).length && validateSave(r.save).ok, validateSave(r.save).errors.join('；'));
    const r2 = await runNest(r.save, 120, { until: (q) => q.colony.brood[0].at === 'east' }); expect(r2.save.colony.brood[0].at === 'east' && !r2.save.colony.brood[0].drop, '沒有接著搬');
  });

  await t('獵物先堆在儲藏室，放滿 24 份後改放其他有空的房間；位置都在房間裡，由份數決定', () => {
    for (const s of [inNest(24), Object.assign(inNest(24), { annex: {} })]) {
      const n = {}; const g = s.annex ? duoG : nestG;
      for (let i = 0; i < 60; i++) { const p = larderSlot(s, i); n[p.name] = (n[p.name] || 0) + 1; expect(inWalkable(g, p.x, p.y), `第 ${i + 1} 份在牆內`); }
      expect(n['儲藏室'] === 24 && n['北室'] === 24 && n['休息室'] === 12, JSON.stringify(n));
    }
    expect(larderSlot(Object.assign(inNest(24), { annex: {} }), 80).name === '西穴', '接上石膏巢後沒有用到西穴');
  });

  await t('制伏的麵包蟲 12 份全部搬回，儲藏室滿了就搬到北室，每份只算一次', async () => {
    const s = inNest(24); s.colony.store.protein = 20; const body = layPrey(s.feeders, 392, 60); Life.placePrey(s, body, T0);
    s.hunt.state = 'dead'; s.hunt.hp = 0; for (const a of s.colony.ants.slice(1, 7)) s.hunt.roles[a.id] = { r: 'cut', cut: 0 };
    bareF.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(bareG, s.colony.ants, { seed: 'meat', field: bareF }); const dir = new HuntDirector(s, sim, bareG); const at = {}; let before = 20;
    for (let k = 1; k <= 30 * 400 && s.hunt; k++) { sim.step(1 / 30); dir.step(1 / 30, T0 + k * 33); for (; before < s.colony.store.protein; before++) { const p = larderSlot(s, Math.floor(before)); at[p.name] = (at[p.name] || 0) + 1; }  if (k % 3000 === 0) await yieldUI(); }
    expect(!s.hunt && s.colony.store.protein === 32 && s.life.stats.hunts.meat === 12, `存糧 ${s.colony.store.protein}、搬回 ${s.life.stats.hunts.meat}`);
    expect(at['儲藏室'] === 4 && at['北室'] === 8, JSON.stringify(at));
  });

  await t('第二座巢：要先住進壓克力巢、金幣要夠；只扣一次款，探路回來前不算進空間', () => {
    const s = inNest(24); s.economy = Life.newEconomy(NESTS.plaster.price - 1);
    expect(Life.annexBlocks(s).length === 1 && !Life.buyAnnex(s, T0) && !s.annex, '金幣不足仍可購買');
    const w = makeSandboxSave('w20', T0); w.economy = Life.newEconomy(5000); expect(Life.annexBlocks(w).length === 1 && !Life.buyAnnex(w, T0), '住試管時可以購買');
    s.economy = Life.newEconomy(NESTS.plaster.price + 7);
    expect(Life.buyAnnex(s, T0) && !Life.buyAnnex(s, T0) && s.economy.coins === 7 && s.economy.spent.nest === NESTS.plaster.price && balanced(s), `金幣 ${s.economy.coins}`);
    expect(validateSave(s).ok && Life.nestCapacity(s) === NESTS.acrylic.capacity, '還沒探路就算進空間');
    s.annex.open = T0; expect(Life.nestCapacity(s) === NESTS.acrylic.capacity + NESTS.plaster.capacity, '探路後空間沒有增加');
  });

  for (const every of [0, 7]) {
    await t(`第二座巢：3 隻各探 3 間，回來後才入住，蛹搬到大蛹室${every ? `（每 ${every} 秒重開一次）` : ''}`, async () => {
      const s = makeSandboxSave('x60', T0); s.feeders = clone(base.feeders); const ids = s.colony.ants.map((a) => a.id).join(); expect(Life.buyAnnex(s, T0), '無法購買');
      let early = 0; const pupae = s.colony.brood.filter((b) => b.stage === 'pupa').length;
      const r = await runNest(s, 330, { reopen: every, until: (q) => { if (!q.annex.open && q.colony.ants.some((a) => a.base)) early++; return rooms(q)['pupa@annex'] === pupae && Life.annexCensus(q).annex.workers >= Life.annexTarget(q) - 2; } });
      const c = Life.annexCensus(r.save); const n = Life.counts(r.save);
      expect(r.secs, `330 秒內沒有完成：${JSON.stringify(rooms(r.save))} ${JSON.stringify(c)}`);
      expect(early === 0 && c.nest.queens === 1 && c.nest.workers + c.annex.workers + c.between.workers === n.workers && c.nest.brood + c.annex.brood + c.between.brood === n.brood, '合計不符');
      expect(r.save.colony.ants.map((a) => a.id).join() === ids && r.save.economy.spent.nest === NESTS.plaster.price, '個體或扣款改變');
      expect(r.pen === 0 && r.repairs === 0 && r.tele === 0 && r.jump < 0.5, `穿牆 ${r.pen}、修正 ${r.repairs}、瞬移 ${r.tele}`);
      if (!every) { const seen = Object.values(r.seen).map((q) => q.size); expect(seen.length === 3 && seen.every((q) => q >= 3), `看過 ${seen.join('、')} 間`); }
      nests.push(`第二座巢${every ? `每 ${every} 秒重開` : ''}：${(r.openAt || 0).toFixed(0)} 秒開放入住，${r.secs.toFixed(0)} 秒完成，石膏巢 ${c.annex.workers} 隻、蛹 ${pupae} 顆`);
    });
  }

  await t('驗證拒絕：同一顆蛹在兩隻嘴上、沒有第二座巢卻住在石膏巢、設備清單缺少石膏巢', () => {
    const mk = (fn) => { const s = makeSandboxSave('x280', T0); s.feeders = clone(base.feeders); fn(s); return validateSave(s); };
    expect(mk(() => {}).ok, mk(() => {}).errors.join('；'));
    expect(!mk((s) => { const b = s.colony.brood[8].id; s.tend.carry = { [s.colony.ants[1].id]: { b, to: 'annex' }, [s.colony.ants[2].id]: { b, to: 'annex' } }; }).ok, '重複搬運');
    expect(!mk((s) => { s.annex = null; }).ok && !mk((s) => { s.colony.equipment = s.colony.equipment.filter((q) => q.type !== 'plaster'); }).ok && !mk((s) => { s.tend.carry = { 'ant-nobody1': { b: s.colony.brood[8].id, to: 'annex' } }; }).ok, '接受無效資料');
  });

  await t('兩座巢照顧 6 天：滿 100 隻後放慢，成長到 260 隻以上、沒有餓死，食物與金幣帳目正確；一次結算與分段結算相同', async () => {
    const mk = () => { const s = makeSandboxSave('x60', T0); s.colonyId = 'col-00000000-0000-4000-8000-000000000064'; s.feeders = clone(base.feeders); s.economy = Life.newEconomy(2000); Life.buyAnnex(s, T0); s.annex.found = s.annex.open = T0; return s; };
    const s = mk(); const H = 3600000;
    for (let h = 0; h <= 144; h += 6) { for (let m = 0; m < 4; m++) { const now = T0 + h * H + m * 300000; Life.settle(s, now); Life.markActive(s, now); for (const k of ['sugar', 'water']) Life.fillDish(s, k); } if (h % 24 === 0) await yieldUI(); }
    const c = Life.counts(s); expect(c.workers > 255 && c.workers <= 305 && s.life.stats.diedWorkers === 0, `工蟻 ${c.workers}、死亡 ${s.life.stats.diedWorkers}`);
    expect(balanced(s) && validateSave(s).ok && Life.dishCap(s) >= 280, '帳目或盤子容量不對');
    const one = mk(); const many = mk(); many.colony.ants.forEach((a, i) => { Object.assign(a, one.colony.ants[i]); });
    Life.settle(one, T0 + 20 * H); for (let k = 1; k <= 200; k++) Life.settle(many, T0 + k * 0.1 * H);
    const key = (q) => JSON.stringify([Life.counts(q), q.colony.store, q.economy, q.food, q.colony.ants.filter((a) => a.base).length]); expect(key(one) === key(many), '分段結算結果不同');
    nests.push(`6 天後工蟻 ${c.workers} 隻`);
  });

  await t('覓食由住在壓克力巢的工蟻負責；陸續出門，同時外出不超過 16 隻', () => {
    const s = makeSandboxSave('x280', T0); s.feeders = clone(base.feeders); s.colony.store = { sugar: 5, water: 5, protein: 0 }; let mx = 0; let step = 0; let last = 0; const far = new Set(s.colony.ants.filter((a) => a.base === 'annex').map((a) => a.id));
    for (let k = 1; k <= 60; k++) { Life.settle(s, T0 + k * LIFE.tick * 1000); const now = s.life.trips.filter((q) => q.startTick === s.life.tick).length; step = Math.max(step, now); mx = Math.max(mx, s.life.trips.length); expect(!s.life.trips.some((q) => far.has(q.antId)), '派了石膏巢的工蟻'); last = s.colony.store.sugar; }
    expect(mx <= LIFE.forageMax && mx >= 8 && step <= LIFE.startPerTick && last > 5, `最多 ${mx} 隻、一次 ${step} 隻`);
  });

  // ---------- 房間 ----------
  const sceneSave = (name) => {
    const s = makeSandboxSave(name.startsWith('duo') ? 'x280' : name === 'tube' ? 'w19' : 'h24');
    if (name === 'acrylic' || name === 'duo-tube') delete s.colony.equipment[0].stored;
    expect(sceneOf(s) === name, `場景是 ${sceneOf(s)}，不是 ${name}`);
    return s;
  };
  const SCENES = ['tube', 'acrylic', 'nest', 'duo-tube', 'duo'];
  const roomView = () => { const el = document.createElement('div'); el.hidden = true; el.innerHTML = '<canvas></canvas><button id="tableCard"></button>'; const v = new RoomView(el); v.layout(736, 414); return v; };
  await t('房間：3D 模型的桌子和程式裡的尺寸相同，四面牆與盆栽都分得開', async () => {
    const r = await fetch('../img/room.bin'); expect(r.ok, '讀不到模型'); const b = await r.arrayBuffer(); const n = new Uint32Array(b, 0, 1)[0]; const H = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n)));
    expect(H.table[0] === ROOM.table.w && H.table[1] === ROOM.table.d && H.table[2] === ROOM.table.z, `模型的桌子是 ${H.table}`);
    expect(['core', 'back', 'left', 'right', 'front', 'corner'].every((g) => H.parts.some((q) => q.group === g && q.count > 0)), '缺少某一組');
    expect(b.byteLength === 4 + n + H.verts * 12 + H.index * 4 && H.parts.reduce((a, q) => a + q.count, 0) === H.index, '檔案長度不對');
    const ix = new Uint32Array(b.slice(4 + n + H.verts * 12)); let top = 0; for (const v of ix) top = Math.max(top, v); expect(top === H.verts - 1, '索引超出範圍');
  });
  await t('房間：轉到任何角度，畫面上的點和桌面上的點都能正確互換；桌子永遠完整在畫面裡', () => {
    const v = roomView(); let worst = 0; const B = ROOM.table;
    for (const [w, h] of [[568, 320], [736, 414], [932, 430], [1024, 768]]) for (let az = 0; az < 360; az += 30) for (const el of [ROOM.view.el[0], 32, ROOM.view.el[1]]) {
      v.vw = w; v.vh = h; Object.assign(v.cam, ROOM.view.home, { az, el }); const m = v.matrix();
      for (const [x, y] of [[0, 0], [0.7, 0.4], [-0.6, -0.3]]) { const [sx, sy, d] = v.toScreen(x, y, B.z, m); const q = v.toPlane(sx, sy, B.z); worst = Math.max(worst, Math.hypot(q[0] - x, q[1] - y)); expect(d > 0, '桌子跑到鏡頭後面'); expect(v.hitsTable(sx, sy), '點不到桌子'); }
      for (const x of [-1, 1]) for (const y of [-1, 1]) { const [sx, sy] = v.toScreen(x * B.w / 2, y * B.d / 2, B.z, m); expect(sx > 0 && sx < w && sy > 0 && sy < h, `${w}×${h} 方位 ${az}、仰角 ${el} 時桌角在畫面外`); }
    }
    expect(worst < 1e-6, `誤差 ${worst} 公尺`);
  });
  await t('房間：鏡頭繞到牆外時，擋在前面的牆會收起來，其他的留著', () => {
    const v = roomView(); v.g3.head = { room: [-2.15, 2.15, -2.2, 1.55, 2.6] }; const at = (az) => { Object.assign(v.cam, ROOM.view.home, { az }); return [...v.hidden()].sort().join(); };
    expect(at(0) === 'front' && at(90) === 'right' && at(180) === 'back,corner' && at(270) === 'corner,left', [0, 90, 180, 270].map(at).join('／'));
  });
  await t('房間：五種擺法都完整放在桌面內，也不會壓到桌上的放大鏡和滴管', () => {
    const B = ROOM.table; const props = [[-0.7, -0.37, 0.07], [-0.62, 0.4, 0.03]]; const out = [];
    for (const name of SCENES) {
      const ps = piecesOf(sceneSave(name)); const f = fitOf(ps); let edge = 9;
      for (const p of ps) {
        const x0 = (p.r[0] - f.cx) * f.k; const x1 = (p.r[2] - f.cx) * f.k; const y1 = B.cy - (p.r[1] - f.cy) * f.k; const y0 = B.cy - (p.r[3] - f.cy) * f.k;
        edge = Math.min(edge, x0 + B.w / 2, B.w / 2 - x1, y0 + B.d / 2, B.d / 2 - y1);
        for (const [x, y, q] of props) expect(Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(y0 - y, 0, y - y1)) > q, `${name} 的 ${p.id} 壓到桌上的東西`);
      }
      expect(edge > 0.02, `${name} 離桌邊只剩 ${edge.toFixed(3)} 公尺`); out.push(`${name} ${ps.length} 件`);
    }
    nests.push('房間擺法：' + out.join('、'));
  });
  await t('房間：桌上的縮小模型畫得出五種擺法，螞蟻位置與近看相同（記錄 280 隻時畫一次的時間）', () => {
    const v = roomView(); const ren = new Renderer(document.createElement('canvas'), new Camera()); let ms = 0; let n = 0;
    for (const name of SCENES) {
      const s = sceneSave(name); const spots = ren.broodSpots(s, false); v.draw(s, spots); n += spots.length;
      expect(v.key.startsWith(name + ','), `畫成 ${v.key}`);
      const q = s.colony.ants[0]; const [bx0, by0, bx1] = v.fit.box; const k = v.live.width / (bx1 - bx0); const x = (q.x - Math.cos(q.a) * q.size * 0.24 - bx0) * k; const y = (q.y - Math.sin(q.a) * q.size * 0.24 - by0) * k;
      const c = v.live.getContext('2d').getImageData(Math.round(x) - 1, Math.round(y) - 1, 3, 3).data; let dark = 999; for (let i = 0; i < c.length; i += 4) if (c[i + 3] > 200) dark = Math.min(dark, c[i] + c[i + 1] + c[i + 2]);
      expect(dark < 330, `${name}：蟻后的位置沒有畫到螞蟻（亮度 ${dark}）`);
      if (name === 'duo') { const t0 = performance.now(); for (let i = 0; i < 20; i++) v.paintLive(s, spots); ms = (performance.now() - t0) / 20; }
    }
    expect(n > 0, '沒有卵、幼蟲或蛹');
    nests.push(`房間：280 隻每次 ${ms.toFixed(1)} 毫秒，每秒畫 10 次`);
  });

  // ---------- 成長速度 ----------
  await t('成長速度分關：100 隻慢一半、1000 隻再慢一半，掉回門檻以下就恢復；只有一張表', () => {
    expect([5, 99, 100, 121, 999, 1000, 5000].map((n) => Life.paceOf(n).rate).join() === '1,1,0.5,0.5,0.5,0.25,0.25', '門檻不對');
    expect(PACE.length === 3 && PACE.every((q, i) => !i || (q.from > PACE[i - 1].from && q.rate < PACE[i - 1].rate)), '表的順序不對');
  });
  await t('快住滿：八成五以上才提醒，紀錄和提醒都不寫產卵放慢', () => {
    const cap = NESTS.acrylic.capacity; const mk = (n) => { const s = rich(20); s.colony.nest = { type: 'acrylic', id: 'acrylic-1' }; for (let i = Life.counts(s).workers; i < n; i++) s.colony.ants.push({ ...s.colony.ants[1], id: `ant-more${i}` }); return s; };
    const chip = (s) => Life.needs(s).filter((n) => n.key === 'space').map((n) => n.text + '→' + n.where).join(); const a = mk(Math.floor(cap * 0.6)); const b = mk(Math.ceil(cap * 0.9)); const n0 = a.events.length;
    expect(!Life.crowded(a) && chip(a) === '', `六成就提醒：${chip(a)}`); expect(Life.crowded(b) && chip(b).endsWith('快住滿了→shop'), `九成：${chip(b)}`);
    for (const s of [a, b]) for (let k = 1; k <= 6; k++) { s.colony.store = { sugar: 100, water: 100, protein: 0 }; Life.settle(s, T0 + k * 60000); }
    expect(!a.events.slice(n0).some((e) => e.type === 'space') && b.events.filter((e) => e.type === 'space').length === 1, '紀錄的次數不對');
    const all = JSON.stringify([Life.needs(a), Life.needs(b), a.events, b.events]); expect(!/變慢|慢下來|越來越少|比較慢/.test(all), all.slice(0, 300));
  });
  await t('成長速度：已經在巢裡的卵、幼蟲、蛹照原本的時間；滿 100 隻後產的卵從頭到尾都慢一半', () => {
    // 同一批卵，只差在產下時是 99 隻還是 100 隻
    const run = (workers) => {
      const s = makeSandboxSave('x280', T0); s.colonyId = 'col-00000000-0000-4000-8000-000000000077'; s.colony.ants = s.colony.ants.slice(0, workers + 1).map((a) => { const q = { ...a }; delete q.base; return q; }); s.colony.brood = []; s.economy.coins = 0;
      s.colony.brood.push({ id: 'old', stage: 'egg', age: 0, dur: 1000, hungry: 0 }); let first = null; let done = null; let old = null; const H = 3600000;
      for (let k = 1; k <= 12 * 120; k++) {
        s.colony.store = { sugar: 200, water: 200, protein: 0 }; Life.settle(s, T0 + k * 30000);
        const seen = s.colony.brood.find((b) => b.id !== 'old'); if (!first && seen) first = { id: seen.id, at: k / 120, pace: seen.pace };
        if (!old && !s.colony.brood.some((b) => b.id === 'old')) old = k / 120; if (first && !done && !s.colony.brood.some((b) => b.id === first.id)) done = k / 120 - first.at; if (old && done) break;
      }
      expect(validateSave(s).ok, validateSave(s).errors.join('；')); return { first, done, old, H };
    };
    const a = run(98); const b = run(110);
    expect(!a.first.pace && b.first.pace === 0.5, `產卵時的速度 ${a.first.pace}／${b.first.pace}`);
    expect(Math.abs(a.old - b.old) < 0.02 && a.old < 1.8, `原本的卵 ${a.old.toFixed(2)}／${b.old.toFixed(2)} 小時`);
    expect(a.done > 1.25 && a.done < 1.72 && b.done > 2.5 && b.done < 3.4, `新產的卵 ${a.done.toFixed(2)}／${b.done.toFixed(2)} 小時`);
    nests.push(`成長：99 隻以下 ${a.done.toFixed(1)} 小時、100 隻以上 ${b.done.toFixed(1)} 小時`);
  });
  await t('下一隻新工蟻：有蛹時和實際羽化時間相同；只有卵或幼蟲時估得出來', () => {
    const s = makeSandboxSave('w19', T0); s.colony.store = { sugar: 60, water: 60, protein: 0 }; const n = Life.nextWorker(s); expect(Math.abs(n.left - Life.nextEclosion(s)) < 1, `${n.left}／${Life.nextEclosion(s)}`);
    s.colony.brood = s.colony.brood.filter((b) => b.stage === 'egg'); const e = Life.nextWorker(s); expect(e.left > 4500 && e.left < 6300 && e.share < 0.05, `只有卵：${e.left}`);
    s.colony.brood = []; expect(Life.nextWorker(s) === null, '沒有卵時應該是 null');
  });

  // ---------- 葉巢 ----------
  await t('葉巢配置：左右兩種接法各 25 窩都排得下，每一窩都不同，每一間蟻后都走得到', async () => {
    const seen = new Set(); let slow = 0;
    for (const side of ['e', 's']) for (let k = 0; k < 25; k++) {
      const t0 = performance.now(); const L = planLeaf('col-t' + k, side); slow = Math.max(slow, performance.now() - t0); const B = LEAF_BOX[side]; seen.add(JSON.stringify(L.rooms));
      expect(L.rooms.length === LEAF.kinds.open.sizes.length && L.rooms.every((q) => q.c[0] - q.rx > B.x0 + 5 && q.c[0] + q.rx < B.x1 - 5 && q.c[1] - q.ry > B.y0 + 5 && q.c[1] + q.ry < B.y1 - 5), `${side}${k} 超出盒子`);
      expect(JSON.stringify(planLeaf('col-t' + k, side)) === JSON.stringify(L), '同一窩兩次算出來不同');
      if (k % 6 === 0) {
        const s = makeSandboxSave('w20', T0); Object.assign(s, { leaf: { nests: [{ id: 'leaf-1', kind: 'open', side, home: side, ...L, sig: 'x' + side + k, built: L.rooms.length, site: false, floor: false, work: 0, out: null, seen: null }], doors: [], on: null, queen: 0, next: null, go: false, escort: [], meat: 0 } }); s.colony.nest = { type: 'leaf', id: 'leaf-1' };
        const g = sceneGeometry(sceneOf(s), s); const f = new NavField(g); const need = bodyPlan({ size: 11, caste: 'queen' }).pathRadius + ANT_MOTION.margin;
        L.rooms.forEach((q, i) => expect(routeLength(f, 389, 58, q.c[0], q.c[1], need) > 0, `${side}${k} 第 ${i + 1} 間走不到`)); await yieldUI();
      }
    }
    expect(seen.size === 50, `只有 ${seen.size} 種`); nests.push(`葉巢配置最久 ${slow.toFixed(0)} 毫秒`);
  });
  const leafSave = (kind) => { const s = makeSandboxSave(kind, T0); s.colonyId = 'col-00000000-0000-4000-8000-000000000001'; s.colony.ants.forEach((q, i) => { q.id = 'ant-leaf' + String(i).padStart(3, '0'); }); s.feeders = clone(base.feeders); return s; };
  await t('買葉巢：要 20 隻、金幣夠、沒有在狩獵或休假；只扣一次款；住試管接右邊，住壓克力巢接下方', () => {
    expect(Life.leafBlocks(leafSave('w19')).some((q) => q.includes('19 / 20')), '19 隻可以買'); const poor = leafSave('w20'); poor.economy = Life.newEconomy(100); expect(Life.leafBlocks(poor).join() === '金幣還差 140', Life.leafBlocks(poor).join());
    const s = leafSave('w20'); expect(Life.buyLeaf(s, T0) && !Life.buyLeaf(s, T0) && s.economy.coins === 160 && balanced(s) && s.leaf.nests[0].side === 'e' && validateSave(s).ok, validateSave(s).errors.join());
    const m = leafSave('x60'); const w1 = m.colony.ants[5]; const l1 = m.colony.brood.find((q) => q.stage === 'larva'); m.tend.carry[w1.id] = { b: l1.id, to: 'south' }; Life.buyLeaf(m, T0); expect(!Object.keys(m.tend.carry).length && Math.abs(l1.drop[0] - w1.x) < 0.01 && validateSave(m).ok, '搬到一半的幼蟲沒有放好');
    const b = leafSave('x60'); expect(Life.buyLeaf(b, T0) && b.leaf.nests[0].side === 's' && validateSave(b).ok && Life.annexBlocks(b).length && Life.moveBlocks(b).length, '接錯邊或還能買舊的巢');
  });
  await t('縫葉巢的進度：一次、分段、存檔重開三種結算完全相同；關著也會繼續縫', () => {
    const mk = () => { const s = leafSave('x60'); Life.buyLeaf(s, T0); return s; }; const feed = (s) => { s.food.sugarWater = s.food.water = 60; s.colony.store = { sugar: 60, water: 60, protein: 0 }; };
    const H = 3600e3; const a = mk(); feed(a); Life.settle(a, T0 + 3 * H); const b = mk(); feed(b); for (let k = 1; k <= 36; k++) Life.settle(b, T0 + k * H / 12); let c = mk(); feed(c); for (let k = 1; k <= 9; k++) { Life.settle(c, T0 + k * H / 3); const p = prepareSave(clone(c)); expect(p.ok, p.errors.join()); c = p.save; }
    const key = (s) => JSON.stringify([s.leaf, s.colony, s.economy, s.life.trips]); expect(key(a) === key(b) && key(a) === key(c), '三種結算不同'); expect(a.leaf.nests[0].built >= 4 && leafCap(a.leaf) > 100, `只縫了 ${a.leaf.nests[0].built} 間`);
  });
  await t('沒有幼蟲就停工，有幼蟲就接著縫；縫到夠住就休息', () => {
    const s = leafSave('w20'); Life.buyLeaf(s, T0); s.colony.brood = []; s.life.layAcc = 0; Life.settle(s, T0 + 60e3); expect(s.leaf.nests[0].work === 0 && Life.sewInfo(s).stopped && Life.needs(s).some((q) => q.key === 'silk'), '沒有停工');
    s.colony.brood.push({ id: 'zz', stage: 'larva', age: 0, dur: 9000, hungry: 0 }); Life.settle(s, T0 + 120e3); expect(s.leaf.nests[0].work > 0 && !Life.sewInfo(s).stopped, '沒有接著縫');
    Object.assign(s.leaf.nests[0], { built: 6, site: false, work: 0, floor: false }); s.leaf.on = null; Life.settle(s, T0 + 180e3); expect(!s.leaf.nests[0].site, '20 隻縫了 6 間還在縫');
  });
  await t('蟻后挑房間：先住第一間，縫出又深又大的才換；儲藏室和獵物室不會變成蟻后室', () => {
    let hop = 0;
    for (let k = 0; k < 20; k++) {
      const nest = { kind: 'open', side: k % 2 ? 'e' : 's', ...planLeaf('q' + k, k % 2 ? 'e' : 's'), built: 0 }; const leaf = { nests: [nest], doors: [], on: null, queen: null, next: null }; const path = [];
      for (nest.built = 1; nest.built <= nest.rooms.length; nest.built++) { const to = bestRoom(leaf); if (to !== leaf.queen) { expect(!LEAF.kinds.open.fixed[to], '搬進儲藏室'); path.push(to); leaf.queen = to; } }
      nest.built = nest.rooms.length; expect(path[0] === 0 && path.length >= 2 && path[1] === 3 && roomRole(leaf, leaf.queen) === 'queen', path.join('→')); hop += path.length;
    }
    nests.push(`蟻后平均住過 ${(hop / 20).toFixed(1)} 間`);
  });
  // 照遊戲的做法跑：移動、縫葉子、結算、換場景、中途重開
  const runLeaf = async (s, secs, { reopen = 0, until = null } = {}) => {
    const o = { pen: 0, repairs: 0, teleports: 0, reopened: 0, log: [], pull: 0, sew: 0 }; let geom; let field; let sim; let dir; let scene = '';
    const set = () => { scene = sceneOf(s); geom = sceneGeometry(scene, s); field = new NavField(geom); field.setObstacles(dishObstacles(s.feeders)); if (sim) { const n = sim.stats.repairs; sim.setScene(geom, field); expect(sim.stats.repairs === n, `換成 ${scene} 時有螞蟻被挪動`); dir.refresh(true); } };
    const open = () => { sim = null; tidyFloor(s); set(); sim = new AntSim(geom, s.colony.ants, { seed: 'leaf' + o.reopened, field }); expect(sim.stats.repairs === 0, '開啟時有螞蟻被挪動'); dir = new LeafDirector(s, sim); };
    open(); const ids = new Set(s.colony.ants.map((a) => a.id));
    for (let k = 1; k <= secs * 30; k++) {
      sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30);
      if (k % 30 === 0) { s.colony.store.sugar = s.colony.store.water = 40; Life.settle(s, now); Life.markActive(s, now); if (sim.ants !== s.colony.ants || sim.agents.size !== s.colony.ants.length) sim.setAnts(s.colony.ants); for (const a of s.colony.ants) if (sim.outsideParts(a.id).length) o.pen++; }
      if (k % 8 === 0) { const r = dir.tick(now); if (r.room) o.log.push(`${r.room.s}${r.room.i}`); if (r.done) { o.log.push('done'); o.done = k / 30; } if (sceneOf(s) !== scene) set(); o.pull = Math.max(o.pull, [...dir.pull.keys()].filter((id) => { const q = sim.taskOf(id); return q && q.docked; }).length); if ([...dir.weave.values()].some((w) => w.s === 'sew')) o.sew++; }
      if (reopen && k % (reopen * 30) === 0) { o.teleports += sim.stats.teleports; const p = prepareSave(clone(s)); expect(p.ok, `第 ${k / 30} 秒的存檔無效：${p.errors.join('；')}`); s = p.save; o.reopened++; open(); }
      if (until && until(s, o)) break;
      if (k % 1200 === 0) await yieldUI();
    }
    o.teleports += sim.stats.teleports; expect([...ids].every((id) => s.colony.ants.some((a) => a.id === id)), '有螞蟻不見了'); return { ...o, save: s, sim, geom };
  };
  for (const reopen of [0, 7]) await t(`葉巢第一間縫好：蟻后、卵、幼蟲、蛹和工蟻都搬進去，試管收走${reopen ? `（每 ${reopen} 秒關掉重開）` : ''}`, async () => {
    const s0 = leafSave('n1'); const n = Life.counts(s0); const r = await runLeaf(s0, 420, { reopen, until: (s) => s.colony.nest.type === 'leaf' }); const s = r.save; const c = Life.counts(s);
    expect(s.colony.nest.type === 'leaf' && s.leaf.queen === 0 && c.workers === n.workers && c.brood >= n.brood && s.colony.brood.every((b) => b.at === 'L0') && s.colony.equipment[0].stored && balanced(s) && s.economy.spent.nest === 240, `${r.log.join()}；${JSON.stringify(c)}`);
    expect(r.pen === 0 && r.teleports === 0 && validateSave(s).ok, `穿牆 ${r.pen}、瞬移 ${r.teleports}；${validateSave(s).errors.join()}`); if (!reopen) expect(r.pull >= 1 && r.sew > 20, `拉葉子 ${r.pull} 隻、吐絲 ${r.sew} 次`);
    nests.push(`住進葉巢${reopen ? `（每 ${reopen} 秒重開 ${r.reopened} 次）` : ''}：${Math.round(r.done)} 秒`);
  });
  await t('縫好更深的房間：蟻后由工蟻陪著搬過去，卵跟著搬，原本那間變休息室', async () => {
    const r = await runLeaf(leafSave('n3'), 300, { until: (s) => s.leaf.queen === 3 }); const s = r.save; expect(s.leaf.queen === 3 && s.leaf.next === null && !s.leaf.escort.length && roomRole(s.leaf, 0) === 'rest' && r.pen === 0 && r.teleports === 0, r.log.join());
    const q = s.colony.ants.find((a) => a.caste === 'queen'); const m = s.leaf.nests[0].rooms[3]; expect(((q.x - m.c[0]) / m.rx) ** 2 + ((q.y - m.c[1]) / m.ry) ** 2 < 1, '蟻后不在新房間');
    const e = s.colony.brood.filter((b) => b.stage === 'egg'); expect(e.filter((b) => b.at === 'L3').length * 2 >= e.length, '卵沒有跟著搬'); expect(!Life.preyBlock(s) && !Life.leafMoving(s), '搬完還說在搬家');
  });
  await t('在葉巢裡狩獵：叫得到人，12 份全部放進獵物室，不穿牆', async () => {
    const s0 = leafSave('n3'); const g = sceneGeometry(sceneOf(s0), s0); scenes.n3 = [g, new NavField(g)]; s0.economy = Life.newEconomy(200);
    const r = await runHunt(s0, 'n3', [385, 52], { limit: 500 }); expect(r.ended && r.delivered === 12 && r.pen === 0, `${r.secs} 秒、搬回 ${r.delivered}、穿牆 ${r.pen}`); const p = larderSlot(r.save, 0); expect(p.id === 'L2', p.name); nests.push(`葉巢狩獵 ${Math.round(r.secs)} 秒、最多 ${r.maxGrip} 隻咬住`);
  });
  await t('關閉期間縫好第一間：再開啟時在外面地上的工蟻排進房間，不卡在牆裡', () => {
    const s = leafSave('n1'); const B = LEAF_BOX.e; s.colony.ants.slice(1, 10).forEach((a, i) => { a.x = B.x0 + 30 + i * 13; a.y = B.y0 + 100 + (i % 3) * 12; }); Life.settle(s, T0 + 20 * 60e3); expect(s.leaf.nests[0].built >= 1 && s.leaf.nests[0].floor, '沒有縫好');
    const n = tidyFloor(s); const g = sceneGeometry(sceneOf(s), s); const sim = new AntSim(g, s.colony.ants, { seed: 'tidy', field: new NavField(g) }); expect(n >= 7 && !s.leaf.nests[0].floor && sim.stats.repairs === 0 && s.colony.ants.every((a) => !sim.outsideParts(a.id).length), `排了 ${n} 隻、修正 ${sim.stats.repairs}`);
  });
  await t('葉巢資料的檢查：房間超出盒子、蟻后住進沒縫好的房間、缺資料都會被拒絕；v5 可以升級', () => {
    const bad2 = (fn) => { const s = clone(leafSave('n3')); fn(s); return !validateSave(s).ok; };
    expect(validateSave(leafSave('n3')).ok && bad2((s) => { s.leaf.nests[0].rooms[1].c[0] = 9; }) && bad2((s) => { s.leaf.queen = 5; }) && bad2((s) => { s.leaf = null; }) && bad2((s) => { s.colony.brood[0].at = 'L7'; }) && bad2((s) => { s.leaf.escort = ['ant-none']; }) && bad2((s) => { s.life.diary = [[2, 1, 1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 1, 1, 1]]; }), '有壞資料沒被擋下');
    const old = clone(leafSave('x280')); old.formatVersion = 5; delete old.leaf; delete old.life.diary; const p = prepareSave(old); expect(p.ok && p.migrated && p.save.leaf === null && p.save.life.diary.length === 0 && JSON.stringify(p.save.colony) === JSON.stringify(old.colony), p.errors.join());
  });
  // 拉葉子、閒著的工蟻、休息時不重疊（0.9.8）
  await t('拉葉子的工蟻真的咬著葉緣，把散落的葉子拖到牆邊；狩獵時繼續，停工就放手，不穿牆、不瞬移', async () => {
    const s = leafSave('x280'); const keep = new Set(s.colony.ants.filter((a) => a.caste === 'worker').slice(0, 120).map((a) => a.id)); s.colony.ants = s.colony.ants.filter((a) => a.caste === 'queen' || keep.has(a.id)); s.economy = Life.newEconomy(400); s.life.trips = []; expect(!Life.leafBlocks(s).length, Life.leafBlocks(s).join());
    Life.buyLeaf(s, T0); const D = detailOf(s.leaf.nests[0]); const g = sceneGeometry(sceneOf(s), s); const f = new NavField(g); f.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(g, s.colony.ants, { seed: 'haul', field: f }); const dir = new LeafDirector(s, sim); const L = dir.leaves; let far = 0; let drag = 0; let most = 0; let pen = 0; let empty = 0; const moved = new Set(); const start = new Map(s.colony.ants.map((a) => [a.id, [a.x, a.y]])); let jump = 0;
    for (let k = 1; k <= 150 * 30; k++) {
      sim.step(1 / 30); for (const a of s.colony.ants) { const p = start.get(a.id); jump = Math.max(jump, Math.hypot(a.x - p[0], a.y - p[1])); p[0] = a.x; p[1] = a.y; }
      if (k % 8 === 0) { s.leaf.nests[0].work += 100 / (240 * 30 / 8); dir.tick(T0 + k * 33); }
      if (k % 30 === 0) for (const q of L.jobs.values()) { if (q.s !== 'drag') continue; moved.add(q.j); most = Math.max(most, q.team.length); q.team.forEach((id, n) => { const a = s.colony.ants.find((x) => x.id === id); drag++; const m = 0.455 * a.size; const x = a.x + Math.cos(a.a) * m - q.pos.x; const y = a.y + Math.sin(a.a) * m - q.pos.y; const u = x * Math.cos(q.pos.a) + y * Math.sin(q.pos.a); const v = Math.abs(-x * Math.sin(q.pos.a) + y * Math.cos(q.pos.a)); far = Math.max(far, v - leafEdge(q.p, u, q.side)); if (sim.outsideParts(id).length) pen++; }); }
      if (k % 30 === 0) for (const a of s.colony.ants) { const tk = sim.taskOf(a.id); if (tk && /^leaf:(get|drag|hold|pull)/.test(tk.key) && !L.has(a.id)) empty++; }
      if (k % 900 === 0) await yieldUI();
    }
    expect(moved.size >= 5 && moved.size <= Object.keys(D.plan).length && most === 3 && drag > 60, `拖了 ${moved.size} 片、最多 ${most} 隻一起`); expect(far < 1.2 && pen === 0 && sim.stats.teleports === 0 && jump < 0.5 && empty === 0, `離葉緣 ${far.toFixed(2)} mm、穿牆 ${pen}、一步 ${jump.toFixed(2)} mm、空著嘴 ${empty}`);
    s.hunt = { roles: {} }; const on = L.size; dir.tick(T0 + 151e3); expect(L.size > 0 || !on, '狩獵時停工了'); s.hunt = null;
    s.colony.brood = s.colony.brood.filter((b) => b.stage !== 'larva'); dir.tick(T0 + 152e3); expect(L.size === 0 && [...sim.agents.values()].every((ag) => !ag.hold), '停工時沒有放手'); nests.push(`拖過 ${moved.size} 片葉子`);
  });
  await t('閒著的工蟻有事做：約一半在忙；被叫去覓食、搬家時馬上放手；休息時不疊在一起', async () => {
    const s = leafSave('x280'); s.life.trips = []; s.feeders = clone(base.feeders); duoF.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(duoG, s.colony.ants, { seed: 'chores', field: duoF }); new NestDirector(s, sim); const C = new ChoreDirector(s, sim); const kinds = new Set(); let pen = 0; let busy = 0; let n = 0; let over = 0; let still = 0;
    for (let k = 1; k <= 200 * 30; k++) {
      sim.step(1 / 30); if (k % 8 === 0) C.tick(sceneOf(s));
      if (k > 100 * 30 && k % 300 === 0) { for (const a of s.colony.ants) { const tk = sim.taskOf(a.id); if (tk) { busy++; kinds.add(tk.key.split(':')[1]); expect(choreText(tk.key, (C.of.get(a.id) || {}).stage), `沒有說明：${tk.key}`); } n++; if (sim.outsideParts(a.id).length) pen++; const ag = sim.agents.get(a.id); if (a.caste === 'worker' && ag.mode === 'idle' && !tk) { still++; if (sim.gapAt(ag, a.x, a.y, a.a, ag.g) < -0.3) over++; } } }
      if (k % 900 === 0) await yieldUI();
    }
    const share = busy / n; expect(share > 0.36 && share < 0.58 && kinds.size >= 5 && pen === 0 && sim.stats.teleports === 0, `${Math.round(share * 100)}%、${[...kinds].join()}、穿牆 ${pen}`); expect(over / still < 0.1, `休息的 ${still} 次裡有 ${over} 次疊著`);
    const j = C.jobs.find((q) => q.kind === 'feed'); const id = j.ids[1]; sim.setTask(id, ...duoG.home, 'sugar:out'); C.tick(sceneOf(s)); expect(!C.jobs.includes(j) && sim.taskOf(id).key === 'sugar:out' && !(sim.taskOf(j.ids[0]) || { key: '' }).key.startsWith('chore'), '叫不走'); s.move = {}; C.tick(sceneOf(s)); expect(!C.jobs.length && ![...sim.agents.values()].some((ag) => ag.task && ag.task.key.startsWith('chore')), '搬家時沒有放手');
    nests.push(`有事做 ${Math.round(share * 100)}%，休息時重疊 ${Math.round(over / still * 100)}%`);
  });
  // 好幾座巢（0.10.8）
  await t('四個方向、兩種巢的配置都排得下；相鄰的兩座接得起短管，蟻后每一間都走得到', async () => {
    const need = bodyPlan({ size: 11, caste: 'queen' }).pathRadius + ANT_MOTION.margin; let doors = 0; let far = 0;
    for (let k = 0; k < 6; k++) {
      const kinds = ['open', 'dark', 'open', 'open']; const nests = ['s', 'e', 'w', 'n'].map((side, i) => { const L = planLeaf(`m${k}-${i}`, side, kinds[i]); const B = LEAF_BOX[side]; expect(L.rooms.every((q) => q.c[0] - q.rx > B.x0 && q.c[0] + q.rx < B.x1 && q.c[1] - q.ry > B.y0 && q.c[1] + q.ry < B.y1), `${side} 超出盒子`); return { id: 'leaf-' + (i + 1), kind: kinds[i], side, home: side, ...L, sig: `m${k}${i}`, built: L.rooms.length, site: false, floor: false, work: 0, out: null, seen: null }; });
      const s = makeSandboxSave('w20', T0); s.leaf = { nests, doors: [], on: null, queen: 0, next: null, go: false, escort: [], meat: 0 }; s.colony.nest = { type: 'leaf', id: 'leaf-1' }; Life.arrangeDoors(s.leaf); doors += openDoors(s.leaf).length;
      const g = sceneGeometry(sceneOf(s), s); const f = new NavField(g); expect(new Set(g.regions.map((q) => q.id)).size === g.regions.length, '區域代號重複');
      nests.forEach((q, n) => q.rooms.forEach((m, i) => { const d = routeLength(f, 389, 58, m.c[0], m.c[1], need); expect(d > 0, `第 ${k} 組 ${q.side} 第 ${i + 1} 間走不到`); far = Math.max(far, d); }));
      for (const d of openDoors(s.leaf)) { const p = roomAt(s.leaf, d.a).c; const q = roomAt(s.leaf, d.b).c; const straight = Math.hypot(p[0] - q[0], p[1] - q[1]); const len = routeLength(f, p[0], p[1], q[0], q[1], need); expect(len > 0 && len < straight * 1.7 + 30, `短管沒有比較近：${len}／${straight}`); }
      await yieldUI();
    }
    expect(doors >= 22, `24 個相鄰的位置只接起 ${doors} 個`); nests.push(`打通 ${doors}／24，最遠的房間 ${far.toFixed(0)} mm`);
  });
  await t('買第二座：要先全群住進來、縫好 4 間；四邊各一座；蟻后巢只有一座；扣款正確', () => {
    const early = leafSave('n3'); early.economy = Life.newEconomy(2000); expect(Life.leafBlocks(early, 'dark').join().includes('再縫 1 間'), Life.leafBlocks(early, 'dark').join());
    const s = leafSave('b0'); s.economy = Life.newEconomy(2000); expect(Life.freeSides(s).join() === 'n,w,e' && !Life.buyLeaf(s, T0, { kind: 'dark', side: 's' }), '同一側可以擺兩座');
    expect(Life.buyLeaf(s, T0, { kind: 'dark', side: 'e' }) && s.economy.coins === 1700 && s.leaf.on === 1 && s.leaf.doors.length === 1 && validateSave(s).ok, validateSave(s).errors.join());
    expect(Life.leafBlocks(s, 'dark').join() === '已經有蟻后巢了' && Life.leafBlocks(s).join().includes('還沒縫好第一間'), Life.leafBlocks(s).join()); Object.assign(s.leaf.nests[1], { built: 1, site: false, floor: false, work: 0 }); s.leaf.on = null;
    expect(Life.buyLeaf(s, T0, { side: 'w' }) && Object.assign(s.leaf.nests[2], { built: 1, site: false, floor: false }) && Life.buyLeaf(s, T0, { side: 'n' }) && s.economy.coins === 1220 && balanced(s) && validateSave(s).ok, validateSave(s).errors.join()); Object.assign(s.leaf.nests[3], { built: 1, floor: false, site: false });
    expect(Life.leafBlocks(s).join() === '四個方向都擺滿了', Life.leafBlocks(s).join()); expect(new Set(s.leaf.nests.map((q) => JSON.stringify(q.rooms))).size === 4, '有兩座長得一樣');
    const two = leafSave('w20'); expect(Life.freeSides(two).join() === 'n,e,s' && leafSave('x60') && Life.freeSides(leafSave('x60')).join() === 'n,w,s', Life.freeSides(two).join());
  });
  const runMany = async (s0, secs, { until = null, at = {}, reopen = 0 } = {}) => {
    // 照遊戲的做法跑好幾座巢：移動、縫葉子、結算、換場景、中途重開
    let s = s0; const o = { pen: 0, teleports: 0, repairs: 0, log: [] }; let geom; let field; let sim; let dir; let ch; let scene; const ids = s.colony.ants.map((a) => a.id);
    const set = () => { scene = sceneOf(s); geom = sceneGeometry(scene, s); field = new NavField(geom); field.setObstacles(dishObstacles(s.feeders)); if (sim) { const n = sim.stats.repairs; sim.setScene(geom, field); if (sim.stats.repairs > n) o.log.push(`${scene.slice(0, 40)} 挪動 ${sim.stats.repairs - n} 隻`); dir.refresh(true); } };
    const open = () => { if (sim) { o.teleports += sim.stats.teleports; o.repairs += sim.stats.repairs; } sim = null; tidyFloor(s); set(); sim = new AntSim(geom, s.colony.ants, { seed: 'many', field }); dir = new LeafDirector(s, sim); ch = new ChoreDirector(s, sim); };
    open();
    for (let k = 1; k <= secs * 30; k++) {
      sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30);
      if (k % 30 === 0) { s.colony.store.sugar = s.colony.store.water = 200; Life.settle(s, now); Life.markActive(s, now); if (sim.ants !== s.colony.ants || sim.agents.size !== s.colony.ants.length) sim.setAnts(s.colony.ants); for (const a of s.colony.ants) if (sim.outsideQuick(a.id).length) o.pen++; if (at[k / 30]) { at[k / 30](s, now); if (sceneOf(s) !== scene) set(); } }
      if (k % 8 === 0) { const r = dir.tick(now); if (r.room) o.log.push(`${r.room.s}${r.room.i}`); if (r.stored !== undefined) { o.log.push('stored'); o.stored = k / 30; } if (sceneOf(s) !== scene) set(); ch.tick(scene); }
      if (reopen && k % (reopen * 30) === 0) { const p = prepareSave(clone(s)); expect(p.ok, `第 ${k / 30} 秒的存檔無效：${p.errors.join('；')}`); s = p.save; open(); }
      if (until && until(s, o)) { o.done = k / 30; break; }
      if (k % 900 === 0) await yieldUI();
    }
    o.teleports += sim.stats.teleports; o.repairs += sim.stats.repairs; expect(ids.every((id) => s.colony.ants.some((a) => a.id === id)), '有螞蟻不見了'); return { ...o, save: s, sim, geom };
  };
  for (const reopen of [0, 9]) await t(`蟻后巢第一間縫好：蟻后由短管走過去，卵跟著搬；幼蟲室縫好後幼蟲也過去${reopen ? `（每 ${reopen} 秒關掉重開）` : ''}`, async () => {
    const s0 = makeSandboxSave('b1', T0); const r = await runMany(s0, 330, { reopen, at: reopen ? {} : { 200: (s) => { const q = s.leaf.nests[1]; if (q.site) q.work = 1e4; } }, until: (s) => isDark(s.leaf, s.leaf.queen) && s.leaf.next === null && (reopen || s.colony.brood.filter((b) => b.stage === 'larva').every((b) => b.at === 'L21')) });
    const s = r.save; const q = s.colony.ants.find((a) => a.caste === 'queen'); expect(r.done && isDark(s.leaf, s.leaf.queen) && nestAtPoint(s.leaf, q.x, q.y).n === 1 && s.colony.brood.filter((b) => b.stage === 'egg').some((b) => b.at === 'L' + s.leaf.queen), `${r.log.join()}；蟻后在 ${s.leaf.queen}`);
    expect(r.pen === 0 && r.teleports === 0 && r.repairs === 0 && validateSave(s).ok, `穿牆 ${r.pen}、瞬移 ${r.teleports}、修正 ${r.repairs}；${r.log.join()}`); nests.push(`搬進蟻后巢${reopen ? '（重開）' : ''} ${Math.round(r.done)} 秒`);
  });
  await t('收進倉庫：裡面的先搬到別座、都空了才收；擺到對面形狀不變、不用再付錢；住不下時不能收', async () => {
    const s0 = makeSandboxSave('b4', T0); const cap = leafCap(s0.leaf); const w = Life.counts(s0).workers; expect(Life.storeBlocks(s0, 0).join().includes('只住得下') === (cap - 323 < w), Life.storeBlocks(s0, 0).join()); expect(!Life.storeBlocks(s0, 3).length, Life.storeBlocks(s0, 3).join());
    const coins = s0.economy.coins; const rooms = JSON.stringify(s0.leaf.nests[3].rooms.map((q) => [q.rx, q.ry]));
    const r = await runMany(s0, 260, { at: { 3: (s, now) => Life.storeNest(s, 3, now) }, until: (s, o) => o.stored }); const s = r.save; expect(r.stored && s.leaf.nests[3].side === null && placed(s.leaf).length === 3 && r.repairs === 0 && r.pen === 0 && r.teleports === 0 && validateSave(s).ok, `${r.log.join()}；修正 ${r.repairs}、穿牆 ${r.pen}；${validateSave(s).errors.join()}`);
    expect(Life.placeSides(s, 3).join() === 'n' && Life.placeNest(s, 3, 'n', T0 + 3e5) && s.leaf.nests[3].built === 3 && validateSave(s).ok, '擺不回來');
    const a = leafSave('b0'); a.economy = Life.newEconomy(3000); Life.buyLeaf(a, T0, { side: 'w' }); Object.assign(a.leaf.nests[1], { built: 2, site: false, floor: false }); a.leaf.on = null; Life.finishStore(a, 1, T0); expect(Life.placeSides(a, 1).join() === 'w,e' && Life.placeNest(a, 1, 'e', T0) && a.leaf.nests[1].side === 'e' && a.leaf.nests[1].built === 2 && validateSave(a).ok, validateSave(a).errors.join());
    const g = sceneGeometry(sceneOf(a), a); const f = new NavField(g); expect(a.leaf.nests[1].rooms.slice(0, 2).every((q) => routeLength(f, 389, 58, q.c[0], q.c[1], 2.3) > 0), '換到對面後走不進去'); expect(s.economy.coins >= coins && JSON.stringify(s.leaf.nests[3].rooms.map((q) => [q.rx, q.ry])) === rooms, '大小變了'); nests.push(`收進倉庫 ${Math.round(r.stored)} 秒`);
  });
  await t('四邊都接了巢：擋到出入口的盤子會移到旁邊，兩個盤子都走得到，沒擋到的不動', () => {
    const s = makeSandboxSave('b4', T0); const sc = sceneOf(s); const g = sceneGeometry(sc, s); const f = new NavField(g); const gates = [[389, 26], [389, 92], [348, 43], [430, 58]];
    for (const [x, y] of gates) for (const k of ['sugar', 'water']) { const from = { sugar: { x: 366, y: 70, dist: 1 }, water: { x: 410, y: 76, dist: 1 }, [k]: { x, y, dist: 1 } }; const q = freeFeeders(from, sc, s.colony.ants); expect(q && !freeFeeders(q, sc) && !blocksGate(q[k].x, q[k].y, sc), `${k} ${x},${y} 沒有移開`); f.setObstacles(dishObstacles(q)); for (const w of ['sugar', 'water']) expect(routeLength(f, ...g.home, q[w].x, q[w].y, 2) > 0, `${k} ${x},${y} 之後 ${w} 走不到`); }
    expect(freeFeeders(freeFeeders(Life.defaultFeeders(), sc) || Life.defaultFeeders(), sc) === null && freeFeeders(Life.defaultFeeders(), 'tube') === null, '沒擋到也移動了');
  });
  await t('v6（0.9.8）的存檔升級：第一座葉巢、蟻后的房間、卵和幼蟲的位置都不變', () => {
    const s = clone(leafSave('n3')); const q = s.leaf.nests[0]; const v6 = clone(s); v6.formatVersion = 6; v6.leaf = { id: q.id, boughtAt: q.boughtAt, side: q.side, rooms: q.rooms, pipes: q.pipes, sig: q.sig, built: q.built, site: q.site, work: q.work, floor: q.floor, seen: q.seen, queen: 0, next: null, go: false, escort: [], meat: 0 };
    const p = prepareSave(v6); expect(p.ok && p.migrated && p.save.formatVersion === FORMAT_VERSION && JSON.stringify(p.save.leaf) === JSON.stringify(s.leaf) && JSON.stringify(p.save.colony) === JSON.stringify(s.colony), p.errors.join() || JSON.stringify(p.save.leaf).slice(0, 300));
  });
  // 垃圾堆和屍體（0.11.13）
  await t('羽化留下空繭、吃掉獵物留下外殼、死亡留下屍體；一次結算和分段結算完全相同，離開時自動堆好', () => {
    const make = () => { const s = makeSandboxSave('c1', T0); s.refuse = newRefuse(); s.colony.store.protein = 30; s.colony.store.sugar = s.colony.store.water = 400; s.food.sugarWater = s.food.water = 90; for (const b of s.colony.brood) if (b.stage !== 'pupa') Object.assign(b, { stage: 'larva', dur: 1e6 }); return s; };
    const a = make(); const b = clone(a); Life.settle(a, T0 + 5 * 3600e3); for (let k = 1; k <= 50; k++) Life.settle(b, T0 + k * 360e3);
    expect(JSON.stringify(a.refuse) === JSON.stringify(b.refuse) && JSON.stringify(a.colony) === JSON.stringify(b.colony), '分段結算不同'); const c = wasteCount(a);
    expect(c.cocoon + a.refuse.items.filter((w) => w.k === 'cocoon' && w.n === null).length === a.life.stats.eclosed && a.life.stats.eclosed > 0 && c.husk > 0, `${JSON.stringify(c)}，羽化 ${a.life.stats.eclosed}`); expect(a.refuse.items.filter((w) => w.n === null).every((w) => T0 + 5 * 3600e3 - w.t < 700e3), '還有舊的沒堆好'); expect(validateSave(a).ok, validateSave(a).errors.join());
    const w = a.colony.ants.find((q) => q.caste === 'worker'); const at = [w.x, w.y]; Life.removeWorker(a, w.id, T0, false); const d = a.refuse.items.at(-1); expect(d.k === 'ant' && Math.hypot(d.x - at[0], d.y - at[1]) < 0.02 && d.L === w.size && validateSave(a).ok, '屍體的位置不對');
  });
  await t('垃圾堆離出入口和盤子夠遠；最多 70 件，再多不會變大；清理後歸零，還沒搬的留著', () => {
    for (const k of ['w20', 'x60', 'n3', 'b0', 'b1', 'b4', 'c1']) { const s = makeSandboxSave(k, T0); s.refuse.at = null; ensurePlace(s); const [x, y] = s.refuse.at; expect(!blocksGate(x, y, sceneOf(s)) && ['sugar', 'water'].every((d) => Math.hypot(s.feeders[d].x - x, s.feeders[d].y - y) > DISH.r + 8), `${k}：${x},${y}`); expect(!ensurePlace(s), '位置一直換'); }
    const s = makeSandboxSave('c1', T0); for (let i = 0; i < 400; i++) addWaste(s, ['cocoon', 'husk', 'ant'][i % 3], 390, 60, T0, i % 3 === 2 ? { L: 6.5 } : {}); expect(piled(s).length === REFUSE.max && s.refuse.items.length <= REFUSE.max + REFUSE.loose && validateSave(s).ok, `${piled(s).length}／${s.refuse.items.length}；${validateSave(s).errors.join()}`);
    const O = WORLD.outworld; expect(piled(s).every((w) => w.x > O.x0 + 2 && w.x < O.x1 - 2 && w.y > O.y0 + 2 && w.y < O.y1 - 2) && Life.needs(s).some((q) => q.key === 'waste'), '超出盒子或沒有提醒'); expect(cleanShare(s) === 0, `滿了清潔度還有 ${cleanShare(s)}`);
    const rest = s.refuse.items.length - REFUSE.max; expect(cleanPile(s).length === REFUSE.max && wasteCount(s).all === 0 && cleanShare(s) === 1 && s.refuse.items.length === rest && !Life.needs(s).some((q) => q.key === 'waste') && validateSave(s).ok, '清理後數量不對');
  });
  for (const [kind, reopen] of [['c1', 0], ['c1', 11], ['w20', 0], ['x60', 0]]) await t(`工蟻把空繭、獵物殼和屍體搬到角落：${{ c1: '葉巢和蟻后巢', w20: '試管', x60: '壓克力巢' }[kind]}${reopen ? `，每 ${reopen} 秒關掉重開` : ''}`, async () => {
    let s = makeSandboxSave(kind, T0); if (kind !== 'c1') s.colony.ants.filter((a) => a.caste === 'worker').slice(0, 6).forEach((a, i) => addWaste(s, ['cocoon', 'husk', 'ant'][i % 3], a.x, a.y, T0 - 3600e3 + i, i % 3 === 2 ? { L: 6.6 } : {}));
    const want = s.refuse.items.map((w) => w.id); let sim; let bin; let ch; let geom; let pen = 0; let rep = 0; let tele = 0; let done = 0;
    const open = () => { if (sim) { rep += sim.stats.repairs; tele += sim.stats.teleports; } geom = sceneGeometry(sceneOf(s), s); const field = new NavField(geom); field.setObstacles(dishObstacles(s.feeders)); sim = new AntSim(geom, s.colony.ants, { seed: 'waste', field }); bin = new RefuseDirector(s, sim); ch = new ChoreDirector(s, sim); };
    open(); for (let k = 1; k <= 320 * 30; k++) {
      sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30); if (k % 30 === 0) for (const a of s.colony.ants) if (sim.outsideQuick(a.id).length) pen++;
      if (k % 8 === 0) { ch.tick(sceneOf(s)); bin.tick(now); if (s.refuse.items.every((w) => w.n !== null)) { done = k / 30; break; } }
      if (reopen && k % (reopen * 30) === 0) { const p = prepareSave(clone(s)); expect(p.ok, p.errors.join('；')); s = p.save; open(); }
      if (k % 900 === 0) await yieldUI();
    }
    rep += sim.stats.repairs; tele += sim.stats.teleports; expect(done && want.every((id) => s.refuse.items.some((w) => w.id === id && w.n !== null)) && new Set(s.refuse.items.map((w) => w.n)).size === s.refuse.items.length, `還有 ${s.refuse.items.filter((w) => w.n === null).map((w) => w.k).join()} 沒搬完`); expect(pen === 0 && rep === 0 && tele === 0, `穿牆 ${pen}、修正 ${rep}、瞬移 ${tele}`); nests.push(`搬完 ${Math.round(done)} 秒`);
  });
  await t('狩獵只叫閒著的工蟻：正在縫巢的繼續縫，照樣抓得到、搬回 12 份', async () => {
    const s = makeSandboxSave('b1', T0); const geom = sceneGeometry(sceneOf(s), s); const field = new NavField(geom); field.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(geom, s.colony.ants, { seed: 'spare', field }); const dir = new LeafDirector(s, sim); const ch = new ChoreDirector(s, sim); let H = null; let took = 0; let least = 99; let start = 0; let k = 0;
    for (k = 1; k <= 30 * 330; k++) {
      sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30); if (k % 30 === 0) s.leaf.nests[s.leaf.on].work = 20;      // 停在縫到一半，不換場景
      const crew = new Set([...dir.weave.keys(), ...dir.leaves.ids()]);
      if (!H && k > 30 * 30 && crew.size >= 8) { for (let i = 0; i < 40 && !s.hunt; i++) { const q = layPrey(s.feeders, 362 + i * 2, 46 + i); if (q) Life.placePrey(s, q, now); } expect(s.hunt, '放不進麵包蟲'); H = new HuntDirector(s, sim, geom); start = k; }
      if (H) { const was = new Set(Object.keys(s.hunt.roles)); H.step(1 / 30, now); if (!s.hunt) break; for (const id of Object.keys(s.hunt.roles)) if (!was.has(id) && crew.has(id)) took++; }
      if (k % 8 === 0) { dir.tick(now); ch.tick(sceneOf(s)); if (start && k > start + 60) least = Math.min(least, dir.weave.size + [...dir.leaves.ids()].length); } if (k % 900 === 0) await yieldUI();
    }
    const h = s.life.stats.hunts; expect(h.won === 1 && h.meat === 12, `狩獵 ${JSON.stringify(h)}`); expect(took === 0 && least >= 4, `叫走 ${took} 隻縫巢的、最少剩 ${least} 隻在縫`); nests.push(`狩獵時縫巢的最少 ${least} 隻，${Math.round((k - start) / 30)} 秒抓完`);
  });
  await t('糖水和水：盤子空了但巢裡還有就不提醒，加起來撐不到一小時才提醒；190 隻加滿後撐 7 小時以上', () => {
    const s = makeSandboxSave('b4', T0); const q = s.colony.ants[0]; s.colony.ants = [q, ...s.colony.ants.slice(1, 191)]; s.life.layAcc = -1e9; s.food.sugarWater = s.food.water = Life.dishCap(s); s.colony.store.sugar = s.colony.store.water = 0; const cap = Life.dishCap(s); expect(cap === 380, `盤子 ${cap}`);
    const has = (k) => Life.needs(s).some((n) => n.key === k + '-dish'); expect(!has('sugar') && !has('water'), '滿的也提醒'); expect(Life.supplyInfo(s, 'sugar').share === 1 && Life.supplyInfo(s, 'water').share === 1, '盤子滿了，進度條沒有到底'); s.food.sugarWater = 0; s.colony.store.sugar = 150; expect(!has('sugar') && Life.supplyInfo(s, 'sugar').hours > 2, '巢裡還有就提醒'); s.colony.store.sugar = 20; expect(has('sugar') && !has('water'), '快斷糧沒有提醒');
    s.food.sugarWater = cap; s.colony.store.sugar = 0; let h = 0; for (let k = 1; k <= 6 * 60 * 20 && !h; k++) { Life.settle(s, T0 + k * 10e3); Life.markActive(s, T0 + k * 10e3); if (s.food.sugarWater + s.colony.store.sugar <= 0.01) h = k / 360; } expect(h > 7 && h < 12, `只撐 ${h.toFixed(1)} 小時`);
  });
  await t('v7（0.10.8）的存檔升級：螞蟻、巢、金幣都不變，垃圾堆從零開始', () => {
    const s = makeSandboxSave('b4', T0); const old = clone(s); old.formatVersion = 7; delete old.refuse; const p = prepareSave(old); expect(p.ok && p.migrated && p.save.formatVersion === FORMAT_VERSION && JSON.stringify(p.save.colony) === JSON.stringify(s.colony) && JSON.stringify(p.save.leaf) === JSON.stringify(s.leaf) && p.save.refuse.items.length === 0, p.errors.join());
    for (const f of [(q) => { q.refuse = null; }, (q) => { q.refuse.items.push({ id: 'w1', k: 'x', x: 1, y: 1, r: 0, t: 0, n: null }); }, (q) => { q.refuse.items.push({ id: 'w1', k: 'husk', x: 1, y: NaN, r: 0, t: 0, n: null }); }]) { const q = clone(s); f(q); expect(!validateSave(q).ok, '壞掉的垃圾堆資料沒有被擋下'); }
  });
  await t('每天記一筆數量：一次結算和分段結算相同；兩年後不再變大', () => {
    const a = leafSave('w20'); const b = clone(a); const D = 86400e3; Life.settle(a, T0 + 5 * D); for (let k = 1; k <= 60; k++) Life.settle(b, T0 + k * D / 12); expect(a.life.diary.length === 5 && JSON.stringify(a.life.diary) === JSON.stringify(b.life.diary) && a.life.diary[0][0] === 1, JSON.stringify(a.life.diary));
    const c = leafSave('w20'); c.life.diary = Array.from({ length: 730 }, (_, i) => [i + 1, 1, 1, 1, 1, 1, 1, 1]); c.life.tick = 730 * 8640; c.life.origin = T0 - 730 * D; Life.settle(c, T0 + 3 * D); expect(c.life.diary.length === 730 && c.life.diary.at(-1)[0] === 733 && validateSave(c).ok, `${c.life.diary.length} 筆、最後第 ${c.life.diary.at(-1)[0]} 天`);
  });

  // 大餵食區、造景和外側的巢（0.12.14）
  const load = (s, seed = 'yard') => { const geom = sceneGeometry(sceneOf(s), s); const field = new NavField(geom); field.setObstacles(dishObstacles(s.feeders)); return { geom, field, sim: new AntSim(geom, s.colony.ants, { seed, field }) }; };
  // 找一塊放得下麵包蟲的平地；找一塊離什麼都夠遠的空地
  const spot = (f) => { const O = WORLD.outworld; for (let v = 20; v < YARD.h - 14; v += 6) for (let u = 16; u < YARD.w - 14; u += 6) if ([[0, 0], [9, 0], [-9, 0], [0, 9], [0, -9]].every(([a, b]) => preyFree(f, O.x0 + u + a, O.y0 + v + b))) { const q = layPrey(f, O.x0 + u, O.y0 + v); if (q) return q; } return null; };
  const clear = (s, r) => { const O = WORLD.outworld; for (let v = 14; v < YARD.h - 12; v += 3) for (let u = 14; u < YARD.w - 12; u += 3) if (flatAt(O.x0 + u, O.y0 + v, r) && Math.hypot(O.x0 + u - s.feeders.water.x, O.y0 + v - s.feeders.water.y) > 30) return [O.x0 + u, O.y0 + v]; return null; };
  const away = (s, geom, field, x, y) => routeLength(field, ...geom.home, x, y, bodyPlan({ size: 6.8, caste: 'worker' }).pathRadius + 0.15);
  await t('買大餵食區：扣款正確，四座巢、已打通的短管、螞蟻都一起移過去，存檔通得過檢查', () => {
    useYard(null); const box0 = clone(LEAF_BOX); const out0 = clone(WORLD.outworld);
    for (const seed of [1, 2, 3, 4]) {
      const s = makeSandboxSave('b4', T0); s.colonyId = `col-00000000-0000-4000-8000-0000000000b${seed}`; const c0 = s.economy.coins; const doors = clone(s.leaf.doors); const rooms = clone(s.leaf.nests.map((q) => q.rooms)); const n = s.colony.ants.length; const props = PROPS.slice(0, seed + 1);
      const cost = YARD.price + props.reduce((k, q) => k + YARD.props[q].price, 0); expect(yardPrice(null, props) === cost && Life.buyYard(s, T0, { floor: FLOORS[seed - 1], props }), Life.yardBlocks(s, props).join()); expect(s.economy.coins === c0 - cost && s.colony.ants.length === n, `花了 ${c0 - s.economy.coins}`);
      const v = validateSave(s); expect(v.ok, v.errors.join('；')); useYard(s); const O = WORLD.outworld; expect(O.x1 - O.x0 === YARD.w && O.y1 - O.y0 === YARD.h, '大小不對');
      s.leaf.nests.forEach((q, i) => { const B = LEAF_BOX[q.side]; const A = box0[q.side]; q.rooms.forEach((r, k) => expect(Math.abs(r.c[0] - B.x0 - (rooms[i][k].c[0] - A.x0)) < 0.06 && Math.abs(r.c[1] - B.y0 - (rooms[i][k].c[1] - A.y0)) < 0.06, '房間和盒子沒有一起移')); });
      expect(s.leaf.doors.length === doors.length && s.leaf.doors.every((d, i) => d.a === doors[i].a && d.b === doors[i].b), '短管少了'); const { geom, field, sim } = load(s);
      expect(sim.stats.repairs < 12 && s.colony.ants.every((a) => sim.outsideParts(a.id).length === 0), `挪動 ${sim.stats.repairs} 隻`); for (const d of openDoors(s.leaf)) { const p = roomAt(s.leaf, d.a).c; const q = roomAt(s.leaf, d.b).c; expect(routeLength(field, ...p, ...q, 1.5) < 330, '短管走不通'); }
      for (const { nest, n: k } of placed(s.leaf)) expect(away(s, geom, field, ...roomAt(s.leaf, k * SLOT).c), `走不到${nest.side}`);
      expect(!Life.buyYard(s, T0, { floor: s.yard.floor, props }), '一樣的也扣款'); const c1 = s.economy.coins; const all = Life.buyYard(s, T0, { floor: FLOORS[seed % 5], props: PROPS, seed: 'redo' + seed }); expect(all && c1 - s.economy.coins === YARD.redo + PROPS.slice(seed + 1).reduce((k, q) => k + YARD.props[q].price, 0) && validateSave(s).ok, '重新佈置的價錢不對');
    }
    useYard(null); expect(JSON.stringify(box0) === JSON.stringify(LEAF_BOX) && JSON.stringify(out0) === JSON.stringify(WORLD.outworld) && theYard() === null, '沒有換回原本的擺法');
  });
  await t('不能買的時候不扣款；檢查別份存檔不會改到正在玩的擺法；壞掉的餵食區資料擋得下來', () => {
    const s = makeSandboxSave('y0', T0); for (const f of [(q) => { q.colony.nest = { type: 'test-tube', id: 'test-tube-1' }; }, (q) => { q.life.vacation = { since: T0 }; }, (q) => { q.hunt = {}; }, (q) => { q.economy.coins = YARD.price - 1; }, (q) => { q.leaf.nests[0].out = T0; }]) { const q = clone(s); f(q); const c = q.economy.coins; expect(Life.yardBlocks(q).length && !Life.buyYard(q, T0, { floor: 'sand', props: [] }) && q.economy.coins === c && q.yard === null, '不該買得到'); }
    const y = makeSandboxSave('y1', T0); useYard(y); const O = clone(WORLD.outworld); expect(validateSave(s).ok && JSON.stringify(O) === JSON.stringify(WORLD.outworld) && theYard() === y.yard, '擺法被換掉了');
    for (const f of [(q) => { q.yard = { floor: 'x', props: [] }; }, (q) => { q.yard.props = ['hill', 'hill']; }, (q) => { delete q.yard; }, (q) => { q.feeders.sugar.x = O.x0 + q.yard.at.hill.c[0]; q.feeders.sugar.y = O.y0 + q.yard.at.hill.c[1]; }, (q) => { q.yard.at.pond = [500, 1]; }, (q) => { delete q.yard.at; }, (q) => { q.feeders.sugar.k = 'pond'; }]) { const q = clone(y); f(q); expect(!validateSave(q).ok, '壞掉的資料沒有被擋下'); }
    const p = prepareSave(clone(y)); expect(p.ok && JSON.stringify(p.save) === JSON.stringify(y), p.errors.join()); useYard(null);
  });
  await t('地形：中間高、外面低，每一窩不同；上坡變慢、平地不變；山上、石頭和水池旁邊放不了盤子和麵包蟲', () => {
    const shape = []; for (const seed of ['a1', 'b2', 'c3', 'd4', 'e5']) {
      const yard = newYard('grass', PROPS, seed, T0, 0); const P = yard.at; useYard({ yard }); const O = WORLD.outworld; const [cx, cy] = [O.x0 + P.hill.c[0], O.y0 + P.hill.c[1]]; const top = heightAt(cx, cy); expect(top > 11 && top < 24 && heightAt(O.x0 + 2, O.y0 + 2) === 0 && heightAt(O.x0 + P.bowl[0], O.y0 + P.bowl[1]) === 0, `山頂 ${top}`); shape.push(heightAt(cx + 20, cy + 6).toFixed(2));
      let slow = 1; let flip = 0; let far = 0; for (let k = 0; k < 400; k++) { const x = O.x0 + 5 + (k * 37.3) % (YARD.w - 10); const y = O.y0 + 5 + (k * 53.7) % (YARD.h - 10); const a = k; const v = paceAt(x, y, a); slow = Math.min(slow, v); expect(v >= YARD.minPace && v <= 1, `速度 ${v}`); const [dx, dy] = gradAt(x, y); if (Math.hypot(dx, dy) > 0.5) { const t1 = Math.atan2(dy, dx); if (paceAt(x, y, t1) > paceAt(x, y, t1 + Math.PI)) flip++; } const g = groundAt(x, y - liftAt(x, y)); if (Math.abs(g[1] - y) > 1.5) far++; }
      for (const [u, v] of [P.bowl, P.pond, ...P.stones]) expect(paceAt(O.x0 + u, O.y0 + v, u) === 1, '平地也變慢');
      expect(slow < 0.75 && flip === 0, `最慢 ${slow}、上下坡相反 ${flip}`); expect(far < 12, `點的位置對不回地面 ${far}`); const f = { sugar: { x: O.x0 + P.bowl[0], y: O.y0 + P.bowl[1], k: 'bowl' }, water: { x: O.x0 + P.pond[0], y: O.y0 + P.pond[1], k: 'pond' } };
      expect(!flatAt(cx, cy) && !preyFree(f, cx + 8, cy) && !preyFree(f, f.water.x + 12, f.water.y) && !preyFree(f, O.x0 + (P.log.a[0] + P.log.b[0]) / 2, O.y0 + (P.log.a[1] + P.log.b[1]) / 2) && !flatAt(O.x0 + P.stones[0][0], O.y0 + P.stones[0][1]) && spot(f), '可以放的地方不對');
    }
    expect(new Set(shape).size === shape.length, '每一窩的山都一樣'); useYard(null);
  });
  await t('造景的位置每次隨機：抽 120 座都不一樣，不擋出入口、不互相重疊；四個方向都走得到糖水碗和水池，也放得下麵包蟲和垃圾堆', async () => {
    const seen = new Set(); let near = 99; let far = 0; const doors = [[0, 19], [121, 0], [45, 132], [166, 98]];
    for (let i = 0; i < 120; i++) {
      const yard = newYard('sand', PROPS, 'mix' + i, T0, 0); const P = yard.at; seen.add(JSON.stringify([P.hill.c, P.pond, P.bowl, P.log])); expect(JSON.stringify(newYard('grass', PROPS, 'mix' + i, T0, 0).at) === JSON.stringify(P), '同一個編號排出來不同'); expect(validYard(yard), '新的造景通不過檢查');
      const round = [[...P.pond, 15.2], [...P.bowl, 7.6], ...P.stones, ...P.shrubs, ...P.piles, ...P.plants.map(([u, v, r]) => [u, v, r * 0.55])]; round.slice(2).forEach((q) => expect(woodAt(woodsOf(yard), q[0], q[1])[0] > q[2], `${i} 和枯木疊在一起`)); round.forEach((a, k) => { expect(a[0] - a[2] > 0 && a[0] + a[2] < YARD.w && a[1] - a[2] > 0 && a[1] + a[2] < YARD.h, `${i} 超出盒子`); for (const d of doors) near = Math.min(near, Math.hypot(a[0] - d[0], a[1] - d[1]) - a[2]); for (const b of round.slice(k + 1)) expect(Math.hypot(a[0] - b[0], a[1] - b[1]) > a[2] + b[2], `${i} 疊在一起`); });
      if (i % 10) continue;
      // 每十座實際走一次：四座巢都接上時
      const s = makeSandboxSave('b4', T0); s.economy.coins = 9000; expect(Life.buyYard(s, T0, { floor: 'gravel', props: PROPS, seed: 'mix' + i }), '買不到'); const { geom, field, sim } = load(s); const O = WORLD.outworld; const need = bodyPlan({ size: 7.4, caste: 'worker' }).pathRadius + 0.15; expect(s.colony.ants.every((a) => sim.outsideParts(a.id).length === 0) && validateSave(s).ok, validateSave(s).errors.join());
      for (const [u, v] of doors) for (const [q, r] of [[P.bowl, 11], [P.pond, 19]]) { const from = [O.x0 + Math.min(YARD.w - 8, Math.max(8, u)), O.y0 + Math.min(YARD.h - 8, Math.max(8, v))]; let best = null; for (let k = 0; k < 8 && !best; k++) best = routeLength(field, ...from, O.x0 + q[0] + Math.cos(k * 0.785) * r, O.y0 + q[1] + Math.sin(k * 0.785) * r, need); expect(best, `${i} 從 ${u},${v} 走不到`); far = Math.max(far, best); }
      expect(spot(s.feeders), `${i} 放不下麵包蟲`); s.refuse.at = null; ensurePlace(s); expect(flatAt(s.refuse.at[0], s.refuse.at[1], 6) && !blocksGate(...s.refuse.at, sceneOf(s)), `${i} 垃圾堆的位置不對 ${s.refuse.at}`); await yieldUI();
    }
    expect(seen.size === 120 && near > 11, `重複或離出入口太近 ${near.toFixed(1)}`); nests.push(`隨機造景 120 座，最近的離出入口 ${near.toFixed(0)} mm，餵食區裡最遠走 ${Math.round(far)} mm`); useYard(null);
  });
  await t('大碗裝 1.5 倍、小水池裝 3 倍，加滿就滿格；移動糖水碗後還是碗', () => {
    const s = makeSandboxSave('y1', T0); const base1 = Math.ceil((s.colony.ants.length - 1) / 10) * 20; expect(Life.dishCap(s, 'sugar') === base1 * 1.5 && Life.dishCap(s, 'water') === base1 * 3, `${Life.dishCap(s, 'sugar')}／${Life.dishCap(s, 'water')}`); s.economy.coins = 5000; for (const k of ['sugar', 'water']) { Life.fillDish(s, k); expect(Life.supplyInfo(s, k).share === 1 && Life.fillQuote(s, k).add === 0, '沒有加滿'); }
    expect(Life.supplyInfo(s, 'water').hours > 14, `水只撐 ${Life.supplyInfo(s, 'water').hours}`); const O = WORLD.outworld; useYard(s); const to = clear(s, 9); Life.moveFeeder(s, 'sugar', ...to, 100); expect(s.feeders.sugar.k === 'bowl' && validateSave(s).ok, validateSave(s).errors.join()); const n = clone(s); const at0 = JSON.stringify(n.yard.at); Life.buyYard(n, T0, { floor: 'grass', props: [] }); expect(JSON.stringify(n.yard.at) === at0, '沒有換擺法，東西卻移動了'); { const m = clone(n); expect(Life.buyYard(m, T0, { floor: 'grass', props: [], seed: 'other' }) && JSON.stringify(m.yard.at) !== at0 && n.economy.coins - m.economy.coins === YARD.redo && validateSave(m).ok, '換擺法不對'); } useYard(n); expect(n.feeders.water.k === 'bowl' && Life.dishCap(n, 'water') === base1 * 1.5 && validateSave(n).ok, '拿掉水池後不對');
  });
  await t('外側的巢：縫好四間才接得上，從裡面那一座走過去；裡面那座要等外側收走才能收', () => {
    let made = 0; let long = 0;
    for (let i = 0; i < 8; i++) {
      const s = makeSandboxSave(i % 2 ? 'y1' : 'b0', T0); s.economy = Life.newEconomy(9000); const side = i % 4 < 2 ? 'e' : 'w'; s.colonyId = `col-00000000-0000-4000-8000-00000000000${i}`; useYard(s); if (s.leaf.nests.some((q) => q.side === side)) continue;
      expect(Life.sideBlocks(s)[side.toUpperCase()].startsWith('要先有'), '還沒有裡面那座就能接'); expect(Life.buyLeaf(s, T0, { side }), Life.leafBlocks(s).join()); const n = s.leaf.nests.length - 1; const nest = s.leaf.nests[n]; Object.assign(nest, { built: 3, floor: false, site: false }); expect(Life.sideBlocks(s)[side.toUpperCase()], '三間就能接'); nest.built = 10; expect(!Life.sideBlocks(s)[side.toUpperCase()], Life.sideBlocks(s)[side.toUpperCase()]);
      expect(Life.buyLeaf(s, T0, { side: side.toUpperCase() }), '買不到'); const v = validateSave(s); expect(v.ok, v.errors.join('；')); const m = n + 1; const o = s.leaf.nests[m]; expect(s.leaf.doors.some((d) => [d.a, d.b].includes(m * SLOT)) && INNER[o.side] === side, '沒有短管'); const { geom, field } = load(s); const d = away(s, geom, field, ...o.rooms[0].c); expect(d > 60, `走不到外側 ${d}`); long = Math.max(long, d);
      expect(Life.storeBlocks(s, n)[0].includes('外側'), '裡面那座先收走了'); if (!s.yard) { const at = [o.rooms[0].c[0], o.gate]; expect(Life.buyYard({ ...s }, T0, { floor: 'sand', props: ['pond'] }) === false, '還沒縫好就能換'); Object.assign(o, { built: 1, floor: false, site: false }); expect(Life.buyYard(s, T0, { floor: 'sand', props: ['pond'] }) && validateSave(s).ok, validateSave(s).errors.join()); const w = load(s); expect(away(s, w.geom, w.field, ...o.rooms[0].c) && Math.abs(o.rooms[0].c[0] - at[0]) > 30 && o.gate !== at[1], '換餵食區後走不到外側'); }
      o.built = 5; o.site = false; o.floor = false; o.side = null; Life.arrangeDoors(s.leaf); expect(Life.placeSides(s, m).join() === o.home && Life.placeNest(s, m, o.home, T0) && outerDoor(s.leaf, n, m) && validateSave(s).ok, '收起來就擺不回去'); made++;
    }
    nests.push(`外側的巢 ${made} 座，最遠走 ${Math.round(long)} mm`); expect(made >= 4, `只試了 ${made} 座`); useYard(null);
  });
  await t('大餵食區實際走 4 分鐘：爬得上山、到水池邊喝水、搬空繭，不穿牆、不穿過石頭和植物', async () => {
    const s = makeSandboxSave('y1', T0); const { geom, field, sim } = load(s); const O = WORLD.outworld; const dir = new LeafDirector(s, sim); const ch = new ChoreDirector(s, sim); const bin = new RefuseDirector(s, sim); for (const k of ['sugar', 'water']) s.feeders[k].dist = 180; for (let i = 0; i < 6; i++) addWaste(s, ['cocoon', 'husk', 'ant'][i % 3], O.x0 + s.yard.at.hill.c[0] - 20 + i * 8, O.y0 + s.yard.at.hill.c[1] - 6 + i * 3, T0 - 1e6, i % 3 === 2 ? { L: 6.6 } : {});
    let pen = 0; let high = 0; let drank = 0; let top = 0; const near = dishOf(s.feeders.water).mouthR + 6; expect(sim.stats.repairs === 0, `挪動 ${sim.stats.repairs}`);
    for (let k = 1; k <= 240 * 30; k++) {
      sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30); if (k % 8 === 0) { dir.tick(now); ch.tick(sceneOf(s)); bin.tick(now); }
      if (k % 30 === 0) { Life.settle(s, now); const on = new Set(); for (const tr of s.life.trips) { const ph = Life.tripPhase(s, tr, now); on.add(tr.antId); if (ph === 'back') sim.setTask(tr.antId, ...geom.home, tr.kind + ':back'); else sim.setDishTask(tr.antId, s.feeders[tr.kind], tr.kind + ':out', geom.approach); } for (const a of s.colony.ants) { const tk = sim.taskOf(a.id); if (!on.has(a.id) && tk && /^(sugar|water):/.test(tk.key)) sim.clearTask(a.id); if (sim.outsideQuick(a.id).length) pen++; if (heightAt(a.x, a.y) > 6) high++; if (tk && tk.docked && tk.key.startsWith('water') && Math.hypot(a.x - s.feeders.water.x, a.y - s.feeders.water.y) < near) drank++; } }
      if (k % 900 === 0) await yieldUI();
    }
    expect(pen === 0 && sim.stats.teleports === 0, `穿牆 ${pen}、瞬移 ${sim.stats.teleports}`); expect(high > 20 && drank > 0, `在山上 ${high}、喝水 ${drank}`); expect(s.refuse.items.filter((w) => w.n === null).length <= 1, `還有 ${s.refuse.items.filter((w) => w.n === null).length} 件沒搬`); nests.push(`大餵食區 4 分鐘：最長卡住 ${sim.stats.maxStuck.toFixed(1)} 秒`); useYard(null);
  });
  await t('在大餵食區打獵：麵包蟲不上山、不進水池，抓得到、搬回 12 份', async () => {
    const s = makeSandboxSave('y1', T0); const { geom, sim } = load(s, 'yhunt'); const O = WORLD.outworld; const ch = new ChoreDirector(s, sim); const dir = new LeafDirector(s, sim); Life.placePrey(s, spot(s.feeders), T0); const H = new HuntDirector(s, sim, geom); let bad = 0; let k = 0;
    for (k = 1; k <= 30 * 330 && s.hunt; k++) { sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30); H.step(1 / 30, now); if (s.hunt && s.hunt.state === 'alive') for (const q of s.hunt.seg) if (heightAt(...q) > 0.6 || Math.hypot(q[0] - s.feeders.water.x, q[1] - s.feeders.water.y) < dishOf(s.feeders.water).r) bad++; if (k % 8 === 0) { dir.tick(now); ch.tick(sceneOf(s)); } if (k % 900 === 0) await yieldUI(); }
    const h = s.life.stats.hunts; expect(h.won === 1 && h.meat === 12 && bad === 0, `${JSON.stringify(h)}、跑到不該去的地方 ${bad}`); nests.push(`大餵食區狩獵 ${Math.round(k / 30)} 秒`); useYard(null);
  });
  await t('自由擺放：巢和餵食區隨手拖，管子自己接，螞蟻跟著走；不疊在一起、走得到', async () => {
    let seed = 11; const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647; let ok = 0; let no = 0; let turn = 0; let yards = 0; let slow = 0; let far = 0; let kept = 0; const names = new Set();
    for (const kind of ['b4', 'y1', 'o2']) for (let r = 0; r < 5; r++) {
      const s = makeSandboxSave(kind, T0); const home = (x) => { useYard(x); return new Map(x.colony.ants.map((a) => { const q = nestAtPoint(x.leaf, a.x, a.y); return [a.id, q ? q.n : null]; })); }; const rooms = JSON.stringify(s.leaf.nests.map((q) => [q.built, q.rooms.map((x) => [x.rx, x.ry]), q.pipes])); const who = home(s);
      for (let k = 0; k < 3; k++) {
        const P = placed(s.leaf); const n = P[Math.floor(R() * P.length)].n; const c = [-300 + R() * 1150, -330 + R() * 820]; const t0 = performance.now(); const plan = planPlace(s, n, c); slow = Math.max(slow, performance.now() - t0); const was = JSON.stringify(s); if (plan.why) { expect(!setPlace(s, n, c, T0) && JSON.stringify(s) === was, '不能放卻改了存檔'); no++; continue; }
        const spin = !!s.leaf.nests[n].turn; const others = P.filter((q) => q.n !== n).map((q) => [q.n, centerOf(s, q.n).join()]); expect(setPlace(s, n, c, T0), '算好了卻放不下'); ok++; expect(others.every(([k, at]) => centerOf(s, k).join() === at), '拖一座，別座跟著動'); if (!!s.leaf.nests[n].turn !== spin) turn++; far = Math.max(far, plan.long); names.add(PLACE_NAME[s.leaf.nests[n].side]);
      }
      const y = planYard(s, [(R() - 0.5) * 120, (R() - 0.5) * 100]); if (!y.why) { expect(applyPlaces(s, y, T0), '餵食區搬不動'); yards++; }
      const v = validateSave(s); expect(v.ok, `${kind} ${r}：${v.errors.join('；')}`); const now = home(s); for (const [id, k] of who) if (k !== null) { expect(now.get(id) === k, `${id} 沒有跟著巢走`); kept++; } expect(JSON.stringify(s.leaf.nests.map((q) => [q.built, q.rooms.map((x) => [x.rx, x.ry]), q.pipes])) === rooms, '房間變了');
      const g = sceneGeometry(sceneOf(s), s); const f = new NavField(g); f.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(g, s.colony.ants, { seed: 'place', field: f }); expect(sim.stats.repairs === 0 && s.colony.ants.every((a) => !sim.outsideParts(a.id).length), '有螞蟻卡在外面'); const w = bodyPlan({ size: 9.2, caste: 'queen' }).pathRadius + 0.1; for (const { n } of placed(s.leaf)) { const c = s.leaf.nests[n].rooms[0].c; expect(routeLength(f, s.feeders.sugar.x + 13, s.feeders.sugar.y, ...c, w) > 0, `第 ${n + 1} 座走不到`); } await yieldUI();
    }
    expect(ok >= 20 && yards >= 4 && names.size >= 5, `放好 ${ok}、餵食區 ${yards}、轉半圈 ${turn}、方向 ${[...names]}`); nests.push(`自由擺放 ${ok} 次（轉半圈 ${turn}）、餵食區 ${yards} 次、放不下 ${no} 次，最長的管子 ${Math.round(far)} mm，最久算 ${Math.round(slow)} 毫秒`); useYard(null);
  });
  await t('自由擺放：巢靠近餵食區時管子就短，不繞路；離遠一點就剛好長一點', () => {
    let most = 0; let n1 = 0; for (const kind of ['b4', 'y1', 'o2', 'a1']) { const s0 = makeSandboxSave(kind, T0); for (const { n, nest } of placed(s0.leaf).filter((q) => !isOuter(q.nest.side))) {
      const s = clone(s0); for (const q of placed(s.leaf)) if (q.n !== n) q.nest.side = null; s.leaf.doors = []; s.leaf.queen = n * SLOT; useYard(s); const O = yardBox(); const B = LEAF_BOX[nest.side]; const w = (B.x1 - B.x0) / 2; const h = (B.y1 - B.y0) / 2; const cx = (O.x0 + O.x1) / 2; const cy = (O.y0 + O.y1) / 2;
      for (const gap of [12, 40, 90]) for (const [name, c] of [['下', [cx, O.y1 + gap + h]], ['左', [O.x0 - gap - w, cy]], ['上', [cx, O.y0 - gap - h]], ['右', [O.x1 + gap + w, cy]]]) { const p = planPlace(s, n, c, { snap: false }); if (p.why === '超出桌子') continue; expect(!p.why, `${kind} ${nest.side} ${name} ${gap}：${p.why}`); const L = p.nests.find((q) => q.n === n).tube ? p.long : gap; most = Math.max(most, L - gap); n1++; expect(L < gap + 12, `${kind} 的${nest.side} 放在${name}，離 ${gap} mm，管子卻有 ${Math.round(L)} mm`); }
    } } nests.push(`靠近餵食區 ${n1} 種擺法，管子最多比距離長 ${most.toFixed(1)} mm`); useYard(null);
  });
  await t('自由擺放：房間都縫在另一頭的巢，拿到對面會自己轉半圈；裡面的螞蟻、卵、幼蟲照樣在自己的房間；放回去轉回來', () => {
    for (const [kind, n, to] of [['a1', 0, [200, -230]], ['o2', 2, [-200, 370]]]) {
      const s = makeSandboxSave(kind, T0); const at = centerOf(s, n); const first = JSON.stringify(s.leaf.nests); const inRoom = () => { useYard(s); const q = s.leaf.nests[n]; return s.colony.ants.filter((a) => { const k = nestAtPoint(s.leaf, a.x, a.y); return k && k.n === n; }).map((a) => a.id + ':' + q.rooms.findIndex((r) => ((a.x - r.c[0]) / r.rx) ** 2 + ((a.y - r.c[1]) / r.ry) ** 2 < 1.1)).join(); }; const was = inRoom(); expect(was.length > 0, `${kind} 這一座沒有螞蟻`);
      expect(setPlace(s, n, to, T0), `${kind} 放不下`); const q = s.leaf.nests[n]; expect(q.turn && inRoom() === was, `${kind} 轉 ${!!q.turn}；換了房間`); const v = validateSave(s); expect(v.ok, v.errors.join('；')); const g = sceneGeometry(sceneOf(s), s); const f = new NavField(g); f.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(g, s.colony.ants, { seed: 'turn', field: f }); expect(sim.stats.repairs === 0 && s.colony.ants.every((a) => !sim.outsideParts(a.id).length), `${kind} 有螞蟻卡在外面`); expect(setPlace(s, n, at, T0) && !q.turn && JSON.stringify(s.leaf.nests) === first && inRoom() === was, `${kind} 放回去和原本不一樣`);
    } useYard(null);
  });
  await t('自由擺放：外側的巢和裡面那座各自拖，中間的管子跟著變長變短；靠回去變回原本的短管', () => {
    const s = makeSandboxSave('o2', T0); const P = placed(s.leaf); const a = P.find((q) => q.nest.side === 'e').n; const b = P.find((q) => q.nest.side === 'E').n; const A0 = centerOf(s, a); const B0 = centerOf(s, b); const first = JSON.stringify(s.leaf.nests); const len = () => { const q = s.leaf.nests[b]; return q.tube ? tubeLen(q.tube.pts) : 12; }; const L = [];
    for (const d of [30, 80, 140]) { expect(setPlace(s, b, [B0[0] + d, B0[1]], T0), `外側拖不動 ${d}`); expect(centerOf(s, a).join() === A0.join(), '裡面那座跟著動'); expect(s.leaf.nests[b].tube.to === a, '沒有接在裡面那座'); L.push(Math.round(len())); } expect(L[0] < 50 && L[1] < 100 && L[2] < 160 && L[0] < L[1] && L[1] < L[2], `管子 ${L}`);
    expect(setPlace(s, b, [B0[0] + 2, B0[1] - 3], T0) && !s.leaf.nests[b].tube && JSON.stringify(s.leaf.nests) === first, '靠回去和原本不一樣'); expect(setPlace(s, a, [A0[0] - 10, A0[1] - 150], T0) || setPlace(s, a, [A0[0] + 40, A0[1] - 170], T0) || setPlace(s, a, [A0[0] + 20, A0[1] - 190], T0), '裡面那座拖不動'); expect(centerOf(s, b).join() === B0.join() && s.leaf.nests[b].tube, '拖裡面那座，外側跟著動'); const v = validateSave(s); expect(v.ok, v.errors.join('；')); nests.push(`外側的巢拉開 30、80、140 mm，管子 ${L.join('、')} mm`); useYard(null);
  });
  await t('v11（0.14.25）擺過的存檔升級：巢的位置不變，繞遠路的管子變短，螞蟻都走得到', () => {
    const s = makeSandboxSave('o2', T0); const old = clone(s); old.formatVersion = 11; const e = old.leaf.nests.find((q) => q.side === 'e'); const E = old.leaf.nests.find((q) => q.side === 'E'); const by = [30, 60]; for (const q of [e, E]) { q.off = [...by]; for (const r of q.rooms) r.c = [r.c[0] + by[0], r.c[1] + by[1]]; if (q.gate) q.gate += by[1]; } old.leaf.doors = []; const O = WORLD.outworld; useYard(old); const g = LEAF_BOX.e.gate; e.tube = { port: 'n', pts: [[O.x0 + 60, O.y0 - 2], [O.x0 + 60, -90], [g[0] - 20, -90], [g[0] - 8, g[1]], [...g]] };
    for (const a of old.colony.ants) { const q = nestAtPoint(s.leaf, a.x, a.y); if (q && (q.nest.side === 'e' || q.nest.side === 'E')) { a.x += by[0]; a.y += by[1]; } } old.colony.ants[3].x = O.x0 + 60; old.colony.ants[3].y = -60; useYard(null);
    const p = prepareSave(old); expect(p.ok && p.migrated, p.errors.join('；')); const n = p.save.leaf.nests.find((q) => q.side === 'e'); expect(n.off.join() === by.join() && n.tube && n.tube.to === -1 && tubeLen(n.tube.pts) < 130, `管子 ${n.tube && Math.round(tubeLen(n.tube.pts))} mm`); expect(JSON.stringify(n.rooms) === JSON.stringify(e.rooms.map((r) => ({ ...r, c: r.c.map((v) => Math.round(v * 10) / 10) }))), '房間動了'); const m = p.save.leaf.nests.find((q) => q.side === 'E'); expect(!m.tube && m.off.join() === by.join() && p.save.leaf.doors.length >= 1, '外側的短管沒有接回來'); const g2 = sceneGeometry(sceneOf(p.save), p.save); expect(p.save.colony.ants.every((a) => (a.x > O.x0 && a.x < O.x1 && a.y > O.y0 && a.y < O.y1) || zoneAt(g2, a.x, a.y) !== null), '有螞蟻站在沒有路的地方'); useYard(null);
  });
  await t('自由擺放：不能動的時候說得出原因；放回原位接回直管，和鄰居再打通', () => {
    const s = makeSandboxSave('b4', T0); const doors = s.leaf.doors.length; const c = centerOf(s, 0); const first = JSON.stringify(s.leaf.nests); expect(planPlace(s, 0, [545, 30]).why, '疊在別座上面也可以'); const O = WORLD.outworld; expect(planPlace(s, 0, [(O.x0 + O.x1) / 2, (O.y0 + O.y1) / 2]).why === '和餵食區疊在一起', '蓋住餵食區也可以'); expect(planPlace(s, 0, [5000, 0]).why === '超出桌子', '擺到桌子外面');
    const spot = findSpot(s, 0); expect(!spot.why, '找不到位置'); let away = null; for (let k = 40; k < 400 && !away; k += 20) if (setPlace(s, 0, [c[0], c[1] + k], T0)) away = k; expect(away && s.leaf.nests[0].tube && s.leaf.doors.length < doors, `搬不開（${away}）`); expect(setPlace(s, 0, [c[0] + 3, c[1] - 4], T0), '放不回去'); expect(!s.leaf.nests[0].off && !s.leaf.nests[0].tube && s.leaf.doors.length === doors && JSON.stringify(s.leaf.nests) === first, '放回去和原本不一樣');
    s.life.vacation = { from: T0 }; expect(moveBlocks(s)[0] === '休假中', '休假中還能換'); s.life.vacation = null; const o = makeSandboxSave('o1', T0); expect(!moveBlocks(o).length || moveBlocks(o)[0].includes('第一間'), moveBlocks(o)[0]); useYard(null);
  });
  await t('只勾一兩樣造景的餵食區，之後重新佈置算得出價錢', () => { for (const props of [[], ['hill'], ['twigs', 'moss']]) { const s = makeSandboxSave('y1', T0); s.economy = Life.newEconomy(9000); expect(Life.buyYard(s, T0, { floor: 'sand', props, seed: 'abc123' }), Life.yardBlocks(s, props).join() || '買不到'); expect(Life.yardBlocks(s, ['log']).length === 0 && Life.buyYard(s, T0, { floor: 'sand', props: [...props, 'log'], seed: 'def456' }) && validateSave(s).ok, props.join() + ' 之後加不了枯木'); } useYard(null); });
  await t('自由擺放之後走 3 分鐘：走彎管不穿牆，每一座都有螞蟻回去；再換餵食區、收進倉庫、拿出來都正常', async () => {
    const s = makeSandboxSave('y1', T0); let got = 0; for (const [n, c] of [[0, [40, 330]], [1, [60, -260]], [0, [300, 420]], [1, [700, -250]]]) if (s.leaf.nests[n] && setPlace(s, n, c, T0)) got++; expect(got >= 1 && s.leaf.nests.some((q) => q.tube), `只搬了 ${got} 座`); const { geom, sim } = load(s, 'place3'); const dir = new LeafDirector(s, sim); const ch = new ChoreDirector(s, sim); const O = WORLD.outworld; let pen = 0; let inTube = 0; const been = new Set();
    for (let k = 1; k <= 180 * 30; k++) {
      sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30); if (k % 8 === 0) { dir.tick(now); ch.tick(sceneOf(s)); }
      if (k % 30 === 0) { Life.settle(s, now); const on = new Set(); for (const tr of s.life.trips) { const ph = Life.tripPhase(s, tr, now); on.add(tr.antId); if (ph === 'back') sim.setTask(tr.antId, ...geom.home, tr.kind + ':back'); else sim.setDishTask(tr.antId, s.feeders[tr.kind], tr.kind + ':out', geom.approach); } for (const a of s.colony.ants) { const tk = sim.taskOf(a.id); if (!on.has(a.id) && tk && /^(sugar|water):/.test(tk.key)) sim.clearTask(a.id); if (sim.outsideParts(a.id).length) pen++; const q = nestAtPoint(s.leaf, a.x, a.y); if (q) been.add(q.n); else if (!(a.x > O.x0 && a.x < O.x1 && a.y > O.y0 && a.y < O.y1)) inTube++; } }
      if (k % 900 === 0) await yieldUI();
    }
    expect(pen === 0 && sim.stats.teleports === 0 && sim.stats.repairs === 0, `穿牆 ${pen}、瞬移 ${sim.stats.teleports}、挪動 ${sim.stats.repairs}`); expect(placed(s.leaf).every((q) => been.has(q.n)) && inTube > 0, `走進 ${[...been]}、在管子裡 ${inTube}`);
    s.economy = Life.newEconomy(9000); s.life.trips = []; expect(Life.buyYard(s, T0 + 181000, { floor: 'sand', props: [], seed: 'abc123' }), Life.yardBlocks(s, []).join()); const v = validateSave(s); expect(v.ok, v.errors.join('；')); const b = makeSandboxSave('b4', T0); const busy = new Set([Math.floor(b.leaf.queen / SLOT), ...b.colony.brood.map((q) => (q.at ? Math.floor(+q.at.slice(1) / SLOT) : -1))]); const m = placed(b.leaf).map((q) => q.n).find((k) => !busy.has(k)); expect(m !== undefined, 'b4 沒有空的巢'); const c = centerOf(b, m); expect([[0, 60], [60, 0], [-60, 0], [0, -60], [140, 40], [-140, 60]].some(([x, y]) => setPlace(b, m, [c[0] + x, c[1] + y], T0)), 'b4 搬不動'); for (const a of b.colony.ants) { const q = nestAtPoint(b.leaf, a.x, a.y); if (q && q.n === m) [a.x, a.y] = [b.feeders.sugar.x + 20, b.feeders.sugar.y]; } Life.finishStore(b, m, T0); const w = validateSave(b); expect(w.ok && !b.leaf.nests[m].off, '收進倉庫：' + w.errors.join('；')); const back = Life.placeSides(b, m); expect(back.length && Life.placeNest(b, m, back[0], T0) && validateSave(b).ok, '拿不出來：' + validateSave(b).errors.join('；')); useYard(null);
  });
  await t('v8（0.11.13）的存檔升級：餵食區、巢、螞蟻、垃圾堆都不變', () => {
    const s = makeSandboxSave('c1', T0); const old = clone(s); old.formatVersion = 8; delete old.yard; delete old.journal; const p = prepareSave(old); expect(p.ok && p.migrated && p.save.formatVersion === FORMAT_VERSION && p.save.yard === null && Object.keys(s).length === Object.keys(p.save).length && Object.keys(s).every((k) => k === 'journal' || JSON.stringify(p.save[k]) === JSON.stringify(s[k])), p.errors.join() || '內容不同');
  });

  await t('獵物貼在牆邊：腳縮回盒子裡，掙扎、撲過去時也不會伸到外面', () => {
    const O = WORLD.outworld; const c = document.createElement('canvas'); c.width = c.height = 60; const g = c.getContext('2d'); let n = 0; let out = 0; let near = 0;
    for (const yd of [null, 'y1']) { useYard(yd ? makeSandboxSave(yd, T0) : null); for (const kind of ['cricket', 'roach', 'spider']) { const P = preyOf(kind); for (let h = 0; h < 12; h++) for (const [ax, ay] of [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1]]) {
      const t = h / 12 * Math.PI * 2; const H = { id: `w${kind}${h}${ax}${ay}${yd}`, kind, t: 0, state: 'alive', heading: t, meat: Array(P.segs).fill(1), burst: h % 2 ? 1 : 0, lunge: h % 3 ? 0 : 0.3, touched: true, seg: [] }; const half = Math.abs(Math.sin(t)) * 1 + P.r; const x = ax ? (ax > 0 ? O.x1 - half - 4 : O.x0 + half + 4) : (O.x0 + O.x1) / 2; const y = ay ? (ay > 0 ? O.y1 - P.r - 1.5 : O.y0 + P.r + 1.5) : (O.y0 + O.y1) / 2;
      for (let k = 0; k < 20; k++) { H.t += 0.05; H.heading += k > 8 ? 0.04 : 0; H.seg = Array.from({ length: P.segs }, (_, i) => [x + Math.cos(H.heading) * (P.head - P.gap * i), y + Math.sin(H.heading) * (P.head - P.gap * i)]); drawInsect(g, H, 4); for (const [X, Y] of legsOf(kind)) { n++; if (X < O.x0 || X > O.x1 || Y < O.y0 || Y > O.y1) out++; else if (Math.min(X - O.x0, O.x1 - X, Y - O.y0, O.y1 - Y) < 1.2) near++; } } } } }
    useYard(null); expect(n > 20000 && near > 200 && out === 0, `${n} 個腳的位置，${out} 個在外面、${near} 個貼著牆`);
  });
  // 第二張桌子和切葉蟻（0.14.29）
  await t('切葉蟻：開局蟻后在自己的蘑菇田，三種體型；養兩天長大、挖完九間，不用幼蟲吐絲也不打獵', async () => {
    const s = createAttaSave('測試', T0); const v = validateSave(s); expect(v.ok && isAtta(s), v.errors.join('；')); useYard(s); const q = s.colony.ants[0]; const g = s.leaf.nests[0].rooms[1]; expect(q.caste === 'queen' && Math.hypot(q.x - g.c[0], q.y - g.c[1]) < g.ry && s.leaf.queen === 1, '蟻后不在蘑菇田'); expect(Life.preyBlock(s).includes('不打獵') && !Life.placePrey(s, { seg: [] }, T0), '可以放獵物');
    let early = 0; for (let h = 1; h <= 48; h++) { for (let m = 1; m <= 4; m++) { Life.settle(s, T0 + ((h - 1) * 3600 + m * 900) * 1000); Life.markActive(s, T0 + ((h - 1) * 3600 + m * 900) * 1000); Life.fillDish(s, 'sugar'); Life.fillDish(s, 'water'); } if (Life.counts(s).workers < 40) early = Math.max(early, s.colony.ants.filter((a) => casteOf(a) === 'major').length); if (h % 6 === 0) await yieldUI(); }
    const n = { minim: 0, media: 0, major: 0, queen: 0 }; for (const a of s.colony.ants) n[casteOf(a)]++; const w = validateSave(s); expect(w.ok, w.errors.join('；')); const all = Life.counts(s).workers; expect(all > 100 && s.leaf.nests[0].built === 9 && early === 0 && n.queen === 1, `${all} 隻、${s.leaf.nests[0].built} 間、太早的兵蟻 ${early}`); expect(n.minim / all > 0.3 && n.media / all > 0.35 && n.major > 1 && n.major / all < 0.12, JSON.stringify(n)); expect(!s.colony.brood.some((b) => b.at && b.at[0] !== 'L') && s.colony.store.protein === 0 && !Life.needs(s).some((x) => ['protein', 'silk', 'move'].includes(x.key)), '提醒不對'); const J = s.journal.moments.map((m) => m.k); expect(['egg', 'worker', 'dump', 'garden', 'major'].every((k) => J.includes(k)), '手札少了 ' + J.join()); nests.push(`切葉蟻兩天 ${all} 隻（微型 ${n.minim}、中型 ${n.media}、兵蟻 ${n.major}）、金幣 ${s.economy.coins}`); useYard(null);
  });
  await t('切葉蟻走 3 分鐘：中型的剪葉子，土一顆一顆咬出去，垃圾搬進垃圾房；不穿牆、走不到還沒挖開的地方', async () => {
    const s = makeSandboxSave('a1', T0); expect(validateSave(s).ok, validateSave(s).errors.join('；')); let { geom, sim } = load(s, 'atta'); let scene = sceneOf(s); const dir = directorFor(s, sim); const bin = new RefuseDirector(s, sim); const h = geom.homes.leaf.home; for (let i = 0; i < 4; i++) addWaste(s, i ? 'cocoon' : 'ant', h[0] + i * 2, h[1], T0 - 3600e3, { L: 6 }); let pen = 0; let out = 0; let steps = 0; const who = new Set(); const room = s.leaf.nests[0].rooms[2]; const O = WORLD.outworld;
    for (let k = 1; k <= 180 * 30; k++) {
      sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30); if (k % 8 === 0) { dir.tick(now); bin.tick(now); out = Math.max(out, dir.pellets().length); }
      if (k % 30 === 0) {
        Life.settle(s, now); const on = new Set(); for (const tr of s.life.trips) { const ph = Life.tripPhase(s, tr, now); on.add(tr.antId); who.add(casteOf(s.colony.ants.find((a) => a.id === tr.antId))); if (ph === 'back') sim.setTask(tr.antId, ...geom.home, tr.kind + ':back'); else sim.setDishTask(tr.antId, s.feeders[tr.kind], tr.kind + ':out', geom.approach); } for (const a of s.colony.ants) { const tk = sim.taskOf(a.id); if (!on.has(a.id) && tk && /^(sugar|water):/.test(tk.key)) sim.clearTask(a.id); if (sim.outsideParts(a.id).length) pen++; }
        if (sceneOf(s) !== scene) { scene = sceneOf(s); geom = sceneGeometry(scene, s); const f = new NavField(geom); f.setObstacles(dishObstacles(s.feeders)); sim.setScene(geom, f); dir.refresh(true); steps++; }
      }
      if (k % 900 === 0) await yieldUI();
    }
    const pile = piled(s); expect(pen === 0 && sim.stats.teleports === 0, `穿牆 ${pen}、瞬移 ${sim.stats.teleports}`); expect(dir.dropped >= 6 && out >= 2 && steps >= 1, `放下 ${dir.dropped} 顆、同時咬著 ${out}、挖大 ${steps} 次`); expect([...who].join() === 'media', `出門的有 ${[...who]}`); expect(pile.length >= 3 && pile.every((w) => Math.hypot((w.x - room.c[0]) / room.rx, (w.y - room.c[1]) / room.ry) < 1), `垃圾房 ${pile.length} 件`); const d = dirtSpot(s); expect(d[0] > O.x0 && d[0] < O.x1 && d[1] > O.y0 && d[1] < O.y1 && Life.dirtCount(s) > 100, '土堆的位置不對'); nests.push(`切葉蟻三分鐘搬了 ${dir.dropped} 顆土`); useYard(null);
  });
  await t('共用的錢包：換桌子整袋帶走；換到一半關掉、重複打開、還原備份，錢都不會變多或變少', () => {
    const sum = (o) => Object.values(o).reduce((p, q) => p + q, 0); const fair = (s) => s.economy.coins === sum(s.economy.earned) - sum(s.economy.spent) && s.economy.coins >= 0 && validateSave(s).ok; const a = makeSandboxSave('b4', T0); Life.buySecond(a, T0); const b = createAttaSave('乙', T0); const start = a.economy.coins; const all = () => a.economy.coins + b.economy.coins; expect(b.economy.coins === 0, '切葉蟻一開始就有錢');
    Life.sendPurse(a, 2, 'k1'); expect(a.economy.coins === 0 && fair(a), '沒有整袋交出去'); expect(Life.takePurse(b, 2, a) === start && Life.takePurse(b, 2, a) === 0 && b.economy.coins === start && fair(b), '收了兩次或沒收到');
    a.economy.coins += 30; a.economy.earned.egg += 30; Life.sendPurse(b, 1, 'k2'); const back = Life.takePurse(a, 1, b); expect(back === start && all() === start + 30 && !a.purse && fair(a), `回來 ${back}、總共 ${all()}`);
    Life.sendPurse(a, 2, 'k3'); const again = clone(a); expect(Life.takePurse(again, 1, b) === start + 30 && fair(again), '換到一半關掉，錢不見了'); expect(Life.takePurse(b, 2, again) === 0, '拿回來以後，另一張又收了一次');
    const old = clone(a); Life.takePurse(b, 2, a); Life.sendPurse(b, 1, 'k4'); Life.takePurse(a, 1, b); const now = a.economy.coins; delete old.purse; delete old.purseIn; old.economy = Life.newEconomy(777); Life.skipPurse(old, 1, b); expect(Life.takePurse(old, 1, b) === 0 && old.economy.coins === 777 && now === start + 30, '還原備份之後多收了一袋'); expect(Life.takePurse(a, 1, undefined) === 0, '讀不到另一張桌子時動了錢'); useYard(null);
  });
  await t('第二張桌子：條件和價錢、另一個資料庫；兩種螞蟻的存檔不會混在一起，巢也能自由擺放', () => {
    const s = makeSandboxSave('b4', T0); const c = s.economy.coins; expect(Life.secondBlocks(s).length === 0 && Life.buySecond(s, T0) && s.economy.coins === c - 500 && validateSave(s).ok && Life.secondBlocks(s)[0] === '已經有了' && !Life.buySecond(s, T0), '買不到或扣錯'); const few = makeSandboxSave('n3', T0); expect(Life.secondBlocks(few).length && !Life.buySecond(few, T0), '還沒到條件就買得到');
    const a = makeSandboxSave('a2', T0); const mixed = clone(a); mixed.colony.species = 'polyrhachis-dives'; const bad = clone(a); bad.leaf.nests[0].kind = 'open'; expect(validateSave(a).ok && !validateSave(bad).ok, '混在一起也過得了'); void mixed; useYard(s); validateSave(a); expect(liveSpecies() === 'polyrhachis-dives', '檢查另一張桌子之後，畫面換成別的螞蟻了');
    const p = centerOf(a, 1); expect([[0, 60], [-60, 20], [-150, 60], [60, 120]].some(([x, y]) => setPlace(a, 1, [p[0] + x, p[1] + y], T0)) && validateSave(a).ok, '土巢搬不動'); const e = parseImport(buildExport(a).text || JSON.stringify(buildExport(a))); expect(e.ok && isAtta(e.save), '匯出再匯入：' + (e.errors || []).join('；')); void ATTA; useYard(null);
  });
  // 飼養手札和新獵物（0.13.16）
  const preyHunt = async (kind, sb, secs, each = null) => {
    const s = makeSandboxSave(sb, T0); s.economy = Life.newEconomy(900); const { geom, sim } = load(s, 'q' + kind); const O = WORLD.outworld; let body = null; for (let k = 0; k < 400 && !body; k++) body = layPrey(s.feeders, O.x0 + 12 + (k * 37) % (O.x1 - O.x0 - 24), O.y0 + 12 + (k * 23) % (O.y1 - O.y0 - 24), () => true, kind);
    expect(body && Life.placePrey(s, body, T0, kind), `${kind} 放不進去`); const dir = new LeafDirector(s, sim); const ch = new ChoreDirector(s, sim); let H = new HuntDirector(s, sim, geom); const r = { s, sim, geom, pen: 0, jumps: 0, t: 0, H, coins: s.economy.coins };
    for (let k = 1; k <= secs * 30 && s.hunt; k++) { sim.step(1 / 30); const now = T0 + Math.round(k * 1000 / 30); const was = s.hunt.air; r.H.step(1 / 30, now); if (s.hunt && s.hunt.air && s.hunt.air.z && !was) r.jumps++; if (each && s.hunt) each(r, k); if (k % 8 === 0) { dir.tick(now); ch.tick(sceneOf(s)); } if (k % 30 === 0) for (const a of s.colony.ants) if (sim.outsideQuick(a.id).length) r.pen++; if (k % 900 === 0) await yieldUI(); r.t = k / 30; }
    useYard(null); return r;
  };
  await t('四種新獵物：抓得到、份數正確、不穿牆；跳在半空中存檔也有效', async () => {
    const out = []; for (const kind of PREY.slice(1)) {
      let air = 0; const r = await preyHunt(kind, 'y1', 700, (q, k) => { if (q.s.hunt.air || k % 450 === 0) { if (q.s.hunt.air) air++; if (air < 4 || k % 450 === 0) { const v = validateSave(q.s); expect(v.ok, v.errors.join('；')); useYard(q.s); } } });
      const h = r.s.life.stats.hunts; expect(!r.s.hunt && h.won === 1 && h.meat === preyMeat(kind), `${kind}：${JSON.stringify(h)}，${r.s.hunt ? Math.round(r.s.hunt.hp) : ''}`); expect(r.pen === 0 && r.sim.stats.teleports === 0, `${kind} 穿牆 ${r.pen}、瞬移 ${r.sim.stats.teleports}`); if (preyOf(kind).jump) expect(r.jumps > 0, `${kind} 沒有跳`); expect(r.s.journal.moments.some((m) => m.k === 'prey-' + kind) && [...r.s.journal.stars, ...r.s.journal.gone].some((q) => q.w.includes('find:' + kind)), '手札沒有記'); out.push(`${preyOf(kind).name} ${Math.round(r.t)} 秒、犧牲 ${h.lost}${r.jumps ? `、跳 ${r.jumps} 次` : ''}`);
    }
    nests.push(out.join('；'));
  });
  // 0.13.24：腳會動、會走開、喝飽的也會反應、造景
  await t('蟋蟀、蟑螂、蜘蛛走路：腳掌踩在地上不滑，輪流抬起來跨步；原地轉身時腳也會跟著換', () => {
    const c = document.createElement('canvas'); c.width = c.height = 60; const g = c.getContext('2d'); const out = [];
    for (const kind of ['cricket', 'roach', 'spider']) for (const turn of [0, 1.6]) {
      const P = preyOf(kind); const v = turn ? 0 : P.roam.v; let x = 380; let y = 40; const H = { id: `t|${kind}|${turn}`, kind, state: 'alive', t: 0, heading: 0.4, seg: [], meat: [...P.meat], stamina: 1, burst: 0 }; const steps = {}; let slip = 0; let least = 99; let was = null;
      for (let k = 0; k < 90; k++) {
        H.t = k / 30; H.heading += turn / 30; x += Math.cos(H.heading) * v / 30; y += Math.sin(H.heading) * v / 30; H.seg = Array.from({ length: P.segs }, (_, i) => [x + Math.cos(H.heading) * (P.head - P.gap * i), y + Math.sin(H.heading) * (P.head - P.gap * i)]); drawInsect(g, H, 6); const f = feetOf(kind);
        if (was) f.forEach((q, i) => { if (!q.up && !was[i].up) slip = Math.max(slip, Math.hypot(q.x - was[i].x, q.y - was[i].y)); if (q.up && !was[i].up) steps[i] = (steps[i] || 0) + 1; }); least = Math.min(least, f.filter((q) => !q.up).length); was = f;
      }
      const n = was.length; expect(Object.keys(steps).length === n && Object.values(steps).every((q) => q >= 2), `${P.name}有腳沒動：${JSON.stringify(steps)}`); expect(turn || slip < 0.01, `${P.name}腳掌滑了 ${slip.toFixed(2)} mm`); expect(least >= n / 2, `${P.name}同時只剩 ${least} 隻腳著地`); if (!turn) out.push(`${P.name} 3 秒每隻腳跨 ${Math.min(...Object.values(steps))}～${Math.max(...Object.values(steps))} 步`);
    }
    nests.push(out.join('、'));
  });
  await t('剛放進去的獵物會真的走開，不在原地轉圈', () => {
    const out = []; for (const kind of ['mealworm', 'cricket', 'roach', 'spider']) { let far = 0; let turns = 0; let path = 0; for (let n = 0; n < 4; n++) {
      const s = makeSandboxSave('y1', T0 + n * 1e5); s.economy = Life.newEconomy(900); const { geom, sim } = load(s, 'roam' + n); const O = WORLD.outworld; let body = null; for (let k = 0; k < 400 && !body; k++) body = layPrey(s.feeders, O.x0 + 14 + (k * 37 + n * 51) % (O.x1 - O.x0 - 28), O.y0 + 14 + (k * 23 + n * 29) % (O.y1 - O.y0 - 28), () => true, kind); expect(body && Life.placePrey(s, body, T0, kind), '放不進去'); const H = new HuntDirector(s, sim, geom); H.decide = () => {}; const a = [...H.mid]; let t0 = s.hunt.heading; let most = 0; let p0 = [...a];
      for (let k = 0; k < 600; k++) { H.step(1 / 30, T0 + k * 33); path += Math.hypot(H.mid[0] - p0[0], H.mid[1] - p0[1]) / 4; p0 = [...H.mid]; most = Math.max(most, Math.hypot(H.mid[0] - a[0], H.mid[1] - a[1])); turns += Math.abs(Math.atan2(Math.sin(s.hunt.heading - t0), Math.cos(s.hunt.heading - t0))) / 6.283 / 4; t0 = s.hunt.heading; } far += most / 4; if (n < 3) { let still = 0; let q = [...H.mid]; let at = 600; for (let k = 601; k < 600 + 30 * 75; k++) { H.step(1 / 30, T0 + k * 33); if (Math.hypot(H.mid[0] - q[0], H.mid[1] - q[1]) > 1.5) { q = [...H.mid]; at = k; } still = Math.max(still, (k - at) / 30); } expect(still < 16, `${preyOf(kind).name}卡在原地 ${still.toFixed(0)} 秒`); } useYard(null);
    } expect(far > 38 && turns / path * 100 < 4, `${preyOf(kind).name}：離起點 ${far.toFixed(0)} mm、轉 ${turns.toFixed(1)} 圈`); out.push(`${preyOf(kind).name} ${far.toFixed(0)} mm`); }
    nests.push(`20 秒內離起點最遠：${out.join('、')}`);
  });
  await t('剛喝飽要回家的工蟻：看到五種獵物都會停下來反應、同伴跟著來；蜘蛛會撲牠；糖水打完才帶回去', () => {
    for (const kind of PREY) {
      SANDBOX_KINDS.f90 = { workers: 90, coins: 900, name: '90 隻', nests: [['s', 'open', 8]] }; const s = makeSandboxSave('f90', T0); s.economy = Life.newEconomy(900); const { geom, field, sim } = load(s, 'fed'); const O = WORLD.outworld; let body = null; let at = null;
      for (let k = 0; k < 400 && !at; k++) { body = layPrey(s.feeders, O.x0 + 18 + (k * 37) % (O.x1 - O.x0 - 36), O.y0 + 18 + (k * 23) % (O.y1 - O.y0 - 36), () => true, kind); if (body) for (const off of [0, 0.4, -0.4, 0.8, -0.8]) { const [x, y] = body.seg[0]; const q = [x + Math.cos(body.heading + off) * 7.5, y + Math.sin(body.heading + off) * 7.5]; if (field.clearance(...q) > 3.2) { at = q; break; } } }
      const w = s.colony.ants.find((a) => a.caste === 'worker' && !a.adaptTick); [w.x, w.y] = at; w.a = Math.atan2(body.seg[0][1] - at[1], body.seg[0][0] - at[0]); sim.setAnts(s.colony.ants); const k0 = s.life.tick; s.life.trips = [{ antId: w.id, kind: 'sugar', startTick: Math.max(0, k0 - 3), dishTick: Math.max(1, k0 - 1), endTick: k0 + 2, taken: 1 }];
      expect(Life.placePrey(s, body, T0, kind), Life.preyBlock(s, kind)); const H = new HuntDirector(s, sim, geom); let react = null; let hit = null; let most = 0; let early = false; let late = false;
      for (let k = 1; k <= 30 * 50 && s.hunt; k++) { sim.step(1 / 30); const lunge = s.hunt.lunge || 0; const now = T0 + Math.round(k * 1000 / 30); H.step(1 / 30, now); if (!s.hunt) break; if (s.hunt.roles[w.id] && react === null) react = k / 30; if ((s.hunt.lunge || 0) > lunge && hit === null) hit = k / 30; most = Math.max(most, Object.values(s.hunt.roles).filter((q) => q.r !== 'patrol').length); if (k % 30 === 0) { Life.settle(s, now); const tr = s.life.trips.find((q) => q.antId === w.id); if (tr && tr.late) late = true; if (!tr && s.hunt.roles[w.id] && s.colony.ants.some((a) => a.id === w.id)) early = true; } if (k % 300 === 0) { const v = validateSave(s); expect(v.ok, v.errors.join()); } }
      expect(react !== null && react < 1, `${preyOf(kind).name}：喝飽的沒有反應`); expect(most >= 8, `${preyOf(kind).name}：只來了 ${most} 隻`); expect(!early, '還在打就算帶回去了'); expect(late || !s.colony.ants.some((a) => a.id === w.id), '沒有延後'); if (kind === 'spider') expect(hit !== null && hit < 3, `蜘蛛 ${hit} 秒才撲`); useYard(null);
    }
  });
  await t('造景：每一座都有大石頭、總數夠多、大小有差；枯木粗、有分岔；0.13.19 以前買的照樣有效，換成新的不收工錢', () => {
    let lo = 99; let big = 99; for (let i = 0; i < 24; i++) { const y = newYard('grass', ['pond', 'stones', 'log'], 'rock' + i, T0, 0); const r = y.at.stones.map((q) => q[2]); lo = Math.min(lo, r.length); big = Math.min(big, Math.max(...r)); expect(validYard(y) && Math.max(...r) > 8.5 && Math.min(...r) < 3.6 && r.length >= 8, `石頭 ${r.join()}`); const L = y.at.log.limbs; expect(L.length >= 4 && y.at.log.r >= 9 && Math.hypot(y.at.log.a[0] - y.at.log.b[0], y.at.log.a[1] - y.at.log.b[1]) > 66, '枯木太小'); }
    const s = makeSandboxSave('y1', T0); const old = clone(s); const at = old.yard.at; delete at.log.limbs; old.yard.props = ['hill', 'pond', 'stones', 'log', 'plants']; at.log.r = 4.6; const t = Math.atan2(at.log.b[1] - at.log.a[1], at.log.b[0] - at.log.a[0]); at.log.b = [at.log.a[0] + Math.cos(t) * 24, at.log.a[1] + Math.sin(t) * 24]; useYard(null); useYard(old); const m = [WORLD.outworld.x0 + (at.log.a[0] + at.log.b[0]) / 2, WORLD.outworld.y0 + (at.log.a[1] + at.log.b[1]) / 2]; expect(validateSave(old).ok && heightAt(...m) > 2.5 && !flatAt(...m), validateSave(old).errors.join()); expect(yardPrice(old.yard, old.yard.props) === 0 && yardPrice(s.yard, s.yard.props) === YARD.redo, '工錢不對'); useYard(null); nests.push(`石頭至少 ${lo} 顆，最大的半徑至少 ${big} mm`);
  });
  // 0.14：新造景、依原生環境推薦
  await t('新造景：加買時原本的留在原位，放不下就不收錢；推薦的組合都排得出來；落葉堆和細樹枝走得上去，灌木要繞過去', () => {
    let fit = 0; for (let i = 0; i < 24; i++) { const a = newYard('grass', ['pond', 'stones'], 'add' + i, T0, 0); const p = addToPlan(a, ['pond', 'stones', 'shrubs', 'moss']); if (!p) continue; fit++; expect(JSON.stringify(p.stones) === JSON.stringify(a.at.stones) && JSON.stringify(p.pond) === JSON.stringify(a.at.pond) && JSON.stringify(p.bowl) === JSON.stringify(a.at.bowl) && p.shrubs.length && validYard(newYard('grass', ['pond', 'stones', 'shrubs', 'moss'], 'add' + i, T0, 0, p)), '原本的移位了'); } expect(fit >= 12, `二十四座只有 ${fit} 座加得進灌木`);
    for (const H of Object.values(YARD.home)) for (let i = 0; i < 12; i++) { const y = newYard(H.floor, H.props, H.name + i, T0, 0); expect(validYard(y) && H.props.every((k) => y.at[k]) && y.at.hill === undefined, `${H.name}的推薦排不出來`); useYard({ yard: y }); const O = WORLD.outworld; const on = (q) => [O.x0 + q[0], O.y0 + q[1]]; if (y.at.piles) for (const q of y.at.piles) expect(heightAt(...on(q)) > q[2] * 0.2 && !flatAt(...on(q)), '落葉堆是平的'); for (const q of y.at.shrubs) expect(!flatAt(...on(q)) && yardHoles(y).some((h) => Math.hypot(h[0] - on(q)[0], h[1] - on(q)[1]) < 0.1 && h[2] > q[2] * 0.8), '灌木走得進去'); if (y.at.twigs) for (const L of y.at.twigs) expect(heightAt(...on(L[0][2])) > 0.8, '細樹枝是平的'); } useYard(null);
    const s = makeSandboxSave('y1', T0); s.economy = Life.newEconomy(900); const at = JSON.stringify(s.yard.at); const c = s.economy.coins; const full = addToPlan(s.yard, PROPS); const ok = Life.buyYard(s, T0, { floor: s.yard.floor, props: PROPS }); expect(ok === !!full && (ok || (s.economy.coins === c && JSON.stringify(s.yard.at) === at)), '放不下還是扣了錢');
    nests.push(`加買灌木和青苔：24 座有 ${fit} 座放得下、其餘要換個擺法`); useYard(null);
  });
  await t('工蟻太少時：圍不住蜘蛛，會先退回巢裡，不會一直犧牲', async () => { SANDBOX_KINDS.t22 = { workers: 22, coins: 900, name: '22 隻', nests: [['s', 'open', 5]] }; const P = preyOf('spider'); const need = P.need; P.need = 0; let r; try { r = await preyHunt('spider', 't22', 420); } finally { P.need = need; } const lost = r.s.hunt ? r.s.hunt.lost : r.s.life.stats.hunts.lost; expect(lost <= 6 && (!r.s.hunt || r.s.events.some((e) => e.text.includes('圍不住蜘蛛'))), `犧牲 ${lost}`); nests.push(`22 隻對蜘蛛 7 分鐘：犧牲 ${lost}，${r.s.hunt ? '沒抓到' : '抓到了'}`); });
  await t('後腿被咬住就跳不走；蟑螂躲得進大石頭下，也出得來', async () => {
    const s = makeSandboxSave('y1', T0); s.economy = Life.newEconomy(900); const { geom, sim } = load(s, 'leg'); const mk = (kind) => { s.hunt = null; const p = spot(s.feeders); const body = layPrey(s.feeders, ...(Array.isArray(p[0]) ? p[0] : [WORLD.outworld.x0 + 80, WORLD.outworld.y0 + 60]), () => true, kind) || (() => { for (let k = 0; k < 600; k++) { const b = layPrey(s.feeders, WORLD.outworld.x0 + 14 + (k * 37) % 138, WORLD.outworld.y0 + 14 + (k * 23) % 104, () => true, kind); if (b) return b; } return null; })(); s.hunt = { id: 'x', kind, state: 'alive', t: 5, seg: body.seg, heading: body.heading, hp: preyOf(kind).hp, stamina: 1, burst: 0, clamp: 0, clampReady: 0, touched: true, found: T0, firstGrip: 1, maxGrip: 0, tries: 0, wary: 0, lost: 0, meat: [...preyOf(kind).meat], delivered: 0, dropped: 0, taken: 0, roles: {} }; const D = new HuntDirector(s, sim, geom); D.out = {}; D.now = T0; return D; };
    const ws = s.colony.ants.filter((a) => a.caste === 'worker'); const H = mk('cricket'); const hold = preyOf('cricket').jump.hold; const m = s.hunt.seg[3]; const grip = (n) => { s.hunt.roles = {}; for (let i = 0; i < n; i++) { ws[i].x = m[0] + 4; ws[i].y = m[1]; s.hunt.roles[ws[i].id] = { r: 'grip', seg: 3, ang: 0, st: 4 }; } return H.withRole('grip'); }; H.cool.jump = 0; expect(H.jump(grip(hold)) === false && !s.hunt.air, '咬住後腿還跳得走'); H.cool.jump = 0; let ok = false; for (let i = 0; i < 20 && !ok; i++) { H.cool.jump = 0; ok = H.jump(grip(1)); } expect(ok && s.hunt.air.z > 0, '只有一隻咬住時應該跳得走');
    const c = clone(s); const again = new HuntDirector(c, new AntSim(geom, c.colony.ants, { seed: 'z', field: sim.field }), geom); expect(!c.hunt.air && c.hunt.seg.length === 5 && again.fits(c.hunt.seg), '跳到一半重開沒有落地');
    const R = mk('roach'); const yard = s.yard; const i = yard.at.stones.findIndex((q) => q[2] >= HUNT.slab); if (i >= 0) { const [u, v, r] = yard.at.stones[i]; const x = WORLD.outworld.x0 + u; const y = WORLD.outworld.y0 + v; for (let k = 0; k < 24; k++) { const a = k / 24 * Math.PI * 2; const seg = rigidSeg(preyOf('roach'), x - Math.cos(a) * (r + 5), y - Math.sin(a) * (r + 5), a); if (R.fits(seg)) { s.hunt.seg = seg; s.hunt.heading = a; break; } } R.goUnder({ i, x, y, r }); for (let k = 0; k < 90 && s.hunt.air; k++) R.fly(1 / 30); expect(s.hunt.under === i && Math.hypot(s.hunt.seg[0][0] - WORLD.outworld.x0 - u, s.hunt.seg[0][1] - WORLD.outworld.y0 - v) < r, '沒有躲進去'); const V = validateSave(s); expect(V.ok, V.errors.join()); useYard(s); R.comeOut(); for (let k = 0; k < 90 && s.hunt.air; k++) R.fly(1 / 30); expect(s.hunt.under === undefined && R.fits(s.hunt.seg), '出不來'); }
    let big = 0; for (let k = 0; k < 30; k++) if (newYard('grass', ['stones'], 'slab' + k, 0, 0).at.stones.some((q) => q[2] >= HUNT.slab)) big++; expect(big >= 24, `三十座只有 ${big} 座有大石頭`); useYard(null);
  });
  await t('族群夠大才開放：蟋蟀 20、蟑螂 30、蚱蜢 40、蜘蛛 60；麵包蟲不限，難的叫比較多隻', () => {
    const s = makeSandboxSave('b4', T0); s.economy = Life.newEconomy(900); const all = s.colony.ants; const with_ = (n) => { let k = 0; s.colony.ants = all.filter((a) => a.caste !== 'worker' || k++ < n); };
    for (const [kind, need] of [['cricket', 20], ['roach', 30], ['hopper', 40], ['spider', 60]]) { with_(need - 1); const before = s.economy.coins; expect(Life.preyLocked(s, kind) && Life.preyBlock(s, kind).includes(`${need} 隻`) && !Life.placePrey(s, { seg: Array.from({ length: preyOf(kind).segs }, () => [380, 40]), heading: 0 }, T0, kind) && s.economy.coins === before && !s.hunt, `${kind} 沒有擋下`); with_(need); expect(!Life.preyLocked(s, kind) && Life.preyBlock(s, kind) === null, `${kind} 還沒開放`); }
    with_(5); expect(!Life.preyLocked(s, 'mealworm') && Life.preyBlock(s) === null, '新的一窩買不到麵包蟲'); const q = PREY.map((k) => huntQuota(300, preyOf(k).call)); expect(q.join() === '30,35,40,45,50', q.join()); useYard(null);
  });
  await t('跳的時候每一刻都存得了檔：貼著牆跳，尾端也不會跑到餵食區外', () => {
    let frames = 0; let jumps = 0; for (const sb of ['b4', 'y1']) for (const kind of ['cricket', 'hopper']) {
      const s = makeSandboxSave(sb, T0); s.economy = Life.newEconomy(900); const { geom, sim } = load(s, 'wall' + kind); const O = WORLD.outworld; let n = 0;
      for (let k = 0; k < 400 && n < 14; k++) { const x = [O.x0 + 9, O.x1 - 9, O.x0 + 12 + (k * 37) % (O.x1 - O.x0 - 24)][k % 3]; const y = [O.y0 + 12 + (k * 23) % (O.y1 - O.y0 - 24), O.y0 + 9, O.y1 - 9][k % 3]; s.hunt = null; const body = layPrey(s.feeders, x, y, () => true, kind); if (!body || !Life.placePrey(s, body, T0, kind)) continue; s.economy.coins = 900; s.hunt.touched = true; const H = new HuntDirector(s, sim, geom); H.out = {}; H.now = T0; H.cool.jump = 0; const w = s.colony.ants.find((q) => q.caste === 'worker'); w.x = body.seg[3][0] + 4; w.y = body.seg[3][1]; s.hunt.roles[w.id] = { r: 'grip', seg: 3, ang: 0, st: 4 }; if (!H.jump(H.withRole('grip'))) continue; n++; jumps++; while (s.hunt.air) { H.fly(1 / 30); frames++; const v = validateSave(s); expect(v.ok, `${kind} 第 ${jumps} 跳：${v.errors.join('；')}`); useYard(s); } }
    }
    expect(jumps >= 30, `只跳了 ${jumps} 次`); nests.push(`跳 ${jumps} 次、檢查 ${frames} 個瞬間`); useYard(null);
  });
  await t('手札：每一種只記第一次；取名、離開都會留下來；人再多也不會變大', () => {
    const s = makeSandboxSave('b4', T0); const J = s.journal; const ws = s.colony.ants.filter((a) => a.caste === 'worker'); J.moments = []; J.stars = []; Life.note(s, 'egg', '蟻后產下第一顆卵', T0); Life.note(s, 'egg', '蟻后產下第一顆卵', T0 + 5); expect(J.moments.length === 1 && J.moments[0].d === 1, JSON.stringify(J.moments));
    expect(nameAnt(s, ws[4].id, '小黑') && starOf(s, ws[4].id).name === '小黑' && glowOf(s).get(ws[4].id) && glowOf(s).has(ws[0].id), '沒有記住名字'); star(s, ws[5].id, 'find:cricket'); expect(!star(s, ws[6].id, 'find:cricket'), '第一個發現的有兩隻'); const list = roster(s, T0); expect(list[0].name === '小黑' && list.some((q) => q.why.includes('活最久')) && list.length === 3, JSON.stringify(list.map((q) => [q.name, q.why])));
    Life.removeWorker(s, ws[4].id, T0, false, '一隻工蟻被蜘蛛咬死'); expect(J.gone.length === 1 && J.gone[0].name === '小黑' && J.gone[0].e === '被蜘蛛咬死' && !starOf(s, ws[4].id), JSON.stringify(J.gone)); for (let i = 10; i < 60; i++) nameAnt(s, ws[i].id, '名字最多八個字喔'); expect(J.stars.length === 12, `${J.stars.length} 隻`); for (let i = 10; i < 60; i++) Life.removeWorker(s, ws[i].id, T0, false, '一隻工蟻在狩獵中死亡'); expect(J.gone.length <= 20 && validateSave(s).ok, validateSave(s).errors.join()); for (let i = 0; i < 90; i++) moment(s, 'k' + i, '第一次抓到麵包蟲', T0 + i, true, '最多 30 隻一起咬住，沒有損失'); expect(J.moments.length <= 60 && validateSave(s).ok && JSON.stringify(J).length < 14000, `${JSON.stringify(J).length} 字`); nests.push(`手札記滿 ${(JSON.stringify(J).length / 1024).toFixed(1)} KB`); useYard(null);
  });
  await t('v10（0.13.24）的存檔升級：擺法、造景、螞蟻都不變', () => { for (const k of ['b4', 'y1', 'o1']) { const s = makeSandboxSave(k, T0); const old = clone(s); old.formatVersion = 10; const p = prepareSave(old); expect(p.ok && p.migrated && p.save.formatVersion === FORMAT_VERSION, p.errors.join('；')); for (const q of ['leaf', 'yard', 'colony', 'economy', 'refuse']) expect(JSON.stringify(p.save[q]) === JSON.stringify(s[q]), q + ' 變了'); } });
  await t('v9（0.12.14）的存檔升級：其他都不變，手札從舊紀錄補出重要時刻', () => {
    const s = makeSandboxSave('y1', T0); s.life.milestones = { firstEgg: T0 - 5e8, firstWorker: T0 - 4e8, reached20: T0 - 2e8 }; s.life.origin = T0 - 6e8; s.life.tick = Life.tickAt(s.life, T0); s.lastSettledAt = T0; s.life.stats.hunts.won = 3; s.life.diary = [[1, 8, 0, 0, 0, 3, 0, 0], [2, 30, 0, 0, 0, 20, 0, 0], [4, 120, 0, 0, 0, 90, 1, 3]]; s.events = [{ t: T0 - 1e8, type: 'move', text: '蟻后搬進有蓋子的蟻后巢了' }, { t: T0 - 5e7, type: 'leaf', text: '相鄰的兩座巢打通了，螞蟻不用再繞過餵食區', offline: true }]; const old = clone(s); old.formatVersion = 9; delete old.journal; const p = prepareSave(old); expect(p.ok && p.migrated, p.errors.join()); expect(Object.keys(s).every((k) => ['journal', 'formatVersion'].includes(k) || JSON.stringify(p.save[k]) === JSON.stringify(s[k])), '其他資料變了');
    const M = p.save.journal.moments; const has1 = (k) => M.find((m) => m.k === k); expect(has1('egg') && has1('worker') && has1('n100').d === 4 && has1('dark') && has1('door').a === 1 && has1('nest') && has1('yard') && has1('prey-mealworm').d === 0, JSON.stringify(M)); expect(M.every((m, i) => !i || M[i - 1].t <= m.t), '順序不對'); useYard(null);
  });

  await t('280 隻時每步移動計算時間（只記錄，不同裝置會不同）', async () => {
    const s = makeSandboxSave('x280', T0); s.feeders = clone(base.feeders); duoF.setObstacles(dishObstacles(s.feeders)); const sim = new AntSim(duoG, s.colony.ants, { seed: 'speed', field: duoF });
    for (let k = 0; k < 300; k++) sim.step(1 / 30); await yieldUI();
    const t0 = performance.now(); for (let k = 0; k < 600; k++) sim.step(1 / 30); const ms = (performance.now() - t0) / 600; let pen = 0; for (const a of s.colony.ants) if (sim.outsideParts(a.id).length) pen++;
    nests.push(`280 隻每步 ${ms.toFixed(2)} 毫秒`); expect(ms < 20 && pen === 0 && nestAt(s.colony.ants[2].x, s.colony.ants[2].y) !== undefined, `${ms.toFixed(1)} 毫秒、穿牆 ${pen}`);
  });

  const store = new SaveStore(testDb);
  try {
    let cur;
    await t('IndexedDB：建立第一份存檔並讀回', async () => {
      const s = createNewSave('試管一號');
      const w = await store.writeCurrent(s, { expectRevision: null });
      expect(w.revision === 1, '序號應為 1');
      const r = await store.readCurrent();
      expect(r.exists && r.checksumOk, '讀回失敗或校驗碼不符');
      expect(r.save.colony.name === '試管一號' && r.save.colonyId === s.colonyId, '內容不同');
      expect(validateSave(r.save).ok, '讀回的存檔驗證失敗');
      cur = r.save;
    });
    await t('IndexedDB：已有存檔時「新建」不會覆蓋', async () => {
      let conflict = false;
      try { await store.writeCurrent(createNewSave('入侵者'), { expectRevision: null }); } catch (e) { conflict = e instanceof ConflictError; }
      const r = await store.readCurrent();
      expect(conflict && r.save.colony.name === '試管一號', '被覆蓋了');
    });
    await t('IndexedDB：其他視窗已更新時拒絕舊序號寫入', async () => {
      const a = deepClone(cur);
      a.colony.name = '視窗甲';
      const wa = await store.writeCurrent(a, { expectRevision: cur.revision });
      const b = deepClone(cur);
      b.colony.name = '視窗乙';
      let conflict = false;
      try { await store.writeCurrent(b, { expectRevision: cur.revision }); } catch (e) { conflict = e instanceof ConflictError; }
      const r = await store.readCurrent();
      expect(conflict && r.save.colony.name === '視窗甲', '舊序號覆蓋了新資料');
      cur = r.save;
      expect(cur.revision === wa.revision, '序號不一致');
    });
    await t(`IndexedDB：本機備份只保留最近 ${MAX_LOCAL_BACKUPS} 份，最新在前`, async () => {
      for (let i = 0; i < 5; i++) {
        const s = deepClone(cur);
        s.colony.name = '備份' + i;
        await store.addBackup(s, 'manual', Date.now() + i);
      }
      const list = await store.listBackups();
      expect(list.length === MAX_LOCAL_BACKUPS, `實際 ${list.length} 份`);
      expect(list[0].name === '備份4' && list[2].name === '備份2', '順序或內容錯誤');
      expect(list.every((b) => b.checksumOk), '備份校驗碼不符');
    });
    await t('還原流程：備份 → 改名 → 用備份還原，名稱回到原值', async () => {
      const r0 = await store.readCurrent();
      const original = r0.save.colony.name;
      await store.addBackup(r0.save, 'manual');
      const renamed = deepClone(r0.save);
      renamed.colony.name = '改過的名字';
      addEvent(renamed, 'rename', 'test');
      const w1 = await store.writeCurrent(renamed, { expectRevision: r0.save.revision });
      const list = await store.listBackups();
      const p = prepareSave(list[0].save);
      expect(p.ok, '備份無效');
      await store.writeCurrent(p.save, { expectRevision: w1.revision });
      const r2 = await store.readCurrent();
      expect(r2.save.colony.name === original, `名稱為 ${r2.save.colony.name}`);
      expect(r2.save.revision > w1.revision, '還原後序號沒有增加');
    });
    await t('損毀匯入檔不會改動資料庫', async () => {
      const before = JSON.stringify((await store.readCurrent()).save);
      const r = parseImport(good.slice(0, 100));
      expect(!r.ok, '損毀檔被接受');
      const after = JSON.stringify((await store.readCurrent()).save);
      expect(before === after, '資料被改動');
    });
    await t('隔離區可保存損毀資料', async () => {
      await store.quarantine({ broken: true }, 'test');
      expect((await store.countQuarantine()) === 1, '隔離區數量錯誤');
    });
  } finally {
    store.close();
    await SaveStore.deleteDatabase(testDb);
  }

  window.__nests = nests; window.__growth = growth; window.__moves = moves; window.__hunts = Object.fromEntries(Object.entries(hunts).map(([k, r]) => [k, Array.isArray(r) ? r : { found: r.found, grip: r.grip, dead: r.dead, end: r.secs, maxGrip: r.maxGrip, lost: r.lost }]));
  return results;
}

function show() {
  const rows = document.getElementById('rows');
  rows.innerHTML = '';
  let pass = 0;
  for (const r of results) {
    if (r.ok) pass++;
    const tr = document.createElement('tr');
    tr.innerHTML = `<td class="${r.ok ? 'pass' : 'fail'}">${r.ok ? '已通過' : '失敗'}</td><td></td><td></td>`;
    tr.children[1].textContent = r.name;
    tr.children[2].textContent = r.detail;
    rows.append(tr);
  }
  const sum = document.getElementById('sum');
  sum.textContent = `${pass} / ${results.length} 項通過` + (pass === results.length ? '' : '（有失敗項目）');
  sum.className = 'sum ' + (pass === results.length ? 'pass' : 'fail');
  const g = document.getElementById('growth');
  if (g && window.__growth && window.__growth.length) {
    g.innerHTML = '<h2 style="font-size:16px;margin:16px 0 4px">成長結算（測試時鐘，建群後不照顧）</h2>'
      + '<table><thead><tr><th>經過</th><th>工蟻</th><th>卵／幼蟲／蛹</th><th>巢內糖／水</th><th>糖水盤／飲水盤</th></tr></thead><tbody>'
      + window.__growth.map((r) => `<tr><td>${r.h} 小時</td><td>${r.workers}</td><td>${r.eggs}／${r.larvae}／${r.pupae}</td><td>${r.sugar.toFixed(1)}／${r.water.toFixed(1)}</td><td>${r.dishS.toFixed(0)}／${r.dishW.toFixed(0)}</td></tr>`).join('')
      + '</tbody></table><p style="font-size:12px;color:#b9aa92">三種結算方式（一次、分段、每段存檔重開）的結果完全相同才算通過。</p>';
  }
  document.body.dataset.done = '1';
  document.body.dataset.pass = String(pass);
  document.body.dataset.total = String(results.length);
}

document.getElementById('env').textContent = `遊戲版本 ${APP_VERSION}・存檔格式 v${FORMAT_VERSION}・${navigator.userAgent}`;
document.getElementById('run').addEventListener('click', async () => { document.body.dataset.done = ''; await run(); show(); });
run().then(show).catch((err) => { document.getElementById('sum').textContent = '測試中斷：' + err.message; document.body.dataset.done = 'error'; });
