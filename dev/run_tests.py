"""開發用：第 1 天電腦瀏覽器預覽測試（Playwright + Google Chrome 無頭模式）

注意：這些是「電腦預覽」結果，不能代替 iPhone 8 Plus 真機驗收。
用法：python3 dev/run_tests.py [輸出目錄]
會在暫存目錄模擬 GitHub Pages：
  /             → 假的「履歷」網站（確認不會被刪資料）
  /antarium/     → 正式網址
  /antarium-test/→ 測試網址
"""
import json
import os
import pathlib
import math
import platform
import re
import shutil
import subprocess
import sys
import tempfile
import time
import traceback

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from serve import start  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

SRC = pathlib.Path(__file__).resolve().parent.parent
FMT = int(re.search(r'FORMAT_VERSION = (\d+)', (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1))
OUT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else SRC / 'dev' / 'test-output')
OUT.mkdir(parents=True, exist_ok=True)
WORK = pathlib.Path(tempfile.mkdtemp(prefix='antarium-test-'))
SRV = WORK / 'srv'
BUILDS = WORK / 'builds'
DB = 'antarium::/antarium/'
IGNORE = shutil.ignore_patterns('dev', 'test-output', '*.zip', '__pycache__')

results = []
page_errors = []
# 壓克力巢和石膏巢從 0.9.7 起不再販售；第 5～10 組要確認舊存檔照樣能搬完，所以打開測試用的舊商品
OLD_SHOP = {'on': True}
OLD_BUILDS = {'0.1.1': os.environ.get('ANTARIUM_DAY1_BUILD'), '0.4.0': os.environ.get('ANTARIUM_OLD_BUILD')}
# 巢的尺寸直接從 config.js 讀出，不在測試裡另寫一份
NEST_JSON = subprocess.run(['node', '--input-type=module', '-e', f"const m = await import('{(SRC / 'js/config.js').as_uri()}'); console.log(JSON.stringify(m.WORLD.acrylic))"], capture_output=True, text=True).stdout.strip()


def record(tid, name, ok, expected, actual, steps):
    status = ok if isinstance(ok, str) else ('已通過' if ok else '失敗')
    results.append({'id': tid, 'name': name, 'status': status,
                    'expected': expected, 'actual': actual, 'steps': steps})
    print({'已通過': 'PASS ', '失敗': 'FAIL ', '未測': 'SKIP '}[status] + tid + ' ' + name + ' — ' + actual, flush=True)
    if os.environ.get('ANTARIUM_STOP_AFTER') == tid:
        raise SystemExit(0)


def make_build(version, drop=None):
    d = BUILDS / version
    if d.exists():
        shutil.rmtree(d)
    shutil.copytree(SRC, d, ignore=IGNORE)
    for f in ['js/config.js', 'sw.js', 'tests/boot.js']:
        p = d / f
        s = p.read_text(encoding='utf-8')
        s = re.sub(r"(APP_VERSION = |const VERSION = |EXPECTED = )'[^']+'", lambda m: m.group(1) + f"'{version}'", s)
        p.write_text(s, encoding='utf-8')
    if drop:
        (d / drop).unlink()
    return d


def deploy(build, path='antarium'):
    dest = SRV / path
    if dest.exists():
        shutil.rmtree(dest)
    # 用「現在」當檔案時間，像真正重新發布一樣（否則伺服器會回 304，Chrome 以為沒有更新）
    shutil.copytree(build, dest, copy_function=shutil.copy)
    now = time.time()
    for f in dest.rglob('*'):
        if f.is_file():
            os.utime(f, (now, now))


JS_READ = """async (name) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const rec = await new Promise((res) => { const q = db.transaction('slots').objectStore('slots').get('current'); q.onsuccess = () => res(q.result); });
  const backups = await new Promise((res) => { const q = db.transaction('backups').objectStore('backups').getAll(); q.onsuccess = () => res(q.result); });
  const quar = await new Promise((res) => { const q = db.transaction('quarantine').objectStore('quarantine').count(); q.onsuccess = () => res(q.result); });
  db.close();
  return { rec, backups: backups.map(b => ({ reason: b.reason, name: b.name, revision: b.revision, colonyId: b.colonyId })), quar };
}"""

JS_WRITE = """async ([name, rec]) => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  await new Promise((res, rej) => { const tx = db.transaction('slots', 'readwrite'); tx.objectStore('slots').put(rec, 'current'); tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  db.close();
}"""


def db_read(page):
    return page.evaluate(JS_READ, DB)


def hud(page):
    return page.evaluate("""() => ({ name: document.querySelector('#hudName').textContent,
      id: '#' + window.__antarium.state.save.colonyId.slice(0, 8), counts: document.querySelector('#hudCounts').textContent,
      save: document.querySelector('#hudSave').hidden && window.__antarium.state.lastSaveOk ? '已儲存' : document.querySelector('#hudSave').textContent,
      colonyId: window.__antarium.state.save && window.__antarium.state.save.colonyId,
      version: window.__antarium.version })""")


def wait_play(page, timeout=15000):
    page.wait_for_selector('#hud:not([hidden])', timeout=timeout)



def go(pg, name):
    """用介面打開一頁。0.8 起備份與開發者資料收在「設定」裡；舊版還在下方按鈕上"""
    if not pg.is_hidden('#panel'):
        pg.click('#panelClose')
    if name in ('backup', 'status') and not pg.query_selector(f'#toolbar .tool[data-panel={name}]'):
        pg.click('#toolbar .tool[data-panel=settings]'); pg.click('#goBackup' if name == 'backup' else '#goStatus')
    else:
        pg.click(f'#toolbar .tool[data-panel={name}]')


def rename(pg, name):
    """用介面改名：確保族群面板開著再按「修改名稱」"""
    if not pg.is_hidden('#panel'):
        pg.click('#panelClose')
    pg.click('#colonyChip'); pg.click('#panelEdit')
    pg.fill('#nameInput', name)
    pg.click('#modal .btn.primary')
    # 等到真的寫進資料庫（避免太快關閉分頁）
    for _ in range(50):
        rec = pg.evaluate(JS_READ, DB)['rec']
        if rec and rec['save']['colony']['name'] == name:
            return True
        time.sleep(0.1)
    return False


def attach(page, label):
    page.on('pageerror', lambda e: page_errors.append(f'[{label}] {e}'))
    page.on('console', lambda m: page_errors.append(f'[{label}] console.{m.type}: {m.text}') if m.type == 'error' else None)


# ---------- 第 5 天：金幣、補購、搬家（使用測試存檔與測試時鐘） ----------
S = 'window.__antarium.state'
CENSUS = '''(() => { const A = window.__antarium; const s = A.state.save; const c = A.Life.moveCensus(s); const n = A.Life.counts(s);
  const sum = (k) => c.old[k] + c.between[k] + c.nest[k];
  return { q: sum('queens'), w: sum('workers'), b: sum('brood'), workers: n.workers, brood: n.brood, moving: !!s.move, go: !!(s.move && s.move.queenGo), found: !!(s.move && s.move.found),
    carry: s.move ? Object.keys(s.move.carry).length : 0, coins: s.economy.coins, nest: s.economy.spent.nest, type: s.colony.nest.type, id: s.colonyId,
    qx: s.colony.ants[0].x, pen: A.state.navCheck.frames, rep: A.state.sim.stats.repairs, tele: A.state.sim.stats.teleports,
    ids: s.colony.ants.map(a => a.id).sort().join(), sites: [c.old.workers, c.between.workers, c.nest.workers] }; })()'''


def day5(browser, base):
    main_db = lambda pg: pg.evaluate(JS_READ, DB)['rec']
    # P42 19 隻邊界
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'w19'); pg.clock.install(time=1798000000)
        pg.goto(base); pg.wait_for_selector('#btnCreate')
        pg.click('#btnCreate'); pg.fill('#nameInput', '正式族群'); pg.click('#modal .btn.primary'); wait_play(pg); pg.clock.run_for(1000)
        pg.evaluate("window.__antarium.saveNow('t')"); pg.clock.run_for(500)
        go(pg, 'status'); pg.clock.run_for(200)
        with pg.expect_navigation():
            pg.click('#goW19')
        wait_play(pg); pg.clock.run_for(800)
        official = json.dumps(main_db(pg)['save'], sort_keys=True)
        go(pg, 'shop'); pg.clock.run_for(300)
        a = pg.evaluate("({ hint: document.querySelector('#moveHint').textContent, dis: document.querySelector('#btnMoveNest').disabled, lack: document.querySelector('#btnBuyLack').textContent })")
        pg.screenshot(path=str(OUT / 'shop_w19.png'))
        pg.click('#btnBuyLack'); pg.clock.run_for(100); pg.locator('#modal .btn.primary').dblclick(); pg.clock.run_for(800)
        b = pg.evaluate("({ hint: document.querySelector('#moveHint').textContent, dis: document.querySelector('#btnMoveNest').disabled, lack: !!document.querySelector('#btnBuyLack'), ok: (document.querySelector('#lackOk')||{}).textContent, coins: window.__antarium.state.save.economy.coins, hud: document.querySelector('.colony-pop').textContent })")
        pg.clock.fast_forward(29 * 60 * 1000); pg.clock.run_for(1500); go(pg, 'shop'); pg.clock.run_for(300)
        c1 = pg.evaluate("({ w: window.__antarium.Life.workforce(window.__antarium.state.save), dis: document.querySelector('#btnMoveNest').disabled })")
        pg.clock.fast_forward(90 * 1000); pg.clock.run_for(1500); go(pg, 'shop'); pg.clock.run_for(300)
        c2 = pg.evaluate("({ w: window.__antarium.Life.workforce(window.__antarium.state.save), dis: document.querySelector('#btnMoveNest').disabled })")
        ok = (a['dis'] and '19 / 20' in a['hint'] and '補 1 隻' in a['lack'] and '20' in a['lack'] and b['dis'] and not b['lack'] and '適應完就夠了' in (b['ok'] or '') and b['coins'] == 380
              and '1 隻適應中' in b['hud'] and c1['dis'] and c1['w']['adapted'] == 19 and not c2['dis'] and c2['w']['adapted'] == 20)
        record('P42', '19 隻不能搬：補足差額只買 1 隻，連點只扣一次；適應滿 30 分鐘變 20 隻才能搬', ok, '搬家鈕停用 → 買 1 隻剩 380 金幣、不再提供購買差額 → 29 分鐘仍停用 → 30 分鐘後可用',
               f"{a['hint']}；按鈕「{a['lack']}」；購買後 {b['coins']} 金幣、{b['hud']}；29 分鐘後 {c1['w']['adapted']} 隻（{'停用' if c1['dis'] else '可用'}）；30 分鐘後 {c2['w']['adapted']} 隻（{'停用' if c2['dis'] else '可用'}）",
               '狀態 → 測試：19 隻工蟻 → 商店')
        pg.click('#panelClose'); pg.click('#sandboxChip'); pg.clock.run_for(100)
        with pg.expect_navigation():
            pg.click('#modal .btn.primary')
        wait_play(pg)
        name = pg.text_content('#hudName'); hid = pg.is_hidden('#sandboxChip')
        # 回到正式族群前，正式資料庫一個字都沒變
        now_id = main_db(pg)['save']['colonyId']
        record('P43', '測試模式使用分開的資料庫，離開後正式族群不變', json.loads(official)['colony']['name'] == '正式族群' and name == '正式族群' and hid and now_id == json.loads(official)['colonyId'],
               '測試期間正式存檔不變；離開後回到原本的族群', f'離開後顯示「{name}」，族群編號相同：{now_id == json.loads(official)["colonyId"]}', '測試模式 → 點右上角 → 回到正式族群')
        ctx.close()
    except Exception as e:
        record('P42', '19／20 隻邊界', False, '符合', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')

    # P44～P47 搬家中途關閉
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'move'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=w20'); wait_play(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); pg.clock.run_for(800)
        rep0 = pg.evaluate(CENSUS)
        go(pg, 'shop'); pg.clock.run_for(300)
        prev = pg.evaluate('''() => { const c = document.querySelector('#nestPreview'); const g = c.getContext('2d'); const N = %s; const k = c.width / (N.x1 - N.x0 + 12);
          const lum = (x, y) => { const d = g.getImageData(Math.round((x - N.x0 + 6) * k), Math.round((y - N.y0 + 6) * k), 1, 1).data; return 0.3 * d[0] + 0.59 * d[1] + 0.11 * d[2]; };
          return { rooms: N.rooms.map(r => Math.round(lum((r.r[0] + r.r[2]) / 2, (r.r[1] + r.r[3]) / 2))), wall: Math.round(lum(520, 33)) }; }''' % NEST_JSON)
        pg.click('#btnMoveNest'); pg.clock.run_for(100); pg.locator('#modal .btn.primary').dblclick(); pg.clock.run_for(1000)
        first = pg.evaluate(CENSUS)
        log = []; bad = []; stages = {'偵察中': lambda c: c['moving'] and not c['found'], '搬運中': lambda c: c['carry'] >= 2, '蟻后在路上': lambda c: c['go'] and 330 < c['qx'] < 440}
        done_t = 0; last = first
        for step in range(400):
            pg.clock.run_for(1000); done_t += 1
            c = pg.evaluate(CENSUS); last = c
            if c['q'] != 1 or c['w'] != c['workers'] or c['b'] != c['brood']: bad.append((done_t, c))
            hit = next((k for k, f in stages.items() if f(c)), None)
            if hit:
                stages.pop(hit)
                pg.screenshot(path=str(OUT / f'move_{len(log)}.png'))
                if hit == '搬運中':
                    ctx.set_offline(True)       # 離線重開
                pg.evaluate("window.__antarium.freeze(true)"); c = pg.evaluate(CENSUS); pg.evaluate("window.__antarium.saveNow('t')"); pg.clock.run_for(300)
                if hit == '蟻后在路上':
                    # 真的關掉分頁再開新分頁
                    pg.close(); pg = ctx.new_page(); attach(pg, 'move-reopen'); pg.clock.install(time=1798000000 + 3600); pg.goto(base + '?sandbox=w20')
                else:
                    pg.reload()
                wait_play(pg); d = pg.evaluate(CENSUS)
                if hit == '搬運中': ctx.set_offline(False)
                same = d['q'] == 1 and set(c['ids'].split(',')) <= set(d['ids'].split(',')) and d['b'] == d['brood'] and d['w'] == d['workers'] and d['nest'] == 240 and d['id'] == c['id'] and d['rep'] == 0 and d['moving'] and abs(d['qx'] - c['qx']) < 8   # 重開到讀數之間她會繼續走一兩秒
                if hit != '蟻后在路上': same = same and d['ids'] == c['ids']   # 隔 1 小時才重開的那次會有新工蟻羽化
                if not same: print('  P44', hit, json.dumps({k: (c[k], d[k]) for k in ('q', 'w', 'workers', 'b', 'brood', 'nest', 'rep', 'moving', 'qx')}, ensure_ascii=False), '少了', set(c['ids'].split(',')) - set(d['ids'].split(',')), flush=True)
                log.append((hit, same, d['sites'], d['carry'], d['coins'], round(abs(d['qx'] - c['qx']), 1)))
            if not c['moving'] and c['type'] == 'acrylic': break
        ok = len(log) == 3 and all(x[1] for x in log) and not bad
        record('P44', '搬到一半關閉再開啟（偵察中、搬運中離線、蟻后在路上），蟻后唯一、合計正確、不重複扣款', ok,
               '三次重開後（第三次隔 1 小時）：蟻后 1、原有個體都在、試管＋路上＋新巢＝全群、巢只扣 240、蟻后從原處接著走、不需位置修正',
               '；'.join(f"{h}：{'一致' if s else '不一致'}（試管／路上／新巢工蟻 {'/'.join(map(str, st))}，搬運中 {cr}，金幣 {co}，蟻后前進 {q} mm）" for h, s, st, cr, co, q in log) + (f'；異常 {bad[:1]}' if bad else ''), '測試：20 隻工蟻 → 購買並搬家 → 不同階段重新載入或關閉分頁')
        pg.clock.run_for(1500)
        dbs = pg.evaluate(JS_READ, 'antarium-sandbox::/antarium/::w20'); sv = dbs['rec']['save']
        ok = (last['type'] == 'acrylic' and last['nest'] == 240 and first['nest'] == 240 and first['coins'] == 160 and set(rep0['ids'].split(',')) <= set(last['ids'].split(',')) and last['id'] == rep0['id'] and last['pen'] == 0 and last['tele'] == 0
              and sv['colony']['nest']['type'] == 'acrylic' and sv['move'] is None and 'before-move' in [b['reason'] for b in dbs['backups']])
        record('P45', '搬家完成：同一個族群編號、個體一隻不少、金幣只扣一次、先自動備份，資料庫同步', ok, '住處變成壓克力巢；穿牆 0、瞬移 0；連點「購買並搬家」只扣 240',
               f"{done_t} 秒完成；族群編號{'相同' if last['id'] == rep0['id'] else '不同'}；原有個體{'都在' if set(rep0['ids'].split(',')) <= set(last['ids'].split(',')) else '有遺失'}；巢扣款 {last['nest']}；穿牆 {last['pen']}；瞬移 {last['tele']}；備份 {[b['reason'] for b in dbs['backups']]}", '等到右上角的搬家進度消失')

        # P46 關掉房間名稱仍分得出房間與牆
        pg.click('#btnFit'); pg.clock.run_for(400); pg.screenshot(path=str(OUT / 'nest_labels.png'))
        go(pg, 'settings'); pg.clock.run_for(200); pg.click('#btnLabels'); pg.clock.run_for(300); pg.click('#panelClose'); pg.clock.run_for(300)
        pg.screenshot(path=str(OUT / 'nest_nolabels.png'))
        lum = pg.evaluate('''() => { const A = window.__antarium; const cv = document.querySelector('#stage'); const g = cv.getContext('2d'); const N = %s; const k = cv.width / cv.clientWidth;
          const lum = (x, y) => { const [sx, sy] = A.camera.worldToScreen(x, y); const d = g.getImageData(Math.round(sx * k) - 3, Math.round(sy * k) - 3, 7, 7).data; const v = []; for (let i = 0; i < d.length; i += 4) v.push(0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]); return v.sort((a, b) => a - b)[Math.floor(v.length * 0.7)]; };
          return { rooms: N.rooms.map(r => Math.round(Math.max(lum(r.r[0] + 5, r.r[3] - 4), lum(r.r[2] - 4, r.r[3] - 4)))), walls: [[520, 33], [499, 46], [499, 70], [560, 46], [560, 70], [520, 83], [464, 38], [464, 78]].map(p => Math.round(lum(...p))) }; }''' % NEST_JSON)
        kept = pg.evaluate("window.__antarium.state.save.settings.nestLabels") is False
        ok = min(lum['rooms']) - max(lum['walls']) > 60 and kept
        record('P46', '關掉房間名稱後，房間、走道和牆仍分得清楚', ok, '每間房的地面都比每一處牆亮至少 60（0～255）', f"房間亮度 {lum['rooms']}；牆亮度 {lum['walls']}", '商店 → 隱藏房間名稱')
        record('P47', '商品預覽與到貨一致：同一份尺寸、同一個繪圖函式', min(prev['rooms']) - prev['wall'] > 60 and len(prev['rooms']) == 7, '預覽圖在每間房的位置都是淺色地面，牆的位置是深色', f"預覽房間亮度 {prev['rooms']}；牆 {prev['wall']}", '商店 → 透明壓克力巢')

        # P48 搬完後照常覓食與產卵
        t0 = pg.evaluate("({ d: window.__antarium.state.save.life.stats.delivered.sugar + window.__antarium.state.save.life.stats.delivered.water, c: window.__antarium.state.save.economy.earned.delivery, l: window.__antarium.state.save.life.stats.laid })")
        carried = 0
        for _ in range(60):
            pg.clock.run_for(5000)
            carried = max(carried, pg.evaluate("window.__antarium.state.carry.size"))
        t1 = pg.evaluate("({ d: window.__antarium.state.save.life.stats.delivered.sugar + window.__antarium.state.save.life.stats.delivered.water, c: window.__antarium.state.save.economy.earned.delivery, l: window.__antarium.state.save.life.stats.laid, old: window.__antarium.Life.moveCensus(window.__antarium.state.save).old, pen: window.__antarium.state.navCheck.frames })")
        ok = t1['d'] > t0['d'] and t1['c'] - t0['c'] > 0 and carried > 0 and t1['pen'] == 0 and t1['old']['workers'] == 0
        record('P48', '搬完後工蟻從新巢外出覓食、搬回儲藏室並有收入，沒有螞蟻跑回試管', ok, '5 分鐘內有搬回與收入，試管內 0 隻', f"搬回 {t1['d'] - t0['d']:.0f} 滴、收入 +{t1['c'] - t0['c']}；試管內工蟻 {t1['old']['workers']}；穿牆 {t1['pen']}", '搬完後觀察 5 分鐘')
        ctx.close()
    except Exception as e:
        record('P44', '搬家流程', False, '完成', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')

    # P49 旋轉暫停
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'rotate'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=w20'); wait_play(pg); pg.clock.run_for(500)
        go(pg, 'shop'); pg.clock.run_for(200); pg.click('#btnMoveNest'); pg.clock.run_for(100); pg.click('#modal .btn.primary'); pg.clock.run_for(45000)
        P = "JSON.stringify(window.__antarium.state.save.colony.ants.map(a => [a.x, a.y]))"
        pg.set_viewport_size({'width': 414, 'height': 736}); time.sleep(0.4); pg.clock.run_for(500); p1 = pg.evaluate(P); pg.clock.run_for(8000); p2 = pg.evaluate(P)
        shown = pg.is_visible('#rotate')
        pg.set_viewport_size({'width': 736, 'height': 414}); time.sleep(0.4); pg.clock.run_for(6000); p3 = pg.evaluate(P); c = pg.evaluate(CENSUS)
        record('P49', '搬家時轉成直向：顯示橫放提示、螞蟻停住；轉回後繼續搬', shown and p1 == p2 and p3 != p2 and c['q'] == 1 and c['w'] == c['workers'] and c['moving'],
               '直向 8 秒內位置完全不變；轉回後繼續移動', f"提示{'顯示' if shown else '未顯示'}；直向時位置{'不變' if p1 == p2 else '改變'}；轉回後{'繼續移動' if p3 != p2 else '停住'}", '搬家中轉直向再轉回')
        # P50 小螢幕版面與觸控尺寸
        pg.evaluate("location.href = location.pathname"); pg.wait_for_selector('#btnCreate'); pg.click('#btnCreate'); pg.fill('#nameInput', '版面'); pg.click('#modal .btn.primary'); wait_play(pg); pg.clock.run_for(300)
        out = []; good = True
        for w, hh in [(568, 320), (667, 375), (736, 414)]:
            pg.set_viewport_size({'width': w, 'height': hh}); pg.clock.run_for(2500)
            tb = pg.evaluate("(() => { const r = document.querySelector('#toolbar').getBoundingClientRect(); return [r.left, r.right, innerWidth, Math.min(...[...document.querySelectorAll('#toolbar .tool')].filter(b => !b.hidden).map(b => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))]; })()")
            go(pg, 'shop')
            pg.clock.run_for(200)
            bt = pg.evaluate("(() => { const b = [...document.querySelectorAll('#panelBody button')]; const p = document.querySelector('#panelBody'); return [Math.min(...b.map(x => x.getBoundingClientRect().height)), p.scrollWidth <= p.clientWidth]; })()")
            pg.screenshot(path=str(OUT / f'shop_{w}.png')); pg.click('#panelClose')
            g = tb[0] >= 0 and tb[1] <= tb[2] and tb[3] >= 44 and bt[0] >= 44 and bt[1]; good = good and g
            out.append(f'{w}×{hh}：工具列 {tb[0]:.0f}～{tb[1]:.0f}、最小鍵 {tb[3]:.0f}、商店鈕 {bt[0]:.0f}')
        record('P50', '下方五個按鈕與商店在三種橫向尺寸都放得下，觸控熱區至少 44 點', good, '不超出畫面、熱區 ≥ 44', '；'.join(out), '改變視窗大小')
        ctx.close()
    except Exception as e:
        record('P49', '搬家時旋轉', False, '暫停', repr(e)[:300] + traceback.format_exc(limit=2), '旋轉')


# ---------- 第 6 天：狩獵 ----------
HUNT = """(() => { const A = window.__antarium; const s = A.state.save; const H = s.hunt; const n = A.Life.counts(s);
  const r = {}; if (H) for (const q of Object.values(H.roles)) r[q.r] = (r[q.r] || 0) + 1;
  return { on: !!H, state: H && H.state, t: H && H.t, hp: H && H.hp, r, seg: H && JSON.stringify(H.seg), pieces: H ? H.meat.reduce((p, q) => p + q, 0) + (r.carry || 0) + H.delivered + H.dropped + H.taken : null,
    del: H ? H.delivered : 0, lost: H ? H.lost : 0, workers: n.workers, pos: JSON.stringify(s.colony.ants.map(a => [a.x, a.y])), tick: s.life.tick, prey: s.economy.spent.prey, meat: s.economy.earned.meat,
    protein: s.colony.store.protein, stats: s.life.stats.hunts, pen: A.state.navCheck.frames, tele: A.state.sim.stats.teleports, rep: A.state.sim.stats.repairs, text: document.querySelector('#huntText').textContent, bar: !document.querySelector('#huntBar').hidden,
    held: [...A.state.sim.agents.values()].filter(g => g.hold || (g.task && /^hunt:/.test(g.task.key))).length, view: JSON.stringify(A.camera.getState()) }; })()"""


def put_prey(pg, x, y, twice=False):
    if not pg.is_hidden('#panel'):
        pg.click('#panelClose')
    if pg.is_hidden('#toolbar'):
        pg.click('#huntMenu')
    go(pg, 'feed'); pg.clock.run_for(150); pg.click('#btnPrey'); pg.click('[data-prey=mealworm]'); pg.clock.run_for(150)
    sx, sy = pg.evaluate(f'window.__antarium.camera.worldToScreen({x}, {y})')
    pg.mouse.click(sx, sy)
    if twice:
        pg.mouse.click(sx, sy)
    pg.clock.run_for(400)


def day6(browser, base):
    # P51 發現 → 召集 → 咬住 → 搬運，中途重開
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'hunt'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=h24'); wait_play(pg); pg.clock.run_for(600)
        put_prey(pg, 385, 60, twice=True); a0 = pg.evaluate(HUNT)
        seen = []; log = []; bad = []; last = a0
        want = {'咬住時': lambda c: c['r'].get('grip', 0) >= 2, '搬運時': lambda c: c['r'].get('carry', 0) >= 1 and c['del'] >= 1}
        secs = 0
        for _ in range(420):
            pg.clock.run_for(1000); secs += 1; c = pg.evaluate(HUNT)
            if not c['on']: break
            last = c
            for k in c['r']:
                if k not in seen: seen.append(k)
            if c['pieces'] != 12: bad.append((secs, c['pieces']))
            hit = next((k for k, f in want.items() if f(c)), None)
            if hit:
                want.pop(hit); pg.screenshot(path=str(OUT / f'hunt_{len(log)}.png'))
                pg.evaluate("window.__antarium.freeze(true)"); c = pg.evaluate(HUNT); pg.evaluate("window.__antarium.saveNow('t')"); pg.clock.run_for(300)
                pg.reload(); wait_play(pg); d = pg.evaluate(HUNT)
                near = max(max(abs(p[0] - q[0]), abs(p[1] - q[1])) for p, q in zip(json.loads(d['seg']), json.loads(c['seg']))) < 2.5   # 重開後到讀取之間會多走不到 1 秒
                same = d['on'] and near and d['workers'] == c['workers'] and d['prey'] == 20 and d['meat'] == c['meat'] and d['pieces'] == 12 and sum(d['r'].values()) == sum(c['r'].values()) and d['rep'] == 0 and d['bar']
                log.append((hit, same))
        e = pg.evaluate(HUNT)
        order = [k for k in seen if k in ('patrol', 'inspect', 'recruit', 'attack', 'grip', 'cut', 'carry')]
        ok = (a0['on'] and a0['prey'] == 20 and not e['on'] and e['stats']['won'] == 1 and e['stats']['meat'] == 12 and e['meat'] == 24 and e['prey'] == 20 and not bad and len(log) == 2 and all(x[1] for x in log)
              and all(k in seen for k in ('attack', 'grip', 'cut', 'carry')) and e['pen'] == 0 and e['tele'] == 0 and e['workers'] == a0['workers'] - e['stats']['lost'])
        record('P51', '狩獵：發現、召集、咬住、分解、搬回；咬住時與搬運時重開，食物、傷亡、扣款都不重複', ok, '連點只放一隻並扣 20；12 份全部搬回（收入 24）；兩次重開後獵物位置、參與的工蟻、份數一致；穿牆 0、瞬移 0',
               f"{secs} 秒結束；出現過 {'→'.join(order)}；重開 {[(h, '一致' if s else '不一致') for h, s in log]}；搬回 {e['stats']['meat']} 份、收入 {e['meat']}、扣款 {e['prey']}、損失 {e['stats']['lost']} 隻（工蟻 {a0['workers']} → {e['workers']}）；穿牆 {e['pen']}、瞬移 {e['tele']}" + (f'；份數異常 {bad[:2]}' if bad else ''), '狀態 → 狩獵：24 隻工蟻 → 餵食 → 放入麵包蟲 → 點覓食區')

        # P52 暫停、慢速、縮放
        put_prey(pg, 385, 62)
        for _ in range(200):
            pg.clock.run_for(1000)
            if pg.evaluate(HUNT)['r'].get('grip', 0) >= 2: break
        pg.click('#huntPause'); pg.clock.run_for(200); b1 = pg.evaluate(HUNT)
        pg.mouse.move(150, 200)
        pg.evaluate("window.__antarium.camera.zoomAt(200, 150, 1.6)"); pg.clock.run_for(20000); b2 = pg.evaluate(HUNT)
        pg.screenshot(path=str(OUT / 'hunt_paused.png'))
        pg.click('#huntPause'); pg.clock.run_for(100)
        rate = []
        for _ in range(3):
            t0 = pg.evaluate(HUNT)['t']; pg.clock.run_for(4000); rate.append(round((pg.evaluate(HUNT)['t'] - t0) / 4, 2)); pg.click('#huntSpeed'); pg.clock.run_for(50)
        ok = b1['pos'] == b2['pos'] and b1['seg'] == b2['seg'] and b1['t'] == b2['t'] and b2['tick'] > b1['tick'] and b1['view'] != b2['view'] and abs(rate[0] - 1) < .08 and abs(rate[1] - .5) < .06 and abs(rate[2] - .25) < .05
        record('P52', '暫停時獵物與工蟻完全不動，仍可縮放，日常成長照常；半速與四分之一速正確', ok, '暫停 20 秒位置不變、成長照走；播放倍率 1／0.5／0.25',
               f"暫停時位置{'不變' if b1['pos'] == b2['pos'] and b1['seg'] == b2['seg'] else '改變'}；成長步數 +{b2['tick'] - b1['tick']}；鏡頭{'可縮放' if b1['view'] != b2['view'] else '不能縮放'}；倍率 {rate}", '狩獵列：暫停 → 縮放 → 繼續 → 速度')

        # P53 旋轉暫停
        pg.set_viewport_size({'width': 414, 'height': 736}); time.sleep(0.4); pg.clock.run_for(400); c1 = pg.evaluate(HUNT); pg.clock.run_for(8000); c2 = pg.evaluate(HUNT); shown = pg.is_visible('#rotate')
        pg.set_viewport_size({'width': 736, 'height': 414}); time.sleep(0.4); pg.clock.run_for(3000); c3 = pg.evaluate(HUNT)
        record('P53', '狩獵中轉成直向：暫停並保留現況，轉回後從原位置繼續', shown and c1['seg'] == c2['seg'] and c1['pos'] == c2['pos'] and c1['t'] == c2['t'] and c3['t'] > c2['t'],
               '直向 8 秒內完全不變；轉回後繼續', f"直向時{'不變' if c1['seg'] == c2['seg'] and c1['pos'] == c2['pos'] else '改變'}；狩獵秒數 {c1['t']:.1f} → {c2['t']:.1f} → {c3['t']:.1f}", '狩獵中旋轉兩次')

        # P54 鑷子移除
        for _ in range(120):
            if pg.evaluate(HUNT)['r'].get('grip', 0) >= 1: break
            pg.clock.run_for(1000)
        m0 = pg.evaluate(HUNT)
        pg.click('#huntRemove'); pg.clock.run_for(200); m1 = pg.evaluate(HUNT); pg.click('#huntRemove'); pg.clock.run_for(1500); m2 = pg.evaluate(HUNT)
        pg.clock.run_for(20000); m3 = pg.evaluate(HUNT); pg.reload(); wait_play(pg); pg.clock.run_for(3000); m4 = pg.evaluate(HUNT)
        ok = m0['r'].get('grip', 0) >= 1 and m1['on'] and not m2['on'] and m3['held'] == 0 and not m4['on'] and m4['meat'] == m0['meat'] and m4['workers'] == m3['workers'] and m4['prey'] == 40 and m4['stats']['removed'] == 1 and pg.is_hidden('#huntBar')
        record('P54', '鑷子移除：按兩次才移除；工蟻立刻停止追捕；重開後沒有補發食物或再扣傷亡', ok, '第一次只提示；第二次獵物消失、沒有工蟻在追；重開後數字不變',
               f"移除前咬住 {m0['r'].get('grip', 0)} 隻；按一次後{'仍在' if m1['on'] else '消失'}；按兩次後{'仍在' if m2['on'] else '消失'}、還在追的 {m3['held']} 隻；重開後食物收入 {m0['meat']} → {m4['meat']}、工蟻 {m3['workers']} → {m4['workers']}", '狩獵列 → 移除 → 再按一次')
        ctx.close()
    except Exception as e:
        record('P51', '狩獵流程', False, '完成', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')

    # P55 少量工蟻
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'hunt5'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=h5'); wait_play(pg); pg.clock.run_for(600); put_prey(pg, 385, 60)
        texts = set(); mx = 0
        for _ in range(360):
            pg.clock.run_for(1000); c = pg.evaluate(HUNT); mx = max(mx, c['r'].get('grip', 0)); texts.add(re.sub(r'\d+', 'N', c['text']))
            if '工蟻退回巢內，暫時不靠近' in c['text']: break
        pg.screenshot(path=str(OUT / 'hunt_h5.png')); c = pg.evaluate(HUNT); ev = pg.evaluate("window.__antarium.state.save.events.map(e => e.text)")
        record('P55', '只有 5 隻工蟻時圍不住：會退回巢內，沒有死亡也沒有食物，遊戲照常', c['on'] and c['state'] == 'alive' and any('先退回巢內' in t for t in ev) and c['workers'] == 5 and c['del'] == 0 and c['pen'] == 0,
               '事件記錄撤退；麵包蟲仍活著；工蟻 5 隻', f"最多同時咬住 {mx} 隻；麵包蟲體力 {c['hp']:.0f}；工蟻 {c['workers']}；事件「{next((t for t in ev if '退回' in t), '無')}」", '狀態 → 狩獵：5 隻工蟻 → 放入麵包蟲')
        # P56 版面
        good = True; out = []
        for w, hh in [(568, 320), (667, 375), (736, 414)]:
            pg.set_viewport_size({'width': w, 'height': hh}); time.sleep(0.2); pg.clock.run_for(2300)
            r = pg.evaluate("(() => { const b = document.querySelector('#huntBar').getBoundingClientRect(); const t = [...document.querySelectorAll('#huntBar .tool')].map(x => x.getBoundingClientRect()); return [b.left, b.right, innerWidth, b.bottom, innerHeight, Math.min(...t.map(x => Math.min(x.width, x.height)))]; })()")
            pg.screenshot(path=str(OUT / f'huntbar_{w}.png'))
            pg.click('#huntMenu'); pg.clock.run_for(100)
            t = pg.evaluate("(() => { const b = document.querySelector('#toolbar').getBoundingClientRect(); return [b.left, b.right, !document.querySelector('#btnHunt').hidden]; })()"); pg.click('#btnHunt'); pg.clock.run_for(100)
            g = r[0] >= 0 and r[1] <= r[2] and r[3] <= r[4] and r[5] >= 44 and t[0] >= 0 and t[1] <= w and t[2]; good = good and g
            out.append(f'{w}×{hh}：狩獵列 {r[0]:.0f}～{r[1]:.0f}、最小鍵 {r[5]:.0f}、工具列 {t[0]:.0f}～{t[1]:.0f}')
        record('P56', '狩獵列與工具列在三種橫向尺寸都放得下，熱區至少 44 點，可以互相切換', good, '不超出畫面、熱區 ≥ 44', '；'.join(out), '改變視窗大小')
        ctx.close()
    except Exception as e:
        record('P55', '少量工蟻狩獵', False, '撤退', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')


# ---------- 第 7 天：舊檔、離線與更新 ----------
def day7(browser, origin, a_builds):
    """a_builds：{版本: 資料夾}。用已驗收的舊版真的跑出存檔，再讓目前版本讀取。"""
    cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1)
    cur = BUILDS / 'cur7'
    if cur.exists(): shutil.rmtree(cur)
    shutil.copytree(SRC, cur, ignore=IGNORE)
    # P57 第一天的備份檔
    first = a_builds.get('0.1.1')
    if not first or not pathlib.Path(first, 'index.html').exists():
        record('P57', '第一天的備份匯入目前版本', '未測', '同一窩', '未提供 0.1.1（設定 ANTARIUM_DAY1_BUILD）', '—')
    else:
        try:
            deploy(pathlib.Path(first), 'day1'); deploy(cur, 'now')
            ctx = browser.new_context(viewport={'width': 736, 'height': 414}, accept_downloads=True); pg = ctx.new_page(); attach(pg, 'day1')
            pg.goto(origin + '/day1/'); pg.wait_for_selector('#btnCreate', timeout=15000); pg.click('#btnCreate'); pg.fill('#nameInput', '試管一號'); pg.click('#modal .btn.primary'); wait_play(pg); time.sleep(0.5)
            go(pg, 'backup')
            with pg.expect_download() as dl: pg.click('#btnExportDl')
            f = OUT / 'day1_backup.json'; dl.value.save_as(str(f)); old = json.loads(f.read_text(encoding='utf-8'))
            pg2 = ctx.new_page(); attach(pg2, 'day1-now'); pg2.goto(origin + '/now/'); pg2.wait_for_selector('#btnImportWelcome')
            pg2.click('#btnImportWelcome'); pg2.set_input_files('#fileInput', str(f)); pg2.wait_for_selector('#importConfirm'); pg2.click('#modal .btn.primary'); wait_play(pg2); time.sleep(1.5)
            n = pg2.evaluate("(() => { const s = window.__antarium.state.save; return { id: s.colonyId, name: s.colony.name, ids: s.colony.ants.map(a => a.id).sort().join(), v: s.formatVersion, rep: window.__antarium.state.sim.stats.repairs }; })()")
            bad = OUT / 'day1_broken.json'; bad.write_text(f.read_text(encoding='utf-8')[:900], encoding='utf-8')
            go(pg2, 'backup'); pg2.click('#btnImport'); pg2.set_input_files('#fileInput', str(bad)); pg2.wait_for_selector('#importError'); pg2.click('#modal .btn.primary')
            still = pg2.evaluate("window.__antarium.state.save.colonyId") == n['id']
            ids = ','.join(sorted(x['id'] for x in old['save']['colony']['ants']))
            record('P57', f"第一天（0.1.1）的備份匯入 {cur_v}：同一窩；截斷的檔案被拒絕，目前進度不變", n['id'] == old['colonyId'] and n['name'] == '試管一號' and n['ids'] == ids and n['rep'] == 0 and still,
                   '族群編號、名稱、六隻個體相同；格式轉成最新；壞檔不影響', f"格式 v{old['formatVersion']} → v{n['v']}；族群編號{'相同' if n['id'] == old['colonyId'] else '不同'}；個體{'相同' if n['ids'] == ids else '不同'}；位置修正 {n['rep']}；壞檔{'被拒絕、進度不變' if still else '造成改變'}", '0.1.1 匯出備份 → 目前版本匯入 → 再匯入截斷的檔案')
            ctx.close()
        except Exception as e:
            record('P57', '第一天的備份', False, '同一窩', repr(e)[:300] + traceback.format_exc(limit=2), '匯入')
    # P58 搬家搬到一半時更新 → 離線重開 → 接著搬完
    mid = a_builds.get('0.4.0')
    if not mid or not pathlib.Path(mid, 'index.html').exists():
        record('P58', '搬家搬到一半時更新', '未測', '接著搬完', '未提供上一版（設定 ANTARIUM_OLD_BUILD）', '—')
        return
    try:
        mid_v = re.search(r"APP_VERSION = '([^']+)'", (pathlib.Path(mid) / 'js/config.js').read_text(encoding='utf-8')).group(1)
        deploy(pathlib.Path(mid), 'mid')
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}); pg = ctx.new_page(); attach(pg, 'mid')
        url = origin + '/mid/?sandbox=w20'; pg.goto(url); wait_play(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
        go(pg, 'shop'); pg.click('#btnMoveNest'); pg.click('#modal .btn.primary'); time.sleep(48 if '0.4.0' in str(mid) else 82)
        b = pg.evaluate(CENSUS); time.sleep(1.2); deploy(cur, 'mid'); pg.evaluate("window.__antarium.pwa.checkForUpdate()")
        pg.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
        with pg.expect_navigation(timeout=20000): pg.click('#banners [data-key=update] .btn.primary')
        pg.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}' && !document.querySelector('#hud').hidden", timeout=20000)
        c = pg.evaluate(CENSUS); fv = pg.evaluate("window.__antarium.state.save.formatVersion")
        pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
        ctx.set_offline(True); pg.close(); pg = ctx.new_page(); attach(pg, 'mid-offline'); pg.goto(url); wait_play(pg); d = pg.evaluate(CENSUS)
        off = pg.evaluate("({ v: window.__antarium.version, moving: !!window.__antarium.state.save.move })")
        for _ in range(100):
            time.sleep(4); e = pg.evaluate(CENSUS)
            if not e['moving']: break
        ctx.set_offline(False)
        sub_ok = lambda x, y: set(x['ids'].split(',')) <= set(y['ids'].split(','))
        ok = b['moving'] and c['moving'] and d['moving'] and off['v'] == cur_v and c['id'] == b['id'] == e['id'] and sub_ok(b, e) and e['type'] == 'acrylic' and e['nest'] == 240 and e['q'] == 1 and c['rep'] == 0 and d['rep'] == 0
        record('P58', f'{mid_v} 搬家搬到一半 → 更新到 {cur_v} → 斷網重開 → 接著搬完，仍是同一窩', ok, '更新與離線重開後都還在搬、個體不變、只扣一次 240；最後搬完',
               f"更新前（試管／路上／新巢）{'/'.join(map(str, b['sites']))}；更新後 {'/'.join(map(str, c['sites']))}、格式 v{fv}；離線重開 {off['v']}、{'/'.join(map(str, d['sites']))}；最後{'搬完' if e['type'] == 'acrylic' else '未搬完'}、蟻后 {e['q']}、扣款 {e['nest']}", f'{mid_v} 開始搬家 → 換新版 → 存檔並重新啟動 → 斷網 → 重開')
        ctx.close()
    except Exception as e:
        record('P58', '搬家搬到一半時更新', False, '接著搬完', repr(e)[:300] + traceback.format_exc(limit=2), '更新')


# ---------- 0.4.4：探路、發熱 ----------
def fix044(browser, base):
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'fix044'); pg.goto(base + '?sandbox=w20'); wait_play(pg); time.sleep(3)
        COUNT = """(drag) => new Promise(res => { const S = window.__antarium.state; const cam = window.__antarium.camera; const cv = document.querySelector('#stage'); let n = 0; let vis = 0; let px = null; const d0 = S.draws; const t0 = S.sim.stats.ticks;
          const go = () => { n++; if (n >= 180) return res({ frames: n, draws: S.draws - d0, ticks: S.sim.stats.ticks - t0 }); requestAnimationFrame(go); }; requestAnimationFrame(go); })"""
        still = pg.evaluate(COUNT, False)
        pg.mouse.move(300, 300); pg.mouse.down()
        h = pg.evaluate_handle("""() => { const S = window.__antarium.state; const cam = window.__antarium.camera; const o = { d0: S.draws, n: 0, moved: 0, stop: false }; let last = cam.cx + ',' + cam.cy; const go = () => { o.n++; const v = cam.cx + ',' + cam.cy; if (v !== last) o.moved++; last = v; if (!o.stop) requestAnimationFrame(go); }; requestAnimationFrame(go); return o; }""")
        for i in range(60): pg.mouse.move(300 + i, 300 + (i % 7)); time.sleep(0.012)
        drag = h.evaluate("(o) => { o.stop = true; return { frames: o.n, moved: o.moved, draws: window.__antarium.state.draws - o.d0 }; }"); pg.mouse.up()
        ok = still['draws'] <= still['ticks'] + 4 and still['draws'] < still['frames'] * 0.6 and drag['moved'] > 40 and drag['draws'] >= drag['moved'] - 1
        record('P59', '畫面沒有變化就不重畫（減少發熱）；拖曳時仍每次都畫', ok, '平常重畫次數約等於螞蟻移動的次數（每秒 30 次）；拖曳時，鏡頭每次移動都重畫',
               f"平常 {still['frames']} 次更新重畫 {still['draws']} 次（螞蟻移動 {still['ticks']} 次）；拖曳中鏡頭移動 {drag['moved']} 次、重畫 {drag['draws']} 次", '觀察 3 秒 → 拖曳 1 秒')
        ctx.close()
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'scout'); pg.clock.install(time=1798000000); pg.goto(base + '?sandbox=w20'); wait_play(pg); pg.clock.run_for(800)
        go(pg, 'shop'); pg.clock.run_for(200); pg.click('#btnMoveNest'); pg.clock.run_for(100); pg.click('#modal .btn.primary'); pg.clock.run_for(20000)
        chip = pg.text_content('#needsChip'); texts = set(); early = 0; t_start = 0; pg.screenshot(path=str(OUT / 'scout_20s.png'))
        for i in range(200):
            pg.clock.run_for(1000)
            r = pg.evaluate("(() => { const m = window.__antarium.state.save.move; if (!m) return null; return { started: !!m.started, home: Object.values(m.scouts).filter(q => q.s === 'home').length, moved: Object.keys(m.carry).length + m.placed.length, foragerIn: m.started ? 0 : window.__antarium.state.save.life.trips.filter(t => window.__antarium.state.save.colony.ants.find(a => a.id === t.antId).x > 460).length, go: m.queenGo, esc: m.escort, toast: document.querySelector('#toast').textContent }; })()")
            if not r: break
            texts.add(r['toast'])
            if not r['started'] and (r['moved'] or r['foragerIn']): early += 1
            if i == 28: pg.screenshot(path=str(OUT / 'scout_48s.png'))
            if r['started'] and not t_start: t_start = i + 21; home = r['home']
            if r['go'] and '_q' not in locals(): _q = i; pg.clock.run_for(20000); pg.screenshot(path=str(OUT / 'queen_escort.png'))
        ok = '探路' in chip and early == 0 and t_start > 40 and home >= 2 and any('探路的工蟻回來' in x for x in texts) and pg.evaluate("window.__antarium.state.save.colony.nest.type") == 'acrylic'
        record('P60', '探路的工蟻回來前不會開始搬；畫面有提示', ok, '右上角顯示探路中；至少 2 隻回到試管後才開始；最後搬完', f"右上角「{chip}」；第 {t_start} 秒開始搬，當時回來 {home} 隻；提早搬卵或把食物送進新巢 {early} 次；提示「{next((x for x in texts if '回來' in x), '無')}」", '測試：20 隻工蟻 → 購買並搬家')
        ctx.close()
    except Exception as e:
        record('P59', '0.4.4 修正', False, '符合', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')


# ---------- 0.6.4：分房照顧、獵物存放、第二座巢與大族群 ----------
NEST8 = """(() => { const A = window.__antarium; const s = A.state.save; const c = A.Life.annexCensus(s); const n = A.Life.counts(s); const at = {}; for (const b of s.colony.brood) { const k = b.stage + '@' + (b.drop ? 'drop' : b.at || 'nest'); at[k] = (at[k] || 0) + 1; }
  return { c, n, at, coins: s.economy.coins, spent: s.economy.spent.nest, open: !!(s.annex && s.annex.open), has: !!s.annex, scouts: s.annex ? Object.values(s.annex.scouts).map(q => q.s).join() : '', carry: Object.keys(s.tend.carry).length, base: s.colony.ants.filter(a => a.base).length,
    ids: s.colony.ants.map(a => a.id).sort().join(), id: s.colonyId, v: s.formatVersion, pen: A.state.navCheck.frames, tele: A.state.sim.stats.teleports, rep: A.state.sim.stats.repairs, scene: A.state.scene, cap: A.Life.nestCapacity(s), protein: s.colony.store.protein }; })()"""


def day8(browser, origin, base, prev):
    cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1)
    # P61 購買與接上
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'annex'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=x60'); wait_play(pg); pg.clock.run_for(800); a = pg.evaluate(NEST8)
        go(pg, 'shop'); pg.clock.run_for(300)
        prev_ok = pg.evaluate("(() => { const c = document.querySelector('#annexPreview'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; const set = new Set(); for (let i = 0; i < d.length; i += 4001) set.add(d[i] >> 4); return c.width > 200 && set.size > 4; })()")
        pg.screenshot(path=str(OUT / 'annex_shop.png'))
        pg.evaluate("document.querySelector('#btnAnnex').click(); document.querySelector('#btnAnnex').click()"); pg.clock.run_for(200)
        pg.evaluate("(() => { const b = document.querySelector('#modal .btn.primary'); b.click(); b.click(); })()"); pg.wait_for_function("window.__antarium.state.save.annex", timeout=5000); pg.clock.run_for(1500)
        b = pg.evaluate(NEST8); pg.screenshot(path=str(OUT / 'annex_all.png'))
        record('P61', '購買石膏巢：有商品預覽；連點兩下只扣一次款；接上後螞蟻留在原地，還沒探路前不算進空間', prev_ok and a['coins'] - b['coins'] == 480 and b['spent'] == 480 and b['scene'] == 'duo' and b['ids'] == a['ids'] and b['cap'] == 150 and b['rep'] == 0,
               '金幣少 480；個體相同；上限仍是 150', f"金幣 {a['coins']} → {b['coins']}；場景 {b['scene']}；上限 {b['cap']}；位置修正 {b['rep']}；預覽{'正常' if prev_ok else '空白'}", '狀態 → 擴建：60 隻工蟻 → 商店 → 購買並接上（連點）')
        # P62 視角
        names = []; cams = []
        for _ in range(4):
            pg.click('#btnFit'); pg.clock.run_for(250); names.append(pg.text_content('#toast').strip()); c = pg.evaluate("window.__antarium.camera.getState()"); cams.append((round(c['cy']), round(c['z'], 2)))
        inview = pg.evaluate("(() => { const C = window.__antarium.camera; const out = []; for (const [n, b] of [['nest', [452, 5, 603, 111]], ['annex', [446, 128, 612, 240]], ['all', [344, 5, 612, 240]]]) { C.show(n); const p = C.worldToScreen(b[0], b[1]); const q = C.worldToScreen(b[2], b[3]); out.push(p[0] >= 0 && p[1] >= 0 && q[0] <= innerWidth && q[1] <= innerHeight - 40); } return out; })()")
        record('P62', '「視角」按鈕輪流看壓克力巢、石膏巢、全部，每個視角都看得到整座巢', [n.split('：')[-1] for n in names] == ['壓克力巢', '石膏巢', '全部', '壓克力巢'] and all(inview) and cams[0] == cams[3] and len(set(cams)) == 3,
               '依序切換三個視角再回到第一個', f"{'、'.join(names)}；完整入鏡 {inview}", '接上石膏巢後連按「視角」')
        # P63 中途重開（探路時、搬運時）
        seen = []; same = True; pens = 0; reps = 0
        for wait in (14000, 22000, 34000, 9000, 9000, 16000):
            pg.clock.run_for(wait); x = pg.evaluate(NEST8); pens += x['pen']; seen.append(f"{'入住中' if x['open'] else '探路'}・搬運 {x['carry']}")
            pg.evaluate("window.__antarium.saveNow('test')"); pg.clock.run_for(200); time.sleep(0.25); pg.reload(); wait_play(pg); pg.clock.run_for(300); y = pg.evaluate(NEST8); reps += y['rep']
            same = same and y['ids'] == x['ids'] and y['spent'] == 480 and y['n']['brood'] == x['n']['brood'] and y['open'] == x['open'] and y['c']['nest']['queens'] == 1
        for _ in range(40):
            pg.clock.run_for(5000); z = pg.evaluate(NEST8)
            if z['at'].get('pupa@annex', 0) == z['n']['pupae'] and z['c']['annex']['workers'] >= 15: break
        pg.evaluate("window.__antarium.camera.show('annex')"); pg.clock.run_for(1200); pg.screenshot(path=str(OUT / 'annex_done.png'))
        record('P63', '探路和搬蛹途中關閉再開啟 6 次：接著做，不重複扣款，最後蛹都在大蛹室、工蟻分住兩座巢', same and pens == 0 and reps == 0 and z['open'] and z['cap'] == 300 and z['at'].get('pupa@annex', 0) == z['n']['pupae'] and z['at'].get('egg@nest', 0) == z['n']['eggs'] and z['pen'] == 0,
               '個體與數量不變；上限 300；沒有穿牆', f"重開時：{'／'.join(seen)}；結果 壓克力巢 {z['c']['nest']['workers']}・石膏巢 {z['c']['annex']['workers']}；{z['at']}；穿牆 {pens + z['pen']}、修正 {reps}", '接上後每隔一段時間重新整理')
        # P64 狩獵與存放
        pg.evaluate("(() => { const s = window.__antarium.state.save; s.colony.store.protein = 18; s.economy.coins += 100; s.economy.earned.backpay += 100; })()")
        pg.evaluate("window.__antarium.camera.show('nest')"); pg.clock.run_for(100); put_prey(pg, 390, 60)
        for _ in range(420):
            pg.clock.run_for(2000); on = pg.evaluate("!!window.__antarium.state.save.hunt")
            if not on: break
        go(pg, 'status'); pg.clock.run_for(300); panel = pg.text_content('#panelBody'); w = pg.evaluate(NEST8); pg.click('#panelClose')
        pg.evaluate("window.__antarium.camera.setState({ cx: 520, cy: 26, z: 1.7 })"); pg.clock.run_for(1200); pg.screenshot(path=str(OUT / 'larder.png'))
        m = re.search(r'儲藏室 (\d+) 份・北室 (\d+) 份', panel)
        record('P64', '有兩座巢時照常狩獵：獵物搬回來堆在儲藏室，放滿 24 份後改放北室', not on and bool(m) and int(m.group(1)) == 24 and int(m.group(2)) >= 1 and w['pen'] == 0,
               '儲藏室 24 份，其餘在北室', f"{m.group(0) if m else '面板沒有寫'}；蛋白質 {w['protein']:.1f}；穿牆 {w['pen']}", '餵食 → 放入麵包蟲 → 等搬完 → 餵食')
        ctx.close()
    except Exception as e:
        record('P61', '第二座巢', False, '可以購買並使用', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P65 大族群
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'big'); pg.goto(base + '?sandbox=x280'); wait_play(pg); time.sleep(3)
        r = pg.evaluate("""async () => { const A = window.__antarium; const mod = await import('./js/render.js'); const out = {}; A.freeze(true);
          for (const [n, cam] of [['nest'], ['annex'], ['all'], ['close', { cx: 531, cy: 58, z: 3 }]]) { cam ? A.camera.setState(cam) : A.camera.show(n); const R = new mod.Renderer(document.createElement('canvas'), A.camera); R.resize(736, 414); R.draw(A.state); R.draw(A.state); R.ctx.getImageData(0, 0, 1, 1);
            const t = performance.now(); for (let i = 0; i < 20; i++) R.draw(A.state); R.ctx.getImageData(0, 0, 1, 1); out[n] = [+((performance.now() - t) / 20).toFixed(2), R.drawn]; }
          A.freeze(false); return out; }""")
        time.sleep(4); d0 = pg.evaluate("window.__antarium.state.draws"); time.sleep(4); fps = (pg.evaluate("window.__antarium.state.draws") - d0) / 4; x = pg.evaluate(NEST8)
        record('P65', '280 隻工蟻、兩座巢：每次重畫的時間（電腦軟體繪圖，只供比較），畫面外的不畫，沒有穿牆', all(v[0] < 25 for v in r.values()) and r['annex'][1] < 200 and r['all'][1] >= 270 and x['pen'] == 0 and x['tele'] == 0,
               '每次重畫小於 25 毫秒', '；'.join(f"{k} {v[0]} 毫秒／{v[1]} 隻" for k, v in r.items()) + f"；實際每秒重畫 {fps:.0f} 次", '狀態 → 大族群：280 隻工蟻')
        ctx.close()
    except Exception as e:
        record('P65', '大族群', False, '可以遊玩', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P66 從上一版更新（狩獵到一半）
    if not prev or not pathlib.Path(prev, 'index.html').exists():
        record('P66', '從 0.5.4 更新', '未測', '同一窩', '未提供 0.5.4（設定 ANTARIUM_PREV_BUILD）', '—'); return
    try:
        cur = BUILDS / 'cur8'
        if cur.exists(): shutil.rmtree(cur)
        shutil.copytree(SRC, cur, ignore=IGNORE); deploy(pathlib.Path(prev), 'p54')
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}); pg = ctx.new_page(); attach(pg, 'p54'); url = origin + '/p54/?sandbox=h24'
        pg.goto(url); wait_play(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); time.sleep(1)
        put = pg.evaluate("window.__antarium.camera.worldToScreen(392, 60)"); go(pg, 'feed'); time.sleep(0.3); pg.click('#btnPrey'); time.sleep(0.3); pg.mouse.click(*put); time.sleep(12)
        q = "(() => { const s = window.__antarium.state.save; return { ids: s.colony.ants.map(a => a.id).sort().join(), brood: s.colony.brood.map(b => b.id).sort().join(), coins: s.economy.coins, hunt: !!s.hunt, id: s.colonyId, v: s.formatVersion, hp: s.hunt ? s.hunt.hp : null }; })()"
        a = pg.evaluate(q); time.sleep(1.2); deploy(cur, 'p54'); pg.evaluate("window.__antarium.pwa.checkForUpdate()")
        pg.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
        with pg.expect_navigation(timeout=20000): pg.click('#banners [data-key=update] .btn.primary')
        pg.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}' && !document.querySelector('#hud').hidden", timeout=20000)
        b = pg.evaluate(q); b8 = pg.evaluate(NEST8); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
        ctx.set_offline(True); pg.close(); pg = ctx.new_page(); attach(pg, 'p54-offline'); pg.goto(url); wait_play(pg)
        for _ in range(40):
            time.sleep(3); c8 = pg.evaluate(NEST8)
            if not [k for k in c8['at'] if k.startswith(('larva@nest', 'pupa@nest'))]: break
        c = pg.evaluate(q); ctx.set_offline(False)
        sub = lambda x, y: set(y['ids'].split(',')) <= set(x['ids'].split(','))
        record('P66', f'0.5.4 狩獵到一半時更新到 {cur_v}：同一窩，格式 v4 → v{b["v"]}，斷網重開後狩獵繼續，幼蟲和蛹搬到各自的房間', b['id'] == a['id'] and a['v'] == 4 and b['v'] == FMT and b['brood'] == a['brood'] and b['ids'] == a['ids'] and a['hunt'] and b['hunt'] and b8['rep'] == 0 and sub(a, c) and not [k for k in c8['at'] if k.startswith(('larva@nest', 'pupa@nest'))] and c8['pen'] == 0,
               '族群編號、個體、卵與幼蟲相同；幼蟲室與蛹室有東西', f"v{a['v']} → v{b['v']}；狩獵 {'繼續' if b['hunt'] else '消失'}；更新後 {b8['at']} → 離線重開後 {c8['at']}；穿牆 {c8['pen']}、修正 {b8['rep']}", '0.5.4 測試存檔放入麵包蟲 → 更新 → 斷網重開')
        ctx.close()
    except Exception as e:
        record('P66', '從 0.5.4 更新', False, '同一窩', repr(e)[:300] + traceback.format_exc(limit=2), '更新')



# ---------- 0.6.5：先咬住再呼叫、蛋白質、收走舊試管 ----------
TUBE9 = """(() => { const A = window.__antarium; const s = A.state.save; const t = s.colony.equipment.find(q => q.type === 'test-tube'); return { scene: A.state.scene, stored: t.stored || 0, inTube: s.colony.ants.filter(a => a.x < 344).length, ids: s.colony.ants.map(a => a.id).sort().join(), id: s.colonyId, v: s.formatVersion, coins: s.economy.coins,
  protein: s.colony.store.protein, n: A.Life.counts(s), ev: s.events.filter(e => /舊試管收起來/.test(e.text)).length, pen: A.state.navCheck.frames, rep: A.state.sim.stats.repairs, tele: A.state.sim.stats.teleports, moving: !!s.move }; })()"""


def day9(browser, origin, base, prev):
    cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1)
    # P67 狩獵順序與數量
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'hunt9'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=x60'); wait_play(pg); pg.clock.run_for(800); put_prey(pg, 385, 60)
        early = False; most = 0; grips = 0; puffs = 0; left = None; ring = 0; shot = False; secs = 0; still = {}; halted = set()
        for _ in range(800):
            pg.clock.run_for(250); secs += .25; c = pg.evaluate(HUNT)
            if not c['on']: break
            for aid, role, x, y, near in pg.evaluate("(() => { const s = window.__antarium.state.save; if (!s.hunt) return []; return Object.entries(s.hunt.roles).map(([id, q]) => { const a = s.colony.ants.find(v => v.id === id); return a ? [id, q.r, a.x, a.y, Math.min(...s.hunt.seg.map(p => Math.hypot(p[0] - a.x, p[1] - a.y)))] : null; }).filter(Boolean); })()"):
                o = still.get(aid)
                if role in ('attack', 'guard', 'cut', 'inspect', 'recruit') and near > 16 and o and (x - o[0]) ** 2 + (y - o[1]) ** 2 < .36:
                    if secs - o[2] >= 4: halted.add(aid)      # 窄處讓路偶爾要等 2～4 秒；以前的毛病會停到 18 秒
                else: still[aid] = (x, y, secs)
            r = c['r']; first = pg.evaluate("(window.__antarium.state.save.hunt || { firstGrip: 1 }).firstGrip")
            if r.get('recruit') and not first: early = True
            on = sum(r.get(k, 0) for k in ('grip', 'attack', 'recoil', 'guard'))
            if c['state'] == 'alive': most = max(most, on); grips = max(grips, r.get('grip', 0)); ring = max(ring, r.get('guard', 0))
            puffs = max(puffs, pg.evaluate("window.__antarium.state.hunter ? window.__antarium.state.hunter.puffs.length : 0"))
            if r.get('recruit') and first: left = on if left is None else max(left, on)
            if not shot and r.get('grip', 0) >= 8: shot = True; pg.evaluate("window.__antarium.camera.setState({ cx: 389, cy: 58, z: 1.7 })"); pg.clock.run_for(60); pg.screenshot(path=str(OUT / 'hunt9.png'))
        e = pg.evaluate(HUNT); pg.evaluate("window.__antarium.camera.setState({ cx: 484, cy: 26, z: 2.4 })"); pg.clock.run_for(1200); pg.screenshot(path=str(OUT / 'pile9.png'))
        record('P67', '60 隻工蟻狩獵：先咬住並在原地放出費洛蒙，咬住之前沒有工蟻回巢叫人；圍攻 15～30 隻；趕過去的不停在半路；12 份搬回後看得到', not early and puffs >= 1 and 15 <= most <= 30 and grips >= 8 and not e['on'] and e['stats']['meat'] == 12 and e['protein'] > 11 and e['pen'] == 0 and e['tele'] == 0 and not halted,
               '順序正確；同時圍攻 15～30 隻；沒有停在半路；搬回 12 份', f"停在半路 4 秒以上 {len(halted)} 隻；咬住前{'有' if early else '沒有'}工蟻回巢；費洛蒙最多 {puffs} 團；最多 {most} 隻圍攻、{grips} 隻同時咬住；{secs:.0f} 秒結束；搬回 {e['stats']['meat']} 份、存糧 {e['protein']:.1f}；穿牆 {e['pen']}、瞬移 {e['tele']}", '狀態 → 擴建：60 隻工蟻 → 餵食 → 放入麵包蟲')
        # P68 蛋白質
        q = "(() => { const s = window.__antarium.state.save; const m = document.querySelector('#mProtein'); return { hud: m.getAttribute('aria-label'), wide: parseFloat(m.querySelector('i').style.width), warn: m.classList.contains('low'), chip: document.querySelector('#needsChip').hidden ? '' : document.querySelector('#needsChip').textContent, p: s.colony.store.protein, ev: s.events.filter(e => e.type === 'protein').length }; })()"
        a = pg.evaluate(q); go(pg, 'feed'); pg.clock.run_for(300); text = pg.text_content('#panelBody'); line = pg.text_content('#num-pro') + '・' + pg.text_content('#proteinLine')
        top = pg.evaluate("(() => { const p = document.querySelector('#proteinLine').getBoundingClientRect(); const b = document.querySelector('#btnPrey').getBoundingClientRect(); return [p.top, b.bottom, innerHeight]; })()"); pg.screenshot(path=str(OUT / 'protein9.png')); pg.click('#panelClose')
        pg.evaluate("window.__antarium.state.save.colony.store.protein = 0.004"); pg.clock.run_for(25000); b = pg.evaluate(q); pg.screenshot(path=str(OUT / 'protein9_out.png'))
        lay = []; good = True
        for w, hh in [(568, 320), (667, 375), (736, 414)]:
            pg.set_viewport_size({'width': w, 'height': hh}); time.sleep(0.2); pg.clock.run_for(2300)
            r = pg.evaluate("(() => { const h = document.querySelector('#colonyChip').getBoundingClientRect(); const s = [...document.querySelectorAll('.status-bar .chip')].filter(x => x.getClientRects().length).map(x => x.getBoundingClientRect()); const t = document.querySelector('#toolbar').getBoundingClientRect(); return [h.right, h.bottom, Math.min(...s.map(x => x.left)), Math.max(...s.map(x => x.right)), t.top, innerWidth]; })()"); pg.screenshot(path=str(OUT / f'hud9_{w}.png'))
            g = r[0] <= r[2] and r[1] <= r[4] and r[3] <= r[5]; good = good and g; lay.append(f'{w}×{hh} 左上到 {r[0]:.0f}、右上從 {r[2]:.0f}、工具列 {r[4]:.0f}')
        record('P68', '蛋白質：左上角有量表，「餵食」最上面寫出剩幾份、還能撐多久；吃完時量表變色並提醒；三種橫向尺寸都不重疊', '蛋白質 12' in a['hud'] and '12 份' in line and '還能撐' in line and a['wide'] == 25 and not a['warn'] and 'null' not in text and 'undefined' not in text and top[0] > 0 and top[1] <= top[2] and '蛋白質 0' in b['hud'] and b['warn'] and '蛋白質吃完了' in b['chip'] and b['ev'] == a['ev'] + 1 and good,
               '面板不用往下滑就看得到；吃完記一次事件', f"左上「{a['hud']}」；面板「{line}」；吃完後「{b['chip']}」、事件 +{b['ev'] - a['ev']}；{'；'.join(lay)}", '餵食面板 → 等蛋白質吃完')
        ctx.close()
    except Exception as e:
        record('P67', '狩獵與蛋白質', False, '完成', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P69 搬家後收走試管
    try:
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
        pg = ctx.new_page(); attach(pg, 'tube9'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=w20'); wait_play(pg); pg.clock.run_for(800); a = pg.evaluate(TUBE9)
        go(pg, 'shop'); pg.clock.run_for(300); pg.click('#btnMoveNest'); pg.clock.run_for(300); pg.click('#modal .btn.primary'); pg.wait_for_function("window.__antarium.state.save.move", timeout=5000); pg.clock.run_for(500)
        early = False; m = None
        for _ in range(500):
            pg.clock.run_for(1000); m = pg.evaluate(TUBE9)
            if m['moving'] and m['stored']: early = True
            if m['stored']: break
        pg.clock.run_for(2500); pg.screenshot(path=str(OUT / 'tube9.png')); b = pg.evaluate(TUBE9)
        pg.evaluate("window.__antarium.saveNow('t')"); pg.clock.run_for(300); time.sleep(.2); pg.reload(); wait_play(pg); pg.clock.run_for(30000); c = pg.evaluate(TUBE9)
        record('P69', '搬家完成、試管裡沒有螞蟻後，舊試管自動收走，左牆封住；重開後不會再出現，也只記一次', a['scene'] == 'tube' and not early and b['scene'] == 'nest' and b['stored'] and b['ev'] == 1 and b['inTube'] == 0 and b['rep'] == 0 and c['scene'] == 'nest' and c['stored'] == b['stored'] and c['ev'] == 1 and c['ids'] == a['ids'] and c['pen'] == 0 and c['rep'] == 0,
               '搬完才收；位置修正 0；重開後相同', f"場景 {a['scene']} → {b['scene']} → 重開 {c['scene']}；搬家中{'提早' if early else '沒有'}收走；事件 {c['ev']} 次；個體{'相同' if c['ids'] == a['ids'] else '不同'}；穿牆 {b['pen'] + c['pen']}、修正 {b['rep'] + c['rep']}", '狀態 → 20 隻工蟻 → 商店 → 購買並搬家 → 等搬完 → 重新整理')
        ctx.close()
    except Exception as e:
        record('P69', '收走舊試管', False, '自動收走', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P70 從 0.5.4 直接更新：已經搬完家、有蛋白質、還有一隻工蟻在舊試管裡
    if not prev or not pathlib.Path(prev, 'index.html').exists():
        record('P70', '從 0.5.4 更新（已搬完家）', '未測', '同一窩', '未提供 0.5.4（設定 ANTARIUM_PREV_BUILD）', '—'); return
    try:
        cur = BUILDS / 'cur9'
        if cur.exists(): shutil.rmtree(cur)
        shutil.copytree(SRC, cur, ignore=IGNORE); deploy(pathlib.Path(prev), 'p55')
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2); pg = ctx.new_page(); attach(pg, 'p55'); url = origin + '/p55/?sandbox=h24'
        pg.goto(url); wait_play(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); time.sleep(1)
        pg.evaluate("(() => { const A = window.__antarium; A.freeze(true); const s = A.state.save; s.colony.store.protein = 12; const a = s.colony.ants[5]; a.x = 262; a.y = 53; a.a = 0; A.saveNow('t'); })()"); time.sleep(.8)
        a = pg.evaluate(TUBE9.replace("t.stored || 0", "0")); deploy(cur, 'p55'); pg.evaluate("window.__antarium.pwa.checkForUpdate()")
        pg.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
        with pg.expect_navigation(timeout=20000): pg.click('#banners [data-key=update] .btn.primary')
        pg.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}' && !document.querySelector('#hud').hidden", timeout=20000); time.sleep(2.5)
        b = pg.evaluate(TUBE9); hud = pg.get_attribute('#mProtein', 'aria-label')
        for _ in range(60):
            time.sleep(1); c = pg.evaluate(TUBE9)
            if c['stored']: break
        time.sleep(1.8); pg.evaluate("window.__antarium.camera.setState({ cx: 484, cy: 26, z: 2.4 })"); time.sleep(.5); pg.screenshot(path=str(OUT / 'update9.png'))
        pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
        ctx.set_offline(True); pg.close(); pg = ctx.new_page(); attach(pg, 'p55-offline'); pg.goto(url); wait_play(pg); time.sleep(2); d = pg.evaluate(TUBE9); ctx.set_offline(False)
        record('P70', f'0.5.4 已搬完家的存檔更新到 {cur_v}：同一窩；試管裡還有一隻工蟻時先不收，等牠走出來才收走；原本的蛋白質顯示出來', a['id'] == b['id'] == d['id'] and a['ids'] == b['ids'] == d['ids'] and a['v'] == 4 and b['v'] == FMT and b['scene'] == 'acrylic' and not b['stored'] and b['rep'] == 0 and c['stored'] and c['scene'] == 'nest' and c['rep'] == 0 and '蛋白質 12' in hud and d['scene'] == 'nest' and d['stored'] == c['stored'] and d['pen'] + c['pen'] == 0,
               '個體相同、位置修正 0；離線重開後仍是收走的樣子', f"v{a['v']} → v{b['v']}；更新後試管裡 {b['inTube']} 隻、場景 {b['scene']} → {c['scene']}；左上「{hud}」；離線重開 {d['scene']}；穿牆 {c['pen'] + d['pen']}、修正 {b['rep'] + c['rep'] + d['rep']}", '0.5.4 測試存檔 → 更新 → 等工蟻走出試管 → 斷網重開')
        ctx.close()
    except Exception as e:
        record('P70', '從 0.5.4 更新（已搬完家）', False, '同一窩', repr(e)[:300] + traceback.format_exc(limit=2), '更新')


# ---------- 0.7：房間與桌子 ----------
ROOM10 = """(() => { const A = window.__antarium; const s = A.state.save; const seen = (q) => { const e = document.querySelector(q); return !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden'; };
  return { view: A.state.view, room: seen('#room'), stage: seen('#stage'), hud: seen('#colonyChip'), bar: seen('#toolbar'), hunt: seen('#huntBar'), card: document.querySelector('#tableCard').innerText, coins: document.querySelector('#roomCoins').textContent,
    id: s.colonyId, ids: s.colony.ants.map(a => a.id).sort().join(), workers: s.colony.ants.length - 1, v: s.formatVersion, rev: s.revision, pen: A.state.navCheck.frames, tele: A.state.sim.stats.teleports, rep: A.state.sim.stats.repairs, img: A.room.g3.gl ? A.room.g3.head.index : 0, cam: { ...A.room.cam }, draws: A.state.draws, ticks: A.state.sim.stats.ticks }; })()"""


def wait_room(pg, timeout=15000):
    pg.wait_for_function("window.__antarium && window.__antarium.state.phase === 'play' && window.__antarium.state.view", timeout=timeout)


def day10(browser, origin, base, last):
    cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1)
    size = {'viewport': {'width': 736, 'height': 414}, 'device_scale_factor': 2}
    # P71 開啟先進房間、點桌子、回房間
    try:
        ctx = browser.raw_context(**size, has_touch=True); pg = ctx.new_page(); attach(pg, 'room')
        pg.goto(base); pg.click('#btnCreate'); pg.fill('#nameInput', '房間測試'); pg.click('#modal .btn.primary'); wait_room(pg); time.sleep(1.2)
        a = pg.evaluate(ROOM10); pg.screenshot(path=str(OUT / 'room10_new.png'))
        box = pg.evaluate("window.__antarium.room.toScreen(0.2, -0.38, 0.74).slice(0, 2)")
        pg.touchscreen.tap(*box); time.sleep(.2); mid = pg.evaluate(ROOM10); pg.screenshot(path=str(OUT / 'room10_mid.png')); time.sleep(.7); b = pg.evaluate(ROOM10); pg.screenshot(path=str(OUT / 'room10_table.png'))
        pg.tap('#btnRoom'); time.sleep(1); c = pg.evaluate(ROOM10)
        pg.tap('#tableCard'); time.sleep(.9); d = pg.evaluate(ROOM10)
        for _ in range(6): pg.evaluate("window.__antarium.goRoom()"); time.sleep(.08); pg.evaluate("window.__antarium.goTable()"); time.sleep(.08)
        time.sleep(1); e = pg.evaluate(ROOM10); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.4); pg.reload(); wait_room(pg); time.sleep(1); f = pg.evaluate(ROOM10); ctx.close()
        ok_room = lambda q: q['view'] == 'room' and q['room'] and not q['stage'] and not q['hud'] and not q['bar'] and q['img'] > 9000
        ok_table = lambda q: q['view'] == 'table' and not q['room'] and q['stage'] and q['hud'] and q['bar']
        record('P71', '打開後先進房間；點桌子或名牌拉近到螞蟻畫面，按「房間」回來；連續快按不會卡住；重新整理後又從房間開始', ok_room(a) and ok_table(b) and ok_room(c) and ok_table(d) and ok_table(e) and ok_room(f) and a['ids'] == f['ids'] and a['id'] == f['id'] and '房間測試' in a['card'] and '黑棘蟻・工蟻 5' in a['card'],
               '房間 → 桌子 → 房間 → 桌子；族群相同', f"{a['view']} → {b['view']} → {c['view']} → {d['view']}；連按 6 次後 {e['view']}；重新整理 {f['view']}；名牌「{a['card'].replace(chr(10), '｜')}」；個體{'相同' if a['ids'] == f['ids'] else '不同'}", '建立族群 → 點桌子 → 房間 → 點名牌 → 連按 → 重新整理')
    except Exception as e:
        record('P71', '房間與桌子', False, '可來回', repr(e)[:300] + traceback.format_exc(limit=2), '建立族群')
    # P72 房間裡照常走動與成長；重畫次數
    try:
        ctx = browser.raw_context(**size); pg = ctx.new_page(); attach(pg, 'room-run'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=x60'); wait_room(pg); pg.clock.run_for(1500); a0 = pg.evaluate(ROOM10); pg.clock.run_for(4000); a1 = pg.evaluate(ROOM10)
        pg.clock.run_for(40000); a2 = pg.evaluate(ROOM10); pg.clock.run_for(4000); a3 = pg.evaluate(ROOM10)
        pg.click('#btnRoom'); pg.clock.run_for(1500); b0 = pg.evaluate(ROOM10); pos = "JSON.stringify(window.__antarium.state.save.colony.ants.map(a => [a.id, a.x, a.y]))"; p0 = json.loads(pg.evaluate(pos)); laid0 = pg.evaluate("window.__antarium.state.save.life.stats.laid + window.__antarium.state.save.life.stats.eclosed"); t0 = pg.evaluate("window.__antarium.state.save.lastSettledAt")
        pg.clock.run_for(4000); b1 = pg.evaluate(ROOM10); moved = 0
        for _ in range(4): pg.clock.run_for(60000)
        pg.clock.fast_forward(26 * 60000); pg.clock.run_for(3000)   # 前 4 分鐘逐幀，其餘直接把時鐘往前撥
        b2 = pg.evaluate(ROOM10); p1 = dict((k, (x, y)) for k, x, y in json.loads(pg.evaluate(pos))); moved = sum(1 for k, x, y in p0 if k in p1 and abs(p1[k][0] - x) + abs(p1[k][1] - y) > 5); laid1 = pg.evaluate("window.__antarium.state.save.life.stats.laid + window.__antarium.state.save.life.stats.eclosed"); t1 = pg.evaluate("window.__antarium.state.save.lastSettledAt")
        fps = [(a1['draws'] - a0['draws']) / 4, (a3['draws'] - a2['draws']) / 4, (b1['draws'] - b0['draws']) / 4]; pg.screenshot(path=str(OUT / 'room10_run.png')); ctx.close()
        blur = 'backdrop-filter' in (SRC / 'css/style.css').read_text(encoding='utf-8')
        record('P72', '在房間裡放 30 分鐘（前 4 分鐘逐幀）：螞蟻照常走動、結算照常進行；重畫次數比近看少；近看 30 秒沒碰螢幕也會減少', b0['view'] == 'room' and moved > 40 and t1 - t0 > 29 * 60000 and laid1 >= laid0 and b2['pen'] == 0 and b2['tele'] == 0 and 25 <= fps[0] <= 34 and 15 <= fps[1] <= 22 and 7 <= fps[2] <= 12 and not blur,
               '每秒重畫：近看約 30、沒碰時約 20、房間約 10；沒有毛玻璃', f"每秒重畫 {fps[0]:.1f}／{fps[1]:.1f}／{fps[2]:.1f}；30 分鐘內 {moved} 隻移動過；產卵＋羽化 +{laid1 - laid0}；穿牆 {b2['pen']}、瞬移 {b2['tele']}", '測試：60 隻 → 房間 → 放 30 分鐘')
    except Exception as e:
        record('P72', '房間裡照常進行', False, '照常', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P73 狩獵在房間裡暫停、回桌子接著打
    try:
        ctx = browser.raw_context(**size); pg = ctx.new_page(); attach(pg, 'room-hunt'); pg.clock.install(time=1798000000)
        pg.goto(base + '?sandbox=x60'); wait_room(pg); pg.clock.run_for(1000); put_prey(pg, 385, 60)
        for _ in range(200):
            pg.clock.run_for(250)
            if pg.evaluate(HUNT)['r'].get('grip', 0) >= 5: break
        snap = "(() => { const H = window.__antarium.state.save.hunt; return H ? JSON.stringify([H.t, H.stamina, H.seg, H.meat, H.roles]) : ''; })()"
        pg.click('#huntMenu'); pg.click('#btnRoom'); pg.clock.run_for(700); h0 = pg.evaluate(snap); r0 = pg.evaluate(ROOM10); pg.clock.run_for(20000); h1 = pg.evaluate(snap); r1 = pg.evaluate(ROOM10); pg.screenshot(path=str(OUT / 'room10_hunt.png'))
        pg.evaluate("window.__antarium.saveNow('t')"); pg.clock.run_for(300); time.sleep(.2); pg.click('#tableCard'); pg.clock.run_for(700); r2 = pg.evaluate(ROOM10); secs = 0
        while secs < 240 and pg.evaluate(HUNT)['on']: pg.clock.run_for(1000); secs += 1
        e = pg.evaluate(HUNT); ctx.close()
        record('P73', '狩獵中回到房間：狩獵停在原地並在名牌上說明；點桌子後從同一刻接著打完', h0 and h0 == h1 and '狩獵先暫停' in r1['card'] and r2['view'] == 'table' and r2['hunt'] and not e['on'] and e['stats']['won'] == 1 and e['stats']['meat'] == 12 and e['pen'] == 0,
               '20 秒內狀態完全相同；最後搬回 12 份', f"房間裡 20 秒{'沒有變化' if h0 == h1 else '有變化'}；名牌「{r1['card'].replace(chr(10), '｜')}」；回桌子後 {secs} 秒打完，搬回 {e['stats']['meat']} 份；穿牆 {e['pen']}", '放麵包蟲 → 選單 → 房間 → 等 20 秒 → 點桌子')
    except Exception as e:
        record('P73', '房間裡狩獵暫停', False, '暫停再接著打', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P74 名牌提醒與各種畫面大小
    try:
        ctx = browser.raw_context(**size); pg = ctx.new_page(); attach(pg, 'room-size'); pg.goto(base + '?sandbox=x280'); wait_room(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
        pg.evaluate("(() => { const A = window.__antarium; A.freeze(true); const s = A.state.save; s.food.sugarWater = 0; s.food.water = 0; s.colony.store = { sugar: 9, water: 9, protein: 0 }; A.goRoom(true); })()"); time.sleep(.4)
        card = pg.evaluate("document.querySelector('#tableCard').innerText"); rows = []; good = True
        for w, hh in [(568, 320), (667, 375), (736, 414), (844, 390), (932, 430), (1024, 768)]:
            pg.set_viewport_size({'width': w, 'height': hh}); time.sleep(.5)
            r = pg.evaluate("""(() => { const R = (q) => document.querySelector(q).getBoundingClientRect(); const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; const c = R('#tableCard'), t = R('.room-title'), b = R('.room-bar'), h = R('#roomHint'), k = (() => { const q = [[-.85, -.5], [.85, -.5], [-.85, .5], [.85, .5]].map(([x, y]) => window.__antarium.room.toScreen(x, y, .74)); return { left: Math.min(...q.map(v => v[0])), right: Math.max(...q.map(v => v[0])), top: Math.min(...q.map(v => v[1])), bottom: Math.max(...q.map(v => v[1])) }; })(), im = R('#room canvas'); const v = R('#btnRoomView'); const chips = [...document.querySelectorAll('.status-bar .chip')].filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect());
              return { over: hit(c, t) || hit(c, b) || hit(c, h) || hit(h, v) || hit(c, v) || chips.some(q => hit(q, c) || hit(q, b)), table: k.left >= 0 && k.right <= innerWidth && k.top >= 0 && k.bottom <= innerHeight, cover: im.left <= .5 && im.top <= .5 && im.right >= innerWidth - .5 && im.bottom >= innerHeight - .5, card: [c.left, c.top, c.right, c.bottom].map(Math.round) }; })()"""); pg.screenshot(path=str(OUT / f'room10_{w}.png'))
            pg.evaluate("window.__antarium.goTable(true)"); time.sleep(.2); tb = pg.evaluate("(() => { const t = document.querySelector('#toolbar').getBoundingClientRect(); return [t.left, innerWidth - t.right]; })()"); pg.evaluate("window.__antarium.goRoom(true)"); time.sleep(.1)
            g = not r['over'] and r['table'] and r['cover'] and min(tb) >= 0; good = good and g; rows.append(f"{w}×{hh} {'正常' if g else '有問題 ' + json.dumps(r)}")
        ctx.close()
        record('P74', '名牌直接寫出缺什麼；六種橫向大小都看得到整張桌子，房間鋪滿畫面，名牌不和其他按鈕重疊，工具列放得下', good and '糖水快沒了' in card and '飲水快沒了' in card, '最多列三項，嚴重的排前面', f"名牌「{card.replace(chr(10), '｜')}」；{'；'.join(rows)}", '測試：280 隻，把盤子與蛋白質清空')
    except Exception as e:
        record('P74', '名牌與畫面大小', False, '不重疊', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P75 從房間的商店買巢：自動進到桌子看搬家
    try:
        ctx = browser.raw_context(**size); ctx.add_init_script('window.__ANTARIUM_OLD_SHOP = true'); pg = ctx.new_page(); attach(pg, 'room-shop'); pg.goto(base + '?sandbox=w20'); wait_room(pg); time.sleep(.5); pg.click('#btnRoom'); time.sleep(1); a = pg.evaluate(ROOM10)
        pg.click('.room-bar [data-panel=shop]'); time.sleep(.3); pg.screenshot(path=str(OUT / 'room10_shop.png')); still = pg.evaluate(ROOM10)['view']; pg.click('#btnMoveNest'); pg.click('#modal .btn.primary'); pg.wait_for_function("window.__antarium.state.save.move", timeout=8000); time.sleep(1); b = pg.evaluate(ROOM10); scene = pg.evaluate("window.__antarium.state.scene")
        pg.click('#btnRoom'); time.sleep(2); c = pg.evaluate(ROOM10); key = pg.evaluate("window.__antarium.room.key"); pg.screenshot(path=str(OUT / 'room10_move.png')); ctx.close()
        record('P75', '在房間就能開商店；按下搬家後自動進到桌子；回房間時桌上已經是接好的新巢', a['view'] == 'room' and still == 'room' and b['view'] == 'table' and scene == 'acrylic' and c['view'] == 'room' and key.startswith('acrylic') and '搬家中' in c['card'], '自動切換畫面', f"{a['view']} → 商店 → {b['view']}（{scene}）→ {c['view']}，桌上 {key.split(',')[0]}；名牌「{c['card'].replace(chr(10), '｜')}」", '測試：20 隻 → 房間 → 商店 → 購買並搬家 → 房間')
    except Exception as e:
        record('P75', '從房間買巢', False, '自動進桌子', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P76 從上一版更新、離線重開
    if not last or not pathlib.Path(last, 'index.html').exists():
        record('P76', '從上一版更新', '未測', '同一窩', '未提供 上一版（設定 ANTARIUM_LAST_BUILD）', '—'); return
    try:
        cur = BUILDS / 'cur10'
        if cur.exists(): shutil.rmtree(cur)
        last_v = re.search(r"APP_VERSION = '([^']+)'", pathlib.Path(last, 'js/config.js').read_text(encoding='utf-8')).group(1)
        shutil.copytree(SRC, cur, ignore=IGNORE); deploy(pathlib.Path(last), 'p76')
        ctx = browser.raw_context(**size); pg = ctx.new_page(); attach(pg, 'p76'); url = origin + '/p76/'
        pg.goto(url); pg.click('#btnCreate'); pg.fill('#nameInput', '試管一號'); pg.click('#modal .btn.primary'); wait_room(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); time.sleep(1)
        q = "(() => { const s = window.__antarium.state.save; return { id: s.colonyId, ids: s.colony.ants.map(a => a.id).sort().join(), name: s.colony.name, coins: s.economy.coins, v: s.formatVersion, laid: s.life.stats.laid }; })()"
        a = pg.evaluate(q); deploy(cur, 'p76'); pg.evaluate("window.__antarium.pwa.checkForUpdate()")
        pg.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
        with pg.expect_navigation(timeout=20000): pg.click('#banners [data-key=update] .btn.primary')
        pg.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}'", timeout=20000); wait_room(pg); time.sleep(1.5); b = pg.evaluate(q); r1 = pg.evaluate(ROOM10)
        pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); keys = pg.evaluate("caches.keys()")
        ctx.set_offline(True); pg.close(); pg = ctx.new_page(); attach(pg, 'p76-offline'); pg.goto(url); wait_room(pg); time.sleep(1.2); c = pg.evaluate(q); r2 = pg.evaluate(ROOM10); pg.screenshot(path=str(OUT / 'room10_offline.png')); ctx.set_offline(False); ctx.close()
        mine = [k for k in keys if '/p76/' in k]
        record('P76', f'{last_v} 更新到 {cur_v}：同一窩、同樣的螞蟻；更新後先看到房間；斷網重開 3D 房間也在', a['id'] == b['id'] == c['id'] and a['ids'] == b['ids'] == c['ids'] and a['v'] < FMT and b['v'] == FMT and b['coins'] >= a['coins'] and r1['view'] == 'room' and r2['view'] == 'room' and r2['img'] > 9000 and len(mine) == 1, '格式轉成 v6；舊快取清掉', f"{b['name']}，v{a['v']} → v{b['v']}；更新後 {r1['view']}；離線重開 {r2['view']}、模型 {r2['img'] // 3} 個三角形；快取 {len(mine)} 份", f'{last_v} 建立族群 → 更新 → 斷網重開')
    except Exception as e:
        record('P76', '從上一版更新', False, '同一窩', repr(e)[:300] + traceback.format_exc(limit=2), '更新')


# ---------- 0.8：遊戲介面、可以轉的 3D 房間、成長分關 ----------
def drag(pg, x0, y0, x1, y1, steps=8, hold=0):
    pg.mouse.move(x0, y0); pg.mouse.down(); pg.mouse.move(x1, y1, steps=steps)
    if hold: time.sleep(hold)
    pg.mouse.up()


def day11(browser, origin, base):
    OLD_SHOP['on'] = False
    size = {'viewport': {'width': 736, 'height': 414}, 'device_scale_factor': 2}
    # P77 轉動房間
    try:
        ctx = browser.raw_context(**size); pg = ctx.new_page(); attach(pg, 'turn'); pg.goto(base); pg.click('#btnCreate'); pg.fill('#nameInput', '轉房間'); pg.click('#modal .btn.primary'); wait_room(pg); time.sleep(1.5)
        C = "({ ...window.__antarium.room.cam, view: window.__antarium.state.view, hid: [...window.__antarium.room.hidden()].sort().join(), hint: document.querySelector('#roomHint').textContent, frames: window.__antarium.room.g3.frames })"
        a = pg.evaluate(C); drag(pg, 500, 330, 300, 330, hold=.15); time.sleep(.3); b = pg.evaluate(C); time.sleep(1.2); b2 = pg.evaluate(C); pg.screenshot(path=str(OUT / 'turn_1.png'))
        seen = {a['hid']}
        for _ in range(9): drag(pg, 560, 330, 420, 330, steps=4, hold=.12); time.sleep(.35); seen.add(pg.evaluate(C)['hid'])
        drag(pg, 400, 120, 400, 380, hold=.15); time.sleep(.2); up = pg.evaluate(C); drag(pg, 400, 380, 400, 20, hold=.15); drag(pg, 400, 380, 400, 20, hold=.15); time.sleep(.2); low = pg.evaluate(C)
        # 這台電腦沒有顯示晶片，每畫一次要 0.1 秒，手速會算不準；量滑行時先不畫
        FLICK = "(async () => { const G = window.__antarium.room.g3; G.render = () => false; const cv = document.querySelector('#room canvas'); const e = (t, x) => cv.dispatchEvent(new PointerEvent(t, { pointerId: 21, clientX: x, clientY: 330, bubbles: true })); e('pointerdown', 560); for (let i = 1; i <= 8; i++) { await new Promise((r) => setTimeout(r, 12)); e('pointermove', 560 - i * 25); } e('pointerup', 360); const az = window.__antarium.room.cam.az; setTimeout(() => { delete G.render; }, 2000); return az; })()"   # 回傳放開那一刻的方位
        f0 = {'az': pg.evaluate(FLICK)}; time.sleep(.5); f1 = pg.evaluate(C); time.sleep(2); f2 = pg.evaluate(C); time.sleep(1); f3 = pg.evaluate(C)
        pg.evaluate("(() => { const cv = document.querySelector('#room canvas'); const e = (t, id, x, y) => cv.dispatchEvent(new PointerEvent(t, { pointerId: id, clientX: x, clientY: y, bubbles: true })); e('pointerdown', 11, 300, 200); e('pointerdown', 12, 400, 200); for (let i = 1; i <= 10; i++) { e('pointermove', 11, 300 - i * 6, 200); e('pointermove', 12, 400 + i * 6, 200); } e('pointerup', 11, 240, 200); e('pointerup', 12, 460, 200); })()"); time.sleep(.3); z = pg.evaluate(C)
        pg.click('#btnRoomView'); time.sleep(.9); home = pg.evaluate(C)
        pg.evaluate("(() => { const q = window.__antarium.room; Object.assign(q.cam, { az: 200, el: 34 }); q.redraw(); })()"); time.sleep(.5); pg.screenshot(path=str(OUT / 'turn_back.png'))
        t = pg.evaluate("window.__antarium.room.toScreen(-0.3, -0.3, .74).slice(0, 2)"); floor = pg.evaluate("window.__antarium.room.toScreen(1.6, 0.2, 0).slice(0, 2)")
        pg.mouse.click(*floor); time.sleep(.4); miss = pg.evaluate(C); pg.mouse.click(*t); time.sleep(.9); enter = pg.evaluate(C); pg.click('#btnRoom'); time.sleep(1); back = pg.evaluate(C); ctx.close()
        four = {'front', 'right', 'left', 'back'} <= set(','.join(seen).split(','))
        ok = a['hid'] == 'front' and 40 < b['az'] < 90 and abs(b2['az'] - b['az']) < 1 and four and up['el'] == 72 and low['el'] == 14 and 25 < f2['az'] - f0['az'] < 70 and abs(f3['az'] - f2['az']) < .5 and z['d'] < f3['d'] * .6 + .1 and abs(home['d'] - a['d']) < .01 and abs((home['az'] + 180) % 360 - 180) < .1 and miss['view'] == 'room' and enter['view'] == 'table' and back['view'] == 'room' and abs(back['az'] - 200) < 1 and '滑動' in a['hint'] and '滑動' not in b['hint']
        record('P77', '手指滑動繞著桌子轉一圈，四面牆都看得到，擋在前面的牆會收起來；放開會滑一小段再停；上下、遠近都有範圍；從後面點桌子也進得去，回來時角度不變', ok, '仰角 14～72 度；停住後不再移動；點地板不會進去',
               f"滑一次轉 {b['az'] - a['az']:.0f} 度，停住後差 {abs(b2['az'] - b['az']):.1f}；收起過的牆 {sorted(set(','.join(seen).split(',')) - {''})}；仰角 {low['el']:.0f}～{up['el']:.0f}；滑行 {f2['az'] - f0['az']:.0f} 度後停止；拉近 {f3['d']:.1f} → {z['d']:.1f}；回正 {home['az'] % 360:.0f} 度；點地板 {miss['view']}、點桌子 {enter['view']}、回房間後方位 {back['az']:.0f}", '建立族群 → 在房間滑動 → 雙指拉近 → 回正 → 從後面點桌子')
    except Exception as e:
        record('P77', '轉動房間', False, '可以轉', repr(e)[:300] + traceback.format_exc(limit=2), '房間')
    # P78 內頁
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); attach(pg, 'pages'); pg.goto(base + '?sandbox=x60'); wait_play(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); time.sleep(.5)
        rows = []; good = True; most = {}
        for w, hh in [(568, 320), (667, 375), (736, 414), (844, 390)]:
            pg.set_viewport_size({'width': w, 'height': hh}); time.sleep(.35)
            for name in ['feed', 'colony', 'shop', 'settings', 'backup']:
                go(pg, name); time.sleep(.15)
                m = pg.evaluate("""() => { const P = document.querySelector('#panel').getBoundingClientRect(); const B = document.querySelector('#panelBody'); const tap = (b) => { const q = b.getBoundingClientRect(); const x = b.classList.contains('soft') ? 8 : 0; return Math.min(q.width, q.height) + x; }; const cut = [...B.querySelectorAll('b, .btn, .num, .feed-name span')].filter(e => e.scrollWidth > e.clientWidth + 1 && e.getClientRects().length && getComputedStyle(e).display !== 'inline').map(e => e.textContent);
                  return { in: P.left >= 0 && P.top >= 0 && P.right <= innerWidth && P.bottom <= innerHeight, side: B.scrollWidth <= B.clientWidth, tap: Math.min(...[...document.querySelectorAll('#panel button')].filter(b => b.getClientRects().length).map(tap)), words: B.innerText.replace(/\\s/g, '').length, cut, bad: /undefined|null|NaN/.test(B.innerText) }; }""")
                g = m['in'] and m['side'] and m['tap'] >= 44 and not m['bad'] and not m['cut']; good = good and g; most[name] = max(most.get(name, 0), m['words'])
                if not g: rows.append(f'{w} {name} {json.dumps(m, ensure_ascii=False)}')
                if w in (568, 736): pg.screenshot(path=str(OUT / f'page_{name}_{w}.png'))
            pg.click('#panelClose')
        pg.set_viewport_size({'width': 736, 'height': 414}); time.sleep(.3); go(pg, 'shop'); plain = pg.query_selector('#helpBox') is None; pg.click('#panelHelp'); help1 = pg.text_content('#helpBox'); pg.click('#panelHelp'); help2 = pg.query_selector('#helpBox') is None
        pg.mouse.click(12, 400); time.sleep(.2); closed = pg.is_hidden('#panel'); go(pg, 'status'); pg.click('#panelBack'); up = pg.text_content('#panelTitle'); pg.click('#panelClose'); pg.click('#colonyChip'); pg.click('#goLog'); logt = pg.text_content('#panelTitle'); pg.click('#panelBack'); back = pg.text_content('#panelTitle'); pg.click('#panelClose')
        long_js = """(() => { const s = window.__antarium.state.save; const t = Date.now(); for (const text of ['狩獵結束：搬回 12 份食物，損失 1 隻工蟻', '搬家完成，全群住進透明壓克力巢：蟻后 1、工蟻 120、卵 34、幼蟲 56、蛹 12', '透明壓克力巢空間快滿了，蟻后產卵變慢（可以再接一座石膏巢）']) s.events.push({ t, type: 'hunt', text, offline: false }); })()"""
        pg.evaluate(long_js); wide = []
        for w2, h2 in ((568, 320), (667, 375), (736, 414), (844, 390)):
            pg.set_viewport_size({'width': w2, 'height': h2}); time.sleep(.3); go(pg, 'colony')
            wide += [f'{w2}：{x}' for x in pg.evaluate("""(() => { const out = []; const B = document.querySelector('#panelBody'); if (B.scrollWidth > B.clientWidth + 1) out.push('整頁變寬');
              for (const el of document.querySelectorAll('#panelBody .box, #panelBody .news-line, #panelBody .news-line span')) { const q = el.parentElement.getBoundingClientRect(); const r = el.getBoundingClientRect(); if (r.right > q.right + 1 || r.bottom > q.bottom + 1 || el.scrollWidth > el.clientWidth + 1 && el.clientWidth) out.push(el.className || el.textContent.slice(0, 12)); }
              if (document.querySelector('#goLog').tagName === 'BUTTON') out.push('又用了 button'); return out; })()""")]
            pg.click('#panelClose')
        good = good and not wide; rows += wide; pg.set_viewport_size({'width': 736, 'height': 414}); time.sleep(.2)
        chips = pg.evaluate("[...document.querySelectorAll('.status-bar .chip')].filter(e => e.getClientRects().length).map(e => e.textContent)"); ctx.close()
        ok = good and max(most[k] for k in ('feed', 'colony', 'shop', 'settings')) <= 130 and plain and '金幣來自螞蟻' in help1 and help2 and closed and up == '設定' and logt == '全部紀錄' and back == '擴建：60 隻' and not any('離線' in c for c in chips)
        record('P78', '內頁改成圖示、量表和卡片：餵食、族群、商店、設定每頁不超過 130 個字；說明收在「？」；點旁邊可以關掉；四種尺寸都放得下、按得到', ok, '不左右捲動、文字不被切掉、熱區 ≥ 44',
               f"每頁字數 {most}；說明平常{'收起' if plain else '打開'}；點旁邊{'關掉' if closed else '沒關'}；右上角 {chips}" + ('；' + '；'.join(rows[:3]) if rows else ''), '逐一打開每一頁')
    except Exception as e:
        record('P78', '內頁', False, '放得下', repr(e)[:300] + traceback.format_exc(limit=2), '內頁')
    # P79 不透露放慢；左上角量表和「餵食」一致
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); attach(pg, 'pace'); pg.goto(base + '?sandbox=x280'); wait_play(pg); time.sleep(.5)
        pg.evaluate("window.__antarium.state.save.events.push({ t: Date.now(), type: 'space', text: '透明壓克力巢空間快滿了，蟻后產卵變慢（可以再接一座石膏巢）', offline: false }, { t: Date.now(), type: 'protein', text: '蛋白質吃完了，幼蟲會長得比較慢', offline: false })")
        seen = ''
        for page in ('feed', 'colony', 'shop', 'settings', 'status'):
            go(pg, page); seen += pg.text_content('#panel') + pg.evaluate("document.querySelector('.status-bar').textContent")
            if pg.query_selector('#panelHelp') and pg.is_visible('#panelHelp'): pg.click('#panelHelp'); seen += pg.text_content('#panel')
            pg.click('#panelClose')
        pg.click('#colonyChip'); pg.click('#goLog'); logs = pg.text_content('#panel'); seen += logs; pg.click('#panelBack'); pg.click('#panelClose')
        leak = [w for w in ('變慢', '慢下來', '慢一半', '比較慢', '長得慢', '越來越少', '成長速度', '0.5 倍') if w in seen]
        pg.goto(base + '?sandbox=x60'); wait_play(pg); time.sleep(.5)
        bars = """(() => { const g = (i) => { const e = document.querySelector(i); return [Math.round(parseFloat(e.querySelector('i').style.width)), e.classList.contains('low')]; }; return { s: g('#mSugar'), w: g('#mWater'), p: g('#mProtein'), c: g('#mClean') }; })()"""
        same = []
        for sugar, water in ((60, 60), (30, 12), (0, 30)):
            pg.evaluate(f"(() => {{ const A = window.__antarium; A.freeze(true); const s = A.state.save; s.colony.store = {{ sugar: {sugar and 60}, water: 60, protein: 24 }}; s.food.sugarWater = {sugar}; s.food.water = {water}; A.saveNow('t'); }})()"); time.sleep(.6); m = pg.evaluate(bars)
            go(pg, 'feed'); f = pg.evaluate("[...document.querySelectorAll('.feed-row .bar i')].map(e => Math.round(parseFloat(e.style.width)))"); pg.click('#panelClose')
            same.append((m['s'][0], m['w'][0], m['p'][0], m['c'][0]) == (f[1], f[2], f[0], f[3]) and m['s'][1] == (sugar == 0) and not m['w'][1]); last = (m, f)
        # 盤子加滿、巢裡只有一點點：進度條也要到底（製作人 0.11.8 回報右邊空一小段）
        pg.evaluate("(() => { const A = window.__antarium; const s = A.state.save; s.colony.store.sugar = s.colony.store.water = 20; s.food.sugarWater = s.food.water = 120; A.saveNow('t'); })()"); time.sleep(.6); m = pg.evaluate(bars); go(pg, 'feed'); full = pg.text_content('#btnFill-sugar'); f = pg.evaluate("[...document.querySelectorAll('.feed-row .bar i')].map(e => Math.round(parseFloat(e.style.width)))"); pg.screenshot(path=str(OUT / 'bars_full.png')); pg.click('#panelClose'); same.append(m['s'][0] == m['w'][0] == f[1] == f[2] == 100 and '滿了' in full and m['c'][0] == f[3] == 100)
        pg.evaluate("(() => { const A = window.__antarium; const s = A.state.save; s.colony.store.protein = 0; s.food.sugarWater = 60; A.saveNow('t'); })()"); time.sleep(.6); chip = pg.evaluate("document.querySelector('.status-bar').textContent"); leak += ['提醒：' + chip] if '慢' in chip else []
        ctx.close(); ok = not leak and '快滿了' in logs and all(same) and '蛋白質' in chip
        record('P79', '每一頁和紀錄都不會寫成長或產卵放慢；左上角四條量表和「餵食」完全相同，加滿就到底，空了會變色', ok, '沒有放慢的字；四組數值都相同', f"{'出現 ' + '、'.join(leak) if leak else '沒有放慢的字'}；相同 {same}，最後一組 {last}", '測試：280 隻看每一頁；60 隻改變盤裡的量')
    except Exception as e:
        record('P79', '不透露放慢、量表一致', False, '顯示', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')


# ---------- 0.9：葉巢 ----------
LEAF12 = """(() => { const A = window.__antarium; const s = A.state.save; const L = s.leaf; const F = L && L.nests[0]; const w = A.state.weaver; const c = A.Life.counts(s); const tk = (id) => A.state.sim.taskOf(id);
  return { v: s.formatVersion, nest: s.colony.nest.type, scene: A.state.scene, built: F && F.built, site: F && F.site, side: F && F.side, queen: L && L.queen, next: L && L.next, floor: F && F.floor, nests: L && L.nests.map(q => [q.kind, q.side, q.built]), doors: L && L.doors.length, c, coins: s.economy.coins, spent: s.economy.spent.nest,
    ids: s.colony.ants.map(a => a.id).sort().join(), brood: s.colony.brood.map(b => b.id).sort().join(), at: [...new Set(s.colony.brood.map(b => b.at || '舊巢'))].join(), stored: s.colony.equipment.filter(q => q.stored).map(q => q.type).join(), meat: Math.ceil(s.colony.store.protein - 1e-6),
    pull: w ? [...w.pull.keys()].filter(id => tk(id) && tk(id).docked).length : 0, sew: w ? [...w.weave.values()].filter(q => q.s === 'sew').length : 0, pen: A.state.navCheck.frames, tele: A.state.sim.stats.teleports, rep: A.state.sim.stats.repairs }; })()"""


def day12(browser, origin, base, last):
    OLD_SHOP['on'] = False
    cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1)
    size = {'viewport': {'width': 736, 'height': 414}, 'device_scale_factor': 2}
    clean = lambda q: q['pen'] == 0 and q['tele'] == 0 and q['rep'] == 0
    def fast(pg, secs, until=None, step=5):
        # 用假時鐘快轉；until 為真就停
        for _ in range(int(secs / step)):
            pg.clock.run_for(step * 1000)
            if until and pg.evaluate(until): return True
        return not until
    # P80 商店與購買
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, 'leaf-shop'); pg.goto(base + '?sandbox=w20'); wait_play(pg); pg.clock.run_for(600); go(pg, 'shop'); pg.clock.run_for(200)
        names = pg.evaluate("[...document.querySelectorAll('.card > b')].map(e => e.textContent)"); pg.screenshot(path=str(OUT / 'leaf_shop.png'))
        ink = pg.evaluate("(() => { const c = document.querySelector('#leafPreview'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let g = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 1] > d[i] + 12 && d[i + 1] > d[i + 2] + 25) g++; return g / (d.length / 4); })()")
        pg.click('#btnLeaf'); pg.clock.run_for(100); ask = pg.text_content('#modal'); pg.locator('#modal .btn.primary').dblclick(); pg.clock.run_for(1500); a = pg.evaluate(LEAF12); why = pg.evaluate("window.__antarium.state.backups.map(b => b.reason).join()")
        best = 0
        for _ in range(14): pg.clock.run_for(5000); q = pg.evaluate(LEAF12); best = max(best, q['pull'])
        b = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'leaf_start.png')); go(pg, 'shop'); pg.clock.run_for(200); again = pg.is_disabled('#btnLeaf') and pg.is_disabled('#btnDark'); ctx.close()
        record('P80', '商店只賣葉巢：買來是空的，連點只扣一次款，先自動備份；工蟻走進去拉葉子、咬著幼蟲吐絲，蟻后還住試管', names == ['葉巢', '工蟻', '獵物', '蟻后巢', '大餵食區'] and ink > .02 and '240' in ask and a['coins'] == 160 and a['spent'] == 240 and a['built'] == 0 and a['side'] == 'e' and 'before-leaf' in why and best >= 2 and b['sew'] >= 1 and b['nest'] == 'test-tube' and b['ids'] == a['ids'] and again and clean(b), '扣 240；沒有壓克力巢和石膏巢；穿牆 0、瞬移 0',
               f"商品 {'、'.join(names)}；剩 {a['coins']}；備份 {why}；拉葉子最多 {best} 隻、吐絲 {b['sew']} 隻；穿牆 {b['pen']}、瞬移 {b['tele']}", '測試：20 隻 → 商店 → 葉巢')
    except Exception as e:
        record('P80', '買葉巢', False, '扣一次款', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P81 第一間縫好 → 蟻后搬進去 → 中途關掉重開 → 試管收走
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, 'leaf-first'); pg.goto(base + '?sandbox=n1'); wait_play(pg); a = pg.evaluate(LEAF12)
        ok1 = fast(pg, 260, "window.__antarium.state.save.leaf.next !== null && Object.keys(window.__antarium.state.save.tend.carry).length > 0"); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.4); mid = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'leaf_move.png'))
        pg.goto(base + '?sandbox=n1'); wait_play(pg); b = pg.evaluate(LEAF12)
        cam = pg.evaluate("(() => { const c = window.__antarium.camera; const [x0] = c.worldToScreen(210, 60); const [x1, y1] = c.worldToScreen(500, 95); return [x0, x1, y1, c.vw, c.vh]; })()"); inview = cam[0] > -6 and cam[1] < cam[3] and cam[2] < cam[4] - 50
        ok2 = fast(pg, 420, "window.__antarium.state.save.colony.nest.type === 'leaf'"); pg.clock.run_for(3000); c = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'leaf_first.png')); end = pg.evaluate("(() => { const A = window.__antarium; const c = A.camera; const L = A.state.save.leaf.nests[0].rooms; const p = [c.worldToScreen(344, 24), c.worldToScreen(L[0].c[0] + 24, L[0].c[1]), c.worldToScreen(L[1].c[0], L[1].c[1])]; return p.every(q => q[0] > -4 && q[0] < c.vw - 4 && q[1] > 40 && q[1] < c.vh - 40) && c.z > .98 && c.z < 1.02; })()"); go(pg, 'colony'); pg.clock.run_for(300); note = pg.text_content('#leafNote'); pg.evaluate("window.__antarium.showPanel('log')"); logs = pg.text_content('#panelBody'); ctx.close()
        sub = set(a['ids'].split(',')) <= set(c['ids'].split(','))
        record('P81', '第一間縫好後蟻后和全群搬進去，試管收走；搬到一半關掉重開，從原地接著搬，鏡頭也對準整座巢', inview and end and ok1 and ok2 and mid['ids'] == b['ids'] and mid['brood'] == b['brood'] and b['queen'] is None and sub and c['queen'] == 0 and c['stored'] == 'test-tube' and c['at'] == 'L0' and c['spent'] == 240 and '全群住進葉巢' in logs and '蟻后搬進葉巢了' in logs and '正在縫第 2 間' in note and clean(b) and clean(c), '個體不變；穿牆、瞬移、位置修正都是 0',
               f"重開前後 {mid['c']['workers']}／{b['c']['workers']} 隻；住處 {c['nest']}、收走 {c['stored']}、卵幼蟲蛹在 {c['at']}；「{note}」；穿牆 {c['pen']}、瞬移 {c['tele']}、修正 {b['rep'] + c['rep']}", '測試：第一間快縫好 → 等蟻后搬 → 中途重開')
    except Exception as e:
        record('P81', '蟻后搬進葉巢', False, '全群搬完', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P82 蟻后換到更好的房間、視角
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, 'leaf-better'); pg.goto(base + '?sandbox=n3'); wait_play(pg); pg.clock.run_for(20000); seen = []
        for _ in range(3): pg.click('#btnFit'); pg.clock.run_for(300); seen.append(pg.text_content('#toast') or ''); pg.screenshot(path=str(OUT / f'leaf_view_{len(seen)}.png'))
        a = pg.evaluate(LEAF12); done = fast(pg, 300, "window.__antarium.state.save.leaf.queen === 3"); pg.clock.run_for(25000); b = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'leaf_better.png'))
        pos = pg.evaluate("(() => { const s = window.__antarium.state.save; const q = s.colony.ants.find(a => a.caste === 'queen'); const r = s.leaf.nests[0].rooms[3]; return Math.hypot((q.x - r.c[0]) / r.rx, (q.y - r.c[1]) / r.ry); })()"); pg.evaluate("window.__antarium.showPanel('log')"); logs = pg.text_content('#panelBody'); ctx.close()
        record('P82', '縫好又深又大的房間後，蟻后自己搬過去，卵跟著搬；「視角」可以看正在縫的房間和蟻后的房間', done and a['queen'] == 0 and b['queen'] == 3 and pos < 1 and 'L3' in b['at'] and '蟻后搬到更深的房間了' in logs and any('正在縫' in q for q in seen) and any('蟻后' in q for q in seen) and clean(b), '第 1 間 → 第 4 間；沒有穿牆',
               f"第 {a['queen'] + 1} 間 → 第 {b['queen'] + 1} 間；卵幼蟲蛹在 {b['at']}；視角 {'、'.join(seen)}；穿牆 {b['pen']}、修正 {b['rep']}", '測試：蟻后快換房間')
    except Exception as e:
        record('P82', '蟻后換房間', False, '第 4 間', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P83 已經住壓克力巢＋石膏巢的大族群：葉巢接在下方，全部搬完才收走舊巢，獵物也帶過去
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, 'leaf-old'); pg.goto(base + '?sandbox=x60'); wait_play(pg); pg.clock.run_for(500)
        pg.evaluate("(() => { const s = window.__antarium.state.save; s.colony.store.protein = 12; })()"); go(pg, 'shop'); pg.clock.run_for(200); pg.click('#btnLeaf'); pg.clock.run_for(100); pg.click('#modal .btn.primary'); pg.clock.run_for(1500); a = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'leaf_old_0.png'))
        # 每一間都快轉到只差一點，其餘照實際規則走
        jump = "(() => { const A = window.__antarium; const s = A.state.save; const F = s.leaf.nests[0]; if (F.site && F.built < 5) { const i = A.Life.sewInfo(s); if (i.left > 25) F.work += (i.left - 20) / i.left * F.work / Math.max(i.share, 1e-6) * (1 - i.share); if (F.work === 0) F.work = 1; } return s.colony.nest.type === 'leaf'; })()"
        done = False
        for _ in range(170):
            pg.clock.run_for(5000)
            if pg.evaluate(jump): done = True; break
        pg.screenshot(path=str(OUT / 'leaf_old_1.png')); pg.clock.run_for(4000); b = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'leaf_old_2.png')); logs = pg.evaluate("window.__antarium.state.save.events.map(e => e.text).join('｜')"); ctx.close()
        sub = set(a['ids'].split(',')) <= set(b['ids'].split(','))
        record('P83', '住在壓克力巢的族群買葉巢：接在下方，螞蟻、卵、存放的獵物都搬過去，全部搬完才收走舊巢', done and a['side'] == 's' and a['nest'] == 'acrylic' and sub and b['nest'] == 'leaf' and 'acrylic' in b['stored'] and all(k.startswith('L') for k in b['at'].split(',')) and b['meat'] >= 8 and b['spent'] == 240 and clean(b), '個體不變、穿牆 0、位置修正 0',
               f"{a['c']['workers']} → {b['c']['workers']} 隻；住處 {b['nest']}、收走 {b['stored']}；卵幼蟲蛹在 {b['at']}；獵物 {b['meat']} 份；穿牆 {b['pen']}、瞬移 {b['tele']}、修正 {b['rep']}", '測試：60 隻 → 買葉巢 → 等全部搬完')
    except Exception as e:
        record('P83', '從舊巢搬進葉巢', False, '全部搬完', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P84 關掉遊戲也會繼續縫
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, 'leaf-off'); pg.goto(base + '?sandbox=n1'); wait_play(pg); pg.clock.run_for(15000); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.4); a = pg.evaluate(LEAF12); pg.goto('about:blank'); pg.clock.fast_forward(2 * 3600 * 1000)
        pg.goto(base + '?sandbox=n1'); wait_play(pg); b = pg.evaluate(LEAF12); pg.clock.run_for(8000); c = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'leaf_away.png')); pg.evaluate("window.__antarium.showPanel('log')"); logs = pg.text_content('#panelBody'); ctx.close()
        record('P84', '關掉兩小時再打開：葉巢多縫了幾間，紀錄寫得出來；螞蟻不在牆裡、不用修正位置', a['built'] == 0 and b['built'] >= 2 and b['queen'] is None and not b['floor'] and b['scene'].split('@')[0].startswith('tubes+e0.' + str(b['built'])) and '儲藏室' in logs and clean(b) and clean(c), '縫好 2 間以上；修正 0', f"{a['built']} → {b['built']} 間；蟻后等玩家回來才搬；穿牆 {c['pen']}、修正 {b['rep']}", '關閉 2 小時（測試時鐘）再開啟')
    except Exception as e:
        record('P84', '離線繼續縫', False, '多縫幾間', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P85 沒有幼蟲：停工並說明；頁面沒有不利於玩家的說明
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, 'leaf-silk'); pg.goto(base + '?sandbox=n3'); wait_play(pg); pg.clock.run_for(3000); w0 = pg.evaluate("window.__antarium.state.save.leaf.nests[0].work")
        pg.evaluate("(() => { const s = window.__antarium.state.save; s.colony.brood = s.colony.brood.filter(b => b.stage === 'pupa'); s.tend.carry = {}; s.colony.store.protein = 40; s.life.layAcc = 0; })()"); pg.clock.run_for(30000); w1 = pg.evaluate("window.__antarium.state.save.leaf.nests[0].work"); chip = pg.text_content('#needsChip'); q = pg.evaluate(LEAF12); go(pg, 'colony'); pg.clock.run_for(200); note = pg.text_content('#leafNote'); seen = ''
        pg.click('#panelClose')
        for page in ('colony', 'shop', 'settings'):
            go(pg, page); pg.clock.run_for(100); seen += pg.text_content('#panel')
            if pg.is_visible('#panelHelp'): pg.click('#panelHelp'); pg.clock.run_for(100); seen += pg.text_content('#panel')
            pg.click('#panelClose')
        leak = [w for w in ('變慢', '慢下來', '慢一半', '比較慢', '越來越少', '成長速度') if w in seen]; ctx.close()
        record('P85', '沒有幼蟲時停工，提醒和「族群」都寫得出原因；說明裡沒有放慢之類的字句', w1 - w0 < 4 and '沒有幼蟲吐絲' in chip and '停工' in note and q['pull'] == 0 and not leak and '每一窩縫出來的房間和通道都不一樣' in seen, '停工', f'進度 {w0:.1f} → {w1:.1f}；「{chip}」「{note}」；不該出現的字 {leak or "無"}', '測試：清掉幼蟲')
    except Exception as e:
        record('P85', '停工提醒', False, '停工', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P86 住在葉巢時狩獵
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, 'leaf-hunt'); pg.goto(base + '?sandbox=n3'); wait_play(pg); pg.clock.run_for(4000); go(pg, 'feed'); pg.click('#btnPrey'); pg.click('[data-prey=mealworm]'); pg.clock.run_for(300); put = False
        for x, y in ((385, 52), (372, 60), (392, 60), (368, 40)):
            pg.evaluate(f"(() => {{ const [sx, sy] = window.__antarium.camera.worldToScreen({x}, {y}); window.__xy = [sx, sy]; }})()"); sx, sy = pg.evaluate("window.__xy"); pg.mouse.click(sx, sy); pg.clock.run_for(600)
            if pg.evaluate("!!window.__antarium.state.save.hunt"): put = True; break
        done = fast(pg, 420, "!window.__antarium.state.save.hunt"); q = pg.evaluate(LEAF12); won = pg.evaluate("window.__antarium.state.save.life.stats.hunts"); pg.screenshot(path=str(OUT / 'leaf_hunt.png')); room = pg.evaluate("(() => { const s = window.__antarium.state.save; return s.leaf.queen; })()"); pg.clock.run_for(20000); c = pg.evaluate(LEAF12); ctx.close()
        record('P86', '住在葉巢時照樣能狩獵：叫得到同伴，獵物搬進獵物室；狩獵時不搬蟻后，結束後接著縫', put and done and won['won'] == 1 and won['meat'] == 12 and clean(q) and clean(c), '搬回 12 份', f"成功 {won['won']} 次、搬回 {won['meat']} 份、損失 {won['lost']}；蟻后在第 {room + 1} 間；穿牆 {c['pen']}、修正 {c['rep']}", '測試：葉巢 → 放麵包蟲')
    except Exception as e:
        record('P86', '葉巢狩獵', False, '12 份', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P87 房間裡的縮小模型、斜著看、拖曳縮放
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); attach(pg, 'leaf-room'); pg.goto(base + '?sandbox=n3'); wait_play(pg); time.sleep(.6)
        pg.mouse.move(420, 200); pg.mouse.down(); pg.mouse.move(360, 230, steps=6); pg.screenshot(path=str(OUT / 'leaf_drag.png')); pg.mouse.up(); time.sleep(.3)
        for _ in range(8): pg.mouse.wheel(0, -240); time.sleep(.05)
        time.sleep(.5); pg.screenshot(path=str(OUT / 'leaf_close.png')); pg.click('#btnRoom'); wait_room(pg); time.sleep(1.2); r = pg.evaluate("(() => { const v = window.__antarium.room; return { ids: v.pieces.map(p => p.id).join(), wall: (v.pieces.find(p => p.id === 'leaf') || {}).wall, key: v.key }; })()"); card = pg.text_content('#tableCard'); pg.screenshot(path=str(OUT / 'leaf_room.png')); pg.mouse.click(400, 262); time.sleep(.9); view = pg.evaluate("window.__antarium.state.view"); ctx.close()
        record('P87', '房間桌上擺的是沒有蓋子的葉巢，名牌寫出正在縫第幾間；點桌子進得去；拖曳、放大都畫得出來', 'leaf' in r['ids'].split(',') and 'leaflink' in r['ids'] and 'nest' not in r['ids'].split(',') and r['wall'] and '正在縫葉巢的第 4 間' in card and view == 'table', '覓食區＋葉巢', f"桌上 {r['ids']}；名牌「{card}」；點桌子 → {view}", '測試：葉巢 → 房間')
    except Exception as e:
        record('P87', '房間裡的葉巢', False, '看得到', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P89 拉葉子與閒著的工蟻：名牌、畫面
    try:
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, 'leaf-haul'); pg.goto(base + '?sandbox=x60'); wait_play(pg); pg.clock.run_for(400); pg.evaluate("(() => { const s = window.__antarium.state.save; s.economy.coins += 0; })()"); go(pg, 'shop'); pg.clock.run_for(200); pg.click('#btnLeaf'); pg.clock.run_for(100); pg.click('#modal .btn.primary'); pg.clock.run_for(1500)
        look = "(() => { const A = window.__antarium; const q = [...A.state.weaver.leaves.jobs.values()].find(q => q.s === 'drag'); if (!q) return null; A.state.selectedId = q.team[0]; A.camera.setState({ cx: q.pos.x, cy: q.pos.y, z: 5 }); return { team: q.team.length, x: q.pos.x, y: q.pos.y, j: q.j }; })()"; first = None
        for _ in range(240):
            pg.clock.run_for(500); first = pg.evaluate(look)
            if first: break
        pg.clock.run_for(700); card = pg.text_content('#selCard'); pg.screenshot(path=str(OUT / 'leaf_haul.png')); pg.clock.run_for(2500); then = pg.evaluate("(j => { const A = window.__antarium; const w = A.state.weaver.leaves; const at = w.where(j); return at ? [at.x, at.y] : w.placed.has(j) ? 'placed' : null; })(%d)" % first['j'])
        pg.clock.run_for(20000); seen_k = set()
        for _ in range(80):      # 看 40 秒：同一刻不一定每種工作都有
            seen_k |= set(pg.evaluate("window.__antarium.state.chores.jobs.map(j => j.kind)")); pg.clock.run_for(500)
        for _ in range(60):
            if pg.evaluate("window.__antarium.state.chores.jobs.some(j => j.kind === 'groom' || j.kind === 'feed')"): break
            pg.clock.run_for(500)
        work = pg.evaluate("(() => { const A = window.__antarium; const k = {}; for (const j of A.state.chores.jobs) k[j.kind] = (k[j.kind] || 0) + j.ids.length; const n = A.state.save.colony.ants.length - 1; const busy = A.state.save.colony.ants.filter(a => A.state.sim.taskOf(a.id)).length; const g = A.state.chores.jobs.find(j => j.kind === 'groom' || j.kind === 'feed'); A.state.selectedId = g.ids[1]; return { k, n, busy }; })()"); pg.clock.run_for(700); card2 = pg.text_content('#selCard'); pg.evaluate('window.__antarium.camera.reset()'); pg.clock.run_for(300); pg.screenshot(path=str(OUT / 'leaf_chores.png')); q = pg.evaluate(LEAF12); ctx.close()
        went = then == 'placed' or (then and math.hypot(then[0] - first['x'], then[1] - first['y']) > 4); share = work['busy'] / work['n']
        record('P89', '名牌寫「把葉子拉過來」的工蟻真的咬著葉子在移動；約一半的工蟻有事做（互相餵食、清潔、照顧、守門、巡邏），名牌寫得出來', bool(went) and '把葉子拉過來' in card and .33 < share < .65 and len(seen_k) >= 4 and any(t in card2 for t in ('餵食', '清潔')) and clean(q), '葉子移動、約一半', f"{first['team']} 隻合力；{'已放到牆邊' if then == 'placed' else '有移動' if went else '沒有移動'}；{work['busy']}／{work['n']} 隻有事做，40 秒內看到 {len(seen_k)} 種；「{card2[:24]}」；穿牆 {q['pen']}、瞬移 {q['tele']}", '測試：60 隻 → 買葉巢')
    except Exception as e:
        record('P89', '拉葉子與閒著的工蟻', False, '咬著葉子', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P90 最上面的空白（模擬手機少給 20 點高）
    try:
        out = []
        for h, app in ((414, True), (394, True), (370, False)):
            ctx = browser.new_context(viewport={'width': 736, 'height': h}, screen={'width': 414, 'height': 736}, device_scale_factor=2); pg = ctx.new_page(); attach(pg, 'gap')
            if app: pg.add_init_script('window.__antariumStandalone = true')
            pg.goto(base + '?sandbox=n3'); wait_play(pg); time.sleep(.5); out.append(pg.evaluate("(() => { const r = document.querySelector('#stage').getBoundingClientRect(); return [r.top, Math.round(r.bottom), Math.round(document.querySelector('#hud').getBoundingClientRect().top), innerHeight]; })()")); ctx.close()
        record('P90', '手機橫向少給狀態列高度時，畫面往上補滿，按鈕位置不變；一般瀏覽器不受影響', [o[0] for o in out] == [0, -20, 0] and all(o[1] == o[3] and o[2] == 8 for o in out), '補 20 點', f"畫布上緣 {'、'.join(str(o[0]) for o in out)}；左上角卡片都在 8 點", '模擬 414／394／370 高')
    except Exception as e:
        record('P90', '補滿最上面', False, '補 20 點', repr(e)[:300] + traceback.format_exc(limit=2), '模擬')
    # P88 0.8.7 的大族群（壓克力巢＋石膏巢）更新後買葉巢，斷網重開
    if not last or not pathlib.Path(last, 'index.html').exists():
        record('P88', '從上一版更新後買葉巢', '未測', '同一窩', '未提供 上一版（設定 ANTARIUM_LAST_BUILD）', '—'); return
    try:
        last_v = re.search(r"APP_VERSION = '([^']+)'", pathlib.Path(last, 'js/config.js').read_text(encoding='utf-8')).group(1)
        cur = BUILDS / 'cur12'
        if cur.exists(): shutil.rmtree(cur)
        shutil.copytree(SRC, cur, ignore=IGNORE); deploy(pathlib.Path(last), 'p88'); url = origin + '/p88/?sandbox=x280'; ctx = browser.new_context(**size); pg = ctx.new_page(); attach(pg, 'p88'); pg.goto(url); wait_play(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); time.sleep(1.5)
        q = "(() => { const s = window.__antarium.state.save; return { id: s.colonyId, ids: s.colony.ants.map(a => a.id).sort().join(), n: s.colony.ants.length, coins: s.economy.coins, v: s.formatVersion, rep: window.__antarium.state.sim.stats.repairs }; })()"
        a = pg.evaluate(q); deploy(cur, 'p88'); pg.evaluate("window.__antarium.pwa.checkForUpdate()"); pg.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
        with pg.expect_navigation(timeout=20000): pg.click('#banners [data-key=update] .btn.primary')
        pg.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}' && window.__antarium.state.phase === 'play'", timeout=30000); time.sleep(1.5); b = pg.evaluate(q)
        go(pg, 'shop'); pg.click('#btnLeaf'); pg.click('#modal .btn.primary'); pg.wait_for_function("window.__antarium.state.save.leaf", timeout=8000); time.sleep(2.5); pg.screenshot(path=str(OUT / 'leaf_280.png')); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.6); c = pg.evaluate(LEAF12)
        pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); ctx.set_offline(True); pg.close(); pg = ctx.new_page(); attach(pg, 'p88-offline'); pg.goto(url); wait_play(pg); time.sleep(3); d = pg.evaluate(LEAF12); ctx.set_offline(False); ctx.close()
        record('P88', f'{last_v} 的 280 隻族群更新到 {cur_v}：螞蟻、金幣不變；買葉巢接在下方；斷網重開還在縫', a['id'] == b['id'] and a['ids'] == b['ids'] and a['v'] < FMT and b['v'] == FMT and b['rep'] == 0 and b['coins'] >= a['coins'] and c['side'] == 's' and d['built'] is not None and set(a['ids'].split(',')) <= set(d['ids'].split(',')) and d['spent'] == 240 and clean(d), f'格式 v{FMT}；修正 0', f"{a['n']} 隻 → {b['n']} 隻；v{a['v']} → v{b['v']}；場景 {d['scene'].split('@')[0]}；穿牆 {d['pen']}、修正 {b['rep'] + d['rep']}", f'{last_v} 測試存檔 → 更新 → 買葉巢 → 斷網重開')
    except Exception as e:
        record('P88', '從上一版更新後買葉巢', False, '同一窩', repr(e)[:300] + traceback.format_exc(limit=2), '更新')


# ---------- 0.10：好幾座巢、有蓋子的蟻后巢 ----------
def day13(browser, origin, base, last):
    OLD_SHOP['on'] = False
    cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1)
    size = {'viewport': {'width': 736, 'height': 414}, 'device_scale_factor': 2}
    clean = lambda q: q['pen'] == 0 and q['tele'] == 0 and q['rep'] == 0
    def fast(pg, secs, until=None, step=5):
        for _ in range(int(secs / step)):
            pg.clock.run_for(step * 1000)
            if until and pg.evaluate(until): return True
        return not until
    def fakepage(kind, label):
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, label); pg.goto(base + '?sandbox=' + kind); wait_play(pg); pg.clock.run_for(500); return ctx, pg
    # P91 買蟻后巢：選方向、灰掉的方向、連點只扣一次、相鄰的先預選；再買一座葉巢
    try:
        ctx, pg = fakepage('b0', 'nests-shop'); go(pg, 'shop'); pg.clock.run_for(200); names = pg.evaluate("[...document.querySelectorAll('.card > b')].map(e => e.textContent)"); pg.screenshot(path=str(OUT / 'nests_shop.png'))
        pg.click('#btnDark'); pg.clock.run_for(100); ask = pg.text_content('#modal'); sides = pg.evaluate("[...document.querySelectorAll('.side-pick button')].map(b => [b.dataset.side, b.disabled, b.classList.contains('on')])"); pg.click('.side-pick [data-side=w]'); pg.click('.side-pick [data-side=e]'); pg.screenshot(path=str(OUT / 'nests_side.png'))
        pg.locator('#modal .btn.primary').dblclick(); pg.clock.run_for(1500); a = pg.evaluate(LEAF12); why = pg.evaluate("window.__antarium.state.backups.map(b => b.reason).join()"); pg.clock.run_for(20000); pg.screenshot(path=str(OUT / 'nests_dark_new.png'))
        go(pg, 'shop'); pg.clock.run_for(200); off = pg.evaluate("[document.querySelector('#btnDark').disabled, document.querySelector('#btnLeaf').disabled, document.querySelector('.my-nests').textContent]"); b = pg.evaluate(LEAF12); ctx.close()
        g = {k: (d, on) for k, d, on in sides}
        record('P91', '商店買蟻后巢：自己選東南西北，已經擺了巢的方向不能選，先建議相鄰的位置；連點只扣一次款，先自動備份', names[:2] == ['葉巢', '蟻后巢'] and '300' in ask and g['s'][0] and not g['e'][0] and not g['w'][0] and not g['n'][0] and sum(on for _, on in g.values()) == 1 and (g['e'][1] or g['w'][1]) and a['coins'] == 1700 and a['nests'] == [['open', 's', 8], ['dark', 'e', 0]] and a['doors'] == 1 and 'before-leaf' in why and off[0] and off[1] and '蟻后巢' in off[2] and '蟻后在這' in off[2] and clean(b), '扣 300；只多一座',
               f"可選 {''.join(k for k in g if not g[k][0])}；剩 {a['coins']}；{a['nests']}；穿牆 {b['pen']}、瞬移 {b['tele']}", '測試：買第二座 → 商店 → 蟻后巢 → 東')
    except Exception as e:
        record('P91', '買蟻后巢', False, '選方向、扣一次款', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P92 第一間縫好 → 打通 → 蟻后搬進去（中途關掉重開）
    try:
        ctx, pg = fakepage('b1', 'nests-dark'); a = pg.evaluate(LEAF12); shut = pg.evaluate("window.__antarium.state.lid")
        ok1 = fast(pg, 200, "window.__antarium.state.save.leaf.go === true", 2); pg.screenshot(path=str(OUT / 'nests_dark_go.png')); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.4); mid = pg.evaluate(LEAF12)
        pg.goto(base + '?sandbox=b1'); wait_play(pg); b = pg.evaluate(LEAF12); ok2 = fast(pg, 300, "(() => { const L = window.__antarium.state.save.leaf; return L.queen === 20 && L.next === null; })()"); pg.clock.run_for(40000); c = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'nests_dark_in.png'))
        far = pg.evaluate("(() => { const s = window.__antarium.state.save; const q = s.colony.ants.find(a => a.caste === 'queen'); const r = s.leaf.nests[1].rooms[0]; return Math.hypot((q.x - r.c[0]) / r.rx, (q.y - r.c[1]) / r.ry); })()"); pg.evaluate("window.__antarium.showPanel('log')"); logs = pg.text_content('#panelBody'); ctx.close()
        record('P92', '蟻后巢第一間縫好：和旁邊的巢打通，蟻后由短管走進蓋著蓋子的巢，卵跟著搬；搬到一半關掉重開，接著搬', ok1 and ok2 and far < 1 and mid['ids'] == b['ids'] and mid['brood'] == b['brood'] and a['ids'].split(',')[0] in c['ids'] and c['queen'] == 20 and 'L20' in c['at'] and '蟻后搬進有蓋子的蟻后巢了' in logs and '打通' in logs and clean(b) and clean(c), '個體不變；穿牆、瞬移、修正都是 0',
               f"蟻后在第 {c['queen'] // 20 + 1} 座第 {c['queen'] % 20 + 1} 間；卵幼蟲蛹在 {c['at']}；穿牆 {c['pen']}、瞬移 {c['tele']}、修正 {b['rep'] + c['rep']}", '測試：蟻后巢第一間快好 → 中途重開')
    except Exception as e:
        record('P92', '蟻后搬進蟻后巢', False, '搬完', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P93 收進倉庫 → 都走空才收 → 再擺出來
    try:
        ctx, pg = fakepage('b4', 'nests-store'); pg.clock.run_for(4000); go(pg, 'shop'); pg.clock.run_for(200); a = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'nests_list.png')); pg.click('.nest-act[data-nest="3"]'); pg.clock.run_for(100); ask = pg.text_content('#modal'); pg.click('#modal .btn.primary'); pg.clock.run_for(500); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.4)
        pg.goto(base + '?sandbox=b4'); wait_play(pg); out = pg.evaluate("!!window.__antarium.state.save.leaf.nests[3].out"); done = fast(pg, 260, "window.__antarium.state.save.leaf.nests[3].side === null"); pg.clock.run_for(300); pg.screenshot(path=str(OUT / 'nests_away.png')); pg.clock.run_for(3000); b = pg.evaluate(LEAF12)
        go(pg, 'shop'); pg.clock.run_for(200); listed = pg.text_content('.my-nests'); pg.click('.nest-act[data-nest="3"]'); pg.clock.run_for(100); pg.click('#modal .btn.primary'); pg.clock.run_for(12000); c = pg.evaluate(LEAF12); pg.screenshot(path=str(OUT / 'nests_back.png')); ctx.close()
        record('P93', '收進倉庫：螞蟻先搬到別座，走空才收；搬到一半關掉重開，接著搬。再擺出來不用付錢，房間都還在', out and done and '倉庫' in ask and '倉庫' in listed and b['nests'][3] == ['open', None, a['nests'][3][2]] and set(a['ids'].split(',')) <= set(c['ids'].split(',')) and c['nests'][3][1] is not None and c['nests'][3][2] >= a['nests'][3][2] and c['spent'] == a['spent'] and c['coins'] >= a['coins'] and clean(b) and clean(c), '個體不變、不扣款；修正 0',
               f"{a['nests'][3]} → {b['nests'][3]} → {c['nests'][3]}；{a['c']['workers']} → {c['c']['workers']} 隻；穿牆 {c['pen']}、瞬移 {c['tele']}、修正 {b['rep'] + c['rep']}", '測試：四個方向 → 收起來 → 重開 → 擺出來')
    except Exception as e:
        record('P93', '收進倉庫', False, '收得起來、擺得出來', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P94 房間裡蓋子蓋著；進桌子蓋子打開；視角逐座切換；點按、放大
    try:
        ctx = browser.raw_context(**size); pg = ctx.new_page(); attach(pg, 'nests-room'); pg.goto(base + '?sandbox=b4'); wait_play(pg); time.sleep(.5); pg.click('#btnRoom'); wait_room(pg); pg.wait_for_function("window.__antarium.room && window.__antarium.room.pieces", timeout=15000); time.sleep(1.5); r = pg.evaluate("window.__antarium.room.pieces.map(p => p.id + (p.lid ? '（有蓋）' : ''))"); pg.screenshot(path=str(OUT / 'nests_room.png')); pg.mouse.click(400, 262); pg.wait_for_function("window.__antarium.state.view === 'table'", timeout=8000); lid0 = pg.evaluate("window.__antarium.state.lid"); pg.screenshot(path=str(OUT / 'nests_lid.png')); pg.wait_for_function("window.__antarium.state.lid === 1", timeout=9000); pg.screenshot(path=str(OUT / 'nests_all.png')); seen = []
        for _ in range(6): pg.click('#btnFit'); time.sleep(.35); seen.append(pg.text_content('#toast') or '')
        q = pg.evaluate(LEAF12); ctx.close()
        record('P94', '房間桌上四座巢，蟻后巢蓋著蓋子；走近桌子蓋子才打開；「視角」可以一座一座看', sum('有蓋' in k for k in r) == 1 and sum(k.startswith('leaf') and 'link' not in k for k in r) >= 4 and lid0 < 1 and any('蟻后巢' in k for k in seen) and any('左邊' in k for k in seen) and any('上方' in k for k in seen) and clean(q), '蓋子先蓋著再打開', f"桌上 {len(r)} 件（{'、'.join(r)}）；進桌子時蓋子開 {lid0:.2f}；視角 {'、'.join(seen)}", '測試：四個方向 → 房間 → 點桌子')
    except Exception as e:
        record('P94', '蓋子', False, '房間裡蓋著', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P95 四座巢時放獵物、移動盤子都正常
    try:
        ctx, pg = fakepage('b4', 'nests-hunt'); pg.clock.run_for(3000); go(pg, 'feed'); pg.click('#btnPrey'); pg.click('[data-prey=mealworm]'); pg.clock.run_for(300); put = False
        for x, y in ((385, 52), (372, 60), (392, 60), (400, 48), (376, 46)):
            sx, sy = pg.evaluate(f"window.__antarium.camera.worldToScreen({x}, {y})"); pg.mouse.click(sx, sy); pg.clock.run_for(600)
            if pg.evaluate("!!window.__antarium.state.save.hunt"): put = True; break
        done = fast(pg, 420, "!window.__antarium.state.save.hunt"); pg.screenshot(path=str(OUT / 'nests_hunt.png')); won = pg.evaluate("window.__antarium.state.save.life.stats.hunts"); q = pg.evaluate(LEAF12); ctx.close()
        record('P95', '四個方向都擺了巢，照樣放得下麵包蟲、叫得到同伴、搬回獵物', put and done and won['won'] == 1 and won['meat'] == 12 and clean(q), '搬回 12 份', f"成功 {won['won']} 次、搬回 {won['meat']} 份、損失 {won['lost']}；穿牆 {q['pen']}、瞬移 {q['tele']}、修正 {q['rep']}", '測試：四個方向 → 放麵包蟲')
    except Exception as e:
        record('P95', '四座巢狩獵', False, '12 份', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P96 0.9.8 的葉巢族群更新：同一座巢、同一個蟻后房間；斷網重開
    if not last or not pathlib.Path(last, 'index.html').exists():
        record('P96', '從 0.9.8 更新', '未測', '同一窩', '未提供 上一版（設定 ANTARIUM_LAST_BUILD）', '—'); return
    try:
        last_v = re.search(r"APP_VERSION = '([^']+)'", pathlib.Path(last, 'js/config.js').read_text(encoding='utf-8')).group(1); cur = BUILDS / 'cur13'
        if cur.exists(): shutil.rmtree(cur)
        shutil.copytree(SRC, cur, ignore=IGNORE); deploy(pathlib.Path(last), 'p96'); url = origin + '/p96/?sandbox=n3'; ctx = browser.new_context(**size); pg = ctx.new_page(); attach(pg, 'p96'); pg.goto(url); wait_play(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); time.sleep(1.5)
        q = "(() => { const s = window.__antarium.state.save; const L = s.leaf; const F = L.nests ? L.nests[0] : L; return { id: s.colonyId, ids: s.colony.ants.map(a => a.id).sort().join(), n: s.colony.ants.length, coins: s.economy.coins, v: s.formatVersion, rooms: JSON.stringify(F.rooms), built: F.built, side: F.side, queen: L.queen, rep: window.__antarium.state.sim.stats.repairs }; })()"
        a = pg.evaluate(q); deploy(cur, 'p96'); pg.evaluate("window.__antarium.pwa.checkForUpdate()"); pg.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
        with pg.expect_navigation(timeout=20000): pg.click('#banners [data-key=update] .btn.primary')
        pg.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}' && window.__antarium.state.phase === 'play'", timeout=30000); time.sleep(1.5); b = pg.evaluate(q); kept = pg.evaluate("window.__antarium.state.backups.map(b => b.reason).join()"); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.6)
        pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); ctx.set_offline(True); pg.close(); pg = ctx.new_page(); attach(pg, 'p96-offline'); pg.goto(url); wait_play(pg); time.sleep(2); d = pg.evaluate(LEAF12); ctx.set_offline(False); ctx.close()
        record('P96', f'{last_v} 住在葉巢的族群更新到 {cur_v}：同一座巢、房間、蟻后的位置、螞蟻和金幣都不變；升級前自動備份；斷網能開', a['v'] < FMT and b['v'] == FMT and all(a[k] == b[k] for k in ('id', 'ids', 'rooms', 'side', 'queen')) and b['built'] >= a['built'] and b['coins'] >= a['coins'] and b['rep'] == 0 and set(a['ids'].split(',')) <= set(d['ids'].split(',')) and clean(d), f'格式 v{FMT}；修正 0', f"{a['n']} → {b['n']} 隻；v{a['v']} → v{b['v']}；備份 {kept}；穿牆 {d['pen']}、修正 {b['rep'] + d['rep']}", f'{last_v} 測試存檔 → 更新 → 斷網重開')
    except Exception as e:
        record('P96', '從 0.9.8 更新', False, '同一窩', repr(e)[:300] + traceback.format_exc(limit=2), '更新')

# ---------- 0.11：垃圾堆和屍體 ----------
def day14(browser, origin, base):
    size = {'viewport': {'width': 736, 'height': 414}, 'device_scale_factor': 2}; clean = lambda q: q['pen'] == 0 and q['tele'] == 0 and q['rep'] == 0
    BIN = "(() => { const A = window.__antarium; const R = A.state.save.refuse; const n = k => R.items.filter(w => w.n !== null && (!k || w.k === k)).length; return { all: n(), cocoon: n('cocoon'), husk: n('husk'), ant: n('ant'), loose: R.items.filter(w => w.n === null).length, at: R.at, neat: Math.round(parseFloat(document.querySelector('#mClean i').style.width)), jobs: A.state.refuse.jobs.size, el: A.state.save.life.stats.eclosed }; })()"
    def fast(pg, secs, until=None, step=4):
        for _ in range(int(secs / step)):
            pg.clock.run_for(step * 1000)
            if until and pg.evaluate(until): return True
        return not until
    def fakepage(kind, label):
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, label); pg.goto(base + '?sandbox=' + kind); wait_play(pg); pg.clock.run_for(500); return ctx, pg
    # P97 搬到角落：名牌寫著在搬什麼；新羽化的留下空繭；中途關掉重開；點垃圾堆 → 清理
    try:
        ctx, pg = fakepage('c1', 'waste'); a = pg.evaluate(BIN); ids = pg.evaluate(LEAF12)['ids']; pg.screenshot(path=str(OUT / 'waste_start.png'))
        fast(pg, 60, "[...window.__antarium.state.refuse.jobs.values()].some(j => j.s === 'put' && j.w.k === 'ant')", 1); card = pg.evaluate("(() => { const A = window.__antarium; const q = [...A.state.refuse.jobs].find(([, j]) => j.s === 'put' && j.w.k === 'ant'); if (!q) return ''; const a = A.state.save.colony.ants.find(x => x.id === q[0]); A.camera.setState({ cx: a.x, cy: a.y, z: 6 }); A.state.selectedId = a.id; return a.id; })()"); pg.clock.run_for(700); text = pg.text_content('#selCard'); pg.screenshot(path=str(OUT / 'waste_body.png'))
        pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.4); pg.goto(base + '?sandbox=c1'); wait_play(pg); ok = fast(pg, 260, "window.__antarium.state.save.refuse.items.every(w => w.n !== null) && window.__antarium.state.save.life.stats.eclosed > 0"); b = pg.evaluate(BIN)
        pg.evaluate("(() => { const A = window.__antarium; const [x, y] = A.state.save.refuse.at; A.state.selectedId = null; A.camera.setState({ cx: x + 10, cy: y + 8, z: 4 }); })()"); pg.clock.run_for(400); pg.screenshot(path=str(OUT / 'waste_pile.png')); sx, sy = pg.evaluate("window.__antarium.camera.worldToScreen(...window.__antarium.state.save.refuse.at)")
        for k in range(4):      # 手指正下方剛好有螞蟻時會選到螞蟻，換個位置再點
            pg.mouse.click(sx + k * 9, sy); pg.clock.run_for(300)
            if pg.is_visible('#btnClean'): break
            pg.clock.run_for(3000)
        line = pg.text_content('#panelBody'); pg.screenshot(path=str(OUT / 'waste_feed.png'))
        pg.click('#btnClean'); pg.clock.run_for(300); pg.screenshot(path=str(OUT / 'waste_clean.png')); pg.clock.run_for(1500); time.sleep(.4); c = pg.evaluate(BIN); pg.goto(base + '?sandbox=c1'); wait_play(pg); d = pg.evaluate(BIN); q = pg.evaluate(LEAF12); ctx.close()
        record('P97', '工蟻把空繭、獵物殼和屍體搬到角落，新羽化的也留下空繭；搬到一半關掉重開接著搬；點垃圾堆可以清理，重開後是空的', ok and a['loose'] == 9 and b['all'] == a['all'] + a['loose'] + b['el'] and b['ant'] == a['ant'] + 2 and '把死去的同伴搬走' in text and f"{b['all']} 件" in line and '空繭' in line and c['all'] == 0 and d['all'] == 0 and a['neat'] == round((1 - a['all'] / 70) * 100) and b['neat'] < a['neat'] and d['neat'] == 100 and '清潔度' in line and set(ids.split(',')) <= set(q['ids'].split(',')) and clean(q), '全部搬完、清理後 0 件；螞蟻不變',
               f"{a['all']} 件 → {b['all']} 件（空繭 {b['cocoon']}、獵物殼 {b['husk']}、螞蟻 {b['ant']}）→ 清理後 {d['all']}；清潔度 {a['neat']}% → {b['neat']}% → {d['neat']}%；名牌「{text[:14]}」；穿牆 {q['pen']}、瞬移 {q['tele']}、修正 {q['rep']}", '測試：垃圾堆和屍體 → 重開 → 點垃圾堆 → 清理')
    except Exception as e:
        record('P97', '搬垃圾', False, '搬完、清得掉', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P98 狩獵：打獵時先停手，打完留下外殼再搬；盤子不能放在垃圾堆上；房間裡看得到
    try:
        ctx, pg = fakepage('c1', 'waste-hunt'); pg.evaluate("(() => { const t = document.querySelector('#toast'); window.__toasts = []; new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true }); })()"); go(pg, 'feed'); pg.click('#btnMove-water'); pg.clock.run_for(200); x, y = pg.evaluate("window.__antarium.state.save.refuse.at"); pg.evaluate(f"window.__antarium.camera.setState({{ cx: {x} + 20, cy: {y} + 14, z: 3 }})"); pg.clock.run_for(200); sx, sy = pg.evaluate(f"window.__antarium.camera.worldToScreen({x}, {y})"); pg.mouse.click(sx, sy); pg.clock.run_for(300); no = '；'.join(pg.evaluate('window.__toasts')); pg.evaluate("window.__antarium.state.placing && document.querySelector('#banners [data-key=placing] .btn').click()"); pg.clock.run_for(300)
        go(pg, 'feed'); pg.click('#btnPrey'); pg.click('[data-prey=mealworm]'); pg.clock.run_for(300); put = False
        for px, py in ((385, 48), (380, 76), (400, 44), (392, 78), (408, 80)):
            sx, sy = pg.evaluate(f"window.__antarium.camera.worldToScreen({px}, {py})"); pg.mouse.click(sx, sy); pg.clock.run_for(600)
            if pg.evaluate("!!window.__antarium.state.save.hunt"): put = True; break
        stop = pg.evaluate(BIN)['jobs']; h0 = pg.evaluate("window.__antarium.state.save.refuse.items.filter(w => w.k === 'husk').length"); done = fast(pg, 420, "!window.__antarium.state.save.hunt"); h1 = pg.evaluate("window.__antarium.state.save.refuse.items.filter(w => w.k === 'husk').length"); pg.screenshot(path=str(OUT / 'waste_hunt.png')); ok = fast(pg, 260, "window.__antarium.state.save.refuse.items.every(w => w.n !== null)"); q = pg.evaluate(LEAF12); won = pg.evaluate("window.__antarium.state.save.life.stats.hunts"); b = pg.evaluate(BIN); ctx.close()
        record('P98', '盤子不能放到垃圾堆上；狩獵時先放下手上的，打完後把獵物的外殼也搬過去', '垃圾堆' in no and put and stop == 0 and done and ok and h1 >= h0 + 3 and won['won'] == 1 and clean(q), '外殼多 3 片以上、全部搬完', f"外殼 {h0} → {h1}；狩獵成功 {won['won']}、損失 {won['lost']}；垃圾堆 {b['all']} 件；穿牆 {q['pen']}、瞬移 {q['tele']}、修正 {q['rep']}", '測試：垃圾堆和屍體 → 移動飲水盤 → 放麵包蟲')
    except Exception as e:
        record('P98', '狩獵後的外殼', False, '搬完', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P99 四座巢都有出入口時，垃圾堆不擋路；多買一座後，擋到新出入口的會換角落
    try:
        ctx, pg = fakepage('b4', 'waste-four'); pg.evaluate("(() => { const A = window.__antarium; const s = A.state.save; for (let i = 0; i < 8; i++) s.refuse.items.push({ id: 'w' + s.refuse.next++, k: i % 2 ? 'cocoon' : 'husk', x: s.leaf.nests[0].rooms[i].c[0], y: s.leaf.nests[0].rooms[i].c[1], r: 0, t: Date.now() - 1e6, n: null }); })()")
        ok = fast(pg, 260, "window.__antarium.state.save.refuse.items.every(w => w.n !== null)"); b = pg.evaluate(BIN); q = pg.evaluate(LEAF12); pg.click('#btnRoom') if pg.is_visible('#btnRoom') else None; pg.clock.run_for(1500); pg.screenshot(path=str(OUT / 'waste_room.png')); ctx.close()
        record('P99', '四座巢都接上時，垃圾堆在角落、不擋出入口；300 隻照常走動', ok and b['all'] == 8 and clean(q), '8 件都搬完', f"堆在 {b['at']}；{b['all']} 件；穿牆 {q['pen']}、瞬移 {q['tele']}、修正 {q['rep']}", '測試：四個方向')
    except Exception as e:
        record('P99', '四座巢的垃圾堆', False, '搬完', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')

# ---------- 0.12：大餵食區、造景和外側的巢 ----------
def day15(browser, origin, base, last):
    size = {'viewport': {'width': 736, 'height': 414}, 'device_scale_factor': 2}; clean = lambda q: q['pen'] == 0 and q['tele'] == 0
    def fakepage(kind, label):
        ctx = browser.new_context(**size); pg = ctx.new_page(); pg.clock.install(); attach(pg, label); pg.goto(base + '?sandbox=' + kind); wait_play(pg); pg.clock.run_for(500); return ctx, pg
    def fast(pg, secs, until=None, step=4):
        for _ in range(int(secs / step)):
            pg.clock.run_for(step * 1000)
            if until and pg.evaluate(until): return True
        return not until
    YARD = """(() => { const A = window.__antarium; const s = A.state.save; return { yard: s.yard && [s.yard.floor, s.yard.props.join()], seed: s.yard && s.yard.seed, at: s.yard && JSON.stringify(s.yard.at), show: document.querySelector('#yardPreview') ? document.querySelector('#yardPreview').dataset.seed : null, coins: s.economy.coins, f: s.feeders, doors: s.leaf.doors.length, open: A.state.doors, n: s.colony.ants.length, heap: s.refuse.items.filter(w => w.n !== null).length, view: A.state.view, sheet: document.querySelector('#yardPreview') ? document.querySelector('#yardPreview').width : 0 }; })()"""
    # 找一塊平的空地：離什麼都至少 r，離水池和碗遠一點，也在畫面中間（不會被按鈕蓋住）
    FLAT = "(async () => { const Y = await import('./js/yard.js'); const A = window.__antarium; const f = A.state.save.feeders; let best = null; for (let v = 20; v < 104; v += 3) for (let u = 20; u < 146; u += 3) { const x = 306 + u, y = -8 + v; const [sx, sy] = A.camera.worldToScreen(x, y); if (sx < 215 || sx > 700 || sy < 70 || sy > 330 || !Y.flatAt(x, y, %d)) continue; const w = Math.min(Math.hypot(f.water.x - x, f.water.y - y) - 17, Math.hypot(f.sugar.x - x, f.sugar.y - y) - 8 + %d); if (w > 14 && (!best || w > best[2])) best = [x, y, w]; } return best; })()"
    # P100 購買：選地面、勾造景，圖跟著變、價錢正確；送來就擺好；重開後一樣；之後可以重新佈置
    try:
        ctx, pg = fakepage('y0', 'yard-buy'); a = pg.evaluate(YARD); go(pg, 'shop'); pg.clock.run_for(300); pg.screenshot(path=str(OUT / 'yard_shop.png')); pg.click('#btnYard'); pg.clock.run_for(400); pic = "(() => { const c = document.querySelector('#yardPreview'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let r = 0, g = 0, b = 0; for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; return [r / n, g / n, b / n].map(Math.round); })()"
        looks = {}
        for k in ('grass', 'sand', 'litter', 'gravel'): pg.click(f'[data-floor={k}]'); pg.clock.run_for(400); looks[k] = pg.evaluate(pic)
        s0 = pg.evaluate(YARD)['show']; pg.click('#yardDice'); pg.clock.run_for(400); s1 = pg.evaluate(YARD)['show']
        pg.click('[data-floor=sand]'); pg.click('[data-prop=stones]'); pg.click('[data-prop=log]'); pg.clock.run_for(400); total = pg.text_content('#yardSum'); box = pg.evaluate("(() => { const q = (e) => { const r = document.querySelector(e).getBoundingClientRect(); return [r.top, r.bottom, r.height]; }; return { ok: q('#yardConfirm .btn.primary'), pick: q('[data-prop=hill]') }; })()"); pg.screenshot(path=str(OUT / 'yard_dialog.png'))
        pg.click('#yardConfirm .btn.primary'); pg.clock.run_for(1500); time.sleep(.5); pg.clock.run_for(1500); b = pg.evaluate(YARD); pg.screenshot(path=str(OUT / 'yard_new.png')); pg.clock.run_for(20000); q = pg.evaluate(LEAF12)
        pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.5); pg.goto(base + '?sandbox=y0'); wait_play(pg); pg.clock.run_for(1000); c = pg.evaluate(YARD); r = pg.evaluate(LEAF12)
        go(pg, 'shop'); pg.click('#btnYard'); pg.clock.run_for(400); same = pg.is_disabled('#yardConfirm .btn.primary'); pg.click('[data-floor=grass]'); pg.click('[data-prop=plants]'); pg.clock.run_for(300); keep = pg.evaluate(YARD)['show'] == b['seed']; again = pg.text_content('#yardSum'); pg.click('#yardConfirm .btn.primary'); pg.clock.run_for(1500); time.sleep(.5); pg.clock.run_for(1500); d = pg.evaluate(YARD); ctx.close()
        differ = all(sum(abs(x - y) for x, y in zip(looks[i], looks[j])) > 24 for i in looks for j in looks if i < j)
        record('P100', '購買大餵食區：選地面、勾造景、換個擺法，圖馬上跟著變；送來的就是圖上那一座，短管還是通的；重開後一樣；之後可以重新佈置，原本的東西不會移位', differ and '共 410 金幣' in total and b['yard'] == ['sand', 'log,stones,pond,hill'] and a['coins'] - b['coins'] == 410 and b['f']['water']['k'] == 'pond' and b['f']['water']['dist'] > 30 and b['open'] == a['open'] == 1 and b['n'] == a['n'] and clean(q) and clean(r) and r['rep'] == 0 and c['yard'] == b['yard'] and s0 != s1 and b['seed'] == s1 and c['at'] == b['at'] and all(json.loads(d['at']).get(k) == v for k, v in json.loads(b['at']).items()) and keep and same and '共 90 金幣' in again and d['yard'] == ['grass', 'log,stones,pond,hill,plants'] and box['ok'][1] <= 414 and box['pick'][2] >= 44,
               '410 金幣；確認按鈕不用捲動；重開後位置修正 0', f"{total}；平均顏色 {looks}；{b['yard']}；水池離巢 {b['f']['water']['dist']} mm；重開修正 {r['rep']}；再佈置「{again}」；穿牆 {q['pen'] + r['pen']}、瞬移 {q['tele'] + r['tele']}", '測試模式「餵食區：自己挑」→ 商店 → 大餵食區')
    except Exception as e:
        record('P100', '購買大餵食區', False, '買得到、擺得好', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P101 山坡：螞蟻爬得上去、點得到；盤子和麵包蟲不能放在山上
    try:
        ctx, pg = fakepage('y1', 'yard-hill'); pg.evaluate("""() => { const A = window.__antarium, s = A.state, [hu, hv] = s.save.yard.at.hill.c, O = { x: 306 + hu, y: -8 + hv }; const W = s.save.colony.ants.filter(a => a.caste === 'worker').slice(0, 14); W.forEach((a, i) => { a.x = O.x - 20 + (i % 5) * 10; a.y = O.y - 13 + Math.floor(i / 5) * 13; a.a = i; }); s.sim.setAnts([]); s.sim.setAnts(s.save.colony.ants); W.forEach((a, i) => s.sim.setTask(a.id, O.x - 18 + ((i * 7) % 5) * 9, O.y - 14 + ((i * 3) % 4) * 9, 'leaf:t' + i)); A.camera.show({ x0: O.x - 41, x1: O.x + 41, h: 52, y: O.y - 7 }); s.viewAt = -1; }""")
        pg.clock.run_for(3000); pg.screenshot(path=str(OUT / 'yard_hill.png')); hit = pg.evaluate("""(async () => { const A = window.__antarium; const Y = await import('./js/yard.js'); const ants = A.state.save.colony.ants.filter(a => Y.heightAt(a.x, a.y) > 6); let ok = 0, bad = 0; for (const a of ants) { const p = A.state.sim.pose(a.id); const mx = (a.x + p.gx) / 2, my = (a.y + p.gy) / 2; const [x, y] = A.camera.worldToScreen(mx, my - Y.liftAt(mx, my)); const near = ants.some(o => o !== a && Math.hypot(o.x - a.x, o.y - a.y) < 8); if (near) continue; const old = A.state.selectedId; ok += 1; } return { high: ants.length, lone: ok, at: ants.map(a => { const p = A.state.sim.pose(a.id); const mx = (a.x + p.gx) / 2, my = (a.y + p.gy) / 2; return [...A.camera.worldToScreen(mx, my - Y.liftAt(mx, my)), a.id, Math.min(...ants.filter(o => o !== a).map(o => Math.hypot(o.x - a.x, o.y - a.y)))]; }) }; })()""")
        pick = sorted([w for w in hit['at'] if 210 < w[0] < 700 and 60 < w[1] < 330], key=lambda w: -w[3])[0]; pg.mouse.click(pick[0], pick[1]); pg.clock.run_for(100); sel = pg.evaluate("window.__antarium.state.selectedId")
        go(pg, 'feed'); water = pg.query_selector('#btnMove-water'); pg.click('#btnMove-sugar'); pg.clock.run_for(200); pg.evaluate("window.__antarium.camera.show({ x0: 300, x1: 478, h: 142, y: 58 })"); sx, sy = pg.evaluate("window.__antarium.camera.worldToScreen(306 + window.__antarium.state.save.yard.at.hill.c[0], -8 + window.__antarium.state.save.yard.at.hill.c[1] - 8)"); was = pg.evaluate("window.__antarium.state.save.feeders.sugar.x"); pg.mouse.click(sx, sy); pg.clock.run_for(300); no = pg.text_content('#toast'); x0 = pg.evaluate("window.__antarium.state.save.feeders.sugar.x")
        for r, v0 in [(r, v0) for r in (12, 10, 9) for v0 in (20, 41, 62, 83)]:      # 第一塊空地可能剛好有螞蟻站著，換下一塊
            flat = pg.evaluate((FLAT % (r, 40)).replace('let v = 20', f'let v = {v0}'))
            if not flat: continue
            sx, sy = pg.evaluate(f"window.__antarium.camera.worldToScreen({flat[0]}, {flat[1]})"); pg.mouse.click(sx, sy); pg.clock.run_for(300); time.sleep(.3); moved = pg.evaluate("window.__antarium.state.save.feeders.sugar")
            if moved['x'] != x0: break
        moved = pg.evaluate("window.__antarium.state.save.feeders.sugar"); q = pg.evaluate(LEAF12); ctx.close()
        record('P101', '小山：螞蟻爬得上去、點得到牠；糖水碗不能放在山坡上，可以放在平地；小水池不能移動', hit['high'] >= 6 and sel == pick[2] and '不平' in no and x0 == was and moved['k'] == 'bowl' and abs(moved['x'] - flat[0]) < 1.5 and water is None and clean(q), '點選的是同一隻', f"山上 {hit['high']} 隻；點到的{'是同一隻' if sel == pick[2] else '不是同一隻'}；提示含「不平」{'不平' in no}；碗移到 {moved['x']}, {moved['y']}；穿牆 {q['pen']}", '測試模式「大餵食區」')
    except Exception as e:
        record('P101', '小山', False, '爬得上去', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P102 外側的巢：第一間縫好後有工蟻住過去；裡面那座不能先收；房間裡看得到
    try:
        ctx, pg = fakepage('o1', 'outer'); a = pg.evaluate(LEAF12); ok = fast(pg, 160, "window.__antarium.state.save.leaf.nests[2].built === 1 && !window.__antarium.state.save.leaf.nests[2].floor"); IN = "window.__antarium.state.save.colony.ants.filter(a => a.x > 684 && a.y > 35 && a.y < 199).length"; fast(pg, 240, IN + " >= 5"); inside = pg.evaluate(IN); pg.evaluate("window.__antarium.camera.reset()"); pg.clock.run_for(300); pg.screenshot(path=str(OUT / 'outer.png'))
        go(pg, 'shop'); pg.clock.run_for(300); rows = pg.text_content('.my-nests'); lock = pg.is_disabled('[data-nest="0"]'); pg.click('#panelClose'); q = pg.evaluate(LEAF12); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.5); pg.goto(base + '?sandbox=o1'); wait_play(pg); pg.clock.run_for(2000); r = pg.evaluate(LEAF12); ctx.close()
        record('P102', '外側的巢：從裡面那一座走過去縫，縫好後有工蟻住進去；裡面那座要等外側收走才能收；重開後位置不變', ok and inside >= 5 and '右邊外側的葉巢' in rows and '外側還接著一座' in rows and lock and clean(q) and clean(r) and r['rep'] == 0 and r['nests'] == q['nests'], '5 隻以上住進去', f"縫好 {q['nests']}；外側有 {inside} 隻；穿牆 {q['pen'] + r['pen']}、瞬移 {q['tele'] + r['tele']}、重開修正 {r['rep']}", '測試模式「外側的巢」')
    except Exception as e:
        record('P102', '外側的巢', False, '住得進去', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P103 在大餵食區打獵；垃圾堆搬到新的角落
    try:
        ctx, pg = fakepage('y1', 'yard-hunt'); go(pg, 'feed'); pg.click('#btnPrey'); pg.click('[data-prey=mealworm]'); pg.clock.run_for(300); pg.evaluate("window.__antarium.camera.show({ x0: 300, x1: 478, h: 142, y: 58 })"); sx, sy = pg.evaluate("window.__antarium.camera.worldToScreen(306 + window.__antarium.state.save.yard.at.hill.c[0], -8 + window.__antarium.state.save.yard.at.hill.c[1] - 8)"); pg.mouse.click(sx, sy); pg.clock.run_for(300); none = not pg.evaluate("!!window.__antarium.state.save.hunt"); put = False
        for r, v0 in [(r, v0) for r in (13, 11, 9, 7) for v0 in (20, 41, 62, 83)]:
            spot = pg.evaluate((FLAT % (r, 0)).replace('let v = 20', f'let v = {v0}'))
            if not spot: continue
            u, v = spot[:2]; sx, sy = pg.evaluate(f"window.__antarium.camera.worldToScreen({u}, {v})"); pg.mouse.click(sx, sy); pg.clock.run_for(600)
            if pg.evaluate("!!window.__antarium.state.save.hunt"): put = True; break
        pg.clock.run_for(20000); pg.screenshot(path=str(OUT / 'yard_hunt.png')); done = fast(pg, 420, "!window.__antarium.state.save.hunt"); won = pg.evaluate("window.__antarium.state.save.life.stats.hunts"); fast(pg, 200, "window.__antarium.state.save.refuse.items.length > 0 && window.__antarium.state.save.refuse.items.every(w => w.n !== null)"); h = pg.evaluate(YARD); q = pg.evaluate(LEAF12); ctx.close()
        record('P103', '在大餵食區打獵：麵包蟲不能放在山上，放在平地抓得到；吃剩的外殼搬到新的角落', none and put and done and won['won'] == 1 and won['meat'] == 12 and h['heap'] > 0 and clean(q), '搬回 12 份', f"狩獵 {won}；垃圾堆 {h['heap']} 件；穿牆 {q['pen']}、瞬移 {q['tele']}", '測試模式「大餵食區」→ 餵食 → 放麵包蟲')
    except Exception as e:
        record('P103', '大餵食區狩獵', False, '抓得到', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P105 自由擺放：用手指拖巢和餵食區；取消什麼都不變；放好後螞蟻跟著走，重開後一樣。左上角的牌子裝得下「100 隻適應中」
    try:
        ctx, pg = fakepage('y1', 'arrange'); SW = """(() => { const A = window.__antarium, s = A.state.save, st = A.state.sim.stats; const at = {}; for (const a of s.colony.ants) { const k = s.leaf.nests.findIndex(q => { const m = window.__box(q.side); return a.x > m.x0 && a.x < m.x1 && a.y > m.y0 && a.y < m.y1; }); at[a.id] = k; } return { sides: s.leaf.nests.map(q => q.side).join(), off: JSON.stringify(s.leaf.nests.map(q => q.off || null)), tubes: s.leaf.nests.map(q => q.tube ? 'T' + q.tube.pts.length : '-').join(), built: s.leaf.nests.map(q => q.built).join(), queen: s.leaf.queen, at, n: s.colony.ants.length, coins: s.economy.coins, rep: st.repairs, tele: st.teleports, pen: s.colony.ants.filter(a => A.state.sim.outsideParts(a.id).length).length, kept: A.state.backups.map(b => b.reason).join() }; })()"""
        BOX = "(async () => { const m = await import('./js/leafnest.js'), y = await import('./js/yard.js'); window.__box = (k) => { y.useYard(window.__antarium.state.save); return m.LEAF_BOX[k]; }; window.__pt = (what) => { const A = window.__antarium.state.arrange; y.useYard(A.save); const b = what === 'yard' ? { x0: 306, x1: 472, y0: -8, y1: 116 } : m.LEAF_BOX[A.save.leaf.nests[what].side]; return window.__antarium.camera.worldToScreen((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2); }; })()"; pg.evaluate(BOX); a = pg.evaluate(SW)
        def enter(n): go(pg, 'shop'); pg.clock.run_for(200); pg.click(f'[data-swap="{n}"]'); pg.clock.run_for(400)
        def drag(what, dx, dy, shot=None):
            x, y = pg.evaluate(f"window.__pt({json.dumps(what)})"); pg.mouse.move(x, y); pg.mouse.down(); pg.mouse.move(x + dx, y + dy, steps=6); pg.clock.run_for(200)
            if shot: pg.screenshot(path=str(OUT / shot))
            why = pg.evaluate("(window.__antarium.state.arrange.drag || {}).why"); pg.mouse.up(); pg.clock.run_for(300); return why
        def done(label): pg.click(f'#banners [data-key=arrange] >> text={label}'); pg.clock.run_for(800); time.sleep(.6); pg.clock.run_for(800)
        enter(0); bare = pg.evaluate("[...document.querySelectorAll('.hud, .status-bar, .toolbar, .corner')].filter(e => e.getBoundingClientRect().height > 0).length"); over = drag(0, 150, -100, 'arrange_no.png'); fine = drag(0, -170, -140, 'arrange_drag.png'); done('取消'); z = pg.evaluate(SW)
        enter(1); w1 = drag(0, -170, -140); w2 = drag('yard', -36, 20, 'arrange_yard.png'); pg.screenshot(path=str(OUT / 'arrange_set.png')); done('放好了'); b = pg.evaluate(SW); pg.screenshot(path=str(OUT / 'arrange_done.png')); go(pg, 'shop'); pg.clock.run_for(200); rows = pg.text_content('.my-nests'); pg.click('#panelClose'); pg.clock.run_for(40000); w = pg.evaluate(SW)
        pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.5); pg.goto(base + '?sandbox=y1'); wait_play(pg); pg.clock.run_for(1000); pg.evaluate(BOX); d = pg.evaluate(SW)
        stay = lambda p, q: sum(1 for i, k in p['at'].items() if k >= 0 and q['at'].get(i) != k)
        pg.evaluate("(() => { const A = window.__antarium; A.state.save.colony.ants.filter(a => a.caste === 'worker').slice(0, 100).forEach(a => { a.adaptTick = 1e9; }); A.updateHud && A.updateHud(); })()"); pg.clock.run_for(12000); fits = {}
        for wd, ht in ((736, 414), (568, 320), (844, 390)): pg.set_viewport_size({'width': wd, 'height': ht}); pg.clock.run_for(600); fits[wd] = pg.evaluate("(() => { const c = document.querySelector('.colony-chip').getBoundingClientRect(), t = document.querySelector('#hudDoing').getBoundingClientRect(); return [document.querySelector('#hudDoing').textContent, Math.round(c.right - t.right), Math.round(c.width)]; })()")
        pg.set_viewport_size({'width': 736, 'height': 414}); pg.clock.run_for(600); pg.screenshot(path=str(OUT / 'hud_adapt.png')); ctx.close()
        ok = bare == 0 and bool(over) and fine == '' and (z['sides'], z['off'], z['tubes']) == (a['sides'], a['off'], a['tubes']) and w1 == '' and w2 == '' and b['off'] != a['off'] and b['tubes'] != a['tubes'] and '左邊的葉巢' in rows and a['built'] == b['built'] and a['queen'] == b['queen'] and a['coins'] <= b['coins'] and (d['off'], d['tubes']) == (b['off'], b['tubes']) and d['rep'] == 0 and all(q['pen'] == 0 and q['tele'] == 0 for q in (b, w, d)) and 'before-swap' in b['kept']
        record('P105', '自由擺放：用手指把巢和餵食區拖到新的地方，管子自己接；放不下會寫原因；按取消什麼都不變；螞蟻留在自己的巢裡一起過去，重開後位置不變；左上角的牌子裝得下「100 隻適應中」', ok and stay(a, b) <= 3 and all('100 隻適應中' == v[0] and v[1] >= 8 for v in fits.values()), '離開自己那座巢的 3 隻以內；文字不超出牌子', f"放不下寫「{over}」；位置 {b['off']}、接到 {b['tubes']}；沒跟上的 {stay(a, b)} 隻；穿牆 {b['pen'] + w['pen'] + d['pen']}、瞬移 {w['tele']}、重開修正 {d['rep']}；牌子右邊還剩 {[v[1] for v in fits.values()]} 點", '測試模式「大餵食區」→ 商店 → 桌上的巢 → 換位置')
    except Exception as e:
        record('P105', '自由擺放', False, '拖得動', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P110 依牠的老家推薦：一鍵勾好；九樣造景都看得到、放得下；圖和送來的一樣
    try:
        ctx, pg = fakepage('y0', 'yard-home'); a = pg.evaluate(YARD); go(pg, 'shop'); pg.click('#btnYard'); pg.clock.run_for(400); tiles = pg.evaluate("[...document.querySelectorAll('.prop-tile')].map(e => { const r = e.getBoundingClientRect(); return [e.dataset.prop, Math.round(r.width), Math.round(r.height), e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight]; })"); text = pg.text_content('#yardHome'); pg.click('#yardHome'); pg.clock.run_for(400); on = pg.evaluate("[...document.querySelectorAll('.prop-tile.on')].map(e => e.dataset.prop).join()"); pg.screenshot(path=str(OUT / 'yard_home.png')); pg.click('#yardConfirm .btn.primary'); pg.clock.run_for(1500); time.sleep(.5); pg.clock.run_for(1500); b = pg.evaluate(YARD); pg.screenshot(path=str(OUT / 'yard_home_new.png')); fast(pg, 40); q = pg.evaluate(LEAF12); ctx.close()
        record('P110', '造景有九種，每一種都有小圖；按「依牠的老家推薦」一次勾好黑棘蟻老家的樣子，送來就擺好，螞蟻走得過去', len(tiles) == 9 and all(t[2] >= 44 and t[3] <= 0 and t[4] <= 0 for t in tiles) and '依牠的老家推薦' in text and on == 'shrubs,log,twigs,plants' and b['yard'] == ['grass', on] and clean(q), '九格都按得到、字不超出；穿牆 0', f"{text}；勾好 {on}；穿牆 {q['pen']}、瞬移 {q['tele']}", '測試模式「餵食區：自己挑」→ 商店 → 大餵食區 → 依牠的老家推薦')
    except Exception as e:
        record('P110', '依牠的老家推薦', False, '一次勾好', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P106 飼養手札：三頁都放得下、曲線是這一窩的數量、取名後找得到、重開還在
    try:
        ctx, pg = fakepage('p1', 'journal'); pg.clock.run_for(4000); go(pg, 'colony'); pg.clock.run_for(200); pg.click('#goJournal'); pg.clock.run_for(300); out = {}
        LOOK = "(() => { const b = document.querySelector('.book').getBoundingClientRect(), k = document.querySelector('#panelBack').getBoundingClientRect(), t = document.querySelector('.book-tabs').getBoundingClientRect(); return { in: k.left >= 0 && t.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight, wide: [...document.querySelectorAll('.leaf-in')].map(e => e.scrollWidth - e.clientWidth).join(), now: (document.querySelector('.curve .now') || {}).textContent, n: document.querySelectorAll('.moment').length, stars: document.querySelectorAll('.star-row').length, text: document.querySelector('.book').textContent }; })()"
        for wd, ht in ((736, 414), (568, 320), (844, 390)):
            pg.set_viewport_size({'width': wd, 'height': ht}); pg.clock.run_for(400)
            for tab in ('species', 'growth', 'ants'): pg.click(f'#tab-{tab}'); pg.clock.run_for(200); out[(wd, tab)] = pg.evaluate(LOOK); pg.screenshot(path=str(OUT / f'book_{tab}_{wd}.png'))
        pg.set_viewport_size({'width': 736, 'height': 414}); pg.clock.run_for(400); n = pg.evaluate("window.__antarium.state.save.colony.ants.filter(a => a.caste === 'worker').length"); pg.click('#tab-ants'); pg.clock.run_for(200); pg.click('[data-find] >> nth=2'); pg.clock.run_for(2500); f = pg.evaluate("(() => { const A = window.__antarium; const a = A.state.save.colony.ants.find(q => q.id === A.state.selectedId); const [x, y] = A.camera.worldToScreen(a.x, a.y); return { x, y, scale: A.camera.scale, glow: A.state.glow.has(a.id), id: a.id }; })()"); pg.screenshot(path=str(OUT / 'book_found.png'))
        pg.click('#btnNameAnt'); pg.clock.run_for(200); pg.fill('#antName', '阿飛'); pg.click('#modal .btn.primary'); pg.clock.run_for(600); time.sleep(.4); pg.clock.run_for(600); card = pg.text_content('#selCard'); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.4); pg.goto(base + '?sandbox=p1'); wait_play(pg); pg.clock.run_for(800); go(pg, 'colony'); pg.click('#goJournal'); pg.click('#tab-ants'); pg.clock.run_for(200); again = pg.text_content('.stars'); pg.click('#panelBack'); pg.clock.run_for(100); back = pg.query_selector('#goJournal') is not None; ctx.close()
        ok = all(v['in'] and all(int(w) <= 0 for w in v['wide'].split(',')) for v in out.values()) and out[(736, 'growth')]['now'] == str(n) and out[(736, 'growth')]['n'] >= 8 and out[(736, 'ants')]['stars'] >= 5 and '黑棘蟻' in out[(736, 'species')]['text']
        record('P106', '飼養手札：三頁在三種螢幕都放得下，曲線最右邊是現在的工蟻數；按「找牠」鏡頭飛過去、身上有光點；取的名字重開後還在', ok and abs(f['x'] - 368) < 40 and f['glow'] and f['scale'] > 6 and '阿飛' in card and '阿飛' in again and back, '鏡頭停在那一隻身上', f"工蟻 {n}／圖上 {out[(736, 'growth')]['now']}；重要時刻 {out[(736, 'growth')]['n']}；有故事的 {out[(736, 'ants')]['stars']}；離畫面中間 {abs(f['x'] - 368):.0f} 點；不合的頁面 {[k for k, v in out.items() if not v['in'] or any(int(w) > 0 for w in v['wide'].split(','))]}", '測試模式「手札和獵物」→ 族群 → 飼養手札')
    except Exception as e:
        record('P106', '飼養手札', False, '三頁都打得開', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P107 新獵物：選單、放進去、抓到、記進手札；中途重開接著打
    for kind, name, meat in (('cricket', '蟋蟀', 20), ('roach', '蟑螂', 24), ('hopper', '蚱蜢', 36), ('spider', '蜘蛛', 30)):
        pid = 'P107' + 'abcd'[('cricket', 'roach', 'hopper', 'spider').index(kind)]
        try:
            ctx, pg = fakepage('p1', 'prey-' + kind); go(pg, 'feed'); pg.click('#btnPrey'); pg.clock.run_for(400); cut = pg.evaluate("[...document.querySelectorAll('.prey-cards .btn, .prey-cards small, .prey-facts span')].filter(e => e.scrollWidth > e.clientWidth + 1).length"); pg.screenshot(path=str(OUT / 'prey_menu.png')); pg.click(f'[data-prey={kind}]'); pg.clock.run_for(200); pg.evaluate("window.__antarium.camera.show({ x0: 300, x1: 478, h: 142, y: 58 })"); put = False
            for r in (13, 11, 9, 11, 9, 7):      # 有螞蟻站著就放不下，過一會兒再試
                for v0 in (20, 41, 62, 83):
                    u, v = (pg.evaluate((FLAT % (r, v0 % 40)).replace('let v = 20', f'let v = {v0}')) or [380, 40])[:2]; sx, sy = pg.evaluate(f"window.__antarium.camera.worldToScreen({u}, {v})"); pg.mouse.click(sx, sy); pg.clock.run_for(500)
                    if pg.evaluate("!!window.__antarium.state.save.hunt"): put = True; break
                if put: break
            pg.clock.run_for(15000); pg.screenshot(path=str(OUT / f'prey_{kind}.png')); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.4); mid = pg.evaluate("(() => { const h = window.__antarium.state.save.hunt; return h && [h.kind, h.id]; })()"); pg.goto(base + '?sandbox=p1'); wait_play(pg); pg.clock.run_for(500); same = pg.evaluate("(() => { const h = window.__antarium.state.save.hunt; return h && [h.kind, h.id]; })()") == mid
            done = fast(pg, 600, "!window.__antarium.state.save.hunt"); w = pg.evaluate("window.__antarium.state.save.life.stats.hunts"); m = pg.evaluate(f"(window.__antarium.state.save.journal.moments.find(m => m.k === 'prey-{kind}') || {{}}).s"); q = pg.evaluate(LEAF12); ctx.close()
            record(pid, f'抓{name}：從選單放進去、中途重開接著打、搬回 {meat} 份，記進手札', cut == 0 and put and same and done and w['won'] == 10 and w['meat'] == 108 + meat and bool(m) and clean(q), f'搬回 {meat} 份；穿牆 0', f"成功 {w['won'] - 9}、搬回 {w['meat'] - 108} 份、犧牲 {w['lost'] - 7}；手札「{m}」；穿牆 {q['pen']}、瞬移 {q['tele']}", f'測試模式「手札和獵物」→ 餵食 → 放獵物 → {name}')
        except Exception as e:
            record(pid, f'抓{name}', False, f'搬回 {meat} 份', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P108 族群夠大才開放獵物：20 隻的族群只有麵包蟲和蟋蟀，放不進還沒開放的
    try:
        ctx, pg = fakepage('w20', 'prey-lock'); go(pg, 'feed'); pg.click('#btnPrey'); pg.clock.run_for(300); fit = {}
        for wd, ht in ((736, 414), (568, 320), (844, 390)): pg.set_viewport_size({'width': wd, 'height': ht}); pg.clock.run_for(300); fit[wd] = pg.evaluate("[...document.querySelectorAll('.prey-cards .btn, .prey-cards small, .prey-facts span')].filter(e => e.scrollWidth > e.clientWidth + 1).length"); pg.screenshot(path=str(OUT / f'prey_lock_{wd}.png'))
        q = pg.evaluate("(() => { const A = window.__antarium; const b = [...document.querySelectorAll('[data-prey]')]; return { n: A.state.save.colony.ants.filter(a => a.caste === 'worker').length, open: b.filter(e => !e.disabled).map(e => e.dataset.prey).join(), shut: [...document.querySelectorAll('[data-lock]')].map(e => e.dataset.lock + e.textContent.replace(/\\s/g, '')).join('、') }; })()"); ctx.close()
        record('P108', '族群夠大才開放獵物：20 隻工蟻時只有麵包蟲和蟋蟀能買，其他寫著幾隻以上開放和現在幾隻', q['n'] == 20 and q['open'] == 'mealworm,cricket' and all(k in q['shut'] for k in ('30隻以上開放', '40隻以上開放', '60隻以上開放', '20/30')) and not any(fit.values()), '還沒開放的按不下去', f"工蟻 {q['n']}；開放 {q['open']}；未開放 {q['shut']}；文字超出 {sum(fit.values())}", '測試模式「20 隻」→ 餵食 → 放獵物')
    except Exception as e:
        record('P108', '族群夠大才開放獵物', False, '還沒開放的按不下去', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P109 在剛喝飽、正要回家的工蟻面前放獵物：牠會停下來，不照原本的路走回家
    for kind, name in (('spider', '蜘蛛'), ('mealworm', '麵包蟲')):
        pid = 'P109' + ('a' if kind == 'spider' else 'b')
        try:
            ctx, pg = fakepage('p1', 'fed-' + kind); GO = "(() => { const A = window.__antarium, s = A.state.save, O = { x0: 306, x1: 472, y0: -8, y1: 124 }; for (const t of s.life.trips) { if (!(t.taken > 0)) continue; const a = s.colony.ants.find(q => q.id === t.antId); const k = A.state.sim.taskOf(a.id); if (k && /:back/.test(k.key) && a.x > O.x0 + 26 && a.x < O.x1 - 26 && a.y > O.y0 + 22 && a.y < O.y1 - 22) return [a.id, a.x, a.y, a.a]; } return null; })()"; got = None
            for _ in range(500):
                pg.clock.run_for(400); q = pg.evaluate(GO)
                if not q: continue
                pt = pg.evaluate("(async ([id, x, y, a]) => { const H = await import('./js/hunt.js'); const s = window.__antarium.state.save; for (const d of [13, 15, 17]) for (const t of [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2]) { const u = x + Math.cos(a + t) * d, v = y + Math.sin(a + t) * d; const b = H.layPrey(s.feeders, u, v, () => true, '%s'); if (b && b.seg.every(p => Math.hypot(p[0] - x, p[1] - y) > 5)) return [u, v]; } return null; })(%s)" % (kind, json.dumps(q)))
                if pt: got = (q, pt); break
            (ant, *_), (u, v) = got; pg.evaluate(f"(() => {{ const A = window.__antarium; A.camera.setState({{ cx: {u}, cy: {v}, z: 7 }}); A.state.selectedId = {json.dumps(ant)}; }})()"); go(pg, 'feed'); pg.click('#btnPrey'); pg.click(f'[data-prey={kind}]'); sx, sy = pg.evaluate(f"window.__antarium.camera.worldToScreen({u}, {v})"); pg.mouse.click(sx, sy); put = False; seen = []; card = []
            for k in range(12):
                pg.clock.run_for(250); r = pg.evaluate(f"(() => {{ const s = window.__antarium.state.save; const h = s.hunt; return h && [(h.roles[{json.dumps(ant)}] || {{}}).r || '', h.lunge || 0, window.__antarium.state.carry.has({json.dumps(ant)})]; }})()"); put = put or bool(r); seen.append(r)
                if k == 3: pg.screenshot(path=str(OUT / f'fed_{kind}.png'))
            pg.clock.run_for(25000); n = pg.evaluate("(() => { const h = window.__antarium.state.save.hunt; return h ? Object.values(h.roles).filter(q => q.r !== 'patrol').length : 99; })()"); q = pg.evaluate(LEAF12); ctx.close()
            roles = [r[0] for r in seen if r and r[0]]; ok = put and roles and (kind != 'spider' or any(r and r[1] > 0 for r in seen)) and n >= 8 and clean(q)
            record(pid, f'剛喝飽的工蟻面前放{name}：牠會停下來反應' + ('，蜘蛛也會撲' if kind == 'spider' else '') + '，同伴跟著過來', bool(ok), '3 秒內有反應；25 秒內至少 8 隻參與；穿牆 0', f"牠的反應 {' → '.join(dict.fromkeys(roles))}；" + (f"撲了 {sum(1 for r in seen if r and r[1] > 0) > 0}；" if kind == 'spider' else '') + f"參與 {n} 隻；穿牆 {q['pen']}、瞬移 {q['tele']}", '測試模式「手札和獵物」→ 等一隻喝完糖水 → 餵食 → 放獵物 → 點在牠前面')
        except Exception as e:
            record(pid, f'剛喝飽的工蟻面前放{name}', False, '有反應', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P104 從上一版更新後買大餵食區
    if not last or not pathlib.Path(last, 'index.html').exists():
        record('P104', '從上一版更新後買大餵食區', '未測', '同一窩', '未提供 上一版（設定 ANTARIUM_LAST_BUILD）', '—'); return
    try:
        last_v = re.search(r"APP_VERSION = '([^']+)'", pathlib.Path(last, 'js/config.js').read_text(encoding='utf-8')).group(1); cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1); cur = BUILDS / 'cur15'
        if cur.exists(): shutil.rmtree(cur)
        shutil.copytree(SRC, cur, ignore=IGNORE); deploy(pathlib.Path(last), 'p104'); url = origin + '/p104/?sandbox=b4'; ctx = browser.new_context(**size); pg = ctx.new_page(); attach(pg, 'p104'); pg.goto(url); wait_play(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); time.sleep(1.5)
        a = pg.evaluate(LEAF12); deploy(cur, 'p104'); pg.evaluate("window.__antarium.pwa.checkForUpdate()"); pg.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
        with pg.expect_navigation(timeout=20000): pg.click('#banners [data-key=update] .btn.primary')
        pg.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}' && window.__antarium.state.phase === 'play'", timeout=30000); time.sleep(1.5); b = pg.evaluate(LEAF12); kept = pg.evaluate("window.__antarium.state.backups.map(b => b.reason).join()"); go(pg, 'shop'); pg.click('#btnYard'); time.sleep(1); pg.click('#yardConfirm .btn.primary'); time.sleep(2.5); y = pg.evaluate(YARD); pg.click('#btnFit'); time.sleep(.5); pg.screenshot(path=str(OUT / 'yard_four.png')); time.sleep(6); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.6)
        pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); ctx.set_offline(True); pg.close(); pg = ctx.new_page(); attach(pg, 'p104-offline'); pg.goto(url); wait_play(pg); time.sleep(2); d = pg.evaluate(LEAF12); z = pg.evaluate(YARD); ctx.set_offline(False); ctx.close()
        record('P104', f'{last_v} 的四座巢更新到 {cur_v}：螞蟻、巢、短管和金幣都不變；升級前自動備份；買了大餵食區後巢一起移過去；斷網重開一樣', a['v'] <= FMT and b['v'] == FMT and all(a[k] == b[k] for k in ('ids', 'nests', 'doors', 'coins', 'queen')) and b['rep'] == 0 and ('before-update' in kept or a['v'] == FMT) and y['yard'] == ['grass', 'pond,hill'] and y['open'] >= 3 and z['yard'] == y['yard'] and d['rep'] == 0 and d['nests'] == b['nests'] and clean(b) and clean(d), f'格式 v{FMT}；修正 0', f"v{a['v']} → v{b['v']}；{b['c']['workers']} 隻；短管 {y['open']} 條；備份 {kept}；重開修正 {d['rep']}；穿牆 {b['pen'] + d['pen']}", f'{last_v} 測試存檔 → 更新 → 買大餵食區 → 斷網重開')
    except Exception as e:
        record('P104', '從上一版更新後買大餵食區', False, '同一窩', repr(e)[:300] + traceback.format_exc(limit=2), '更新')


def day16(browser, origin, base, last=None):
    """0.14.29：第二張桌子和切葉蟻、共用錢包、自由擺放重做"""
    size = {'viewport': {'width': 736, 'height': 414}, 'device_scale_factor': 2, 'has_touch': True, 'is_mobile': True}
    def wait_play(pg):
        for _ in range(60):
            if pg.evaluate("!!window.__antarium && window.__antarium.state.phase === 'play'"): return
            try: pg.clock.run_for(300)
            except Exception: pass
            time.sleep(.15)
        raise RuntimeError('沒有開起來')
    def fakepage(sb, name):
        ctx = browser.new_context(**size, service_workers='block'); pg = ctx.new_page(); attach(pg, name); pg.clock.install(); pg.goto(base + f'?sandbox={sb}'); wait_play(pg); pg.clock.run_for(800); return ctx, pg
    def go(pg, name): pg.evaluate(f"window.__antarium.showPanel('{name}')"); pg.clock.run_for(400)
    INFO = """(() => { const A = window.__antarium, s = A.state.save, st = A.state.sim.stats; return { name: s.colony.name, sp: s.colony.species, n: s.colony.ants.length, coins: s.economy.coins, second: !!s.second, rep: st.repairs, tele: st.teleports, pen: s.colony.ants.filter(a => A.state.sim.outsideParts(a.id).length).length, built: s.leaf.nests.map(q => q.built).join(), dig: A.state.weaver.dropped || 0, waste: s.refuse.items.filter(w => w.n !== null).length, id: s.colonyId, ids: s.colony.ants.map(a => a.id).join() }; })()"""
    CUT = """(() => [...document.querySelectorAll('.card b, .card small, .btn, .feed-name, .feed-mid small, .stage, .box small, .book-title, .facts dd')].filter(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1).map(e => e.textContent.slice(0, 12)))()"""
    # P111 買第二張桌子、換過去、換回來，兩邊各自存檔
    try:
        ctx, pg = fakepage('b4', 'second'); a = pg.evaluate(INFO); go(pg, 'shop'); note = pg.text_content('#secondHint'); pg.click('#btnSecond'); pg.clock.run_for(400); pg.fill('#secondName', '剪刀隊'); pg.screenshot(path=str(OUT / 'second_ask.png')); pg.click('#secondConfirm .btn.primary'); pg.clock.run_for(1200); time.sleep(.6); pg.clock.run_for(600)
        with pg.expect_navigation(timeout=20000): pg.click('#secondDone .btn.primary'); pg.clock.run_for(800); time.sleep(.5); pg.clock.run_for(800)
        wait_play(pg); pg.clock.run_for(30000); b = pg.evaluate(INFO); pg.screenshot(path=str(OUT / 'atta_start.png')); u = pg.url; pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.5); pg.goto(u); wait_play(pg); c = pg.evaluate(INFO)
        go(pg, 'shop'); pg.click('#btnTableOne')
        for _ in range(12):
            pg.clock.run_for(400); time.sleep(.2)
            if 'table=2' not in pg.url: break
        wait_play(pg); d = pg.evaluate(INFO); go(pg, 'shop'); again = pg.text_content('#btnSecond'); ctx.close()
        ok = '再擺一張' in note and b['sp'] == 'atta-cephalotes' and b['name'] == '剪刀隊' and b['n'] == 9 and 0 <= b['coins'] - (a['coins'] - 500) < 60 and c['ids'] == b['ids'] and c['rep'] == 0 and d['id'] == a['id'] and d['second'] and b['coins'] <= c['coins'] <= d['coins'] < b['coins'] + 120 and d['ids'] == a['ids'] and '過去看看' in again and all(q['pen'] == 0 and q['tele'] == 0 for q in (b, c, d))
        record('P111', '商店買第二張桌子：扣 500 金幣、取名字，換過去是切葉蟻，金幣跟著過去；重開還在；換回第一張，金幣再帶回來，原本的族群一隻都不變', ok, '族群各自一份存檔，金幣共用', f"第一張 {a['coins']} → {d['coins']} 金幣；第二張「{b['name']}」{b['n'] - 1} 隻工蟻、{b['coins']} 金幣；重開修正 {c['rep']}；穿牆 {b['pen'] + c['pen'] + d['pen']}", '測試模式「巢：四個方向」→ 商店 → 切葉蟻')
    except Exception as e:
        record('P111', '第二張桌子', False, '買得到、換得過去', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P112 切葉蟻每一頁：三種螢幕都放得下；沒有獵物和蛋白質
    try:
        ctx, pg = fakepage('a1', 'atta-pages'); bad = {}; text = {}
        for wd, ht in ((736, 414), (568, 320), (844, 390)):
            pg.set_viewport_size({'width': wd, 'height': ht}); pg.clock.run_for(600)
            for name in ('feed', 'colony', 'shop'): go(pg, name); bad[f'{wd}{name}'] = pg.evaluate(CUT); text[name] = pg.text_content('#panelBody'); pg.screenshot(path=str(OUT / f'atta_{name}_{wd}.png'))
            go(pg, 'journal'); pg.click('.book-tabs >> text=物種'); pg.clock.run_for(500); bad[f'{wd}book'] = pg.evaluate(CUT); text['book'] = pg.text_content('.book'); pg.screenshot(path=str(OUT / f'atta_book_{wd}.png')); pg.evaluate("document.querySelector('#panelBack').click()"); pg.clock.run_for(300); pg.evaluate("document.querySelector('#panelClose').click()"); pg.clock.run_for(300)
        hud = pg.evaluate("[...document.querySelectorAll('.colony-chip .meter')].filter(e => e.offsetParent).map(e => e.id).join()"); ctx.close(); cut = {k: v for k, v in bad.items() if v}
        record('P112', '切葉蟻的餵食、族群、商店、手札：寫的是葉子和蘑菇田，沒有獵物和蛋白質；三種螢幕大小字都不超出', not cut and '葉子' in text['feed'] and '蛋白質' not in text['feed'] and '微型' in text['colony'] and '兵蟻' in text['colony'] and '土巢' in text['shop'] and '獵物' not in text['shop'] and 'Atta cephalotes' in text['book'] and hud == 'mSugar,mWater,mClean', '字不超出；左上角三條', f"超出的 {cut or '沒有'}；左上角 {hud}", '測試模式「切葉蟻：70 隻」')
    except Exception as e:
        record('P112', '切葉蟻的頁面', False, '放得下', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P113 挖土、剪葉子、垃圾房：在畫面上跑兩分鐘；房間裡看得到
    try:
        ctx, pg = fakepage('a1', 'atta-dig'); a = pg.evaluate(INFO); seen = set()
        for k in range(24):
            pg.clock.run_for(5000); seen |= set(pg.evaluate("[...(window.__antarium.state.carry || new Map()).values()]"))
            if k == 12: pg.screenshot(path=str(OUT / 'atta_work.png'))
        b = pg.evaluate(INFO); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.5); pg.goto(base + '?sandbox=a1'); wait_play(pg); pg.clock.run_for(600); c = pg.evaluate(INFO); ctx.close()
        record('P113', '切葉蟻在畫面上工作兩分鐘：挖好第五間、把土搬出去、剪葉子扛回家；不穿牆；重開後位置不變', a['built'] == '4' and b['built'] == '5' and b['dig'] >= 3 and 'sugar' in seen and all(q['pen'] == 0 and q['tele'] == 0 for q in (b, c)) and c['rep'] == 0 and c['ids'] == b['ids'], '挖好一間；搬出 3 顆以上', f"{a['built']} → {b['built']} 間；搬出 {b['dig']} 顆土；扛過 {sorted(seen)}；穿牆 {b['pen'] + c['pen']}、瞬移 {b['tele']}、重開修正 {c['rep']}", '測試模式「切葉蟻：70 隻」')
    except Exception as e:
        record('P113', '切葉蟻工作', False, '挖得動', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')

    HELP = """(async () => { const m = await import('./js/leafnest.js'), y = await import('./js/yard.js'), P = await import('./js/place.js'); const A = window.__antarium; const box = (s, n) => { y.useYard(s); const b = m.LEAF_BOX[s.leaf.nests[n].side]; return [b.x0, b.y0, b.x1, b.y1].map(v => Math.round(v * 10) / 10); }; const len = (t) => t ? Math.round(t.pts.reduce((k, p, i) => i ? k + Math.hypot(p[0] - t.pts[i - 1][0], p[1] - t.pts[i - 1][1]) : 0, 0)) : 0; const O = () => { y.useYard(A.state.arrange ? A.state.arrange.save : A.state.save); const b = P.yardBox(); return [b.x0, b.y0, b.x1, b.y1]; };
      window.__h = { box, len, yard: O, boxes: (s) => s.leaf.nests.map((q, i) => (q.side ? box(s, i) : null)), tubes: (s) => s.leaf.nests.map((q) => len(q.tube)), mid: (n) => { const b = n === 'yard' ? O() : box(A.state.arrange.save, n); return A.camera.worldToScreen((b[0] + b[2]) / 2, (b[1] + b[3]) / 2); }, k: () => { const a = A.camera.worldToScreen(0, 0), b = A.camera.worldToScreen(100, 0); return (b[0] - a[0]) / 100; }, live: () => { const d = A.state.arrange.drag; const p = d && d.plan; return { why: d ? d.why : '', len: p && p.nests ? p.nests.map((q) => len(q.tube)) : null }; } }; })()"""
    def lift(pg, n): x, y = pg.evaluate(f"window.__h.mid({json.dumps(n)})"); pg.mouse.move(x, y); pg.mouse.down(); return x, y
    def to(pg, x, y, dx, dy): k = pg.evaluate("window.__h.k()"); pg.mouse.move(x + dx * k, y + dy * k, steps=5); pg.clock.run_for(200)
    # P114 自由擺放重做：靠近餵食區管子就短、拉開就跟著變長；拖一座別座不動
    try:
        ctx, pg = fakepage('b4', 'tubes'); pg.evaluate(HELP); go(pg, 'shop'); pg.click('[data-swap="0"]'); pg.clock.run_for(400); q0 = pg.evaluate("window.__h.boxes(window.__antarium.state.arrange.save)"); O = pg.evaluate("window.__h.yard()"); B = q0[2]; lens = []; near = []
        # 左邊那一座：往左拉開 20、80、150 mm，再拿到上面靠近餵食區
        gap0 = O[0] - B[2]; x, y = lift(pg, 2)
        for d in (20, 80, 150):
            to(pg, x, y, -d, -6); v = pg.evaluate("window.__h.live()"); lens.append((round(gap0 + d), (v['len'] or [0, 0, -1])[2], v['why']))
            if d == 80: pg.screenshot(path=str(OUT / 'tube_pull.png'))
        pg.mouse.up(); pg.clock.run_for(300); q1 = pg.evaluate("window.__h.boxes(window.__antarium.state.arrange.save)")
        x, y = lift(pg, 3); to(pg, x, y, 120, -120); far = pg.evaluate("window.__h.live()"); pg.mouse.up(); pg.clock.run_for(300); q2 = pg.evaluate("window.__h.boxes(window.__antarium.state.arrange.save)"); pg.screenshot(path=str(OUT / 'tube_set.png'))
        pg.click('#banners [data-key=arrange] >> text=放好了'); pg.clock.run_for(800); time.sleep(.6); pg.clock.run_for(800); q3 = pg.evaluate("window.__h.boxes(window.__antarium.state.save)"); pg.clock.run_for(60000); w = pg.evaluate(INFO); ctx.close(); same = lambda a, b, but: all(a[i] == b[i] for i in range(4) if i != but) and a[but] != b[but]
        record('P114', '自由擺放重做：一座往外拉，中間的管子剛好跟著變長，不繞路；拖一座，別座的位置完全不動；放好後走一分鐘不穿牆', all(v[2] == '' and v[0] - 1 <= v[1] <= v[0] * 1.12 + 6 for v in lens) and same(q0, q1, 2) and same(q1, q2, 3) and q3 == q2 and far['why'] == '' and w['pen'] == 0 and w['tele'] == 0 and w['rep'] == 0, '管子和實際距離差不多長', '；'.join(f"離餵食區 {a} mm → 管子 {b} mm" for a, b, _ in lens) + f"；穿牆 {w['pen']}、瞬移 {w['tele']}", '測試模式「巢：四個方向」→ 商店 → 換位置')
    except Exception as e:
        record('P114', '自由擺放重做', False, '管子不繞路', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P116 外側的巢和裡面那座：各拖各的，中間的管子伸縮；放好後兩邊都有螞蟻走動
    try:
        ctx, pg = fakepage('o2', 'outer2'); pg.evaluate(HELP); go(pg, 'shop'); pg.click('[data-swap="0"]'); pg.clock.run_for(400); BX = "window.__h.boxes(window.__antarium.state.arrange.save)"; q0 = pg.evaluate(BX); got = []
        for d in (40, 110): x, y = lift(pg, 2); to(pg, x, y, 40 if d == 40 else 70, 0); v = pg.evaluate("window.__h.live()"); pg.mouse.up(); pg.clock.run_for(300); got.append(((v['len'] or [0, 0, -1])[2], v['why']))
        q1 = pg.evaluate(BX); x, y = lift(pg, 0); to(pg, x, y, 20, 90); v = pg.evaluate("window.__h.live()"); pg.screenshot(path=str(OUT / 'tube_outer.png')); pg.mouse.up(); pg.clock.run_for(300); q2 = pg.evaluate(BX); pg.click('#banners [data-key=arrange] >> text=放好了'); pg.clock.run_for(800); time.sleep(.6); pg.clock.run_for(60000); q3 = pg.evaluate("window.__h.boxes(window.__antarium.state.save)"); w = pg.evaluate(INFO); pg.screenshot(path=str(OUT / 'tube_outer_done.png')); ctx.close()
        only = lambda a, b, k: all(a[i] == b[i] for i in range(3) if i != k) and a[k] != b[k]
        record('P116', '外側的巢和裡面那座各拖各的：拖外側，裡面那座不動，管子變長；拖裡面那座，外側不動；放好後走一分鐘不穿牆', only(q0, q1, 2) and only(q1, q2, 0) and q3 == q2 and all(b == '' for _, b in got) and v['why'] == '' and 45 <= got[0][0] <= 70 and 115 <= got[1][0] <= 145 and w['pen'] == 0 and w['tele'] == 0 and w['rep'] == 0, '只有手上那座在動', f"外側拉開 52、122 mm → 管子 {got[0][0]}、{got[1][0]} mm；再拖裡面那座，外側沒動；穿牆 {w['pen']}、瞬移 {w['tele']}", '測試模式「外側的巢：縫好了」→ 商店 → 換位置')
    except Exception as e:
        record('P116', '外側的巢各拖各的', False, '只有手上那座在動', repr(e)[:300] + traceback.format_exc(limit=2), '測試模式')
    # P115 0.14.25 擺過的存檔更新過來：位置不變，管子變短
    if not last or not pathlib.Path(last, 'index.html').exists():
        record('P115', '從 0.14.25 更新，擺過的巢', '未測', '位置不變', '未提供 0.14.25（設定 ANTARIUM_FREE_BUILD）', '—'); return
    try:
        last_v = re.search(r"APP_VERSION = '([^']+)'", pathlib.Path(last, 'js/config.js').read_text(encoding='utf-8')).group(1); cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1); cur = BUILDS / 'cur16'
        if cur.exists(): shutil.rmtree(cur)
        shutil.copytree(SRC, cur, ignore=IGNORE); deploy(pathlib.Path(last), 'p115'); url = origin + '/p115/?sandbox=y1'; ctx = browser.new_context(**size); pg = ctx.new_page(); attach(pg, 'p115'); pg.goto(url)
        real = lambda q: [time.sleep(.3) for _ in range(100) if not q.evaluate("!!window.__antarium && window.__antarium.state.phase === 'play'")]; real(pg); pg.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000); time.sleep(1.5); pg.evaluate(HELP); pg.evaluate("window.__antarium.showPanel('shop')"); time.sleep(.5); pg.click('[data-swap="0"]'); time.sleep(.8)
        O = pg.evaluate("window.__h.yard()"); B = pg.evaluate("window.__h.boxes(window.__antarium.state.arrange.save)")[0]; k = pg.evaluate("window.__h.k()"); x, y = pg.evaluate("window.__h.mid(0)"); pg.mouse.move(x, y); pg.mouse.down(); dx = O[0] - 14 - B[2]; dy = (O[1] + O[3] - B[1] - B[3]) / 2; pg.mouse.move(x + dx * k, y + dy * k, steps=6); time.sleep(.5); pg.mouse.up(); time.sleep(.5); pg.click('text=放好了'); time.sleep(3); pg.evaluate("window.__antarium.saveNow('t')"); time.sleep(.8)
        SNAP = "(() => { const s = window.__antarium.state.save; return { v: s.formatVersion, boxes: window.__h.boxes(s), tubes: window.__h.tubes(s), ids: s.colony.ants.map(a => a.id).join() }; })()"; a = pg.evaluate(SNAP); pg.screenshot(path=str(OUT / 'tube_old.png')); deploy(cur, 'p115'); pg.evaluate("window.__antarium.pwa.checkForUpdate()"); pg.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
        with pg.expect_navigation(timeout=20000): pg.click('#banners [data-key=update] .btn.primary')
        pg.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}' && window.__antarium.state.phase === 'play'", timeout=30000); time.sleep(1.5); pg.evaluate(HELP); time.sleep(.3); b = pg.evaluate(SNAP); pg.screenshot(path=str(OUT / 'tube_new.png')); time.sleep(5); w = pg.evaluate(INFO); kept = pg.evaluate("window.__antarium.state.backups.map(b => b.reason).join()"); ctx.close(); gap = round(O[0] - a['boxes'][0][2])
        record('P115', f'{last_v} 擺過的存檔更新到 {cur_v}：巢的位置和螞蟻都不變，繞遠路的管子自動變短；升級前自動備份', a['v'] == 11 and b['v'] == FMT and a['boxes'] == b['boxes'] and a['ids'] == b['ids'] and a['tubes'][0] > 100 and 0 < b['tubes'][0] < gap * 1.2 + 8 and w['pen'] == 0 and w['tele'] == 0 and 'before' in kept, '管子變短，位置不變', f"離餵食區 {gap} mm：管子 {a['tubes'][0]} → {b['tubes'][0]} mm；穿牆 {w['pen']}、瞬移 {w['tele']}；備份 {kept}", f'{last_v} 測試存檔 → 換位置 → 更新')
    except Exception as e:
        record('P115', '從 0.14.25 更新，擺過的巢', False, '位置不變、管子變短', repr(e)[:300] + traceback.format_exc(limit=2), '更新')


def run():
    # ---------- 準備網站 ----------
    SRV.mkdir(parents=True)
    (SRV / 'index.html').write_text('<!DOCTYPE html><meta charset="utf-8"><title>履歷</title><p>這是同網域的其他網站</p>', encoding='utf-8')
    a = make_build('0.1.0')
    b = make_build('0.1.1')
    c = make_build('0.1.2', drop='icons/icon-v2-512.png')
    deploy(a)
    deploy(a, 'antarium-test')
    httpd, port = start(SRV)
    origin = f'http://127.0.0.1:{port}'
    base = origin + '/antarium/'
    env = f'Google Chrome（Playwright 無頭模式）on {platform.system()}；本機 HTTP 伺服器模擬 GitHub Pages 子路徑 /antarium/ 與 10 分鐘 HTTP 快取'

    chk = subprocess.run([sys.executable, str(SRC / 'dev/check_build.py'), str(a)], capture_output=True, text=True)
    record('P00', '發布前檢查（版本號一致、核心資源齊全、全部相對路徑）', chk.returncode == 0,
           '檢查通過', chk.stdout.strip().splitlines()[-1] if chk.stdout else chk.stderr, '執行 python3 dev/check_build.py')

    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome', args=['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'])   # 沒有顯示晶片也能測 3D 房間
        # 0.7 起打開後先進房間。舊的測試項目都在檢查桌上的畫面，所以預設直接進桌子；第 10 組（房間）用 raw_context
        browser.raw_context = browser.new_context
        def table_context(**kw):
            c = browser.raw_context(**kw); c.add_init_script("window.__ANTARIUM_VIEW = 'table';" + ("window.__ANTARIUM_OLD_SHOP = true;" if OLD_SHOP['on'] else '')); return c
        browser.new_context = table_context
        if os.environ.get('ANTARIUM_ONLY_DAY5'):
            day5(browser, base)
            fix044(browser, base)
        if os.environ.get('ANTARIUM_ONLY_DAY6'):
            day6(browser, base)
        if os.environ.get('ANTARIUM_ONLY_DAY7'):
            day7(browser, origin, OLD_BUILDS)
        if os.environ.get('ANTARIUM_ONLY_DAY8'):
            day8(browser, origin, base, os.environ.get('ANTARIUM_PREV_BUILD'))
        if os.environ.get('ANTARIUM_ONLY_DAY9'):
            day9(browser, origin, base, os.environ.get('ANTARIUM_PREV_BUILD'))
        if os.environ.get('ANTARIUM_ONLY_DAY10'):
            day10(browser, origin, base, os.environ.get('ANTARIUM_LAST_BUILD'))
        if os.environ.get('ANTARIUM_ONLY_DAY11'):
            day11(browser, origin, base)
        if os.environ.get('ANTARIUM_ONLY_DAY12'):
            day12(browser, origin, base, os.environ.get('ANTARIUM_LAST_BUILD'))
        if os.environ.get('ANTARIUM_ONLY_DAY13'):
            day13(browser, origin, base, os.environ.get('ANTARIUM_LAST_BUILD'))
        if os.environ.get('ANTARIUM_ONLY_DAY14'):
            day14(browser, origin, base)
        if os.environ.get('ANTARIUM_ONLY_DAY15'):
            day15(browser, origin, base, os.environ.get('ANTARIUM_LAST_BUILD'))
        if os.environ.get('ANTARIUM_ONLY_DAY16'):
            day16(browser, origin, base, os.environ.get('ANTARIUM_FREE_BUILD'))
        if any(os.environ.get(f'ANTARIUM_ONLY_DAY{n}') for n in (5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16)):
            browser.close(); httpd.shutdown()
            return
        ctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2, accept_downloads=True)
        page = ctx.new_page()
        attach(page, 'main')
        bad_http = []
        ctx.on('response', lambda r: bad_http.append(f'{r.status} {r.url}') if r.status >= 400 else None)

        # P01 子路徑首次開啟
        try:
            page.goto(base)
            page.wait_for_selector('#btnCreate', timeout=10000)
            mode = page.text_content('#modeChip')
            ok = not bad_http and mode == '瀏覽器預覽'
            record('P01', '從 /antarium/ 子路徑首次開啟，顯示新建或匯入', ok, '出現「建立新族群」「匯入備份檔」，沒有 404',
                   f'歡迎畫面出現；模式標示「{mode}」；HTTP 錯誤 {len(bad_http)} 筆', '開啟 /antarium/')
        except Exception as e:
            record('P01', '從 /antarium/ 子路徑首次開啟', False, '出現歡迎畫面', repr(e), '開啟 /antarium/')

        # P02 已可離線遊玩
        try:
            page.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
            info = page.evaluate("""async () => { const keys = await caches.keys(); const out = {};
              for (const k of keys) out[k] = (await (await caches.open(k)).keys()).length; return out; }""")
            key = 'antarium-shell::/antarium/::0.1.0'
            core_n = len(re.findall(r"'\./[^']*'", re.search(r'const CORE = \[(.*?)\];', (SRC / 'sw.js').read_text(encoding='utf-8'), re.S).group(1)))
            ok = info.get(key) == core_n
            record('P02', '核心資源全部快取後才顯示「已可離線遊玩」', ok, f'{key} 內有 {core_n} 項核心資源，狀態為 ready',
                   f'快取內容：{info}', '首次連網開啟後等待右上角狀態')
        except Exception as e:
            record('P02', '已可離線遊玩', False, '狀態變為 ready', repr(e), '首次連網開啟')

        # P03 建立並命名
        try:
            page.click('#btnCreate')
            page.fill('#nameInput', '試管一號')
            page.click('#modal .btn.primary')
            wait_play(page)
            hd = hud(page)
            d = db_read(page)
            colony_id = hd['colonyId']
            ok = hd['name'] == '試管一號' and hd['counts'].startswith('5／') and hd['save'] == '已儲存' \
                and d['rec']['save']['colony']['name'] == '試管一號' and d['rec']['save']['revision'] >= 1
            record('P03', '建立第一窩並命名「試管一號」，顯示個體數與儲存時間', ok,
                   '名稱、5 隻、沒有存檔錯誤；資料庫已寫入',
                   f"畫面：{hd['name']}／{hd['counts']}／{hd['save']}；資料庫名稱 {d['rec']['save']['colony']['name']}、序號 {d['rec']['save']['revision']}",
                   '按「建立新族群」→ 輸入「試管一號」→ 確定')
            page.screenshot(path=str(OUT / 'play_736x414.png'))
        except Exception as e:
            colony_id = None
            record('P03', '建立第一窩', False, '建立成功', repr(e) + traceback.format_exc(limit=1), '建立新族群')

        # P04 重開
        try:
            page.reload()
            wait_play(page)
            hd = hud(page)
            ok = hd['name'] == '試管一號' and hd['colonyId'] == colony_id and hd['counts'].startswith('5／')
            record('P04', '重新整理後保留名稱、族群編號、一后五工', ok, '與建立時相同',
                   f"{hd['name']}／{hd['id']}／{hd['counts']}（編號{'相同' if hd['colonyId'] == colony_id else '不同'}）", '重新整理頁面')
        except Exception as e:
            record('P04', '重新整理後保留', False, '相同', repr(e), '重新整理')

        # P05 旋轉兩次（第一次在拖曳中旋轉）
        try:
            q = page.evaluate("""() => { const s = window.__antarium.state.save; const q = s.colony.ants.find(a => a.caste === 'queen');
              const [x, y] = window.__antarium.camera.worldToScreen(q.x, q.y); return { id: q.id, x, y }; }""")
            page.mouse.click(q['x'], q['y'])
            sel = page.evaluate('window.__antarium.state.selectedId')
            cam0 = page.evaluate('window.__antarium.camera.getState()')
            notes = []
            ok = sel == q['id']
            notes.append('點選蟻后' + ('成功' if ok else '失敗'))
            # 第一次：拖曳到一半轉成直向
            page.mouse.move(300, 300)
            page.mouse.down()
            page.mouse.move(360, 320, steps=4)
            page.mouse.move(420, 330, steps=4)
            moved = page.evaluate('window.__antarium.camera.getState()') != cam0
            page.set_viewport_size({'width': 414, 'height': 736})
            time.sleep(0.4)
            overlay = page.evaluate("""() => { const r = document.querySelector('#rotate'); const st = getComputedStyle(r).display;
               const top = document.elementFromPoint(207, 600); return { st, onTop: r.contains(top), text: r.textContent.trim() }; }""")
            cam_portrait = page.evaluate('window.__antarium.camera.getState()')
            page.mouse.up()
            page.mouse.click(207, 680)   # 直向時點擊不應有作用
            sel_p = page.evaluate('window.__antarium.state.selectedId')
            ok = ok and moved and overlay['st'] == 'flex' and overlay['onTop'] and cam_portrait == cam0 and sel_p == q['id'] \
                and '請將手機橫放，若無法旋轉，請關閉直向鎖定' in overlay['text']
            notes.append(f"拖曳中旋轉：鏡頭{'已還原' if cam_portrait == cam0 else '未還原'}；直向提示 {overlay['st']}、蓋住觸控 {overlay['onTop']}")
            page.set_viewport_size({'width': 736, 'height': 414})
            time.sleep(0.4)
            cam1 = page.evaluate('window.__antarium.camera.getState()')
            sel1 = page.evaluate('window.__antarium.state.selectedId')
            # 第二次旋轉
            page.set_viewport_size({'width': 414, 'height': 736})
            time.sleep(0.3)
            page.set_viewport_size({'width': 736, 'height': 414})
            time.sleep(0.4)
            cam2 = page.evaluate('window.__antarium.camera.getState()')
            sel2 = page.evaluate('window.__antarium.state.selectedId')
            hd = hud(page)
            ok = ok and cam1 == cam0 and cam2 == cam0 and sel1 == q['id'] and sel2 == q['id'] and hd['name'] == '試管一號' \
                and page.evaluate("getComputedStyle(document.querySelector('#rotate')).display") == 'none'
            notes.append(f"兩次轉回橫向：鏡頭{'不變' if cam2 == cam0 else '改變'}、選取{'保留' if sel2 == q['id'] else '遺失'}、名稱 {hd['name']}")
            record('P05', '旋轉兩次：直向只顯示提示並擋住觸控；拖曳中旋轉會取消；鏡頭與選取保留', ok,
                   '直向蓋上提示、觸控無效；轉回橫向後鏡頭與選取不變', '；'.join(notes),
                   '點選蟻后 → 拖曳到一半改成 414×736 → 放開、點擊 → 改回 736×414 → 再轉一次')
            page.screenshot(path=str(OUT / 'after_rotate.png'))
        except Exception as e:
            record('P05', '旋轉兩次', False, '保留', repr(e) + traceback.format_exc(limit=2), '旋轉')

        # P06 關閉後離線冷啟動
        try:
            page.close()
            cdp_page = ctx.new_page()
            cdp = ctx.new_cdp_session(cdp_page)
            cdp.send('ServiceWorker.enable')
            ctx.set_offline(True)          # 先斷網（Playwright 在沒有分頁時設定斷網會卡住）
            cdp.send('ServiceWorker.stopAllWorkers')
            cdp.detach()
            page = ctx.new_page()
            cdp_page.close()
            attach(page, 'offline')
            if os.environ.get('ANTARIUM_DEBUG'):
                page.on('console', lambda m: print('   [offline console]', m.type, m.text, flush=True))
            page.goto(base)
            wait_play(page)
            try:
                page.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
            except Exception:
                raise RuntimeError('離線狀態未就緒：' + str(page.evaluate("[document.querySelector('#offlineChip').dataset.state, window.__antarium.pwa.status.reason || '']")))
            hd = hud(page)
            online = page.evaluate('navigator.onLine')
            ok = (not online) and hd['name'] == '試管一號' and hd['colonyId'] == colony_id and hd['counts'].startswith('5／')
            record('P06', '關閉頁面、停止背景程式、斷網後重新開啟', ok, '離線載入成功，名稱、族群編號、一后五工相同',
                   f"navigator.onLine={online}；{hd['name']}／{hd['id']}／{hd['counts']}", '關閉頁面 → 停止 Service Worker → 斷網 → 開啟 /antarium/')
        except Exception as e:
            record('P06', '離線冷啟動', False, '離線開啟', repr(e), '斷網重開')

        # P07 匯出（仍離線）
        backup1 = OUT / 'backup_test1.json'
        try:
            go(page, 'settings')
            with page.expect_download() as dl:
                page.click('#btnExport')
            dl.value.save_as(str(backup1))
            data = json.loads(backup1.read_text(encoding='utf-8'))
            ok = data['kind'] == 'antarium-backup' and data['save']['colony']['name'] == '試管一號' and data['save']['colonyId'] == colony_id \
                and dl.value.suggested_filename.endswith('.json')
            record('P07', '匯出備份（離線狀態）', ok, '下載 .json，內容為試管一號',
                   f"檔名 {dl.value.suggested_filename}；kind={data['kind']}；名稱 {data['save']['colony']['name']}",
                   '斷網狀態 → 備份 → 匯出備份（Chrome 不支援分享 .json，自動改用下載）')
        except Exception as e:
            record('P07', '匯出備份', False, '下載成功', repr(e), '匯出')

        # P08 改名後匯入舊備份
        try:
            rename(page, '改名測試')
            page.wait_for_function("document.querySelector('#hudName').textContent === '改名測試'")
            time.sleep(0.3)
            mid = db_read(page)['rec']['save']['colony']['name']
            page.click('#panelClose')
            go(page, 'backup')
            with page.expect_file_chooser() as fc:
                page.click('#btnImport')
            fc.value.set_files(str(backup1))
            page.wait_for_selector('#importConfirm')
            summary = page.text_content('#importConfirm')
            page.click('#importConfirm .btn.primary')
            page.wait_for_function("document.querySelector('#hudName').textContent === '試管一號'", timeout=8000)
            time.sleep(0.3)
            d = db_read(page)
            hd = hud(page)
            reasons = [x['reason'] + ':' + x['name'] for x in d['backups']]
            ok = mid == '改名測試' and '試管一號' in summary and '同一窩' in summary and d['rec']['save']['colony']['name'] == '試管一號' \
                and hd['colonyId'] == colony_id and any(r == 'before-import:改名測試' for r in reasons)
            record('P08', '改名後匯入舊備份可還原名稱，還原前自動備份', ok,
                   '摘要顯示試管一號；還原後名稱回到試管一號、族群編號不變；多一份「匯入前自動備份」',
                   f'改名後資料庫={mid}；還原後畫面={hd["name"]}、資料庫={d["rec"]["save"]["colony"]["name"]}；本機備份={reasons}',
                   '改名「改名測試」→ 備份 → 選擇備份檔 → 確認匯入')
        except Exception as e:
            record('P08', '改名後匯入舊備份', False, '還原名稱', repr(e) + traceback.format_exc(limit=2), '匯入')

        # P09 損毀匯入檔
        try:
            good = backup1.read_text(encoding='utf-8')
            env_obj = json.loads(good)
            bad_files = {}
            bad_files['truncated'] = good[: len(good) // 2]
            t = json.loads(good); t['save']['colony']['name'] = '偷改'
            bad_files['tampered'] = json.dumps(t, ensure_ascii=False)
            bad_files['garbage'] = '這不是備份檔 \x00\x01'
            two = json.loads(good); two['save']['colony']['ants'][1]['caste'] = 'queen'
            two['checksum'] = page.evaluate("async ([u, s]) => (await import(u)).checksumOf(s)", [base + 'js/util.js', two['save']])
            bad_files['two_queens'] = json.dumps(two, ensure_ascii=False)
            # 螞蟻會走動、定期存檔會更新位置：先暫停移動並存檔，再比對
            page.evaluate("window.__antarium.freeze(true)")
            page.evaluate("window.__antarium.saveNow('test-flush')")
            time.sleep(0.4)
            before = db_read(page)['rec']
            outcomes = []
            for k, txt in bad_files.items():
                f = OUT / f'bad_{k}.json'
                f.write_text(txt, encoding='utf-8')
                if page.is_hidden('#panel'):
                    go(page, 'backup')
                with page.expect_file_chooser() as fc:
                    page.click('#btnImport')
                fc.value.set_files(str(f))
                page.wait_for_selector('#importError', timeout=5000)
                msg = page.text_content('#importError')
                page.click('#modal .btn.primary')
                outcomes.append(f'{k}:已拒絕')
            time.sleep(0.3)
            after = db_read(page)['rec']
            same = json.dumps(before, sort_keys=True) == json.dumps(after, sort_keys=True)
            page.evaluate("window.__antarium.freeze(false)")
            ok = same and len(outcomes) == 4 and hud(page)['name'] == '試管一號'
            record('P09', '損毀或被修改的匯入檔不能破壞現況', ok, '四種壞檔都被拒絕，資料庫內容完全不變',
                   f'{"、".join(outcomes)}；資料庫{"未改變" if same else "被改變"}；最後一則訊息：{msg[:40]}',
                   '分別匯入：截斷一半、偷改名稱、亂碼、兩隻蟻后（校驗碼重算）')
        except Exception as e:
            record('P09', '損毀匯入檔', False, '拒絕', repr(e) + traceback.format_exc(limit=2), '匯入壞檔')

        # P10 背景補存（以模擬事件觸發）
        try:
            r0 = db_read(page)['rec']['save']['revision']
            page.evaluate("""() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
              document.dispatchEvent(new Event('visibilitychange')); }""")
            time.sleep(0.6)
            r1 = db_read(page)['rec']['save']['revision']
            page.evaluate("""() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
              document.dispatchEvent(new Event('visibilitychange')); }""")
            record('P10', '切到背景時補存', r1 == r0 + 1, '存檔序號 +1', f'序號 {r0} → {r1}',
                   '以程式模擬 document.hidden = true 並送出 visibilitychange（不是真的切 App）')
        except Exception as e:
            record('P10', '背景補存', False, '序號增加', repr(e), '模擬背景')

        # P11 多視窗衝突
        try:
            ctx.set_offline(False)
            # 螞蟻走動會觸發定期存檔；兩個分頁都先暫停移動並存好，只測改名造成的衝突
            page.evaluate("window.__antarium.freeze(true)")
            page.evaluate("window.__antarium.saveNow('test-flush')")
            time.sleep(0.4)
            p2 = ctx.new_page()
            attach(p2, 'tab2')
            p2.goto(base)
            wait_play(p2)
            p2.evaluate("window.__antarium.freeze(true)")
            rename(p2, '視窗乙')
            p2.wait_for_function("document.querySelector('#hudName').textContent === '視窗乙'")
            time.sleep(0.3)
            page.bring_to_front()
            rename(page, '視窗甲')
            time.sleep(0.6)
            title = page.text_content('#modal h3') if page.is_visible('#modal') else ''
            dbn = db_read(page)['rec']['save']['colony']['name']
            ok = '其他視窗' in title and dbn == '視窗乙'
            record('P11', '兩個分頁同時開啟時，舊分頁不會覆蓋新存檔', ok, '舊分頁改為唯讀並提示，資料庫保留較新的「視窗乙」',
                   f'舊分頁對話框：「{title}」；資料庫名稱 {dbn}', '分頁乙改名 → 未重新整理的分頁甲再改名')
            rename(p2, '試管一號')
            p2.wait_for_function("document.querySelector('#hudName').textContent === '試管一號'")
            p2.close()
            page.reload(); wait_play(page)
        except Exception as e:
            record('P11', '多分頁衝突', False, '不覆蓋', repr(e) + traceback.format_exc(limit=2), '雙分頁')

        # P12 存檔內容損毀 → 復原畫面，不覆蓋
        try:
            # 先手動建立一份本機備份（最新的一份），等一下用它還原
            go(page, 'backup')
            page.click('#btnManualBackup')
            time.sleep(0.5)
            page.click('#panelClose')
            good_rec = db_read(page)['rec']
            broken = json.loads(json.dumps(good_rec))
            broken['save']['colony']['ants'] = []
            broken['save']['revision'] += 100   # 讓還開著的頁面無法用舊序號覆蓋
            broken['checksum'] = page.evaluate("async ([u, s]) => (await import(u)).checksumOf(s)", [base + 'js/util.js', broken['save']])
            page.evaluate(JS_WRITE, [DB, broken])
            page.reload()
            page.wait_for_selector('#recoveryCard', timeout=8000)
            time.sleep(1.5)
            still = db_read(page)
            unchanged = json.dumps(still['rec'], sort_keys=True) == json.dumps(broken, sort_keys=True)
            text = page.text_content('#recoveryCard')
            page.screenshot(path=str(OUT / 'recovery.png'))
            # 從本機備份還原
            page.click('#recoveryCard .backup-item .btn')
            page.click('#modal .btn.primary')
            wait_play(page)
            time.sleep(0.3)
            after = db_read(page)
            ok = unchanged and '沒有被覆蓋' in text and after['quar'] >= 1 and hud(page)['colonyId'] == colony_id
            record('P12', '存檔內容損毀時顯示復原入口，不靜默覆蓋', ok,
                   '出現復原畫面、原資料保持不變；從本機備份還原後，損毀資料移到隔離區',
                   f"復原畫面出現；1.5 秒後原資料{'未改變' if unchanged else '被改變'}；還原後名稱 {hud(page)['name']}；隔離區 {after['quar']} 筆",
                   '直接把資料庫內容改成「沒有任何個體」→ 重新整理 → 從本機備份還原')
        except Exception as e:
            record('P12', '存檔損毀', False, '復原畫面', repr(e) + traceback.format_exc(limit=2), '寫壞存檔')

        # P13 較新格式的存檔：唯讀、不寫入
        try:
            good_rec = db_read(page)['rec']
            newer = json.loads(json.dumps(good_rec))
            newer['save']['formatVersion'] = 99
            newer['save']['revision'] += 100
            newer['checksum'] = page.evaluate("async ([u, s]) => (await import(u)).checksumOf(s)", [base + 'js/util.js', newer['save']])
            page.evaluate(JS_WRITE, [DB, newer])
            page.reload()
            page.wait_for_selector('#recoveryCard', timeout=8000)
            time.sleep(1.2)
            text = page.text_content('#recoveryCard')
            has_create = page.locator('#recoveryCard .btn.danger').count()
            still = db_read(page)['rec']
            unchanged = json.dumps(still, sort_keys=True) == json.dumps(newer, sort_keys=True)
            ok = '較新' in text and has_create == 0 and unchanged
            record('P13', '遇到較新版本的存檔時不讀寫、不提供覆蓋', ok, '顯示「來自較新的遊戲版本」，資料不變，沒有「建立新族群」',
                   f"標題含「較新」={'較新' in text}；新建按鈕 {has_create} 個；資料{'未改變' if unchanged else '被改變'}",
                   '把存檔格式版本改成 99 → 重新整理')
            good_rec['save']['revision'] += 200
            good_rec['checksum'] = page.evaluate("async ([u, s]) => (await import(u)).checksumOf(s)", [base + 'js/util.js', good_rec['save']])
            page.evaluate(JS_WRITE, [DB, good_rec])
            page.reload(); wait_play(page)
        except Exception as e:
            record('P13', '較新格式', False, '唯讀', repr(e), '格式 99')

        # P14 測試網址與正式網址分開
        try:
            tp = ctx.new_page()
            attach(tp, 'test-site')
            tp.goto(origin + '/antarium-test/')
            tp.wait_for_selector('#btnCreate', timeout=10000)
            tp.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
            dbs = tp.evaluate("indexedDB.databases ? indexedDB.databases().then(l => l.map(d => d.name)) : []")
            tp.close()
            official = db_read(page)['rec']['save']['colony']['name']
            ok = official == '試管一號'
            record('P14', '同網域的測試網址 /antarium-test/ 不會讀到或改到正式存檔', ok,
                   '測試網址顯示「建立新族群」，正式存檔不變', f'測試網址是空白新檔；資料庫清單 {dbs}；正式存檔名稱 {official}',
                   '同一瀏覽器開啟 /antarium-test/')
        except Exception as e:
            record('P14', '測試網址隔離', False, '分開', repr(e), '開測試網址')

        # 準備其他專案的資料
        root = ctx.new_page()
        root.goto(origin + '/')
        root.evaluate("""async () => {
          const c = await caches.open('resume-cache'); await c.put('/resume.txt', new Response('resume'));
          await new Promise((res) => { const r = indexedDB.open('resume-db'); r.onupgradeneeded = () => r.result.createObjectStore('s');
            r.onsuccess = () => { const tx = r.result.transaction('s', 'readwrite'); tx.objectStore('s').put('cv', 'k'); tx.oncomplete = () => { r.result.close(); res(); }; }; });
          localStorage.setItem('resume-key', 'keep'); }""")

        # P15 更新成功
        try:
            deploy(b)
            go(page, 'settings')
            page.evaluate("(document.querySelector('#btnCheckUpdate') || { click() {} }).click()")   # 遊戲自己也會檢查，可能剛好先找到新版
            page.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=20000)
            page.evaluate("document.querySelector('#panelClose') && document.querySelector('#panelClose').offsetParent && document.querySelector('#panelClose').click()")   # 遊戲自己先找到新版時，設定頁還開著
            page.screenshot(path=str(OUT / 'update_banner.png'))
            with page.expect_navigation(timeout=20000):
                page.click('#banners [data-key=update] .btn.primary')
            page.wait_for_function("window.__antarium && window.__antarium.version === '0.1.1' && !document.querySelector('#hud').hidden", timeout=20000)
            time.sleep(1.0)
            hd = hud(page)
            d = db_read(page)
            ev = [e['type'] for e in d['rec']['save']['events']]
            caches_now = page.evaluate('caches.keys()')
            other = root.evaluate("""async () => ({ cache: await caches.has('resume-cache'), ls: localStorage.getItem('resume-key'),
              db: await new Promise((res) => { const r = indexedDB.open('resume-db'); r.onsuccess = () => { const q = r.result.transaction('s').objectStore('s').get('k'); q.onsuccess = () => { r.result.close(); res(q.result); }; }; }) })""")
            reasons = [x['reason'] for x in d['backups']]
            ok = hd['version'] == '0.1.1' and hd['name'] == '試管一號' and hd['colonyId'] == colony_id and hd['counts'].startswith('5／') \
                and 'update' in ev and 'before-update' in reasons and d['rec']['save']['gameVersion'] == '0.1.1' \
                and 'antarium-shell::/antarium/::0.1.0' not in caches_now and 'antarium-shell::/antarium/::0.1.1' in caches_now \
                and 'antarium-shell::/antarium-test/::0.1.0' in caches_now and other == {'cache': True, 'ls': 'keep', 'db': 'cv'}
            record('P15', '更新 0.1.0 → 0.1.1：先完整下載、提示存檔並重新啟動，族群不變', ok,
                   '版本 0.1.1；同一窩；更新前自動備份；只刪除本遊戲舊快取；測試網址與其他網站資料保留',
                   f"版本 {hd['version']}；{hd['name']}／{hd['id']}／{hd['counts']}；事件含 update={'update' in ev}；備份原因 {reasons}；快取 {caches_now}；其他網站資料 {other}",
                   '伺服器換成 0.1.1 → 狀態 → 檢查更新 → 存檔並重新啟動')
        except Exception as e:
            diag = ''
            try:
                diag = page.evaluate("""async () => { const reg = await navigator.serviceWorker.getRegistration();
                  return { banner: document.querySelector('#banners').textContent, inst: !!(reg && reg.installing), wait: !!(reg && reg.waiting),
                    modal: !document.querySelector('#modal').hidden, panel: document.querySelector('#panelTitle').textContent }; }""")
            except Exception:
                pass
            record('P15', '更新成功', False, '0.1.1', repr(e)[:200] + ' 診斷：' + str(diag), '更新')

        # P16 更新後離線冷啟動
        try:
            # 強制停止背景程式的冷啟動已在 P06 驗證；這裡只關閉頁面後斷網重開
            # （Playwright 在第二次強制停止後切換網路狀態會卡住，屬測試工具限制）
            ctx.set_offline(True)
            page.close()
            page = ctx.new_page(); attach(page, 'offline2')
            page.goto(base); wait_play(page)
            hd = hud(page)
            ok = hd['version'] == '0.1.1' and hd['colonyId'] == colony_id and hd['name'] == '試管一號'
            record('P16', '更新後斷網冷啟動仍是同一窩', ok, '0.1.1 離線開啟，族群相同', f"版本 {hd['version']}；{hd['name']}／{hd['id']}",
                   '更新完成 → 斷網 → 關閉頁面 → 重開')
            ctx.set_offline(False)
        except Exception as e:
            record('P16', '更新後離線', False, '開啟', repr(e), '斷網重開')

        # P17 新版本下載失敗
        try:
            deploy(c)
            print('  P17 已部署 0.1.2（缺檔）', flush=True)
            go(page, 'settings')
            page.evaluate("(document.querySelector('#btnCheckUpdate') || { click() {} }).click()")
            page.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('下載失敗')", timeout=20000)
            print('  P17 出現下載失敗提示', flush=True)
            caches_now = page.evaluate('caches.keys()')
            page.reload(); wait_play(page)
            hd = hud(page)
            print('  P17 重新整理完成', hd['version'], flush=True)
            ctx.set_offline(True)
            print('  P17 已斷網', flush=True)
            page.reload(); wait_play(page)
            hd2 = hud(page)
            print('  P17 離線重新整理完成', hd2['version'], flush=True)
            ctx.set_offline(False)
            ok = hd['version'] == '0.1.1' and hd2['version'] == '0.1.1' and not any('0.1.2' in k for k in caches_now) and hd2['name'] == '試管一號'
            record('P17', '新版本下載不完整時保留原版本', ok, '顯示下載失敗；仍是 0.1.1，可離線，沒有殘留 0.1.2 快取',
                   f"重開後版本 {hd['version']}；離線重開版本 {hd2['version']}；快取 {caches_now}",
                   '伺服器換成缺少一張圖示的 0.1.2 → 檢查更新')
        except Exception as e:
            record('P17', '更新失敗保留原版', False, '保留', repr(e) + traceback.format_exc(limit=2), '更新失敗')

        # P18 不同橫向尺寸版面
        try:
            # P17 的缺檔新版本還在伺服器上：恢復連線後會再檢查一次，失敗提示出現時會關掉設定頁。等它出現再開始，才不會剛好撞在一起
            try: page.wait_for_function("document.querySelector('#banners').textContent.includes('下載失敗')", timeout=12000)
            except Exception: pass
            notes = []
            ok = True
            for (w, h) in [(736, 414), (667, 375), (736, 340), (568, 320)]:
                page.set_viewport_size({'width': w, 'height': h})
                time.sleep(0.35)
                if not page.is_hidden('#panel'):
                    page.click('#panelClose')
                m = page.evaluate("""() => { const r = (s) => document.querySelector(s).getBoundingClientRect();
                  const tools = [...document.querySelectorAll('#toolbar .tool, #colonyChip, #offlineChip, #panelClose')].filter(e => e.offsetParent)
                     .map(e => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; });
                  const hud = r('#hud'), st = r('.status-bar'), tb = r('#toolbar');
                  const overlap = !(hud.right <= st.left || st.right <= hud.left || hud.bottom <= st.top || st.bottom <= hud.top);
                  const s = window.__antarium.state.save; const cam = window.__antarium.camera;
                  const tube = [cam.worldToScreen(150, 52), cam.worldToScreen(340, 52)];
                  return { minTap: Math.min(...tools.map(t => Math.min(t[0], t[1]))), overlap, tbBottom: tb.bottom, vh: innerHeight, vw: innerWidth,
                    tubeIn: tube[0][0] >= 0 && tube[1][0] <= innerWidth, tubeY: tube[0][1] }; }""")
                page.screenshot(path=str(OUT / f'layout_{w}x{h}.png'))
                go(page, 'backup')
                time.sleep(0.2)
                pm = page.evaluate("""() => { const p = document.querySelector('#panelBody'); return { scroll: p.scrollHeight > p.clientHeight ? 'scroll' : 'fit', w: Math.round(document.querySelector('#panel').getBoundingClientRect().width) }; }""")
                page.screenshot(path=str(OUT / f'panel_{w}x{h}.png'))
                page.click('#panelClose')
                good = m['minTap'] >= 44 and not m['overlap'] and m['tbBottom'] <= m['vh'] and m['tubeIn']
                ok = ok and good
                notes.append(f"{w}×{h}：最小熱區 {m['minTap']}px、資訊重疊 {m['overlap']}、整支試管在畫面內 {m['tubeIn']}、面板 {pm['w']}px（{pm['scroll']}）")
            page.set_viewport_size({'width': 736, 'height': 414})
            record('P18', '四種橫向尺寸的版面與 44px 熱區', ok, '按鈕熱區 ≥ 44px、左上與右上資訊不重疊、試管完整顯示、面板可捲動',
                   '；'.join(notes), '依序設定 736×414、667×375、736×340、568×320 並開關面板')
        except Exception as e:
            try: diag = page.evaluate("Promise.race([new Promise(r => { let n = 0; const t = performance.now(); const f = () => { n++; if (performance.now() - t > 1000) r(n); else requestAnimationFrame(f); }; requestAnimationFrame(f); }), new Promise(r => setTimeout(() => r(0), 3000))]).then(n => ({ 每秒幀數: n, 可見: document.visibilityState, 面板: window.__antarium.state.openPanelName, 標題: (document.querySelector('#panelTitle') || {}).textContent, 內容: (document.querySelector('#panelBody') || {}).textContent.slice(0, 80), 提醒: (document.querySelector('#banners') || {}).textContent, 對話: !document.querySelector('#modal').hidden, 尺寸: [innerWidth, innerHeight] }))")
            except Exception as x: diag = repr(x)[:200]
            record('P18', '版面', False, '正常', '診斷：' + str(diag) + ' ' + repr(e) + traceback.format_exc(limit=2), '改尺寸')

        # P19 自我測試頁
        try:
            # P17 留下的是故意缺檔的 0.1.2；瀏覽器實際執行的是 0.1.1，測試頁要用相同版本（否則版本檢查會正確地要求先更新）
            deploy(b)
            tp = ctx.new_page(); attach(tp, 'selftest')
            tp.goto(base + 'tests/index.html')
            try:
                tp.wait_for_function("document.body.dataset.done === '1'", timeout=180000)
            except Exception:
                st = tp.evaluate("document.body.dataset.done || '（未完成）'"); tp.close(); page.bring_to_front()
                raise RuntimeError('自我測試頁狀態：' + st)
            ps, tot = tp.evaluate('[document.body.dataset.pass, document.body.dataset.total]')
            fails = tp.evaluate("[...document.querySelectorAll('tr')].filter(r => r.querySelector('.fail')).map(r => r.textContent)")
            tp.screenshot(path=str(OUT / 'selftest.png'), full_page=True)
            tp.close()
            page.bring_to_front()
            official = db_read(page)['rec']['save']['colony']['name']
            record('P19', '自我測試頁全部通過，且不動正式存檔', ps == tot and official == '試管一號', '全部通過',
                   f'{ps}/{tot} 通過；失敗 {fails}；正式存檔名稱 {official}', '開啟 /antarium/tests/')
        except Exception as e:
            record('P19', '自我測試頁', False, '全部通過', repr(e), '開測試頁')

        # P20 定期存檔
        try:
            r0 = db_read(page)['rec']['save']['revision']
            page.mouse.move(400, 250); page.mouse.down(); page.mouse.move(460, 260, steps=5); page.mouse.up()
            time.sleep(66)
            r1 = db_read(page)['rec']['save']['revision']
            record('P20', '定期存檔（每 60 秒，有變更才寫入）', r1 > r0, '拖曳鏡頭後 60 秒內自動存檔', f'序號 {r0} → {r1}', '拖曳鏡頭 → 等 66 秒')
        except Exception as e:
            record('P20', '定期存檔', False, '自動存檔', repr(e), '等待')

        # P25 遊戲中螞蟻實際走動，精確穿牆檢查為 0
        try:
            page.bring_to_front()
            t_need = 60 - page.evaluate("window.__antarium.state.sim.time")
            if t_need > 0: time.sleep(t_need + 2)
            m = page.evaluate("""() => { const s = window.__antarium.state; const st = s.sim.stats;
              return { pen: s.navCheck.frames, tele: st.teleports, replans: st.replans, maxStuck: st.maxStuck, secs: s.sim.time,
                moved: s.save.colony.ants.map(a => [a.x, a.y]) }; }""")
            time.sleep(3)
            m2 = page.evaluate("window.__antarium.state.save.colony.ants.map(a => [a.x, a.y])")
            moved = sum(1 for p0, p1 in zip(m['moved'], m2) if abs(p0[0] - p1[0]) + abs(p0[1] - p1[1]) > 0.05)
            ok = m['pen'] == 0 and m['tele'] == 0 and m['maxStuck'] < 10 and moved >= 1 and m['secs'] > 60
            record('P25', '遊戲中一后五工在試管內走動：穿牆 0、瞬移 0、沒有永久卡住', ok,
                   '持續走動超過 60 秒，精確穿牆檢查 0 次',
                   f"模擬 {m['secs']:.0f} 秒；穿牆 {m['pen']} 次；瞬移 {m['tele']}；重新尋路 {m['replans']}（最長卡住 {m['maxStuck']:.1f} 秒）；3 秒內有移動的個體 {moved} 隻",
                   '開啟遊戲 → 持續觀察 → 讀取「狀態 → 移動檢查」的數字')
        except Exception as e:
            record('P25', '遊戲中走動', False, '0 穿牆', repr(e), '觀察')

        # P26 縮放只改變鏡頭：不改變座標，也不改變移動速度
        try:
            speeds = {}
            for z in [1, 6]:
                page.evaluate(f"(() => {{ const a = window.__antarium.state.save.colony.ants.find(x => x.caste === 'worker'); window.__antarium.camera.setState({{cx: a.x, cy: a.y, z: {z}}}); }})()")
                samples = []
                prev = page.evaluate("[window.__antarium.state.sim.time, window.__antarium.state.save.colony.ants.map(a => [a.x, a.y])]")
                for _ in range(8):
                    time.sleep(0.5)
                    cur = page.evaluate("[window.__antarium.state.sim.time, window.__antarium.state.save.colony.ants.map(a => [a.x, a.y])]")
                    dt = cur[0] - prev[0]
                    if dt > 0:
                        samples.append(max(((c[0] - p0[0]) ** 2 + (c[1] - p0[1]) ** 2) ** 0.5 / dt for c, p0 in zip(cur[1], prev[1])))
                    prev = cur
                speeds[z] = max(samples) if samples else 0
            page.evaluate("window.__antarium.freeze(true)")
            before = page.evaluate("JSON.stringify(window.__antarium.state.save.colony.ants)")
            page.evaluate("window.__antarium.camera.setState({cx: 260, cy: 52, z: 3.3}); window.__antarium.camera.zoomAt(300, 200, 2.5); window.__antarium.camera.panBy(40, -20)")
            time.sleep(0.3)
            after = page.evaluate("JSON.stringify(window.__antarium.state.save.colony.ants)")
            page.evaluate("window.__antarium.freeze(false); window.__antarium.camera.reset()")
            ok = before == after and 0 < speeds[1] <= 9.05 and 0 < speeds[6] <= 9.05
            record('P26', '縮放只調整鏡頭：不改變遊戲座標或移速', ok,
                   '放大 1× 與 6× 時，最高移速都不超過工蟻上限 9 mm/秒；暫停時縮放、平移後座標完全相同',
                   f"1× 最高 {speeds[1]:.2f} mm/秒；6× 最高 {speeds[6]:.2f} mm/秒；座標{'不變' if before == after else '改變'}",
                   '鏡頭 1× 與 6× 各量 4 秒的世界座標速度 → 暫停移動後縮放、平移並比對座標')
        except Exception as e:
            record('P26', '縮放不影響移動', False, '不變', repr(e)[:200], '縮放')

        # P27 走動後的位置會存檔，重開後從同一位置繼續
        try:
            page.evaluate("window.__antarium.freeze(true)")
            page.evaluate("window.__antarium.saveNow('test-pos')")
            time.sleep(0.5)
            saved = {a['id']: (a['x'], a['y']) for a in db_read(page)['rec']['save']['colony']['ants']}
            page.reload(); wait_play(page)
            loaded = page.evaluate("window.__antarium.state.save.colony.ants.map(a => [a.id, a.x, a.y])")
            diff = max(((x - saved[i][0]) ** 2 + (y - saved[i][1]) ** 2) ** 0.5 for i, x, y in loaded)
            reps = page.evaluate("window.__antarium.state.sim.stats.repairs")
            record('P27', '走動後的位置會存檔，重開後從同一位置繼續', diff < 3 and reps == 0,
                   '重開後每隻螞蟻與存檔位置相差不到 3 mm（載入後已經開始走動），不需位置修正',
                   f'最大差距 {diff:.2f} mm；載入修正 {reps} 隻', '暫停 → 存檔 → 重新整理 → 比對位置')
        except Exception as e:
            record('P27', '位置存檔', False, '相同', repr(e)[:200], '重開')

        # P29 舊資料裡位置不合法的螞蟻：載入時移回可走範圍，記錄事件並存檔
        try:
            page.evaluate("window.__antarium.freeze(true)")
            page.evaluate("window.__antarium.saveNow('test-flush')")
            time.sleep(0.4)
            rec = db_read(page)['rec']
            bad = json.loads(json.dumps(rec))
            w = next(a for a in bad['save']['colony']['ants'] if a['caste'] == 'worker')
            w['x'] = 323.0   # 棉塞裡面
            bad['save']['revision'] += 300
            bad['checksum'] = page.evaluate("async ([u, s]) => (await import(u)).checksumOf(s)", [base + 'js/util.js', bad['save']])
            page.evaluate(JS_WRITE, [DB, bad])
            page.reload(); wait_play(page)
            time.sleep(1.0)
            m = page.evaluate(f"""() => {{ const s = window.__antarium.state; const a = s.save.colony.ants.find(x => x.id === '{w['id']}');
              return {{ x: a.x, repairs: s.sim.stats.repairs, outside: s.sim.outsideParts(a.id).length, ev: s.save.events.slice(-3).map(e => e.type) }}; }}""")
            time.sleep(0.5)
            saved_ev = [e['type'] for e in db_read(page)['rec']['save']['events'][-3:]]
            ok = m['repairs'] == 1 and m['outside'] == 0 and m['x'] < 318 and 'repair' in m['ev'] and 'repair' in saved_ev
            record('P29', '舊資料裡位置不合法的螞蟻：載入時移回可走範圍並記錄事件', ok,
                   '修正 1 隻、修正後不在牆內、事件紀錄與資料庫都有「位置修正」',
                   f"修正 {m['repairs']} 隻；新位置 x={m['x']:.1f}（棉塞從 318 開始）；仍在牆內的部位 {m['outside']}；事件 {m['ev']}；資料庫事件 {saved_ev}",
                   '把一隻工蟻的位置改到棉塞裡 → 重新整理')
        except Exception as e:
            record('P29', '位置修正', False, '修正', repr(e)[:200], '改位置')


        # ---------- 第 3、4 天 ----------
        fctx = browser.new_context(viewport={'width': 736, 'height': 414}, has_touch=False)
        fp = fctx.new_page(); attach(fp, 'forage')
        FDB = DB
        def fdb():
            return fp.evaluate(JS_READ, FDB)
        def ledger(save):
            L = save['life']; S = L['stats']; out = []
            for k, dk in [('sugar', 'sugarWater'), ('water', 'water')]:
                transit = sum(t['taken'] or 0 for t in L['trips'] if t['kind'] == k)
                out.append(abs(60 + S['filled'][k] - save['food'][dk] - S['taken'][k]) < 1e-6)
                out.append(abs(S['taken'][k] - S['delivered'][k] - transit - S['lost'][k]) < 1e-6)
                out.append(abs(10 + S['delivered'][k] - S['eaten'][k] - save['colony']['store'][k]) < 1e-6)
            return all(out)
        try:
            fp.goto(base); fp.wait_for_selector('#btnCreate', timeout=15000)
            fp.click('#btnCreate'); fp.fill('#nameInput', '覓食測試'); fp.click('#modal .btn.primary'); wait_play(fp)
        except Exception as e:
            record('P31', '覓食測試準備', False, '建立族群', repr(e)[:200], '建立')

        # P31 工蟻離開試管、找到食物、搬回巢內
        try:
            out_seen = False; t0 = time.time(); fd = None
            while time.time() - t0 < 150:
                m = fp.evaluate("""() => { const s = window.__antarium.state; return { out: s.save.colony.ants.some(a => a.caste === 'worker' && a.x > 344),
                  q: s.save.colony.ants.find(a => a.caste === 'queen').x, fd: s.save.life.milestones.firstDelivery || null, carry: s.carry.size }; }""")
                out_seen = out_seen or m['out']
                if m['fd']:
                    fd = m; break
                time.sleep(0.5)
            time.sleep(1.5)
            fp.screenshot(path=str(OUT / 'forage.png'))
            sv = fdb()['rec']['save']
            ev = [e['text'] for e in sv['events'] if e['type'] == 'delivery']
            ok = out_seen and fd is not None and sv['life']['stats']['delivered']['sugar'] + sv['life']['stats']['delivered']['water'] > 0 and ev and ledger(sv)
            record('P31', '工蟻從棉塞縫隙離開試管、找到補給並搬回巢內，記下第一次搬回事件', ok,
                   '150 秒內有工蟻走進覓食區、第一次搬回事件寫入存檔、數量帳目對得上',
                   f"看到工蟻進覓食區 {out_seen}；第一次搬回 {round((fd['fd'] - sv['createdAt']) / 1000) if fd else '未發生'} 秒；累計搬回 糖 {sv['life']['stats']['delivered']['sugar']}／水 {sv['life']['stats']['delivered']['water']}；事件 {ev[:1]}；帳目 {ledger(sv)}",
                   '建立族群 → 觀察覓食區')
        except Exception as e:
            record('P31', '覓食與搬回', False, '搬回', repr(e)[:200] + traceback.format_exc(limit=2), '觀察')

        # P32 搬運途中存檔重開
        try:
            t0 = time.time(); hit = None
            while time.time() - t0 < 120 and not hit:
                hit = fp.evaluate("""() => { const s = window.__antarium.state; const L = window.__antarium.Life;
                  const tr = s.save.life.trips.find(t => t.taken > 0 && L.tripPhase(s.save, t, Date.now()) === 'back');
                  return tr ? { ant: tr.antId, kind: tr.kind, taken: tr.taken } : null; }""")
                if not hit: time.sleep(0.4)
            if not hit: raise RuntimeError('120 秒內沒有搬運中的工蟻')
            fp.evaluate("window.__antarium.saveNow('test-carry')"); time.sleep(0.4)
            before = fdb()['rec']['save']
            n_ants = len(before['colony']['ants'])
            fp.reload(); wait_play(fp); time.sleep(1.5)
            after = fp.evaluate("JSON.parse(JSON.stringify(window.__antarium.state.save))")
            ids = [a['id'] for a in after['colony']['ants']]
            ok = len(ids) == len(set(ids)) and len(ids) >= n_ants and any(a['id'] == hit['ant'] for a in after['colony']['ants']) and ledger(before) and ledger(after)
            record('P32', '搬運途中存檔重開：不複製食物、不遺失工蟻', ok,
                   '重開後工蟻一隻不少、沒有重複編號，盤子／搬運中／存糧／消耗的帳目完全對得上',
                   f"搬運中：{hit['ant'][:12]}… 帶著 {hit['taken']} 滴{ '糖' if hit['kind'] == 'sugar' else '水' }；重開前 {n_ants} 隻、重開後 {len(ids)} 隻；帳目 重開前 {ledger(before)}／重開後 {ledger(after)}",
                   '等到有工蟻在回巢途中 → 存檔 → 重新整理')
        except Exception as e:
            record('P32', '搬運途中重開', False, '一致', repr(e)[:200], '重開')

        # P33 移動食物盤：拖曳不會誤放，輕點才放；路線跟著改變
        try:
            go(fp, 'feed'); fp.click('#btnMove-sugar')
            f0 = fp.evaluate("JSON.parse(JSON.stringify(window.__antarium.state.save.feeders.sugar))")
            sx, sy = fp.evaluate("window.__antarium.camera.worldToScreen(420, 84)")
            fp.mouse.move(sx - 60, sy - 20); fp.mouse.down(); fp.mouse.move(sx, sy, steps=6); fp.mouse.up()
            time.sleep(0.3)
            f1 = fp.evaluate("JSON.parse(JSON.stringify(window.__antarium.state.save.feeders.sugar))")
            sx, sy = fp.evaluate("window.__antarium.camera.worldToScreen(420, 84)")
            fp.mouse.click(sx, sy)
            time.sleep(0.8)
            f2 = fp.evaluate("JSON.parse(JSON.stringify(window.__antarium.state.save.feeders.sugar))")
            dbf = fdb()['rec']['save']['feeders']['sugar']
            ok = f1 == f0 and abs(f2['x'] - 420) < 1.5 and abs(f2['y'] - 84) < 1.5 and f2['dist'] != f0['dist'] and dbf == f2
            record('P33', '移動糖水盤：拖曳畫面不會誤放，輕點才放；路線長度跟著改變並立即存檔', ok,
                   '拖曳後位置不變；輕點後移到 (420, 84)；結算用的路線長度改變；資料庫同步',
                   f"拖曳後 {'未改變' if f1 == f0 else '被改變'}；輕點後 ({f2['x']}, {f2['y']})；路線 {f0['dist']} → {f2['dist']} mm；資料庫{'已同步' if dbf == f2 else '未同步'}",
                   '餵食 → 糖水盤「移動位置」→ 在覓食區拖曳 → 輕點新位置')
        except Exception as e:
            record('P33', '移動食物盤', False, '移動', repr(e)[:200], '移動')

        # P34 連續點「加滿」不會重複
        try:
            fp.evaluate("window.__antarium.freeze(true)")
            fp.evaluate("(() => { const s = window.__antarium.state.save; s.food.sugarWater = 20; s.economy.coins += 500; s.economy.earned.backpay += 500; })()")
            coins0 = fp.evaluate("window.__antarium.state.save.economy.coins")
            filled0 = fp.evaluate("window.__antarium.state.save.life.stats.filled.sugar")
            if not fp.is_hidden('#panel'):
                fp.click('#panelClose')
            go(fp, 'feed')
            fp.locator('#btnFill-sugar').click(click_count=3)
            time.sleep(0.8)
            m = fp.evaluate("({ dish: window.__antarium.state.save.food.sugarWater, filled: window.__antarium.state.save.life.stats.filled.sugar, coins: window.__antarium.state.save.economy.coins })")
            fp.evaluate("window.__antarium.freeze(false)")
            ok = m['dish'] == 60 and abs(m['filled'] - filled0 - 40) < 1e-6 and coins0 - m['coins'] == 80
            record('P34', '連續點三下「加滿」：只補到滿，金幣只扣一次', ok, '盤子 20 → 60，補充量只記 40 滴，扣 80 金幣',
                   f"盤子 {m['dish']}；補充量增加 {m['filled'] - filled0:.0f} 滴；扣款 {coins0 - m['coins']} 金幣", '把糖水盤設為 20 滴 → 連點三下加滿')
        except Exception as e:
            record('P34', '加滿', False, '不重複', repr(e)[:200], '連點')
        fctx.close()

        # P35 生命週期（測試時鐘，模擬經過的時間；不改電腦時間）
        try:
            cctx = browser.new_context(viewport={'width': 736, 'height': 414})
            cp = cctx.new_page(); attach(cp, 'clock')
            cp.clock.install(time=1798000000)   # Python 的時鐘 API 以秒為單位
            cp.goto(base); cp.wait_for_selector('#btnCreate', timeout=15000)
            cp.click('#btnCreate'); cp.fill('#nameInput', '時鐘測試'); cp.click('#modal .btn.primary'); wait_play(cp)
            def adv(ms):
                cp.clock.fast_forward(int(ms)); cp.clock.run_for(1500)
            def cnt():
                return cp.evaluate("window.__antarium.Life.counts(window.__antarium.state.save)")
            rows = []
            for label, ms in [('5 分鐘', 5 * 60e3), ('30 分鐘', 25 * 60e3), ('60 分鐘', 30 * 60e3), ('2 小時', 60 * 60e3), ('5 小時', 3 * 3600e3)]:
                adv(int(ms)); cc = cnt(); rows.append((label, cc))
            hud_txt = cp.text_content('#hudCounts')
            cp.screenshot(path=str(OUT / 'clock_5h.png'))
            c5, c30, c60, c2h, c5h = [r[1] for r in rows]
            okg = c5['eggs'] >= 1 and c30['larvae'] >= 1 and c60['pupae'] >= 1 and c2h['workers'] >= 6 and c5h['workers'] >= 20
            # 休假：開始 → 經過 10 小時 → 不變 → 結束
            go(cp, 'settings'); cp.click('#btnVacationStart'); cp.click('#modal .btn.primary'); time.sleep(0.3)
            snap = cp.evaluate("JSON.stringify((s => ({ b: s.colony.brood, st: s.colony.store, ids: s.colony.ants.map(a => a.id), f: s.food, ev: s.events.length, tick: s.life.tick }))(window.__antarium.state.save))")
            adv(10 * 3600 * 1000)
            same_vac = snap == cp.evaluate("JSON.stringify((s => ({ b: s.colony.brood, st: s.colony.store, ids: s.colony.ants.map(a => a.id), f: s.food, ev: s.events.length, tick: s.life.tick }))(window.__antarium.state.save))")
            if cp.is_hidden('#btnVacationEnd'):
                go(cp, 'settings')
            cp.click('#btnVacationEnd'); time.sleep(0.3)
            adv(30 * 60e3)
            grew = snap != cp.evaluate("JSON.stringify((s => ({ b: s.colony.brood, st: s.colony.store, ids: s.colony.ants.map(a => a.id), f: s.food, ev: s.events.length, tick: s.life.tick }))(window.__antarium.state.save))")
            # 時間倒退 3 小時
            snap2 = cp.evaluate("JSON.stringify((s => ({ b: s.colony.brood, st: s.colony.store, ids: s.colony.ants.map(a => a.id), f: s.food, ev: s.events.length, tick: s.life.tick }))(window.__antarium.state.save))")
            cp.clock.set_system_time((cp.evaluate("Date.now()") - 3 * 3600 * 1000) / 1000); cp.clock.run_for(2500)
            same_back = snap2 == cp.evaluate("JSON.stringify((s => ({ b: s.colony.brood, st: s.colony.store, ids: s.colony.ants.map(a => a.id), f: s.food, ev: s.events.length, tick: s.life.tick }))(window.__antarium.state.save))")
            sv = cp.evaluate(JS_READ, DB)['rec']['save']
            neg = any(v < 0 for v in [sv['colony']['store']['sugar'], sv['colony']['store']['water'], sv['food']['sugarWater'], sv['food']['water']])
            cctx.close()
            ok = okg and same_vac and grew and same_back and not neg
            record('P35', '生命週期（測試時鐘）：卵、幼蟲、蛹、羽化、20 工；休假暫停；時間倒退不回撥', ok,
                   '5 分鐘見卵、30 分鐘有幼蟲、60 分鐘有蛹、2 小時工蟻 ≥ 6、5 小時 ≥ 20；休假 10 小時完全不變、結束後繼續；時鐘倒退 3 小時不變；沒有負數',
                   '；'.join(f"{l}：工蟻 {cc['workers']}、卵 {cc['eggs']}、幼 {cc['larvae']}、蛹 {cc['pupae']}" for l, cc in rows) + f"；畫面「{hud_txt}」；休假期間{'不變' if same_vac else '改變'}；結束後{'繼續成長' if grew else '沒有成長'}；倒退{'不變' if same_back else '改變'}；負數 {neg}",
                   '測試時鐘：建群 → 依序快轉 → 族群面板開始休假 → 快轉 10 小時 → 結束休假 → 時間倒退')
        except Exception as e:
            record('P35', '生命週期測試時鐘', False, '符合', repr(e)[:200] + traceback.format_exc(limit=2), '快轉')

        # P36 測試頁遇到新舊版本混用時，提示更新而不是卡住（D02）
        try:
            guard_build = make_build(re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1))
            deploy(guard_build, 'guard')
            gctx = browser.new_context(viewport={'width': 736, 'height': 414})
            gp = gctx.new_page(); attach(gp, 'guard')
            gp.goto(origin + '/guard/'); gp.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
            bj = SRV / 'guard' / 'tests' / 'boot.js'
            bj.write_text(re.sub(r"EXPECTED = '[^']+'", "EXPECTED = '9.9.9'", bj.read_text(encoding='utf-8')), encoding='utf-8')
            gp.goto(origin + '/guard/tests/nav.html')
            gp.wait_for_function("document.body.dataset.done", timeout=15000)
            st = gp.evaluate("document.body.dataset.done"); txt = gp.text_content('#bootMsg') or ''
            gp.screenshot(path=str(OUT / 'guard.png'))
            gctx.close()
            record('P36', '測試頁遇到新舊版本混用時，提示更新而不是卡在「準備中」（D02）', st == 'version-mismatch' and '需要先更新' in txt,
                   '顯示「需要先更新遊戲」與「立即更新」按鈕', f"狀態 {st}；訊息「{txt[:40]}…」", '模擬瀏覽器快取的遊戲版本與測試頁不同 → 開導航測試場')
        except Exception as e:
            record('P36', '測試頁版本檢查', False, '提示更新', repr(e)[:200], '開測試頁')


        # ---------- 0.3.1：D03～D06 ----------
        try:
            dctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2)
            dp = dctx.new_page(); attach(dp, 'd03')
            dp.goto(base); dp.wait_for_selector('#btnCreate', timeout=15000)
            dp.click('#btnCreate'); dp.fill('#nameInput', '取食測試'); dp.click('#modal .btn.primary'); wait_play(dp)
            m = {'dock': 0, 'minBody': 99, 'bend': 0}
            t0 = time.time(); shot = False
            while time.time() - t0 < 130:
                r = dp.evaluate("""async (u) => { const G = await import(u); const s = window.__antarium.state; const out = { dock: 0, minBody: 99, bend: 0, at: null };
                  for (const a of s.save.colony.ants) { const ag = s.sim.agents.get(a.id); out.bend = Math.max(out.bend, s.sim.stats.maxBend, s.sim.pose(a.id).bend);
                    if (ag.task && ag.task.docked) { out.dock++; out.at = [a.x, a.y]; }
                    for (const c of G.bodyCircles(a, a.a, s.sim.backFn(ag))) if (!G.isHeadPart(c.id)) for (const k of ['sugar', 'water']) { const f = s.save.feeders[k]; out.minBody = Math.min(out.minBody, Math.hypot(c.x - f.x, c.y - f.y) - c.r); } }
                  return out; }""", base + 'js/geometry.js')
                m['dock'] += 1 if r['dock'] else 0; m['minBody'] = min(m['minBody'], r['minBody']); m['bend'] = max(m['bend'], r['bend'])
                if r['at'] and not shot:
                    dp.evaluate(f"window.__antarium.camera.setState({{cx: {r['at'][0]}, cy: {r['at'][1]}, z: 5}})"); time.sleep(0.2)
                    dp.screenshot(path=str(OUT / 'dock.png')); shot = True
                time.sleep(0.25)
            pen = dp.evaluate("window.__antarium.state.navCheck.frames")
            deg = m['bend'] * 57.29578
            record('P37', '工蟻停在盤緣取食，身體不泡進液體（D03）', m['dock'] > 0 and m['minBody'] >= 3.6 and pen == 0,
                   '130 秒內有工蟻停在盤緣取食；頭以外的身體離盤心都在液面半徑 3.6 mm 以外；穿牆或踩進盤子 0 次',
                   f"觀察到取食 {m['dock']} 次取樣；身體離盤心最近 {m['minBody']:.2f} mm；穿牆或踩進盤子 {pen} 次", '建立族群 → 觀察 130 秒')
            record('P38', '蟻后與工蟻的腰最多彎 35 度（D05）', 0 < deg <= 35.01, '最大彎曲角度 ≤ 35 度', f'最大 {deg:.1f} 度', '同上，每 1/30 秒記錄最大角度')
            # P39 盤子不能放在出入口或螞蟻身上
            dp.evaluate("window.__antarium.camera.reset()")
            f0 = dp.evaluate("JSON.stringify(window.__antarium.state.save.feeders)")
            go(dp, 'feed'); dp.click('#btnMove-water')
            sx, sy = dp.evaluate("window.__antarium.camera.worldToScreen(353, 60)")
            dp.mouse.click(sx, sy); time.sleep(0.3)
            msg = dp.text_content('#toast'); same = f0 == dp.evaluate("JSON.stringify(window.__antarium.state.save.feeders)")
            record('P39', '盤子不能放在棉塞縫隙的出口前', same and '出入口' in msg, '顯示提示，盤子不動', f"提示「{msg}」；盤子{'未移動' if same else '被移動'}", '餵食 → 飲水盤「移動位置」→ 點縫隙出口')
            bg = dp.evaluate("getComputedStyle(document.querySelector('#panel')).backgroundColor")
            record('P40', '側邊面板不透明，底下的文字不會透出來（D04）', bg.startswith('rgb('), '背景為不透明色', f'背景 {bg}', '讀取面板背景色')
            dctx.close()
        except Exception as e:
            record('P37', '取食與彎腰', False, '符合', repr(e)[:200] + traceback.format_exc(limit=2), '觀察')

        # P41 從 0.3.0 升級：盤子擋住出口、工蟻泡在盤子裡的存檔也能正常載入
        try:
            octx = browser.new_context(viewport={'width': 736, 'height': 414})
            op = octx.new_page(); attach(op, 'olddish')
            op.goto(base); op.wait_for_selector('#btnCreate', timeout=15000)
            op.click('#btnCreate'); op.fill('#nameInput', '舊盤子'); op.click('#modal .btn.primary'); wait_play(op)
            op.evaluate("window.__antarium.freeze(true)"); op.evaluate("window.__antarium.saveNow('t')"); time.sleep(0.4)
            rec = op.evaluate(JS_READ, DB)['rec']
            sv = rec['save']; w = [a for a in sv['colony']['ants'] if a['caste'] == 'worker'][0]
            sv['feeders']['water'].update({'x': 352, 'y': 60}); w['x'] = sv['feeders']['sugar']['x']; w['y'] = sv['feeders']['sugar']['y']
            sv['revision'] += 500
            rec['checksum'] = op.evaluate("async ([u, s]) => (await import(u)).checksumOf(s)", [base + 'js/util.js', sv])
            op.evaluate(JS_WRITE, [DB, rec]); op.reload(); wait_play(op); time.sleep(1)
            r = op.evaluate(f"""() => {{ const s = window.__antarium.state; return {{ f: s.save.feeders.water, n: s.save.colony.ants.length, pen: s.navCheck.frames,
              out: s.sim.outsideParts('{w['id']}').length, ev: s.save.events.slice(-4).map(e => e.text), id: s.save.colonyId }}; }}""")
            ok = 356 <= r['f']['x'] < 380 and any('往旁邊移開' in e for e in r['ev']) and r['n'] == 6 and r['out'] == 0 and r['pen'] == 0 and r['id'] == sv['colonyId']
            record('P41', '0.3.0 的存檔：盤子擋住出口、工蟻停在盤子中央，都能修正並繼續', ok, '盤子往旁邊移開、工蟻移到盤外、個體 6 隻、同一窩',
                   f"飲水盤 x={r['f']['x']}；個體 {r['n']}；重疊 {r['out']}；事件 {r['ev']}", '改寫存檔 → 重新整理')
            octx.close()
        except Exception as e:
            record('P41', '舊盤子位置', False, '修正', repr(e)[:200], '改寫存檔')

        # P28 導航測試場（迷宮：窄道、轉角）
        try:
            deploy(b)
            ap = ctx.new_page(); attach(ap, 'arena')
            ap.goto(base + 'tests/nav.html')
            ap.wait_for_function("window.__arena && window.__arena.sim", timeout=15000)
            ap.click('#bSpeed')
            ap.click('#bNarrow')
            time.sleep(20)
            m = ap.evaluate("({ t: __arena.sim.time, pen: __arena.pen.ticks, q: __arena.queenInNarrow, tele: __arena.sim.stats.teleports, replans: __arena.sim.stats.replans })")
            ap.screenshot(path=str(OUT / 'nav_arena.png'))
            ap.close()
            official = db_read(page)['rec']['save']['colony']['name']
            ok = m['t'] > 40 and m['pen'] == 0 and m['q'] == 0 and m['tele'] == 0 and official == '試管一號'
            record('P28', '導航測試場：迷宮的窄道與轉角，穿牆 0、蟻后不進窄道、不動正式存檔', ok,
                   '4 倍速跑 20 秒，穿牆 0、蟻后進窄道 0、瞬移 0',
                   f"模擬 {m['t']:.0f} 秒；穿牆 {m['pen']}；蟻后進窄道 {m['q']}；瞬移 {m['tele']}；重新尋路 {m['replans']}；正式存檔 {official}",
                   '開啟 /antarium/tests/nav.html → 速度 4× → 工蟻走窄道')
        except Exception as e:
            record('P28', '導航測試場', False, '0 穿牆', repr(e)[:200], '開測試場')

        ctx.close()

        # P21 觸控手勢（Chrome 觸控模擬）
        try:
            tctx = browser.new_context(viewport={'width': 736, 'height': 414}, device_scale_factor=2, has_touch=True)
            deploy(c)   # 伺服器放故意缺檔的版本，測新安裝不會宣稱可離線（P22）
            tpg = tctx.new_page(); attach(tpg, 'touch')
            tpg.goto(base)
            tpg.wait_for_selector('#btnCreate', timeout=15000)
            tpg.tap('#btnCreate'); tpg.fill('#nameInput', '觸控測試'); tpg.tap('#modal .btn.primary')
            wait_play(tpg)
            # 此時伺服器上是缺檔的 0.1.2：新安裝不應宣稱「已可離線遊玩」
            try:
                tpg.wait_for_function("['error', 'incomplete'].includes(document.querySelector('#offlineChip').dataset.state)", timeout=15000)
            except Exception:
                pass
            st = tpg.evaluate("[document.querySelector('#offlineChip').dataset.state, document.querySelector('#offlineChip').textContent]")
            record('P22', '網站檔案不完整時，新安裝不會宣稱「已可離線遊玩」', st[0] in ('error', 'incomplete'),
                   '狀態顯示失敗或不完整，不顯示「已可離線遊玩」', f'狀態 {st[0]}，畫面文字「{st[1]}」',
                   '伺服器上是缺少一張圖示的 0.1.2 → 用全新的瀏覽器設定檔首次開啟')
            deploy(b)
            time.sleep(0.3)
            cdp = tctx.new_cdp_session(tpg)

            def touch(kind, pts):
                cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(pts)]})
            tpg.evaluate("window.__antarium.freeze(true)")
            ants0 = tpg.evaluate('JSON.stringify(window.__antarium.state.save.colony.ants)')
            q = tpg.evaluate("""() => { const s = window.__antarium.state.save; const a = s.colony.ants.find(a => a.caste === 'worker');
              const [x, y] = window.__antarium.camera.worldToScreen(a.x, a.y); return { id: a.id, x, y }; }""")
            touch('touchStart', [(q['x'], q['y'])]); touch('touchEnd', [])
            time.sleep(0.2)
            sel = tpg.evaluate('window.__antarium.state.selectedId')
            card = tpg.text_content('#selCard')
            c0 = tpg.evaluate('window.__antarium.camera.getState()')
            touch('touchStart', [(300, 250)])
            for i in range(1, 9):
                touch('touchMove', [(300 + i * 12, 250 + i * 3)])
            touch('touchEnd', [])
            time.sleep(0.2)
            c1 = tpg.evaluate('window.__antarium.camera.getState()')
            sel_after_drag = tpg.evaluate('window.__antarium.state.selectedId')
            touch('touchStart', [(330, 220), (430, 220)])
            for i in range(1, 9):
                touch('touchMove', [(330 - i * 10, 220), (430 + i * 10, 220)])
            touch('touchEnd', [])
            time.sleep(0.2)
            c2 = tpg.evaluate('window.__antarium.camera.getState()')
            ants1 = tpg.evaluate('JSON.stringify(window.__antarium.state.save.colony.ants)')
            tpg.screenshot(path=str(OUT / 'touch_zoom.png'))
            ok = sel == q['id'] and '工蟻' in card and c1['cx'] < c0['cx'] and c1['z'] == c0['z'] and sel_after_drag == q['id'] \
                and c2['z'] > c1['z'] * 1.5 and ants0 == ants1
            record('P21', '觸控：輕點選取、單指拖曳、雙指縮放；縮放不改變遊戲座標', ok,
                   '點到工蟻會選取；拖曳移動鏡頭但不改選取；雙指拉開放大；個體座標完全不變',
                   f"選取 {'成功' if sel == q['id'] else '失敗'}（{card.strip()[:12]}）；拖曳後 cx {c0['cx']}→{c1['cx']}；縮放 z {c1['z']}→{c2['z']}；個體座標{'不變' if ants0 == ants1 else '改變'}",
                   'Chrome 觸控模擬：點工蟻 → 單指右移 → 雙指拉開')
            tctx.close()
        except Exception as e:
            record('P21', '觸控手勢', False, '正常', repr(e) + traceback.format_exc(limit=2), '觸控')

        # P23／P24 iPhone 真機發現的問題（0.1.0）：開啟或轉向時 innerWidth／innerHeight 是舊值
        deploy(b)
        measure = """() => ({ canvas: Math.round(document.querySelector('#stage').getBoundingClientRect().width), vw: window.__antarium.camera.vw,
          portrait: document.body.classList.contains('portrait'), overlay: getComputedStyle(document.querySelector('#rotate')).display })"""
        try:
            sctx = browser.new_context(viewport={'width': 736, 'height': 414})
            sctx.add_init_script("Object.defineProperty(window,'innerWidth',{configurable:true,get:()=>414});Object.defineProperty(window,'innerHeight',{configurable:true,get:()=>414});")
            sp = sctx.new_page(); attach(sp, 'stale-launch')
            sp.goto(base); sp.wait_for_selector('#btnCreate', timeout=15000)
            sp.click('#btnCreate'); sp.fill('#nameInput', '尺寸測試'); sp.click('#modal .btn.primary'); wait_play(sp)
            time.sleep(2.5)
            m = sp.evaluate(measure)
            sp.screenshot(path=str(OUT / 'stale_launch.png'))
            record('P23', '開啟時瀏覽器回報舊的視窗尺寸（0.1.0 在 iPhone 上畫布只剩左邊 414 點）', m['canvas'] == 736 and m['vw'] == 736,
                   '畫布與鏡頭都以實際畫面寬 736 計算', f"畫布寬 {m['canvas']}、鏡頭寬 {m['vw']}",
                   '把 innerWidth／innerHeight 固定成 414×414，在 736×414 視窗開啟（修正前的 0.1.0 會得到 414）')
            sctx.close()
        except Exception as e:
            record('P23', '開啟時回報舊尺寸', False, '736', repr(e)[:200], '固定舊尺寸開啟')
        try:
            sctx = browser.new_context(viewport={'width': 736, 'height': 414})
            sp = sctx.new_page(); attach(sp, 'stale-rotate')
            sp.goto(base); sp.wait_for_selector('#btnCreate', timeout=15000)
            sp.click('#btnCreate'); sp.fill('#nameInput', '尺寸測試'); sp.click('#modal .btn.primary'); wait_play(sp)
            sp.set_viewport_size({'width': 414, 'height': 736}); time.sleep(0.5)
            sp.evaluate("([w, h]) => { Object.defineProperty(window,'innerWidth',{configurable:true,get:()=>w}); Object.defineProperty(window,'innerHeight',{configurable:true,get:()=>h}); }", [414, 736])
            sp.set_viewport_size({'width': 736, 'height': 414}); time.sleep(2.5)
            m = sp.evaluate(measure)
            ok = m['canvas'] == 736 and m['vw'] == 736 and not m['portrait'] and m['overlay'] == 'none'
            record('P24', '轉回橫向時瀏覽器仍回報直向尺寸', ok, '畫布 736、沒有殘留直向提示',
                   f"畫布寬 {m['canvas']}、鏡頭寬 {m['vw']}、直向標記 {m['portrait']}、提示 {m['overlay']}",
                   '轉直向 → 把 innerWidth／innerHeight 固定成 414×736 → 轉回 736×414')
            sctx.close()
        except Exception as e:
            record('P24', '轉回橫向時回報舊尺寸', False, '736', repr(e)[:200], '固定舊尺寸轉向')

        # P30 真實升級路徑：已驗收的舊版（例如 0.1.1）建群 → 換成目前版本 → 同一窩、螞蟻開始走動
        old = os.environ.get('ANTARIUM_OLD_BUILD')
        if not old or not pathlib.Path(old, 'index.html').exists():
            record('P30', '從已驗收的舊版升級到目前版本', '未測', '同一窩、螞蟻正常走動', '未提供舊版路徑（設定 ANTARIUM_OLD_BUILD）', '—')
        else:
            try:
                oldb = BUILDS / 'old'
                if oldb.exists():
                    shutil.rmtree(oldb)
                shutil.copytree(old, oldb, ignore=IGNORE)
                old_v = re.search(r"APP_VERSION = '([^']+)'", (oldb / 'js/config.js').read_text(encoding='utf-8')).group(1)
                cur_v = re.search(r"APP_VERSION = '([^']+)'", (SRC / 'js/config.js').read_text(encoding='utf-8')).group(1)
                cur = BUILDS / 'current'
                if cur.exists():
                    shutil.rmtree(cur)
                shutil.copytree(SRC, cur, ignore=IGNORE)
                deploy(oldb, 'upgrade')
                uctx = browser.new_context(viewport={'width': 736, 'height': 414})
                up = uctx.new_page(); attach(up, 'upgrade')
                ubase = origin + '/upgrade/'
                up.goto(ubase); up.wait_for_selector('#btnCreate', timeout=15000)
                up.wait_for_function("document.querySelector('#offlineChip').dataset.state === 'ready'", timeout=20000)
                up.click('#btnCreate'); up.fill('#nameInput', '試管一號'); up.click('#modal .btn.primary'); wait_play(up)
                time.sleep(0.5)
                before = up.evaluate("({ id: window.__antarium.state.save.colonyId, ants: window.__antarium.state.save.colony.ants.map(a => a.id).sort().join(','), v: window.__antarium.version })")
                time.sleep(1.2)
                deploy(cur, 'upgrade')
                up.evaluate("window.__antarium.pwa.checkForUpdate()")
                up.wait_for_function("(document.querySelector('#banners [data-key=update]') || {}).textContent && document.querySelector('#banners [data-key=update]').textContent.includes('新版本已完整下載')", timeout=30000)
                with up.expect_navigation(timeout=20000):
                    up.click('#banners [data-key=update] .btn.primary')
                up.wait_for_function(f"window.__antarium && window.__antarium.version === '{cur_v}' && !document.querySelector('#hud').hidden", timeout=20000)
                time.sleep(4)
                after = up.evaluate("""() => { const s = window.__antarium.state;
                  return { id: s.save.colonyId, ants: s.save.colony.ants.map(a => a.id).sort().join(','), v: window.__antarium.version,
                    sim: !!s.sim, repairs: s.sim ? s.sim.stats.repairs : -1, pen: s.navCheck.frames, t: s.sim ? s.sim.time : 0, name: s.save.colony.name }; }""")
                up.screenshot(path=str(OUT / 'upgrade_after.png'))
                udb = up.evaluate(JS_READ, 'antarium::/upgrade/')
                fv = udb['rec']['save']['formatVersion']
                mig = [b['reason'] for b in udb['backups']]
                uctx.close()
                ok = (before['id'] == after['id'] and before['ants'] == after['ants'] and after['v'] == cur_v and after['sim']
                      and after['repairs'] == 0 and after['pen'] == 0 and after['t'] > 2)
                if before['v'] < '0.5' and 'before-migration' not in mig:
                    ok = False   # 存檔格式升級時必須先備份原檔
                record('P30', f'從已驗收的 {old_v} 升級到 {cur_v}：同一窩，螞蟻開始走動', ok,
                       '族群編號與六隻個體編號相同；不需位置修正；走動中穿牆 0',
                       f"升級前 {before['v']} {before['id'][:12]}…；升級後 {after['v']} {after['id'][:12]}…；名稱 {after['name']}；個體編號{'相同' if before['ants'] == after['ants'] else '不同'}；位置修正 {after['repairs']}；穿牆 {after['pen']}；存檔格式 v{fv}；本機備份 {mig}",
                       f'部署 {old_v} → 建立試管一號 → 換成 {cur_v} → 存檔並重新啟動')
            except Exception as e:
                record('P30', '從舊版升級', False, '同一窩', repr(e)[:200] + traceback.format_exc(limit=2), '升級')

        if os.environ.get('ANTARIUM_ONLY_MAIN'):      # 只跑前面的基本項目
            browser.close(); httpd.shutdown(); return
        day5(browser, base)
        fix044(browser, base)
        day6(browser, base)
        day7(browser, origin, OLD_BUILDS)
        # P61～P66
        day8(browser, origin, base, os.environ.get('ANTARIUM_PREV_BUILD'))
        day9(browser, origin, base, os.environ.get('ANTARIUM_PREV_BUILD'))
        day10(browser, origin, base, os.environ.get('ANTARIUM_LAST_BUILD'))
        day11(browser, origin, base)
        day12(browser, origin, base, os.environ.get('ANTARIUM_LAST_BUILD'))
        day13(browser, origin, base, os.environ.get('ANTARIUM_LAST_BUILD'))
        day14(browser, origin, base)
        day15(browser, origin, base, os.environ.get('ANTARIUM_LAST_BUILD'))
        day16(browser, origin, base, os.environ.get('ANTARIUM_FREE_BUILD'))
        browser.close()
    httpd.shutdown()


try:
    run()
finally:
    (OUT / 'results.json').write_text(json.dumps({'results': results, 'page_errors': page_errors}, ensure_ascii=False, indent=2), encoding='utf-8')
    shutil.rmtree(WORK, ignore_errors=True)
    passed = sum(1 for r in results if r['status'] == '已通過')
    print(f'\n{passed}/{len(results)} 已通過；頁面錯誤 {len(page_errors)} 筆')
    for e in page_errors[:30]:
        print('  ', e)
