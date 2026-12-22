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
 * Pure (round 123): manifest custom_field_values → [[custom field pk, value, display_value]] in webhook shape. The manifest sends the
 * dropdown option pk in value and the shown text ("18") in display_value, exactly like the webhook; checkboxes are true / false there and
 * 'True' / '' in the webhook. null when the key is missing (unknown → the payload's fields stay).
 */
function fhCampos_(list) {
  if (!Array.isArray(list)) return null;
  return list.map(v => {
    const pk = v && (v.custom_field_pk || fhPkUri_(v.custom_field_uri));
    if (!pk) return null;
    const x = v.value && typeof v.value === 'object' ? v.display_value : v.value;
    return [Number(pk), x === true ? 'True' : x === false || x === null || x === undefined ? '' : String(x), v.display_value === null || v.display_value === undefined ? '' : String(v.display_value)];
  }).filter(Boolean);
}
/**
 * Pure (round 123): lays [[pk, value, display]] over a payload's custom_field_values. Same field pk = same entry (the n-th one when it repeats):
 * only value / display_value change, so names and prices stay the webhook's. A filled field the payload doesn't have is added (names {pk: name}).
 */
function fhPonerCampos_(cfvs, campos, names) {
  const out = (cfvs || []).slice(), usados = {};
  campos.forEach(c => {
    const pk = String(c[0]), n = usados[pk] = (usados[pk] || 0) + 1; let k = 0;
    const e = out.filter(v => String(((v && v.custom_field) || {}).pk) === pk && ++k === n)[0];
    if (e) { e.value = c[1]; e.display_value = c[2]; }
    else if (c[2] !== '') out.push({ name: (names || {})[pk] || '', value: c[1], display_value: c[2], custom_field: { pk: c[0], name: (names || {})[pk] || '' } });
  });
  return out;
}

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
  // round 123: every custom field, booking level (cf) and per customer (cfc); ops = type of the bitácora customers, so one that was added without a webhook can be created
  const cfc = {}, opsC = {};
  (mb.customers || []).forEach(c => {
    if (!c || c.pk === undefined || c.pk === null) return;
    const f = fhCampos_(c.custom_field_values), t = c.customer_type || {}, tp = t.customer_type_pk || fhPkUri_(t.customer_type_uri);
    if (f) cfc[String(c.pk)] = f;
    if (tp && isOps_(t.singular || '')) opsC[String(c.pk)] = [Number(tp), String(t.singular)];
  });
  return { cf: fhCampos_(mb.custom_field_values), cfc: cfc, ops: opsC, pk: String(mb.pk), av: fhAvOf_(mb), fecha: String(a.start_at || '').slice(0, 10), cust: cust, res: res, hl: a.headline === undefined ? null : String(a.headline || '') };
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
function fhApply_(b, ov, leidoMs, receivedMs, names) {
  if (!b || !ov || !(leidoMs > (receivedMs || 0))) return b;
  (b.customers || []).forEach(c => { const k = String(c && c.pk); if (Object.prototype.hasOwnProperty.call(ov.cust || {}, k)) c.checkin_status = ov.cust[k]; });
  // round 123: custom fields (bitácora and guest fields)
  if (ov.cfc) {
    const hay = {};
    (b.customers || []).forEach(c => { const k = String(c && c.pk); hay[k] = 1; if (ov.cfc[k]) c.custom_field_values = fhPonerCampos_(c.custom_field_values, ov.cfc[k], names); });
    Object.keys(ov.ops || {}).forEach(k => { // a bitácora customer (e.g. OPS · Regreso) that no webhook announced
      if (hay[k] || !ov.cfc[k]) return;
      (b.customers = b.customers || []).push({ pk: Number(k), checkin_status: (ov.cust || {})[k] || null, customer_type_rate: { customer_type: { pk: ov.ops[k][0], singular: ov.ops[k][1] } }, custom_field_values: fhPonerCampos_([], ov.cfc[k], names) });
    });
  }
  if (Array.isArray(ov.cf)) b.custom_field_values = fhPonerCampos_(b.custom_field_values, ov.cf, names);
  if (Array.isArray(ov.res)) {
    const names = {};
    (b.resource_uses || []).forEach(u => { const r = (u && u.resource) || {}; if (r.pk !== undefined && r.pk !== null) names[String(r.pk)] = r; });
    b.resource_uses = ov.res.map(u => ({ pk: u.pk, resource: names[String(u.resource.pk)] || u.resource, use_count: u.use_count }));
  }
  if (ov.hl !== null && ov.hl !== undefined && b.availability) b.availability.headline = ov.hl;
  if (Array.isArray(ov.crew) && b.availability) b.availability.crew_members = ov.crew; // round 108
  return b;
}

/** Pure (round 123): {custom field pk: name} from the Campos tab. */
function fhNombres_(M) { const n = {}, f = (M && M.field) || {}; Object.keys(f).forEach(k => { n[k] = f[k].nombre; }); return n; }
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
  let names = {}; try { names = fhNombres_(loadMapeos_(ss)); } catch (e) {}
  const ovs = fhOverlayLoad_(ss);
  Object.keys(ovs).forEach(pk => { const x = latest[pk]; if (!x || !x.b) return; const t = x.t instanceof Date ? x.t.getTime() : Date.parse(String(x.t)); fhApply_(x.b, ovs[pk].ov, ovs[pk].ms, isNaN(t) ? 0 : t, names); });
  return latest;
}
/** Pure (round 123): overlay → cell text. A cell holds 50,000 characters: a huge booking is stored without its custom fields (the webhook's stay). */
function fhOvTxt_(o) { const t = JSON.stringify(o); return t.length <= 49000 ? t : JSON.stringify(Object.assign({}, o, { cf: null, cfc: null, ops: null })); }
/** Writes / replaces the overlay rows of these bookings (one write). */
function fhOverlaySave_(ss, ovs, leidoIso) {
  const sh = sheet_(ss, FHL_TAB, FHL_HEADERS), last = sh.getLastRow(), byPk = {};
  ovs.forEach(o => { byPk[o.pk] = o; });
  const keep = last >= 2 ? sh.getRange(2, 1, last - 1, FHL_HEADERS.length).getValues().filter(r => r[0] !== '' && !byPk[String(r[0])]) : [];
  const rows = keep.concat(ovs.map(o => [o.pk, o.av, o.fecha, leidoIso, fhOvTxt_(o)]));
  if (last >= 2) sh.getRange(2, 1, last - 1, FHL_HEADERS.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, FHL_HEADERS.length).setNumberFormat('@').setValues(rows.map(r => r.map(String)));
}

function fhReaderOn_() {
  if (typeof fhmOn_ === 'function' && fhmOn_()) return true; // round 127: official connection
  return fhLectorOn_();
}
function fhLectorOn_() {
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

/** FH lector: the dashboard's day list → overlays with crew. */
function fhLectorLeer_(io, fecha, soloAv) {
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
  return ovs;
}

/**
 * Reads the manifest of one date, stores the overlays, patches Reservas (check-in + Recursos columns) and
 * recomputes the Salidas of that date. → {ok, reservas, cambios, salidas}. Caller holds the script lock.
 */
function fhRefrescarFecha_(ss, fecha, io, soloAv) {
  io = io || {};
  // round 127: FareHarbor's official connection first; FH lector when it fails (or has no key)
  let ovs = null; const netos = [];
  if (!io.call && typeof fhmOn_ === 'function' && fhmOn_()) {
    const t0 = Date.now();
    try { ovs = fhmLeer_(ss, fecha, soloAv, netos); fhmAnota_({ via: 'oficial', n: ovs.length, dia: !soloAv, ms: Date.now() - t0 }); }
    catch (e) {
      const m = String(e.message || e).slice(0, 200), otra = fhLectorOn_();
      fhmAnota_({ via: otra ? 'respaldo' : 'ninguna', dia: !soloAv, ms: Date.now() - t0, err: m });
      if (!otra) throw e;
    }
  }
  if (!ovs) ovs = fhLectorLeer_(io, fecha, soloAv);
  const leido = new Date(io.nowMs || Date.now());
  fhOverlaySave_(ss, ovs, leido.toISOString());
  // patch Reservas rows of these bookings and collect their availabilities
  const res = sheet_(ss, 'Reservas', RES_HEADERS), last = res.getLastRow();
  const avs = {}; let cambios = 0;
  ovs.forEach(o => { if (o.av) avs[o.av] = 1; });
  if (last >= 2 && ovs.length) {
    const M = loadMapeos_(ss), tours = loadTours_(ss), raw = sheet_(ss, 'Raw', RAW_HEADERS), byPk = {};
    ovs.forEach(o => { byPk[o.pk] = o; });
    const rows = res.getRange(2, 1, last - 1, RES_HEADERS.length).getValues();
    if (netos.length && ovs.length) { const idx = {}; rows.forEach((r, i) => { idx[String(r[0])] = i; }); try { fhmNetoGuardar_(ss, netos, rows, idx, leido.getTime()); } catch (e) { logError_(ss, 'fhmNetoGuardar_', e, ''); } } // round 129: the same reading brings the real net
    const ing = loadIngresos_(ss);
    rows.forEach((r, i) => {
      const o = byPk[String(r[0])];
      if (!o || !r[29]) return;
      let json = String(raw.getRange(Number(r[29]), 12).getValue() || '');
      if (json.indexOf('DRIVE:') === 0) json = rawDriveText_(json.slice(6));
      let b; try { b = JSON.parse(json).booking; } catch (e) { return; }
      if (!b) return;
      const ops = opsType_(b, M);
      fhApply_(b, o, leido.getTime(), 0, fhNombres_(M));
      const nuevo = r.slice(), inc = incomeCells_(b, String(r[2]), ops, ing, M); nuevo[30] = inc[0]; nuevo[31] = inc[1];
      if (!ops && ing['fee:' + r[0]] !== undefined) nuevo[RES_FEE_COL - 1] = ing['fee:' + r[0]];
      if (!ops) { const k = checkinSummary_(b, M); nuevo[33] = checkinText_(k.in, k.n); nuevo[34] = k.n ? k.ns : ''; nuevo[35] = k.det;
        // round 123: what the guest fields decide (people of a private tour, transport…)
        const p = bookingPax_(b, tours[String(r[7])], M); nuevo[14] = p.pax; nuevo[15] = p.unidades; nuevo[28] = p.alerta; nuevo[36] = camposText_(b, M);
        nuevo[RES_TR] = String(r[2]) === 'booked' && transporteMarcado_(b, M) ? 'sí' : ''; }
      nuevo[RES_REC] = bookingResText_(b, ops);
      if ([14, 15, 28, 30, 31, RES_FEE_COL - 1, 33, 34, 35, 36, RES_TR, RES_REC].some(c => String(nuevo[c]) !== String(r[c]))) { cambios++; res.getRange(i + 2, 1, 1, RES_HEADERS.length).setValues([nuevo]); }
    });
    if (ovs.length) recomputeSalidas_(ss, Object.keys(avs), tours, ing, M);
    Object.keys(avs).forEach(av => { try { finAvEncolar_(av); } catch (e) {} });
  }
  if (!soloAv) try { PropertiesService.getScriptProperties().setProperty('FHL_ULTIMA', leido.toISOString()); } catch (e) {}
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
  return { ok: true, on: fhLectorOn_(), url: url, key: !!p.getProperty('FH_READER_KEY'), ultima: p.getProperty('FHL_ULTIMA') || '' };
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
  const now = Date.now(), r = fhLecturaDia_(now);
  // round 129: the real net of the past days, outside the lock and only with time left (6 min limit)
  if (r && (r.ok || r.error) && Date.now() - now < 150000 && typeof fhmNetoPasada_ === 'function' && fhmOn_()) {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    try { r.neto = fhmNetoPasada_(ss, now); }
    catch (e) { try { logError_(ss, 'fhmNetoPasada_', esErrorTemporal_(e) ? ERROR_TEMPORAL_TXT + ': ' + String(e.message || e) : e, ''); SpreadsheetApp.flush(); } catch (e2) {} }
  }
  return r;
}
function fhLecturaDia_(now) {
  let last = ''; try { last = PropertiesService.getScriptProperties().getProperty('FHL_ULTIMA') || ''; } catch (e) { return { omitido: true }; }
  if (!fhToca_(now, last) || !fhReaderOn_()) return { omitido: true };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return { ocupado: true };
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    const r = fhRefrescarFecha_(ss, fmtDate_(new Date(now), 'yyyy-MM-dd'));
    SpreadsheetApp.flush();
    const h = new Date(now - 5 * 3600000).getUTCHours(); // round 128
    if ((h === 22 || h === 7) && typeof fhmConteo_ === 'function') { try { fhmConteo_(ss, now); } catch (e) { logError_(ss, 'fhmConteo_', esErrorTemporal_(e) ? ERROR_TEMPORAL_TXT + ': ' + String(e.message || e) : e, ''); SpreadsheetApp.flush(); } }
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

if (typeof module !== 'undefined') module.exports = Object.assign(module.exports || {}, { fhCampos_, fhPonerCampos_, fhOvTxt_, fhReaderCallMany_, fhLectorUrlOk_, fhLectorEstado, fhLectorGuardar, fhCrewPath_, fhCrewConv_, fhPkUri_, fhAvOf_, fhConv_, fhApply_, fhToca_, FHL_CI_, FHL_HEADERS });
