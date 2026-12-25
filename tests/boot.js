// 測試頁啟動檢查（修正 D02）：
// Safari 若還保留舊版遊戲的離線快取，測試頁會拿到新舊混用的程式而卡住。
// 這裡先確認遊戲程式的版本，不一致就說明怎麼更新，並提供「立即更新」按鈕。
export const EXPECTED = '0.12.14';   // 發布前由 dev/check_build.py 檢查與 APP_VERSION 一致

function show(html) {
  let box = document.getElementById('bootMsg');
  if (!box) {
    box = document.createElement('div');
    box.id = 'bootMsg';
    box.style.cssText = 'position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;padding:20px;background:#15110d;color:#f3ead9;font:16px/1.6 -apple-system,"PingFang TC","Noto Sans TC",sans-serif;text-align:left';
    document.body.append(box);
  }
  box.innerHTML = `<div style="max-width:30em">${html}</div>`;
  return box;
}

async function updateNow() {
  show('<p>正在下載新版本…</p>');
  try {
    const reg = await navigator.serviceWorker.getRegistration('../');
    if (reg) {
      await reg.update();
      const w = reg.waiting || reg.installing;
      if (w) {
        navigator.serviceWorker.addEventListener('controllerchange', () => location.reload());
        const send = () => (reg.waiting || w).postMessage({ type: 'SKIP_WAITING' });
        if (w.state === 'installed') send(); else w.addEventListener('statechange', () => { if (w.state === 'installed') send(); });
        setTimeout(() => location.reload(), 8000);
        return;
      }
    }
  } catch (e) { /* 改用說明 */ }
  location.href = '../';
}

export async function boot(entry) {
  let ver = null;
  try { ver = (await import('../js/config.js')).APP_VERSION; } catch (e) { ver = null; }
  if (ver !== EXPECTED) {
    show(`<h2 style="margin:0 0 8px;font-size:19px">需要先更新遊戲</h2>
      <p>這一頁是 <b>${EXPECTED}</b> 的測試，但這個瀏覽器裡的遊戲程式還是 <b>${ver || '舊版'}</b>（離線快取還沒更新）。</p>
      <p><button id="bootUpdate" type="button" style="font:inherit;min-height:44px;padding:6px 16px;border-radius:10px;border:0;background:#d8a85a;color:#1f160b;font-weight:700">立即更新並重新載入</button></p>
      <p style="font-size:14px;color:#b9aa92">若按了沒有反應：用同一個瀏覽器打開<a href="../" style="color:#d8a85a">遊戲首頁</a>，出現更新提示時按「存檔並重新啟動」，左下角顯示 ${EXPECTED} 後再回到這一頁。</p>`);
    document.getElementById('bootUpdate').addEventListener('click', updateNow);
    document.body.dataset.done = 'version-mismatch';
    return;
  }
  try {
    await import(entry);
  } catch (e) {
    show(`<h2 style="margin:0 0 8px;font-size:19px">測試頁無法載入</h2><p>${String(e && e.message || e)}</p><p><a href="../" style="color:#d8a85a">回到遊戲</a></p>`);
    document.body.dataset.done = 'error';
  }
}
