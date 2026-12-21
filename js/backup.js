// 備份檔：匯出格式與匯入檢查
import { APP_VERSION, BACKUP_KIND, SAVE_KIND } from './config.js';
import { checksumOf, safeFilePart, fmtStamp } from './util.js';
import { prepareSave, countAnts } from './schema.js';

export function buildExport(save, now = Date.now()) {
  const env = {
    kind: BACKUP_KIND,
    note: '《蟻境》族群備份檔。請勿手動修改，修改後校驗碼不符將無法匯入。',
    exportedAt: now,
    appVersion: APP_VERSION,
    formatVersion: save.formatVersion,
    colonyId: save.colonyId,
    checksum: checksumOf(save),
    save,
  };
  const text = JSON.stringify(env, null, 2);
  const filename = `antarium_${safeFilePart(save.colony.name)}_${fmtStamp(now)}.json`;
  return { text, filename, envelope: env };
}

// 回傳 { ok, errors, save, summary, migrated }
// 不會寫入任何資料；呼叫端確認後才寫入。
export function parseImport(text) {
  const fail = (msg, status = 'invalid') => ({ ok: false, status, errors: Array.isArray(msg) ? msg : [msg], save: null, summary: null });
  if (typeof text !== 'string' || !text.trim()) return fail('檔案是空的');
  let data;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (e) {
    return fail('檔案不是完整的 JSON，可能下載不完整或已損毀');
  }
  if (!data || typeof data !== 'object') return fail('檔案內容不是備份格式');

  let save;
  let hasChecksum = false;
  let exportedAt = null;
  if (data.kind === BACKUP_KIND) {
    if (!data.save || typeof data.save !== 'object') return fail('備份檔缺少存檔內容');
    if (typeof data.checksum !== 'string') return fail('備份檔缺少校驗碼');
    if (data.checksum !== checksumOf(data.save)) return fail('校驗碼不符：檔案可能已損毀或被修改');
    save = data.save;
    hasChecksum = true;
    exportedAt = Number.isFinite(data.exportedAt) ? data.exportedAt : null;
  } else if (data.kind === SAVE_KIND) {
    save = data; // 未包裝的原始存檔（例如從復原畫面匯出）
  } else {
    return fail('這不是《蟻境》的備份檔');
  }

  const p = prepareSave(save);
  if (!p.ok) {
    if (p.status === 'newer') return fail(['這份備份來自較新的遊戲版本，請先更新遊戲再匯入。', ...p.errors], 'newer');
    return fail(p.errors);
  }
  const c = countAnts(p.save);
  return {
    ok: true,
    status: 'ok',
    errors: [],
    save: p.save,
    migrated: p.migrated,
    summary: {
      name: p.save.colony.name,
      colonyId: p.save.colonyId,
      queens: c.queens,
      workers: c.workers,
      eggs: c.eggs,
      larvae: c.larvae,
      pupae: c.pupae,
      savedAt: p.save.savedAt,
      createdAt: p.save.createdAt,
      gameVersion: p.save.gameVersion,
      formatVersion: save.formatVersion,
      exportedAt,
      hasChecksum,
    },
  };
}
