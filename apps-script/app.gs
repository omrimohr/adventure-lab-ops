/**
 * Adventure Lab Ops – App server (step 6)
 * ----------------------------------------------------------------
 * Extra file for the same Apps Script project as Code.gs (shares its globals:
 * sheet_, readTab_, seedTab_, writeTab_, fmtDate_, ymd_, norm_, consumoSalida_, rebuildFinanzas, TZ, *_HEADERS …).
 * Called through Code.gs doPost → apiResponse_ (type "api").
 *
 * Auth: tab Usuarios [Nombre, PIN, Rol, Activo] + tab Permisos [Permiso, Descripción, admin, op].
 *   Every public function takes the PIN first and re-checks user + permission on the server.
 * Writes only APPEND to log tabs (Compras, Ajustes, Comida empleado, Pagos, Revisiones); nothing is deleted.
 * Money in MXN. Dates 'yyyy-MM-dd' in TZ (the spreadsheet time zone must be America/Cancun, as for the rest of the DB).
 */

const USR_HEADERS = ['Nombre', 'PIN', 'Rol (admin/op)', 'Activo', 'Puesto', 'Reporta a']; // round 88: the ONE visible role is the 'Puesto' column (Director…Asistente); 'Rol (admin/op)' is derived from it (rolDePuesto_) and 'Reporta a' is no longer used (fixed hierarchy)
// // round 86: Puesto (job title) + Reporta a (hierarchy) are END columns; Rol stays the permission level
const PERM_HEADERS = ['Permiso', 'Descripción', 'admin', 'op', 'Director', 'Administración', 'Comercial', 'Coordinador', 'Asistente']; // round 94: one column per Puesto at the END; admin / op stay for users without a puesto (and rollback)
const PERM_PUESTOS = ['director', 'administracion', 'comercial', 'coordinador', 'asistente']; // column i of PERM_HEADERS = 4 + i
const MIG_R94_PERM = 'MIG_R94_PERM';
const REV_HEADERS = ['Availability pk', 'Por', 'Fecha/hora', 'ID cliente'];
const CID_HDR = 'ID cliente';
const CONFIG_HEADERS = ['Clave', 'Valor', 'Actualizado', 'Por'];
// App settings kept in tab "Config" (Clave | Valor). Add a key here + in validateConfig_ and it is validated, stored and returned by getData.
const CONFIG_DEFAULTS_ = { semana_inicio: 'jueves', semana_pago: 'jueves', gasolina_desde: '2026-12-01', gasolina_precio: '25', cafe_persona: '15', fruta_persona: '20', estimado_umbral: '5', cafe_gramos_salida: '150', cafe_precio_kg: '240', conteo_dia: 'domingo', conteo_hora: '17:00', conteo_avisar: 'Jesus, Carlos Navarro', transporte_hotel: '80', desayuno_cliente: '100', desayuno_instructor: '40', desayuno_cant_desde: '2026-12-05', ramona_persona: '300', ramona_min: '2000', ramona_max: '2500', ramona_pax_base: '6', ramona_desde: '2026-12-01', alerta_reporte_comercial: 'no', dia_pago: 'martes', review_pago_ta: '50', review_pago_vi: '50', review_pago_go: '50', review_pago_gy: '50', review_desde: '2027-01-01', bono_faltas: 'Omri, Jesus',  review_pago_ta: '50', review_pago_vi: '50', review_pago_go: '50', review_pago_gy: '50', review_desde: '2027-01-01' }; // round 100: dia_pago = weekday the eventuales are paid (label only) // round 68: La Ramona rental (per person / minimum / maximum per departure; date from which it applies) // round 52: SUP breakfast by quantity (MXN per client / per instructor; date from which the quantity fields rule)
// // round 49: ground transport MXN per hotel per day // round 40: weekly full stock count reminder (weekday, hour Cancún, who is reminded) // round 39: café = fixed grams per departure × price per kg (cafe_persona is obsolete: still readable, not used)
const CONFIG_HIDDEN_ = ['cafe_persona']; // obsolete keys: valid, kept in the Config tab, hidden from Configuración avanzada // round 37: estimado_umbral (%) // round 31: gasolina_desde = cutover Monday estimate → bitácora; gasolina_precio = placeholder MXN/L
const PERM_SEED_BASE = [
  ['compras', 'Agregar compras', 'sí', 'sí'],
  ['revisar', 'Marcar revisado', 'sí', 'sí'],
  ['pagar', 'Pagar eventuales', 'sí', 'no'],
  ['inventario', 'Inventario completo', 'sí', 'no'],
  ['ajuste', 'Ajustar inventario', 'sí', 'no'],
  ['editar', 'Editar o anular compras', 'sí', 'no'],
  ['comida', 'Registrar comida de empleado', 'sí', 'sí'],
  ['ajustes', 'Ajustes de pago y costos de salida', 'sí', 'sí'],
  ['activos', 'Activos y documentos', 'sí', 'sí'],
  ['config', 'Configuración (productos, tarifas, tours y permisos)', 'sí', 'no']
];
/** Round 94 (pure): a Permisos row with the 5 puesto cells copied from the group column (director / administración / comercial ← admin, coordinador / asistente ← op) */
function permRow_(r) { return [r[0], r[1], r[2], r[3], r[2], r[2], r[2], r[3], r[3]]; }
// round 136: Reviews is not a plain admin / op copy: every puesto but Asistente
const PERM_SEED = PERM_SEED_BASE.map(permRow_).concat([['reviews', 'Reviews', 'sí', 'no', 'sí', 'sí', 'sí', 'sí', 'no']]);
const BARCO_LABEL = { ponton: 'Pontón', catamaran: 'Catamarán', monocasco: 'Monocasco', hobie: 'Hobie', sup: 'Tablas SUP', kayak: 'Kayaks', otro: 'Otro' };
const ROL_LABEL = { 'capitan': 'Capitán', 'marinero': 'Marinero', 'guia': 'Guía', 'instructor lider': 'Instructor líder', 'instructor asistente': 'Instructor asistente', 'instructor': 'Instructor', 'auxiliar': 'Auxiliar' };
const TICKETS_FOLDER = 'Adventure Lab Ops – Tickets';
const FEEDBACK_FOLDER = 'Adventure Lab Ops – Feedback';
const FEEDBACK_HEADERS = ['ID', 'Fecha', 'Usuario', 'Rol', 'Tipo', 'Texto', 'Pantalla', 'Fecha app', 'Versión', 'Captura', 'Estado', 'Notas', 'Actualizado', 'ID cliente'];
const FB_ESTADOS = ['Nuevo', 'En curso', 'Resuelto', 'Descartado'];
const FB_TIPOS = ['Error', 'Sugerencia'];
const FB_MAX_IMG = 3500000; // characters of the base64 data URL (≈2.5 MB of image)

// ---------------- API entry (called from Code.gs doPost) ----------------
// The app (GitHub Pages) POSTs {type:'api', fn, args}; every function re-checks the PIN itself.
// Round 43: calls that never change data finanzas depends on (everything else marks FIN_DIRTY after it succeeds)
const API_NO_FIN_ = { mgEstado: 1, mgGuardar: 1, accEntrar: 1, accPedirCodigo: 1, accVerCodigo: 1, accNuevaClave: 1, accReto: 1, accPkCrear: 1, accPkAbrir: 1, accAbrirClave: 1, accCambiarClave: 1, accSalir: 1, accDe: 1, accCerrar: 1, accGuardar: 1, accInvitar: 1, accPin: 1, getReviews: 1, getBonos: 1, saveBonoRegla: 1, opinionCliente: 1, apifyEstado: 1, apifyGuardar: 1, login: 1, getData: 1, refreshFin: 1, recalcular: 1, stockReport: 1, gasolinaReport: 1, estimadosReport: 1, reporteMensual: 1, eventualesReport: 1, activosReport: 1, getActivos: 1, getMantenimiento: 1, getInventario: 1, activosStats: 1, getArchivoActivo: 1, importarArchivosMonday: 1, verificarLecturaBatch: 1, listUsers: 1, cfgAvEstado: 1, cfgAvUnlock: 1, cfgAvGet: 1, cfgAvItemCampos: 1, fhLectorEstado: 1, fhLectorGuardar: 1, fhActualizar: 1, fhmEstado: 1, fhmQuitar: 1, fhmProbar: 1 };
/** Round 46c (pure): an Errores row that only means 'lock busy, saved in Raw, applied by the next run' (no data lost). */
// Round 102: any Google transient message (e.g. a migration's "Service Spreadsheets timed out") is a wait, not an error
function esperaErr_(txt) { const t = String(txt || ''); return /^Sin candado|^Error temporal de Google|^Cortado por Google/i.test(t) || esErrorTemporal_(t); }

/** Round 54: API functions that write the mapping tabs / Usuarios (MAP_VER bump after the call, also when it throws) */
/** Round 75: Activos writers change what getData shows (DATA_VER bump) but nothing finanzas reads, so they never set FIN_DIRTY */
const ACT_WRITERS_ = { addTarea: 1, completarTarea: 1, anularTarea: 1, revisarTarea: 1, editTarea: 1, subTarea: 1, checkResp: 1, addIncidencia: 1, editIncidencia: 1, resolverIncidencia: 1, anularIncidencia: 1, pedirAjusteNC: 1, autorizarAjusteNC: 1, addCorrectivo: 1, cerrarCorrectivo: 1, costoCorrectivo: 1, anularCorrectivo: 1, savePreventivo: 1, quitarPreventivo: 1, hechoPreventivo: 1, deshacerPreventivo: 1, saveActivo: 1, saveInventario: 1, quitarInventario: 1, revisarInventario: 1, eliminarActivo: 1, addDocumentoActivo: 1, anularDocumentoActivo: 1, importarArchivosMonday: 1, editReview: 1, addReview: 1, addFalta: 1, anularFalta: 1 };
const MAP_WRITERS_ = { setMapeo: true, setConfigAvanzada: true, cfgAvRevertir: true, saveUser: true, saveTourBarco: true };
function apiResponse_(p) {
  const map = { login: login, getData: getData, addCompra: addCompra, anularCompra: anularCompra, editCompra: editCompra,
    addAjuste: addAjuste, pedirAjusteNC: pedirAjusteNC, autorizarAjusteNC: autorizarAjusteNC, getMantenimiento: getMantenimiento, addCorrectivo: addCorrectivo, cerrarCorrectivo: cerrarCorrectivo, costoCorrectivo: costoCorrectivo, anularCorrectivo: anularCorrectivo, savePreventivo: savePreventivo, quitarPreventivo: quitarPreventivo, hechoPreventivo: hechoPreventivo, deshacerPreventivo: deshacerPreventivo, addConteo: addConteo, addComida: addComida, markPaid: markPaid, markRev: markRev,
    saveProducto: saveProducto, saveTarifa: saveTarifa, savePerm: savePerm, saveTourBarco: saveTourBarco, setMapeo: setMapeo, refreshFin: refreshFin, recalcular: recalcular, fhActualizar: typeof fhActualizar === 'function' ? fhActualizar : undefined, fhLectorEstado: typeof fhLectorEstado === 'function' ? fhLectorEstado : undefined, fhLectorGuardar: typeof fhLectorGuardar === 'function' ? fhLectorGuardar : undefined, fhmEstado: typeof fhmEstado === 'function' ? fhmEstado : undefined, fhmQuitar: typeof fhmQuitar === 'function' ? fhmQuitar : undefined, fhmProbar: typeof fhmProbar === 'function' ? fhmProbar : undefined, stockReport: stockReport, gasolinaReport: gasolinaReport, estimadosReport: estimadosReport, cerrarSemana: cerrarSemana, reporteSemanal: reporteSemanal, reporteMensual: reporteMensual, cerrarReporte: cerrarReporte, reabrirReporte: reabrirReporte, guardarReunion: guardarReunion,
    getReviews: typeof getReviews === 'function' ? getReviews : undefined, editReview: typeof editReview === 'function' ? editReview : undefined, getBonos: typeof getBonos === 'function' ? getBonos : undefined, addFalta: typeof addFalta === 'function' ? addFalta : undefined, anularFalta: typeof anularFalta === 'function' ? anularFalta : undefined, saveBonoRegla: typeof saveBonoRegla === 'function' ? saveBonoRegla : undefined, addReview: typeof addReview === 'function' ? addReview : undefined, opinionCliente: typeof opinionCliente === 'function' ? opinionCliente : undefined, apifyEstado: typeof apifyEstado === 'function' ? apifyEstado : undefined, apifyGuardar: typeof apifyGuardar === 'function' ? apifyGuardar : undefined,
    addTarea: addTarea, completarTarea: completarTarea, anularTarea: anularTarea, revisarTarea: revisarTarea, editTarea: editTarea, subTarea: subTarea, checkResp: checkResp, addIncidencia: addIncidencia, editIncidencia: editIncidencia, resolverIncidencia: resolverIncidencia, anularIncidencia: anularIncidencia,
    addFeedback: addFeedback, setFeedbackEstado: setFeedbackEstado, eventualesReport: eventualesReport, listUsers: listUsers, saveUser: saveUser,
    addAjusteSalida: addAjusteSalida, anularAjusteSalida: anularAjusteSalida, saveConcepto: saveConcepto, addRentaExterna: addRentaExterna, anularRentaExterna: anularRentaExterna,
    getActivos: getActivos, getInventario: getInventario, saveInventario: saveInventario, quitarInventario: quitarInventario, revisarInventario: revisarInventario, activosStats: activosStats, saveActivo: saveActivo, addDocumentoActivo: addDocumentoActivo, anularDocumentoActivo: anularDocumentoActivo, eliminarActivo: eliminarActivo, getArchivoActivo: getArchivoActivo, importarArchivosMonday: importarArchivosMonday, verificarLecturaBatch: verificarLecturaBatch, activosReport: activosReport,
    cfgAvEstado: cfgAvEstado, cfgAvUnlock: cfgAvUnlock, cfgAvChangeCode: cfgAvChangeCode, cfgAvGet: cfgAvGet, cfgAvItemCampos: cfgAvItemCampos, setConfigAvanzada: setConfigAvanzada, cfgAvRevertir: cfgAvRevertir,
    // Round 147: accounts (cuentas.gs)
    mgEstado: typeof mgEstado === 'function' ? mgEstado : undefined, mgGuardar: typeof mgGuardar === 'function' ? mgGuardar : undefined,
    accEntrar: typeof accEntrar === 'function' ? accEntrar : undefined, accPedirCodigo: typeof accPedirCodigo === 'function' ? accPedirCodigo : undefined, accVerCodigo: typeof accVerCodigo === 'function' ? accVerCodigo : undefined, accNuevaClave: typeof accNuevaClave === 'function' ? accNuevaClave : undefined, accReto: typeof accReto === 'function' ? accReto : undefined, accPkCrear: typeof accPkCrear === 'function' ? accPkCrear : undefined, accPkAbrir: typeof accPkAbrir === 'function' ? accPkAbrir : undefined, accAbrirClave: typeof accAbrirClave === 'function' ? accAbrirClave : undefined, accCambiarClave: typeof accCambiarClave === 'function' ? accCambiarClave : undefined, accSalir: typeof accSalir === 'function' ? accSalir : undefined, accDe: typeof accDe === 'function' ? accDe : undefined, accCerrar: typeof accCerrar === 'function' ? accCerrar : undefined, accGuardar: typeof accGuardar === 'function' ? accGuardar : undefined, accInvitar: typeof accInvitar === 'function' ? accInvitar : undefined, accPin: typeof accPin === 'function' ? accPin : undefined,
    // Beneficios de Afiliados (vendedores.gs)
    vdPublico: vdPublico, vdRegistro: vdRegistro, vdLogin: vdLogin, vdMe: vdMe, vdCanjear: vdCanjear, vdPedirVisita: vdPedirVisita, vdPedirBono: vdPedirBono,
    vdAdmin: vdAdmin, vdAdminSync: vdAdminSync, vdAprobar: vdAprobar, vdSetEstado: vdSetEstado, vdEditarVendedor: vdEditarVendedor, vdAsignar: vdAsignar, vdSellos: vdSellos,
    vdRetoCumplido: vdRetoCumplido, vdCanjeEstado: vdCanjeEstado, vdBonoEstado: vdBonoEstado, vdSetCfg: vdSetCfg, vdSavePremio: vdSavePremio, vdSetAfiliado: vdSetAfiliado, vdAviso: vdAviso };
  let out;
  try {
    const f = map[String(p.fn)];
    if (!f) throw new Error('Función desconocida');
    out = { ok: true, result: f.apply(null, Array.isArray(p.args) ? p.args : []) };
    if (ACT_WRITERS_[String(p.fn)]) bumpDataVer_();
    else if (!API_NO_FIN_[String(p.fn)] && !/^vd/.test(String(p.fn))) { setFinDirty_(); bumpDataVer_(); } // round 43: any write may change what finanzas reads; round 51: and what getData caches
    if (MAP_WRITERS_[String(p.fn)]) bumpMapVer_(); // round 54: belt and braces: the writers themselves bump too
    if (!API_NO_FIN_[String(p.fn)] && !/^vd/.test(String(p.fn))) gdWarmTrasEscritura_(ss_()); // round 95: the next open after a write is a hit (only while the warm-up is cheap)
  } catch (e) { out = { ok: false, error: String((e && e.message) || e) }; if (!API_NO_FIN_[String(p.fn)] && !/^vd/.test(String(p.fn))) bumpDataVer_(); if (MAP_WRITERS_[String(p.fn)]) bumpMapVer_(); } // a write that failed half-way may still have changed a tab
  if (out.ok && typeof accRenovar_ === 'function' && Array.isArray(p.args)) { const tk = accRenovar_(p.args[0]); if (tk) out.tk = tk; } // round 147: the session stays open while it is used
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------- Pure helpers (unit-tested in node) ----------------
function str_(v) { return v instanceof Date ? fmtCell_(v) : (v === null || v === undefined ? '' : String(v)); }
function numOr_(v, d) { const n = Number(v); return (v === '' || v === null || v === undefined || isNaN(n)) ? d : n; }
function validYmd_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? String(s) : ''; }
function yes_(v) { return /^s/i.test(String(v || '')); }
function notNo_(v) { return !/^n/i.test(String(v || '')); }
function clean_(s, max) { return String(s === null || s === undefined ? '' : s).replace(/\s*\|\s*/g, ' / ').trim().slice(0, max || 300); }
function pluralEs_(s) { s = String(s || ''); if (/^(kg|g|gr|mg|l|lt|ml|oz|lb|cm|m|km|pz|pza)\.?$/i.test(s.trim())) return s; return /[aeiouáéíóú]$/i.test(s) ? s + 's' : /s$/i.test(s) ? s : s + 'es'; }
// PINs can come back from Sheets as numbers (leading zeros lost)
function pinStr_(v) { return typeof v === 'number' ? String(v).padStart(4, '0') : String(v === null || v === undefined ? '' : v).trim(); }

function findUser_(rows, pin) {
  const p = pinStr_(pin);
  if (!p) return null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r[0] === '' || !notNo_(r[3])) continue;
    if (pinStr_(r[1]) === p) return { nombre: String(r[0]).trim(), rol: rolEfectivo_(r[2], r[4]), puesto: puestoNorm_(r[4]), reporta: String(r[5] === undefined || r[5] === null ? '' : r[5]).trim() };
  }
  return null;
}
/** Permisos rows → {admin, op, director, administracion, comercial, coordinador, asistente: {perm:bool}}. A puesto cell left EMPTY (sheet not migrated yet) follows its old group column. Admin and Director always keep 'config'. */
function permsFromRows_(rows) {
  const out = { admin: {}, op: {} };
  PERM_PUESTOS.forEach(p => { out[p] = {}; });
  rows.forEach(r => {
    if (r[0] === '') return;
    out.admin[r[0]] = yes_(r[2]); out.op[r[0]] = yes_(r[3]);
    PERM_PUESTOS.forEach((p, i) => { const c = r[4 + i]; out[p][r[0]] = (c === '' || c === undefined || c === null) ? (ROL_DE_PUESTO_[p] === 'admin' ? out.admin[r[0]] : out.op[r[0]]) : yes_(c); });
  });
  out.admin.config = true; out.director.config = true;
  return out;
}
/** `who` = a user {rol, puesto} (a user WITH a puesto uses that puesto's column, else the rol admin/op column) or a plain rol string (old callers). */
function permOk_(perms, who, perm) {
  const rol = who && typeof who === 'object' ? who.rol : who, puesto = who && typeof who === 'object' ? who.puesto : '';
  if (puesto && perms[puesto]) return perm === 'config' && puesto === 'director' ? true : !!perms[puesto][perm];
  if (rol === 'admin' && perm === 'config') return true;
  return !!(perms[rol] && perms[rol][perm]);
}

// Product / purchase mapping
function guessIcon_(id, group) {
  const m = { cer: '🍺', agu: '💧', ref: '🥤', coc: '🥤', vin: '🍷', jug: '🧃', gas: '⛽', hie: '🧊', fru: '🍉', des: '🍳', caf: '☕', mnt: '🔧', cde: '🍽️', cda: '🍽️' };
  if (m[id]) return m[id];
  const g = { 'Bebidas': '🥤', 'Combustible': '⛽', 'Consumo directo': '🧊', 'Comida empleado': '🍽️', 'Mantenimiento': '🔧' };
  return g[group] || '📦';
}
function guessUnitIcon_(unit) { const u = norm_(unit); return u === 'lata' ? '🥫' : u === 'botella' ? '🍶' : ''; }

/** Productos rows (13 cols: 11 standard + Icono + Empaque) → items shaped like the app's S.items */
function buildItems_(prodRows, lastCost) {
  return prodRows.filter(r => r[0] !== '').map(r => {
    const id = String(r[0]), unit = String(r[3] || 'unidad'), pack = Math.max(1, numOr_(r[4], 1));
    const cost = numOr_(r[8], 0);
    return {
      id: id, name: String(r[1] || id), icon: String(r[11] || '') || guessIcon_(id, r[2]), unitIcon: guessUnitIcon_(unit),
      controlStock: yes_(r[5]), group: String(r[2] || ''), unit: unit, units: pluralEs_(unit), pack: pack,
      packName: String(r[12] || '') || (pack > 1 ? 'caja' : unit),
      price: lastCost[id] !== undefined ? lastCost[id] : cost, // current unit cost = last purchase price, else Productos cost
      min: numOr_(r[6], 0), field: String(r[7] || ''), active: notNo_(r[9])
    };
  });
}
const NOTE_RE_ = { anul: /^Anulada (\d{4}-\d{2}-\d{2}): (.*)$/, edit: /^Editada (\d{4}-\d{2}-\d{2}) → (\S+): (.*)$/, corr: /^Corrige (\S+) (\d{4}-\d{2}-\d{2}): (.*)$/ };
function appendNote_(note, marker) { return note ? note + ' | ' + marker : marker; }
/** Compras rows → [{id,d,sup,lines,ticket,note,annulled,hasta,history}] (one purchase = rows sharing Compra ID) */
function groupCompras_(rows) {
  const by = {}, order = [];
  rows.forEach(r => {
    if (r[0] === '') return;
    const id = String(r[0]);
    let c = by[id];
    if (!c) {
      c = by[id] = { id: id, d: ymd_(r[1]), sup: String(r[2] || ''), lines: [], ticket: String(r[9] || ''), note: '', annulled: /anul/i.test(String(r[10])),
        hasta: r[7] ? ymd_(r[7]) : '', history: [], _raw: String(r[8] || ''), reg: ymd_(r[11]) || ymd_(r[1]), por: String(r[12] || ''), cid: String(r[13] || ''),
        barco: String(r[14] || ''), mant: String(r[15] || '') }; // round 38
      order.push(id);
    }
    c.lines.push({ i: String(r[3]), q: numOr_(r[4], 0), p: numOr_(r[5], 0) });
  });
  return order.map(id => {
    const c = by[id], parts = c._raw ? c._raw.split(' | ') : [], keep = [];
    c.history.push({ d: c.reg, a: 'Registrada' + (c.por ? ' · ' + c.por : ''), r: '' });
    parts.forEach(p => {
      let m;
      if ((m = NOTE_RE_.corr.exec(p))) c.history.push({ d: m[2], a: 'Corrige a ' + m[1], r: m[3] });
      else if ((m = NOTE_RE_.anul.exec(p))) c.history.push({ d: m[1], a: 'Anulada', r: m[2] });
      else if ((m = NOTE_RE_.edit.exec(p))) c.history.push({ d: m[1], a: 'Editada (reemplazada por ' + m[2] + ')', r: m[3] });
      else keep.push(p);
    });
    c.note = keep.join(' | ');
    delete c._raw; delete c.reg; delete c.por;
    return c;
  }).sort((a, b) => a.d.localeCompare(b.d) || a.id.localeCompare(b.id));
}
/** Last purchase price per product (active purchases only, by date) — same rule as rebuildFinanzas */
function lastCostFrom_(purchases) {
  const out = {};
  purchases.filter(c => !c.annulled).sort((a, b) => a.d.localeCompare(b.d)).forEach(c => c.lines.forEach(l => { out[l.i] = l.p; }));
  return out;
}
function priceLogFrom_(purchases) {
  const out = {};
  purchases.filter(c => !c.annulled).forEach(c => c.lines.forEach(l => {
    const a = out[l.i] = out[l.i] || [];
    if (!a.length || a[a.length - 1].p !== l.p) a.push({ d: c.d, p: l.p, cid: c.id });
  }));
  return out;
}
/**
 * Stock ledger. Purchases +q (annulled ones also get an opposite 'Compra anulada' move so the net is 0),
 * Ajustes ±q, and consumption −q per departure (bitácora salida − regreso, only departures up to today —
 * same rule as the Stock tab). Cost-only products (controlStock = no) are flagged noStock.
 * ctx: {items, purchases, ajustes (rows), salidas (rows), bitBy {pk:[rows]}, productos [{id,campo}], today, M (field mapping, optional)}
 */
function buildMoves_(ctx) {
  const it = {}; ctx.items.forEach(i => { it[i.id] = i; });
  const mv = [];
  ctx.purchases.forEach(c => c.lines.forEach(l => {
    const p = it[l.i]; if (!p) return;
    mv.push({ d: c.d, i: l.i, q: l.q, c: l.p, t: 'Compra', ref: c.sup, cid: c.id, noStock: !p.controlStock });
    if (c.annulled) {
      const h = c.history.filter(x => !/^Registrada/.test(x.a)).pop() || {};
      mv.push({ d: h.d || c.d, i: l.i, q: -l.q, c: l.p, t: 'Compra anulada', ref: h.r || '', cid: c.id, noStock: !p.controlStock });
    }
  }));
  ctx.ajustes.forEach(a => {
    const p = it[String(a[1])]; if (!p || a[2] === '') return;
    const mot = String(a[3] || '');
    mv.push(({ d: ymd_(a[0]), i: p.id, q: Number(a[2]) || 0, c: p.price, t: mot === 'Inventario completo' ? mot : 'Ajuste · ' + (mot || 'Ajuste'), ref: String(a[4] || mot), noStock: !p.controlStock,
      aj: true, mot: mot, nota: String(a[4] || ''), por: String(a[5] || ''), k: String(a[7] || '') }));
    const mm = mv[mv.length - 1];
    mm.rw = a._row || 0; mm.rg = a[6] && typeof a[6].getTime === 'function' ? a[6].getTime() : (Date.parse(a[6]) || 0); // round 85: row number + registrado identify an adjustment without a cid
    const nc = ajusteNcEstado_(a[8]); if (nc) { mm.nc = nc; mm.ncp = String(a[9] || ''); mm.ncf = a[10] ? ymd_(a[10]) : ''; }
  });
  ctx.salidas.forEach(s => {
    const bits = ctx.bitBy[String(s[0])];
    if (!bits || !bits.length) return; // no bitácora lines → no consumption (and no date formatting needed)
    const fecha = fmtDate_(s[6], 'yyyy-MM-dd');
    if (!fecha || fecha > ctx.today) return;
    const cons = consumoSalida_(bits, ctx.productos, ctx.M);
    Object.keys(cons).forEach(id => {
      const p = it[id]; if (!p || !p.controlStock) return;
      mv.push({ d: fecha, i: id, q: -cons[id], c: p.price, t: 'Bitácora', ref: fmtDate_(s[6], 'HH:mm') + ' ' + s[2], dep: String(s[0]) });
    });
  });
  // round 39: café = fixed kg per departure where it applies (ctx.cafeKg {availability pk: kg}); stock only, never a Bebidas cost
  const pc = it.caf;
  if (pc && pc.controlStock && ctx.cafeKg) ctx.salidas.forEach(s => {
    const kg = ctx.cafeKg[String(s[0])]; if (!(kg > 0)) return;
    const fecha = fmtDate_(s[6], 'yyyy-MM-dd'); if (!fecha || fecha > ctx.today) return;
    mv.push({ d: fecha, i: 'caf', q: -kg, c: pc.price, t: 'Bitácora', ref: fmtDate_(s[6], 'HH:mm') + ' ' + s[2] + ' · café', dep: String(s[0]) });
  });
  return mv.map((m, n) => ({ m: m, n: n })).sort((a, b) => a.m.d.localeCompare(b.m.d) || a.n - b.n).map(x => x.m);
}
/** Round 39: {availability pk: kg of café} for the departures where café applies (stock consumption only). Same rule as Costos salida (cafeSalidaAplica_); grams = the Estimados cafe_g of the departure's week. */
function cafeKgMap_(ss, salidas, bitBy, productos, M, cfg, barcos, estRows0, tours0) { // round 51: getData passes the Estimados rows and the Tours map it already read
  const out = {}, estRows = estRows0 || loadEstimados_(ss), seed = estSeed_(cfg);
  let tours = tours0 || null, bar = barcos || null; // round 53: Tours barco map read ONCE (was one ensureBarco_ sheet read per departure: ~2 min in the stock report)
  salidas.forEach(s => {
    const pk = String(s[0]), bits = bitBy[pk];
    bar = bar || ensureBarco_(ss);
    const barco = bar[String(s[1])] || '';
    if (barco !== 'sup' && !(bits && bits.length)) return; // no checkbox row and not a SUP tour → café cannot apply
    const paxN = Number(String(s[9]).replace(/[^\d.]/g, '')) || 0; if (!(paxN > 0)) return;
    tours = tours || loadToursCache_(ss);
    if (!cafeSalidaAplica_(bits, M, productos, barco, (tours[String(s[1])] || {}).tipo, fmtDate_(s[6], 'HH:mm'), paxN)) return;
    const kg = cafeKg_(true, estimadosDe_(estRows, fmtDate_(s[6], 'yyyy-MM-dd'), seed).cafe_g); if (kg > 0) out[pk] = kg;
  });
  return out;
}
function cafeKgFor_(ss, salidas, bitBy, prodRows, M) {
  return cafeKgMap_(ss, salidas, bitBy, prodRows.filter(r => r[0] !== '' && notNo_(r[9])).map(r => ({ id: String(r[0]), campo: r[7] })), M || loadMapeos_(ss), readConfig_(ss));
}
function stockMap_(moves) {
  const s = {};
  moves.forEach(m => { if (!m.noStock) s[m.i] = Math.round(((s[m.i] || 0) + m.q) * 1e6) / 1e6; });
  return s;
}
/** counts {id: counted} vs system stock → [{i, diff}] for controlled, active products that differ */
function countDiffs_(counts, items, stock) {
  const out = [];
  items.forEach(i => {
    if (!i.controlStock || !i.active || counts[i.id] === undefined || counts[i.id] === '' || counts[i.id] === null) return;
    const c = Number(counts[i.id]);
    if (!isFinite(c) || c < 0) throw new Error('Conteo inválido: ' + i.name);
    const d = Math.round((c - (stock[i.id] || 0)) * 1e6) / 1e6;
    if (d !== 0) out.push({ i: i.id, diff: d });
  });
  return out;
}
/** Validates cart lines against known product ids → [{i,q,p}] */
function cleanLines_(lines, ids) {
  const set = {}; ids.forEach(i => { set[i] = true; });
  return (lines || []).map(l => ({ i: String(l.i || ''), q: Number(l.q), p: Number(l.p) })).filter(l => l.q > 0).map(l => {
    if (!set[l.i]) throw new Error('Producto desconocido: ' + l.i);
    if (!isFinite(l.q) || !isFinite(l.p) || l.p < 0) throw new Error('Cantidad o precio inválido');
    return { i: l.i, q: l.q, p: l.p };
  });
}
function slugId_(name, taken) {
  const base = (norm_(name).replace(/[^a-z0-9]/g, '').slice(0, 3) || 'prd');
  let id = base, n = 2;
  while (taken.indexOf(id) >= 0) id = base + (n++);
  return id;
}

// Tarifas → readable labels for the rates screen
function rateLabel_(r) {
  const rol = norm_(r[0]), barco = norm_(r[1]), desde = r[2], hasta = r[3], item = String(r[4] || ''), persona = String(r[5] || '');
  const special = { 'hora extra': 'Hora extra (capitán y marinero)', 'cancelado': 'Tour cancelado con tripulación', 'festivo': 'Día festivo', 'traslado': 'Traslado' };
  if (rol === 'traslado') return 'Traslado por trayecto · ' + (barco && barco !== '*' ? (BARCO_LABEL[barco] || barco).toLowerCase() : 'otros barcos'); // round 21
  if (special[rol]) return special[rol] + (persona && rol === 'hora extra' ? ' · ' + persona : ''); // round 74
  let l = persona && (rol === '*' || !rol) ? persona + ' (tarifa especial)' : (ROL_LABEL[rol] || (rol && rol !== '*' ? rol.charAt(0).toUpperCase() + rol.slice(1) : 'Cualquier rol'));
  if (persona && rol !== '*' && rol) l += ' · ' + persona;
  if (barco && barco !== '*') l += ' · ' + (BARCO_LABEL[barco] || barco).toLowerCase();
  if (item) l += ' ' + item;
  const hi = hasta !== '' && Number(hasta) < 99, lo = desde !== '' && Number(desde) > 0;
  if (hi && lo) l += ' (' + desde + '–' + hasta + ' h)';
  else if (hi) l += ' (hasta ' + hasta + ' h)';
  else if (lo) l += ' (más de ' + desde + ' h)';
  return l;
}
function buildRates_(rows) {
  const out = [];
  rows.forEach((r, i) => {
    if (r[0] === '' || norm_(r[0]) === 'cancelado') return; // round 24: the automatic 50% rule is gone; an old Tarifas row stays in the sheet but is no longer shown or read
    out.push({ id: i + 2, l: rateLabel_(r), amt: r[6] === '' ? '' : Number(r[6]), u: String(r[7] || 'salida'), note: String(r[8] || ''), pending: r[6] === '' });
  });
  return out;
}

// Revisions (latest wins) and display
function latestRevs_(rows, today) {
  const out = {};
  rows.forEach(r => {
    if (r[0] === '') return;
    const d = r[2] instanceof Date ? r[2] : new Date(r[2]);
    const t = isNaN(d) ? 0 : d.getTime(), k = String(r[0]);
    if (!out[k] || t >= out[k].t) {
      const day = isNaN(d) ? '' : fmtDate_(d, 'yyyy-MM-dd'), hm = isNaN(d) ? '' : fmtDate_(d, 'HH:mm');
      out[k] = { t: t, by: String(r[1] || ''), at: day === today ? hm : (day ? day.slice(8) + '/' + day.slice(5, 7) + ' ' + hm : ''), day: day, hm: hm };
    }
  });
  Object.keys(out).forEach(k => { out[k] = { by: out[k].by, at: out[k].at, day: out[k].day, hm: out[k].hm }; }); // day/hm: the app formats the date itself
  return out;
}
/** round 25: current FareHarbor short name of a Tripulación row's role (Roles tab, by Rol clave); the stored payload name as fallback */
function roleName_(row, M) {
  const k = row[8] ? String(row[8]) : '';
  const e = M && M.role && k ? M.role[k] : null;
  return (e && e.nombre) || String(row[4] || '');
}
function roleLabel_(rol) {
  const n = norm_(rol);
  return ROL_LABEL[n] || (n ? String(rol).trim() : '');
}
/** Bitácora rows of ONE departure → {out:{prodId:q}, back:{…}} (fruit counts people, not stock: skipped like consumoSalida_). Matched by field pk (Campos tab). */
function bitQty_(bitRows, productos, M) {
  const active = {}; productos.forEach(p => { active[p.id] = true; });
  const out = {}, back = {};
  bitRows.forEach(b => {
    if (b[8] === '' || isNaN(Number(b[8]))) return;
    const u = bitUso_(b, M, productos);
    const id = u.uso === 'producto' ? u.prod : ''; if (!id || id === 'fru' || !active[id]) return;
    const t = b[5] === 'Salida' ? out : back;
    t[id] = (t[id] || 0) + Number(b[8]);
  });
  return { out: out, back: back };
}
function extrasText_(bitRows, M, skipAdic) {
  const parts = [];
  bitRows.forEach(b => {
    const c = String(b[6] || ''), uso = bitUso_(b, M).uso;
    if (uso !== 'extras' && uso !== 'costo adicional') return;
    const adic = uso === 'costo adicional';
    if (adic && skipAdic) return; // shown (parsed) under Costos
    if (b[9] !== '' && b[9] !== null) parts.push(adic ? c + ': ' + b[9] : String(b[9]));
    else if (b[8] !== '' && Number(b[8])) parts.push(c + ': ' + (adic || /costo/i.test(c) ? '$' : '') + b[8]);
  });
  return parts.join(' · ');
}
/**
 * Departures of a date window, one object each. inp = all rows already read:
 * {desde,hasta, salidas, reservas, crew, bit, ev (Eventuales), ext (Externos), costos, revs {pk:{by,at}}, barcos {itemPk:barco}, productos}
 */
/** Fast date-window test on a Salidas 'Inicio' value: ISO strings far outside the window are rejected without Utilities.formatDate (slow in Apps Script) */
function windowTest_(desde, hasta) {
  const lo = addDays_(desde, -1), hi = addDays_(hasta, 1);
  return v => {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) { const p = v.slice(0, 10); if (p < lo || p > hi) return false; }
    const f = fmtDate_(v, 'yyyy-MM-dd');
    return f >= desde && f <= hasta;
  };
}
/** Salidas rows 'Actualizado' newer than FIN_AT (ms) → the finance tabs (Eventuales, Costos…) are behind: the app asks refreshFin in the background */
function staleFin_(salidas, finAt) { return salMaxT_(salidas) > Number(finAt || 0); }
/** Pure: Reservas 'Check-in' / 'No show' / 'Check-in detalle' → {in, n, ns, det:[{t, s: in|pending|noshow}]} or null (no pax customers / not computed yet) */
function ciFrom_(text, ns, det) {
  const k = parseCheckin_(text); if (!k) return null;
  return { in: k.in, n: k.n, ns: Number(ns) || 0, det: String(det || '').split('|').filter(String).map(x => { const i = x.lastIndexOf(':'); return { t: x.slice(0, i), s: x.slice(i + 1) }; }) };
}
/** Pure: money detail of a Reservas row (round 16, display only). Unknown values are null; arrays are compact. */
function moneyFrom_(r) {
  const num = v => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? null : r2_(Number(v));
  const tot = num(r[22]), paid = num(r[23]);
  const parse = t => String(t || '').split(' | ').filter(String).map(x => {
    const p = x.split(' · '), v = Number(p[p.length - 1]);
    return p.length < 2 || isNaN(v) ? null : { n: p[0], code: p.length > 2 ? p.slice(1, -1).join(' · ') : '', v: v };
  }).filter(Boolean);
  const pays = String(r[42] || '').split(' | ').filter(String).map(x => {
    const i = x.lastIndexOf(' '), v = Number(x.slice(i + 1));
    return i < 0 || isNaN(v) ? null : { t: x.slice(0, i), v: v };
  }).filter(x => x && x.t !== 'reembolso');
  return {
    sub: num(r[38]), iva: num(r[39]), tot: tot, inv: num(r[24]), paid: paid,
    saldo: tot !== null && paid !== null ? r2_(tot - paid) : null,
    disc: parse(r[40]), extra: parse(r[41]), pays: pays, refund: num(r[43]), fee: num(r[44])
  };
}
/** Round 21: traslado of one Eventuales row (cols 18 = MXN, 19 = ways 'ida,regreso') → {ida, regreso, monto, ways} or null when nothing was ticked. monto is already included in pay.tot. */
function trFrom_(e) {
  const v = String(e[19] || '').split(',').filter(Boolean);
  if (!v.length) return null;
  return { ida: v.indexOf('ida') >= 0, regreso: v.indexOf('regreso') >= 0, monto: r2_(e[18]), ways: v.length };
}
/** Pure (round 24): "cancelada 26 h antes" / "40 min antes" from the minutes between the cancellation and the departure start (negative = after the start) */
function cancelAntesTxt_(min) {
  if (min === null || min === undefined || min === '' || isNaN(Number(min))) return '';
  const m = Number(min);
  if (m < 0) return 'cancelada después de la hora de salida';
  if (m < 60) return 'cancelada ' + m + ' min antes';
  if (m < 72 * 60) return 'cancelada ' + Math.round(m / 60) + ' h antes';
  return 'cancelada ' + Math.round(m / 1440) + ' días antes';
}
/** Pure: is this active adjustment a decision about a cancelled departure ("no se paga" marker, or a Cancelación pago)? */
function cancDecision_(a) { return !!a && (a.tipo === 'decision' || (a.tipo === 'pago' && /^cancelaci[oó]n/i.test(String(a.concepto || '')))); }
/** Pure: notifications (same shape as saludAlerts_) for cancelled departures with crew, no Salida bitácora and no decision yet. Last 14 days up to today. Admin and op. */
function cancelAlerts_(deps, today) {
  const lo = addDays_(today, -14), out = [];
  (deps || []).forEach(d => {
    if (!d.cn || !d.cn.need || d.date < lo || d.date > today || (d.aj || []).some(cancDecision_)) return;
    out.push({ nivel: 'warn', tipo: 'cancelada', texto: 'Cancelada con tripulación: ¿se paga? ' + d.date + ' ' + d.time + ' ' + d.item + (d.cn.min !== null ? ' · ' + cancelAntesTxt_(d.cn.min) : ''), rol: 'todos', fecha: d.date, av: String(d.id) });
  });
  return out.sort((a, b) => (b.fecha + b.texto).localeCompare(a.fecha + a.texto));
}
/** Pure (round 34): notifications (same shape as saludAlerts_) for counting errors in the bitácora (Regreso > Salida): one per product, last 14 days up to today. Admin and op; go → the departure. */
function bitErrAlerts_(deps, today) {
  const lo = addDays_(today, -14), out = [];
  (deps || []).forEach(d => {
    if (d.date < lo || d.date > today) return;
    (d.rev ? [] : d.rcb && d.rcb.length ? d.rcb : d.rc ? [''] : []).forEach(bn => out.push({ nivel: 'warn', tipo: 'biterr', texto: regresoCeroTexto_(bn) + ' · ' + d.date + ' ' + d.time + ' ' + d.item, rol: 'todos', fecha: d.date, av: String(d.id) })); // round 36 (round 41: one per boat)
    if (!d.be || !d.be.length) return;
    d.be.forEach(e => out.push({ nivel: 'warn', tipo: 'biterr', texto: bitErrorTexto_(e) + ' · ' + d.date + ' ' + d.time + ' ' + d.item, rol: 'todos', fecha: d.date, av: String(d.id) }));
  });
  return out.sort((a, b) => (b.fecha + b.texto).localeCompare(a.fecha + a.texto));
}
// Round 44 (pure): merge bitácora bookings that are the two halves of ONE bitácora. An unassigned (no boat) booking with only Ida
// is paired with an unassigned one with only Regreso (in order); a leftover unassigned half joins a named booking that has only the
// opposite side when that booking is the ONLY candidate. Merged entry: {barco, pk (first), pks:[…], ida:true, reg:true}.
function pairBits_(list) {
  const out = (list || []).map(x => Object.assign({}, x, { pks: x.none ? undefined : (x.pks || [x.pk]) }));
  const half = (x, side) => x && !x.none && !x._gone && (side === 'ida' ? x.ida && !x.reg : x.reg && !x.ida);
  const merge = (a, b) => { a.si = (a.ida ? a.si || 1 : 0) + (b.ida ? b.si || 1 : 0) || undefined; a.ri = (a.reg ? a.ri || 1 : 0) + (b.reg ? b.ri || 1 : 0) || undefined; a.ida = true; a.reg = true; a.pks = a.pks.concat(b.pks); if (!a.barco) a.barco = b.barco; b._gone = true; };
  const unI = out.filter(x => !x.barco && half(x, 'ida')), unR = out.filter(x => !x.barco && half(x, 'reg'));
  while (unI.length && unR.length) merge(unI.shift(), unR.shift());
  [[unI, 'reg'], [unR, 'ida']].forEach(([rest, other]) => rest.forEach(x => {
    if (x._gone) return; const c = out.filter(y => y !== x && y.barco && half(y, other));
    if (c.length === 1) merge(c[0], x);
  }));
  // a boat listed as "none" that now has a merged bitácora is no longer missing
  const named = {}; out.forEach(x => { if (!x.none && !x._gone && x.barco) named[x.barco] = 1; });
  return out.filter(x => !x._gone && !(x.none && named[x.barco])).map(x => { delete x._gone; return x; });
}

function buildDeps_(inp) {
  const group = (rows, col) => { const m = {}; rows.forEach(r => { const k = String(r[col]); (m[k] = m[k] || []).push(r); }); return m; };
  const inWin = windowTest_(inp.desde, inp.hasta);
  const wins = inp.salidas.filter(s => inWin(s[6]));
  const pks = {}; wins.forEach(s => { pks[String(s[0])] = true; });
  const resBy = {}, disp = {}, urls = {};
  inp.reservas.forEach(r => {
    const k = String(r[6]); if (!pks[k]) return;
    (resBy[k] = resBy[k] || []).push(r); disp[String(r[0])] = String(r[1] || r[0]); urls[String(r[0])] = String(r[32] || '');
  });
  const crewBy = group(inp.crew, 0), bitBy = group(inp.bit, 0), evBy = {}, extBy = {};
  inp.ev.forEach(r => { if (!r[17]) evBy[String(r[4]) + '|' + String(r[5])] = r; }); // r[17] = Ajuste ID: manual adjustment lines are not the crew member's tour pay
  const extAv = {}; // round 71: all Externos rows of a departure (crew externals + extra rentals added in the app)
  inp.ext.forEach(r => { const kx = String(r[3]) + '|' + String(r[5]); (extBy[kx] = extBy[kx] || []).push(r); (extAv[String(r[3])] = extAv[String(r[3])] || []).push(r); });
  const rentaBy = rentasPorSalida_(inp.rentas || []);
  const costBy = {}; inp.costos.forEach(r => { costBy[String(r[0])] = r; });
  const ajBy = {}; (inp.ajs || []).forEach(a => { (ajBy[String(a.av)] = ajBy[String(a.av)] || []).push(a); }); // round 20: active manual adjustments per departure
  const ids = list => String(list || '').split(',').map(x => x.trim()).filter(String);
  // round 85: hour meter readings across ALL departures (a salida lower than the previous regreso of the same boat is an alert on the later departure)
  const tms = v => v && typeof v.getTime === 'function' ? v.getTime() : (Date.parse(v) || 0);
  const hmDeps = horometroPunto_(inp.salidas.filter(r => r[SAL_HM]).map(r => ({ av: String(r[0]), t: tms(r[6]), dur: hoursBetween_(r[6], r[7]) || 0, lects: horometroFromText_(r[SAL_HM]) }))), hmCruce = horometroCruce_(hmDeps), hmBy = {}; hmDeps.forEach(d => { hmBy[d.av] = d.lects; }); // round 143: readings typed without the decimal point
  return wins.map(s => {
    const pk = String(s[0]), bits = bitBy[pk] || [], bq = bitQty_(bits, inp.productos, inp.M), st = String(s[11] || '');
    // round 41: per boat. bb = boats that need a bitácora (Salidas 'Bitácora barcos'), each with its own Ida / Regreso and product quantities; [] = one bitácora for the whole departure (legacy / single boat)
    // round 42: one entry per bitácora BOOKING (assigned or not) + boats without a bitácora ({none}); [] = one bitácora for the whole departure (legacy / single boat)
    const bbT = boatsFromText_(s[SAL_BOATS]), nBoats = Object.keys(bbT.reduce((m, x) => { if (x.barco) m[x.barco] = 1; return m; }, {})).length;
    // round 44: a bitácora split in two bookings (one with only Ida, one with only Regreso, no boat on one or both) is ONE bitácora (pairBits_)
    const bb = nBoats > 1 ? pairBits_(bbT).map(x => { if (x.none) return { barco: x.barco, ida: false, reg: false, none: true }; const pks = x.pks || [x.pk]; const named = bbT.reduce((m, y) => { if (y.barco) m[y.barco] = 1; return m; }, {}); const mine = bits.filter(r => pks.indexOf(String(r[4])) >= 0 && (!r[BIT_BARCO] || r[BIT_BARCO] === x.barco || (!x.barco && !named[r[BIT_BARCO]]))), q = bitQty_(mine, inp.productos, inp.M); /* round 120: nom = boat typed by the crew that is not one of the departure's (external); fp = fruta personas of this bitácora */ const nom = x.barco ? '' : Object.keys(mine.reduce((m, r) => { if (r[BIT_BARCO]) m[r[BIT_BARCO]] = 1; return m; }, {})).join(' · '); /* round 73: only rows of this boat (customers may type different boats in one booking) */ return { barco: x.barco, nom: nom, fp: frutaPersonas_(mine, inp.M, inp.productos), pk: x.pk, pks: pks, ida: x.ida, reg: x.reg, si: x.si || 1, ri: x.ri || 1, out: x.ida ? q.out : null, back: x.reg ? q.back : null }; }) : [];
    const hasOut = bb.length ? bb.some(x => x.ida) : /^(Completa|Falta regreso)$/.test(st), hasBack = bb.length ? bb.some(x => x.reg) : /^(Completa|Falta salida)$/.test(st);
    let hx = 0; bits.forEach(b => { if (bitUso_(b, inp.M).uso === 'hora extra') hx += horaExtraQty_(b); }); // hours or a checkbox (= 1 h)
    const crew = (crewBy[pk] || []).map(c => {
      const n = String(c[5] || c[6] || ''), e = evBy[pk + '|' + String(c[5])], xs = extBy[pk + '|' + String(c[5])];
      // round 120: several externals share the user "Capitan Externo": each crew row takes the Externos row of ITS note
      const xi = xs ? Math.max(0, xs.findIndex(r => String(r[6] || '') === String(c[7] || ''))) : -1, x = xs ? (xs.length > 1 ? xs.splice(xi, 1)[0] : xs[0]) : undefined;
      const nt = String(c[7] || ''); // crew Note in FareHarbor, e.g. "Barco: El Cormoran" (externo: "San Ángel – Juan Pérez")
      if (e) return { n: n, r: roleLabel_(roleName_(c, inp.M)), nt: nt, bc: barcoNota_(nt), pay: { base: r2_(Number(e[10]) * Number(e[11])), rate: r2_(e[10]), hx: r2_(e[13]), tot: r2_(e[14]), tr: trFrom_(e) }, alert: String(e[16] || '') };
      if (x) return { n: n, r: roleLabel_(roleName_(c, inp.M)), nt: nt, bc: String(x[9] || '') || barcoNota_(nt), who: String(x[10] || ''), emp: String(x[11] || ''), src: String(x[12] || ''), ext: true, note: String(x[6] || ''), monto: x[8] === '' || x[8] === undefined ? null : r2_(x[8]), pay: { base: 0, hx: 0, tot: 0 }, alert: String(x[7] || '') };
      return { n: n, r: roleLabel_(roleName_(c, inp.M)), nt: nt, bc: barcoNota_(nt), pay: { base: 0, hx: 0, tot: 0 }, alert: '' };
    });
    const bookings = (resBy[pk] || []).filter(r => r[3] === 'sí' && !r[13]).sort((a, b) => Number(a[0]) - Number(b[0])).map(r => Object.assign({
      id: String(r[1] || r[0]), name: String(r[17] || ''), pax: numOr_(r[14], 0), paxQ: r[14] === '' && Number(r[15]) > 0, types: String(r[16] || ''), // paxQ: private booking without a people count (shown as "? pax")
      gross: r2_(numOr_(r[22], 0)), // FareHarbor receipt total (Reservas 'Total (MXN)'); cancelled and OPS bookings are filtered out above
      net: r[30] === '' || r[30] === null ? null : Number(r[30]), est: r[31] === 'estimado', alert: String(r[28] || ''),
      url: String(r[32] || ''), // FareHarbor dashboard link of the booking ('' until the Reservas rebuild fills it)
      pk: String(r[0]), note: String(r[21] || ''), paid: r2_(numOr_(r[23], 0)), aff: String(r[18] || ''), src: String(r[19] || ''), by: String(r[20] || ''),
      created: r[25] ? fmtDate_(r[25], 'yyyy-MM-dd HH:mm') : '', ci: ciFrom_(r[33], r[34], r[35]), campos: String(r[36] || ''), tel: String(r[37] || ''),
      res: applyResNames_(resFromText_(r[RES_REC]), inp.M).map(x => ({ pk: x.pk, n: x.n, c: x.name })), // round 64: this booking's resources (current names)
      sg: r[RES_SG] === 'sí' // round 67: Santiago's booking (not our income; neto 0)
    }, moneyFrom_(r)));
    const soloSg = String(s[SAL_SG] || '') === 'sí'; // round 67: every active customer booking is Santiago's
    // round 24: cancelled CUSTOMER bookings (money kept counts as income; never pax). need = all cancelled, crew with a rate, no Salida bitácora, date reached
    const cancRows = (resBy[pk] || []).filter(r => r[2] === 'cancelled' && !r[13]).sort((a, b) => Number(a[0]) - Number(b[0]));
    const salio = bits.some(b => String(b[5]) === 'Salida');
    const cn = cancRows.length ? (() => {
      const bks = cancRows.map(r => ({ id: String(r[1] || r[0]), pk: String(r[0]), name: String(r[17] || ''), url: String(r[32] || ''), paid: r2_(numOr_(r[23], 0)), refund: r2_(numOr_(r[43], 0)),
        kept: r2_(numOr_(r[RES_KEPT], 0)), net: r[RES_CNET] === '' || r[RES_CNET] === undefined ? null : r2_(r[RES_CNET]), est: r[RES_CSRC] === 'estimado' }));
      const all = String(s[SAL_CANC] || '') === 'sí', min = s[SAL_CMIN] === '' || s[SAL_CMIN] === undefined || s[SAL_CMIN] === null ? null : Number(s[SAL_CMIN]);
      const dt = fmtDate_(s[6], 'yyyy-MM-dd');
      return { all: all, n: bks.length, bks: bks, kept: r2_(bks.reduce((a, x) => a + x.kept, 0)), net: r2_(Number(s[SAL_CCOBRO]) || 0), est: bks.some(x => x.est),
        at: String(s[SAL_CHORA] || ''), min: isNaN(min) ? null : min, salio: salio,
        need: all && !salio && !soloSg && (inp.barcos[String(s[1])] || '') !== 'otro' && crew.some(c => c.pay && c.pay.rate !== undefined) && (!inp.today || dt <= inp.today) };
    })() : null;
    const firstUrl = list => { for (let i = 0; i < list.length; i++) if (urls[list[i]]) return urls[list[i]]; return ''; };
    const k = costBy[pk];
    const barco = inp.barcos[String(s[1])] || '';
    return {
      id: pk, itemPk: String(s[1]), date: fmtDate_(s[6], 'yyyy-MM-dd'), time: fmtDate_(s[6], 'HH:mm'), end: s[7] ? fmtDate_(s[7], 'yyyy-MM-dd HH:mm') : '', item: (inp.itemNames && inp.itemNames[String(s[1])]) || String(s[2]), label: '', // round 25: current FareHarbor item name (Tours col B)
      gross: r2_(bookings.reduce((a, x) => a + (x.sg ? 0 : x.gross), 0)), sg: soloSg, res: applyResNames_(resFromText_(s[20]), inp.M), resKnown: String(s[23] || '') !== 'no', // round 25: current resource names (Recursos tab); round 38: resKnown was swallowed by this comment since round 25
      hl: String(s[SAL_TITULAR] || ''), // round 52: public short name (FareHarbor availability headline)
      boat: BARCO_LABEL[barco] || '', barco: barco, tipo: String(s[3] || ''), crew: crew, bookings: bookings,
      out: hasOut ? bq.out : null, back: hasBack ? bq.back : null, be: bitErroresBarcos_(bits, inp.productos, inp.M), bb: bb.map(x => x.none ? x : Object.assign({}, x, { url: firstUrl((x.pks || [x.pk]).map(String)) })), // round 57: each bitácora carries its FareHarbor link; round 34: counting errors (Regreso > Salida), round 41: per boat; bb = per-boat bitácora groups
       extras: extrasText_(bits, inp.M, true), ca: parseCostos_(costoAdicionalText_(bits, inp.M)), hx: hx,
      nb: notasBitacora_(bits, inp.M), fp: frutaPersonas_(bits, inp.M, inp.productos), rc: regresoCeroBarcos_(bits, inp.productos, inp.M).length > 0, rcb: regresoCeroBarcos_(bits, inp.productos, inp.M).filter(Boolean), // round 36: bitácora notes (ida / regreso / single amount), fruta personas, "Regreso en cero"
      rev: inp.revs[pk] || null, bit: st, alerts: [String(s[15] || '')].concat(hmCruce[pk] || []).filter(String).join(' | '), hm: hmBy[pk] || [], netSource: String(s[18] || ''),
      costs: k ? { b: r2_(k[8]), g: r2_(k[10]), h: r2_(k[9]), f: r2_(k[11]), des: r2_(k[12]), desD: String(k[25] || ''), ram: ramFrom_(k), cafe: r2_(k[22]), cafeG: r2_(k[23]), tr: trFromCosto_(k, inp.trTarifa), ev: r2_(k[13]), tot: r2_(k[14]), gas: gasFrom_(k), pct: k[15] === '' ? null : Number(k[15]), ca: r2_(k[18]), aj: r2_(k[19]),
        ext: rentasDe_(extAv[pk] || [], rentaBy[pk]), // round 71: Renta de barco: one per external crew member + extra rentals; {barco, empresa, persona, monto, src, clave, id, pend}
        adic: r2_(k[18] - (extAv[pk] || []).reduce((a, x) => a + (Number(x[8]) || 0), 0)) } : null, // Costos adicionales without the external boat cost
      cn: cn,
      aj: (ajBy[pk] || []).map(a => ({ id: a.id, tipo: a.tipo, persona: a.persona, concepto: a.concepto, monto: a.monto, motivo: a.motivo, por: a.por, creado: a.creado, cid: a.cid, tk: a.tk || '' })),
      ci: (k => k ? { in: k.in, n: k.n, ns: Number(s[22]) || 0 } : null)(parseCheckin_(s[21])),
      paxTxt: String(s[9]), salidaUrl: firstUrl(ids(s[12])), regresoUrl: firstUrl(ids(s[13])), salidaPk: ids(s[12]).join(', '), regresoPk: ids(s[13]).join(', '),
      salidaId: ids(s[12]).map(x => disp[x] || x).join(', '), regresoId: ids(s[13]).map(x => disp[x] || x).join(', ')
    };
  }).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}
// ---------------- "Por configurar" and health (pure, unit-tested in node) ----------------
const ROL_OPCIONES_ = ['capitan', 'marinero', 'guia', 'instructor lider', 'instructor asistente', 'externo', 'ignorar'];
/**
 * Everything with Estado "Nuevo – revisar", for the app's inbox.
 * inp: {M, toursRows (Tours rows, 9 cols), barcos {itemPk: barco}, seen {itemPk: [{pk, name, ejemplo}]}}
 * → [{kind: tipo|campo|rol|item, clave, name, pk, visto, ms, en, ejemplo, actual, opciones}]
 */
function buildPend_(inp) {
  const M = inp.M || { ctype: {}, field: {}, role: {} }, out = [];
  const when = v => { if (!v) return { visto: '', ms: 0 }; const d = v instanceof Date ? v : new Date(v); return isNaN(d) ? { visto: '', ms: 0 } : { visto: fmtDate_(d, 'yyyy-MM-dd HH:mm'), ms: d.getTime() }; };
  const pkOf = k => k.indexOf('n:') === 0 ? '' : k;
  Object.keys(M.ctype).forEach(k => {
    const e = M.ctype[k]; if (e.estado !== ESTADO_NUEVO) return;
    out.push(Object.assign({ kind: 'tipo', clave: k, name: e.nombre, pk: pkOf(k), en: e.en, ejemplo: '', actual: { uso: e.uso }, opciones: USOS_CT }, when(e.visto)));
  });
  Object.keys(M.field).forEach(k => {
    const e = M.field[k]; if (e.estado !== ESTADO_NUEVO) return;
    out.push(Object.assign({ kind: 'campo', clave: k, name: e.nombre, pk: pkOf(k), en: e.en, ejemplo: e.ejemplo, actual: { uso: e.uso, prod: e.prod }, opciones: USOS_CF }, when(e.visto)));
  });
  Object.keys(M.role).forEach(k => {
    const e = M.role[k]; if (e.estado !== ESTADO_NUEVO) return;
    out.push(Object.assign({ kind: 'rol', clave: k, name: e.nombre, pk: pkOf(k), en: e.en, ejemplo: '', actual: { tarifa: e.tarifa }, opciones: ROL_OPCIONES_ }, when(e.visto)));
  });
  (inp.toursRows || []).forEach(r => {
    if (r[0] === '' || tourEstado_(r[7], r[5]) !== ESTADO_NUEVO) return;
    const pk = String(r[0]);
    out.push(Object.assign({ kind: 'item', clave: pk, name: String(r[1] || ''), pk: pk, en: '', ejemplo: '',
      actual: { tipo: String(r[2] || '').toLowerCase().trim(), barco: norm_(r[6]) || (inp.barcos || {})[pk] || '', bitacora: yes_(r[4]) ? 'sí' : 'no',
        fields: String(r[3] || '').split(',').map(x => x.trim()).filter(String) },
      opciones: { tipos: ITEM_TIPOS_, barcos: Object.keys(BARCO_LABEL), campos: (inp.seen || {})[pk] || [] } }, when(r[8])));
  });
  return out;
}
/** Pure: fields (any level) of a few bookings → [{pk, name, ejemplo}] (for the people-field chips of a new tour) */
function fieldsFromBookings_(bookings) {
  const seen = {}, out = [];
  bookings.forEach(b => allCfvs_(b, null).forEach(x => {
    const pk = cfPk_(x.v); if (!pk || seen[pk]) return;
    seen[pk] = true; out.push({ pk: pk, name: cfName_(x.v), ejemplo: sampleValue_(x.v) });
  }));
  return out.slice(0, 14);
}

/**
 * Health warnings (shown in the app only). inp: {nowMs, today, hhmm 'HH:mm', dow 0-6 (3 = Wednesday), lastRawMs|null,
 * salidas: [{av, fecha, hora, item, activas, bitacora (Salidas "Bitácora" col), tipo (Tours tipo; rentals don't need bitácora unless they have an OPS booking), hasOps}],
 * control: [{d, est}] (Control días), pendMs: [ms first seen of every "Nuevo – revisar"], erroresHoy, ctrlFrom}
 * → [{nivel:'warn', tipo, texto, rol:'admin'|'todos'}]
 */
function saludAlerts_(inp) {
  const out = [], today = inp.today, hhmm = inp.hhmm || '00:00';
  const warn = (tipo, texto, rol, extra) => out.push(Object.assign({ nivel: 'warn', tipo: tipo, texto: texto, rol: rol }, extra || {}));
  const mins = Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  // 1. webhook silence: only 07:00–21:00, never on Wednesday. The overnight gap doesn't count (silence is measured from 07:00 at the earliest).
  if (inp.lastRawMs && inp.dow !== 3 && mins >= 420 && mins < 1260) {
    const windowStart = inp.nowMs - (mins - 420) * 60000;
    const quiet = (inp.nowMs - Math.max(inp.lastRawMs, windowStart)) / 3600000;
    if (quiet > 4) warn('webhook', 'Sin eventos de FareHarbor hace ' + Math.floor((inp.nowMs - inp.lastRawMs) / 3600000) + ' h', 'admin');
  }
  // 2. bitácora missing (last 7 days; today only after 21:00)
  const from = addDays_(today, -7), miss = [];
  (inp.salidas || []).forEach(s => {
    const past = s.fecha < today || (s.fecha === today && hhmm >= '21:00');
    if (!past || s.fecha < from || !(s.activas > 0) || (s.bitacora === 'No aplica' && !s.hasOps) || s.sg || bitNoAplicaAv_(s.av) || s.bitacora === 'Completa') return;
    miss.push(s);
  });
  miss.sort((a, b) => (b.fecha + b.hora).localeCompare(a.fecha + a.hora));
  miss.slice(0, 8).forEach(s => warn('bitacora', 'Falta bitácora: ' + s.fecha + ' ' + s.hora + ' ' + s.item, 'todos', { fecha: s.fecha, av: String(s.av || '') }));
  if (miss.length > 8) warn('bitacora', 'Faltan ' + (miss.length - 8) + ' bitácoras más', 'todos');
  // 3. Comercial's report missing (day D still "estimado", checked from 12:00 of D+1; D ≥ control start, last 14 days)
  const ctrlFrom = inp.ctrlFrom || CTRL_FROM, y1 = addDays_(today, -1), lim = addDays_(today, -14), days = [];
  (inp.control || []).forEach(c => {
    if (!(c.est > 0) || c.d < ctrlFrom || c.d < lim) return;
    if (c.d < y1 || (c.d === y1 && hhmm >= '12:00')) days.push(c.d);
  });
  days.sort().reverse();
  if (inp.alertaComercial === 'sí' || inp.alertaComercial === 'si') { // round 96: off by default (Config alerta_reporte_comercial)
    days.slice(0, 6).forEach(d => warn('reporte', 'Falta reporte de Comercial del ' + d, 'admin'));
    if (days.length > 6) warn('reporte', 'Faltan reportes de ' + (days.length - 6) + ' días más', 'admin');
  }
  // 4. things to configure for more than 2 days
  const old = (inp.pendMs || []).filter(ms => ms && inp.nowMs - ms > 48 * 3600000).length;
  if (old) warn('config', old + (old === 1 ? ' cosa por configurar' : ' cosas por configurar') + ' desde hace más de 2 días', 'admin');
  // 5. connection errors today
  if (inp.erroresHoy > 0) warn('errores', inp.erroresHoy + (inp.erroresHoy === 1 ? ' error hoy en la conexión' : ' errores hoy en la conexión'), 'admin');
  return out;
}
/** Plan for migrate20261124 on Tarifas rows (pure): which rows to set / insert */
function planTarifasMigration_(vals) {
  const plan = { ignacio: -1, insertAfter: -1, toInsert: [] };
  plan.ignacio = vals.findIndex(r => norm_(r[5]) === 'ignacio arceo');
  const has = (rol, barco) => vals.some(r => norm_(r[0]) === rol && norm_(r[1]) === barco && norm_(r[5]) === '');
  if (!has('capitan', 'hobie')) plan.toInsert.push(['capitan', 'hobie', '', '', '', '', 600, 'salida', 'Hobie = como velero']);
  if (!has('marinero', 'hobie')) plan.toInsert.push(['marinero', 'hobie', '', '', '', '', 400, 'salida', '']);
  let last = -1; vals.forEach((r, i) => { if (norm_(r[1]) === 'monocasco') last = i; });
  plan.insertAfter = last >= 0 ? last : vals.length - 1;
  return plan;
}

// ---------------- Sheets plumbing ----------------
function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try { return fn(); } finally { try { lock.releaseLock(); } catch (e) {} }
}
/** Round 78: message while a finanzas cycle (or a phased full rebuild) is half done; markPaid / cerrarReporte refuse with it (re-checked inside the lock) */
const RECALC_MSG_ = 'Recalculando costos, intenta en unos minutos';
function recalcEnCurso_() {
  try { const o = PropertiesService.getScriptProperties().getProperties(); return finEnCurso_(o) || rebuildEnCurso_(); } catch (e) { return false; }
}
function rebuildFin_() {
  // round 78: finanzas runs as the pieced cycle (budget 240 s from now). Small app writes normally finish all three pieces here; if Google is slow and the cycle
  // does not finish, the checkpoint (FIN_PHASE) stays and the 15-min trigger continues it (the write already set FIN_DIRTY → another cycle follows). A half cycle already in progress is CONTINUED, never restarted.
  const r = rebuildFinanzas_({ ciclo: true, t0: Date.now() }); // not rebuildFinanzas(): a pending full rebuild is left to the 15-min trigger. FIN_AT / bookkeeping are written by the last piece
  bumpDataVer_(); // round 51
  return r;
}
/**
 * Webhooks recompute Salidas but not Eventuales/Costos. getData never rebuilds (it only says stale:true);
 * the app then calls this in the background. tryLock: if a rebuild/webhook already holds the lock, return at once.
 */
function refreshFin(pin) {
  auth_(pin);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) return { ran: false, busy: true };
  try { rebuildFin_(); return { ran: true }; } finally { try { lock.releaseLock(); } catch (e) {} }
}
/**
 * Admin ROLE (round 43). Runs the pending full rebuild from Raw (or just finanzas) inside a web-app execution, so it works even when the
 * 15-min trigger is paused (its daily runtime quota does not apply). Takes the script lock (20 s); busy → {ok:false, ocupado:true}.
 */
function recalcular(pin) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin puede recalcular');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, ocupado: true };
  const t0 = Date.now();
  try {
    RUN_T0_ = t0;
    const ss = ss_();
    try { rebuildPrep_(ss); } catch (e) { logError_(ss, 'recalcular (prep)', e, ''); } // version checks / migrations may set REBUILD_PENDING
    const full = isRebuildPending_();
    // round 78: FIN_DIRTY is cleared by the cycle itself when a NEW one starts (a half cycle continues and keeps the flag)
    const r = full ? rebuildAll({ fases: true }) : rebuildFinanzas_({ ciclo: true, t0: t0 }); // round 54: phased (checkpoint); the last phase clears REBUILD_PENDING and records LAST_FULL / LAST_FIN
    tiempoRec_('T_RECALC', Date.now() - t0); // round 46
    if (r.completo) gdWarm_(ss, t0); // round 54
    return { ok: true, full: full, ms: Date.now() - t0, parcial: !r.completo };
  } finally { try { lock.releaseLock(); } catch (e) {} }
}
function ensureUsuarios_(ss) {
  let sh = sheetByName_(ss, 'Usuarios');
  if (!sh) {
    sh = ss.insertSheet('Usuarios');
    sh.getRange(1, 1, 1, USR_HEADERS.length).setValues([USR_HEADERS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(2, 2, 200, 1).setNumberFormat('@'); // keep leading zeros
    sh.getRange(2, 1, 1, 6).setValues([['Omri', '0000', 'admin', 'sí', 'director', '']]); // seed: owner changes the PIN
    bumpMapVer_(); // round 54
  } else if (sh.getRange(1, 5).getValue() !== USR_HEADERS[4]) { // round 86: older sheets get the two END columns
    sh.getRange(1, 5, 1, 2).setValues([[USR_HEADERS[4], USR_HEADERS[5]]]).setFontWeight('bold');
    bumpMapVer_();
  }
  return sh;
}
/** Round 94: header cells of the 5 puesto columns on older sheets (columns are added when the tab is narrower). Never touches data cells. */
function permEnsureCols_(sh) {
  if (sh.getRange(1, 5).getValue() === PERM_HEADERS[4]) return false;
  if (sh.getMaxColumns() < PERM_HEADERS.length) sh.insertColumnsAfter(sh.getMaxColumns(), PERM_HEADERS.length - sh.getMaxColumns());
  sh.getRange(1, 5, 1, PERM_PUESTOS.length).setValues([PERM_HEADERS.slice(4)]).setFontWeight('bold');
  return true;
}
function loadPerms_(ss) {
  if (GD_PRE_ && GD_PRE_.rows['Permisos'] && GD_PRE_.w['Permisos'] === PERM_HEADERS.length) { // round 95: rows already read in the getData batch; when every seed row is there nothing is written
    const prows = readTab_(ss, 'Permisos', PERM_HEADERS), have0 = {}; prows.forEach(r => { have0[r[0]] = true; });
    if (!PERM_SEED.some(p => !have0[p[0]])) return permsFromRows_(prows);
  }
  let sh = sheetByName_(ss, 'Permisos');
  if (!sh) sh = seedTab_(ss, 'Permisos', PERM_HEADERS, PERM_SEED);
  permEnsureCols_(sh);
  let rows = readTab_(ss, 'Permisos', PERM_HEADERS);
  const have = {}; rows.forEach(r => { have[r[0]] = true; });
  const add = PERM_SEED.filter(p => !have[p[0]]);
  if (add.length) { sh.getRange(sh.getLastRow() + 1, 1, add.length, PERM_HEADERS.length).setValues(add); rows = rows.concat(add); }
  return permsFromRows_(rows);
}
/** Round 94 (pure): the cells to fill = EMPTY puesto cells, from the old group column. [{i (row index), c (0-based column), v}] */
function planPermisosR94_(rows) {
  const out = [];
  rows.forEach((r, i) => {
    if (r[0] === '') return;
    PERM_PUESTOS.forEach((p, k) => { const c = r[4 + k]; if (c === '' || c === undefined || c === null) out.push({ i: i, c: 4 + k, v: ROL_DE_PUESTO_[p] === 'admin' ? r[2] : r[3] }); });
  });
  return out;
}
/** One time (guard MIG_R94_PERM, from rebuildPrep_): headers + empty puesto cells from admin / op. Idempotent, never overwrites a filled cell, never touches admin / op. */
function migratePermisosR94_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R94_PERM) === '1') return { skipped: true };
  let sh = sheetByName_(ss, 'Permisos');
  if (!sh) { loadPerms_(ss); sh = sheetByName_(ss, 'Permisos'); } // fresh sheet: seeded with the puesto columns already
  permEnsureCols_(sh);
  const rows = readTab_(ss, 'Permisos', PERM_HEADERS), plan = planPermisosR94_(rows);
  plan.forEach(x => { sh.getRange(x.i + 2, x.c + 1).setValue(x.v === '' || x.v === undefined ? 'no' : x.v); });
  if (plan.length) bumpDataVer_(); // perms ride in getData (DATA_VER)
  props.setProperty(MIG_R94_PERM, '1');
  return { set: plan.length };
}
function guard_() {
  if (Number(CacheService.getScriptCache().get('badpin') || 0) >= 10) throw new Error('Demasiados intentos. Espera 10 minutos.');
}
function bad_() {
  const c = CacheService.getScriptCache();
  c.put('badpin', String(Number(c.get('badpin') || 0) + 1), 600);
}
// ---- Round 54: Usuarios rows and the mapping tabs (loadMapeos_) cached in CacheService under MAP_VER (10 min). Any cache problem → normal read. ----
/** Pure: rows → JSON text that keeps Date cells (tagged {"$d": ms}) */
function rowsEnc_(v) {
  return JSON.stringify(v, function (k, x) { const raw = this[k]; return raw instanceof Date ? { $d: isNaN(raw.getTime()) ? null : raw.getTime() } : x; });
}
/** Pure: inverse of rowsEnc_ */
function rowsDec_(s) {
  return JSON.parse(s, function (k, x) { return x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === 1 && '$d' in x ? new Date(x.$d === null ? NaN : x.$d) : x; });
}
function mapVer_() { try { return PropertiesService.getScriptProperties().getProperty('MAP_VER') || '0'; } catch (e) { return '0'; } }
/** Cached value of `key` (an object {enc}) → decoded, or null. Never throws. */
function mapCacheGet_(key) {
  try { const c = gdCacheGet_(key); return c && typeof c.enc === 'string' ? rowsDec_(c.enc) : null; } catch (e) { return null; }
}
function mapCachePut_(key, v, ttl) { try { return gdCachePut_(key, { enc: rowsEnc_(v) }, ttl); } catch (e) { return false; } }
const MAP_TTL = 21600, USR_TTL = 1800; // round 95: was 600 s = a miss on most opens; MAP_VER (bumped by every writer) is the real guard
/** Usuarios rows: from the cache when present (unless fresh), else read the tab (creating it on first run) and cache. */
function usersRows_(ss, fresh) {
  const key = 'usr:' + mapVer_();
  if (!fresh) { const c = mapCacheGet_(key); if (c) return c; }
  ensureUsuarios_(ss);
  const rows = readTab_(ss, 'Usuarios', USR_HEADERS);
  mapCachePut_(key, rows, USR_TTL);
  return rows;
}
/** Exact same PIN check as before (findUser_) over the cached rows; a miss is re-checked against a fresh read, so a user added by hand in the sheet works at once. */
function findUserCached_(ss, pin) {
  if (typeof accEs_ === 'function' && accEs_(pin)) return accUsuario_(ss, pin); // round 147: session of an account (throws «Sesión cerrada» / «Sesión bloqueada»)
  if (typeof accPinOff_ === 'function' && accPinOff_()) throw new Error(ACC_MUDANZA);
  return findUser_(usersRows_(ss, false), pin) || findUser_(usersRows_(ss, true), pin);
}
/** Valid PIN (and permission) or throws a Spanish error. Returns {nombre, rol} */
function auth_(pin, perm) {
  if (!(typeof accEs_ === 'function' && accEs_(pin))) guard_(); // round 147: the shared PIN block never touches accounts
  const ss = ss_();
  const u = findUserCached_(ss, pin);
  if (!u) { bad_(); throw new Error('PIN incorrecto'); }
  if (perm && !permOk_(loadPerms_(ss), u, perm)) throw new Error('Tu rol no puede hacer esto');
  return u;
}
function readProdRows_(ss) {
  if (GD_PRE_ && GD_PRE_.rows['Productos'] && GD_PRE_.w['Productos'] === 13) return GD_PRE_.rows['Productos'].map(r => r.slice()); // round 95: batch read (13 columns, same as below)
  const sh = seedTab_(ss, 'Productos', PROD_HEADERS, PROD_SEED);
  const n = sh.getLastRow() - 1;
  return n >= 1 ? sh.getRange(2, 1, n, 13).getValues() : [];
}

// ---------------- Public: login + read ----------------
function login(pin) {
  try {
    guard_();
    const ss = ss_();
    const u = findUserCached_(ss, pin);
    if (!u) { bad_(); return { ok: false }; }
    return { ok: true, nombre: u.nombre, rol: u.rol, puesto: u.puesto || '', perms: loadPerms_(ss), cfgAv: isCfgOwner_(u) };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}

/** Pure: validates one app setting → normalized value, or throws a Spanish error. semana_inicio: jueves | lunes (stock report weeks). semana_pago: lunes … domingo (day the eventuales pay week starts; accents/case ignored, stored without accents). */
function validateConfig_(key, value) {
  const k = String(key === null || key === undefined ? '' : key).trim();
  if (!Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS_, k)) throw new Error('Ajuste desconocido');
  const v = norm_(value);
  if (k === 'semana_inicio') {
    if (v !== 'jueves' && v !== 'lunes') throw new Error('Inicio de semana inválido (jueves o lunes)');
    return { key: k, value: v };
  }
  if (k === 'semana_pago') {
    if (!Object.prototype.hasOwnProperty.call(PAY_DOW_, v)) throw new Error('Día de semana de pago inválido (lunes … domingo)');
    return { key: k, value: v };
  }
  if (k === 'dia_pago') { // round 100
    if (!Object.prototype.hasOwnProperty.call(PAY_DOW_, v)) throw new Error('Día de pago inválido (lunes … domingo)');
    return { key: k, value: v };
  }
  if (k === 'gasolina_desde') {
    const t = String(value === null || value === undefined ? '' : value).trim(), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t), d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!d || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error('Fecha inválida (aaaa-mm-dd)');
    return { key: k, value: t };
  }
  if (/^review_pago_(ta|vi|go|gy)$/.test(k)) { // round 136: MXN per review, split between the people mentioned
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 10000) throw new Error('Monto inválido (MXN por review, 0 o más)');
    return { key: k, value: String(Math.round(n * 100) / 100) };
  }
  if (k === 'review_desde') { // round 136: earlier reviews show no money
    const t = String(value === null || value === undefined ? '' : value).trim(), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t), d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!d || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error('Fecha inválida (aaaa-mm-dd)');
    return { key: k, value: t };
  }
  if (k === 'gasolina_precio') {
    const n = Number(String(value === null || value === undefined ? '' : value).trim().replace(',', '.'));
    if (!isFinite(n) || n <= 0 || n > 200) throw new Error('Precio inválido (MXN por litro, mayor que 0)');
    return { key: k, value: String(Math.round(n * 100) / 100) };
  }
  if (k === 'cafe_gramos_salida') { // round 39: grams of café used per departure where café applies, number >= 0
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 5000) throw new Error('Gramos inválidos (0 a 5000 por salida)');
    return { key: k, value: String(Math.round(n * 10) / 10) };
  }
  if (k === 'transporte_hotel') { // round 49: MXN per hotel per day of ground transport, number >= 0
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 10000) throw new Error('Monto inválido (MXN por hotel, 0 o más)');
    return { key: k, value: String(Math.round(n * 100) / 100) };
  }
  if (k === 'desayuno_cliente' || k === 'desayuno_instructor') { // round 52: MXN per breakfast, number >= 0
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 10000) throw new Error('Monto inválido (MXN por desayuno, 0 o más)');
    return { key: k, value: String(Math.round(n * 100) / 100) };
  }
  if (k === 'ramona_pax_base') { // round 84c: pax covered by the minimum (whole number 0–100)
    const t = String(value === null || value === undefined ? '' : value).trim(), n = Number(t);
    if (!/^\d{1,3}$/.test(t) || n > 100) throw new Error('Número de pax inválido (0 a 100)');
    return { key: k, value: String(n) };
  }
  if (k === 'ramona_persona' || k === 'ramona_min' || k === 'ramona_max') { // round 68: MXN, number >= 0
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 100000) throw new Error('Monto inválido (MXN, 0 o más)');
    return { key: k, value: String(Math.round(n * 100) / 100) };
  }
  if (k === 'ramona_desde') { // round 68: date from which La Ramona is rented
    const t = String(value === null || value === undefined ? '' : value).trim(), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t), d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!d || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error('Fecha inválida (aaaa-mm-dd)');
    return { key: k, value: t };
  }
  if (k === 'desayuno_cant_desde') { // round 52: date from which the breakfast quantity fields are used
    const t = String(value === null || value === undefined ? '' : value).trim(), m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t), d = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
    if (!d || d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) throw new Error('Fecha inválida (aaaa-mm-dd)');
    return { key: k, value: t };
  }
  if (k === 'cafe_precio_kg') { // round 39: price per kg used when there is no 'caf' purchase yet, number >= 0
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 10000) throw new Error('Precio inválido (MXN por kg, 0 o más)');
    return { key: k, value: String(Math.round(n * 100) / 100) };
  }
  if (k === 'cafe_persona') { // round 32 (obsolete since round 39): MXN per person of the sunrise coffee, number >= 0
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 1000) throw new Error('Monto inválido (MXN por persona, 0 o más)');
    return { key: k, value: String(Math.round(n * 100) / 100) };
  }
  if (k === 'fruta_persona') { // round 36: MXN per person of the fruit ESTIMATE, number >= 0
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 1000) throw new Error('Monto inválido (MXN por persona, 0 o más)');
    return { key: k, value: String(Math.round(n * 100) / 100) };
  }
  if (k === 'alerta_reporte_comercial') { // round 96: sí / no (default no: the Comercial report is not available yet)
    if (v !== 'si' && v !== 'no') throw new Error('Valor inválido (sí o no)');
    return { key: k, value: v === 'si' ? 'sí' : 'no' };
  }
  if (k === 'conteo_dia') { // round 40: weekday of the weekly full stock count (domingo … sabado)
    if (!Object.prototype.hasOwnProperty.call(PAY_DOW_, v)) throw new Error('Día de conteo inválido (lunes … domingo)');
    return { key: k, value: v };
  }
  if (k === 'conteo_hora') { // round 40: HH:mm (Cancún) from which the reminder shows
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(value === null || value === undefined ? '' : value).trim());
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new Error('Hora inválida (HH:mm, por ejemplo 17:00)');
    return { key: k, value: ('0' + Number(m[1])).slice(-2) + ':' + m[2] };
  }
  if (k === 'conteo_avisar' || k === 'bono_faltas') { // round 40: comma-separated user names (at least one); whether they exist in Usuarios is checked on write (conteoAvisarCheck_)
    const names = conteoLista_(value);
    if (!names.length) throw new Error('Escribe al menos un usuario');
    if (names.length > 10 || names.some(n => n.length > 40)) throw new Error('Demasiados usuarios o nombre muy largo');
    return { key: k, value: names.join(', ') };
  }
  if (k === 'estimado_umbral') { // round 37: % over which a closed week's Real vs the 4-week average raises an admin warning
    const t = String(value === null || value === undefined ? '' : value).trim().replace(',', '.'), n = Number(t);
    if (t === '' || !isFinite(n) || n < 0 || n > 100) throw new Error('Porcentaje inválido (0 a 100)');
    return { key: k, value: String(Math.round(n * 10) / 10) };
  }
  throw new Error('Ajuste desconocido');
}
/** Pure: settings from the Config tab rows ([Clave, Valor, ...]); unknown keys / invalid values fall back to the defaults. */
function configFromRows_(rows) {
  const cfg = Object.assign({}, CONFIG_DEFAULTS_);
  (rows || []).forEach(r => { try { const x = validateConfig_(r[0], r[1]); cfg[x.key] = x.value; } catch (e) { /* ignore bad rows */ } });
  return cfg;
}
/** Pure (round 68): La Ramona rental of a Costos salida row → {mxn, pax} or null (nothing charged) */
function ramFrom_(k) {
  const m = Number(k && k[26]);
  return m > 0 ? { mxn: r2_(m), pax: Number(k[27]) || 0 } : null;
}
/** Pure (round 49): ground transport of a Costos salida row → {mxn, n (hotels = mxn / current Config transporte_hotel)} or null */
function trFromCosto_(k, tarifa) {
  const mxn = Number(k[24]);
  if (!isFinite(mxn) || mxn <= 0) return null;
  const t = Number(tarifa) > 0 ? Number(tarifa) : TRANSPORTE_HOTEL_DEFAULT;
  return { mxn: r2_(mxn), n: Math.max(1, Math.round(mxn / t)) };
}
function readConfig_(ss) {
  return tabHas_(ss, 'Config') ? configFromRows_(readTab_(ss, 'Config', CONFIG_HEADERS)) : Object.assign({}, CONFIG_DEFAULTS_);
}
// ---------------- Round 40: weekly full stock count (Inventario completo) reminder ----------------
const CONTEO_OFFSET_MS_ = 5 * 3600000; // Cancún is UTC−5 all year (no daylight saving since 2015)
const CONTEO_VENTANA_H = 6;            // a count up to 6 h before the due moment still counts (done that afternoon)
const CONTEO_ATRASO_H = 15;            // after this many hours past due and still not done: "atrasado", also shown to every admin
/** Pure: "Jesus, Carlos Navarro" / "a;b" / array → trimmed, de-duplicated (accent/case-insensitive) names, original spelling of the first one kept. */
function conteoLista_(value) {
  const src = Array.isArray(value) ? value : String(value === null || value === undefined ? '' : value).split(/[,;\n]/), seen = {}, out = [];
  src.forEach(x => { const n = String(x).trim().replace(/\s+/g, ' '); if (n && !seen[norm_(n)]) { seen[norm_(n)] = 1; out.push(n); } });
  return out;
}
/** Pure: every listed name must be an ACTIVE user of Usuarios (case / accent-insensitive); rows = Usuarios rows. Throws a Spanish message. */
function conteoAvisarCheck_(value, userRows) {
  const act = {}; usersFromRows_(userRows).forEach(u => { if (u.activo) act[norm_(u.nombre)] = 1; });
  conteoLista_(value).forEach(n => { if (!act[norm_(n)]) throw new Error('No hay un usuario activo llamado «' + n + '». Agrégalo primero en Más › Usuarios.'); });
  return true;
}
function cancunYmd_(v) { return v instanceof Date ? new Date(v.getTime() - CONTEO_OFFSET_MS_).toISOString().slice(0, 10) : String(v || '').slice(0, 10); }
function cancunIso_(ms) { return new Date(ms - CONTEO_OFFSET_MS_).toISOString().slice(0, 19) + '-05:00'; }
/** Pure: ms of the most recent `conteo_dia` at `conteo_hora` (Cancún) that is <= now. */
function conteoDueMs_(cfg, nowMs) {
  cfg = cfg || {};
  const dow = PAY_DOW_[norm_(cfg.conteo_dia)] === undefined ? 0 : PAY_DOW_[norm_(cfg.conteo_dia)];
  const hm = /^(\d{1,2}):(\d{2})$/.exec(String(cfg.conteo_hora || '17:00').trim()) || ['', '17', '00'];
  const loc = new Date(nowMs - CONTEO_OFFSET_MS_), midnight = Date.UTC(loc.getUTCFullYear(), loc.getUTCMonth(), loc.getUTCDate());
  const back = (loc.getUTCDay() - dow + 7) % 7;
  let due = midnight - back * 86400000 + (Number(hm[1]) * 60 + Number(hm[2])) * 60000 + CONTEO_OFFSET_MS_;
  if (due > nowMs) due -= 7 * 86400000;
  return due;
}
/**
 * Pure: state of the weekly full count. cfg = config (conteo_dia, conteo_hora); ajustes = events [{mot, fecha ('yyyy-MM-dd' | Date), reg (Date | ms | ISO, optional), por}] — Ajustes rows
 * (only Motivo 'Inventario completo' counts) and rows of tab Conteos (see conteoEventos_); now = Date | ms.
 * due = the most recent conteo_dia at conteo_hora <= now (Cancún). done = an event with time >= due − 6 h; an event without a time (date only) counts when its date is the due date or later.
 * → {due (ISO −05:00), done, doneAt (ISO | ''), por, lateHours (whole hours since due, 0 when done), next (ISO of the following due moment), last: {at, por} | null (latest count of any week)}
 */
function conteoEstado_(cfg, ajustes, now) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now), dueMs = conteoDueMs_(cfg, nowMs), dueYmd = cancunYmd_(new Date(dueMs));
  const ev = [];
  (ajustes || []).forEach(a => {
    if (String(a.mot) !== 'Inventario completo') return;
    const t = a.reg instanceof Date ? a.reg.getTime() : (a.reg === undefined || a.reg === null || a.reg === '' ? NaN : (typeof a.reg === 'number' ? a.reg : Date.parse(a.reg)));
    const fecha = a.fecha ? cancunYmd_(a.fecha) : '';
    if (isNaN(t) && !fecha) return;
    const ms = !isNaN(t) ? t : Date.parse(fecha + 'T00:00:00-05:00');
    ev.push({ ms: ms, timed: !isNaN(t), fecha: fecha, por: String(a.por || ''), ok: !isNaN(t) ? t >= dueMs - CONTEO_VENTANA_H * 3600000 : fecha >= dueYmd });
  });
  ev.sort((x, y) => x.ms - y.ms);
  const good = ev.filter(e => e.ok), g = good[good.length - 1], l = ev[ev.length - 1];
  return { due: cancunIso_(dueMs), done: !!g, doneAt: g ? cancunIso_(g.ms) : '', por: g ? g.por : '', lateHours: g ? 0 : Math.max(0, Math.floor((nowMs - dueMs) / 3600000)),
    next: cancunIso_(dueMs + 7 * 86400000), last: l ? { at: cancunIso_(l.ms), por: l.por } : null };
}
/** Pure: Ajustes rows + Conteos rows → events for conteoEstado_ */
function conteoEventos_(ajRows, conteoRows) {
  const out = [];
  (ajRows || []).forEach(r => { if (String(r[3]) === 'Inventario completo') out.push({ mot: 'Inventario completo', fecha: r[0], reg: r[6], por: r[5] }); });
  (conteoRows || []).forEach(r => { if (r[0] !== '' && r[0] !== undefined) out.push({ mot: 'Inventario completo', fecha: r[0], reg: r[0], por: r[1] }); });
  return out;
}
/**
 * Pure: notifications (salud entries) of the weekly count for ONE user {nombre, rol}. Listed users (conteo_avisar): "Hoy toca conteo de stock" from the due moment until done; after 15 h
 * (lateHours >= CONTEO_ATRASO_H) "Conteo de stock atrasado (N h)" (late: true, orange), also for every admin. Nobody else; nothing once done.
 */
function conteoAvisos_(est, cfg, user) {
  if (!est || est.done || !user) return [];
  const listed = conteoLista_(cfg && cfg.conteo_avisar).some(n => norm_(n) === norm_(user.nombre)), late = est.lateHours >= CONTEO_ATRASO_H;
  if (late && (listed || user.rol === 'admin')) return [{ nivel: 'warn', tipo: 'conteo', texto: 'Conteo de stock atrasado (' + est.lateHours + ' h)', rol: 'todos', late: true }];
  if (!late && listed) return [{ nivel: 'info', tipo: 'conteo', texto: 'Hoy toca conteo de stock', rol: 'todos', late: false }];
  return [];
}
/** Admin only (not just the "config" permission): sets one app setting. Round 27: once a configuration code exists it also needs a live token (4th arg); the change is logged in "Cambios config". Returns the whole config. */
function setConfig(pin, key, value, token) {
  const u = auth_(pin, 'config');
  if (u.rol !== 'admin') throw new Error('Solo el admin puede cambiar los ajustes');
  cfgGate_(pin, token);
  const x = validateConfig_(key, value);
  return withLock_(() => {
    const ss = ss_();
    if ((x.key === 'conteo_avisar' || x.key === 'bono_faltas')) conteoAvisarCheck_(x.value, readTab_(ss, 'Usuarios', USR_HEADERS));
    const before = cfgWrite_(ss, u, x);
    if (before !== x.value) cfgLog_(ss, u, 'config', x.key, CFG_LABELS_[x.key] || x.key, 'valor', before, x.value);
    if (x.key === 'semana_pago' && before !== x.value) setRebuildPending_(); // Eventuales / Resumen semanal are recomputed by the next rebuildFinanzas
    return { ok: true, config: readConfig_(ss) };
  });
}

// ---------------- Round 51: getData in two parts (shared data cached by DATA_VER + per-request part) ----------------
const GD_WARM_TTL = 3600, GD_WARM_REFRESH_MS = 40 * 60000, GD_TTL = 600, GD_CHUNK = 90000, GD_MAX_CHUNKS = 40; // CacheService: ≤ 100 KB per value; 10 min safety TTL (DATA_VER is bumped by every write)
/** Pure: adds a step to the list [name, ms, info] */
function gdStepAdd_(list, name, ms, info) { list.push([String(name), Math.max(0, Math.round(Number(ms) || 0)), info === undefined || info === null ? '' : String(info)]); return list; }
/** Pure: step recorder {list, time(name, fn, infoFn)}; time() runs fn, records its duration (also when it throws) and returns its value. infoFn(result) → text (e.g. rows×cols). */
function gdSteps_() {
  const list = [];
  return { list: list, time: function (name, fn, infoFn) {
    const t0 = Date.now(); let r, info = '';
    try { r = fn(); try { if (infoFn) info = infoFn(r); } catch (e) {} return r; } finally { gdStepAdd_(list, name, Date.now() - t0, info); }
  } };
}
/** Pure: JSON text for Script Property T_GD_STEPS (≤ 8,500 chars: the longest steps are kept when it would not fit) */
function gdStepsJson_(list, totalMs, mode, atIso) {
  let l = (list || []).slice();
  const mk = x => JSON.stringify({ at: String(atIso || ''), total: Math.round(Number(totalMs) || 0), mode: String(mode || ''), steps: x });
  let s = mk(l);
  if (s.length > 8500) { l = l.slice().sort((a, b) => b[1] - a[1]).slice(0, 60); s = mk(l); }
  while (s.length > 8500 && l.length > 1) { l = l.slice(0, l.length - 1); s = mk(l); }
  return s;
}
/** Pure: [rows][cols] → "RxC" */
function gdDim_(v) { return (v ? v.length : 0) + 'x' + (v && v[0] ? v[0].length : 0); }
/** Pure: the window getData uses (default = what the app asks on start: today-21 … today+7; swapped when reversed; max 400 days) → [desde, hasta] */
function gdVentana_(desde, hasta, today) {
  desde = validYmd_(desde) || addDays_(today, -21);
  hasta = validYmd_(hasta) || addDays_(today, 7);
  if (hasta < desde) { const t = desde; desde = hasta; hasta = t; }
  if (hasta > addDays_(desde, 400)) hasta = addDays_(desde, 400);
  return [desde, hasta];
}
/** Pure: may the warm-up still run? (the run has used at most `limitMs`) */
function gdWarmOk_(t0, now, limitMs) { return !!t0 && now - t0 <= (limitMs || 120000); } // round 61: 120 s (was 240): on a slow Google day the warm-up itself took 169 s and pushed a run past the 6-min limit
/**
 * Round 54: leaves the getData shared part in the cache for the default window (what the app requests when it opens), so the first open after a
 * rebuild / write is a hit. Called at the end of the 15-min run (and of recalcular), never from doPost. Skipped when DATA_VER (+ Cancún day) did not change since
 * the last warm-up, or when the run already used > 4 min. Records T_WARM. Never throws. → {omitido} | {ok, ms, cached}
 */
function gdWarm_(ss, t0) {
  try {
    const p = PropertiesService.getScriptProperties(), ver = p.getProperty('DATA_VER') || '', today = today_(), tag = ver + '|' + today;
    if (!gdWarmDebe_(p.getProperty('WARM_VER') === tag, Number(p.getProperty('WARM_AT')), Date.now())) return { omitido: 'igual' };
    if (!gdWarmOk_(t0, Date.now())) return { omitido: 'tiempo' };
    const tw = Date.now(), w = gdVentana_('', '', today), st = gdSteps_();
    const sh = gdShared_(ss, w[0], w[1], today, st);
    const cached = gdCachePut_(gdKey_(ver, w[0], w[1], today), sh, GD_WARM_TTL); // round 95: 1 h, refreshed every 40 min while nothing changes (DATA_VER guards correctness)
    try { usersRows_(ss, true); } catch (eU) {} // round 95: the PIN check of the next open is a cache hit too
    p.setProperties({ WARM_VER: tag, WARM_AT: String(Date.now()) });
    tiempoRec_('T_WARM', Date.now() - tw);
    return { ok: true, ms: Date.now() - tw, cached: cached };
  } catch (e) { return { omitido: 'error' }; }
}
/** Pure (round 95): warm when DATA_VER / day changed, never warmed, or the last warm is older than 40 min (so the 1 h entry never lapses while idle) */
function gdWarmDebe_(sameTag, warmAtMs, nowMs) { return !sameTag || !(warmAtMs > 0) || nowMs - warmAtMs > GD_WARM_REFRESH_MS; }
/** Round 95: right after an app write: warm only while that is cheap (the last warm took <= 5 s and the 24 h max <= 8 s) and no cycle is half done. Never throws. */
function gdWarmTrasEscritura_(ss) {
  try {
    const o = PropertiesService.getScriptProperties().getProperties();
    if (finEnCurso_(o) || o.REBUILD_PENDING === '1') return { omitido: 'ocupado' };
    let t = null; try { t = JSON.parse(o.T_WARM || ''); } catch (e) { t = null; }
    if (!gdWarmBarato_(t)) return { omitido: 'caro' };
    return gdWarm_(ss, Date.now());
  } catch (e) { return { omitido: 'error' }; }
}
/** Pure: a recorded timing {last, max24} says the warm-up is cheap enough to run inside a write */
function gdWarmBarato_(t) { return !!t && Number(t.last) > 0 && Number(t.last) <= 5000 && Number(t.max24) <= 8000; }
/** Pure: cache key of the shared part */
function gdKey_(ver, desde, hasta, today) { return 'gd:' + String(ver || '0') + ':' + desde + ':' + hasta + ':' + today; }
/** Pure: text → chunks of at most n chars */
function gdChunks_(s, n) { const out = []; for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n)); return out.length ? out : ['']; }
/** Script cache: gzip + base64, chunks of ≤ 90 KB under key:nonce:i, a pointer key written LAST ("n|nonce"). Any problem → false / null (the caller computes normally). */
function gdCachePut_(key, obj, ttl) {
  try {
    const cache = CacheService.getScriptCache();
    const enc = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(obj))).getBytes());
    const parts = gdChunks_(enc, GD_CHUNK);
    if (parts.length > GD_MAX_CHUNKS) return false;
    const nonce = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4), all = {};
    parts.forEach((p, i) => { all[key + ':' + nonce + ':' + i] = p; });
    cache.putAll(all, ttl || GD_TTL);
    cache.put(key, parts.length + '|' + nonce, ttl || GD_TTL);
    return true;
  } catch (e) { return false; }
}
function gdCacheGet_(key) {
  try {
    const cache = CacheService.getScriptCache(), ptr = cache.get(key);
    const m = ptr ? /^(\d+)\|([a-z0-9]+)$/.exec(String(ptr)) : null;
    if (!m) return null;
    const keys = []; for (let i = 0; i < Number(m[1]); i++) keys.push(key + ':' + m[2] + ':' + i);
    const got = cache.getAll(keys), parts = keys.map(k => got[k]);
    if (parts.some(p => typeof p !== 'string')) return null; // a chunk was evicted
    return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(parts.join('')), 'application/x-gzip')).getDataAsString());
  } catch (e) { return null; }
}
/** Pure: events of the weekly count for conteoEstado_ with Dates reduced to JSON-safe values (fecha → 'yyyy-MM-dd' Cancún, reg → ms): same result as with the raw Dates. */
function gdConteoEv_(ajustes, conteoRows) {
  return conteoEventos_(ajustes, conteoRows).map(e => ({ mot: e.mot, fecha: e.fecha ? cancunYmd_(e.fecha) : '', reg: e.reg instanceof Date ? e.reg.getTime() : e.reg, por: e.por }));
}
/** Pure: latest 'Actualizado' of the Salidas rows (ms, 0 when none) → staleFin_ is salMaxT_ > FIN_AT */
function salMaxT_(salidas) {
  let max = 0;
  salidas.forEach(r => { const t = r[16] instanceof Date ? r[16].getTime() : Date.parse(r[16]); if (t > max) max = t; });
  return max;
}

/**
 * The part of getData that does NOT depend on who asks or on the clock (round 51): every sheet read and heavy computation, plus the inputs of the
 * parts that are decided per request (health warnings by the clock, the weekly count, feedback and concepts by user). JSON-safe: it is what the cache holds.
 */
function gdShared_(ss, desde, hasta, today, st) {
  // round 95: the tabs are read in ONE batchGet (verified tabs only; any problem → the old per-tab reads) and kept in GD_PRE_ while this runs
  GD_PRE_ = st.time('batchGet (+ getSheets)', () => gdbPreload_(ss, st.nobatch), pre => pre ? Object.keys(pre.rows).length + ' tabs batched, ' + Object.keys(pre.exists || {}).length + ' tabs' : 'off');
  try { return gdSharedBody_(ss, desde, hasta, today, st); } finally { GD_PRE_ = null; }
}
function gdSharedBody_(ss, desde, hasta, today, st) {
  const T = (name, fn, info) => st.time(name, fn, info);
  const rd = (name, headers) => T('read ' + name, () => readTab_(ss, name, headers), v => gdDim_(v) + ' (cols ' + headers.length + ')');
  if (!tabHas_(ss, 'Tours')) loadTours_(ss); // creates + seeds Tours on first run (the rows are read once, below)
  if (!tabHas_(ss, 'Tarifas')) seedTab_(ss, 'Tarifas', TAR_HEADERS, TAR_SEED);
  const salidas = rd('Salidas', SAL_HEADERS).filter(r => r[0] !== '');
  const perms = T('perms', () => loadPerms_(ss));
  const cfg = T('read Config', () => readConfig_(ss)); // once (it used to be read ~7 times)
  const prodRows = T('read Productos', () => readProdRows_(ss), gdDim_);
  const compras = groupCompras_(rd('Compras', COMPRA_HEADERS));
  const ajustes = rd('Ajustes', AJUSTE_HEADERS).map((r, i) => { r._row = i + 2; return r; }).filter(r => r[1] !== ''); // round 85: _row = sheet row (identifies an adjustment without a cid)
  const bit = rd('Bitácora', BIT_HEADERS);
  const toursHdr = TOURS_HEADERS.concat(['Barco', TOURS_ESTADO_HDR, TOURS_VISTO_HDR]);
  const readTours = () => rd('Tours', toursHdr);
  let toursRows0 = readTours();
  let barcos;
  { // round 95: the Barco map comes from the Tours rows already read (ensureBarco_ read the tab a second time); only a seeded Barco cell still goes through it (it writes the cell)
    const bf = barcosFromToursRows_(toursRows0);
    if (bf.seed || !GD_PRE_ || !GD_PRE_.exists || !GD_PRE_.exists.Tours) { barcos = T('ensureBarco_ (Tours)', () => ensureBarco_(ss)); if (GD_PRE_) delete GD_PRE_.rows['Tours']; toursRows0 = readTours(); }
    else barcos = bf.map;
  }

  const items = buildItems_(prodRows, lastCostFrom_(compras));
  const productos = prodRows.filter(r => r[0] !== '' && notNo_(r[9])).map(r => ({ id: String(r[0]), campo: r[7] }));
  const M = T('loadMapeos_', () => loadMapeos_(ss, { cache: true })); // null until the 15-min rebuild creates the mapping tabs (defaults apply meanwhile)
  const bitBy = {}; bit.forEach(r => { const k = String(r[0]); (bitBy[k] = bitBy[k] || []).push(r); });
  const estRows = T('loadEstimados_', () => loadEstimados_(ss)); // once (cafeKgMap_ and the warnings both used to read it)
  const moves = T('buildMoves_ (+ cafeKgMap_)', () => buildMoves_({ items: items, purchases: compras, ajustes: ajustes, salidas: salidas, bitBy: bitBy, productos: productos, today: today, M: M,
    cafeKg: cafeKgMap_(ss, salidas, bitBy, productos, M, cfg, barcos, estRows, toursFromRows_(toursRows0)) }));

  const reservas = rd('Reservas', RES_HEADERS);
  const extRows = rd('Externos', EXT_HEADERS); // read once: used by the departures and by the Eventuales list
  const ajRows = ajustesActivos_(rd(AJS_TAB, AJS_HEADERS));
  const crewRows = rd('Tripulación', CREW_HEADERS);
  const itemNames = {}; toursRows0.forEach(r => { if (r[0] !== '' && String(r[1] || '').trim()) itemNames[String(r[0])] = String(r[1]).trim(); });
  const evRows = rd('Eventuales', EV_HEADERS), costRows = rd('Costos salida', COSTO_HEADERS), revRows = rd('Revisiones', REV_HEADERS);
  const deps = T('buildDeps_', () => buildDeps_({
    itemNames: itemNames, ajs: ajRows, rentas: rentasActivas_(rd(RENTAS_TAB, RENTAS_HEADERS)), trTarifa: Number(cfg.transporte_hotel),
    desde: desde, hasta: hasta, today: today, salidas: salidas, bit: bit, barcos: barcos, productos: productos, M: M,
    reservas: reservas, crew: crewRows,
    ev: evRows, ext: extRows, costos: costRows,
    revs: latestRevs_(revRows, today)
  }));

  const paid = {};
  const pdw = payDow_(cfg); // payments made under another week setting attach to the week that contains their stored date
  rd('Pagos', PAGO_HEADERS).filter(r => r[1] !== '').forEach(r => { paid[weekStart_(ymd_(r[0]), pdw) + '|' + r[1]] = ymd_(r[3]); });
  const weekly = rd('Resumen semanal', RESUMEN_HEADERS).map(r => ({ w: ymd_(r[0]), n: String(r[1]), s: Number(r[2]) || 0, t: Number(r[3]) || 0, paid: Number(r[4]) || 0, pend: Number(r[5]) || 0, alerts: String(r[6] || '') }));
  const externos = extRows.map(r => ({ d: ymd_(r[0]), time: hhmmCell_(r[1]), bc: String(r[9] || ''), emp: String(r[11] || ''), who: String(r[10] || ''), src: String(r[12] || ''), item: String(r[2]), pk: String(r[3]), r: String(r[4]), n: String(r[5]), note: String(r[6] || ''), alert: String(r[7] || ''), monto: r[8] === '' || r[8] === undefined ? null : r2_(r[8]) }));
  const control = rd('Control días', CTRL_HEADERS).map(r => ({ d: ymd_(r[0]), dia: String(r[1]), sal: Number(r[2]) || 0, res: Number(r[3]) || 0, ex: Number(r[4]) || 0, est: Number(r[5]) || 0, estado: String(r[6]) }));
  const toursRows = toursRows0.filter(r => r[0] !== '');
  const tours = toursRows.map(r => ({ pk: String(r[0]), name: String(r[1]), tipo: String(r[2]), barco: norm_(r[6]) || barcos[String(r[0])] || '' }));
  const pend = T('buildPend_ (+ seenFieldsFor_)', () => buildPend_({ M: M, toursRows: toursRows, barcos: barcos,
    seen: seenFieldsFor_(ss, toursRows.filter(r => tourEstado_(r[7], r[5]) === ESTADO_NUEVO).map(r => String(r[0])), reservas) }));
  const fi = T('fhInfo_ (Raw tail, Errores)', () => fhInfo2_(ss, today)), fh = fi.fh;
  const inRecent = windowTest_(addDays_(today, -8), '9999-12-30');
  const salSlim = salidas.filter(r => inRecent(r[6])).map(r => ({ av: String(r[0]), fecha: fmtDate_(r[6], 'yyyy-MM-dd'), hora: fmtDate_(r[6], 'HH:mm'), item: String(r[2]),
    activas: Number(r[8]) || 0, bitacora: String(r[11] || ''), tipo: String(r[3] || ''), hasOps: !!(r[12] || r[13]), sg: String(r[SAL_SG] || '') === 'sí' }));
  const lastRawMs = fi.lastMs !== undefined ? fi.lastMs : T('lastRawMs_', () => lastRawMs_(ss)); // round 95: the last Raw row is already in the tail fhInfo_ read
  const cancelAl = cancelAlerts_(deps, today), bitErrAl = bitErrAlerts_(deps, today), estAv = estAvisos_(estRows, cfg.estimado_umbral, today);
  const conteoEv = T('conteo events', () => gdConteoEv_(ajustes, tabHas_(ss, CONTEOS_TAB) ? readTab_(ss, CONTEOS_TAB, CONTEOS_HEADERS) : []));
  const comidas = rd('Comida empleado', COMIDA_HEADERS).filter(r => r[1] !== '').slice(-15).reverse()
    .map(r => ({ d: ymd_(r[0]), n: String(r[1]), tipo: String(r[2]), q: Number(r[3]) || 0, nota: String(r[4] || ''), por: String(r[5] || '') }));
  const concRows = T('read Conceptos', () => { if (!tabHas_(ss, CONC_TAB)) seedTab_(ss, CONC_TAB, CONC_HEADERS, CONC_SEED); return readTab_(ss, CONC_TAB, CONC_HEADERS); }, gdDim_);
  let fbRows = null;
  T('read Feedback', () => { try { if (tabHas_(ss, 'Feedback')) fbRows = readTab_(ss, 'Feedback', FEEDBACK_HEADERS).map(r => r.map(v => v instanceof Date ? fmtDate_(v, 'yyyy-MM-dd HH:mm') : v)); } catch (e) { fbRows = null; } return fbRows; }, v => v ? gdDim_(v) : 'none');

  // round 108: boats per departure (FareHarbor resources + bitácora boats) for the Incidencias "Barco" filter; known boats only
  const salBoats = {};
  T('salBoats', () => { try { salidas.forEach(x => { const seen = {}; (typeof salBoatNames_ === 'function' ? salBoatNames_(x[20], x[SAL_BOATS], M) : []).forEach(n => { const g = gasBarco_(n); if (g && !seen[g.barco]) { seen[g.barco] = 1; (salBoats[String(x[0])] = salBoats[String(x[0])] || []).push(g.barco); } }); }); } catch (e) {} return salBoats; }, v => Object.keys(v).length + ' salidas');
  return {
    salBoats: salBoats,
    perms: perms, cfg: cfg, items: items, purchases: compras, moves: moves, priceLog: priceLogFrom_(compras), deps: deps,
    rates: buildRates_(rd('Tarifas', TAR_HEADERS)), paid: paid, weekly: weekly, externos: externos, control: control, tours: tours,
    concRows: concRows, staff: staffFromCrew_(crewRows, today, 90), rentasSug: rentasSugerencias_(extRows, today, 180), comidas: comidas, fh: fh, pend: pend, feedbackRows: fbRows, salMaxT: salMaxT_(salidas),
    // inputs of the per-request parts
    salSlim: salSlim, ctrlSlim: control.map(c => ({ d: c.d, est: c.est })), pendMs: pend.map(x => x.ms), lastRawMs: lastRawMs,
    cancelAl: cancelAl, bitErrAl: bitErrAl, estAv: estAv, conteoEv: conteoEv, ajncSol: ajncSolicitudes_(moves, items), // round 85: requests waiting for the owner
    prev: T('preventivo', () => { try { return prevAvisosShared_(ss, today); } catch (e) { return null; } }), // round 101: upcoming preventive maintenance (bell)
    act: T('activos (resumen)', () => activosResumen_(ss, today, desde, hasta)) // round 75: unavailability ranges + document warnings (null without data)
  };
}

/** Everything the app needs, in the shape of the prototype's S. desde/hasta: 'yyyy-MM-dd' window for departures.
 *  Round 51: the role/clock-independent part is cached (CacheService, key = DATA_VER + window + Cancún day); opts.nocache forces the full computation. Output is identical either way. */
function getData(pin, desde, hasta, opts) {
  const tGet0 = Date.now(); // round 46
  const st = gdSteps_(); if (opts && opts.nobatch) st.nobatch = true; // round 95: tests / diagnosis: per-tab reads
  const u = st.time('auth_ (Usuarios)', () => auth_(pin));
  const ss = ss_();
  const today = today_(), now = Utilities.formatDate(new Date(), TZ, 'HH:mm');
  const win = gdVentana_(desde, hasta, today); desde = win[0]; hasta = win[1];

  const sist = st.time('script properties', () => sistemaProps_());
  const useCache = !(opts && opts.nocache), key = gdKey_(sist.DATA_VER, desde, hasta, today);
  let sh = useCache ? st.time('cache get', () => gdCacheGet_(key)) : null, mode = useCache ? 'hit' : 'off';
  if (!sh) {
    if (useCache) mode = 'miss';
    sh = gdShared_(ss, desde, hasta, today, st);
    if (useCache) st.time('cache put', () => gdCachePut_(key, sh));
  }

  const stale = Number(sh.salMaxT || 0) > Number(sist.FIN_AT || 0);
  const saludAll = saludAlerts_({
    nowMs: Date.now(), today: today, hhmm: now, dow: new Date(today + 'T00:00:00Z').getUTCDay(), lastRawMs: sh.lastRawMs,
    salidas: sh.salSlim, control: sh.ctrlSlim, pendMs: sh.pendMs, erroresHoy: sh.fh.errores, alertaComercial: sh.cfg.alerta_reporte_comercial
  });
  const avRec = recalcAviso_(sist.LAST_RUN, Date.now()); if (avRec) saludAll.push(avRec); if (typeof respaldoAviso_ === 'function') { const avRes = respaldoAviso_(sist.BK_ULT, Date.now()); if (avRes) saludAll.push(avRes); } if (typeof fhmAvisosConteo_ === 'function') fhmAvisosConteo_(sist.FHM_CONTEO, today).forEach(a => saludAll.push(a)); // round 128: bookings that never reached us
  // round 43: the automatic rebuild stopped (admin only: rol 'admin')
  const fhOk = !saludAll.some(a => a.tipo === 'webhook'); // FareHarbor connection healthy (the app's green/orange dot)
  // round 99: estimate variations (sh.estAv) are no longer notifications (owner: clutter); they stay in Más › Estimados (orange Δ) and the weekly report's Variaciones
  const salud = saludAll.concat(sh.cancelAl).filter(a => !SIN_CAMPANA_[a.tipo]).filter(a => u.rol === 'admin' || a.rol === 'todos'); // round 24: + cancelled departures waiting for a pay decision
  const conteo = conteoEstado_(sh.cfg, sh.conteoEv, new Date());
  conteoAvisos_(conteo, sh.cfg, u).forEach(a => salud.push(a)); // round 40: after the role filter (it decides by user name, not by rol)
  const actOk = u.rol === 'admin' || permOk_(sh.perms, u, 'activos'); // round 75: document warnings go to everybody with the perm (admin and op by default); Round 76: persistent (30 days before expiry until renewed), admin + perm activos; the unavailable ranges go to everybody (quiet line in the departure detail)
  if (actOk && sh.act) sh.act.avisos.forEach(a => salud.push({ tipo: 'activos', rol: 'todos', texto: a.texto, aid: a.aid }));
  // round 101: preventive maintenance → its responsable; nobody (or an inactive user) → the admins
  (sh.prev || []).forEach(p => { if (p.respOk ? gasNorm_(p.resp) === gasNorm_(u.nombre) : u.rol === 'admin') salud.push({ tipo: 'preventivo', rol: 'todos', texto: p.texto, aid: p.aid, rid: p.rid }); });
  if (isCfgOwner_(u)) (sh.ajncSol || []).forEach(a => salud.push({ tipo: 'ajnc', rol: 'admin', texto: a.texto, k: a.k, rw: a.rw, rg: a.rg, aj: a })); // round 85: only the owner is asked to authorize
  // round 86: equipo (puestos), tareas (own + subordinados), incidencias; per request (never cached: they depend on the user), each guarded so a problem here never breaks the app
  let equipo = [], tareas = [], incidencias = [];
  try {
    const usersAll = usersFromRows_(usersRows_(ss, false));
    equipo = usersAll.filter(x => x.activo).map(x => ({ nombre: x.nombre, puesto: x.puesto, reporta: x.reporta }));
    tareas = tareasDe_(ss, u, usersAll, sh.conteoEv, Date.now());
    incidencias = incidenciasDe_(ss, u, today);
    incidencias.forEach(x => { const b = (sh.salBoats || {})[x.av] || []; x.barcos = (x.barco && b.indexOf(x.barco) < 0 ? [x.barco] : []).concat(b); }); // round 108
    equipoAvisos_(u, tareas, incidencias).forEach(a => salud.push(a));
  } catch (eEq) { equipo = equipo || []; }
  let feedback = []; try { if (sh.feedbackRows) feedback = feedbackFromRows_(sh.feedbackRows, u, 100); } catch (e) { feedback = []; }

  // round 136: reviews, from the small summaries the writers keep (no sheet read)
  const rvOk = permOk_(sh.perms, u, 'reviews') && typeof rvAvisosDe_ === 'function';
  if (rvOk) rvAvisosDe_(sist.RVW_AVISOS, today, u.rol === 'admin').forEach(a => { if (!SIN_CAMPANA_[a.tipo]) salud.push(a); });
  const out = {
    ok: true, user: { nombre: u.nombre, rol: u.rol, cfgAv: isCfgOwner_(u), puesto: u.puesto || '' }, equipo: equipo, tareas: tareas, incidencias: incidencias, perms: sh.perms, today: today, now: now, desde: desde, hasta: hasta,
    items: sh.items, purchases: sh.purchases, moves: sh.moves, priceLog: sh.priceLog, deps: sh.deps,
    rates: sh.rates, paid: sh.paid, weekly: sh.weekly, externos: sh.externos, control: sh.control,
    tours: sh.tours, conceptos: conceptosFromRows_(sh.concRows, u.rol === 'admin'), staff: sh.staff, rentasSug: sh.rentasSug || { empresas: [], barcos: [] },
    activos: sh.act ? { nd: sh.act.nd, hoy: sh.act.hoy } : null,
    comidas: sh.comidas, boats: mantBarcos_(), fh: sh.fh, pend: u.rol === 'admin' ? sh.pend : [], salud: salud, conteo: conteo, feedback: feedback, fhOk: fhOk, config: sh.cfg, stale: stale, rebuildPending: sist.REBUILD_PENDING === '1', finEnCurso: finEnCurso_(sist), rvMes: rvOk && u.puesto !== 'comercial' ? rvMesDe_(sist.RVW_MES, sh.cfg, sist.BON_REGLAS, sist.BON_FALTAS) : null, fhRead: !!(sist.FH_READER_URL && sist.FH_READER_KEY), // round 107: FareHarbor reader configured // round 78: a finanzas cycle is half done (per request, never cached)
    sistema: u.rol === 'admin' ? sistemaInfo_(sist) : null // round 43
  };
  const total = Date.now() - tGet0;
  tiempoRec_('T_GETDATA', total); // round 46 (never throws; shown on the next load)
  gdStepsRec_(st.list, total, mode); // round 51: breakdown in T_GD_STEPS (last run) / T_GD_MISS (last run that computed the shared part)
  return out;
}
/** Writes the step breakdown once, at the end. Never throws. */
function gdStepsRec_(list, totalMs, mode) {
  try {
    const p = PropertiesService.getScriptProperties(), o = { T_GD_STEPS: gdStepsJson_(list, totalMs, mode, new Date().toISOString()) };
    if (mode !== 'hit') o.T_GD_MISS = o.T_GD_STEPS;
    p.setProperties(o);
  } catch (e) {}
}

/** Round 95: admin ROLE. Compares the batch read with getValues for every tab now (takes ~10 s) and stores which tabs may be batched. → {ok: [tabs], bad: {tab: first difference}, err?} */
function verificarLecturaBatch(pin) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin');
  return gdbVerify_(ss_());
}
/** Script properties of the rebuild bookkeeping (round 43). A pending rebuild with no PENDING_SINCE (set before this version) starts counting now. */
function sistemaProps_() {
  try {
    const p = PropertiesService.getScriptProperties(), o = p.getProperties() || {};
    if (o.REBUILD_PENDING === '1' && !o.PENDING_SINCE) { o.PENDING_SINCE = new Date().toISOString(); p.setProperty('PENDING_SINCE', o.PENDING_SINCE); }
    return o;
  } catch (e) { return {}; }
}
/** Webhook activity for the "Conexión FareHarbor" screen (reads only the last 300 Raw rows, never the JSON column) */
function fhInfo_(ss, today) { return fhInfo2_(ss, today).fh; }
/** Round 95: fhInfo_ + the 'Recibido' (ms) of the last Raw row, which this read already has (lastMs undefined = unknown → lastRawMs_) */
function fhInfo2_(ss, today) {
  const out = { ultimo: '', hoy: 0, dups: 0, errores: 0, esperas: 0, eventos: [] };
  let lastMs;
  try {
    const raw = sheet_(ss, 'Raw', RAW_HEADERS), last = raw.getLastRow();
    if (last >= 2) {
      const from = Math.max(2, last - 299);
      const v = raw.getRange(from, 1, last - from + 1, 10).getValues();
      const lab = { booked: 'Reserva', cancelled: 'Reserva cancelada', rebooked: 'Reserva reagendada' };
      v.forEach(r => {
        if (fmtDate_(r[0], 'yyyy-MM-dd') !== today) return;
        out.hoy++; if (r[2] === 'sí') out.dups++;
      });
      out.ultimo = fmtDate_(v[v.length - 1][0], 'yyyy-MM-dd HH:mm');
      { const lv = v[v.length - 1][0], t = lv instanceof Date ? lv.getTime() : Date.parse(lv); lastMs = isNaN(t) ? null : t; }
      v.slice(-6).reverse().forEach(r => out.eventos.push({ at: fmtDate_(r[0], 'yyyy-MM-dd HH:mm'), t: lab[String(r[5])] || String(r[5] || 'Evento'), s: String(r[8] || '') + (r[9] ? ' · ' + fmtDate_(r[9], 'yyyy-MM-dd HH:mm') : '') }));
    }
    const er = tabHas_(ss, 'Errores') ? sheetByName_(ss, 'Errores') : null;
    if (er && er.getLastRow() >= 2) {
      const f = Math.max(2, er.getLastRow() - 99);
      er.getRange(f, 1, er.getLastRow() - f + 1, 3).getValues().forEach(r => { if (r[0] && fmtDate_(r[0], 'yyyy-MM-dd') === today) { if (esperaErr_(r[2])) out.esperas++; else out.errores++; } }); // round 46c: 'Sin candado' = saved in Raw, applied later → not an error
    }
  } catch (e) {}
  return { fh: out, lastMs: lastMs };
}

/** 'Recibido' of the last Raw row (ms) or null */
function lastRawMs_(ss) {
  try {
    const raw = sheetByName_(ss, 'Raw'), last = raw ? raw.getLastRow() : 0;
    if (last < 2) return null;
    const v = raw.getRange(last, 1).getValue();
    const t = v instanceof Date ? v.getTime() : Date.parse(v);
    return isNaN(t) ? null : t;
  } catch (e) { return null; }
}
/** Fields seen on the latest bookings of each given (new) item → {itemPk: [{pk, name, ejemplo}]}. Reads at most 3 Raw rows per item. */
function seenFieldsFor_(ss, itemPks, reservas) {
  const out = {};
  if (!itemPks.length) return out;
  const raw = sheetByName_(ss, 'Raw');
  if (!raw) return out;
  itemPks.forEach(pk => {
    const rows = reservas.filter(r => String(r[7]) === pk && r[29]).slice(-3), bs = [];
    rows.forEach(r => {
      try {
        const json = String(raw.getRange(Number(r[29]), 12).getValue() || '');
        if (json.indexOf('DRIVE:') === 0) return;
        const b = (JSON.parse(json) || {}).booking; if (b) bs.push(b);
      } catch (e) {}
    });
    out[pk] = fieldsFromBookings_(bs);
  });
  return out;
}

// ---------------- Public: writes (append-only) ----------------
function saveTicket_(dataUrl, id) {
  const m = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return '';
  const it = DriveApp.getFoldersByName(TICKETS_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(TICKETS_FOLDER);
  const f = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], id + '.jpg'));
  return f.getUrl();
}
/** Idempotent writes: the app sends a client-generated id (uuid) with every queued write; it is stored in the last column ('ID cliente') of the log tab. */
function cidCol_(headers) { const i = headers.indexOf(CID_HDR); return i >= 0 ? i + 1 : headers.length; } // 1-based; round 38: Compras has END columns after 'ID cliente'
function ensureCidCol_(sh, headers) {
  const n = headers.length, c = cidCol_(headers);
  if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
  if (sh.getRange(1, c).getValue() !== CID_HDR) sh.getRange(1, c).setValue(CID_HDR).setFontWeight('bold');
  for (let i = c + 1; i <= n; i++) if (sh.getRange(1, i).getValue() !== headers[i - 1]) sh.getRange(1, i).setValue(headers[i - 1]).setFontWeight('bold');
}
/** Sheet row (1-based) of the first row whose column `col` equals cid, or 0. Never matches an empty cid. */
function cidRow_(sh, col, cid) {
  cid = String(cid || ''); if (!cid) return 0;
  const n = sh.getLastRow() - 1; if (n < 1) return 0;
  const v = sh.getRange(2, col, n, 1).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === cid) return i + 2;
  return 0;
}
function cidOf_(v) { return String(v === undefined || v === null ? '' : v).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64); }
function prodIds_(ss) { return readProdRows_(ss).filter(r => r[0] !== '').map(r => String(r[0])); }
function appendCompraRows_(ss, id, p, lines, user, ticket, cid) {
  p = p || {};
  const sh = sheet_(ss, 'Compras', COMPRA_HEADERS), now = new Date();
  ensureCidCol_(sh, COMPRA_HEADERS);
  const rows = lines.map(l => [id, p.d, clean_(p.sup, 120) || 'Sin proveedor', l.i, l.q, l.p, r2_(l.q * l.p), p.hasta || '', clean_(p.note, 300), ticket, 'activa', now, user, cid || '', p.barco || '', p.mant || '']);
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, COMPRA_HEADERS.length).setValues(rows);
}
function normCompra_(p, fallback) {
  p = p || {}; fallback = fallback || {};
  return { d: validYmd_(p.d) || fallback.d || today_(), sup: p.sup !== undefined ? p.sup : fallback.sup, note: p.note !== undefined ? p.note : fallback.note,
    hasta: validYmd_(p.hasta) || '', ticket: p.ticket !== undefined ? p.ticket : fallback.ticket,
    barco: p.barco !== undefined ? p.barco : fallback.barco, mant: p.mant !== undefined ? p.mant : fallback.mant };
}
// ---------------- Round 38: maintenance tag on expenses ----------------
const MANT_GRUPO = 'Mantenimiento', MANT_TIPOS = ['Preventivo', 'Correctivo'], MANT_GENERAL = 'General';
/** Pure: known boats for the maintenance tag (GAS_BARCOS_ labels) + 'General' */
function mantBarcos_() { return GAS_BARCOS_.map(b => b[0]).concat([MANT_GENERAL]); }
/** Pure: {barco, mant} stored with a purchase. Only purchases with a maintenance product (Grupo Mantenimiento) carry the tag; Tipo is required there (Barco defaults to General).
 *  lines [{i}], prodRows = Productos rows (col C = Grupo). Returns {barco, mant, es}; throws a Spanish error when Tipo is missing / invalid. */
function normMantenimiento_(p, lines, prodRows) {
  const grupo = {}; (prodRows || []).forEach(r => { grupo[String(r[0])] = norm_(r[2]); });
  const es = (lines || []).some(l => grupo[String(l.i)] === norm_(MANT_GRUPO));
  if (!es) return { barco: '', mant: '', es: false };
  const t = MANT_TIPOS.filter(x => norm_(x) === norm_((p || {}).mant))[0];
  if (!t) throw new Error('Mantenimiento: elige Preventivo o Correctivo');
  const bs = mantBarcos_(), b = bs.filter(x => norm_(x) === norm_((p || {}).barco))[0];
  if (String((p || {}).barco || '').trim() && !b) throw new Error('Mantenimiento: barco desconocido');
  return { barco: b || MANT_GENERAL, mant: t, es: true };
}
function addCompra(pin, p) {
  const u = auth_(pin, 'compras');
  return withLock_(() => {
    const ss = ss_(), lines = cleanLines_((p || {}).lines, prodIds_(ss)), cid = cidOf_((p || {}).cid);
    if (cid) { // already saved (a retry of the same client write): do nothing, answer with the original purchase
      const sh0 = sheet_(ss, 'Compras', COMPRA_HEADERS); ensureCidCol_(sh0, COMPRA_HEADERS);
      const r0 = cidRow_(sh0, cidCol_(COMPRA_HEADERS), cid);
      if (r0) return { ok: true, id: String(sh0.getRange(r0, 1).getValue()), dup: true };
    }
    if (!lines.length) throw new Error('Agrega al menos un producto con cantidad');
    const id = 'C' + Date.now(), c = normCompra_(p), mt = normMantenimiento_(p, lines, readProdRows_(ss));
    c.barco = mt.barco; c.mant = mt.mant;
    let ticket = clean_(c.ticket, 200);
    if (p.ticketData) { try { ticket = saveTicket_(p.ticketData, id) || ticket; } catch (e) { logError_(ss, 'ticket', e, id); } }
    appendCompraRows_(ss, id, c, lines, u.nombre, ticket, cid);
    rebuildFin_();
    return { ok: true, id: id };
  });
}
function compraRows_(sh, id) {
  const n = sh.getLastRow() - 1, out = [];
  if (n < 1) return out;
  sh.getRange(2, 1, n, COMPRA_HEADERS.length).getValues().forEach((r, i) => { if (String(r[0]) === String(id)) out.push({ row: i + 2, v: r }); });
  return out;
}
function markCompra_(sh, rows, marker) {
  rows.forEach(x => {
    sh.getRange(x.row, 11).setValue('anulada');
    sh.getRange(x.row, 9).setValue(appendNote_(String(x.v[8] || ''), marker));
  });
}
function anularCompra(pin, id, reason) {
  auth_(pin, 'editar');
  reason = clean_(reason, 200);
  if (!reason) throw new Error('El motivo es obligatorio');
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, 'Compras', COMPRA_HEADERS), rows = compraRows_(sh, id).filter(x => !/anul/i.test(String(x.v[10])));
    if (!rows.length) throw new Error('No encontré la compra o ya está anulada');
    markCompra_(sh, rows, 'Anulada ' + today_() + ': ' + reason);
    rebuildFin_();
    return { ok: true };
  });
}
/** Edit = annul the old purchase (kept, with reason) + new purchase. Returns the new id. */
function editCompra(pin, id, payload, reason) {
  const u = auth_(pin, 'editar');
  reason = clean_(reason, 200);
  if (!reason) throw new Error('El motivo es obligatorio');
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, 'Compras', COMPRA_HEADERS), old = compraRows_(sh, id).filter(x => !/anul/i.test(String(x.v[10])));
    if (!old.length) throw new Error('No encontré la compra o ya está anulada');
    const lines = cleanLines_((payload || {}).lines, prodIds_(ss));
    if (!lines.length) throw new Error('Deja al menos un producto (o anula la compra)');
    const o = old[0].v, base = String(o[8] || '').split(' | ').filter(x => !/^(Anulada|Editada|Corrige) /.test(x)).join(' | ');
    const c = normCompra_(payload, { d: ymd_(o[1]), sup: o[2], note: base, ticket: o[9], barco: String(o[14] || ''), mant: String(o[15] || '') });
    const mt = normMantenimiento_(c, lines, readProdRows_(ss)); c.barco = mt.barco; c.mant = mt.mant;
    if (!payload || payload.hasta === undefined) c.hasta = o[7] ? ymd_(o[7]) : '';
    let nid = 'C' + Date.now(); if (nid === String(id)) nid += '1';
    const day = today_();
    markCompra_(sh, old, 'Editada ' + day + ' → ' + nid + ': ' + reason);
    c.note = appendNote_(clean_(c.note, 300), 'Corrige ' + id + ' ' + day + ': ' + reason);
    appendCompraRows_(ss, nid, c, lines, u.nombre, clean_(c.ticket, 300), '');
    rebuildFin_();
    return { ok: true, id: nid };
  });
}
function addAjuste(pin, p) {
  const u = auth_(pin, 'ajuste');
  return withLock_(() => {
    const ss = ss_(); p = p || {};
    const q = Number(p.q);
    if (prodIds_(ss).indexOf(String(p.i)) < 0) throw new Error('Producto desconocido');
    if (!isFinite(q) || q === 0) throw new Error('La cantidad del ajuste no puede ser 0');
    const sh = sheet_(ss, 'Ajustes', AJUSTE_HEADERS), cid = cidOf_(p.cid);
    ensureCidCol_(sh, AJUSTE_HEADERS);
    if (cidRow_(sh, cidCol_(AJUSTE_HEADERS), cid)) return { ok: true, dup: true };
    sh.appendRow(ajRowPad_([validYmd_(p.d) || today_(), String(p.i), q, clean_(p.motivo, 60) || 'Otro', clean_(p.nota, 300), u.nombre, new Date(), cid, p.nc ? 'solicitado' : '']));
    rebuildFin_();
    return { ok: true };
  });
}
/** Round 85 (pure): adjustments waiting for the owner → [{k, rw, rg, texto: 'Autorizar: Cerveza −60 no cuenta como costo (Jesus)'}] (oldest first) */
function ajncSolicitudes_(moves, items) {
  const nm = {}; (items || []).forEach(i => { nm[i.id] = i.name; });
  const un = {}, pr = {}; (items || []).forEach(i => { un[i.id] = i.units || i.unit || ''; pr[i.id] = Number(i.price) || 0; });
  return (moves || []).filter(m => m.aj && m.nc === 'solicitado').map(m => ({ k: m.k || '', rw: m.rw || 0, rg: m.rg || 0,
    // round 88: short bell text; the sheet shows the detail (product, cantidad, valor, motivo, nota, pedido por)
    texto: 'Autorizar ajuste: ' + (nm[m.i] || m.i) + ' ' + (m.q < 0 ? '−' : '+') + Math.abs(m.q),
    i: m.i, nombre: nm[m.i] || m.i, q: m.q, units: un[m.i] || '', valor: Math.round(Math.abs(m.q) * (pr[m.i] || 0) * 100) / 100,
    mot: m.mot || '', nota: m.nota || '', por: m.por || '', d: m.d || '' }));
}
/** Round 85 (pure): key of an adjustment row → sheet row. key = {k: ID cliente, rw: row number, rg: Registrado in ms}. By cid when present; else row number, confirmed by Registrado (±1 s). Returns the 1-based row or 0. */
function ajusteFila_(rows, key) {
  key = key || {}; const k = String(key.k || '');
  if (k) { for (let i = 0; i < rows.length; i++) if (String(rows[i][7]) === k) return i + 2; return 0; }
  const rw = Number(key.rw), rg = Number(key.rg);
  if (!(rw >= 2) || rw - 2 >= rows.length || !rg) return 0;
  const c = rows[rw - 2][6], ms = c && typeof c.getTime === 'function' ? c.getTime() : Date.parse(c);
  return Math.abs((ms || 0) - rg) <= 1000 ? rw : 0;
}
/** Round 85: the author of an adjustment (or an admin) asks that it does NOT count as cost. State '' → 'solicitado' (twice = no-op). Decided ones cannot be asked again. */
function pedirAjusteNC(pin, key) {
  const u = auth_(pin);
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, 'Ajustes', AJUSTE_HEADERS); ensureCidCol_(sh, AJUSTE_HEADERS);
    const rows = readTab_(ss, 'Ajustes', AJUSTE_HEADERS), r = ajusteFila_(rows, key); if (!r) throw new Error('No encontré el ajuste');
    const row = rows[r - 2];
    if (u.rol !== 'admin' && String(row[5]) !== u.nombre) throw new Error('Solo quien lo hizo o un admin puede pedirlo');
    const cur = ajusteNcEstado_(row[8]);
    if (cur === 'solicitado') return { ok: true, dup: true };
    if (cur) throw new Error('Este ajuste ya fue ' + cur);
    sh.getRange(r, 9).setValue('solicitado');
    return { ok: true };
  });
}
/** Round 85: the configuration owner (user Omri, admin) authorizes or rejects a request. Only 'solicitado' can be decided; the same decision twice = no-op. */
function autorizarAjusteNC(pin, key, decision) {
  const u = cfgOwner_(pin), dec = String(decision || '').toLowerCase();
  if (dec !== 'autorizado' && dec !== 'rechazado') throw new Error('Decisión inválida');
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, 'Ajustes', AJUSTE_HEADERS); ensureCidCol_(sh, AJUSTE_HEADERS);
    const rows = readTab_(ss, 'Ajustes', AJUSTE_HEADERS), r = ajusteFila_(rows, key); if (!r) throw new Error('No encontré el ajuste');
    const cur = ajusteNcEstado_(rows[r - 2][8]);
    if (cur === dec) return { ok: true, dup: true };
    if (cur !== 'solicitado') throw new Error(cur ? 'Este ajuste ya fue ' + cur : 'Nadie ha pedido autorización para este ajuste');
    sh.getRange(r, 9, 1, 3).setValues([[dec, u.nombre, today_()]]);
    return { ok: true };
  });
}
/** Full count (Inventario completo): one Ajuste per product whose count differs from the system stock (motivo 'Inventario completo') + ALWAYS one row in tab Conteos (round 40: also when nothing
 *  differs, so the weekly reminder knows the count was done). Idempotent by cid: the first Ajustes row and the Conteos row carry it; a retry only writes what is missing. */
function addConteo(pin, p) {
  const u = auth_(pin, 'inventario');
  return withLock_(() => {
    const ss = ss_(); p = p || {};
    const cid = cidOf_(p.cid), shA = sheet_(ss, 'Ajustes', AJUSTE_HEADERS), shC = sheet_(ss, CONTEOS_TAB, CONTEOS_HEADERS);
    ensureCidCol_(shA, AJUSTE_HEADERS); ensureCidCol_(shC, CONTEOS_HEADERS);
    const dupA = !!cid && !!cidRow_(shA, cidCol_(AJUSTE_HEADERS), cid), dupC = !!cid && !!cidRow_(shC, CONTEOS_HEADERS.length, cid);
    if (dupC) return { ok: true, n: 0, dup: true }; // the Conteos row is written last: it carries the whole count
    const prodRows = readProdRows_(ss), compras = groupCompras_(readTab_(ss, 'Compras', COMPRA_HEADERS));
    const items = buildItems_(prodRows, lastCostFrom_(compras));
    let diffs = [];
    if (!dupA) { // (a retry after a crash between the two writes: the differences are already in Ajustes)
      const salidas = readTab_(ss, 'Salidas', SAL_HEADERS).filter(r => r[0] !== ''), bit = readTab_(ss, 'Bitácora', BIT_HEADERS), bitBy = {};
      bit.forEach(r => { const k = String(r[0]); (bitBy[k] = bitBy[k] || []).push(r); });
      const moves = buildMoves_({ items: items, purchases: compras, ajustes: readTab_(ss, 'Ajustes', AJUSTE_HEADERS).filter(r => r[1] !== ''), salidas: salidas, bitBy: bitBy,
        productos: prodRows.filter(r => r[0] !== '' && notNo_(r[9])).map(r => ({ id: String(r[0]), campo: r[7] })), today: today_(), M: loadMapeos_(ss), cafeKg: cafeKgFor_(ss, salidas, bitBy, prodRows) });
      diffs = countDiffs_(p.counts || {}, items, stockMap_(moves));
    }
    const now = new Date();
    if (diffs.length) {
      const d = validYmd_(p.d) || today_(), nota = clean_(p.nota, 300) || 'Conteo de inventario';
      shA.getRange(shA.getLastRow() + 1, 1, diffs.length, AJUSTE_HEADERS.length).setValues(diffs.map((x, k) => ajRowPad_([d, x.i, x.diff, 'Inventario completo', nota, u.nombre, now, k === 0 ? cid : (cid ? cid + '.' + k : '')])));
    }
    shC.getRange(shC.getLastRow() + 1, 1, 1, CONTEOS_HEADERS.length).setValues([[now, u.nombre, items.filter(i => i.controlStock && i.active).length, diffs.length, cid]]);
    shC.getRange(shC.getLastRow(), 1).setNumberFormat('yyyy-mm-dd hh:mm');
    if (diffs.length) rebuildFin_();
    return { ok: true, n: diffs.length };
  });
}
/** Pure. Stock report for [desde 00:00, hasta 23:59]. moves = buildMoves_ output; per controlled product:
 *  ini (stock before desde), com (purchases, annulments net), con (bitácora consumption, positive), aj (adjustments, signed), fin (stock at the end of hasta), delta = fin − ini,
 *  val = fin × current unit cost. Totals: consumo $ and compras $ (qty × unit cost of each move), valor final $. Moves after `hasta` are ignored. */
function stockReport_(items, moves, desde, hasta) {
  if (hasta < desde) { const t = desde; desde = hasta; hasta = t; }
  const R = n => Math.round(n * 1e6) / 1e6, M = n => Math.round(n * 100) / 100, by = {}, rows = [];
  // round 53: an annulled purchase is left out of the report on both sides (its +q and its 'Compra anulada' −q), so Inicial / Compras never show it; Final is unchanged (net 0)
  const anul = {}; moves.forEach(m => { if (m.t === 'Compra anulada' && m.cid) anul[m.cid] = 1; });
  moves = moves.filter(m => !(m.cid && anul[m.cid] && /^Compra/.test(m.t)));
  items.filter(i => i.controlStock).forEach(i => { by[i.id] = { i: i.id, name: i.name, icon: i.icon, group: i.group, unit: i.unit, units: i.units, price: i.price, active: i.active, ini: 0, com: 0, con: 0, aj: 0, comV: 0, conV: 0 }; rows.push(by[i.id]); });
  moves.forEach(m => {
    const r = by[m.i]; if (!r || m.noStock) return;
    if (m.d < desde) r.ini += m.q;
    else if (m.d <= hasta) {
      if (m.t === 'Bitácora') { r.con += -m.q; r.conV += -m.q * m.c; }
      else if (/^Compra/.test(m.t)) { r.com += m.q; r.comV += m.q * m.c; }
      else r.aj += m.q;
    }
  });
  const out = [], tot = { consumo: 0, compras: 0, valor: 0 };
  rows.forEach(r => {
    const fin = R(r.ini + r.com - r.con + r.aj), o = { i: r.i, name: r.name, icon: r.icon, group: r.group, unit: r.unit, units: r.units, price: r.price,
      ini: R(r.ini), com: R(r.com), con: R(r.con), aj: R(r.aj), fin: fin, delta: R(fin - R(r.ini)), val: M(fin * r.price), comV: M(r.comV), conV: M(r.conV) };
    if (!r.active && !o.ini && !o.com && !o.con && !o.aj && !o.fin) return;
    out.push(o); tot.consumo += o.conV; tot.compras += o.comV; tot.valor += o.val;
  });
  return { desde: desde, hasta: hasta, rows: out, totals: { consumo: M(tot.consumo), compras: M(tot.compras), valor: M(tot.valor) } };
}
/** Stock ledger from the sheet (same inputs as getData) */
function loadMoves_(ss) {
  const prodRows = readProdRows_(ss), compras = groupCompras_(readTab_(ss, 'Compras', COMPRA_HEADERS));
  const items = buildItems_(prodRows, lastCostFrom_(compras));
  const salidas = readTab_(ss, 'Salidas', SAL_HEADERS).filter(r => r[0] !== ''), bit = readTab_(ss, 'Bitácora', BIT_HEADERS), bitBy = {};
  bit.forEach(r => { const k = String(r[0]); (bitBy[k] = bitBy[k] || []).push(r); });
  const M = loadMapeos_(ss); // round 52: one read of the mapping tabs (was 2)
  const moves = buildMoves_({ items: items, purchases: compras, ajustes: readTab_(ss, 'Ajustes', AJUSTE_HEADERS).filter(r => r[1] !== ''), salidas: salidas, bitBy: bitBy,
    productos: prodRows.filter(r => r[0] !== '' && notNo_(r[9])).map(r => ({ id: String(r[0]), campo: r[7] })), today: today_(), M: M, cafeKg: cafeKgFor_(ss, salidas, bitBy, prodRows, M) });
  return { items: items, moves: moves };
}
/** Admin or op (round 52). One date for both = "balance al día". */
/** Pure (round 31): Costos salida row → fuel detail {l, mxn, src, pe} or null (external boat / no allocation) */
function gasFrom_(k) {
  const src = String(k[21] || ''); if (!src) return null;
  const f = gasFuenteParse_(src);
  return { l: r2_(k[20]), mxn: r2_(k[10]), src: f.src, pe: f.pe };
}
/**
 * Pure (round 31): fuel report over a period (day-inclusive). cargas = [{fecha, emb, grupo, litros}] (Monday), deps = [{pk, fecha, grupo (Tours Barco), boat (first boat label or ''), activas, ext}],
 * costos = {pk: {l, mxn, src, pe}} (from Costos salida); deps also carry item, ini, fin (hours = gasHoras_, same rule as the allocation). Per boat: refuels (L, count), departures, hours, L/h = refuelled litres / hours.
 * Per group: allocated litres + MXN of its departures. 'general' (camioneta …) is shown apart and is never a tour cost.
 */
function gasolinaReport_(inp) {
  let desde = inp.desde, hasta = inp.hasta; if (hasta < desde) { const t = desde; desde = hasta; hasta = t; }
  const R = n => Math.round(n * 100) / 100, inR = d => d >= desde && d <= hasta, boats = {}, grupos = {}, gen = { litros: 0, cargas: 0 };
  const B = (b, g) => (boats[b] = boats[b] || { barco: b, grupo: g, litros: 0, cargas: 0, deps: 0, horas: 0 });
  const G = g => (grupos[g] = grupos[g] || { grupo: g, litros: 0, mxn: 0, deps: 0, horas: 0, cargas: 0, pe: false });
  // round 49: from the cutover (Config gasolina_desde) refuels come from the bitácora (product gas, Cantidad > 0); Monday rows on/after it are ignored (same rule as the weekly close)
  const corte = inp.corte || '';
  const all = (inp.cargas || []).filter(c => !(corte && c.fecha >= corte)).concat((inp.bitCargas || []).filter(c => !corte || c.fecha >= corte));
  all.forEach(c => {
    if (!inR(c.fecha)) return;
    const b = gasBarco_(c.emb), lit = Number(c.litros) || 0;
    if (b && GAS_GRUPOS_.indexOf(b.grupo) >= 0) { const o = B(b.barco, b.grupo); o.litros += lit; o.cargas++; G(b.grupo).cargas++; return; }
    if (c.grupo && GAS_GRUPOS_.indexOf(c.grupo) >= 0) { G(c.grupo).cargas++; return; } // boat unknown: counted in its group only
    gen.litros += lit; gen.cargas++;
  });
  const el = gasHoras_((inp.deps || []).filter(d => Number(d.activas) > 0 && !d.ext && GAS_GRUPOS_.indexOf(d.grupo) >= 0).map(d => Object.assign({}, d)));
  el.forEach(d => {
    if (!inR(d.fecha)) return;
    const c = (inp.costos || {})[d.pk] || { l: 0, mxn: 0 }, g = G(d.grupo);
    g.litros += Number(c.l) || 0; g.mxn += Number(c.mxn) || 0; g.deps++; g.horas += d.h; if (c.pe) g.pe = true;
    if (d.boat) { const o = B(d.boat, d.grupo); o.deps++; o.horas += d.h; }
  });
  const bo = Object.keys(boats).map(k => boats[k]).sort((a, b) => GAS_GRUPOS_.indexOf(a.grupo) - GAS_GRUPOS_.indexOf(b.grupo) || a.barco.localeCompare(b.barco))
    .map(o => ({ barco: o.barco, grupo: o.grupo, litros: R(o.litros), cargas: o.cargas, deps: o.deps, horas: R(o.horas), lph: o.horas > 0 && o.litros > 0 ? R(o.litros / o.horas) : null }));
  const gr = GAS_GRUPOS_.filter(g => grupos[g]).map(g => ({ grupo: g, litros: R(grupos[g].litros), mxn: R(grupos[g].mxn), deps: grupos[g].deps, horas: R(grupos[g].horas), cargas: grupos[g].cargas, pe: grupos[g].pe }));
  return { desde: desde, hasta: hasta, boats: bo, grupos: gr, general: { litros: R(gen.litros), cargas: gen.cargas },
    totals: { litros: R(gr.reduce((a, x) => a + x.litros, 0)), mxn: R(gr.reduce((a, x) => a + x.mxn, 0)) } };
}
/** Admin only: fuel report for [desde, hasta] (Gasolina cargas + Costos salida + Salidas). */
function gasolinaReport(pin, desde, hasta, opts) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin puede ver el reporte');
  const d = validYmd_(desde), h = validYmd_(hasta) || d;
  if (!d) throw new Error('Elige el mes del reporte');
  return repCached_('gas', [d, h], opts, () => gasolinaBuild_(d, h)); // round 90: DATA_VER cache (Gasolina cargas / Bitácora / Costos salida writers all bump it)
}
function gasolinaBuild_(d, h) {
  const ss = ss_(), M = loadMapeos_(ss), cfg = readConfig_(ss), barcos = ensureBarco_(ss);
  const externos = {}; readTab_(ss, 'Externos', EXT_HEADERS).forEach(r => { externos[String(r[3])] = true; });
  const deps = readTab_(ss, 'Salidas', SAL_HEADERS).filter(r => r[0] !== '').map(s => ({ pk: String(s[0]), fecha: fmtDate_(s[6], 'yyyy-MM-dd'), grupo: barcos[String(s[1])] || '', activas: Number(s[8]) || 0, item: String(s[1]), ini: s[6] ? new Date(s[6]).getTime() : null, fin: s[7] ? new Date(s[7]).getTime() : null,
    boat: gasBoatsOf_(applyResNames_(resFromText_(s[20]), M).map(r => r.name))[0] || '', ext: !!externos[String(s[0])] }));
  const costos = {}; readTab_(ss, 'Costos salida', COSTO_HEADERS).forEach(k => { const g = gasFrom_(k); if (g) costos[String(k[0])] = g; });
  const depBy = {}; deps.forEach(x => { depBy[x.pk] = x; });
  const bitCargas = [], prods = loadProductos_(ss);
  readTab_(ss, 'Bitácora', BIT_HEADERS).forEach(x => { // round 49: refuels of the bitácora since the cutover
    if (x[0] === '' || !(Number(x[8]) > 0)) return;
    const u = bitUso_(x, M, prods);
    if (u.uso !== 'producto' || u.prod !== 'gas') return;
    const dp = depBy[String(x[0])]; if (!dp) return;
    const own = gasBarco_(x[BIT_BARCO]);
    bitCargas.push({ fecha: dp.fecha, emb: own ? x[BIT_BARCO] : (dp.boat || ''), litros: Number(x[8]), grupo: dp.grupo });
  });
  const rep = gasolinaReport_({ desde: d, hasta: h, cargas: loadGasCargas_(ss), bitCargas: bitCargas, corte: cfg.gasolina_desde, deps: deps, costos: costos });
  rep.ok = true; rep.cfg = { desde: cfg.gasolina_desde, precio: Number(cfg.gasolina_precio) };
  return rep;
}
/** Admin only (round 37): weekly estimates of the last 8 weeks (Estimado, Real, Δ%, next estimate) */
function estimadosReport(pin, opts) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin puede ver los estimados');
  return repCached_('est', [], opts, () => {
    const ss = ss_(), cfg = readConfig_(ss), rep = estimadosReport_({ rows: loadEstimados_(ss), seed: estSeed_(cfg), today: today_(), umbral: cfg.estimado_umbral, n: 8 });
    rep.ok = true; return rep;
  });
}
/** Admin only (round 37): closes the week starting `lunes` now (current or past week; recalculates Real, next week's Estimado and the costs). Safe to repeat. */
function cerrarSemana(pin, lunes) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin puede cerrar la semana');
  const l = validYmd_(lunes);
  if (!l || estLunes_(l) !== l) throw new Error('La semana debe empezar en lunes');
  const today = today_();
  if (l < EST_PRIMERA || l > estLunes_(today)) throw new Error('Semana fuera de rango');
  return withLock_(() => {
    rebuildFinanzas_({ forzar: l });
    return estimadosReport(pin, { nocache: true });
  });
}
/** Pure (round 90): CacheService key of a report served per DATA_VER: name + DATA_VER + Cancún day + dimensions (dates, role flag…). Never put a PIN or token in dims. */
function repKey_(name, ver, today, dims) { return 'rc:' + name + ':' + String(ver || '0') + ':' + today + ':' + (dims || []).join(':'); }
/** Round 90: read-through cache for report functions whose inputs are fully covered by DATA_VER bumps (see CLAUDE.md Round 90). The caller has ALREADY authorized the user; a cache error = normal path; opts.nocache (tests) forces the computation. `ttl` seconds (default GD_TTL). */
function repCached_(name, dims, opts, build, ttl) {
  const useCache = !(opts && opts.nocache);
  let ver = ''; try { ver = PropertiesService.getScriptProperties().getProperty('DATA_VER') || ''; } catch (e) {}
  const key = repKey_(name, ver, today_(), dims);
  if (useCache) { const hit = gdCacheGet_(key); if (hit && hit.ok) return hit; }
  const rep = build();
  if (useCache && rep && rep.ok) gdCachePut_(key, rep, ttl);
  return rep;
}
/** Pure (round 52): cache key of the stock report */
function srKey_(ver, desde, hasta, today) { return 'sr:' + String(ver || '0') + ':' + desde + ':' + hasta + ':' + today; }
/** Round 52: admin or op (Jesús counts the stock). Result cached in CacheService (key = DATA_VER + dates + Cancún day, TTL 600 s); any cache error → normal path. Timing in T_STOCKREP. */
function stockReport(pin, desde, hasta, opts) {
  const u = auth_(pin);
  if (u.rol !== 'admin' && u.rol !== 'op') throw new Error('No tienes permiso para ver el reporte');
  const d = validYmd_(desde), h = validYmd_(hasta) || d;
  if (!d) throw new Error('Elige las fechas del reporte');
  const t0 = Date.now(), today = today_(), useCache = !(opts && opts.nocache);
  let ver = ''; try { ver = PropertiesService.getScriptProperties().getProperty('DATA_VER') || ''; } catch (e) {}
  const key = srKey_(ver, d, h, today);
  if (useCache) { const hit = gdCacheGet_(key); if (hit && hit.rows) { tiempoRec_('T_STOCKREP', Date.now() - t0); return hit; } }
  const L = loadMoves_(ss_());
  const rep = stockReport_(L.items, L.moves, d, h);
  rep.ok = true;
  if (useCache) gdCachePut_(key, rep);
  tiempoRec_('T_STOCKREP', Date.now() - t0);
  return rep;
}
/**
 * Pure (round 17): eventuales earnings and payments over ANY period, day-inclusive at both edges (like stockReport_).
 * evRows = Eventuales tab rows (EV_HEADERS: Fecha[1], Availability pk[4], Nombre[5], Rol[7], Total[14]); pagoRows = Pagos rows (Nombre[1], Monto[2], Fecha pago[3]).
 * Earned = sum of Total of the departures whose date is in the period; paid = Pagos whose payment DATE is in the period (not the week they pay for).
 * → {desde, hasta, rows: [{n, roles, dias, salidas, ganado, pagado, pendiente}], totals: {...}} (a person with only payments is kept: pendiente < 0).
 */
function eventualesReport_(evRows, pagoRows, desde, hasta) {
  if (hasta < desde) { const t = desde; desde = hasta; hasta = t; }
  const R = n => Math.round(n * 100) / 100, by = {}, order = [];
  const get = n => { if (!by[n]) { by[n] = { n: n, roles: {}, dates: {}, av: {}, ganado: 0, pagado: 0, lines: [], pagos: [] }; order.push(n); } return by[n]; };
  (evRows || []).forEach(r => {
    const n = String(r[5] === undefined || r[5] === null ? '' : r[5]).trim(), d = ymd_(r[1]);
    if (!n || !d || d < desde || d > hasta) return;
    const o = get(n);
    if (!r[17]) { o.dates[d] = 1; o.av[String(r[4]) || (d + ' ' + String(r[2]))] = 1; if (r[7]) o.roles[String(r[7])] = 1; } // r[17] = manual adjustment: earns money, is not a day/departure worked
    o.ganado += Number(r[14]) || 0;
    // round 118: detail of the person in the period (same rows as the total), so the app can open it without loading those departures
    o.lines.push({ d: d, h: hhmmCell_(r[2]), item: String(r[3] || ''), av: String(r[4] === undefined || r[4] === null ? '' : r[4]), rol: r[17] ? '' : String(r[7] || ''), dur: Number(r[9]) || 0,
      hx: Number(r[13]) || 0, tr: Number(r[18]) || 0, tot: R(Number(r[14]) || 0), aj: r[17] ? (String(r[15] || '').replace(/^Ajuste:\s*/, '') || 'Ajuste') : '' });
  });
  (pagoRows || []).forEach(r => {
    const n = String(r[1] === undefined || r[1] === null ? '' : r[1]).trim(), d = ymd_(r[3]);
    if (!n || !d || d < desde || d > hasta) return;
    const o = get(n);
    o.pagado += Number(r[2]) || 0; o.pagos.push({ d: d, m: R(Number(r[2]) || 0) });
  });
  const rows = order.map(n => { const o = by[n]; return { n: n, roles: Object.keys(o.roles), dias: Object.keys(o.dates).length, salidas: Object.keys(o.av).length,
    ganado: R(o.ganado), pagado: R(o.pagado), pendiente: R(o.ganado - o.pagado),
    lines: o.lines.sort((a, b) => (a.d + a.h).localeCompare(b.d + b.h)), pagos: o.pagos.sort((a, b) => a.d.localeCompare(b.d)) }; })
    .sort((a, b) => b.ganado - a.ganado || a.n.localeCompare(b.n));
  const tot = { personas: rows.length, salidas: 0, ganado: 0, pagado: 0, pendiente: 0 };
  rows.forEach(r => { tot.salidas += r.salidas; tot.ganado += r.ganado; tot.pagado += r.pagado; tot.pendiente += r.pendiente; });
  tot.ganado = R(tot.ganado); tot.pagado = R(tot.pagado); tot.pendiente = R(tot.pendiente);
  return { desde: desde, hasta: hasta, rows: rows, totals: tot };
}
/** Admin or anyone with the "pagar" permission. Reads the Eventuales (pay lines per departure) and Pagos tabs: history is not limited to getData's window. */
function eventualesReport(pin, desde, hasta) {
  const u = auth_(pin), ss = ss_();
  // round 115: any logged-in user can see Eventuales by dates (marking paid still needs perm pagar)
  const d = validYmd_(desde), h = validYmd_(hasta) || d;
  if (!d) throw new Error('Elige las fechas del reporte');
  const rep = eventualesReport_(readTab_(ss, 'Eventuales', EV_HEADERS), readTab_(ss, 'Pagos', PAGO_HEADERS).filter(r => r[1] !== ''), d, h);
  rep.ok = true;
  return rep;
}

// ---------------- Users (round 17): tab Usuarios [Nombre, PIN, Rol, Activo]; admin role only; PINs never leave the server ----------------
/** Pure: Usuarios rows → [{nombre, rol, activo}] (no PIN). */
function usersFromRows_(rows) {
  return (rows || []).filter(r => String(r[0] === undefined || r[0] === null ? '' : r[0]).trim() !== '')
    .map(r => ({ nombre: String(r[0]).trim(), rol: rolEfectivo_(r[2], r[4]), activo: notNo_(r[3]), puesto: puestoNorm_(r[4]), reporta: String(r[5] === undefined || r[5] === null ? '' : r[5]).trim() }));
}
/**
 * Pure: validates one user edit against the current Usuarios rows (raw, with PIN). input = {nombre, pinNuevo?, rol, activo, original?}; actor = {nombre, rol}.
 * → {create, dup, idx (index in rows, -1 when new), nombre, rol, activo, pin ('' = keep the stored PIN), pinChanged}; throws a Spanish message.
 * Rules: name required, unique (case-insensitive), not renamed; PIN exactly 4 digits (required for new users), unique among ACTIVE users; rol admin|op;
 * nobody can deactivate or demote themselves; at least one active admin must remain. Creating an identical user again (same name + PIN + role) is an idempotent no-op (retry safe).
 */
function validateUser_(input, rows, actor) {
  input = input || {};
  const low = s => String(s === undefined || s === null ? '' : s).trim().toLowerCase();
  const nombre = String(input.nombre === undefined || input.nombre === null ? '' : input.nombre).replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!nombre) throw new Error('Escribe el nombre');
  // round 88: ONE role (puesto). The permission level (admin | op) comes from it; an old client that only sends rol still works.
  const pRaw = input.puesto === undefined || input.puesto === null ? undefined : String(input.puesto).trim();
  const rl = low(input.rol), rolIn = rl === 'admin' ? 'admin' : (rl === 'op' || rl === 'operacion' || rl === 'operación') ? 'op' : '';
  const rol = pRaw ? (rolDePuesto_(pRaw) || '') : rolIn;
  if (pRaw && !rol) throw new Error('Rol inválido');
  if (!rol) { if (input.rol === undefined && input.puesto === undefined && String(input.original || '').trim()) { /* edit without role data: keep stored */ } else throw new Error('Rol inválido (admin u op)'); }
  const find = n => rows.findIndex(r => low(r[0]) !== '' && low(r[0]) === low(n));
  const pinIn = input.pinNuevo === undefined || input.pinNuevo === null ? '' : String(input.pinNuevo).trim();
  const isNew = !String(input.original === undefined || input.original === null ? '' : input.original).trim();
  let idx = -1, dup = false;
  // round 86: Puesto (job title) and Reporta a (boss). undefined = keep the stored value (edit) / blank (new).
  const pIn = pRaw;
  if (pIn && !puestoNorm_(pIn)) throw new Error('Rol inválido');
  if (isNew) {
    idx = find(nombre);
    if (idx >= 0) {
      const r = rows[idx];
      if (pinIn && pinStr_(r[1]) === pinIn && rolEfectivo_(r[2], r[4]) === rol && notNo_(r[3]) === (input.activo === undefined ? true : !!input.activo) && (pIn === undefined || puestoNorm_(r[4]) === puestoNorm_(pIn))) dup = true;
      else throw new Error('Ya existe un usuario con ese nombre');
    }
  } else {
    idx = find(input.original);
    if (idx < 0) throw new Error('No encontré al usuario. Actualiza la lista.');
    if (low(nombre) !== low(rows[idx][0])) throw new Error('No se puede cambiar el nombre');
  }
  const activo = input.activo === undefined ? true : (input.activo === true || input.activo === 'sí' || input.activo === 'si' || input.activo === 'true');
  const puesto = pIn === undefined ? (idx >= 0 ? puestoNorm_(rows[idx][4]) : '') : puestoNorm_(pIn);
  let reporta = input.reporta === undefined || input.reporta === null ? (idx >= 0 ? String(rows[idx][5] || '').trim() : '') : String(input.reporta).replace(/\s+/g, ' ').trim();
  if (reporta) {
    const ri = find(reporta);
    if (ri < 0 || !notNo_(rows[ri][3])) throw new Error('El jefe debe ser un usuario activo');
    reporta = String(rows[ri][0]).trim();
    if (low(reporta) === low(nombre)) throw new Error('Nadie puede reportarse a sí mismo');
    const seen = {}; let cur = ri;
    while (cur >= 0 && !seen[cur]) { seen[cur] = 1; if (low(rows[cur][0]) === low(nombre)) throw new Error('Eso crearía un ciclo en la jerarquía'); const up = String(rows[cur][5] || '').trim(); cur = up ? find(up) : -1; }
  }
  if (isNew && !pinIn) throw new Error('El PIN debe tener 4 dígitos');
  if (pinIn && !/^\d{4}$/.test(pinIn)) throw new Error('El PIN debe tener 4 dígitos');
  const effective = pinIn || (idx >= 0 ? pinStr_(rows[idx][1]) : '');
  const rolFinal = (pRaw === undefined && idx >= 0 && puestoNorm_(rows[idx][4])) ? rolEfectivo_(rows[idx][2], rows[idx][4]) : (rol || (idx >= 0 ? rolEfectivo_(rows[idx][2], rows[idx][4]) : 'op'));
  const me = actor && low(actor.nombre) !== '' && idx >= 0 && low(rows[idx][0]) === low(actor.nombre);
  if (me && !activo) throw new Error('No puedes desactivarte a ti mismo');
  if (me && rolFinal !== 'admin') throw new Error('No puedes quitarte el rol de admin (director, administración o comercial)');
  if (activo && effective && rows.some((r, i) => i !== idx && low(r[0]) !== '' && notNo_(r[3]) && pinStr_(r[1]) === effective)) throw new Error('Ese PIN ya lo usa otro usuario');
  const after = rows.map((r, i) => i === idx ? { rol: rolFinal, activo: activo } : { rol: rolEfectivo_(r[2], r[4]), activo: notNo_(r[3]), blank: low(r[0]) === '' });
  if (idx < 0) after.push({ rol: rolFinal, activo: activo });
  if (!after.some(x => !x.blank && x.activo && x.rol === 'admin')) throw new Error('Debe quedar al menos un admin activo');
  return { create: idx < 0, dup: dup, idx: idx, nombre: idx >= 0 && !isNew ? String(rows[idx][0]).trim() : nombre, rol: rolFinal, activo: activo, pin: pinIn, pinChanged: !!pinIn && !dup, puesto: puesto, reporta: reporta };
}
function adminOnly_(pin) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo el admin puede administrar usuarios');
  return u;
}
/** Admin role only. → {users: [{nombre, rol, activo}]} (PINs are never returned). */
function listUsers(pin) {
  adminOnly_(pin);
  const o = { users: usersFromRows_(readTab_(ss_(), 'Usuarios', USR_HEADERS)) };
  if (typeof accCtas_ === 'function') o.ctas = accCtas_(ss_(), o.users); // round 147
  return o;
}
/** Admin role only. p = {nombre, pinNuevo?, rol, activo, original?} (original = current name when editing). Idempotent for an identical "add" (a retry never adds twice). → {ok, dup?, users} */
function saveUser(pin, p) {
  const actor = adminOnly_(pin);
  return withLock_(() => {
    const ss = ss_(), sh = ensureUsuarios_(ss), rows = readTab_(ss, 'Usuarios', USR_HEADERS);
    if (p && p.cuenta && !p.original && !p.pinNuevo) { let q; do { q = String(Math.floor(Math.random() * 9000) + 1000); } while (rows.some(r => pinStr_(r[1]) === q)); p = Object.assign({}, p, { pinNuevo: q }); } // round 147: a person with an account never uses a PIN; the column just can't be empty
    const v = validateUser_(p, rows, actor);
    if (!v.dup) {
      const row = v.create ? Math.max(sh.getLastRow(), 1) + 1 : v.idx + 2;
      if (v.create || v.pinChanged) sh.getRange(row, 2).setNumberFormat('@');
      if (v.create) sh.getRange(row, 1, 1, 6).setValues([[v.nombre, v.pin, v.rol, v.activo ? 'sí' : 'no', v.puesto, v.reporta]]);
      else {
        sh.getRange(row, 3, 1, 4).setValues([[v.rol, v.activo ? 'sí' : 'no', v.puesto, v.reporta]]);
        if (v.pinChanged) sh.getRange(row, 2).setValue(v.pin);
      }
    }
    if (!v.dup) bumpMapVer_(); // round 54: the cached Usuarios rows (login / PIN check) are now stale
    return { ok: true, dup: v.dup || undefined, users: usersFromRows_(readTab_(ss, 'Usuarios', USR_HEADERS)) };
  });
}
function addComida(pin, p) {
  const u = auth_(pin, 'comida');
  return withLock_(() => {
    p = p || {};
    const nombre = clean_(p.nombre, 80), tipo = /^a/i.test(String(p.tipo)) ? 'almuerzo' : 'desayuno', q = Number(p.cantidad);
    if (!nombre) throw new Error('Falta el nombre');
    if (!isFinite(q) || q <= 0) throw new Error('Cantidad inválida');
    const sh = sheet_(ss_(), 'Comida empleado', COMIDA_HEADERS), cid = cidOf_(p.cid);
    ensureCidCol_(sh, COMIDA_HEADERS);
    if (cidRow_(sh, COMIDA_HEADERS.length, cid)) return { ok: true, dup: true };
    sh.appendRow([validYmd_(p.d) || today_(), nombre, tipo, q, clean_(p.nota, 200), u.nombre, new Date(), cid]);
    return { ok: true };
  });
}
function markPaid(pin, weekStart, name, monto, cidIn) {
  const u = auth_(pin, 'pagar');
  return withLock_(() => {
    if (recalcEnCurso_()) throw new Error(RECALC_MSG_); // round 78: pay amounts are being recalculated
    const ss = ss_(), ws = validYmd_(weekStart), n = clean_(name, 80), m = Number(monto);
    if (!ws || !n) throw new Error('Datos incompletos');
    if (!isFinite(m) || m < 0) throw new Error('Monto inválido');
    const rows = readTab_(ss, 'Pagos', PAGO_HEADERS);
    const pdw = payDow_(readConfig_(ss));
    if (rows.some(r => weekStart_(ymd_(r[0]), pdw) === weekStart_(ws, pdw) && String(r[1]) === n)) return { ok: true, dup: true }; // already paid: never double-count
    const sh = sheet_(ss, 'Pagos', PAGO_HEADERS), cid = cidOf_(cidIn);
    ensureCidCol_(sh, PAGO_HEADERS);
    if (cidRow_(sh, PAGO_HEADERS.length, cid)) return { ok: true, dup: true };
    sh.appendRow([ws, n, m, today_(), u.nombre, '', cid]);
    return { ok: true };
  });
}
function markRev(pin, availabilityPk, cidIn) {
  const u = auth_(pin, 'revisar');
  return withLock_(() => {
    const ss = ss_(), pk = String(availabilityPk || '');
    if (!readTab_(ss, 'Salidas', SAL_HEADERS).some(r => String(r[0]) === pk)) throw new Error('No encontré la salida');
    const now = new Date(), sh = sheet_(ss, 'Revisiones', REV_HEADERS), cid = cidOf_(cidIn);
    ensureCidCol_(sh, REV_HEADERS);
    if (cidRow_(sh, REV_HEADERS.length, cid)) return { ok: true, by: u.nombre, at: fmtDate_(now, 'HH:mm'), dup: true };
    sh.appendRow([pk, u.nombre, now, cid]);
    return { ok: true, by: u.nombre, at: fmtDate_(now, 'HH:mm') };
  });
}
function ensureProdCols_(sh) {
  if (sh.getRange(1, 12).getValue() !== 'Icono') sh.getRange(1, 12).setValue('Icono').setFontWeight('bold');
  if (sh.getRange(1, 13).getValue() !== 'Empaque') sh.getRange(1, 13).setValue('Empaque').setFontWeight('bold');
}
/** prod: {id?, name, icon, group, unit, pack, packName, controlStock, price, min, field, active} → {id} */
function saveProducto(pin, prod) {
  auth_(pin, 'config');
  return withLock_(() => {
    const ss = ss_(), p = prod || {}, name = clean_(p.name, 80);
    if (!name) throw new Error('Falta el nombre del producto');
    const sh = seedTab_(ss, 'Productos', PROD_HEADERS, PROD_SEED);
    ensureProdCols_(sh);
    const n = sh.getLastRow() - 1, ids = n >= 1 ? sh.getRange(2, 1, n, 1).getValues().map(r => String(r[0])) : [];
    const k = p.id ? ids.indexOf(String(p.id)) : -1;
    if (p.id && k < 0) throw new Error('No encontré el producto');
    const id = p.id ? String(p.id) : slugId_(name, ids);
    const ctl = !!p.controlStock;
    const row = [id, name, clean_(p.group, 40) || (ctl ? 'Bebidas' : 'Consumo directo'), clean_(p.unit, 30) || 'unidad', Math.max(1, numOr_(p.pack, 1)),
      ctl ? 'sí' : 'no', numOr_(p.min, 0), clean_(p.field, 80), numOr_(p.price, 0), p.active === false ? 'no' : 'sí'];
    if (k >= 0) sh.getRange(k + 2, 1, 1, 10).setValues([row]);
    else sh.getRange(sh.getLastRow() + 1, 1, 1, 11).setValues([row.concat([''])]);
    const r = k >= 0 ? k + 2 : sh.getLastRow();
    sh.getRange(r, 12, 1, 2).setValues([[clean_(p.icon, 8), clean_(p.packName, 30)]]);
    rebuildFin_();
    return { ok: true, id: id };
  });
}
/** row = sheet row of Tarifas (the app's rate id); values {amt ('' = pendiente), nota?} */
function saveTarifa(pin, row, values) {
  auth_(pin, 'config');
  return withLock_(() => {
    const ss = ss_(), sh = seedTab_(ss, 'Tarifas', TAR_HEADERS, TAR_SEED), r = Number(row), v = values || {};
    if (!(r >= 2 && r <= sh.getLastRow())) throw new Error('Tarifa no encontrada');
    const amt = (v.amt === '' || v.amt === null) ? '' : Number(v.amt);
    if (amt !== '' && (!isFinite(amt) || amt < 0)) throw new Error('Monto inválido');
    sh.getRange(r, 7).setValue(amt);
    if (v.nota !== undefined) sh.getRange(r, 9).setValue(clean_(v.nota, 200));
    rebuildFin_();
    return { ok: true };
  });
}
function savePerm(pin, rol, permiso, valor) {
  auth_(pin, 'config');
  return withLock_(() => {
    const ss = ss_();
    const col = rol === 'admin' ? 2 : rol === 'op' ? 3 : (PERM_PUESTOS.indexOf(rol) >= 0 ? 4 + PERM_PUESTOS.indexOf(rol) : -1); // round 94: also the 5 puestos
    if (col < 0) throw new Error('Rol inválido');
    if ((rol === 'admin' || rol === 'director') && permiso === 'config') throw new Error(rol === 'director' ? 'Director siempre conserva Configuración' : 'Admin siempre conserva Configuración');
    loadPerms_(ss);
    const sh = sheetByName_(ss, 'Permisos'), rows = readTab_(ss, 'Permisos', PERM_HEADERS), k = rows.findIndex(x => x[0] === permiso);
    if (k < 0) throw new Error('Permiso desconocido');
    sh.getRange(k + 2, col + 1).setValue(valor ? 'sí' : 'no');
    return { ok: true };
  });
}
function saveTourBarco(pin, itemPk, barco) {
  auth_(pin, 'config');
  return withLock_(() => {
    const ss = ss_(), b = norm_(barco);
    if (!BARCO_LABEL[b]) throw new Error('Tipo de barco inválido');
    ensureBarco_(ss);
    const sh = sheetByName_(ss, 'Tours'), n = sh.getLastRow() - 1;
    const k = n >= 1 ? sh.getRange(2, 1, n, 1).getValues().findIndex(r => String(r[0]) === String(itemPk)) : -1;
    if (k < 0) throw new Error('Tour no encontrado');
    sh.getRange(k + 2, 7).setValue(b);
    rebuildFin_();
    return { ok: true };
  });
}

/**
 * Admin sets what a FareHarbor thing means. kind: tipo | campo | rol | item; clave = its pk (or 'n:name').
 * valores: tipo {uso} · campo {uso, prod} · rol {tarifa} · item {tipo, barco, fields, bitacora}.
 * Writes Estado OK + who/when, then sets REBUILD_PENDING: the next 15-min trigger rebuilds everything from Raw.
 * Round 27: shares its read / write / diff helpers with setConfigAvanzada and records every change in tab "Cambios config".
 */
function setMapeo(pin, kind, clave, valores) {
  const u = auth_(pin, 'config');
  return withLock_(() => {
    const ss = ss_(), key = String(clave === null || clave === undefined ? '' : clave).trim();
    if (!key) throw new Error('Falta la clave');
    const val = validateMapeo_(kind, valores, { prodIds: prodIds_(ss), barcos: Object.keys(BARCO_LABEL) });
    const rd = mapeoRead_(ss, kind, key);
    mapeoWrite_(ss, u, kind, rd, val, ESTADO_OK);
    mapeoDiff_(kind, rd.cur, val).concat(rd.estado !== ESTADO_OK ? [['estado', rd.estado, ESTADO_OK]] : [])
      .forEach(d => cfgLog_(ss, u, rd.sec, key, rd.nombre, d[0], d[1], d[2]));
    setRebuildPending_();
    return { ok: true, rebuildPending: true };
  });
}
function mapeoDef_(kind) {
  return { tipo: { tab: CT_TAB, h: CT_HEADERS, cols: [[3, 'uso']], estado: 4, por: 8, sec: 'tipos' },
    campo: { tab: CF_TAB, h: CF_HEADERS, cols: [[3, 'uso'], [4, 'prod']], estado: 5, por: 10, sec: 'campos' },
    rol: { tab: ROL_TAB, h: ROL_HEADERS, cols: [[4, 'tarifa']], estado: 5, por: 9, sec: 'roles' } }[kind];
}
/** Current state of one mapping row → {sh, r, row, cur (same shape validateMapeo_ takes), nombre, estado, sec, d}. Throws when the row is gone. */
function mapeoRead_(ss, kind, key) {
  const lc = x => String(x === null || x === undefined ? '' : x).toLowerCase().trim();
  const miss = () => { throw new Error('No encontré esto en la lista (¿ya cambió?). Actualiza la app.'); };
  const find = (sh) => { const n = sh.getLastRow() - 1; const i = n >= 1 ? sh.getRange(2, 1, n, 1).getValues().findIndex(r => String(r[0]) === key) : -1; return i < 0 ? 0 : i + 2; };
  if (kind === 'item') {
    ensureBarco_(ss); ensureTourCols_(ss);
    const sh = sheetByName_(ss, 'Tours'); if (!sh) miss();
    const r = find(sh); if (!r) miss();
    const row = sh.getRange(r, 1, 1, TOURS_COLS).getValues()[0];
    return { sh: sh, r: r, row: row, sec: 'items', nombre: String(row[1] || ''), estado: tourEstado_(row[7], row[5]),
      cur: { tipo: lc(row[2]), barco: norm_(row[6]), fields: String(row[3] || '').split(',').map(x => x.trim()).filter(String).join(','), bitacora: yes_(row[4]) ? 'sí' : 'no' } };
  }
  const d = mapeoDef_(kind); if (!d) throw new Error('Tipo de configuración desconocido');
  const sh = sheetByName_(ss, d.tab); if (!sh) miss();
  const r = find(sh); if (!r) miss();
  const row = sh.getRange(r, 1, 1, d.h.length).getValues()[0], cur = {};
  d.cols.forEach(c => { cur[c[1]] = c[1] === 'prod' ? String(row[c[0] - 1] || '').trim() : lc(row[c[0] - 1]); });
  return { sh: sh, r: r, row: row, sec: d.sec, d: d, nombre: String(row[1] || ''), estado: /nuevo/i.test(String(row[d.estado - 1] || '')) ? ESTADO_NUEVO : ESTADO_OK, cur: cur };
}
/** Writes validated values + Estado + who/when (rd from mapeoRead_). */
function mapeoWrite_(ss, u, kind, rd, val, estado) {
  const row = rd.row, now = new Date();
  if (kind === 'item') {
    row[2] = val.tipo; row[3] = val.fields; row[4] = val.bitacora; row[6] = val.barco; row[7] = estado;
    row[5] = appendNote_(String(row[5] || ''), 'Configurado por ' + u.nombre + ' ' + today_());
    rd.sh.getRange(rd.r, 1, 1, TOURS_COLS).setValues([row]);
  } else {
    const d = rd.d;
    d.cols.forEach(c => { row[c[0] - 1] = val[c[1]]; });
    row[d.estado - 1] = estado; row[d.por - 1] = u.nombre; row[d.por] = now;
    rd.sh.getRange(rd.r, 1, 1, d.h.length).setValues([row]);
  }
  bumpMapVer_(); // round 54: loadMapeos_ is cached under MAP_VER
}
/** Pure: field-by-field difference of two value objects of a kind → [[campo, antes, después]] as text (campos: uso shows "producto:<id>"). */
function mapeoDiff_(kind, a, b) {
  const t = x => String(x === null || x === undefined ? '' : x);
  const out = [];
  if (kind === 'item') { ['tipo', 'barco', 'fields', 'bitacora'].forEach(k => { if (t(a[k]) !== t(b[k])) out.push([k, t(a[k]), t(b[k])]); }); return out; }
  if (kind === 'campo') {
    const f = x => x.uso === 'producto' ? 'producto:' + t(x.prod) : t(x.uso);
    if (f(a) !== f(b)) out.push(['uso', f(a), f(b)]);
    return out;
  }
  const k = kind === 'rol' ? 'tarifa' : 'uso';
  if (t(a[k]) !== t(b[k])) out.push([k, t(a[k]), t(b[k])]);
  return out;
}

// ---------------- Configuración avanzada (round 27): locked with a 6-digit code, only the user "Omri" (admin) ----------------
const CAMBIOS_TAB = 'Cambios config';
const CAMBIOS_HEADERS = ['Fecha', 'Usuario', 'Sección', 'Clave', 'Nombre', 'Campo', 'Antes', 'Después'];
const CFG_SECCIONES = ['items', 'campos', 'tipos', 'roles', 'conceptos', 'config', 'afiliados'];
const CFG_TOKEN_SECS = 21600; // round 94: 6 h (CacheService maximum); no wrong-code lockout any more
const CFG_REVERTIBLE = ['items', 'campos', 'tipos', 'roles', 'config', 'afiliados'];
/** Only the user named Omri with the admin role may see or use this screen. */
function isCfgOwner_(u) { return !!u && u.rol === 'admin' && (!u.puesto || u.puesto === 'director') && String(u.nombre || '').trim().toLowerCase() === 'omri'; } // round 88: Omri + director
/**
 * Round 100: owner only (Omri + admin, cfgOwner_), NO configuration code. Sets the eventuales pay week start (semana_pago) and the pay day label (dia_pago)
 * through the normal config path (validateConfig_, Cambios config). A changed week start sets REBUILD_PENDING (Eventuales / Resumen semanal regrouped).
 */
function cfgOwner_(pin) {
  const u = auth_(pin);
  if (!isCfgOwner_(u)) throw new Error('No disponible para tu usuario');
  return u;
}
function cfgHash_(salt, code) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt) + ':' + String(code), Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}
function cfgProps_() { return PropertiesService.getScriptProperties(); }
function cfgCodeSet_() { return !!cfgProps_().getProperty('CFG_CODE_HASH'); }
function cfgFormat_(c) {
  if (!/^\d{6}$/.test(String(c === undefined || c === null ? '' : c))) throw new Error('El código debe tener exactamente 6 dígitos');
  return String(c);
}
function cfgStoreCode_(code) {
  const salt = Utilities.getUuid(), p = cfgProps_();
  p.setProperty('CFG_CODE_SALT', salt); p.setProperty('CFG_CODE_HASH', cfgHash_(salt, code));
}
/** Checks the code against the stored hash (round 94: no lockout, no script lock). Throws 'Código incorrecto' when wrong; returns true when right. */
function cfgCheckCode_(code) {
  const p = cfgProps_(), hash = p.getProperty('CFG_CODE_HASH');
  if (hash && cfgHash_(p.getProperty('CFG_CODE_SALT'), String(code === undefined || code === null ? '' : code).trim()) === hash) return true;
  throw new Error('Código incorrecto');
}
function cfgIssueToken_(u) {
  const tok = String(Utilities.getUuid()).replace(/-/g, '');
  CacheService.getScriptCache().put('cfgtok:' + tok, u.nombre, CFG_TOKEN_SECS);
  return { token: tok, segundos: CFG_TOKEN_SECS };
}
/** Valid PIN of the owner + a live token. Throws 'Sesión de configuración vencida…' otherwise. */
function cfgTokenOk_(pin, token) {
  const u = cfgOwner_(pin);
  if (!token || CacheService.getScriptCache().get('cfgtok:' + String(token)) !== u.nombre) throw new Error('Sesión de configuración vencida. Ingresa el código otra vez.');
  return u;
}
/** Used by the older config writers (setConfig, saveConcepto): once a code exists they need a live token too; before that they behave as always. */
function cfgGate_(pin, token) {
  if (!cfgCodeSet_()) return;
  cfgTokenOk_(pin, token);
}
/** → {ok, set (a code exists), bloqueado}. Owner only. */
function cfgAvEstado(pin) {
  cfgOwner_(pin);
  return { ok: true, set: cfgCodeSet_(), bloqueado: false };
}
/** First time (no code yet): creates it (code + confirm, under the script lock). Afterwards: checks it WITHOUT the lock. Either way → {ok, token, segundos, d (the same object cfgAvGet returns), creado?}. Round 94: one round trip. */
function cfgAvUnlock(pin, code, code2, opts) {
  const u = cfgOwner_(pin);
  let creado = false;
  if (!cfgCodeSet_()) {
    withLock_(() => {
      if (cfgCodeSet_()) return;
      const c = cfgFormat_(code);
      if (String(code2 === undefined || code2 === null ? '' : code2) !== c) throw new Error('Los dos códigos no coinciden');
      cfgStoreCode_(c); creado = true;
    });
  }
  if (!creado) cfgCheckCode_(code);
  const r = Object.assign({ ok: true }, creado ? { creado: true } : {}, cfgIssueToken_(u));
  r.d = cfgAvData_(opts);
  return r;
}
/** Needs a live token AND the current code. → {ok, token, segundos} (a fresh token). Only storing the new code takes the lock. */
function cfgAvChangeCode(pin, token, actual, nuevo, nuevo2) {
  const u = cfgTokenOk_(pin, token);
  cfgCheckCode_(actual);
  const c = cfgFormat_(nuevo);
  if (String(nuevo2 === undefined || nuevo2 === null ? '' : nuevo2) !== c) throw new Error('Los dos códigos no coinciden');
  withLock_(() => cfgStoreCode_(c));
  return Object.assign({ ok: true }, cfgIssueToken_(u));
}
/** Appends one row to "Cambios config" (text cells, so "1,2" or "0012" are never reinterpreted). */
function cfgLog_(ss, u, sec, clave, nombre, campo, antes, despues) {
  const sh = sheet_(ss, CAMBIOS_TAB, CAMBIOS_HEADERS), r = Math.max(sh.getLastRow(), 1) + 1;
  sh.getRange(r, 3, 1, 6).setNumberFormat('@');
  sh.getRange(r, 1, 1, 8).setValues([[new Date(), u.nombre, sec, String(clave), String(nombre || ''), campo, String(antes === undefined || antes === null ? '' : antes), String(despues === undefined || despues === null ? '' : despues)]]);
}
/** Pure: "Cambios config" rows → [{id (sheet row), fecha, por, sec, clave, nombre, campo, antes, despues, rev}] newest first, max n. */
function cambiosFromRows_(rows, n) {
  const out = [];
  (rows || []).forEach((r, i) => {
    if (r[0] === '' && r[2] === '') return;
    const f = r[0] instanceof Date ? fmtDate_(r[0], 'yyyy-MM-dd HH:mm') : String(r[0] || '');
    const sec = String(r[2] || '');
    out.push({ id: i + 2, fecha: f, por: String(r[1] || ''), sec: sec, clave: String(r[3] === undefined ? '' : r[3]), nombre: String(r[4] || ''), campo: String(r[5] || ''),
      antes: String(r[6] === undefined || r[6] === null ? '' : r[6]), despues: String(r[7] === undefined || r[7] === null ? '' : r[7]), rev: CFG_REVERTIBLE.indexOf(sec) >= 0 && !!r[5] });
  });
  return out.reverse().slice(0, n || 200);
}
/** Writes one Config key (validated {key,value}) → the previous value. */
function cfgWrite_(ss, u, x) {
  const sh = sheet_(ss, 'Config', CONFIG_HEADERS), n = sh.getLastRow() - 1;
  const k = n >= 1 ? sh.getRange(2, 1, n, 1).getValues().findIndex(r => String(r[0]) === x.key) : -1;
  const row = [x.key, x.value, new Date(), u.nombre];
  const before = k >= 0 ? String(sh.getRange(k + 2, 2).getValue()) : CONFIG_DEFAULTS_[x.key];
  if (k >= 0) sh.getRange(k + 2, 1, 1, 4).setValues([row]); else sh.appendRow(row);
  if (before !== x.value && (x.key === 'cafe_gramos_salida' || x.key === 'cafe_precio_kg' || x.key === 'transporte_hotel' || x.key === 'desayuno_cliente' || x.key === 'desayuno_instructor' || x.key === 'desayuno_cant_desde' || /^ramona_/.test(x.key))) setRebuildPending_(); // round 39: café cost / stock recomputed
  if (before !== x.value && EST_CFG_KEYS[x.key]) { try { estManual_(ss, x.key, x.value); } catch (e) { logError_(ss, 'estManual_', e, x.key); } } // round 37: writes the CURRENT week's Estimados row (manual)
  return before;
}
const CFG_LABELS_ = { review_pago_ta: 'Review TripAdvisor (MXN)', review_pago_vi: 'Review Viator (MXN)', review_pago_go: 'Review Google (MXN)', review_pago_gy: 'Review GetYourGuide (MXN)', review_desde: 'Reviews: dinero desde', bono_faltas: 'Bonos: quién marca faltas', semana_pago: 'Semana de pago de eventuales', semana_inicio: 'Semana del reporte de stock', gasolina_desde: 'Gasolina real desde (bitácora)', gasolina_precio: 'Precio de gasolina (MXN por litro)', cafe_persona: 'Café por persona (obsoleto)', cafe_gramos_salida: 'Café por salida (g)', cafe_precio_kg: 'Café precio por kg (si no hay compra)', fruta_persona: 'Fruta por persona (estimado)' , estimado_umbral: 'Umbral de aviso de estimados (%)', conteo_dia: 'Día de conteo de stock', conteo_hora: 'Hora del recordatorio', conteo_avisar: 'Recordatorio para', transporte_hotel: 'Transporte por hotel', desayuno_cliente: 'Desayuno por cliente', desayuno_instructor: 'Desayuno por instructor', desayuno_cant_desde: 'Desayuno por cantidad desde', ramona_persona: 'La Ramona: renta por persona', ramona_min: 'La Ramona: mínimo por salida', ramona_max: 'La Ramona: máximo por salida', ramona_pax_base: 'La Ramona: pax incluidos en el mínimo', ramona_desde: 'La Ramona: renta desde', alerta_reporte_comercial: 'Avisar si falta el reporte de Comercial', dia_pago: 'Día de pago de eventuales' };
/**
 * Applies one change of the advanced screen (also used by the revert). → {changed, antes, despues}.
 * items: tipo | barco | fields | estado · campos: uso ("producto:<id>" or plain; valor may be {uso, prod}) · tipos: uso · roles: tarifa · config: valor (clave = key) · every mapping row also: estado.
 */
function cfgApply_(ss, u, section, clave, campo, valor) {
  const key = String(clave === undefined || clave === null ? '' : clave).trim();
  if (!key) throw new Error('Falta la clave');
  if (section === 'config') {
    if (campo !== 'valor') throw new Error('Campo inválido');
    const x = validateConfig_(key, valor), cfg = readConfig_(ss), before = String(cfg[x.key]);
    if ((x.key === 'conteo_avisar' || x.key === 'bono_faltas') && before !== x.value) conteoAvisarCheck_(x.value, readTab_(ss, 'Usuarios', USR_HEADERS));
    if (before === x.value) return { changed: false, antes: before, despues: before };
    cfgWrite_(ss, u, x);
    cfgLog_(ss, u, 'config', x.key, CFG_LABELS_[x.key] || x.key, 'valor', before, x.value);
    return { changed: true, antes: before, despues: x.value };
  }
  if (section === 'afiliados') { // round 49: affiliate type (billing | referral) — tab Afiliados (Clave | Nombre | Tipo | Visto primero | Notas)
    if (campo !== 'tipo') throw new Error('Campo inválido');
    const tipo = String(valor === undefined || valor === null ? '' : valor).toLowerCase().trim();
    if (AFIL_TIPOS.indexOf(tipo) < 0) throw new Error('Tipo inválido (billing o referral)');
    const sh = sheetByName_(ss, AFIL_TAB), n = sh ? sh.getLastRow() - 1 : 0;
    const i = n >= 1 ? sh.getRange(2, 1, n, 1).getValues().findIndex(r => String(r[0]) === key) : -1;
    if (i < 0) throw new Error('No encontré esto en la lista (¿ya cambió?). Actualiza la app.');
    const r = i + 2, row = sh.getRange(r, 1, 1, AFIL_HEADERS.length).getValues()[0], antes = AFIL_TIPOS.indexOf(String(row[2] || '').toLowerCase().trim()) >= 0 ? String(row[2]).toLowerCase().trim() : 'billing';
    if (antes === tipo) return { changed: false, antes: antes, despues: tipo };
    sh.getRange(r, 3).setValue(tipo);
    sh.getRange(r, 5).setValue(appendNote_(String(row[4] || ''), 'Configurado por ' + u.nombre + ' ' + today_()));
    bumpMapVer_(); // round 54
    cfgLog_(ss, u, 'afiliados', key, String(row[1] || ''), 'tipo', antes, tipo);
    return { changed: true, antes: antes, despues: tipo };
  }
  const kind = { items: 'item', campos: 'campo', tipos: 'tipo', roles: 'rol' }[section];
  if (!kind) throw new Error('Sección inválida');
  const rd = mapeoRead_(ss, kind, key);
  if (campo === 'estado') {
    const e = /nuevo/i.test(String(valor)) ? ESTADO_NUEVO : (/^ok$/i.test(String(valor).trim()) ? ESTADO_OK : '');
    if (!e) throw new Error('Estado inválido');
    if (e === rd.estado) return { changed: false, antes: rd.estado, despues: e };
    if (kind === 'item') { rd.row[7] = e; rd.sh.getRange(rd.r, 1, 1, TOURS_COLS).setValues([rd.row]); }
    else { rd.row[rd.d.estado - 1] = e; rd.row[rd.d.por - 1] = u.nombre; rd.row[rd.d.por] = new Date(); rd.sh.getRange(rd.r, 1, 1, rd.d.h.length).setValues([rd.row]); }
    cfgLog_(ss, u, section, key, rd.nombre, 'estado', rd.estado, e);
    return { changed: true, antes: rd.estado, despues: e };
  }
  const next = Object.assign({}, rd.cur);
  if (kind === 'item') {
    if (['tipo', 'barco', 'fields'].indexOf(campo) < 0) throw new Error('Campo inválido');
    if (campo !== 'tipo' && !next.tipo) throw new Error('Primero elige el tipo de este item');
    if (campo !== 'barco' && !next.barco) throw new Error('Primero elige el barco de este item');
    next[campo] = valor;
  } else if (kind === 'campo') {
    if (campo !== 'uso') throw new Error('Campo inválido');
    let uso = valor, prod = '';
    if (valor && typeof valor === 'object') { uso = valor.uso; prod = valor.prod; }
    else if (/^producto:/i.test(String(valor))) { uso = 'producto'; prod = String(valor).slice(9); }
    next.uso = uso; next.prod = prod;
  } else if (kind === 'tipo') {
    if (campo !== 'uso') throw new Error('Campo inválido');
    next.uso = valor;
  } else {
    if (campo !== 'tarifa') throw new Error('Campo inválido');
    next.tarifa = valor;
  }
  const val = validateMapeo_(kind, next, { prodIds: prodIds_(ss), barcos: Object.keys(BARCO_LABEL) });
  const diff = mapeoDiff_(kind, rd.cur, val);
  if (!diff.length) return { changed: false, antes: '', despues: '' };
  mapeoWrite_(ss, u, kind, rd, val, rd.estado === ESTADO_NUEVO ? ESTADO_NUEVO : ESTADO_OK);
  diff.forEach(d => cfgLog_(ss, u, section, key, rd.nombre, d[0], d[1], d[2]));
  return { changed: true, antes: diff[0][1], despues: diff[0][2] };
}
/** Owner + live token. Generic writer of the advanced screen. Every real change sets REBUILD_PENDING and is appended to "Cambios config". */
function setConfigAvanzada(pin, token, section, clave, campo, valor) {
  const u = cfgTokenOk_(pin, token);
  if (CFG_SECCIONES.indexOf(section) < 0 || section === 'conceptos') throw new Error('Sección inválida');
  return withLock_(() => {
    const r = cfgApply_(ss_(), u, section, clave, String(campo || ''), valor);
    if (r.changed) setRebuildPending_();
    return { ok: true, changed: r.changed, rebuildPending: isRebuildPending_() };
  });
}
/** Writes the "Antes" of a log row back (logged as a new row). Conceptos rows can't be reverted. */
function cfgAvRevertir(pin, token, id) {
  const u = cfgTokenOk_(pin, token);
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, CAMBIOS_TAB, CAMBIOS_HEADERS), n = Number(id);
    if (!(n >= 2) || n > sh.getLastRow()) throw new Error('No encontré ese cambio');
    const r = sh.getRange(n, 1, 1, 8).getValues()[0], sec = String(r[2] || '');
    if (CFG_REVERTIBLE.indexOf(sec) < 0 || !r[5]) throw new Error('Este cambio no se puede revertir');
    const x = cfgApply_(ss, u, sec, String(r[3]), String(r[5]), String(r[6] === undefined || r[6] === null ? '' : r[6]));
    if (x.changed) setRebuildPending_();
    return { ok: true, changed: x.changed, rebuildPending: isRebuildPending_() };
  });
}
/** Fields seen on the last bookings of one item (for the people-field picker) + the fields it already uses. */
function cfgAvItemCampos(pin, token, itemPk) {
  cfgTokenOk_(pin, token);
  const ss = ss_(), pk = String(itemPk || '').trim();
  const seen = seenFieldsFor_(ss, [pk], readTab_(ss, 'Reservas', RES_HEADERS))[pk] || [];
  const names = {}; const M = loadMapeos_(ss);
  if (M) Object.keys(M.field).forEach(k => { names[k] = M.field[k].nombre; });
  const have = {}; seen.forEach(f => { have[String(f.pk)] = 1; });
  const tour = (loadTours_(ss) || {})[pk];
  ((tour && tour.fields) || []).forEach(f => { if (!have[f]) seen.push({ pk: f, name: names[f] || '', ejemplo: '' }); });
  return { ok: true, campos: seen };
}
/** Everything the advanced screen shows (after unlocking). */
function cfgAvGet(pin, token, opts) {
  cfgTokenOk_(pin, token);
  return cfgAvData_(opts);
}
/** Round 94: the body is cached (repCached_, DATA_VER); rebuildPending is per request (never from the cache). */
function cfgAvData_(opts) {
  const body = repCached_('cfg', [], opts, () => cfgAvBuild_());
  return Object.assign({}, body, { rebuildPending: isRebuildPending_() });
}
function cfgAvBuild_() {
  const ss = ss_(), M = loadMapeos_(ss) || { ctype: {}, field: {}, role: {} };
  const toursRows = sheetByName_(ss, 'Tours') ? readTab_(ss, 'Tours', TOURS_HEADERS.concat(['Barco', TOURS_ESTADO_HDR, TOURS_VISTO_HDR])).filter(r => r[0] !== '') : [];
  const items = toursRows.map(r => ({ pk: String(r[0]), nombre: String(r[1] || ''), tipo: String(r[2] || '').toLowerCase().trim(), barco: norm_(r[6]), fields: String(r[3] || '').split(',').map(x => x.trim()).filter(String), estado: tourEstado_(r[7], r[5]) }));
  const mk = (map, f) => Object.keys(map).map(k => Object.assign({ clave: k, nombre: map[k].nombre, estado: map[k].estado, en: map[k].en }, f(map[k])));
  const campos = mk(M.field, e => ({ uso: e.uso, prod: e.prod, ejemplo: e.ejemplo }));
  const tipos = mk(M.ctype, e => ({ uso: e.uso }));
  const roles = mk(M.role, e => ({ tarifa: e.tarifa, nombreRol: e.nombreRol }));
  const afiliados = (sheetByName_(ss, AFIL_TAB) ? readTab_(ss, AFIL_TAB, AFIL_HEADERS) : []).filter(r => r[0] !== '').map(r => ({ clave: String(r[0]), nombre: String(r[1] || ''), tipo: AFIL_TIPOS.indexOf(String(r[2] || '').toLowerCase().trim()) >= 0 ? String(r[2]).toLowerCase().trim() : 'billing', visto: fmtCell_(r[3]), notas: String(r[4] || '') })).sort((a, b) => a.nombre.localeCompare(b.nombre));
  const tarifaRoles = ROL_OPCIONES_.slice();
  readTab_(ss, 'Tarifas', TAR_HEADERS).forEach(r => { const x = norm_(r[0]); if (x && x !== '*' && x !== 'traslado' && tarifaRoles.indexOf(x) < 0) tarifaRoles.push(x); });
  const cfg = readConfig_(ss), extra = [];
  if (sheetByName_(ss, 'Config')) readTab_(ss, 'Config', CONFIG_HEADERS).forEach(r => { const k = String(r[0] || '').trim(); if (k && !Object.prototype.hasOwnProperty.call(CONFIG_DEFAULTS_, k)) extra.push({ key: k, valor: String(r[1] === undefined ? '' : r[1]), por: String(r[3] || '') }); });
  return { ok: true, items: items, campos: campos, tipos: tipos, roles: roles, afiliados: afiliados,
    conceptos: conceptosFromRows_(readTab_(seedTab_(ss, CONC_TAB, CONC_HEADERS, CONC_SEED).getParent(), CONC_TAB, CONC_HEADERS), true),
    config: Object.keys(CONFIG_DEFAULTS_).filter(k => CONFIG_HIDDEN_.indexOf(k) < 0).sort((a, b) => { const o = k => (k === 'semana_pago' ? 0 : k === 'dia_pago' ? 1 : 2); return o(a) - o(b); }).map(k => ({ key: k, label: CFG_LABELS_[k] || k, valor: cfg[k] })), configExtra: extra, usuarios: usersFromRows_(readTab_(ss, 'Usuarios', USR_HEADERS)).filter(x => x.activo).map(x => x.nombre),
    historial: cambiosFromRows_(sheetByName_(ss, CAMBIOS_TAB) ? readTab_(ss, CAMBIOS_TAB, CAMBIOS_HEADERS) : [], 200),
    opciones: { tiposAfil: AFIL_TIPOS, usosT: USOS_CT, usosC: USOS_CF, tarifas: tarifaRoles, barcos: Object.keys(BARCO_LABEL), tipos: ITEM_TIPOS_, prods: readProdRows_(ss).filter(r => r[0] !== '').map(r => ({ id: String(r[0]), name: String(r[1] || '') })) },
  };
}
// ---------------- One-off migration (owner runs it once from the editor) ----------------
function migrate20261124() {
  return withLock_(() => {
    const ss = ss_(), log = [];
    const tar = seedTab_(ss, 'Tarifas', TAR_HEADERS, TAR_SEED);
    const read = () => tar.getLastRow() >= 2 ? tar.getRange(2, 1, tar.getLastRow() - 1, TAR_HEADERS.length).getValues() : [];
    // 1) Ignacio Arceo: 150 por tour (tiene sueldo fijo)
    let plan = planTarifasMigration_(read());
    if (plan.ignacio >= 0) { tar.getRange(plan.ignacio + 2, 7).setValue(150); tar.getRange(plan.ignacio + 2, 9).setValue('Por tour (tiene sueldo fijo)'); log.push('Ignacio Arceo: Monto=150'); }
    else { tar.insertRowBefore(2); tar.getRange(2, 1, 1, 9).setValues([['*', '*', '', '', '', 'Ignacio Arceo', 150, 'salida', 'Por tour (tiene sueldo fijo)']]); log.push('Ignacio Arceo: fila creada con 150'); }
    // 2) Hobie rows right after the monocasco rows (only the missing ones)
    plan = planTarifasMigration_(read());
    if (plan.toInsert.length) {
      tar.insertRowsAfter(plan.insertAfter + 2, plan.toInsert.length);
      tar.getRange(plan.insertAfter + 3, 1, plan.toInsert.length, 9).setValues(plan.toInsert);
      log.push('Tarifas Hobie agregadas: ' + plan.toInsert.length);
    } else log.push('Tarifas Hobie: ya existían');
    // 3) Private Healing Boat Tour (696746) = La Ramona, paga como velero (catamarán)
    if (sheetByName_(ss, 'Tours')) {
      ensureBarco_(ss);
      const t = sheetByName_(ss, 'Tours'), n = t.getLastRow() - 1;
      const k = n >= 1 ? t.getRange(2, 1, n, 1).getValues().findIndex(r => String(r[0]) === '696746') : -1;
      if (k >= 0) {
        t.getRange(k + 2, 7).setValue('catamaran');
        if (!t.getRange(k + 2, 6).getValue()) t.getRange(k + 2, 6).setValue('La Ramona');
        log.push('Tour 696746: Barco=catamaran');
      } else log.push('Tour 696746 aún no está en Tours (llega con su primera reserva). Vuelve a correr esta función entonces.');
    } else log.push('No existe la pestaña Tours todavía.');
    rebuildFin_();
    log.push('Finanzas reconstruidas');
    Logger.log(log.join('\n'));
    return log.join('\n');
  });
}

// ---------------- Ajustes de salida (round 20): pago (a una persona) o costo (de la salida). Append-only; se anulan con motivo, nunca se borran ----------------
/** Pure: validates the payload of addAjusteSalida → {av, tipo, persona, concepto, monto, motivo}. Throws Spanish errors. tipo pago needs persona; monto is a signed non-zero number. */
function normAjusteSalida_(p) {
  p = p || {};
  const av = clean_(p.av, 40); if (!av) throw new Error('Falta la salida');
  const t = String(p.tipo === undefined || p.tipo === null ? '' : p.tipo).toLowerCase().trim();
  if (t !== 'pago' && t !== 'costo' && t !== 'decision') throw new Error('Tipo inválido');
  const concepto = clean_(p.concepto, 80); if (!concepto) throw new Error('Elige el concepto');
  if (t === 'decision') return { av: av, tipo: t, persona: '', concepto: concepto, monto: 0, motivo: clean_(p.motivo, 300) }; // round 24: marker row (e.g. "Cancelación: no se paga"), no money
  const persona = clean_(p.persona, 80);
  if (t === 'pago' && !persona) throw new Error('Elige la persona');
  const raw = typeof p.monto === 'string' ? p.monto.replace(/[$\s,]/g, '').replace(/^−/, '-') : p.monto;
  const monto = (raw === '' || raw === null || raw === undefined) ? NaN : Number(raw);
  if (!isFinite(monto) || monto === 0) throw new Error('El monto debe ser un número distinto de 0');
  if (Math.abs(monto) > 1000000) throw new Error('El monto es demasiado grande');
  return { av: av, tipo: t, persona: t === 'pago' ? persona : '', concepto: concepto, monto: r2_(monto), motivo: clean_(p.motivo, 300) };
}
/** Pure: Conceptos rows → [{n, t, m (suggested amount | null), a (active)}]. Non-admins only get the active ones. */
function conceptosFromRows_(rows, admin) {
  const out = [];
  (rows || []).forEach(r => {
    const n = String(r[0] === undefined || r[0] === null ? '' : r[0]).trim(); if (!n) return;
    const t = String(r[1] || '').toLowerCase().trim() === 'costo' ? 'costo' : 'pago', a = notNo_(r[3]);
    if (!a && !admin) return;
    out.push({ n: n, t: t, m: (r[2] === '' || r[2] === null || r[2] === undefined || isNaN(Number(r[2]))) ? null : Number(r[2]), a: a });
  });
  return out;
}
/** Pure: validates saveConcepto's payload against the existing rows. p = {concepto, tipo, monto ('' = none), activo, original?: {concepto, tipo}}.
 *  → {row (sheet row to update, or 0 = append), values [Concepto, Tipo, Monto sugerido, Activo]}. Unique per tipo (case-insensitive). Idempotent when retried. */
function validateConcepto_(p, rows) {
  p = p || {};
  const n = clean_(p.concepto, 60); if (!n) throw new Error('Escribe el nombre del concepto');
  const t = String(p.tipo === undefined || p.tipo === null ? '' : p.tipo).toLowerCase().trim();
  if (t !== 'pago' && t !== 'costo') throw new Error('Tipo inválido');
  let m = '';
  if (p.monto !== '' && p.monto !== null && p.monto !== undefined) {
    const x = Number(typeof p.monto === 'string' ? p.monto.replace(/[$\s,]/g, '').replace(/^−/, '-') : p.monto);
    if (!isFinite(x) || x === 0) throw new Error('El monto sugerido debe ser un número distinto de 0 (o déjalo vacío)');
    m = r2_(x);
  }
  const act = p.activo === undefined ? true : (p.activo === true || yes_(p.activo));
  const key = (r) => String(r[1] || '').toLowerCase().trim() + '|' + String(r[0] || '').trim().toLowerCase();
  const find = (tt, nn) => (rows || []).findIndex(r => key(r) === tt + '|' + String(nn).trim().toLowerCase());
  const o = p.original && typeof p.original === 'object' ? p.original : null;
  let i = o ? find(String(o.tipo || '').toLowerCase().trim(), clean_(o.concepto, 60)) : -1;
  const same = find(t, n);
  if (i >= 0 && same >= 0 && same !== i) throw new Error('Ya existe ese concepto en ' + (t === 'pago' ? 'Pago' : 'Costo'));
  if (i < 0 && same >= 0) { if (o) i = same; else throw new Error('Ya existe ese concepto en ' + (t === 'pago' ? 'Pago' : 'Costo')); } // retry of an applied rename → update, never duplicate
  return { row: i >= 0 ? i + 2 : 0, values: [n, t, m, act ? 'sí' : 'no'] };
}
/** Pure: distinct crew names (not externals) of the last `days` days, sorted → for picking a person who is not on the departure's crew */
function staffFromCrew_(crewRows, today, days) {
  const lo = addDays_(today, -(days || 90)), seen = {}, out = [];
  (crewRows || []).forEach(r => {
    const d = ymd_(r[1]), n = String(r[5] === undefined || r[5] === null ? '' : r[5]).trim();
    if (!n || /extern/i.test(n + ' ' + String(r[6] || '')) || d < lo || d > today) return;
    const k = n.toLowerCase(); if (!seen[k]) { seen[k] = 1; out.push(n); }
  });
  return out.sort((a, b) => a.localeCompare(b, 'es'));
}
/** Perm "ajustes" (admin and op by default). p = {av, fecha, item, tipo, persona, concepto, monto, motivo, cid}. The departure must exist (its date/item come from Salidas). Idempotent by cid (last column). */
function addAjusteSalida(pin, p) {
  const u = auth_(pin, 'ajustes'), f = normAjusteSalida_(p);
  return withLock_(() => {
    const ss = ss_(), sal = readTab_(ss, 'Salidas', SAL_HEADERS).find(r => String(r[0]) === f.av);
    if (!sal) throw new Error('No encontré la salida');
    const sh = sheet_(ss, AJS_TAB, AJS_HEADERS), cid = cidOf_((p || {}).cid);
    ensureCidCol_(sh, AJS_HEADERS);
    const r0 = cidRow_(sh, cidCol_(AJS_HEADERS), cid);
    if (r0) return { ok: true, id: String(sh.getRange(r0, 1).getValue()), dup: true };
    const now = new Date(), id = 'AS' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5);
    let tk = ''; // round 70: optional receipt photo (costo only), stored like Compras tickets; a Drive error never blocks the adjustment; only reached when the cid is new
    if (f.tipo === 'costo' && p && p.img) { try { tk = saveTicket_(p.img, id) || ''; } catch (e) { logError_(ss, 'ticket ajuste', e, id); } }
    sh.appendRow([id, now, f.av, fmtDate_(sal[6], 'yyyy-MM-dd') || ymd_(sal[4]), String(sal[2] || ''), f.tipo, f.persona, f.concepto, f.monto, f.motivo, u.nombre, '', '', '', cid, tk]);
    rebuildFin_();
    return { ok: true, id: id };
  });
}
/** Perm "ajustes". Annuls (never deletes): marks Anulado = sí with the reason and who. The reason is required. Annulling twice is a no-op. */
function anularAjusteSalida(pin, id, motivo) {
  const u = auth_(pin, 'ajustes'), why = clean_(motivo, 300);
  if (!why) throw new Error('Escribe el motivo de la anulación');
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, AJS_TAB, AJS_HEADERS), r = cidRow_(sh, 1, String(id || ''));
    if (!r) throw new Error('No encontré el ajuste');
    if (yes_(sh.getRange(r, 12).getValue())) return { ok: true, dup: true };
    sh.getRange(r, 12, 1, 3).setValues([['sí', why, u.nombre]]);
    rebuildFin_();
    return { ok: true };
  });
}
// ---------------- Renta de barco externo (round 71): valor de la app > nota del capitán externo > bitácora. Append-only; se anula con motivo ----------------
/** Pure: Externos rows of ONE departure + its active app rentals → costs.ext [{barco, empresa, persona, monto|null, src, clave, id, cid, pend}] (id = Rentas externas row of the app value that won, else '') */
function rentasDe_(rows, rent) {
  let xi = 0;
  return (rows || []).map(x => {
    const nombre = String(x[5] || ''), clave = nombre ? rentaClave_(nombre) : '';
    const ap = !rent ? null : clave ? (rent.by[clave] || null) : (rent.extra[xi] || null);
    if (!clave) xi++;
    const monto = x[8] === '' || x[8] === undefined || x[8] === null ? null : r2_(x[8]);
    return { barco: String(x[9] || ''), empresa: String(x[11] || ''), persona: String(x[10] || ''), monto: monto, src: String(x[12] || ''), clave: clave, id: ap && String(x[12]) === 'app' ? ap.id : '', cid: ap && String(x[12]) === 'app' ? ap.cid : '', pend: monto === null };
  });
}
/** Pure: distinct company / boat names seen in Externos rows of the last `days` days → {empresas, barcos} (sorted, case-insensitive unique) for the datalist of the "Renta de barco" sheet */
function rentasSugerencias_(extRows, today, days) {
  const lo = addDays_(today, -(days || 180)), E = {}, B = {};
  (extRows || []).forEach(r => {
    const d = ymd_(r[0]); if (d < lo || d > today) return;
    const e = String(r[11] || '').trim(), b = String(r[9] || '').trim();
    if (e && !E[e.toLowerCase()]) E[e.toLowerCase()] = e;
    if (b && !B[b.toLowerCase()]) B[b.toLowerCase()] = b;
  });
  const sort = o => Object.keys(o).map(k => o[k]).sort((a, b) => a.localeCompare(b, 'es'));
  return { empresas: sort(E), barcos: sort(B) };
}
/** Perm "ajustes". p = {av, clave ('' = extra rental), empresa, barco, monto (>= 0), cid}. The departure must exist (date / item come from Salidas). Idempotent by cid (last column). */
function addRentaExterna(pin, p) {
  const u = auth_(pin, 'ajustes'), f = normRentaExterna_(p);
  return withLock_(() => {
    const ss = ss_(), sal = readTab_(ss, 'Salidas', SAL_HEADERS).find(r => String(r[0]) === f.av);
    if (!sal) throw new Error('No encontré la salida');
    const sh = sheet_(ss, RENTAS_TAB, RENTAS_HEADERS), cid = cidOf_((p || {}).cid);
    const r0 = cidRow_(sh, RENTAS_HEADERS.length, cid);
    if (r0) return { ok: true, id: String(sh.getRange(r0, 1).getValue()), dup: true };
    const now = new Date(), id = 'RE' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5);
    sh.appendRow([id, now, f.av, fmtDate_(sal[6], 'yyyy-MM-dd') || ymd_(sal[4]), String(sal[2] || ''), f.clave, f.empresa, f.barco, f.monto, u.nombre, '', '', '', cid]);
    rebuildFin_();
    return { ok: true, id: id };
  });
}
/** Perm "ajustes". Annuls (never deletes): Anulado = sí + reason + who. The reason is required. Twice = no-op. The value of the crew note applies again. */
function anularRentaExterna(pin, id, motivo) {
  const u = auth_(pin, 'ajustes'), why = clean_(motivo, 300);
  if (!why) throw new Error('Escribe el motivo de la anulación');
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, RENTAS_TAB, RENTAS_HEADERS), r = cidRow_(sh, 1, String(id || ''));
    if (!r) throw new Error('No encontré la renta');
    if (yes_(sh.getRange(r, 11).getValue())) return { ok: true, dup: true };
    sh.getRange(r, 11, 1, 3).setValues([['sí', why, u.nombre]]);
    rebuildFin_();
    return { ok: true };
  });
}
/** Admin ROLE only: adds or edits a concept of tab Conceptos (name, tipo, suggested amount, active). Nothing is deleted: use Activo = no. */
function saveConcepto(pin, p) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo el admin puede editar los conceptos');
  cfgGate_(pin, (p || {}).token); // round 27: with a configuration code set, a live token is required
  return withLock_(() => {
    const ss = ss_(), sh = seedTab_(ss, CONC_TAB, CONC_HEADERS, CONC_SEED), n = sh.getLastRow() - 1;
    const rows = n >= 1 ? sh.getRange(2, 1, n, CONC_HEADERS.length).getValues() : [];
    const v = validateConcepto_(p, rows);
    const old = v.row ? rows[v.row - 2] : null, t = x => String(x === undefined || x === null ? '' : x);
    if (v.row) sh.getRange(v.row, 1, 1, CONC_HEADERS.length).setValues([v.values]); else sh.appendRow(v.values);
    const key = v.values[1] + ':' + v.values[0];
    if (!old) cfgLog_(ss, u, 'conceptos', key, v.values[0], 'nuevo', '', 'monto ' + t(v.values[2]) + ' · activo ' + v.values[3]);
    else [[0, 'nombre'], [2, 'monto'], [3, 'activo']].forEach(c => { if (t(old[c[0]]) !== t(v.values[c[0]])) cfgLog_(ss, u, 'conceptos', key, v.values[0], c[1], t(old[c[0]]), t(v.values[c[0]])); });
    return { ok: true, conceptos: conceptosFromRows_(readTab_(ss, CONC_TAB, CONC_HEADERS), true) };
  });
}

// ---------------- Feedback ("Reportar": errores y sugerencias) ----------------
/** Pure: validates the payload of addFeedback. Throws a Spanish error. */
function normFeedback_(p) {
  p = p || {};
  const texto = clean_(String(p.texto === undefined || p.texto === null ? '' : p.texto).replace(/\s+/g, ' '), 2000);
  if (!texto) throw new Error('Escribe qué pasó');
  const img = String(p.img || '');
  if (img && img.length > FB_MAX_IMG) throw new Error('La imagen es muy grande');
  return { tipo: /^s/i.test(String(p.tipo || '')) ? 'Sugerencia' : 'Error', texto: texto, pantalla: clean_(p.pantalla, 80), fecha: validYmd_(p.fecha),
    version: clean_(p.version, 40), img: img };
}
/** Pure: Drive file name `fb_<yyyyMMdd_HHmm>_<user>.jpg` (stamp = 'yyyy-MM-dd HH:mm' or 'yyyyMMdd_HHmm'). */
function feedbackFileName_(stamp, user) {
  const st = String(stamp || '').replace(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}).*/, '$1$2$3_$4$5');
  const u = String(user || 'user').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'user';
  return 'fb_' + st + '_' + u + '.jpg';
}
function validEstado_(e) { const x = FB_ESTADOS.find(v => v.toLowerCase() === String(e || '').trim().toLowerCase()); if (!x) throw new Error('Estado inválido'); return x; }
/** Pure: Feedback rows → app list. Admin: all (last `max`, newest first); others: only their own rows. */
function feedbackFromRows_(rows, user, max) {
  const adm = user.rol === 'admin', me = String(user.nombre || '').trim().toLowerCase();
  const own = (rows || []).filter(r => r[0] !== '' && (adm || String(r[2]).trim().toLowerCase() === me));
  return own.slice(-(max || 100)).reverse().map(r => ({ id: String(r[0]), fecha: str_(r[1]).slice(0, 16), usuario: String(r[2]), tipo: String(r[4]) === 'Sugerencia' ? 'Sugerencia' : 'Error',
    texto: String(r[5]), pantalla: String(r[6]), fechaApp: ymd_(r[7]), version: String(r[8]), url: String(r[9] || ''), estado: String(r[10] || 'Nuevo'), notas: String(r[11] || ''), cid: String(r[13] || '') }));
}
function feedbackData_(ss, u) {
  try {
    if (!sheetByName_(ss, 'Feedback')) return [];
    return feedbackFromRows_(readTab_(ss, 'Feedback', FEEDBACK_HEADERS).map(r => r.map(v => v instanceof Date ? fmtDate_(v, 'yyyy-MM-dd HH:mm') : v)), u, 100);
  } catch (e) { return []; }
}
function saveFeedbackImg_(dataUrl, name) {
  const m = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return '';
  const it = DriveApp.getFoldersByName(FEEDBACK_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(FEEDBACK_FOLDER);
  return folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name)).getUrl();
}
/** Any logged-in user. p = {tipo, texto, pantalla, fecha, version, img (data URL or ''), cid}. Idempotent by cid (last column). */
function addFeedback(pin, p) {
  const u = auth_(pin), f = normFeedback_(p);
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, 'Feedback', FEEDBACK_HEADERS), cid = cidOf_((p || {}).cid);
    ensureCidCol_(sh, FEEDBACK_HEADERS);
    const r0 = cidRow_(sh, FEEDBACK_HEADERS.length, cid);
    if (r0) return { ok: true, id: String(sh.getRange(r0, 1).getValue()), dup: true };
    const now = new Date(), id = 'F' + now.getTime();
    let url = '';
    if (f.img) { try { url = saveFeedbackImg_(f.img, feedbackFileName_(Utilities.formatDate(now, TZ, 'yyyy-MM-dd HH:mm'), u.nombre)); } catch (e) { logError_(ss, 'feedback', e, id); } }
    sh.appendRow([id, now, u.nombre, u.rol, f.tipo, f.texto, f.pantalla, f.fecha, f.version, url, 'Nuevo', '', now, cid]);
    return { ok: true, id: id };
  });
}
/** Admin only: estado ∈ Nuevo | En curso | Resuelto | Descartado (+ optional note). Never deletes. */
function setFeedbackEstado(pin, id, estado, nota) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo el admin puede cambiar el estado');
  const est = validEstado_(estado);
  return withLock_(() => {
    const ss = ss_(), sh = sheet_(ss, 'Feedback', FEEDBACK_HEADERS), r = cidRow_(sh, 1, String(id || ''));
    if (!r) throw new Error('No encontré el reporte');
    sh.getRange(r, 11).setValue(est);
    if (nota !== undefined && nota !== null && typeof nota === 'string') sh.getRange(r, 12).setValue(clean_(nota, 500));
    sh.getRange(r, 13).setValue(new Date());
    return { ok: true, estado: est };
  });
}

// ---------------- Round 38: Reporte semanal v1 (Monday–Sunday, same weeks as Estimados) ----------------
// TWO segments (income, pax AND cost only from their own departures, never mixed). ALL segment rules live in rptSegment_ (change them there, the UI only reads the result):
//   tours  = every tour (compartido + privado), own fleet AND external boat together (the boat rental is just a higher cost of that tour) — HEADLINE, compared vs previous week / 4-week average.
//            Sub-lines "Flota propia" / "Barco externo" trace a cost rise to external boats.
//   rentas = rentals (tipo renta) + day passes (barco otro), totally apart: never in the Tours totals, pax or cost per pax.
// "Total empresa" = bruto / neto / costo of both, reference only. Cancelled departures: money kept counts in bruto / neto, never in tours / pax.
const RPT_TAB = 'Reporte semanal', RPT_HEADERS = ['Semana', 'Estado', 'Snapshot JSON', 'Cerrado por', 'Cerrado', 'Notas', 'Acuerdos'];
const RPT_MAX_JSON = 45000; // a Sheets cell holds 50 000 characters
const RPT_KPIS = [['bruto', 'Ingreso bruto', 'mxn'], ['neto', 'Ingreso neto', 'mxn'], ['costo', 'Costo', 'mxn'], ['costoPct', 'Costo %', 'pct'], ['tours', 'Tours', 'n'], ['pax', 'Pax', 'n'], ['costoPax', 'Costo / pax', 'mxn']];
const RPT_CONCEPTOS = [['tripulacion', 'Tripulación'], ['bebidas', 'Bebidas y stock'], ['gasolina', 'Gasolina'], ['fruta', 'Fruta'], ['cafe', 'Café'], ['desayuno', 'Desayuno'], ['renta', 'Renta de barco'], ['transporte', 'Transporte'], ['ajustes', 'Ajustes'], ['otros', 'Otros']];
function rptPase_(d) { return String((d && d.barco) || '').toLowerCase().trim() === 'otro'; }
function rptCanc_(d) { return !!(d && d.cn && d.cn.all); }
/** Pure: run with an external boat (Externos row → crew member with ext, or a Renta de barco in Costos) */
function rptExt_(d) { return (d.crew || []).some(c => c.ext) || !!(d.costs && d.costs.ext && d.costs.ext.length); }
/** Pure: THE segmentation rule of the report → {seg: 'tours' | 'rentas', kind: 'compartido' | 'privado' | 'renta' | 'pase', ext: bool, flota: 'propia' | 'externo'} */
function rptSegment_(d) {
  const t = String((d && d.tipo) || '').toLowerCase().trim();
  const kind = rptPase_(d) ? 'pase' : t === 'renta' ? 'renta' : t === 'privado' ? 'privado' : 'compartido';
  const ext = kind === 'compartido' || kind === 'privado' ? rptExt_(d) : false;
  return { seg: kind === 'pase' || kind === 'renta' ? 'rentas' : 'tours', kind: kind, ext: ext, flota: ext ? 'externo' : 'propia' };
}
const rptR1_ = n => Math.round(n * 10) / 10;
/** Pure: money / pax / cost of one departure. Cancelled: kept money only (tours / pax = 0). */
function rptDepNums_(d) {
  const bk = d.bookings || [], canc = rptCanc_(d), c = d.cn || null, k = d.costs || {};
  const gas = k.gas ? Number(k.gas.mxn) || 0 : Number(k.g) || 0;
  const con = { tripulacion: Number(k.ev) || 0, bebidas: (Number(k.b) || 0) + (Number(k.h) || 0), gasolina: gas, fruta: Number(k.f) || 0, cafe: Number(k.cafe) || 0, desayuno: Number(k.des) || 0,
    renta: (Number(k.ca) || 0) + (k.ram ? Number(k.ram.mxn) || 0 : 0), // round 68: external boats + La Ramona rental
    transporte: k.tr ? Number(k.tr.mxn) || 0 : 0, ajustes: Number(k.aj) || 0 };
  const known = Object.keys(con).reduce((a, x) => a + con[x], 0), tot = Number(k.tot) || 0;
  con.otros = r2_(tot - known); if (Math.abs(con.otros) < 0.01) con.otros = 0;
  return { bruto: r2_((Number(d.gross) || 0) + (c ? Number(c.kept) || 0 : 0)), neto: r2_(bk.reduce((a, b) => a + (Number(b.net) || 0), 0) + (c ? Number(c.net) || 0 : 0)), iva: r2_(bk.reduce((a, b) => a + (b.sg ? 0 : Number(b.iva) || 0), 0)), costo: r2_(tot),
    pax: canc ? 0 : bk.reduce((a, b) => a + (b.sg ? 0 : Number(b.pax) || 0), 0), tours: !canc && bk.length && !d.sg ? 1 : 0, // round 68: Santiago's guests / Santiago-only departures are not counted
    con: con };
}
/** Pure: totals of a list of rptDepNums_ (+ item info) → {tours, pax, bruto, neto, costo, comision %, costoPct, costoPax} (ratios null when the base is 0) */
function rptAgg_(list) {
  const o = { tours: 0, pax: 0, bruto: 0, neto: 0, costo: 0, iva: 0 };
  list.forEach(x => { o.iva += Number(x.iva) || 0; o.tours += x.tours; o.pax += x.pax; o.bruto += x.bruto; o.neto += x.neto; o.costo += x.costo; });
  ['bruto', 'neto', 'costo'].forEach(k => { o[k] = r2_(o[k]); });
  const bs = o.bruto - o.iva; o.comision = bs > 0 ? rptR1_(Math.max(0, bs - o.neto) / bs * 100) : null; delete o.iva; // round 129: IVA is not a commission
  o.costoPct = o.neto > 0 ? rptR1_(o.costo / o.neto * 100) : null;
  o.costoPax = o.pax > 0 ? r2_(o.costo / o.pax) : null;
  return o;
}
/** Pure: [{d, kind, ext, n}] → {compartido: {…agg, ext, productos}, privado: {…}} (productos by FareHarbor item with costo / pax, costo % and `ext` = tours con barco externo; highest costo % first) */
function rptTipos_(list) {
  const out = {};
  ['compartido', 'privado'].forEach(t => {
    const sel = list.filter(x => x.kind === t), by = {}, ord = [];
    sel.forEach(x => { const k = x.d.itemPk || x.d.item; if (!by[k]) { by[k] = { item: x.d.item, list: [], ext: 0 }; ord.push(k); } by[k].list.push(x.n); if (x.n.tours && x.ext) by[k].ext++; });
    out[t] = Object.assign(rptAgg_(sel.map(x => x.n)), { ext: sel.filter(x => x.n.tours && x.ext).length, productos: ord.map(k => Object.assign({ item: by[k].item, ext: by[k].ext }, rptAgg_(by[k].list))).sort((a, b) => b.costoPct === null ? -1 : a.costoPct === null ? 1 : b.costoPct - a.costoPct || a.item.localeCompare(b.item)) }); // main view = cost per item (highest costo % first)
  });
  return out;
}
/** Pure: cost by concept of a list of rptDepNums_ → {tripulacion … otros, total} */
function rptCostos_(list) {
  const o = {}; RPT_CONCEPTOS.forEach(c => { o[c[0]] = 0; });
  list.forEach(x => RPT_CONCEPTOS.forEach(c => { o[c[0]] += x.con[c[0]] || 0; }));
  RPT_CONCEPTOS.forEach(c => { o[c[0]] = r2_(o[c[0]]); });
  o.total = r2_(list.reduce((a, x) => a + x.costo, 0));
  o.fcd = r2_(o.fruta + o.cafe + o.desayuno); o.ajo = r2_(o.ajustes + o.otros);
  return o;
}
/** Pure: maintenance purchases of the week (product group Mantenimiento, active purchases, by purchase date) → {total, preventivo, correctivo, sinTipo, n, porBarco [{barco, total}]} */
function rptMantenimiento_(compras, items, lunes) { return rptMantenimientoRango_(compras, items, lunes, addDays_(lunes, 6)); }
/** Pure (round 87): same rule over any date range (the monthly report) */
function rptMantenimientoRango_(compras, items, desde, hasta) {
  const mant = {}; (items || []).forEach(i => { if (norm_(i.group) === norm_(MANT_GRUPO)) mant[i.id] = true; });
  const o = { total: 0, preventivo: 0, correctivo: 0, sinTipo: 0, n: 0, porBarco: [] }, by = {};
  (compras || []).filter(c => !c.annulled && c.d >= desde && c.d <= hasta).forEach(c => {
    const v = c.lines.filter(l => mant[l.i]).reduce((a, l) => a + (Number(l.q) || 0) * (Number(l.p) || 0), 0);
    if (!c.lines.some(l => mant[l.i])) return;
    o.n++; o.total += v;
    const t = norm_(c.mant); if (t === 'preventivo') o.preventivo += v; else if (t === 'correctivo') o.correctivo += v; else o.sinTipo += v;
    const b = c.barco || MANT_GENERAL; by[b] = (by[b] || 0) + v;
  });
  ['total', 'preventivo', 'correctivo', 'sinTipo'].forEach(k => { o[k] = r2_(o[k]); });
  o.porBarco = Object.keys(by).map(b => ({ barco: b, total: r2_(by[b]) })).sort((a, b) => b.total - a.total);
  return o;
}
/**
 * Pure: estimate vs real of the week for the Round 37 / 39 concepts → [{concepto, label, unidad, est, real, varp, alerta}].
 * grupos = {ponton: n, catamaran: n, …} own-fleet tours of the week per Tours Barco (undefined = no filter): a gasoline group with no tours (no hours) is hidden; so is a concept with no estimate and no real value.
 */
function rptEstimados_(rows, seed, lunes, umbral, grupos) {
  const out = [];
  estConceptosDe_(rows, lunes).forEach(c => {
    const g = /^gas_(ponton|catamaran|monocasco|hobie)$/.exec(c[0]);
    if (g && grupos && !(Number(grupos[g[1]]) > 0)) return; // no tour hours of that boat group this week
    const r = (rows || []).filter(x => x.semana === lunes && x.concepto === c[0])[0], varp = r && r.varp !== null ? r.varp : null, est = estimadoDe_(rows, c[0], lunes, seed).v, real = r && r.real !== null ? r.real : null;
    if (!(Number(est) > 0) && real === null) return;
    if (/^gasb_/.test(c[0]) && real === null) return; // round 120b: only the boats that refuelled that week
    out.push({ concepto: c[0], label: c[1], unidad: c[2], est: est, real: real, varp: varp, alerta: varp !== null && Math.abs(varp) > umbral });
  });
  return out;
}
/** Pure: block 1 numbers of a week as a flat {key: value} (what later weeks compare against). datos = the week has own-fleet tours. */
function rptFlat_(propia, costos, mant) {
  const f = { datos: propia.tours > 0 };
  RPT_KPIS.forEach(k => { f[k[0]] = propia[k[0]]; }); f.comision = propia.comision;
  RPT_CONCEPTOS.forEach(c => { f['c_' + c[0]] = costos[c[0]]; }); f.c_mant = mant ? mant.total : 0;
  f.c_fcd = costos.fcd; f.c_ajo = costos.ajo; // Fruta · café · desayuno / Ajustes · otros (the report shows these two as ONE line each)
  return f;
}
/** Pure: relative change in % (null when either side is missing or the reference is 0) */
function rptDelta_(v, ref) { return v === null || v === undefined || ref === null || ref === undefined || !isFinite(v) || !isFinite(ref) || Number(ref) === 0 ? null : rptR1_((v - ref) / Math.abs(ref) * 100); }
/** Pure: average of each key over the flats that have data (weeks without own tours do not pull the average down) */
function rptAvg_(flats) {
  const w = (flats || []).filter(f => f && f.datos), o = { n: w.length };
  if (!w.length) return o;
  Object.keys(w[0]).forEach(k => {
    if (k === 'datos') return;
    const v = w.map(f => f[k]).filter(x => x !== null && x !== undefined && isFinite(x));
    o[k] = v.length ? r2_(v.reduce((a, x) => a + x, 0) / v.length) : null;
  });
  return o;
}
/** Pure: one KPI with its comparisons. prev = previous week's flat (or null), avg = rptAvg_ */
function rptKpi_(key, label, kind, v, prev, avg) {
  const p = prev && prev.datos ? prev[key] : null, a = avg && avg.n ? avg[key] : null;
  return { k: key, label: label, kind: kind, v: v === undefined ? null : v, prev: p === undefined ? null : p, dPrev: rptDelta_(v, p), avg: a === undefined ? null : a, dAvg: rptDelta_(v, a) };
}
// ---- the same warnings as the app's ⚠ count (port of depAlerts / depAlertN in docs/index.html; keep both in step) ----
function rptNoRes_(d) { return !rptPase_(d) && !!((d.bookings || []).length && !(d.res || []).length && d.resKnown !== false); }
/** Port of the client's bitParts (Round 41/42 per-boat bitácora): {na, ida, reg: 'done'|'late'|'wait', miss (only with 2+ boats)} */
function rptBitParts_(d, nowKey) {
  const b = d.bit || '', na = b === 'No aplica' || (b === 'Sin bitácora' && !(d.bookings || []).length);
  const start = d.date + ' ' + d.time, end = d.end || start;
  const bb = (d && d.bb) || [], bs = {}; bb.forEach(x => { if (x.barco) bs[x.barco] = 1; });
  const E = Object.keys(bs).length, mb = E > 1, bits = bb.filter(x => !x.none);
  const idaN = Math.min(E, bits.reduce((a, x) => a + (x.ida ? (x.si || 1) : 0), 0)), regN = Math.min(E, bits.reduce((a, x) => a + (x.reg ? (x.ri || 1) : 0), 0)); // round 72: per customer
  const idaOk = mb ? idaN >= E : /^(Completa|Falta regreso)$/.test(b), regOk = mb ? regN >= E : /^(Completa|Falta salida)$/.test(b);
  const r = { na: na, ida: idaOk ? 'done' : nowKey >= start ? 'late' : 'wait', reg: regOk ? 'done' : nowKey > end ? 'late' : 'wait' };
  if (mb) {
    const miss = (side, N) => {
      const m = E - N; if (m <= 0) return null;
      const un = bits.some(x => !x.barco), cand = Object.keys(bs).filter(k => !bits.some(x => x.barco === k && x[side]));
      return !un && cand.length === m ? { names: cand, n: m } : { names: [], n: m };
    };
    r.miss = { ida: miss('ida', idaN), reg: miss('reg', regN) };
  }
  return r;
}
function rptBitAlert_(d, nowKey) {
  if (!d || !nowKey) return '';
  const p = rptBitParts_(d, nowKey); if (p.na) return '';
  const a = p.ida === 'late', r = p.reg === 'late';
  if (p.miss) {
    const mi = a ? p.miss.ida : null, mr = r ? p.miss.reg : null; if (!mi && !mr) return '';
    const un = (m, l) => (m.n === 1 ? 'Falta 1 bitácora de ' : 'Faltan ' + m.n + ' bitácoras de ') + l;
    if (mi && mr) {
      if (mi.names.length && mr.names.length) return mi.names.join() === mr.names.join() ? 'Falta bitácora de ida y regreso: ' + mi.names.join(', ') : 'Falta bitácora de ida: ' + mi.names.join(', ') + ' · de regreso: ' + mr.names.join(', ');
      if (!mi.names.length && !mr.names.length && mi.n === mr.n) return un(mi, 'ida y regreso');
      return [mi.names.length ? 'Falta bitácora de ida: ' + mi.names.join(', ') : un(mi, 'ida'), mr.names.length ? 'Falta bitácora de regreso: ' + mr.names.join(', ') : un(mr, 'regreso')].join(' · ');
    }
    const m = mi || mr, l = mi ? 'ida' : 'regreso'; return m.names.length ? 'Falta bitácora de ' + l + ': ' + m.names.join(', ') : un(m, l);
  }
  return a && r ? 'Falta bitácora de ida y regreso' : a ? 'Falta bitácora de ida' : r ? 'Falta bitácora de regreso' : '';
}
const RPT_QUIET_RE = /^Bitácora de .+ en salida de |^¿De qué barco es esta bitácora/; // Round 42: quiet alerts never count (client QUIET_RE)
function rptCancPend_(d) { return rptCanc_(d) && !rptPase_(d) && !!d.cn.need && !(d.aj || []).some(cancDecision_); }
/** Pure: open warnings of one departure (strings). Length = the app's depAlertN. */
/** Pure (round 98): crew alert without the rate alerts ("Sin tarifa…", "Tarifa pendiente", "Falta tarifa…") when the departure has an active pago adjustment for that person (paid by hand). Keep in step with client crewAlert. */
function crewAlert_(c, d) {
  const parts = String((c && c.alert) || '').split(' | ').filter(Boolean), nm = String((c && c.n) || '').trim().toLowerCase();
  const paid = nm && ((d && d.aj) || []).some(a => a && a.tipo === 'pago' && String(a.persona || '').trim().toLowerCase() === nm);
  return (paid ? parts.filter(x => !/pendiente|sin tarifa|falta tarifa/i.test(x)) : parts).join(' | ');
}
// Round 146: warnings that are only confirmed when marking Revisado (keep in step with client CONF_RE); everything else must be fixed first
const CONF_RE_ = /^(No show|Regreso (en cero|mayor que salida|sin salida)|Faltan? (\d+ )?bitácoras? |Falta horómetro|Horómetro:|Bitácora sin nombre del barco|Nota en bitácora|#\d+ Solo Seats)/;
const SIN_CAMPANA_ = { bitacora: 1, biterr: 1, reviewsTxt: 1 }; // round 146 (owner): never in the bell nor in Más › Avisos
function depAvisos_(d, nowKey) {
  if (d && d.sg) return []; // round 69: Santiago-only departure: no alerts at all
  const st = String((d && d.alerts) || '').split(' | ').filter(x => x && !RPT_QUIET_RE.test(x));
  let a;
  if (rptPase_(d)) a = st.filter(x => !/^Sin recurso asignado|^Falta rol|^Cancelada con tripulación/.test(x) && !/^Costo adicional sin monto/.test(x));
  else if (rptCanc_(d)) a = st.filter(x => !/^Sin recurso asignado|^Costo adicional sin monto/.test(x)).concat(rptCancPend_(d) ? ['Cancelada con tripulación: ¿se paga?' + (d.cn.min !== null && d.cn.min !== undefined ? ' · ' + cancelAntesTxt_(d.cn.min) : '')] : []);
  else a = st.filter(x => !/^Sin recurso asignado|^Costo adicional sin monto/.test(x)).concat(rptNoRes_(d) ? ['Sin recurso asignado'] : []).concat(rptBitAlert_(d, nowKey) || []);
  if (!rptCanc_(d) && nowKey && nowKey > (d.end || d.date + ' 23:59')) a = a.concat(((d.costs || {}).ext || []).filter(e => e.monto === null || e.monto === undefined).map(e => 'Falta costo de la renta de barco' + (e.barco ? ': ' + e.barco : ''))); // round 146
  a = a.filter(x => !(d && d.rev && CONF_RE_.test(x))); // round 109: horómetro / boat name too (revisada with confirmation) // round 97: Regreso en cero is cleared by Revisada too (keep in step with client depAlerts)
  const nb = d && d.nb;
  if (nb && (nb.ida || nb.reg) && !d.rev && !(d.aj || []).some(x => x.tipo === 'costo')) a = a.concat(['Nota en bitácora: revisar costo']);
  if (!rptPase_(d)) (d.crew || []).forEach(c => { const ca = crewAlert_(c, d); if ((!c.r && !c.ext)) a.push('Falta rol: ' + (c.n || '')); else if (ca) a.push(ca); });
  return a;
}
/** Pure: close gate = open warnings across the week's departures (those the day summary counts: active bookings, or fully cancelled) → {n, deps [{av, date, time, item, n, avisos}]} */
function rptGate_(deps, nowKey) {
  const out = [];
  (deps || []).filter(d => (d.bookings || []).length || rptCanc_(d)).forEach(d => {
    const av = depAvisos_(d, nowKey); if (av.length) out.push({ av: d.id, date: d.date, time: d.time, item: d.item, n: av.length, avisos: av });
  });
  return { n: out.reduce((a, x) => a + x.n, 0), deps: out };
}
/**
 * Pure (round 63): every operated departure of the week must be Revisada before the week can close. Same set as the day summary's "revisadas" (departures with active bookings, `hasBk`),
 * without day passes and without fully cancelled ones (those have no active bookings anyway). d.rev = latest Revisión of the departure (undone = null).
 * → {req, total, done, falta (number of departures not revisadas), texto "N salidas sin revisar" | '', deps [{av, date, time, item}]}
 */
function rptRevisadas_(deps) {
  const need = (deps || []).filter(d => (d.bookings || []).length && !rptPase_(d) && !rptCanc_(d) && !d.sg); // round 67: Santiago-only departures are not reviewed
  const miss = need.filter(d => !d.rev);
  const n = miss.length;
  return { req: true, total: need.length, done: need.length - n, falta: n, texto: n ? n + (n === 1 ? ' salida sin revisar' : ' salidas sin revisar') : '',
    deps: miss.map(d => ({ av: d.id, date: d.date, time: d.time, item: d.item })).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)) };
}
/**
 * Pure (round 50): is the weekly stock count of the week done? The count due in Monday–Sunday `lunes` (Config conteo_dia at conteo_hora, Round 40 `conteoEstado_`) must exist before the week can be closed.
 * eventos = conteoEventos_(Ajustes rows, Conteos rows); nowMs = now. → {req, done, falta, due (ISO), doneAt, por, texto}. Not required (req false) while that week's count moment has not arrived yet.
 * Events of the NEXT week's count (time >= due + 7 d − 6 h) never satisfy this week.
 */
function rptConteo_(cfg, eventos, lunes, nowMs) {
  const endMs = Date.parse(addDays_(lunes, 6) + 'T23:59:59-05:00'), refMs = Math.min(Number(nowMs), endMs), dueMs = conteoDueMs_(cfg, refMs);
  if (dueMs < Date.parse(lunes + 'T00:00:00-05:00')) return { req: false, done: false, falta: false, due: '', doneAt: '', por: '', texto: '' };
  const lim = dueMs + 7 * 86400000 - CONTEO_VENTANA_H * 3600000, limYmd = cancunYmd_(new Date(dueMs + 7 * 86400000));
  const ev = (eventos || []).filter(a => {
    const t = a.reg instanceof Date ? a.reg.getTime() : (a.reg === undefined || a.reg === null || a.reg === '' ? NaN : (typeof a.reg === 'number' ? a.reg : Date.parse(a.reg)));
    if (!isNaN(t)) return t < lim;
    const f = a.fecha ? cancunYmd_(a.fecha) : ''; return !f || f < limYmd;
  });
  const e = conteoEstado_(cfg, ev, new Date(refMs));
  return { req: true, done: e.done, falta: !e.done, due: e.due, doneAt: e.doneAt, por: e.por, texto: e.done ? '' : 'Falta el conteo de stock del ' + ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'][new Date(dueMs - CONTEO_OFFSET_MS_).getUTCDay()] };
}
/**
 * Pure: the whole report of one week. inp = {lunes, deps (buildDeps_ of that week), prev: [{lunes, fuente, flat} of the previous weeks, newest first, up to 4],
 *   compras, items, estRows, seed, umbral, nowKey, today}.
 * Output: {lunes, label, tours {kpis, comision, tipos, costos, costosK, sub {propia, externo}}, rentas {rentas, pase}, empresa, mant, estim, variaciones, flat, base}
 */
function rptBuild_(inp) {
  const lunes = inp.lunes, dom = addDays_(lunes, 6);
  const act = (inp.deps || []).filter(d => d.date >= lunes && d.date <= dom && ((d.bookings || []).length || rptCanc_(d)))
    .map(d => Object.assign({ d: d, n: rptDepNums_(d) }, rptSegment_(d)));
  const tr = act.filter(x => x.seg === 'tours'), nums = list => list.map(x => x.n);
  const tours = rptAgg_(nums(tr)), cT = rptCostos_(nums(tr));
  const sub = { propia: rptAgg_(nums(tr.filter(x => x.flota === 'propia'))), externo: rptAgg_(nums(tr.filter(x => x.flota === 'externo'))) };
  const ren = act.filter(x => x.kind === 'renta'), pas = act.filter(x => x.kind === 'pase');
  const rAgg = list => { const a = rptAgg_(nums(list)); return { n: list.length, unidades: a.pax, bruto: a.bruto, neto: a.neto, costo: a.costo }; };
  const mant = rptMantenimiento_(inp.compras, inp.items, lunes);
  const flat = rptFlat_(tours, cT, mant);
  const prev = (inp.prev || []), p1 = prev[0] ? prev[0].flat : null, avg = rptAvg_(prev.map(x => x.flat));
  const kpis = RPT_KPIS.map(k => rptKpi_(k[0], k[1], k[2], tours[k[0]], p1, avg));
  const com = rptKpi_('comision', 'Comisión %', 'pct', tours.comision, p1, avg);
  // the report's cost lines (new layout): Tripulación, Bebidas y stock, Gasolina, Renta de barco, Fruta · café · desayuno, Ajustes · otros; Mantenimiento is apart
  const costosK = [['tripulacion', 'Tripulación', 'tripulacion'], ['bebidas', 'Bebidas y stock', 'bebidas'], ['gasolina', 'Gasolina', 'gasolina'], ['renta', 'Renta de barco', 'renta'], ['transporte', 'Transporte', 'transporte'], ['fcd', 'Fruta · café · desayuno', 'fcd'], ['ajo', 'Ajustes · otros', 'ajo']]
    .map(c => rptKpi_('c_' + c[0], c[1], 'mxn', cT[c[2]], p1, avg)).concat([rptKpi_('c_mant', 'Mantenimiento', 'mxn', mant.total, p1, avg)]);
  const um = Number(inp.umbral) >= 0 ? Number(inp.umbral) : EST_UMBRAL_DEFAULT;
  const grupos = {}; tr.forEach(x => { if (x.n.tours && !x.ext) { const b = String(x.d.barco || '').toLowerCase().trim(); grupos[b] = (grupos[b] || 0) + 1; } });
  const estim = rptEstimados_(inp.estRows, inp.seed, lunes, um, grupos);
  // Variaciones: Tours KPIs (+ their cost concepts) with |Δ vs 4-week average| > umbral, plus the estimate concepts whose real value left the baseline by more than the umbral
  // owner 4 Dec: Variaciones only Costo %, Costo / pax and the cost concepts
  const variaciones = kpis.filter(k => k.k === 'costoPct' || k.k === 'costoPax').concat(costosK.filter(k => k.k !== 'c_mant')).filter(k => k.dAvg !== null && Math.abs(k.dAvg) > um).map(k => ({ tipo: 'kpi', k: k.k, label: k.label, v: k.v, ref: k.avg, d: k.dAvg }))
    .concat(estim.filter(e => e.alerta).map(e => ({ tipo: 'estimado', k: e.concepto, label: e.label, v: e.real, ref: e.est, d: e.varp })));
  return { lunes: lunes, label: estSemLabel_(lunes), umbral: um,
    tours: { kpis: kpis, comision: com, tipos: rptTipos_(tr), costos: cT, costosK: costosK, sub: sub },
    rentas: { rentas: rAgg(ren), pase: rAgg(pas), todo: rAgg(ren.concat(pas)) },
    empresa: { bruto: r2_(act.reduce((a, x) => a + x.n.bruto, 0)), neto: r2_(act.reduce((a, x) => a + x.n.neto, 0)), costo: r2_(act.reduce((a, x) => a + x.n.costo, 0)) },
    mant: mant, estim: estim, variaciones: variaciones, flat: flat,
    base: { prevLunes: prev[0] ? prev[0].lunes : '', prevFuente: prev[0] ? prev[0].fuente : '', avgN: avg.n, avgFuentes: prev.filter(x => x.flat && x.flat.datos).map(x => x.fuente) } };
}
// ---------------- Sheets glue (Reporte semanal tab) ----------------
function rptRows_(ss) {
  const sh = sheetByName_(ss, RPT_TAB); if (!sh || sh.getLastRow() < 2) return [];
  return readTab_(ss, RPT_TAB, RPT_HEADERS).filter(r => r[0] !== '').map((r, i) => ({ row: i + 2, semana: ymd_(r[0]), estado: String(r[1] || 'abierta'), json: String(r[2] || ''), por: String(r[3] || ''),
    cerrado: r[4] instanceof Date ? fmtDate_(r[4], 'yyyy-MM-dd HH:mm') : String(r[4] || ''), notas: String(r[5] || ''), acuerdos: String(r[6] || '') }));
}
function rptSnap_(row) { try { return row && row.estado === 'cerrada' && row.json ? JSON.parse(row.json) : null; } catch (e) { return null; } }
/** Pure: Mondays of the last n weeks, current first */
function rptSemanas_(today, n) { const o = []; let w = estLunes_(today); for (let i = 0; i < (n || 8); i++) { o.push(w); w = addDays_(w, -7); } return o; }
/** Sheets: upsert one row of the tab (text cells so the Monday stays text) */
function rptSave_(ss, lunes, patch) {
  const sh = sheet_(ss, RPT_TAB, RPT_HEADERS), cur = rptRows_(ss).filter(r => r.semana === lunes)[0];
  const row = cur ? cur.row : Math.max(sh.getLastRow(), 1) + 1;
  try { sh.getRange(row, 1, 1, 2).setNumberFormat('@'); sh.getRange(row, 3, 1, 1).setNumberFormat('@'); } catch (e) {}
  const v = Object.assign({ estado: cur ? cur.estado : 'abierta', json: cur ? cur.json : '', por: cur ? cur.por : '', cerrado: cur ? cur.cerrado : '', notas: cur ? cur.notas : '', acuerdos: cur ? cur.acuerdos : '' }, patch);
  sh.getRange(row, 1, 1, RPT_HEADERS.length).setValues([[lunes, v.estado, v.json, v.por, v.cerrado, v.notas, v.acuerdos]]);
}
/** Sheets: departures of [desde, hasta] exactly as getData builds them */
function rptLoadDeps_(ss, desde, hasta) {
  const today = today_(), salidas = readTab_(ss, 'Salidas', SAL_HEADERS).filter(r => r[0] !== '');
  const prodRows = readProdRows_(ss), productos = prodRows.filter(r => r[0] !== '' && notNo_(r[9])).map(r => ({ id: String(r[0]), campo: r[7] }));
  const toursRows0 = readTab_(ss, 'Tours', TOURS_HEADERS.concat(['Barco', TOURS_ESTADO_HDR, TOURS_VISTO_HDR])), itemNames = {};
  toursRows0.forEach(r => { if (r[0] !== '' && String(r[1] || '').trim()) itemNames[String(r[0])] = String(r[1]).trim(); });
  return buildDeps_({ itemNames: itemNames, ajs: ajustesActivos_(readTab_(ss, AJS_TAB, AJS_HEADERS)), rentas: rentasActivas_(readTab_(ss, RENTAS_TAB, RENTAS_HEADERS)), desde: desde, hasta: hasta, today: today, salidas: salidas, bit: readTab_(ss, 'Bitácora', BIT_HEADERS),
    barcos: ensureBarco_(ss), productos: productos, M: loadMapeos_(ss), reservas: readTab_(ss, 'Reservas', RES_HEADERS), crew: readTab_(ss, 'Tripulación', CREW_HEADERS),
    ev: readTab_(ss, 'Eventuales', EV_HEADERS), ext: readTab_(ss, 'Externos', EXT_HEADERS), costos: readTab_(ss, 'Costos salida', COSTO_HEADERS), revs: latestRevs_(readTab_(ss, 'Revisiones', REV_HEADERS), today) });
}
/** Sheets: LIVE report of a week (previous weeks: closed snapshot when there is one, else live) */
function rptLive_(ss, lunes) {
  const today = today_(), now = Utilities.formatDate(new Date(), TZ, 'HH:mm'), cfg = readConfig_(ss), rows = rptRows_(ss);
  const weeks = [lunes]; for (let i = 1; i <= 4; i++) weeks.push(addDays_(lunes, -7 * i));
  const deps = rptLoadDeps_(ss, weeks[4], addDays_(lunes, 6));
  const prodRows = readProdRows_(ss), compras = groupCompras_(readTab_(ss, 'Compras', COMPRA_HEADERS)), items = buildItems_(prodRows, lastCostFrom_(compras));
  const estRows = loadEstimados_(ss), seed = estSeed_(cfg), um = Number(cfg.estimado_umbral);
  const mk = (w, prev) => rptBuild_({ lunes: w, deps: deps, prev: prev, compras: compras, items: items, estRows: estRows, seed: seed, umbral: um, nowKey: today + ' ' + now, today: today });
  const prev = weeks.slice(1).map(w => { const s = rptSnap_(rows.filter(r => r.semana === w)[0]); return s && s.flat ? { lunes: w, fuente: 'cerrada', flat: s.flat } : { lunes: w, fuente: 'viva', flat: mk(w, []).flat }; });
  const rep = mk(lunes, prev); rep.gate = rptGate_(deps.filter(d => d.date >= lunes && d.date <= addDays_(lunes, 6)), today + ' ' + now);
  const cont = sheetByName_(ss, CONTEOS_TAB) ? readTab_(ss, CONTEOS_TAB, CONTEOS_HEADERS) : [];
  rep.gate.conteo = rptConteo_(cfg, conteoEventos_(readTab_(ss, 'Ajustes', AJUSTE_HEADERS), cont), lunes, Date.now());
  rep.gate.rev = rptRevisadas_(deps.filter(d => d.date >= lunes && d.date <= addDays_(lunes, 6))); // round 63
  rep.gate.ok = rep.gate.n === 0 && !rep.gate.conteo.falta && rep.gate.rev.falta === 0;
  return rep;
}
function rptView_(ss, u, lunes) {
  const today = today_(), rows = rptRows_(ss), row = rows.filter(r => r.semana === lunes)[0], snap = rptSnap_(row);
  const rep = snap ? Object.assign(snap, { gate: { n: 0, deps: [], ok: true, conteo: { req: false, done: true, falta: false, texto: '' }, rev: { req: false, total: 0, done: 0, falta: 0, texto: '', deps: [] } } }) : rptLive_(ss, lunes);
  const est = rows.reduce((m, r) => { m[r.semana] = r.estado; return m; }, {});
  rep.estado = snap ? 'cerrada' : 'abierta'; rep.cerradoPor = row ? row.por : ''; rep.cerrado = row ? row.cerrado : '';
  rep.notas = row ? row.notas : ''; rep.acuerdos = row ? row.acuerdos : '';
  rep.terminada = today >= addDays_(lunes, 6);
  rep.semanas = rptSemanas_(today, 8).map(w => ({ lunes: w, label: estSemLabel_(w), estado: est[w] || 'abierta' }));
  rep.admin = u.rol === 'admin'; rep.ok = true; rep.hoy = today;
  try { rep.flota = actFlotaSemana_(ss, lunes, today); } catch (e) { rep.flota = null; } // round 75: fleet days out of service of the week (live, also for closed weeks)
  return rep;
}
function rptWeek_(lunes) {
  const l = validYmd_(lunes) || estLunes_(today_());
  if (estLunes_(l) !== l) throw new Error('La semana debe empezar en lunes');
  if (l > estLunes_(today_())) throw new Error('Semana fuera de rango');
  return l;
}
/** Any user (read): the weekly report of the week starting `lunes` (default: the current one). Closed weeks return their frozen snapshot. */
function reporteSemanal(pin, lunes, opts) {
  const u = auth_(pin), l = rptWeek_(lunes);
  // round 90: DATA_VER cache (cierre / reapertura / reunión / any write bump it); the view depends on the role only through `admin`; short TTL because the live gate depends on the clock (conteo due time)
  return repCached_('rpt', [l, u.rol === 'admin' ? 1 : 0], opts, () => rptView_(ss_(), u, l), 300);
}
/** Admin: freezes the week. Only with 0 open warnings; the week must have reached its Sunday. Runs the Round 37 estimates close for the week first, then stores the snapshot. */
function cerrarReporte(pin, lunes) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin puede cerrar la semana');
  const l = rptWeek_(lunes);
  return withLock_(() => {
    if (recalcEnCurso_()) throw new Error(RECALC_MSG_); // round 78: re-checked inside the lock
    const ss = ss_(), today = today_();
    if (today < addDays_(l, 6)) throw new Error('La semana aún no termina');
    const cur = rptRows_(ss).filter(r => r.semana === l)[0];
    if (cur && cur.estado === 'cerrada') throw new Error('La semana ya está cerrada');
    const g0 = rptLive_(ss, l).gate;
    if (g0.conteo.falta) throw new Error('No se puede cerrar: ' + g0.conteo.texto);
    if (g0.n > 0) throw new Error('No se puede cerrar: ' + g0.n + ' avisos abiertos');
    if (g0.rev.falta > 0) throw new Error('No se puede cerrar: ' + g0.rev.texto);
    if (l >= EST_PRIMERA) rebuildFinanzas_({ forzar: l }); // estimates close (Real, next week's Estimado, costs)
    const rep = rptLive_(ss, l);
    if (rep.gate.n > 0) throw new Error('No se puede cerrar: ' + rep.gate.n + ' avisos abiertos');
    if (rep.gate.conteo.falta) throw new Error('No se puede cerrar: ' + rep.gate.conteo.texto);
    if (rep.gate.rev.falta > 0) throw new Error('No se puede cerrar: ' + rep.gate.rev.texto);
    delete rep.gate;
    const json = JSON.stringify(rep);
    if (json.length > RPT_MAX_JSON) throw new Error('El reporte es demasiado grande para guardarse');
    rptSave_(ss, l, { estado: 'cerrada', json: json, por: u.nombre, cerrado: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm') });
    cfgLog_(ss, u, 'reporte', l, 'Reporte semanal', 'estado', 'abierta', 'cerrada');
    return rptView_(ss, u, l);
  });
}
/** Admin: reopens a closed week (logged; the snapshot is dropped, the report is live again; notes stay). Motivo required. */
function reabrirReporte(pin, lunes, motivo) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin puede reabrir la semana');
  const l = rptWeek_(lunes), m = clean_(motivo, 200);
  if (!m) throw new Error('El motivo es obligatorio');
  return withLock_(() => {
    const ss = ss_(), cur = rptRows_(ss).filter(r => r.semana === l)[0];
    if (!cur || cur.estado !== 'cerrada') throw new Error('La semana no está cerrada');
    rptSave_(ss, l, { estado: 'abierta', json: '', por: '', cerrado: '' });
    cfgLog_(ss, u, 'reporte', l, 'Reporte semanal', 'estado', 'cerrada', 'abierta · ' + m);
    return rptView_(ss, u, l);
  });
}
/** Admin: Notas + Acuerdos of the meeting (any state of the week). Everybody reads them. */
function guardarReunion(pin, lunes, notas, acuerdos) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin puede editar la reunión');
  const l = rptWeek_(lunes), n = String(notas || '').slice(0, 5000), a = String(acuerdos || '').slice(0, 5000);
  return withLock_(() => { const ss = ss_(); rptSave_(ss, l, { notas: n, acuerdos: a }); return { ok: true, notas: n, acuerdos: a }; });
}
// ---------------- Round 87: Reporte mensual (live, no closing) ----------------
const RM_MIN_MES = '2026-11';                       // first month of the app
const RM_MOTIVOS_ = ['merma', 'perdida', 'rotura', 'otro']; // Ajustes Motivo that are LOSSES (Inventario completo / Conteo inicial / Error de conteo are counting, never cost)
const RM_COSTO_OK = 33, RM_COSTO_CERO = 80;         // round 103: score 100 at <= 33 % of neto, 0 at >= 80 % (was 32 / 60)
const RM_INC_POR_100 = 20;                          // points lost per incident per 100 pax
/** Pure: months of the report, current first, back to RM_MIN_MES */
function rmMeses_(today) {
  const out = []; let y = Number(String(today).slice(0, 4)), m = Number(String(today).slice(5, 7));
  for (let i = 0; i < 60; i++) { const k = y + '-' + String(m).padStart(2, '0'); if (k < RM_MIN_MES) break; out.push(k); m--; if (m < 1) { m = 12; y--; } }
  return out.length ? out : [String(today).slice(0, 7)];
}
/** Pure: 'yyyy-MM' → {desde, hasta (last day), corte (= min(hasta, today): days after today are not counted), actual} */
function rmRango_(mes, today) {
  const y = Number(mes.slice(0, 4)), m = Number(mes.slice(5, 7)), last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const desde = mes + '-01', hasta = mes + '-' + String(last).padStart(2, '0');
  return { desde: desde, hasta: hasta, corte: hasta > today ? today : hasta, actual: today >= desde && today <= hasta };
}
/** Pure: Mondays of the Monday–Sunday weeks that overlap the month (oldest first) */
function rmSemanas_(mes) {
  const r = rmRango_(mes, '9999-12-31'), out = []; let w = estLunes_(r.desde);
  while (w <= r.hasta) { out.push(w); w = addDays_(w, 7); }
  return out;
}
const rmClamp_ = n => Math.max(0, Math.min(100, Math.round(n)));
/** Pure: cost score. 100 at <= 33 % of neto, linear to 0 at 80 % (round 103); null without a cost % */
function rmScoreCosto_(pct) {
  if (pct === null || pct === undefined || !isFinite(pct)) return null;
  if (pct <= RM_COSTO_OK) return 100; if (pct >= RM_COSTO_CERO) return 0;
  return rmClamp_((RM_COSTO_CERO - pct) / (RM_COSTO_CERO - RM_COSTO_OK) * 100);
}
/** Pure: satisfaction score from incidents only: 100 at 0, minus 20 per incident per 100 pax, floor 0. null without pax. */
function rmScoreInc_(n, pax) { return !(pax > 0) ? null : rmClamp_(100 - RM_INC_POR_100 * (Number(n) || 0) / pax * 100); }
/** Pure: 'ok' (>= 80, green) | 'warn' (60–79, orange) | 'bad' (< 60, red) | '' (no score) */
function rmColor_(score) { return score === null || score === undefined || !isFinite(score) ? '' : score >= 80 ? 'ok' : score >= 60 ? 'warn' : 'bad'; }
/**
 * Pure: inventory losses of the month valued at unit cost. moves = buildMoves_ output (Ajustes moves carry aj, mot, nc, q, c). Only Motivo Merma / Pérdida / Rotura / Otro with a NEGATIVE quantity;
 * an adjustment the owner authorized as "no cuenta como costo" (ajusteCuentaCosto_, Round 85) is left out (reported in `excl`). → {total, n, items [{nombre|id, valor}], excl {n, valor}}
 */
function rmMermas_(moves, desde, hasta, nombres) {
  const by = {}, o = { total: 0, n: 0, items: [], excl: { n: 0, valor: 0 } };
  (moves || []).forEach(m => {
    if (!m.aj || m.noStock || m.d < desde || m.d > hasta || !(m.q < 0) || RM_MOTIVOS_.indexOf(norm_(m.mot)) < 0) return;
    const v = -m.q * (Number(m.c) || 0);
    if (!ajusteCuentaCosto_(m)) { o.excl.n++; o.excl.valor += v; return; }
    o.n++; o.total += v; by[m.i] = (by[m.i] || 0) + v;
  });
  o.total = r2_(o.total); o.excl.valor = r2_(o.excl.valor);
  o.items = Object.keys(by).map(i => ({ id: i, nombre: (nombres && nombres[i]) || i, valor: r2_(by[i]) })).sort((a, b) => b.valor - a.valor);
  return o;
}
/**
 * Pure: availability of the own boats (active Activos that are not vehicles) = boat-days in service ÷ boat-days, from the first day of the month through `corte` (never after today).
 * Out of service = expired required document or an open correctivo "fuera de servicio" (actKpi_ / actDiaFuera_, Rounds 75–85). → {dias, fuera, pct (1 decimal | null), por [{nombre, fuera}] (most days first)}
 */
function rmDisponibilidad_(assets, docsMap, corr, desde, corte, today) {
  const o = { dias: 0, fuera: 0, pct: null, por: [] };
  (assets || []).filter(a => a.activo && !actEsVehiculo_(a.tipo)).forEach(a => {
    const k = actKpi_(a, (docsMap || {})[a.id] || [], [], desde, corte, today, corrDe_(corr, a.id));
    o.dias += k.dias; o.fuera += k.fuera; if (k.fuera > 0) o.por.push({ nombre: a.nombre, fuera: k.fuera });
  });
  o.por.sort((a, b) => b.fuera - a.fuera || a.nombre.localeCompare(b.nombre));
  o.pct = o.dias ? Math.round((o.dias - o.fuera) / o.dias * 1000) / 10 : null;
  return o;
}
/**
 * Pure: responsabilidad periods whose due moment fell inside the month (and before now) and tareas (one-time) due in the month, from the raw Tareas / Tareas hechas rows.
 * Responsabilidad: each period (day / week / month) counts once, from the day it was created; done = a non-annulled Tareas hechas row. "Inventario completo" is left out (it is the Conteos part).
 * Tarea: Vence inside the month; counts when its date passed or it was done; ok = done on or before Vence. → {n, ok, resp {n, ok}, tar {n, ok}}
 */
function rmTareas_(rows, hechas, desde, hasta, nowMs) {
  const today = ymdOfMs_(nowMs), hec = {}, resp = { n: 0, ok: 0 }, tar = { n: 0, ok: 0 };
  (hechas || []).forEach(h => { if (h[0] === '' || yes_(h[5])) return; hec[String(h[0]) + '|' + String(ymd_(h[1]))] = 1; });
  (rows || []).forEach(r => {
    if (r[0] === '' || yes_(r[12])) return;
    const id = String(r[0]), rep = repetirNorm_(r[7]);
    if (lowN_(r[1]) === 'responsabilidad') {
      if (!rep || esInventario_({ nombre: String(r[2] || ''), repetir: rep })) return;
      const p = repetirParse_(rep), creada = ymd_(r[5]) || desde, hora = hhmmCell_(r[8]), ds = [];
      if (p.k === 'diario') { for (let d = desde; d <= hasta; d = ymdAdd_(d, 1)) ds.push([d, d]); }
      else if (p.k === 'semanal') { for (let mon = estLunes_(desde); mon <= hasta; mon = ymdAdd_(mon, 7)) { const dd = ymdAdd_(mon, p.dow); if (dd >= desde && dd <= hasta) ds.push([mon, dd]); } }
      else if (p.k === 'cada') { for (let d = desde; d <= hasta; d = ymdAdd_(d, 1)) if (repOn_(p, d)) ds.push([d, d]); }
      else { const len = Number(hasta.slice(8, 10)), dd = desde.slice(0, 8) + String(Math.min(p.dia, len)).padStart(2, '0'); ds.push([desde.slice(0, 7), dd]); }
      ds.forEach(x => { if (x[1] < creada || tareaDueMs_(x[1], hora) > nowMs) return; resp.n++; if (hec[id + '|' + x[0]]) resp.ok++; });
    } else {
      const vence = ymd_(r[6]); if (!vence || vence < desde || vence > hasta) return;
      const hecha = lowN_(r[9]) === 'hecha', hd = hecha ? ymd_(r[10]) : '';
      if (!hecha && vence >= today) return; // still open and not late
      tar.n++; if (hecha && (!hd || hd <= vence)) tar.ok++;
    }
  });
  return { n: resp.n + tar.n, ok: resp.ok + tar.ok, resp: resp, tar: tar };
}
/** Pure: weekly stock counts due inside the month (and already due) → {n, ok}: each Monday–Sunday week whose count moment (Config conteo_dia / conteo_hora) falls in the month, done by rptConteo_ (Round 50 rule) */
function rmConteos_(cfg, eventos, desde, hasta, nowMs) {
  const o = { n: 0, ok: 0 };
  for (let w = estLunes_(desde); w <= hasta; w = addDays_(w, 7)) {
    const dueMs = conteoDueMs_(cfg, Date.parse(addDays_(w, 6) + 'T23:59:59-05:00')), dueY = cancunYmd_(new Date(dueMs));
    if (dueY < desde || dueY > hasta || dueMs > nowMs) continue;
    const r = rptConteo_(cfg, eventos, w, nowMs); if (!r.req) continue;
    o.n++; if (r.done) o.ok++;
  }
  return o;
}
/** Pure: parts {bit, rev, tareas, conteos} each {n, ok} → {score (mean of the parts that have data, null when none), partes [{k, label, n, ok, pct}], peor (weakest part | null)} */
function rmCumplimiento_(p) {
  const L = [['bit', 'Bitácoras'], ['rev', 'Revisadas'], ['tareas', 'Tareas'], ['conteos', 'Conteos']];
  const partes = L.filter(x => p[x[0]] && p[x[0]].n > 0).map(x => ({ k: x[0], label: x[1], n: p[x[0]].n, ok: p[x[0]].ok, pct: Math.round(p[x[0]].ok / p[x[0]].n * 100) }));
  const score = partes.length ? rmClamp_(partes.reduce((a, x) => a + x.pct, 0) / partes.length) : null;
  return { score: score, partes: partes, peor: partes.length ? partes.slice().sort((a, b) => a.pct - b.pct)[0] : null };
}
/**
 * Pure: the whole month. inp = {mes, today, nowMs, deps (buildDeps_ covering the month's weeks), compras, items, moves, nombres {product id: name}, assets, docs (actDocsPorActivo_), corr,
 *   incRows, tareasRows, hechasRows, cfg, conteoEv, semRows (rptRows_)}. Tours only for the cost KPI (same segmentation as the weekly report: rptSegment_ / rptDepNums_).
 */
function rmBuild_(inp) {
  const mes = inp.mes, today = inp.today, R = rmRango_(mes, today), desde = R.desde, corte = R.corte;
  const act = w0 => (inp.deps || []).filter(d => d.date >= w0[0] && d.date <= w0[1] && ((d.bookings || []).length || rptCanc_(d))).map(d => Object.assign({ d: d, n: rptDepNums_(d) }, rptSegment_(d)));
  const tr = act([desde, corte]).filter(x => x.seg === 'tours'), nums = tr.map(x => x.n);
  const tours = rptAgg_(nums), cT = rptCostos_(nums), mer = rmMermas_(inp.moves, desde, corte, inp.nombres);
  const costoTot = r2_(tours.costo + mer.total), pct = tours.neto > 0 ? rptR1_(costoTot / tours.neto * 100) : null, pctDe = v => tours.neto > 0 ? rptR1_(v / tours.neto * 100) : null;
  const mant = rptMantenimientoRango_(inp.compras, inp.items, desde, corte);
  const incRows = (inp.incRows || []).filter(r => r[0] !== '' && !yes_(r[15]) && ymd_(r[4]) >= desde && ymd_(r[4]) <= corte), incN = incRows.length;
  // Cumplimiento: past tour departures of the month (bitácora complete / No aplica, revisada)
  const pasadas = tr.filter(x => x.n.tours && !x.d.sg && x.d.date < today);
  const bit = { n: pasadas.length, ok: pasadas.filter(x => /^(Completa|No aplica)$/.test(String(x.d.bit || ''))).length }, rev = { n: pasadas.length, ok: pasadas.filter(x => !!x.d.rev).length };
  const tareas = rmTareas_(inp.tareasRows, inp.hechasRows, desde, R.hasta, inp.nowMs), conteos = rmConteos_(inp.cfg, inp.conteoEv, desde, R.hasta, inp.nowMs);
  const cum = rmCumplimiento_({ bit: bit, rev: rev, tareas: tareas, conteos: conteos });
  const disp = rmDisponibilidad_(inp.assets, inp.docs, inp.corr, desde, corte, today);
  const closed = {}; (inp.semRows || []).forEach(r => { closed[r.semana] = r; });
  const semanas = rmSemanas_(mes).map(w => {
    const snap = rptSnap_(closed[w]), cerr = !!snap;
    let cp = null, nt = 0;
    if (snap && snap.tours) { const k = (snap.tours.kpis || []).filter(x => x.k === 'costoPct')[0], t = (snap.tours.kpis || []).filter(x => x.k === 'tours')[0]; cp = k ? k.v : null; nt = t ? t.v : 0; }
    else { const a = rptAgg_(act([w, addDays_(w, 6) < today ? addDays_(w, 6) : today]).filter(x => x.seg === 'tours').map(x => x.n)); cp = a.costoPct; nt = a.tours; }
    return { lunes: w, costoPct: cp === undefined ? null : cp, tours: nt, estado: cerr ? 'cerrada' : 'abierta', futura: w > today };
  }).filter(w => !w.futura);
  const rows = [['tripulacion', 'Tripulación', cT.tripulacion], ['bebidas', 'Bebidas y stock', cT.bebidas], ['mermas', 'Mermas de inventario', mer.total], ['gasolina', 'Gasolina', cT.gasolina], ['renta', 'Renta de barco', cT.renta],
    ['fcd', 'Fruta · café · desayuno', cT.fcd], ['transporte', 'Transporte', cT.transporte], ['ajo', 'Ajustes · otros', cT.ajo]].filter(x => Number(x[2]) !== 0).map(x => ({ k: x[0], label: x[1], monto: r2_(x[2]), pct: pctDe(x[2]) }));
  return { ok: true, mes: mes, desde: desde, hasta: R.hasta, corte: corte, actual: R.actual, hoy: today,
    resumen: { bruto: tours.bruto, neto: tours.neto, costo: costoTot, pax: tours.pax, tours: tours.tours },
    kpis: { costo: { score: rmScoreCosto_(pct), pct: pct, costo: costoTot, mermas: mer.total },
      disp: { score: disp.pct === null ? null : rmClamp_(disp.pct), pct: disp.pct, dias: disp.dias, fuera: disp.fuera, por: disp.por },
      sat: { score: rmScoreInc_(incN, tours.pax), n: incN, pax: tours.pax, por100: tours.pax > 0 ? rptR1_(incN / tours.pax * 100) : null },
      orden: { score: cum.score, partes: cum.partes, peor: cum.peor } },
    semanas: semanas, costos: { rows: rows, total: { monto: costoTot, pct: pct } }, mermas: { total: mer.total, n: mer.n, items: mer.items.slice(0, 5), excl: mer.excl },
    mant: { total: mant.total }, incN: incN };
}
// ---- Sheets glue ----
function rmLoad_(ss, mes, today) {
  const R = rmRango_(mes, today), semanas = rmSemanas_(mes), d0 = semanas[0], d1 = addDays_(semanas[semanas.length - 1], 6);
  const deps = rptLoadDeps_(ss, d0, d1 > today ? today : d1);
  const prodRows = readProdRows_(ss), compras = groupCompras_(readTab_(ss, 'Compras', COMPRA_HEADERS)), items = buildItems_(prodRows, lastCostFrom_(compras)), nombres = {}; items.forEach(i => { nombres[i.id] = i.name; });
  const ajustes = readTab_(ss, 'Ajustes', AJUSTE_HEADERS), moves = buildMoves_({ items: items, purchases: [], ajustes: ajustes.filter(r => r[1] !== ''), salidas: [], bitBy: {}, productos: [], today: today, M: null, cafeKg: null });
  const a = actRead_(ss), cont = readOpt_(ss, CONTEOS_TAB, CONTEOS_HEADERS);
  return { mes: mes, today: today, nowMs: Date.now(), deps: deps, compras: compras, items: items, moves: moves, nombres: nombres, assets: a.assets, docs: actDocsPorActivo_(a.vers), corr: a.corr,
    incRows: readOpt_(ss, INC_TAB, INC_HEADERS), tareasRows: readOpt_(ss, TAREAS_TAB, TAREAS_HEADERS), hechasRows: readOpt_(ss, HECHAS_TAB, HECHAS_HEADERS),
    cfg: readConfig_(ss), conteoEv: conteoEventos_(ajustes, cont), semRows: rptRows_(ss), _R: R };
}
/** Pure: cache key of the monthly report (DATA_VER + month + Cancún day) */
function rmKey_(ver, mes, today) { return 'rm:' + String(ver || '0') + ':' + mes + ':' + today; }
/** Any user (read, same as the weekly report): live monthly report of 'yyyy-MM' (default: current month). Cached like stockReport (DATA_VER key, TTL 600 s); opts.nocache for tests. */
function reporteMensual(pin, mes, opts) {
  auth_(pin);
  const t0 = Date.now(), today = today_(), meses = rmMeses_(today), m = /^\d{4}-\d{2}$/.test(String(mes || '')) ? String(mes) : meses[0];
  if (meses.indexOf(m) < 0) throw new Error('Mes fuera de rango');
  let ver = ''; try { ver = PropertiesService.getScriptProperties().getProperty('DATA_VER') || ''; } catch (e) {}
  const key = rmKey_(ver, m, today), useCache = !(opts && opts.nocache);
  if (useCache) { const hit = gdCacheGet_(key); if (hit && hit.ok) { tiempoRec_('T_REPMES', Date.now() - t0); return hit; } }
  const rep = rmBuild_(rmLoad_(ss_(), m, today)); rep.meses = meses;
  if (useCache) gdCachePut_(key, rep);
  tiempoRec_('T_REPMES', Date.now() - t0);
  return rep;
}
// ---------------- Round 86: puestos, jerarquía, tareas e incidencias ----------------
const PUESTOS = ['director', 'comercial', 'coordinador', 'asistente', 'administracion'];
const INC_PUESTOS_ = ['director', 'comercial', 'coordinador']; // who can create / edit / resolve incidencias in the app (asistente reports through FareHarbor)
const TAREAS_TAB = 'Tareas', TAREAS_HEADERS = ['ID', 'Tipo', 'Nombre', 'Persona', 'Creada por', 'Creada', 'Vence', 'Repetir', 'Hora', 'Estado', 'Hecha', 'Hecha por', 'Anulado', 'Motivo', 'ID cliente', 'Detalles', 'Subtareas', 'Aviso', 'Revisor', 'Origen', 'Revisión', 'Nota revisión', 'Auto', 'Foto'];
// round 111: END columns. Subtareas = JSON: tarea [{t, h}] (checklist ticked in place) · responsabilidad [{t, foto}] (template; ticks per period in Tareas checklist). Aviso '' | avisar | revisar. Revisión '' | revisar | aprobada | regresada. Origen '' | ia | reunion. Auto '' | bitacoras | inventario.
const TCHK_TAB = 'Tareas checklist', TCHK_HEADERS = ['Tarea ID', 'Periodo', 'Índice', 'Hecho', 'Foto', 'Por', 'Fecha', 'ID cliente'];
const TAREAS_FOLDER = 'Adventure Lab Ops – Tareas', MIG_R111_TAR = 'MIG_R111_TAR';
const HECHAS_TAB = 'Tareas hechas', HECHAS_HEADERS = ['Tarea ID', 'Periodo', 'Hecha', 'Por', 'ID cliente', 'Anulado', 'Anulado por'];
const TAR_DOW_ = ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
const TAR_OFF_ = 5 * 3600000; // Cancún = UTC−5 all year
const MIG_R86_PUE = 'MIG_R86_PUE', MIG_R86_TAR = 'MIG_R86_TAR';
const lowN_ = s => String(s === undefined || s === null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

// round 88: the permission level derives from the role: director / administración / comercial = old 'admin'; coordinador / asistente = old 'op'
const ROL_DE_PUESTO_ = { director: 'admin', administracion: 'admin', comercial: 'admin', coordinador: 'op', asistente: 'op' };
const MIG_R88_ROL = 'MIG_R88_ROL';
function rolDePuesto_(v) { return ROL_DE_PUESTO_[lowN_(v)] || ''; }
/** Pure: the effective permission level of a Usuarios row: derived from the role when it has one, else the stored Rol cell (legacy) */
function rolEfectivo_(rolCell, puestoCell) { const p = puestoNorm_(puestoCell); return p ? ROL_DE_PUESTO_[p] : (/^a/i.test(String(rolCell === undefined || rolCell === null ? '' : rolCell)) ? 'admin' : 'op'); }
/** Pure: 'Director' / 'administración' → canonical puesto or '' */
function puestoNorm_(v) { const s = lowN_(v); return PUESTOS.indexOf(s) >= 0 ? s : ''; }
/**
 * Pure: names below `nombre` in the "Reporta a" tree (active users only, never the person). A director sees everyone. users = usersFromRows_() output.
 * Names are compared ignoring case and accents. Cycle-safe.
 */
function subordinados_(users, nombre) {
  const act = (users || []).filter(u => u && u.activo !== false), k = lowN_(nombre);
  const me = act.find(u => lowN_(u.nombre) === k);
  // round 88: FIXED hierarchy by role (no "Reporta a" picker): Asistente → Coordinador → Director; Comercial → Director; Administración → Director.
  const pm = me ? puestoNorm_(me.puesto) : '';
  if (pm === 'director') return act.filter(u => u !== me).map(u => u.nombre);
  if (pm === 'coordinador') return act.filter(u => u !== me && puestoNorm_(u.puesto) === 'asistente').map(u => u.nombre);
  if (pm) return [];
  // legacy: a user without a role keeps the old "Reporta a" tree
  const out = [], seen = {}; seen[k] = 1; let frontier = [k];
  while (frontier.length) {
    const next = [];
    act.forEach(u => { const j = lowN_(u.nombre), b = lowN_(u.reporta); if (b && frontier.indexOf(b) >= 0 && !seen[j]) { seen[j] = 1; out.push(u.nombre); next.push(j); } });
    frontier = next;
  }
  return out;
}
const incPuede_ = u => !!u && INC_PUESTOS_.indexOf(puestoNorm_(u.puesto)) >= 0;
/** Pure: can this user SEE the incidencias (the editing set + administración, read-only) */
const incVe_ = u => incPuede_(u) || (!!u && puestoNorm_(u.puesto) === 'administracion');

// ---- Tareas: pure helpers ----
const ymdAdd_ = (ymd, n) => { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ymdDow_ = ymd => (new Date(ymd + 'T00:00:00Z').getUTCDay() + 6) % 7; // 0 = lunes
const ymdOfMs_ = ms => new Date(ms - TAR_OFF_).toISOString().slice(0, 10);
/**
 * Pure: a repetition text → object or null.
 * Legacy (round 86): 'diario' → {k:'diario'} · 'semanal:domingo' → {k:'semanal', dow} · 'mensual:15' → {k:'mensual', dia}.
 * Round 112 (custom): 'cada:<n>:<u>[:<det>]' + optional '|desde:yyyy-MM-dd' '|hasta:yyyy-MM-dd' '|veces:<n>'
 *   u = dia | semana (det = weekdays 'lunes,jueves') | mes (det = day 1–31) | anio (det = 'MM-DD') → {k:'cada', n, u, dows?, dia?, md?, desde, hasta, veces}.
 */
const REP_MAXN_ = { dia: 365, semana: 52, mes: 24, anio: 5 };
function repetirParse_(s) {
  s = lowN_(s);
  if (s === 'diario') return { k: 'diario' };
  let m = /^semanal:([a-z]+)$/.exec(s);
  if (m) { const i = TAR_DOW_.indexOf(m[1]); return i >= 0 ? { k: 'semanal', dow: i } : null; }
  m = /^mensual:(\d{1,2})$/.exec(s);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 31) return { k: 'mensual', dia: Number(m[1]) };
  const parts = s.split('|'), head = parts[0].split(':');
  if (head[0] !== 'cada' || head.length < 3) return null;
  const n = Number(head[1]), u = head[2], det = head.slice(3).join(':');
  if (!REP_MAXN_[u] || !(n >= 1 && n <= REP_MAXN_[u] && Math.floor(n) === n)) return null;
  const r = { k: 'cada', n: n, u: u, desde: '', hasta: '', veces: 0 };
  if (u === 'semana') {
    const dows = det.split(',').map(x => TAR_DOW_.indexOf(x.trim())).filter((x, i, a) => x >= 0 && a.indexOf(x) === i).sort((a, b) => a - b);
    if (!dows.length) return null; r.dows = dows;
  } else if (u === 'mes') { const d = Number(det); if (!(d >= 1 && d <= 31)) return null; r.dia = d; }
  else if (u === 'anio') { const mm = /^(\d{2})-(\d{2})$/.exec(det); if (!mm || +mm[1] < 1 || +mm[1] > 12 || +mm[2] < 1 || +mm[2] > 31) return null; r.md = det; }
  else if (det) return null;
  for (let i = 1; i < parts.length; i++) {
    const kv = /^(desde|hasta|veces):(.+)$/.exec(parts[i]); if (!kv) return null;
    if (kv[1] === 'veces') { const v = Number(kv[2]); if (!(v >= 1 && v <= 999 && Math.floor(v) === v)) return null; r.veces = v; }
    else { if (!/^\d{4}-\d{2}-\d{2}$/.test(kv[2]) || !validYmd_(kv[2])) return null; r[kv[1]] = kv[2]; }
  }
  if (r.hasta && r.veces) return null;
  if (r.hasta && r.desde && r.hasta < r.desde) return null;
  return r;
}
/** Pure: canonical text of a repetition ('' when invalid). A custom one equal to a legacy kind is written the legacy way. */
function repetirNorm_(s) {
  const r = repetirParse_(s); if (!r) return '';
  if (r.k === 'diario') return 'diario';
  if (r.k === 'semanal') return 'semanal:' + TAR_DOW_[r.dow];
  if (r.k === 'mensual') return 'mensual:' + r.dia;
  const plain = r.n === 1 && !r.desde && !r.hasta && !r.veces;
  if (plain && r.u === 'dia') return 'diario';
  if (plain && r.u === 'semana' && r.dows.length === 1) return 'semanal:' + TAR_DOW_[r.dows[0]];
  if (plain && r.u === 'mes') return 'mensual:' + r.dia;
  const det = r.u === 'semana' ? ':' + r.dows.map(i => TAR_DOW_[i]).join(',') : r.u === 'mes' ? ':' + r.dia : r.u === 'anio' ? ':' + r.md : '';
  return 'cada:' + r.n + ':' + r.u + det + (r.desde ? '|desde:' + r.desde : '') + (r.hasta ? '|hasta:' + r.hasta : '') + (r.veces ? '|veces:' + r.veces : '');
}
/** Pure (round 112): does a custom repetition need a start date (every N > 1, or a count)? */
const repNecesitaDesde_ = r => !!r && r.k === 'cada' && !r.desde && (r.n > 1 || r.veces > 0);
const REP_ANCLA_ = '2026-01-05'; // a Monday: anchor of "every N" when no start date was stored
const ymdLen_ = ym => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();
/** Pure (round 112): is `ymd` an occurrence of the custom repetition r (start / count / end ignored here except desde)? */
function repOnBase_(r, ymd) {
  const a = r.desde || REP_ANCLA_;
  if (r.desde && ymd < r.desde) return false;
  if (r.u === 'dia') { const df = Math.round((Date.parse(ymd) - Date.parse(a)) / 864e5); return ((df % r.n) + r.n) % r.n === 0; }
  if (r.u === 'semana') {
    if (r.dows.indexOf(ymdDow_(ymd)) < 0) return false;
    const w = Math.round((Date.parse(ymdAdd_(ymd, -ymdDow_(ymd))) - Date.parse(ymdAdd_(a, -ymdDow_(a)))) / (7 * 864e5)); return ((w % r.n) + r.n) % r.n === 0;
  }
  const ym = ymd.slice(0, 7), mi = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - (Number(a.slice(0, 4)) * 12 + Number(a.slice(5, 7)));
  if (r.u === 'mes') return ((mi % r.n) + r.n) % r.n === 0 && Number(ymd.slice(8, 10)) === Math.min(r.dia, ymdLen_(ym));
  const mo = r.md.slice(0, 2), dd = Number(r.md.slice(3, 5)), yd = Number(ymd.slice(0, 4)) - Number(a.slice(0, 4));
  return ymd.slice(5, 7) === mo && Number(ymd.slice(8, 10)) === Math.min(dd, ymdLen_(ymd.slice(0, 7))) && ((yd % r.n) + r.n) % r.n === 0;
}
/** Pure (round 112): last day of a custom repetition: hasta, or the day of its N-th occurrence (veces), else '' (never ends). */
function repFin_(r) {
  if (r.hasta) return r.hasta;
  if (!r.veces) return '';
  let c = 0, d = r.desde || REP_ANCLA_;
  for (let i = 0; i < 12000; i++, d = ymdAdd_(d, 1)) if (repOnBase_(r, d) && ++c >= r.veces) return d;
  return d;
}
/** Pure (round 112): occurrence test for any repetition text or parsed object. */
function repOn_(rep, ymd) {
  const r = typeof rep === 'string' ? repetirParse_(rep) : rep; if (!r) return false;
  if (r.k === 'diario') return true;
  if (r.k === 'semanal') return ymdDow_(ymd) === r.dow;
  if (r.k === 'mensual') return Number(ymd.slice(8, 10)) === Math.min(r.dia, ymdLen_(ymd.slice(0, 7)));
  if (!repOnBase_(r, ymd)) return false;
  const fin = repFin_(r); return !fin || ymd <= fin;
}
/**
 * Pure: current period of a responsabilidad at nowMs (Cancún). → {periodo, dueDay}. diario: the day. semanal: the MONDAY of the week (due on the chosen weekday).
 * mensual: 'yyyy-MM' (due on that day of the month, clamped to the month length).
 * custom (round 112): the next occurrence on or after today (periodo = dueDay = that day); null when it already ended.
 */
function tareaPeriodo_(repetir, nowMs) {
  const r = repetirParse_(repetir), today = ymdOfMs_(nowMs);
  if (!r) return null;
  if (r.k === 'diario') return { periodo: today, dueDay: today };
  if (r.k === 'semanal') { const mon = ymdAdd_(today, -ymdDow_(today)); return { periodo: mon, dueDay: ymdAdd_(mon, r.dow) }; }
  if (r.k === 'cada') {
    const fin = repFin_(r);
    let d = r.desde && r.desde > today ? r.desde : today;
    for (let i = 0; i < 2000; i++, d = ymdAdd_(d, 1)) { if (fin && d > fin) return null; if (repOnBase_(r, d)) return { periodo: d, dueDay: d }; }
    return null;
  }
  const ym = today.slice(0, 7), len = ymdLen_(ym);
  return { periodo: ym, dueDay: ym + '-' + String(Math.min(r.dia, len)).padStart(2, '0') };
}
/** Pure: due moment (ms) of a day + optional 'HH:mm' (no hour = end of that day) */
const tareaDueMs_ = (dueDay, hora) => Date.parse(dueDay + 'T' + (/^\d{2}:\d{2}$/.test(String(hora || '')) ? hora + ':00' : '23:59:59') + '-05:00');
/** Pure: is this period string valid for the repetition kind? */
const periodoOk_ = (repetir, p) => { const r = repetirParse_(repetir); p = String(p || ''); return !!r && (r.k === 'mensual' ? /^\d{4}-\d{2}$/.test(p) : /^\d{4}-\d{2}-\d{2}$/.test(p)); }; // custom: the occurrence day
const esInventario_ = t => lowN_(t.nombre) === 'inventario completo' && t.repetir.indexOf('semanal') === 0;

/**
 * Pure: validates the payload of addTarea. users = usersFromRows_(); actor = {nombre}. → normalized {tipo, nombre, persona, vence, repetir, hora}; throws a Spanish message.
 * Anyone creates tasks for themselves; a user creates them for people in subordinados_; a director for everyone.
 */
function validateTarea_(p, users, actor) {
  p = p || {};
  const tipo = lowN_(p.tipo) === 'responsabilidad' ? 'responsabilidad' : lowN_(p.tipo) === 'tarea' || !p.tipo ? 'tarea' : '';
  if (!tipo) throw new Error('Tipo inválido');
  if (tipo === 'responsabilidad') { // round 88: recurring responsibilities are created by Director / Coordinador only
    const me = (users || []).find(x => lowN_(x.nombre) === lowN_(actor.nombre));
    if (!me || ['director', 'coordinador'].indexOf(puestoNorm_(me.puesto)) < 0) throw new Error('Solo un director o coordinador puede crear responsabilidades');
  }
  const nombre = String(p.nombre === undefined || p.nombre === null ? '' : p.nombre).replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!nombre) throw new Error('Escribe el nombre de la tarea');
  const target = String(p.persona === undefined || p.persona === null || p.persona === '' ? actor.nombre : p.persona).trim();
  const u = (users || []).find(x => x.activo !== false && lowN_(x.nombre) === lowN_(target));
  if (!u) throw new Error('Elige a una persona del equipo');
  if (lowN_(u.nombre) !== lowN_(actor.nombre) && subordinados_(users, actor.nombre).map(lowN_).indexOf(lowN_(u.nombre)) < 0) throw new Error('Solo puedes asignar tareas a ti y a tu equipo');
  const hora = String(p.hora === undefined || p.hora === null ? '' : p.hora).trim();
  if (hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) throw new Error('Hora inválida (HH:mm)');
  let vence = '', repetir = '';
  if (tipo === 'tarea') {
    vence = String(p.vence || '').trim();
    if (vence && !validYmd_(vence)) throw new Error('Fecha inválida');
  } else {
    repetir = repetirNorm_(p.repetir);
    if (!repetir) throw new Error('Elige cada cuánto se repite');
    if (repNecesitaDesde_(repetirParse_(repetir))) repetir = repetirNorm_(repetir + '|desde:' + ymdOfMs_(Date.now())); // round 112: «cada N» counts from today
  }
  const ex = tareaExtra_(p, users, tipo);
  return Object.assign({ tipo: tipo, nombre: nombre, persona: u.nombre, vence: vence, repetir: repetir, hora: hora }, ex);
}
/** Pure (round 111): detalles, subtareas, aviso, revisor, origen, auto of an addTarea / editTarea payload. */
function tareaExtra_(p, users, tipo) {
  p = p || {};
  const detalles = String(p.detalles === undefined || p.detalles === null ? '' : p.detalles).trim().slice(0, 1000);
  const subs = (Array.isArray(p.subtareas) ? p.subtareas : []).map(x => typeof x === 'string' ? { t: x } : (x || {}))
    .map(x => ({ t: String(x.t === undefined || x.t === null ? '' : x.t).replace(/\s+/g, ' ').trim().slice(0, 120), h: !!x.h, foto: !!x.foto }))
    .filter(x => x.t).slice(0, 30).map(x => tipo === 'responsabilidad' ? { t: x.t, foto: x.foto } : { t: x.t, h: x.h });
  const aviso = ['avisar', 'revisar'].indexOf(lowN_(p.aviso)) >= 0 ? lowN_(p.aviso) : '';
  let revisor = '';
  if (aviso) {
    const r = (users || []).find(x => x.activo !== false && lowN_(x.nombre) === lowN_(p.revisor));
    if (!r) throw new Error(aviso === 'revisar' ? 'Elige quién lo revisa' : 'Elige a quién avisar');
    revisor = r.nombre;
  }
  const origen = ['ia', 'reunion'].indexOf(lowN_(p.origen)) >= 0 ? lowN_(p.origen) : '';
  const auto = ['bitacoras', 'inventario'].indexOf(lowN_(p.auto)) >= 0 ? lowN_(p.auto) : '';
  return { detalles: detalles, subtareas: subs, aviso: aviso, revisor: revisor, origen: origen, auto: tipo === 'responsabilidad' ? auto : '' };
}
const tareaSubsParse_ = v => { try { const a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
/** Pure: can `actor` touch (complete / annul) a task row? complete: the person, the creator or someone above; annul: the creator or someone above (never the person alone, unless they made it). */
function tareaPuede_(users, actor, t, accion) {
  const me = lowN_(actor.nombre), above = subordinados_(users, actor.nombre).map(lowN_).indexOf(lowN_(t.persona)) >= 0, creator = lowN_(t.por) === me;
  if (accion === 'revisar') return lowN_(t.revisor) === me || creator || above;
  if (accion === 'jefe') return creator || above; // round 116: who may change responsable / aviso / revisor / repetir
  return accion === 'anular' ? (creator || above) : (lowN_(t.persona) === me || creator || above);
}
/**
 * Pure: Tareas rows (+ Tareas hechas rows) → items with the state of the CURRENT period at nowMs. Annulled rows are out.
 * item = {id, tipo, nombre, persona, por, vence, repetir, hora, periodo, due ('yyyy-MM-dd[ HH:mm]'), done, doneAt ('yyyy-MM-dd HH:mm'), doneBy, vencida, auto}
 * tarea: vencida = not done and Vence < today; done tareas show only on the day they were done. responsabilidad: state of its period; vencida = not done and the due moment (day + Hora, else end of day) passed.
 * "Inventario completo" (semanal) is marked done by itself when a full stock count exists from 6 h before its due moment (conteoEv = events of conteoEventos_: {mot, fecha, reg (ms | ISO | Date), por}).
 */
function tareasItems_(rows, hechas, nowMs, conteoEv, chk) {
  const today = ymdOfMs_(nowMs), hecBy = {}, ts = v => v instanceof Date ? v.getTime() : (v === '' || v === undefined || v === null ? NaN : (typeof v === 'number' ? v : Date.parse(v)));
  const stamp = ms => isNaN(ms) ? '' : new Date(ms - TAR_OFF_).toISOString().slice(0, 16).replace('T', ' ');
  (hechas || []).forEach(h => { if (h[0] === '' || yes_(h[5])) return; hecBy[String(h[0]) + '|' + String(ymd_(h[1]))] = h; });
  const ck = tchkEstado_(chk); // round 111: checklist ticks per period (latest row per item wins)
  const out = [];
  (rows || []).forEach(r => {
    if (r[0] === '' || yes_(r[12])) return;
    const t = { id: String(r[0]), tipo: lowN_(r[1]) === 'responsabilidad' ? 'responsabilidad' : 'tarea', nombre: String(r[2] || ''), persona: String(r[3] || ''), por: String(r[4] || ''), vence: ymd_(r[6]), repetir: repetirNorm_(r[7]), hora: hhmmCell_(r[8]), periodo: '', due: '', done: false, doneAt: '', doneBy: '', vencida: false, auto: false,
      detalles: String(r[15] || ''), subs: tareaSubsParse_(r[16]), aviso: lowN_(r[17]), revisor: String(r[18] || ''), origen: lowN_(r[19]), rev: lowN_(r[20]), nota: String(r[21] || ''), autoK: lowN_(r[22]) || (esInventario_({ nombre: String(r[2] || ''), repetir: repetirNorm_(r[7]) }) ? 'inventario' : ''), foto: String(r[23] || '') };
    if (t.tipo === 'tarea') {
      t.done = lowN_(r[9]) === 'hecha';
      const dm = ts(r[10]);
      if (t.done) { t.doneAt = stamp(dm); t.doneBy = String(r[11] || ''); if (t.doneAt.slice(0, 10) !== today && t.rev !== 'revisar') return; } // round 111: waiting for review stays until reviewed
      t.due = t.vence; t.vencida = !t.done && !!t.vence && t.vence < today;
    } else {
      const pp = tareaPeriodo_(t.repetir, nowMs); if (!pp) return;
      t.periodo = pp.periodo; t.due = pp.dueDay + (t.hora ? ' ' + t.hora : '');
      const dueMs = tareaDueMs_(pp.dueDay, t.hora), h = hecBy[t.id + '|' + pp.periodo];
      const st = ck[t.id + '|' + pp.periodo] || {};
      t.chk = t.subs.map((x, i) => ({ t: x.t, foto: !!x.foto, h: !!(st[i] && st[i].h), url: st[i] && st[i].h ? st[i].foto : '' }));
      if (h) { t.done = true; t.doneAt = stamp(ts(h[2])); t.doneBy = String(h[3] || ''); }
      else if (t.autoK === 'inventario' || esInventario_(t)) {
        let best = null;
        (conteoEv || []).forEach(e => {
          if (String(e.mot) !== 'Inventario completo') return;
          const ms = ts(e.reg), timed = !isNaN(ms), fe = e.fecha ? String(e.fecha).slice(0, 10) : '';
          const ok = timed ? ms >= dueMs - 6 * 3600000 && ms <= nowMs : (fe && fe >= pp.dueDay && fe <= today);
          if (ok && (!best || (timed ? ms : 0) >= best.ms)) best = { ms: timed ? ms : Date.parse(fe + 'T12:00:00-05:00'), por: String(e.por || '') };
        });
        if (best) { t.done = true; t.auto = true; t.doneAt = stamp(best.ms); t.doneBy = best.por; }
      }
      t.vencida = !t.done && nowMs > dueMs;
    }
    out.push(t);
  });
  return out;
}

// ---- Tareas: sheet access ----
function tareasTab_(ss) {
  const fresh = !sheetByName_(ss, TAREAS_TAB), sh = sheet_(ss, TAREAS_TAB, TAREAS_HEADERS);
  if (fresh) { try { [6, 8].forEach(c => sh.getRange(2, c, 1000, 1).setNumberFormat('@')); } catch (e) {} } // Vence / Hora stay text
  return sh;
}
function hechasTab_(ss) {
  const fresh = !sheetByName_(ss, HECHAS_TAB), sh = sheet_(ss, HECHAS_TAB, HECHAS_HEADERS);
  if (fresh) { try { sh.getRange(2, 2, 2000, 1).setNumberFormat('@'); } catch (e) {} } // Periodo stays text ('2026-12' would become a date)
  return sh;
}
/** Reads a tab only when it exists (getData never creates tabs) */
function readOpt_(ss, name, headers) { return sheetByName_(ss, name) ? readTab_(ss, name, headers) : []; }
const tareaId_ = () => 'TA' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
/** getData part: the user's own items + the items of their subordinados (director: everyone) */
function tareasDe_(ss, u, users, conteoEv, nowMs) {
  const rows = readOpt_(ss, TAREAS_TAB, TAREAS_HEADERS);
  if (!rows.length) return [];
  const ok = {}; ok[lowN_(u.nombre)] = 1; subordinados_(users, u.nombre).forEach(n => { ok[lowN_(n)] = 1; });
  const me = lowN_(u.nombre);
  return tareasItems_(rows.filter(r => ok[lowN_(r[3])] || lowN_(r[18]) === me), readOpt_(ss, HECHAS_TAB, HECHAS_HEADERS), nowMs, conteoEv, readOpt_(ss, TCHK_TAB, TCHK_HEADERS)); // round 111: the revisor also sees the item
}
function addTarea(pin, p) {
  const u = auth_(pin);
  return withLock_(() => {
    const ss = ss_(), users = usersFromRows_(usersRows_(ss, false)), f = validateTarea_(p, users, u);
    const sh = tareasTab_(ss), cid = cidOf_((p || {}).cid);
    if (f.auto && puestoNorm_((users.find(x => lowN_(x.nombre) === lowN_(u.nombre)) || {}).puesto) !== 'director') f.auto = '';
    const r0 = cidRow_(sh, 15, cid);
    if (r0) return { ok: true, id: String(sh.getRange(r0, 1).getValue()), dup: true };
    const id = tareaId_();
    sh.appendRow([id, f.tipo, f.nombre, f.persona, u.nombre, new Date(), f.vence, f.repetir, f.hora, f.tipo === 'tarea' ? 'pendiente' : '', '', '', '', '', cid, f.detalles, JSON.stringify(f.subtareas), f.aviso, f.revisor, f.origen, '', '', f.auto, '']);
    return { ok: true, id: id };
  });
}
/** p = {id, hecho (default true), periodo?, cid}. tarea → Estado hecha / pendiente. responsabilidad → one row in Tareas hechas for the period (hecho false annuls that row). Idempotent. */
function completarTarea(pin, p) {
  const u = auth_(pin);
  p = p || {};
  return withLock_(() => {
    const ss = ss_(), sh = tareasTab_(ss), r = cidRow_(sh, 1, String(p.id || ''));
    if (!r) throw new Error('No encontré la tarea');
    const row = sh.getRange(r, 1, 1, TAREAS_HEADERS.length).getValues()[0];
    if (yes_(row[12])) throw new Error('Esa tarea ya fue anulada');
    const users = usersFromRows_(usersRows_(ss, false)), t = { persona: String(row[3] || ''), por: String(row[4] || '') };
    if (!tareaPuede_(users, u, t, 'completar')) throw new Error('No puedes marcar esta tarea');
    const hecho = p.hecho === undefined ? true : !!p.hecho, now = new Date();
    if (lowN_(row[1]) !== 'responsabilidad') {
      const ya = lowN_(row[9]) === 'hecha';
      if (hecho === ya) return { ok: true, dup: true };
      if (hecho) sh.getRange(r, 10, 1, 3).setValues([['hecha', now, u.nombre]]); else sh.getRange(r, 10, 1, 3).setValues([['pendiente', '', '']]);
      // round 111: "Avisar y revisar": done by someone other than the revisor waits for review; the revisor finishing it approves it at once
      const rv = tareaRevAlCompletar_(lowN_(row[17]), String(row[18] || ''), u.nombre, hecho);
      sh.getRange(r, 21).setValue(rv);
      if (hecho && p.img) { try { sh.getRange(r, 24).setValue(tareaFoto_(p.img, String(row[0]))); } catch (eF) { logError_(ss, 'foto tarea', eF, String(row[0])); } }
      return { ok: true, rev: rv };
    }
    const rep = repetirNorm_(row[7]), pp = tareaPeriodo_(rep, now.getTime());
    if (!pp) throw new Error('Repetición inválida');
    const periodo = periodoOk_(rep, p.periodo) && String(p.periodo) <= pp.periodo ? String(p.periodo) : pp.periodo;
    const hs = hechasTab_(ss), cid = cidOf_(p.cid);
    ensureCidCol_(hs, HECHAS_HEADERS);
    if (cid && cidRow_(hs, 5, cid)) return { ok: true, dup: true };
    const n = hs.getLastRow() - 1, rows = n >= 1 ? hs.getRange(2, 1, n, HECHAS_HEADERS.length).getValues() : [];
    const idx = rows.findIndex(h => String(h[0]) === String(row[0]) && String(ymd_(h[1])) === periodo && !yes_(h[5]));
    if (hecho) {
      if (idx >= 0) return { ok: true, dup: true };
      hs.appendRow([String(row[0]), periodo, now, u.nombre, cid, '', '']);
    } else {
      if (idx < 0) return { ok: true, dup: true };
      hs.getRange(idx + 2, 6, 1, 2).setValues([['sí', u.nombre]]);
    }
    return { ok: true, periodo: periodo };
  });
}
/** The creator or someone above; the reason is required; annulling twice is a no-op. Nothing is deleted. */
function anularTarea(pin, id, motivo) {
  const u = auth_(pin), why = clean_(motivo, 300) || 'Anulada';
  return withLock_(() => {
    const ss = ss_(), sh = tareasTab_(ss), r = cidRow_(sh, 1, String(id || ''));
    if (!r) throw new Error('No encontré la tarea');
    const row = sh.getRange(r, 1, 1, TAREAS_HEADERS.length).getValues()[0];
    if (yes_(row[12])) return { ok: true, dup: true };
    if (!tareaPuede_(usersFromRows_(usersRows_(ss, false)), u, { persona: String(row[3] || ''), por: String(row[4] || '') }, 'anular')) throw new Error('Solo quien la creó o su jefe puede anularla');
    sh.getRange(r, 13, 1, 2).setValues([['sí', why + ' · ' + u.nombre]]);
    return { ok: true };
  });
}

// ---- Round 111: review, edit, subtasks, responsibility checklist ----
/** Pure: Revisión cell after completing / un-completing a tarea. */
function tareaRevAlCompletar_(aviso, revisor, actor, hecho) {
  if (!hecho) return '';
  if (aviso !== 'revisar') return '';
  return lowN_(revisor) === lowN_(actor) ? 'aprobada' : 'revisar';
}
/** Pure: Tareas checklist rows → {'id|periodo': {i: {h, foto}}}; the latest row per (id, periodo, i) wins. */
function tchkEstado_(rows) {
  const out = {};
  (rows || []).forEach(r => {
    if (r[0] === '' || r[0] === undefined) return;
    const k = String(r[0]) + '|' + String(ymd_(r[1])), i = Number(r[2]);
    if (!isFinite(i)) return;
    (out[k] = out[k] || {})[i] = { h: yes_(r[3]), foto: String(r[4] || '') };
  });
  return out;
}
/** Pure: is the checklist complete? every item ticked and every photo item with a photo. Empty checklist = false. */
function tchkCompleto_(tpl, st) {
  if (!tpl || !tpl.length) return false;
  return tpl.every((x, i) => st && st[i] && st[i].h && (!x.foto || st[i].foto));
}
function tareaFoto_(dataUrl, name) {
  const m = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return '';
  const it = DriveApp.getFoldersByName(TAREAS_FOLDER), folder = it.hasNext() ? it.next() : DriveApp.createFolder(TAREAS_FOLDER);
  return folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name + '.jpg')).getUrl();
}
function tareasEnsureCols_(sh) {
  const n = TAREAS_HEADERS.length;
  try {
    if (sh.getMaxColumns() < n) sh.insertColumnsAfter(sh.getMaxColumns(), n - sh.getMaxColumns());
    if (sh.getRange(1, n).getValue() !== TAREAS_HEADERS[n - 1]) sh.getRange(1, 1, 1, n).setValues([TAREAS_HEADERS]).setFontWeight('bold');
  } catch (e) {}
}
function tareaRow_(ss, id) {
  const sh = tareasTab_(ss); tareasEnsureCols_(sh);
  const r = cidRow_(sh, 1, String(id || ''));
  if (!r) throw new Error('No encontré la tarea');
  const row = sh.getRange(r, 1, 1, TAREAS_HEADERS.length).getValues()[0];
  if (yes_(row[12])) throw new Error('Esa tarea ya fue anulada');
  return { sh: sh, r: r, row: row, t: { persona: String(row[3] || ''), por: String(row[4] || ''), revisor: String(row[18] || '') } };
}
/** p = {id, decision: 'aprobar' | 'regresar', nota}. The revisor, the creator or someone above. Regresar needs a note: back to pending (due today if it was earlier), Revisión 'regresada'. */
function revisarTarea(pin, p) {
  const u = auth_(pin); p = p || {};
  const dec = lowN_(p.decision) === 'regresar' ? 'regresar' : lowN_(p.decision) === 'aprobar' ? 'aprobar' : '';
  if (!dec) throw new Error('Decisión inválida');
  const nota = clean_(p.nota, 300);
  if (dec === 'regresar' && !nota) throw new Error('Escribe por qué la regresas');
  return withLock_(() => {
    const ss = ss_(), x = tareaRow_(ss, p.id), users = usersFromRows_(usersRows_(ss, false));
    if (!tareaPuede_(users, u, x.t, 'revisar')) throw new Error('No puedes revisar esta tarea');
    const rev = lowN_(x.row[20]);
    if (dec === 'aprobar') {
      if (rev === 'aprobada') return { ok: true, dup: true };
      x.sh.getRange(x.r, 21, 1, 2).setValues([['aprobada', nota ? nota + ' · ' + u.nombre : '']]);
      return { ok: true };
    }
    if (rev === 'regresada' && lowN_(x.row[9]) !== 'hecha') return { ok: true, dup: true };
    const today = ymdOfMs_(Date.now()), v = ymd_(x.row[6]), vence = !v || v < today ? today : v;
    x.sh.getRange(x.r, 7).setValue(vence);
    x.sh.getRange(x.r, 10, 1, 3).setValues([['pendiente', '', '']]);
    x.sh.getRange(x.r, 21, 1, 2).setValues([['regresada', nota + ' · ' + u.nombre]]);
    return { ok: true };
  });
}
/** p = {id, nombre?, detalles?, subtareas?, vence?, persona?, aviso?, revisor?, repetir?, hora?}. The creator or someone above; responsibilities: Director / Coordinador. */
function editTarea(pin, p) {
  const u = auth_(pin); p = p || {};
  return withLock_(() => {
    const ss = ss_(), x = tareaRow_(ss, p.id), users = usersFromRows_(usersRows_(ss, false)), row = x.row;
    if (!tareaPuede_(users, u, x.t, 'completar')) throw new Error('No puedes cambiar esta tarea');
    if (!tareaPuede_(users, u, x.t, 'jefe')) { p = Object.assign({}, p); ['persona', 'aviso', 'revisor', 'repetir', 'hora', 'origen', 'auto'].forEach(k => { delete p[k]; }); } // round 116: the responsable edits name, details, subtasks and date only
    const tipo = lowN_(row[1]) === 'responsabilidad' ? 'responsabilidad' : 'tarea';
    const cur = { tipo: tipo, nombre: row[2], persona: row[3], vence: ymd_(row[6]), repetir: row[7], hora: hhmmCell_(row[8]), detalles: row[15], subtareas: tareaSubsParse_(row[16]), aviso: row[17], revisor: row[18], origen: row[19], auto: row[22] };
    const m = {}; Object.keys(cur).forEach(k => { m[k] = p[k] !== undefined ? p[k] : cur[k]; });
    const conv = tipo === 'tarea' && !!repetirNorm_(p.repetir); // round 112: «Repetir» turns a pendiente into a responsabilidad
    if (conv) { m.tipo = 'responsabilidad'; m.vence = ''; m.aviso = ''; m.revisor = ''; }
    const f = validateTarea_(m, users, u);
    if (conv) { x.sh.getRange(x.r, 2).setValue('responsabilidad'); x.sh.getRange(x.r, 10).setValue(''); }
    x.sh.getRange(x.r, 3, 1, 2).setValues([[f.nombre, f.persona]]);
    x.sh.getRange(x.r, 7, 1, 3).setValues([[f.vence, f.repetir, f.hora]]);
    x.sh.getRange(x.r, 16, 1, 5).setValues([[f.detalles, JSON.stringify(f.subtareas), f.aviso, f.revisor, f.origen]]);
    return { ok: true };
  });
}
/** p = {id, i, hecho, cid}: ticks a subtask of a (one-time) tarea in place. */
function subTarea(pin, p) {
  const u = auth_(pin); p = p || {};
  return withLock_(() => {
    const ss = ss_(), x = tareaRow_(ss, p.id), users = usersFromRows_(usersRows_(ss, false));
    if (!tareaPuede_(users, u, x.t, 'completar')) throw new Error('No puedes marcar esta tarea');
    const subs = tareaSubsParse_(x.row[16]), i = Number(p.i);
    if (!subs[i]) throw new Error('No encontré la subtarea');
    const h = p.hecho === undefined ? true : !!p.hecho;
    if (!!subs[i].h === h) return { ok: true, dup: true };
    subs[i].h = h;
    x.sh.getRange(x.r, 17).setValue(JSON.stringify(subs));
    return { ok: true };
  });
}
/** p = {id, periodo, i, hecho, img, cid}: ticks one checklist item of a responsibility for the period; when the whole checklist is complete the period is marked done (Tareas hechas), un-ticking undoes that. */
function checkResp(pin, p) {
  const u = auth_(pin); p = p || {};
  return withLock_(() => {
    const ss = ss_(), x = tareaRow_(ss, p.id), users = usersFromRows_(usersRows_(ss, false)), row = x.row;
    if (lowN_(row[1]) !== 'responsabilidad') throw new Error('No es una responsabilidad');
    if (!tareaPuede_(users, u, x.t, 'completar')) throw new Error('No puedes marcar esta responsabilidad');
    const tpl = tareaSubsParse_(row[16]), i = Number(p.i);
    if (!tpl[i]) throw new Error('No encontré ese punto');
    const now = new Date(), rep = repetirNorm_(row[7]), pp = tareaPeriodo_(rep, now.getTime());
    if (!pp) throw new Error('Repetición inválida');
    const periodo = periodoOk_(rep, p.periodo) && String(p.periodo) <= pp.periodo ? String(p.periodo) : pp.periodo;
    const cs = sheet_(ss, TCHK_TAB, TCHK_HEADERS), cid = cidOf_(p.cid);
    if (cid && cidRow_(cs, 8, cid)) return { ok: true, dup: true };
    const h = p.hecho === undefined ? true : !!p.hecho;
    let foto = '';
    if (h && p.img) { try { foto = tareaFoto_(p.img, String(row[0]) + '_' + periodo + '_' + i); } catch (eF) { logError_(ss, 'foto checklist', eF, String(row[0])); } }
    if (h && tpl[i].foto && !foto) throw new Error('Este punto necesita foto');
    cs.appendRow([String(row[0]), periodo, i, h ? 'sí' : 'no', foto, u.nombre, now, cid]);
    const n = cs.getLastRow() - 1, st = tchkEstado_(cs.getRange(2, 1, n, TCHK_HEADERS.length).getValues())[String(row[0]) + '|' + periodo] || {};
    const full = tchkCompleto_(tpl, st);
    const hs = hechasTab_(ss), hn = hs.getLastRow() - 1, hrows = hn >= 1 ? hs.getRange(2, 1, hn, HECHAS_HEADERS.length).getValues() : [];
    const idx = hrows.findIndex(r2 => String(r2[0]) === String(row[0]) && String(ymd_(r2[1])) === periodo && !yes_(r2[5]));
    if (full && idx < 0) hs.appendRow([String(row[0]), periodo, now, u.nombre, cid ? cid + ':full' : '', '', '']);
    if (!full && idx >= 0) hs.getRange(idx + 2, 6, 1, 2).setValues([['sí', u.nombre]]);
    return { ok: true, completa: full, foto: foto };
  });
}
/** One time: the seeded responsibilities get their Auto kind (Revisar bitácoras del día → bitacoras, Inventario completo → inventario). */
function migrateTareasR111_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R111_TAR) === '1') return { skipped: true };
  if (!sheetByName_(ss, TAREAS_TAB)) return { waiting: true };
  const sh = tareasTab_(ss); tareasEnsureCols_(sh);
  const n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, TAREAS_HEADERS.length).getValues() : [];
  let set = 0;
  rows.forEach((r, i) => {
    if (r[22] || lowN_(r[1]) !== 'responsabilidad') return;
    const k = lowN_(r[2]), a = k === 'revisar bitacoras del dia' ? 'bitacoras' : k === 'inventario completo' ? 'inventario' : '';
    if (a) { sh.getRange(i + 2, 23).setValue(a); set++; }
  });
  props.setProperty(MIG_R111_TAR, '1');
  if (set) bumpDataVer_();
  return { set: set };
}

// ---- One-time migrations (guards in Script Properties; called from rebuildPrep_) ----
/** Pure: Usuarios rows → [{i, puesto, reporta}] for the rows whose Puesto cell is empty: Omri → director; Jesus / Jesús and Carlos Navarro → coordinador, Reporta a Omri (when the cell is empty). */
function planPuestosR86_(rows) {
  const omri = (rows || []).find(r => lowN_(r[0]) === 'omri'), set = [];
  (rows || []).forEach((r, i) => {
    const k = lowN_(r[0]); if (!k || puestoNorm_(r[4])) return;
    if (k === 'omri') set.push({ i: i, puesto: 'director', reporta: String(r[5] || '').trim() });
    else if (k === 'jesus' || k === 'carlos navarro') set.push({ i: i, puesto: 'coordinador', reporta: String(r[5] || '').trim() || (omri ? String(omri[0]).trim() : '') });
  });
  return set;
}
function migratePuestosR86_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R86_PUE) === '1') return { skipped: true };
  const sh = ensureUsuarios_(ss), n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, USR_HEADERS.length).getValues() : [];
  const set = planPuestosR86_(rows);
  set.forEach(x => sh.getRange(x.i + 2, 5, 1, 2).setValues([[x.puesto, x.reporta]]));
  if (set.length) bumpMapVer_();
  props.setProperty(MIG_R86_PUE, '1');
  return { set: set.length };
}
/**
 * Round 88 (pure): Usuarios rows → [{i, puesto, rol}] for the rows that must change so every user has ONE role and the stored Rol cell matches it.
 * Omri → director; Jesus / Jesús and Carlos Navarro → coordinador; a role already stored is kept; otherwise rol admin → administracion, op → coordinador.
 */
function planRolesR88_(rows) {
  const set = [];
  (rows || []).forEach((r, i) => {
    const k = lowN_(r[0]); if (!k) return;
    const have = puestoNorm_(r[4]), isAdmin = /^a/i.test(String(r[2] === undefined || r[2] === null ? '' : r[2]));
    const puesto = k === 'omri' ? 'director' : (k === 'jesus' || k === 'carlos navarro') ? 'coordinador' : have || (isAdmin ? 'administracion' : 'coordinador');
    const rol = ROL_DE_PUESTO_[puesto];
    if (puesto !== have || String(r[2] || '').trim().toLowerCase() !== rol) set.push({ i: i, puesto: puesto, rol: rol });
  });
  return set;
}
/** One time (guard MIG_R88_ROL, from rebuildPrep_): writes the role (Puesto) and the derived Rol cell. Never touches PIN / Activo / Reporta a. */
function migrateRolesR88_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R88_ROL) === '1') return { skipped: true };
  const sh = ensureUsuarios_(ss), n = sh.getLastRow() - 1, rows = n >= 1 ? sh.getRange(2, 1, n, USR_HEADERS.length).getValues() : [];
  if (!rows.length) return { waiting: true };
  const set = planRolesR88_(rows);
  set.forEach(x => { sh.getRange(x.i + 2, 3).setValue(x.rol); sh.getRange(x.i + 2, 5).setValue(x.puesto); });
  if (set.length) bumpMapVer_();
  props.setProperty(MIG_R88_ROL, '1');
  return { set: set.length };
}
/** Seed (only when Tareas is empty and Jesús exists as a user): Inventario completo (semanal domingo 17:00), Revisar bitácoras del día (diario 21:00). */
function migrateTareasSeedR86_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty(MIG_R86_TAR) === '1') return { skipped: true };
  const jes = usersFromRows_(usersRows_(ss, true)).find(x => x.activo && lowN_(x.nombre) === 'jesus');
  if (!jes) return { waiting: true };
  const sh = tareasTab_(ss);
  if (sh.getLastRow() >= 2) { props.setProperty(MIG_R86_TAR, '1'); return { skipped: true }; }
  const now = new Date();
  sh.appendRow(['TA-seed-inventario', 'responsabilidad', 'Inventario completo', jes.nombre, 'Seed R86', now, '', 'semanal:domingo', '17:00', '', '', '', '', '', 'seed-r86-inv']);
  sh.appendRow(['TA-seed-bitacoras', 'responsabilidad', 'Revisar bitácoras del día', jes.nombre, 'Seed R86', now, '', 'diario', '21:00', '', '', '', '', '', 'seed-r86-bit']);
  props.setProperty(MIG_R86_TAR, '1');
  bumpDataVer_();
  return { seeded: 2 };
}

// ---- Incidencias (API; the tab, the pure helpers and the FareHarbor sync live in Code.gs) ----
function incPersonas_(v) { try { const a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a.map(x => String(x)).filter(Boolean) : []; } catch (e) { return []; } }
/** Pure: Incidencias rows → items for getData (annulled rows out; last 120 days or still pendiente). */
function incidenciasFromRows_(rows, today) {
  const lim = ymdAdd_(today, -120), out = [];
  (rows || []).forEach(r => {
    if (r[0] === '' || yes_(r[15])) return;
    const fecha = ymd_(r[4]), estado = lowN_(r[12]) === 'resuelta' ? 'resuelta' : 'pendiente';
    if (estado === 'resuelta' && fecha && fecha < lim) return;
    const c = r[10] === '' || r[10] === null || r[10] === undefined ? null : Number(r[10]);
    out.push({ id: String(r[0]), creada: r[1] instanceof Date ? fmtDate_(r[1], 'yyyy-MM-dd HH:mm') : String(r[1] || ''), origen: lowN_(r[2]) === 'fareharbor' ? 'fareharbor' : 'app', av: String(r[3] || ''), fecha: fecha, item: String(r[5] || ''), texto: String(r[6] || ''),
      personas: incPersonas_(r[7]), por: String(r[8] || ''), resolucion: String(r[9] || ''), costo: c !== null && isFinite(c) ? c : null, cobrar: String(r[11] || ''), estado: estado,
      resuelta: r[13] instanceof Date ? fmtDate_(r[13], 'yyyy-MM-dd HH:mm') : String(r[13] || ''), resueltaPor: String(r[14] || ''), foto: String(r[19] || ''), cid: String(r[18] || ''), corrId: String(r[20] || ''), barco: String(r[21] || '') });
  });
  return out;
}
function incidenciasDe_(ss, u, today) {
  if (!incVe_(u)) return [];
  const rows = readOpt_(ss, INC_TAB, INC_HEADERS);
  return rows.length ? incidenciasFromRows_(rows, today) : [];
}
/** Pure: validates addIncidencia. → {av, texto, personas[], img}; throws a Spanish message. */
function normIncidencia_(p) {
  p = p || {};
  const texto = clean_(String(p.texto === undefined || p.texto === null ? '' : p.texto).replace(/\s+/g, ' '), 1500);
  if (!texto) throw new Error('Escribe qué pasó');
  const personas = []; (Array.isArray(p.personas) ? p.personas : []).forEach(x => { const n = clean_(x, 60); if (n && personas.indexOf(n) < 0 && personas.length < 12) personas.push(n); });
  const dano = p.dano === true || p.dano === 'sí' || p.dano === 'si' || p.dano === 'true', activoId = clean_(p.activoId, 80), barco = clean_(p.barco, 80);
  if (dano && !activoId && !barco) throw new Error('Elige el barco que se dañó'); // round 88
  return { av: String(p.av === undefined || p.av === null ? '' : p.av).trim(), texto: texto, personas: personas, img: typeof p.img === 'string' && p.img.indexOf('data:image/') === 0 ? p.img : '', dano: dano, activoId: dano ? activoId : '', barco: dano ? barco : '' };
}
function incAuth_(pin) {
  const u = auth_(pin);
  if (!incPuede_(u)) throw new Error('Tu puesto no puede registrar incidencias');
  return u;
}
function saveIncImg_(dataUrl, id) {
  const m = /^data:(image\/[a-z]+);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return '';
  const it = DriveApp.getFoldersByName(INC_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(INC_FOLDER);
  return folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], id + '.jpg')).getUrl();
}
/** Round 88 (pure): the boat asset a damage report points to: by asset id, else by the boat name the app knows (FareHarbor / bitácora name, matched like Mantenimiento does) */
function activoDeDano_(assets, f) {
  const boats = (assets || []).filter(a => a.activo !== false);
  if (f.activoId) return boats.find(a => a.id === f.activoId) || null;
  const b = String(f.barco || '').trim(); if (!b) return null;
  return boats.find(a => MANT_BOAT_TIPOS.indexOf(a.tipo) >= 0 && mantCoincide_(a, b)) || null;
}
/** Round 88: older sheets have 20 columns; headers of the two new ones are written once */
function incEnsureCols_(sh) {
  for (let i = 21; i <= INC_HEADERS.length; i++) if (sh.getRange(1, i).getValue() !== INC_HEADERS[i - 1]) sh.getRange(1, i).setValue(INC_HEADERS[i - 1]).setFontWeight('bold');
}
function addIncidencia(pin, p) {
  const u = incAuth_(pin), f = normIncidencia_(p);
  return withLock_(() => {
    const ss = ss_(), sh = incTab_(ss), cid = cidOf_((p || {}).cid);
    const r0 = cidRow_(sh, 19, cid);
    if (r0) return { ok: true, id: String(sh.getRange(r0, 1).getValue()), dup: true };
    let fecha = today_(), item = '';
    if (f.av) {
      const sal = readTab_(ss, 'Salidas', SAL_HEADERS).find(r => String(r[0]) === f.av);
      if (!sal) throw new Error('No encontré la salida');
      fecha = fmtDate_(sal[6], 'yyyy-MM-dd') || ymd_(sal[4]); item = String(sal[2] || '');
    }
    const now = new Date();
    let id = incId_(), corrId = '', barcoD = '';
    if (f.dano) { // round 88: the correctivo first (idempotent by the client cid); a retry after a crash reuses the incident id stored in it
      const as = activoDeDano_(actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)), f); if (!as) throw new Error('No encontré ese barco en Activos');
      const cr = corrDesdeIncidencia_(ss, u.nombre, id, as.id, f.texto, fecha, cid); corrId = cr.id; if (cr.dup && cr.incId) id = cr.incId;
      barcoD = as.nombre || '';
    }
    let url = ''; if (f.img) { try { url = saveIncImg_(f.img, id); } catch (e) { logError_(ss, 'foto incidencia', e, id); } }
    incEnsureCols_(sh);
    sh.appendRow([id, now, 'app', f.av, fecha, item, f.texto, JSON.stringify(f.personas), u.nombre, '', '', '', 'pendiente', '', '', '', '', '', cid, url, corrId, barcoD]);
    return { ok: true, id: id, corrId: corrId };
  });
}
/** p = {id, personas?, resolucion?, costo? (number | ''), cobrar? (name | '')}: only the keys sent are changed. */
function editIncidencia(pin, p) {
  const u = incAuth_(pin); p = p || {};
  return withLock_(() => {
    const ss = ss_(), sh = incTab_(ss), r = cidRow_(sh, 1, String(p.id || ''));
    if (!r) throw new Error('No encontré la incidencia');
    const row = sh.getRange(r, 1, 1, INC_HEADERS.length).getValues()[0];
    if (yes_(row[15])) throw new Error('Esa incidencia ya fue anulada');
    if (p.personas !== undefined) { const f = normIncidencia_({ texto: 'x', personas: p.personas }); sh.getRange(r, 8).setValue(JSON.stringify(f.personas)); }
    if (p.resolucion !== undefined) sh.getRange(r, 10).setValue(clean_(p.resolucion, 1500));
    if (p.costo !== undefined) {
      const c = p.costo === '' || p.costo === null ? '' : Number(p.costo);
      if (c !== '' && (!isFinite(c) || c < 0)) throw new Error('Costo inválido');
      sh.getRange(r, 11).setValue(c);
    }
    if (p.cobrar !== undefined) sh.getRange(r, 12).setValue(clean_(p.cobrar, 60));
    let corrId = String(row[20] || '');
    if (p.dano === true && !corrId) { // round 88: ticked later in the detail → ONE linked correctivo (twice = the same one)
      const f = normIncidencia_({ texto: row[6] || 'x', dano: true, activoId: p.activoId, barco: p.barco });
      const as = activoDeDano_(actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)), f); if (!as) throw new Error('No encontré ese barco en Activos');
      const cr = corrDesdeIncidencia_(ss, u.nombre, String(row[0]), as.id, String(row[6] || ''), ymd_(row[4]) || today_());
      corrId = cr.id; incEnsureCols_(sh);
      sh.getRange(r, 21, 1, 2).setValues([[corrId, as.nombre || '']]);
    }
    return { ok: true, corrId: corrId };
  });
}
/** Round 145: «Revisada» = someone looked at it (no person, resolution or cost needed): the red dot and the badge go away. abrir = undo. */
function resolverIncidencia(pin, id, abrir) {
  const u = incAuth_(pin);
  return withLock_(() => {
    const ss = ss_(), sh = incTab_(ss), r = cidRow_(sh, 1, String(id || ''));
    if (!r) throw new Error('No encontré la incidencia');
    const row = sh.getRange(r, 1, 1, INC_HEADERS.length).getValues()[0];
    if (yes_(row[15])) throw new Error('Esa incidencia ya fue anulada');
    if (abrir === true) { sh.getRange(r, 13, 1, 3).setValues([['pendiente', '', '']]); return { ok: true }; }
    if (lowN_(row[12]) === 'resuelta') return { ok: true, dup: true };
    sh.getRange(r, 13, 1, 3).setValues([['resuelta', new Date(), u.nombre]]);
    return { ok: true };
  });
}
function anularIncidencia(pin, id, motivo) {
  const u = incAuth_(pin), why = clean_(motivo, 300);
  if (!why) throw new Error('Escribe el motivo de la anulación');
  return withLock_(() => {
    const ss = ss_(), sh = incTab_(ss), r = cidRow_(sh, 1, String(id || ''));
    if (!r) throw new Error('No encontré la incidencia');
    if (yes_(sh.getRange(r, 16).getValue())) return { ok: true, dup: true };
    sh.getRange(r, 16, 1, 2).setValues([['sí', why + ' · ' + u.nombre]]);
    return { ok: true };
  });
}
/** Pure: salud entries for ONE user: own overdue tasks; for director / coordinador, new incidencias that came from FareHarbor and still have nobody assigned. */
function equipoAvisos_(u, tareas, incs) {
  const out = [], me = lowN_(u.nombre), n = (tareas || []).filter(t => t.vencida && lowN_(t.persona) === me).length;
  if (n) out.push({ nivel: 'warn', tipo: 'tareas', texto: n + (n === 1 ? ' pendiente atrasado' : ' pendientes atrasados'), rol: 'todos' });
  // round 111: review flow
  (tareas || []).forEach(t => {
    if (t.tipo !== 'tarea') return;
    const mine = lowN_(t.revisor) === me && lowN_(t.persona) !== me;
    if (t.done && t.rev === 'revisar' && mine) out.push({ nivel: 'info', tipo: 'tarearev', texto: 'Por revisar: ' + t.nombre + ' (' + t.persona + ')', rol: 'todos', tid: t.id });
    else if (t.done && t.aviso === 'avisar' && mine) out.push({ nivel: 'info', tipo: 'tareaok', texto: t.persona + ' terminó: ' + t.nombre, rol: 'todos', tid: t.id });
    if (!t.done && t.rev === 'regresada' && lowN_(t.persona) === me) out.push({ nivel: 'warn', tipo: 'tareareg', texto: 'Te regresaron: ' + t.nombre, rol: 'todos', tid: t.id });
  });
  if (['director', 'coordinador'].indexOf(puestoNorm_(u.puesto)) >= 0) (incs || []).forEach(x => { if (x.origen === 'fareharbor' && x.estado !== 'resuelta' && !x.personas.length && !String(x.resolucion || '').trim() && (x.costo === null || x.costo === undefined)) out.push({ nivel: 'info', tipo: 'incidencia', texto: 'Incidencia nueva: ' + (x.item || 'general'), rol: 'todos', iid: x.id }); });
  return out;
}

if (typeof module !== 'undefined') module.exports = { trFromCosto_, esperaErr_, pairBits_, estimadosReport, cerrarSemana,
  pinStr_, findUser_, permsFromRows_, permOk_, guessIcon_, buildItems_, groupCompras_, lastCostFrom_, priceLogFrom_, buildMoves_, cafeKgMap_, cafeKgFor_, stockMap_, countDiffs_,
  cleanLines_, slugId_, rateLabel_, buildRates_, latestRevs_, roleLabel_, bitQty_, extrasText_, ciFrom_, buildDeps_, bitErrAlerts_, trFrom_, moneyFrom_, buildPend_, fieldsFromBookings_, saludAlerts_, setMapeo, planTarifasMigration_, pluralEs_, appendNote_,
  gasolinaReport_, gasolinaReport, crewAlert_, gasFrom_, login, getData, gdShared_, gdSteps_, gdStepAdd_, gdStepsJson_, gdDim_, gdKey_, gdChunks_, gdCachePut_, gdCacheGet_, gdConteoEv_, salMaxT_, GD_TTL, GD_CHUNK, refreshFin, recalcular, windowTest_, staleFin_, addCompra, anularCompra, editCompra, addAjuste, addConteo, conteoLista_, conteoAvisarCheck_, conteoDueMs_, conteoEstado_, conteoEventos_, conteoAvisos_, CONTEO_ATRASO_H, CONTEO_VENTANA_H, addComida, markPaid, markRev, saveProducto, saveTarifa, savePerm, saveTourBarco, setConfig, validateConfig_, configFromRows_, migrate20261124, stockReport_, stockReport, srKey_, loadMoves_, cidRow_, cidOf_, ensureCidCol_,
  rentasDe_, rentasSugerencias_, addRentaExterna, anularRentaExterna,
  eventualesReport_, eventualesReport, gdVentana_, gdWarmOk_, gdWarm_, rowsEnc_, rowsDec_, usersRows_, findUserCached_, mapVer_, MAP_WRITERS_, usersFromRows_, validateUser_, listUsers, saveUser, normFeedback_, feedbackFileName_, feedbackFromRows_, validEstado_, addFeedback, setFeedbackEstado, FEEDBACK_HEADERS,
  normAjusteSalida_, conceptosFromRows_, validateConcepto_, staffFromCrew_, addAjusteSalida, anularAjusteSalida, saveConcepto, cfgAvEstado, cfgAvUnlock, cfgAvChangeCode, cfgAvGet, cfgAvItemCampos, setConfigAvanzada, cfgAvRevertir, cfgHash_, cfgOwner_, isCfgOwner_, cambiosFromRows_, mapeoDiff_, CAMBIOS_HEADERS, cancelAntesTxt_, cancDecision_, cancelAlerts_,
  ajusteFila_, ajncSolicitudes_, pedirAjusteNC, autorizarAjusteNC, mantBarcos_, normMantenimiento_, cidCol_, MANT_GRUPO, rptSegment_, rptExt_, rptConteo_, rptRevisadas_, rptBitParts_, rptBitAlert_, rptDepNums_, rptAgg_, rptTipos_, rptCostos_, rptMantenimiento_, rptEstimados_, rptFlat_, rptDelta_, rptAvg_, rptKpi_, depAvisos_, rptGate_, rptRevisadas_, rptBuild_, rptSemanas_, RPT_HEADERS, RPT_TAB,
  reporteSemanal, reporteMensual, cerrarReporte, reabrirReporte, guardarReunion,
  rmMeses_, rmRango_, rmSemanas_, rmScoreCosto_, rmScoreInc_, rmColor_, rmMermas_, rmDisponibilidad_, rmTareas_, rmConteos_, rmCumplimiento_, rmBuild_, rmKey_, rptMantenimientoRango_
};
if (typeof module !== 'undefined') Object.assign(module.exports, { repKey_, repCached_, gasolinaBuild_, activoDeDano_, incEnsureCols_, ROL_DE_PUESTO_, rolDePuesto_, rolEfectivo_, planRolesR88_, migrateRolesR88_, MIG_R88_ROL, PUESTOS, INC_PUESTOS_, TAREAS_TAB, TAREAS_HEADERS, HECHAS_TAB, HECHAS_HEADERS, puestoNorm_, subordinados_, incPuede_, incVe_, repetirParse_, repetirNorm_, repOn_, repFin_, repNecesitaDesde_, tareaPeriodo_, tareaDueMs_, validateTarea_, tareaPuede_, tareasItems_, tareasDe_, addTarea, completarTarea, anularTarea, tareaExtra_, tareaRevAlCompletar_, tchkEstado_, tchkCompleto_, revisarTarea, editTarea, subTarea, checkResp, migrateTareasR111_, TCHK_TAB, TCHK_HEADERS, MIG_R111_TAR, planPuestosR86_, migratePuestosR86_, migrateTareasSeedR86_, incidenciasFromRows_, incidenciasDe_, normIncidencia_, addIncidencia, editIncidencia, resolverIncidencia, anularIncidencia, equipoAvisos_, ymdAdd_, ymdOfMs_, PERM_HEADERS, PERM_PUESTOS, PERM_SEED, permRow_, planPermisosR94_, migratePermisosR94_, MIG_R94_PERM, loadPerms_, savePerm });
