// Rounds 126 / 127: FareHarbor's official AI connection (MCP) from our own server, without Claude. READ ONLY: only the tools in
// FHM_TOOLS_ can ever be called. Actualizar and the scheduled readings use it first (fhmLeer_); FH lector is the fallback.
// The access key (Bearer Token, created by the owner on FareHarbor's setup page) lives in Script Property FH_MCP_KEY; it is
// never returned to the app, written to a sheet or put in an error text.
const FHM_URL_ = 'https://mcp.fareharbor.com/mcp';
const FHM_TOOLS_ = { query_manifest_insights: 1, query_bookings_get: 1, list_availability_crew: 1, get_availability_crew_assignment: 1, query_daily_booking: 1 };
const FHM_TAB_ = 'Prueba conexión FH', FHM_HEADERS_ = ['Fecha', 'Paso', 'Resultado', 'Detalle', 'ms'];

/** Pure: the JSON-RPC message with this id from a plain JSON or an event-stream (SSE) body; null when there is none. */
function fhmParse_(body, id) {
  const t = String(body || ''), pick = o => (Array.isArray(o) ? o : [o]).filter(m => m && m.id === id && (m.result || m.error))[0] || null;
  try { return pick(JSON.parse(t)); } catch (e) {}
  const ev = t.replace(/\r/g, '').split('\n\n');
  for (let i = 0; i < ev.length; i++) {
    const d = ev[i].split('\n').filter(l => l.indexOf('data:') === 0).map(l => l.slice(5).replace(/^ /, '')).join('\n');
    if (!d) continue;
    try { const m = pick(JSON.parse(d)); if (m) return m; } catch (e) {}
  }
  return null;
}
/** Pure: data of a tools/call result (structured, else the first text block that is JSON; FareHarbor adds notices as extra blocks). */
function fhmData_(result) {
  const c = (result && result.content) || [], txt = c.map(x => String((x && x.text) || ''));
  if (result && result.isError) throw new Error(txt.join(' ').slice(0, 200) || 'error de FareHarbor');
  for (let i = 0; i < txt.length; i++) { try { const o = JSON.parse(txt[i]); if (o && typeof o === 'object') return o; } catch (e) {} }
  if (result && result.structuredContent) return result.structuredContent;
  throw new Error('respuesta sin datos');
}
/** Pure: FareHarbor sends each object in full once and later only {cls, uri} → {uri: fullest copy}. */
function fhmIndex_(o, F) {
  F = F || {};
  if (Array.isArray(o)) o.forEach(v => fhmIndex_(v, F));
  else if (o && typeof o === 'object') {
    if (o.uri && Object.keys(o).length > Object.keys(F[o.uri] || {}).length) F[o.uri] = o;
    Object.keys(o).forEach(k => { if (o[k] && typeof o[k] === 'object') fhmIndex_(o[k], F); });
  }
  return F;
}
/** Pure: what the app needs of one booking: check-in, boats ({pk: [name, n]}) and fields [[field pk, name, shown value]] (no guest data). */
function fhmBooking_(b) {
  const F = fhmIndex_(b), full = o => (o && F[o.uri]) || o || {}, out = { pk: String(b.pk), n: 0, ci: 0, ns: 0, res: {}, campos: [] };
  const campo = v => { const cf = full(full(v.custom_field_instance).custom_field), pk = cf.pk || fhPkUri_(cf.uri); out.campos.push([String(pk || ''), String(cf.name || cf.unicode || ''), String(v.display_value === null || v.display_value === undefined ? '' : v.display_value)]); };
  (b.custom_field_values || []).forEach(campo);
  (b.customers || []).forEach(c => {
    out.n++;
    const k = c.checkin_status ? String(c.checkin_status.pk || fhPkUri_(c.checkin_status.uri)) : '';
    if (k === '97162') out.ns++; else if (k) out.ci++;
    (c.custom_field_values || []).forEach(campo);
  });
  const uses = (b.resource_uses || []).concat(b.booking_level_resource_uses || []), seen = {};
  uses.forEach(x => {
    const u = full(x), r = full(u.resource || full(u.resource_requirement).resource), pk = String(r.pk || fhPkUri_(r.uri) || ''), id = x.uri || u.uri;
    if (!pk || (id && seen[id])) return; seen[id] = 1;
    out.res[pk] = [r.name || r.unicode || '', ((out.res[pk] || [])[1] || 0) + (Number(u.use_count) || 0)];
  });
  return out;
}
/** Pure (round 127): one full booking → the same overlay fhConv_ makes from the dashboard's day list. */
function fhmConv_(b) {
  const F = fhmIndex_(b), full = o => (o && F[o.uri]) || o || {}, a = full(b.availability), seen = {};
  const campo = v => { const cf = full(full(v.custom_field_instance).custom_field); return { custom_field_pk: cf.pk, custom_field_uri: cf.uri, value: v.value, display_value: v.display_value }; };
  const uses = (b.resource_uses || []).concat(b.booking_level_resource_uses || []).map(full).filter(u => { const k = u.uri || u.pk; if (!k || seen[k]) return false; seen[k] = 1; return true; });
  return fhConv_({ pk: b.pk, availability: { pk: a.pk, uri: a.uri, start_at: a.start_at, headline: a.headline },
    custom_field_values: Array.isArray(b.custom_field_values) ? b.custom_field_values.map(campo) : undefined,
    customers: (b.customers || []).map(c => {
      const t = full(full(full(c.customer_type_rate).customer_prototype).customer_type);
      return { pk: c.pk, checkin_status: c.checkin_status || null, custom_field_values: Array.isArray(c.custom_field_values) ? c.custom_field_values.map(campo) : undefined, customer_type: { customer_type_pk: t.pk, customer_type_uri: t.uri, singular: t.singular || c.name || '' } };
    }),
    resource_uses: Array.isArray(b.resource_uses) ? uses.map(u => { const r = full(u.resource || full(u.resource_requirement).resource); return { resource_use_pk: u.pk, resource_pk: r.pk, resource_uri: r.uri, use_count: u.use_count }; }) : undefined }, FHL_CI_);
}
/** Pure: Reservas rows → the active bookings of a day (or one departure): [{pk, av, item}] */
function fhmPedir_(resRows, fecha, soloAv) {
  return resRows.filter(r => String(r[2]) === 'booked' && ymd_(r[9]) === fecha && (!soloAv || String(r[6]) === String(soloAv))).map(r => ({ pk: String(r[0]), av: String(r[6]), item: String(r[7]) }));
}
/** Pure: the day's departure with the most bookings (at most max). {av, item, nombre, hora, pks} | null */
function fhmElegir_(salRows, resRows, fecha, max) {
  const by = {};
  resRows.forEach(r => { if (String(r[2]) === 'booked') (by[String(r[6])] = by[String(r[6])] || []).push(String(r[0])); });
  return salRows.filter(s => ymd_(s[4]) === fecha && by[String(s[0])]).map(s => ({ av: String(s[0]), item: String(s[1]), nombre: String(s[2]), hora: hhmmCell_(s[5]), pks: by[String(s[0])] }))
    .filter(x => x.pks.length <= max).sort((a, b) => b.pks.length - a.pks.length)[0] || null;
}

function fhmReq_(key, ses, msg) {
  const h = { Authorization: 'Bearer ' + key, Accept: 'application/json, text/event-stream' };
  if (ses.id) h['Mcp-Session-Id'] = ses.id;
  if (ses.ver) h['MCP-Protocol-Version'] = ses.ver;
  return { url: FHM_URL_, method: 'post', contentType: 'application/json', headers: h, payload: JSON.stringify(msg), muteHttpExceptions: true, followRedirects: false };
}
function fhmErr_(r) {
  const c = r.getResponseCode();
  return new Error(c === 401 || c === 403 ? 'FareHarbor no aceptó la clave (' + c + ')' : c === 429 ? 'FareHarbor pide esperar: demasiadas lecturas (429)' : 'FareHarbor no respondió bien (' + c + ')');
}
function fhmOut_(r, id) {
  if (r.getResponseCode() !== 200) throw fhmErr_(r);
  const m = fhmParse_(r.getContentText(), id);
  if (!m) throw new Error('respuesta que no se entiende');
  if (m.error) throw new Error(String(m.error.message || 'error').slice(0, 200));
  return m.result;
}
function fhmCall_(id, name, args) {
  if (!FHM_TOOLS_[name]) throw new Error('Herramienta no permitida');
  return { jsonrpc: '2.0', id: id, method: 'tools/call', params: { name: name, arguments: args } };
}

/** Opens the connection with the stored key → {key, ses}. */
function fhmAbrir_() {
  const key = PropertiesService.getScriptProperties().getProperty('FH_MCP_KEY'), ses = {};
  if (!key) throw new Error('Falta la clave de la conexión oficial');
  const r = UrlFetchApp.fetch(FHM_URL_, fhmReq_(key, ses, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'adventure-lab-ops', version: '1' } } }));
  const o = fhmOut_(r, 1), h = r.getHeaders() || {};
  Object.keys(h).forEach(k => { if (k.toLowerCase() === 'mcp-session-id') ses.id = String(h[k]); });
  ses.ver = o.protocolVersion || '';
  UrlFetchApp.fetch(FHM_URL_, fhmReq_(key, ses, { jsonrpc: '2.0', method: 'notifications/initialized' }));
  return { key: key, ses: ses };
}
/** Several reads, FHM_LOTE_ at a time; fn(i, data) per answer. Failed ones are tried once more. → text of the last failure ('' = all read) */
const FHM_LOTE_ = 10;
function fhmMuchos_(con, calls, fn) {
  let faltan = calls.map((c, i) => i), err = '';
  for (let v = 0; v < 2 && faltan.length; v++) {
    if (v) Utilities.sleep(1500);
    const mal = []; err = '';
    for (let k = 0; k < faltan.length; k += FHM_LOTE_) {
      const ix = faltan.slice(k, k + FHM_LOTE_);
      const rs = UrlFetchApp.fetchAll(ix.map(i => fhmReq_(con.key, con.ses, fhmCall_(10 + i, calls[i][0], calls[i][1]))));
      rs.forEach((r, j) => { try { fn(ix[j], fhmData_(fhmOut_(r, 10 + ix[j]))); } catch (e) { mal.push(ix[j]); err = String(e.message || e); } });
    }
    faltan = mal;
  }
  return faltan.length ? err : '';
}
/** Round 127: overlays (with crew) of a day or one departure through the official connection. Throws when anything is missing. */
function fhmLeer_(ss, fecha, soloAv, netos) {
  const ped = fhmPedir_(readTab_(ss, 'Reservas', RES_HEADERS), fecha, soloAv);
  if (!ped.length) return [];
  const con = fhmAbrir_(), ovs = [];
  const e1 = fhmMuchos_(con, ped.map(x => ['query_bookings_get', { booking_id: x.pk }]), (i, d) => {
    if (!d.booking || String(d.booking.pk) !== ped[i].pk) throw new Error('reserva sin datos');
    if (netos) netos.push(fhmNeto_(d.booking));
    if (!d.booking.is_cancelled) ovs.push(fhmConv_(d.booking));
  });
  if (e1) throw new Error(e1);
  const avs = {}; ped.forEach(x => { avs[x.av] = x.item; });
  const lista = Object.keys(avs), crew = {}, uno = [];
  const arg = av => ({ item_pk: Number(avs[av]), availability_pk: Number(av) });
  const e2 = fhmMuchos_(con, lista.map(av => ['list_availability_crew', arg(av)]), (i, d) => {
    if (!Array.isArray(d.crew_assignments)) throw new Error('tripulación sin datos');
    crew[lista[i]] = d.crew_assignments;
    // the list only fills role / user the FIRST time each appears (repeats come as null): read those members one by one
    d.crew_assignments.forEach((m, k) => { if (!m.role || !m.user) uno.push([lista[i], k, m.pk]); });
  });
  if (e2) throw new Error(e2);
  const e3 = fhmMuchos_(con, uno.map(u => ['get_availability_crew_assignment', Object.assign(arg(u[0]), { crew_member_pk: u[2] })]), (i, d) => {
    if (!d.crew_assignment) throw new Error('tripulación sin datos');
    crew[uno[i][0]][uno[i][1]] = d.crew_assignment;
  });
  if (e3) throw new Error(e3);
  ovs.forEach(o => { o.crew = crew[o.av] ? fhCrewConv_({ crew_members: crew[o.av] }) : null; });
  return ovs;
}
// ---------- round 129: the real Ingreso neto from FareHarbor (replaces Comercial's report) ----------
const FHM_NETO_DIAS_ = 30, FHM_NETO_MAX_ = 60, FHM_NETO_INI_ = '2026-11-01';
/** Pure: one full booking → {pk, net, fee} (MXN, net after the fee, IVA included as FareHarbor gives it); net null = nothing to use yet (unpaid direct booking: FareHarbor says 0). */
function fhmNeto_(b) {
  const n = v => Number(String(v === undefined || v === null ? '' : v).replace(/,/g, '')) || 0, rc = b.receipt || {}, net = b.net_charter_revenue;
  const hay = typeof net === 'number' && isFinite(net) && (net !== 0 || n(rc.gross) > 0);
  return { pk: String(b.pk), net: hay ? Math.round(net) / 100 : null, fee: Math.abs(n(rc.processing_fee)) };
}
/** Appends to Ingresos the real numbers that are new or changed. rv = Reservas rows, idx = {pk: i}. → pks written */
function fhmNetoGuardar_(ss, netos, rv, idx, nowMs) {
  const sh = sheet_(ss, 'Ingresos', ING_HEADERS), ing = loadIngresos_(ss), rows = [];
  netos.forEach(x => {
    const r = rv[idx[x.pk]];
    if (x.net === null || !r || r[13] || r[RES_SG] === 'sí') return; // bitácora and Santiago are never income
    if (r[3] !== 'sí' && !(String(r[2]) === 'cancelled' && Number(r[RES_KEPT]) > 0)) return;
    const k = montosKey_(montosDeFila_(r));
    if (ing[x.pk] === x.net && Number(ing['fee:' + x.pk] || 0) === x.fee && ing['k:' + x.pk] === k) return;
    rows.push([Number(x.pk), x.net, r[9], 'FareHarbor', new Date(nowMs), '', x.fee, k]);
  });
  if (rows.length) { ingHeaders_(sh); sh.getRange(sh.getLastRow() + 1, 1, rows.length, ING_HEADERS.length).setValues(rows); }
  return rows.map(r => String(r[0]));
}
/** Pure: day list of FareHarbor's daily report → {date: signature of its money} */
function fhmFirmas_(rows) {
  const o = {}; rows.forEach(r => { o[String(r.availability_start_date)] = [r.booking_count, r.net_transaction_after_affiliate_invoices, r.processing_fee_amount, r.total_tax].map(x => String(x === undefined ? '' : x).replace(/[,.]/g, '')).join('/'); }); return o;
}
/**
 * Pure: which past days to read now. A day is read when FareHarbor's totals for it changed since the last time (late payment, refund,
 * price), and once for every older day that still has estimates. Newest first; whole days, up to max bookings (at least one day).
 * → [{fecha, pks}]
 */
function fhmDiasNeto_(resRows, firmas, prev, desde, ayer, max) {
  const by = {}, est = {};
  resRows.forEach(r => {
    const d = ymd_(r[9]); if (d < FHM_NETO_INI_ || d > ayer || r[13] || r[RES_SG] === 'sí') return;
    const act = String(r[2]) === 'booked', canc = String(r[2]) === 'cancelled' && Number(r[RES_KEPT]) > 0;
    if (!act && !canc) return;
    (by[d] = by[d] || []).push(String(r[0]));
    if (r[31] === 'estimado' || r[RES_CSRC] === 'estimado') est[d] = 1;
  });
  const dias = prev.dias || {}, out = []; let n = 0;
  Object.keys(by).filter(d => d >= desde ? firmas[d] !== undefined && dias[d] !== firmas[d] : !prev.viejos && est[d] && dias[d] === undefined).sort().reverse().some(d => {
    if (n && n + by[d].length > max) return true;
    n += by[d].length; out.push({ fecha: d, pks: by[d] }); return n >= max;
  });
  return out;
}
/** After each scheduled reading (outside the script lock; only the writing takes it). → {ok, dias, reservas, cambios} */
function fhmNetoPasada_(ss, nowMs) {
  const p = PropertiesService.getScriptProperties();
  if (!fhmOn_() || p.getProperty('REBUILD_PENDING') === '1') return { omitido: true };
  let prev = {}; try { prev = JSON.parse(p.getProperty('FHM_NETO') || '{}') || {}; } catch (e) {}
  const ayer = addDays_(fmtDate_(new Date(nowMs), 'yyyy-MM-dd'), -1), desde = addDays_(ayer, 1 - FHM_NETO_DIAS_), con = fhmAbrir_();
  let firmas = null;
  const e1 = fhmMuchos_(con, [['query_daily_booking', { start_date: desde, end_date: ayer, cancelled_status: ['uncancelled', 'unrefunded'] }]], (i, d) => { if (!Array.isArray(d.rows)) throw new Error('totales sin datos'); firmas = fhmFirmas_(d.rows); });
  if (e1) throw new Error(e1);
  const leer = fhmDiasNeto_(readTab_(ss, 'Reservas', RES_HEADERS), firmas, prev, desde, ayer, FHM_NETO_MAX_), netos = [];
  const pks = leer.reduce((a, d) => a.concat(d.pks), []);
  const e2 = pks.length ? fhmMuchos_(con, pks.map(pk => ['query_bookings_get', { booking_id: pk }]), (i, d) => { if (!d.booking || String(d.booking.pk) !== pks[i]) throw new Error('reserva sin datos'); netos.push(fhmNeto_(d.booking)); }) : '';
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ocupado: true }; // nothing marked as done: the next reading does it
  try {
    let cambios = [];
    if (netos.length) {
      const res = sheet_(ss, 'Reservas', RES_HEADERS), rv = res.getRange(2, 1, res.getLastRow() - 1, RES_HEADERS.length).getValues(), idx = {};
      rv.forEach((r, i) => { idx[String(r[0])] = i; });
      cambios = fhmNetoGuardar_(ss, netos, rv, idx, nowMs);
      if (cambios.length) { ingresosAplicar_(ss, cambios, rv, idx); bumpDataVer_(); }
    }
    const ok = {}; netos.forEach(x => { ok[x.pk] = 1; });
    const dias = {}; Object.keys(prev.dias || {}).forEach(d => { if (d >= desde || !prev.viejos) dias[d] = prev.dias[d]; });
    leer.forEach(d => { if (d.pks.every(pk => ok[pk])) dias[d.fecha] = firmas[d.fecha] || '-'; });
    const viejos = !!prev.viejos || (!e2 && !leer.some(d => d.fecha < desde) && leer.reduce((a, d) => a + d.pks.length, 0) < FHM_NETO_MAX_ && !fhmDiasNeto_(readTab_(ss, 'Reservas', RES_HEADERS), {}, { dias: dias }, desde, ayer, 1).length);
    p.setProperty('FHM_NETO', JSON.stringify({ at: new Date(nowMs).toISOString(), leidas: netos.length, cambios: cambios.length, err: e2 || '', viejos: viejos, dias: dias }));
    if (e2) throw new Error(e2);
    return { ok: true, dias: leer.length, reservas: netos.length, cambios: cambios.length };
  } finally { SpreadsheetApp.flush(); lock.releaseLock(); }
}
const FHM_RETRASO_MS_ = 3 * 3600000; // round 133: FareHarbor's daily report is late (22 Dec: bookings of 41 min before were not in it)
/** Pure (round 128): FareHarbor's active bookings per day vs ours (Reservas 'booked') → [[date, fh, app]] of the days that differ.
 *  Round 133: a booking created / moved / cancelled in the last 3 h may or may not be in FareHarbor's report yet, so it never makes a difference by itself; the next check looks at it again. */
function fhmComparar_(rows, resRows, desde, hasta, nowMs) {
  const fh = {}, app = {}, rec = {}, act = {}, out = [];
  const ms = v => v instanceof Date || Object.prototype.toString.call(v) === '[object Date]' ? v.getTime() : Date.parse(String(v || ''));
  rows.forEach(r => { fh[String(r.availability_start_date)] = Number(r.booking_count) || 0; });
  resRows.forEach(r => {
    const d = ymd_(r[9]), ok = String(r[2]) === 'booked', nuevo = nowMs && [r[25], r[26]].some(v => nowMs - ms(v) < FHM_RETRASO_MS_);
    if (ok) act[d] = (act[d] || 0) + 1;
    if (nuevo) rec[d] = (rec[d] || 0) + 1; else if (ok) app[d] = (app[d] || 0) + 1;
  });
  for (let d = desde; d <= hasta; d = addDays_(d, 1)) { const f = fh[d] || 0, m = app[d] || 0; if (f < m || f > m + (rec[d] || 0)) out.push([d, f, act[d] || 0]); }
  return out;
}
/** Pure: warnings (admin) of the last comparison, only for days that still matter (yesterday on). */
function fhmAvisosConteo_(prop, today) {
  let o = null; try { o = JSON.parse(prop || 'null'); } catch (e) {}
  return ((o && o.dif) || []).filter(x => x[0] >= addDays_(today, -1)).map(x => {
    const n = x[1] - x[2], k = Math.abs(n), f = Number(x[0].slice(8, 10)) + ' ' + EST_MESES_[Number(x[0].slice(5, 7)) - 1];
    return { nivel: 'warn', tipo: 'recalculo', rol: 'admin', texto: (n > 0 ? (k === 1 ? 'Falta 1 reserva' : 'Faltan ' + k + ' reservas') + ' en la app: ' : (k === 1 ? 'Hay 1 reserva' : 'Hay ' + k + ' reservas') + ' de más en la app: ') + f + ' (FareHarbor ' + x[1] + ' · app ' + x[2] + ')' };
  });
}
/** Round 128: with the last reading of the day (22 h) and the first one (07 h): did every booking of yesterday … +7 days reach us? */
function fhmConteo_(ss, nowMs) {
  const p = PropertiesService.getScriptProperties();
  if (!fhmOn_()) return { omitido: true };
  if (p.getProperty('REBUILD_PENDING') === '1') return { omitido: true }; // webhooks still waiting in Raw: the numbers would not be fair
  const hoy = fmtDate_(new Date(nowMs), 'yyyy-MM-dd'), desde = addDays_(hoy, -1), hasta = addDays_(hoy, 7), con = fhmAbrir_();
  let dif = null;
  for (let v = 0; v < 2; v++) { // a booking made in this very moment: look twice before warning
    if (v) Utilities.sleep(20000);
    let rows = null;
    const e = fhmMuchos_(con, [['query_daily_booking', { start_date: desde, end_date: hasta, cancelled_status: ['uncancelled'] }]], (i, d) => { if (!Array.isArray(d.rows)) throw new Error('conteo sin datos'); rows = d.rows; });
    if (e) throw new Error(e);
    dif = fhmComparar_(rows, readTab_(ss, 'Reservas', RES_HEADERS), desde, hasta, nowMs);
    if (!dif.length) break;
  }
  p.setProperty('FHM_CONTEO', JSON.stringify({ at: new Date(nowMs).toISOString(), desde: desde, hasta: hasta, dif: dif }));
  return { ok: true, dif: dif };
}
function fhmOn_() { try { return !!PropertiesService.getScriptProperties().getProperty('FH_MCP_KEY'); } catch (e) { return false; } }
/** Which connection the last reading used, for Más and the tab Sistema (never the key). */
function fhmAnota_(o) { try { PropertiesService.getScriptProperties().setProperty('FHM_ULT', JSON.stringify(Object.assign({ at: new Date().toISOString() }, o))); } catch (e) {} }

function fhmEstado(pin, token) { cfgTokenOk_(pin, token); const p = PropertiesService.getScriptProperties(); let u = null; try { u = JSON.parse(p.getProperty('FHM_ULT') || 'null'); } catch (e) {} return { ok: true, key: !!p.getProperty('FH_MCP_KEY'), ult: u }; }
function fhmQuitar(pin, token) { cfgTokenOk_(pin, token); PropertiesService.getScriptProperties().deleteProperty('FH_MCP_KEY'); return { ok: true, key: false }; }

/** Runs the whole read-only test. A new key is stored only after FareHarbor accepted it. → {ok, key, pasos: [{t, ok, d, ms}]} */
function fhmProbar(pin, token, clave) {
  cfgTokenOk_(pin, token);
  const p = PropertiesService.getScriptProperties(), nueva = String(clave || '').trim().replace(/^Bearer\s+/i, ''), key = nueva || p.getProperty('FH_MCP_KEY') || '';
  if (!key) throw new Error('Falta la clave');
  if (/\s/.test(key) || key.length < 12) throw new Error('Esa clave no parece completa');
  const pasos = [], ses = {}, ss = ss_(), hoy = fmtDate_(new Date(), 'yyyy-MM-dd');
  const paso = (t, fn) => {
    const t0 = Date.now(); let ok = true, d = '';
    try { d = fn(); } catch (e) { ok = false; d = String(e.message || e).split(key).join('•••'); }
    pasos.push({ t: t, ok: ok, d: d, ms: Date.now() - t0 }); return ok;
  };
  const uno = msg => fhmOut_(UrlFetchApp.fetch(FHM_URL_, fhmReq_(key, ses, msg)), msg.id);
  let sal = null;
  const con = paso('Conexión', () => {
    const r = UrlFetchApp.fetch(FHM_URL_, fhmReq_(key, ses, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'adventure-lab-ops', version: '1' } } }));
    const o = fhmOut_(r, 1), h = r.getHeaders() || {};
    Object.keys(h).forEach(k => { if (k.toLowerCase() === 'mcp-session-id') ses.id = String(h[k]); });
    ses.ver = o.protocolVersion || '';
    UrlFetchApp.fetch(FHM_URL_, fhmReq_(key, ses, { jsonrpc: '2.0', method: 'notifications/initialized' }));
    if (nueva) p.setProperty('FH_MCP_KEY', nueva);
    return 'FareHarbor aceptó la clave';
  });
  if (con) {
    paso('Resumen de hoy', () => {
      const t = ((fhmData_(uno(fhmCall_(2, 'query_manifest_insights', { date: hoy })))._meta) || {}).totals || {};
      return t.active_bookings + ' reservas · ' + t.total_pax + ' personas';
    });
    paso('Elegir una salida', () => {
      const S = readTab_(ss, 'Salidas', SAL_HEADERS), R = readTab_(ss, 'Reservas', RES_HEADERS);
      for (let i = 0; i < 4 && !sal; i++) sal = fhmElegir_(S, R, fmtDate_(new Date(Date.now() - i * 86400000), 'yyyy-MM-dd'), 25);
      if (!sal) throw new Error('No hay salidas en los últimos días');
      return sal.nombre + ' · ' + sal.hora + ' · ' + sal.pks.length + ' reservas';
    });
  }
  if (sal) {
    paso('Tripulación', () => {
      const l = fhmData_(uno(fhmCall_(3, 'list_availability_crew', { item_pk: Number(sal.item), availability_pk: Number(sal.av) }))).crew_assignments || [];
      return l.length + ' asignaciones · ' + l.filter(x => x.role).length + ' con rol · ' + l.filter(x => x.note).length + ' con nota';
    });
    let bs = [];
    paso('Reservas de esa salida', () => {
      const rs = UrlFetchApp.fetchAll(sal.pks.map((b, i) => fhmReq_(key, ses, fhmCall_(100 + i, 'query_bookings_get', { booking_id: b }))));
      let mal = '';
      rs.forEach((r, i) => { try { bs.push(fhmBooking_(fhmData_(fhmOut_(r, 100 + i)).booking)); } catch (e) { mal = String(e.message || e); } });
      if (bs.length < sal.pks.length) throw new Error('Leídas ' + bs.length + ' de ' + sal.pks.length + ' · ' + mal);
      return 'Leídas ' + bs.length + ' de ' + sal.pks.length;
    });
    if (bs.length) {
      paso('Check-in', () => bs.reduce((a, b) => a + b.ci, 0) + ' con check-in · ' + bs.reduce((a, b) => a + b.ns, 0) + ' no show · ' + bs.reduce((a, b) => a + b.n, 0) + ' en total (con bitácora)');
      paso('Barcos', () => {
        const r = {}; bs.forEach(b => Object.keys(b.res).forEach(k => { r[k] = [b.res[k][0] || (r[k] || [])[0] || '#' + k, ((r[k] || [])[1] || 0) + b.res[k][1]]; }));
        return Object.keys(r).map(k => r[k][0] + ' ' + r[k][1]).join(' · ') || 'Sin barcos asignados';
      });
      paso('Campos (bitácora y reservas)', () => {
        const con = {}; readTab_(ss, 'Campos', CF_HEADERS).forEach(r => { con[String(r[0])] = 1; });
        const u = {}; bs.forEach(b => b.campos.forEach(c => { u[c[0] || '?' + c[1]] = c[1]; }));
        const ks = Object.keys(u), fal = ks.filter(k => !con[k]);
        if (!ks.length) throw new Error('No llegó ningún campo');
        return (ks.length - fal.length) + ' de ' + ks.length + ' reconocidos' + (fal.length ? ' · nuevos: ' + fal.map(k => u[k] + ' #' + k).join(', ').slice(0, 300) : '');
      });
    }
  }
  try {
    const sh = sheet_(ss, FHM_TAB_, FHM_HEADERS_), at = fmtDate_(new Date(), 'yyyy-MM-dd HH:mm');
    sh.getRange(sh.getLastRow() + 1, 1, pasos.length, FHM_HEADERS_.length).setNumberFormat('@').setValues(pasos.map(x => [at, x.t, x.ok ? 'OK' : 'Falló', String(x.d), String(x.ms)]));
  } catch (e) {}
  return { ok: true, key: !!p.getProperty('FH_MCP_KEY'), pasos: pasos };
}

if (typeof module !== 'undefined') module.exports = Object.assign(module.exports || {}, { fhmNeto_, fhmNetoGuardar_, fhmFirmas_, fhmDiasNeto_, fhmNetoPasada_, fhmComparar_, fhmAvisosConteo_, fhmConteo_, fhmConv_, fhmPedir_, fhmLeer_, fhmMuchos_, fhmParse_, fhmData_, fhmIndex_, fhmBooking_, fhmElegir_, fhmCall_, fhmProbar, fhmEstado, fhmQuitar, FHM_TOOLS_, FHM_URL_ });
