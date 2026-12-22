// Round 107: on-demand + scheduled reads from the FareHarbor dashboard through the separate read-only
// project "FH lector" (fh-lector/), for the things the webhook never sends: check-in / no-show,
// resources (boats) moved between bookings and the availability headline.
//
// Nothing here touches Raw. Readings go to tab "FH lecturas" (one row per booking, replaced on each read)
// and are laid over the booking payload (fhApply_) when they are NEWER than that payload.
// Mapping is by pk (customer pk, resource pk, check-in status pk): the dashboard shape is converted into the
// webhook shape the rest of the code already reads (checkinOf_, resourcesFrom_, titularDe_).
//
// Script Properties (set by the owner, never in code or the sheet): FH_READER_URL (web app URL of FH lector),
// FH_READER_KEY (= READER_KEY of FH lector). Missing → the feature is off (getData fhRead false, trigger idle).

const FHL_TAB = 'FH lecturas';
const FHL_HEADERS = ['Booking pk', 'Availability pk', 'Fecha', 'Leído', 'Datos'];
const FHL_HORAS_ = [7, 10, 13, 16, 19, 22]; // scheduled reads (Cancún hour), today's manifest
// FareHarbor check-in statuses of this company (checkin-statuses/, 19 Dec 2026); refreshed from FH lector when an unknown pk shows up
const FHL_CI_ = { '97161': { type: 'checked-in', name: 'checked in' }, '97162': { type: 'no-show', name: 'no-show' } };

/** Pure: pk at the end of a FareHarbor uri ('/api/v1/companies/x/resources/97667/' → '97667'), '' when none. */
function fhPkUri_(uri) { const m = /\/(-?\d+)\/?$/.exec(String(uri || '')); return m ? m[1] : ''; }
/** Pure: availability pk of a manifest booking. */
function fhAvOf_(mb) { const a = (mb && mb.availability) || {}; return String(a.pk || fhPkUri_(a.uri) || ''); }

/**
 * Pure: one manifest booking (dashboard shape) → overlay in webhook shape.
 * {pk, av, fecha, cust:{cpk: {type,name}|null}, res:[{pk, resource:{pk, name:''}, use_count}] | null, hl}
 * res null = the manifest carried no resource_uses key (unknown, keep the payload's).
 */
function fhConv_(mb, ciMap) {
  ciMap = ciMap || FHL_CI_;
  const a = mb.availability || {}, cust = {};
  (mb.customers || []).forEach(c => {
    if (!c || c.pk === undefined || c.pk === null) return;
    const st = c.checkin_status;
    if (!st) { cust[String(c.pk)] = null; return; }
    const k = String(st.pk || fhPkUri_(st.uri) || '');
    const m = ciMap[k];
    cust[String(c.pk)] = m ? { pk: Number(k), type: m.type, name: m.name } : { pk: Number(k), type: st.type || '', name: st.name || 'checked in' };
  });
  let res = null;
  if (Array.isArray(mb.resource_uses)) res = mb.resource_uses.map(u => {
    const rp = String(u.resource_pk || fhPkUri_(u.resource_uri) || '');
    return rp ? { pk: u.resource_use_pk || null, resource: { pk: Number(rp), name: '' }, use_count: Number(u.use_count) || 0 } : null;
  }).filter(Boolean);
  return { pk: String(mb.pk), av: fhAvOf_(mb), fecha: String(a.start_at || '').slice(0, 10), cust: cust, res: res, hl: a.headline === undefined ? null : String(a.headline || '') };
}

/** Pure (round 108): crew path of a manifest availability uri ('/api/v1/companies/x/items/274513/availabilities/-50044994/' → 'items/274513/availabilities/-50044994/crew-members/'), '' when none. */
function fhCrewPath_(uri) { const m = /\/items\/(\d+)\/availabilities\/(-?\d+)\/?$/.exec(String(uri || '')); return m ? 'items/' + m[1] + '/availabilities/' + m[2] + '/crew-members/' : ''; }
/** Pure (round 108): crew-members answer → webhook-shape availability.crew_members (role pk/short_name, user pk/name/username, note). */
function fhCrewConv_(data) {
  const l = (data && data.crew_members) || [];
  // round 112b: the dashboard sends each role / user in full only the FIRST time it appears in the answer; later repeats are
  // only {cls, uri}. Resolve them by uri (pk from the uri, names from the first full copy).
  const full = {}, uriPk = u => { const m = /\/(\d+|[^/]+)\/?$/.exec(String(u || '')); return m ? (isNaN(Number(m[1])) ? m[1] : Number(m[1])) : undefined; };
  l.forEach(m => ['role', 'user'].forEach(k => { const o = m && m[k]; if (o && o.uri && (o.short_name || o.name || o.username)) full[o.uri] = o; }));
  const res = o => o ? Object.assign({}, o.uri && full[o.uri] ? full[o.uri] : {}, o) : null;
  return l.map(m => {
    const r = res(m && m.role), u = res(m && m.user) || {}, ru = r && r.uri && full[r.uri] ? full[r.uri] : r, uu = u.uri && full[u.uri] ? full[u.uri] : u;
    const rpk = r ? (r.pk !== undefined ? r.pk : uriPk(r.uri)) : undefined;
    return { pk: m.pk, role: r ? { pk: rpk, short_name: ru.short_name || ru.unicode || '', name: ru.name || ru.unicode || ru.short_name || '' } : null,
      user: { pk: u.pk !== undefined ? u.pk : uu.pk, name: uu.name || '', username: uu.username || (typeof uriPk(u.uri) === 'string' ? uriPk(u.uri) : '') }, note: m.note || '' };
  });
}

/**
 * Pure: lay an overlay over a webhook booking payload (returns the same object, changed in place) when the reading
 * is newer than the payload (receivedMs). Customers are matched by pk; resource names are kept from the payload
 * when the same resource pk is there (else '' → the Recursos tab names it at read time).
 */
function fhApply_(b, ov, leidoMs, receivedMs) {
  if (!b || !ov || !(leidoMs > (receivedMs || 0))) return b;
  (b.customers || []).forEach(c => { const k = String(c && c.pk); if (Object.prototype.hasOwnProperty.call(ov.cust || {}, k)) c.checkin_status = ov.cust[k]; });
  if (Array.isArray(ov.res)) {
    const names = {};
    (b.resource_uses || []).forEach(u => { const r = (u && u.resource) || {}; if (r.pk !== undefined && r.pk !== null) names[String(r.pk)] = r; });
    b.resource_uses = ov.res.map(u => ({ pk: u.pk, resource: names[String(u.resource.pk)] || u.resource, use_count: u.use_count }));
  }
  if (ov.hl !== null && ov.hl !== undefined && b.availability) b.availability.headline = ov.hl;
  if (Array.isArray(ov.crew) && b.availability) b.availability.crew_members = ov.crew; // round 108
  return b;
}

/** Overlays by booking pk {pk: {ov, ms}} (empty when the tab doesn't exist). */
function fhOverlayLoad_(ss) {
  const out = {};
  try {
    const sh = sheetByName_(ss, FHL_TAB);
    if (!sh || sh.getLastRow() < 2) return out;
    sh.getRange(2, 1, sh.getLastRow() - 1, FHL_HEADERS.length).getValues().forEach(r => {
      if (r[0] === '' || !r[4]) return;
      try { const ms = r[3] instanceof Date ? r[3].getTime() : Date.parse(String(r[3])); out[String(r[0])] = { ov: JSON.parse(String(r[4])), ms: isNaN(ms) ? 0 : ms }; } catch (e) {}
    });
  } catch (e) {}
  return out;
}
/** Applies the stored overlays to a latestFromRaw_ result ({pk: {b, t, row, tc}}); t = Raw 'Recibido'. */
function fhOverlayLatest_(ss, latest) {
  const ovs = fhOverlayLoad_(ss);
  Object.keys(ovs).forEach(pk => { const x = latest[pk]; if (!x || !x.b) return; const t = x.t instanceof Date ? x.t.getTime() : Date.parse(String(x.t)); fhApply_(x.b, ovs[pk].ov, ovs[pk].ms, isNaN(t) ? 0 : t); });
  return latest;
}
/** Writes / replaces the overlay rows of these bookings (one write). */
function fhOverlaySave_(ss, ovs, leidoIso) {
  const sh = sheet_(ss, FHL_TAB, FHL_HEADERS), last = sh.getLastRow(), byPk = {};
  ovs.forEach(o => { byPk[o.pk] = o; });
  const keep = last >= 2 ? sh.getRange(2, 1, last - 1, FHL_HEADERS.length).getValues().filter(r => r[0] !== '' && !byPk[String(r[0])]) : [];
  const rows = keep.concat(ovs.map(o => [o.pk, o.av, o.fecha, leidoIso, JSON.stringify(o)]));
  if (last >= 2) sh.getRange(2, 1, last - 1, FHL_HEADERS.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, FHL_HEADERS.length).setNumberFormat('@').setValues(rows.map(r => r.map(String)));
}

function fhReaderOn_() {
  try { const p = PropertiesService.getScriptProperties(); return !!(p.getProperty('FH_READER_URL') && p.getProperty('FH_READER_KEY')); } catch (e) { return false; }
}
/** One read through FH lector → data (throws a Spanish message on failure). */
function fhReaderCall_(path) {
  const p = PropertiesService.getScriptProperties(), url = p.getProperty('FH_READER_URL'), key = p.getProperty('FH_READER_KEY');
  if (!url || !key) throw new Error('La lectura de FareHarbor no está configurada');
  const r = UrlFetchApp.fetch(url, { method: 'post', contentType: 'text/plain', payload: JSON.stringify({ key: key, path: path }), muteHttpExceptions: true, followRedirects: true });
  let j = null; try { j = JSON.parse(r.getContentText()); } catch (e) {}
  if (!j || !j.ok) throw new Error('FareHarbor no respondió (' + (j && j.error ? j.error : r.getResponseCode()) + ')');
  return j.data;
}

/** Round 110: several reader calls at once (UrlFetchApp.fetchAll) → [data | null] in the same order (null = that read failed). */
function fhReaderCallMany_(paths) {
  if (!paths.length) return [];
  const p = PropertiesService.getScriptProperties(), url = p.getProperty('FH_READER_URL'), key = p.getProperty('FH_READER_KEY');
  if (!url || !key) throw new Error('La lectura de FareHarbor no está configurada');
  const rs = UrlFetchApp.fetchAll(paths.map(path => ({ url: url, method: 'post', contentType: 'text/plain', payload: JSON.stringify({ key: key, path: path }), muteHttpExceptions: true, followRedirects: true })));
  return rs.map(r => { let j = null; try { j = JSON.parse(r.getContentText()); } catch (e) {} return j && j.ok ? j.data : null; });
}

/**
 * Reads the manifest of one date, stores the overlays, patches Reservas (check-in + Recursos columns) and
 * recomputes the Salidas of that date. → {ok, reservas, cambios, salidas}. Caller holds the script lock.
 */
function fhRefrescarFecha_(ss, fecha, io, soloAv) {
  io = io || {};
  const call = io.call || fhReaderCall_;
  const many = io.callMany || (io.call ? (ps => ps.map(x => { try { return call(x); } catch (e) { return null; } })) : fhReaderCallMany_);
  const data = call('manifest/v2/availabilities/date/' + fecha + '/');
  // round 110: the app's Actualizar refreshes only ITS departure (soloAv); the scheduled read does the whole day
  const bks = ((data && data.bookings) || []).filter(mb => !soloAv || fhAvOf_(mb) === String(soloAv));
  const ovs = bks.map(mb => fhConv_(mb, FHL_CI_)).filter(o => o.pk && o.pk !== 'undefined');
  // round 108: crew per availability (one read each; a failed read = crew unknown, the payload's stays)
  const crewBy = {};
  bks.forEach(mb => { const av = fhAvOf_(mb), path = fhCrewPath_((mb.availability || {}).uri); if (av && path && !(av in crewBy)) crewBy[av] = path; });
  const avList = Object.keys(crewBy), crewData = many(avList.map(av => crewBy[av])); // round 110: all crews at once
  avList.forEach((av, i) => { try { crewBy[av] = crewData[i] ? fhCrewConv_(crewData[i]) : null; } catch (e) { crewBy[av] = null; } });
  ovs.forEach(o => { o.crew = Array.isArray(crewBy[o.av]) ? crewBy[o.av] : null; });
  const leido = new Date(io.nowMs || Date.now());
  fhOverlaySave_(ss, ovs, leido.toISOString());
  // patch Reservas rows of these bookings and collect their availabilities
  const res = sheet_(ss, 'Reservas', RES_HEADERS), last = res.getLastRow();
  const avs = {}; let cambios = 0;
  ovs.forEach(o => { if (o.av) avs[o.av] = 1; });
  if (last >= 2 && ovs.length) {
    const M = loadMapeos_(ss), raw = sheet_(ss, 'Raw', RAW_HEADERS), byPk = {};
    ovs.forEach(o => { byPk[o.pk] = o; });
    const rows = res.getRange(2, 1, last - 1, RES_HEADERS.length).getValues();
    rows.forEach((r, i) => {
      const o = byPk[String(r[0])];
      if (!o || !r[29]) return;
      let json = String(raw.getRange(Number(r[29]), 12).getValue() || '');
      if (json.indexOf('DRIVE:') === 0) json = rawDriveText_(json.slice(6));
      let b; try { b = JSON.parse(json).booking; } catch (e) { return; }
      if (!b) return;
      const ops = opsType_(b, M);
      fhApply_(b, o, leido.getTime(), 0);
      const nuevo = r.slice();
      if (!ops) { const k = checkinSummary_(b, M); nuevo[33] = checkinText_(k.in, k.n); nuevo[34] = k.n ? k.ns : ''; nuevo[35] = k.det; }
      nuevo[RES_REC] = bookingResText_(b, ops);
      if ([33, 34, 35, RES_REC].some(c => String(nuevo[c]) !== String(r[c]))) { cambios++; res.getRange(i + 2, 1, 1, RES_HEADERS.length).setValues([nuevo]); }
    });
    if (ovs.length) recomputeSalidas_(ss, Object.keys(avs), loadTours_(ss), loadIngresos_(ss), M);
    Object.keys(avs).forEach(av => { try { finAvEncolar_(av); } catch (e) {} });
  }
  try { PropertiesService.getScriptProperties().setProperty('FHL_ULTIMA', leido.toISOString()); } catch (e) {}
  bumpDataVer_();
  return { ok: true, reservas: ovs.length, cambios: cambios, salidas: Object.keys(avs).length };
}

/** API (any logged-in user): "Cambió en FareHarbor · actualizar" → reads that date now. */
function fhActualizar(pin, fecha, av) {
  auth_(pin);
  if (!fhReaderOn_()) return { ok: false, error: 'La lectura de FareHarbor no está configurada' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) throw new Error('Fecha inválida');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, ocupado: true };
  try { const r = fhRefrescarFecha_(SpreadsheetApp.getActiveSpreadsheet(), String(fecha), null, av ? String(av) : ''); SpreadsheetApp.flush(); return r; }
  finally { lock.releaseLock(); }
}

/**
 * Round 108: the reader URL / key are saved from the app (Configuración avanzada, owner + code) because the Apps Script
 * editor only lets you add 50 Script Properties by hand. Stored in Script Properties by code; the key is never sent back.
 */
function fhLectorUrlOk_(url) { return /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]{20,}\/exec$/.test(String(url || '').trim()); }
function fhLectorEstado(pin, token) {
  cfgTokenOk_(pin, token);
  const p = PropertiesService.getScriptProperties(), url = p.getProperty('FH_READER_URL') || '';
  return { ok: true, on: fhReaderOn_(), url: url, key: !!p.getProperty('FH_READER_KEY'), ultima: p.getProperty('FHL_ULTIMA') || '' };
}
/** Save (or clear with both empty) and test with one read. key '' on edit = keep the stored key. */
function fhLectorGuardar(pin, token, url, key) {
  const u = cfgTokenOk_(pin, token), p = PropertiesService.getScriptProperties();
  url = String(url || '').trim(); key = String(key || '').trim();
  if (!url && !key) {
    p.deleteProperty('FH_READER_URL'); p.deleteProperty('FH_READER_KEY');
    try { cfgLog_(ss_(), u, 'lector', 'FH lector', 'Lectura de FareHarbor', 'estado', 'activa', 'apagada'); } catch (e) {}
    bumpDataVer_();
    return { ok: true, on: false };
  }
  if (!fhLectorUrlOk_(url)) throw new Error('La dirección debe ser la del web app de FH lector (https://script.google.com/macros/s/…/exec)');
  if (key && key.length < 16) throw new Error('La clave debe tener al menos 16 caracteres');
  if (!key && !p.getProperty('FH_READER_KEY')) throw new Error('Falta la clave');
  const antes = p.getProperty('FH_READER_URL') || '';
  p.setProperty('FH_READER_URL', url);
  if (key) p.setProperty('FH_READER_KEY', key);
  try { cfgLog_(ss_(), u, 'lector', 'FH lector', 'Lectura de FareHarbor', 'dirección' + (key ? ' y clave' : ''), antes, url); } catch (e) {}
  bumpDataVer_();
  let prueba = '';
  try { fhReaderCall_('manifest/v2/availabilities/date/' + fmtDate_(new Date(), 'yyyy-MM-dd') + '/'); } catch (e) { prueba = String(e.message || e); }
  return { ok: true, on: true, prueba: prueba };
}

/** Pure: does a scheduled read run at this instant? (hourly trigger; acts only at FHL_HORAS_ Cancún, first 59 min) */
function fhToca_(ms, lastIso) {
  const h = new Date(ms - 5 * 3600000).getUTCHours();
  if (FHL_HORAS_.indexOf(h) < 0) return false;
  const l = Date.parse(lastIso || '');
  return isNaN(l) || ms - l > 50 * 60000;
}
/** Hourly time trigger (installed by migrateFhLectorTrigger_): reads today's manifest at 07, 10, 13, 16, 19, 22 h. */
function fhLecturaProgramada() {
  const now = Date.now();
  let last = ''; try { last = PropertiesService.getScriptProperties().getProperty('FHL_ULTIMA') || ''; } catch (e) { return { omitido: true }; }
  if (!fhToca_(now, last) || !fhReaderOn_()) return { omitido: true };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ocupado: true };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    const r = fhRefrescarFecha_(ss, fmtDate_(new Date(now), 'yyyy-MM-dd'));
    SpreadsheetApp.flush();
    return r;
  } catch (e) {
    try { logError_(ss, 'fhLecturaProgramada', esErrorTemporal_(e) ? ERROR_TEMPORAL_TXT + ': ' + String(e.message || e) : e, ''); SpreadsheetApp.flush(); } catch (e2) {}
    return { error: true };
  } finally { lock.releaseLock(); }
}
/** One-time (guard MIG_R107_FHTRG): hourly trigger for fhLecturaProgramada, only once FH_READER_URL is set. */
function migrateFhLectorTrigger_(ss) {
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('MIG_R107_FHTRG') === '1' || !fhReaderOn_() || typeof ScriptApp === 'undefined') return { hecho: false };
  try {
    ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'fhLecturaProgramada').forEach(t => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger('fhLecturaProgramada').timeBased().everyHours(1).create();
    p.setProperty('MIG_R107_FHTRG', '1');
    return { hecho: true };
  } catch (e) {
    if (!p.getProperty('MIG_R107_FHTRG_ERR')) { p.setProperty('MIG_R107_FHTRG_ERR', '1'); logError_(ss, 'migrateFhLectorTrigger_', e, ''); }
    return { error: true };
  }
}

/**
 * Round 122, one time (guard MIG_R122_FC set BEFORE reading): how does the dashboard send custom fields? Reads the 3 bitácora bookings of
 * 22 Dec 09:30 (-66234931 Bacalar Lagoon Boat Tour) through FH lector and writes their raw answer to tab "FH prueba campos".
 * Only those bitácora bookings are stored (contact = boat name), never a guest's. Nothing else reads the tab; delete both once the overlay is built.
 */
const FHC_AV = '-66234931', FHC_BKS = ['397893436', '397893677', '397893819'], FHC_TAB = 'FH prueba campos';
/** Pure: the booking objects with one of these pks anywhere in an answer. */
function fhcBuscar_(data, pks) {
  const out = [], ver = (o, n) => { if (!o || typeof o !== 'object' || n > 6) return; if (!Array.isArray(o) && pks.indexOf(String(o.pk)) >= 0 && (o.customers || o.availability || o.uuid)) { out.push(o); return; } Object.keys(o).forEach(k => ver(o[k], n + 1)); };
  ver(data, 0); return out;
}
function fhPruebaCampos20261222_(ss, io) {
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('MIG_R122_FC') === '1' || !fhReaderOn_()) return { skipped: true };
  if (RUN_T0_ && Date.now() - RUN_T0_ > 40000) return { aplazado: true };
  p.setProperty('MIG_R122_FC', '1');
  const call = (io && io.call) || fhReaderCall_, rows = [], uuids = {};
  const leer = path => {
    try {
      const bs = fhcBuscar_(call(path), FHC_BKS);
      if (!bs.length) rows.push([path, '', 'sin la reserva', '']);
      bs.forEach(b => { if (b.uuid) uuids[b.uuid] = 1; const j = JSON.stringify(b); for (let i = 0, n = 1; i < j.length; i += 45000, n++) rows.push([path, String(b.pk), 'parte ' + n, j.slice(i, i + 45000)]); });
    } catch (e) { rows.push([path, '', 'error', String(e && e.message || e).slice(0, 300)]); }
  };
  leer('manifest/v2/availabilities/date/2026-12-22/');
  leer('availabilities/' + FHC_AV + '/bookings/');
  leer('bookings/' + FHC_BKS[0] + '/');
  Object.keys(uuids).slice(0, 1).forEach(u => leer('bookings/' + u + '/'));
  const sh = sheet_(ss, FHC_TAB, ['Ruta', 'Booking pk', 'Parte', 'JSON']);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, 4).setNumberFormat('@').setValues(rows);
  return { rows: rows.length };
}

if (typeof module !== 'undefined') module.exports = Object.assign(module.exports || {}, { fhcBuscar_, fhPruebaCampos20261222_, fhReaderCallMany_, fhLectorUrlOk_, fhLectorEstado, fhLectorGuardar, fhCrewPath_, fhCrewConv_, fhPkUri_, fhAvOf_, fhConv_, fhApply_, fhToca_, FHL_CI_, FHL_HEADERS });
