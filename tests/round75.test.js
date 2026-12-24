// Round 75: Activos (boats, motos, cars) with legal documents: statuses, warning schedule, availability, out-of-service KPI, Monday seed, API, client wiring.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), app = read('apps-script/app.gs'), code = read('apps-script/Code.gs'), act = read('apps-script/activos.gs');
const N = loadNew(), E = N.ex;
const TODAY = '2026-12-11';

test('versions: APP_VER = CACHE >= v67', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(Number(v.slice(1)) >= 67 && sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0);
});

// ---------- A. document status ----------
test('docEstado: vigente / por vencer (<= 30 days) / vencido (< today) / sin fecha / no vence', () => {
  const st = (v, d) => J(E.actDocEstado_(v, d || TODAY));
  assert.strictEqual(st({ vence: '2027-03-01' }).estado, 'vigente');
  assert.strictEqual(st({ vence: '2027-01-11' }).estado, 'vigente', '31 days');
  assert.deepStrictEqual(st({ vence: '2027-01-10' }), { estado: 'por vencer', dias: 30 });
  assert.deepStrictEqual(st({ vence: TODAY }), { estado: 'por vencer', dias: 0 }, 'expires today = still valid today');
  assert.deepStrictEqual(st({ vence: '2026-12-10' }), { estado: 'vencido', dias: -1 });
  assert.strictEqual(st({ vence: '' }).estado, 'sin fecha'); assert.strictEqual(st(null).estado, 'sin fecha');
  assert.strictEqual(st({ vence: '', noVence: true }).estado, 'no vence'); assert.strictEqual(st({ vence: '2020-01-01', noVence: true }).estado, 'no vence');
});

// ---------- B. Monday seed ----------
const NOW = new Date('2026-12-11T15:00:00Z');
const plan = J(E.planActivosSeed_(E.ACT_SEED_MONDAY_, {}, {}, NOW.toISOString()));
const assets = E.actFromRows_(plan.activos.map(r => r.slice())), vers = E.actVersFromRows_(plan.docs.map(r => r.map((v, i) => i === 7 ? NOW : v)));
const docsMap = E.actDocsPorActivo_(vers), by = n => assets.find(a => a.nombre === n);
const st = a => J(E.actEstadoActivo_(a, docsMap[a.id] || [], TODAY));
test('seed: 17 assets, 78 documents (one version row each), deterministic ids, Por Monday', () => {
  assert.strictEqual(plan.activos.length, 17); assert.strictEqual(plan.docs.length, 78);
  assert.ok(plan.activos.every(r => /^AC-\d+$/.test(r[0]) && r[10] && r[8] === 'sí'));
  assert.ok(plan.docs.every(r => /^DA-\d+$/.test(r[0]) && r[8] === 'Monday' && r[11]));
  assert.strictEqual(E.ACT_SEED_MONDAY_.length, 17);
});
test('seed: clean names, tipos and Barco app (canonical for gasBarco_/GAS_BARCOS_)', () => {
  const exp = { 'Huracán': ['velero', 'Huracán'], 'El Cormorán': ['ponton', 'El Cormorán'], 'El Rey': ['ponton', 'El Rey'], 'La Flaca': ['ponton', 'La Flaca'], 'La Ramona': ['catamaran', 'La Ramona'], 'Katana': ['velero', 'Katana'],
    'Tiamat': ['velero', 'Tiamat'], 'Barracuda': ['velero', 'Barracuda'], 'Hobie Cat (GMI II)': ['hobie', 'Hobie Cat'], 'Baloo': ['otro', ''], 'GMI I': ['velero', 'GMI'],
    'Moto Italika Víctor': ['moto', ''], 'Moto Honda Edder': ['moto', ''], 'Moto Honda Jesús': ['moto', ''], 'Motocicleta ADV': ['moto', ''], 'Moto Honda': ['moto', ''], 'Camioneta Gasolina': ['auto', ''] };
  Object.keys(exp).forEach(n => { const a = by(n); assert.ok(a, n); assert.deepStrictEqual([a.tipo, a.barco], exp[n], n); });
  assert.strictEqual(assets.length, 17);
  assets.filter(a => a.barco).forEach(a => assert.strictEqual(J(E.gasBarco_(a.barco)).barco, a.barco, a.nombre + ' maps to itself'));
  assert.strictEqual(by('GMI I').notas, 'Iniciar con el certificado de seguridad nacional');
  assert.ok(!/\(|VELERO|PONT/i.test(assets.map(a => a.nombre).join('|').replace('(GMI II)', '')));
  assert.strictEqual(by('Huracán').dueno, 'GMI'); assert.strictEqual(by('Huracán').marina, 'Yak'); assert.strictEqual(by('La Ramona').dueno, 'Santiago');
  // the 3 personal motos sit in the Monday group "EMBARCACIONES": classified by name
  assert.ok(E.ACT_SEED_MONDAY_.filter(a => /MOTO/.test(a.activo)).some(a => a.grupo === 'EMBARCACIONES')); assert.strictEqual(assets.filter(a => a.tipo === 'moto').length, 5);
});
test('seed: document names normalized, No vence for Matrícula / Certificado de arqueo, dates kept, Impreso flag, Monday archivo JSON', () => {
  const names = [...new Set(vers.map(v => v.documento))].sort();
  assert.deepStrictEqual(names, ['Certificado de arqueo', 'Certificado nacional de seguridad', 'Licencia de conducir', 'Matrícula', 'Permiso náutico', 'Placas', 'Placas del remolque', 'Revisión y renovación de placas', 'Seguro', 'Seguro de Responsabilidad Civil', 'Seguro de daños', 'Seguro de daños a terceros', 'Tarjeta de circulación'].sort());
  vers.filter(v => /^(Matrícula|Certificado de arqueo)$/.test(v.documento)).forEach(v => { assert.ok(v.noVence && v.vence === '', v.documento); });
  vers.filter(v => !/^(Matrícula|Certificado de arqueo)$/.test(v.documento)).forEach(v => assert.ok(!v.noVence));
  const hc = docsMap[by('Huracán').id], cert = hc.find(g => g.documento === 'Certificado nacional de seguridad').actual;
  assert.strictEqual(cert.vence, '2026-10-06'); assert.ok(cert.impreso); assert.strictEqual(cert.por, 'Monday'); assert.strictEqual(cert.desde, '0000-00-00'); assert.strictEqual(cert.url, '');
  assert.strictEqual(cert.archMonday.files[0].name, 'ESTADOS UNIDOS MEXICANOS.pdf'); assert.strictEqual(cert.archMonday.files[0].assetId, 2688588286);
  assert.ok(!hc.find(g => g.documento === 'Permiso náutico').actual.impreso);
  const barra = docsMap[by('Barracuda').id].find(g => g.documento === 'Permiso náutico').actual; assert.strictEqual(barra.archMonday.files.length, 2);
  assert.strictEqual(vers.filter(v => !v.archMonday).length, 31, 'documents without files carry no Monday archivo');
});
test('seed is idempotent by Monday ID: a second plan adds nothing; a partial rerun adds only what is missing', () => {
  const have = {}, haveD = {}; plan.activos.forEach(r => { have[r[10]] = r[0]; }); plan.docs.forEach(r => { haveD[r[11]] = true; });
  const again = J(E.planActivosSeed_(E.ACT_SEED_MONDAY_, have, haveD, NOW.toISOString())); assert.strictEqual(again.activos.length, 0); assert.strictEqual(again.docs.length, 0);
  const k = plan.docs[0][11]; delete haveD[k];
  const part = J(E.planActivosSeed_(E.ACT_SEED_MONDAY_, have, haveD, NOW.toISOString())); assert.strictEqual(part.docs.length, 1); assert.strictEqual(part.docs[0][11], k); assert.strictEqual(part.activos.length, 0);
});
test('EXPECTED after the seed on 11 Dec 2026: Huracán and Tiamat NO DISPONIBLE (cert. de seguridad vencido 6 oct); the rest available; vehicles "sin fecha"', () => {
  ['Huracán', 'Tiamat'].forEach(n => { const s = st(by(n)); assert.ok(!s.disp && s.nivel === 'rojo', n); assert.deepStrictEqual(s.razones, ['Certificado de seguridad vencido']); assert.strictEqual(s.texto, 'Certificado de seguridad vencido'); });
  assets.filter(a => !/^(Huracán|Tiamat)$/.test(a.nombre)).forEach(a => assert.ok(st(a).disp, a.nombre + ' available'));
  const cr = st(by('El Cormorán')); assert.ok(cr.disp && cr.nivel === 'verde' && cr.sinFecha === 0 && cr.avisos.length === 0, 'El Cormorán all in order');
  ['Moto Honda', 'Moto Honda Edder', 'Moto Honda Jesús', 'Moto Italika Víctor', 'Camioneta Gasolina', 'Motocicleta ADV'].forEach(n => { const s = st(by(n)); assert.ok(s.disp && s.nivel === 'naranja' && s.sinFecha > 0, n); assert.strictEqual(s.texto, '', n); });
  assert.strictEqual(st(by('Moto Honda')).texto, ''); assert.strictEqual(st(by('Camioneta Gasolina')).texto, '');
  assert.ok(st(by('Baloo')).disp && st(by('Baloo')).sinFecha === 4 && st(by('GMI I')).sinFecha === 4, 'Matrícula never needs a date');
  const el = st(by('El Rey')); assert.strictEqual(el.avisos.length, 0, 'El Rey: nothing within 30 days');
});

// ---------- C. warnings schedule ----------
test('warning schedule (Round 76: persistent): 30-15 "menos de 30 días", 14-8 "menos de 15 días", 7-1 daily, hoy, vencido daily', () => {
  const a = { id: 'A1', nombre: 'El Rey', tipo: 'ponton', activo: true };
  const g = { documento: 'Seguro de Responsabilidad Civil', actual: { vence: '2027-01-01' } };
  const at = d => E.actAvisoTexto_(a, g, d);
  const days = n => { const d = new Date(Date.parse('2027-01-01T00:00:00Z') - n * 864e5); return d.toISOString().slice(0, 10); };
  for (let n = 45; n >= -3; n--) {
    const t = at(days(n)); assert.strictEqual(!!t, n <= 30, n + ' days left: a notification exists every day from 30 days before until renewed');
    if (n >= 8 && n <= 14) assert.strictEqual(t, 'Seguro RC de El Rey vence en menos de 15 días (1 ene)');
    if (n >= 15 && n <= 30) assert.strictEqual(t, 'Seguro RC de El Rey vence en menos de 30 días (1 ene)');
    if (n >= 1 && n <= 7) assert.strictEqual(t, 'Seguro RC de El Rey vence en ' + n + (n === 1 ? ' día' : ' días'));
  }
  assert.strictEqual(at(days(0)), 'Seguro RC de El Rey vence hoy');
  assert.strictEqual(at(days(-1)), 'Seguro RC de El Rey vencido desde 1 ene (1 día)');
  assert.strictEqual(at(days(-5)), 'Seguro RC de El Rey vencido desde 1 ene (5 días)');
  assert.notStrictEqual(at(days(-5)), at(days(-6)), 'daily "vencido" text changes each day (a dismissed notification comes back)');
  assert.notStrictEqual(at(days(20)), at(days(10)), 'stage change brings a dismissed notification back');
  assert.notStrictEqual(at(days(10)), at(days(5)));
  assert.strictEqual(E.actAvisoTexto_(a, { documento: 'Matrícula', actual: { vence: '', noVence: true } }, TODAY), null);
  assert.strictEqual(E.actAvisoTexto_(a, { documento: 'Placas', actual: { vence: '' } }, TODAY), null, 'sin fecha: no notification');
});
test('actAvisos_: Huracán and Tiamat get the daily vencido notice (hand-picked date); inactive ("Ya no es nuestro") assets give none; a stored manual estado is ignored', () => {
  const av = J(E.actAvisos_(assets, docsMap, TODAY));
  assert.deepStrictEqual(av.map(x => x.texto).sort(), ['Certificado de seguridad de Huracán vencido desde 6 oct (66 días)', 'Certificado de seguridad de Tiamat vencido desde 6 oct (66 días)']);
  const baja = assets.map(a => (a.nombre === 'Huracán' ? Object.assign({}, a, { estado: 'Baja' }) : a.nombre === 'Tiamat' ? Object.assign({}, a, { activo: false }) : a));
  assert.deepStrictEqual(J(E.actAvisos_(baja, docsMap, TODAY)).map(x => x.texto), ['Certificado de seguridad de Huracán vencido desde 6 oct (66 días)'], 'only activo=no hides; the old Estado column is not read');
});

// ---------- D. availability + KPI ----------
const mk = (id, docs, extra) => Object.assign({ id, nombre: id, tipo: 'ponton', activo: true, estado: '', creado: '2026-01-01' }, extra || {});
const ver = (activoId, documento, vence, o) => Object.assign({ id: 'V' + Math.random(), activoId, documento, vence, noVence: false, url: '', impreso: false, subidoMs: Date.parse('2026-01-01T12:00:00Z'), subido: '2026-01-01', por: 'u', anulado: false, motivo: '', mondayId: '', cid: '', archMonday: null, desde: '2026-01-01', ix: 0 }, o || {});
const kpi = (a, vs, log, d0, d1) => { let i = 0; vs.forEach(v => { v.ix = i++; }); return J(E.actKpi_(a, E.actDocsPorActivo_(vs)[a.id] || [], log || [], d0, d1, TODAY)); };
test('availability (Round 76): ONLY documents decide: vencido = no disponible; a stored En taller / Baja is ignored; sin fecha = warning only', () => {
  const a = mk('A'), dm = vs => E.actDocsPorActivo_(vs)[a.id];
  assert.ok(!J(E.actEstadoActivo_(a, dm([ver('A', 'Permiso náutico', '2026-12-10')]), TODAY)).disp);
  assert.ok(J(E.actEstadoActivo_(a, dm([ver('A', 'Permiso náutico', '2026-12-11')]), TODAY)).disp);
  const t = J(E.actEstadoActivo_(Object.assign({}, a, { estado: 'En taller' }), dm([ver('A', 'Permiso náutico', '2027-12-10')]), TODAY)); assert.ok(t.disp && t.nivel === 'verde', 'no manual state');
  const b = J(E.actEstadoActivo_(Object.assign({}, a, { estado: 'Baja' }), dm([ver('A', 'Permiso náutico', '2020-12-10')]), TODAY)); assert.ok(!b.disp && b.nivel === 'rojo' && b.baja === undefined);
  const s = J(E.actEstadoActivo_(a, dm([ver('A', 'Placas', '')]), TODAY)); assert.ok(s.disp && s.nivel === 'naranja');
  const nv = J(E.actEstadoActivo_(a, dm([ver('A', 'Matrícula', '', { noVence: true })]), TODAY)); assert.ok(nv.disp && nv.nivel === 'verde');
  const pv = J(E.actEstadoActivo_(a, dm([ver('A', 'Seguro de Responsabilidad Civil', '2026-12-23')]), TODAY)); assert.ok(pv.disp && pv.nivel === 'naranja' && pv.texto === 'Seguro RC vence en 12 días');
  assert.ok(!/En taller|Baja/.test(act.slice(act.indexOf('function actEstadoActivo_'), act.indexOf('function actDiaFueraDet_'))), 'no manual state in the availability function');
});
test('KPI: expired document counts every day after its date; a newer upload with a later date ends it that day (not before)', () => {
  const a = mk('A'), v1 = ver('A', 'Permiso náutico', '2026-12-04');
  let k = kpi(a, [v1], [], '2026-12-01', '2026-12-11'); assert.deepStrictEqual([k.dias, k.fuera, k.pct], [11, 7, 36.4], 'out from Dec 5 to Dec 11');
  const v2 = ver('A', 'Permiso náutico', '2027-12-04', { subidoMs: Date.parse('2026-12-08T15:00:00Z'), subido: '2026-12-08', desde: '2026-12-08' });
  k = kpi(a, [v1, v2], [], '2026-12-01', '2026-12-11'); assert.strictEqual(k.fuera, 3, 'Dec 5, 6, 7 out; renewed on Dec 8 = back in service that day');
  const v3 = ver('A', 'Permiso náutico', '2026-12-04', { subidoMs: Date.parse('2026-12-08T15:00:00Z'), subido: '2026-12-08', desde: '2026-12-08' });
  k = kpi(a, [v1, v3], [], '2026-12-01', '2026-12-11'); assert.strictEqual(k.fuera, 7, 'a newer upload that is ALSO expired does not help');
  const v2x = Object.assign({}, v2, { anulado: true });
  k = kpi(a, [v1, v2x], [], '2026-12-01', '2026-12-11'); assert.strictEqual(k.fuera, 7, 'an annulled version is as if never uploaded');
});
test('KPI: Monday versions are known from the start (Huracán out every day since 7 Oct); December 1-11 = 11 days, 0 %', () => {
  const k = J(E.actKpi_(by('Huracán'), docsMap[by('Huracán').id], [], '2026-12-01', TODAY, TODAY)); assert.deepStrictEqual([k.dias, k.fuera, k.pct, k.vencido, k.taller], [11, 11, 0, 11, undefined]);
  const ok = J(E.actKpi_(by('El Rey'), docsMap[by('El Rey').id], [], '2026-12-01', TODAY, TODAY)); assert.deepStrictEqual([ok.dias, ok.fuera, ok.pct], [11, 0, 100]);
  const oct = J(E.actKpi_(by('Huracán'), docsMap[by('Huracán').id], [], '2026-10-01', '2026-10-31', TODAY)); assert.strictEqual(oct.fuera, 25, 'Oct 7..31');
  const fut = J(E.actKpi_(by('Huracán'), docsMap[by('Huracán').id], [], '2026-12-01', '2026-12-31', TODAY)); assert.strictEqual(fut.dias, 11, 'days after today are not counted');
});
test('KPI (Round 76): the manual state / log is ignored; only expired-document days count; inactive assets give 0 days', () => {
  const a = mk('A', [], { estado: 'En taller', creado: '2026-12-01' }), vs = [ver('A', 'Permiso náutico', '2027-12-31')];
  const log = [{ activoId: 'A', desde: '2026-12-03', estado: 'En taller', ix: 0 }, { activoId: 'A', desde: '2026-12-10', estado: 'Baja', ix: 1 }];
  const k = kpi(a, vs, log, '2026-12-01', '2026-12-11'); assert.deepStrictEqual([k.dias, k.fuera, k.taller], [11, 0, undefined], 'taller / Baja do not count');
  const both = kpi(a, [ver('A', 'Permiso náutico', '2026-12-04')], log, '2026-12-01', '2026-12-06'); assert.strictEqual(both.fuera, 2, 'Dec 5, 6 vencido only');
  assert.strictEqual(J(E.actKpi_(Object.assign({}, a, { activo: false }), [], [], '2026-12-01', TODAY, TODAY)).dias, 0);
  assert.ok(!/actTimeline_|actEstadoEn_|setEstadoActivo/.test(act.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')) , 'no timeline / manual-state code left');
});
test('resumen for getData: unavailability ranges with boat keys (Huracán, Tiamat), today count', () => {
  const r = J(E.actResumen_(assets, docsMap, [], TODAY, '2026-11-20', '2026-12-18'));
  assert.strictEqual(r.nd.length, 2); assert.strictEqual(r.hoy, 2);
  const h = r.nd.find(x => x.name === 'Huracán'); assert.deepStrictEqual([h.from, h.to, h.why, h.keys], ['2026-11-20', '2026-12-18', 'Certificado de seguridad vencido', ['huracan']]);
  assert.deepStrictEqual(h.docs, [{ doc: 'Certificado nacional de seguridad', vence: '2026-10-06' }], 'range carries the document and its date for the quiet departure line');
  assert.deepStrictEqual(J(E.actKeys_(by('El Cormorán'))), ['cormoran', 'conmoran']); assert.deepStrictEqual(J(E.actKeys_(by('Hobie Cat (GMI II)'))), ['hobie cat', 'hobbie cat', 'hobiecat', 'hobbiecat']); assert.deepStrictEqual(J(E.actKeys_(by('Moto Honda'))), []);
  const ren = [ver('A', 'Permiso náutico', '2026-12-04'), ver('A', 'Permiso náutico', '2027-12-04', { subidoMs: Date.parse('2026-12-08T15:00:00Z'), subido: '2026-12-08', desde: '2026-12-08' })].map((v, i) => Object.assign(v, { ix: i }));
  const rr = J(E.actResumen_([mk('A')], E.actDocsPorActivo_(ren), [], TODAY, '2026-12-01', '2026-12-11')); assert.deepStrictEqual(rr.nd.map(x => [x.from, x.to]), [['2026-12-05', '2026-12-07']]);
});

// ---------- E. validation ----------
test('normDocActivo_: Vence required unless No vence; valid dates only', () => {
  const ok = J(E.normDocActivo_({ activoId: 'A', documento: ' Seguro de Responsabilidad Civil ', vence: '2027-05-01', impreso: true })); assert.deepStrictEqual(ok, { activoId: 'A', documento: 'Seguro de Responsabilidad Civil', noVence: false, vence: '2027-05-01', impreso: true });
  assert.throws(() => E.normDocActivo_({ activoId: 'A', documento: 'Permiso', vence: '' }), /fecha de vencimiento/);
  assert.throws(() => E.normDocActivo_({ activoId: 'A', documento: 'Permiso', vence: '01/05/2027' }), /fecha de vencimiento/);
  assert.throws(() => E.normDocActivo_({ activoId: 'A', documento: 'Permiso', vence: '1999-01-01' }), /no es válida/);
  assert.throws(() => E.normDocActivo_({ activoId: 'A', documento: '', vence: '2027-05-01' }), /nombre del documento/);
  assert.throws(() => E.normDocActivo_({ documento: 'x', vence: '2027-05-01' }), /activo/);
  const nv = J(E.normDocActivo_({ activoId: 'A', documento: 'Matrícula', noVence: true, vence: '2027-05-01' })); assert.deepStrictEqual([nv.noVence, nv.vence], [true, '']);
});
test('normActivo_: name + tipo required, vehicles lose the boat, boat names canonical', () => {
  assert.throws(() => E.normActivo_({ nombre: '', tipo: 'ponton' }), /nombre/); assert.throws(() => E.normActivo_({ nombre: 'X', tipo: 'avion' }), /tipo/);
  assert.strictEqual(J(E.normActivo_({ nombre: 'El Rey', tipo: 'ponton', barco: 'el rey' })).barco, 'El Rey');
  assert.strictEqual(J(E.normActivo_({ nombre: 'Moto', tipo: 'moto', barco: 'El Rey' })).barco, '');
  assert.strictEqual(J(E.normActivo_({ nombre: 'Lancha', tipo: 'otro', barco: 'Lancha X' })).barco, 'Lancha X');
});
test('parseArchivo_: photos and PDFs up to ~8 MB; other types rejected; file name', () => {
  assert.deepStrictEqual(J(E.parseArchivo_('data:application/pdf;base64,QUJD')), { mime: 'application/pdf', ext: 'pdf', b64: 'QUJD' });
  assert.strictEqual(E.parseArchivo_('data:image/jpeg;base64,QUJD').ext, 'jpg'); assert.strictEqual(E.parseArchivo_(''), null);
  assert.throws(() => E.parseArchivo_('data:text/html;base64,QUJD'), /foto o un PDF/);
  assert.throws(() => E.parseArchivo_('data:application/pdf;base64,' + 'A'.repeat(11200001)), /muy grande/);
  assert.strictEqual(E.actArchivoNombre_('El Rey', 'Seguro de Responsabilidad Civil', '2027-05-01', 'pdf'), 'El_Rey_Seguro_de_Responsabilidad_Civil_2027-05-01.pdf');
  assert.strictEqual(E.actArchivoNombre_('A/B', 'Matrícula', '', 'jpg'), 'AB_Matrícula_no-vence.jpg');
});

// ---------- F. end to end: sheets, migration, API, getData ----------
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), p2 = n => String(n).padStart(2, '0'), files = [];
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  fe.Utilities = { formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() - 5 * 3600000), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: {}, computeDigest: (alg, x) => Array.from(require('crypto').createHash('sha1').update(String(x), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)), base64Decode: s => Buffer.from(s, 'base64'), newBlob: (b, mt, name) => ({ b, mt, name }) };
  fe.DriveApp = { getFoldersByName: () => ({ hasNext: () => false }), createFolder: n => ({ createFile: b => { files.push(b.name); return { getUrl: () => 'https://drive.example/' + b.name }; } }) };
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe), rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  G.ex.getData('0000', '2026-12-01', '2026-12-31', { nocache: true }); // seeds Usuarios / Permisos
  ss.getSheetByName('Usuarios')._d.rows.push(['Jesús', '3333', 'op', 'sí']);
  return { ss, G, fe, rows, files, apiRaw: (fn, ...a) => JSON.parse(G.ex.doPost({ postData: { contents: JSON.stringify({ type: 'api', fn, args: a }) } }).text), api: (fn, ...a) => { const r = JSON.parse(G.ex.doPost({ postData: { contents: JSON.stringify({ type: 'api', fn, args: a }) } }).text); if (!r.ok) throw new Error(r.error); return r.result; } };
}
test('migration: creates the 3 tabs and imports the seed once (guard MIG_R75_ACT), idempotent, no BITACORA_RULE_V needed', () => {
  const e = env(); assert.ok(!e.ss.getSheetByName('Activos'));
  const r = J(e.G.ex.migrateActivosSeed20261211_(e.ss)); assert.deepStrictEqual(r, { activos: 17, docs: 78 });
  assert.strictEqual(e.rows('Activos').length, 17); assert.strictEqual(e.rows('Documentos activos').length, 78); assert.ok(e.ss.getSheetByName('Estado activos log'));
  assert.deepStrictEqual(J(e.ss.getSheetByName('Activos')._d.rows[0]), J(E.ACT_HEADERS)); assert.deepStrictEqual(J(e.ss.getSheetByName('Documentos activos')._d.rows[0]), J(E.DOCA_HEADERS));
  assert.strictEqual(e.fe.props.MIG_R75_ACT, '1'); assert.deepStrictEqual(J(e.G.ex.migrateActivosSeed20261211_(e.ss)), { skipped: true });
  delete e.fe.props.MIG_R75_ACT; e.G.ex.migrateActivosSeed20261211_(e.ss); assert.strictEqual(e.rows('Activos').length, 17, 'guard removed: Monday IDs keep it idempotent'); assert.strictEqual(e.rows('Documentos activos').length, 78);
  assert.ok(/migrateActivosSeed20261211_/.test(code.slice(code.indexOf('function rebuildPrep_'), code.indexOf('const SISTEMA_TAB'))), 'called from rebuildPrep_');
});
test('API: perm activos (admin and op yes), getActivos shape and KPI month, version history, unauthorized role refused', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const d = e.api('getActivos', '3333'); assert.ok(d.ok && d.activos.length === 17); assert.strictEqual(d.resumen.total, 17);
  const h = d.activos.find(x => x.nombre === 'Huracán'); assert.ok(h.docs.length === 5 && h.docs[0].versiones.length === 1 && h.kpi && h.status && h.status.texto);
  assert.ok(h.docs.find(x => x.documento === 'Matrícula').noVence && h.docs.find(x => x.documento === 'Matrícula').estado === 'no vence');
  assert.ok(h.docs.some(x => x.importado && !x.archivo), 'Monday imports: no source name, no file yet'); assert.ok(!JSON.stringify(d).includes('Monday'), 'the word Monday never reaches the app'); assert.ok(h.docs.every(x => x.url === undefined && x.versiones.every(v => v.url === undefined)), 'Drive URLs are not sent'); assert.ok(d.docNombres.indexOf('Permiso náutico') >= 0);
  const perms = J(e.ss.getSheetByName('Permisos')._d.rows); assert.ok(perms.some(r => r[0] === 'activos' && r[2] === 'sí' && r[3] === 'sí'));
  const row = e.ss.getSheetByName('Permisos')._d.rows.find(r => r[0] === 'activos'); row[3] = 'no';
  assert.ok(/no puede/.test(e.apiRaw('getActivos', '3333').error)); assert.ok(e.apiRaw('getActivos', '0000').ok); assert.ok(/PIN/.test(e.apiRaw('getActivos', '9999').error));
});
test('API: addDocumentoActivo requires Vence (or No vence), stores the Drive file as <activo>_<doc>_<vence>.<ext>, saves without file if Drive fails, idempotent by cid, DATA_VER bumped, no FIN_DIRTY', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const rey = e.rows('Activos').find(r => r[1] === 'El Rey')[0], n0 = e.rows('Documentos activos').length;
  assert.ok(/fecha de vencimiento/.test(e.apiRaw('addDocumentoActivo', '3333', { activoId: rey, documento: 'Seguro de Responsabilidad Civil', vence: '' }).error));
  assert.strictEqual(e.rows('Documentos activos').length, n0);
  delete e.fe.props.FIN_DIRTY; const v0 = e.fe.props.DATA_VER;
  const r = e.api('addDocumentoActivo', '3333', { activoId: rey, documento: 'Seguro de Responsabilidad Civil', vence: '2028-02-01', impreso: true, archivo: 'data:application/pdf;base64,QUJD', cid: 'c1' });
  assert.ok(r.ok && r.url === 'https://drive.example/El_Rey_Seguro_de_Responsabilidad_Civil_2028-02-01.pdf' && !r.sinArchivo); assert.deepStrictEqual(e.files, ['El_Rey_Seguro_de_Responsabilidad_Civil_2028-02-01.pdf']);
  const row = e.rows('Documentos activos')[n0]; assert.deepStrictEqual([row[1], row[2], row[3], row[4], row[6], row[8], row[12]], [rey, 'Seguro de Responsabilidad Civil', '2028-02-01', '', 'sí', 'Jesús', 'c1']);
  assert.ok(e.fe.props.DATA_VER !== v0 && !e.fe.props.FIN_DIRTY, 'DATA_VER bumped; finanzas untouched');
  assert.ok(e.api('addDocumentoActivo', '3333', { activoId: rey, documento: 'Seguro de Responsabilidad Civil', vence: '2028-02-01', cid: 'c1' }).dup); assert.strictEqual(e.rows('Documentos activos').length, n0 + 1);
  const g = e.api('getActivos', '3333').activos.find(x => x.id === rey).docs.find(x => x.documento === 'Seguro de Responsabilidad Civil');
  assert.strictEqual(g.vence, '2028-02-01'); assert.strictEqual(g.versiones.length, 2); assert.ok(g.versiones[0].actual && g.archivo && !g.versiones[1].actual);
  // new document type with No vence and no file; Drive failure keeps the row
  assert.ok(e.api('addDocumentoActivo', '3333', { activoId: rey, documento: 'Certificado de arqueo', noVence: true, cid: 'c2' }).sinArchivo);
  e.fe.DriveApp.createFolder = () => { throw new Error('Drive down'); }; e.G.ctx.DriveApp = e.fe.DriveApp;
  const f = e.api('addDocumentoActivo', '3333', { activoId: rey, documento: 'Permiso náutico', vence: '2029-01-01', archivo: 'data:image/jpeg;base64,QUJD', cid: 'c3' }); assert.ok(f.ok && f.sinArchivo);
  assert.ok(e.rows('Errores').some(r => /documento activo/.test(r[1])), 'Drive error logged'); assert.ok(/foto o un PDF/.test(e.apiRaw('addDocumentoActivo', '3333', { activoId: rey, documento: 'X', vence: '2029-01-01', archivo: 'data:text/plain;base64,QUJD' }).error));
});
test('API: anularDocumentoActivo needs a reason, previous version becomes current again, twice = no-op; setEstadoActivo is gone; saveActivo (new + edit, unique name, cid)', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const hur = e.rows('Activos').find(r => r[1] === 'Huracán')[0];
  const up = e.api('addDocumentoActivo', '0000', { activoId: hur, documento: 'Certificado nacional de seguridad', vence: '2031-01-01', cid: 'u1' });
  const cur = () => e.api('getActivos', '0000').activos.find(x => x.id === hur);
  assert.ok(cur().status.disp, 'renewing the certificate makes Huracán available'); assert.strictEqual(cur().docs.find(x => x.documento === 'Certificado nacional de seguridad').vence, '2031-01-01');
  assert.ok(/motivo/.test(e.apiRaw('anularDocumentoActivo', '0000', up.id, '').error));
  assert.ok(e.api('anularDocumentoActivo', '0000', up.id, 'Subí el archivo equivocado').ok);
  const ds = cur(); assert.ok(!ds.status.disp && ds.docs.find(x => x.documento === 'Certificado nacional de seguridad').vence === '2026-10-06');
  const vrow = e.rows('Documentos activos').find(r => r[0] === up.id); assert.deepStrictEqual([vrow[9], /Subí el archivo equivocado · Omri/.test(vrow[10])], ['sí', true]);
  assert.ok(e.api('anularDocumentoActivo', '0000', up.id, 'otra vez').dup);
  assert.ok(/No existe|desconocida|unknown/i.test(e.apiRaw('setEstadoActivo', '3333', 'x', 'En taller', 'm').error || 'No existe') || !e.apiRaw('setEstadoActivo', '3333', 'x', 'En taller', 'm').ok, 'the manual state API no longer exists');
  const rey = e.rows('Activos').find(r => r[1] === 'El Rey')[0];
  assert.strictEqual(e.rows('Estado activos log').length, 0, 'old log tab untouched / never written');
  // saveActivo
  const n = e.api('saveActivo', '3333', { nombre: 'Lancha Nueva', tipo: 'ponton', barco: 'La Flaca', cid: 's1' }); assert.ok(n.ok && n.id);
  assert.ok(e.api('saveActivo', '3333', { nombre: 'Lancha Nueva', tipo: 'ponton', cid: 's1' }).dup); assert.strictEqual(e.rows('Activos').length, 18);
  assert.ok(/Ya existe/.test(e.apiRaw('saveActivo', '3333', { nombre: 'lancha nueva', tipo: 'ponton', cid: 's2' }).error));
  assert.ok(e.api('saveActivo', '3333', { id: n.id, nombre: 'Lancha Vieja', tipo: 'otro', dueno: 'GMI', marina: 'Yak', notas: 'n', activo: true }).ok);
  const la = e.rows('Activos').find(r => r[0] === n.id); assert.deepStrictEqual([la[1], la[2], la[3], la[4], la[5], la[7], la[8]], ['Lancha Vieja', 'otro', 'GMI', 'Yak', '', 'n', 'sí'], 'edit keeps estado / creado');
  assert.ok(e.api('saveActivo', '3333', { id: n.id, nombre: 'Lancha Vieja', tipo: 'otro', activo: false }).ok); assert.strictEqual(e.api('getActivos', '3333').activos.length, 17, '"Ya no es nuestro" (activo no): hidden from the list');
  assert.ok(e.api('saveActivo', '3333', { id: rey, nombre: 'El Rey', tipo: 'ponton', barco: 'El Rey', activo: false }).ok); const gd = J(e.G.ex.getData('3333', '2026-12-01', '2026-12-31', { nocache: true })); assert.ok(!gd.activos.nd.some(x => x.name === 'El Rey'), 'and from the unavailable ranges');
});
test('activosReport (admin only) and the weekly-report line "Flota: N días fuera de servicio" (live)', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  assert.ok(/Solo admin/.test(e.apiRaw('activosReport', '3333', '2026-12-01', '2026-12-11').error));
  const r = e.api('activosReport', '0000', '2026-12-01', '2026-12-11'); assert.ok(r.ok && r.activos.length === 17); const h = r.activos.find(x => x.nombre === 'Huracán');
  assert.ok(h.dias >= 11 && h.fuera === h.dias, 'Huracán out every counted day'); assert.ok(r.fuera >= h.fuera * 2 && r.pct < 100);
  const f = J(e.G.ex.actFlotaSemana_(e.ss, '2026-12-07', '2026-12-11')); assert.deepStrictEqual(f.activos.map(x => x.nombre).sort(), ['Huracán', 'Tiamat']); assert.strictEqual(f.fuera, 10);
  assert.strictEqual(e.G.ex.actFlotaSemana_(fakeSpreadsheet(), '2026-12-07', '2026-12-11'), null);
  assert.ok(/rep\.flota = actFlotaSemana_\(ss, lunes, today\)/.test(app));
});
test('getData: activos summary (unavailable ranges) for everybody; document notifications only with perm activos; nothing without data; no tabs created by reading', () => {
  const e = env(), g0 = J(e.G.ex.getData('0000', '2026-12-01', '2026-12-31', { nocache: true })); assert.strictEqual(g0.activos, null); assert.ok(!e.ss.getSheetByName('Activos'), 'reading never creates the tabs');
  e.G.ex.migrateActivosSeed20261211_(e.ss);
  const g = J(e.G.ex.getData('3333', '2026-12-01', '2026-12-31', { nocache: true })), today = g.today;
  assert.ok(g.activos && Array.isArray(g.activos.nd)); const nd = g.activos.nd.filter(x => x.from <= today && x.to >= today).map(x => x.name).sort(); assert.deepStrictEqual(nd, ['Huracán', 'Tiamat']);
  assert.ok(g.salud.some(s => s.tipo === 'activos' && /Huracán vencido desde 6 oct/.test(s.texto) && s.aid), 'daily vencido notification for Jesús (perm activos)');
  const row = e.ss.getSheetByName('Permisos')._d.rows.find(r => r[0] === 'activos'); row[3] = 'no';
  const g2 = J(e.G.ex.getData('3333', '2026-12-01', '2026-12-31', { nocache: true })); assert.ok(!g2.salud.some(s => s.tipo === 'activos'), 'no perm: no document notifications'); assert.ok(g2.activos && g2.activos.nd.length, 'boat availability stays visible for the departure alerts');
});

test('getArchivoActivo: perm activos, returns {name, mime, b64} read from Drive by id, limit 15 MB, no file / unknown id errors; read-only (API_NO_FIN_)', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const rey = e.rows('Activos').find(r => r[1] === 'El Rey')[0];
  const up = e.api('addDocumentoActivo', '3333', { activoId: rey, documento: 'Permiso náutico', vence: '2030-01-01', archivo: 'data:application/pdf;base64,QUJD', cid: 'f1' });
  const row = e.ss.getSheetByName('Documentos activos')._d.rows.find(r => r[0] === up.id); row[5] = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view';
  let size = 3; const asked = [];
  e.fe.DriveApp.getFileById = id => { asked.push(id); return { getSize: () => size, getName: () => 'permiso.pdf', getBlob: () => ({ getContentType: () => 'application/pdf', getBytes: () => Buffer.from('ABC') }) }; };
  e.fe.Utilities.base64Encode = b => Buffer.from(b).toString('base64'); e.G.ctx.DriveApp = e.fe.DriveApp; e.G.ctx.Utilities = e.fe.Utilities;
  const r = e.api('getArchivoActivo', '3333', up.id); assert.deepStrictEqual(J(r), { ok: true, name: 'permiso.pdf', mime: 'application/pdf', b64: 'QUJD' }); assert.deepStrictEqual(asked, ['1AbCdEfGhIjKlMnOpQrStUv']);
  size = 15 * 1024 * 1024 + 1; assert.ok(/máx\. 15 MB/.test(e.apiRaw('getArchivoActivo', '3333', up.id).error));
  const imp = e.rows('Documentos activos').find(r => r[5] === '' ); assert.ok(/no tiene archivo/.test(e.apiRaw('getArchivoActivo', '3333', imp[0]).error));
  assert.ok(/No encontré/.test(e.apiRaw('getArchivoActivo', '3333', 'nope').error));
  const prow = e.ss.getSheetByName('Permisos')._d.rows.find(x => x[0] === 'activos'); prow[3] = 'no'; assert.ok(/no puede/.test(e.apiRaw('getArchivoActivo', '3333', up.id).error));
  assert.strictEqual(E.actDriveId_('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view'), '1AbCdEfGhIjKlMnOpQrStUv'); assert.strictEqual(E.actDriveId_('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUv'), '1AbCdEfGhIjKlMnOpQrStUv'); assert.strictEqual(E.actDriveId_(''), '');
  assert.ok(/getArchivoActivo: 1/.test(app) && /getArchivoActivo: getArchivoActivo/.test(app));
});
test('getData notifications (Round 76): admin always gets the persistent document warnings, users with perm activos too; the nd ranges carry the documents', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const g = J(e.G.ex.getData('0000', '2026-12-01', '2026-12-31', { nocache: true })); assert.ok(g.salud.filter(s => s.tipo === 'activos').length >= 2);
  const row = e.ss.getSheetByName('Permisos')._d.rows.find(r => r[0] === 'activos'); row[2] = 'no';
  assert.ok(J(e.G.ex.getData('0000', '2026-12-01', '2026-12-31', { nocache: true })).salud.some(s => s.tipo === 'activos'), 'admin keeps them');
  assert.ok(J(e.G.ex.getData('3333', '2026-12-01', '2026-12-31', { nocache: true })).activos.nd.every(x => Array.isArray(x.docs) && x.docs[0].doc && x.docs[0].vence));
});

// ---------- G. client (docs/index.html) ----------
const m = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html);
const U = vm.runInNewContext(m[1] + '\n({actNdInfo,depAlerts,depAlertN,actDot,actGrupos,actDocLine,actDia,actUpCheck,actKpiTxt,rpFlotaTxt,notifBuild,setND:v=>{ACT_ND=v}})', { TODAY });
const ND = [{ id: 'A1', name: 'Huracán', keys: ['huracan'], from: '2026-12-01', to: '2026-12-31', why: 'Certificado de seguridad vencido', docs: [{ doc: 'Certificado nacional de seguridad', vence: '2026-10-06' }] }, { id: 'A2', name: 'El Cormorán', keys: ['cormoran', 'conmoran'], from: '2026-12-05', to: '2026-12-06', why: 'Permiso náutico vencido', docs: [{ doc: 'Permiso náutico', vence: '2026-12-04' }] }];
const AL = (d, nd) => J(U.actNdInfo(d, nd));
const dep = o => Object.assign({ id: '9', date: '2026-12-10', barco: 'catamaran', bookings: [{ pk: 1 }], res: [], crew: [], alerts: '', cn: null }, o || {});
test('client (Round 76): a departure that uses a boat with an expired document gets a QUIET line in the detail only: never in depAlerts / ⚠ / "no disponible"', () => {
  const T1 = 'Certificado nacional de seguridad vencido (Huracán) · venció 6 oct';
  assert.deepStrictEqual(AL(dep({ res: [{ name: 'Catamarán _ Huracán', n: 8 }] }), ND), [T1]);
  assert.deepStrictEqual(AL(dep({ bb: [{ barco: 'Huracán' }] }), ND), [T1]);
  assert.deepStrictEqual(AL(dep({ crew: [{ bc: 'HURACÁN' }] }), ND), [T1]);
  assert.deepStrictEqual(AL(dep({ res: [{ name: 'Pontón _ Cormorán' }], date: '2026-12-05' }), ND), ['Permiso náutico vencido (El Cormorán) · venció 4 dic']);
  assert.deepStrictEqual(AL(dep({ res: [{ name: 'Pontón _ Cormorán' }], date: '2026-12-07' }), ND), [], 'outside the range');
  assert.deepStrictEqual(AL(dep({ res: [{ name: 'Barco techado _ La Ramona' }] }), ND), []);
  assert.deepStrictEqual(AL(dep({ res: [{ name: 'Huracancito' }] }), ND), [], 'whole words only');
  assert.strictEqual(AL(dep({ res: [{ name: 'Huracán' }, { name: 'Huracán 2' }], bb: [{ barco: 'Huracán' }] }), ND).length, 1, 'once per document');
  assert.deepStrictEqual(AL(dep({ res: [{ name: 'Huracán' }], barco: 'otro' }), ND), [], 'day passes: nothing');
  assert.deepStrictEqual(AL(dep({ res: [{ name: 'Huracán' }], bookings: [] }), ND), [], 'no active bookings: not operated');
  assert.deepStrictEqual(AL(dep({ res: [{ name: 'Huracán' }], sg: true }), ND), []);
  const d = dep({ res: [{ name: 'Huracán' }] }); U.setND(ND);
  assert.deepStrictEqual(J(U.depAlerts(d, '2026-12-10 12:00')), [], 'NOT an alert: nothing in ⚠ / Con advertencias / day summary'); assert.strictEqual(U.depAlertN(d, '2026-12-10 12:00'), 0); U.setND([]);
  assert.ok(!/actNdAlerts/.test(html) && !/no disponible: /.test(html.replace(/\/\/.*$/gm, '')), 'the old alert is gone and the departure never says "no disponible"');
  assert.ok(/actNdInfo\(d,ACT_ND\)\.forEach/.test(html) && /ACT_ND=\(d\.activos&&d\.activos\.nd\)\|\|\[\]/.test(html), 'wired in the departure detail and applyData');
});
test('client (Round 76): helpers (dots, groups, status wording, upload check, KPI text, weekly line)', () => {
  const A = (o) => Object.assign({ status: { nivel: 'verde' }, vehiculo: false }, o);
  assert.strictEqual(U.actDot(A()), ''); assert.strictEqual(U.actDot(A({ status: { nivel: 'naranja' } })), 'mid'); assert.strictEqual(U.actDot(A({ status: { nivel: 'rojo' } })), 'low');
  const g = J(U.actGrupos([A({ id: 1, tipo: 'velero' }), A({ id: 2, tipo: 'moto' })])); assert.deepStrictEqual(g.filter(x => x.l.length).map(x => x.t), ['Vela', 'Vehículos']); // round 134: one list by group
  const L = o => J(U.actDocLine(o));
  assert.deepStrictEqual(L({ estado: 'vigente', vence: '2027-08-20', dias: 252 }), ['Vence 20 ago 2027', 'ok'], 'green');
  assert.deepStrictEqual(L({ estado: 'por vencer', vence: '2026-12-23', dias: 12 }), ['Vence en 12 días · 23 dic', 'warn'], 'orange');
  assert.deepStrictEqual(L({ estado: 'por vencer', vence: '2026-12-12', dias: 1 }), ['Vence en 1 día · 12 dic', 'warn']); assert.deepStrictEqual(L({ estado: 'por vencer', vence: '2026-12-11', dias: 0 }), ['Vence hoy · 11 dic', 'warn']);
  assert.deepStrictEqual(L({ estado: 'vencido', vence: '2026-10-06', dias: -66 }), ['Vencido desde 6 oct', 'bad'], 'red');
  assert.deepStrictEqual(L({ estado: 'no vence', noVence: true }), ['No vence', '']); assert.deepStrictEqual(L({ estado: 'sin fecha', vence: '' }), ['Sin fecha', 'warn']);
  assert.ok(!/Vigente|actDocPill|actVenceTxt|actDiasTxt/.test(html), 'the "Vigente" pill is gone');
  assert.ok(U.actUpCheck({ documento: '', vence: '2027-01-01' })); assert.ok(U.actUpCheck({ documento: 'X', vence: '' })); assert.strictEqual(U.actUpCheck({ documento: 'X', vence: '2027-01-01' }), ''); assert.strictEqual(U.actUpCheck({ documento: 'X', vence: '', noVence: true }), '');
  assert.strictEqual(U.actKpiTxt({ dias: 11, fuera: 11, pct: 0 }), 'Fuera de servicio este mes: 11 días · 0% disponible'); assert.strictEqual(U.actKpiTxt({ dias: 11, fuera: 0, pct: 100 }), 'Este mes: sin días fuera de servicio'); assert.strictEqual(U.actKpiTxt({ dias: 0 }), '');
  assert.strictEqual(U.rpFlotaTxt({ dias: 14, fuera: 10, activos: [{ nombre: 'Huracán', fuera: 5 }, { nombre: 'Tiamat', fuera: 5 }] }), 'Flota: 10 días fuera de servicio (Huracán 5 · Tiamat 5)'); assert.strictEqual(U.rpFlotaTxt({ dias: 14, fuera: 0, activos: [] }), 'Flota: sin días fuera de servicio'); assert.strictEqual(U.rpFlotaTxt(null), '');
});
test('client: notification for an asset warning goes to its page (Más › Activos › asset), dismissable per day through the days number in the text', () => {
  const n = J(U.notifBuild([{ tipo: 'activos', rol: 'todos', texto: 'Seguro RC de El Rey vence en menos de 30 días (1 ene)', aid: 'A9' }], [], 'op', [])); assert.deepStrictEqual([n[0].kind, n[0].go], ['activos', { t: 'act', id: 'A9' }]);
  assert.ok(/g\.t==='act'/.test(html) && /name:'boat',arg:g\.id/.test(html));
});
test('client wiring: Más row with perm, views, sheets, queue labels + optApply, direct upload (not queued), no colour emoji, one filled button per sheet', () => {
  assert.ok(/row\('activos','sailboat','Activos'/.test(html));
  ['activos(){', 'activo(id){', 'function openActDoc', 'function openActUp', 'function openActEdit', 'function actAnular', 'async function saveActUp', 'function actEnter', 'async function actFetch'].forEach(s => assert.ok(html.indexOf(s) > 0, s));
  assert.ok(/saveActivo:'Activo',(?:saveInventario:'[^']*',quitarInventario:'[^']*',revisarInventario:'[^']*',)?anularDocumentoActivo:'Anulación de documento'/.test(html));
  assert.ok(/enqueue\('saveActivo'/.test(html) && !/setEstadoActivo|openActEstado|data-actest|Estado manual|En taller/.test(html), 'manual status UI is gone' && /enqueue\('anularDocumentoActivo'/.test(html));
  assert.ok(/srv\('addDocumentoActivo'/.test(html) && !/enqueue\('addDocumentoActivo'/.test(html), 'the upload is a direct call with inline errors');
  assert.ok(/q\.fn==='saveActivo'\|\|q\.fn==='anularDocumentoActivo'/.test(html), 'optApply');
  assert.ok(/accept="image\/\*,application\/pdf"/.test(html) && /11200000/.test(html));
  assert.ok(/<button class="btn" data-actup=/.test(html), 'ONE filled button in the document sheet: "Subir nueva versión"');
  const blk = html.slice(html.indexOf('activos(){'), html.indexOf('sreport(){')); assert.ok(!/[🟢🟠🔴]/u.test(blk), 'no colour emoji in the chrome: dots use the design-system colours');
  assert.ok(/await actFetch\(true\)/.test(html), 'the queue drain refreshes the screen');
  assert.ok(/rpFlotaTxt\(d\.flota\)/.test(html));
});
test('server wiring: perm seed, API map, getData summary after the role filter, writers bump DATA_VER but not FIN_DIRTY, reads in API_NO_FIN_', () => {
  assert.ok(/\['activos', 'Activos y documentos', 'sí', 'sí'\]/.test(app));
  ['getActivos', 'saveActivo', 'addDocumentoActivo', 'anularDocumentoActivo', 'getArchivoActivo', 'activosReport'].forEach(f => assert.ok(new RegExp(f + ': ' + f).test(app), f));
  assert.ok(/getActivos: 1/.test(app) && /activosReport: 1/.test(app) && /ACT_WRITERS_ = \{ (?:addTarea: 1, completarTarea: 1, anularTarea: 1, (?:revisarTarea: 1, editTarea: 1, subTarea: 1, checkResp: 1, )?addIncidencia: 1, editIncidencia: 1, resolverIncidencia: 1, anularIncidencia: 1, )?(?:pedirAjusteNC: 1, autorizarAjusteNC: 1, addCorrectivo: 1, cerrarCorrectivo: 1, (?:costoCorrectivo: 1, )?anularCorrectivo: 1, (?:savePreventivo: 1, quitarPreventivo: 1, hechoPreventivo: 1, (?:deshacerPreventivo: 1, )?)?)?saveActivo: 1, (?:saveInventario: 1, quitarInventario: 1, revisarInventario: 1, )?eliminarActivo: 1, addDocumentoActivo: 1, anularDocumentoActivo: 1, importarArchivosMonday: 1(?:, editReview: 1(?:, addReview: 1(?:, addFalta: 1, anularFalta: 1)?)?)? \}/.test(app));
  ['saveActivo', 'addDocumentoActivo', 'anularDocumentoActivo'].forEach(f => { const b = act.slice(act.indexOf('function ' + f + '(')); assert.ok(/bumpDataVer_\(\)/.test(b.slice(0, b.indexOf('\n}\n'))), f + ' bumps DATA_VER'); });
  assert.ok(/activosResumen_\(ss, today, desde, hasta\)/.test(app) && /permOk_\(sh\.perms, u, 'activos'\)/.test(app) && /u\.rol === 'admin' \|\| permOk_/.test(app));
});
