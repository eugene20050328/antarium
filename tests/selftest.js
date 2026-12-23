// 《蟻境》自我測試：只使用暫時資料庫，不碰正式存檔
import { APP_VERSION, FORMAT_VERSION, DB_NAME, MAX_LOCAL_BACKUPS } from '../js/config.js';
import { createNewSave, validateSave, countAnts, migrateSave, prepareSave, addEvent } from '../js/schema.js';
import { buildExport, parseImport } from '../js/backup.js';
import { SaveStore, ConflictError } from '../js/storage.js';
import { cleanName, deepClone, checksumOf } from '../js/util.js';
import { WORLD } from '../js/config.js';
import { tubeGeometry, testMazeGeometry, inWalkable, regionAt, bodyPlan, bodyCircles, isHeadPart, dishObstacles, blocksGate, pilePoint } from '../js/geometry.js';
import { NavField, routeLength } from '../js/nav.js';
import * as Life from '../js/life.js';
import { LIFE, DISH, ANT_MOTION } from '../js/config.js';
import { AntSim } from '../js/sim.js';
import { NESTS, ECON } from '../js/config.js';
import { acrylicGeometry } from '../js/geometry.js';
import { MoveDirector, tripHome } from '../js/move.js';
import { makeSandboxSave } from '../js/sandbox.js';
import { HUNT } from '../js/config.js';
import { HuntDirector, layPrey, preyFree } from '../js/hunt.js';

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

  const nestG = acrylicGeometry(); const nestF = new NavField(nestG);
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

  const scenes = { h5: [tube, tubeField], h24: [nestG, nestF] };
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
      const s = huntSave('h24'); const sim = new AntSim(nestG, s.colony.ants, { seed: 'x', field: nestF }); Life.placePrey(s, { seg: HUNT.mealworm.meat.map((_, i) => [x - i * HUNT.mealworm.gap, y]), heading: 0 }, T0);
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
    s = prepareSave(clone(s)).save; const sim = new AntSim(nestG, s.colony.ants, { seed: 'rm', field: nestF }); const dir = new HuntDirector(s, sim, nestG);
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

  // ---- IndexedDB（暫時資料庫） ----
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

  window.__growth = growth; window.__moves = moves; window.__hunts = Object.fromEntries(Object.entries(hunts).map(([k, r]) => [k, Array.isArray(r) ? r : { found: r.found, grip: r.grip, dead: r.dead, end: r.secs, maxGrip: r.maxGrip, lost: r.lost }]));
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
