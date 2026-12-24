/**
 * Adventure Lab Ops – Activos (Round 75): boats, motos and cars with their legal documents, expiry dates, warnings, availability and an out-of-service KPI.
 * Replaces the Monday board "2.B RRHH – Permisos embarcaciones". Phase 1 only: maintenance / engine hours come later.
 * Shares the globals of Code.gs / app.gs (sheet_, readTab_, ymd_, addDays_, gasNorm_, gasBarco_, clean_, yes_, cidOf_, cidRow_, withLock_, auth_, logError_, bumpDataVer_ …).
 * Tabs (append-only, never cleared by rebuilds): Activos | Documentos activos (one row per UPLOAD = a version) | Estado activos log.
 * Current document = latest non-annulled version per (activo, documento). Nothing is deleted: versions are annulled with a reason.
 */
const ACT_TAB = 'Activos';
const ACT_HEADERS = ['ID', 'Nombre', 'Tipo', 'Dueño', 'Marina', 'Barco app', 'Estado manual', 'Notas', 'Activo', 'Creado', 'Monday ID', 'ID cliente', 'Motor', 'Tipo de motor', 'Número de serie', 'Placa', 'VIN / chasis', 'Número de motor', 'Matrícula', 'Motores', 'Marca', 'Año', 'Número de casco', 'Cantidad'];
// Round 77: columns 13-15 (Motor | Tipo de motor | Número de serie, Round 76b) are KEPT. Boats: they are motor #1 (read as such while the Motores JSON is empty; saves keep them in sync with motor #1). Vehicles: Número de serie = VIN and Motor = Número de motor as a fallback until the new columns are filled; saves move them to VIN / Número de motor and clear the old cells.
const ACT_MAX_MOTORES = 4;
const DOCA_TAB = 'Documentos activos';
const DOCA_HEADERS = ['ID', 'Activo ID', 'Documento', 'Vence', 'No vence', 'Archivo', 'Impreso en el barco', 'Subido', 'Por', 'Anulado', 'Motivo anulación', 'Monday ID', 'ID cliente', 'Monday archivo'];
const ACTLOG_TAB = 'Estado activos log';
const ACTLOG_HEADERS = ['ID', 'Activo ID', 'Desde', 'Estado manual', 'Por', 'Motivo'];
const ACT_TIPOS = ['velero', 'catamaran', 'ponton', 'hobie', 'moto', 'auto', 'otro', 'kayak', 'paddle', 'equipo']; // round 134: kayak / paddle (Kayaks y paddle) and equipo (Otros activos: chalecos, cámaras…) carry a Cantidad
const ACT_MAX_VER_BYTES = 15 * 1024 * 1024; // Round 76: getArchivoActivo limit
const ACT_FOLDER = 'Adventure Lab Ops – Documentos activos';
const ACT_PORVENCER_DIAS = 30;
const ACT_MAX_B64 = 11200000; // ≈ 8 MB of file
const ACT_DESDE_MONDAY = '0000-00-00'; // a version imported from Monday is "known" on every day (its upload time is just the import time)

// ---------------- Pure helpers ----------------
/** Whole days from a to b (both 'yyyy-MM-dd'); negative when b is before a. */
function actDias_(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
const ACT_MESES_ = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** '2026-10-06' → '6 oct' */
function actFecha_(d) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(d || '')); return m ? Number(m[3]) + ' ' + ACT_MESES_[Number(m[2]) - 1] : ''; }
function actTsDia_(ms) { return ms ? Utilities.formatDate(new Date(ms), TZ, 'yyyy-MM-dd') : ''; }
function actMs_(v) { if (v instanceof Date) return v.getTime(); const n = Date.parse(v); return isNaN(n) ? 0 : n; }
function actTitle_(s) {
  const t = String(s || '').trim(); if (!t) return '';
  return t.split(/\s+/).map(w => /^(gmi|adv|ii|i)$/i.test(w) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ').replace(/\bEscenica\b/, 'Escénica');
}
const ACT_CORTO_ = { 'seguro de responsabilidad civil': 'Seguro RC', 'seguro de danos a terceros': 'Seguro daños a terceros', 'certificado nacional de seguridad': 'Certificado de seguridad', 'permiso nautico': 'Permiso náutico', 'tarjeta de circulacion': 'Tarjeta de circulación' };
/** Short document name for warnings and the status line. */
function actCorto_(doc) { return ACT_CORTO_[gasNorm_(doc)] || String(doc || ''); }
/** Pure: Drive file id out of a stored URL (https://drive.google.com/file/d/<id>/view, ?id=<id>). '' when none. */
function actDriveId_(url) { const m = /\/d\/([-\w]{20,})|[?&]id=([-\w]{20,})/.exec(String(url || '')); return m ? (m[1] || m[2]) : ''; }
function actEsVehiculo_(tipo) { return tipo === 'moto' || tipo === 'auto'; }
function actEsEquipo_(tipo) { return tipo === 'kayak' || tipo === 'paddle' || tipo === 'equipo'; }
function actEstadoNorm_(v) { const n = gasNorm_(v); return n === 'en taller' ? 'En taller' : n === 'baja' ? 'Baja' : ''; }

/** Status of ONE document version. v = {vence, noVence} (null = no version). → {estado: 'vigente'|'por vencer'|'vencido'|'sin fecha'|'no vence', dias} (dias = days left, negative when expired, null when it has no date). */
function actDocEstado_(v, today) {
  if (!v) return { estado: 'sin fecha', dias: null };
  if (v.noVence) return { estado: 'no vence', dias: null };
  if (!v.vence) return { estado: 'sin fecha', dias: null };
  const dias = actDias_(today, v.vence);
  return { estado: dias < 0 ? 'vencido' : dias <= ACT_PORVENCER_DIAS ? 'por vencer' : 'vigente', dias: dias };
}

// ---- rows → objects ----
function actFromRows_(rows) {
  return (rows || []).filter(r => String(r[0]) !== '').map(r => ({
    id: String(r[0]), nombre: String(r[1] || ''), tipo: String(r[2] || 'otro'), dueno: String(r[3] || ''), marina: String(r[4] || ''), barco: String(r[5] || ''),
    estado: actEstadoNorm_(r[6]), notas: String(r[7] || ''), activo: !/^n/i.test(String(r[8] === '' || r[8] === undefined ? 'sí' : r[8])), creado: ymd_(r[9]), mondayId: String(r[10] || ''), cid: String(r[11] || ''), motor: String(r[12] || ''), tipoMotor: String(r[13] || ''), serie: String(r[14] || ''), placa: String(r[15] || ''), vin: String(r[16] || ''), motorNum: String(r[17] || ''), matricula: String(r[18] || ''), motoresJson: String(r[19] || ''), marca: String(r[20] || ''), anio: String(r[21] || ''), casco: String(r[22] || ''), cantidad: Number(r[23]) > 0 ? Number(r[23]) : null
  })).map(a => actIdent_(a));
}
/** Round 77 (pure): parses the Motores JSON → [{modelo, serie, tipo}] (empty entries dropped, max ACT_MAX_MOTORES). */
function actMotoresParse_(txt) {
  let arr = []; try { const j = JSON.parse(String(txt || '[]')); if (Array.isArray(j)) arr = j; } catch (e) {}
  return arr.map(m => ({ modelo: String((m || {}).modelo || '').trim(), serie: String((m || {}).serie || '').trim(), tipo: String((m || {}).tipo || '').trim(), anio: String((m || {}).anio || '').trim() })).map(m => { if (!m.anio) delete m.anio; return m; }).filter(m => m.modelo || m.serie || m.tipo || m.anio).slice(0, ACT_MAX_MOTORES);
}
/** Round 77 (pure): adds the identification fields to an asset read from the sheet, with the Round 76b back-compat (see ACT_HEADERS). */
function actIdent_(a) {
  const veh = actEsVehiculo_(a.tipo);
  if (veh) {
    a.vin = a.vin || a.serie; a.motorNum = a.motorNum || a.motor; a.matricula = ''; a.motores = [];
  } else {
    a.placa = ''; a.vin = ''; a.motorNum = '';
    let m = actMotoresParse_(a.motoresJson);
    if (!m.length && (a.motor || a.tipoMotor || a.serie)) m = [{ modelo: a.motor, serie: a.serie, tipo: a.tipoMotor }];
    a.motores = m;
  }
  return a;
}
/** Round 77 (pure): "Moto · ABC-12-34" / "Velero · <matrícula>" for the list row; the label is added by the client. */
function actRefIdent_(a) { return actEsVehiculo_(a.tipo) ? (a.placa || '') : (a.matricula || ''); }
function actVersFromRows_(rows) {
  const out = [];
  (rows || []).forEach((r, ix) => {
    if (String(r[0]) === '') return;
    const ms = actMs_(r[7]), por = String(r[8] || ''), venc = ymd_(r[3]);
    let arch = null; try { arch = r[13] ? JSON.parse(String(r[13])) : null; } catch (e) { arch = null; }
    out.push({ id: String(r[0]), activoId: String(r[1] || ''), documento: String(r[2] || ''), vence: /^\d{4}-\d{2}-\d{2}$/.test(venc) ? venc : '', noVence: yes_(r[4]), url: String(r[5] || ''), impreso: yes_(r[6]),
      subidoMs: ms, subido: actTsDia_(ms), por: por, anulado: yes_(r[9]), motivo: String(r[10] || ''), mondayId: String(r[11] || ''), cid: String(r[12] || ''), archMonday: arch,
      desde: por === 'Monday' ? ACT_DESDE_MONDAY : actTsDia_(ms), ix: ix });
  });
  return out;
}
function actLogFromRows_(rows) {
  return (rows || []).filter(r => String(r[0]) !== '').map((r, ix) => ({ id: String(r[0]), activoId: String(r[1] || ''), desde: ymd_(r[2]), estado: actEstadoNorm_(r[3]), por: String(r[4] || ''), motivo: String(r[5] || ''), ix: ix }));
}
const actVerCmp_ = (a, b) => (a.subidoMs - b.subidoMs) || (a.ix - b.ix);
/** Pure: versions → {activoId: [{documento, key, vivas (asc, non-annulled), todas (newest first, incl. annulled), actual (latest non-annulled)}]} (documents with every version annulled are left out; sorted by first appearance). */
function actDocsPorActivo_(vers) {
  const out = {}, idx = {};
  (vers || []).slice().sort(actVerCmp_).forEach(v => {
    const k = gasNorm_(v.documento); if (!k) return;
    const ak = v.activoId + '|' + k;
    if (!idx[ak]) { idx[ak] = { documento: v.documento, key: k, vivas: [], todas: [], actual: null }; (out[v.activoId] = out[v.activoId] || []).push(idx[ak]); }
    const g = idx[ak]; g.todas.unshift(v); if (!v.anulado) { g.vivas.push(v); g.actual = v; g.documento = v.documento; }
  });
  Object.keys(out).forEach(a => { out[a] = out[a].filter(g => g.actual); });
  return out;
}
/** Pure: availability and status line of one asset TODAY. Round 76: ONLY documents decide (any required current document expired = not available); there is no manual state. docs = actDocsPorActivo_ entries of the asset. */
function actEstadoActivo_(a, docs, today) {
  const razones = [], avisos = []; let sinFecha = 0;
  (docs || []).forEach(g => {
    const e = actDocEstado_(g.actual, today);
    if (e.estado === 'vencido') razones.push(actCorto_(g.documento) + ' vencido');
    else if (e.estado === 'por vencer') avisos.push({ dias: e.dias, texto: actCorto_(g.documento) + (e.dias === 0 ? ' vence hoy' : ' vence en ' + e.dias + (e.dias === 1 ? ' día' : ' días')) });
    else if (e.estado === 'sin fecha') sinFecha++;
  });
  avisos.sort((x, y) => x.dias - y.dias);
  const disp = !razones.length, nivel = !disp ? 'rojo' : (avisos.length || sinFecha) ? 'naranja' : 'verde';
  let texto;
  if (!disp) texto = razones.slice(0, 2).join(' · ') + (razones.length > 2 ? ' · +' + (razones.length - 2) : '');
  else if (avisos.length) texto = avisos[0].texto + (avisos.length > 1 ? ' · +' + (avisos.length - 1) : '');
  else texto = ''; // Round 76: green / orange dot alone says it (sin fecha, al día, sin documentos)
  return { nivel: nivel, disp: disp, texto: texto, razones: razones, avisos: avisos, sinFecha: sinFecha };
}
/** Pure: required documents expired on `day`, using only what was known that day (versions uploaded by then) → [{documento, vence}]. */
function actDiaFueraDet_(docs, day) {
  const rs = [];
  (docs || []).forEach(g => {
    let cur = null; g.vivas.forEach(v => { if (v.desde <= day) cur = v; });
    if (cur && !cur.noVence && cur.vence && cur.vence < day) rs.push({ documento: g.documento, vence: cur.vence });
  });
  return rs;
}
/** Pure: why is the asset out of service on `day`? '' = in service. Round 76: only expired required documents (the manual state is gone; `tl` is ignored, kept for the signature). */
function actDiaFuera_(tl, docs, day, corr) {
  const r = actDiaFueraDet_(docs, day).map(x => actCorto_(x.documento) + ' vencido');
  if (corrFueraDia_(corr, day)) r.push('Correctivo'); // round 85: an open correctivo with "fuera de servicio" is an out-of-service day too
  return r.join(' · ');
}
/** Pure KPI of one asset for desde..hasta (days after `today` are not counted): {dias, fuera, pct (available %, null without days), vencido, lista [days out]}. Only expired-document days count. */
function actKpi_(a, docs, log, desde, hasta, today, corr) {
  const fin = hasta > today ? today : hasta, out = { dias: 0, fuera: 0, pct: null, vencido: 0, corr: 0, lista: [] };
  if (!a.activo) return out;
  for (let d = desde; d <= fin; d = addDays_(d, 1)) {
    const r = actDiaFuera_(null, docs, d, corr);
    out.dias++; if (r) { out.fuera++; out.lista.push(d); if (actDiaFueraDet_(docs, d).length) out.vencido++; if (corrFueraDia_(corr, d)) out.corr++; }
  }
  out.pct = out.dias ? Math.round((out.dias - out.fuera) / out.dias * 1000) / 10 : null;
  return out;
}
/** Pure: PERSISTENT warning per current required document (Round 76, owner): from 30 days before expiry until it is renewed (and after it expired, daily). The text changes by stage so a dismissed notification (Round 59 notifKey) comes back at the next stage: 30–15 days "menos de 30 días (20 ago)", 14–8 "menos de 15 días (…)", 7–1 "vence en N días" (daily), 0 "vence hoy", expired "vencido desde 6 oct (N días)" (daily). */
function actAvisoTexto_(a, g, today) {
  const v = g.actual; if (!v || v.noVence || !v.vence) return null;
  const dias = actDias_(today, v.vence), nom = actCorto_(g.documento) + ' de ' + a.nombre, f = ' (' + actFecha_(v.vence) + ')';
  if (dias < 0) return nom + ' vencido desde ' + actFecha_(v.vence) + ' (' + (-dias) + (dias === -1 ? ' día)' : ' días)');
  if (dias === 0) return nom + ' vence hoy';
  if (dias <= 7) return nom + ' vence en ' + dias + (dias === 1 ? ' día' : ' días');
  if (dias <= 14) return nom + ' vence en menos de 15 días' + f;
  if (dias <= ACT_PORVENCER_DIAS) return nom + ' vence en menos de 30 días' + f;
  return null;
}
function actAvisos_(assets, docsMap, today) {
  const out = [];
  (assets || []).forEach(a => {
    if (!a.activo) return;
    (docsMap[a.id] || []).forEach(g => { const t = actAvisoTexto_(a, g, today); if (t) out.push({ aid: a.id, texto: t, dias: actDias_(today, g.actual.vence) }); });
  });
  return out.sort((x, y) => x.dias - y.dias);
}
const ACT_ALIAS_ = { 'cormoran': ['conmoran'], 'hobie cat': ['hobbie cat', 'hobiecat', 'hobbiecat'] };
/** Pure: normalized names a FareHarbor resource / bitácora / crew-note text may use for this boat (no leading article). [] for vehicles. */
function actKeys_(a) {
  if (actEsVehiculo_(a.tipo) || actEsEquipo_(a.tipo)) return [];
  const n = gasNorm_(a.barco || a.nombre).replace(/^(el|la|los|las) /, '');
  return n ? [n].concat(ACT_ALIAS_[n] || []) : [];
}
/** Pure: summary for getData: {nd: [{id, name, keys, from, to, why, docs:[{doc, vence}]}] (unavailability ranges inside desde..hasta), hoy: n unavailable today}. */
function actResumen_(assets, docsMap, log, today, desde, hasta) {
  const nd = []; let hoy = 0;
  (assets || []).forEach(a => {
    if (!a.activo) return;
    const docs = docsMap[a.id] || [], keys = actKeys_(a); let cur = null;
    const push = () => { if (cur) { nd.push(cur); cur = null; } };
    for (let d = desde; d <= hasta; d = addDays_(d, 1)) {
      const det = actDiaFueraDet_(docs, d), r = det.map(x => actCorto_(x.documento) + ' vencido').join(' · ');
      if (d === today && r) hoy++;
      if (!r) { push(); continue; }
      if (cur && cur.why === r && addDays_(cur.to, 1) === d) cur.to = d; else { push(); cur = { id: a.id, name: a.nombre, keys: keys, from: d, to: d, why: r, docs: det.map(x => ({ doc: x.documento, vence: x.vence })) }; }
    }
    push();
  });
  return { nd: nd, hoy: hoy };
}

// ---- validation of writes ----
function normActivo_(p) {
  p = p || {};
  const nombre = clean_(p.nombre, 80); if (!nombre) throw new Error('Escribe el nombre del activo');
  const tipo = String(p.tipo || '').toLowerCase(); if (ACT_TIPOS.indexOf(tipo) < 0) throw new Error('Elige el tipo de activo');
  const veh = actEsVehiculo_(tipo), eq = actEsEquipo_(tipo);
  let barco = clean_(p.barco, 60); if (veh || eq) barco = ''; else { const g = barco ? gasBarco_(barco) : null; if (g) barco = g.barco; }
  // Round 77: identification. Old clients (Round 76b) send motor / tipoMotor / serie: boats → motor #1, vehicles → número de motor / VIN.
  let motores = Array.isArray(p.motores) ? p.motores : null, vin = p.vin, motorNum = p.motorNum;
  if (!motores && (p.motor || p.tipoMotor || p.serie)) { if (veh) { if (vin === undefined) vin = p.serie; if (motorNum === undefined) motorNum = p.motor; } else motores = [{ modelo: p.motor, serie: p.serie, tipo: p.tipoMotor }]; }
  motores = veh || eq ? [] : (motores || []).map(m => { const o = { modelo: clean_((m || {}).modelo, 80), serie: clean_((m || {}).serie, 60), tipo: clean_((m || {}).tipo, 60) }, y = clean_((m || {}).anio, 4); if (y) o.anio = y; return o; }).filter(m => m.modelo || m.serie || m.tipo || m.anio).slice(0, ACT_MAX_MOTORES);
  const m1 = motores[0] || { modelo: '', serie: '', tipo: '' };
  // round 134: marca / año / casco / cantidad. undefined = the client did not send it (older app): the stored cell stays
  const opt = (k, max) => p[k] === undefined ? undefined : clean_(p[k], max);
  let cantidad; if (p.cantidad !== undefined) { cantidad = ''; if (eq && String(p.cantidad).trim() !== '') { const n = Number(p.cantidad); if (!(n > 0) || n > 100000 || Math.floor(n) !== n) throw new Error('La cantidad debe ser un número entero'); cantidad = n; } }
  return { marca: opt('marca', 60), anio: opt('anio', 4), casco: p.casco === undefined ? undefined : (veh || eq ? '' : clean_(p.casco, 40)), cantidad: cantidad, id: String(p.id || ''), nombre: nombre, tipo: tipo, dueno: clean_(p.dueno, 60), marina: clean_(p.marina, 60), barco: barco, notas: clean_(p.notas, 300),
    placa: veh ? clean_(p.placa, 20) : '', vin: veh ? clean_(vin, 40) : '', motorNum: veh ? clean_(motorNum, 40) : '', matricula: veh || eq ? '' : clean_(p.matricula, 30), motores: motores,
    motor: m1.modelo, tipoMotor: m1.tipo, serie: m1.serie, // legacy columns 13-15 = motor #1 (boats), blank for vehicles
    activo: p.activo === false || /^n/i.test(String(p.activo === undefined ? '' : p.activo)) ? 'no' : 'sí' };
}
/** Pure: a NEW document version. The expiry date is required unless "No vence" is ticked (owner rule). */
function normDocActivo_(p) {
  p = p || {};
  const activoId = String(p.activoId || '').trim(); if (!activoId) throw new Error('Falta el activo');
  const documento = clean_(p.documento, 80); if (!documento) throw new Error('Escribe el nombre del documento');
  const noVence = p.noVence === true || /^(s|true|1)/i.test(String(p.noVence === undefined ? '' : p.noVence));
  let vence = '';
  if (!noVence) {
    vence = validYmd_(p.vence);
    if (!vence) throw new Error('Pon la fecha de vencimiento (o marca «No vence»)');
    const y = Number(vence.slice(0, 4)); if (y < 2000 || y > 2100) throw new Error('La fecha de vencimiento no es válida');
  }
  return { activoId: activoId, documento: documento, noVence: noVence, vence: vence, impreso: p.impreso === true || /^(s|true|1)/i.test(String(p.impreso === undefined ? '' : p.impreso)) };
}
/** Pure: data URL of an image or a PDF → {mime, ext, b64}. '' / null → null. Over ~8 MB or another type → error. */
function parseArchivo_(s) {
  s = String(s || ''); if (!s) return null;
  const m = /^data:(image\/(?:jpeg|jpg|png|webp|heic|heif)|application\/pdf);base64,/i.exec(s.slice(0, 80));
  if (!m) throw new Error('El archivo debe ser una foto o un PDF');
  const b64 = s.slice(m[0].length); if (b64.length > ACT_MAX_B64) throw new Error('El archivo es muy grande (máx. 8 MB)');
  const mime = m[1].toLowerCase(), ext = mime === 'application/pdf' ? 'pdf' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : /hei/.test(mime) ? 'heic' : 'jpg';
  return { mime: mime, ext: ext, b64: b64 };
}
/** Pure: Drive file name `<activo>_<documento>_<vence>.<ext>` (no path characters). */
function actArchivoNombre_(activo, documento, vence, ext) {
  const s = x => String(x || '').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, '_').slice(0, 60);
  return s(activo) + '_' + s(documento) + '_' + (vence || 'no-vence') + '.' + (ext || 'jpg');
}
function actSaveFile_(parsed, fname) {
  const it = DriveApp.getFoldersByName(ACT_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.createFolder(ACT_FOLDER);
  return folder.createFile(Utilities.newBlob(Utilities.base64Decode(parsed.b64), parsed.mime, fname)).getUrl();
}

// ---------------- Seed from Monday (one time, idempotent by Monday ID) ----------------
// key = gasNorm_ of the Monday name → [Nombre, Tipo, Barco app, Notas]
const ACT_SEED_MAP_ = {
  'moto italika victor': ['Moto Italika Víctor', 'moto', '', ''], 'moto honda edder': ['Moto Honda Edder', 'moto', '', ''], 'moto honda jesus': ['Moto Honda Jesús', 'moto', '', ''],
  'motocicleta adv': ['Motocicleta ADV', 'moto', '', ''], 'moto honda': ['Moto Honda', 'moto', '', ''], 'camioneta gasolina': ['Camioneta Gasolina', 'auto', '', ''],
  'huracan velero': ['Huracán', 'velero', 'Huracán', ''], 'cormoran ponton': ['El Cormorán', 'ponton', 'El Cormorán', ''], 'tiamat velero': ['Tiamat', 'velero', 'Tiamat', ''],
  'barracuda velero': ['Barracuda', 'velero', 'Barracuda', ''], 'gmi ii hobbie cat velero': ['Hobie Cat (GMI II)', 'hobie', 'Hobie Cat', ''], 'el rey ponton': ['El Rey', 'ponton', 'El Rey', ''],
  'la flaca ponton': ['La Flaca', 'ponton', 'La Flaca', ''], 'la ramona catamaran': ['La Ramona', 'catamaran', 'La Ramona', ''], 'la katana velero': ['Katana', 'velero', 'Katana', ''],
  'baloo': ['Baloo', 'otro', '', ''], 'gmi i iniciar con el cert de seguridad nacional': ['GMI I', 'velero', 'GMI', 'Iniciar con el certificado de seguridad nacional']
};
/** Pure: Monday asset → {nombre, tipo, barco, notas}. Unknown names: title case without "(…)", moto / auto by name, else otro. */
function actSeedActivo_(raw) {
  const k = gasNorm_(raw), m = ACT_SEED_MAP_[k];
  if (m) return { nombre: m[0], tipo: m[1], barco: m[2], notas: m[3] };
  const nombre = actTitle_(String(raw || '').replace(/\(.*?\)/g, '').trim());
  return { nombre: nombre, tipo: /moto/.test(k) ? 'moto' : /camioneta|auto|carro/.test(k) ? 'auto' : 'otro', barco: '', notas: '' };
}
const ACT_DOC_MAP_ = {
  'certificado nacional de seguridad': 'Certificado nacional de seguridad', 'certificado de seguridad nacional': 'Certificado nacional de seguridad', 'permiso nautico': 'Permiso náutico',
  'n matricula': 'Matrícula', 'no matricula': 'Matrícula', 'matricula': 'Matrícula', 'seguro de responsabilidad civil': 'Seguro de Responsabilidad Civil',
  'seguro de danos a terceros': 'Seguro de daños a terceros', 'seguro danos a terceros': 'Seguro de daños a terceros', 'seguro danos a tercero': 'Seguro de daños a terceros', 'certificado de arqueo': 'Certificado de arqueo',
  'tarjeta de circulacion': 'Tarjeta de circulación', 'placa': 'Placas', 'placas': 'Placas', 'lic de conducir': 'Licencia de conducir', 'seguro': 'Seguro', 'seguro de danos': 'Seguro de daños',
  'revision renovacion placas': 'Revisión y renovación de placas', 'placas del remolque de la moto': 'Placas del remolque'
};
const ACT_NO_VENCE_ = ['Matrícula', 'Certificado de arqueo'];
/** Pure: Monday document name → {nombre, noVence}. */
function actSeedDoc_(raw) {
  const k = gasNorm_(raw), nombre = ACT_DOC_MAP_[k] || (String(raw || '').trim().charAt(0).toUpperCase() + String(raw || '').trim().slice(1));
  return { nombre: nombre, noVence: ACT_NO_VENCE_.indexOf(nombre) >= 0 };
}
/** Pure: seed → rows for the two tabs. haveAct = {mondayId: activoId} already imported, haveDoc = {mondayId: true}. Deterministic ids (AC-<monday id>, DA-<monday id>). */
function planActivosSeed_(seed, haveAct, haveDoc, now) {
  const out = { activos: [], docs: [] }; haveAct = haveAct || {}; haveDoc = haveDoc || {};
  (seed || []).forEach(a => {
    const m = actSeedActivo_(a.activo), id = haveAct[a.mondayId] || 'AC-' + a.mondayId;
    if (!haveAct[a.mondayId]) out.activos.push([id, m.nombre, m.tipo, actTitle_(a.dueno), actTitle_(a.marina), m.barco, '', m.notas, 'sí', now, a.mondayId, '']);
    (a.docs || []).forEach(d => {
      if (haveDoc[d.mondayId]) return;
      const n = actSeedDoc_(d.doc), files = (d.files || []);
      out.docs.push(['DA-' + d.mondayId, id, n.nombre, n.noVence ? '' : (d.vence || ''), n.noVence ? 'sí' : '', '', d.impreso ? 'sí' : '', now, 'Monday', '', '', d.mondayId, '', files.length ? JSON.stringify({ doc: d.doc, files: files }) : '']);
    });
  });
  return out;
}

// ---------------- Sheets glue ----------------
function actEnsureTabs_(ss) {
  const fresh = !sheetByName_(ss, DOCA_TAB);
  const a = sheet_(ss, ACT_TAB, ACT_HEADERS), d = sheet_(ss, DOCA_TAB, DOCA_HEADERS), l = sheet_(ss, ACTLOG_TAB, ACTLOG_HEADERS);
  if (fresh) { try { d.getRange(2, 4, Math.max(d.getMaxRows() - 1, 1), 1).setNumberFormat('@'); l.getRange(2, 3, Math.max(l.getMaxRows() - 1, 1), 1).setNumberFormat('@'); } catch (e) {} } // dates stay text 'yyyy-MM-dd'
  if (a.getLastColumn() < ACT_HEADERS.length) { try { a.getRange(1, 13, 1, ACT_HEADERS.length - 12).setValues([ACT_HEADERS.slice(12)]).setFontWeight('bold'); } catch (e) {} } // Round 76/77: Motor / Tipo de motor / Número de serie / Placa / VIN / Número de motor / Matrícula / Motores added to older sheets
  return { a: a, d: d, l: l };
}
/** Reads the three tabs if they exist (never creates them). */
function actRead_(ss) {
  const has = tabHas_(ss, ACT_TAB);
  if (!has) return { assets: [], vers: [], log: [], corr: [], existe: false };
  const rd = (n, h) => tabHas_(ss, n) ? readTab_(ss, n, h) : [];
  return { assets: actFromRows_(rd(ACT_TAB, ACT_HEADERS)), vers: actVersFromRows_(rd(DOCA_TAB, DOCA_HEADERS)), log: [], corr: corrFromRows_(rd(CORR_TAB, CORR_HEADERS)), existe: true };
}
/** Round 75 migration (guard MIG_R75_ACT, from rebuildPrep_): imports the Monday board. Idempotent by Monday ID (a rerun after a crash adds only what is missing). */
function migrateActivosSeed20261211_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R75_ACT') === '1') return { skipped: true };
  const t = actEnsureTabs_(ss), haveAct = {}, haveDoc = {};
  actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)).forEach(a => { if (a.mondayId) haveAct[a.mondayId] = a.id; });
  actVersFromRows_(readTab_(ss, DOCA_TAB, DOCA_HEADERS)).forEach(v => { if (v.mondayId) haveDoc[v.mondayId] = true; });
  const plan = planActivosSeed_(ACT_SEED_MONDAY_, haveAct, haveDoc, new Date());
  if (plan.activos.length) t.a.getRange(t.a.getLastRow() + 1, 1, plan.activos.length, ACT_HEADERS.length).setValues(plan.activos.map(r => { const x = r.slice(); while (x.length < ACT_HEADERS.length) x.push(''); return x; })); // Round 77: padded to the full width
  if (plan.docs.length) t.d.getRange(t.d.getLastRow() + 1, 1, plan.docs.length, DOCA_HEADERS.length).setValues(plan.docs);
  props.setProperty('MIG_R75_ACT', '1'); // also bumps DATA_VER through prepSnap_ (MIG_* changed)
  return { activos: plan.activos.length, docs: plan.docs.length };
}
/** Light summary for getData (shared part, cached under DATA_VER + day): unavailability ranges for the departure alerts and the warning notifications. null when the module has no data. */
function activosResumen_(ss, today, desde, hasta) {
  const r = actRead_(ss); if (!r.existe || !r.assets.length) return null;
  if (actDias_(desde, hasta) > 200) desde = addDays_(hasta, -200);
  const docs = actDocsPorActivo_(r.vers), res = actResumen_(r.assets, docs, r.log, today, desde, hasta);
  return { nd: res.nd, hoy: res.hoy, avisos: actAvisos_(r.assets, docs, today) };
}


// ---- Round 77: identification (placa / VIN / número de motor / matrícula / motores) ----
/** Values read from the documents by the owner's review (Round 77). Shape: {assetId: {placa, vin, motorNum, matricula, motores: [{modelo, serie, tipo}]}}. Deliberately EMPTY until the owner approves the values: migrateActivosIdent20261212_ does nothing (and does not set its guard) while it is empty. */
const ACT_IDENT_20261212_ = {
 "AC-11015623333": {
  "matricula": "23063573142",
  "motores": [
   {
    "modelo": "Suzuki 30 HP (22.37 kW)",
    "serie": "",
    "tipo": "Fuera de borda"
   }
  ]
 },
 "AC-11024041744": {
  "matricula": "23063668146",
  "motores": [
   {
    "modelo": "Mercury 115 HP",
    "serie": "1117F631D",
    "tipo": "Fuera de borda"
   }
  ]
 },
 "AC-11023882624": {
  "matricula": "23062527143",
  "motores": [
   {
    "modelo": "Suzuki 6 HP (4.5 kW)",
    "serie": "",
    "tipo": "Fuera de borda"
   }
  ]
 },
 "AC-11023442955": {
  "matricula": "23062534144",
  "motores": [
   {
    "modelo": "Suzuki 6 HP",
    "serie": "",
    "tipo": "Fuera de borda"
   }
  ]
 },
 "AC-11023511299": {
  "matricula": "23062119144",
  "motores": [
   {
    "modelo": "Suzuki 2 HP",
    "serie": "",
    "tipo": "Fuera de borda"
   }
  ]
 },
 "AC-11023608771": {
  "matricula": "23062092144",
  "motores": [
   {
    "modelo": "Yamaha 70 HP",
    "serie": "",
    "tipo": "Fuera de borda"
   }
  ]
 },
 "AC-11023739523": {
  "matricula": "23061633144",
  "motores": [
   {
    "modelo": "Yamaha 115 HP",
    "serie": "",
    "tipo": "Fuera de borda"
   }
  ]
 },
 "AC-11024085499": {
  "matricula": "23063659149",
  "motores": [
   {
    "modelo": "Yamaha 100 HP",
    "serie": "6JY-1002420",
    "tipo": "Fuera de borda"
   }
  ]
 },
 "AC-11023802133": {
  "matricula": "23061575143",
  "motores": [
   {
    "modelo": "Suzuki 30 HP",
    "serie": "",
    "tipo": "Fuera de borda"
   }
  ]
 }
};
/** Pure: which cells to fill. assets = [{id, tipo, row (sheet row), placa, vin, motorNum, matricula, motores, motor, tipoMotor, serie, motoresJson}] as actFromRows_ gives them (+ `row`); ident = the constant. → {writes: [{row, col, value}], llenados: n, omitidos: [{id, campo}], sinActivo: [ids]}. Only EMPTY cells are written, never overwritten. Fields of the other kind are ignored (placa / VIN / número de motor only for vehicles, matrícula / motores only for boats). A motor list is written only when the Motores cell AND the legacy cols 13-15 are empty (legacy cols mirror motor #1). */
function planActivosIdent_(assets, ident) {
  const out = { writes: [], llenados: 0, omitidos: [], sinActivo: [] }, byId = {};
  (assets || []).forEach(a => { byId[a.id] = a; });
  Object.keys(ident || {}).forEach(id => {
    const a = byId[id], v = ident[id] || {};
    if (!a) { out.sinActivo.push(id); return; }
    const veh = actEsVehiculo_(a.tipo), put = (campo, col, val, actual) => {
      val = String(val == null ? '' : val).trim(); if (!val) return;
      if (String(actual || '').trim()) { out.omitidos.push({ id: id, campo: campo }); return; }
      out.writes.push({ row: a.row, col: col, value: val }); out.llenados++;
    };
    if (veh) { put('placa', 16, v.placa, a.placa); put('vin', 17, v.vin, a.vin); put('motorNum', 18, v.motorNum, a.motorNum); }
    else {
      put('matricula', 19, v.matricula, a.matricula);
      const ms = actMotoresParse_(JSON.stringify(v.motores || []));
      if (ms.length) {
        if (actMotoresParse_(a.motoresJson).length || a.motor || a.tipoMotor || a.serie || (a.motores || []).length) out.omitidos.push({ id: id, campo: 'motores' });
        else { out.writes.push({ row: a.row, col: 20, value: JSON.stringify(ms) }, { row: a.row, col: 13, value: ms[0].modelo }, { row: a.row, col: 14, value: ms[0].tipo }, { row: a.row, col: 15, value: ms[0].serie }); out.llenados++; }
      }
    }
  });
  return out;
}
/** Round 77 migration (guard MIG_R77_ID, from rebuildPrep_). No-op while ACT_IDENT_20261212_ is empty (guard NOT set, so filling the constant later still runs). Waits for the Activos tab. Writes only empty cells; sets the guard once every listed asset was seen. */
function migrateActivosIdent20261212_(ss, identOverride) {
  const props = PropertiesService.getScriptProperties(), ident = identOverride || ACT_IDENT_20261212_;
  if (props.getProperty('MIG_R77_ID') === '1') return { skipped: true };
  if (!Object.keys(ident || {}).length) return { vacio: true };
  if (!sheetByName_(ss, ACT_TAB)) return { espera: true };
  const t = actEnsureTabs_(ss), vals = t.a.getLastRow() > 1 ? t.a.getRange(2, 1, t.a.getLastRow() - 1, ACT_HEADERS.length).getValues() : [];
  const assets = actFromRows_(vals).map(a => a); // actFromRows_ drops blank-id rows: recover the sheet row by id
  const rowOf = {}; vals.forEach((r, i) => { if (String(r[0]) !== '') rowOf[String(r[0])] = i + 2; });
  assets.forEach(a => { a.row = rowOf[a.id]; });
  const plan = planActivosIdent_(assets, ident);
  plan.writes.forEach(w => t.a.getRange(w.row, w.col).setValue(w.value));
  if (plan.writes.length) bumpDataVer_();
  if (!plan.sinActivo.length) props.setProperty('MIG_R77_ID', '1');
  return { llenados: plan.llenados, omitidos: plan.omitidos, sinActivo: plan.sinActivo };
}

// ---------------- API (perm "activos") ----------------
function actPerfil_(a, docs, log, today, corr, inv) {
  const st = actEstadoActivo_(a, docs, today), mes = today.slice(0, 7) + '-01', kp = actKpi_(a, docs, log, mes, today, today, corr);
  const ver = (x, v) => ({ id: x.id, vence: x.vence, noVence: x.noVence, archivo: !!x.url, impreso: x.impreso, subido: x.subido, por: x.por === 'Monday' ? '' : x.por, importado: x.por === 'Monday', anulado: x.anulado, motivo: x.motivo, actual: x === v });
  return {
    id: a.id, nombre: a.nombre, tipo: a.tipo, dueno: a.dueno, marina: a.marina, barco: a.barco, placa: a.placa, vin: a.vin, motorNum: a.motorNum, matricula: a.matricula, motores: a.motores, ref: actRefIdent_(a), notas: a.notas, activo: a.activo, vehiculo: actEsVehiculo_(a.tipo), equipo: actEsEquipo_(a.tipo), marca: a.marca, anio: a.anio, casco: a.casco, cantidad: a.cantidad, inv: inv || null,
    status: { nivel: st.nivel, disp: st.disp, texto: st.texto, razones: st.razones },
    kpi: { dias: kp.dias, fuera: kp.fuera, pct: kp.pct, vencido: kp.vencido },
    docs: (docs || []).map(g => {
      const e = actDocEstado_(g.actual, today), v = g.actual;
      return { documento: g.documento, corto: actCorto_(g.documento), estado: e.estado, dias: e.dias, vence: v.vence, noVence: v.noVence, archivo: !!v.url, impreso: v.impreso, id: v.id, subido: v.subido, por: v.por === 'Monday' ? '' : v.por, importado: v.por === 'Monday',
        versiones: g.todas.map(x => ver(x, v)) };
    })
  };
}
/** Perm "activos". The whole module for the screen: every active asset, current documents, version history, status and this month's KPI. */
function getActivos(pin, opts) {
  auth_(pin, 'activos');
  return repCached_('act', [], opts, getActivosBuild_); // round 90: DATA_VER cache (every Activos writer bumps it; same payload for every user with the perm)
}
function getActivosBuild_() {
  const ss = ss_(), today = today_(), r = actRead_(ss), docs = actDocsPorActivo_(r.vers), inv = invResumen_(tabHas_(ss, INVA_TAB) ? invFromRows_(readTab_(ss, INVA_TAB, INVA_HEADERS)) : [], tabHas_(ss, INVR_TAB) ? readTab_(ss, INVR_TAB, INVR_HEADERS) : []);
  const nombres = {}; r.vers.forEach(v => { if (!v.anulado && v.documento) nombres[gasNorm_(v.documento)] = v.documento; });
  const lista = r.assets.filter(a => a.activo).map(a => actPerfil_(a, docs[a.id] || [], r.log, today, corrDe_(r.corr, a.id), inv[a.id]));
  const vivos = lista;
  return { ok: true, today: today, activos: lista, tipos: ACT_TIPOS, docNombres: Object.keys(nombres).map(k => nombres[k]).sort((x, y) => x.localeCompare(y, 'es')),
    resumen: { total: vivos.length, noDisp: vivos.filter(a => !a.status.disp).length, fuera: vivos.reduce((s, a) => s + a.kpi.fuera, 0) } };
}
/** Perm "activos": new asset (no id) or edit of name / tipo / dueño / marina / barco / notas / activo (id). Round 76: no manual state; `activo: no` ("Ya no es nuestro") hides it from list / alerts / KPI. Idempotent by cid. */
function saveActivo(pin, p) {
  auth_(pin, 'activos');
  const f = normActivo_(p), cid = cidOf_((p || {}).cid);
  return withLock_(() => {
    const ss = ss_(), t = actEnsureTabs_(ss), rows = readTab_(ss, ACT_TAB, ACT_HEADERS), k = gasNorm_(f.nombre);
    if (!f.id) {
      const r0 = cidRow_(t.a, 12, cid); if (r0) return { ok: true, id: String(t.a.getRange(r0, 1).getValue()), dup: true };
      if (rows.some(r => gasNorm_(r[1]) === k && !/^n/i.test(String(r[8] || 'sí')))) throw new Error('Ya existe un activo con ese nombre');
      const id = 'AC' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      t.a.appendRow([id, f.nombre, f.tipo, f.dueno, f.marina, f.barco, '', f.notas, f.activo, new Date(), '', cid, f.motor, f.tipoMotor, f.serie, f.placa, f.vin, f.motorNum, f.matricula, JSON.stringify(f.motores), f.marca || '', f.anio || '', f.casco || '', f.cantidad || '']);
      bumpDataVer_(); return { ok: true, id: id };
    }
    const i = rows.findIndex(r => String(r[0]) === f.id); if (i < 0) throw new Error('No encontré el activo');
    if (rows.some((r, j) => j !== i && gasNorm_(r[1]) === k && !/^n/i.test(String(r[8] || 'sí')))) throw new Error('Ya existe un activo con ese nombre');
    t.a.getRange(i + 2, 2, 1, 5).setValues([[f.nombre, f.tipo, f.dueno, f.marina, f.barco]]);
    t.a.getRange(i + 2, 8, 1, 2).setValues([[f.notas, f.activo]]);
    t.a.getRange(i + 2, 13, 1, 3).setValues([[f.motor, f.tipoMotor, f.serie]]);
    t.a.getRange(i + 2, 16, 1, 5).setValues([[f.placa, f.vin, f.motorNum, f.matricula, JSON.stringify(f.motores)]]);
    [f.marca, f.anio, f.casco, f.cantidad].forEach((v, k) => { if (v !== undefined) t.a.getRange(i + 2, 21 + k).setValue(v); }); // round 134
    bumpDataVer_(); return { ok: true, id: f.id };
  });
}
/** Perm "activos": a new version of a document (or the first one of a new document). Direct call (not queued: validation shows inline and the file can be big). p = {activoId, documento, vence, noVence, impreso, archivo (data URL of a photo / PDF, optional), cid}. A Drive error is logged and the row is still saved without a file. */
function addDocumentoActivo(pin, p) {
  const u = auth_(pin, 'activos'), f = normDocActivo_(p), cid = cidOf_((p || {}).cid);
  const parsed = parseArchivo_((p && (p.archivo || p.img || p.pdf)) || '');
  return withLock_(() => {
    const ss = ss_(), t = actEnsureTabs_(ss), act = actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)).find(a => a.id === f.activoId);
    if (!act) throw new Error('No encontré el activo');
    const r0 = cidRow_(t.d, cidCol_(DOCA_HEADERS), cid); if (r0) return { ok: true, id: String(t.d.getRange(r0, 1).getValue()), dup: true };
    const now = new Date(), id = 'DA' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5);
    let url = '';
    if (parsed) { try { url = actSaveFile_(parsed, actArchivoNombre_(act.nombre, f.documento, f.vence, parsed.ext)); } catch (e) { logError_(ss, 'documento activo', e, id); } }
    t.d.appendRow([id, f.activoId, f.documento, f.vence, f.noVence ? 'sí' : '', url, f.impreso ? 'sí' : '', now, u.nombre, '', '', '', cid, '']);
    bumpDataVer_(); return { ok: true, id: id, url: url, sinArchivo: !url };
  });
}
/** Perm "activos": annuls a version (never deletes). The reason is required; annulling twice is a no-op. The previous version becomes the current one again. */
/** Round 84: removes an asset from the app (CONFIGURATION OWNER only: user "Omri" with role admin; everybody else "No disponible para tu usuario"). The row is NOT deleted:
 *  Activo = 'no' (same effect as the old "Ya no es nuestro": hidden from list / alerts / KPI / unavailable ranges) and Notas gets "Eliminado <yyyy-MM-dd> por <user>: <motivo>". Twice = no-op. */
function eliminarActivo(pin, id, motivo) {
  const u = cfgOwner_(pin), why = clean_(motivo, 200);
  return withLock_(() => {
    const ss = ss_(), t = actEnsureTabs_(ss), rows = readTab_(ss, ACT_TAB, ACT_HEADERS);
    const i = rows.findIndex(r => String(r[0]) === String(id || '')); if (i < 0) throw new Error('No encontré el activo');
    if (/^n/i.test(String(rows[i][8] || 'sí'))) return { ok: true, dup: true };
    const nota = 'Eliminado ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd') + ' por ' + u.nombre + ': ' + (why || 'sin motivo');
    const prev = String(rows[i][7] || '').trim();
    t.a.getRange(i + 2, 8, 1, 2).setValues([[prev ? prev + ' · ' + nota : nota, 'no']]);
    bumpDataVer_(); return { ok: true };
  });
}
function anularDocumentoActivo(pin, id, motivo) {
  const u = auth_(pin, 'activos'), why = clean_(motivo, 300);
  if (!why) throw new Error('Escribe el motivo de la anulación');
  return withLock_(() => {
    const ss = ss_(), t = actEnsureTabs_(ss), r = cidRow_(t.d, 1, String(id || ''));
    if (!r) throw new Error('No encontré el documento');
    if (yes_(t.d.getRange(r, 10).getValue())) return { ok: true, dup: true };
    t.d.getRange(r, 10, 1, 2).setValues([['sí', why + ' · ' + u.nombre]]);
    bumpDataVer_(); return { ok: true };
  });
}
/** Perm "activos": the file of a document version, read from Drive by the script so staff without Drive access can open it inside the app. → {ok, name, mime, b64}. Over ACT_MAX_VER_BYTES → error. */
function getArchivoActivo(pin, docVersionId) {
  auth_(pin, 'activos');
  const ss = ss_();
  if (/^IN/.test(String(docVersionId || ''))) return invFoto_(ss, String(docVersionId).split('~')[0]); // round 134: photo of an inventory item ('~…' only tells the phone's cache that the photo changed)
  const v = actVersFromRows_(readTab_(ss, DOCA_TAB, DOCA_HEADERS)).find(x => x.id === String(docVersionId || ''));
  if (!v) throw new Error('No encontré el documento');
  const fid = actDriveId_(v.url); if (!fid) throw new Error('Esta versión no tiene archivo');
  let f; try { f = DriveApp.getFileById(fid); } catch (e) { throw new Error('No pude abrir el archivo en Drive'); }
  if (f.getSize() > ACT_MAX_VER_BYTES) throw new Error('El archivo es muy grande para abrirlo aquí (máx. 15 MB)');
  const b = f.getBlob();
  return { ok: true, name: f.getName(), mime: b.getContentType() || 'application/octet-stream', b64: Utilities.base64Encode(b.getBytes()) };
}
/** Admin: out-of-service KPI per asset for desde..hasta (days after today not counted) → {desde, hasta, activos:[{id, nombre, tipo, dias, fuera, pct, taller, vencido}], fuera, dias, pct}. */
function activosReport(pin, desde, hasta) {
  const u = auth_(pin); if (u.rol !== 'admin') throw new Error('Solo admin');
  const today = today_(), d0 = validYmd_(desde) || today.slice(0, 7) + '-01', d1 = validYmd_(hasta) || today;
  return actKpiLista_(ss_(), d0 <= d1 ? d0 : d1, d0 <= d1 ? d1 : d0, today);
}
function actKpiLista_(ss, desde, hasta, today) {
  const r = actRead_(ss), docs = actDocsPorActivo_(r.vers);
  const lista = r.assets.filter(a => a.activo).map(a => { const k = actKpi_(a, docs[a.id] || [], r.log, desde, hasta, today, corrDe_(r.corr, a.id)); return { id: a.id, nombre: a.nombre, tipo: a.tipo, dias: k.dias, fuera: k.fuera, pct: k.pct, vencido: k.vencido }; });
  const fuera = lista.reduce((s, x) => s + x.fuera, 0), dias = lista.reduce((s, x) => s + x.dias, 0);
  return { ok: true, desde: desde, hasta: hasta, activos: lista, fuera: fuera, dias: dias, pct: dias ? Math.round((dias - fuera) / dias * 1000) / 10 : null };
}
/** Weekly report line (Round 50 view): fleet days out of service in the Monday–Sunday week (live, not part of the closed snapshot). null when there are no assets. */
function actFlotaSemana_(ss, lunes, today) {
  const r = actRead_(ss); if (!r.existe || !r.assets.length) return null;
  const k = actKpiLista_(ss, lunes, addDays_(lunes, 6), today);
  return { fuera: k.fuera, dias: k.dias, activos: k.activos.filter(x => x.fuera > 0).map(x => ({ nombre: x.nombre, fuera: x.fuera })) };
}

// ---------------- Round 85: Mantenimiento (correctivos, costs per boat, hour meter readings) ----------------
const CORR_TAB = 'Correctivos';
const CORR_HEADERS = ['ID', 'Creado', 'Activo ID', 'Qué pasó', 'Fuera de servicio', 'Desde', 'Hasta', 'Costo (MXN)', 'Resolución', 'Estado', 'Por', 'Cerrado por', 'Anulado', 'Motivo anulación', 'ID cliente', 'Incidencia ID'];
const CORR_CID_COL = 15, CORR_INC_COL = 16; // round 88: link to the incident that created it (cid stays at 15)
const MANT_BOAT_TIPOS = ['velero', 'catamaran', 'ponton', 'hobie'];
/** Pure: Correctivos rows → [{id, activoId, texto, fuera, desde, hasta, costo (number|null), resolucion, estado 'abierto'|'cerrado', por, cerradoPor, anulado, motivo, cid, creado}] (annulled ones included with anulado: true) */
function corrFromRows_(rows) {
  return (rows || []).filter(r => String(r[0]) !== '').map(r => {
    const c = r[7] === '' || r[7] === null || r[7] === undefined ? null : Number(r[7]);
    return { id: String(r[0]), creado: actMs_(r[1]), activoId: String(r[2] || ''), texto: String(r[3] || ''), fuera: yes_(r[4]), desde: ymd_(r[5]), hasta: ymd_(r[6]), costo: c !== null && isFinite(c) ? c : null,
      resolucion: String(r[8] || ''), estado: /^c/i.test(String(r[9] || '')) ? 'cerrado' : 'abierto', por: String(r[10] || ''), cerradoPor: String(r[11] || ''), anulado: yes_(r[12]), motivo: String(r[13] || ''), cid: String(r[14] || ''), incId: String(r[15] || ''), faltaCosto: !(c !== null && isFinite(c) && c > 0) };
  });
}
/** Pure: active (not annulled) correctivos of an asset */
function corrDe_(corr, activoId) { return (corr || []).filter(c => c.activoId === activoId && !c.anulado); }
/** Pure: is the asset out of service on `day` because of a correctivo? "fuera de servicio" from `desde` while open; once closed, through `hasta` (inclusive). */
function corrFueraDia_(corr, day) {
  return (corr || []).some(c => !c.anulado && c.fuera && c.desde && c.desde <= day && (c.estado === 'abierto' || !c.hasta || day <= c.hasta));
}
/** Pure: validated payload of a new correctivo */
function normCorrectivo_(p, today, opts) {
  p = p || {};
  const activoId = String(p.activoId || '').trim(), texto = clean_(p.texto, 300);
  if (!activoId) throw new Error('Elige el activo');
  if (!texto) throw new Error('Escribe qué pasó');
  const fuera = p.fuera === true || p.fuera === 'sí' || p.fuera === 'si' || p.fuera === 'true';
  const desde = validYmd_(p.desde) || today;
  const costo = costoNum_(p.costo);
  if (!(opts && opts.sinCosto) && !(costo > 0)) throw new Error('Falta el costo'); // round 88: required (only the one created from an incident may start without)
  return { activoId: activoId, texto: texto, fuera: fuera, desde: desde, costo: costo };
}
/** Pure: optional amount → number >= 0 or null (blank); throws on garbage */
function costoNum_(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(String(v).replace(/[$,\s]/g, '')); if (!isFinite(n) || n < 0) throw new Error('El costo debe ser un número');
  return Math.round(n * 100) / 100;
}
const mantNorm_ = t => gasNorm_(t).replace(/^(el|la|los|las) /, '');
/** Pure: does the text of a purchase (Barco), a departure (Horómetro boat) or a crew note refer to this asset? */
function mantCoincide_(a, text) {
  const t = String(text || '').trim(); if (!t) return false;
  const k = mantNorm_(t), keys = actKeys_(a);
  if (keys.indexOf(k) >= 0 || mantNorm_(a.nombre) === k) return true;
  const g1 = gasBarco_(t), g2 = gasBarco_(a.barco || a.nombre);
  return !!(g1 && g2 && g1.barco === g2.barco);
}
/**
 * Round 88 (pure): net income of the last 12 months per boat. deps = [{fecha 'yyyy-MM-dd', neto (number), names: [boat / resource names of the departure]}].
 * A departure counts for the boats (assets of boat type, matched with mantCoincide_) among its names; with N boats its neto is split BY PEOPLE (Round 89: `res` [{name, n}] = FareHarbor resource units = guests on that boat; no counts at all = equal split). No boat = not counted.
 * → {assetId: MXN}
 */
function boatIngreso_(assets, deps, today) {
  const d12 = ymdAdd_(today, -365), boats = (assets || []).filter(a => MANT_BOAT_TIPOS.indexOf(a.tipo) >= 0), out = {};
  (deps || []).forEach(s => {
    const f = String(s.fecha || ''), neto = Number(s.neto) || 0;
    if (!f || f <= d12 || f > today || !neto) return;
    const hit = []; boats.forEach(a => { if ((s.names || []).some(n => mantCoincide_(a, n))) hit.push(a.id); });
    if (!hit.length) return;
    const pax = hit.map(id => { const a = boats.find(x => x.id === id); return (s.res || []).reduce((t, r) => t + (r && mantCoincide_(a, r.name) ? Number(r.n) || 0 : 0), 0); });
    const sh = boatShares_(pax);
    hit.forEach((id, i) => { out[id] = (out[id] || 0) + neto * sh[i]; });
  });
  return out;
}
/** Round 89 (pure): shares (sum 1) from pax per boat; all 0 / unknown = equal split; a boat with 0 pax gets 0 when another has pax. */
function boatShares_(pax) {
  const p = (pax || []).map(x => Math.max(0, Number(x) || 0)), t = p.reduce((a, b) => a + b, 0);
  return t > 0 ? p.map(x => x / t) : p.map(() => 1 / (p.length || 1));
}
/**
 * Pure: everything of the Mantenimiento screens.
 * inp: {assets (active, actFromRows_), corr (corrFromRows_, annulled ones ignored), compras (groupCompras_), items (buildItems_), salidas [{av, fecha, hora, item, t, hm: horometroFromText_}], today}
 * → {boats: [asset summary], otros: [asset summary]}. Summary: {id, nombre, tipo, barco (bool: boat-like), mes, anio, split {mes:{pre,cor,sin}, anio:{…}}, corrAnio, fuera (open correctivo out of service), horas (last regreso reading), lecturas [], correctivos []}.
 */
function mantResumen_(inp) {
  const today = inp.today, mes = today.slice(0, 7), anio = today.slice(0, 4), mant = {};
  (inp.items || []).forEach(i => { if (norm_(i.group) === norm_('Mantenimiento')) mant[i.id] = true; });
  const mantCompras = (inp.compras || []).filter(c => !c.annulled && c.lines.some(l => mant[l.i])).map(c => ({ d: c.d, barco: c.barco, tipo: norm_(c.mant), v: c.lines.filter(l => mant[l.i]).reduce((a, l) => a + (Number(l.q) || 0) * (Number(l.p) || 0), 0) }));
  const ing = boatIngreso_(inp.assets, inp.salidas, today);
  const pc = prevCostos_(inp.prevH || []);
  const hm = (inp.salidas || []).filter(s => s.hm && s.hm.length).slice().sort((a, b) => (a.t - b.t) || String(a.av).localeCompare(String(b.av)));
  const conDur = (inp.salidas || []).filter(s => s.dur > 0 && s.fecha <= today), primera = conDur.reduce((a, s) => !a || s.fecha < a ? s.fecha : a, '');
  const out = (inp.assets || []).map(a => {
    const k = { mes: { pre: 0, cor: 0, sin: 0 }, anio: { pre: 0, cor: 0, sin: 0 } };
    const add = (d, tipo, v) => { const t = tipo === 'preventivo' ? 'pre' : tipo === 'correctivo' ? 'cor' : 'sin'; if (d.slice(0, 4) === anio) k.anio[t] += v; if (d.slice(0, 7) === mes) k.mes[t] += v; };
    mantCompras.filter(c => mantCoincide_(a, c.barco)).forEach(c => add(c.d, c.tipo, c.v));
    const cs = corrDe_(inp.corr, a.id).slice().sort((x, y) => (y.desde || '').localeCompare(x.desde || '') || y.creado - x.creado);
    let corrAnio = 0;
    cs.forEach(c => { if (c.costo === null || !(c.costo > 0)) return; const d = (c.estado === 'cerrado' && c.hasta) || c.desde || today; add(d, 'correctivo', c.costo); if (d.slice(0, 4) === anio) corrAnio += c.costo; });
    (pc[a.id] || []).forEach(x => add(x.d, 'preventivo', x.v)); // round 101: preventive services done (with a cost)
    const sum = o => Math.round((o.pre + o.cor + o.sin) * 100) / 100, rnd = o => ({ pre: Math.round(o.pre * 100) / 100, cor: Math.round(o.cor * 100) / 100, sin: Math.round(o.sin * 100) / 100 });
    const boat = MANT_BOAT_TIPOS.indexOf(a.tipo) >= 0;
    // hour meter readings of this boat, oldest first, with the two consistency checks
    const lects = []; let prevR = null, horas = null;
    if (boat) hm.forEach(s => s.hm.forEach(x => {
      if (!mantCoincide_(a, x.barco)) return;
      let w = '';
      if (x.s !== null && x.r !== null && x.r < x.s - HM_TOL) w = 'Regreso ' + x.r + ' < salida ' + x.s + ' · revisar';
      else if (x.s !== null && prevR !== null && x.s < prevR - HM_TOL) w = 'Salida ' + x.s + ' < regreso anterior ' + prevR + ' · revisar';
      lects.push({ av: s.av, fecha: s.fecha, hora: s.hora, item: s.item, s: x.s, r: x.r, h: x.h, w: w });
      if (x.r !== null) { prevR = x.r; horas = x.r; } else if (x.s !== null) prevR = prevR === null ? x.s : Math.max(prevR, x.s);
    }));
    // round 88: last 12 months, last correctivo, correctivos waiting for their cost, net income of the departures that used this boat
    const d12 = ymdAdd_(today, -365); let m12 = 0;
    mantCompras.filter(c => mantCoincide_(a, c.barco) && c.d > d12 && c.d <= today).forEach(c => { m12 += c.v; });
    cs.forEach(c => { if (c.costo === null || !(c.costo > 0)) return; const d = (c.estado === 'cerrado' && c.hasta) || c.desde || today; if (d > d12 && d <= today) m12 += c.costo; });
    (pc[a.id] || []).forEach(x => { if (x.d > d12 && x.d <= today) m12 += x.v; });
    const ult = cs.length ? cs[0].desde : '', faltan = cs.filter(c => c.faltaCosto).length;
    return { id: a.id, nombre: a.nombre, tipo: a.tipo, barco: boat, m12: Math.round(m12 * 100) / 100, ultimoCorr: ult, faltaCosto: faltan, ingreso12: boat ? Math.round((ing[a.id] || 0) * 100) / 100 : null, mes: sum(k.mes), anio: sum(k.anio), split: { mes: rnd(k.mes), anio: rnd(k.anio) }, corrAnio: Math.round(corrAnio * 100) / 100,
      fuera: cs.some(c => c.fuera && c.estado === 'abierto'), horas: horas, turs: boat ? { first: primera, list: conDur.filter(s => (s.names || []).some(n => mantCoincide_(a, n))).map(s => ({ f: s.fecha, h: s.dur })) } : null, lecturasAll: lects.slice(), lecturas: lects.reverse().slice(0, 60),
      correctivos: cs.map(c => ({ id: c.id, texto: c.texto, fuera: c.fuera, desde: c.desde, hasta: c.hasta, costo: c.costo, faltaCosto: c.faltaCosto, incId: c.incId, resolucion: c.resolucion, estado: c.estado, por: c.por, cerradoPor: c.cerradoPor })) };
  });
  // round 101: preventive plan per asset (each boat has its own list) + the upcoming items
  const plan = prevPlan_(out, inp.prev || [], inp.prevH || [], inp.usuarios || [], today);
  out.forEach(x => { x.prev = plan.porActivo[x.id] || []; delete x.lecturasAll; delete x.turs; });
  return { boats: out.filter(x => x.barco), otros: out.filter(x => !x.barco), proximos: plan.proximos };
}
/** Pure (round 88): boat / resource names of a departure = resources (Recursos pk text, current names when M is known) + boats named by its bitácoras (Salidas 'Bitácora barcos') */
/** Tour hours of a Salidas row with active bookings (0 = none / unknown) */
function salDur_(x) { const h = Number(x[8]) > 0 ? hoursBetween_(x[6], x[7]) : 0; return h > 0 && h <= 12 ? h : 0; }
function salBoatNames_(recursosPk, bitBarcos, M) {
  const out = [];
  try { (M ? applyResNames_(resFromText_(recursosPk), M) : resFromText_(recursosPk)).forEach(r => { if (r && r.name) out.push(String(r.name)); }); } catch (e) {}
  boatsFromText_(bitBarcos).forEach(b => { if (b.barco) out.push(b.barco); });
  return out;
}
/** Perm "activos": data of Mantenimiento (all active assets at once; the screens only filter). Round 101: each asset carries `prev` (its preventive items), `proximos` = items due soon / overdue, `usuarios` = active names for the Responsable dropdown. */
function getMantenimiento(pin, opts) {
  auth_(pin, 'activos');
  return repCached_('mant', [], opts, getMantenimientoBuild_); // round 90: DATA_VER cache (Activos / Correctivos writers, Compras, Productos, Salidas all bump it)
}
function getMantenimientoBuild_() {
  const ss = ss_(), today = today_(), r = actRead_(ss);
  const compras = groupCompras_(readTab_(ss, 'Compras', COMPRA_HEADERS)), items = buildItems_(readProdRows_(ss), lastCostFrom_(compras));
  const tms = v => v && typeof v.getTime === 'function' ? v.getTime() : (Date.parse(v) || 0);
  let M = null; try { M = loadMapeos_(ss); } catch (e) { M = null; }
  const sal = horometroPuntoSal_(readTab_(ss, 'Salidas', SAL_HEADERS).filter(x => x[0] !== '').map(x => ({ av: String(x[0]), fecha: fmtDate_(x[6], 'yyyy-MM-dd'), hora: fmtDate_(x[6], 'HH:mm'), item: String(x[2] || ''), t: tms(x[6]), hm: x[SAL_HM] ? horometroFromText_(x[SAL_HM]) : [],
    neto: Number(x[17]) || 0, dur: salDur_(x), names: salBoatNames_(x[20], x[SAL_BOATS], M), res: resFromText_(x[20]).map(r => ({ name: r.name, n: r.n })) })));
  const pr = prevRead_(ss); let usuarios = []; try { usuarios = prevUsuarios_(ss); } catch (e) { usuarios = []; }
  const res = mantResumen_({ assets: r.assets.filter(a => a.activo), corr: r.corr, compras: compras, items: items, salidas: sal, today: today, prev: pr.rules, prevH: pr.hechos, usuarios: usuarios });
  return { ok: true, today: today, anio: today.slice(0, 4), boats: res.boats, otros: res.otros, proximos: res.proximos, usuarios: usuarios, tiposBarco: MANT_BOAT_TIPOS };
}
/** Perm "activos" (queued, cid): a new correctivo (breakdown / repair). Open until closed. Idempotent by cid. */
function addCorrectivo(pin, p) {
  const u = auth_(pin, 'activos'), cid = cidOf_((p || {}).cid), f = normCorrectivo_(p, today_());
  return withLock_(() => {
    const ss = ss_(), t = corrEnsureTab_(ss);
    if (!actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)).some(a => a.id === f.activoId)) throw new Error('No encontré el activo');
    const r0 = cidRow_(t, CORR_CID_COL, cid); if (r0) return { ok: true, id: String(t.getRange(r0, 1).getValue()), dup: true };
    const now = new Date(), id = 'CO' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5);
    t.appendRow([id, now, f.activoId, f.texto, f.fuera ? 'sí' : 'no', f.desde, '', f.costo === null ? '' : f.costo, '', 'abierto', u.nombre, '', '', '', cid, '']);
    bumpDataVer_(); return { ok: true, id: id };
  });
}
/** Perm "activos" (queued): closes a correctivo {hasta, costo, resolucion}. Closing twice = no-op. A blank costo keeps the one already stored. */
function cerrarCorrectivo(pin, id, p) {
  const u = auth_(pin, 'activos'); p = p || {};
  const hasta = validYmd_(p.hasta) || today_(), costo = costoNum_(p.costo), res = clean_(p.resolucion, 300);
  if (costo !== null && !(costo > 0)) throw new Error('Falta el costo');
  return withLock_(() => {
    const ss = ss_(), t = corrEnsureTab_(ss), r = cidRow_(t, 1, String(id || '')); if (!r) throw new Error('No encontré el correctivo');
    const row = t.getRange(r, 1, 1, CORR_HEADERS.length).getValues()[0];
    if (yes_(row[12])) throw new Error('Este correctivo está anulado');
    if (/^c/i.test(String(row[9] || ''))) return { ok: true, dup: true };
    if (hasta < ymd_(row[5])) throw new Error('La fecha de cierre es anterior al inicio');
    if (costo === null && !(Number(row[7]) > 0)) throw new Error('Falta el costo'); // round 88
    t.getRange(r, 7, 1, 6).setValues([[hasta, costo === null ? row[7] : costo, res, 'cerrado', row[10], u.nombre]]);
    bumpDataVer_(); return { ok: true };
  });
}
/** Round 88 (perm activos, queued): fills the cost of a correctivo that was created without it (the one made from an incident). Cost > 0; any open or closed, not annulled. */
function costoCorrectivo(pin, id, costo) {
  auth_(pin, 'activos');
  const c = costoNum_(costo); if (!(c > 0)) throw new Error('Falta el costo');
  return withLock_(() => {
    const ss = ss_(), t = corrEnsureTab_(ss), r = cidRow_(t, 1, String(id || '')); if (!r) throw new Error('No encontré el correctivo');
    if (yes_(t.getRange(r, 13).getValue())) throw new Error('Este correctivo está anulado');
    t.getRange(r, 8).setValue(c);
    bumpDataVer_(); return { ok: true };
  });
}
/**
 * Round 88: creates (once) the correctivo linked to an incident ("Se dañó el barco"). Idempotent: its client id is 'inc-<incidencia id>', so a retry finds it (seed = the client cid of the incident when there is one, else the incident id).
 * The cost may be empty ONLY here (state "falta costo"). Returns {id, dup}. Caller holds the script lock.
 */
function corrDesdeIncidencia_(ss, user, incId, activoId, texto, fecha, seed) {
  const t = corrEnsureTab_(ss), cid = cidOf_('inc-' + (seed || incId)), r0 = cidRow_(t, CORR_CID_COL, cid);
  if (r0) return { id: String(t.getRange(r0, 1).getValue()), incId: String(t.getRange(r0, CORR_INC_COL).getValue() || ''), dup: true };
  const f = normCorrectivo_({ activoId: activoId, texto: texto, desde: fecha, fuera: false, costo: '' }, today_(), { sinCosto: true });
  if (!actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)).some(a => a.id === f.activoId)) throw new Error('No encontré el barco');
  if (t.getRange(1, CORR_INC_COL).getValue() !== CORR_HEADERS[CORR_INC_COL - 1]) t.getRange(1, CORR_INC_COL).setValue(CORR_HEADERS[CORR_INC_COL - 1]).setFontWeight('bold');
  const now = new Date(), id = 'CO' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5);
  t.appendRow([id, now, f.activoId, f.texto, 'no', f.desde, '', '', '', 'abierto', user, '', '', '', cid, incId]);
  return { id: id, incId: incId, dup: false };
}
/** Perm "activos" (queued): annuls a correctivo (never deleted). Reason required; twice = no-op. */
function anularCorrectivo(pin, id, motivo) {
  const u = auth_(pin, 'activos'), why = clean_(motivo, 300);
  if (!why) throw new Error('Escribe el motivo de la anulación');
  return withLock_(() => {
    const ss = ss_(), t = corrEnsureTab_(ss), r = cidRow_(t, 1, String(id || '')); if (!r) throw new Error('No encontré el correctivo');
    if (yes_(t.getRange(r, 13).getValue())) return { ok: true, dup: true };
    t.getRange(r, 13, 1, 2).setValues([['sí', why + ' · ' + u.nombre]]);
    bumpDataVer_(); return { ok: true };
  });
}
function corrEnsureTab_(ss) {
  const fresh = !sheetByName_(ss, CORR_TAB), t = sheet_(ss, CORR_TAB, CORR_HEADERS);
  if (fresh) { try { t.getRange(2, 6, Math.max(t.getMaxRows() - 1, 1), 2).setNumberFormat('@'); } catch (e) {} } // Desde / Hasta stay text 'yyyy-MM-dd'
  return t;
}

// ---------------- Round 76c: import of the Monday files into Drive (one time, time-boxed, resumable) ----------------
const ACT_FILES_MAX_TRIES = 3, ACT_FILES_BUDGET_MS = 60000, ACT_FILES_BATCH = 25;
/** Pure: pending work from the version rows (actVersFromRows_ output). Rows with a Monday file list (archMonday.files[].assetId) whose files are not all in Drive yet (archMonday.driveUrls[assetId]); annulled rows included (the file still belongs to the history). tries = {assetId: n}; assets with >= max tries are skipped. → {jobs: [{ix, row (sheet row), id, activoId, documento, vence, noVence, files: [{assetId, name, idx}]}], exhaustos: n assets given up}. */
function actFilesPlan_(vers, tries, max) {
  max = max || ACT_FILES_MAX_TRIES; tries = tries || {};
  const jobs = []; let exhaustos = 0;
  (vers || []).forEach(v => {
    const am = v.archMonday; if (!am || !Array.isArray(am.files) || !am.files.length) return;
    const have = am.driveUrls || {}, files = [];
    am.files.forEach((f, idx) => {
      const aid = String(f && f.assetId || ''); if (!aid || have[aid]) return;
      if ((tries[aid] || 0) >= max) { exhaustos++; return; }
      files.push({ assetId: aid, name: String(f.name || ''), idx: idx });
    });
    if (files.length) jobs.push({ ix: v.ix, row: v.ix + 2, id: v.id, activoId: v.activoId, documento: v.documento, vence: v.vence, noVence: v.noVence, hasArchivo: !!v.url, files: files, archMonday: am });
  });
  return { jobs: jobs, exhaustos: exhaustos };
}
/** Pure: file name in Drive, like uploads (`<activo>_<documento>_<vence>.<ext>`); the 2nd, 3rd… file of a document get `_2`, `_3` before the extension. */
function actFilesNombre_(activoNombre, job, f, ext) {
  const base = actArchivoNombre_(activoNombre, job.documento, job.noVence ? '' : job.vence, ext);
  return f.idx > 0 ? base.replace(/(\.[^.]*)$/, '_' + (f.idx + 1) + '$1') : base;
}
/** Pure: extension from Monday's file_extension (".pdf" / "pdf") or the file name; 'jpg' when unknown. */
function actFilesExt_(asset) {
  let e = String((asset && asset.file_extension) || '').replace(/^\./, '').toLowerCase();
  if (!e) { const m = /\.([A-Za-z0-9]{2,5})$/.exec(String((asset && asset.name) || '')); e = m ? m[1].toLowerCase() : ''; }
  return /^[a-z0-9]{2,5}$/.test(e) ? e : 'jpg';
}
/** Pure: result of one import step for a job → what to write. urls = {assetId: driveUrl} obtained now. Returns {archivo: url of the first file (in list order) that has a Drive URL, only when the Archivo cell is empty ('' = leave), json: the new 'Monday archivo' text with driveUrls (existing ones kept)}. */
function actFilesResultado_(job, urls) {
  const am = JSON.parse(JSON.stringify(job.archMonday || {})); am.driveUrls = Object.assign({}, am.driveUrls || {}, urls || {});
  let archivo = '';
  if (!job.hasArchivo) { for (let i = 0; i < (am.files || []).length; i++) { const u = am.driveUrls[String(am.files[i].assetId)]; if (u) { archivo = u; break; } } }
  return { archivo: archivo, json: JSON.stringify(am) };
}
/** GraphQL call to Monday for a batch of asset ids → {assetId: {id, name, public_url, file_extension}}. Throws on HTTP / GraphQL errors. `fetchFn` = UrlFetchApp.fetch (injectable for tests). */
function actMondayAssets_(token, ids, fetchFn) {
  const q = 'query { assets(ids: [' + ids.map(i => String(i).replace(/[^0-9]/g, '')).filter(Boolean).join(',') + ']) { id name public_url file_extension } }';
  const res = (fetchFn || UrlFetchApp.fetch)('https://api.monday.com/v2', { method: 'post', contentType: 'application/json', headers: { Authorization: token, 'API-Version': '2024-01' }, payload: JSON.stringify({ query: q }), muteHttpExceptions: true });
  const code = res.getResponseCode(), txt = res.getContentText();
  if (code !== 200) throw new Error('Monday HTTP ' + code + ': ' + String(txt).slice(0, 200));
  const j = JSON.parse(txt); if (j.errors && j.errors.length) throw new Error('Monday: ' + String(j.errors[0].message || '').slice(0, 200));
  const out = {}; ((j.data && j.data.assets) || []).forEach(a => { if (a && a.id) out[String(a.id)] = a; });
  return out;
}
/** Core of the import (no lock: callers hold it). io = {fetch, folder(): Drive folder, now(): ms, token} injectable. Time-boxed (budget ms), resumable: progress is stored in the row (Archivo + driveUrls) and the tries in Script Property MIG_R76_TRIES. → {ok, hechos, errores, pendientes, exhaustos, sinToken}. */
function actImportarArchivos_(ss, io) {
  io = io || {};
  const props = PropertiesService.getScriptProperties();
  const token = io.token !== undefined ? io.token : props.getProperty('MONDAY_TOKEN');
  if (!token) {
    if (!props.getProperty('MIG_R76_NOTOKEN')) { props.setProperty('MIG_R76_NOTOKEN', '1'); try { logError_(ss, 'importar archivos de Monday', new Error('Falta la propiedad MONDAY_TOKEN: no se importan archivos'), ''); } catch (e) {} }
    return { ok: false, sinToken: true, hechos: 0, errores: 0, pendientes: null, exhaustos: 0 };
  }
  const t0 = (io.now || Date.now)(), budget = io.budget || ACT_FILES_BUDGET_MS, nowMs = io.now || Date.now;
  const d = sheetByName_(ss, DOCA_TAB); if (!d) return { ok: true, hechos: 0, errores: 0, pendientes: 0, exhaustos: 0 };
  const act = {}; actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)).forEach(a => { act[a.id] = a.nombre; });
  let tries = {}; try { tries = JSON.parse(props.getProperty('MIG_R76_TRIES') || '{}') || {}; } catch (e) { tries = {}; }
  const plan = actFilesPlan_(actVersFromRows_(readTab_(ss, DOCA_TAB, DOCA_HEADERS)), tries);
  const fetchFn = io.fetch || ((u, o) => UrlFetchApp.fetch(u, o));
  let hechos = 0, errores = 0, wrote = false;
  const fail = (where, err, aid) => { errores++; tries[aid] = (tries[aid] || 0) + 1; try { logError_(ss, 'importar archivos de Monday (' + where + ')', err, aid); } catch (e) {} };
  const jobs = plan.jobs.slice(), todo = [];
  jobs.forEach(j => j.files.forEach(f => todo.push({ job: j, f: f })));
  for (let b = 0; b < todo.length; b += ACT_FILES_BATCH) {
    if (nowMs() - t0 > budget) break;
    const lote = todo.slice(b, b + ACT_FILES_BATCH);
    let assets;
    try { assets = actMondayAssets_(token, lote.map(x => x.f.assetId), fetchFn); }
    catch (e) { lote.forEach(x => fail('consulta', e, x.f.assetId)); continue; }
    for (let i = 0; i < lote.length; i++) {
      if (nowMs() - t0 > budget) break;
      const x = lote[i], a = assets[x.f.assetId];
      if (!a || !a.public_url) { fail('sin url', new Error('Monday no devolvió public_url para el archivo ' + x.f.name), x.f.assetId); continue; }
      try {
        const r = fetchFn(a.public_url, { muteHttpExceptions: true });
        if (r.getResponseCode() !== 200) throw new Error('descarga HTTP ' + r.getResponseCode());
        const ext = actFilesExt_(a), fname = actFilesNombre_(act[x.job.activoId] || '', x.job, x.f, ext);
        const folder = io.folder ? io.folder() : (() => { const it = DriveApp.getFoldersByName(ACT_FOLDER); return it.hasNext() ? it.next() : DriveApp.createFolder(ACT_FOLDER); })();
        const blob = r.getBlob(); blob.setName(fname);
        const url = folder.createFile(blob).getUrl();
        x.job.urls = x.job.urls || {}; x.job.urls[x.f.assetId] = url; hechos++;
        // write this row right away (progress survives a timeout): same row, only Archivo (if empty) and Monday archivo
        const res = actFilesResultado_(x.job, x.job.urls);
        if (res.archivo) { d.getRange(x.job.row, 6).setValue(res.archivo); x.job.hasArchivo = true; }
        d.getRange(x.job.row, 14).setValue(res.json); x.job.archMonday = JSON.parse(res.json); wrote = true;
      } catch (e) { fail('archivo', e, x.f.assetId); }
    }
  }
  try { props.setProperty('MIG_R76_TRIES', JSON.stringify(tries)); } catch (e) {}
  if (wrote) bumpDataVer_();
  const quedan = actFilesPlan_(actVersFromRows_(readTab_(ss, DOCA_TAB, DOCA_HEADERS)), tries);
  return { ok: true, hechos: hechos, errores: errores, pendientes: quedan.jobs.reduce((n, j) => n + j.files.length, 0), exhaustos: quedan.exhaustos };
}
/** From rebuildPrep_: guard MIG_R76_FILES. Runs after the seed (MIG_R75_ACT) exists; sets the guard when nothing is pending (all imported or given up after 3 tries). Never throws into the caller. */
function migrateActivosArchivos20261211_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R76_FILES') === '1') return { skipped: true };
  if (props.getProperty('MIG_R75_ACT') !== '1') return { esperando: true };
  // round 78: respect the run budget (a 60 s import after a long run could push it past the 6-min limit): skip when the run has already used > 60 s, else shrink the time box to what is left of the prep time
  const used = (typeof RUN_T0_ !== 'undefined' && RUN_T0_) ? Date.now() - RUN_T0_ : 0;
  if (used > 60000) return { aplazado: true };
  const io = used > 0 ? { budget: Math.max(10000, Math.min(ACT_FILES_BUDGET_MS, PREP_LIMIT_MS - used)) } : {};
  if (!props.getProperty('MONDAY_TOKEN')) return actImportarArchivos_(ss, io);
  const r = actImportarArchivos_(ss, io);
  if (r.ok && r.pendientes === 0) props.setProperty('MIG_R76_FILES', '1');
  return r;
}
/** Admin ROLE: runs the import now (same core, under the script lock), for the menu / app. */
function importarArchivosMonday(pin) {
  const u = auth_(pin);
  if (u.rol !== 'admin') throw new Error('Solo admin puede importar archivos');
  return withLock_(() => {
    const ss = ss_(), r = actImportarArchivos_(ss, {});
    if (r.ok && r.pendientes === 0) PropertiesService.getScriptProperties().setProperty('MIG_R76_FILES', '1');
    return r;
  });
}
function importarArchivosMondayMenu() { const ss = SpreadsheetApp.getActiveSpreadsheet(); const r = migrateActivosArchivos20261211_(ss); try { SpreadsheetApp.getUi().alert(JSON.stringify(r)); } catch (e) {} return r; }

// ---------------- Round 101: Mantenimiento preventivo (per asset; each boat has its own list) ----------------
const PREV_TAB = 'Preventivo';
const PREV_HEADERS = ['ID', 'Creado', 'Activo ID', 'Qué hay que hacer', 'Cada', 'Unidad', 'Avisar (días antes)', 'Responsable', 'Último', 'Activo', 'Por', 'ID cliente', 'O cada (meses)', 'Qué incluye'];
const PREV_CID_COL = 12;
const PREV_GRACIA = 4;         // round 130: days between "toca" and "vencido" (owner)
const PREV_GRACIA_H = 10;      // same margin for an hours item when the boat's hours per day are unknown
const PREVH_TAB = 'Preventivo hechos';
const PREVH_HEADERS = ['ID', 'Creado', 'Regla ID', 'Activo ID', 'Fecha', 'Horómetro', 'Costo (MXN)', 'Nota', 'Por', 'Anulado', 'ID cliente'];
const PREVH_CID_COL = 11;
const PREV_UNIDADES = ['horas', 'dias', 'meses'], PREV_AVISAR = [7, 14, 0];
const PREV_SIN_RITMO_H = 10;   // hours-based item without a known hours-per-day rate: warn when 10 h or less are left
const PREV_RITMO_DIAS = 60;    // hours-per-day rate = hour-meter readings of the last 60 days
const prevNum_ = v => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/[,\s]/g, '')); return isFinite(n) ? n : null; };
const prevR1_ = n => Math.round(n * 10) / 10;
/** Pure: Preventivo rows → [{id, creado, activoId, nombre, cada, unidad 'horas'|'dias'|'meses', avisar (days, 0 = when due), resp, ultimo (hours number | 'yyyy-MM-dd' | ''), activo, por, cid}] */
function prevFromRows_(rows) {
  return (rows || []).filter(r => String(r[0]) !== '').map(r => {
    const un = String(r[5] || '').toLowerCase().trim(), u = PREV_UNIDADES.indexOf(un) >= 0 ? un : 'horas';
    const cada = prevNum_(r[4]), av = r[6] === '' || r[6] === null || r[6] === undefined ? 7 : Number(r[6]);
    const ul = u === 'horas' ? prevNum_(r[8]) : ymd_(r[8]);
    return { id: String(r[0]), creado: actMs_(r[1]), activoId: String(r[2] || ''), nombre: String(r[3] || ''), cada: cada !== null && cada > 0 ? cada : null, unidad: u,
      avisar: PREV_AVISAR.indexOf(av) >= 0 ? av : 7, resp: String(r[7] || '').trim(), ultimo: ul === null || ul === undefined ? '' : ul, activo: notNo_(r[9]), por: String(r[10] || ''), cid: String(r[11] || ''), meses: u === 'horas' && prevNum_(r[12]) > 0 ? prevNum_(r[12]) : null, incluye: String(r[13] || '') };
  });
}
/** Pure: Preventivo hechos rows → [{id, creado, reglaId, activoId, fecha, horometro|null, costo|null, nota, por, anulado, cid}] */
function prevHechosFromRows_(rows) {
  return (rows || []).filter(r => String(r[0]) !== '').map(r => ({ id: String(r[0]), creado: actMs_(r[1]), reglaId: String(r[2] || ''), activoId: String(r[3] || ''), fecha: ymd_(r[4]),
    horometro: prevNum_(r[5]), costo: prevNum_(r[6]), nota: String(r[7] || ''), por: String(r[8] || ''), anulado: yes_(r[9]), cid: String(r[10] || '') }));
}
const prevDias_ = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
/** Pure: 'yyyy-MM-dd' + n months (day clamped to the month's end) */
function prevAddMeses_(ymd, n) {
  const p = String(ymd).split('-').map(Number), y = p[0], m = p[1] - 1 + n, ty = y + Math.floor(m / 12), tm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return new Date(Date.UTC(ty, tm, Math.min(p[2], last))).toISOString().slice(0, 10);
}
/** Pure: engine hours per day of a boat from its hour-meter readings (lecturas [{fecha, s, r}]) of the last PREV_RITMO_DIAS days; null when it can't be known. */
function prevRitmo_(lecturas, today) {
  const d0 = ymdAdd_(today, -PREV_RITMO_DIAS), pts = [];
  (lecturas || []).forEach(x => { if (!x.fecha || x.fecha < d0 || x.fecha > today) return; [x.s, x.r].forEach(v => { if (v !== null && v !== undefined && isFinite(v)) pts.push({ f: x.fecha, v: Number(v) }); }); });
  if (pts.length < 2) return null;
  pts.sort((a, b) => a.f.localeCompare(b.f) || a.v - b.v);
  const dias = Math.max(1, prevDias_(pts[0].f, today)), h = pts[pts.length - 1].v - pts[0].v;
  return h > 0 ? h / dias : null;
}
/** Pure (round 130): tour hours of a boat since `desde` (for boats without hour meter, or a service logged without its reading). turs = {first: first day with data, list: [{f, h}]}. Days before the first day with data count at the known rate. → {h, ritmo} | null */
function prevHorasTour_(turs, desde, today) {
  if (!turs || !turs.first || !desde || desde > today) return null;
  const d0 = desde > turs.first ? desde : turs.first, dias = Math.max(1, prevDias_(d0, today)), h = turs.list.filter(x => x.f > d0 && x.f <= today).reduce((a, x) => a + x.h, 0);
  const rFrom = ymdAdd_(today, -PREV_RITMO_DIAS) > turs.first ? ymdAdd_(today, -PREV_RITMO_DIAS) : turs.first;
  const ritmo = turs.list.filter(x => x.f > rFrom && x.f <= today).reduce((a, x) => a + x.h, 0) / Math.max(1, prevDias_(rFrom, today));
  return { h: prevR1_(desde < turs.first ? h * prevDias_(desde, today) / dias : h), ritmo: ritmo > 0 ? ritmo : null };
}
const PREV_SEV_ = { sindato: -1, ok: 0, pronto: 1, toca: 2, vencido: 3 };
/**
 * Pure: state of one preventive item. hechos = all hechos (any rule); horas = current hour meter of the boat (null = unknown); ritmo = hours/day (null = unknown); turs = tour hours (prevHorasTour_).
 * Base = latest service done (its hour meter / date), else the rule's "Último".
 * estado: 'sindato' (no base) | 'ok' | 'pronto' (within `avisar`; 0 = no early warning) | 'toca' (due, PREV_GRACIA days to do it) | 'vencido' (those days passed).
 * dias = days until due (negative = passed). pct = how much of the interval is used (the bar). Hours items: faltan = hours left (aprox = from tours);
 * with `meses` whichever comes first wins and via = 'f' (then next / dias are the date).
 */
function prevEstado_(rule, hechos, horas, ritmo, today, turs) {
  const hs = (hechos || []).filter(h => h.reglaId === rule.id && !h.anulado).sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || b.creado - a.creado);
  const ult = hs[0] || null, out = { estado: 'sindato', base: null, next: null, faltan: null, eta: '', dias: null, pct: null, ultFecha: ult ? ult.fecha : '',
    hechos: hs.slice(0, 20).map(h => ({ id: h.id, cid: h.cid || '', fecha: h.fecha, horometro: h.horometro, costo: h.costo, nota: h.nota, por: h.por })) };
  if (!rule.cada) return out;
  const pc = x => Math.max(0, Math.min(100, Math.round(x * 100)));
  const porFecha = (o, db, next) => {
    o.base = db; o.next = next; o.dias = prevDias_(today, next); o.pct = pc(prevDias_(db, today) / Math.max(1, prevDias_(db, next)));
    o.estado = o.dias < -PREV_GRACIA ? 'vencido' : o.dias <= 0 ? 'toca' : o.dias <= rule.avisar ? 'pronto' : 'ok';
    return o;
  };
  if (rule.unidad === 'horas') {
    const hb = ult && ult.horometro !== null ? ult.horometro : (rule.ultimo === '' ? null : Number(rule.ultimo));
    if (hb !== null && isFinite(hb)) { out.base = hb; out.next = prevR1_(hb + rule.cada); out.estado = 'ok'; if (horas !== null && horas !== undefined) out.faltan = prevR1_(out.next - horas); }
    if (out.faltan === null && ult && ult.fecha) { const e = prevHorasTour_(turs, ult.fecha, today); if (e) { out.faltan = prevR1_(rule.cada - e.h); ritmo = e.ritmo; out.aprox = true; } }
    if (out.faltan !== null) {
      out.pct = pc((rule.cada - out.faltan) / rule.cada);
      if (ritmo > 0) { out.dias = out.faltan > 0 ? Math.ceil(out.faltan / ritmo) : -Math.floor(-out.faltan / ritmo) || 0; if (out.faltan > 0) out.eta = ymdAdd_(today, out.dias); }
      out.estado = out.faltan <= 0 ? ((ritmo > 0 ? out.dias < -PREV_GRACIA : -out.faltan > PREV_GRACIA_H) ? 'vencido' : 'toca') : rule.avisar === 0 ? 'ok' : (out.eta ? out.dias <= rule.avisar : out.faltan <= PREV_SIN_RITMO_H) ? 'pronto' : 'ok';
    }
    if (rule.meses && ult && ult.fecha) { // whichever comes first
      const f = porFecha({}, ult.fecha, prevAddMeses_(ult.fecha, Math.round(rule.meses))), d = PREV_SEV_[f.estado] - PREV_SEV_[out.estado];
      if (d > 0 || (d === 0 && (out.pct === null || f.pct > out.pct))) return Object.assign(out, f, { via: 'f', eta: '' });
    }
    return out;
  }
  const db = ult ? ult.fecha : rule.ultimo; if (!db) return out;
  return porFecha(out, db, rule.unidad === 'dias' ? ymdAdd_(db, Math.round(rule.cada)) : prevAddMeses_(db, Math.round(rule.cada)));
}
/** Pure: bell text "Servicio de motor · Huracán: faltan 8 h" */
function prevAvisoTexto_(p) {
  const n = String(p.nombre || '') + ' · ' + String(p.boat || '') + ': ', h = x => (Math.round(x * 10) / 10).toLocaleString('en-US');
  if (p.estado === 'toca') { const q = p.dias === null || p.dias === undefined ? null : PREV_GRACIA + p.dias; return n + 'ya toca' + (q === null ? '' : q <= 0 ? ' · último día' : ' · ' + (q === 1 ? 'queda 1 día' : 'quedan ' + q + ' días')); }
  if (p.unidad === 'horas' && p.via !== 'f') return n + (p.faltan <= 0 ? 'se pasó por ' + (p.next === null ? '≈ ' : '') + h(-p.faltan) + ' h' + (p.next === null ? '' : ' (tocaba a ' + h(p.next) + ' h)') : 'faltan ' + h(p.faltan) + ' h');
  return n + (p.dias < 0 ? 'venció hace ' + (-p.dias) + (p.dias === -1 ? ' día' : ' días') : p.dias === 0 ? 'toca hoy' : 'en ' + p.dias + (p.dias === 1 ? ' día' : ' días'));
}
/** Pure (round 130): bell entries: one per boat and responsable when there are several, so the list never fills the bell */
function prevAgrupa_(prox) {
  const by = {}, out = [];
  (prox || []).forEach(p => { const k = p.aid + '|' + (p.respOk ? p.resp : ''); (by[k] = by[k] || []).push(p); });
  Object.keys(by).forEach(k => {
    const l = by[k]; if (l.length === 1) { out.push(l[0]); return; }
    const v = l.filter(x => x.estado === 'vencido').length;
    out.push(Object.assign({}, l[0], { rid: '', texto: l[0].boat + ': ' + l.length + ' mantenimientos por hacer' + (v ? ' · ' + v + (v === 1 ? ' vencido' : ' vencidos') : '') }));
  });
  return out;
}
/** Pure: matches a stored responsable with the active users (accents / case ignored) → canonical name or '' */
function prevResp_(resp, usuarios) {
  const k = gasNorm_(resp); if (!k) return '';
  return (usuarios || []).find(n => gasNorm_(n) === k) || '';
}
/**
 * Pure: preventive items per asset + the upcoming list. assets = summaries of mantResumen_ (with `lecturasAll` oldest first and `horas`), rules / hechos parsed, usuarios = active user names.
 * → {porActivo: {assetId: [item]}, proximos: [{aid, rid, nombre, boat, unidad, estado, next, faltan, eta, dias, resp, respOk, texto}]}
 */
function prevPlan_(assets, rules, hechos, usuarios, today) {
  const por = {}, prox = [];
  (assets || []).forEach(a => {
    const ritmo = prevRitmo_(a.lecturasAll || [], today);
    por[a.id] = (rules || []).filter(r => r.activo && r.activoId === a.id).sort((x, y) => x.creado - y.creado).map(r => {
      const st = prevEstado_(r, hechos, a.horas, ritmo, today, a.turs), rc = prevResp_(r.resp, usuarios);
      const it = Object.assign({ id: r.id, cid: r.cid, nombre: r.nombre, cada: r.cada, unidad: r.unidad, avisar: r.avisar, resp: rc || r.resp, respOk: !!rc, ultimo: r.ultimo, meses: r.meses, incluye: r.incluye }, st);
      if (PREV_SEV_[st.estado] > 0) {
        const x = { aid: a.id, rid: r.id, nombre: r.nombre, boat: a.nombre, unidad: r.unidad, estado: st.estado, next: st.next, faltan: st.faltan, eta: st.eta, dias: st.dias, via: st.via, resp: it.resp, respOk: it.respOk };
        x.texto = prevAvisoTexto_(x); prox.push(x);
      }
      return it;
    });
  });
  const ord = x => (3 - PREV_SEV_[x.estado]) * 100000 + (x.dias === null ? 0 : x.dias);
  prox.sort((a, b) => ord(a) - ord(b) || a.boat.localeCompare(b.boat));
  return { porActivo: por, proximos: prox };
}
/** Pure: preventive service costs per asset (hechos with a cost, not annulled) → {assetId: [{d, v}]} for mantResumen_'s totals */
function prevCostos_(hechos) {
  const out = {}; (hechos || []).forEach(h => { if (h.anulado || !(h.costo > 0) || !h.fecha) return; (out[h.activoId] = out[h.activoId] || []).push({ d: h.fecha, v: h.costo }); });
  return out;
}
/** Pure: validated payload of savePreventivo. usuarios = active names; isBoat = the asset is boat-like (only boats may count engine hours). */
function normPreventivo_(p, usuarios, isBoat) {
  p = p || {};
  const nombre = clean_(p.nombre, 80); if (!nombre) throw new Error('Escribe qué hay que hacer');
  const cada = prevNum_(p.cada); if (!(cada > 0)) throw new Error('«Cada» debe ser un número mayor que 0');
  const unidad = String(p.unidad || '').toLowerCase().trim(); if (PREV_UNIDADES.indexOf(unidad) < 0) throw new Error('Unidad inválida');
  if (unidad === 'horas' && !isBoat) throw new Error('Solo los barcos cuentan horas de motor');
  const avisar = Number(p.avisar); if (PREV_AVISAR.indexOf(avisar) < 0) throw new Error('Aviso inválido');
  let resp = String(p.responsable || '').trim();
  if (resp) { const rc = prevResp_(resp, usuarios); if (!rc) throw new Error('No hay un usuario activo llamado «' + resp + '»'); resp = rc; }
  let ultimo = '';
  if (p.ultimo !== '' && p.ultimo !== null && p.ultimo !== undefined) {
    if (unidad === 'horas') { const n = prevNum_(p.ultimo); if (n === null || n < 0) throw new Error('El último servicio debe ser un número de horas'); ultimo = n; }
    else { ultimo = validYmd_(p.ultimo); if (!ultimo) throw new Error('Fecha inválida'); }
  }
  const out = { nombre: nombre, cada: cada, unidad: unidad, avisar: avisar, resp: resp, ultimo: ultimo };
  if (p.meses !== undefined) { const m = prevNum_(p.meses); if (m !== null && !(m > 0)) throw new Error('Los meses deben ser un número mayor que 0'); out.meses = unidad === 'horas' ? m : null; }
  if (p.incluye !== undefined) out.incluye = clean_(p.incluye, 400);
  return out;
}
function prevEnsureTabs_(ss) {
  const f1 = !sheetByName_(ss, PREV_TAB), t = sheet_(ss, PREV_TAB, PREV_HEADERS);
  if (!f1) for (let c = 13; c <= PREV_HEADERS.length; c++) if (t.getMaxColumns() < c || t.getRange(1, c).getValue() !== PREV_HEADERS[c - 1]) t.getRange(1, c).setValue(PREV_HEADERS[c - 1]).setFontWeight('bold'); // round 130
  if (f1) { try { t.getRange(2, 9, Math.max(t.getMaxRows() - 1, 1), 1).setNumberFormat('@'); } catch (e) {} } // Último stays text (hours or 'yyyy-MM-dd')
  const f2 = !sheetByName_(ss, PREVH_TAB), h = sheet_(ss, PREVH_TAB, PREVH_HEADERS);
  if (f2) { try { h.getRange(2, 5, Math.max(h.getMaxRows() - 1, 1), 1).setNumberFormat('@'); } catch (e) {} }
  return { t: t, h: h };
}
/** Reads both tabs if they exist (never creates them) */
function prevRead_(ss) {
  return { rules: tabHas_(ss, PREV_TAB) ? prevFromRows_(readTab_(ss, PREV_TAB, PREV_HEADERS)) : [], hechos: tabHas_(ss, PREVH_TAB) ? prevHechosFromRows_(readTab_(ss, PREVH_TAB, PREVH_HEADERS)) : [] };
}
const prevUsuarios_ = ss => usersFromRows_(usersRows_(ss, false)).filter(x => x.activo).map(x => x.nombre);
/** Perm "activos" (queued, cid): adds or edits one preventive item of an asset (p.id = edit). */
function savePreventivo(pin, p) {
  const u = auth_(pin, 'activos'); p = p || {};
  const cid = cidOf_(p.cid);
  return withLock_(() => {
    const ss = ss_(), a = actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)).find(x => x.id === String(p.activoId || ''));
    if (!a) throw new Error('No encontré el activo');
    const f = normPreventivo_(p, prevUsuarios_(ss), MANT_BOAT_TIPOS.indexOf(a.tipo) >= 0), t = prevEnsureTabs_(ss).t;
    const vals = [a.id, f.nombre, f.cada, f.unidad, f.avisar, f.resp, f.ultimo === '' ? '' : String(f.ultimo)];
    if (p.id) {
      const r = cidRow_(t, 1, String(p.id)); if (!r) throw new Error('No encontré el mantenimiento preventivo');
      t.getRange(r, 3, 1, 7).setValues([vals]);
      if (f.meses !== undefined) t.getRange(r, 13).setValue(f.meses === null ? '' : f.meses);
      if (f.incluye !== undefined) t.getRange(r, 14).setValue(f.incluye);
      bumpDataVer_(); return { ok: true, id: String(p.id) };
    }
    const r0 = cid ? cidRow_(t, PREV_CID_COL, cid) : 0; if (r0) return { ok: true, id: String(t.getRange(r0, 1).getValue()), dup: true };
    const now = new Date(), id = 'PV' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5);
    t.appendRow([id, now].concat(vals).concat(['sí', u.nombre, cid, f.meses || '', f.incluye || '']));
    bumpDataVer_(); return { ok: true, id: id };
  });
}
/** Perm "activos" (queued): removes a preventive item from its asset (Activo = no; its services done stay). Twice = no-op. */
function quitarPreventivo(pin, id) {
  auth_(pin, 'activos');
  return withLock_(() => {
    const ss = ss_(); if (!tabHas_(ss, PREV_TAB)) throw new Error('No encontré el mantenimiento preventivo');
    const t = sheet_(ss, PREV_TAB, PREV_HEADERS), r = cidRow_(t, 1, String(id || '')); if (!r) throw new Error('No encontré el mantenimiento preventivo');
    if (!notNo_(t.getRange(r, 10).getValue())) return { ok: true, dup: true };
    t.getRange(r, 10).setValue('no');
    bumpDataVer_(); return { ok: true };
  });
}
/** Perm "activos" (queued, cid): a preventive service done {reglaId, fecha, horometro (required for engine-hours items), costo?, nota?}. The next one counts from it. */
function hechoPreventivo(pin, p) {
  const u = auth_(pin, 'activos'); p = p || {};
  const cid = cidOf_(p.cid), fecha = validYmd_(p.fecha) || today_(), costo = costoNum_(p.costo), nota = clean_(p.nota, 300);
  if (fecha > today_()) throw new Error('La fecha no puede ser futura');
  return withLock_(() => {
    const ss = ss_(), rule = prevRead_(ss).rules.find(r => r.id === String(p.reglaId || ''));
    if (!rule || !rule.activo) throw new Error('No encontré el mantenimiento preventivo');
    const hm = prevNum_(p.horometro);
    if (rule.unidad === 'horas' && (hm === null || hm < 0) && !(hm === null && (p.sinHm || rule.meses))) throw new Error('Falta el horómetro');
    const h = prevEnsureTabs_(ss).h, r0 = cid ? cidRow_(h, PREVH_CID_COL, cid) : 0;
    if (r0) return { ok: true, id: String(h.getRange(r0, 1).getValue()), dup: true };
    const now = new Date(), id = 'PH' + now.getTime().toString(36) + Math.random().toString(36).slice(2, 5);
    h.appendRow([id, now, rule.id, rule.activoId, fecha, hm === null ? '' : hm, costo === null ? '' : costo, nota, u.nombre, '', cid]);
    bumpDataVer_(); return { ok: true, id: id };
  });
}
/** getData (shared part, cached under DATA_VER + day): upcoming preventive items with their bell text; null when there is no plan yet. Cheap: no Compras, no income. */
/** Round 130: undo of a service marked by mistake (p.cid or p.id): the row stays, annulled. */
function deshacerPreventivo(pin, p) {
  auth_(pin, 'activos'); p = p || {};
  return withLock_(() => {
    const h = prevEnsureTabs_(ss_()).h, r = p.cid ? cidRow_(h, PREVH_CID_COL, String(p.cid)) : cidRow_(h, 1, String(p.id || ''));
    if (!r) throw new Error('No encontré ese servicio');
    h.getRange(r, 10).setValue('sí');
    bumpDataVer_(); return { ok: true };
  });
}
function prevAvisosShared_(ss, today) {
  if (!tabHas_(ss, PREV_TAB)) return null;
  const pr = prevRead_(ss); if (!pr.rules.some(r => r.activo)) return [];
  const r = actRead_(ss), M = null;
  const tms = v => v && typeof v.getTime === 'function' ? v.getTime() : (Date.parse(v) || 0);
  const sal = horometroPuntoSal_(readTab_(ss, 'Salidas', SAL_HEADERS).filter(x => x[0] !== '').map(x => ({ av: String(x[0]), fecha: fmtDate_(x[6], 'yyyy-MM-dd'), hora: fmtDate_(x[6], 'HH:mm'), item: String(x[2] || ''), t: tms(x[6]), hm: x[SAL_HM] ? horometroFromText_(x[SAL_HM]) : [],
    dur: salDur_(x), names: salBoatNames_(x[20], x[SAL_BOATS], null) })));
  const res = mantResumen_({ assets: r.assets.filter(a => a.activo), corr: r.corr, compras: [], items: [], salidas: sal, today: today, prev: pr.rules, prevH: pr.hechos, usuarios: prevUsuarios_(ss) });
  return prevAgrupa_(res.proximos);
}
/** Round 101 seed (guard MIG_R101_PREV, from rebuildPrep_): every active boat (velero / catamarán / pontón / hobie) gets "Servicio de motor" every 100 engine hours, warning 1 week before, responsable Jesús (if active). Last service left empty (filled on each boat's page). */
function migratePreventivoSeed20261218_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R101_PREV') === '1') return { skipped: true };
  if (!tabHas_(ss, ACT_TAB)) return { waiting: true };
  const assets = actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)).filter(a => a.activo && MANT_BOAT_TIPOS.indexOf(a.tipo) >= 0);
  if (!assets.length) return { waiting: true };
  const t = prevEnsureTabs_(ss).t, have = {};
  prevFromRows_(readTab_(ss, PREV_TAB, PREV_HEADERS)).forEach(r => { if (r.activo && gasNorm_(r.nombre) === 'servicio de motor') have[r.activoId] = true; });
  const resp = prevResp_('Jesus', prevUsuarios_(ss)), now = new Date(), rows = [];
  assets.filter(a => !have[a.id]).forEach((a, i) => rows.push(['PV' + now.getTime().toString(36) + i.toString(36) + Math.random().toString(36).slice(2, 4), now, a.id, 'Servicio de motor', 100, 'horas', 7, resp, '', 'sí', 'Round 101', 'seed-r101-' + a.id]));
  if (rows.length) t.getRange(t.getLastRow() + 1, 1, rows.length, PREV_HEADERS.length).setValues(rows);
  props.setProperty('MIG_R101_PREV', '1');
  return { added: rows.length };
}

// ---------------- Round 130: the preventive plan of 21 Dec 2026 (PDF of the owner), one rule per task and boat ----------------
const PLAN_R130_ = {
  ponton: [
    ['Limpieza de viniles', 7, 'dias', null, 'Limpieza ligera en el agua para que no se forme moho, idealmente 2 veces por semana. Poco cloro, para que no termine en la laguna.'],
    ['Limpieza de flotadores', 7, 'dias', null, 'Limpiar los flotadores de aluminio dentro de la laguna, para que no acumulen verdín.'],
    ['Lavado a presión de pisos', 15, 'dias', null, 'Todo el piso del pontón.'],
    ['Lavado y UV de toldos', 3, 'meses', null, 'Retirar los toldos, lavarlos y, ya secos, aplicar 303 Fabric Guard en dos capas delgadas.'],
    ['Tornillería oxidada', 6, 'meses', null, 'Revisar y reemplazar los tornillos oxidados, incluidos los del motor.'],
    ['Remolque', 6, 'meses', null, 'Llantas, baleros y camas.'],
    ['Engrase del motor', 100, 'horas', 6, 'Bisagras, soporte de giro, mecanismo de inclinación y dirección.']],
  vela: [
    ['Jarcia completa', 1, 'meses', null, 'Toda la jarcia, incluida la parte alta: terminales del tope, crucetas y pasadores. En catamaranes se sube a alguien al mástil; en monocascos se baja el mástil. Repetir después de un norte o vientos fuertes.'],
    ['Velas y trampolines', 1, 'meses', null, 'Revisar costuras y que nada se esté rompiendo.'],
    ['Timones y orza', 1, 'meses', null, 'Revisar pernos y bisagras, y que no tengan juego.'],
    ['Poleas, mordazas y winches', 1, 'meses', null, 'Enjuagar y lubricar, para que el sarro no los trabe.'],
    ['Lavado y UV de velas', 4, 'meses', null, 'Retirar las velas, lavarlas y, ya secas, aplicar 303 Fabric Guard en dos capas delgadas. Cuando no se usen, dejarlas cubiertas.'],
    ['Tornillería oxidada', 6, 'meses', null, 'Revisar y reemplazar los tornillos oxidados, incluidos los del motor.'],
    ['Remolque', 6, 'meses', null, 'Llantas, baleros y camas.'],
    ['Engrase del motor', 100, 'horas', 6, 'Bisagras, soporte de giro, mecanismo de inclinación y dirección.']],
  baloo: [
    ['Servicio de motor', 6, 'meses', null, 'Servicio completo, con revisión del aceite, el impulsor de la bomba de agua y la gasolina del carburador. El plan dice 50 horas o 6 meses, lo que llegue primero.'],
    ['Engrase del motor', 6, 'meses', null, 'Bisagras, soporte de giro, mecanismo de inclinación y dirección.']]
};
const PLAN_R130_MOTOR_ = { chico: 'Servicio completo, con revisión del aceite, el impulsor de la bomba de agua y la gasolina del carburador.', ponton: 'Servicio completo. Al sacar el pontón: drenar los tanques y limpieza profunda de viniles.', grande: 'Servicio completo del motor.' };
/** Pure: what to add / change. assets, rules parsed → {add: [[activoId, nombre, cada, unidad, meses|'', incluye]], motor: [{id, cada, meses, incluye}]}. Never touches a task that already exists, nor a motor rule somebody changed. */
function planPreventivoR130_(assets, rules) {
  const add = [], motor = [], act = rules.filter(r => r.activo);
  assets.filter(a => a.activo).forEach(a => {
    const k = gasNorm_(a.nombre), mias = act.filter(r => r.activoId === a.id), fuera = /ramona|katana/.test(k);
    const l = fuera ? null : a.tipo === 'ponton' ? 'ponton' : a.tipo === 'velero' || a.tipo === 'hobie' || a.tipo === 'catamaran' ? 'vela' : /^(baloo|balu)$/.test(k) ? 'baloo' : null; // La Ramona and Katana are not in the owner's plan: they keep only what they had
    if (!l) return;
    PLAN_R130_[l].forEach(t => { if (!mias.some(r => gasNorm_(r.nombre) === gasNorm_(t[0]))) add.push([a.id, t[0], t[1], t[2], t[3] || '', t[4]]); });
    if (l === 'baloo') return;
    const m = mias.find(r => gasNorm_(r.nombre) === 'servicio de motor' && r.unidad === 'horas' && r.cada === 100); if (!m) return;
    const chico = a.tipo === 'hobie' || /tiamat|barracuda/.test(k);
    motor.push({ id: m.id, cada: chico ? 50 : 100, meses: chico ? 6 : null, incluye: PLAN_R130_MOTOR_[chico ? 'chico' : l === 'ponton' ? 'ponton' : 'grande'] });
  });
  return { add: add, motor: motor };
}
/** One-time (guard MIG_R130_PLAN, after the round 101 seed). */
function migratePreventivoR130_(ss) {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('MIG_R130_PLAN') === '1') return { skipped: true };
  if (props.getProperty('MIG_R101_PREV') !== '1' || !tabHas_(ss, ACT_TAB)) return { waiting: true };
  const t = prevEnsureTabs_(ss).t, rules = prevFromRows_(readTab_(ss, PREV_TAB, PREV_HEADERS));
  const plan = planPreventivoR130_(actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)), rules), resp = prevResp_('Jesus', prevUsuarios_(ss)), now = new Date();
  plan.motor.forEach(m => { const r = cidRow_(t, 1, m.id); if (!r) return; t.getRange(r, 5).setValue(m.cada); t.getRange(r, 13, 1, 2).setValues([[m.meses || '', m.incluye]]); });
  const rows = plan.add.map((x, i) => ['PV130' + now.getTime().toString(36) + i.toString(36), now, x[0], x[1], x[2], x[3], x[3] === 'horas' ? 7 : 0, resp, '', 'sí', 'Plan 21 dic', 'r130-' + x[0] + '-' + gasNorm_(x[1]).replace(/\W+/g, '-'), x[4], x[5]]);
  if (rows.length) t.getRange(t.getLastRow() + 1, 1, rows.length, PREV_HEADERS.length).setValues(rows);
  props.setProperty('MIG_R130_PLAN', '1');
  bumpDataVer_();
  return { added: rows.length, motor: plan.motor.length };
}

// ---------------- Round 134: inventory of each boat ----------------
// Inventario activos = one row per thing on the boat (Cantidad = what must be there; Hay = what the last review found, '' = complete). Inventario revisiones = append-only log of the reviews. Nothing is deleted (Activo = no).
const INVA_TAB = 'Inventario activos';
const INVA_HEADERS = ['ID', 'Creado', 'Activo ID', 'Grupo', 'Nombre', 'Cantidad', 'Hay', 'Foto', 'Miniatura', 'Activo', 'Por', 'ID cliente'];
const INVR_TAB = 'Inventario revisiones';
const INVR_HEADERS = ['ID', 'Fecha', 'Activo ID', 'Por', 'Faltan', 'Detalle JSON', 'ID cliente'];
const INV_GRUPOS = ['Seguridad', 'Navegación', 'A bordo', 'Otro'];
const INV_MAX_MINI = 20000; // characters of the thumbnail data URL
/** Pure: rows → [{id, activoId, grupo, nombre, cant, hay, falta, url, mini, activo, cid}] */
function invFromRows_(rows) {
  return (rows || []).filter(r => String(r[0]) !== '').map(r => {
    const cant = Number(r[5]) > 0 ? Number(r[5]) : 1, hay = r[6] === '' || r[6] === null || r[6] === undefined ? cant : Math.max(0, Number(r[6]) || 0);
    return { id: String(r[0]), activoId: String(r[2] || ''), grupo: INV_GRUPOS.indexOf(String(r[3])) >= 0 ? String(r[3]) : 'Otro', nombre: String(r[4] || ''), cant: cant, hay: hay, falta: Math.max(0, cant - hay), url: String(r[7] || ''), mini: String(r[8] || ''), activo: notNo_(r[9]), cid: String(r[11] || '') };
  });
}
/** Pure: per asset {n, faltan: [{nombre, n}], fecha, por} (fecha / por = last review) */
function invResumen_(items, revRows) {
  const out = {}, g = id => out[id] || (out[id] = { n: 0, faltan: [], fecha: '', por: '' });
  (items || []).forEach(x => { if (!x.activo) return; const o = g(x.activoId); o.n++; if (x.falta) o.faltan.push({ nombre: x.nombre, n: x.falta }); });
  (revRows || []).forEach(r => { if (String(r[0]) === '') return; const o = g(String(r[2] || '')), f = fmtDate_(r[1], 'yyyy-MM-dd'); if (f >= o.fecha) { o.fecha = f; o.por = String(r[3] || ''); } });
  return out;
}
/** Pure: validated item */
function normInventario_(p) {
  p = p || {};
  const nombre = clean_(p.nombre, 80), activoId = String(p.activoId || '').trim(), n = String(p.cantidad === undefined ? '' : p.cantidad).trim() === '' ? 1 : Number(p.cantidad);
  if (!activoId) throw new Error('Falta el barco'); if (!nombre) throw new Error('Escribe qué es');
  if (!(n >= 1) || n > 10000 || Math.floor(n) !== n) throw new Error('La cantidad debe ser un número entero');
  return { id: String(p.id || ''), activoId: activoId, nombre: nombre, cantidad: n, grupo: INV_GRUPOS.indexOf(p.grupo) >= 0 ? p.grupo : 'Otro' };
}
const invMini_ = s => /^data:image\/(jpeg|png|webp);base64,/.test(String(s || '')) && String(s).length <= INV_MAX_MINI ? String(s) : '';
function invTab_(ss) { return sheet_(ss, INVA_TAB, INVA_HEADERS); }
/** Perm "activos": things on ONE boat (thumbnails included) + its last review */
function getInventario(pin, activoId, opts) {
  auth_(pin, 'activos'); const id = String(activoId || '');
  return repCached_('inv', [id], opts, () => {
    const ss = ss_(), its = tabHas_(ss, INVA_TAB) ? invFromRows_(readTab_(ss, INVA_TAB, INVA_HEADERS)).filter(x => x.activoId === id) : [];
    const r = invResumen_(its, tabHas_(ss, INVR_TAB) ? readTab_(ss, INVR_TAB, INVR_HEADERS) : [])[id] || { fecha: '', por: '' };
    return { ok: true, activoId: id, grupos: INV_GRUPOS, fecha: r.fecha, por: r.por, items: its.filter(x => x.activo).map(x => { const d = actDriveId_(x.url); return { id: x.id, cid: x.cid, grupo: x.grupo, nombre: x.nombre, cant: x.cant, hay: x.hay, falta: x.falta, foto: d ? x.id + '~' + d.slice(-8) : '', mini: x.mini }; }) };
  });
}
/** Perm "activos" (queued, cid): adds or edits (p.id) one thing. A new Cantidad or p.completo clears what was missing. img = photo (data URL), mini = its thumbnail; a Drive error never loses the item. */
function saveInventario(pin, p) {
  const u = auth_(pin, 'activos'), f = normInventario_(p), cid = cidOf_(p.cid), mini = invMini_(p.mini);
  const parsed = p.img ? parseArchivo_(p.img) : null; if (parsed && parsed.ext === 'pdf') throw new Error('Debe ser una foto');
  return withLock_(() => {
    const ss = ss_(), a = actFromRows_(readTab_(ss, ACT_TAB, ACT_HEADERS)).find(x => x.id === f.activoId); if (!a) throw new Error('No encontré el activo');
    const t = invTab_(ss); let r = f.id ? cidRow_(t, 1, f.id) : 0, id = f.id;
    if (f.id && !r) throw new Error('No encontré esto en el inventario');
    if (!r) { const r0 = cidRow_(t, 12, cid); if (r0) return { ok: true, id: String(t.getRange(r0, 1).getValue()), dup: true }; id = 'IN' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5); }
    let url = ''; if (parsed) { try { url = actSaveFile_(parsed, actArchivoNombre_(a.nombre, 'inventario_' + f.nombre, id, parsed.ext)); } catch (e) { logError_(ss, 'foto inventario', e, id); } }
    if (!r) t.appendRow([id, new Date(), f.activoId, f.grupo, f.nombre, f.cantidad, '', url, url ? mini : '', 'sí', u.nombre, cid]);
    else {
      const antes = Number(t.getRange(r, 6).getValue()) || 1;
      t.getRange(r, 4, 1, 3).setValues([[f.grupo, f.nombre, f.cantidad]]);
      if (p.completo || antes !== f.cantidad) t.getRange(r, 7).setValue('');
      if (url) t.getRange(r, 8, 1, 2).setValues([[url, mini]]);
    }
    bumpDataVer_(); return { ok: true, id: id };
  });
}
/** Perm "activos" (queued): takes a thing off the list (Activo = no). Twice = no-op. */
function quitarInventario(pin, id) {
  auth_(pin, 'activos');
  return withLock_(() => {
    const t = invTab_(ss_()), r = cidRow_(t, 1, String(id || '')); if (!r) throw new Error('No encontré esto en el inventario');
    t.getRange(r, 10).setValue('no'); bumpDataVer_(); return { ok: true };
  });
}
/** Perm "activos" (queued, cid): a full check. items = [{id, hay}]; hay below Cantidad = missing (warning on the boat), otherwise complete. One log row. */
function revisarInventario(pin, p) {
  const u = auth_(pin, 'activos'); p = p || {}; const cid = cidOf_(p.cid), aid = String(p.activoId || ''), m = {};
  (Array.isArray(p.items) ? p.items : []).forEach(x => { const n = Number(x && x.hay); if (x && x.id && n >= 0) m[String(x.id)] = Math.floor(n); });
  if (!aid || !Object.keys(m).length) throw new Error('No hay nada que revisar');
  return withLock_(() => {
    const ss = ss_(), log = sheet_(ss, INVR_TAB, INVR_HEADERS); if (cidRow_(log, 7, cid)) return { ok: true, dup: true };
    const t = invTab_(ss), det = []; let faltan = 0;
    const rows = readTab_(ss, INVA_TAB, INVA_HEADERS);
    rows.forEach((r, i) => {
      const x = invFromRows_([r])[0]; if (!x || x.activoId !== aid || !x.activo || m[x.id] === undefined) return;
      const hay = m[x.id], v = hay < x.cant ? hay : ''; if (v !== '') faltan += x.cant - hay;
      if (String(r[6]) !== String(v)) t.getRange(i + 2, 7).setValue(v);
      det.push([x.nombre, x.cant, Math.min(hay, x.cant)]);
    });
    log.appendRow(['IR' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), new Date(), aid, u.nombre, faltan, JSON.stringify(det).slice(0, 45000), cid]);
    bumpDataVer_(); return { ok: true, faltan: faltan };
  });
}
function invFoto_(ss, id) {
  const x = (tabHas_(ss, INVA_TAB) ? invFromRows_(readTab_(ss, INVA_TAB, INVA_HEADERS)) : []).find(z => z.id === id), fid = x && actDriveId_(x.url);
  if (!fid) throw new Error('No tiene foto');
  let f; try { f = DriveApp.getFileById(fid); } catch (e) { throw new Error('No pude abrir la foto'); }
  const b = f.getBlob(); return { ok: true, name: f.getName(), mime: b.getContentType() || 'image/jpeg', b64: Utilities.base64Encode(b.getBytes()) };
}

// ---------------- Round 134: numbers of each asset per month ----------------
/**
 * Pure. inp: {assets (active), mes 'yyyy-MM' | 'yyyy' (Round 135: the whole year), today, deps [{fecha, activas, sg, dur, neto, gasMxn, gasL, names, res [{name, n}], hm}], rate(barco, fecha) → L/h, mant [{id, d, v}]}
 * A departure with several boats is split by the people on each boat (Round 89); its gasoline by each boat's own L/h. Days after today are not counted.
 * Round 135 (owner): gastos = maintenance ONLY (never the cost of its tours); efic = ingreso ÷ gastos, null without maintenance.
 * → {assetId: {ingreso, gastos, mant, efic, tours, pax, paxProm, horas, motor (null = no readings), gasMxn, gasL, gasLh}} (boats) | {mant} (the rest)
 */
function actStats_(inp) {
  const out = {}, enPer = d => String(d).slice(0, String(inp.mes).length) === inp.mes, r2 = n => Math.round(n * 100) / 100, r1 = n => Math.round(n * 10) / 10, boats = (inp.assets || []).filter(a => MANT_BOAT_TIPOS.indexOf(a.tipo) >= 0);
  (inp.assets || []).forEach(a => { out[a.id] = { mant: 0 }; });
  boats.forEach(a => { Object.assign(out[a.id], { ingreso: 0, gastos: 0, tours: 0, pax: 0, horas: 0, motor: null, gasMxn: 0, gasL: 0 }); });
  (inp.mant || []).forEach(m => { if (out[m.id] && enPer(m.d) && m.d <= inp.today) out[m.id].mant += m.v; });
  (inp.deps || []).forEach(s => {
    if (!enPer(s.fecha) || s.fecha > inp.today || s.sg) return;
    const hit = boats.filter(a => (s.names || []).some(n => mantCoincide_(a, n)));
    (s.hm || []).forEach(x => { const a = boats.find(b => mantCoincide_(b, x.barco)); if (a && x.s !== null && x.r !== null && x.r >= x.s && x.r - x.s <= (s.dur || 3) + 3) out[a.id].motor = (out[a.id].motor || 0) + (x.r - x.s); });
    if (!hit.length) return;
    const pax = hit.map(a => (s.res || []).reduce((t, r) => t + (r && mantCoincide_(a, r.name) ? Number(r.n) || 0 : 0), 0)), sh = boatShares_(pax);
    const gsh = boatShares_(hit.map((a, i) => sh[i] > 0 || !pax.some(x => x > 0) ? Number(inp.rate ? inp.rate(a.barco || a.nombre, s.fecha) : 0) || 0 : 0));
    hit.forEach((a, i) => {
      const o = out[a.id], g = (Number(s.gasMxn) || 0) * gsh[i];
      o.ingreso += (Number(s.neto) || 0) * sh[i]; o.gasMxn += g; o.gasL += (Number(s.gasL) || 0) * gsh[i];
      if (Number(s.activas) > 0) { o.tours++; o.pax += pax.some(x => x > 0) ? pax[i] : 0; o.horas += Number(s.dur) || 0; }
    });
  });
  boats.forEach(a => {
    const o = out[a.id]; o.gastos = o.mant;
    o.efic = o.gastos > 0 && o.ingreso > 0 ? r2(o.ingreso / o.gastos) : null; o.paxProm = o.tours ? r1(o.pax / o.tours) : null; o.gasLh = o.horas > 0 && o.gasL > 0 ? r1(o.gasL / o.horas) : null;
    ['ingreso', 'gastos', 'gasMxn'].forEach(k => { o[k] = r2(o[k]); }); o.horas = r1(o.horas); o.gasL = r1(o.gasL); if (o.motor !== null) o.motor = r1(o.motor);
  });
  Object.keys(out).forEach(k => { out[k].mant = r2(out[k].mant); });
  return out;
}
/** Pure: dated maintenance costs per asset (purchases of the group Mantenimiento, correctivos, preventive services) → [{id, d, v}] */
function actMantLista_(assets, compras, items, corr, hechos, today) {
  const mant = {}, out = []; (items || []).forEach(i => { if (norm_(i.group) === norm_('Mantenimiento')) mant[i.id] = true; });
  const cs = (compras || []).filter(c => !c.annulled).map(c => ({ d: c.d, barco: c.barco, v: c.lines.filter(l => mant[l.i]).reduce((a, l) => a + (Number(l.q) || 0) * (Number(l.p) || 0), 0) })).filter(c => c.v > 0);
  const pc = prevCostos_(hechos || []);
  (assets || []).forEach(a => {
    cs.forEach(c => { if (mantCoincide_(a, c.barco)) out.push({ id: a.id, d: c.d, v: c.v }); });
    corrDe_(corr, a.id).forEach(c => { if (c.costo > 0) out.push({ id: a.id, d: (c.estado === 'cerrado' && c.hasta) || c.desde || today, v: c.costo }); });
    (pc[a.id] || []).forEach(x => out.push({ id: a.id, d: x.d, v: x.v }));
  });
  return out;
}
/** Perm "activos": numbers of every active asset in one month (Nov 2026 on) or one whole year ('2026'), cached under DATA_VER */
function activosStats(pin, mes, opts) {
  auth_(pin, 'activos');
  const today = today_(), meses = rmMeses_(today), m = /^\d{4}(-\d{2})?$/.test(String(mes || '')) ? String(mes) : meses[0];
  if (!meses.some(k => k === m || k.slice(0, 4) === m)) throw new Error('Mes fuera de rango');
  return repCached_('acts', [m], opts, () => activosStatsBuild_(m, today));
}
function activosStatsBuild_(mes, today) {
  const ss = ss_(), r = actRead_(ss), assets = r.assets.filter(a => a.activo), compras = groupCompras_(readTab_(ss, 'Compras', COMPRA_HEADERS)), items = buildItems_(readProdRows_(ss), lastCostFrom_(compras));
  let M = null; try { M = loadMapeos_(ss); } catch (e) { M = null; }
  const H = k => COSTO_HEADERS.indexOf(k), cs = {}; readTab_(ss, 'Costos salida', COSTO_HEADERS).forEach(c => { if (c[0] !== '') cs[String(c[0])] = c; });
  const deps = readTab_(ss, 'Salidas', SAL_HEADERS).filter(x => x[0] !== '' && fmtDate_(x[6], 'yyyy-MM-dd').slice(0, mes.length) === mes).map(x => {
    const c = cs[String(x[0])] || [];
    return { av: String(x[0]), t: x[6] && typeof x[6].getTime === 'function' ? x[6].getTime() : (Date.parse(x[6]) || 0), fecha: fmtDate_(x[6], 'yyyy-MM-dd'), activas: Number(x[8]) || 0, sg: String(x[SAL_SG] || '') === 'sí', dur: salDur_(x), neto: Number(x[17]) || 0, gasMxn: Number(c[H('Gasolina (MXN)')]) || 0, gasL: Number(c[H('Gasolina (L)')]) || 0,
      names: salBoatNames_(x[20], x[SAL_BOATS], M), res: resFromText_(x[20]).map(z => ({ name: z.name, n: z.n })), hm: x[SAL_HM] ? horometroFromText_(x[SAL_HM]) : [] };
  });
  horometroPuntoSal_(deps);
  const est = loadEstimados_(ss), seed = estSeed_(readConfig_(ss)), memo = {};
  const rate = (barco, f) => { const g = gasBarco_(barco), b = g && EST_BARCOS_.find(z => z.barco === g.barco); if (!b) return 0; const w = estLunes_(f), e = memo[w] || (memo[w] = estimadosDe_(est, f, seed)); return Number(e[b.id]) || Number(e['gas_' + b.grupo]) || 0; };
  const st = actStats_({ assets: assets, mes: mes, today: today, deps: deps, rate: rate, mant: actMantLista_(assets, compras, items, r.corr, prevRead_(ss).hechos, today) });
  return { ok: true, mes: mes, hasta: today.slice(0, mes.length) === mes ? today : '', stats: st };
}
if (typeof module !== 'undefined') module.exports = { INVA_TAB, INVA_HEADERS, INVR_TAB, INVR_HEADERS, INV_GRUPOS, invFromRows_, invResumen_, normInventario_, getInventario, saveInventario, quitarInventario, revisarInventario, actStats_, actMantLista_, activosStats, actEsEquipo_, PREV_GRACIA, prevHorasTour_, prevAgrupa_, deshacerPreventivo, planPreventivoR130_, migratePreventivoR130_, PLAN_R130_, PREV_TAB, PREV_HEADERS, PREVH_TAB, PREVH_HEADERS, prevFromRows_, prevHechosFromRows_, prevAddMeses_, prevRitmo_, prevEstado_, prevAvisoTexto_, prevResp_, prevPlan_, prevCostos_, normPreventivo_, prevRead_, savePreventivo, quitarPreventivo, hechoPreventivo, prevAvisosShared_, migratePreventivoSeed20261218_, boatShares_, CORR_TAB, CORR_HEADERS, boatIngreso_, salBoatNames_, costoCorrectivo, corrDesdeIncidencia_, CORR_INC_COL, corrFromRows_, corrDe_, corrFueraDia_, normCorrectivo_, costoNum_, mantCoincide_, mantResumen_, getMantenimiento, addCorrectivo, cerrarCorrectivo, anularCorrectivo, MANT_BOAT_TIPOS, ACT_IDENT_20261212_, planActivosIdent_, migrateActivosIdent20261212_, actMotoresParse_, actIdent_, actRefIdent_, ACT_MAX_MOTORES, actFilesPlan_, actFilesNombre_, actFilesExt_, actFilesResultado_, actMondayAssets_, actImportarArchivos_, migrateActivosArchivos20261211_, importarArchivosMonday, ACT_TAB, ACT_HEADERS, DOCA_TAB, DOCA_HEADERS, ACTLOG_TAB, ACTLOG_HEADERS, ACT_TIPOS, actDias_, actFecha_, actDocEstado_, actCorto_, actFromRows_, actVersFromRows_, actLogFromRows_, actDocsPorActivo_, actEstadoActivo_, actDiaFueraDet_, actDiaFuera_, actDriveId_, actKpi_, actAvisoTexto_, actAvisos_, actKeys_, actResumen_, normActivo_, normDocActivo_, parseArchivo_, actArchivoNombre_, actSeedActivo_, actSeedDoc_, planActivosSeed_, migrateActivosSeed20261211_, activosResumen_, getActivos, saveActivo, addDocumentoActivo, anularDocumentoActivo, getArchivoActivo, activosReport, actFlotaSemana_, actPerfil_, actRead_, actKpiLista_ };
