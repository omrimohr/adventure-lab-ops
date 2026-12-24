/**
 * Adventure Lab Ops – DB
 * ----------------------------------------------------------------
 * Step 1: webhook intake → Raw (append-only) + Errores
 * Step 2: Reservas → one row per booking, latest event wins
 * Step 3: Salidas · Bitácora · Tripulación (one departure = one availability ID)
 *         + Tours (config: item → tipo → campo de personas)
 * Step 4: Ingresos. Webhook gives an estimate; Comercial's daily FareHarbor
 *         report ("Net Revenue Collected") replaces it with the exact figure.
 *         Cargas = log of every upload. Control días = gaps check.
 * Step 5: Productos/Tarifas (config) · Compras/Ajustes/Comida empleado/Pagos (logs)
 *         → Stock, Eventuales, Resumen semanal, Externos, Costos salida (calculated).
 *
 * Rules
 * - Raw is never edited or deleted. Every other tab is calculated and can be
 *   rebuilt with "Ops DB → Reconstruir todo desde Raw".
 * - Duplicates (same payload hash) are flagged in Raw and ignored.
 * - "rebooked" = replaced by a new booking number. Never counts; final.
 * - "cancelled" does not count but stays visible.
 * - Pax: compartido = customers excluding OPS types; privado = "Number of
 *   people" custom field of the item (Tours tab); renta = people field if
 *   filled, else 1 per rental unit.
 * Money in MXN (FareHarbor sends cents).
 */

const MAX_CELL = 45000;
const TZ = 'America/Cancun';
const RAW_HEADERS = ['Recibido', 'Hash', 'Duplicado', 'Booking pk', 'Booking uuid', 'Status',
  'Availability pk', 'Item pk', 'Item', 'Inicio', 'Customer types', 'JSON'];
const RES_HEADERS = ['Booking pk', 'Display ID', 'Estado', 'Cuenta', 'Reemplazada por (uuid)', 'Reemplaza a (uuid)',
  'Availability pk', 'Item pk', 'Item', 'Fecha', 'Hora', 'Inicio', 'Fin', 'Tipo OPS', 'Pax', 'Unidades',
  'Customer types', 'Contacto', 'Afiliado', 'Origen', 'Creada por', 'Nota', 'Total (MXN)', 'Pagado (MXN)',
  'Invoice (MXN)', 'Creada', 'Último evento', 'Booking uuid', 'Alerta pax', 'Fila Raw', 'Ingreso neto (MXN)', 'Fuente ingreso', 'Link FareHarbor',
  // round 6 (appended at the END): check-in "2 de 3", no-show count, "Adult:in|Adult:pending|Child:noshow", custom-field answers, phone
  'Check-in', 'No show', 'Check-in detalle', 'Campos', 'Teléfono',
  // round 16 (appended at the END): money detail as FareHarbor shows it (display only; Ingreso neto is NOT derived from these)
  'Subtotal (MXN)', 'IVA (MXN)', 'Descuentos', 'Cargos extra', 'Pagos', 'Reembolsado (MXN)', 'Comisión procesamiento (MXN)',
  // round 24 (appended at the END, only filled for CANCELLED customer bookings): money kept (paid − refunds), its Ingreso neto (report or estimate), source, cancel time (ISO)
  'Cobrado sin reembolso (MXN)', 'Ingreso cancelada (MXN)', 'Fuente ingreso cancelada', 'Cancelada (hora)',
  // round 49 (appended at the END): 'sí' when the ACTIVE customer booking has a ticked field with Uso 'transporte' (ground transport, costed per hotel per day)
  'Transporte (hotel)',
  // round 64 (appended at the END): resources of THIS booking ("pk:name:count|…"), '' when none / OPS booking
  'Recursos',
  // round 67: 'sí' when the booking is Santiago Perez Grovas' (La Ramona owner): NOT our revenue (neto 0, excluded from every income total)
  'Santiago'];
const RES_SG = 51; // 0-based index of 'Santiago'
const RES_TR = 49;
const RES_REC = 50; // 0-based index of 'Recursos' // 0-based index of 'Transporte (hotel)'
const RES_FEE_COL = 45; // 1-based column of 'Comisión procesamiento (MXN)' (importReport_ writes it; NOT the last column any more)
const RES_KEPT = 45, RES_CNET = 46, RES_CSRC = 47, RES_CTC = 48; // 0-based indexes of the round 24 columns
const SAL_HEADERS = ['Availability pk', 'Item pk', 'Item', 'Tipo tour', 'Fecha', 'Hora', 'Inicio', 'Fin',
  'Reservas activas', 'Pax', 'Unidades', 'Bitácora', 'Reserva salida', 'Reserva regreso', 'Tripulación',
  'Alertas', 'Actualizado', 'Ingreso neto (MXN)', 'Fuente ingreso', 'Recursos', 'Recursos pk',
  'Check-in', 'No show', // round 6: "in de total" over active customer bookings, no-show count
  'Recursos conocidos', // round 14: 'sí' when at least one customer booking carries resource_uses (early short-form imports don't)
  // round 24: cancelled departures. 'sí' = ≥1 cancelled customer booking and none active; net income kept from cancelled customer bookings (already INSIDE Ingreso neto); cancel time (ISO); minutes before the start
  'Cancelada', 'Cobro cancelaciones (MXN)', 'Cancelación (hora)', 'Cancelada antes (min)',
  // round 41: per boat of the departure that must have a bitácora: "La Flaca:SR|El Rey:S|X:-" (S = ida, R = regreso, - = none); '' for legacy departures / no known boat
  'Bitácora barcos',
  // round 52: public short name of the departure (FareHarbor booking.availability.headline, e.g. "Morning Splash · 2 h"), from the latest active customer booking; '' when none
  'Titular',
  // round 67: 'sí' when EVERY active customer booking of the departure is Santiago's (no income, Bitácora 'No aplica')
  'Solo Santiago',
  // round 85: engine hour meter per boat "Huracán:1236.2-1239.8|Barracuda:962.4-961.9" (salida-regreso; '' when no reading)
  'Horómetro'];
const SAL_SG = 30, SAL_HM = 31;
const SAL_CANC = 24, SAL_CCOBRO = 25, SAL_CHORA = 26, SAL_CMIN = 27, SAL_BOATS = 28, SAL_TITULAR = 29; // 0-based indexes
const ING_HEADERS = ['Booking pk', 'Ingreso neto (MXN)', 'Fecha tour', 'Archivo', 'Subido', 'Fila reporte', 'Comisión procesamiento', 'Montos al leer']; // round 129: last column = total|pagado|invoice of our Reservas row when FareHarbor was read ('' = Comercial's report). // round 16: last column = report's Processing Fees ('' when the report has none)
const CARGA_HEADERS = ['Subido', 'Archivo', 'Hash', 'Duplicado', 'Filas', 'Reservas encontradas', 'No encontradas',
  'Fechas', 'Notas'];
const CTRL_HEADERS = ['Fecha', 'Día', 'Salidas', 'Reservas activas', 'Ingreso exacto', 'Ingreso estimado', 'Estado'];
const CTRL_FROM = '2026-11-16';
const REPORTS_FOLDER = 'Adventure Lab Ops – Reportes';
const BIT_HEADERS = ['Availability pk', 'Fecha', 'Hora', 'Item', 'Booking pk', 'Tipo', 'Campo', 'Field pk',
  'Cantidad', 'Texto', 'Customer pk',
  'Barco']; // round 41: boat of the bitácora (OPS booking contact name matched against the departure's boats; '' = unassigned / legacy)
const BIT_BARCO = 11; // 0-based index of 'Barco'
const CREW_HEADERS = ['Availability pk', 'Fecha', 'Hora', 'Item', 'Rol', 'Nombre', 'Usuario', 'Nota', 'Rol clave'];
const TOURS_HEADERS = ['Item pk', 'Item', 'Tipo (compartido/privado/renta/otro)', 'Campo personas (field pks, coma)',
  'Lleva bitácora (sí/no)', 'Notas'];
// Tours extra columns: G Barco (ensureBarco_), H Estado, I Visto primero (added with the pk-mapping work)
const TOURS_ESTADO_HDR = 'Estado';
const TOURS_VISTO_HDR = 'Visto primero';
const TOURS_COLS = 9;

// ---- Mapping tabs (match FareHarbor things by pk, never by name) ----
const ESTADO_OK = 'OK';
const ESTADO_NUEVO = 'Nuevo – revisar';
const CT_TAB = 'Tipos de cliente', CF_TAB = 'Campos', ROL_TAB = 'Roles';
// round 25: resource pk → latest FareHarbor name (display only; matching stays by pk)
const RECURSOS_TAB = 'Recursos';
// round 49: affiliate type per affiliate name (billing = we invoice the affiliate; referral = the guest paid us and we owe the affiliate a commission)
const AFIL_TAB = 'Afiliados';
const AFIL_HEADERS = ['Clave', 'Nombre', 'Tipo', 'Visto primero', 'Notas'];
const AFIL_TIPOS = ['billing', 'referral'];
const RECURSOS_HEADERS = ['Clave', 'Nombre (FareHarbor)', 'Visto', 'Antes'];
const CT_HEADERS = ['Clave', 'Nombre (FareHarbor)', 'Uso', 'Estado', 'Visto primero', 'Visto en (item)', 'Notas', 'Configurado por', 'Configurado'];
const CF_HEADERS = ['Clave', 'Nombre (FareHarbor)', 'Uso', 'Producto ID', 'Estado', 'Visto primero', 'Visto en (item)', 'Ejemplo', 'Notas',
  'Configurado por', 'Configurado'];
const ROL_HEADERS = ['Clave', 'Short name (FareHarbor)', 'Nombre rol', 'Rol tarifa', 'Estado', 'Visto primero', 'Visto en (item)', 'Notas',
  'Configurado por', 'Configurado'];
const USOS_CT = ['pax', 'no cuenta', 'ops salida', 'ops regreso'];
const USOS_CF = ['producto', 'personas', 'seats', 'hora extra', 'traslado', 'desayuno', 'desayuno cliente', 'desayuno instructor', 'cafe', 'transporte', 'barco', 'horometro salida', 'horometro regreso', 'incidencia', 'extras', 'costo adicional', 'ignorar'];
const BARCO_CAMPO_RE = /^barco\b/; // round 73: OPS customer field named "Barco…" (normalized) is guessed as Uso 'barco'
const TRANSPORTE_RE = /transfer|transporte|pick\s?-?up terrestre|recogida terrestre/i; // round 49: custom field names guessed as Uso 'transporte'
const PEOPLE_RE = /number of people|n[uú]mero de personas|cantidad de personas|# de personas|people in/i;
const SEATS_RE = /^QTY\s*·\s*Seats/i;

// Tours seed (from FareHarbor research 23 Nov 2026). Editable later in the Tours tab.
const TOURS_SEED = [
  [244132, 'Private Boat Tour', 'privado', '876388', 'sí', 'Check: QTY · Seats · N debe ser igual'],
  [550017, 'Private Catamaran Experience', 'privado', '2021330', 'sí', 'Ignorar CAT · Hasta 10 (tamaño del barco)'],
  [398151, 'Pontón Privado [AMNH]', 'privado', '1203173', 'no', ''],
  [706421, 'Monocasco Privado [AMNH]', 'privado', '1463814', 'no', ''],
  [337344, 'Velero Monocasco Privado [HBTS]', 'privado', '1463805', 'no', ''],
  [337346, 'Catamarán Privado [HBTS]', 'privado', '1558483', 'no', ''],
  [694472, 'Private Rooftop Catamaran', 'privado', '1865812', 'no', ''],
  [244136, 'Private Hobie Cat Sailing Tour', 'privado', '1523266', 'no', ''],
  [398392, 'Pontón Privado [MIA]', 'privado', '1521856,1521872', 'no', 'sin reservas al revisar'],
  [398153, 'Private Sunrise SUP [AMNH]', 'privado', '1216436', 'no', 'sin reservas al revisar'],
  [714148, 'Catamarán Privado [AMHN]', 'privado', '1898933,1898935,1898941', 'no', 'sin reservas al revisar'],
  [337347, 'Pontón Privado [HBTS]', 'privado', '1463782,1463762,1463755', 'no', 'sin reservas al revisar'],
  [243654, 'Private Paddleboard Tour', 'privado', '876401,2010010,1884137,1893239,1939722', 'no', 'sin reservas al revisar'],
  [244597, 'Private Monohull Sailing Tour', 'privado', '878144,1886433', 'no', 'sin reservas al revisar'],
  [703332, 'Monocasco Privado MIA', 'privado', '', 'no', 'campo por confirmar'],
  [695580, 'Catamaran Privado MIA', 'privado', '', 'no', 'campo por confirmar'],
  [708835, 'Private Rooftop Catamaran [HBTS]', 'privado', '', 'no', 'campo por confirmar'],
  [703717, 'Private Boat Tour [Carmelita]', 'privado', '', 'no', 'campo por confirmar'],
  [258806, 'Bacalar Lagoon Boat Tour', 'compartido', '', 'sí', ''],
  [274513, 'Shared Sailing Tour', 'compartido', '', 'sí', ''],
  [244134, 'Sunrise Paddleboard Tour', 'compartido', '', 'no', ''],
  [398421, 'Sunset Paddleboard Tour', 'compartido', '', 'no', ''],
  [689738, 'Sunrise Kayak Tour', 'compartido', '', 'no', ''],
  [185852, 'Sunset Kayak', 'compartido', '', 'no', ''],
  [723914, 'Yak day pass', 'compartido', '', 'no', ''],
  [721266, 'Carmelita Day Pass', 'compartido', '', 'no', ''],
  [258044, 'Kayak Rental - The Yak Lakehouse', 'renta', '720458', 'no', '1 por renta si no hay campo'],
  [703712, 'Kayak Rental - Carmelita Lagoon Club', 'renta', '', 'no', ''],
  [258037, 'Paddleboard Rental - The Yak Lakehouse', 'renta', '', 'no', ''],
  [703706, 'Paddleboard Rental - Carmelita Lagoon Club', 'renta', '', 'no', '']
];

// ---------------- Webhook ----------------
function doPost(e) {
  const body = (e && e.postData && e.postData.contents) || '';
  if (!body) return ContentService.createTextOutput('empty'); // manual runs / pings write nothing
  // Ops app (GitHub Pages) calls: {type:'api', fn, args}. Handled before the webhook lock (app.gs takes its own lock).
  if (body.charAt(0) === '{' && body.indexOf('"type":"api"') > 0) {
    let p = null; try { p = JSON.parse(body); } catch (err) {}
    if (p && p.type === 'api') return apiResponse_(p);
  }
  const lock = LockService.getScriptLock();
  let locked = false;
  try { lock.waitLock(25000); locked = true; } catch (err) { locked = false; }
  if (!locked) return rawOnly_(body); // never drop data: Raw first, derived tabs later
  const tPost0 = Date.now(); let tPostRaw = 0; // round 46: timing of the booking path (recorded after the lock is released, never throws)
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const raw = sheet_(ss, 'Raw', RAW_HEADERS);
    const now = new Date();
    const hash = sha1_(body);

    let parsed = {};
    try { parsed = JSON.parse(body) || {}; } catch (err) { logError_(ss, 'JSON inválido', err, body); }
    if (parsed.type === 'reporte') { // upload from the app (not FareHarbor): never goes to Raw
      const key = PropertiesService.getScriptProperties().getProperty('APP_KEY');
      if (key && parsed.key !== key) return ContentService.createTextOutput('{"ok":false,"error":"clave"}');
      archiveReport_(ss, String(parsed.csv || ''), String(parsed.archivo || 'app')); // copy to Drive › Importados (never blocks the import)
      const res = importReport_(ss, String(parsed.csv || ''), String(parsed.archivo || 'app'));
      return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
    }
    if (parsed.type === 'gasolina') { // round 31: fuel loads exported from Monday (never goes to Raw, never touches the webhook path)
      const key = PropertiesService.getScriptProperties().getProperty('APP_KEY');
      if (key && parsed.key !== key) return ContentService.createTextOutput('{"ok":false,"error":"clave"}');
      let res; try { res = appendGasolina_(ss, parsed.rows); } catch (errG) { logError_(ss, 'gasolina', errG, body); res = { ok: false, error: String((errG && errG.message) || errG) }; }
      return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
    }
    const b = parsed.booking || {};
    const av = b.availability || {};

    const dup = isDuplicate_(raw, hash);
    raw.appendRow(rawRowFor_(now, hash, dup, b, body));
    const rawRow = raw.getLastRow();
    tPostRaw = rawRow;

    if (!dup) setFinDirty_(); // round 43: the 15-min run only rebuilds finanzas when something changed
    if (!dup && b.pk) {
      try {
        const M = loadMapeos_(ss);
        if (!M) {
          setRebuildPending_(); // mapping tabs not created yet: the 15-min rebuild seeds them and derives everything from Raw
        } else {
          const tours = loadTours_(ss);
          const ing = loadIngresos_(ss);
          try { if (registerNames_(ss, observeNames_(null, b, now), tours, M)) setRebuildPending_(); } catch (errN) { logError_(ss, 'Nombres', errN, body); } // round 25: latest FareHarbor names
          upsertReserva_(ss, b, now, rawRow, tours, ing, M);
          if (av.pk) { recomputeSalidas_(ss, [String(av.pk)], tours, ing, M); finAvEncolar_(av.pk); } // round 84: queue for the 5-minute cost update (never throws)
          try { registerUnknowns_(ss, [b], M, ctxFor_(ss, tours), now); } catch (err2) { logError_(ss, 'Mapeos', err2, body); }
        }
      } catch (err) { logError_(ss, 'Derivados', err, body); }
    }
  } catch (err) {
    try { logError_(SpreadsheetApp.getActiveSpreadsheet(), 'doPost', err, body); } catch (e2) {}
  } finally {
    try { lock.releaseLock(); } catch (e3) {}
    bumpDataVer_(); // round 51: Raw / derived tabs / Ingresos changed → getData's cached part is stale (never throws)
    try { if (tPostRaw) tiempoPost_(Date.now() - tPost0, tPostRaw); } catch (e4) {} // round 46
  }
  return ContentService.createTextOutput('ok');
}

/** One Raw row (same layout as always). Big payloads go to Drive. */
function rawRowFor_(now, hash, dup, b, body) {
  const av = b.availability || {};
  const item = av.item || {};
  let jsonCell = body;
  if (body.length > MAX_CELL) jsonCell = 'DRIVE:' + saveToDrive_(b.pk, now, body);
  return [now, hash, dup ? 'sí' : '', b.pk || '', b.uuid || '', b.status || '',
    av.pk || '', item.pk || '', item.name || '', av.start_at || '', typeSummary_(b), jsonCell];
}

// Lock not available: still write Raw (append-only, atomic) and ask the next 15-min run to derive everything.
function rawOnly_(body) {
  let saved = false;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let parsed = {};
    try { parsed = JSON.parse(body) || {}; } catch (err) {}
    if (parsed.type === 'reporte' || parsed.type === 'gasolina') return ContentService.createTextOutput('{"ok":false,"error":"ocupado, intenta de nuevo"}').setMimeType(ContentService.MimeType.JSON);
    const raw = sheet_(ss, 'Raw', RAW_HEADERS);
    const hash = sha1_(body);
    raw.appendRow(rawRowFor_(new Date(), hash, isDuplicate_(raw, hash), parsed.booking || {}, body));
    saved = true; // round 59: from here the event is safe in Raw
    setRebuildPending_();
    logError_(ss, 'doPost', 'Sin candado: guardado en Raw, se recalcula en el próximo ciclo', body);
    bumpDataVer_(); // round 51
  } catch (err) {
    // round 59: a transient Google error AFTER the Raw row was written loses nothing (the next run applies it) → logged as an espera, not an error
    const msg = saved && esErrorTemporal_(err) ? 'Error temporal de Google (ya guardado en Raw, se aplica en el próximo ciclo): ' + String((err && err.message) || err) : err;
    try { if (saved) setRebuildPending_(); } catch (e3) {}
    try { logError_(SpreadsheetApp.getActiveSpreadsheet(), 'doPost (sin candado)', msg, body); } catch (e2) {}
  }
  return ContentService.createTextOutput('ok');
}

/** Round 51: every write that can change what getData returns calls this AFTER the write (apiResponse_ for every API write, doPost, the rebuilds, migrations, logError_).
 *  getData's shared part is cached under the current DATA_VER, so a new value = cache miss. Never throws. */
function bumpDataVer_() {
  try { PropertiesService.getScriptProperties().setProperty('DATA_VER', Date.now() + '.' + Math.floor(Math.random() * 1e6)); } catch (e) {}
}
/** Round 54: version of the mapping tabs (Tipos de cliente, Campos, Roles, Recursos, Afiliados) and Usuarios. getData caches loadMapeos_ and the Usuarios rows under it
 *  (CacheService, 10 min). EVERY writer of those tabs calls this AFTER writing. Never throws. */
function bumpMapVer_() {
  try { PropertiesService.getScriptProperties().setProperty('MAP_VER', Date.now() + '.' + Math.floor(Math.random() * 1e6)); } catch (e) {}
}
function setRebuildPending_() {
  bumpDataVer_();
  bumpMapVer_(); // round 54: a pending rebuild usually follows a mapping change; bumping is cheap and safe
  try {
    const p = PropertiesService.getScriptProperties();
    const o = { REBUILD_PENDING: '1', FIN_DIRTY: '1', PENDING_GEN: Date.now() + '.' + Math.floor(Math.random() * 1e6) }; // round 54: PENDING_GEN changes on EVERY set → a phased rebuild notices a new request
    if (p.getProperty('REBUILD_PENDING') !== '1') o.PENDING_SINCE = new Date().toISOString(); // round 43: since when it waits
    p.setProperties(o);
  } catch (e) {}
}
function isRebuildPending_() {
  try { return PropertiesService.getScriptProperties().getProperty('REBUILD_PENDING') === '1'; } catch (e) { return false; }
}
function clearRebuildPending_() {
  try { const p = PropertiesService.getScriptProperties(); p.deleteProperty('REBUILD_PENDING'); p.deleteProperty('PENDING_SINCE'); } catch (e) {}
}
// ---- Round 43: the 15-min trigger only does the finance rebuild when something changed ----
const FIN_MAX_MIN = 60; // run anyway after this many minutes without a finance run
function setFinDirty_() { try { PropertiesService.getScriptProperties().setProperty('FIN_DIRTY', '1'); } catch (e) {} }
function recProp_(key) { try { PropertiesService.getScriptProperties().setProperty(key, new Date().toISOString()); } catch (e) {} }
/** Pure: props = {FIN_DIRTY, LAST_FIN (ISO), LAST_FIN_DAY (yyyy-MM-dd Cancún)}, nowMs → run the finance rebuild? Yes when dirty, never run, the Cancún day changed, or > FIN_MAX_MIN minutes since the last run. */
function finDebeCorrer_(props, nowMs) {
  props = props || {};
  if (props.FIN_DIRTY) return true;
  const last = Date.parse(props.LAST_FIN || '');
  if (isNaN(last)) return true;
  if (nowMs - last > FIN_MAX_MIN * 60000 || nowMs < last) return true;
  if (String(props.LAST_FIN_DAY || '') !== Utilities.formatDate(new Date(nowMs), TZ, 'yyyy-MM-dd')) return true;
  return false;
}
// ---- Round 46: how long the heavy steps take (Script Properties T_FIN / T_FULL / T_GETDATA / T_POST / T_RECALC, T_SIZE) ----
const TIEMPO_VENTANA_MS = 24 * 3600000;
/** Pure: previous record {last, max24, at} (or null / JSON text) + a new duration (ms) → new record. The max covers the last 24 h (resets when the previous record is older). */
function tiempoUpd_(prev, ms, nowIso) {
  if (typeof prev === 'string') { try { prev = JSON.parse(prev); } catch (e) { prev = null; } }
  ms = Math.max(0, Math.round(Number(ms) || 0));
  const t = Date.parse(nowIso || ''), p = prev && Date.parse(prev.at || '');
  const fresh = prev && !isNaN(p) && !isNaN(t) && t - p <= TIEMPO_VENTANA_MS && t >= p && isFinite(Number(prev.max24));
  return { last: ms, max24: fresh ? Math.max(Number(prev.max24), ms) : ms, at: String(nowIso || '') };
}
/** Pure: previous size record + patch ({raw?, res?, sal?}) → {raw, res, sal, at}; absent values keep the previous one. */
function sizeUpd_(prev, patch, nowIso) {
  if (typeof prev === 'string') { try { prev = JSON.parse(prev); } catch (e) { prev = null; } }
  prev = prev || {}; patch = patch || {};
  const o = { at: String(nowIso || '') };
  ['raw', 'res', 'sal'].forEach(k => { const v = patch[k] != null ? Number(patch[k]) : Number(prev[k]); o[k] = isFinite(v) && v >= 0 ? Math.round(v) : null; });
  return o;
}
/** Records a duration in property `key`. Never throws. */
function tiempoRec_(key, ms) {
  try {
    const p = PropertiesService.getScriptProperties();
    p.setProperty(key, JSON.stringify(tiempoUpd_(p.getProperty(key), ms, new Date().toISOString())));
  } catch (e) {}
}
/** Records sizes in T_SIZE. Never throws. */
function tamanoRec_(patch) {
  try {
    const p = PropertiesService.getScriptProperties();
    p.setProperty('T_SIZE', JSON.stringify(sizeUpd_(p.getProperty('T_SIZE'), patch, new Date().toISOString())));
  } catch (e) {}
}
/** Webhook path: duration + Raw size in ONE properties write. Never throws. */
function tiempoPost_(ms, rawRows) {
  try {
    const p = PropertiesService.getScriptProperties(), now = new Date().toISOString();
    p.setProperties({ T_POST: JSON.stringify(tiempoUpd_(p.getProperty('T_POST'), ms, now)), T_SIZE: JSON.stringify(sizeUpd_(p.getProperty('T_SIZE'), { raw: rawRows }, now)) });
  } catch (e) {}
}
function tiempoParse_(txt) {
  try { const o = JSON.parse(txt); return o && isFinite(Number(o.last)) ? { last: Number(o.last), max24: Number(o.max24) || Number(o.last), at: String(o.at || '') } : null; } catch (e) { return null; }
}
/** Pure: script properties → {fin, full, getData, post, recalc, size} (null when unknown). */
function tiemposInfo_(props) {
  props = props || {};
  let size = null; try { size = props.T_SIZE ? JSON.parse(props.T_SIZE) : null; } catch (e) {}
  return { fin: tiempoParse_(props.T_FIN), full: tiempoParse_(props.T_FULL), getData: tiempoParse_(props.T_GETDATA), post: tiempoParse_(props.T_POST), recalc: tiempoParse_(props.T_RECALC), size: size && typeof size === 'object' ? size : null };
}
/** Pure: script properties → what the admin sees (round 43). pendingSince '' when none. */
function sistemaInfo_(props) {
  props = props || {};
  return { tiempos: tiemposInfo_(props), lastRun: String(props.LAST_RUN || ''), lastFin: String(props.LAST_FIN || ''), lastFull: String(props.LAST_FULL || ''),
    respaldo: typeof respaldoUlt_ === 'function' ? respaldoUlt_(props.BK_ULT).ok : '', // round 145
    pending: props.REBUILD_PENDING === '1', pendingSince: props.REBUILD_PENDING === '1' ? String(props.PENDING_SINCE || '') : '' };
}
/** Round 104: automatic jobs (15-min rebuildFinanzas, finRapido) pause from NOCHE_DESDE to NOCHE_HASTA Cancún (fixed UTC-5). Manual runs (recalcular, app buttons) and webhooks are not affected. */
var NOCHE_DESDE = 23, NOCHE_HASTA = 6;
function esNoche_(ms) {
  const h = new Date(ms - 5 * 3600000).getUTCHours();
  return NOCHE_DESDE > NOCHE_HASTA ? (h >= NOCHE_DESDE || h < NOCHE_HASTA) : (h >= NOCHE_DESDE && h < NOCHE_HASTA);
}
/** Pure: ms between two instants NOT counting the night pause (15-min steps, max 14 days). */
function msSinNoche_(t, nowMs) {
  const step = 900000; let ms = 0, n = 0;
  for (let x = t; x < nowMs && n < 1344; x += step, n++) if (!esNoche_(x)) ms += Math.min(step, nowMs - x);
  return ms;
}
/** Pure: lastRun (ISO) older than 2 h (night pause not counted) → admin health warning, else null (no record yet = no warning). */
function recalcAviso_(lastRunIso, nowMs) {
  const t = Date.parse(lastRunIso || '');
  if (isNaN(t)) return null;
  const h = msSinNoche_(t, nowMs) / 3600000;
  if (h <= 2) return null;
  return { nivel: 'warn', tipo: 'recalculo', texto: 'El recálculo automático no corre desde hace ' + Math.floor(h) + ' h', rol: 'admin' };
}

function doGet() {
  return ContentService.createTextOutput('Adventure Lab Ops DB: OK');
}

// ---------------- Menu ----------------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Ops DB')
    .addItem('Preparar mapeos (Tipos de cliente, Campos, Roles)', 'prepararMapeos')
    .addItem('Reconstruir todo desde Raw', 'rebuildAll')
    .addItem('Reconstruir solo Reservas', 'rebuildReservas')
    .addItem('Importar reportes nuevos de Drive', 'importFromDrive')
    .addItem('Actualizar Control días', 'rebuildControl')
    .addItem('Actualizar stock, eventuales y costos', 'rebuildFinanzas')
    .addItem('Importar archivos de Activos desde Monday', 'importarArchivosMondayMenu')
    .addItem('Verificar lectura por lotes (Sheets)', 'verificarLecturaBatchMenu')
    .addToUi();
}

/** Round 95: menu / editor. Running it once from the editor is also what asks for the new Sheets permission. */
function verificarLecturaBatchMenu() {
  const r = gdbVerify_(SpreadsheetApp.getActiveSpreadsheet());
  const txt = r.err ? 'No se pudo leer por lotes: ' + r.err : r.ok.length + ' hojas por lotes' + (Object.keys(r.bad).length ? '. Con diferencias (se leen como antes): ' + Object.keys(r.bad).join(', ') : '. Todo coincide.');
  try { SpreadsheetApp.getUi().alert(txt); } catch (e) { Logger.log(txt); }
  return r;
}
/** Run once after deploying (menu or editor): creates + seeds the mapping tabs from Raw, then rebuilds. Idempotent. */
function prepararMapeos() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const seeded = ensureMapeos_(ss);
  if (seeded || isRebuildPending_()) rebuildAll();
  return seeded ? 'Mapeos creados desde Raw y todo reconstruido' : 'Los mapeos ya existían';
}

// ---------------- Tours (config) ----------------
/** Pure: Estado of a Tours row. Empty cell → 'Nuevo – revisar' only for rows the app auto-added, else OK. */
function tourEstado_(estadoCell, notas) {
  const e = String(estadoCell || '').trim();
  if (e) return /nuevo/i.test(e) ? ESTADO_NUEVO : ESTADO_OK;
  return /^AUTO: revisar/i.test(String(notas || '')) ? ESTADO_NUEVO : ESTADO_OK;
}
/** Pure: Tours rows (any width ≥ 6) → {itemPk: {tipo, fields, bitacora, estado}} */
/** Round 81: getSheetByName can throw "Sheet <id> not found" when the spreadsheet holds a
 * broken sheet entry (seen 15 Dec 2026 after the Google account ran out of storage).
 * Fall back to scanning getSheets(), which still works. Same result when nothing is broken. */
function sheetByName_(ss, name) {
  try { return ss.getSheetByName(name); } catch (e) {
    const all = ss.getSheets();
    for (let i = 0; i < all.length; i++) if (all[i].getName() === name) return all[i];
    return null;
  }
}
function toursFromRows_(rows) {
  const map = {};
  rows.forEach((r, i) => {
    if (!r[0]) return;
    map[String(r[0])] = {
      nombre: String(r[1] || '').trim(), row: i + 2, // round 25: display name (latest FareHarbor name) + sheet row
      tipo: String(r[2] || '').toLowerCase().trim(),
      fields: String(r[3] || '').split(',').map(x => x.trim()).filter(String),
      bitacora: /^s/i.test(String(r[4] || '')),
      barco: norm_(r[6]),
      estado: tourEstado_(r[7], r[5])
    };
  });
  return map;
}
function loadTours_(ss) {
  let sh = sheetByName_(ss, 'Tours');
  if (!sh) {
    sh = ss.insertSheet('Tours');
    sh.getRange(1, 1, 1, TOURS_HEADERS.length).setValues([TOURS_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(2, 1, TOURS_SEED.length, TOURS_HEADERS.length).setValues(TOURS_SEED);
  }
  const last = sh.getLastRow();
  if (last < 2) return {};
  const w = Math.min(TOURS_COLS, Math.max(sh.getLastColumn(), TOURS_HEADERS.length));
  return toursFromRows_(sh.getRange(2, 1, last - 1, w).getValues());
}

// Adds unknown items to Tours with a guessed type and Estado "Nuevo – revisar", so nothing is silently wrong
function ensureTour_(ss, tours, b) {
  const item = (b.availability || {}).item || {};
  const k = String(item.pk || '');
  if (!k || tours[k]) return tours[k];
  const names = (b.customers || []).map(c => custType_(c));
  const guess = names.some(n => /private|privad/i.test(n)) ? 'privado' : 'compartido';
  sheet_(ss, 'Tours', TOURS_HEADERS).appendRow([item.pk, item.name || '', guess, '', 'no', 'AUTO: revisar tipo y campo de personas', '',
    ESTADO_NUEVO, new Date()]);
  tours[k] = { tipo: guess, fields: [], bitacora: false, estado: ESTADO_NUEVO, auto: true };
  return tours[k];
}

// ---------------- Pure helpers (no Sheets) ----------------
function custType_(c) {
  return (((c || {}).customer_type_rate || {}).customer_type || {}).singular || '';
}
function isOps_(t) { return /^OPS\s*·/i.test(t); }
function num_(v) {
  if (v === null || v === undefined || v === '') return null;
  const m = String(v).match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}
function cfvNumber_(v) {
  // dropdowns: display_value is the option text ("6"); counts: value is the number
  const d = num_(v.display_value);
  return d !== null ? d : num_(v.value);
}
// ops = the customer's type is not a normal passenger type (OPS · Salida/Regreso, or "no cuenta")
function allCfvs_(b, M) {
  const out = (b.custom_field_values || []).map(v => ({ v: v, level: 'booking', ctype: '', ops: false }));
  (b.customers || []).forEach(c => {
    const uso = typeUso_(M, c), ops = uso !== 'pax';
    // round 23: side comes from the CUSTOMER's type (one OPS booking may carry an OPS · Salida and an OPS · Regreso customer)
    const side = uso === 'ops salida' ? 'Salida' : uso === 'ops regreso' ? 'Regreso' : '';
    (c.custom_field_values || []).forEach(v => out.push({ v: v, level: 'customer', ctype: custType_(c), ops: ops, side: side, cpk: String(c.pk === undefined || c.pk === null ? '' : c.pk) }));
  });
  return out;
}
function cfName_(v) { return ((v.custom_field || {}).name) || v.name || ''; }
function cfPk_(v) { return String(((v.custom_field || {}).pk) || ''); }

/** Pax for one booking → {pax, unidades, alerta} */
/** Round 82: customer type names that mean ONE person (OTA bookings of private items: "Adult", "Child"…). */
const PERSONA_TIPO_RE_ = /\b(adult|adults|adulto|adultos|child|children|kid|kids|ni[ñn]o|ni[ñn]os|ni[ñn]a|menor|menores|infant|infante|beb[eé]|senior|person|persona|personas|student|estudiante|youth|joven)\b/i;
/** Round 82 (owner): group size from the Customer Prototype name, the way all OTA private rates are built in FareHarbor ("2 Adults", "4 Adultos").
 * Every pax customer must carry a prototype whose name starts with the same number N → N (the whole group); else null. */
function protoGrupo_(cust) {
  if (!cust.length) return null;
  let n = null;
  for (let i = 0; i < cust.length; i++) {
    const pr = cust[i] && cust[i].customer_type_rate && cust[i].customer_type_rate.customer_prototype;
    const m = pr && String(pr.display_name || '').match(/^\s*(\d{1,3})\b/);
    if (!m) return null;
    const k = Number(m[1]);
    if (!(k > 0) || (n !== null && k !== n)) return null;
    n = k;
  }
  return n;
}
/** Round 82: party size of a private OTA rate (customer_type_rate.minimum_party_size == maximum_party_size = N, same rate on every customer) → N, else null. */
function partySize_(cust) {
  const r = cust.map(c => c && c.customer_type_rate).filter(Boolean);
  if (!r.length || r.length !== cust.length) return null;
  const n = Number(r[0].minimum_party_size), m = Number(r[0].maximum_party_size);
  if (!(n > 0) || n !== m) return null;
  return r.every(x => Number(x.minimum_party_size) === n && Number(x.maximum_party_size) === n && x.pk === r[0].pk) ? n : null;
}
function custTypeName_(c) {
  const t = c && c.customer_type_rate && c.customer_type_rate.customer_type;
  return t ? String(t.singular || t.name || '') : '';
}
function bookingPax_(b, tour, M) {
  const cust = (b.customers || []).filter(c => typeUso_(M, c) === 'pax');
  const unidades = cust.length;
  const tipo = (tour && tour.tipo) || 'compartido';
  if (!unidades) return { pax: 0, unidades: 0, alerta: '' };
  if (tipo === 'compartido' || tipo === 'otro') return { pax: unidades, unidades: unidades, alerta: '' };

  const fields = (tour && tour.fields) || [];
  const cfvs = allCfvs_(b, M);
  // round 25: Tours col D (field pks) first when one of them has a value > 0; otherwise ANY field with Uso 'personas' and a value > 0.
  // (A col D that lists other pks, or a 0 in the listed field, must not hide the people count of the booking.)
  const sumOf = pred => { let t = null; cfvs.forEach(x => { if (!pred(x)) return; const n = cfvNumber_(x.v); if (n !== null && n > 0) t = (t || 0) + n; }); return t; };
  let people = fields.length ? sumOf(x => fields.indexOf(cfPk_(x.v)) >= 0) : null;
  if (people === null) people = sumOf(x => fieldUso_(M, x.v).uso === 'personas');
  let seats = null;
  cfvs.forEach(x => {
    if (fieldUso_(M, x.v).uso === 'seats') { const n = num_(x.v.value); if (n !== null && n > 0) seats = (seats || 0) + n; }
  });

  if (tipo === 'renta') return { pax: people !== null ? people : unidades, unidades: unidades, alerta: '' };
  // privado
  // round 82: OTA bookings (Viator…) of a private item come as per-person customer types (2 × Adult) without the people field → count them.
  if (people === null && seats === null) {
    const party = protoGrupo_(cust) || partySize_(cust); // round 82: OTA private rates = one Customer Prototype per group size ("2 Adults", "4 Adults")
    if (party) return { pax: party, unidades: unidades, alerta: '' };
    if (cust.every(c => PERSONA_TIPO_RE_.test(custTypeName_(c)))) return { pax: unidades, unidades: unidades, alerta: '' };
  }
  if (people === null && seats === null) return { pax: '', unidades: unidades, alerta: 'Falta # de personas' };
  if (people === null) return { pax: seats, unidades: unidades, alerta: 'Solo Seats (falta campo personas)' };
  // round 29: no "Personas ≠ Seats" alert (Omri); pax = people
  return { pax: people, unidades: unidades, alerta: '' };
}

// Estimated net revenue until Comercial's report replaces it:
// affiliate → invoice price; direct → amount paid (card fee not deducted)
function netEstimate_(b, M) {
  const c = v => (v === undefined || v === null || v === '') ? 0 : Number(v) / 100;
  if (b.affiliate_company && afilTipo_(M, b) === 'referral') return keptAmount_(b); // round 49: referral → the guest paid us: amount_paid minus refunds
  if (b.affiliate_company) return c(b.invoice_price);
  return Math.max(c(b.amount_paid), c(b.receipt_total)); // round 105: direct = the full total even when unpaid / partly paid (expected income, shown with "sin pagar")
}
/** Round 67: owner of La Ramona. His bookings are not our revenue. */
const SANTIAGO_NOMBRE_ = 'santiago perez grovas';
/**
 * Pure (round 67): is this booking Santiago Perez Grovas'? The webhook carries no pks: affiliate_company {name, shortname, currency}, booked_by {name}.
 * true = affiliate name matches, or affiliate shortname starts with 'santiagoperezgrovas'; with NO affiliate_company, booked_by.name matches (his old staff login).
 */
function esSantiago_(b) {
  if (!b || !precioCero_(b)) return false; // round 69: only a $0 booking is "Santiago's"; with a price it is a normal booking
  const ac = b.affiliate_company;
  if (ac && typeof ac === 'object') {
    if (gasNorm_(ac.name) === SANTIAGO_NOMBRE_) return true;
    return gasNorm_(ac.shortname).replace(/ /g, '').indexOf(SANTIAGO_NOMBRE_.replace(/ /g, '')) === 0;
  }
  const bb = b.booked_by;
  return !!bb && typeof bb === 'object' && gasNorm_(bb.name) === SANTIAGO_NOMBRE_;
}
/** Pure (round 69b): what the booking owes us is 0. With affiliate_company: invoice_price and amount_paid 0 / absent (receipt_total, the public total, is ignored). Without affiliate (staff login): receipt_total and amount_paid 0 / absent. */
function precioCero_(b) {
  const z = v => v === undefined || v === null || v === '' || Number(v) === 0;
  if (!b) return false;
  if (b.affiliate_company) return z(b.invoice_price) && z(b.amount_paid);
  return z(b.receipt_total) && z(b.amount_paid);
}
/** Pure (round 49): comparable key of an affiliate name (Afiliados tab Clave) */
function afilKey_(name) { return gasNorm_(name); }
/** Pure (round 49): 'billing' (default) | 'referral' of the booking's affiliate, from M.afil (Afiliados tab) */
function afilTipo_(M, b) {
  const name = b && b.affiliate_company && b.affiliate_company.name;
  const e = name && M && M.afil && M.afil[afilKey_(name)];
  return e && e.tipo === 'referral' ? 'referral' : 'billing';
}
/** Pure (round 49): affiliate names seen in a booking → acc.afil {clave: {name, t}} (first time seen kept) */
function afilObserve_(acc, b, t) {
  const name = b && b.affiliate_company && String(b.affiliate_company.name || '').replace(/\s+/g, ' ').trim();
  const k = name ? afilKey_(name) : '';
  if (!k) return acc;
  const ms = t instanceof Date ? t.getTime() : (typeof t === 'number' ? t : Date.parse(String(t || ''))), T = isNaN(ms) ? 0 : ms;
  acc.afil = acc.afil || {};
  const o = acc.afil[k];
  if (!o) acc.afil[k] = { name: name, t: T }; else if (T && (!o.t || T < o.t)) o.t = T;
  return acc;
}
/** Pure (round 49): rows to APPEND to Afiliados for observed names not yet known (known = M.afil or the tab's Clave list) → [[Clave, Nombre, 'billing', Visto primero, '']] */
function afilNuevos_(knownKeys, observed) {
  const known = {}; (knownKeys || []).forEach(k => { known[String(k)] = 1; });
  return Object.keys(observed || {}).filter(k => !known[k]).sort().map(k => [k, observed[k].name, 'billing', observed[k].t ? new Date(observed[k].t) : '', '']);
}

// ---- round 24: cancelled bookings ----
/** Pure: ISO text of a Date / date string ('' when empty or invalid) */
function isoOf_(v) {
  if (v === undefined || v === null || v === '') return '';
  const t = v instanceof Date ? v.getTime() : Date.parse(String(v));
  return isNaN(t) ? '' : new Date(t).toISOString();
}
/** Pure: money a CANCELLED booking kept = amount paid − refunds (MXN, never negative). 0 when nothing was paid. */
function keptAmount_(b) {
  const paid = Number(b && b.amount_paid), ref = reembolsadoTotal_(b || {});
  if (!isFinite(paid) || paid <= 0) return 0;
  return Math.max(0, Math.round((paid / 100 - (ref === '' ? 0 : Number(ref))) * 100) / 100);
}
/** Pure: estimate of the Ingreso neto of a cancelled booking = the netEstimate_ logic applied to the KEPT amount (direct → what was kept; affiliate → invoice price, never more than what was kept). */
function cancelNetEstimate_(b, kept, M) {
  if (b.affiliate_company && afilTipo_(M, b) === 'referral') return kept; // round 49: referral → what the guest paid us and we kept
  const inv = (b.invoice_price === undefined || b.invoice_price === null || b.invoice_price === '') ? 0 : Number(b.invoice_price) / 100;
  return b.affiliate_company && inv > 0 ? Math.min(inv, kept) : kept;
}
/** Pure: income of a cancelled customer booking → {kept, net, est}. kept = 0 → no income. Report value (Net Revenue Collected + fee, like exactNet_) wins over the estimate. */
function cancelIncome_(b, ing, M) {
  const kept = keptAmount_(b);
  if (!(kept > 0)) return { kept: 0, net: 0, est: false };
  ing = ing || {};
  const exact = netoReal_(ing, b);
  if (exact !== undefined) return { kept: kept, net: exact, est: false };
  return { kept: kept, net: sinIva_(b, Math.round(cancelNetEstimate_(b, kept, M) * 100) / 100), est: true };
}
/**
 * Pure: when was this booking cancelled? Looks in the payload for a timestamp under a key that mentions cancel
 * (cancelled_at, canceled_at, cancellation.cancelled_at, cancellation_date, …; ISO strings only). '' when the payload has none →
 * the caller falls back to the Raw "Recibido" time of the first payload that came with status cancelled.
 */
function cancelAtOf_(b) {
  let found = '';
  const iso = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) && !isNaN(Date.parse(v));
  const walk = (o, depth, inCancel) => {
    if (found || !o || typeof o !== 'object' || depth > 4) return;
    Object.keys(o).forEach(k => {
      if (found) return;
      const v = o[k];
      const direct = /cancel/i.test(k) && /(_at|_on|date|time)$|^cancel{1,2}ed$|^cancellation$/i.test(k);
      const nested = inCancel && /^(at|created_at|date|time|timestamp)$/i.test(k);
      if (iso(v) && (direct || nested)) found = isoOf_(v);
      else if (v && typeof v === 'object' && k !== 'availability' && k !== 'customers' && k !== 'payments') walk(v, depth + 1, inCancel || /cancel/i.test(k));
    });
  };
  walk(b || {}, 0, false);
  return found;
}
/** Pure: the 4 appended Reservas cells [Cobrado sin reembolso, Ingreso cancelada, Fuente, Cancelada (hora)]. Customer (non-OPS) bookings with status cancelled only. tc = Raw 'Recibido' of the first payload with status cancelled. */
function cancelCells_(b, status, ops, ing, tc, M) {
  if (status !== 'cancelled' || ops || esSantiago_(b)) return ['', '', '', '']; // round 67: Santiago is never income
  const c = cancelIncome_(b, ing, M);
  return [c.kept > 0 ? c.kept : '', c.kept > 0 ? c.net : '', c.kept > 0 && c.est ? 'estimado' : '', cancelAtOf_(b) || isoOf_(tc)];
}

function opsType_(b, M) {
  const t = (b.customers || []).map(c => typeUso_(M, c));
  let o = '';
  if (t.some(x => x === 'ops salida')) o = 'Salida';
  if (t.some(x => x === 'ops regreso')) o = o ? o + '+Regreso' : 'Regreso';
  return o;
}

function fmtDate_(iso, pattern) {
  if (!iso) return '';
  const d = new Date(iso);
  return (typeof Utilities !== 'undefined') ? fmtTz_(d, pattern)
    : (pattern === 'HH:mm' ? String(iso).slice(11, 16) : String(iso).slice(0, 10));
}
// Round 80: Utilities.formatDate is an Apps Script SERVICE call (slow, and 30-50 ms each on slow Google days). The finanzas loops call it thousands of times
// (per departure ×9, ymd_ inside sort comparators…): that is what turned "salidas" / "lecturas" from ~2 s into 150 s and got the run killed. America/Cancun has been a
// fixed UTC-5 (no DST) since 2015-02-01 02:00 local (08:00Z), so for those instants and the three patterns used in the loops the result is computed in pure JS (byte-identical);
// anything else (older instants, other patterns, invalid dates) still goes through Utilities.formatDate.
var CANCUN_FIJO_DESDE_ = Date.UTC(2015, 1, 1, 8); // var: a test can force the service path
const CANCUN_FIJO_HASTA_ = Date.UTC(9999, 11, 31);
function fmtTz_(d, pattern) {
  const t = d.getTime();
  if (!(t >= CANCUN_FIJO_DESDE_ && t < CANCUN_FIJO_HASTA_) || (pattern !== 'yyyy-MM-dd' && pattern !== 'HH:mm' && pattern !== 'yyyy-MM-dd HH:mm')) return Utilities.formatDate(d, TZ, pattern);
  const x = new Date(t - 5 * 3600000), p2 = n => (n < 10 ? '0' : '') + n;
  const day = x.getUTCFullYear() + '-' + p2(x.getUTCMonth() + 1) + '-' + p2(x.getUTCDate()), hm = p2(x.getUTCHours()) + ':' + p2(x.getUTCMinutes());
  return pattern === 'yyyy-MM-dd' ? day : pattern === 'HH:mm' ? hm : day + ' ' + hm;
}

/**
 * Resources used by a departure, from its active customer bookings (OPS bookings are not passed in):
 * booking.resource_uses[{pk, resource:{pk,name,short_name}, use_count}] → unique by resource pk, use_count summed, first name kept.
 * → [{pk, name, n}] in first-seen order. Names are stored without the ':' and '|' separators of the "Recursos pk" column.
 */
function resourcesFrom_(bookings) {
  const by = {}, order = [];
  (bookings || []).forEach(b => (b.resource_uses || []).forEach(u => {
    const r = (u && u.resource) || {};
    const pk = String(r.pk !== undefined && r.pk !== null ? r.pk : '');
    const name = String(r.name || r.short_name || '').replace(/[:|]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!pk && !name) return;
    const key = pk || 'n:' + name.toLowerCase();
    const n = Number(u.use_count);
    if (!by[key]) { by[key] = { pk: pk, name: name || ('Recurso ' + pk), n: 0 }; order.push(key); }
    by[key].n += isFinite(n) && u.use_count !== '' && u.use_count !== null ? n : 1;
  }));
  return order.map(k => by[k]);
}
/** Round 64 pure: resources of ONE booking payload as "pk:Name:n|…" ('' for OPS bookings or when the payload has no resource_uses) */
function bookingResText_(b, ops) {
  if (ops || !b) return '';
  return resourcesFrom_([b]).map(r => r.pk + ':' + r.name + ':' + r.n).join('|');
}
/** "pk:Name:n|pk:Name:n" (Salidas col "Recursos pk") → [{pk,name,n}] */
function resFromText_(t) {
  return String(t || '').split('|').filter(String).map(x => { const a = x.split(':'); return { pk: a[0], name: a.slice(1, -1).join(':'), n: Number(a[a.length - 1]) || 0 }; });
}
/** True when the Salidas header row is shorter than SAL_HEADERS (column added by a newer version) → history must be recomputed from Raw once */
function salHeaderStale_(headerRow) {
  return String((headerRow || [])[SAL_HEADERS.length - 1] || '') !== SAL_HEADERS[SAL_HEADERS.length - 1];
}
/** Same for Reservas (column 'Link FareHarbor' added at the end) */
function resHeaderStale_(headerRow) {
  return String((headerRow || [])[RES_HEADERS.length - 1] || '') !== RES_HEADERS[RES_HEADERS.length - 1];
}

/** Pure: rentals (Tours tipo 'renta') are the only items without bitácora; the Tours column 'Lleva bitácora' is no longer read. */
// Bitácora applies to every item except rentals and day passes (barco 'otro', e.g. 723914 Yak day pass, 721266 Carmelita Day Pass)
/** Round 63: departures (availability pk) where a bitácora can never be added (e.g. item archived in FareHarbor): Bitácora 'No aplica', no bitácora alerts anywhere. pk → reason */
const BIT_NO_APLICA_AV = { '2014354328': 'Item archivado en FareHarbor (27 nov)' };
function bitNoAplicaAv_(avPk) { return Object.prototype.hasOwnProperty.call(BIT_NO_APLICA_AV, String(avPk)); }
function bitacoraNoAplica_(tipo, barco) { return String(tipo || '').toLowerCase().trim() === 'renta' || norm_(barco) === 'otro'; }
// General HISTORY-VERSION flag (the name is historical; it is no longer only about bitácora): bump it whenever history must be recalculated from Raw once.
// '4' (25 Nov 2026): Costos adicionales amounts (Costos salida col S, Externos col I) and the Bitácora text of costo adicional/extras fields.
// '5' (26 Nov 2026): check-in / no-show (Reservas + Salidas columns, alert "No show: N"), Reservas Campos / Teléfono.
// '7' (26 Nov 2026): Bitácora Salida/Regreso per CUSTOMER type (one OPS booking with two customers); Bitácora gets column 'Customer pk'.
// '12' (27 Nov 2026): gasoline cost per departure = allocation of refuels (round 31); Costos salida gets 'Gasolina (L)' / 'Gasolina fuente'.
// '13' (28 Nov 2026): Monday fuel estimate starts on 16 Nov (GAS_EST_DESDE).
// '8' (26 Nov 2026): cancelled bookings (income kept = paid − refunds, Reservas/Salidas columns, cancel time), no automatic 50% for cancelled departures (round 24).
// '9' (27 Nov 2026): current FareHarbor names (items from Tours, resources from Recursos, customer types) in Salidas / Bitácora / Tripulación / Reservas; private pax = any 'personas' field (round 25).
// '6' (26 Nov 2026): Ingreso neto = Net Revenue Collected + Processing Fees (exactNet_); Externos amount from the Capitán Externo crew note (externoNota_), Costos salida counts it once.
const BITACORA_RULE_V = '43'; // round 143: «Rey» = El Rey, «no» = no hour meter. round 129 was '42'; // round 129: Ingreso neto without IVA. round 117 was '41'; // round 117: no boat-name alert for tablas / kayak, horómetro 'NA' accepted. round 110b was '40' // round 110b: FH reader recompute used the barco map as tours (tipo '?'); round 109 was '39' // round 109: missing horómetro / boat name alerts. round 105 was '38'; // round 105: direct bookings estimated at the full total (unpaid too). round 85 was '37'; // round 85: Salidas 'Horómetro' column + hour meter alerts. round 84 was '36'; // round 84: Tarifas cleanup (Hobie has no marinero; Arceo other boats = 0, no alert). round 82 was '35'; // round 74: Ignacio Arceo pay by duration (pontón), hora extra per person. round 73 was '33' // round 73: boat per OPS customer (field Uso 'barco'): Bitácora Barco per customer, per-boat Salidas 'Bitácora barcos'. round 72 was '32' // round 72: bitácora sides counted per customer (Salidas 'Bitácora barcos' counts, status). round 71 was '31'; round 71: Externos / Costos salida recalculated (external boat rental: empresa, app value wins over the note). round 69d was '30':  item 694472 always La Ramona (rental without resource). round 69b: Santiago price-zero test = invoice price for affiliate bookings. round 69 was '28'. round 69: Santiago = $0 bookings only; Santiago-only departures cost 0 (pay 'Santiago (sin costo)', no bitácora lines). round 68 was '27'. round 68 note: // round 68: Salidas pax exclude Santiago's guests; Costos salida 'Renta La Ramona'. round 67 was '26'; round 67: Santiago (Reservas 'Santiago', Salidas 'Solo Santiago', neto 0, bitácora No aplica). round 63 was '25'; // round 63: BIT_NO_APLICA_AV (availability 2014354328 → Bitácora 'No aplica'). round 58 was 24 // round 52: Salidas 'Titular' + desayuno por cantidad (Costos salida 'Desayuno detalle'). round 49: ground transport per hotel per day (Costos salida 'Transporte (MXN)', Reservas 'Transporte (hotel)') + affiliate type (Afiliados) → neto estimate. round 43 follows: round 43: base 4 h pay (Tarifas rows) recalculated. round 42 follows: // round 42: bitácora status per bitácora (unassigned counts, no "¿De qué barco?" alert, Bitácora barcos per booking). round 41 follows: round 41: bitácora per boat (Bitácora 'Barco', Salidas 'Bitácora barcos', per-boat alerts, gasoline by boat group). round 39 follows: // round 39: café = fixed grams per departure × price per kg (not per person). round 37 follows: round 37: gasolina / fruta / café costed with the weekly estimate (Estimados). round 36: café checkbox, fruta estimate per person, no Costos adicionales from bitácora text, "Regreso en cero" alert
// Items that got OPS · Salida/Regreso bitácora fields in FareHarbor on 24 Nov 2026 → Tours "Lleva bitácora" = sí (sheet record only)
const BITACORA_SI_20261124 = [244134, 398421, 243654, 398153, 337343, 337931, 398154, 703654, 689738, 185852, 703536, 770935];
function markBitacoraSi_(ss) {
  const sh = sheetByName_(ss, 'Tours'); if (!sh || sh.getLastRow() < 2) return 0;
  const n = sh.getLastRow() - 1, rng = sh.getRange(2, 1, n, 5), v = rng.getValues(); let c = 0;
  v.forEach(r => { if (BITACORA_SI_20261124.indexOf(Number(r[0])) >= 0 && !/^s/i.test(String(r[4]))) { r[4] = 'sí'; c++; } });
  if (c) sh.getRange(2, 5, n, 1).setValues(v.map(r => [r[4]]));
  return c;
}
/** Pure: true when the stored rule version differs → Salidas must be recomputed once. */
function bitacoraRuleStale_(stored) { return String(stored || '') !== BITACORA_RULE_V; }


// ---------------- Check-in (round 6) ----------------
/**
 * Pure: FareHarbor customer.checkin_status → 'in' | 'noshow' | 'pending'.
 * null/undefined/'' → pending; object/string whose type or name matches no-show → noshow; "not checked in" → pending; anything else non-null → in.
 */
function checkinOf_(c) {
  const st = c ? c.checkin_status : null;
  if (st === null || st === undefined || st === '' || st === false) return 'pending';
  const txt = (typeof st === 'object') ? [st.type, st.name].filter(x => x !== undefined && x !== null).map(String).join(' ') : String(st);
  if (/no[\s_-]?show/i.test(txt)) return 'noshow';
  if (/not[\s_-]?checked|un[\s_-]?checked/i.test(txt)) return 'pending';
  return 'in';
}
/** Pure: check-in of one booking over its pax customers only (OPS / 'no cuenta' excluded) → {in, ns, pend, n, det:"Adult:in|Adult:pending"} */
function checkinSummary_(b, M) {
  const o = { in: 0, ns: 0, pend: 0, n: 0, det: [] };
  (b.customers || []).forEach(c => {
    if (typeUso_(M, c) !== 'pax') return;
    const k = checkinOf_(c);
    o.n++;
    if (k === 'in') o.in++; else if (k === 'noshow') o.ns++; else o.pend++;
    o.det.push(String(custType_(c) || 'Cliente').replace(/[:|]/g, ' ').replace(/\s+/g, ' ').trim() + ':' + (k === 'in' ? 'in' : k === 'noshow' ? 'noshow' : 'pending'));
  });
  o.det = o.det.join('|');
  return o;
}
/** "2 de 3" (text, so Sheets never turns it into a date); '' when there are no pax customers */
function checkinText_(n, total) { return total ? n + ' de ' + total : ''; }
/** Pure: "2 de 3" → {in, n} or null */
function parseCheckin_(t) {
  const m = /^\s*(\d+)\s*(?:de|\/)\s*(\d+)\s*$/.exec(String(t === null || t === undefined ? '' : t));
  return m ? { in: Number(m[1]), n: Number(m[2]) } : null;
}
/**
 * Pure: booking-level and customer-level custom field answers that are not bitácora/OPS fields → "Name: value | Name: value" (max ~500 chars).
 * Excluded: fields of non-pax (OPS) customers, and Uso producto / hora extra / extras / costo adicional. Identical pairs are collapsed ("× 3").
 */
function camposText_(b, M) {
  const seen = {}, order = [];
  allCfvs_(b, M).forEach(x => {
    if (x.ops) return;
    const u = fieldUso_(M, x.v).uso;
    if (/^(producto|hora extra|traslado|extras|costo adicional)$/.test(u)) return;
    const raw = (x.v.display_value !== undefined && x.v.display_value !== null && x.v.display_value !== '') ? x.v.display_value : x.v.value;
    const val = String(raw === undefined || raw === null ? '' : raw).replace(/\s+/g, ' ').trim();
    if (!val) return;
    const key = (cfName_(x.v) || 'Campo') + ': ' + val.replace(/\|/g, '/');
    if (!seen[key]) { seen[key] = 0; order.push(key); }
    seen[key]++;
  });
  const t = order.map(k => k + (seen[k] > 1 ? ' ×' + seen[k] : '')).join(' | ');
  return t.length > 500 ? t.slice(0, 499) + '…' : t;
}
function phoneOf_(b) { const c = (b && b.contact) || {}; return String(c.normalized_phone || c.phone || '').trim(); }

/**
 * One departure from its bookings (latest version of each).
 * list: [{b, status, row}] → {salida:[], bit:[[...]], crew:[[...]]}
 */
// ---------------- Round 41: bitácora per boat ----------------
// FareHarbor (1 Dec 2026): each bitácora booking (OPS · Bitácora) carries the BOAT NAME as its contact name; a departure has one bitácora per boat (up to 5).
// Departures before this date have the old single bitácora ("Bitacora"): they keep the old whole-departure rule (no per-boat alerts / status), only the Barco column is filled when the name matches.
const BIT_BARCO_DESDE = '2026-12-01';
/** Pure: comparable identity of a boat name — known boats by canonical label (aliases / accents / "Ponton _ La Flaca"), anything else by its normalized text */
function boatKey_(x) { const g = gasBarco_(x); return g ? 'b:' + g.barco : 'n:' + gasNorm_(x); }
/**
 * Pure: which boat of the departure is this bitácora (OPS booking contact name)? depBoats = boat names/labels of the departure (any form, e.g. "Ponton _ La Flaca", "La Flaca", "El Cormoran").
 * → {barco (label of the departure's boat, '' = unassigned), match: 'exact' | 'parcial' | 'unico' | 'ninguno' | 'otro', otro (label of the different known boat when match 'otro')}
 *  exact = same boat (case / accents / punctuation / aliases ignored); parcial = whole-word containment ("flaca" → La Flaca), only when it points to ONE boat.
 *  One boat on the departure: the bitácora goes to it whatever its name ('unico'; 'otro' when the name is a DIFFERENT known boat, still assigned to the departure's boat). Two or more: no match → '' ('ninguno' / 'otro').
 */
function bitBarco_(contactName, depBoats) {
  const raw = String(contactName === undefined || contactName === null ? '' : contactName).trim(), n = gasNorm_(raw), seen = {}, boats = [];
  (depBoats || []).forEach(x => {
    const nx = gasNorm_(x); if (!nx) return;
    const k = boatKey_(x); if (seen[k]) return; seen[k] = true;
    const g = gasBarco_(x); boats.push({ label: g ? g.barco : String(x).replace(/\s+/g, ' ').trim(), key: k, n: gasNorm_(g ? g.barco : x) });
  });
  const known = n ? gasBarco_(raw) : null;
  let hit = null, match = 'ninguno';
  if (n) {
    hit = boats.filter(b => b.n === n || (known && b.key === 'b:' + known.barco))[0] || null;
    if (hit) match = 'exact';
    else if (n.length >= 3) {
      const par = boats.filter(b => (' ' + b.n + ' ').indexOf(' ' + n + ' ') >= 0 || (' ' + n + ' ').indexOf(' ' + b.n + ' ') >= 0);
      if (par.length === 1) { hit = par[0]; match = 'parcial'; }
    }
  }
  if (hit) return { barco: hit.label, match: match };
  if (boats.length === 1) return known ? { barco: boats[0].label, match: 'otro', otro: known.barco } : { barco: boats[0].label, match: 'unico' };
  return known ? { barco: '', match: 'otro', otro: known.barco } : { barco: '', match: 'ninguno' };
}
/** Pure: unique boats (by identity) from a list of names → labels (known boats by canonical label) */
function boatLabels_(names) {
  const seen = {}, out = [];
  (names || []).forEach(x => { if (!gasNorm_(x)) return; const k = boatKey_(x); if (seen[k]) return; seen[k] = true; const g = gasBarco_(x); out.push(g ? g.barco : String(x).replace(/\s+/g, ' ').trim()); });
  return out;
}
/**
 * Pure: boats of a departure and the bitácora assigned to each. opsBk = active OPS bookings [{b}], resources = [{name}] (guest bookings, current names), crewList = availability.crew_members.
 * Boats = known boats among the resources + boats in the crew notes ("Barco: …", external captains excluded); none → the known boats named by the bitácoras themselves.
 * → {boats: [{label, S, R}], ents: [{pk, barco, S, R}], asg: {bookingPk: label}, alerts: [...], strict, n (expected bitácoras = boats), idaN, regN}.
 *  Round 42: status is per BITÁCORA, not per boat. A departure needs one bitácora per boat; done count = bitácoras (assigned OR not) that have the side, capped at the number of boats.
 *  strict = per-boat rules apply (departure on/after BIT_BARCO_DESDE and at least one boat). alerts (only when strict): "Bitácora de <name> en salida de <boat>" (one boat, name of another known boat; quiet in the app).
 *  An unassigned bitácora (2+ boats, name matches none) raises NO alert: the app only shows a quiet "Sin barco" note.
 */
/** Pure (round 72): number of distinct OPS customers (customer pk) of that side ('ops salida' | 'ops regreso') in a booking; no customer pks in the payload → 1 (per booking). */
function opsSideCount_(b, uso, M) {
  const cs = (b.customers || []).filter(c => typeUso_(M, c) === uso), pks = {};
  cs.forEach(c => { if (c.pk !== undefined && c.pk !== null && c.pk !== '') pks[String(c.pk)] = 1; });
  return Math.max(1, Object.keys(pks).length);
}
/** Pure (round 73): text typed in the customer's `barco` field (Uso 'barco'); '' when none */
function custBarcoValue_(c, M) {
  let out = '';
  ((c && c.custom_field_values) || []).forEach(v => {
    if (fieldUso_(M, v, { ops: true }).uso !== 'barco') return;
    const t = (v.display_value !== undefined && v.display_value !== null) ? String(v.display_value) : String(v.value === undefined || v.value === null ? '' : v.value);
    if (t.trim()) out = t.trim();
  });
  return out;
}
/** Pure (round 73): boat of a typed name: a boat of the departure (exact / whole-word / alias: "flaca" = La Flaca) → its label; another known boat → canonical label; anything else (external boat) → the text as typed (trimmed) */
function bitBarcoTyped_(txt, depBoats) {
  const raw = String(txt === undefined || txt === null ? '' : txt).replace(/\s+/g, ' ').trim(); if (!raw) return '';
  const r = bitBarco_(raw, depBoats);
  if ((r.match === 'exact' || r.match === 'parcial') && r.barco) return r.barco;
  const k = gasBarco_(raw); return k ? k.barco : raw;
}
function bitBarcos_(opsBk, resources, crewList, fecha, M) {
  const nameOf = x => String(((x.b || {}).contact || {}).name || '').trim();
  const opsCusts = x => (x.b.customers || []).map(c => ({ c: c, uso: typeUso_(M, c) })).filter(o => o.uso === 'ops salida' || o.uso === 'ops regreso');
  let dep = boatLabels_((resources || []).map(r => r.name).filter(n => gasBarco_(n)).concat((crewList || []).filter(m => !/extern/i.test(((m.user || {}).name || '') + ' ' + ((m.user || {}).username || ''))).map(m => barcoNota_(m.note)).filter(Boolean)));
  if (!dep.length) dep = boatLabels_(opsBk.map(nameOf).filter(n => gasBarco_(n)).concat([].concat.apply([], opsBk.map(x => opsCusts(x).map(o => custBarcoValue_(o.c, M)))).filter(n => gasBarco_(n))));
  const strict = String(fecha || '') >= BIT_BARCO_DESDE && dep.length > 0, boats = dep.map(l => ({ label: l, S: false, R: false })), asg = {}, alerts = [], ents = [], custBoat = {}, byBoat = {};
  const flag = (barco, e) => { const bt = boats.filter(b => b.label === barco)[0]; if (bt) { if (e.S) bt.S = true; if (e.R) bt.R = true; } };
  opsBk.forEach(x => {
    const r = bitBarco_(nameOf(x), dep), pk = String(x.b.pk), t = opsType_(x.b, M);
    asg[pk] = r.barco;
    // round 73: customers that typed a boat (field Uso 'barco') are grouped by BOAT across bookings and customers; boats not on the departure (external) stay per-booking for the counts
    const cs = opsCusts(x).map(o => ({ o: o, bo: bitBarcoTyped_(custBarcoValue_(o.c, M), dep) })), typed = cs.filter(z => z.bo);
    typed.forEach(z => { if (z.o.c.pk !== undefined && z.o.c.pk !== null && z.o.c.pk !== '') custBoat[String(z.o.c.pk)] = z.bo; });
    const grp = typed.filter(z => dep.indexOf(z.bo) >= 0);
    if (!typed.length) { // fallback = round 41 / 42 / 72 behaviour (booking contact name)
      const e = { pk: pk, barco: r.barco, S: /Salida/.test(t), R: /Regreso/.test(t) }; ents.push(e);
      e.sn = e.S ? opsSideCount_(x.b, 'ops salida', M) : 0; e.rn = e.R ? opsSideCount_(x.b, 'ops regreso', M) : 0; // round 72: bitácoras counted per CUSTOMER
      flag(r.barco, e);
    } else {
      grp.forEach(z => {
        let e = byBoat[z.bo]; if (!e) { e = byBoat[z.bo] = { pk: pk, pks: [], barco: z.bo, S: false, R: false, sn: 0, rn: 0, byBoat: true }; ents.push(e); }
        if (e.pks.indexOf(pk) < 0) e.pks.push(pk);
        if (z.o.uso === 'ops salida') { e.S = true; e.sn = 1; } else { e.R = true; e.rn = 1; }
      });
      const rest = cs.filter(z => grp.indexOf(z) < 0), remS = rest.filter(z => z.o.uso === 'ops salida').length, remR = rest.filter(z => z.o.uso === 'ops regreso').length;
      if (remS || remR) {
        const bar = rest.every(z => z.bo) ? '' : r.barco; // only external boats typed → unassigned
        if (bar && byBoat[bar]) { const e = byBoat[bar]; if (e.pks.indexOf(pk) < 0) e.pks.push(pk); if (remS) { e.S = true; e.sn = 1; } if (remR) { e.R = true; e.rn = 1; } }
        else { const e = { pk: pk, barco: bar, S: remS > 0, R: remR > 0, sn: remS, rn: remR }; ents.push(e); flag(bar, e); }
      }
      grp.forEach(z => flag(z.bo, { S: z.o.uso === 'ops salida', R: z.o.uso === 'ops regreso' }));
    }
    if (strict && dep.length === 1 && r.match === 'otro' && !typed.length) alerts.push('Bitácora de ' + nameOf(x) + ' en salida de ' + dep[0]);
  });
  const n = boats.length;
  return { boats: boats, ents: ents, asg: asg, custBoat: custBoat, alerts: alerts, strict: strict, n: n, idaN: Math.min(n, ents.reduce((a, e) => a + (e.S ? e.sn : 0), 0)), regN: Math.min(n, ents.reduce((a, e) => a + (e.R ? e.rn : 0), 0)) };
}
// ---------------- Round 85: horómetro (engine hour meter) per boat ----------------
/** Pure: reading typed as text → number or null. "1236.2", "1,236.2", "1.236,2", "1236,2" (comma alone with 1-2 decimals = decimal), "1,236" (3 digits after a lone comma = thousands), "1236.2 h". */
function parseHorometro_(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return isFinite(v) && v >= 0 ? v : null;
  let t = String(v).toLowerCase().replace(/[hrs\s\u00a0]/g, '').replace(/[^\d.,]/g, '');
  if (!/\d/.test(t)) return null;
  const nd = (x, c) => x.split(c).length - 1;
  if (t.indexOf(',') >= 0 && t.indexOf('.') >= 0) {
    const dec = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.', mil = dec === ',' ? '.' : ',';
    t = t.split(mil).join('').replace(dec, '.');
  } else if (t.indexOf(',') >= 0) {
    const i = t.lastIndexOf(','), after = t.length - i - 1;
    if (nd(t, ',') === 1 && after >= 1 && after <= 2) t = t.replace(',', '.'); else t = t.split(',').join('');
  } else if (nd(t, '.') > 1) t = t.split('.').join('');
  const n = Number(t); return isFinite(n) && n >= 0 && t !== '' && t !== '.' ? n : null;
}
const HM_TOL = 0.05; // hours of tolerance when comparing readings
const HM_SALTO = 0.2;  // round 131: a salida more than this above the last regreso = hours nobody wrote down
const HM_MARGEN = 0.5; // round 132 (owner: 3.6 h in a 3 h tour needs a warning; was 1): engine hours allowed above the tour's duration
const hmR1_ = n => Math.round(n * 10) / 10;
/** Pure: Bitácora rows → [{barco, s, r, h}] (one per boat; s / r = reading or null; h = r − s rounded to 0.1, null when one is missing). Boat = row Barco; empty → defaultBoat (the departure's only boat) → ''. Last value wins when several rows of a boat carry the same reading. */
function horometroLecturas_(bitRows, M, defaultBoat) {
  const by = {}, order = [];
  (bitRows || []).forEach(r => {
    const uso = bitUso_(r, M).uso; if (uso !== 'horometro salida' && uso !== 'horometro regreso') return;
    const v = parseHorometro_(String(r[9] || '') !== '' ? r[9] : r[8]); if (v === null) return;
    const b = String(r[BIT_BARCO] || defaultBoat || '');
    if (!by[b]) { by[b] = { barco: b, s: null, r: null }; order.push(b); }
    if (uso === 'horometro salida') by[b].s = v; else by[b].r = v;
  });
  return order.map(b => { const x = by[b]; x.h = x.s !== null && x.r !== null ? hmR1_(x.r - x.s) : null; return x; });
}
/**
 * Round 109 (owner): what the crew left empty on the bitácora, per OPS customer, from HM_DESDE_.
 * Horómetro: required on boats with an engine (Tours Barco pontón / catamarán / monocasco); the boat is the typed
 * "Barco" (else the booking's contact name); a typed boat that is not ours (external) or a Hobie never needs it.
 * Barco: every OPS customer should have the boat typed. → {hm: [{barco, lado}], sinNombre: N}
 */
var HM_DESDE_ = '2026-12-20';
const HM_MOTOR_ = ['ponton', 'catamaran', 'monocasco'];
function bitFaltantes_(opsBk, M, tourBarco, fecha) {
  const out = { hm: [], sinNombre: 0 };
  if (String(fecha || '') < HM_DESDE_) return out;
  const motor = HM_MOTOR_.indexOf(norm_(tourBarco)) >= 0, conBarco = motor || norm_(tourBarco) === 'hobie', seen = {};
  (opsBk || []).forEach(x => ((x.b || {}).customers || []).forEach(c => {
    const uso = typeUso_(M, c); if (uso !== 'ops salida' && uso !== 'ops regreso') return;
    const typed = custBarcoValue_(c, M);
    if (!typed && conBarco) out.sinNombre++; // round 117: tablas / kayak have no boat name
    if (!motor) return;
    const name = typed || String(((x.b || {}).contact || {}).name || '').trim(), g = gasBarco_(name);
    if (typed && !g) return;                 // external boat
    if (g && g.grupo === 'hobie') return;
    const want = uso === 'ops salida' ? 'horometro salida' : 'horometro regreso';
    const has = (c.custom_field_values || []).some(v => {
      if (fieldUso_(M, v, { ops: true }).uso !== want) return false;
      const t = (v.display_value !== undefined && v.display_value !== null) ? v.display_value : v.value;
      return hmNA_(t) || parseHorometro_(t === undefined || t === null ? '' : t) !== null; // round 117: "NA" = the boat has no hour meter
    });
    if (has) return;
    const e = { barco: g ? g.barco : '', lado: uso === 'ops salida' ? 'salida' : 'regreso' }, k = e.barco + '|' + e.lado;
    if (!seen[k]) { seen[k] = 1; out.hm.push(e); }
  }));
  return out;
}
/** Pure (round 117): the crew wrote NA / N/A / no aplica / no tiene in the horómetro field (boat without an hour meter). */
function hmNA_(v) { return /^\s*(n\s*\/?\s*a|no|no\s+aplica\w*|no\s+tiene|sin\s+hor[oó]metro|extern[oa])\s*[.\-]*\s*$/i.test(String(v === undefined || v === null ? '' : v)); }
function bitFaltantesAlertas_(f) {
  const by = {}, order = [];
  (f.hm || []).forEach(e => { if (!by[e.barco]) { by[e.barco] = []; order.push(e.barco); } by[e.barco].push(e.lado); });
  const out = order.map(b => 'Falta horómetro de ' + (by[b].length > 1 ? 'salida y regreso' : by[b][0]) + (b ? ' (' + b + ')' : ''));
  if (f.sinNombre > 0) out.push('Bitácora sin nombre del barco');
  return out;
}

/** Pure: Salidas 'Horómetro' text ("Huracán:1236.2-1239.8|?:100-") ← lecturas ('?' = boat unknown) */
function horometroText_(lects) {
  return (lects || []).map(x => (x.barco || '?') + ':' + (x.s === null || x.s === undefined ? '' : x.s) + '-' + (x.r === null || x.r === undefined ? '' : x.r)).join('|');
}
/** Pure: text → [{barco, s, r, h}] ([] when empty / garbage) */
function horometroFromText_(t) {
  return String(t || '').split('|').filter(String).map(x => {
    const i = x.lastIndexOf(':'); if (i < 0) return null;
    const b = x.slice(0, i), m = /^(\d*\.?\d*)-(\d*\.?\d*)$/.exec(x.slice(i + 1)); if (!m) return null;
    const s = m[1] === '' ? null : Number(m[1]), r = m[2] === '' ? null : Number(m[2]);
    return { barco: b === '?' ? '' : b, s: s, r: r, h: s !== null && r !== null ? hmR1_(r - s) : null };
  }).filter(Boolean);
}
/** Pure: alerts inside ONE departure: regreso < salida (per boat). */
function horometroAlertas_(lects) {
  return (lects || []).filter(x => x.s !== null && x.r !== null && x.r < x.s - HM_TOL).map(x => 'Horómetro: regreso menor que salida' + (x.barco ? ' (' + x.barco + ')' : ''));
}
/**
 * Round 143 (real case El Rey, 22 Dec): the crew types the reading without its decimal point (138.1 → "1381"), so 1.6 h look like 16.
 * Whole numbers are read as tenths when that is the only reading that fits: both sides whole, more hours than the tour, and ÷10 fits;
 * afterwards a whole number that ÷10 continues the boat's last reading. FareHarbor is not changed. deps = [{t, dur, lects}] → new lects in d.lects, with pt: true.
 */
function horometroPunto_(deps) {
  const last = {}, hay = v => v !== null && v !== undefined, ent = v => !hay(v) || Number.isInteger(v), r1 = v => hay(v) ? hmR1_(v / 10) : v;
  (deps || []).filter(d => d && d.lects && d.lects.length).slice().sort((a, b) => (a.t - b.t) || String(a.av).localeCompare(String(b.av))).forEach(d => {
    d.lects = d.lects.map(x => {
      if (!x.barco || (!hay(x.s) && !hay(x.r))) return x;
      const k = boatKey_(x.barco), p = last[k], max = (d.dur > 0 ? d.dur : 3) + HM_MARGEN, v = hay(x.s) ? x.s : x.r;
      const par = ent(x.s) && ent(x.r) && hay(x.s) && hay(x.r) && x.r - x.s > max && (x.r - x.s) / 10 <= max;
      const sigue = ent(x.s) && ent(x.r) && p !== undefined && p.pt && v / 10 >= p.v - HM_TOL && v / 10 <= p.v + 30 && v > p.v + 30;
      const y = par || sigue ? { barco: x.barco, s: r1(x.s), r: r1(x.r), pt: true } : x;
      if (y.pt) y.h = hay(y.s) && hay(y.r) ? hmR1_(y.r - y.s) : null;
      last[k] = { v: hay(y.r) ? y.r : y.s, pt: !!y.pt || !!(p && p.pt) };
      return y;
    });
  });
  return deps;
}
/** Salidas rows of the engine-room users (activos.gs): [{t, fin, hm}] → the same rows with the decimal point put back */
function horometroPuntoSal_(sal) {
  const l = (sal || []).filter(x => x.hm && x.hm.length).map(x => ({ x: x, av: x.av, t: x.t, dur: x.dur || 0, lects: x.hm }));
  horometroPunto_(l).forEach(d => { d.x.hm = d.lects; }); return sal;
}
/** Pure: across departures, per boat in date / time order: a salida lower than the previous known regreso (more than HM_TOL) → alert on the LATER departure.
 *  Round 131: also a salida above the last regreso (gap) and more engine hours than the tour (needs dur = hours).
 *  deps = [{av, t (start ms), dur, lects: [{barco, s, r}]}] → {av: ['Horómetro: salida menor que el regreso anterior (Huracán)']}. Boats without a name are skipped (cannot be chained). */
function horometroCruce_(deps) {
  const out = {}, last = {};
  (deps || []).filter(d => d && d.lects && d.lects.length).slice().sort((a, b) => (a.t - b.t) || String(a.av).localeCompare(String(b.av))).forEach(d => {
    d.lects.forEach(x => {
      if (!x.barco) return; const k = boatKey_(x.barco), p = last[k];
      const hay = v => v !== null && v !== undefined, add = t => { (out[d.av] = out[d.av] || []).push(t); }, n = v => (Math.round(v * 10) / 10).toLocaleString('en-US');
      if (hay(x.s) && p !== undefined && x.s < p - HM_TOL) add('Horómetro: salida menor que el regreso anterior (' + x.barco + ')');
      else if (hay(x.s) && p !== undefined && x.s > p + HM_SALTO + 1e-9) add('Horómetro: salió en ' + n(x.s) + ' h y el último regreso fue ' + n(p) + ' h (' + x.barco + ')');
      // round 131: more engine hours than the tour lasts (a missing decimal point is already put back by horometroPunto_)
      if (d.dur > 0 && hay(x.s) && hay(x.r) && x.r - x.s > d.dur + HM_MARGEN + 1e-9) {
        add('Horómetro: ' + n(x.r - x.s) + ' h de motor en un tour de ' + n(d.dur) + ' h (' + x.barco + ')');
      }
      if (hay(x.r) && hay(x.s) && x.r < x.s - HM_TOL) last[k] = x.s; // an impossible regreso never becomes the reference of the next departure
      else if (x.r !== null && x.r !== undefined) last[k] = x.r; else if (x.s !== null && x.s !== undefined) last[k] = p === undefined ? x.s : Math.max(p, x.s);
    });
  });
  return out;
}
/** Pure (round 42): Salidas 'Bitácora barcos' text of a departure — one entry per bitácora booking "<boat>#<pk>:SR" ('' boat = unassigned: "#<pk>:S"), then one "<boat>:-" per boat without an assigned bitácora. '' when per-boat rules do not apply. */
function boatsText_(pb) {
  if (!pb.strict || !pb.boats.length) return '';
  const t = pb.ents.map(e => e.barco + '#' + (e.pks && e.pks.length > 1 ? e.pks.join('+') : e.pk) + ':' + ((e.S ? 'S' + (e.sn > 1 ? e.sn : '') : '') + (e.R ? 'R' + (e.rn > 1 ? e.rn : '') : '') || '-')); // round 72: count after the letter only when > 1 ("S2R2"); old strings (no count) = 1
  pb.boats.filter(b => !pb.ents.some(e => e.barco === b.label)).forEach(b => t.push(b.label + ':-'));
  return t.join('|');
}
/**
 * Pure: Bitácora rows → [{barco, rows}] in order of first appearance. Round 42: one group per bitácora BOOKING: bookings assigned to the same boat are merged under the boat name;
 * unassigned bookings each get their own group labelled "#<booking pk>" — unless one of them lacks the Salida or the Regreso side (old split shape: separate Salida / Regreso bookings),
 * in which case all unassigned rows stay in ONE group labelled '' so the comparison still sees both sides.
 */
function bitGrupos_(bitRows) {
  const rows = bitRows || [], un = rows.filter(r => !r[BIT_BARCO]);
  const bookings = {}; un.forEach(r => { const k = String(r[4]); (bookings[k] = bookings[k] || []).push(r); });
  const split = Object.keys(bookings).every(k => bookings[k].some(r => r[5] === 'Salida') && bookings[k].some(r => r[5] === 'Regreso'));
  const by = {}, out = [];
  rows.forEach(r => {
    const k = r[BIT_BARCO] ? String(r[BIT_BARCO]) : split ? '#' + r[4] : '';
    if (!by[k]) { by[k] = { barco: k, rows: [] }; out.push(by[k]); } by[k].rows.push(r);
  });
  return out;
}
/** Pure (round 41 / 42): bitErrores_ evaluated PER BITÁCORA. One group → as before (no boat label). 2+ groups → each on its own, entries carry `barco` (boat name or "#pk"); a group without Salida or without Regreso rows has nothing to compare and is skipped. */
function bitErroresBarcos_(bitRows, productos, M) {
  const g = bitGrupos_(bitRows);
  if (g.length <= 1) return bitErrores_(bitRows, productos, M);
  const out = [];
  g.forEach(x => { if (x.rows.some(r => r[5] === 'Salida') && x.rows.some(r => r[5] === 'Regreso')) bitErrores_(x.rows, productos, M).forEach(e => { e.barco = x.barco; out.push(e); }); });
  return out;
}
/** Pure (round 41 / 42): regresoEnCero_ PER BITÁCORA → labels with the problem ([''] = the single / legacy bitácora; boat name or "#pk" otherwise) */
function regresoCeroBarcos_(bitRows, productos, M) {
  const g = bitGrupos_(bitRows);
  if (g.length <= 1) return regresoEnCero_(bitRows, productos, M) ? [''] : [];
  return g.filter(x => x.rows.some(r => r[5] === 'Salida') && x.rows.some(r => r[5] === 'Regreso') && regresoEnCero_(x.rows, productos, M)).map(x => x.barco);
}
function regresoCeroTexto_(barco) { return barco ? REGRESO_CERO_TXT + ' (' + barco + ')' : REGRESO_CERO_TXT; }
/** Pure: Salidas 'Bitácora barcos' text → [{barco, pk, ida, reg, none}] ([] when empty). Entry "<boat>#<pk>:SR" = a bitácora booking; "<boat>:-" = a boat with no bitácora (none). */
function boatsFromText_(t) {
  return String(t || '').split('|').filter(String).map(x => {
    const i = x.lastIndexOf(':'), f = i < 0 ? '' : x.slice(i + 1), head = i < 0 ? x : x.slice(0, i), h = head.lastIndexOf('#');
    const o = { barco: h < 0 ? head : head.slice(0, h), pk: h < 0 ? '' : head.slice(h + 1).split('+')[0], ida: f.indexOf('S') >= 0, reg: f.indexOf('R') >= 0, none: h < 0 };
    if (h >= 0 && head.indexOf('+', h) > 0) o.pks = head.slice(h + 1).split('+').filter(String); // round 73: boat entry spanning several bookings "<boat>#<pk1>+<pk2>:SR"
    const ms = /S(\d+)/.exec(f), mr = /R(\d+)/.exec(f); // round 72: customers per side (only present when > 1)
    if (ms && Number(ms[1]) > 1) o.si = Number(ms[1]); if (mr && Number(mr[1]) > 1) o.ri = Number(mr[1]);
    return o;
  });
}
/** Pure (round 52): headline of the departure = availability.headline of the LATEST active customer booking that has one ('' if none). */
function titularDe_(custBk) {
  let h = '';
  (custBk || []).forEach(x => { const v = x && x.b && x.b.availability && x.b.availability.headline; if (v != null && String(v).trim() !== '') h = String(v).trim(); });
  return h;
}
function computeSalida_(avPk, list, tours, now, ing, M) {
  ing = ing || {};
  const first = (list[0] || {}).b || {};
  const av = first.availability || {};
  const item = av.item || {};
  const tour = tours[String(item.pk)] || { tipo: '?', fields: [], bitacora: false };
  const itemName = tour.nombre || item.name || ''; // round 25: latest FareHarbor name (Tours col B), payload name as fallback
  const fecha = fmtDate_(av.start_at, 'yyyy-MM-dd'), hora = fmtDate_(av.start_at, 'HH:mm');
  const active = list.filter(x => x.b.status === 'booked');
  const opsBk = active.filter(x => opsType_(x.b, M));
  const custBk = active.filter(x => !opsType_(x.b, M));
  // round 24: cancelled CUSTOMER bookings that kept money count as income (never as pax / unidades / check-in / departure)
  const cancBk = list.filter(x => x.b.status === 'cancelled' && !opsType_(x.b, M) && !esSantiago_(x.b));

  let pax = 0, unidades = 0, paxPend = false, ingreso = 0, estimados = 0;
  custBk.forEach(x => {
    if (esSantiago_(x.b)) return; // round 67: Santiago's bookings are not our revenue (no income, no estimate)
    const exact = netoReal_(ing, x.b);
    if (exact !== undefined) ingreso += exact; else { ingreso += sinIva_(x.b, netEstimate_(x.b, M)); estimados++; }
  });
  let cobroCanc = 0, cancHora = '';
  cancBk.forEach(x => {
    const c = cancelIncome_(x.b, ing, M);
    if (c.kept > 0) { cobroCanc += c.net; if (c.est) estimados++; }
    const at = cancelAtOf_(x.b) || isoOf_(x.tc);
    if (at && at > cancHora) cancHora = at; // the departure became fully cancelled with the LAST cancellation
  });
  cobroCanc = Math.round(cobroCanc * 100) / 100; ingreso += cobroCanc;
  const cancelada = !custBk.length && cancBk.length > 0;
  const startMs = Date.parse(av.start_at), cancMin = cancelada && cancHora && !isNaN(startMs) ? Math.round((startMs - Date.parse(cancHora)) / 60000) : '';
  const alerts = [];
  custBk.forEach(x => {
    const p = bookingPax_(x.b, tour, M);
    if (esSantiago_(x.b)) return; // round 68: Santiago's guests are not counted (pax, unidades, pending count, pax alerts)
    unidades += p.unidades;
    if (p.pax === '') paxPend = true; else pax += p.pax;
    if (p.alerta) alerts.push('#' + x.b.pk + ' ' + p.alerta);
  });

  const soloSg0 = custBk.length > 0 && custBk.every(x => esSantiago_(x.b)); // round 69
  const ci = { in: 0, ns: 0, n: 0 };
  custBk.forEach(x => { if (esSantiago_(x.b)) return; const k = checkinSummary_(x.b, M); ci.in += k.in; ci.ns += k.ns; ci.n += k.n; });
  if (ci.ns > 0) alerts.push('No show: ' + ci.ns);

  const resources = applyResNames_(resourcesFrom_(custBk.map(x => x.b)), M); // round 25: latest resource names
  // round 14: early short-form imports (`_source`, no resource_uses key) say nothing about resources → no false alert
  const resKnown = custBk.some(x => Array.isArray(x.b.resource_uses));
  const pase = norm_(tour.barco) === 'otro'; // round 30: day passes are just a sale (no resources / crew alerts)
  if (custBk.length && resKnown && !resources.length && !pase && !soloSg0) alerts.push('Sin recurso asignado');
  const sal = opsBk.filter(x => /Salida/.test(opsType_(x.b, M)));
  const reg = opsBk.filter(x => /Regreso/.test(opsType_(x.b, M)));
  // round 41: several OPS bookings are normal (one bitácora per boat) → no "Más de una reserva" alert. Each OPS booking's contact name is the boat.
  const crewList0 = (((list.slice().sort((a, b) => (a.row || 0) - (b.row || 0)).pop() || {}).b || {}).availability || {}).crew_members || [];
  const perBoat = bitBarcos_(opsBk, resources, crewList0, fecha, M);
  const soloSg = custBk.length > 0 && custBk.every(x => esSantiago_(x.b)); // round 67: every active customer booking is Santiago's
  if (!soloSg) perBoat.alerts.forEach(a => alerts.push(a));
  const asg = perBoat.asg; // booking pk → boat label ('' = none)
  let bitacora = 'Sin bitácora';
  if (sal.length && reg.length) bitacora = 'Completa';
  else if (sal.length) bitacora = 'Falta regreso';
  else if (reg.length) bitacora = 'Falta salida';
  if (perBoat.strict && perBoat.boats.length) { // round 42: one bitácora per boat, counted per bitácora (assigned or not), capped at the number of boats
    const idaAll = perBoat.idaN >= perBoat.n, regAll = perBoat.regN >= perBoat.n;
    bitacora = !opsBk.length ? 'Sin bitácora' : idaAll && regAll ? 'Completa' : idaAll ? 'Falta regreso' : regAll ? 'Falta salida' : 'Incompleta';
  }
  // Bitácora applies to every item except rentals (Tours tab 'Lleva bitácora' is no longer read)
  if (!opsBk.length && bitacoraNoAplica_(tour.tipo, tour.barco)) bitacora = 'No aplica';
  if (bitNoAplicaAv_(avPk)) bitacora = 'No aplica'; // round 63: explicit list (item archived, bitácora impossible)
  if (soloSg) bitacora = 'No aplica'; // round 67: Santiago-only departure (La Ramona): no bitácora demanded

  // Bitácora lines
  const bit = [];
  (soloSg ? [] : opsBk).forEach(x => { // round 69: Santiago-only departure → no bitácora lines (no consumption, no stock movement)
    const bookingTipo = /Salida/.test(opsType_(x.b, M)) ? 'Salida' : 'Regreso';
    allCfvs_(x.b, M).forEach(c => {
      if (c.level !== 'customer' || !c.ops) return;
      const tipo = c.side || bookingTipo; // round 23: per customer; 'no cuenta' customers fall back to the booking's kind
      const n = cfvNumber_(c.v);
      const txt = (c.v.display_value !== undefined && c.v.display_value !== null) ? String(c.v.display_value) : String(c.v.value || '');
      if (n === null && !txt) return;
      const row = [avPk, fecha, hora, itemName, x.b.pk, tipo, cfName_(c.v), cfPk_(c.v),
        n === null ? '' : n, n === null ? txt : '', c.cpk, perBoat.custBoat[c.cpk] || asg[String(x.b.pk)] || ''];
      // free text with digits ("Barco externo San Ángel: $2,500") must not be reduced to its first number (num_ → 2)
      if (n !== null && txt && txt.trim() !== String(n) && /^(costo adicional|extras)$/.test(bitUso_(row, M).uso)) row[9] = txt;
      // round 85: hour meter readings ("1,236.2") and incident text keep their text; no Cantidad (num_ would read "1")
      if (/^(horometro salida|horometro regreso|incidencia)$/.test(bitUso_(row, M).uso)) { row[8] = ''; row[9] = txt; }
      bit.push(row);
    });
  });

  // round 85: hour meter per boat (the departure's only boat is the default for readings without a boat)
  const hmL = horometroLecturas_(bit, M, perBoat.boats.length === 1 ? perBoat.boats[0].label : '');
  horometroAlertas_(hmL).forEach(a => alerts.push(a));
  if (!pase && !soloSg0) bitFaltantesAlertas_(bitFaltantes_(opsBk, M, tour.barco, fecha)).forEach(a => alerts.push(a)); // round 109
  // Crew: from the booking received last (crew lives on the departure)
  const latest = list.slice().sort((a, b) => (a.row || 0) - (b.row || 0)).pop();
  const crewList = (((latest || {}).b || {}).availability || {}).crew_members || [];
  const crew = crewList.map(m => [avPk, fecha, hora, itemName,
    (m.role && m.role.short_name) || '', (m.user && m.user.name) || '', (m.user && m.user.username) || '', m.note || '', roleKey_(m)]);
  // round 29: externals (name/username contains "extern") are never paid as staff, so a missing role is irrelevant
  bitErroresBarcos_(bit, null, M).forEach(e => alerts.push(bitErrorTexto_(e))); // round 34: Regreso > Salida (counting error); round 41: evaluated PER BOAT
  regresoCeroBarcos_(bit, null, M).forEach(bn => alerts.push(regresoCeroTexto_(bn))); // round 36: Salida had drinks, Regreso exists and every drink is 0; round 41: per boat
  crew.forEach(c => { if (!pase && !soloSg && !c[4] && !/extern/i.test(c[5] + ' ' + c[6])) alerts.push('Falta rol: ' + (c[5] || c[6] || '?')); });

  const salida = [avPk, item.pk || '', itemName, tour.tipo || '?', fecha, hora, av.start_at || '', av.end_at || '',
    custBk.length, paxPend ? (pax ? pax + ' + pendiente' : 'pendiente') : pax, unidades, bitacora,
    sal.map(x => x.b.pk).join(', '), reg.map(x => x.b.pk).join(', '),
    crew.map(c => (c[4] || 'sin rol') + ': ' + (c[5] || c[6])).join(' · '),
    alerts.join(' | '), now, Math.round(ingreso * 100) / 100, estimados ? 'estimado' : '',
    resources.map(r => r.name + ' (' + r.n + ')').join(' · '), resources.map(r => r.pk + ':' + r.name + ':' + r.n).join('|'),
    checkinText_(ci.in, ci.n), ci.n ? ci.ns : '', resKnown ? 'sí' : 'no',
    cancelada ? 'sí' : '', cobroCanc > 0 ? cobroCanc : '', cancelada ? cancHora : '', cancelada ? cancMin : '',
    boatsText_(perBoat), titularDe_(custBk), soloSg ? 'sí' : '', horometroText_(hmL)];
  return { salida: salida, bit: bit, crew: crew, hasCustomers: custBk.length > 0 };
}

// ---------------- Reservas ----------------
function reservaRow_(b, eventTime, rawRow, tours, ing, M, tc) {
  ing = ing || {};
  const av = b.availability || {};
  const item = av.item || {};
  const tour = tours[String(item.pk)];
  const status = b.status || '';
  const ops = opsType_(b, M);
  const p = ops ? { pax: 0, unidades: 0, alerta: '' } : bookingPax_(b, tour, M);
  return [
    b.pk, b.display_id || '', status, status === 'booked' ? 'sí' : 'no',
    b.rebooked_to || '', b.rebooked_from || '',
    av.pk || '', item.pk || '', (tour && tour.nombre) || item.name || '',
    fmtDate_(av.start_at, 'yyyy-MM-dd'), fmtDate_(av.start_at, 'HH:mm'),
    av.start_at || '', av.end_at || '',
    ops, p.pax, p.unidades,
    typeSummary_(b, M),
    (b.contact && b.contact.name) || '',
    (b.affiliate_company && b.affiliate_company.name) || '',
    b.source_type || '',
    (b.booked_by && b.booked_by.name) || '',
    b.note || '',
    money_(b.receipt_total), money_(b.amount_paid), money_(b.invoice_price),
    b.created_at || '', eventTime, b.uuid || '', p.alerta, rawRow || '',
    ...incomeCells_(b, status, ops, ing, M),
    b.dashboard_url || '', // 'Link FareHarbor' (older sheets get it on the next full rebuild)
    ...(ops ? ['', '', '', '', phoneOf_(b)] : (k => [checkinText_(k.in, k.n), k.n ? k.ns : '', k.det, camposText_(b, M), phoneOf_(b)])(checkinSummary_(b, M))),
    ...moneyCells_(b, ops, ing),
    ...cancelCells_(b, status, ops, ing, tc, M),
    ops || status !== 'booked' ? '' : (transporteMarcado_(b, M) ? 'sí' : ''), // round 49
    bookingResText_(b, ops), // round 64
    !ops && esSantiago_(b) ? 'sí' : '' // round 67
  ];
}

// ---- round 16: money detail (display only) ----
/** Pure: cents → MXN, '' when absent */
function cents_(v) { return (v === undefined || v === null || v === '' || isNaN(Number(v))) ? '' : Number(v) / 100; }
function amt_(n) { return String(Math.round(n * 100) / 100); }
/** Pure: custom fields with a price → [{n, code, v (MXN, signed)}], booking and customer level */
function pricedFields_(b) {
  const out = [];
  const add = v => {
    const tc = v && v.total_cost;
    const t = (tc && typeof tc === 'object') ? tc.total : tc;
    if (t === undefined || t === null || t === '' || isNaN(Number(t)) || Number(t) === 0) return;
    const dv = (v.display_value !== undefined && v.display_value !== null && v.display_value !== '') ? v.display_value : v.value;
    out.push({ n: String(cfName_(v) || '').trim(), code: String(dv === undefined || dv === null ? '' : dv).replace(/\s+/g, ' ').trim(), v: Number(t) / 100 });
  };
  (b.custom_field_values || []).forEach(add);
  (b.customers || []).forEach(c => (c.custom_field_values || []).forEach(add));
  return out;
}
function pricedText_(list) {
  return list.map(x => [x.n, x.code && x.code !== x.n ? x.code : '', amt_(x.v)].filter(y => y !== '').join(' · ')).join(' | ');
}
/** Pure: text 'Promo Last minute · TheYak10 · -85 | …' for discounts (total < 0) */
function descuentosText_(b) { return pricedText_(pricedFields_(b).filter(x => x.v < 0)); }
/** Pure: same for surcharges (total > 0), e.g. 'Card processing fee (4%) · 12.5' */
function cargosText_(b) { return pricedText_(pricedFields_(b).filter(x => x.v > 0)); }
/** Pure: 'card 583 | affiliate 765 | reembolso -100' ('' when the payload has no payments key) */
function pagosText_(b) {
  if (!Array.isArray(b.payments)) return '';
  const out = [];
  b.payments.forEach(p => {
    let t = String(p.type || '').trim();
    const isp = p.in_store_payment_type;
    const ist = isp && typeof isp === 'object' ? (isp.name || isp.type || isp.short_name || '') : (isp || '');
    if (t === 'in-store' && ist) t = String(ist).trim();
    out.push((t || 'pago') + ' ' + amt_(Number(p.amount_paid || 0) / 100));
    (p.refunds || []).forEach(r => out.push('reembolso -' + amt_(Math.abs(Number(r.amount || 0)) / 100)));
  });
  return out.join(' | ');
}
/** Pure: total refunded (MXN, positive); '' when the payload has no payments key */
function reembolsadoTotal_(b) {
  if (!Array.isArray(b.payments)) return '';
  let t = 0;
  b.payments.forEach(p => (p.refunds || []).forEach(r => { t += Math.abs(Number(r.amount || 0)); }));
  return t / 100;
}
/** Pure: the 7 appended Reservas cells; fee comes from the Comercial report (ing['fee:' + pk]) */
function moneyCells_(b, ops, ing) {
  const fee = ing && ing['fee:' + b.pk];
  return [cents_(b.receipt_subtotal), cents_(b.receipt_taxes), descuentosText_(b), cargosText_(b), pagosText_(b), reembolsadoTotal_(b),
    (ops || fee === undefined) ? '' : fee];
}

/** Pure: Ingreso neto of a booking once Comercial's report has it = Net Revenue Collected + Processing Fees (fee unknown → +0). Round 19. */
function exactNet_(ing, pk) {
  const base = Number(ing[String(pk)]), fee = ing['fee:' + String(pk)];
  return Math.round((base + (fee === undefined || fee === '' || isNaN(Number(fee)) ? 0 : Number(fee))) * 100) / 100;
}
// [Ingreso neto, Fuente]: exact from report (no label) or estimate
/** Pure (round 129): what we charge for this booking, to know whether it changed after FareHarbor's real net was read ("total|pagado|invoice", cents). */
function montosKey_(b) { return [b.receipt_total, b.amount_paid, b.invoice_price].map(v => Math.round(Number(v) || 0)).join('|'); }
/** Pure: neto without its IVA (owner, 19 Dec): the part of the total that is tax, applied to the neto. No tax on the booking = unchanged. */
function sinIva_(b, neto) {
  const t = Number(b.receipt_taxes) || 0, tot = Number(b.receipt_total) || 0;
  return t > 0 && tot > t ? Math.round(neto * (1 - t / tot) * 100) / 100 : neto;
}
/** Pure: the real Ingreso neto (FareHarbor or Comercial's report, fee added back, without IVA); undefined = unknown, or the price / payment changed since it was read. */
function netoReal_(ing, b) {
  const pk = String(b.pk);
  if (ing[pk] === undefined || (ing['k:' + pk] && ing['k:' + pk] !== montosKey_(b))) return undefined;
  return sinIva_(b, exactNet_(ing, pk));
}
/** Reservas row → the money fields netoReal_ / sinIva_ need. */
function montosDeFila_(r) { const c = v => Math.round((Number(v) || 0) * 100); return { pk: String(r[0]), receipt_total: c(r[22]), amount_paid: c(r[23]), invoice_price: c(r[24]), receipt_taxes: c(r[39]) }; }
function incomeCells_(b, status, ops, ing, M) {
  if (status !== 'booked' || ops || esSantiago_(b)) return [0, '']; // round 67: Santiago is not income
  const exact = netoReal_(ing, b);
  return exact !== undefined ? [exact, ''] : [sinIva_(b, netEstimate_(b, M)), 'estimado'];
}

function upsertReserva_(ss, b, eventTime, rawRow, tours, ing, M) {
  ensureTour_(ss, tours, b);
  const sh = sheet_(ss, 'Reservas', RES_HEADERS);
  if (sh.getMaxColumns() < RES_HEADERS.length) sh.insertColumnsAfter(sh.getMaxColumns(), RES_HEADERS.length - sh.getMaxColumns());
  if (sh.getRange(1, RES_HEADERS.length).getValue() !== RES_HEADERS[RES_HEADERS.length - 1]) { // column added by a newer version
    sh.getRange(1, 1, 1, RES_HEADERS.length).setValues([RES_HEADERS]).setFontWeight('bold');
    setRebuildPending_(); // older bookings lack 'Link FareHarbor': refill from Raw once (never in the webhook)
  }
  const row = reservaRow_(b, eventTime, rawRow, tours, ing, M, eventTime); // a webhook arrives when it happens: this payload is the first one with status cancelled…
  const n = Math.max(sh.getLastRow() - 1, 1);
  const found = sh.getRange(2, 1, n, 1).createTextFinder(String(b.pk)).matchEntireCell(true).findNext();
  if (found) {
    const r = found.getRow();
    const prev = sh.getRange(r, 1, 1, RES_HEADERS.length).getValues()[0];
    if (b.status === 'cancelled' && prev[2] === 'cancelled' && prev[RES_CTC] && !cancelAtOf_(b)) row[RES_CTC] = prev[RES_CTC]; // …unless it was already cancelled (keep the first time)
    if (prev[2] === 'rebooked' && row[2] !== 'rebooked') { row[2] = prev[2]; row[3] = prev[3]; row[4] = prev[4] || row[4]; }
    sh.getRange(r, 1, 1, RES_HEADERS.length).setValues([row]);
  } else {
    sh.appendRow(row);
  }
}

// ---- Round 92: Drive payloads of big Raw rows in the script cache ----
// Value format under 'rawd:<fileId>': a plain gzip+base64 text (≤ 95,000 chars, as before) OR a pointer 'C|<n>|<nonce>' to chunks 'rawd:<fileId>:<nonce>:<i>' (≤ 90 KB each,
// pointer written LAST, at most RAWD_MAX_CHUNKS) so big payloads are cacheable too. TTL 6 h (the maximum). Any cache problem → plain Drive read.
const RAWD_TTL = 21600, RAWD_CHUNK = 90000, RAWD_MAX_CHUNKS = 12, RAWD_BATCH = 100;
function rawdDec_(enc) { return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(enc), 'application/x-gzip')).getDataAsString(); }
function rawdPtr_(v) { const m = /^C\|(\d+)\|([a-z0-9]+)$/.exec(String(v)); return m ? { n: Number(m[1]), nonce: m[2] } : null; }
/** → cached payload text or null (miss / evicted chunk). May throw (cache down): callers catch. */
function rawdGet_(cache, id) {
  const key = 'rawd:' + id, hit = cache.get(key);
  if (!hit) return null;
  const ptr = rawdPtr_(hit);
  if (!ptr) return rawdDec_(hit);
  const keys = []; for (let i = 0; i < ptr.n; i++) keys.push(key + ':' + ptr.nonce + ':' + i);
  const got = cache.getAll(keys), parts = keys.map(k => got[k]);
  if (parts.some(x => typeof x !== 'string')) return null;
  return rawdDec_(parts.join(''));
}
/** → true when cached. May throw (cache down): callers catch. */
function rawdPut_(cache, id, text) {
  const key = 'rawd:' + id, enc = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(text)).getBytes());
  if (enc.length <= 95000) { cache.put(key, enc, RAWD_TTL); return true; }
  const parts = []; for (let i = 0; i < enc.length; i += RAWD_CHUNK) parts.push(enc.slice(i, i + RAWD_CHUNK));
  if (parts.length > RAWD_MAX_CHUNKS) return false;
  const nonce = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4), all = {};
  parts.forEach((x, i) => { all[key + ':' + nonce + ':' + i] = x; });
  cache.putAll(all, RAWD_TTL);
  cache.put(key, 'C|' + parts.length + '|' + nonce, RAWD_TTL);
  return true;
}
/** Drive text of a Raw payload; `mem` (optional, from rawdPrefetch_) answers without touching the cache. */
function rawDriveText_(fileId, mem) {
  if (mem && Object.prototype.hasOwnProperty.call(mem, fileId)) return mem[fileId];
  return rawDriveFetch_(fileId).text;
}
/** → {text, cached}: cache first, then Drive (and cache it). */
function rawDriveFetch_(fileId) {
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    const t = rawdGet_(cache, fileId);
    if (t !== null) return { text: t, cached: true };
  } catch (e) { cache = null; }
  const text = DriveApp.getFileById(fileId).getBlob().getDataAsString();
  let cached = false;
  try { if (cache) cached = rawdPut_(cache, fileId, text); } catch (e) {}
  return { text: text, cached: cached };
}
/** Bulk read of cached payloads (getAll in batches of 100 keys, then the chunks of big ones) → {fileId: text} for the hits only. Any cache problem → what was read so far. */
function rawdPrefetch_(ids) {
  const mem = {};
  try {
    const cache = CacheService.getScriptCache(), ptrs = [];
    for (let i = 0; i < ids.length; i += RAWD_BATCH) {
      const slice = ids.slice(i, i + RAWD_BATCH), got = cache.getAll(slice.map(x => 'rawd:' + x));
      slice.forEach(id => {
        const v = got['rawd:' + id]; if (!v) return;
        const ptr = rawdPtr_(v);
        if (ptr) ptrs.push({ id: id, ptr: ptr }); else { try { mem[id] = rawdDec_(v); } catch (e) {} }
      });
    }
    ptrs.forEach(x => {
      try {
        const keys = []; for (let i = 0; i < x.ptr.n; i++) keys.push('rawd:' + x.id + ':' + x.ptr.nonce + ':' + i);
        const got = cache.getAll(keys), parts = keys.map(k => got[k]);
        if (parts.every(y => typeof y === 'string')) mem[x.id] = rawdDec_(parts.join(''));
      } catch (e) {}
    });
  } catch (e) {}
  return mem;
}
/** → ids (of `ids`) that are NOT in the cache (a pointer with an evicted chunk counts as missing), or null when the cache cannot be used. No decoding. */
function rawdFaltan_(ids) {
  try {
    const cache = CacheService.getScriptCache(), miss = [], ptrs = [];
    for (let i = 0; i < ids.length; i += RAWD_BATCH) {
      const slice = ids.slice(i, i + RAWD_BATCH), got = cache.getAll(slice.map(x => 'rawd:' + x));
      slice.forEach(id => { const v = got['rawd:' + id]; if (!v) miss.push(id); else { const ptr = rawdPtr_(v); if (ptr) ptrs.push({ id: id, ptr: ptr }); } });
    }
    ptrs.forEach(x => {
      const keys = []; for (let i = 0; i < x.ptr.n; i++) keys.push('rawd:' + x.id + ':' + x.ptr.nonce + ':' + i);
      const got = cache.getAll(keys);
      if (keys.some(k => typeof got[k] !== 'string')) miss.push(x.id);
    });
    return miss;
  } catch (e) { return null; }
}
function rawCellText_(cell, mem) {
  const json = String(cell || '');
  return json.indexOf('DRIVE:') === 0 ? rawDriveText_(json.slice(6), mem) : json;
}
/** Pure: Raw values → {order, by}: row indexes (0-based in `vals`) per booking pk, duplicates / pk-less rows left out, in first-seen order. */
function rawGrupos_(vals) {
  const order = [], by = {};
  vals.forEach((v, i) => {
    if (v[2] === 'sí' || !v[3]) return; // duplicate or empty
    const k = String(v[3]);
    if (!by[k]) { by[k] = []; order.push(k); }
    by[k].push(i);
  });
  return { order: order, by: by };
}
/** Pure: Drive file ids that latestFromRaw_ may read = the last row of every booking, plus EVERY row of a booking with an empty Status in any row (old per-booking walk) or with a
 *  'rebooked' row (rebooked_to carry-over parses earlier payloads). A superset of what pass 2 parses; unique, in order. */
function rawDriveIds_(vals, g) {
  g = g || rawGrupos_(vals);
  const seen = {}, out = [];
  const add = i => { const j = String(vals[i][11] || ''); if (j.indexOf('DRIVE:') !== 0) return; const id = j.slice(6); if (!seen[id]) { seen[id] = 1; out.push(id); } };
  g.order.forEach(k => {
    const rows = g.by[k], st = rows.map(i => String(vals[i][5] || ''));
    if (st.some(x => !x) || st.indexOf('rebooked') >= 0) rows.forEach(add); else add(rows[rows.length - 1]);
  });
  return out;
}
/** Round 92 phase 0: puts the Drive payloads latestFromRaw_ will read into the cache, time-boxed. → {total, faltaban, leidos, fallidos, pendientes, sinCache, cacheOk}
 *  `pendientes` = misses not attempted because the time box ended (0 = nothing left to warm). */
function rawPrewarm_(ss, t0, stopMs) {
  const raw = sheet_(ss, 'Raw', RAW_HEADERS), last = raw.getLastRow();
  const out = { total: 0, faltaban: 0, leidos: 0, fallidos: 0, pendientes: 0, sinCache: 0, cacheOk: true };
  if (last < 2) return out;
  const vals = raw.getRange(2, 1, last - 1, RAW_HEADERS.length).getValues();
  const ids = rawDriveIds_(vals);
  out.total = ids.length;
  const miss = rawdFaltan_(ids);
  if (miss === null) { out.cacheOk = false; return out; } // no usable cache: nothing to warm (reads fall back to Drive as before)
  out.faltaban = miss.length;
  let k = 0;
  for (; k < miss.length; k++) {
    if (Date.now() - t0 >= stopMs) break;
    try { const r = rawDriveFetch_(miss[k]); out.leidos++; if (!r.cached) out.sinCache++; } catch (e) { out.fallidos++; }
    if (k % 20 === 19) bc_('prewarm ' + (k + 1) + '/' + miss.length);
  }
  out.pendientes = miss.length - k;
  return out;
}
// Reads Raw → latest booking per pk: {pk: {b, t, row, tc}}
// Two passes: pass 1 uses only cheap columns (Recibido, Duplicado, Booking pk, Status) to pick the last row of each booking and to work out the
// rebooked carry-over and the first-cancel time; pass 2 parses ONLY the chosen rows (and, for rebooked bookings, the earlier payload that holds
// rebooked_to). A booking whose Status column is empty, or whose last payload does not parse, falls back to the old full per-booking walk.
function latestFromRaw_(ss) {
  const raw = sheet_(ss, 'Raw', RAW_HEADERS);
  const last = raw.getLastRow();
  const latest = {};
  if (last < 2) return latest;
  const vals = raw.getRange(2, 1, last - 1, RAW_HEADERS.length).getValues();
  const g = rawGrupos_(vals), order = g.order, by = g.by;
  const mem = rawdPrefetch_(rawDriveIds_(vals, g)); // round 92: one bulk cache read instead of one get per row
  const parseRow = i => { // → booking object of row i, or null (not parseable / no pk); throws on bad JSON
    const b = (JSON.parse(rawCellText_(vals[i][11], mem)) || {}).booking || {};
    return b.pk ? b : null;
  };
  const slow = (k, rows) => { // exact old behaviour for one booking
    let cur = null;
    rows.forEach(i => {
      const v = vals[i];
      let json = String(v[11] || '');
      try {
        json = rawCellText_(json, mem);
        const b = (JSON.parse(json) || {}).booking || {};
        if (!b.pk) return;
        const prev = cur;
        if (prev && prev.b.status === 'rebooked' && b.status !== 'rebooked') {
          b.status = 'rebooked'; b.rebooked_to = b.rebooked_to || prev.b.rebooked_to;
        }
        const tc = b.status === 'cancelled' ? ((prev && prev.b.status === 'cancelled' && prev.tc) ? prev.tc : v[0]) : '';
        cur = { b: b, t: v[0], row: i + 2, tc: tc };
      } catch (err) { logError_(ss, 'leer Raw fila ' + (i + 2), err, json); }
    });
    return cur;
  };
  order.forEach(k => {
    const rows = by[k], n = rows.length - 1;
    const st = rows.map(i => String(vals[i][5] || ''));
    let res = null;
    if (st.every(x => x)) {
      try {
        const li = rows[n], b = parseRow(li);
        if (b) {
          // effective status per row: once 'rebooked' is seen, every later version is carried as rebooked
          const r0 = st.indexOf('rebooked');
          const eff = st.map((x, j) => (r0 >= 0 && j >= r0) ? 'rebooked' : x);
          if (r0 >= 0 && st[n] !== 'rebooked') {
            b.status = 'rebooked';
            let rt;
            for (let j = n; j >= 0; j--) { // own || inherited, stopping where a row is rebooked by itself
              const own = j === n ? b.rebooked_to : (parseRow(rows[j]) || {}).rebooked_to;
              if (st[j] === 'rebooked') { rt = own; break; }
              if (own) { rt = own; break; }
            }
            b.rebooked_to = rt;
          }
          // first time of the final run of cancelled versions (chained exactly like the old code)
          let tc = '';
          if (eff[n] === 'cancelled') {
            let s0 = n; while (s0 > 0 && eff[s0 - 1] === 'cancelled') s0--;
            for (let j = s0; j <= n; j++) tc = (j > s0 && tc) ? tc : vals[rows[j]][0];
          }
          res = { b: b, t: vals[li][0], row: li + 2, tc: tc };
        }
      } catch (err) { res = null; }
    }
    if (!res) res = slow(k, rows);
    if (res) latest[k] = res;
  });
  return typeof fhOverlayLatest_ === 'function' ? fhOverlayLatest_(ss, latest) : latest; // round 107: FareHarbor dashboard readings (check-in, resources, headline) laid over newer than the payload
}

function rebuildReservas() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureMapeos_(ss);
  const tours = loadTours_(ss);
  const ing = loadIngresos_(ss);
  const M = loadMapeos_(ss);
  const latest = latestFromRaw_(ss);
  Object.values(latest).forEach(x => ensureTour_(ss, tours, x.b));
  try { // round 25: latest FareHarbor name per item / resource pk (by received time) → Tours col B + Recursos tab
    const acc = { items: {}, res: {} };
    Object.values(latest).forEach(x => observeNames_(acc, x.b, x.t));
    registerNames_(ss, acc, tours, M);
  } catch (errN) { logError_(ss, 'Nombres', errN, ''); }
  registerUnknowns_(ss, Object.values(latest).map(x => x.b), M, ctxFor_(ss, tours), new Date()); // keep unknowns, never drop data
  const rows = Object.values(latest).map(x => reservaRow_(x.b, x.t, x.row, tours, ing, M, x.tc));
  rows.sort((a, b) => String(a[11]).localeCompare(String(b[11])) || (a[0] - b[0]));
  writeTab_(ss, 'Reservas', RES_HEADERS, rows);
  bumpDataVer_(); // round 51 (menu run)
  return latest;
}

// ---------------- Salidas / Bitácora / Tripulación ----------------
// ---- Round 54: rebuildAll in phases with a checkpoint (Script Properties), so a run never has to be killed by the 6-min limit ----
// Phase 1 = Reservas (from Raw) · phase 2 = Salidas / Bitácora / Tripulación · phase 3 = finanzas (Costos, Externos, Eventuales…, Control días).
// Each phase writes its tabs in one go (clear + write), so stopping BETWEEN phases leaves consistent tabs.
var REBUILD_BUDGET_MS = 240000;                 // a phase is only started while the run has used less than this (minus its reserve)
const REBUILD_RESERVE_MS = { 1: 90000, 2: 0, 3: 150000 };   // round 92: phase 1 only starts after a prewarm that used the run's time while < 150 s were used (a run that did no prewarm reads always starts it). Round 61: phase 3 (finanzas) only starts in the same run when < 90 s were used (it took up to 262 s on a slow Google day; was 30 s reserve)
/** Pure: where does the next phased run start? props = Script Properties. Resume (fase 2 / 3) only when a rebuild is still pending and nothing asked for a new one since
 *  (PENDING_GEN unchanged = the generation seen when the run began); otherwise phase 1. → {fase, gen, reinicio} */
function rebuildEstado_(props) {
  props = props || {};
  const gen = String(props.PENDING_GEN === undefined || props.PENDING_GEN === null ? '' : props.PENDING_GEN);
  const seen = String(props.REBUILD_GEN === undefined || props.REBUILD_GEN === null ? '' : props.REBUILD_GEN);
  const n = Number(props.REBUILD_PHASE);
  if (props.REBUILD_PENDING === '1' && (n === 2 || n === 3) && seen === gen) return { fase: n, gen: gen, reinicio: false };
  return { fase: 1, gen: gen, reinicio: n === 2 || n === 3 };
}
/** Pure: may phase `fase` start now? */
function rebuildPuedeIniciar_(fase, elapsedMs, primeraDeLaCorrida) {
  if (primeraDeLaCorrida) return true;
  return elapsedMs < REBUILD_BUDGET_MS - (REBUILD_RESERVE_MS[fase] || 0);
}
function rebuildFase2_(ss, latest) {
  const tours = loadTours_(ss);
  const ing = loadIngresos_(ss);
  const M = loadMapeos_(ss);
  const byAv = {};
  Object.values(latest).forEach(x => {
    const k = String(((x.b.availability || {}).pk) || '');
    if (!k) return;
    (byAv[k] = byAv[k] || []).push({ b: x.b, row: x.row, tc: x.tc });
  });
  const now = new Date();
  const sal = [], bit = [], crew = [];
  Object.keys(byAv).forEach(k => {
    const r = computeSalida_(k, byAv[k], tours, now, ing, M);
    sal.push(r.salida); r.bit.forEach(x => bit.push(x)); r.crew.forEach(x => crew.push(x));
  });
  sal.sort((a, b) => String(a[6]).localeCompare(String(b[6])));
  writeTab_(ss, 'Salidas', SAL_HEADERS, sal);
  writeTab_(ss, 'Bitácora', BIT_HEADERS, bit);
  try { incidenciasFhSync_(ss, bit, M, now); } catch (eInc) { logError_(ss, 'Incidencias FH', eInc, ''); } // round 86 (idempotent by Ref FH)
  writeTab_(ss, 'Tripulación', CREW_HEADERS, crew);
  return sal.length;
}
// ---- Round 92: phase 0 "precalentar" of the phased rebuild. Phase 1 and 2 read every Drive payload of Raw (rawDriveText_); with a cold cache that was hundreds of serial Drive reads
// (~1 s each on a slow Google day) inside ONE phase, which cannot stop midway → "Exceeded maximum execution time", and the retry died the same way. Phase 0 fills the cache first,
// time-boxed, resumable across runs; it gives up after PREWARM_MAX_RUNS runs with misses left (never blocks the rebuild forever).
var PREWARM_STOP_MS = 150000;   // no new Drive read once the run has used this much
const PREWARM_MAX_RUNS = 4;
/** → {listo, hizo (Drive reads happened in this run), rendido}. Properties: PREWARM_TRIES (runs that ended with misses left), PREWARM_MS (ms spent), PREWARM_PROG ("a/b" pending / total). Never blocks on non-transient errors. */
function rebuildPrewarm_(ss, p, t0) {
  const tries = Number(p.getProperty('PREWARM_TRIES') || 0);
  if (tries >= PREWARM_MAX_RUNS) return { listo: true, hizo: false, rendido: true }; // gave up in an earlier run: phase 1 proceeds as before
  const tw = Date.now();
  let r;
  try { r = rawPrewarm_(ss, t0, PREWARM_STOP_MS); }
  catch (e) {
    if (esErrorTemporal_(e)) throw e; // the run ends as a transient Google error and the next run retries
    try { logError_(ss, 'precalentar Raw', e, ''); } catch (e2) {}
    return { listo: true, hizo: false, rendido: true };
  }
  const ms = Number(p.getProperty('PREWARM_MS') || 0) + (Date.now() - tw);
  if (r.pendientes === 0) {
    p.setProperty('PREWARM_MS', String(ms));
    p.setProperty('PREWARM_PROG', r.leidos + '/' + r.faltaban);
    bc_('prewarm listo ' + r.leidos + '/' + r.faltaban);
    return { listo: true, hizo: r.leidos > 0, rendido: false };
  }
  const n = tries + 1;
  p.setProperties({ PREWARM_TRIES: String(n), PREWARM_MS: String(ms), PREWARM_PROG: (r.faltaban - r.pendientes) + '/' + r.faltaban });
  bc_('prewarm pendiente ' + r.pendientes + ' (corrida ' + n + ')');
  if (n >= PREWARM_MAX_RUNS) {
    try { logError_(ss, 'precalentar Raw', 'Se continúa con ' + r.pendientes + ' archivos de Drive sin caché después de ' + n + ' corridas', ''); } catch (e3) {}
    return { listo: true, hizo: true, rendido: true };
  }
  return { listo: false, hizo: true, rendido: false };
}
function rebuildPrewarmLimpiar_(p) { ['PREWARM_TRIES', 'PREWARM_MS', 'PREWARM_PROG'].forEach(k => { try { p.deleteProperty(k); } catch (e) {} }); }
function rebuildCierre_(ss, latest, salN, ms) { // end of a complete rebuild: bookkeeping
  recProp_('LAST_FULL'); // round 43
  tiempoRec_('T_FULL', ms); // round 46
  try { const rs = sheetByName_(ss, 'Raw'); tamanoRec_({ raw: rs ? rs.getLastRow() - 1 : null, res: latest ? Object.keys(latest).length : null, sal: salN }); } catch (eS) {}
  bumpDataVer_(); // round 51
}
/**
 * Full rebuild from Raw. Without options (menu, tests, old callers) it runs the three phases in one go exactly as before.
 * rebuildAll({fases: true}) (15-min trigger, recalcular): resumes from the checkpoint (REBUILD_PHASE), runs phases while the run has time and stops BETWEEN
 * phases; REBUILD_PENDING stays set until the last phase is done, and is NOT cleared when a new request arrived meanwhile (PENDING_GEN changed).
 * → one-shot: number of departures; phased: {completo, fase (next phase or 0), ms, sal}.
 */
function rebuildAll(opts) {
  const tFull0 = Date.now();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const fases = !!(opts && opts.fases);
  if (!fases) {
    clearRebuildPending_(); // a full rebuild from Raw covers whatever was pending (a webhook arriving meanwhile sets it again)
    try { const p0 = PropertiesService.getScriptProperties(); p0.deleteProperty('REBUILD_PHASE'); } catch (e0) {}
    const latest = rebuildReservas();
    const salN = rebuildFase2_(ss, latest);
    rebuildFinanzas_(); // also refreshes Control días
    rebuildCierre_(ss, latest, salN, Date.now() - tFull0);
    return salN;
  }
  const p = PropertiesService.getScriptProperties();
  const t0 = RUN_T0_ || tFull0;
  let est = rebuildEstado_(p.getProperties());
  if (est.fase === 1) { // fresh start (or restart because something new asked for a rebuild)
    if (p.getProperty('REBUILD_PENDING') !== '1') setRebuildPending_(); // seeded / forced run: mark it pending first, it stays set until the last phase
    est = { fase: 1, gen: String(p.getProperty('PENDING_GEN') || ''), reinicio: est.reinicio };
    p.setProperties({ REBUILD_GEN: est.gen, REBUILD_ACC: '0' });
    p.deleteProperty('REBUILD_PHASE');
    finLimpiarCiclo_(); // round 78: a half finanzas cycle (older data) is superseded by this rebuild; phase 3 starts its own
  }
  const seen = est.gen;
  let fase = est.fase, latest = null, salN = null, primera = true;
  if (fase === 1) { // round 92: phase 0 (prewarm the Drive payload cache) before phase 1
    bc_('prewarm');
    const pw = rebuildPrewarm_(ss, p, t0);
    bc_('ok prewarm');
    if (!pw.listo) return { completo: false, fase: 1, ms: Date.now() - tFull0, prewarm: true };
    p.setProperty('REBUILD_ACC', String(Number(p.getProperty('PREWARM_MS') || 0)));
    primera = !pw.hizo; // a run that spent time warming only starts phase 1 while it still has time (REBUILD_RESERVE_MS[1])
  }
  while (fase <= 3) {
    if (!rebuildPuedeIniciar_(fase, Date.now() - t0, primera)) break;
    const phase3Primera = primera; // round 78: is this the first thing the run does? (then the first finanzas piece always starts)
    primera = false;
    const tF = Date.now();
    let faseHecha = true;
    bc_('rebuildAll fase ' + fase);
    if (fase === 1) { latest = rebuildReservas(); rebuildPrewarmLimpiar_(p); }
    else if (fase === 2) { latest = latest || latestFromRaw_(ss); salN = rebuildFase2_(ss, latest); finLimpiarCiclo_(); } // round 78: phase 3 begins a fresh finanzas cycle with the rebuilt Salidas
    else { const rf = rebuildFinanzas_({ ciclo: true, t0: t0, primera: phase3Primera }); faseHecha = !!(rf && rf.completo); } // round 78: phase 3 is pieced and resumable (FIN_PHASE); REBUILD_PHASE stays 3 until the cycle is complete
    bc_('ok rebuildAll fase ' + fase);
    if (!faseHecha) { const accP = Number(p.getProperty('REBUILD_ACC') || 0) + (Date.now() - tF); p.setProperties({ REBUILD_PHASE: '3', REBUILD_ACC: String(accP) }); bumpDataVer_(); break; }
    fase++;
    bumpDataVer_(); // round 51: each phase wrote tabs that getData reads
    const acc = Number(p.getProperty('REBUILD_ACC') || 0) + (Date.now() - tF);
    if (fase <= 3) p.setProperties({ REBUILD_PHASE: String(fase), REBUILD_ACC: String(acc) }); else p.setProperty('REBUILD_ACC', String(acc));
  }
  if (fase <= 3) return { completo: false, fase: fase, ms: Date.now() - tFull0 };
  const total = Number(p.getProperty('REBUILD_ACC') || 0);
  p.deleteProperty('REBUILD_PHASE'); p.deleteProperty('REBUILD_ACC'); p.deleteProperty('REBUILD_GEN'); rebuildPrewarmLimpiar_(p);
  if (String(p.getProperty('PENDING_GEN') || '') === seen) { clearRebuildPending_(); } // round 78: FIN_DIRTY is NOT cleared here any more: the finanzas cycle of phase 3 cleared it when it started, so a webhook during the cycle still triggers another one // nothing new asked for a rebuild while this one ran (phase 3 just ran the finance step too)
  if (!salN && salN !== 0) { try { const sh = sheetByName_(ss, 'Salidas'); salN = sh ? Math.max(0, sh.getLastRow() - 1) : 0; } catch (e1) { salN = 0; } }
  rebuildCierre_(ss, latest, salN, total || Date.now() - tFull0);
  return { completo: true, fase: 0, ms: Date.now() - tFull0, sal: salN };
}

// Recompute only some departures (used by each webhook)
function recomputeSalidas_(ss, avPks, tours, ing, M) {
  const res = sheet_(ss, 'Reservas', RES_HEADERS);
  const last = res.getLastRow();
  if (last < 2) return;
  const rows = res.getRange(2, 1, last - 1, RES_HEADERS.length).getValues();
  const raw = sheet_(ss, 'Raw', RAW_HEADERS);
  const now = new Date();
  const ovs = typeof fhOverlayLoad_ === 'function' ? fhOverlayLoad_(ss) : {}; // round 107
  avPks.forEach(avPk => {
    const list = [];
    rows.forEach(r => {
      if (String(r[6]) !== String(avPk) || !r[29]) return;
      let json = String(raw.getRange(Number(r[29]), 12).getValue() || '');
      if (json.indexOf('DRIVE:') === 0) json = rawDriveText_(json.slice(6));
      try {
        const b = JSON.parse(json).booking;
        if (r[2] === 'rebooked') b.status = 'rebooked';
        const ov = ovs[String(b.pk)];
        if (ov) { const rc = raw.getRange(Number(r[29]), 1).getValue(); const rt = rc instanceof Date ? rc.getTime() : Date.parse(String(rc)); fhApply_(b, ov.ov, ov.ms, isNaN(rt) ? 0 : rt, fhNombres_(M)); } // round 107
        list.push({ b: b, row: Number(r[29]), tc: r[RES_CTC] });
      } catch (err) { logError_(ss, 'recompute ' + avPk, err, json); }
    });
    if (!list.length) return;
    const out = computeSalida_(String(avPk), list, tours, now, ing, M);
    replaceRows_(ss, 'Salidas', SAL_HEADERS, avPk, [out.salida]);
    replaceRows_(ss, 'Bitácora', BIT_HEADERS, avPk, out.bit);
    try { incidenciasFhSync_(ss, out.bit, M, now); } catch (eInc) { logError_(ss, 'Incidencias FH', eInc, String(avPk)); } // round 86: incidents typed in the bitácora (Uso 'incidencia')
    replaceRows_(ss, 'Tripulación', CREW_HEADERS, avPk, out.crew);
  });
}

// Replace all rows whose first column == key (derived tabs only)
function replaceRows_(ss, name, headers, key, newRows) {
  const sh = sheet_(ss, name, headers);
  const lastH = headers[headers.length - 1];
  if (sh.getRange(1, headers.length).getValue() !== lastH) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold'); // new column added
    if (name === 'Salidas') setRebuildPending_(); // older departures lack the new column: recompute history from Raw once
  }
  const last = sh.getLastRow();
  let keep = [];
  if (last >= 2) keep = sh.getRange(2, 1, last - 1, headers.length).getValues().filter(r => String(r[0]) !== String(key));
  const all = keep.concat(newRows);
  if (last >= 2) sh.getRange(2, 1, last - 1, headers.length).clearContent();
  if (all.length) sh.getRange(2, 1, all.length, headers.length).setValues(all);
}

function writeTab_(ss, name, headers, rows) {
  let sh = sheetByName_(ss, name);
  if (sh) sh.clear(); else sh = ss.insertSheet(name);
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
  sh.setFrozenRows(1);
  if (rows.length) sh.getRange(2, 1, rows.length, headers.length).setValues(rows);
}

// ---------------- Step 4: Ingresos (Comercial's report) ----------------
// Ingresos tab = every booking line ever imported (append-only). Latest import wins.
function loadIngresos_(ss) {
  const sh = sheetByName_(ss, 'Ingresos');
  const map = {};
  if (!sh || sh.getLastRow() < 2) return map;
  const n = Math.max(2, Math.min(sh.getLastColumn(), ING_HEADERS.length));
  sh.getRange(2, 1, sh.getLastRow() - 1, n).getValues().forEach(r => {
    if (r[0] !== '' && r[1] !== '') {
      map[String(r[0])] = Number(r[1]);
      if (r[6] !== undefined && r[6] !== '' && !isNaN(Number(r[6]))) map['fee:' + String(r[0])] = Number(r[6]); // round 16: latest import with a fee wins
      if (r[7]) map['k:' + String(r[0])] = String(r[7]); else delete map['k:' + String(r[0])]; // round 129
    }
  });
  return map;
}

function parseMoney_(v) {
  if (typeof v === 'number') return v;
  let s = String(v || '').trim();
  if (!s) return null;
  const neg = /\(.*\d.*\)/.test(s) || /^[^\d]*-/.test(s);
  s = s.replace(/[^\d.,]/g, '');
  if (!s) return null;
  if (/,\d{2}$/.test(s) && s.indexOf('.') >= 0 && s.lastIndexOf('.') < s.lastIndexOf(',')) s = s.replace(/\./g, '').replace(',', '.'); // 1.234,50
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return isNaN(n) ? null : (neg ? -n : n);
}

// Minimal RFC-4180 CSV parser (quotes, commas or semicolons, BOM)
function parseCsv_(text) {
  text = String(text || '').replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/)[0] || '';
  const delim = (firstLine.split(';').length > firstLine.split(',').length) ? ';' : ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

/** rows (2D) → {lines:[{id, net, fee (null without a 'Processing Fees' column / empty cell), line}], hasFee, error} */
function parseReport_(rows) {
  let h = -1, netCol = -1, idCol = -1, feeCol = -1;
  for (let i = 0; i < Math.min(rows.length, 15) && h < 0; i++) {
    const r = rows[i].map(c => String(c).trim());
    const n = r.findIndex(c => /net revenue collected/i.test(c));
    if (n >= 0) { h = i; netCol = n; }
  }
  if (h < 0) return { lines: [], error: 'No encontré la columna "Net Revenue Collected"' };
  const hdr = rows[h].map(c => String(c).trim());
  const idTests = [/^#$/, /^booking\s*(#|id|number|pk)$/i, /^(id|pk)$/i, /^booking$/i, /booking.*(#|id)/i];
  for (const t of idTests) { idCol = hdr.findIndex(c => t.test(c)); if (idCol >= 0) break; }
  if (idCol < 0) return { lines: [], error: 'No encontré la columna del número de reserva (#, Booking ID…)' };
  feeCol = hdr.findIndex(c => /processing\s*fee/i.test(c));
  const lines = [];
  for (let i = h + 1; i < rows.length; i++) {
    const id = String(rows[i][idCol] || '').replace(/\D/g, '');
    const net = parseMoney_(rows[i][netCol]);
    if (!id || net === null) continue; // totals / blank lines
    lines.push({ id: id, net: net, fee: feeCol >= 0 ? parseMoney_(rows[i][feeCol]) : null, line: i + 1 });
  }
  return { lines: lines, hasFee: feeCol >= 0, error: '' };
}

/** Older sheets: missing last headers. */
function ingHeaders_(sh) { for (let c = 7; c <= ING_HEADERS.length; c++) if (sh.getRange(1, c).getValue() !== ING_HEADERS[c - 1]) sh.getRange(1, c).setValue(ING_HEADERS[c - 1]).setFontWeight('bold'); }
/** Writes the income cells of these bookings from the tab Ingresos and recomputes their departures → {fecha: true}. */
function ingresosAplicar_(ss, pks, rv, idx) {
  const res = sheet_(ss, 'Reservas', RES_HEADERS), ing = loadIngresos_(ss), avs = {}, fechas = {};
  pks.forEach(pk => {
    const i = idx[pk]; if (i === undefined) return;
    const r = rv[i], sg = r[RES_SG] === 'sí', net = netoReal_(ing, montosDeFila_(r)); // round 67: Santiago's bookings stay at 0
    const cuenta = r[3] === 'sí' && !r[13] && !sg;
    if (net === undefined) return; // round 129: changed meanwhile, keeps the estimate
    r[30] = cuenta ? net : 0; r[31] = '';
    if (ing['fee:' + pk] !== undefined && cuenta) r[RES_FEE_COL - 1] = ing['fee:' + pk];
    if (r[2] === 'cancelled' && !r[13] && !sg && Number(r[RES_KEPT]) > 0) { r[RES_CNET] = net; r[RES_CSRC] = ''; } // round 24: a cancelled booking that kept money: the real figure replaces the estimate
    if (r[6]) avs[String(r[6])] = true;
    if (r[9]) fechas[fmtCell_(r[9])] = true;
  });
  if (rv.length) [[30, 2], [RES_FEE_COL - 1, 1], [RES_CNET, 2]].forEach(c => res.getRange(2, c[0] + 1, rv.length, c[1]).setValues(rv.map(r => r.slice(c[0], c[0] + c[1])))); // three writes, however many bookings
  recomputeSalidas_(ss, Object.keys(avs), loadTours_(ss), ing, loadMapeos_(ss));
  rebuildControl();
  Object.keys(avs).forEach(av => { try { finAvEncolar_(av); } catch (e) {} });
  return fechas;
}
function importReport_(ss, input, archivo) {
  const rows = Array.isArray(input) ? input : parseCsv_(input);
  const hash = sha1_(JSON.stringify(rows));
  const now = new Date();
  const cargas = sheet_(ss, 'Cargas', CARGA_HEADERS);
  const prev = cargas.getLastRow() >= 2 ? cargas.getRange(2, 3, cargas.getLastRow() - 1, 1).getValues().map(r => r[0]) : [];
  if (prev.indexOf(hash) >= 0) {
    cargas.appendRow([now, archivo, hash, 'sí', rows.length, 0, 0, '', 'Mismo archivo ya subido: no cambia nada']);
    return { ok: true, duplicado: true };
  }
  const p = parseReport_(rows);
  if (p.error) {
    cargas.appendRow([now, archivo, hash, '', rows.length, 0, 0, '', 'ERROR: ' + p.error]);
    return { ok: false, error: p.error };
  }

  // Reservas: pk / display id → row info
  const res = sheet_(ss, 'Reservas', RES_HEADERS);
  const rl = res.getLastRow();
  const rv = rl >= 2 ? res.getRange(2, 1, rl - 1, RES_HEADERS.length).getValues() : [];
  const idx = {};
  rv.forEach((r, i) => { idx[String(r[0])] = i; const d = String(r[1]).replace(/\D/g, ''); if (d && idx[d] === undefined) idx[d] = i; });

  // Sum lines per booking (a report can list one line per customer)
  const sums = {}, count = {}, firstLine = {}, fees = {};
  const missing = [];
  p.lines.forEach(l => {
    const i = idx[l.id];
    if (i === undefined) { missing.push(l.id); return; }
    const pk = String(rv[i][0]);
    sums[pk] = (sums[pk] || 0) + l.net; count[pk] = (count[pk] || 0) + 1;
    if (l.fee !== null && l.fee !== undefined) fees[pk] = (fees[pk] || 0) + l.fee; // round 16: Processing Fees summed per booking like net
    if (!firstLine[pk]) firstLine[pk] = l.line;
  });
  const pks = Object.keys(sums);
  const ingRows = pks.map(pk => [Number(pk), Math.round(sums[pk] * 100) / 100, rv[idx[pk]][9], archivo, now, firstLine[pk], fees[pk] === undefined ? '' : Math.round(fees[pk] * 100) / 100, '']);
  const ingSh = sheet_(ss, 'Ingresos', ING_HEADERS);
  ingHeaders_(ingSh);
  if (ingRows.length) ingSh.getRange(ingSh.getLastRow() + 1, 1, ingRows.length, ING_HEADERS.length).setValues(ingRows);

  const fechas = ingresosAplicar_(ss, pks, rv, idx);

  const multi = pks.filter(pk => count[pk] > 1).length;
  const notes = [];
  if (missing.length) notes.push('No encontradas en la base: ' + missing.slice(0, 20).join(', ') + (missing.length > 20 ? '…' : ''));
  if (multi) notes.push(multi + ' reservas con varias líneas (sumadas)');
  cargas.appendRow([now, archivo, hash, '', p.lines.length, pks.length, missing.length,
    Object.keys(fechas).sort().join(', '), notes.join(' | ')]);
  return { ok: true, encontradas: pks.length, noEncontradas: missing.length, fechas: Object.keys(fechas).sort() };
}

function fmtCell_(v) {
  return (v instanceof Date) ? fmtTz_(v, 'yyyy-MM-dd') : String(v); // round 80: pure JS for current dates (see fmtTz_)
}

// Comercial drops the FareHarbor export (CSV or Google Sheet) in the Drive folder;
// this imports new ones and moves them to "Importados" (nothing is deleted).
function importFromDrive() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const it = DriveApp.getFoldersByName(REPORTS_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(REPORTS_FOLDER);
  const di = folder.getFoldersByName('Importados');
  const done = di.hasNext() ? di.next() : folder.createFolder('Importados');
  const files = folder.getFiles();
  const out = [];
  while (files.hasNext()) {
    const f = files.next();
    const mt = f.getMimeType();
    let rows = null;
    if (mt === MimeType.GOOGLE_SHEETS) rows = SpreadsheetApp.openById(f.getId()).getSheets()[0].getDataRange().getDisplayValues();
    else if (mt === MimeType.CSV || /\.csv$/i.test(f.getName()) || mt === 'text/plain') rows = parseCsv_(f.getBlob().getDataAsString('UTF-8'));
    else { out.push(f.getName() + ': formato no soportado (sube CSV)'); continue; }
    const r = importReport_(ss, rows, f.getName());
    out.push(f.getName() + ': ' + JSON.stringify(r));
    if (r.ok) f.moveTo(done);
  }
  bumpDataVer_(); // round 51 (menu run)
  return out.length ? out.join('\n') : 'No hay reportes nuevos';
}

/** Pure: file name for an uploaded report (strips path chars, appends .csv if missing). */
function reportFileName_(name) {
  let n = String(name || 'app').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'app';
  return /\.csv$/i.test(n) ? n : n + '.csv';
}
/** Saves the uploaded CSV text in Drive › REPORTS_FOLDER › Importados unless a file with that exact name is already there. Errors go to Errores, never thrown. */
function archiveReport_(ss, csv, archivo) {
  try {
    const name = reportFileName_(archivo);
    const it = DriveApp.getFoldersByName(REPORTS_FOLDER);
    const folder = it.hasNext() ? it.next() : DriveApp.createFolder(REPORTS_FOLDER);
    const di = folder.getFoldersByName('Importados');
    const done = di.hasNext() ? di.next() : folder.createFolder('Importados');
    if (done.getFilesByName(name).hasNext()) return false;
    done.createFile(name, csv, 'text/csv');
    return true;
  } catch (e) { try { logError_(ss, 'Archivar reporte', e, archivo); } catch (e2) {} return false; }
}

// ---------------- Control días (gaps) ----------------
const DIAS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

/** Pure: resRows/salRows as arrays (Reservas / Salidas), from/to 'yyyy-MM-dd' */
function controlRows_(resRows, salRows, from, to) {
  const by = {};
  const day = d => (by[d] = by[d] || { sal: 0, res: 0, ex: 0, est: 0 });
  salRows.forEach(s => { const d = fmtCell_(s[4]); if (d >= from && d <= to && Number(s[8]) > 0 && String(s[SAL_SG] || '') !== 'sí') day(d).sal++; });
  resRows.forEach(r => {
    const d = fmtCell_(r[9]);
    if (d < from || d > to || r[3] !== 'sí' || r[13] || r[RES_SG] === 'sí') return; // round 67: Santiago has no income to wait for
    const x = day(d); x.res++;
    if (r[31] === 'estimado') x.est++; else x.ex++;
  });
  const out = [];
  const [y, m, dd] = from.split('-').map(Number);
  for (let t = Date.UTC(y, m - 1, dd); ; t += 86400000) {
    const dt = new Date(t);
    const d = dt.toISOString().slice(0, 10);
    if (d > to) break;
    const x = by[d] || { sal: 0, res: 0, ex: 0, est: 0 };
    const wd = dt.getUTCDay();
    let estado;
    if (!x.res) estado = wd === 3 ? 'Miércoles · sin tours' : '⚠️ Sin reservas · revisar';
    else if (!x.est) estado = 'OK';
    else if (!x.ex) estado = '⚠️ Falta reporte de Comercial';
    else estado = '⚠️ Parcial · faltan ' + x.est;
    out.push([d, DIAS_ES[wd], x.sal, x.res, x.ex, x.est, estado]);
  }
  return out;
}

function rebuildControl() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const get = (name, headers) => {
    const sh = sheet_(ss, name, headers);
    return sh.getLastRow() >= 2 ? sh.getRange(2, 1, sh.getLastRow() - 1, headers.length).getValues() : [];
  };
  const yesterday = Utilities.formatDate(new Date(Date.now() - 86400000), TZ, 'yyyy-MM-dd');
  const rows = controlRows_(get('Reservas', RES_HEADERS), get('Salidas', SAL_HEADERS), CTRL_FROM, yesterday);
  writeTab_(ss, 'Control días', CTRL_HEADERS, rows.reverse());
  bumpDataVer_(); // round 51 (menu run)
  return rows.length;
}

// ---------------- Step 5: Stock · Compras · Tarifas · Eventuales · Costos ----------------
// Config tabs (editable): Productos, Tarifas, Tours (column Barco).
// Log tabs (append-only, written by the app or by hand): Compras, Ajustes, Comida empleado, Pagos.
// Calculated tabs (rebuilt by rebuildFinanzas): Stock, Eventuales, Resumen semanal, Externos, Costos salida.

const PROD_HEADERS = ['ID', 'Producto', 'Grupo', 'Unidad', 'Unidades por caja', 'Control stock (sí/no)', 'Mínimo',
  'Campo FareHarbor', 'Costo unitario (MXN)', 'Activo (sí/no)', 'Notas'];
const MANT_PROD_ROW = ['mnt', 'Mantenimiento', 'Mantenimiento', 'servicio', 1, 'no', 0, '', '', 'sí', 'Round 38: gastos de mantenimiento (barco + preventivo/correctivo)'];
const PROD_SEED = [
  ['cer', 'Cerveza', 'Bebidas', 'lata', 24, 'sí', 48, 'Cerveza', 15.41, 'sí', ''],
  ['agu', 'Agua', 'Bebidas', 'botella', 24, 'sí', 48, 'Agua', 3.40, 'sí', ''],
  ['ref', 'Refresco', 'Bebidas', 'lata', 24, 'sí', 24, 'Coca-Cola', 9.37, 'sí', ''],
  ['vin', 'Vino La Cetto', 'Bebidas', 'botella', 12, 'sí', 6, 'Vino (botellas)', 180, 'sí', ''],
  ['jug', 'Jugo', 'Bebidas', 'botella', 1, 'sí', 0, '', 45, 'sí', 'En FareHarbor va en "Extras a bordo" (texto)'],
  ['gas', 'Gasolina', 'Combustible', 'litro', 1, 'sí', 60, 'Gasolina (litros)', '', 'sí', 'Costo = última compra'],
  ['hie', 'Hielo', 'Consumo directo', 'bolsa', 1, 'no', 0, 'Hielo (bolsas)', 20, 'sí', ''],
  ['fru', 'Fruta', 'Consumo directo', 'compra', 1, 'no', 0, 'Fruta (personas)', '', 'sí', 'Compra repartida entre salidas por personas'],
  ['des', 'Desayuno Yak (SUP)', 'Consumo directo', 'persona', 1, 'no', 0, '', 100, 'sí', 'Por persona en tours SUP'],
  ['cde', 'Desayuno Staff', 'Comida empleado', 'comida', 1, 'no', 0, '', 40, 'sí', ''],
  ['cda', 'Almuerzo Staff', 'Comida empleado', 'comida', 1, 'no', 0, '', 50, 'sí', ''],
  ['caf', 'Café', 'Consumo directo', 'kg', 1, 'sí', 0, '', '', 'sí', 'Compras de café en kg; consumo por salida = estimado semanal (Estimados cafe_g)'],
  MANT_PROD_ROW.slice()
];
// Staff meals are now ordinary no-stock products bought like Hielo (ids kept: cde / cda). Old display names → new ones ONLY while the live name is still the old seed name.
const STAFF_OLD_NAMES = { cde: 'Comida empleado · desayuno', cda: 'Comida empleado · almuerzo' };
/** Pure: Productos rows (as read) → {renames: [{idx, name}], appends: [seed rows]} (idempotent; never touches rows Omri edited) */
function planStaffMeals_(rows) {
  const out = { renames: [], appends: [] }, seen = {};
  (rows || []).forEach((r, idx) => {
    const id = String(r[0] || ''); if (!STAFF_OLD_NAMES[id]) return;
    seen[id] = true;
    if (String(r[1]) === STAFF_OLD_NAMES[id]) out.renames.push({ idx: idx, name: PROD_SEED.filter(x => x[0] === id)[0][1] });
  });
  Object.keys(STAFF_OLD_NAMES).forEach(id => { if (!seen[id]) out.appends.push(PROD_SEED.filter(x => x[0] === id)[0]); });
  return out;
}
function ensureStaffMeals_(ss) {
  const sh = sheetByName_(ss, 'Productos'); if (!sh || sh.getLastRow() < 1) return;
  const n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, 2).getValues() : [];
  const plan = planStaffMeals_(rows);
  plan.renames.forEach(x => sh.getRange(x.idx + 2, 2).setValue(x.name));
  plan.appends.forEach(r => sh.getRange(sh.getLastRow() + 1, 1, 1, r.length).setValues([r]));
  return plan.renames.length + plan.appends.length > 0; // round 54
}
// ---------- Round 74: Ignacio Arceo (pago por duración en pontón) ----------
const ARCEO_NOMBRE_ = 'Ignacio Arceo';
/**
 * Owner decision (11 Dec 2026, retroactive): pontón tours paid by duration (Inicio→Fin): up to 2 h 200, 2.5 h 250, 3 h 300, 4 h 350, then +50 per extra hour
 * (a started hour counts: 4–5 h 400, 5–6 h 450 … up to 12 h, 11–12 h 750). Boundaries follow findRate_: Desde exclusive, Hasta inclusive.
 * Unknown duration (horas null): findRate_ ignores the ranges, so the FIRST row (200) wins, same as every other rule.
 * Any other boat → the last catch-all row (round 84: Monto 0 = paid zero, no alert; round 74 had it blank = pending + "Falta tarifa") — the owner can set a rate later in Más › Tarifas.
 * Festivo: no extra for him (festivo is a manual Ajuste concept). Traslado: unchanged (Round 21, rows without Persona).
 */
const ARCEO_TARIFAS_ = (function () {
  const rows = [], N = 'Round 74 · pontón por duración';
  const add = (d, h, m, note) => rows.push(['*', 'ponton', d, h, '', ARCEO_NOMBRE_, m, 'salida', note || N]);
  add('', 2, 200, N + ' (hasta 2 h)'); add(2, 2.5, 250, N + ' (2.5 h)'); add(2.5, 3, 300, N + ' (3 h)'); add(3, 4, 350, N + ' (4 h)');
  for (let h = 4; h < 12; h++) add(h, h + 1, 400 + (h - 4) * 50, N + ' (+50 por hora extra de duración)');
  rows.push(['*', '*', '', '', '', ARCEO_NOMBRE_, 0, 'salida', 'Round 84: sin pago en otros barcos (solo pontón)']); // round 84: Monto 0 = paid zero (blank would be 'pending' + alert)
  return rows;
})();
const ARCEO_HX_ROW_ = ['hora extra', '*', '', '', '', ARCEO_NOMBRE_, 50, 'hora', 'Round 74: Ignacio Arceo 50 por hora extra (la general es 100)'];
const MIG_R74_IGN = 'MIG_R74_IGN';
// ---- Round 84: Tarifas one-time cleanup (guard MIG_R84_TAR) ----
const MIG_R84_TAR = 'MIG_R84_TAR';
/** Pure: Tarifas rows → {del: [0-based indexes of rows to delete], set: [{i, monto, nota}]}. (a) the plain marinero·hobie row (Hobie has no marinero); (b) Arceo's catch-all with a BLANK amount → 0. */
function planTarifasR84_(rows) {
  rows = rows || [];
  const del = [], set = [];
  rows.forEach((r, i) => {
    if (norm_(r[0]) === 'marinero' && norm_(r[1]) === 'hobie' && r[2] === '' && r[3] === '' && !r[4] && !r[5]) del.push(i);
    else if (norm_(r[5]) === norm_(ARCEO_NOMBRE_) && norm_(r[0]) === '*' && norm_(r[1]) === '*' && r[2] === '' && r[3] === '' && !r[4] && r[6] === '' && /^Round 74: otros barcos sin tarifa/.test(String(r[8] || '')))
      set.push({ i: i, monto: 0, nota: 'Round 84: sin pago en otros barcos (solo pontón)' });
  });
  return { del: del, set: set };
}
function migrateTarifasR84_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R84_TAR) === '1') return { skipped: true };
  const sh = sheetByName_(ss, 'Tarifas');
  if (!sh) return { found: false };
  const n = sh.getLastRow() - 1;
  const rows = n >= 1 ? sh.getRange(2, 1, n, TAR_HEADERS.length).getValues() : [];
  const plan = planTarifasR84_(rows);
  plan.set.forEach(x => { sh.getRange(x.i + 2, 7).setValue(x.monto); sh.getRange(x.i + 2, 9).setValue(x.nota); });
  plan.del.slice().sort((a, b) => b - a).forEach(i => sh.deleteRows(i + 2, 1));
  if (plan.set.length || plan.del.length) setRebuildPending_();
  props.setProperty(MIG_R84_TAR, '1');
  return { set: plan.set.length, del: plan.del.length };
}
/**
 * Pure: Tarifas rows → ops [{at, del (0|1), rows}] on the ORIGINAL 0-based indexes. Replaces the old catch-all Arceo row (Rol *, Barco *, no hours, no item)
 * by the new rows IN PLACE (above the generic rows); adds his hora extra row before the first general 'hora extra' row (else at the end).
 * Idempotent: any Arceo row with Barco pontón = already migrated → no ops. No old row and no Arceo rows → new rows go to the top. Nothing else is touched.
 */
function planArceoTarifas_(rows) {
  rows = rows || [];
  const isA = r => norm_(r[5]) === norm_(ARCEO_NOMBRE_);
  if (rows.some(r => isA(r) && norm_(r[1]) === 'ponton')) return { ops: [] };
  const ops = [];
  let old = rows.findIndex(r => isA(r) && norm_(r[0]) === '*' && norm_(r[1]) === '*' && r[2] === '' && r[3] === '' && !r[4]);
  if (old >= 0) ops.push({ at: old, del: 1, rows: ARCEO_TARIFAS_.map(r => r.slice()) });
  else if (!rows.some(isA)) ops.push({ at: 0, del: 0, rows: ARCEO_TARIFAS_.map(r => r.slice()) });
  else return { ops: [] }; // he has own rows (not the catch-all): owner already customized, do not guess
  if (!rows.some(r => isA(r) && norm_(r[0]) === 'hora extra')) {
    let at = rows.findIndex(r => norm_(r[0]) === 'hora extra' && !r[5]);
    if (at < 0) at = rows.length;
    ops.push({ at: at, del: 0, rows: [ARCEO_HX_ROW_.slice()] });
  }
  return { ops: ops };
}
/** One time (script property MIG_R74_IGN): applies planArceoTarifas_ bottom-up. Sets REBUILD_PENDING. Waits for the Tarifas tab. */
function migrateArceoTarifas20261211_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R74_IGN) === '1') return { skipped: true };
  const sh = sheetByName_(ss, 'Tarifas');
  if (!sh) return { found: false };
  const n = sh.getLastRow() - 1;
  const rows = n >= 1 ? sh.getRange(2, 1, n, TAR_HEADERS.length).getValues() : [];
  const plan = planArceoTarifas_(rows);
  plan.ops.map((o, i) => ({ o: o, i: i })).sort((a, b) => b.o.at - a.o.at || b.i - a.i).forEach(x => {
    const o = x.o, r = o.at + 2, k = o.rows.length;
    if (o.del) { if (k > 1) sh.insertRowsAfter(r, k - 1); sh.getRange(r, 1, k, TAR_HEADERS.length).setValues(o.rows); }
    else {
      if (o.at < rows.length) sh.insertRowsBefore(r, k);
      sh.getRange(r, 1, k, TAR_HEADERS.length).setValues(o.rows);
    }
  });
  if (plan.ops.length) setRebuildPending_();
  props.setProperty(MIG_R74_IGN, '1');
  return { ops: plan.ops.length };
}
/** Pure (round 74): hora extra MXN per hour for a person: first 'hora extra' row with an amount whose Persona is empty or equals the person (Persona rows go above the general one); default 100 */
function horaExtraRate_(rules, persona) {
  const p = norm_(persona);
  const x = (rules || []).find(r => norm_(r[0]) === 'hora extra' && (!r[5] || norm_(r[5]) === p));
  return (x && x[6] !== '') ? Number(x[6]) : 100;
}
const TAR_HEADERS = ['Rol (FareHarbor)', 'Barco', 'Desde (h)', 'Hasta (h)', 'Item contiene', 'Persona', 'Monto (MXN)',
  'Unidad (salida/hora)', 'Notas'];
// First matching row wins: put specific rows first.
const TAR_SEED = [
  // round 74: Ignacio Arceo (user ignacio2001), pontón by duration; see ARCEO_TARIFAS_ (never confuse with Ignacio Gomez)
  ...ARCEO_TARIFAS_,
  ['capitan', 'ponton', 3, 99, '', '', 550, 'salida', 'base 4 h (+100)'],
  ['capitan', 'ponton', '', '', '', '', 450, 'salida', ''],
  ['capitan', 'catamaran', 0, 3, '', '', 600, 'salida', 'hasta 3 h'],
  ['capitan', 'catamaran', 3, 99, '', '', 700, 'salida', '4 h'],
  ['capitan', 'monocasco', 3, 99, '', '', 700, 'salida', 'base 4 h (+100)'],
  ['capitan', 'monocasco', '', '', '', '', 600, 'salida', ''],
  ['capitan', 'hobie', 3, 99, '', '', 700, 'salida', 'base 4 h (+100)'],
  ['capitan', 'hobie', '', '', '', '', 600, 'salida', 'Hobie = como velero (sin marinero)'],
  ['marinero', 'catamaran', 3, 99, '', '', 500, 'salida', 'base 4 h (+100)'],
  ['marinero', 'catamaran', '', '', '', '', 400, 'salida', ''],
  ['marinero', 'monocasco', 3, 99, '', '', 500, 'salida', 'base 4 h (+100)'],
  ['marinero', 'monocasco', '', '', '', '', 400, 'salida', ''],
  ['guia', 'ponton', '', '', '', '', 300, 'salida', ''],
  ['instructor lider', 'sup', '', '', '[HBTS]', '', 600, 'salida', 'HBTS Instructor SUP Líder'],
  ['instructor lider', 'sup', '', '', '', '', 400, 'salida', 'Instructor SUP Líder A/B'],
  ['instructor asistente', '*', '', '', '', '', 400, 'salida', ''],
  ARCEO_HX_ROW_,
  ['hora extra', '*', '', '', '', '', 100, 'hora', 'Capitán y marinero, campo "Hora extra" de la bitácora'],
  ['festivo', '*', '', '', '', '', '', 'factor', 'PENDIENTE: Omri confirma'],
  ['traslado', 'catamaran', '', '', '', '', 100, 'salida', 'Por trayecto (ida / regreso), a cada tripulante'],
  ['traslado', 'monocasco', '', '', '', '', 100, 'salida', ''],
  ['traslado', 'hobie', '', '', '', '', 100, 'salida', ''],
  ['traslado', 'ponton', '', '', '', '', 50, 'salida', ''],
  ['traslado', 'sup', '', '', '', '', 0, 'salida', 'Por ahora 0: Jesús agrega un Ajuste manual cuando aplica'],
  ['traslado', '*', '', '', '', '', 0, 'salida', 'Otros barcos (kayak, otro): sin traslado']
];
const BARCO_SEED = {
  258806: 'ponton', 244132: 'ponton', 398151: 'ponton', 337347: 'ponton', 398392: 'ponton', 703717: 'ponton',
  274513: 'catamaran', 696746: 'catamaran', 550017: 'catamaran', 337346: 'catamaran', 714148: 'catamaran', 695580: 'catamaran', 694472: 'catamaran', 708835: 'catamaran',
  244597: 'monocasco', 706421: 'monocasco', 337344: 'monocasco', 703332: 'monocasco',
  244136: 'hobie', 703536: 'hobie',
  244134: 'sup', 398421: 'sup', 243654: 'sup', 398153: 'sup', 337343: 'sup', 337931: 'sup', 398154: 'sup', 441111: 'sup', 703731: 'sup',
  703654: 'sup', 337932: 'sup', 258037: 'sup', 703706: 'sup',
  689738: 'kayak', 185852: 'kayak', 258044: 'kayak', 703712: 'kayak',
  723914: 'otro', 721266: 'otro'
};
const COMPRA_HEADERS = ['Compra ID', 'Fecha', 'Proveedor', 'Producto ID', 'Cantidad (unidades)', 'Costo unitario (MXN)',
  'Total (MXN)', 'Cubre hasta (fecha)', 'Nota', 'Ticket', 'Estado (activa/anulada)', 'Registrado', 'Por', 'ID cliente',
  'Barco', 'Tipo mantenimiento']; // round 38: END columns, only filled for maintenance purchases (Barco = known boat or 'General'; Tipo = Preventivo | Correctivo)
const AJUSTE_HEADERS = ['Fecha', 'Producto ID', 'Cantidad (+/-)', 'Motivo', 'Nota', 'Por', 'Registrado', 'ID cliente',
  // round 85 (appended at the END, after 'ID cliente'): an adjustment that must NOT count as cost: '' | 'solicitado' | 'autorizado' | 'rechazado'; who decided and when (yyyy-MM-dd)
  'No cuenta como costo', 'Autorizado por', 'Autorizado'];
const AJ_NC = ['solicitado', 'autorizado', 'rechazado'];
/** Pure (round 85): normalised state of the 'No cuenta como costo' cell */
function ajusteNcEstado_(v) { const n = String(v === null || v === undefined ? '' : v).trim().toLowerCase(); return AJ_NC.indexOf(n) >= 0 ? n : ''; }
/** Pure (round 85): does an adjustment (Ajustes row array, or a move {nc}) count as cost? false ONLY when the owner authorized it. Requested / rejected / empty = counts. */
function ajusteCuentaCosto_(row) { const v = Array.isArray(row) ? row[8] : (row && row.nc); return ajusteNcEstado_(v) !== 'autorizado'; }
/** Pure (round 85): pads an Ajustes row to the full header width */
function ajRowPad_(row) { const r = row.slice(); while (r.length < AJUSTE_HEADERS.length) r.push(''); return r; }
// round 40: one row per FULL stock count (Inventario completo), also when nothing differs (Ajustes only holds the differences). Fecha = date + time of the count (Cancún).
const CONTEOS_TAB = 'Conteos';
const CONTEOS_HEADERS = ['Fecha', 'Por', 'Productos contados', 'Diferencias', 'ID cliente'];
const COMIDA_HEADERS = ['Fecha', 'Nombre', 'Tipo (desayuno/almuerzo)', 'Cantidad', 'Nota', 'Por', 'Registrado', 'ID cliente'];
const PAGO_HEADERS = ['Semana', 'Nombre', 'Monto (MXN)', 'Fecha pago', 'Por', 'Nota', 'ID cliente'];
const STOCK_HEADERS = ['Producto ID', 'Producto', 'Unidad', 'Compras', 'Consumo', 'Ajustes', 'Stock', 'Mínimo', 'Alerta',
  'Costo unitario (MXN)', 'Valor (MXN)'];
const EV_HEADERS = ['Semana (inicio)', 'Fecha', 'Hora', 'Item', 'Availability pk', 'Nombre', 'Usuario', 'Rol', 'Barco',
  'Duración (h)', 'Tarifa (MXN)', 'Factor', 'Horas extra', 'Hora extra (MXN)', 'Total (MXN)', 'Regla', 'Alerta', 'Ajuste ID', 'Traslado (MXN)', 'Traslado vías']; // round 20: Ajuste ID = ID of a manual pay adjustment (Ajustes salida), '' on tour-pay rows. Round 21: Traslado (MXN) is already INCLUDED in Total; Traslado vías = 'ida' | 'regreso' | 'ida,regreso' ('' = none ticked)
const RESUMEN_HEADERS = ['Semana (inicio)', 'Nombre', 'Salidas', 'Total (MXN)', 'Pagado (MXN)', 'Pendiente (MXN)', 'Alertas'];
const EXT_HEADERS = ['Fecha', 'Hora', 'Item', 'Availability pk', 'Rol', 'Nombre', 'A quién se debe (nota)', 'Alerta', 'Monto (MXN)', 'Barco', 'Persona',
  'Empresa', 'Fuente monto']; // round 71: company of the external boat; where the amount comes from ('app' | 'nota' | 'bitacora' | '')
// Round 71: external boat rental entered in the app (append-only; annulled with a reason). The LATEST active row per (departure, crew clave) wins over the crew note; clave '' = an extra rental.
const RENTAS_TAB = 'Rentas externas';
const RENTAS_HEADERS = ['ID', 'Creado', 'Availability pk', 'Fecha salida', 'Item', 'Crew clave', 'Empresa', 'Barco', 'Monto (MXN)', 'Por', 'Anulado (sí)', 'Motivo anulación', 'Anulado por', 'ID cliente'];
const COSTO_HEADERS = ['Availability pk', 'Fecha', 'Hora', 'Item', 'Barco', 'Pax', 'Ingreso neto (MXN)', 'Fuente ingreso',
  'Bebidas (MXN)', 'Hielo (MXN)', 'Gasolina (MXN)', 'Fruta (MXN)', 'Desayuno (MXN)', 'Tripulación (MXN)', 'Costo total (MXN)',
  'Costo %', 'Detalle consumo', 'Alertas', 'Costos adicionales (MXN)', 'Ajustes (MXN)', // round 20: manual pay adjustments + extra costs of the departure (signed total)
  'Gasolina (L)', 'Gasolina fuente', // round 31: allocated litres; 'monday-est' | 'bitacora' (+ ' · precio est.' when the price is the placeholder); '' = external boat / not applicable
  'Café (MXN)', // round 32: departures where café applies (included in Costo total / Costo %). Round 39: grams per departure × price per kg
  'Café (g)', // round 39: grams of café costed on the departure (0 = café does not apply)
  'Transporte (MXN)', // round 49 (see below)
  'Desayuno detalle', // round 52: "14 cli + 2 ins" | "tick" | ''. Round 49 note: round 49: ground transport of the departure (per hotel per day, see transporteAsignar_); included in Costo total / Costo %
  'Renta La Ramona (MXN)', 'Renta La Ramona (pax)']; // round 68: boat rental paid to Santiago (see ramonaRenta_); included in Costo total / Costo %
// Round 20: manual pay adjustments and extra departure costs (append-only; annulled with a reason, never deleted)
const AJS_TAB = 'Ajustes salida', CONC_TAB = 'Conceptos';
const AJS_HEADERS = ['ID', 'Creado', 'Availability pk', 'Fecha salida', 'Item', 'Tipo (pago/costo)', 'Persona', 'Concepto', 'Monto (MXN)', 'Motivo', 'Por',
  'Anulado (sí)', 'Motivo anulación', 'Anulado por', 'ID cliente', 'Ticket']; // round 70: 'Ticket' = Drive URL of the receipt photo (END column after 'ID cliente')
const CONC_HEADERS = ['Concepto', 'Tipo (pago/costo)', 'Monto sugerido', 'Activo'];
const CONC_SEED = [['Día festivo', 'pago', 150, 'sí'], ['Cancelación 50%', 'pago', '', 'sí'], ['Bono', 'pago', '', 'sí'], ['Descuento', 'pago', '', 'sí'], ['Otro', 'pago', '', 'sí'],
  ['Hielo extra', 'costo', '', 'sí'], ['Gasolina extra', 'costo', '', 'sí'], ['Comida tripulación', 'costo', '', 'sí'], ['Reparación', 'costo', '', 'sí'], ['Otro', 'costo', '', 'sí'], ['Consumo barra Yak', 'costo', '', 'sí']];
const HX_FIELD_PK = '2021180'; // Campos Clave "Hora extra (staff)"
const MIG_R20_PROP = 'MIG_R20_HX';
// Round 21: Traslado (bitácora checkboxes "Traslado ida" / "Traslado regreso") paid to every staff crew member per ticked way, amount by boat (Tarifas, Rol 'traslado')
const TRASLADO_FIELDS = [['2026466', 'Traslado ida'], ['2026467', 'Traslado regreso']];
const MIG_R21_CF = 'MIG_R21_TR_CF', MIG_R21_TAR = 'MIG_R21_TR_TAR';
const TRASLADO_TAR_SEED = [['traslado', 'catamaran', 100], ['traslado', 'monocasco', 100], ['traslado', 'hobie', 100], ['traslado', 'ponton', 50], ['traslado', 'sup', 0]];

// ---------------- Round 31: gasolina por salida (cargas de Monday + bitácora, repartidas por horas) ----------------
const GAS_TAB = 'Gasolina cargas';
const GAS_HEADERS = ['Fecha', 'Embarcación', 'Grupo', 'Litros', 'Fuente', 'Registrado', 'Clave'];
const GAS_GRUPOS_ = ['ponton', 'catamaran', 'monocasco', 'hobie']; // Tours Barco values that carry fuel cost
const GAS_DESDE_DEFAULT = '2026-11-28', GAS_PRECIO_DEFAULT = 25, GAS_HORAS_DEFAULT = 3;
// [label, grupo, regex over the normalized name]. Anything else (camioneta almacén …) is 'general' = never a tour cost.
const GAS_BARCOS_ = [
  ['La Flaca', 'ponton', /\bflaca\b/], ['El Rey', 'ponton', /\brey\b/], ['El Cormorán', 'ponton', /\b(cormoran|conmoran)\b/],
  ['Huracán', 'catamaran', /\bhuracan\b/], ['Barracuda', 'catamaran', /\bbarracuda\b/], ['La Ramona', 'catamaran', /\bramona\b/], ['Katana', 'catamaran', /\bkatana\b/],
  ['Tiamat', 'monocasco', /\btiamat\b/], ['GMI', 'monocasco', /\bgmi\b/],
  ['Hobie Cat', 'hobie', /\bhobb?ie ?cat\b/]];
/** Pure: accents / case / punctuation ignored ("Ponton _ La Flaca" → "ponton la flaca") */
function gasNorm_(s) { return norm_(s).replace(/[^a-z0-9]+/g, ' ').trim(); }
/** Pure: Monday vessel name or FareHarbor resource name → {barco, grupo} or null when it is not one of our boats */
function gasBarco_(name) {
  const n = gasNorm_(name); if (!n) return null;
  for (let i = 0; i < GAS_BARCOS_.length; i++) if (GAS_BARCOS_[i][2].test(n)) return { barco: GAS_BARCOS_[i][0], grupo: GAS_BARCOS_[i][1] };
  return null;
}
function gasGrupo_(emb) { const b = gasBarco_(emb); return b ? b.grupo : 'general'; }
/** Pure: [[fechaISO, embarcacion, litros, registrado]] → {rows: [GAS_HEADERS row], added, dup, bad}. existing = {clave: true}. Dedupe by sha1 of the incoming row. */
function gasolinaPlan_(rows, existing) {
  const seen = Object.assign({}, existing || {}), out = { rows: [], added: 0, dup: 0, bad: 0 };
  const t = v => String(v === undefined || v === null ? '' : v);
  (rows || []).forEach(r => {
    if (!Array.isArray(r)) { out.bad++; return; }
    const fecha = t(r[0]).slice(0, 10), emb = t(r[1]).trim();
    const l = Number(t(r[2]).replace(',', '.'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !emb || !isFinite(l) || l <= 0) { out.bad++; return; }
    const clave = sha1_(JSON.stringify([t(r[0]), emb, t(r[2]), t(r[3])]));
    if (seen[clave]) { out.dup++; return; }
    seen[clave] = true;
    out.rows.push([fecha, emb, gasGrupo_(emb), l, 'monday', t(r[3]), clave]); out.added++;
  });
  return out;
}
/** Sheets: appends new Monday cargas (type 'gasolina' of doPost). Never touches Raw / the webhook path. */
function appendGasolina_(ss, rows) {
  const sh = sheet_(ss, GAS_TAB, GAS_HEADERS);
  const ex = {}; if (sh.getLastRow() >= 2) sh.getRange(2, GAS_HEADERS.length, sh.getLastRow() - 1, 1).getValues().forEach(r => { if (r[0] !== '') ex[String(r[0])] = true; });
  const plan = gasolinaPlan_(rows, ex);
  plan.rows.forEach(r => sh.appendRow(r));
  return { ok: true, added: plan.added, dup: plan.dup, bad: plan.bad };
}
function loadGasCargas_(ss) {
  return readTab_(ss, GAS_TAB, GAS_HEADERS).filter(r => r[0] !== '' && Number(r[3]) > 0)
    .map(r => ({ fecha: ymd_(r[0]), emb: String(r[1] || ''), grupo: gasGrupo_(r[1]), litros: Number(r[3]) }));
}
/** Pure: boat labels of a departure from its resource names (first-seen order, no duplicates) */
function gasBoatsOf_(names) {
  const out = []; (names || []).forEach(n => { const b = gasBarco_(n); if (b && out.indexOf(b.barco) < 0) out.push(b.barco); }); return out;
}
function gasMedian_(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }
/** Pure: sets d.h (hours) on every departure: fin − ini when positive, else the median of that item's positive durations, else 3 h */
function gasHoras_(deps) {
  const durs = {};
  deps.forEach(d => { const h = d.ini && d.fin ? (d.fin - d.ini) / 3600000 : 0; d.h0 = h > 0 ? h : 0; if (d.h0 > 0) (durs[d.item] = durs[d.item] || []).push(d.h0); });
  deps.forEach(d => { d.h = d.h0 > 0 ? d.h0 : (gasMedian_(durs[d.item] || []) || GAS_HORAS_DEFAULT); });
  return deps;
}
/** Pure: latest gasoline purchase on or before `fecha` → {p, est}; none → the placeholder price (est true). compras = [{fecha, precio}] */
function gasPrecio_(compras, fecha, dflt) {
  let best = null;
  (compras || []).forEach(c => { if (c.fecha && c.fecha <= fecha && c.precio > 0 && (!best || c.fecha >= best.fecha)) best = c; });
  return best ? { p: best.precio, est: false } : { p: dflt, est: true };
}
/**
 * Pure (round 31): fuel cost per departure.
 * inp = {desde (cutover ymd), precio (placeholder MXN/L), compras [{fecha,precio}], cargas [{fecha, grupo, litros}] (Monday),
 *        deps [{pk, fecha, ini, fin (ms or null), item, barco (Tours Barco), activas, boats [labels], ext (bool), bit (litres in bitácora)}]}
 * Eligible = activas > 0, barco in ponton/catamaran/monocasco/hobie, not run by an external boat. Hours = fin − ini, else median of that item's positive durations, else 3 h.
 * a) before the cutover: Monday cargas of (month ∩ before cutover ∩ from the DB's first departure) per grupo ÷ group hours × departure hours → 'monday-est'.
 * b) from the cutover: bitácora refuel at D goes to that boat's departures from D until the next one of the same boat with its own refuel (exclusive), weighted by hours;
 *    no known boat → all on D → 'bitacora'. c) price = latest purchase on/before the date, else placeholder (pe true).
 * → {pk: {l, mxn, src, pe, h}} for eligible departures only.
 */
const GAS_EST_DESDE = '2026-11-16'; // first complete day of departures in the DB (Monday estimate starts here)
function allocateGasolina_(inp) {
  const cut = String(inp.desde || GAS_DESDE_DEFAULT), dflt = Number(inp.precio) > 0 ? Number(inp.precio) : GAS_PRECIO_DEFAULT;
  const all = inp.deps || [], dates0 = all.filter(d => Number(d.activas) > 0).map(d => d.fecha).sort(), dates = dates0.filter(f => f >= GAS_EST_DESDE), first = (dates.length ? dates : dates0)[0] || ''; // Monday estimate only from the first complete day of tours in the DB (16 Nov): older stray departures would concentrate a whole month of litres on a few tours
  const el = all.filter(d => Number(d.activas) > 0 && GAS_GRUPOS_.indexOf(d.barco) >= 0 && !d.ext).map(d => Object.assign({}, d));
  gasHoras_(el);
  const lit = {}; el.forEach(d => { lit[d.pk] = 0; });
  // a) Monday, before the cutover
  const pool = {}, hrs = {};
  (inp.cargas || []).forEach(c => { if (c.fecha < cut && first && c.fecha >= first && GAS_GRUPOS_.indexOf(c.grupo) >= 0) { const k = c.fecha.slice(0, 7) + '|' + c.grupo; pool[k] = (pool[k] || 0) + Number(c.litros); } });
  el.forEach(d => { if (d.fecha < cut && first && d.fecha >= first) { const k = d.fecha.slice(0, 7) + '|' + d.barco; hrs[k] = (hrs[k] || 0) + d.h; } });
  el.forEach(d => { if (d.fecha < cut && first && d.fecha >= first) { const k = d.fecha.slice(0, 7) + '|' + d.barco; if (hrs[k] && pool[k]) lit[d.pk] = pool[k] / hrs[k] * d.h; } });
  // b) bitácora, from the cutover
  const post = el.filter(d => d.fecha >= cut).sort((a, b) => (a.ini || 0) - (b.ini || 0) || (a.fecha + a.pk).localeCompare(b.fecha + b.pk));
  post.forEach(d => {
    const q = Number(d.bit) || 0; if (!(q > 0)) return;
    const boat = (d.boats || [])[0];
    if (!boat) { lit[d.pk] += q; return; }
    const seq = post.filter(x => (x.boats || []).indexOf(boat) >= 0), at = seq.indexOf(d);
    let end = seq.length; for (let j = at + 1; j < seq.length; j++) if ((Number(seq[j].bit) || 0) > 0) { end = j; break; }
    const grp = seq.slice(at, end), tot = grp.reduce((a, x) => a + x.h, 0);
    grp.forEach(x => { lit[x.pk] += q * x.h / tot; });
  });
  const out = {};
  el.forEach(d => {
    const pr = gasPrecio_(inp.compras, d.fecha, dflt), l = lit[d.pk] || 0;
    out[d.pk] = { l: Math.round(l * 100) / 100, mxn: Math.round(l * pr.p * 100) / 100, src: d.fecha < cut ? 'monday-est' : 'bitacora', pe: pr.est, h: Math.round(d.h * 100) / 100 };
  });
  return out;
}
// ---------------- Round 37: weekly ESTIMATES (gasolina, fruta, café) ----------------
// Tour cost = estimate in force for the departure's week (Monday–Sunday, Cancún). Each closed week computes the REAL value and sets next week's estimate = average of the last 4 real weeks.
const EST_TAB = 'Estimados';
const EST_HEADERS = ['Semana', 'Concepto', 'Estimado', 'Real', 'Variación %', 'Promedio 4 sem', 'Calculado', 'Nota'];
const EST_PRIMERA = '2026-11-30'; // first estimate week; earlier weeks use the seed
const EST_UMBRAL_DEFAULT = 5;
const EST_GAS_SEED = { gas_ponton: 6.1, gas_catamaran: 0.7, gas_monocasco: 0.6, gas_hobie: 0 }; // L per tour hour of each boat group
// [concepto, label, unidad, grupo/producto]
const EST_CONCEPTOS = [['gas_ponton', 'Gasolina pontón', 'L/h'], ['gas_catamaran', 'Gasolina catamarán', 'L/h'], ['gas_monocasco', 'Gasolina monocasco', 'L/h'],
  ['gas_hobie', 'Gasolina hobie', 'L/h'], ['gas_precio', 'Precio gasolina', '$/L'], ['fruta_persona', 'Fruta por persona', '$/pers.'], ['cafe_g', 'Café por salida', 'g']]; // round 39: café = grams per café departure; REAL from the weekly stock count
const EST_IDS = EST_CONCEPTOS.map(c => c[0]);
const EST_MESES_ = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const EST_CFG_KEYS = { gasolina_precio: 'gas_precio', fruta_persona: 'fruta_persona', cafe_gramos_salida: 'cafe_g' }; // Config key → concepto
// Round 120b (owner): gasoline per BOAT. Extra conceptos 'gasb_<boat>' (L/h); the four group conceptos stay as the fallback for a departure whose boat is unknown
const EST_BARCOS_ = GAS_BARCOS_.filter(b => GAS_GRUPOS_.indexOf(b[1]) >= 0).map(b => ({ id: 'gasb_' + gasNorm_(b[0]).replace(/ /g, '_'), barco: b[0], grupo: b[1] }));
const EST_ORDEN_ = EST_IDS.slice(0, 4).concat(EST_BARCOS_.map(b => b.id), EST_IDS.slice(4)); // order of the rows in the tab
function gasbId_(barco) { const b = EST_BARCOS_.filter(x => x.barco === barco)[0]; return b ? b.id : ''; }
function estLabel_(id) { const c = EST_CONCEPTOS.filter(x => x[0] === id)[0]; return c ? c[1] : id; }
function estUnidad_(id) { const c = EST_CONCEPTOS.filter(x => x[0] === id)[0]; return c ? c[2] : ''; }
/** Pure: Monday (yyyy-MM-dd) of the week that contains `d` (weeks run Monday–Sunday) */
function estLunes_(d) { const x = String(d || '').slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(x) ? weekStart_(x, 1) : ''; } // '' for a missing date (estimate falls back to the seed)
function estSemLabel_(lunes) { return 'sem ' + Number(lunes.slice(8, 10)) + ' ' + EST_MESES_[Number(lunes.slice(5, 7)) - 1]; }
/** Pure: seed values {concepto: number} = fixed L/h per group + the Config values (gasolina_precio, fruta_persona, cafe_gramos_salida) */
function estSeed_(cfg) {
  const c = cfg || {}, n = (v, d) => { const x = Number(v); return isFinite(x) && x >= 0 && v !== '' && v !== undefined && v !== null ? x : d; };
  return Object.assign({}, EST_GAS_SEED, { gas_precio: n(c.gasolina_precio, 25), fruta_persona: n(c.fruta_persona, 20), cafe_g: n(c.cafe_gramos_salida, CAFE_GRAMOS_DEFAULT) });
}
/** Pure: Estimados tab rows (as read) → [{semana, concepto, est, real, varp, prom, calc, nota}] ('' kept as null for numbers) */
function estRowsFrom_(rows) {
  const num = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : Number(v);
  return (rows || []).filter(r => r[0] !== '' && r[1] !== '').map(r => ({ semana: ymd_(r[0]), concepto: String(r[1]), est: num(r[2]), real: num(r[3]), varp: num(r[4]), prom: num(r[5]),
    calc: r[6] instanceof Date ? fmtCell_(r[6]) : String(r[6] || ''), nota: String(r[7] || '') }));
}
function estRowsTo_(list) { const v = x => (x === null || x === undefined ? '' : x); return list.map(r => [r.semana, r.concepto, v(r.est), v(r.real), v(r.varp), v(r.prom), r.calc || '', r.nota || '']); }
/** Pure: estimate of one concepto for a week = its row (Estimado present), else the latest EARLIER row, else the seed → {v, fuente: 'fila'|'semilla', semana} */
function estimadoDe_(rows, concepto, semana, seed) {
  let best = null;
  (rows || []).forEach(r => { if (r.concepto === concepto && r.est !== null && r.semana <= semana && (!best || r.semana > best.semana)) best = r; });
  return best ? { v: best.est, fuente: 'fila', semana: best.semana } : { v: Number((seed || {})[concepto]) || 0, fuente: 'semilla', semana: '' };
}
/** Pure: all estimates {concepto: number} for the week of `fecha` (any day) */
function estimadosDe_(rows, fecha, seed) {
  const w = estLunes_(fecha), o = {};
  EST_IDS.forEach(id => { o[id] = estimadoDe_(rows, id, w, seed).v; });
  EST_BARCOS_.forEach(b => { const e = estimadoDe_(rows, b.id, w, {}); if (e.fuente === 'fila') o[b.id] = e.v; }); // no row = the group's rate is used
  return o;
}
function estUpsert_(list, semana, concepto, patch) {
  let r = list.filter(x => x.semana === semana && x.concepto === concepto)[0];
  if (!r) { r = { semana: semana, concepto: concepto, est: null, real: null, varp: null, prom: null, calc: '', nota: '' }; list.push(r); }
  Object.assign(r, patch); return r;
}
/**
 * Pure (round 37): gasoline cost per departure from the weekly estimate: tour hours (gasHoras_) × L/h of the boat group × price per liter of ITS week.
 * inp = {deps [{pk, fecha, ini, fin, item, barco (Tours Barco), activas, ext}], rows (estRowsFrom_), seed}. Eligible = activas > 0, barco ponton/catamaran/monocasco/hobie, not an external boat.
 * → {pk: {l, mxn, src: 'estimado', pe: false, h, sem}}
 */
/** Pure (round 41): boat groups whose fuel a departure burns = its boats' groups (d.gb: groups of the boats with a bitácora, else of the boat resources), else the Tours Barco group */
// Round 120: a departure run partly by an external boat burns OUR fuel only on the boats with a staff captain (d.own); `ext` without own = no fuel
function gasGrupos_(d) { if (d.ext) return Array.from({ length: Number(d.own) || 0 }, () => d.barco); const g = (d.gb || []).filter(x => GAS_GRUPOS_.indexOf(x) >= 0); return g.length ? g : [d.barco]; }
/** Pure (round 120): does this departure burn our fuel? Active bookings, or cancelled but it went out (Salida bitácora, d.sal); boat group known; not run ONLY by external boats */
function gasPropia_(d) { return (Number(d.activas) > 0 || !!d.sal || Number(d.bit) > 0) && GAS_GRUPOS_.indexOf(d.barco) >= 0 && (!d.ext || Number(d.own) > 0); }
/**
 * Pure (round 125): boats of the cancelled / moved guest bookings, per availability {av: [boat label]}. Only used when a departure went out
 * (bitácora) and no active booking is left to say which boat it was; the latest booking row that carries a boat wins.
 */
function barcosDeCanceladas_(resRows) {
  const out = {};
  (resRows || []).forEach(r => {
    if (!/^(cancelled|rebooked)$/.test(String(r[2])) || r[13] || !r[RES_REC]) return;
    const L = gasBoatsOf_(resFromText_(r[RES_REC]).map(x => x.name)).filter(b => GAS_GRUPOS_.indexOf(gasGrupo_(b)) >= 0);
    if (L.length) out[String(r[6])] = L;
  });
  return out;
}
/** Pure (round 120): litres and boat hours of a group between two dates (inclusive). deps already carry d.h (gasHoras_); litres: bitácora refuels from `cut`, Monday cargas before it */
function gasLH_(deps, cargas, cut, g, desde, hasta) {
  const inR = f => f >= desde && f <= hasta, wk = deps.filter(d => inR(d.fecha));
  const h = wk.reduce((a, d) => a + d.h * gasGrupos_(d).filter(x => x === g).length, 0);
  let l = wk.filter(d => d.fecha >= cut).reduce((a, d) => a + (d.bitG ? Number(d.bitG[g]) || 0 : (d.barco === g ? Number(d.bit) || 0 : 0)), 0);
  (cargas || []).forEach(c => { if (inR(c.fecha) && c.fecha < cut && c.grupo === g) l += Number(c.litros) || 0; });
  return { l: l, h: h };
}
/** Pure (round 120b): the boats of ours that burned fuel → [{b (label, '' = unknown), g (group)}]; same number of boats as gasGrupos_ */
function gasSlots_(d) {
  const L = (d.gl || []).map(b => ({ b: b, g: gasGrupo_(b) })).filter(x => GAS_GRUPOS_.indexOf(x.g) >= 0);
  if (d.ext) return Array.from({ length: Number(d.own) || 0 }, (x, i) => (d.glb || [])[i] && L.some(y => y.b === d.glb[i]) ? { b: d.glb[i], g: d.barco } : { b: '', g: d.barco }); // next to an external boat only the boats named in a bitácora are sure
  return L.length ? L : gasGrupos_(d).map(g => ({ b: '', g: g }));
}
/**
 * Pure (round 120b): L/h per boat between two dates → {label: {l, h, r}}. Every litre of the group counts once:
 *  - a boat without a refuel is pooled with the group's most used boat (e.g. Barracuda with Huracán);
 *  - litres of bitácoras without a boat name: hours without a boat take the group's rate, the rest goes to the boats in proportion to their own litres.
 * Groups without litres or hours in the range give nothing (the estimate in force is kept).
 */
function gasPorBarco_(deps, desde, hasta) {
  const out = {}, wk = (deps || []).filter(d => d.fecha >= desde && d.fecha <= hasta);
  GAS_GRUPOS_.forEach(g => {
    const B = {}; let hu = 0, lu = 0;
    const o = b => (B[b] = B[b] || { l: 0, h: 0 });
    wk.forEach(d => {
      const sl = gasSlots_(d), mine = sl.filter(x => x.g === g); 
      // round 125 (owner): the boat is not written → the departure's own boats of the group share it evenly (litres, and the hours of an unnamed slot)
      const nm = mine.filter(x => x.b).map(x => x.b), anon = mine.some(x => !x.b), rest = anon ? (d.gl || []).filter(b => gasGrupo_(b) === g && nm.indexOf(b) < 0) : [];
      mine.forEach(x => { if (x.b) o(x.b).h += d.h; else if (rest.length) rest.forEach(b => { o(b).h += d.h / rest.length; }); else hu += d.h; });
      const bb = d.bitB || {}; Object.keys(bb).forEach(b => { if (b) { if (gasGrupo_(b) === g) o(b).l += bb[b]; } else if (d.barco === g) { const L = rest.length ? rest : nm; if (L.length) L.forEach(k => { o(k).l += bb[b] / L.length; }); else lu += bb[b]; } });
    });
    const ks = Object.keys(B).filter(b => B[b].h > 0); Object.keys(B).forEach(b => { if (!(B[b].h > 0)) lu += B[b].l; });
    const hk = ks.reduce((a, b) => a + B[b].h, 0), lk = ks.reduce((a, b) => a + B[b].l, 0), tot = lk + lu;
    if (!(tot > 0) || !(hk > 0)) return;
    const G = tot / (hk + hu), f = lk > 0 ? (tot - hu * G) / lk : 0, main = ks.slice().sort((a, b) => B[b].h - B[a].h || a.localeCompare(b))[0];
    const pool = ks.filter(b => b === main || !(B[b].l > 0)), pr = pool.reduce((a, b) => a + B[b].l, 0) / pool.reduce((a, b) => a + B[b].h, 0);
    ks.forEach(b => { out[b] = { l: B[b].l, h: B[b].h, r: Math.round((lk > 0 ? (pool.indexOf(b) >= 0 ? pr : B[b].l / B[b].h) * f : G) * 100) / 100 }; });
  });
  return out;
}
function gasolinaEstimada_(inp) {
  const el = (inp.deps || []).filter(gasPropia_).map(d => Object.assign({}, d));
  gasHoras_(el);
  const out = {};
  el.forEach(d => {
    const e = estimadosDe_(inp.rows, d.fecha, inp.seed), l = gasSlots_(d).reduce((a, x) => { const id = gasbId_(x.b); return a + d.h * (id && e[id] !== undefined ? e[id] : Number(e['gas_' + x.g]) || 0); }, 0); // round 120b: per boat // round 41: Σ over the departure's boats
    out[d.pk] = { l: Math.round(l * 100) / 100, mxn: Math.round(l * e.gas_precio * 100) / 100, src: 'estimado', pe: false, h: Math.round(d.h * 100) / 100, sem: estLunes_(d.fecha) };
  });
  return out;
}
/**
 * Pure (round 37): weekly close. inp = {lunes, rows (estRowsFrom_), seed, umbral, cut (gasolina_desde), ahora ('yyyy-MM-dd HH:mm' Cancún),
 *   deps [{pk, fecha, ini, fin, item, barco, activas, ext, bit (litres of product gas in the bitácora), fp (fruta personas, 0 when not eligible), cafe (café people)}],
 *   cargas [{fecha, grupo, litros}] (Monday), compras [{fecha, id, cant, precio, total}]}.
 * cafeMov = {ajustes [{fecha, cant, mot, prod}] (all products), sesion (caf is controlled + active: any count row counts as a café count), consumos [{fecha, kg}] system café consumption} (stock levels at the counts, see cafeRealG_).
 * Real per concepto: gas L/h = litres ÷ tour hours of the group (litres: bitácora refuels from `cut`, Monday cargas before it; no litres or no hours → null);
 *   gas_precio = average price of the week's 'gas' purchases weighted by quantity; fruta = week's purchases of 'fru' (MXN) ÷ people; cafe_g = grams per café departure from the stock counts (cafeRealG_). No data → null (Real stays empty).
 * Variación % = (real − baseline) / baseline, baseline = average of the previous (up to) 4 REAL weeks, else the seed. Next week's Estimado = average of the last 4 real weeks (this one included);
 * no real data at all → the estimate in force is carried. A next-week row marked 'manual' or already closed is never touched.
 * → {lunes, rows (the full updated list), real, avisos [{concepto, semana, pct}], prox}
 */
function cierreSemana_(inp) {
  const lunes = inp.lunes, dom = addDays_(lunes, 6), sig = addDays_(lunes, 7), seed = inp.seed || {}, umbral = Number(inp.umbral) >= 0 ? Number(inp.umbral) : EST_UMBRAL_DEFAULT;
  const R2 = n => Math.round(n * 100) / 100, inW = f => f >= lunes && f <= dom;
  const list = (inp.rows || []).map(r => Object.assign({}, r));
  const all = (inp.deps || []).filter(d => Number(d.activas) > 0);
  const gas = (inp.deps || []).filter(gasPropia_).map(d => Object.assign({}, d)); // round 120
  gasHoras_(gas); // medians over ALL departures, then the week
  const cut = String(inp.cut || ''), real = {}, pool = {};
  const desde4 = [addDays_(lunes, -21), EST_PRIMERA].sort()[1];
  GAS_GRUPOS_.forEach(g => {
    // round 41: hours of the group = tour hours × boats of that group; litres = bitácora refuels attributed to the boat's group (bitG), else the Tours Barco group (bit)
    const w = gasLH_(gas, inp.cargas, cut, g, lunes, dom);
    real['gas_' + g] = w.h > 0 && w.l > 0 ? R2(w.l / w.h) : null;
    // round 120: next week = litres ÷ hours of the last 4 weeks TOGETHER (a week without a refuel counts its hours; averaging only the weeks with refuels gave too high a rate)
    const p = gasLH_(gas, inp.cargas, cut, g, desde4, dom);
    pool['gas_' + g] = p.h > 0 && p.l > 0 ? R2(p.l / p.h) : null;
  });
  const cafeN = all.filter(d => inW(d.fecha) && Number(d.cafe) > 0).length, cm = inp.cafeMov || {};
  real.cafe_g = cafeRealG_({ lunes: lunes, compras: (inp.compras || []).filter(c => c.id === 'caf'), ajustes: cm.ajustes || [], consumos: cm.consumos || [], salidas: cafeN, sesion: !!cm.sesion }); // round 39: from the stock count
  const buy = (id) => (inp.compras || []).filter(c => c.id === id && inW(c.fecha));
  const gp = buy('gas').filter(c => c.cant > 0 && c.precio > 0), gq = gp.reduce((a, c) => a + c.cant, 0);
  real.gas_precio = gq > 0 ? R2(gp.reduce((a, c) => a + c.cant * c.precio, 0) / gq) : null;
  const spent = id => buy(id).reduce((a, c) => a + (c.total > 0 ? c.total : (c.cant > 0 && c.precio > 0 ? c.cant * c.precio : 0)), 0);
  const fpers = all.filter(d => inW(d.fecha)).reduce((a, d) => a + (Number(d.fp) || 0), 0);
  real.fruta_persona = spent('fru') > 0 && fpers > 0 ? R2(spent('fru') / fpers) : null;
  const avisos = [], ahora = String(inp.ahora || '');
  // round 120b: per boat: Real = its own litres ÷ hours of the week (no refuel → empty); next week = the last 4 weeks together
  const bW = gasPorBarco_(gas, lunes, dom), b4 = gasPorBarco_(gas, desde4, dom);
  EST_BARCOS_.forEach(b => {
    const w = bW[b.barco], p = b4[b.barco], mine = list.filter(r => r.semana === lunes && r.concepto === b.id)[0];
    if (w || mine) { const rl = w && w.l > 0 ? R2(w.l / w.h) : null, e = mine && mine.est !== null ? mine.est : null; estUpsert_(list, lunes, b.id, { est: e, real: rl, varp: rl !== null && e > 0 ? Math.round((rl - e) / e * 1000) / 10 : null, prom: e, calc: ahora, nota: mine && /^manual/i.test(mine.nota) ? mine.nota : (rl === null ? 'sin carga' : '') }); }
    const nx = list.filter(r => r.semana === sig && r.concepto === b.id)[0];
    if (p && !(nx && (/^manual/i.test(nx.nota) || nx.calc))) estUpsert_(list, sig, b.id, { est: p.r, nota: 'litros ÷ horas 4 sem' });
  });
  EST_IDS.forEach(id => {
    const prior = list.filter(r => r.concepto === id && r.semana < lunes && r.real !== null).sort((a, b) => b.semana.localeCompare(a.semana)).slice(0, 4).map(r => r.real);
    const base = prior.length ? prior.reduce((a, x) => a + x, 0) / prior.length : Number(seed[id]) || 0, rl = real[id];
    const inForce = estimadoDe_(list, id, lunes, seed).v, mine = list.filter(r => r.semana === lunes && r.concepto === id)[0];
    const varp = rl !== null && base > 0 ? Math.round((rl - base) / base * 1000) / 10 : null;
    const keep = mine && /^manual/i.test(mine.nota) ? mine.nota : '';
    estUpsert_(list, lunes, id, { est: mine && mine.est !== null ? mine.est : inForce, real: rl, varp: varp, prom: R2(base), calc: ahora,
      nota: keep || (rl === null ? (id === 'cafe_g' ? 'sin conteo' : 'sin datos') : prior.length ? '' : 'base: semilla') });
    if (varp !== null && Math.abs(varp) > umbral) avisos.push({ concepto: id, semana: lunes, pct: varp });
    const last = list.filter(r => r.concepto === id && r.semana <= lunes && r.real !== null).sort((a, b) => b.semana.localeCompare(a.semana)).slice(0, 4).map(r => r.real);
    const nxt = list.filter(r => r.semana === sig && r.concepto === id)[0];
    if (nxt && (/^manual/i.test(nxt.nota) || nxt.calc)) return; // manual override or already closed: leave it
    const pl = pool[id] !== undefined && pool[id] !== null;
    const next = pl ? pool[id] : last.length ? R2(last.reduce((a, x) => a + x, 0) / last.length) : inForce;
    estUpsert_(list, sig, id, { est: next, nota: nxt && nxt.nota ? nxt.nota : (pl ? 'litros ÷ horas 4 sem' : last.length ? 'promedio ' + last.length + ' sem' : 'se mantiene') });
  });
  list.sort((a, b) => a.semana.localeCompare(b.semana) || EST_ORDEN_.indexOf(a.concepto) - EST_ORDEN_.indexOf(b.concepto));
  return { lunes: lunes, rows: list, real: real, avisos: avisos, prox: estimadosDe_(list, sig, seed) };
}
/**
 * Pure (round 120): recalculates every week from EST_PRIMERA to the current one with ONE real rate = everything recorded from `desde` to `hasta` (inclusive).
 * Gas groups: litres ÷ boat hours; gas_precio: MXN ÷ litres of the purchases; fruta: only with real purchases; cafe_g: the last measured week. A concepto without real data is left as it is.
 * inp = {rows, deps, compras, cargas, cut, desde, hasta} → {rows, vals {concepto: number}, det {concepto: {l, h}}}
 */
function estRecalculo_(inp) {
  const R2 = n => Math.round(n * 100) / 100, list = (inp.rows || []).map(r => Object.assign({}, r)), vals = {}, det = {};
  const gas = (inp.deps || []).filter(gasPropia_).map(d => Object.assign({}, d)); gasHoras_(gas);
  GAS_GRUPOS_.forEach(g => { const x = gasLH_(gas, inp.cargas, String(inp.cut || ''), g, inp.desde, inp.hasta); det['gas_' + g] = x; if (x.h > 0 && x.l > 0) vals['gas_' + g] = R2(x.l / x.h); });
  const pb = gasPorBarco_(gas, inp.desde, inp.hasta); Object.keys(pb).forEach(b => { const id = gasbId_(b); if (id) { vals[id] = pb[b].r; det[id] = pb[b]; } }); // round 120b
  const buy = id => (inp.compras || []).filter(c => c.id === id && c.fecha >= inp.desde && c.fecha <= inp.hasta && c.cant > 0);
  const mx = a => a.reduce((t, c) => t + (c.total > 0 ? c.total : c.cant * c.precio), 0), gp = buy('gas');
  if (mx(gp) > 0) vals.gas_precio = R2(mx(gp) / gp.reduce((t, c) => t + c.cant, 0));
  const pers = (inp.deps || []).filter(d => Number(d.activas) > 0 && d.fecha >= inp.desde && d.fecha <= inp.hasta).reduce((t, d) => t + (Number(d.fp) || 0), 0);
  if (mx(buy('fru')) > 0 && pers > 0) vals.fruta_persona = R2(mx(buy('fru')) / pers);
  const caf = list.filter(r => r.concepto === 'cafe_g' && r.real !== null).sort((a, b) => b.semana.localeCompare(a.semana))[0];
  if (caf) vals.cafe_g = caf.real;
  for (let w = EST_PRIMERA; w <= estLunes_(inp.hasta); w = addDays_(w, 7)) Object.keys(vals).forEach(id => estUpsert_(list, w, id, { est: vals[id], nota: 'recalculado con datos reales' }));
  list.sort((a, b) => a.semana.localeCompare(b.semana) || EST_ORDEN_.indexOf(a.concepto) - EST_ORDEN_.indexOf(b.concepto));
  return { rows: list, vals: vals, det: det };
}
/** Pure: Mondays (from EST_PRIMERA) of weeks that already ended and were not closed after they ended (no row with Calculado on/after the week's end, Cancún) */
function estSemanasPendientes_(rows, today) {
  const out = []; let w = EST_PRIMERA;
  while (addDays_(w, 7) <= today) {
    const fin = addDays_(w, 7);
    if (!(rows || []).some(r => r.semana === w && r.calc && r.calc.slice(0, 10) >= fin)) out.push(w);
    w = fin;
  }
  return out;
}
/** Pure (round 120): Mondays from EST_PRIMERA of the weeks already over */
function estSemanasCerradas_(today) { const out = []; for (let w = EST_PRIMERA; addDays_(w, 7) <= today; w = addDays_(w, 7)) out.push(w); return out; }
/**
 * Pure (round 39): closed weeks (ended within the last 14 days) whose café Real is still empty but whose stock counts are now available (the end count is usually done on the Monday AFTER the
 * close ran, which happens in the first rebuild after the week ends) → they are closed again. `puede(lunes)` = can cafeRealG_ give a value now.
 */
function estRecierres_(rows, today, puede) {
  const out = [];
  (rows || []).forEach(r => {
    if (r.concepto !== 'cafe_g' || r.real !== null || !r.calc || r.semana < EST_PRIMERA || out.indexOf(r.semana) >= 0) return;
    const fin = addDays_(r.semana, 7);
    if (r.calc.slice(0, 10) < fin || fin > today || fin < addDays_(today, -14)) return; // not closed after the week ended / not over / too old
    if (puede(r.semana)) out.push(r.semana);
  });
  return out.sort();
}
/** Pure: warnings for closed weeks (last 28 days) whose Real differs from the baseline by more than `umbral` % → salud entries (admin only) */
function estAvisos_(rows, umbral, today) {
  const u = Number(umbral) >= 0 ? Number(umbral) : EST_UMBRAL_DEFAULT, lo = addDays_(today, -28), out = [];
  (rows || []).forEach(r => {
    if (EST_IDS.indexOf(r.concepto) < 0) return; // round 39: retired concepts (cafe_persona) stay in the tab but raise nothing
    if (r.real === null || r.varp === null || !r.calc || r.semana < lo || Math.abs(r.varp) <= u) return;
    if (r.calc.slice(0, 10) < addDays_(r.semana, 7)) return; // week not over yet: partial close
    const pct = Math.round(r.varp);
    out.push({ nivel: 'warn', tipo: 'estimado', texto: estLabel_(r.concepto) + ': ' + (pct > 0 ? '+' : '−') + Math.abs(pct) + '% vs promedio (' + estSemLabel_(r.semana) + ')', rol: 'admin', fecha: '', av: '', semana: r.semana });
  });
  return out.sort((a, b) => b.semana.localeCompare(a.semana) || a.texto.localeCompare(b.texto));
}
/** Pure (round 120b): conceptos to show for a week: one line per boat with an estimate instead of the four boat types (the types stay when no boat has one yet) */
function estConceptosDe_(rows, lunes) {
  const bs = EST_BARCOS_.filter(b => estimadoDe_(rows, b.id, lunes, {}).fuente === 'fila').map(b => [b.id, 'Gasolina ' + b.barco, 'L/h']);
  if (!bs.length) return EST_CONCEPTOS;
  return bs.concat(EST_CONCEPTOS.filter(c => !/^gas_(ponton|catamaran|monocasco|hobie)$/.test(c[0])));
}
/** Pure: report for the app: last `n` weeks up to the current one (from EST_PRIMERA), per concepto Estimado / Real / Δ% / next estimate */
function estimadosReport_(inp) {
  const rows = inp.rows || [], seed = inp.seed || {}, today = inp.today, umbral = Number(inp.umbral) >= 0 ? Number(inp.umbral) : EST_UMBRAL_DEFAULT, n = inp.n || 8;
  const cur = estLunes_(today), weeks = []; let w = cur;
  for (let i = 0; i < n && w >= EST_PRIMERA; i++) { weeks.unshift(w); w = addDays_(w, -7); }
  if (!weeks.length) weeks.push(cur);
  return { umbral: umbral, actual: cur, semanas: weeks.map(l => {
    const cerrada = rows.some(r => r.semana === l && r.calc && r.calc.slice(0, 10) >= addDays_(l, 7)), calc = (rows.filter(r => r.semana === l && r.calc)[0] || {}).calc || '';
    return { lunes: l, label: estSemLabel_(l), cerrada: cerrada, calculado: calc, filas: estConceptosDe_(rows, l).map(c => {
      const r = rows.filter(x => x.semana === l && x.concepto === c[0])[0], est = estimadoDe_(rows, c[0], l, seed).v, pr = estimadoDe_(rows, c[0], addDays_(l, 7), seed).v;
      const real = r && r.real !== null ? r.real : null, varp = r && r.varp !== null ? r.varp : null;
      return { concepto: c[0], label: c[1], unidad: c[2], est: est, real: real, varp: varp, alerta: !!(cerrada && varp !== null && Math.abs(varp) > umbral), prox: pr, nota: r ? r.nota : '' };
    }) };
  }) };
}
/** Pure: café as a stock product (Productos row id 'caf'), appended only when missing */
const CAFE_PROD_ROW = ['caf', 'Café', 'Consumo directo', 'kg', 1, 'sí', 0, '', '', 'sí', 'Compras de café en kg; consumo por salida = estimado semanal (Estimados cafe_g)'];
function planCafeProducto_(rows) { return (rows || []).some(r => String(r[0]) === 'caf') ? [] : [CAFE_PROD_ROW.slice()]; }
function migrateCafeProducto20261130_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R37_CAF')) return;
  const sh = sheetByName_(ss, 'Productos'); if (!sh || sh.getLastRow() < 1) return; // waits until the tab exists
  const n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, 1).getValues() : [];
  planCafeProducto_(rows).forEach(r => sh.getRange(sh.getLastRow() + 1, 1, 1, r.length).setValues([r]));
  props.setProperty('MIG_R37_CAF', '1');
}
/** Pure: maintenance as a no-stock product (Productos id 'mnt', Grupo Mantenimiento), appended only when missing (round 38) */
function planMantProducto_(rows) { return (rows || []).some(r => String(r[0]) === 'mnt') ? [] : [MANT_PROD_ROW.slice()]; }
function migrateMantProducto20261201_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R38_MNT')) return;
  const sh = sheetByName_(ss, 'Productos'); if (!sh || sh.getLastRow() < 1) return; // waits until the tab exists
  const n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, 1).getValues() : [];
  planMantProducto_(rows).forEach(r => sh.getRange(sh.getLastRow() + 1, 1, 1, r.length).setValues([r]));
  props.setProperty('MIG_R38_MNT', '1');
}
function loadEstimados_(ss) {
  if (!tabHas_(ss, EST_TAB)) return [];
  return estRowsFrom_(readTab_(ss, EST_TAB, EST_HEADERS)); // readTab_ answers [] for a tab with no data rows
}
/** Sheets: rewrites the Estimados tab (only Round 37 code touches it; rebuilds never clear it). Text format keeps the Monday dates as text. */
function saveEstimados_(ss, list) {
  const sh = sheet_(ss, EST_TAB, EST_HEADERS), rows = estRowsTo_(list);
  const nr = Math.max(rows.length + 1, sh.getLastRow());
  try { sh.getRange(1, 1, nr, 1).setNumberFormat('@'); sh.getRange(1, 7, nr, 1).setNumberFormat('@'); } catch (e) {}
  if (sh.getLastRow() >= 2) sh.getRange(2, 1, sh.getLastRow() - 1, EST_HEADERS.length).clearContent();
  if (rows.length) sh.getRange(2, 1, rows.length, EST_HEADERS.length).setValues(rows);
}
/** Sheets: a manual Config change of gasolina_precio / fruta_persona / cafe_gramos_salida writes/updates the CURRENT week's row (Nota 'manual'). */
function estManual_(ss, cfgKey, value) {
  const id = EST_CFG_KEYS[cfgKey]; if (!id) return false;
  const list = loadEstimados_(ss), lunes = estLunes_(Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd')), v = Number(value);
  if (!isFinite(v)) return false;
  estUpsert_(list, lunes, id, { est: v, nota: 'manual' });
  saveEstimados_(ss, list); setRebuildPending_();
  return true;
}
/** Pure: Costos salida 'Gasolina fuente' text <-> parts */
function gasFuenteText_(g) { return g ? g.src + (g.pe && g.mxn ? ' · precio est.' : '') : ''; }
function gasFuenteParse_(t) { const s = String(t || ''); return { src: s.split(' · ')[0], pe: /precio est/.test(s) }; }

// ----- pure helpers -----
function norm_(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
}
function ymd_(v) { return (v instanceof Date) ? fmtCell_(v) : String(v || '').slice(0, 10); }
function addDays_(d, n) {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd) + n * 86400000).toISOString().slice(0, 10);
}
// Pay week: starts on the day set in Config `semana_pago` (default jueves = 4; 0 = domingo … 6 = sábado)
const PAY_DOW_ = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
function payDow_(cfg) { const v = cfg && PAY_DOW_[cfg.semana_pago]; return v === undefined ? 4 : v; }
function weekStart_(d, startDow) {
  const [y, m, dd] = d.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, dd)).getUTCDay();
  const sd = (startDow === undefined || startDow === null) ? 4 : startDow;
  return addDays_(d, -((wd - sd + 7) % 7));
}
function hoursBetween_(a, b) {
  if (!a || !b) return null;
  const h = (new Date(b) - new Date(a)) / 3600000;
  return isNaN(h) ? null : Math.round(h * 100) / 100;
}
/** rules: rows of Tarifas. Returns {monto, unidad, regla, pendiente} or null */
function findRate_(rules, rol, barco, horas, item, persona) {
  const r = norm_(rol), b = norm_(barco), it = String(item || ''), p = norm_(persona);
  for (let i = 0; i < rules.length; i++) {
    const x = rules[i];
    const xr = norm_(x[0]), xb = norm_(x[1]);
    if (['hora extra', 'cancelado', 'festivo', 'traslado'].indexOf(xr) >= 0) continue;
    if (x[5] && norm_(x[5]) !== p) continue;
    if (xr && xr !== '*' && r.indexOf(xr) !== 0) continue;
    if (xb && xb !== '*' && xb !== b) continue;
    if (x[4] && it.indexOf(String(x[4])) < 0) continue;
    if (x[2] !== '' && horas !== null && horas <= Number(x[2])) continue;
    if (x[3] !== '' && horas !== null && horas > Number(x[3])) continue;
    return { monto: x[6] === '' ? null : Number(x[6]), unidad: x[7] || 'salida', regla: i + 2, pendiente: x[6] === '', persona: !!x[5] };
  }
  return null;
}
function ruleValue_(rules, key, dflt) {
  const x = rules.find(r => norm_(r[0]) === key);
  return (x && x[6] !== '') ? Number(x[6]) : dflt;
}

/**
 * Pure: free text of the "Costos adicionales" field → money amounts.
 * Segments are separated by · • ; + / newline, and by "," or " y " when both sides carry a number (so "San Ángel, Juan: $2,500" stays one line).
 * Amount of a segment: the token with "$", else the one followed by pesos/MXN, else the last number. "$2,500" / "2500" / "$2.500" (dot + exactly 3 digits = thousands) / "$ 300" / "300 pesos".
 * Label = text before the amount (else after it), trimmed of : - – —. ext = the segment mentions "barco externo" (accents/case ignored).
 * → {items:[{label, amount, ext}], total, unparsed:bool, rest:[segments without an amount], raw}
 */
function parseCostos_(text) {
  const raw = String(text === null || text === undefined ? '' : text).trim();
  const out = { items: [], total: 0, unparsed: false, rest: [], raw: raw };
  if (!raw) return out;
  const hasNum = x => /\d/.test(x);
  let segs = [];
  raw.split(/\s*(?:·|•|;|\+|\/|\r?\n)\s*/).forEach(strong => {
    strong = strong.trim(); if (!strong) return;
    const re = /,(?!\d)|\s+y\s+/g; let m, cur = 0;
    while ((m = re.exec(strong)) !== null) {
      const left = strong.slice(cur, m.index), right = strong.slice(m.index + m[0].length);
      if (hasNum(left) && hasNum(right)) { segs.push(left.trim()); cur = m.index + m[0].length; }
    }
    segs.push(strong.slice(cur).trim());
  });
  segs = segs.filter(Boolean);
  // "Barco externo San Ángel" · "$2,500": a label without number followed by a segment that starts with the amount
  const merged = [];
  for (let i = 0; i < segs.length; i++) {
    if (!hasNum(segs[i]) && i + 1 < segs.length && /^[\s$]*\d/.test(segs[i + 1])) { merged.push(segs[i] + ' ' + segs[i + 1]); i++; } else merged.push(segs[i]);
  }
  const clean = x => String(x).replace(/^[\s:\-–—]+|[\s:\-–—]+$/g, '').replace(/\s+/g, ' ');
  const toAmount = t => {
    const dot = t.indexOf('.') >= 0, com = t.indexOf(',') >= 0;
    if (dot && com) { const dec = t.lastIndexOf('.') > t.lastIndexOf(',') ? '.' : ','; const th = dec === '.' ? ',' : '.'; return Number(t.split(th).join('').replace(dec, '.')); }
    if (dot || com) {
      const parts = t.split(dot ? '.' : ','), last = parts[parts.length - 1];
      if (parts.length > 2 || (last.length === 3 && parts[0] !== '0' && parts[0].length <= 3)) return Number(parts.join('')); // MX thousands
      return Number(parts.join('.'));
    }
    return Number(t);
  };
  merged.forEach(seg => {
    const re = /(\$\s*)?(\d[\d.,]*\d|\d)(\s*(?:pesos|mxn|mx|m\.n\.|mn)\b\.?)?/gi; let m; const toks = [];
    while ((m = re.exec(seg)) !== null) toks.push({ i: m.index, len: m[0].length, dollar: !!m[1], unit: !!m[3], num: m[2] });
    if (!toks.length) { out.rest.push(seg); return; }
    const pick = toks.filter(t => t.dollar).pop() || toks.filter(t => t.unit).pop() || toks[toks.length - 1];
    const amount = toAmount(pick.num);
    if (isNaN(amount)) { out.rest.push(seg); return; }
    let label = clean(seg.slice(0, pick.i));
    if (!label) label = clean(seg.slice(pick.i + pick.len));
    out.items.push({ label: label, amount: Math.round(amount * 100) / 100, ext: norm_(seg).indexOf('barco externo') >= 0 });
  });
  out.total = Math.round(out.items.reduce((a, x) => a + x.amount, 0) * 100) / 100;
  out.unparsed = out.rest.length > 0;
  return out;
}
/** Pure: the "Costos adicionales" text of ONE departure (all its bitácora lines whose field has Uso 'costo adicional'). Text fields keep their text; numeric ones give the number. */
function costoAdicionalText_(bitRows, M) {
  const parts = [];
  bitRows.forEach(b => {
    if (bitUso_(b, M).uso !== 'costo adicional') return;
    const t = (b[9] !== '' && b[9] !== null && b[9] !== undefined) ? String(b[9]).trim() : (b[8] !== '' && b[8] !== null && b[8] !== undefined ? String(b[8]) : '');
    if (t) parts.push(t);
  });
  return parts.join(' · ');
}

/** Pure: boat from a crew note "Barco: El Cormoran" (also "Barco: San Ángel (externo) – Juan – $3,500" → "San Ángel"). '' when absent. */
function noteParts_(note) {
  return String(note === null || note === undefined ? '' : note).split(/\r?\n|\s*[–—]\s*|\s+-\s*|\s*-\s+|\s*-\s*(?=\$)|(?<=\))\s*-\s*/).map(x => x.trim()).filter(Boolean);
}
function barcoNota_(note) {
  const p = noteParts_(note)[0] || '', m = /^barco\s*:\s*(.*)$/i.exec(p);
  return m ? m[1].replace(/\(\s*extern[oa]\s*\)/ig, '').replace(/\s+/g, ' ').trim() : '';
}
/** Pure (round 71): normalized key of an external crew member's name (accents / case / punctuation ignored) → Rentas externas "Crew clave". */
function rentaClave_(name) { return gasNorm_(name); }
/**
 * Pure: note of the external captain → {barco, empresa, persona, monto|null}.
 *   "San Ángel (Alianza) $2,700"                    → barco San Ángel, empresa Alianza, monto 2700
 *   "Barco: San Ángel (externo) – Juan Pérez – $3,500" → barco San Ángel, persona Juan Pérez, monto 3500, empresa '' ("(externo)" is not a company)
 *   "2700" → only monto; "Alianza 2600" → barco Alianza, monto 2600.
 * Dashes – — -; amounts as parseCostos_ ($2,700, 2700, $2.700, 3500 pesos, MXN 2700). A bare number counts as money when it is the whole part or has 3+ digits at the end of the part ("Lancha 2" is a name).
 */
function externoNota_(note) {
  const parts = noteParts_(note);
  let monto = null; const texts = [];
  parts.forEach((p0, i) => {
    let p = i === 0 ? p0.replace(/^barco\s*:\s*/i, '') : p0;
    const c = parseCostos_(p);
    if (c.items.length) {
      const m = /(?:^|\s)(\d[\d.,]*)\s*$/.exec(p);
      const ok = /\$|pesos|mxn/i.test(p) || /^[\d.,\s]+$/.test(p) || (m && m[1].replace(/\D/g, '').length >= 3);
      if (ok) {
        monto = Math.round(((monto || 0) + c.total) * 100) / 100;
        p = String(c.items[0].label || '').replace(/\b(mxn|mx|pesos?)\b\.?/ig, '').trim();
      }
    }
    if (p.trim()) texts.push(p.trim());
  });
  let empresa = '';
  const strip = x => {
    const f = [];
    const y = String(x).replace(/\(([^)]*)\)/g, (all, g) => { const t = g.trim(); if (t && !/^(extern[oa]s?|ext\.?)$/i.test(t)) f.push(t); return ' '; });
    if (f.length && !empresa) empresa = f[0].replace(/\s+/g, ' ');
    return y.replace(/\s+/g, ' ').trim();
  };
  const barco = texts.length ? strip(texts[0]) : '', persona = texts.length > 1 ? strip(texts[1]) : '';
  return { barco: barco, empresa: empresa, persona: persona, monto: monto };
}
/** Pure (round 71): a time-only sheet cell as 'HH:mm'. Sheets turns "09:00" into a Date on 30 Dec 1899 (read back as "Sat Dec 30 1899 09:00:00 GMT-0547"); strings pass through. */
function hhmmCell_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) { const p2 = n => String(n).padStart(2, '0'); return p2(v.getHours()) + ':' + p2(v.getMinutes()); }
  if (typeof v === 'number' && isFinite(v) && v >= 0 && v < 1) { const m = Math.round(v * 1440); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); }
  return String(v === null || v === undefined ? '' : v);
}
/** Pure (round 71): Rentas externas rows → active (not annulled) [{id, creado, av, fecha, item, clave, empresa, barco, monto, por, cid}] in sheet order. */
function rentasActivas_(rows) {
  const out = [];
  (rows || []).forEach(r => {
    if (r[0] === '' || r[0] === null || r[0] === undefined) return;
    if (/^s/i.test(String(r[10] || ''))) return;
    const m = Number(r[8]); if (r[8] === '' || r[8] === null || !isFinite(m) || m < 0) return;
    out.push({ id: String(r[0]), creado: r[1] instanceof Date ? fmtDate_(r[1], 'yyyy-MM-dd HH:mm') : String(r[1] || ''), av: String(r[2]), fecha: ymd_(r[3]), item: String(r[4] || ''),
      clave: String(r[5] || ''), empresa: String(r[6] || ''), barco: String(r[7] || ''), monto: Math.round(m * 100) / 100, por: String(r[9] || ''), cid: String(r[13] || '') });
  });
  return out;
}
/** Pure (round 71): active rentals → {av: {by: {clave: row (the LATEST one wins)}, extra: [rows with clave '' in order]}} */
function rentasPorSalida_(rentas) {
  const m = {};
  (rentas || []).forEach(a => {
    const o = m[a.av] = m[a.av] || { by: {}, extra: [] };
    if (a.clave) o.by[a.clave] = a; else o.extra.push(a);
  });
  return m;
}
/** Pure (round 71): validates addRentaExterna's payload → {av, clave, empresa, barco, monto}. monto: number >= 0 required (0 allowed). */
function normRentaExterna_(p) {
  p = p || {};
  const av = clean_(p.av, 40); if (!av) throw new Error('Falta la salida');
  const raw = typeof p.monto === 'string' ? p.monto.replace(/[$\s,]/g, '') : p.monto;
  const monto = (raw === '' || raw === null || raw === undefined) ? NaN : Number(raw);
  if (!isFinite(monto) || monto < 0) throw new Error('Escribe el monto de la renta (0 o más)');
  if (monto > 1000000) throw new Error('El monto es demasiado grande');
  return { av: av, clave: rentaClave_(clean_(p.clave, 80)), empresa: clean_(p.empresa, 80), barco: clean_(p.barco, 80), monto: Math.round(monto * 100) / 100 };
}

/**
 * Pure (round 20): hours of "hora extra" in one Bitácora row. The field may be a number of hours (Cantidad) or a checkbox
 * (Cantidad empty, Texto "true" / "Yes" / "Sí" / "checked"… = 1 hour; "false" / "No" / empty = 0).
 */
function horaExtraQty_(b) {
  const q = b[8];
  if (q !== '' && q !== null && q !== undefined && !isNaN(Number(q))) return Math.max(0, Number(q));
  const t = String(b[9] === null || b[9] === undefined ? '' : b[9]).trim().toLowerCase();
  return /^(s[ií]|yes|true|checked|check|x|on|1|✓|✔)$/.test(t) ? 1 : 0;
}
/** Pure (round 20): Campos rows → what the one-time migration must do for Clave 2021180 ("Hora extra (staff)"): {found, row (sheet row), change (Uso is 'ignorar')} */
function planHoraExtraMigration_(cfRows) {
  const i = (cfRows || []).findIndex(r => String(r[0]) === HX_FIELD_PK);
  if (i < 0) return { found: false, change: false, row: 0 };
  return { found: true, change: String(cfRows[i][2] === null || cfRows[i][2] === undefined ? '' : cfRows[i][2]).toLowerCase().trim() === 'ignorar', row: i + 2 };
}
/** One time (script property MIG_R20_HX): Campos 2021180 Uso 'ignorar' → 'hora extra', Estado OK, Notas "Round 20: activado", REBUILD_PENDING. Retries on later runs until the row exists. */
function migrateHoraExtra20261126_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R20_PROP) === '1') return { skipped: true };
  const sh = sheetByName_(ss, CF_TAB);
  if (!sh) return { found: false };
  const n = sh.getLastRow() - 1;
  const rows = n >= 1 ? sh.getRange(2, 1, n, CF_HEADERS.length).getValues() : [];
  const plan = planHoraExtraMigration_(rows);
  if (!plan.found) return { found: false };
  if (plan.change) {
    sh.getRange(plan.row, 3).setValue('hora extra');
    sh.getRange(plan.row, 5).setValue(ESTADO_OK);
    const old = String(rows[plan.row - 2][8] || '').trim();
    sh.getRange(plan.row, 9).setValue(old ? old + ' | Round 20: activado' : 'Round 20: activado');
    setRebuildPending_();
  }
  props.setProperty(MIG_R20_PROP, '1');
  return { found: true, changed: plan.change };
}

const MIG_R26_PROP = 'MIG_R26_PERS';
const PERSONAS_PRIVADO_PKS = ['1939722', '1939723']; // "personas para el privado SUP" / "… Kayak" (item 243654 Private Paddleboard Tour)
/** Pure (round 26): Campos rows + pks already migrated → [{pk, row (sheet row), change (Uso is 'ignorar')}] for the target pks found in the sheet */
function planPersonasPrivado_(cfRows, donePks) {
  const done = donePks || [], out = [];
  PERSONAS_PRIVADO_PKS.forEach(pk => {
    if (done.indexOf(pk) >= 0) return;
    const i = (cfRows || []).findIndex(r => String(r[0]) === pk);
    if (i < 0) return;
    out.push({ pk, row: i + 2, change: String(cfRows[i][2] === null || cfRows[i][2] === undefined ? '' : cfRows[i][2]).toLowerCase().trim() === 'ignorar' });
  });
  return out;
}
/** One time per pk (script property MIG_R26_PERS = migrated pks): Campos 1939722 / 1939723 Uso 'ignorar' → 'personas', Estado OK, Notas "Round 26"; any other Uso is never touched. Retries each run until both rows exist. Sets REBUILD_PENDING when it changed anything. */
function migratePersonasPrivado20261127_(ss) {
  const props = PropertiesService.getScriptProperties();
  const done = String(props.getProperty(MIG_R26_PROP) || '').split(',').filter(Boolean);
  if (PERSONAS_PRIVADO_PKS.every(pk => done.indexOf(pk) >= 0)) return { skipped: true };
  const sh = sheetByName_(ss, CF_TAB);
  if (!sh) return { found: false };
  const n = sh.getLastRow() - 1;
  const rows = n >= 1 ? sh.getRange(2, 1, n, CF_HEADERS.length).getValues() : [];
  const plan = planPersonasPrivado_(rows, done);
  let changed = 0;
  plan.forEach(p => {
    if (p.change) {
      sh.getRange(p.row, 3).setValue('personas');
      sh.getRange(p.row, 5).setValue(ESTADO_OK);
      const old = String(rows[p.row - 2][8] || '').trim();
      sh.getRange(p.row, 9).setValue(old ? old + ' | Round 26' : 'Round 26');
      changed++;
    }
    done.push(p.pk);
  });
  if (plan.length) props.setProperty(MIG_R26_PROP, done.join(','));
  if (changed) setRebuildPending_();
  return { found: plan.length, changed };
}

// ---------------- Round 49: ground transport (per hotel per day) ----------------
const TRANSPORTE_HOTEL_DEFAULT = 80; // MXN per hotel per day (Config transporte_hotel)
const CF_PK_TRANSPORTE = '1984206'; // FareHarbor Custom Field "Checkbox Transfer" (244134 Sunrise Paddleboard Tour, Sunrise Kayak Tour)
const MIG_R49_PROP = 'MIG_R49_TR';
/** Pure: is this FareHarbor custom_field_value a ticked checkbox? (value / display_value true, yes, sí, checked, x, 1, on, or a number > 0) */
function cfvTicked_(v) {
  return [v && v.value, v && v.display_value].some(x => {
    if (x === true) return true;
    if (typeof x === 'number') return x > 0;
    const t = String(x === null || x === undefined ? '' : x).trim().toLowerCase();
    if (/^\d+(\.\d+)?$/.test(t)) return Number(t) > 0;
    return /^(s[ií]|yes|true|checked|check|x|on|✓|✔)$/.test(t);
  });
}
/** Pure: does this (customer) booking have a ticked custom field with Uso 'transporte'? OPS customers' fields never count. */
function transporteMarcado_(b, M) {
  return allCfvs_(b, M).some(x => !x.ops && fieldUso_(M, x.v).uso === 'transporte' && cfvTicked_(x.v));
}
/** Pure: comparable key of a hotel = normalized affiliate name, else the booking itself (a ticked direct booking is its own hotel) */
function hotelKey_(afiliado, pk) {
  const a = gasNorm_(afiliado);
  return a ? 'a:' + a : 'b:' + String(pk);
}
/** Round 68: La Ramona boat rental (paid to Santiago Perez Grovas). Defaults = Config ramona_* */
const RAMONA_DEFAULTS = { persona: 300, min: 2000, max: 2500, base: 6, desde: '2026-12-01' }; // round 84c: up to 6 pax $2,000 · 7 pax $2,300 · 8+ pax $2,500
function ramonaCfg_(cfg) {
  cfg = cfg || {};
  const n = (k, d) => { const t = String(cfg[k] === undefined || cfg[k] === null ? '' : cfg[k]).trim().replace(',', '.'), v = Number(t); return t === '' || !isFinite(v) || v < 0 ? d : v; };
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(cfg.ramona_desde || '').trim()) ? String(cfg.ramona_desde).trim() : RAMONA_DEFAULTS.desde;
  return { persona: n('ramona_persona', RAMONA_DEFAULTS.persona), min: n('ramona_min', RAMONA_DEFAULTS.min), max: n('ramona_max', RAMONA_DEFAULTS.max), base: n('ramona_pax_base', RAMONA_DEFAULTS.base), desde: desde };
}
/** Pure (round 84c): rental of La Ramona for one departure = min (covers up to `base` pax) + persona per pax above base, at most max; 0 pax = 0. Defaults: ≤6 → 2,000 · 7 → 2,300 · 8+ → 2,500 */
function ramonaRenta_(pax, cfg) {
  const p = Number(pax) || 0; if (p <= 0) return 0;
  const c = ramonaCfg_(cfg);
  let v = c.min + Math.max(0, p - c.base) * c.persona; v = Math.min(v, c.max);
  return Math.round(v * 100) / 100;
}
/**
 * Pure (round 68): our pax that rode La Ramona. bks = [{res: Reservas 'Recursos' text, pax, sg}] (active customer bookings), depNames = resource names of the departure.
 * Bookings whose own resources include La Ramona → sum of their (non-Santiago) pax. If no booking carries any resource but the departure's resources include La Ramona → all non-Santiago pax.
 * → {pax, usa} (usa = the departure uses La Ramona, even with 0 of our pax)
 */
function ramonaPax_(bks, depNames) {
  const isR = name => { const g = gasBarco_(name); return !!g && g.barco === 'La Ramona'; };
  const list = (bks || []).map(b => ({ has: resFromText_(b.res).some(x => isR(x.name)), any: String(b.res || '') !== '', pax: b.sg ? 0 : (Number(b.pax) || 0) }));
  const depR = (depNames || []).some(isR);
  if (list.some(x => x.has)) return { pax: list.filter(x => x.has).reduce((a, x) => a + x.pax, 0), usa: true };
  if (!list.some(x => x.any) && depR) return { pax: list.reduce((a, x) => a + x.pax, 0), usa: true };
  return { pax: 0, usa: depR && !list.some(x => x.any) };
}
/** Round 69d (owner): items that ALWAYS run on La Ramona, even when FareHarbor has no resource assigned (694472 Private Rooftop Catamaran) */
const RAMONA_ITEMS_ = ['694472'];
/** Pure (round 69d): rental pax of an always-La-Ramona item = all our (non-Santiago) pax of its active customer bookings */
function ramonaItemPax_(bks) { return { pax: (bks || []).reduce((a, b) => a + (b.sg ? 0 : (Number(b.pax) || 0)), 0), usa: true }; }
/** Pure (round 68): {availability pk: {mxn, pax}} for the departures that use La Ramona on/after Config ramona_desde (Reservas rows + Salidas rows) */
function ramonaPorSalida_(resRows, salRows, cfg) {
  const c = ramonaCfg_(cfg), by = {}, out = {};
  (resRows || []).forEach(r => { if (String(r[3]) !== 'sí' || r[13] || r[6] === '' || r[6] === undefined) return; (by[String(r[6])] = by[String(r[6])] || []).push({ res: String(r[RES_REC] || ''), pax: r[14], sg: String(r[RES_SG] || '') === 'sí' }); });
  (salRows || []).forEach(s => {
    const pk = String(s[0]), fecha = fmtDate_(s[6], 'yyyy-MM-dd'); if (!fecha || fecha < c.desde) return;
    let x = ramonaPax_(by[pk] || [], resFromText_(s[20]).map(r => r.name));
    if (RAMONA_ITEMS_.indexOf(String(s[1])) >= 0) x = ramonaItemPax_(by[pk] || []); // round 69d: this item is always La Ramona
    if (x.usa) out[pk] = { mxn: ramonaRenta_(x.pax, cfg), pax: x.pax };
  });
  return out;
}
/**
 * Pure: ground transport cost per departure. bookings = ACTIVE customer bookings with the transport field ticked:
 * [{pk, av, fecha ('yyyy-MM-dd' Cancún), inicio (ms or date text), afiliado}]. For each day, bookings are grouped by hotel (hotelKey_); each group costs `tarifa`
 * ONCE that day, on the EARLIEST departure (start time, then availability pk) of the day that has a ticked booking of that hotel.
 * → {avPk: {mxn, hoteles}}
 */
function transporteAsignar_(bookings, tarifa) {
  const t = Number(tarifa) >= 0 ? Number(tarifa) : TRANSPORTE_HOTEL_DEFAULT;
  const ms = v => { const n = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(String(v || '')); return isNaN(n) ? Infinity : n; };
  const cmpAv = (a, b) => { const x = Number(a), y = Number(b); return !isNaN(x) && !isNaN(y) && x !== y ? x - y : String(a).localeCompare(String(b)); };
  const best = {}; // day|hotel → {av, ini}
  (bookings || []).forEach(b => {
    if (!b || b.av === undefined || b.av === null || b.av === '' || !b.fecha) return;
    const k = b.fecha + '|' + hotelKey_(b.afiliado, b.pk), ini = ms(b.inicio), av = String(b.av), cur = best[k];
    if (!cur || ini < cur.ini || (ini === cur.ini && cmpAv(av, cur.av) < 0)) best[k] = { av: av, ini: ini };
  });
  const out = {};
  Object.keys(best).forEach(k => { const av = best[k].av; const o = out[av] = out[av] || { mxn: 0, hoteles: 0 }; o.hoteles++; o.mxn = Math.round((o.mxn + t) * 100) / 100; });
  return out;
}
/** Pure: Reservas rows → ticked-transport bookings for transporteAsignar_ (Cuenta 'sí', not OPS, column 'Transporte (hotel)' = 'sí') */
function transporteBookings_(resRows) {
  return (resRows || []).filter(r => String(r[3]) === 'sí' && !r[13] && String(r[RES_TR] || '') === 'sí' && String(r[RES_SG] || '') !== 'sí' && r[6] !== '' && r[6] !== undefined)
    .map(r => ({ pk: String(r[0]), av: String(r[6]), fecha: ymd_(r[9]), inicio: r[11], afiliado: String(r[18] || '') }));
}
/** Pure: Campos rows → {found, change (Uso is 'ignorar'), row} for Clave 1984206 */
function planTransporteCampo_(cfRows) {
  const i = (cfRows || []).findIndex(r => String(r[0]) === CF_PK_TRANSPORTE);
  if (i < 0) return { found: false, change: false, row: 0 };
  return { found: true, change: String(cfRows[i][2] === null || cfRows[i][2] === undefined ? '' : cfRows[i][2]).toLowerCase().trim() === 'ignorar', row: i + 2 };
}
/** One time (script property MIG_R49_TR): Campos 1984206 Uso 'ignorar' → 'transporte', Estado OK, Notas "Round 49", REBUILD_PENDING. Retries every run until the row exists. */
function migrateTransporteCampo20261204_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R49_PROP) === '1') return { skipped: true };
  const sh = sheetByName_(ss, CF_TAB);
  if (!sh) return { found: false };
  const n = sh.getLastRow() - 1;
  const rows = n >= 1 ? sh.getRange(2, 1, n, CF_HEADERS.length).getValues() : [];
  const plan = planTransporteCampo_(rows);
  if (!plan.found) return { found: false };
  if (plan.change) {
    sh.getRange(plan.row, 3).setValue('transporte');
    sh.getRange(plan.row, 5).setValue(ESTADO_OK);
    const old = String(rows[plan.row - 2][8] || '').trim();
    sh.getRange(plan.row, 9).setValue(old ? old + ' | Round 49' : 'Round 49');
    setRebuildPending_();
  }
  props.setProperty(MIG_R49_PROP, '1');
  return { found: true, changed: plan.change };
}

/** Round 58: bitácora fields created in FareHarbor on 6 Dec 2026 → their Uso. */
const R58_CAMPOS = { '2030239': 'desayuno cliente', '2030240': 'desayuno instructor', '2030238': 'cafe' };
/** Pure (round 58): rows to set. A row changes only when its Uso is 'ignorar' or its Estado is still 'Nuevo – revisar' (a guessed Uso); a Uso confirmed by a person is never touched. */
function planCamposR58_(cfRows, hechos) {
  const out = [], vistos = {};
  (cfRows || []).forEach((r, i) => {
    const k = String(r[0]), uso = R58_CAMPOS[k]; if (!uso || (hechos || {})[k]) return; vistos[k] = 1;
    const cur = String(r[2] === null || r[2] === undefined ? '' : r[2]).toLowerCase().trim(), est = String(r[4] || '').trim();
    out.push({ clave: k, uso: uso, row: i + 2, change: cur !== uso && (cur === 'ignorar' || cur === '' || est !== ESTADO_OK), nota: String(r[8] || '').trim() });
  });
  return { rows: out, faltan: Object.keys(R58_CAMPOS).filter(k => !vistos[k] && !(hechos || {})[k]) };
}
/** One time per field (script property MIG_R58_CF = comma list of done pks): sets Uso, Estado OK, Notas "Round 58", REBUILD_PENDING. Retries every run until the three rows exist. */
function migrateCamposR58_(ss) {
  const props = PropertiesService.getScriptProperties(), done = {};
  String(props.getProperty('MIG_R58_CF') || '').split(',').filter(String).forEach(k => { done[k] = 1; });
  if (Object.keys(R58_CAMPOS).every(k => done[k])) return { skipped: true };
  const sh = sheetByName_(ss, CF_TAB); if (!sh) return { found: false };
  const n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, CF_HEADERS.length).getValues() : [];
  const plan = planCamposR58_(rows, done); let changed = 0;
  plan.rows.forEach(x => {
    if (x.change) { sh.getRange(x.row, 3).setValue(x.uso); sh.getRange(x.row, 5).setValue(ESTADO_OK); sh.getRange(x.row, 9).setValue(x.nota ? x.nota + ' | Round 58' : 'Round 58'); changed++; }
    done[x.clave] = 1;
  });
  if (changed) { setRebuildPending_(); bumpMapVer_(); }
  props.setProperty('MIG_R58_CF', Object.keys(done).join(','));
  return { changed: changed, faltan: plan.faltan };
}

/** Round 85: bitácora fields created in FareHarbor on 17 Dec 2026 (private, OPS customers) → their Uso. */
const R85_CAMPOS = { '2036403': 'barco', '2036483': 'horometro salida', '2036484': 'horometro regreso', '2036485': 'incidencia' };
/** Pure (round 85): same rule as round 58 — a row changes only when its Uso is 'ignorar' / empty or its Estado is still 'Nuevo – revisar'; a Uso confirmed by a person is never touched. */
function planCamposR85_(cfRows, hechos) {
  const out = [], vistos = {};
  (cfRows || []).forEach((r, i) => {
    const k = String(r[0]), uso = R85_CAMPOS[k]; if (!uso || (hechos || {})[k]) return; vistos[k] = 1;
    const cur = String(r[2] === null || r[2] === undefined ? '' : r[2]).toLowerCase().trim(), est = String(r[4] || '').trim();
    out.push({ clave: k, uso: uso, row: i + 2, change: cur !== uso && (cur === 'ignorar' || cur === '' || est !== ESTADO_OK), nota: String(r[8] || '').trim() });
  });
  return { rows: out, faltan: Object.keys(R85_CAMPOS).filter(k => !vistos[k] && !(hechos || {})[k]) };
}
/** One time per field (script property MIG_R85_CF = comma list of done pks): Uso, Estado OK, Notas "Round 85", REBUILD_PENDING + MAP_VER. Retries every run until the four rows exist. */
function migrateCamposR85_(ss) {
  const props = PropertiesService.getScriptProperties(), done = {};
  String(props.getProperty('MIG_R85_CF') || '').split(',').filter(String).forEach(k => { done[k] = 1; });
  if (Object.keys(R85_CAMPOS).every(k => done[k])) return { skipped: true };
  const sh = sheetByName_(ss, CF_TAB); if (!sh) return { found: false };
  const n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, CF_HEADERS.length).getValues() : [];
  const plan = planCamposR85_(rows, done); let changed = 0;
  plan.rows.forEach(x => {
    if (x.change) { sh.getRange(x.row, 3).setValue(x.uso); sh.getRange(x.row, 5).setValue(ESTADO_OK); sh.getRange(x.row, 9).setValue(x.nota ? x.nota + ' | Round 85' : 'Round 85'); changed++; }
    done[x.clave] = 1;
  });
  if (changed) { setRebuildPending_(); bumpMapVer_(); }
  props.setProperty('MIG_R85_CF', Object.keys(done).join(','));
  return { changed: changed, faltan: plan.faltan };
}

/** Round 60: FareHarbor affiliate list of 6 Dec 2026 (Claude Docs "FareHarbor Setup Definition" › Affiliates): [name, tipo, FareHarbor pk, invoice sheet] */
const AFIL_FH_20261206 = [["ADO Bacalar", "billing", "390556", "Billing - 20% - Sin IVA"], ["Adventure Lab - Affiliate", "billing", "334725", "Billing - 20% - Sin IVA"], ["Adventure Lab - PDV Yak", "billing", "381141", "Billing - 10% - Sin IVA"], ["Adventurelab.mx", "billing", "413515", "Billing 0% Tarifas Publicas"], ["Agam Hotel", "billing", "203981", "Billing - 20% - Sin IVA"], ["Ahora Travel Services", "billing", "300105", "Billing - 20% - Sin IVA"], ["Airbnb - API", "billing", "332733", "(no invoice sheet)"], ["Airbnb Santiago", "billing", "286888", "Billing - 20% - Sin IVA"], ["Alamos Travel (Grandes Viajes a la Medida S.A. de C.V.)", "billing", "432761", "Billing - 0% Tarifas Netas - sin IVA"], ["Alberto Quesada Suarez", "billing", "322827", "Billing - 20% - Sin IVA"], ["Alma de Zorro", "billing", "400580", "Billing - 20% - Sin IVA"], ["Almendra Tours", "billing", "322828", "Billing - 20% - Sin IVA"], ["Amaranto", "billing", "301303", "Billing - 0% Tarifas Netas - sin IVA"], ["Anahi Alianza", "referral", "429332", "Referral - 20% + IVA"], ["Angie Vilchis", "referral", "421006", "Referral - 20% - Sin IVA"], ["Asilé Hotel Boutique", "billing", "400578", "Billing - 20% - Sin IVA"], ["Aviomar Adventours", "billing", "422040", "INVOICE · Agency · Aviomar · + IVA"], ["Azul 36 Hotel", "billing", "370812", "Billing - 20% - Sin IVA"], ["Azul Bacalar Property", "referral", "427340", "Referral - 20% - Sin IVA"], ["Bacalar Top Experiences", "referral", "400573", "Referral - 20% - Sin IVA"], ["Bacalar’s Xperience", "referral", "298151", "Referral - 20% - Sin IVA"], ["Bakance", "referral", "285979", "Referral - 10% - Sin IVA"], ["Bamba Travel", "billing", "299109", "Billing - 20% - Sin IVA"], ["Blue Palm Bacalar", "billing", "286887", "Billing - 20% - Sin IVA"], ["BoatBooker", "referral", "432551", "Referral - 20% - Sin IVA"], ["Buena Onda", "billing", "286666", "Billing - 20% - Sin IVA"], ["Cancun Travel Group", "billing", "387171", "Billing - 0% Tarifas Netas - sin IVA"], ["Carmelita Lagoon Club", "billing", "384967", "Billing - 20% - Sin IVA"], ["Carolina Bacalar", "billing", "368457", "Billing - 20% - Sin IVA"], ["Casa Chukum", "billing", "290808", "Billing - 20% - Sin IVA"], ["Casa Hormiga Hotel", "billing", "388263", "Billing - 20% - Sin IVA"], ["Casa Ndomi", "billing", "422837", "Billing - 20% - Sin IVA"], ["Casa Terra Bacalar", "billing", "358952", "Billing - 20% - Sin IVA"], ["Cava Tours", "billing", "322829", "Billing - 20% - Sin IVA"], ["Chabad of Bacalar", "billing", "205729", "Billing - 20% - Sin IVA"], ["Che Bacalar", "billing", "286697", "Billing - 25% - Sin IVA"], ["Circulo Bacalar", "billing", "370420", "Billing - 20% - Sin IVA"], ["Civitatis - MXN - API", "billing", "322905", "Billing - 25% - Sin IVA"], ["Club Místico Buenavista", "billing", "359461", "Billing - 20% - Sin IVA"], ["Cura Bacalar Lagoon", "billing", "426902", "Billing - 20% - Sin IVA"], ["Departamento Comercial - MXN", "billing", "315563", "Billing - 0% Tarifas Netas - sin IVA"], ["Destino Bacalar", "billing", "400575", "Billing - 20% - Sin IVA"], ["Diosa del Agua", "billing", "303273", "Billing - 20% - Sin IVA"], ["Eco Experience Mexico", "billing", "388274", "Billing - 0% Tarifas Netas + IVA"], ["Efoil Club Bacalar", "billing", "286663", "Billing - 0% Tarifas Netas - sin IVA"], ["Eternal Expat", "billing", "295287", "Billing - 20% - Sin IVA"], ["Exxi MX", "billing", "387241", "Billing - 0% Tarifas Netas + IVA"], ["Familia Angulo Lapeluz", "billing", "358835", "Billing - 20% - Sin IVA"], ["FareHarbor Distribution Network - MXN", "referral", "355484", "Referral - 20% + IVA"], ["FHDN API - MXN", "billing", "355485", "Billing - 25% + IVA"], ["Finisterre", "billing", "406128", "Billing - 20% - Sin IVA"], ["Fotaflo - MXN", "billing", "206309", "(no invoice sheet)"], ["GetYourGuide - MXN - API", "billing", "149084", "Billing - 25% - Sin IVA"], ["Google - MXN", "billing", "104826", "Billing - 0% Tarifas Netas - sin IVA"], ["Guadalupe Felipe Gonzales", "billing", "351051", "Billing - 20% - Sin IVA"], ["Guarumbo Hostel Bacalar", "billing", "286892", "Billing - 20% - Sin IVA"], ["Guias Intrepid", "referral", "422919", "Referral - 20% - Sin IVA"], ["Habitas", "billing", "203991", "INVOICE · Habitas · Neto + IVA"], ["Hotel Aires", "billing", "370823", "Billing - 20% - Sin IVA"], ["Hotel Amainah", "billing", "285275", "AMAINAH INVOICE"], ["Hotel Oasis Bacalar", "billing", "286893", "Billing - 20% - Sin IVA"], ["Intrepid Travel", "billing", "400591", "INVOICE · Agency · Intrepid · + IVA"], ["Javier Gomez Sierra", "billing", "351052", "Billing - 20% - Sin IVA"], ["Jerry Adventure Tours", "billing", "368460", "Billing - 20% - Sin IVA"], ["Jesus Hernandez", "billing", "383623", "Billing - 10% - Sin IVA"], ["Journaway", "billing", "322832", "Billing - 0% Tarifas Netas + IVA"], ["Kapok", "billing", "322833", "Billing - 0% Tarifas Netas + IVA"], ["Kolibri Belize", "billing", "297710", "Billing - 20% - Sin IVA"], ["Lavanderia Bo", "billing", "286894", "Billing - 20% - Sin IVA"], ["Luis Atocha Sala Tuz", "billing", "402810", "Billing - 20% - Sin IVA"], ["Luum Expeditions", "billing", "351050", "Billing - 20% - Sin IVA"], ["Makaabá Eco-Boutique", "referral", "388583", "Referral - 20% - Sin IVA"], ["Malinali Travel", "billing", "322835", "Billing - 0% Tarifas Netas + IVA"], ["Mapa soy Bacalar", "billing", "351049", "Billing - 0% Tarifas Netas + IVA"], ["Mayan Playa", "billing", "386414", "Billing - 20% - Sin IVA"], ["Meta Ads - MXN", "billing", "432760", "(no invoice sheet)"], ["Mexikoo", "billing", "287008", "Billing - 0% Tarifas Netas + IVA"], ["Mia", "billing", "203994", "MIA INVOICE"], ["Nan in Love", "billing", "292115", "Billing - 10% - Sin IVA"], ["Native Trails", "billing", "322830", "Billing - 0% Tarifas Netas + IVA"], ["Nena Nena Valladolid", "billing", "368650", "Billing - 20% - Sin IVA"], ["Nextperiences", "billing", "422842", "Billing - 20% - Sin IVA"], ["Operaciones Adv Lab", "billing", "316846", "Billing - 0% Tarifas Netas - sin IVA"], ["OPS · Bitácora", "billing", "429335", "Billing - 0% Tarifas Netas - sin IVA"], ["Paraiso Tours", "billing", "287007", "Billing - 0% Tarifas Netas + IVA"], ["Pata de Perro Hostal", "billing", "287074", "Billing - 0% Tarifas Netas + IVA"], ["Picaflor Bacalar", "billing", "286795", "Billing - 20% - Sin IVA"], ["PlayitaMia", "billing", "391502", "Billing - 20% - Sin IVA"], ["Ponte el Chaleco", "billing", "412936", "Billing - 20% - Sin IVA"], ["Pontones Rafael Buitron", "billing", "205511", "Billing - 0% Tarifas Netas - sin IVA"], ["Project Expedition - MXN - API", "billing", "322084", "Billing - 20% + IVA"], ["Pura Vida", "billing", "385281", "Billing - 20% - Sin IVA"], ["Relaciones Publicas GMI", "billing", "317857", "Billing - 0% Tarifas Netas - sin IVA"], ["Restaurant El Manatí", "billing", "286895", "Billing - 0% Tarifas Netas - sin IVA"], ["Sand in My Curls", "billing", "299114", "Billing - 20% - Sin IVA"], ["Sindicato de Taxistas Bacalar", "billing", "368051", "Billing - 20% - Sin IVA"], ["Solana", "billing", "287009", "Solana Invoice"], ["Sunset Travel Qro", "billing", "434241", "Billing - 10% - Sin IVA"], ["Tamarindos Cinco", "billing", "303267", "Billing - 20% - Sin IVA"], ["The Yak Lake House", "billing", "285467", "Billing - 20% - Sin IVA"], ["Travelezza", "billing", "351055", "Billing - 20% - Sin IVA"], ["Tregua Bacalar", "billing", "390557", "Billing - 20% - Sin IVA"], ["Trip 2 Mexico", "billing", "322831", "Billing - 0% Tarifas Netas + IVA"], ["TripAdvisor Experiences/Viator - MXN - API", "billing", "140944", "Billing - 22% CAT (Viator)"], ["Trutravel", "billing", "322836", "Billing - 0% Tarifas Netas - sin IVA"], ["TUI Mexicana (C + DF)", "billing", "433056", "Billing - 0% Tarifas Netas - sin IVA"], ["Turismo Alianza Bacalar", "billing", "428741", "Billing - 20% - Sin IVA"], ["Valentin - MX", "billing", "310125", "Billing 0% Tarifas Publicas"], ["Vendedores de Banqueta", "billing", "204376", "Billing - 20% - Sin IVA"], ["Viajamas.org (C + DF)", "billing", "433150", "Billing - 10% - Sin IVA"], ["Viajero Hotels MX", "billing", "377572", "Billing - 20% - Sin IVA"], ["Viajes Gala", "billing", "432550", "Billing - 0% Tarifas Netas - sin IVA"], ["Xuun Bacalar", "billing", "388272", "Billing - 20% - Sin IVA"], ["YAAX HA", "billing", "432084", "Billing - 20% - Sin IVA"], ["Zamia Garden", "billing", "432726", "Billing - 20% - Sin IVA"]];
/** Pure (round 60): rows to append (affiliates not in the tab yet) and rows to change (FareHarbor says referral, the tab still has the default billing). A referral already set is never touched; billing rows are never changed. */
function planAfiliadosFH_(rows, lista) {
  const have = {}; (rows || []).forEach((r, i) => { have[String(r[0])] = { i: i, tipo: String(r[2] || '').toLowerCase().trim(), nota: String(r[4] || '') }; });
  const add = [], set = [];
  (lista || []).forEach(a => {
    const k = afilKey_(a[0]), nota = 'FareHarbor pk ' + a[2] + ' · ' + a[3], h = have[k];
    if (!h) { add.push([k, a[0], a[1], '', 'Round 60 · ' + nota]); have[k] = { tipo: a[1] }; return; }
    if (a[1] === 'referral' && h.tipo !== 'referral') set.push({ row: h.i + 2, tipo: 'referral', nota: (h.nota ? h.nota + ' | ' : '') + 'Round 60: referral en FareHarbor (' + nota + ')' });
  });
  return { add: add, set: set };
}
/** One time (script property MIG_R60_AF): seeds the Afiliados tab from AFIL_FH_20261206 and sets the referral ones; REBUILD_PENDING (neto estimate changes) + MAP_VER. Waits for the tab. */
function migrateAfiliadosFH20261206_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R60_AF') === '1') return { skipped: true };
  const sh = sheetByName_(ss, AFIL_TAB); if (!sh) return { found: false };
  const n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, AFIL_HEADERS.length).getValues() : [];
  const plan = planAfiliadosFH_(rows, AFIL_FH_20261206);
  plan.set.forEach(x => { sh.getRange(x.row, 3).setValue(x.tipo); sh.getRange(x.row, 5).setValue(x.nota); });
  if (plan.add.length) sh.getRange(sh.getLastRow() + 1, 1, plan.add.length, AFIL_HEADERS.length).setValues(plan.add);
  if (plan.set.length || plan.add.length) { setRebuildPending_(); bumpMapVer_(); }
  props.setProperty('MIG_R60_AF', '1');
  return { added: plan.add.length, changed: plan.set.length };
}

/** Pure (round 21): is this Bitácora row a ticked checkbox? Cantidad > 0 or Texto true/yes/sí/checked/x/1. */
function checkTicked_(b) { return horaExtraQty_(b) > 0; }
/**
 * Pure (round 21): which traslado ways are ticked in the bitácora rows of ONE departure → {ida:bool, regreso:bool}.
 * Only rows whose field has Uso 'traslado' (Campos; M optional: without it the name rule applies). Way = the OPS booking kind (col 5 'Salida' = ida, 'Regreso' = regreso), else the field name.
 */
function trasladoWays_(bitRows, M) {
  const w = { ida: false, regreso: false };
  (bitRows || []).forEach(b => {
    if (bitUso_(b, M).uso !== 'traslado' || !checkTicked_(b)) return;
    const k = norm_(b[5]), n = norm_(b[6]);
    if (k === 'regreso' || (k !== 'salida' && /regreso/.test(n))) w.regreso = true; else w.ida = true;
  });
  return w;
}
/** Pure (round 21): amount of ONE traslado way for a boat: first Tarifas row with Rol 'traslado' and that Barco (or '*'); blank/none = 0 */
function trasladoRate_(rules, barco) {
  const b = norm_(barco);
  for (let i = 0; i < (rules || []).length; i++) {
    const x = rules[i];
    if (norm_(x[0]) !== 'traslado') continue;
    const xb = norm_(x[1]);
    if (xb && xb !== '*' && xb !== b) continue;
    return (x[6] === '' || x[6] === null || x[6] === undefined || isNaN(Number(x[6]))) ? 0 : Number(x[6]);
  }
  return 0;
}
/** Pure (round 21): Campos rows → {updates:[sheet row], appends:[Campos rows]} for the traslado fields 2026466 / 2026467 */
function planTrasladoCampos_(cfRows) {
  const plan = { updates: [], appends: [] };
  TRASLADO_FIELDS.forEach(f => {
    const i = (cfRows || []).findIndex(r => String(r[0]) === f[0]);
    if (i < 0) plan.appends.push([f[0], f[1], 'traslado', '', ESTADO_OK, '', '', '', 'Round 21', '', '']);
    else if (String(cfRows[i][2] || '').toLowerCase().trim() !== 'traslado' || String(cfRows[i][4] || '') !== ESTADO_OK) plan.updates.push(i + 2);
  });
  return plan;
}
/** One time (script property MIG_R21_TR_CF): Campos 2026466 / 2026467 → Uso 'traslado', Estado OK, Notas "Round 21" (rows appended when not seen yet). Sets REBUILD_PENDING when it changed anything. */
function migrateTrasladoCampos20261126_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R21_CF) === '1') return { skipped: true };
  const sh = sheetByName_(ss, CF_TAB);
  if (!sh) return { found: false }; // tab not created yet: retry on the next run
  const n = sh.getLastRow() - 1;
  const rows = n >= 1 ? sh.getRange(2, 1, n, CF_HEADERS.length).getValues() : [];
  const plan = planTrasladoCampos_(rows);
  plan.updates.forEach(r => {
    sh.getRange(r, 3).setValue('traslado');
    sh.getRange(r, 5).setValue(ESTADO_OK);
    const old = String(rows[r - 2][8] || '').trim();
    if (old.indexOf('Round 21') < 0) sh.getRange(r, 9).setValue(old ? old + ' | Round 21' : 'Round 21');
  });
  plan.appends.forEach(r => sh.getRange(sh.getLastRow() + 1, 1, 1, r.length).setValues([r]));
  if (plan.updates.length || plan.appends.length) setRebuildPending_();
  props.setProperty(MIG_R21_CF, '1');
  return { found: true, updated: plan.updates.length, appended: plan.appends.length };
}
/**
 * Pure (round 21): Tarifas rows → {inserts:[rows], at: 0-based index in `rows` to insert BEFORE (the generic traslado '*' row, else the end), starFix: sheet row of a blank traslado '*' amount (→ 0) or 0}.
 * Only the missing traslado·barco rows are added; existing rows are never touched or deleted.
 */
function planTrasladoTarifas_(rows) {
  const has = b => (rows || []).some(r => norm_(r[0]) === 'traslado' && norm_(r[1]) === b);
  const inserts = TRASLADO_TAR_SEED.filter(x => !has(x[1])).map(x => [x[0], x[1], '', '', '', '', x[2], 'salida', x[1] === 'catamaran' ? 'Por trayecto (ida / regreso), a cada tripulante' : (x[1] === 'sup' ? 'Por ahora 0: Jesús agrega un Ajuste manual cuando aplica' : '')]);
  const star = (rows || []).findIndex(r => norm_(r[0]) === 'traslado' && (norm_(r[1]) === '*' || norm_(r[1]) === ''));
  const first = (rows || []).findIndex(r => norm_(r[0]) === 'traslado');
  const at = star >= 0 ? star : (rows || []).length;
  const starFix = (star >= 0 && (rows[star][6] === '' || rows[star][6] === null)) ? star + 2 : 0;
  return { inserts: inserts, at: at, starFix: starFix, firstTraslado: first };
}
/** One time (script property MIG_R21_TR_TAR): inserts the missing traslado·barco rows above the generic traslado row and sets that row's blank amount to 0 */
function migrateTrasladoTarifas20261126_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R21_TAR) === '1') return { skipped: true };
  const sh = sheetByName_(ss, 'Tarifas');
  if (!sh) return { found: false };
  const n = sh.getLastRow() - 1;
  const rows = n >= 1 ? sh.getRange(2, 1, n, TAR_HEADERS.length).getValues() : [];
  const plan = planTrasladoTarifas_(rows);
  if (plan.starFix) { sh.getRange(plan.starFix, 7).setValue(0); sh.getRange(plan.starFix, 9).setValue('Otros barcos (kayak, otro): sin traslado'); }
  if (plan.inserts.length) {
    const row = plan.at + 2; // sheet row of the generic row (or first free row)
    if (plan.at < rows.length) sh.insertRowsBefore(row, plan.inserts.length);
    sh.getRange(row, 1, plan.inserts.length, TAR_HEADERS.length).setValues(plan.inserts);
  }
  if (plan.inserts.length || plan.starFix) setRebuildPending_();
  props.setProperty(MIG_R21_TAR, '1');
  return { inserted: plan.inserts.length, starFix: !!plan.starFix };
}

// ---------- Round 43: base 4 h (+100 capitán y marinero) ----------
const MIG_R43_4H = 'MIG_R43_4H';
// [rol, barco, monto]: rows for tours longer than 3 h (Desde 3, Hasta 99), inserted ABOVE the generic rol·barco row. Hobie has no marinero. Catamaran capitán already pays 700.
const TAR4H_SEED = [['capitan', 'ponton', 550], ['marinero', 'catamaran', 500], ['capitan', 'monocasco', 700], ['marinero', 'monocasco', 500], ['capitan', 'hobie', 700]];
/**
 * Pure (round 43): Tarifas rows → {inserts: [{at, row}]}; `at` = 0-based index in `rows` to insert BEFORE (the generic rol·barco row without hours, else the end).
 * A row already there (same rol + barco, Desde 3) is never added again. Existing rows are never edited or deleted.
 */
function planTarifas4h_(rows) {
  rows = rows || [];
  const inserts = [];
  TAR4H_SEED.forEach(x => {
    const same = r => norm_(r[0]) === x[0] && norm_(r[1]) === x[1];
    if (rows.some(r => same(r) && r[2] !== '' && Number(r[2]) === 3)) return;
    let at = rows.findIndex(r => same(r) && r[2] === '' && r[3] === '' && !r[4] && !r[5]);
    if (at < 0) at = rows.length;
    inserts.push({ at: at, row: [x[0], x[1], 3, 99, '', '', x[2], 'salida', 'base 4 h (+100)'] });
  });
  return { inserts: inserts };
}
/** One time (script property MIG_R43_4H): inserts the missing 4 h rows above the generic ones. Sets REBUILD_PENDING (history is recalculated). Waits for the Tarifas tab. */
function migrateTarifas4h20261202_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R43_4H) === '1') return { skipped: true };
  const sh = sheetByName_(ss, 'Tarifas');
  if (!sh) return { found: false };
  const n = sh.getLastRow() - 1;
  const rows = n >= 1 ? sh.getRange(2, 1, n, TAR_HEADERS.length).getValues() : [];
  const plan = planTarifas4h_(rows);
  plan.inserts.map((x, i) => ({ at: x.at, i: i, row: x.row })).sort((a, b) => b.at - a.at || b.i - a.i).forEach(x => { // bottom-up: earlier indexes stay valid
    const r = x.at + 2;
    if (x.at < rows.length) sh.insertRowsBefore(r, 1);
    sh.getRange(r, 1, 1, TAR_HEADERS.length).setValues([x.row]);
  });
  if (plan.inserts.length) setRebuildPending_();
  props.setProperty(MIG_R43_4H, '1');
  return { inserted: plan.inserts.length };
}

// ---------- Round 47: conteo inicial (Jesús lo registró como 5 compras el 1 dic 2026) ----------
const MIG_R47_CI = 'MIG_R47_CI';
const CI_MOMENT_ISO = '2026-12-01T10:13:00-05:00', CI_FECHA = '2026-12-01', CI_MOTIVO = 'Conteo inicial';
const CI_NOTA = 'Conteo inicial de Jesus (registrado como compra por error)', CI_RAZON = 'Round 47: era conteo inicial (inventario), no compra';
// Compra ID, product, counted qty, unit price
const CI_COMPRAS = [['C1796138010919', 'cer', 301, 15.41], ['C1796138146188', 'agu', 189, 2.728], ['C1796138194499', 'ref', 344, 10.74], ['C1796138227208', 'vin', 36, 180], ['C1796138248796', 'gas', 280, 23.99]];
/**
 * Pure: counted quantities vs the SYSTEM stock at the count moment → Ajustes rows (AJUSTE_HEADERS): Fecha | Producto ID | Cantidad (counted − system) | Motivo 'Conteo inicial' | Nota | Por | Registrado | ID cliente 'mig-r47-<id>'.
 * counts {id: counted}, systemStock {id: n}, registrado {id: Date|string}. A difference of 0 writes nothing.
 */
function conteoInicialPlan_(counts, systemStock, registrado) {
  const out = [];
  Object.keys(counts || {}).forEach(id => {
    const diff = Math.round((Number(counts[id]) - (Number((systemStock || {})[id]) || 0)) * 1e6) / 1e6;
    if (!isFinite(diff) || diff === 0) return;
    out.push([CI_FECHA, id, diff, CI_MOTIVO, CI_NOTA, 'Jesus', (registrado || {})[id] || '', 'mig-r47-' + id]);
  });
  return out;
}
/** Sheets: system stock per product right before the count moment, EXCLUDING the given purchases (and earlier migration rows): purchases − bitácora consumption of departures that started before the moment ± Ajustes before it (same ledger as the Stock tab, buildMoves_). */
function conteoInicialSistema_(ss, excluirIds, momentMs) {
  const prodRows = readProdRows_(ss);
  const ex = {}; excluirIds.forEach(i => { ex[i] = 1; });
  const regMs = v => (v instanceof Date) ? v.getTime() : (v ? new Date(v).getTime() : NaN);
  const compras = groupCompras_(readTab_(ss, 'Compras', COMPRA_HEADERS).filter(r => r[0] !== '' && !ex[String(r[0])] && !(regMs(r[11]) >= momentMs)));
  const ajustes = readTab_(ss, 'Ajustes', AJUSTE_HEADERS).filter(r => {
    if (r[1] === '' || /^mig-r47-/.test(String(r[7] || ''))) return false;
    const t = regMs(r[6]); return isFinite(t) ? t < momentMs : ymd_(r[0]) < CI_FECHA;
  });
  const salidas = readTab_(ss, 'Salidas', SAL_HEADERS).filter(r => r[0] !== '' && r[6] && new Date(r[6]).getTime() < momentMs);
  const bitBy = {}; readTab_(ss, 'Bitácora', BIT_HEADERS).forEach(r => { const k = String(r[0]); (bitBy[k] = bitBy[k] || []).push(r); });
  const items = buildItems_(prodRows, lastCostFrom_(compras));
  const productos = prodRows.filter(r => r[0] !== '' && notNo_(r[9])).map(r => ({ id: String(r[0]), campo: r[7] }));
  return stockMap_(buildMoves_({ items: items, purchases: compras, ajustes: ajustes, salidas: salidas, bitBy: bitBy, productos: productos, today: CI_FECHA, M: loadMapeos_(ss) }));
}
/**
 * One time (script property MIG_R47_CI): the 5 purchases Jesús registered as his first stock count become an opening count. Annuls them like the app (Estado 'anulada' + note 'Anulada <date>: <reason>'),
 * writes one Ajustes row per product (Motivo 'Conteo inicial', cid mig-r47-<id>, difference vs system stock), sets Productos unit costs and Config gasolina_precio, sets REBUILD_PENDING.
 * A Compra ID not found → that product is skipped, one Errores row, the guard stays unset (retry next run). Idempotent and append-only.
 */
function migrateConteoInicial20261201_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R47_CI) === '1') return { skipped: true };
  const shC = sheetByName_(ss, 'Compras');
  if (!shC) return { found: false };
  const momentMs = new Date(CI_MOMENT_ISO).getTime();
  const found = {}, missing = [];
  CI_COMPRAS.forEach(c => {
    const rows = compraRows_(shC, c[0]);
    if (!rows.length || rows.some(x => String(x.v[3]) !== c[1])) missing.push(c[0]); else found[c[0]] = rows;
  });
  if (missing.length) {
    const sig = missing.join(',');
    if (props.getProperty('MIG_R47_CI_ERR') !== sig) { props.setProperty('MIG_R47_CI_ERR', sig); logError_(ss, 'migrateConteoInicial20261201_', new Error('Compra no encontrada: ' + sig), ''); }
  }
  const todo = CI_COMPRAS.filter(c => found[c[0]]);
  if (!todo.length) return { annulled: 0, ajustes: 0, missing: missing.length };
  // 1) system stock first (the 5 purchases excluded, so the order of the steps does not matter)
  const sys = conteoInicialSistema_(ss, CI_COMPRAS.map(c => c[0]), momentMs);
  const counts = {}, reg = {};
  todo.forEach(c => { counts[c[1]] = c[2]; reg[c[1]] = found[c[0]][0].v[11]; });
  // 2) annul (skip rows already annulled)
  let annulled = 0;
  todo.forEach(c => {
    const open = found[c[0]].filter(x => !/anul/i.test(String(x.v[10])));
    if (open.length) { markCompra_(shC, open, 'Anulada ' + today_() + ': ' + CI_RAZON); annulled++; }
  });
  // 3) Ajustes (one per product, dedupe by cid)
  const shA = sheet_(ss, 'Ajustes', AJUSTE_HEADERS); ensureCidCol_(shA, AJUSTE_HEADERS);
  let added = 0;
  conteoInicialPlan_(counts, sys, reg).forEach(row => {
    if (cidRow_(shA, cidCol_(AJUSTE_HEADERS), row[7])) return;
    shA.getRange(shA.getLastRow() + 1, 1, 1, AJUSTE_HEADERS.length).setValues([ajRowPad_(row)]); added++;
  });
  // 4) Productos unit costs (col I) + Config gasolina_precio through the config path (estManual_ + Cambios config)
  const shP = sheetByName_(ss, 'Productos');
  if (shP && shP.getLastRow() >= 2) {
    const ids = shP.getRange(2, 1, shP.getLastRow() - 1, 1).getValues();
    todo.forEach(c => {
      const k = ids.findIndex(r => String(r[0]) === c[1]);
      if (k < 0) return;
      const cur = shP.getRange(k + 2, 9).getValue();
      if (cur === '' || Number(cur) !== c[3]) shP.getRange(k + 2, 9).setValue(c[3]);
    });
  }
  if (found[CI_COMPRAS[4][0]]) {
    try { cfgApply_(ss, { nombre: 'Round 47 (Omri)' }, 'config', 'gasolina_precio', 'valor', String(CI_COMPRAS[4][3])); } catch (e) { logError_(ss, 'migrateConteoInicial20261201_ gasolina_precio', e, ''); }
  }
  setRebuildPending_();
  if (!missing.length) props.setProperty(MIG_R47_CI, '1');
  return { annulled: annulled, ajustes: added, missing: missing.length };
}

// ---------- Round 63: semana de pago lunes, café 250 g, concepto "Consumo barra Yak" ----------
const MIG_R63_PAY = 'MIG_R63_PAY', MIG_R63_CAF = 'MIG_R63_CAF', MIG_R63_CON = 'MIG_R63_CON';
const R63_USER = { nombre: 'Round 63 (Omri)' }, R63_CONCEPTO = 'Consumo barra Yak', R63_CAFE_G = '250';
/** Pure: what the pay-week migration does for the stored value ('jueves' or absent → write 'lunes'; anything else is the owner's choice → leave) */
function planPagoSemanaR63_(actual) { const v = String(actual === undefined || actual === null ? '' : actual).toLowerCase().trim(); return { aplicar: v === '' || v === 'jueves' }; }
/** Pure: Conceptos rows → true when "Consumo barra Yak" (tipo costo) is missing (case / accent / spacing-insensitive per tipo) */
function planConceptoR63_(rows) {
  return !(rows || []).some(r => norm_(r[0]) === norm_(R63_CONCEPTO) && norm_(r[1]) === 'costo');
}
/** Applies one Config value through the config path (estManual_, Cambios config), once. Errors → no guard (retries next run). */
function r63Config_(ss, guard, key, value, onlyIf) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(guard) === '1') return { skipped: true };
  try {
    const cur = readConfig_(ss)[key];
    if (onlyIf && !onlyIf(cur)) { props.setProperty(guard, '1'); return { changed: false, motivo: 'valor distinto' }; }
    const r = cfgApply_(ss, R63_USER, 'config', key, 'valor', value);
    if (r && r.changed) setRebuildPending_();
    props.setProperty(guard, '1');
    return { changed: !!(r && r.changed), antes: cur };
  } catch (e) { logError_(ss, 'migrateR63 ' + key, e, ''); return { error: true }; }
}
/** One time (MIG_R63_PAY): owner decided cut-off Sunday, review Monday, pay Tuesday → pay week Monday–Sunday (Config semana_pago = 'lunes'), only when still 'jueves' / absent. REBUILD_PENDING (Eventuales / Resumen semanal regrouped). */
/** Round 100 (owner 18 Dec): pay week Monday–Sunday again (semana_pago was set to 'martes' by mistake, meant as pay day) and stock report weeks start Monday too. Once each, unconditional. */
const MIG_R100_PAY = 'MIG_R100_PAY', MIG_R100_INI = 'MIG_R100_INI';
function migratePagoSemana20261218_(ss) { const a = r63Config_(ss, MIG_R100_PAY, 'semana_pago', 'lunes', null), b = r63Config_(ss, MIG_R100_INI, 'semana_inicio', 'lunes', null); return { pago: a, inicio: b }; }
function migratePagoSemana20261207_(ss) { return r63Config_(ss, MIG_R63_PAY, 'semana_pago', 'lunes', v => planPagoSemanaR63_(v).aplicar); }
/** One time (MIG_R63_CAF): café per departure 250 g (Config cafe_gramos_salida → current week's Estimados cafe_g row, Nota manual, via cfgWrite_/estManual_). Only if not already 250. */
function migrateCafeGramos20261207_(ss) { return r63Config_(ss, MIG_R63_CAF, 'cafe_gramos_salida', R63_CAFE_G, v => String(v) !== R63_CAFE_G); }
/** One time (MIG_R84C_RAM, round 84c, owner 17 Dec): La Ramona minimum $2,000 (covers up to 6 pax) through the config path (Cambios config), retroactive from ramona_desde. Only when the stored value is not already 2000. */
const MIG_R84C_RAM = 'MIG_R84C_RAM';
function migrateRamonaTramos20261217_(ss) { return r63Config_(ss, MIG_R84C_RAM, 'ramona_min', '2000', v => String(v) !== '2000'); }
/** One time (MIG_R63_CON): Conceptos row "Consumo barra Yak" (costo, sin monto sugerido, activo) when missing. */
function migrateConceptoBarraYak20261207_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R63_CON) === '1') return { skipped: true };
  const sh = seedTab_(ss, CONC_TAB, CONC_HEADERS, CONC_SEED); // a fresh tab already carries the seed row
  const n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, CONC_HEADERS.length).getValues() : [];
  let added = false;
  if (planConceptoR63_(rows)) { sh.getRange(sh.getLastRow() + 1, 1, 1, CONC_HEADERS.length).setValues([[R63_CONCEPTO, 'costo', '', 'sí']]); added = true; bumpDataVer_(); }
  props.setProperty(MIG_R63_CON, '1');
  return { added: added };
}

// ---------- Ajustes de salida (round 20) ----------
/** Pure: Ajustes salida rows → active (not annulled) adjustments [{id, creado, av, fecha, item, tipo, persona, concepto, monto, motivo, por, cid}] */
function ajustesActivos_(rows) {
  const out = [];
  (rows || []).forEach(r => {
    if (r[0] === '' || r[0] === null || r[0] === undefined) return;
    if (/^s/i.test(String(r[11] || ''))) return; // annulled
    const t0 = String(r[5] || '').toLowerCase().trim(), tipo = t0 === 'costo' ? 'costo' : t0 === 'decision' ? 'decision' : 'pago', monto = Number(r[8]);
    if (tipo === 'decision') { if (!isFinite(monto)) return; } // round 24: a decision (e.g. "Cancelación: no se paga") is a marker with monto 0
    else if (!isFinite(monto) || monto === 0) return;
    out.push({ id: String(r[0]), creado: r[1] instanceof Date ? fmtDate_(r[1], 'yyyy-MM-dd HH:mm') : String(r[1] || ''), av: String(r[2]), fecha: ymd_(r[3]), item: String(r[4] || ''),
      tipo: tipo, persona: String(r[6] || ''), concepto: String(r[7] || ''), monto: Math.round(monto * 100) / 100, motivo: String(r[9] || ''), por: String(r[10] || ''), cid: String(r[14] || ''), tk: String(r[15] || '') });
  });
  return out;
}
/** Pure: active adjustments → {av: {pago, costo, total}} (signed sums) */
function ajustesPorSalida_(ajs) {
  const m = {};
  (ajs || []).forEach(a => {
    if (a.tipo === 'decision') return;
    const o = m[a.av] = m[a.av] || { pago: 0, costo: 0, total: 0 };
    o[a.tipo === 'costo' ? 'costo' : 'pago'] += a.monto; o.total += a.monto;
  });
  Object.keys(m).forEach(k => { m[k].pago = r2_(m[k].pago); m[k].costo = r2_(m[k].costo); m[k].total = r2_(m[k].total); });
  return m;
}
/**
 * Pure: pay adjustments (tipo pago) → Eventuales rows (EV_HEADERS, 20 columns). They belong to the pay week of the DEPARTURE date, exactly like the tour pay,
 * and keep the departure context (date, hour, item, availability pk). Rol = 'Ajuste'; Regla = 'Ajuste: <concepto>'; last column = adjustment ID.
 * salByAv: {av: Salidas row} (to take the hour). Only departures up to `today`.
 */
function ajusteEvRows_(ajs, salByAv, payDow, today) {
  const out = [];
  (ajs || []).forEach(a => {
    if (a.tipo !== 'pago' || !a.persona || (today && a.fecha > today)) return;
    const s = (salByAv || {})[a.av], hora = s ? fmtDate_(s[6], 'HH:mm') : '';
    out.push([weekStart_(a.fecha, payDow), a.fecha, hora, (s && s[2]) || a.item, a.av, a.persona, '', 'Ajuste', '', '', '', '', '', '', a.monto, 'Ajuste: ' + a.concepto, '', a.id, 0, '']);
  });
  return out;
}
/** Eventuales for one departure. sal: Salidas row (array), crew: rows, bitRows: rows of that departure */
function payForSalida_(sal, crew, bitRows, rules, barco, M, now, payDow, sg, rentas) {
  const out = [], ext = [];
  const fecha = fmtDate_(sal[6], 'yyyy-MM-dd') || ymd_(sal[4]), hora = fmtDate_(sal[6], 'HH:mm'), horas = hoursBetween_(sal[6], sal[7]);
  const activas = Number(sal[8]) || 0;
  // round 24: NO automatic 50% any more. A departure without active customer bookings: with a Salida bitácora (it went out) the crew is paid the full normal rate;
  // without one nothing is paid automatically (Tarifa is still recorded so the app can offer "Pagar 50% / completo"; the decision becomes a pago Ajuste).
  const salio = bitRows.some(r => String(r[5]) === 'Salida');
  const sinPago = sg || (!activas && !salio); // round 69: Santiago-only departure → nothing paid (Tarifa recorded, factor 0)
  let horasExtra = 0;
  bitRows.forEach(b => { if (bitUso_(b, M).uso === 'hora extra') horasExtra += horaExtraQty_(b); }); // number of hours OR a checkbox (= 1 h), round 20
  const ways = trasladoWays_(bitRows, M), nWays = (ways.ida ? 1 : 0) + (ways.regreso ? 1 : 0), trRate = trasladoRate_(rules, barco);
  const trVias = [ways.ida ? 'ida' : '', ways.regreso ? 'regreso' : ''].filter(Boolean).join(',');
  const trMx = Math.round(nWays * trRate * 100) / 100; // each way counts once, per staff crew member
  crew.forEach(c => {
    const rol = c[4], nombre = c[5], usuario = c[6];
    const rolT = crewTarifa_(c, M); // Rol tarifa: mapped by role pk (Roles tab)
    if (rolT === 'ignorar') return;
    // a person named/user-named "Externo" is external whatever their role (users are not a FareHarbor config entity)
    if (/extern/i.test(nombre + ' ' + usuario) || rolT === 'externo') {
      const en = externoNota_(c[7]), clave = rentaClave_(nombre);
      if (sg) return; // round 69: no external boat cost either
      // round 71: an app entry for this crew member (latest active row) wins over the note; cells 13 / 14 are helpers dropped below
      ext.push([fecha, hora, sal[2], sal[0], rol, nombre, c[7] || '', c[7] || (rentas && rentas.by[clave]) ? '' : 'Falta nota: ¿a quién se debe?', '', en.barco, en.persona, en.empresa, '', en.monto, clave]);
      return;
    }
    const rate = findRate_(rules, rolT, barco, horas, sal[2], nombre);
    let factor = sinPago ? 0 : 1, alerta = '';
    let tarifa = 0;
    if (!rate) alerta = (alerta ? alerta + ' | ' : '') + 'Sin tarifa para ' + rol + ' / ' + barco;
    else if (rate.pendiente) alerta = (alerta ? alerta + ' | ' : '') + (rate.persona ? 'Falta tarifa: ' + nombre + ' en ' + barco : 'Tarifa pendiente'); // round 74: person-specific missing rate
    else tarifa = rate.monto;
    const extra = !sinPago && /capitan|marinero/.test(norm_(rolT)) ? horasExtra : 0;
    const extraMx = extra * horaExtraRate_(rules, nombre); // round 74: per-person row (Ignacio Arceo 50)
    const trPay = sinPago ? 0 : trMx;
    const regla = (rate ? 'Tarifas fila ' + rate.regla : '') + (nWays && !sinPago ? (rate ? ' | ' : '') + 'Traslado ' + trVias.replace(',', ' + ') : '')
      + (sg ? (rate ? ' | ' : '') + 'Santiago (sin costo)' : sinPago ? (rate ? ' | ' : '') + 'Cancelada: sin pago automático' : (!activas ? (rate ? ' | ' : '') + 'Cancelada · salió' : ''));
    out.push([weekStart_(fecha, payDow), fecha, hora, sal[2], sal[0], nombre, usuario, rol, barco, horas, tarifa, factor,
      extra, extraMx, Math.round((tarifa * factor + extraMx + trPay) * 100) / 100, regla, alerta, '', trPay, sinPago ? '' : trVias]);
  });
  // Externos (round 19): the amount comes from the Capitán Externo's crew note ("Barco: San Ángel (externo) – Juan Pérez – $3,500", row[11]);
  // the note wins. FALLBACK (older days, no amount in any note): the "barco externo" lines of Costos adicionales (OPS · Regreso bookings);
  // one external → all of it, several → total on the first.
  let extMonto = 0;
  if (ext.length) {
    const endMs = sal[7] ? new Date(sal[7]).getTime() : (sal[6] ? new Date(sal[6]).getTime() + 3 * 3600000 : NaN);
    const ended = !isNaN(endMs) && endMs < (now instanceof Date ? now.getTime() : (now ? new Date(now).getTime() : Date.now()));
    const add = (row, a) => { row[7] = row[7] ? row[7] + ' | ' + a : a; };
    const R = rentas || { by: {}, extra: [] };
    const fromNote = R.extra.length > 0 || ext.some(r => R.by[r[14]] || (r[13] !== null && r[13] > 0)); // some amount is already resolved (app or note): the bitácora fallback is not used
    const cos = parseCostos_(costoAdicionalText_(bitRows, M));
    const bit = Math.round(cos.items.filter(x => x.ext).reduce((a, x) => a + x.amount, 0) * 100) / 100;
    ext.forEach((row, i) => {
      const nm = row[13], ap = R.by[row[14]]; row.length = 13;
      if (ap) { row[8] = ap.monto; row[12] = 'app'; if (ap.barco) row[9] = ap.barco; if (ap.empresa) row[11] = ap.empresa; }
      else if (fromNote) { if (nm !== null && nm > 0) { row[8] = nm; row[12] = 'nota'; } else if (ended) add(row, 'Falta costo en la nota del Capitán Externo'); }
      else if (bit > 0) { if (i === 0) { row[8] = bit; row[12] = 'bitacora'; } }
      else if (ended) add(row, 'Falta costo en la nota del Capitán Externo');
      if (ext.length > 1 && i === 0 && !fromNote) add(row, 'Varios externos: repartir');
      extMonto += Number(row[8]) || 0;
    });
  }
  // round 71: extra rentals added by hand in the app (no external crew member needed; FareHarbor sends no webhook on crew changes)
  if (!sg && rentas) rentas.extra.forEach(a => { ext.push([fecha, hora, sal[2], sal[0], 'Renta', '', '', '', a.monto, a.barco, '', a.empresa, 'app']); extMonto += a.monto; });
  return { pay: out, ext: ext, extMonto: Math.round(extMonto * 100) / 100 };
}

/**
 * Pure (round 34): counting errors of ONE departure's bitácora. For every stock product (field Uso 'producto'; NOT fruta `fru`, NOT gasolina `gas`)
 * whose Regreso total is greater than its Salida total (Salida missing = 0) → [{prod, nombre, sal, reg}] (in order of first appearance).
 * Only rows with a numeric quantity count. `nombre` = Productos name when `productos` knows it, else the field name without "(…)".
 */
function bitErrores_(bitRows, productos, M) {
  const s = {}, r = {}, nm = {}, order = [];
  (bitRows || []).forEach(b => {
    const q = Number(b[8]); if (b[8] === '' || b[8] === null || b[8] === undefined || isNaN(q)) return;
    const u = bitUso_(b, M, productos);
    if (u.uso !== 'producto' || !u.prod || u.prod === 'fru' || u.prod === 'gas') return;
    if (order.indexOf(u.prod) < 0) order.push(u.prod);
    if (!nm[u.prod]) nm[u.prod] = String(b[6] || '').replace(/\s*\(.*?\)\s*/g, ' ').trim();
    if (b[5] === 'Salida') s[u.prod] = (s[u.prod] || 0) + q; else r[u.prod] = (r[u.prod] || 0) + q;
  });
  const out = [];
  order.forEach(id => {
    const sal = s[id] || 0, reg = r[id] || 0;
    if (reg > sal) {
      const p = (productos || []).filter(x => x.id === id)[0];
      out.push({ prod: id, nombre: (p && p.nombre) || nm[id] || id, sal: sal, reg: reg, sinSalida: s[id] === undefined });
    }
  });
  return out;
}
/** Pure (round 34): the Salidas alert of one counting error ("Regreso mayor que salida: Agua 1 → 4" / "Regreso sin salida: Refresco → 5") */
function bitErrorTexto_(e) {
  return (e.sinSalida ? 'Regreso sin salida: ' + e.nombre + ' → ' + e.reg : 'Regreso mayor que salida: ' + e.nombre + ' ' + e.sal + ' → ' + e.reg) + (e.barco ? ' (' + e.barco + ')' : '');
}
const BIT_ERR_RE_ = /^Regreso (mayor que salida|sin salida): /;
const REGRESO_CERO_TXT = 'Regreso en cero: revisar bitácora';
/**
 * Pure (round 36): "Regreso en cero". Stock products only (field Uso 'producto'; NOT fru / gas, and nothing whose id or name contains "hie" such as hielo).
 * True when Salida has > 0 of at least one of them AND there is a Regreso row with a quantity of one of them AND every such Regreso quantity is 0.
 * Rows without a quantity (blank) do not count as a Regreso. A data error to fix in FareHarbor: revisada does not clear it.
 */
function regresoEnCero_(bitRows, productos, M) {
  let sal = 0, regRows = 0, reg = 0;
  (bitRows || []).forEach(b => {
    if (b[8] === '' || b[8] === null || b[8] === undefined || isNaN(Number(b[8]))) return;
    const u = bitUso_(b, M, productos);
    if (u.uso !== 'producto' || !u.prod || u.prod === 'fru' || u.prod === 'gas') return;
    const p = (productos || []).filter(x => x.id === u.prod)[0];
    if (/hie/i.test(u.prod + ' ' + ((p && p.nombre) || '') + ' ' + String(b[6] || ''))) return;
    if (b[5] === 'Salida') sal += Number(b[8]); else { regRows++; reg += Number(b[8]); }
  });
  return sal > 0 && regRows > 0 && reg === 0;
}
/**
 * Pure (round 36): the notes the crew wrote in the bitácora (fields with Uso 'extras' = "Extras a bordo", 'costo adicional' = "Gastos extra"), by side
 * (row Tipo: Salida = ida, Regreso = regreso). {ida, reg, monto}: text joined " · "; monto = the amount when parseCostos_ finds exactly ONE in the whole text, else null.
 * They no longer become costs by themselves: the app shows them and the owner adds a Costo.
 */
function notasBitacora_(bitRows, M) {
  const side = { Salida: [], Regreso: [] };
  (bitRows || []).forEach(b => {
    const uso = bitUso_(b, M).uso; if (uso !== 'extras' && uso !== 'costo adicional') return;
    const has = v => v !== '' && v !== null && v !== undefined;
    let t = '';
    if (has(b[9]) && String(b[9]).trim()) t = String(b[9]).trim();
    else if (has(b[8]) && Number(b[8])) t = (uso === 'costo adicional' ? '$' : '') + b[8];
    if (t) side[b[5] === 'Salida' ? 'Salida' : 'Regreso'].push(t);
  });
  const ida = side.Salida.join(' · '), reg = side.Regreso.join(' · ');
  const am = parseCostos_([ida, reg].filter(Boolean).join(' · ')).items;
  return { ida: ida, reg: reg, monto: am.length === 1 ? am[0].amount : null };
}

/** Consumption of one departure from its bitácora rows → {prodId: qty}. Field → product by field pk (Campos tab, Uso "producto"). Never negative: a product with Regreso > Salida (counting error, see bitErrores_) counts 0. */
function consumoSalida_(bitRows, productos, M) {
  const s = {}, r = {};
  bitRows.forEach(b => {
    const q = Number(b[8]); if (b[8] === '' || isNaN(q)) return;
    const u = bitUso_(b, M, productos);
    if (u.uso !== 'producto' || !u.prod) return;
    if (b[5] === 'Salida') s[u.prod] = (s[u.prod] || 0) + q; else r[u.prod] = (r[u.prod] || 0) + q;
  });
  const out = {};
  productos.forEach(p => {
    if (p.id === 'fru') return; // fruit counts people (allocateFruta_), not stock
    if (s[p.id] === undefined && r[p.id] === undefined) return;
    if (p.id !== 'gas' && (r[p.id] || 0) > (s[p.id] || 0)) return; // round 34: Regreso > Salida = counting error → 0, never negative
    // round 103: gasolina litres are refuels (cargas) loaded into the boat → each one leaves the bodega, whichever side (Salida / Regreso) it was written on
    const q = p.id === 'gas' ? (s[p.id] || 0) + (r[p.id] || 0) : (s[p.id] || 0) - (r[p.id] || 0);
    if (q) out[p.id] = q;
  });
  return out;
}

/** Pure (round 32): SUNRISE = SUP tour (Tours Barco 'sup', tipo not 'renta') whose departure starts before 08:00 Cancún (hora 'HH:mm'). */
function esSunrise_(barco, tipo, hora) {
  if (String(barco || '') !== 'sup' || String(tipo || '') === 'renta') return false;
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hora || '').trim());
  return !!m && (Number(m[1]) * 60 + Number(m[2])) < 8 * 60;
}
/** Pure (round 36): café checkbox of a departure's bitácora rows → null when there is no row of a field with Uso 'cafe', else true when any is ticked (same semantics as desayunoMarcado_) */
function cafeMarcado_(bitRows, M, productos) {
  let seen = false, on = false;
  (bitRows || []).forEach(b => { if (bitUso_(b, M, productos).uso !== 'cafe') return; seen = true; if (checkTicked_(b)) on = true; });
  return seen ? on : null;
}
/** Pure (round 36): does this departure get café? The checkbox wins (any tour type); with no checkbox row only sunrise departures default ON. */
function cafeAplica_(bitRows, M, sunrise, productos) {
  const m = cafeMarcado_(bitRows, M, productos);
  return m === null ? !!sunrise : m;
}
/** Pure (round 36): fruta personas of a departure = max(Salida total, Regreso total) of the field(s) with Producto 'fru' */
function frutaPersonas_(bitRows, M, productos) {
  let s = 0, r = 0;
  (bitRows || []).forEach(x => { const u = bitUso_(x, M, productos); if (u.uso === 'producto' && u.prod === 'fru') { if (x[5] === 'Salida') s += Number(x[8]) || 0; else r += Number(x[8]) || 0; } });
  return Math.max(s, r);
}
/** Pure (round 36): fruta cost = fruta personas × fruta_persona (estimate), only on eligible departures */
function frutaCost_(elegible, personas, perPerson) {
  const n = Number(personas) || 0, c = Number(perPerson) || 0;
  return elegible && n > 0 && c > 0 ? Math.round(n * c * 100) / 100 : 0;
}
/** Pure (round 39): café cost of ONE departure = grams/1000 × price per kg, only where café applies (cafeAplica_). Pax does not matter (one batch per departure). */
function cafeCost_(aplica, gramos, precioKg) {
  const g = Number(gramos) || 0, p = Number(precioKg) || 0;
  return aplica && g > 0 && p > 0 ? Math.round(g / 1000 * p * 100) / 100 : 0;
}
const CAFE_GRAMOS_DEFAULT = 150, CAFE_PRECIO_KG_DEFAULT = 240;
/** Pure (round 39): price per kg of café for a departure date = latest 'caf' purchase on/before it (unit price, else total ÷ quantity), else `cfgPrecio`. compras = [{fecha, id, cant, precio, total}] */
function cafePrecioKg_(compras, fecha, cfgPrecio) {
  let best = null;
  (compras || []).forEach(c => {
    if (String(c.id) !== 'caf' || !c.fecha || c.fecha > fecha) return;
    const pr = Number(c.precio) > 0 ? Number(c.precio) : (Number(c.cant) > 0 && Number(c.total) > 0 ? Number(c.total) / Number(c.cant) : 0);
    if (pr > 0 && (!best || c.fecha >= best.fecha)) best = { fecha: c.fecha, pr: pr };
  });
  const cfg = Number(cfgPrecio);
  return best ? best.pr : (isFinite(cfg) && cfg > 0 ? cfg : CAFE_PRECIO_KG_DEFAULT);
}
const CAFE_CONTEO_MAX_DIAS = 7; // the start count must be at most this many days before the week's Monday (a stale count would stretch the interval)
/**
 * Pure (round 39): dates (yyyy-MM-dd, sorted, unique) of the stock counts of café = Ajustes rows with Motivo 'Inventario completo'. addConteo only writes products whose count DIFFERS from the system stock, but the
 * app's Inventario completo screen lists EVERY controlled active product (blank = same as the system), so with `sesion` true (caf is a controlled, active product) a row of ANY product on a date means café was
 * counted that date (no caf row = difference 0 = counted level = system level). Without `sesion` only rows of caf count. ajustes = [{fecha, cant, mot, prod?}] (rows without prod are caf)
 * Round 40: a full count where nothing differed writes NO Ajustes row, only a row in tab Conteos; rebuildFinanzas_ passes each of those as a marker {fecha, cant: 0, mot: 'Inventario completo', prod: ''} (a SESSION date: counts when `sesion`, never moves the level).
 */
function cafeConteoFechas_(ajustes, sesion) {
  const o = {}; (ajustes || []).forEach(a => { if (String(a.mot) === 'Inventario completo' && a.fecha && (sesion || a.prod === undefined || a.prod === 'caf')) o[ymd_(a.fecha)] = 1; });
  return Object.keys(o).sort();
}
/**
 * Pure (round 39): café stock level (kg) right after a count dated D. A count on a MONDAY is taken before that day's departures (start of day: purchases and consumption of D excluded);
 * any other day is end of day (everything up to D). Adjustments dated D (the count itself) are always included.
 * inp = {compras [{fecha, cant}] active 'caf' purchases, ajustes [{fecha, cant}], consumos [{fecha, kg}] system café consumption}.
 */
function cafeNivel_(inp, D) {
  const start = estLunes_(D) === D, inc = f => start ? f < D : f <= D;
  let n = 0;
  (inp.compras || []).forEach(c => { if (inc(ymd_(c.fecha))) n += Number(c.cant) || 0; });
  (inp.ajustes || []).forEach(a => { if ((a.prod === undefined || a.prod === 'caf') && ymd_(a.fecha) <= D) n += Number(a.cant) || 0; });
  (inp.consumos || []).forEach(c => { if (inc(ymd_(c.fecha))) n -= Number(c.kg) || 0; });
  return Math.round(n * 1e6) / 1e6;
}
/**
 * Pure (round 39): REAL grams of café per café departure of the week starting `lunes` = (count at the start + kg bought in Monday–Sunday − count at the end) × 1000 ÷ café departures.
 * Start count = latest count dated <= Monday (and within CAFE_CONTEO_MAX_DIAS days before it); end count = latest count dated on the Sunday of the week or the following Monday.
 * Missing count, no café departures or a negative consumption → null.
 * inp = {lunes, compras, ajustes, consumos (see cafeNivel_), salidas (café departures of the week)}
 */
function cafeRealG_(inp) {
  const lunes = inp.lunes, dom = addDays_(lunes, 6), sig = addDays_(lunes, 7), fechas = cafeConteoFechas_(inp.ajustes, inp.sesion), lo = addDays_(lunes, -CAFE_CONTEO_MAX_DIAS);
  const ini = fechas.filter(f => f <= lunes && f >= lo).pop(), fin = fechas.filter(f => f === dom || f === sig).pop();
  if (!ini || !fin || !(Number(inp.salidas) > 0)) return null;
  const bought = (inp.compras || []).filter(c => ymd_(c.fecha) >= lunes && ymd_(c.fecha) <= dom).reduce((a, c) => a + (Number(c.cant) || 0), 0);
  const kg = cafeNivel_(inp, ini) + bought - cafeNivel_(inp, fin);
  return kg > 0 ? Math.round(kg * 1000 / Number(inp.salidas) * 100) / 100 : null;
}
/** Pure (round 39): one-time unit fix of Productos 'caf': 'bolsa' or empty → 'kg' (column D only). rows = Productos values from row 2 → [{row (sheet row), unidad}] */
function planCafeUnidad_(rows) {
  const out = [];
  (rows || []).forEach((r, i) => { if (String(r[0]) === 'caf' && (String(r[3] || '').trim() === '' || norm_(r[3]) === 'bolsa')) out.push({ row: i + 2, unidad: 'kg' }); });
  return out;
}
function migrateCafeUnidad20261202_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R39_CAF')) return;
  const sh = sheetByName_(ss, 'Productos'); if (!sh || sh.getLastRow() < 2) return;
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues();
  if (!rows.some(r => String(r[0]) === 'caf')) return; // waits until the row exists (the round 37 migration appends it)
  planCafeUnidad_(rows).forEach(x => sh.getRange(x.row, 4).setValue(x.unidad));
  props.setProperty('MIG_R39_CAF', '1');
}
/** Pure (round 39): does café apply to this departure? pax > 0 AND (bitácora café checkbox, else default = sunrise). hora = 'HH:mm' (only needed for SUP) */
function cafeSalidaAplica_(bits, M, productos, barco, tipo, hora, paxN) {
  if (!(Number(paxN) > 0)) return false;
  return cafeAplica_(bits || [], M, esSunrise_(barco, tipo, hora), productos);
}
/** Pure (round 39): kg of café consumed by ONE departure (stock) = grams/1000 when café applies */
function cafeKg_(aplica, gramos) { const g = Number(gramos) || 0; return aplica && g > 0 ? g / 1000 : 0; }
/** Pure (round 32): desayuno checkbox of a departure's bitácora rows → null when there is no row of a field with Uso 'desayuno', else true when any is ticked (horaExtraQty_ semantics) */
function desayunoMarcado_(bitRows, M, productos) {
  let seen = false, on = false;
  (bitRows || []).forEach(b => { if (bitUso_(b, M, productos).uso !== 'desayuno') return; seen = true; if (checkTicked_(b)) on = true; });
  return seen ? on : null;
}
/** Pure (round 52): SUP breakfast by quantity. Departures before cfg.desayuno_cant_desde: old logic (desayunoAplica_ × cosDes per person), src 'old'.
 *  From that date: cli / ins = Cantidad of the bitácora rows with Uso 'desayuno cliente' / 'desayuno instructor' (per FIELD: the Regreso value if that field has a Regreso row, else the Salida one, so a field never counts twice;
 *  several fields with the same Uso add up); cli + ins > 0 → cli × desayuno_cliente + ins × desayuno_instructor (src 'qty'); else the old checkbox (Uso 'desayuno') ticked → pax × cosDes (src 'tick'); else 0 (no sunrise default). → {mxn, cli, ins, src} */
function desayunoCosto_(bitRows, M, pax, sunrise, fecha, cfg, cosDes, productos) {
  cfg = cfg || {};
  const num = (v, d) => { const n = Number(String(v === null || v === undefined ? '' : v).replace(',', '.')); return String(v === null || v === undefined ? '' : v).trim() !== '' && isFinite(n) && n >= 0 ? n : d; };
  const desde = String(cfg.desayuno_cant_desde || '') || '2026-12-05', pn = Number(pax) || 0, pc = Number(cosDes) || 0;
  if (String(fecha || '') < desde) return { mxn: desayunoAplica_(bitRows, M, sunrise, productos) ? pn * pc : 0, cli: 0, ins: 0, src: 'old' };
  const acc = { 'desayuno cliente': {}, 'desayuno instructor': {} };
  (bitRows || []).forEach(b => {
    const u = bitUso_(b, M, productos).uso; if (!acc[u]) return;
    const q = b[8]; if (q === '' || q === null || q === undefined || isNaN(Number(q))) return;
    const k = bitKey_(b), side = String(b[5]) === 'Regreso' ? 'reg' : 'sal', o = acc[u][k] = acc[u][k] || { sal: null, reg: null };
    o[side] = (o[side] || 0) + Math.max(0, Number(q));
  });
  const sum = m => Object.keys(m).reduce((a, k) => a + (m[k].reg !== null ? m[k].reg : (m[k].sal || 0)), 0);
  const cli = sum(acc['desayuno cliente']), ins = sum(acc['desayuno instructor']);
  if (cli + ins > 0) return { mxn: cli * num(cfg.desayuno_cliente, 100) + ins * num(cfg.desayuno_instructor, 40), cli: cli, ins: ins, src: 'qty' };
  // round 58: the old checkbox 2027414 "Desayuno" is ticked by default in FareHarbor, so from desayuno_cant_desde it is never read: no quantities = no breakfast
  return { mxn: 0, cli: 0, ins: 0, src: 'none' };
}
/** Pure (round 52): text of Costos salida 'Desayuno detalle' */
function desayunoDetalle_(d) { return d.src === 'qty' ? d.cli + ' cli + ' + d.ins + ' ins' : d.src === 'tick' ? 'tick' : ''; }
/** Pure (round 32): does this departure get the desayuno (after the tour)? The checkbox wins (any tour type); with no checkbox row only sunrise departures default ON. */
function desayunoAplica_(bitRows, M, sunrise, productos) {
  const m = desayunoMarcado_(bitRows, M, productos);
  return m === null ? !!sunrise : m;
}
/** Pure (round 32): departures that take part in the fruit allocation: boat tours (ponton / catamaran / monocasco / hobie) and SUP tours (tipo not 'renta') */
function frutaElegible_(barco, tipo) {
  if (['ponton', 'catamaran', 'monocasco', 'hobie'].indexOf(barco) >= 0) return true;
  return barco === 'sup' && String(tipo || '') !== 'renta';
}

/** People with fruit on a departure: "Salida" qty of the field mapped to product `fru` (decided by product id, not by name) */
function frutaSalida_(bitRows, M, productos) {
  let fr = 0;
  bitRows.forEach(x => { const u = bitUso_(x, M, productos); if (u.uso === 'producto' && u.prod === 'fru' && x[5] === 'Salida') fr += Number(x[8]) || 0; });
  return fr;
}

/** Fruta: each purchase covers [fecha, cubre hasta]; split by "Fruta (personas)" if filled, else by pax. */
function allocateFruta_(compras, salidas) {
  // compras: [{fecha, hasta, total}]; salidas: [{pk, fecha, fruta, pax}]
  const res = {}; const sinSalidas = [];
  compras.forEach(c => {
    const hasta = c.hasta || c.fecha;
    const inRange = salidas.filter(s => s.fecha >= c.fecha && s.fecha <= hasta);
    const withF = inRange.filter(s => s.fruta > 0);
    const base = withF.length ? withF.map(s => [s.pk, s.fruta]) : inRange.filter(s => s.pax > 0).map(s => [s.pk, s.pax]);
    const tot = base.reduce((a, x) => a + x[1], 0);
    if (!tot) { sinSalidas.push(c.fecha); return; }
    base.forEach(([pk, w]) => { res[pk] = (res[pk] || 0) + c.total * w / tot; });
  });
  return { porSalida: res, sinSalidas: sinSalidas };
}

// ----- Sheets side -----
function seedTab_(ss, name, headers, seed) {
  let sh = sheetByName_(ss, name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold');
    sh.setFrozenRows(1);
    if (seed && seed.length) sh.getRange(2, 1, seed.length, headers.length).setValues(seed);
  }
  return sh;
}
function readTab_(ss, name, headers) {
  const pre = GD_PRE_; // round 95: getData's shared part reads its tabs in ONE batchGet (verified tabs only); same rows, copied so callers can mutate them
  if (pre && pre.rows[name] && pre.w[name] === headers.length) return pre.rows[name].map(r => r.slice());
  const sh = sheet_(ss, name, headers);
  if (sh.getLastRow() < 2) return [];
  // a calculated tab written before a column was appended is narrower than `headers` until the next rebuild: read what exists and pad
  const w = Math.min(headers.length, sh.getMaxColumns());
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, w).getValues();
  if (w < headers.length) v.forEach(r => { while (r.length < headers.length) r.push(''); });
  return v;
}
// ---------------- Round 95: getData reads its tabs in ONE batchGet (Advanced Sheets service), verified against getValues ----------------
/** While getData's shared part runs: {rows: {tab: rows}, w: {tab: width}, exists: {tab: true}}. null otherwise (writers and rebuilds never see it). */
var GD_PRE_ = null;
const GDB_VER_ = 'r95';
const GDB_DATE_RE_ = /^(fecha|hora|inicio|fin|creada|creado|registrado|actualizado|calculado|visto|visto primero|vence|subido|cerrado|último evento|semana|semana \(inicio\)|configurado|autorizado|desde|hasta|resuelta|hecha|periodo)$|^fecha[ \/]|\(hora\)$|\(fecha\)$/i;
/** Pure: indexes of the columns that may hold dates / times (getValues returns Date there; the API returns serial numbers) */
function gdbDateCols_(headers) { const o = {}; (headers || []).forEach((h, i) => { if (GDB_DATE_RE_.test(String(h || '').trim())) o[i] = true; }); return o; }
/** Pure: Sheets serial number (days since 1899-12-30, spreadsheet time zone wall clock) → the Date getValues returns (same instant: wall clock in the script time zone, also for time-only 1899 cells) */
function gdbSerialToDate_(n) {
  const days = Math.floor(n), ms = Math.round((n - days) * 86400000);
  const w = new Date(Date.UTC(1899, 11, 30) + days * 86400000 + ms);
  return new Date(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate(), w.getUTCHours(), w.getUTCMinutes(), w.getUTCSeconds(), w.getUTCMilliseconds());
}
/** Pure: 1-based column number → letters */
function gdbColLetter_(n) { let s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
/** Pure: API rows (UNFORMATTED_VALUE + SERIAL_NUMBER) → rows exactly as readTab_ returns them (padded to `w`, serial numbers of date columns → Date) */
function gdbRows_(values, w, dateCols) {
  return (values || []).map(r => { const o = new Array(w); for (let j = 0; j < w; j++) { const v = r && r[j]; o[j] = v === undefined || v === null ? '' : (dateCols[j] && typeof v === 'number' ? gdbSerialToDate_(v) : v); } return o; });
}
/** Pure: the tabs getData's shared part reads, with the width each readTab_ call uses → [{name, w, h}] (h = a headers array of that width) */
function gdbSpecs_() {
  const pad = (h, n) => { const a = h.slice(); while (a.length < n) a.push(''); return a; };
  return [
    ['Salidas', SAL_HEADERS], ['Config', CONFIG_HEADERS], ['Productos', pad(PROD_HEADERS, 13)], ['Compras', COMPRA_HEADERS], ['Ajustes', AJUSTE_HEADERS], ['Bitácora', BIT_HEADERS],
    ['Tours', TOURS_HEADERS.concat(['Barco', TOURS_ESTADO_HDR, TOURS_VISTO_HDR])], ['Estimados', EST_HEADERS], ['Reservas', RES_HEADERS], ['Externos', EXT_HEADERS], [AJS_TAB, AJS_HEADERS],
    ['Tripulación', CREW_HEADERS], ['Eventuales', EV_HEADERS], ['Costos salida', COSTO_HEADERS], ['Revisiones', REV_HEADERS], [RENTAS_TAB, RENTAS_HEADERS], ['Pagos', PAGO_HEADERS],
    ['Resumen semanal', RESUMEN_HEADERS], ['Control días', CTRL_HEADERS], ['Comida empleado', COMIDA_HEADERS], [CONC_TAB, CONC_HEADERS], ['Feedback', FEEDBACK_HEADERS], [CONTEOS_TAB, CONTEOS_HEADERS],
    ['Tarifas', TAR_HEADERS], ['Permisos', PERM_HEADERS], [CT_TAB, CT_HEADERS], [CF_TAB, CF_HEADERS], [ROL_TAB, ROL_HEADERS], [RECURSOS_TAB, RECURSOS_HEADERS], [AFIL_TAB, AFIL_HEADERS],
    [ACT_TAB, ACT_HEADERS], [DOCA_TAB, DOCA_HEADERS], [CORR_TAB, CORR_HEADERS]
  ].map(x => ({ name: x[0], w: x[1].length, h: x[1] }));
}
/** Sheets: one batchGet for the given specs (tabs that exist). → {name: rows}; throws when the service is missing / fails (the caller falls back to per-tab reads). */
function gdbFetch_(ss, specs) {
  if (typeof Sheets === 'undefined' || !Sheets || !Sheets.Spreadsheets) throw new Error('Servicio Sheets no disponible');
  if (!specs.length) return {};
  const res = Sheets.Spreadsheets.Values.batchGet(ss.getId(), {
    ranges: specs.map(s => "'" + s.name.replace(/'/g, "''") + "'!A2:" + gdbColLetter_(s.w)), valueRenderOption: 'UNFORMATTED_VALUE', dateTimeRenderOption: 'SERIAL_NUMBER' });
  const vr = (res && res.valueRanges) || [], out = {};
  if (vr.length !== specs.length) throw new Error('batchGet: respuesta incompleta');
  specs.forEach((s, i) => { out[s.name] = gdbRows_(vr[i].values, s.w, gdbDateCols_(s.h)); });
  return out;
}
/** Pure: first difference between two row sets as text, or '' when equal (Dates compare to the millisecond) */
function gdbDiff_(a, b, h) {
  if (a.length !== b.length) return 'filas ' + a.length + ' vs ' + b.length;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < Math.max(a[i].length, b[i].length); j++) {
    const x = a[i][j], y = b[i][j], dx = x instanceof Date, dy = y instanceof Date;
    if (dx || dy) { if (!(dx && dy && Math.abs(x.getTime() - y.getTime()) <= 1)) return 'fila ' + (i + 2) + ' col ' + (j + 1) + ' (' + ((h || [])[j] || '') + '): ' + (dx ? 'fecha' : typeof x) + ' vs ' + (dy ? 'fecha' : typeof y); continue; }
    if (x !== y) return 'fila ' + (i + 2) + ' col ' + (j + 1) + ' (' + ((h || [])[j] || '') + '): ' + JSON.stringify(x) + ' vs ' + JSON.stringify(y);
  }
  return '';
}
/** Pure: Script Property GD_BATCH (JSON) → {ok: {tab: true}} when this version verified some tabs and the kill switch is off, else null */
function gdbOk_(raw, off) {
  if (off === '1') return null;
  let o; try { o = JSON.parse(raw || ''); } catch (e) { return null; }
  if (!o || o.ver !== GDB_VER_ || !Array.isArray(o.ok) || !o.ok.length) return null;
  const ok = {}; o.ok.forEach(n => { ok[String(n)] = true; });
  return { ok: ok };
}
/** Pure: must the verification run now? (never verified / other version / another Cancún day; a global failure retries after 60 min) */
function gdbDebeVerificar_(raw, today, nowMs) {
  let o; try { o = JSON.parse(raw || ''); } catch (e) { o = null; }
  if (!o || o.ver !== GDB_VER_) return true;
  if (o.err) return !(nowMs - Number(o.atMs || 0) < 3600000);
  return o.day !== today;
}
/** Sheets: the preload for getData's shared part. {rows, w, exists} (rows only for verified tabs); exists = tab names from ONE getSheets() call. null when even that fails. */
function gdbPreload_(ss, nobatch) {
  try {
    const exists = {}; ss.getSheets().forEach(s => { exists[s.getName()] = true; });
    const pre = { rows: {}, w: {}, exists: exists };
    let ok = null;
    if (!nobatch) { try { const p = PropertiesService.getScriptProperties(); ok = gdbOk_(p.getProperty('GD_BATCH'), p.getProperty('GD_BATCH_OFF')); } catch (e) { ok = null; } }
    if (ok) {
      try {
        const specs = gdbSpecs_().filter(s => ok.ok[s.name] && exists[s.name]), got = gdbFetch_(ss, specs);
        specs.forEach(s => { pre.rows[s.name] = got[s.name]; pre.w[s.name] = s.w; });
      } catch (e) { pre.rows = {}; pre.w = {}; } // any problem → the normal per-tab reads
    }
    return pre;
  } catch (e) { return null; }
}
/** Sheets: compares the batch read with getValues for every tab and stores the verified list in GD_BATCH. Tabs that differ stay on the old read. → {ok: [..], bad: {tab: text}} */
function gdbVerify_(ss) {
  const p = PropertiesService.getScriptProperties(), t0 = Date.now(), today = today_();
  const save = o => { try { p.setProperty('GD_BATCH', JSON.stringify(o)); } catch (e) {} }; // speed only: no DATA_VER bump (the data is identical either way)
  let specs, got;
  try {
    const exists = {}; ss.getSheets().forEach(s => { exists[s.getName()] = true; });
    specs = gdbSpecs_().filter(s => exists[s.name]); got = gdbFetch_(ss, specs);
  } catch (e) { const o = { ver: GDB_VER_, ok: [], bad: {}, err: String((e && e.message) || e).slice(0, 200), day: today, atMs: Date.now() }; save(o); return o; }
  const direct = s => { const keep = GD_PRE_; GD_PRE_ = null; try { return readTab_(ss, s.name, s.h); } finally { GD_PRE_ = keep; } };
  const ok = [], bad = {};
  specs.forEach(s => {
    let d = gdbDiff_(got[s.name], direct(s), s.h);
    if (d) { try { const again = gdbFetch_(ss, [s]); d = gdbDiff_(again[s.name], direct(s), s.h); } catch (e) { d = 'error: ' + String((e && e.message) || e).slice(0, 80); } } // data may have changed between the two reads: look again once
    if (d) bad[s.name] = d.slice(0, 160); else ok.push(s.name);
  });
  const o = { ver: GDB_VER_, ok: ok, bad: bad, day: today, atMs: Date.now(), ms: Date.now() - t0 };
  save(o); return o;
}
/** Trigger helper: verifies at most once per Cancún day, only when the run still has time. Never throws. */
function gdbVerificarSiToca_(ss, t0) {
  try {
    const p = PropertiesService.getScriptProperties();
    if (p.getProperty('GD_BATCH_OFF') === '1' || (typeof Sheets === 'undefined')) return { omitido: true };
    if (!gdbDebeVerificar_(p.getProperty('GD_BATCH'), today_(), Date.now())) return { omitido: 'igual' };
    if (t0 && Date.now() - t0 > 100000) return { omitido: 'tiempo' };
    const r = gdbVerify_(ss); return { ok: r.ok.length, bad: Object.keys(r.bad).length };
  } catch (e) { return { omitido: 'error' }; }
}
/** getData: tab exists? (from the single getSheets() of the preload when running inside getData, else a normal lookup) */
function tabHas_(ss, name) { return GD_PRE_ && GD_PRE_.exists ? !!GD_PRE_.exists[name] : !!sheetByName_(ss, name); }
/** Pure: Tours rows → the same map ensureBarco_ returns (BARCO_SEED fills an empty Barco in memory) + whether ensureBarco_ would WRITE (a seeded cell) */
function barcosFromToursRows_(rows) {
  const map = {}; let seed = false;
  rows.forEach(r => { let b = r[6]; if (!b && BARCO_SEED[r[0]]) { b = BARCO_SEED[r[0]]; seed = true; } map[String(r[0])] = norm_(b) || (r[2] === 'renta' ? 'otro' : ''); });
  return { map: map, seed: seed };
}
// Adds column G "Barco" to Tours (once) and fills it from BARCO_SEED where empty
function ensureBarco_(ss) {
  const sh = sheetByName_(ss, 'Tours');
  if (!sh) return {};
  if (sh.getRange(1, 7).getValue() !== 'Barco') sh.getRange(1, 7).setValue('Barco (ponton/catamaran/monocasco/hobie/sup/kayak/otro)').setFontWeight('bold');
  const n = sh.getLastRow() - 1; if (n < 1) return {};
  const vals = sh.getRange(2, 1, n, 7).getValues();
  const map = {};
  let changed = false;
  vals.forEach(r => {
    if (!r[6] && BARCO_SEED[r[0]]) { r[6] = BARCO_SEED[r[0]]; changed = true; }
    map[String(r[0])] = norm_(r[6]) || (r[2] === 'renta' ? 'otro' : '');
  });
  if (changed) sh.getRange(2, 7, n, 1).setValues(vals.map(r => [r[6]]));
  return map;
}
function loadProductos_(ss) {
  return readTab_(seedTab_(ss, 'Productos', PROD_HEADERS, PROD_SEED).getParent(), 'Productos', PROD_HEADERS)
    .filter(r => r[0] && !/^n/i.test(String(r[9])))
    .map(r => ({ id: String(r[0]), nombre: r[1], grupo: r[2], unidad: r[3], stock: /^s/i.test(String(r[5])), min: Number(r[6]) || 0,
      campo: r[7], costo: r[8] === '' ? null : Number(r[8]) }));
}

/**
 * Entry point of the 15-min trigger (and the menu). If a mapping changed (or a webhook couldn't derive its data),
 * REBUILD_PENDING is set: then everything is rebuilt from Raw instead (rebuildAll → rebuildFinanzas_).
 * The app's own writes call rebuildFinanzas_ directly so a purchase never waits for a full rebuild.
 */
var RUN_T0_ = 0; // start of the current rebuildFinanzas run (time guard)
/** Cheap checks and one-time migrations (run by the trigger and by recalcular). → true when the mapping tabs were just seeded. */
/** Pure: the bookkeeping properties a migration / version check changes when it does something (guards MIG_*, rule version, pending flag + generation) → comparable text */
function prepSnap_(props) {
  props = props || {};
  return Object.keys(props).filter(k => /^(MIG_|BITACORA_RULE_V$|REBUILD_PENDING$|PENDING_GEN$)/.test(k)).sort().map(k => k + '=' + props[k]).join('|');
}
var PREP_LIMIT_MS = 90000; // round 78: migrations / the Monday file import are skipped (they retry on the next run: all are guarded and idempotent) once the run has used this long
/** Pure-ish: has this run already used its prep time? (RUN_T0_ = 0 outside a trigger / recalcular run → never) */
function prepAgotado_() { return !!RUN_T0_ && Date.now() - RUN_T0_ > PREP_LIMIT_MS; }
function rebuildPrep_(ss) {
  let snap0 = ''; try { snap0 = prepSnap_(PropertiesService.getScriptProperties().getProperties()); } catch (e0) {}
  bc_('prep ensureMapeos_');
  const seeded = ensureMapeos_(ss);
  bc_('prep reglas');
  try { // bitácora rule v2 (all items except rentals) + 'Sin recurso asignado': recompute Salidas once
    const props = PropertiesService.getScriptProperties();
    if (bitacoraRuleStale_(props.getProperty('BITACORA_RULE_V'))) { try { markBitacoraSi_(ss); } catch (e) { logError_(ss, 'markBitacoraSi', e, ''); } setRebuildPending_(); props.setProperty('BITACORA_RULE_V', BITACORA_RULE_V); }
  } catch (e) {}
  try { // Salidas created by an older version (fewer columns): recompute everything from Raw once
    const sal = sheetByName_(ss, 'Salidas');
    if (sal && sal.getLastRow() >= 1 && salHeaderStale_(sal.getRange(1, 1, 1, SAL_HEADERS.length).getValues()[0])) setRebuildPending_();
    const rsv = sheetByName_(ss, 'Reservas');
    if (rsv && rsv.getLastRow() >= 1 && rsv.getMaxColumns() >= RES_HEADERS.length && resHeaderStale_(rsv.getRange(1, 1, 1, RES_HEADERS.length).getValues()[0])) setRebuildPending_();
    else if (rsv && rsv.getMaxColumns() < RES_HEADERS.length) setRebuildPending_();
  } catch (e) {}
  let staffCh = false;
  bc_('prep ensureStaffMeals_');
  try { staffCh = ensureStaffMeals_(ss) === true; } catch (e) { logError_(ss, 'ensureStaffMeals_', e, ''); }
  bc_('prep migrateCafeProducto20261130_'); try { if (!prepAgotado_()) migrateCafeProducto20261130_(ss); } catch (e) { logError_(ss, 'migrateCafeProducto20261130_', e, ''); } // round 37: Productos 'caf' (café, stock) when missing
  bc_('prep migrateCafeUnidad20261202_'); try { if (!prepAgotado_()) migrateCafeUnidad20261202_(ss); } catch (e) { logError_(ss, 'migrateCafeUnidad20261202_', e, ''); } // round 39: Productos 'caf' unit → kg (after the round 37 row exists)
  bc_('prep migrateMantProducto20261201_'); try { if (!prepAgotado_()) migrateMantProducto20261201_(ss); } catch (e) { logError_(ss, 'migrateMantProducto20261201_', e, ''); } // round 38: Productos 'mnt' (mantenimiento, no stock) when missing
  bc_('prep migrateTrasladoCampos20261126_'); try { if (!prepAgotado_()) migrateTrasladoCampos20261126_(ss); } catch (e) { logError_(ss, 'migrateTrasladoCampos20261126_', e, ''); } // round 21: Campos 2026466/2026467 → 'traslado'
  bc_('prep migrateTrasladoTarifas20261126_'); try { if (!prepAgotado_()) migrateTrasladoTarifas20261126_(ss); } catch (e) { logError_(ss, 'migrateTrasladoTarifas20261126_', e, ''); } // round 21: Tarifas traslado·barco rows
  bc_('prep migratePersonasPrivado20261127_'); try { if (!prepAgotado_()) migratePersonasPrivado20261127_(ss); } catch (e) { logError_(ss, 'migratePersonasPrivado20261127_', e, ''); } // round 26: Campos 1939722/1939723 → 'personas'
  bc_('prep cabecerasR145_'); try { if (!prepAgotado_() && typeof cabecerasR145_ === 'function') cabecerasR145_(ss); } catch (e) { logError_(ss, 'cabecerasR145_', e, ''); }
  bc_('prep migrateArceoTarifas20261211_'); try { if (!prepAgotado_()) migrateArceoTarifas20261211_(ss); } catch (e) { logError_(ss, 'migrateArceoTarifas20261211_', e, ''); } // round 74: Ignacio Arceo Tarifas rows
  bc_('prep migrateTarifasR84_'); try { if (!prepAgotado_()) migrateTarifasR84_(ss); } catch (e) { logError_(ss, 'migrateTarifasR84_', e, ''); } // round 84: Tarifas cleanup (marinero·hobie row, Arceo catch-all = 0)
  bc_('prep migrateTarifas4h20261202_'); try { if (!prepAgotado_()) migrateTarifas4h20261202_(ss); } catch (e) { logError_(ss, 'migrateTarifas4h20261202_', e, ''); } // round 43: Tarifas base 4 h rows
  bc_('prep migrateConteoInicial20261201_'); try { if (!prepAgotado_()) migrateConteoInicial20261201_(ss); } catch (e) { logError_(ss, 'migrateConteoInicial20261201_', e, ''); } // round 47: opening stock count (Jesús' 5 purchases)
  bc_('prep migrateTransporteCampo20261204_'); try { if (!prepAgotado_()) migrateTransporteCampo20261204_(ss); } catch (e) { logError_(ss, 'migrateTransporteCampo20261204_', e, ''); } // round 49: Campos 1984206 → 'transporte'
  bc_('prep migrateCamposR58_'); try { if (!prepAgotado_()) migrateCamposR58_(ss); } catch (e) { logError_(ss, 'migrateCamposR58_', e, ''); }
  bc_('prep migrateCamposR85_'); try { if (!prepAgotado_()) migrateCamposR85_(ss); } catch (e) { logError_(ss, 'migrateCamposR85_', e, ''); }
  bc_('prep migrateAfiliadosFH20261206_'); try { if (!prepAgotado_()) migrateAfiliadosFH20261206_(ss); } catch (e) { logError_(ss, 'migrateAfiliadosFH20261206_', e, ''); } // round 60: affiliate types from FareHarbor // round 58: 2030239 / 2030240 desayuno, 2030238 café
  bc_('prep migratePagoSemana20261207_'); try { if (!prepAgotado_()) migratePagoSemana20261207_(ss); } catch (e) { logError_(ss, 'migratePagoSemana20261207_', e, ''); } // round 63: semana_pago → lunes
  bc_('prep migratePagoSemana20261218_'); try { if (!prepAgotado_()) migratePagoSemana20261218_(ss); } catch (e) { logError_(ss, 'migratePagoSemana20261218_', e, ''); } // round 100: semana_pago + semana_inicio → lunes
  bc_('prep migrateCafeGramos20261207_'); try { if (!prepAgotado_()) migrateCafeGramos20261207_(ss); } catch (e) { logError_(ss, 'migrateCafeGramos20261207_', e, ''); } // round 63: cafe_gramos_salida → 250
  bc_('prep migrateRamonaTramos20261217_'); try { if (!prepAgotado_()) migrateRamonaTramos20261217_(ss); } catch (e) { logError_(ss, 'migrateRamonaTramos20261217_', e, ''); } // round 84c: La Ramona tramos
  bc_('prep migrateConceptoBarraYak20261207_'); try { if (!prepAgotado_()) migrateConceptoBarraYak20261207_(ss); } catch (e) { logError_(ss, 'migrateConceptoBarraYak20261207_', e, ''); } // round 63: Conceptos 'Consumo barra Yak'
  bc_('prep migrateActivosSeed20261211_'); try { if (!prepAgotado_()) migrateActivosSeed20261211_(ss); } catch (e) { logError_(ss, 'migrateActivosSeed20261211_', e, ''); } // round 75: Activos import from Monday
  bc_('prep migrateActivosArchivos20261211_'); try { if (!prepAgotado_()) migrateActivosArchivos20261211_(ss); } catch (e) { logError_(ss, 'migrateActivosArchivos20261211_', e, ''); } // round 76: Monday files → Drive (time-boxed 60 s, resumes next run)
  bc_('prep migrateActivosIdent20261212_'); try { if (!prepAgotado_()) migrateActivosIdent20261212_(ss); } catch (e) { logError_(ss, 'migrateActivosIdent20261212_', e, ''); } // round 77: Activos placa / VIN / matrícula / motores (constant empty until approved)
  bc_('prep migratePreventivoSeed20261218_'); try { if (!prepAgotado_()) migratePreventivoSeed20261218_(ss); } catch (e) { logError_(ss, 'migratePreventivoSeed20261218_', e, ''); } // round 101: Servicio de motor cada 100 h on every boat
  bc_('prep migratePreventivoR130_'); try { if (!prepAgotado_()) migratePreventivoR130_(ss); } catch (e) { logError_(ss, 'migratePreventivoR130_', e, ''); } // round 130: the owner's plan, one task per row
  bc_('prep migrateFhLectorTrigger_'); try { if (!prepAgotado_() && typeof migrateFhLectorTrigger_ === 'function') migrateFhLectorTrigger_(ss); } catch (e) { logError_(ss, 'migrateFhLectorTrigger_', e, ''); } // round 107: hourly FareHarbor read trigger (only once FH_READER_URL is set)
  bc_('prep migrateReviewsHistoria20261223_'); try { if (!prepAgotado_() && typeof migrateReviewsHistoria20261223_ === 'function') migrateReviewsHistoria20261223_(ss); } catch (e) { logError_(ss, 'migrateReviewsHistoria20261223_', e, ''); } // round 136: one-time import of the review history (waits for the Drive file)
  bc_('prep migrateTriggerRapido20261217_'); try { if (!prepAgotado_()) migrateTriggerRapido20261217_(ss); } catch (e) { logError_(ss, 'migrateTriggerRapido20261217_', e, ''); } // round 84: 1-minute trigger finRapido
  bc_('prep migratePuestosR86_'); try { if (!prepAgotado_()) migratePuestosR86_(ss); } catch (e) { logError_(ss, 'migratePuestosR86_', e, ''); } // round 86: Puesto / Reporta a of the first users
  bc_('prep migratePermisosR94_'); try { if (!prepAgotado_()) migratePermisosR94_(ss); } catch (e) { logError_(ss, 'migratePermisosR94_', e, ''); } // round 94: Permisos per puesto
  bc_('prep migrateRolesR88_'); try { if (!prepAgotado_()) migrateRolesR88_(ss); } catch (e) { logError_(ss, 'migrateRolesR88_', e, ''); } // round 88: ONE role per user (Puesto) + derived Rol cell
  bc_('prep migrateTareasSeedR86_'); try { if (!prepAgotado_()) migrateTareasSeedR86_(ss); } catch (e) { logError_(ss, 'migrateTareasSeedR86_', e, ''); } // round 86: seed responsabilidades (Jesús)
  bc_('prep migrateTareasR111_'); try { if (!prepAgotado_() && typeof migrateTareasR111_ === 'function') migrateTareasR111_(ss); } catch (e) { logError_(ss, 'migrateTareasR111_', e, ''); } // round 111: Auto kind of the seeded responsibilities
  bc_('prep migrateHoraExtra20261126_'); try { if (!prepAgotado_()) migrateHoraExtra20261126_(ss); } catch (e) { logError_(ss, 'migrateHoraExtra20261126_', e, ''); } // round 20: Campos 2021180 → 'hora extra' (sets REBUILD_PENDING when it changes)
  // round 51: seeds / migrations / header repairs may have written tabs that getData reads. Round 54: only when this run really did something (a bump every 15 min made the cache — and its warm-up — useless)
  let snap1 = snap0; try { snap1 = prepSnap_(PropertiesService.getScriptProperties().getProperties()); } catch (e1) {}
  if (seeded || staffCh || snap1 !== snap0) bumpDataVer_();
  return seeded;
}
// ---- Round 46b: tab "Sistema" = readable copy of the status Script Properties (timings, last runs). Written at the start of every 15-min run. ----
const SISTEMA_TAB = 'Sistema', SISTEMA_HEADERS = ['Clave', 'Valor', 'Actualizado'];
const SISTEMA_KEYS = ['LAST_RUN', 'LAST_FIN', 'LAST_FULL', 'REBUILD_PENDING', 'PENDING_SINCE', 'FIN_DIRTY', 'BITACORA_RULE_V', 'T_GETDATA', 'T_FIN', 'T_FULL', 'T_POST', 'T_RECALC', 'T_SIZE', 'T_GD_STEPS', 'T_GD_MISS', 'T_STOCKREP', 'DATA_VER', 'MAP_VER', 'T_WARM', 'WARM_VER', 'REBUILD_PHASE', 'PENDING_GEN', 'REBUILD_GEN', 'PREWARM_TRIES', 'PREWARM_MS', 'PREWARM_PROG', 'ERR_TEMP_PEND', 'T_FIN_STEPS', 'FIN_PHASE', 'FIN_GEN', 'FIN_ACC', 'RUN_BC', 'RUN_KILLED', 'FIN_AV_Q', 'T_RAPIDO', 'MIG_R84_TRG', 'RAPIDO_DIA', 'FHL_ULTIMA', 'FHM_ULT', 'FHM_CONTEO', 'FHM_NETO', 'MIG_R107_FHTRG', 'T_REPMES', 'GD_BATCH', 'GD_BATCH_OFF', 'WARM_AT', 'BK_ULT'];
/** Pure: properties → rows [Clave, Valor, Actualizado] (missing keys → ''). */
function sistemaRows_(props, nowTxt) {
  props = props || {};
  return SISTEMA_KEYS.map(k => [k, props[k] === undefined || props[k] === null ? '' : String(props[k]), nowTxt]);
}
function sistemaTab_(ss) {
  try {
    const sh = sheet_(ss, SISTEMA_TAB, SISTEMA_HEADERS);
    const rows = sistemaRows_(PropertiesService.getScriptProperties().getProperties(), Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'));
    const rng = sh.getRange(2, 1, rows.length, SISTEMA_HEADERS.length);
    rng.setNumberFormat('@'); rng.setValues(rows);
  } catch (e) {}
}

/** Pure: is this error one of Google's transient service failures (the next 15-min run simply retries)? */
function esErrorTemporal_(err) {
  const m = String((err && err.message) || err || '');
  return /Service Spreadsheets failed|Service (Spreadsheets|Drive|Properties|Cache|Lock)\b[^]*\b(failed|timed out|unavailable)|Service error: (Spreadsheets|Drive)|Service timed out|Server error occurred|We.re sorry, a server error|Internal error encountered|temporarily unavailable|Too many simultaneous invocations/i.test(m);
}
const ERROR_TEMPORAL_TXT = 'Error temporal de Google (se reintenta)';

// ---- Round 79: breadcrumbs of the 15-min trigger run. A run killed by Google ("Exceeded maximum execution time") writes nothing at its end, so every stage boundary stores
// Script Property RUN_BC = {run, at, step, ms}; the NEXT run finds a RUN_BC whose step is not 'fin' / 'err' / 'temporal' and reports where it was cut. Invisible to users, never changes data or logic, never throws. ----
var RUN_BC_ID_ = '';   // ISO start of the current run ('' = breadcrumbs off: recalcular, tests, menu runs)
var RUN_BC_T0_ = 0, RUN_BC_LAST_ = 0, RUN_BC_D_ = [];
const RUN_BC_ENDS_ = { fin: 1, err: 1, temporal: 1 };
const RUN_KILLED_MAX = 10;
/** Pure: previous RUN_BC text → the killed-run record, or null when the previous run ended normally / there is none / it cannot be read */
function bcKilled_(prevTxt) {
  try {
    if (!prevTxt) return null;
    const o = JSON.parse(prevTxt);
    if (!o || !o.step || RUN_BC_ENDS_[o.step]) return null;
    return { run: o.run || '', at: o.at || '', step: String(o.step), ms: Number(o.ms) || 0 };
  } catch (e) { return null; }
}
/** Pure: Errores text of a killed run */
function bcKilledTxt_(k) {
  let t = String(k.run || '');
  try { if (k.run) t = Utilities.formatDate(new Date(k.run), TZ, 'yyyy-MM-dd HH:mm'); } catch (e) {}
  return "Cortado por Google en '" + k.step + "' a los " + Math.round((k.ms || 0) / 1000) + ' s (run ' + t + ')';
}
/** Pure: RUN_KILLED text + new record → JSON array text, last RUN_KILLED_MAX */
function bcKilledList_(prevTxt, rec) {
  let a = []; try { a = JSON.parse(prevTxt || '[]'); if (!Array.isArray(a)) a = []; } catch (e) { a = []; }
  a.push(rec);
  return JSON.stringify(a.slice(-RUN_KILLED_MAX));
}
/** Start of a trigger run: report the previous run when it was killed, then begin the new breadcrumb trail. Never throws. */
function bcStart_() {
  try {
    RUN_BC_T0_ = Date.now(); RUN_BC_LAST_ = RUN_BC_T0_; RUN_BC_D_ = [];
    const p = PropertiesService.getScriptProperties();
    const k = bcKilled_(p.getProperty('RUN_BC'));
    RUN_BC_ID_ = new Date(RUN_BC_T0_).toISOString();
    if (k) {
      try { p.setProperty('RUN_KILLED', bcKilledList_(p.getProperty('RUN_KILLED'), k)); } catch (e1) {}
      try { logError_(SpreadsheetApp.getActiveSpreadsheet(), 'rebuildFinanzas', bcKilledTxt_(k), ''); } catch (e2) {}
    }
    try { // round 92: a transient error of the previous run that could not be written to Errores then (service down)
      const pend = p.getProperty('ERR_TEMP_PEND');
      if (pend) { p.deleteProperty('ERR_TEMP_PEND'); logError_(SpreadsheetApp.getActiveSpreadsheet(), 'rebuildFinanzas', pend, ''); }
    } catch (e3) {}
    bc_('start');
  } catch (e) { RUN_BC_ID_ = RUN_BC_ID_ || ''; }
}
/** One breadcrumb (one setProperty). 'fin' also stores total and the slowest stage. Never throws. */
function bc_(step) {
  try {
    if (!RUN_BC_ID_) return;
    const now = Date.now(), base = RUN_T0_ || RUN_BC_T0_, ms = now - base;
    RUN_BC_D_.push([String(step), now - RUN_BC_LAST_]); RUN_BC_LAST_ = now;
    const o = { run: RUN_BC_ID_, at: new Date(now).toISOString(), step: String(step), ms: ms };
    if (step === 'fin') {
      o.total = ms;
      let slow = ['', 0]; RUN_BC_D_.forEach(d => { if (d[1] > slow[1]) slow = d; });
      o.slow = slow;
    }
    PropertiesService.getScriptProperties().setProperty('RUN_BC', JSON.stringify(o));
  } catch (e) {}
}
/** Round 92: logs a transient Google error in Errores WITHOUT leaving a queued write behind when the Spreadsheet service itself is the one failing. A queued appendRow is flushed by Apps Script after the
 *  function returns; if the service is still down that implicit flush throws outside every try/catch (failure e-mail, and the row is never written). So: a cheap synchronous probe first; when it fails the
 *  text goes to Script Property ERR_TEMP_PEND (immediate write) and bcStart_ writes the Errores row at the start of the next run. Never throws. */
function errTempRegistrar_(txt) {
  let vivo = false;
  try { SpreadsheetApp.getActiveSpreadsheet().getSheets(); vivo = true; } catch (e) {}
  if (vivo) { try { logError_(SpreadsheetApp.getActiveSpreadsheet(), 'rebuildFinanzas', txt, ''); return 'fila'; } catch (e2) {} }
  try { PropertiesService.getScriptProperties().setProperty('ERR_TEMP_PEND', String(txt).slice(0, 300)); } catch (e3) {}
  return 'propiedad';
}
/** Entry point of the 15-min trigger: a transient Google error is logged ONCE in Errores and the run simply ends (the checkpoint / pending flags are untouched, the next run retries). Anything else is re-thrown as before. */
function rebuildFinanzas() {
  if (esNoche_(Date.now())) return { noche: true }; // round 104: paused at night (nothing read or written); webhooks still land in Raw and the 06:00 run processes them
  let r;
  bcStart_(); // round 79: breadcrumbs (detects a previous run killed by Google); never throws
  try { r = rebuildFinanzasCuerpo_(); SpreadsheetApp.flush(); } // round 65: flush pending writes INSIDE the try, so a Google timeout while saving is caught here and not at the end of the execution (failure e-mail)
  catch (err) {
    if (!esErrorTemporal_(err)) { bc_('err'); throw err; }
    bc_('temporal');
    errTempRegistrar_(ERROR_TEMPORAL_TXT + ': ' + String((err && err.message) || err).slice(0, 200)); // round 92: Errores row only when the Spreadsheet service answers (else Script Property, written next run)
    try { SpreadsheetApp.flush(); } catch (e3) {} // round 69: the Errores row is a queued write; flush it HERE (guarded) so Apps Script has nothing left to flush after the function returns
    return { temporal: true };
  }
  bc_('ok flush');
  if (!(r && (r.aplazado || r.temporal || r.parcial))) {
    bc_('gdbVerify'); try { gdbVerificarSiToca_(SpreadsheetApp.getActiveSpreadsheet(), RUN_T0_); } catch (eV) {} bc_('ok gdbVerify'); // round 95: once per Cancún day (batch read vs getValues), BEFORE the warm-up so it already uses the verified tabs
    bc_('respaldo'); try { if (typeof respaldoTick_ === 'function') respaldoTick_(SpreadsheetApp.getActiveSpreadsheet(), RUN_T0_, Date.now()); } catch (eR) {} bc_('ok respaldo'); // round 145: one copy of the DB per day
    bc_('gdWarm'); try { gdWarm_(SpreadsheetApp.getActiveSpreadsheet(), RUN_T0_); } catch (eW) {} bc_('ok gdWarm');
  }
  bc_('flush final');
  try { SpreadsheetApp.flush(); } catch (eF) { try { logError_(SpreadsheetApp.getActiveSpreadsheet(), 'rebuildFinanzas', ERROR_TEMPORAL_TXT + ' (flush final): ' + String((eF && eF.message) || eF).slice(0, 200), ''); SpreadsheetApp.flush(); } catch (eG) {} if (!esErrorTemporal_(eF)) { /* nothing is written after this point */ } } // round 69: last action; never throws // round 65 // round 54: leave a warm getData cache for the first open
  bc_('fin'); // round 79: only a Script Property write (immediate, nothing queued)
  return r;
}
function rebuildFinanzasCuerpo_() {
  RUN_T0_ = Date.now();
  recProp_('LAST_RUN'); bc_('LAST_RUN');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  sistemaTab_(ss); // round 46b: copy of the timings / recalculation status into tab Sistema (readable from the sheet); never throws
  bc_('ok sistemaTab_'); bc_('rebuildPrep_');
  const seeded = rebuildPrep_(ss);
  bc_('ok rebuildPrep_');
  const fullRebuild = seeded || isRebuildPending_();
  // Beneficios de Afiliados: sales from Raw. Skipped in a run that does a full rebuild (it catches up next run) to stay inside the 6-min limit.
  if (!fullRebuild) { bc_('vdSyncTick_'); try { if (typeof vdSyncTick_ === 'function') vdSyncTick_(ss, 50000); } catch (e) { logError_(ss, 'vdSyncTick_', e, ''); } bc_('ok vdSyncTick_'); }
  // round 136: reviews intake (e-mails, Apify), same condition; its own 40 s cap
  if (!fullRebuild) { bc_('reviewsTick_'); try { if (typeof reviewsTick_ === 'function') reviewsTick_(ss, 40000); } catch (e) { logError_(ss, 'reviewsTick_', e, ''); } bc_('ok reviewsTick_'); }
  if (seeded || isRebuildPending_()) {
    const enCurso = rebuildEnCurso_();
    if (!enCurso && Date.now() - RUN_T0_ > 60000) { setRebuildPending_(); return { aplazado: true }; } // too late in this run: the next trigger starts it fresh
    const lock = LockService.getScriptLock();
    const had = lock.hasLock();
    if (had || lock.tryLock(20000)) {
      try {
        const r = rebuildAll({ fases: true }); // round 54: phased with a checkpoint; REBUILD_PENDING is cleared by the last phase only
        if (r && r.completo && Date.now() - RUN_T0_ < 150000) { bc_('reviewsTick_'); try { if (typeof reviewsTick_ === 'function') reviewsTick_(ss, 40000); } catch (eR) { logError_(ss, 'reviewsTick_', eR, ''); } bc_('ok reviewsTick_'); } // round 142: on days with many full rebuilds the reviews waited for hours
        return r && r.completo ? { reconstruido: true } : { reconstruido: false, parcial: true, fase: r ? r.fase : 0 };
      } finally { if (!had) { try { lock.releaseLock(); } catch (e) {} } }
    }
    setRebuildPending_(); // couldn't get the lock: try again next time
  }
  try { // round 43: nothing changed since the last finance run → skip the expensive part (migrations and checks above still ran)
    const all = PropertiesService.getScriptProperties().getProperties();
    // round 78: a half cycle ALWAYS continues (new FIN_DIRTY / webhooks never restart it); FIN_DIRTY is cleared when a NEW cycle starts (finCiclo_), so a webhook arriving meanwhile triggers another cycle afterwards
    if (!finEnCurso_(all) && !finDebeCorrer_(all, Date.now())) return { omitido: true };
  } catch (e) {}
  bc_('finCiclo_');
  const rf = rebuildFinanzas_({ ciclo: true, t0: RUN_T0_ });
  bc_('ok finCiclo_');
  return rf && rf.parcial ? { parcial: true, pieza: rf.pieza } : rf;
}
/** A phased rebuild is half done (checkpoint saved and still pending)? */
function rebuildEnCurso_() {
  try { const o = PropertiesService.getScriptProperties().getProperties(); const n = Number(o.REBUILD_PHASE); return o.REBUILD_PENDING === '1' && (n === 2 || n === 3); } catch (e) { return false; }
}

/** Round 61: step recorder for rebuildFinanzas_. fm(name) marks the time since the previous mark; fm(null) stores {at,total,steps} in Script Property T_FIN_STEPS. Never throws.
 *  Round 78: optional prev (steps of earlier pieces of the same cycle), acc0 (ms of those pieces), cyc (cycle id) and prefix ('p2 ') so the record covers the whole cycle. */
function finMarks_(t0, prev, acc0, cyc, prefix) {
  let last = t0; const steps = [];
  return function (name) {
    try {
      const now = Date.now();
      if (name === null) { const o = { at: new Date().toISOString(), total: (acc0 || 0) + now - t0, steps: (prev || []).concat(steps) }; if (cyc) o.cyc = cyc; PropertiesService.getScriptProperties().setProperty('T_FIN_STEPS', JSON.stringify(o)); return; }
      steps.push([(prefix || '') + String(name), now - last]); last = now; bc_('ok ' + (prefix || '') + String(name));
    } catch (e) {}
  };
}

// ---- Round 78: finanzas in resumable PIECES (like the Round 54 phases of rebuildAll) ----
// Why: on slow Google days one run doing finanzas (+ prep migrations + a full-rebuild phase + warm-up) passed the 6-min limit ("Exceeded maximum execution time").
// A CYCLE = piece 1 (pay: Eventuales, Resumen semanal, Externos) → piece 2 (tour costs: Costos salida + the Estimados weekly close) → piece 3 (Stock + Control días).
// Each piece reads its inputs from the source tabs (and piece 3 re-reads Estimados, written by piece 2) and writes ITS tabs in one go; nothing stops inside a piece.
// Checkpoint in Script Properties: FIN_PHASE (next piece 1..3; set when the cycle starts, absent = no cycle), FIN_GEN (cycle id), FIN_ACC (ms so far → T_FIN).
// A cycle always finishes (new FIN_DIRTY / webhooks never restart it); a FIN_DIRTY set meanwhile triggers ANOTHER cycle afterwards (finDebeCorrer_).
var FIN_BUDGET_MS = 240000;                       // a piece only starts while the run has used less than this minus its reserve
var FIN_RESERVE_MS = { 1: 0, 2: 120000, 3: 90000 }; // round 80 (was 90 s / 60 s): piece 2 (costs, heaviest) only starts in a run that has used < 120 s; piece 3 only when < 150 s; the first piece of a run always starts
/** Pure: checkpoint → {pieza (next piece), gen, nuevo (no cycle in progress)} */
function finEstado_(props) {
  props = props || {};
  const n = Number(props.FIN_PHASE);
  if (n >= 1 && n <= 3) return { pieza: n, gen: String(props.FIN_GEN || ''), nuevo: false };
  return { pieza: 1, gen: '', nuevo: true };
}
/** Pure: may piece `pieza` start now? The first piece of a run always starts. */
function finPuedeIniciar_(pieza, elapsedMs, primeraDeLaCorrida) {
  if (primeraDeLaCorrida) return true;
  return elapsedMs < FIN_BUDGET_MS - (FIN_RESERVE_MS[pieza] || 0);
}
/** Pure: is a finanzas cycle half done? (getData flag, gate of cerrarReporte / markPaid) */
function finEnCurso_(props) { props = props || {}; const n = Number(props.FIN_PHASE); return n >= 1 && n <= 3; }
function finLimpiarCiclo_() { try { const p = PropertiesService.getScriptProperties(); p.deleteProperty('FIN_PHASE'); p.deleteProperty('FIN_GEN'); p.deleteProperty('FIN_ACC'); } catch (e) {} }
/** End of a complete cycle / one-shot: bookkeeping (LAST_FIN, T_FIN = whole cycle, FIN_AT) + DATA_VER. */
function finCierre_(today, ms) {
  try { const pp = PropertiesService.getScriptProperties(); pp.setProperty('LAST_FIN', new Date().toISOString()); pp.setProperty('LAST_FIN_DAY', today); } catch (e) {} // round 43
  tiempoRec_('T_FIN', ms); // round 46 (round 78: total of the cycle, all pieces)
  try { PropertiesService.getScriptProperties().setProperty('FIN_AT', String(Date.now())); } catch (e) {} // getData compares Salidas 'Actualizado' with this (stale flag)
  bumpDataVer_(); // round 51: after every finance write (tabs + FIN_AT), so a reader that sees the new version sees the new data
}
/** Runs (or resumes) a finanzas cycle: pieces while the run has time. → {completo:true, eventuales, costos, stock} | {completo:false, parcial:true, pieza (next)}. opts: t0 (run start), primera (default true), forzar. */
function finCiclo_(opts) {
  opts = opts || {};
  const p = PropertiesService.getScriptProperties();
  const t0 = opts.t0 || RUN_T0_ || Date.now();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const est = finEstado_(p.getProperties());
  let gen = est.gen;
  if (est.nuevo) {
    gen = String(Date.now()) + '.' + Math.floor(Math.random() * 1e6);
    p.setProperties({ FIN_GEN: gen, FIN_ACC: '0', FIN_PHASE: '1' }); // checkpoint BEFORE piece 1: a crash inside it is retried by the next run
    p.deleteProperty('FIN_DIRTY'); // cleared at the START of a cycle: a webhook arriving meanwhile sets it again → another cycle afterwards
  }
  let pieza = est.pieza, primera = opts.primera !== false, acc = Number(p.getProperty('FIN_ACC') || 0), res = {}, today = '';
  while (pieza <= 3) {
    if (!finPuedeIniciar_(pieza, Date.now() - t0, primera)) break;
    primera = false;
    const tP = Date.now();
    bc_('p' + pieza + ' start');
    const r = finPieza_(ss, Object.assign({}, opts, { pieza: pieza, gen: gen, acc: acc }));
    bc_('p' + pieza + ' end');
    Object.assign(res, r); if (r && r.today) today = r.today;
    acc += Date.now() - tP;
    pieza++;
    bumpDataVer_(); // each piece wrote tabs that getData reads
    if (pieza <= 3) p.setProperties({ FIN_PHASE: String(pieza), FIN_ACC: String(acc) }); else p.setProperty('FIN_ACC', String(acc));
  }
  if (pieza <= 3) return { completo: false, parcial: true, pieza: pieza };
  finCierre_(today || Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), acc);
  finLimpiarCiclo_();
  delete res.today;
  return Object.assign({ completo: true }, res);
}
/** Finanzas. Without opts.ciclo = the one-shot (all pieces, then bookkeeping; also supersedes a half cycle). opts.ciclo = run / resume the pieced cycle (see above). opts.forzar = week (Monday) whose Estimados close is forced. */
function rebuildFinanzas_(opts) {
  if (opts && opts.ciclo) return finCiclo_(opts);
  const r = finPieza_(SpreadsheetApp.getActiveSpreadsheet(), Object.assign({}, opts || {}, { pieza: 0 })); delete r.today; return r;
}

/** One piece (opts.pieza 1 pay · 2 tour costs · 3 stock + Control días) or, with pieza 0, everything in one go (byte-identical to the pre-Round-78 function). */
function finPieza_(ss, opts) {
  const P = (opts && opts.pieza) || 0, w1 = P === 0 || P === 1, w2 = P === 0 || P === 2;
  // round 84: opts.rapido = [availability pks] → same computation as the one-shot, but only those departures' rows are REPLACED in Costos salida / Eventuales / Externos (no Stock, Resumen, Control días, no weekly close)
  const R = opts && Array.isArray(opts.rapido) ? opts.rapido.reduce((o, k) => { o[String(k)] = true; return o; }, {}) : null;
  const w3 = (P === 0 || P === 3) && !R;
  const tFin0 = Date.now(); // round 46
  let prevSteps = [];
  if (P > 1) { try { const o = JSON.parse(PropertiesService.getScriptProperties().getProperty('T_FIN_STEPS') || 'null'); if (o && o.cyc && o.cyc === opts.gen) prevSteps = o.steps || []; } catch (eP) {} }
  const fm = finMarks_(tFin0, prevSteps, P ? (opts.acc || 0) : 0, P ? opts.gen : '', P ? 'p' + P + ' ' : ''); // round 61: step timings → Script Property T_FIN_STEPS (Sistema tab); round 78: whole cycle
  const M = loadMapeos_(ss);
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  // round 80: every tab / config is read ONCE per piece, and only what the piece uses (piece 1 = pay: no Productos / Compras / Ajustes / Tours cache; piece 3 = stock: no Tarifas / Tripulación / rentas)
  const needCosts = P !== 1, needPay = P !== 3;
  const productos = needCosts ? loadProductos_(ss) : [];
  const rules = needPay ? readTab_(seedTab_(ss, 'Tarifas', TAR_HEADERS, TAR_SEED).getParent(), 'Tarifas', TAR_HEADERS).filter(r => r[0] !== '') : [];
  const barcos = ensureBarco_(ss);
  const compras = needCosts ? readTab_(ss, 'Compras', COMPRA_HEADERS).filter(r => r[0] !== '' && !/anul/i.test(String(r[10]))) : [];
  const ajustes = needCosts ? readTab_(ss, 'Ajustes', AJUSTE_HEADERS).filter(r => r[1] !== '') : [];
  sheet_(ss, 'Comida empleado', COMIDA_HEADERS);
  const pagos = readTab_(ss, 'Pagos', PAGO_HEADERS).filter(r => r[1] !== '');
  const cfgG = readConfig_(ss); // ONE Config read for the whole piece (was 2)
  const payDow = payDow_(cfgG); // pay week start day (Config semana_pago)
  const salidas = readTab_(ss, 'Salidas', SAL_HEADERS).filter(r => r[0] !== '');
  const crew = needPay ? readTab_(ss, 'Tripulación', CREW_HEADERS) : [];
  const bit = readTab_(ss, 'Bitácora', BIT_HEADERS);
  const ajs = ajustesActivos_(readTab_(ss, AJS_TAB, AJS_HEADERS)); // round 20: manual pay adjustments / extra costs (not annulled)
  const ajBy = ajustesPorSalida_(ajs);
  const rentasBy = needPay ? rentasPorSalida_(rentasActivas_(readTab_(ss, RENTAS_TAB, RENTAS_HEADERS))) : {}; // round 71: external boat rentals entered in the app
  const salByAv = {}; salidas.forEach(s => { salByAv[String(s[0])] = s; });

  // Unit cost: latest purchase price, else Productos cost
  const lastCost = {};
  compras.map(c => [ymd_(c[1]), c]).sort((a, b) => a[0].localeCompare(b[0])).forEach(kc => { const c = kc[1]; if (c[5] !== '') lastCost[String(c[3])] = Number(c[5]); });
  const cost = id => { const p = productos.find(x => x.id === id); return lastCost[id] !== undefined ? lastCost[id] : (p && p.costo) || 0; };

  const byAv = (rows, col) => { const m = {}; rows.forEach(r => { const k = String(r[col]); (m[k] = m[k] || []).push(r); }); return m; };
  const crewBy = byAv(crew, 0), bitBy = byAv(bit, 0);

  const ev = [], ext = [], costos = [], consumoTot = {};
  const gasAux = [], gasDeps = [], gasCompras = compras.filter(c => String(c[3]) === 'gas' && c[1] !== '')
    .map(c => ({ fecha: ymd_(c[1]), precio: c[5] !== '' ? Number(c[5]) : ((Number(c[4]) > 0 && c[6] !== '') ? Number(c[6]) / Number(c[4]) : 0) }));
  const toursC = needCosts ? loadToursCache_(ss) : {};
  // round 49: ground transport per hotel per day (from Reservas: active customer bookings with the transport field ticked)
  const trTarifa = Number(cfgG.transporte_hotel) >= 0 && String(cfgG.transporte_hotel || '') !== '' ? Number(cfgG.transporte_hotel) : TRANSPORTE_HOTEL_DEFAULT;
  let trAsg = {};
  let ramAsg = {}; // round 68: La Ramona rental per departure
  let canBy = {}; // round 125: boats of cancelled / moved bookings
  if (w2) try { const resAll = readTab_(ss, 'Reservas', RES_HEADERS); canBy = barcosDeCanceladas_(resAll); trAsg = transporteAsignar_(transporteBookings_(resAll), trTarifa); ramAsg = ramonaPorSalida_(resAll, salidas, cfgG); } catch (eT) { logError_(ss, 'Transporte', eT, ''); }
  const cafeCompras = compras.filter(c => String(c[3]) === 'caf' && c[1] !== '').map(c => ({ fecha: ymd_(c[1]), id: 'caf', cant: Number(c[4]) || 0, precio: c[5] !== '' ? Number(c[5]) || 0 : 0, total: c[6] !== '' ? Number(c[6]) || 0 : 0 }));
  fm('lecturas');
  const nowD = new Date(); // round 80: one clock reading per piece (was one per departure)
  const done = salidas.filter(s => fmtDate_(s[6], 'yyyy-MM-dd') <= today);
  // round 36: Fruta (MXN) = fruta personas × Config fruta_persona (estimate); the real purchases stay in Compras (allocateFruta_ is no longer used for the cost)

  done.forEach(s => {
    const pk = String(s[0]);
    const barco = barcos[String(s[1])] || '';
    const b = bitBy[pk] || [];
    const fechaS = fmtDate_(s[6], 'yyyy-MM-dd'), horaS = fmtDate_(s[6], 'HH:mm'); // round 80: formatted once per departure
    const sg = String(s[SAL_SG] || '') === 'sí'; // round 69: Santiago-only departure: every automatic cost is 0
    const p = w1 || w2 ? payForSalida_(s, crewBy[pk] || [], b, rules, barco, M, nowD, payDow, sg, rentasBy[pk] || { by: {}, extra: [] }) : { pay: [], ext: [], extMonto: 0 }; // round 78: piece 3 (stock) needs no pay
    if (P === 1) { p.pay.forEach(x => { x.length = EV_HEADERS.length; x[17] = ''; ev.push(x); }); p.ext.forEach(x => ext.push(x)); return; } // piece 1 = pay only
    let gasBit = 0; // round 31: litres of product 'gas' in the bitácora (refuels) — only used to ALLOCATE the cost; stock consumption below is unchanged
    const bitB = {}; // round 120b: litres per boat ('' = bitácora without a known boat)
    const bitG = {}; // round 41: litres per boat group (the bitácora's boat; no known boat → the Tours Barco group)
    b.forEach(x => { const u = bitUso_(x, M, productos); if (u.uso === 'producto' && u.prod === 'gas' && Number(x[8]) > 0) { gasBit += Number(x[8]); const gg = gasGrupo_(x[BIT_BARCO]), g2 = GAS_GRUPOS_.indexOf(gg) >= 0 ? gg : barco; bitG[g2] = (bitG[g2] || 0) + Number(x[8]); const kb = gasBarco_(x[BIT_BARCO]), bl = kb ? kb.barco : ''; bitB[bl] = (bitB[bl] || 0) + Number(x[8]); } });
    const gbBit = boatLabels_(b.map(x => x[BIT_BARCO]).filter(Boolean)), gbRes = gasBoatsOf_(applyResNames_(resFromText_(s[20]), M).map(r => r.name)), gbCan = gbBit.length || gbRes.length || Number(s[8]) > 0 ? [] : canBy[pk] || [], glA = gbCan.length ? gbCan : (gbBit.length && !b.some(x => !x[BIT_BARCO])) || !gbRes.length ? gbBit.length ? gbBit : gbRes : gbRes, gl = !glA.length && RAMONA_ITEMS_.indexOf(String(s[1])) >= 0 ? ['La Ramona'] : glA, gb = gl.map(gasGrupo_); // round 42: an unassigned bitácora → the boat resources decide (it still counts as a boat) // boats with a bitácora, else the boat resources
    p.pay.forEach(x => { x.length = EV_HEADERS.length; x[17] = ''; ev.push(x); }); p.ext.forEach(x => ext.push(x));
    const cons = consumoSalida_(b, productos, M);
    Object.keys(cons).forEach(id => { consumoTot[id] = (consumoTot[id] || 0) + cons[id]; });
    let beb = 0, hie = 0, gas = 0; const det = [];
    Object.keys(cons).forEach(id => {
      const v = cons[id] * cost(id);
      if (id === 'hie') hie += v; else if (id === 'gas') { /* round 31: fuel cost comes from allocateGasolina_ (below), not from this departure's own litres */ } else beb += v;
      det.push(cons[id] + ' ' + id);
    });
    const paxN = Number(String(s[9]).replace(/[^\d.]/g, '')) || 0;
    const tipo = (toursC[String(s[1])] || {}).tipo;
    const sunrise = esSunrise_(barco, tipo, horaS);
    const cafeOn = paxN > 0 && cafeAplica_(b, M, sunrise, productos); // round 36: bitácora checkbox wins; no row → default on only for sunrise. Round 39: one batch per departure (grams of its week's estimate), pax only gates (> 0)
    const desD = desayunoCosto_(b, M, paxN, sunrise, fechaS, cfgG, cost('des'), productos), desayuno = desD.mxn; // round 32 (before the cutover) / round 52: by quantity
    const fruP = frutaElegible_(barco, tipo) ? frutaPersonas_(b, M, productos) : 0; // round 36
    // round 37: gasolina / fruta / café are costed LATER with the estimate of the departure's week (patched below); `base` = everything else
    gasDeps.push({ pk: pk, fecha: fechaS, ini: s[6] ? new Date(s[6]).getTime() : null, fin: s[7] ? new Date(s[7]).getTime() : null, item: String(s[1]), barco: barco,
      activas: sg ? 0 : Number(s[8]) || 0, ext: p.ext.length > 0, sal: !sg && b.some(x => String(x[5]) === 'Salida'),
      own: p.ext.length ? (crewBy[pk] || []).filter(c => !/extern/i.test(c[5] + ' ' + c[6]) && norm_(crewTarifa_(c, M)) === 'capitan').length : 0, bit: gasBit, bitG: bitG, gb: gb, gl: gl, glb: gbBit.filter(x => gasBarco_(x)), bitB: bitB, fp: fruP, cafe: cafeOn ? 1 : 0 });
    const trip = p.pay.reduce((a, x) => a + (Number(x[14]) || 0), 0);
    // round 36: Costos adicionales = ONLY the external boat cost (crew note, or the "barco externo" fallback inside payForSalida_). The bitácora notes are shown in the app, never costed.
    const costoAd = Math.round((p.extMonto || 0) * 100) / 100;
    const aj = (ajBy[pk] || {}).total || 0; // round 20: pay adjustments + extra costs of this departure (signed)
    const trD = trAsg[pk] || { mxn: 0, hoteles: 0 }; // round 49
    const ramD = sg ? null : (ramAsg[pk] || null); // round 68
    const total = beb + hie + desayuno + trip + costoAd + aj + trD.mxn + (ramD ? ramD.mxn : 0);
    const ingreso = Number(s[17]) || 0;
    const alerts = [];
    if (/sin bit/i.test(String(s[11])) || /falta/i.test(String(s[11]))) alerts.push('Bitácora: ' + s[11]);
    p.pay.forEach(x => { if (x[16]) alerts.push(x[5] + ': ' + x[16]); });
    const row = [pk, fechaS, horaS, s[2], barco, s[9], ingreso, s[18] || '', r2_(beb), r2_(hie), 0, 0, r2_(desayuno),
      r2_(trip), r2_(total), ingreso ? Math.round(total / ingreso * 1000) / 10 : '', det.join(', '), alerts.join(' | '), costoAd, r2_(aj), '', '', 0, 0, r2_(trD.mxn), desayunoDetalle_(desD), ramD ? r2_(ramD.mxn) : '', ramD ? ramD.pax : ''];
    costos.push(row); gasAux.push({ row: row, total: total, ingreso: ingreso, pk: pk, fruP: fruP, cafeOn: cafeOn, dia: fechaS });
  });
  fm('salidas (' + costos.length + ')');
  // Round 37: gasolina / fruta / café = ESTIMATE of the departure's week (Estimados tab). Closed weeks are closed first (idempotent), so next week's estimate is already in force.
  const estSeed = estSeed_(cfgG), umbral = Number(cfgG.estimado_umbral) >= 0 ? Number(cfgG.estimado_umbral) : EST_UMBRAL_DEFAULT;
  let estRows = P === 1 ? [] : loadEstimados_(ss), estDirty = false; // round 78: piece 3 re-reads the Estimados tab that piece 2 wrote (closes are done there)
  if (w2) { // round 78: the weekly close + the estimate-based costs belong to piece 2
  const cierres = R ? [] : estSemanasPendientes_(estRows, today); if (!R && opts && opts.forzar && cierres.indexOf(opts.forzar) < 0) cierres.push(opts.forzar);
  const estCompras = compras.filter(c => c[1] !== '').map(c => ({ fecha: ymd_(c[1]), id: String(c[3]), cant: Number(c[4]) || 0, precio: c[5] !== '' ? Number(c[5]) || 0 : 0, total: c[6] !== '' ? Number(c[6]) || 0 : 0 }));
  const cafeAj = ajustes.filter(a => a[0] !== '' && (String(a[1]) === 'caf' || String(a[3] || '') === 'Inventario completo')).map(a => ({ fecha: ymd_(a[0]), cant: Number(a[2]) || 0, mot: String(a[3] || ''), prod: String(a[1]) }));
  (sheetByName_(ss, CONTEOS_TAB) ? readTab_(ss, CONTEOS_TAB, CONTEOS_HEADERS) : []).forEach(c => { if (c[0] !== '') cafeAj.push({ fecha: ymd_(c[0]), cant: 0, mot: 'Inventario completo', prod: '' }); }); // round 40: full counts without differences
  const cafeSesion = productos.some(p => p.id === 'caf' && p.stock); // loadProductos_ = active products; the conteo screen lists every controlled active one
  // round 39: system café consumption (grams of each departure's week / 1000) → stock level at the counts; weeks <= the one being closed are already fixed (closing only writes NEXT week's row)
  const cafeConsumos = () => gasDeps.filter(d => d.cafe > 0 && d.fecha <= today).map(d => ({ fecha: d.fecha, kg: cafeKg_(true, estimadosDe_(estRows, d.fecha, estSeed).cafe_g) }));
  if (cafeAj.length && !R) { // a week closed before its end count existed is closed again once the counts are there
    const cc = cafeConsumos();
    estRecierres_(estRows, today, w => cafeRealG_({ lunes: w, compras: estCompras.filter(c => c.id === 'caf'), ajustes: cafeAj, consumos: cc, salidas: gasDeps.filter(d => d.cafe > 0 && d.fecha >= w && d.fecha <= addDays_(w, 6)).length, sesion: cafeSesion }) !== null)
      .forEach(w => { if (cierres.indexOf(w) < 0) cierres.push(w); });
  }
  if (cierres.length) {
    const cargas = loadGasCargas_(ss), ahora = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
    cierres.sort().forEach(lunes => {
      const consumos = cafeConsumos();
      try { estRows = cierreSemana_({ lunes: lunes, rows: estRows, seed: estSeed, umbral: umbral, cut: cfgG.gasolina_desde, ahora: ahora, deps: gasDeps, cargas: cargas, compras: estCompras, cafeMov: { ajustes: cafeAj, consumos: consumos, sesion: cafeSesion } }).rows; estDirty = true; }
      catch (e) { logError_(ss, 'cierreSemana_', e, lunes); }
    });
    if (estDirty) saveEstimados_(ss, estRows);
  }
  // Round 120 (one time, Omri 22 Dec): all weeks since 30 Nov recalculated with the real litres / purchases of December (01–21 Dec)
  // Round 125: once more, now that cancelled / moved departures know their boat and unnamed litres are shared evenly
  if (!R && today >= '2026-12-22' && PropertiesService.getScriptProperties().getProperty('MIG_R125_EST') !== '1') {
    try {
      const cg = loadGasCargas_(ss), ah = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
      estSemanasCerradas_(today).forEach(l => { // Real of the closed weeks again: bitácoras corrected after the close, and the boats that sailed next to an external one
        estRows = cierreSemana_({ lunes: l, rows: estRows, seed: estSeed, umbral: umbral, cut: cfgG.gasolina_desde, ahora: ah, deps: gasDeps, cargas: cg, compras: estCompras, cafeMov: { ajustes: cafeAj, consumos: cafeConsumos(), sesion: cafeSesion } }).rows; });
      estRows = estRecalculo_({ rows: estRows, deps: gasDeps, compras: estCompras, cargas: cg, cut: cfgG.gasolina_desde, desde: '2026-12-01', hasta: '2026-12-21' }).rows;
      saveEstimados_(ss, estRows); PropertiesService.getScriptProperties().setProperty('MIG_R125_EST', '1');
    } catch (e) { logError_(ss, 'estRecalculo_', e, ''); }
  }
  const gasAlloc = gasolinaEstimada_({ deps: gasDeps, rows: estRows, seed: estSeed });
  gasAux.forEach(x => {
    const g = gasAlloc[x.pk], mx = g ? g.mxn : 0, e = estimadosDe_(estRows, x.dia, estSeed);
    const cafeG = x.cafeOn ? e.cafe_g : 0; // round 39: grams of the departure's WEEK estimate
    const fru = frutaCost_(x.fruP > 0, x.fruP, e.fruta_persona), cafe = cafeCost_(x.cafeOn, cafeG, cafePrecioKg_(cafeCompras, x.dia, cfgG.cafe_precio_kg)), tot = x.total + mx + fru + cafe;
    if (cafeG > 0) consumoTot.caf = (consumoTot.caf || 0) + cafeKg_(true, cafeG); // STOCK only (never in Bebidas / Costo)
    x.row[10] = r2_(mx); x.row[11] = r2_(fru); x.row[22] = r2_(cafe); x.row[23] = cafeG; x.row[14] = r2_(tot); x.row[15] = x.ingreso ? Math.round(tot / x.ingreso * 1000) / 10 : '';
    x.row[20] = g ? g.l : ''; x.row[21] = gasFuenteText_(g);
  });
  } else if (P === 3) { // piece 3: only the café stock consumption (same grams as the cost), from the saved Estimados
    gasAux.forEach(x => { const cafeG = x.cafeOn ? estimadosDe_(estRows, x.dia, estSeed).cafe_g : 0; if (cafeG > 0) consumoTot.caf = (consumoTot.caf || 0) + cafeKg_(true, cafeG); });
  }

  fm('estimados');
  // Stock
  const stock = !w3 ? [] : productos.filter(p => p.stock).map(p => {
    const comp = compras.filter(c => String(c[3]) === p.id).reduce((a, c) => a + (Number(c[4]) || 0), 0);
    const aj = ajustes.filter(a => String(a[1]) === p.id).reduce((a, x) => a + (Number(x[2]) || 0), 0);
    const con = consumoTot[p.id] || 0;
    const st = comp - con + aj;
    return [p.id, p.nombre, p.unidad, comp, con, aj, st, p.min, st < 0 ? '⚠️ Negativo' : (st < p.min ? 'Bajo mínimo' : ''), cost(p.id), r2_(st * cost(p.id))];
  });

  // Pay adjustments join the Eventuales as their own lines (same pay week as the departure date)
  if (w1) ajusteEvRows_(ajs, salByAv, payDow, today).forEach(x => ev.push(x));

  // Weekly summary
  const sum = {};
  ev.forEach(x => {
    const k = x[0] + '|' + x[5];
    const o = sum[k] = sum[k] || { w: x[0], n: x[5], s: 0, t: 0, a: [] };
    if (!x[17]) o.s++; // adjustment lines are not departures
    o.t += Number(x[14]) || 0; if (x[16]) o.a.push(x[1] + ' ' + x[16]);
  });
  const paid = {};
  // A payment keeps its stored week start; if the pay-week setting changed it is attached to the (new) week that contains that date, and shown even without earnings there
  pagos.forEach(p => { const k = weekStart_(ymd_(p[0]), payDow) + '|' + p[1]; paid[k] = (paid[k] || 0) + (Number(p[2]) || 0); });
  Object.keys(paid).forEach(k => { if (!sum[k]) { const i = k.indexOf('|'); sum[k] = { w: k.slice(0, i), n: k.slice(i + 1), s: 0, t: 0, a: ['Pago sin salidas en esta semana'] }; } });
  const resumen = Object.keys(sum).sort().reverse().map(k => {
    const o = sum[k], pg = paid[k] || 0;
    return [o.w, o.n, o.s, r2_(o.t), pg, r2_(o.t - pg), o.a.slice(0, 5).join(' | ')];
  });

  ev.sort((a, b) => (b[1] + b[2]).localeCompare(a[1] + a[2]));
  costos.sort((a, b) => (b[1] + b[2]).localeCompare(a[1] + a[2]));
  ext.sort((a, b) => (b[0] + b[1]).localeCompare(a[0] + a[1]));
  fm('cálculo');
  if (R) { // round 84: replace ONLY the rows of the queued departures (other rows untouched)
    reemplazarFilas_(ss, 'Eventuales', EV_HEADERS, 4, R, ev.filter(x => R[String(x[4])])); fm('escribir Eventuales');
    reemplazarFilas_(ss, 'Externos', EXT_HEADERS, 3, R, ext.filter(x => R[String(x[3])])); fm('escribir Externos');
    reemplazarFilas_(ss, 'Costos salida', COSTO_HEADERS, 0, R, costos.filter(x => R[String(x[0])])); fm('escribir Costos salida');
    return { rapido: true, eventuales: ev.filter(x => R[String(x[4])]).length, costos: costos.filter(x => R[String(x[0])]).length, today: today };
  }
  if (w3) { writeTab_(ss, 'Stock', STOCK_HEADERS, stock); fm('escribir Stock'); }
  if (w1) {
    writeTab_(ss, 'Eventuales', EV_HEADERS, ev); fm('escribir Eventuales');
    writeTab_(ss, 'Resumen semanal', RESUMEN_HEADERS, resumen); fm('escribir Resumen semanal');
    writeTab_(ss, 'Externos', EXT_HEADERS, ext); fm('escribir Externos');
  }
  if (w2) { writeTab_(ss, 'Costos salida', COSTO_HEADERS, costos); fm('escribir Costos salida'); }
  if (w3) { rebuildControl(); fm('Control días'); }
  fm(null); // round 61: write T_FIN_STEPS
  if (P === 0) { finCierre_(today, Date.now() - tFin0); finLimpiarCiclo_(); } // one-shot: bookkeeping now (a pieced cycle does it after piece 3); a half cycle is superseded
  return { eventuales: ev.length, costos: costos.length, stock: stock.length, today: today };
}

// ---- Round 84: fast cost update per departure ----
// doPost queues the availability pk (FIN_AV_Q); the 5-minute trigger finRapido() recomputes ONLY those departures (finPieza_ with opts.rapido) and replaces their rows in
// Costos salida / Eventuales / Externos. Stock, Resumen semanal, Control días and Estimados stay with the 15-min cycle (FIN_DIRTY stays set).
const FIN_AV_Q_MAX = 200;
/** Pure: JSON text of the queue → array of unique pk strings */
function finAvCola_(txt) {
  let a = []; try { a = JSON.parse(txt || '[]'); } catch (e) { a = []; }
  if (!Array.isArray(a)) a = [];
  const seen = {}, out = [];
  a.forEach(k => { k = String(k); if (k && !seen[k]) { seen[k] = true; out.push(k); } });
  return out;
}
/** Adds a pk to the queue (unique, newest kept when over the cap). Never throws. Called by doPost after a successful derived step. */
function finAvEncolar_(pk) {
  try {
    if (pk === undefined || pk === null || pk === '') return;
    const p = PropertiesService.getScriptProperties();
    const q = finAvCola_(p.getProperty('FIN_AV_Q')), k = String(pk);
    if (q.indexOf(k) < 0) q.push(k);
    p.setProperty('FIN_AV_Q', JSON.stringify(q.slice(-FIN_AV_Q_MAX)));
  } catch (e) {}
}
/** Replaces the rows whose column `col` (0-based) is in the set `pks` by `rows` (new rows go at the end; the 15-min cycle re-sorts). Other rows are not touched. */
function reemplazarFilas_(ss, name, headers, col, pks, rows) {
  const sh = sheet_(ss, name, headers);
  const last = sh.getLastRow();
  if (last >= 2) {
    const v = sh.getRange(2, col + 1, last - 1, 1).getValues();
    const del = []; v.forEach((r, i) => { if (pks[String(r[0])]) del.push(i + 2); });
    for (let i = del.length - 1; i >= 0; ) { // bottom-up, contiguous runs in one call
      let j = i; while (j > 0 && del[j - 1] === del[j] - 1) j--;
      sh.deleteRows(del[j], i - j + 1); i = j - 1;
    }
  }
  if (rows.length) { const at = sh.getLastRow() + 1; sh.getRange(at, 1, rows.length, headers.length).setValues(rows); }
}
/** Trigger entry (every 5 minutes). Empty queue = one property read and out. */
function finRapido() {
  if (esNoche_(Date.now())) return { noche: true }; // round 104: paused at night; the queue is kept for the morning
  let q;
  try { q = finAvCola_(PropertiesService.getScriptProperties().getProperty('FIN_AV_Q')); } catch (e) { return { omitido: true }; }
  if (!q.length) return { vacia: true };
  try { // round 84b: trigger runtime quota (consumer account ~90 min/day): daily budget, and skip when the 15-min cycle is about to do the same work
    const all0 = PropertiesService.getScriptProperties().getProperties(), hoy = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    const d0 = rapidoDia_(all0.RAPIDO_DIA, hoy);
    if (d0.ms > RAPIDO_BUDGET_MS) return { presupuesto: true };
    const lr = Date.parse(all0.LAST_RUN || '');
    if (all0.FIN_DIRTY && !isNaN(lr) && Date.now() - lr > RAPIDO_CICLO_CERCA_MS) return { ciclo: true };
  } catch (e0) {}
  const lock = LockService.getScriptLock();
  let got = false; try { got = lock.tryLock(5000); } catch (e) { got = false; }
  if (!got) return { ocupado: true }; // next run retries
  const t0 = Date.now();
  try {
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    if (finEnCurso_(all) || all.REBUILD_PENDING === '1' || rebuildEnCurso_()) return { omitido: true }; // the big run covers it
    q = finAvCola_(all.FIN_AV_Q); if (!q.length) return { vacia: true };
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let r;
    try {
      r = finPieza_(ss, { rapido: q });
      SpreadsheetApp.flush(); // round 65/69: a Google timeout while saving is caught here
    } catch (err) {
      try { logError_(ss, 'finRapido', (esErrorTemporal_(err) ? ERROR_TEMPORAL_TXT + ': ' : '') + String((err && err.message) || err).slice(0, 200), ''); } catch (e2) {}
      try { SpreadsheetApp.flush(); } catch (e3) {}
      if (!esErrorTemporal_(err)) { try { props.setProperty('FIN_AV_Q', JSON.stringify(finAvCola_(props.getProperty('FIN_AV_Q')).filter(k => q.indexOf(k) < 0))); } catch (e4) {} } // a real error is logged once; the 15-min cycle (FIN_DIRTY) covers it
      return { temporal: esErrorTemporal_(err), error: true };
    }
    const done = {}; q.forEach(k => { done[k] = true; });
    props.setProperty('FIN_AV_Q', JSON.stringify(finAvCola_(props.getProperty('FIN_AV_Q')).filter(k => !done[k]))); // re-read: pks added meanwhile stay
    bumpDataVer_();
    tiempoRec_('T_RAPIDO', Date.now() - t0);
    const res = { rapido: true, avs: q.length, eventuales: r.eventuales, costos: r.costos };
    try { lock.releaseLock(); } catch (e5) {} // round 95: the warm-up only reads: do it outside the lock so webhooks / writes are not held
    if (Date.now() - t0 < 60000) { try { res.warm = gdWarm_(ss, t0); } catch (e6) {} } // the next open of the app hits the cache
    return res;
  } finally { try { lock.releaseLock(); } catch (e) {} rapidoSumar_(Date.now() - t0); }
}
var RAPIDO_BUDGET_MS = 1200000;      // 20 min of finRapido per Cancún day; afterwards it returns at once (the 15-min cycle covers it)
var RAPIDO_CICLO_CERCA_MS = 13 * 60000; // FIN_DIRTY + last 15-min run older than this = the cycle is imminent
/** Pure: stored RAPIDO_DIA (JSON text / object) + today → {day, ms} (resets on a new day) */
function rapidoDia_(raw, hoy) {
  let o = raw; if (typeof o === 'string') { try { o = JSON.parse(o); } catch (e) { o = null; } }
  return o && o.day === hoy && isFinite(Number(o.ms)) ? { day: hoy, ms: Number(o.ms) } : { day: hoy, ms: 0 };
}
/** Adds this run's elapsed ms to RAPIDO_DIA. Never throws. */
function rapidoSumar_(ms) {
  try {
    const p = PropertiesService.getScriptProperties(), hoy = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'), d = rapidoDia_(p.getProperty('RAPIDO_DIA'), hoy);
    p.setProperty('RAPIDO_DIA', JSON.stringify({ day: hoy, ms: d.ms + Math.max(0, Math.round(ms)) }));
  } catch (e) {}
}
/** One-time (guard MIG_R84_TRG = '10' since round 104): installs the 10-minute trigger for finRapido (replaces an older one). Errors → ONE Errores row, retried next run. */
function migrateTriggerRapido20261217_(ss) {
  const p = PropertiesService.getScriptProperties();
  if (p.getProperty('MIG_R84_TRG') === '10') return { hecho: true }; // '10' = installed every 10 minutes (round 104; an older '1' / '5' trigger is replaced)
  if (typeof ScriptApp === 'undefined') return { omitido: true };
  try {
    const old = ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'finRapido');
    old.forEach(t => ScriptApp.deleteTrigger(t)); // the interval of an existing trigger cannot be read: always replace
    ScriptApp.newTrigger('finRapido').timeBased().everyMinutes(10).create();
    p.setProperty('MIG_R84_TRG', '10');
    return { hecho: true, creado: true, reemplazados: old.length };
  } catch (e) {
    if (!p.getProperty('MIG_R84_TRG_ERR')) { p.setProperty('MIG_R84_TRG_ERR', '1'); logError_(ss, 'migrateTriggerRapido20261217_', e, ''); }
    return { error: true };
  }
}

function r2_(n) { return Math.round((Number(n) || 0) * 100) / 100; }
let TOURS_CACHE_ = null;
function loadToursCache_(ss) { return TOURS_CACHE_ || (TOURS_CACHE_ = loadTours_(ss)); }


// ---------------- Mapeos por pk: Tipos de cliente · Campos · Roles ----------------
// FareHarbor things are matched by pk (Clave), never by name. Anything not in these tabs is kept,
// added with Estado "Nuevo – revisar" and a safe default (the old name rules); Omri confirms it in the app
// ("Por configurar"). M = {ctype:{clave:{uso,estado,nombre,notas,row}}, field:{clave:{uso,prod,…}}, role:{clave:{tarifa,…}}}.
// Every function that takes M also works with M = null/undefined (defaults only).

// Clave = pk as text; when FareHarbor sends no pk: 'n:' + normalized name
function ctKey_(c) {
  const ct = ((c || {}).customer_type_rate || {}).customer_type || {};
  return ct.pk ? String(ct.pk) : 'n:' + norm_(ct.singular || '');
}
function cfKey_(v) { const pk = cfPk_(v); return pk ? pk : 'n:' + norm_(cfName_(v)); }
function roleKey_(m) {
  const r = (m || {}).role || {};
  return r.pk ? String(r.pk) : 'n:' + norm_(r.short_name || '');
}
function bitKey_(row) { return row[7] !== '' && row[7] !== null && row[7] !== undefined ? String(row[7]) : 'n:' + norm_(row[6]); }

/** Today's name rule for a customer type: OPS · Salida / OPS · Regreso / other OPS · … (doesn't count) / everything else = a person */
function guessCtype_(name) {
  const n = String(name || '');
  if (/OPS\s*·\s*Salida/i.test(n)) return 'ops salida';
  if (/OPS\s*·\s*Regreso/i.test(n)) return 'ops regreso';
  if (isOps_(n)) return 'no cuenta';
  return 'pax';
}
/** campos: {normalized FareHarbor field name → Producto id} (first product wins); peoplePks: {fieldPk: true} from Tours col D */
function camposMap_(prods) {
  const m = {};
  (prods || []).forEach(p => { const k = norm_(p.campo); if (k && !m[k]) m[k] = String(p.id); });
  return m;
}
/** Today's name rules for a custom field → {uso, prod}. ctx: {ops (field sits on an OPS customer), campos, peoplePks} */
function guessFieldUso_(name, pk, ctx) {
  ctx = ctx || {};
  const n = String(name || '');
  if (ctx.ops) {
    const id = ctx.campos && ctx.campos[norm_(n)];
    if (id) return { uso: 'producto', prod: id };
    if (/hora extra/i.test(n)) return { uso: 'hora extra', prod: '' };
    if (/traslado/i.test(n)) return { uso: 'traslado', prod: '' }; // round 21
    if (/hor[oó]metro/i.test(n) && /salida/i.test(n)) return { uso: 'horometro salida', prod: '' }; // round 85: engine hour meter readings (text)
    if (/hor[oó]metro/i.test(n) && /regreso/i.test(n)) return { uso: 'horometro regreso', prod: '' };
    if (/incidencia/i.test(n)) return { uso: 'incidencia', prod: '' }; // round 85: long text; only stored for now (round 86 turns it into incidents)
    if (/desayuno/i.test(n) && /instructor/i.test(n)) return { uso: 'desayuno instructor', prod: '' }; // round 52: quantity fields
    if (/desayuno/i.test(n) && /cliente/i.test(n)) return { uso: 'desayuno cliente', prod: '' };
    if (/desayuno/i.test(n)) return { uso: 'desayuno', prod: '' }; // round 32 (after the product-name match above: 'Desayuno Staff'-style product fields stay products)
    if (/caf[eé]/i.test(n)) return { uso: 'cafe', prod: '' }; // round 36 (after the product-name match: a 'Café' product field stays a product)
    if (/adicional/i.test(n)) return { uso: 'costo adicional', prod: '' };
    if (/extra/i.test(n)) return { uso: 'extras', prod: '' };
    if (BARCO_CAMPO_RE.test(norm_(n)) && !/extern|adicional|extra|costo|gasto|renta/.test(norm_(n))) return { uso: 'barco', prod: '' }; // round 73: text field "Barco" on an OPS customer (boat name per customer)
  }
  if (TRANSPORTE_RE.test(n)) return { uso: 'transporte', prod: '' }; // round 49 (conservative: 'Pick up por agua' does not match)
  if (pk && ctx.peoplePks && ctx.peoplePks[String(pk)]) return { uso: 'personas', prod: '' };
  if (PEOPLE_RE.test(n)) return { uso: 'personas', prod: '' };
  if (SEATS_RE.test(n)) return { uso: 'seats', prod: '' };
  return { uso: 'ignorar', prod: '' };
}
function guessRolTarifa_(short) { return /extern/i.test(String(short || '')) ? 'externo' : norm_(short); }

function entryFor_(tab, key, name) {
  if (!tab) return null;
  return tab[key] || (key.indexOf('n:') !== 0 && name ? tab['n:' + norm_(name)] : null) || null;
}
/** Uso of a customer's type: mapped by pk, else the name rule */
function typeUso_(M, c) {
  const e = M && entryFor_(M.ctype, ctKey_(c), custType_(c));
  return e ? e.uso : guessCtype_(custType_(c));
}
/** {uso, prod} of a custom_field_value: mapped by pk, else the name rule (people/seats only; bitácora rules need the OPS context) */
function fieldUso_(M, v, ctx) {
  const e = M && entryFor_(M.field, cfKey_(v), cfName_(v));
  return e ? { uso: e.uso, prod: e.prod || '' } : guessFieldUso_(cfName_(v), cfPk_(v), ctx);
}
/** {uso, prod} of a Bitácora row (matched by its Field pk; fallback 'n:'+name). productos: [{id, campo}] only for the unmapped default */
function bitUso_(row, M, productos) {
  const e = M && entryFor_(M.field, bitKey_(row), String(row[6] || ''));
  if (e) return { uso: e.uso, prod: e.prod || '' };
  return guessFieldUso_(row[6], row[7], { ops: true, campos: camposMap_(productos) });
}
/** Rol tarifa of a crew row (Tripulación: col 4 short name, col 8 Rol clave) */
function crewTarifa_(row, M) {
  const short = String(row[4] || '');
  const key = row[8] ? String(row[8]) : 'n:' + norm_(short);
  const e = M && entryFor_(M.role, key, short);
  return e ? String(e.tarifa || '') : guessRolTarifa_(short);
}

function ctxFor_(ss, tours) {
  const peoplePks = {};
  Object.keys(tours || {}).forEach(k => ((tours[k] || {}).fields || []).forEach(f => { peoplePks[String(f)] = true; }));
  const prods = readTab_(ss, 'Productos', PROD_HEADERS).filter(r => r[0] !== '').map(r => ({ id: String(r[0]), campo: r[7] }));
  return { campos: camposMap_(prods), peoplePks: peoplePks };
}

/** Pure: the three tabs' rows → M (rows are 1-based sheet rows, header = 1) */
function mapeosFromRows_(ctRows, cfRows, rolRows, resRows, afRows) {
  const M = { ctype: {}, field: {}, role: {}, res: {}, afil: {} };
  (afRows || []).forEach((r, i) => { if (r[0] === '' || r[0] === null || r[0] === undefined) return; const t = String(r[2] || '').toLowerCase().trim(); M.afil[String(r[0])] = { nombre: String(r[1] || ''), tipo: AFIL_TIPOS.indexOf(t) >= 0 ? t : 'billing', visto: r[3], notas: String(r[4] || ''), row: i + 2 }; });
  const lc = v => String(v === null || v === undefined ? '' : v).toLowerCase().trim();
  const est = v => /nuevo/i.test(String(v || '')) ? ESTADO_NUEVO : ESTADO_OK;
  ctRows.forEach((r, i) => {
    if (r[0] === '' || r[0] === null) return;
    const u = lc(r[2]);
    M.ctype[String(r[0])] = { uso: USOS_CT.indexOf(u) >= 0 ? u : 'pax', estado: est(r[3]), nombre: String(r[1] || ''), visto: r[4], en: String(r[5] || ''), notas: String(r[6] || ''), row: i + 2 };
  });
  cfRows.forEach((r, i) => {
    if (r[0] === '' || r[0] === null) return;
    const u = lc(r[2]);
    M.field[String(r[0])] = { uso: USOS_CF.indexOf(u) >= 0 ? u : 'ignorar', prod: String(r[3] || '').trim(), estado: est(r[4]), nombre: String(r[1] || ''), visto: r[5], en: String(r[6] || ''), ejemplo: String(r[7] || ''), notas: String(r[8] || ''), row: i + 2 };
  });
  rolRows.forEach((r, i) => {
    if (r[0] === '' || r[0] === null) return;
    M.role[String(r[0])] = { tarifa: lc(r[3]), estado: est(r[4]), nombre: String(r[1] || ''), nombreRol: String(r[2] || ''), visto: r[5], en: String(r[6] || ''), notas: String(r[7] || ''), row: i + 2 };
  });
  (resRows || []).forEach((r, i) => { // round 25: Recursos tab (pk | Nombre | Visto | Antes)
    if (r[0] === '' || r[0] === null || r[0] === undefined) return;
    M.res[String(r[0])] = { nombre: String(r[1] || ''), visto: r[2], antes: String(r[3] || ''), row: i + 2 };
  });
  return M;
}
/** Sheets: M from the three tabs, or null if any tab doesn't exist yet */
function loadMapeos_(ss, opts) {
  if (opts && opts.cache) { // round 54: getData's read path: the 5 tabs' rows come from the cache (key = MAP_VER); mapeosFromRows_ always builds a fresh object
    const key = 'map:' + mapVer_(), hit = mapCacheGet_(key);
    if (hit && hit.ct && hit.cf && hit.rol) return mapeosFromRows_(hit.ct, hit.cf, hit.rol, hit.res || [], hit.afil || []);
    const rows = loadMapeosRows_(ss);
    if (!rows) return null;
    mapCachePut_(key, rows, MAP_TTL); // round 95: 6 h (MAP_VER guards correctness)
    return mapeosFromRows_(rows.ct, rows.cf, rows.rol, rows.res, rows.afil);
  }
  const rows0 = loadMapeosRows_(ss);
  return rows0 ? mapeosFromRows_(rows0.ct, rows0.cf, rows0.rol, rows0.res, rows0.afil) : null;
}
/** Sheets: the rows of the 5 mapping tabs, or null if the first three do not exist yet */
function loadMapeosRows_(ss) {
  if (!tabHas_(ss, CT_TAB) || !tabHas_(ss, CF_TAB) || !tabHas_(ss, ROL_TAB)) return null;
  return { ct: readTab_(ss, CT_TAB, CT_HEADERS), cf: readTab_(ss, CF_TAB, CF_HEADERS), rol: readTab_(ss, ROL_TAB, ROL_HEADERS),
    res: tabHas_(ss, RECURSOS_TAB) ? readTab_(ss, RECURSOS_TAB, RECURSOS_HEADERS) : [],
    afil: tabHas_(ss, AFIL_TAB) ? readTab_(ss, AFIL_TAB, AFIL_HEADERS) : [] };
}
// ---- round 25: always show the CURRENT FareHarbor name (display only; everything still matches by pk) ----
/** Pure: clean resource name from a resource_uses[].resource ('' when none) */
function resName_(r) { return String((r && (r.name || r.short_name)) || '').replace(/[:|]/g, ' ').replace(/\s+/g, ' ').trim(); }
/**
 * Pure: the names one booking payload shows, keeping the LATEST (by received time t) per pk. acc = {items:{pk:{name,t}}, res:{pk:{name,t}}} is updated in place.
 * t: Date | ISO text | ms (compared as ms; unknown → 0).
 */
function observeNames_(acc, b, t) {
  acc = acc || { items: {}, res: {} };
  const ms = t instanceof Date ? t.getTime() : (typeof t === 'number' ? t : Date.parse(String(t || '')));
  const T = isNaN(ms) ? 0 : ms;
  const put = (m, pk, name) => { if (!pk || !name) return; const o = m[pk]; if (!o || T >= o.t) m[pk] = { name: name, t: T }; };
  const item = ((b || {}).availability || {}).item || {};
  if (item.pk) put(acc.items, String(item.pk), String(item.name || '').trim());
  afilObserve_(acc, b, T); // round 49: affiliate names (only creates acc.afil when the booking has an affiliate)
  ((b || {}).resource_uses || []).forEach(u => { const r = (u && u.resource) || {}; if (r.pk !== undefined && r.pk !== null && r.pk !== '') put(acc.res, String(r.pk), resName_(r)); });
  return acc;
}
/**
 * Pure: Recursos rows + observed names → {rows, changed}. A newer observation with another name replaces Nombre and appends the old one to Antes;
 * an older observation never overwrites. rows keep the tab's column order [Clave, Nombre, Visto, Antes].
 */
function mergeResNames_(existingRows, observed) {
  const rows = (existingRows || []).filter(r => r[0] !== '' && r[0] !== null && r[0] !== undefined).map(r => [String(r[0]), String(r[1] || ''), r[2], String(r[3] || '')]);
  const by = {}; rows.forEach(r => { by[r[0]] = r; });
  let changed = false;
  Object.keys(observed || {}).forEach(pk => {
    const o = observed[pk], iso = o.t ? new Date(o.t) : '', e = by[pk];
    if (!e) { const r = [pk, o.name, iso, '']; rows.push(r); by[pk] = r; changed = true; return; }
    const prevMs = e[2] instanceof Date ? e[2].getTime() : Date.parse(String(e[2] || ''));
    if (!isNaN(prevMs) && o.t < prevMs) return; // older than what is stored
    if (e[1] !== o.name) { e[3] = (e[3] ? e[3] + ' | ' : '') + e[1]; e[1] = o.name; changed = true; }
    if (iso && (isNaN(prevMs) || o.t > prevMs)) { e[2] = iso; changed = true; }
  });
  return { rows: rows, changed: changed };
}
/** Pure: resources [{pk,name,n}] with the latest name of each pk (M.res); unknown pk keeps its payload name */
function applyResNames_(resources, M) {
  return (resources || []).map(r => { const e = M && M.res && M.res[String(r.pk)]; return e && e.nombre ? { pk: r.pk, name: e.nombre, n: r.n } : r; });
}
/**
 * Sheets: remember the latest names seen. Items → Tours col B (only for known pks; "Antes: …" appended to Notas), resources → Recursos tab,
 * customer types / roles are renamed by registerUnknowns_ (their tabs). Updates tours / M in memory. Returns true if anything changed
 * (the caller sets REBUILD_PENDING so older Salidas / Eventuales pick the new name up).
 */
function registerNames_(ss, acc, tours, M) {
  let changed = false;
  const sh = sheetByName_(ss, 'Tours');
  Object.keys(acc.items || {}).forEach(pk => {
    const t = (tours || {})[pk], name = acc.items[pk].name;
    if (!t || !t.row || !name || t.nombre === name || !sh) return;
    try {
      sh.getRange(t.row, 2).setValue(name);
      const c = sh.getRange(t.row, 6), old = String(c.getValue() || '');
      c.setValue((old ? old + ' | ' : '') + 'Antes: ' + (t.nombre || '?'));
      t.nombre = name; changed = true;
    } catch (err) { logError_(ss, 'Tours nombre', err, ''); }
  });
  try { // round 49: new affiliate names → tab Afiliados (default billing, never overwritten; the neto estimate of billing is unchanged, so no rebuild is needed)
    const ao = acc.afil || {};
    if (Object.keys(ao).length) {
      const known = M && M.afil ? Object.keys(M.afil) : null;
      let keys = known;
      if (!known || Object.keys(ao).some(k => known.indexOf(k) < 0)) {
        const ash = sheet_(ss, AFIL_TAB, AFIL_HEADERS);
        keys = (ash.getLastRow() >= 2 ? ash.getRange(2, 1, ash.getLastRow() - 1, 1).getValues() : []).map(r => String(r[0]));
        const nuevos = afilNuevos_(keys, ao);
        if (nuevos.length) {
          ash.getRange(ash.getLastRow() + 1, 1, nuevos.length, AFIL_HEADERS.length).setValues(nuevos);
          bumpMapVer_(); // round 54
          if (M) { M.afil = M.afil || {}; nuevos.forEach(r => { M.afil[r[0]] = { nombre: r[1], tipo: 'billing', visto: r[3], notas: '', row: 0 }; }); }
        }
      }
    }
  } catch (errA) { logError_(ss, 'Afiliados', errA, ''); }
  const obs = acc.res || {};
  if (Object.keys(obs).length) {
    const rsh = sheet_(ss, RECURSOS_TAB, RECURSOS_HEADERS);
    const cur = rsh.getLastRow() >= 2 ? rsh.getRange(2, 1, rsh.getLastRow() - 1, RECURSOS_HEADERS.length).getValues() : [];
    const m = mergeResNames_(cur, obs);
    if (m.changed) {
      rsh.getRange(2, 1, m.rows.length, RECURSOS_HEADERS.length).setValues(m.rows);
      bumpMapVer_(); // round 54
      if (M) { M.res = M.res || {}; m.rows.forEach(r => { M.res[r[0]] = { nombre: r[1], visto: r[2], antes: r[3] }; }); }
      const was = {}; cur.forEach(r => { was[String(r[0])] = String(r[1] || ''); });
      if (m.rows.some(r => was[r[0]] !== undefined && was[r[0]] !== r[1])) changed = true; // renamed (a brand-new pk needs no history refresh)
    }
  }
  return changed;
}

/** Pure: item for "Visto en" */
function seenIn_(b) {
  const item = ((b || {}).availability || {}).item || {};
  return (item.pk ? item.pk + ' · ' : '') + (item.name || '');
}
function sampleValue_(v) {
  const t = (v.display_value !== undefined && v.display_value !== null && v.display_value !== '') ? v.display_value : v.value;
  return String(t === undefined || t === null ? '' : t).slice(0, 60);
}
/** Pure: what one booking shows → {ctype:[{clave,nombre}], field:[{clave,nombre,ops,ejemplo}], role:[{clave,short,nombre}]} (de-duplicated) */
function observe_(b, M) {
  const out = { ctype: [], field: [], role: [] };
  const seenC = {}, seenF = {}, seenR = {};
  (b.customers || []).forEach(c => {
    const k = ctKey_(c);
    if (k === 'n:' || seenC[k]) return;
    seenC[k] = true; out.ctype.push({ clave: k, nombre: custType_(c) });
  });
  allCfvs_(b, M).forEach(x => {
    const k = cfKey_(x.v);
    if (k === 'n:') return;
    const o = seenF[k];
    if (o) { o.ops = o.ops || (x.level === 'customer' && x.ops); if (!o.ejemplo) o.ejemplo = sampleValue_(x.v); return; }
    seenF[k] = { clave: k, pk: cfPk_(x.v), nombre: cfName_(x.v), ops: x.level === 'customer' && x.ops, ejemplo: sampleValue_(x.v) };
    out.field.push(seenF[k]);
  });
  (((b.availability || {}).crew_members) || []).forEach(m => {
    const k = roleKey_(m);
    if (k === 'n:' || seenR[k]) return;
    seenR[k] = true; out.role.push({ clave: k, short: (m.role && m.role.short_name) || '', nombre: (m.role && m.role.name) || '' });
  });
  return out;
}

/**
 * Pure: finds what is not in M yet. Returns rows to append per tab (Estado "Nuevo – revisar", default Uso from the name rules)
 * and renames (known Clave, new name → only the Nombre column + "Antes: …" in Notas). Adds the new entries to M so
 * the same thing is never added twice.
 */
function collectUnknowns_(b, M, ctx, now) {
  const out = { ctype: [], field: [], role: [], renames: [] };
  if (!M) return out;
  const en = seenIn_(b), o = observe_(b, M);
  const rename = (kind, e, nuevo) => {
    if (!e || !nuevo || e.nombre === nuevo) return;
    if (e.row) out.renames.push({ kind: kind, row: e.row, nuevo: nuevo, antes: e.nombre });
    e.notas = (e.notas ? e.notas + ' | ' : '') + 'Antes: ' + e.nombre; e.nombre = nuevo;
  };
  o.ctype.forEach(x => {
    const e = entryFor_(M.ctype, x.clave, x.nombre);
    if (e) { rename('ctype', e, x.nombre); return; }
    const uso = guessCtype_(x.nombre);
    M.ctype[x.clave] = { uso: uso, estado: ESTADO_NUEVO, nombre: x.nombre, notas: '', row: 0 };
    out.ctype.push([x.clave, x.nombre, uso, ESTADO_NUEVO, now, en, '', '', '']);
  });
  o.field.forEach(x => {
    const e = entryFor_(M.field, x.clave, x.nombre);
    if (e) { rename('field', e, x.nombre); return; }
    const g = guessFieldUso_(x.nombre, x.pk, { ops: x.ops, campos: (ctx || {}).campos, peoplePks: (ctx || {}).peoplePks });
    M.field[x.clave] = { uso: g.uso, prod: g.prod, estado: ESTADO_NUEVO, nombre: x.nombre, notas: '', row: 0 };
    out.field.push([x.clave, x.nombre, g.uso, g.prod, ESTADO_NUEVO, now, en, x.ejemplo, '', '', '']);
  });
  o.role.forEach(x => {
    const e = entryFor_(M.role, x.clave, x.short);
    if (e) { rename('role', e, x.short); return; }
    const t = guessRolTarifa_(x.short);
    M.role[x.clave] = { tarifa: t, estado: ESTADO_NUEVO, nombre: x.short, notas: '', row: 0 };
    out.role.push([x.clave, x.short, x.nombre, t, ESTADO_NUEVO, now, en, '', '', '']);
  });
  return out;
}

const MAPEO_TABS_ = {
  ctype: { tab: CT_TAB, headers: CT_HEADERS, notas: 7 },
  field: { tab: CF_TAB, headers: CF_HEADERS, notas: 9 },
  role: { tab: ROL_TAB, headers: ROL_HEADERS, notas: 8 }
};
/** Sheets: collect unknowns from these bookings and append them (one setValues per tab). Returns how many rows were added. */
function registerUnknowns_(ss, bookings, M, ctx, now) {
  if (!M) return 0;
  const all = { ctype: [], field: [], role: [], renames: [] };
  bookings.forEach(b => {
    const u = collectUnknowns_(b, M, ctx, now);
    ['ctype', 'field', 'role', 'renames'].forEach(k => u[k].forEach(x => all[k].push(x)));
  });
  const n = all.ctype.length + all.field.length + all.role.length;
  if (!n && !all.renames.length) return 0;
  try { lockedRun_(() => {
    ['ctype', 'field', 'role'].forEach(k => {
      if (!all[k].length) return;
      const d = MAPEO_TABS_[k], sh = sheet_(ss, d.tab, d.headers);
      sh.getRange(sh.getLastRow() + 1, 1, all[k].length, d.headers.length).setValues(all[k]);
    });
    all.renames.forEach(r => {
      const d = MAPEO_TABS_[r.kind], sh = sheetByName_(ss, d.tab); if (!sh) return;
      sh.getRange(r.row, 2).setValue(r.nuevo);
      const c = sh.getRange(r.row, d.notas), old = String(c.getValue() || '');
      c.setValue((old ? old + ' | ' : '') + 'Antes: ' + r.antes);
    });
    if (n || all.renames.length) bumpMapVer_(); // round 54
  }); } catch (err) { logError_(ss, 'Mapeos', err, ''); return 0; } // kept in Raw; the next rebuild adds them
  return n;
}
function lockedRun_(fn, ms) {
  const lock = LockService.getScriptLock(), had = lock.hasLock();
  if (!had) lock.waitLock(ms || 20000);
  try { return fn(); } finally { if (!had) { try { lock.releaseLock(); } catch (e) {} } }
}

/**
 * Pure: first-time seed from the bookings already in Raw, using TODAY's name rules, all Estado OK, so results on day 1 are
 * identical. entries: [{b, t}]; prodRows: Productos rows; tarRows: Tarifas rows; tours: map from toursFromRows_.
 * → {ctype:[rows], field:[rows], role:[rows]} in the tabs' column order.
 */
function seedMapeos_(entries, prodRows, tarRows, tours, now) {
  now = now || new Date();
  const prods = (prodRows || []).filter(r => r[0] !== '').map(r => ({ id: String(r[0]), campo: r[7] }));
  const ctx = { campos: camposMap_(prods), peoplePks: {} };
  Object.keys(tours || {}).forEach(k => ((tours[k] || {}).fields || []).forEach(f => { ctx.peoplePks[String(f)] = true; }));
  const ct = {}, cf = {}, rl = {};
  entries.forEach(e => {
    const b = e.b || {}, t = e.t || now, en = seenIn_(b);
    // customer types first; "ops" for a field = the customer's type by name rule is not a passenger
    (b.customers || []).forEach(c => {
      const k = ctKey_(c); if (k === 'n:') return;
      const o = ct[k] = ct[k] || { clave: k, t: t, en: en };
      o.nombre = custType_(c);
    });
    allCfvs_(b, null).forEach(x => {
      const k = cfKey_(x.v); if (k === 'n:') return;
      const o = cf[k] = cf[k] || { clave: k, pk: cfPk_(x.v), t: t, en: en, ops: false, ejemplo: '' };
      o.nombre = cfName_(x.v);
      if (x.level === 'customer' && x.ops) o.ops = true;
      if (!o.ejemplo) o.ejemplo = sampleValue_(x.v);
    });
    (((b.availability || {}).crew_members) || []).forEach(m => {
      const k = roleKey_(m); if (k === 'n:') return;
      const o = rl[k] = rl[k] || { clave: k, t: t, en: en };
      o.short = (m.role && m.role.short_name) || ''; o.nombre = (m.role && m.role.name) || '';
    });
  });
  const ctRows = Object.keys(ct).map(k => [k, ct[k].nombre, guessCtype_(ct[k].nombre), ESTADO_OK, ct[k].t, ct[k].en, '', 'Semilla', now]);
  const cfRows = Object.keys(cf).map(k => {
    const o = cf[k], g = guessFieldUso_(o.nombre, o.pk, { ops: o.ops, campos: ctx.campos, peoplePks: ctx.peoplePks });
    return [k, o.nombre, g.uso, g.prod, ESTADO_OK, o.t, o.en, o.ejemplo, '', 'Semilla', now];
  });
  const ruleRoles = (tarRows || []).map(r => norm_(r[0])).filter(x => x && x !== '*');
  const rolRows = Object.keys(rl).map(k => {
    const o = rl[k], tar = guessRolTarifa_(o.short);
    const nota = tar !== 'externo' && !ruleRoles.some(x => tar.indexOf(x) === 0) ? 'Sin regla en Tarifas' : '';
    return [k, o.short, o.nombre, tar, ESTADO_OK, o.t, o.en, nota, 'Semilla', now];
  });
  return { ctype: ctRows, field: cfRows, role: rolRows };
}

/** Sheets: every non-duplicate booking version in Raw, in order → [{b, t}] */
function rawEntries_(ss) {
  const raw = sheet_(ss, 'Raw', RAW_HEADERS), last = raw.getLastRow(), out = [];
  if (last < 2) return out;
  raw.getRange(2, 1, last - 1, RAW_HEADERS.length).getValues().forEach((v, i) => {
    if (v[2] === 'sí' || !v[3]) return;
    let json = String(v[11] || '');
    try {
      if (json.indexOf('DRIVE:') === 0) json = DriveApp.getFileById(json.slice(6)).getBlob().getDataAsString();
      const b = (JSON.parse(json) || {}).booking;
      if (b && b.pk) out.push({ b: b, t: v[0] });
    } catch (err) { logError_(ss, 'seed Raw fila ' + (i + 2), err, json); }
  });
  return out;
}
/** One-time + idempotent: Tours "Estado"/"Visto primero" columns, Tripulación "Rol clave" header */
function ensureTourCols_(ss) {
  const sh = sheetByName_(ss, 'Tours');
  if (!sh) return;
  if (sh.getRange(1, 8).getValue() !== TOURS_ESTADO_HDR) sh.getRange(1, 8).setValue(TOURS_ESTADO_HDR).setFontWeight('bold');
  if (sh.getRange(1, 9).getValue() !== TOURS_VISTO_HDR) sh.getRange(1, 9).setValue(TOURS_VISTO_HDR).setFontWeight('bold');
  const n = sh.getLastRow() - 1; if (n < 1) return;
  const vals = sh.getRange(2, 1, n, TOURS_COLS).getValues();
  const now = new Date();
  let changed = false;
  vals.forEach(r => {
    if (!r[0]) return;
    if (!String(r[7] || '').trim()) { r[7] = tourEstado_('', r[5]); changed = true; }
    if (r[7] === ESTADO_NUEVO && !r[8]) { r[8] = now; changed = true; }
  });
  if (changed) sh.getRange(2, 8, n, 2).setValues(vals.map(r => [r[7], r[8]]));
}
/**
 * Creates (and seeds from all of Raw) any mapping tab that doesn't exist yet. Never called by the webhook (too slow).
 * Returns true if it seeded something.
 */
function ensureMapeos_(ss) {
  loadTours_(ss);
  ensureTourCols_(ss);
  const trip = sheetByName_(ss, 'Tripulación');
  if (trip && trip.getRange(1, CREW_HEADERS.length).getValue() !== CREW_HEADERS[CREW_HEADERS.length - 1]) {
    trip.getRange(1, 1, 1, CREW_HEADERS.length).setValues([CREW_HEADERS]).setFontWeight('bold');
  }
  const missing = [CT_TAB, CF_TAB, ROL_TAB].filter(n => !sheetByName_(ss, n));
  if (!missing.length) return false;
  const tours = loadTours_(ss);
  const prodRows = readTab_(seedTab_(ss, 'Productos', PROD_HEADERS, PROD_SEED).getParent(), 'Productos', PROD_HEADERS);
  const tarRows = readTab_(seedTab_(ss, 'Tarifas', TAR_HEADERS, TAR_SEED).getParent(), 'Tarifas', TAR_HEADERS);
  const seed = seedMapeos_(rawEntries_(ss), prodRows, tarRows, tours, new Date());
  try {
    return lockedRun_(() => {
    const defs = [[CT_TAB, CT_HEADERS, seed.ctype], [CF_TAB, CF_HEADERS, seed.field], [ROL_TAB, ROL_HEADERS, seed.role]];
    let did = false;
    defs.forEach(([name, headers, rows]) => {
      if (sheetByName_(ss, name)) return; // created meanwhile
      const sh = ss.insertSheet(name);
      sh.getRange(1, 1, 1 + rows.length, headers.length).setValues([headers].concat(rows));
      sh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
      sh.setFrozenRows(1);
      did = true;
    });
    if (did) bumpMapVer_(); // round 54
    return did;
    }, 25000);
  } catch (err) { logError_(ss, 'Mapeos (semilla)', err, ''); return false; } // no lock: try again next time
}

// Admin: Estado → OK + values. Pure validation, returns the normalized values or throws a Spanish message.
const ITEM_TIPOS_ = ['compartido', 'privado', 'renta', 'otro'];
function validateMapeo_(kind, valores, ctx) {
  const v = valores || {}, ids = (ctx && ctx.prodIds) || [], barcos = (ctx && ctx.barcos) || [];
  const lc = x => String(x === null || x === undefined ? '' : x).toLowerCase().trim();
  if (kind === 'tipo') {
    const uso = lc(v.uso);
    if (USOS_CT.indexOf(uso) < 0) throw new Error('Uso inválido para el tipo de cliente');
    return { uso: uso };
  }
  if (kind === 'campo') {
    const uso = lc(v.uso);
    if (USOS_CF.indexOf(uso) < 0) throw new Error('Uso inválido para el campo');
    if (uso === 'producto') {
      const prod = String(v.prod === undefined || v.prod === null ? '' : v.prod).trim();
      if (!prod) throw new Error('Elige el producto');
      if (ids.indexOf(prod) < 0) throw new Error('Producto desconocido: ' + prod);
      return { uso: uso, prod: prod };
    }
    return { uso: uso, prod: '' };
  }
  if (kind === 'rol') {
    const t = norm_(v.tarifa);
    if (!t) throw new Error('Falta el rol de tarifa');
    if (t.length > 60) throw new Error('El rol es demasiado largo');
    return { tarifa: t };
  }
  if (kind === 'item') {
    const tipo = lc(v.tipo), barco = lc(v.barco);
    if (ITEM_TIPOS_.indexOf(tipo) < 0) throw new Error('Tipo de tour inválido');
    if (barcos.indexOf(barco) < 0) throw new Error('Tipo de barco inválido');
    const list = Array.isArray(v.fields) ? v.fields : String(v.fields || '').split(',');
    const fields = list.map(x => String(x).trim()).filter(String);
    if (fields.some(f => !/^\d+$/.test(f))) throw new Error('Los campos de personas deben ser números (pk)');
    const bit = lc(v.bitacora);
    if (bit !== 'sí' && bit !== 'si' && bit !== 'no') throw new Error('Bitácora debe ser sí o no');
    return { tipo: tipo, barco: barco, fields: fields.filter((f, i) => fields.indexOf(f) === i).join(','), bitacora: bit === 'no' ? 'no' : 'sí' };
  }
  throw new Error('Tipo de configuración desconocido');
}

// ---------------- Helpers ----------------
function typeSummary_(b, M) {
  const m = {};
  (b.customers || []).forEach(c => { // round 25: latest name of the customer type (Tipos de cliente tab) when mapped
    const e = M && M.ctype && M.ctype[ctKey_(c)]; const t = (e && e.nombre) || custType_(c); m[t] = (m[t] || 0) + 1; });
  return Object.entries(m).map(([t, n]) => n + '× ' + t).join(', ');
}
function money_(cents) {
  return (cents === undefined || cents === null || cents === '') ? '' : Number(cents) / 100;
}
function isDuplicate_(raw, hash) {
  const last = raw.getLastRow();
  if (last < 2) return false;
  const from = Math.max(2, last - 199);
  const vals = raw.getRange(from, 2, last - from + 1, 1).getValues();
  return vals.some(r => r[0] === hash);
}
function saveToDrive_(pk, now, body) {
  const name = 'Adventure Lab Ops – Raw JSON';
  const it = DriveApp.getFoldersByName(name);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(name);
  return folder.createFile('booking_' + (pk || 'x') + '_' + now.getTime() + '.json', body, 'application/json').getId();
}
function logError_(ss, where, err, body) {
  sheet_(ss, 'Errores', ['Fecha', 'Dónde', 'Error', 'Inicio del payload'])
    .appendRow([new Date(), where, String(err), String(body || '').slice(0, 500)]);
  bumpDataVer_(); // round 51: the connection screen counts today's Errores
}
function sha1_(s) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_1, s, Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}
function sheet_(ss, name, headers) {
  let s = sheetByName_(ss, name);
  if (!s) {
    s = ss.insertSheet(name);
    s.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold'); // round 145: written and flushed at once (Incidencias and Rentas externas lost it on a slow Google day and their first row was read as the header)
    s.setFrozenRows(1); SpreadsheetApp.flush();
  }
  return s;
}

// ---------------- Round 86: Incidencias (tab, FareHarbor sync) ----------------
const INC_TAB = 'Incidencias', INC_FOLDER = 'Adventure Lab Ops – Incidencias';
const INC_HEADERS = ['ID', 'Creada', 'Origen', 'Availability pk', 'Fecha', 'Item', 'Qué pasó', 'Personas', 'Reportada por', 'Resolución', 'Costo (MXN)', 'Cobrar a', 'Estado', 'Resuelta', 'Resuelta por', 'Anulado', 'Motivo', 'Ref FH', 'ID cliente', 'Foto', 'Correctivo ID', 'Barco dañado'];  // round 88: link to the Mantenimiento correctivo created for a damaged boat
const incId_ = () => 'IN' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
function incTab_(ss) {
  const fresh = !sheetByName_(ss, INC_TAB), sh = sheet_(ss, INC_TAB, INC_HEADERS);
  if (fresh) { try { sh.getRange(2, 5, 2000, 1).setNumberFormat('@'); } catch (e) {} } // Fecha stays text
  return sh;
}
/** Pure: Bitácora rows (BIT_HEADERS layout) → one entry per (booking pk, field pk) whose field has Uso 'incidencia' and non-empty text: [{ref, av, fecha, item, texto}] */
function incidenciasFhItems_(bit, M) {
  const by = {}, out = [];
  (bit || []).forEach(r => {
    if (!r || bitUso_(r, M).uso !== 'incidencia') return;
    const txt = String(r[9] === undefined || r[9] === null ? '' : r[9]).replace(/\s+/g, ' ').trim();
    if (!txt) return;
    const ref = String(r[4]) + '|' + String(r[7]);
    if (!by[ref]) { by[ref] = { ref: ref, av: String(r[0]), fecha: ymd_(r[1]), item: String(r[3] || ''), texto: txt }; out.push(by[ref]); }
    else if (txt.length > by[ref].texto.length) by[ref].texto = txt; // two customers of the same booking carry the same field: keep one
  });
  return out;
}
/**
 * Pure: FareHarbor items + existing Incidencias rows → {add: [new rows], upd: [{row (sheet row), texto}]}. Idempotent by Ref FH.
 * An annulled incident is never re-created; a resolved one is never touched; a pending one only gets its text updated when FareHarbor's text changed.
 */
function incidenciasFhPlan_(items, rows, now, idFn) {
  const by = {}; (rows || []).forEach((r, i) => { const ref = String(r[17] || ''); if (ref && !by[ref]) by[ref] = { r: r, row: i + 2 }; });
  const add = [], upd = [];
  (items || []).forEach(it => {
    const e = by[it.ref];
    if (!e) { add.push([idFn(), now, 'fareharbor', it.av, it.fecha, it.item, it.texto, '[]', 'FareHarbor', '', '', '', 'pendiente', '', '', '', '', it.ref, '', '']); by[it.ref] = { r: [], row: -1 }; }
    else if (e.row > 0 && !/^s/i.test(String(e.r[15] || '')) && String(e.r[12]).toLowerCase() !== 'resuelta' && String(e.r[6]) !== it.texto) upd.push({ row: e.row, texto: it.texto });
  });
  return { add: add, upd: upd };
}
/** Creates / updates the FareHarbor incidents of these Bitácora rows (cheap: nothing is read or created when there is no incident text). Returns {added, updated}. */
function incidenciasFhSync_(ss, bit, M, now) {
  const items = incidenciasFhItems_(bit, M);
  if (!items.length) return { added: 0, updated: 0 };
  const sh = incTab_(ss), n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, INC_HEADERS.length).getValues() : [];
  const plan = incidenciasFhPlan_(items, rows, now || new Date(), incId_);
  plan.add.forEach(r => sh.appendRow(r));
  plan.upd.forEach(x => sh.getRange(x.row, 7).setValue(x.texto));
  return { added: plan.add.length, updated: plan.upd.length };
}
if (typeof module !== 'undefined') module.exports = { esNoche_: esNoche_, msSinNoche_: msSinNoche_, RAMONA_ITEMS_, ramonaItemPax_, CONTEOS_TAB, CONTEOS_HEADERS, EST_TAB, EST_HEADERS, EST_PRIMERA, EST_CONCEPTOS, EST_GAS_SEED, EST_CFG_KEYS, estLunes_, estSemLabel_, estSeed_, estRowsFrom_, planMantProducto_, migrateMantProducto20261201_, MANT_PROD_ROW, estRowsTo_, estimadoDe_, estimadosDe_, gasolinaEstimada_, cierreSemana_, estSemanasPendientes_, estRecierres_, estAvisos_, estimadosReport_, planCafeProducto_, migrateCafeProducto20261130_, loadEstimados_, saveEstimados_, estManual_, CAFE_PROD_ROW, GAS_TAB, GAS_HEADERS, GAS_BARCOS_, gasNorm_, gasBarco_, gasGrupo_, gasolinaPlan_, appendGasolina_, loadGasCargas_, gasBoatsOf_, gasPrecio_, allocateGasolina_, gasHoras_, gasFuenteText_, gasFuenteParse_, ctKey_, cfKey_, roleKey_, guessCtype_, guessFieldUso_, guessRolTarifa_, camposMap_, typeUso_, fieldUso_, bitUso_, crewTarifa_,
  reportFileName_, archiveReport_, mapeosFromRows_, observe_, collectUnknowns_, seedMapeos_, validateMapeo_, toursFromRows_, tourEstado_, TOURS_SEED_ROWS: TOURS_SEED, USOS_CT, USOS_CF,
  CT_HEADERS, CF_HEADERS, ROL_HEADERS, CREW_HEADERS, BIT_HEADERS, ESTADO_NUEVO, ESTADO_OK, rawRowFor_, doPost, rebuildFinanzas, rebuildAll, ensureMapeos_, loadMapeos_,
  bumpDataVer_, bumpMapVer_, rebuildEstado_, rebuildPuedeIniciar_, rebuildFase2_, estRecalculo_, barcosDeCanceladas_, gasPorBarco_, gasSlots_, EST_BARCOS_, estConceptosDe_, gasPropia_, gasLH_, estSemanasCerradas_, rawdGet_, rawdPut_, rawdPrefetch_, rawdFaltan_, rawGrupos_, rawDriveIds_, rawPrewarm_, rawDriveFetch_, rebuildPrewarm_, errTempRegistrar_, bcStart_, PREWARM_MAX_RUNS, RAWD_MAX_CHUNKS, rebuildEnCurso_, finEstado_, finPuedeIniciar_, finEnCurso_, finCiclo_, finPieza_, finCierre_, finLimpiarCiclo_, finMarks_, FIN_RESERVE_MS, FIN_BUDGET_MS, prepAgotado_, esSantiago_, precioCero_, SANTIAGO_NOMBRE_, RAMONA_DEFAULTS, MIG_R84C_RAM, migrateRamonaTramos20261217_, ramonaCfg_, ramonaRenta_, ramonaPax_, ramonaPorSalida_, RES_SG, SAL_SG, esErrorTemporal_, ERROR_TEMPORAL_TXT, REBUILD_BUDGET_MS, rebuildFinanzasCuerpo_, registerUnknowns_, prepararMapeos, isoOf_, keptAmount_, cancelNetEstimate_, cancelIncome_, cancelAtOf_, cancelCells_, RES_KEPT, RES_CNET, RES_CSRC, RES_CTC, SAL_CANC, SAL_CCOBRO, SAL_CHORA, SAL_CMIN, parseCostos_, externoNota_, barcoNota_, rentaClave_, hhmmCell_, rentasActivas_, rentasPorSalida_, normRentaExterna_, RENTAS_TAB, RENTAS_HEADERS, exactNet_, montosKey_, sinIva_, netoReal_, montosDeFila_, ING_HEADERS, costoAdicionalText_, EXT_HEADERS, COSTO_HEADERS, observeNames_, mergeResNames_, applyResNames_, registerNames_, resName_, RECURSOS_HEADERS, RECURSOS_TAB, bitacoraNoAplica_, bitNoAplicaAv_, BIT_NO_APLICA_AV, bitacoraRuleStale_, markBitacoraSi_, BITACORA_RULE_V, checkinOf_, checkinSummary_, checkinText_, parseCheckin_, camposText_, phoneOf_, reservaRow_, importReport_, horaExtraQty_, planHoraExtraMigration_, checkTicked_, trasladoWays_, trasladoRate_, planTrasladoCampos_, planTrasladoTarifas_, migrateTrasladoCampos20261126_, migrateTrasladoTarifas20261126_, planTarifas4h_, migrateTarifas4h20261202_, planArceoTarifas_, migrateArceoTarifas20261211_, planTarifasR84_, migrateTarifasR84_, MIG_R84_TAR, finAvCola_, finAvEncolar_, finRapido, rapidoDia_, rapidoSumar_, RAPIDO_BUDGET_MS, reemplazarFilas_, migrateTriggerRapido20261217_, ARCEO_TARIFAS_, ARCEO_HX_ROW_, MIG_R74_IGN, horaExtraRate_, TAR4H_SEED, netEstimate_, AFIL_TAB, AFIL_HEADERS, AFIL_TIPOS, afilKey_, afilTipo_, afilObserve_, afilNuevos_, cfvTicked_, transporteMarcado_, hotelKey_, transporteAsignar_, transporteBookings_, planTransporteCampo_, migrateTransporteCampo20261204_, planCamposR58_, migrateCamposR58_, R58_CAMPOS, AJUSTE_HEADERS, ajusteNcEstado_, ajusteCuentaCosto_, ajRowPad_, AJ_NC, planCamposR85_, migrateCamposR85_, R85_CAMPOS, parseHorometro_, horometroLecturas_, horometroText_, horometroFromText_, horometroAlertas_, horometroCruce_, horometroPunto_, horometroPuntoSal_, SAL_HM, HM_TOL, planAfiliadosFH_, migrateAfiliadosFH20261206_, AFIL_FH_20261206, TRANSPORTE_RE, RES_TR, RES_REC, bookingResText_, CF_PK_TRANSPORTE, TRANSPORTE_HOTEL_DEFAULT, migratePagoSemana20261207_, migratePagoSemana20261218_, MIG_R100_PAY, MIG_R100_INI, migrateCafeGramos20261207_, migrateConceptoBarraYak20261207_, planPagoSemanaR63_, planConceptoR63_, MIG_R63_PAY, MIG_R63_CAF, MIG_R63_CON, migrateConteoInicial20261201_, conteoInicialPlan_, conteoInicialSistema_, CI_COMPRAS, finDebeCorrer_, sistemaInfo_, sistemaRows_, SISTEMA_KEYS, tiempoUpd_, sizeUpd_, tiemposInfo_, tiempoRec_, tamanoRec_, tiempoPost_, recalcAviso_, rebuildPrep_, prepSnap_, setFinDirty_, TRASLADO_FIELDS, TRASLADO_TAR_SEED, migrateHoraExtra20261126_, migratePersonasPrivado20261127_, planPersonasPrivado_, PERSONAS_PRIVADO_PKS, ajustesActivos_, ajustesPorSalida_, ajusteEvRows_, AJS_HEADERS, CONC_HEADERS, CONC_SEED, EV_HEADERS, loadIngresos_, moneyCells_, pricedFields_, descuentosText_, cargosText_, pagosText_, reembolsadoTotal_, frutaSalida_, bookingPax_, computeSalida_, opsType_, cfvNumber_, parseCsv_, parseReport_, parseMoney_, controlRows_, incomeCells_, findRate_, weekStart_, payDow_, payForSalida_, consumoSalida_, bitErrores_, bitErrorTexto_, allocateFruta_, esSunrise_, cafeCost_, cafePrecioKg_, cafeConteoFechas_, cafeNivel_, cafeRealG_, CAFE_CONTEO_MAX_DIAS, planCafeUnidad_, migrateCafeUnidad20261202_, cafeSalidaAplica_, cafeKg_, CAFE_GRAMOS_DEFAULT, CAFE_PRECIO_KG_DEFAULT, desayunoMarcado_, desayunoAplica_, desayunoCosto_, desayunoDetalle_, frutaElegible_, cafeMarcado_, cafeAplica_, frutaPersonas_, frutaCost_, regresoEnCero_, bitBarco_, bitBarcos_, custBarcoValue_, bitBarcoTyped_, BARCO_CAMPO_RE, opsSideCount_, boatsText_, boatLabels_, boatKey_, bitGrupos_, bitErroresBarcos_, regresoCeroBarcos_, regresoCeroTexto_, boatsFromText_, gasGrupos_, BIT_BARCO, BIT_BARCO_DESDE, SAL_BOATS, SAL_TITULAR, titularDe_, notasBitacora_, REGRESO_CERO_TXT, TAR_SEED, PROD_SEED, hoursBetween_, resourcesFrom_, resFromText_, salHeaderStale_, resHeaderStale_, planStaffMeals_, ensureStaffMeals_, RES_HEADERS, SAL_HEADERS };
if (typeof module !== 'undefined') Object.assign(module.exports, { hmNA_, bitFaltantes_, bitFaltantesAlertas_, INC_TAB, INC_HEADERS, INC_FOLDER, incidenciasFhItems_, incidenciasFhPlan_, incidenciasFhSync_, incTab_ });
