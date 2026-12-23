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
      ants.forEach((a) => sim.setDishTask(a.id, { x, y }, 'out', tube.gate.outworld));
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
  const growth = [];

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
    const a = clone(base); a.food.sugarWater = 0; a.food.water = 0; a.colony.store = { sugar: 0, water: 0 };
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
    const a = clone(base); a.food.sugarWater = 12;
    const x1 = Life.fillDish(a, 'sugar'); const x2 = Life.fillDish(a, 'sugar'); const x3 = Life.fillDish(a, 'sugar');
    expect(x1 === LIFE.dishCapacity - 12 && x2 === 0 && x3 === 0 && a.food.sugarWater === LIFE.dishCapacity, `${x1}/${x2}/${x3}`);
  });

  await t('舊存檔（格式 v1）升級到 v2：名稱、編號、個體不變，生命週期從開啟時開始', () => {
    const v1 = clone(base); v1.formatVersion = 1;
    delete v1.feeders; delete v1.life; delete v1.colony.store; v1.colony.brood = { eggs: 0, larvae: 0, pupae: 0 };
    const before = JSON.stringify({ n: v1.colony.name, id: v1.colonyId, ants: v1.colony.ants });
    const p = prepareSave(v1);
    expect(p.ok && p.migrated && p.save.formatVersion === 2, p.errors.join('；'));
    expect(before === JSON.stringify({ n: p.save.colony.name, id: p.save.colonyId, ants: p.save.colony.ants }), '內容改變');
    expect(p.save.life.origin === null && v1.formatVersion === 1, '起點或原檔不正確');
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

  window.__growth = growth;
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
