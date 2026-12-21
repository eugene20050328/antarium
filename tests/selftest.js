// 《蟻境》自我測試：只使用暫時資料庫，不碰正式存檔
import { APP_VERSION, FORMAT_VERSION, DB_NAME, MAX_LOCAL_BACKUPS } from '../js/config.js';
import { createNewSave, validateSave, countAnts, settle, migrateSave, prepareSave, addEvent } from '../js/schema.js';
import { buildExport, parseImport } from '../js/backup.js';
import { SaveStore, ConflictError } from '../js/storage.js';
import { cleanName, deepClone, checksumOf } from '../js/util.js';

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
  await t('驗證拒絕：負數的卵', () => expect(!bad((s) => { s.colony.brood.eggs = -1; }).ok, '未拒絕'));
  await t('驗證拒絕：個體位置超出桌面', () => expect(!bad((s) => { s.colony.ants[3].x = 99999; }).ok, '未拒絕'));
  await t('驗證拒絕：較新的存檔格式', () => {
    const v = bad((s) => { s.formatVersion = FORMAT_VERSION + 1; });
    expect(!v.ok && v.status === 'newer', '狀態應為 newer');
  });
  await t('驗證拒絕：不是蟻境存檔', () => expect(!validateSave({ kind: 'x' }).ok, '未拒絕'));

  await t('結算：時間前進會推進，時間倒退不回撥', () => {
    const s = createNewSave('時鐘');
    const t0 = s.lastSettledAt;
    let r = settle(s, t0 + 60000);
    expect(r.advancedMs === 60000 && s.lastSettledAt === t0 + 60000, '前進錯誤');
    r = settle(s, t0 - 3600000);
    expect(r.clockBack && r.advancedMs === 0 && s.lastSettledAt === t0 + 60000, '倒退時被回撥');
    r = settle(s, t0 + 60000);
    expect(r.advancedMs === 0, '重複結算');
  });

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
  document.body.dataset.done = '1';
  document.body.dataset.pass = String(pass);
  document.body.dataset.total = String(results.length);
}

document.getElementById('env').textContent = `遊戲版本 ${APP_VERSION}・存檔格式 v${FORMAT_VERSION}・${navigator.userAgent}`;
document.getElementById('run').addEventListener('click', async () => { document.body.dataset.done = ''; await run(); show(); });
run().then(show).catch((err) => { document.getElementById('sum').textContent = '測試中斷：' + err.message; document.body.dataset.done = 'error'; });
