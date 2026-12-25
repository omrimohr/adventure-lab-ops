/**
 * Round 145: daily backup of the DB spreadsheet + tabs that lost their header row.
 * One copy per Cancún day (first complete 15-min run after 06:00) in the Drive folder RESP_FOLDER_, native Google Sheets files (~4 MB each).
 * Kept: the last RESP_DIAS_ days + the first copy of each month (RESP_MESES_). Only files of that folder with the exact name pattern are ever trashed.
 */
const RESP_FOLDER_ = 'Adventure Lab Ops – Respaldos', RESP_PRE_ = 'Ops DB ', RESP_DIAS_ = 30, RESP_MESES_ = 12, RESP_TRIES_ = 3, RESP_ATRASO_H_ = 48;
const respDia_ = ms => new Date(ms - 5 * 3600000).toISOString().slice(0, 10); // Cancún = fixed UTC-5
/** Pure: BK_ULT text → {ok: ISO of the last good copy | '', dia: day of the last try, n: tries that day, err} */
function respaldoUlt_(txt) {
  let o = null; try { o = JSON.parse(txt || ''); } catch (e) {}
  o = o && typeof o === 'object' ? o : {};
  return { ok: String(o.ok || ''), dia: String(o.dia || ''), n: Number(o.n) || 0, err: String(o.err || '') };
}
/** Pure: is a copy due now? (none today, tries left) */
function respaldoToca_(u, nowMs) {
  const hoy = respDia_(nowMs);
  if (u.ok && respDia_(Date.parse(u.ok)) === hoy) return false;
  return !(u.dia === hoy && u.n >= RESP_TRIES_);
}
/** Pure: names in the folder → names to trash. Anything that is not exactly "Ops DB yyyy-MM-dd" is left alone. */
function respaldoBorrar_(names, hoy) {
  const re = new RegExp('^' + RESP_PRE_ + '(\\d{4}-\\d{2}-\\d{2})$'), dias = [];
  (names || []).forEach(n => { const m = re.exec(n); if (m && dias.indexOf(m[1]) < 0) dias.push(m[1]); });
  dias.sort();
  const t = Date.parse(hoy + 'T12:00:00Z'), lim = new Date(t - RESP_DIAS_ * 86400000).toISOString().slice(0, 10);
  const d0 = new Date(t); d0.setUTCDate(1); d0.setUTCMonth(d0.getUTCMonth() - RESP_MESES_); const limM = d0.toISOString().slice(0, 7), prim = {};
  dias.forEach(d => { const m = d.slice(0, 7); if (!prim[m]) prim[m] = d; });
  return dias.filter(d => d < lim && !(prim[d.slice(0, 7)] === d && d.slice(0, 7) >= limM)).map(d => RESP_PRE_ + d);
}
/** Pure: admin warning when there has been no good copy for 2 days (nothing before the first try) */
function respaldoAviso_(txt, nowMs) {
  const u = respaldoUlt_(txt); if (!u.ok && !u.err) return null;
  const h = u.ok ? (nowMs - Date.parse(u.ok)) / 3600000 : Infinity;
  if (h <= RESP_ATRASO_H_) return null;
  return { nivel: 'warn', tipo: 'recalculo', rol: 'admin', texto: u.ok ? 'Sin respaldo de los datos desde hace ' + Math.floor(h / 24) + ' días' : 'No se pudo hacer el respaldo de los datos' };
}
/** From rebuildFinanzas (complete runs only). Never throws. */
function respaldoTick_(ss, t0, nowMs) {
  const props = PropertiesService.getScriptProperties(), u = respaldoUlt_(props.getProperty('BK_ULT'));
  if (!respaldoToca_(u, nowMs) || nowMs - t0 > 120000) return { omitido: true };
  const hoy = respDia_(nowMs), n = u.dia === hoy ? u.n + 1 : 1;
  props.setProperty('BK_ULT', JSON.stringify({ ok: u.ok, dia: hoy, n: n, err: 'sin terminar' })); // counted before copying: a run killed by Google cannot repeat for ever
  try {
    SpreadsheetApp.flush();
    const it = DriveApp.getFoldersByName(RESP_FOLDER_), folder = it.hasNext() ? it.next() : DriveApp.createFolder(RESP_FOLDER_), name = RESP_PRE_ + hoy;
    if (!folder.getFilesByName(name).hasNext()) DriveApp.getFileById(ss.getId()).makeCopy(name, folder);
    props.setProperty('BK_ULT', JSON.stringify({ ok: new Date(nowMs).toISOString(), dia: hoy, n: n, err: '' }));
    const files = {}, fi = folder.getFiles(); while (fi.hasNext()) { const f = fi.next(); (files[f.getName()] = files[f.getName()] || []).push(f); }
    const out = respaldoBorrar_(Object.keys(files), hoy); out.forEach(k => files[k].forEach(f => f.setTrashed(true)));
    return { ok: true, name: name, borrados: out.length };
  } catch (e) {
    try { props.setProperty('BK_ULT', JSON.stringify({ ok: u.ok, dia: hoy, n: n, err: String((e && e.message) || e).slice(0, 200) })); if (n >= RESP_TRIES_) logError_(ss, 'respaldo', e, ''); } catch (e2) {}
    return { ok: false };
  }
}
/** One tab: header missing → empty first row = written there; data in the first row = a row is inserted above it. → '' | 'escrita' | 'insertada' */
function cabeceraFalta_(ss, name, headers) {
  const sh = sheetByName_(ss, name); if (!sh || sh.getLastRow() < 1) return '';
  const r1 = sh.getRange(1, 1, 1, headers.length).getValues()[0];
  if (String(r1[0]) === headers[0]) return '';
  const vacia = r1.every(v => v === '' || v === null);
  if (!vacia) {
    sh.insertRowsBefore(1, 1);
    r1.forEach((v, i) => { if (v !== '' && v === headers[i]) sh.getRange(2, i + 1).setValue(''); }); // header cells written later on top of the first data row
  }
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold'); sh.setFrozenRows(1);
  return vacia ? 'escrita' : 'insertada';
}
/** One time (guard MIG_R145_CAB): Incidencias, Rentas externas, Estimados. The first incident was hidden, so FareHarbor's one was created twice: the hidden copy is annulled. */
function cabecerasR145_(ss) {
  const props = PropertiesService.getScriptProperties(); if (props.getProperty('MIG_R145_CAB')) return null;
  const lock = LockService.getScriptLock(), had = lock.hasLock(); if (!had && !lock.tryLock(10000)) return null;
  try {
    const r = { inc: cabeceraFalta_(ss, INC_TAB, INC_HEADERS), ren: cabeceraFalta_(ss, RENTAS_TAB, RENTAS_HEADERS), est: cabeceraFalta_(ss, EST_TAB, EST_HEADERS) };
    if (r.inc === 'insertada') {
      const sh = sheetByName_(ss, INC_TAB), rows = sh.getRange(2, 1, sh.getLastRow() - 1, INC_HEADERS.length).getValues(), ref = String(rows[0][17] || '');
      if (ref && rows.slice(1).some(x => String(x[17] || '') === ref)) sh.getRange(2, 16, 1, 2).setValues([['sí', 'Duplicada (faltaba la cabecera de la hoja)']]);
    }
    SpreadsheetApp.flush(); if (r.inc || r.ren || r.est) bumpDataVer_();
    props.setProperty('MIG_R145_CAB', '1'); return r;
  } finally { if (!had) { try { lock.releaseLock(); } catch (e) {} } }
}
if (typeof module !== 'undefined') Object.assign(module.exports, { respaldoUlt_, respaldoToca_, respaldoBorrar_, respaldoAviso_, respaldoTick_, cabeceraFalta_, cabecerasR145_, respDia_ });
