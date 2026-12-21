// 共用小工具

export function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function newColonyId() {
  if (crypto.randomUUID) return 'col-' + crypto.randomUUID();
  const h = randomHex(16);
  return `col-${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

export function newAntId() {
  return 'ant-' + randomHex(6);
}

// 顯示用短編號，例如 #3F9A12C0
export function shortId(colonyId) {
  const hex = String(colonyId || '').replace(/^col-/, '').replace(/-/g, '');
  return '#' + hex.slice(0, 8).toUpperCase();
}

// FNV-1a 32 位元雜湊：用來偵測意外損毀（不是加密用途）
export function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return ('0000000' + (h >>> 0).toString(16)).slice(-8);
}

export function checksumOf(obj) {
  return 'fnv1a:' + fnv1a(JSON.stringify(obj));
}

export function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

const pad2 = (n) => String(n).padStart(2, '0');

export function fmtTime(ms) {
  if (!Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function fmtDateTime(ms) {
  if (!Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

export function fmtStamp(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}`;
}

// 名稱檢查：去除前後空白，1～max 字，不含控制字元
export function cleanName(raw, max) {
  if (typeof raw !== 'string') return { ok: false, msg: '名稱格式錯誤' };
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) return { ok: false, msg: '請輸入名稱' };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(name)) return { ok: false, msg: '名稱含有無法使用的字元' };
  if ([...name].length > max) return { ok: false, msg: `名稱最多 ${max} 個字` };
  return { ok: true, name };
}

// 匯出檔名只留文字、數字、連字號與底線
export function safeFilePart(s) {
  return String(s).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 24) || 'colony';
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// 可重現的亂數（同一種子產生相同結果）
export function seededRandom(seedStr) {
  let s = parseInt(fnv1a(seedStr), 16) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
