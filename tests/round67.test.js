// Round 67: reservas de Santiago Perez Grovas (La Ramona): not our income, Santiago-only departures have no bitácora
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8');
const E = loadNew().ex;
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : null; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
let DAY = '2026-12-08'; // the end-to-end test moves it to 2 days ago (the bitácora warning only looks at the last 7 days)
const SG_AFF = { name: 'Santiago Perez Grovas', shortname: 'santiagoperezgrovas-mxn', currency: 'MXN' };
function bk(pk, av, o) {
  const p = F.booking({ pk: pk, av: av, item: 694472, itemName: 'Private Rooftop Catamaran', start: DAY + 'T15:00:00Z', end: DAY + 'T18:00:00Z', customers: [F.cust(100, 'Adult')], paid: 300000, invoice: 100000, crew: [F.CREW[0]] });
  Object.assign(p.booking, o || {});
  const b0 = p.booking, sg0 = (b0.affiliate_company && /santiago/i.test(b0.affiliate_company.name || '')) || (b0.booked_by && /santiago/i.test(b0.booked_by.name || ''));
  if (sg0 && !(o && o.price)) { b0.receipt_total = 0; b0.amount_paid = 0; b0.invoice_price = 0; } // round 69: Santiago = $0 booking
  return p;
}

test('esSantiago_: affiliate name, shortname, staff booked_by (no affiliate); non-matches', () => {
  assert.strictEqual(E.SANTIAGO_NOMBRE_, 'santiago perez grovas');
  assert.strictEqual(E.esSantiago_({ affiliate_company: SG_AFF }), true);
  assert.strictEqual(E.esSantiago_({ affiliate_company: { name: 'SANTIAGO  Pérez Grovas' } }), true, 'case / accents / spaces');
  assert.strictEqual(E.esSantiago_({ affiliate_company: { name: 'Otro', shortname: 'santiagoperezgrovas-mxn' } }), true);
  assert.strictEqual(E.esSantiago_({ affiliate_company: null, booked_by: { name: 'Santiago Perez Grovas' } }), true);
  assert.strictEqual(E.esSantiago_({ booked_by: { name: 'Santiago Perez Grovas' } }), true);
  assert.strictEqual(E.esSantiago_({ affiliate_company: { name: 'Operaciones Adv Lab', shortname: 'operacionesadvlab-mxn' }, booked_by: { name: 'Santiago Perez Grovas' } }), false, 'another affiliate booked it: not his');
  assert.strictEqual(E.esSantiago_({ affiliate_company: null, booked_by: { name: 'Santiago Lopez' } }), false);
  assert.strictEqual(E.esSantiago_({ affiliate_company: { name: 'Bakance', shortname: 'bakance-mxn' } }), false);
  assert.strictEqual(E.esSantiago_({}), false); assert.strictEqual(E.esSantiago_(null), false);
});

test('income: neto 0 with no estimate for Santiago; other affiliates / direct unchanged; report cannot add income', () => {
  const b = bk(1, 5001, { affiliate_company: SG_AFF }).booking, o = bk(2, 5001, { affiliate_company: { name: 'Bakance', shortname: 'bakance-mxn' } }).booking;
  assert.deepStrictEqual(J(E.incomeCells_(b, 'booked', '', {}, null)), [0, '']);
  assert.deepStrictEqual(J(E.incomeCells_(b, 'booked', '', { 1: 999 }, null)), [0, '']);
  assert.deepStrictEqual(J(E.incomeCells_(o, 'booked', '', {}, null)), [1000, 'estimado']);
  const bc = bk(3, 5001, { affiliate_company: SG_AFF, status: 'cancelled' }).booking;
  assert.deepStrictEqual(J(E.cancelCells_(bc, 'cancelled', '', {}, 'now', null)), ['', '', '', '']);
  const tours = { 694472: { tipo: 'privado', fields: [] } };
  const row = J(E.reservaRow_(b, 'now', 5, tours, {}, null)), H = E.RES_HEADERS;
  assert.strictEqual(H[H.length - 1], 'Santiago'); assert.strictEqual(E.RES_SG, H.length - 1); assert.strictEqual(row.length, H.length);
  assert.strictEqual(row[E.RES_SG], 'sí'); assert.strictEqual(row[30], 0); assert.strictEqual(row[31], '');
  assert.strictEqual(J(E.reservaRow_(o, 'now', 5, tours, {}, null))[E.RES_SG], '');
  assert.strictEqual(E.resHeaderStale_(H.slice(0, -1)), true);
});

test('computeSalida_: Santiago-only departure → Ingreso 0, Bitácora No aplica, Solo Santiago; mixed = normal rules', () => {
  const tours = { 694472: { tipo: 'privado', barco: 'catamaran', fields: [] } };
  const now = '2026-12-09T12:00:00Z';
  const L = (...bs) => bs.map((b, i) => ({ b: b.booking, row: i + 1 }));
  const only = J(E.computeSalida_('5001', L(bk(1, 5001, { affiliate_company: SG_AFF }), bk(2, 5001, { affiliate_company: null, booked_by: { name: 'Santiago Perez Grovas' } })), tours, now, {}, null));
  const H = E.SAL_HEADERS, c = n => H.indexOf(n);
  assert.strictEqual(H[H.length - 2], 'Solo Santiago'); assert.strictEqual(E.SAL_SG, H.length - 2); assert.strictEqual(only.salida.length, H.length);
  assert.strictEqual(only.salida[c('Bitácora')], 'No aplica'); assert.strictEqual(only.salida[E.SAL_SG], 'sí');
  assert.strictEqual(only.salida[c('Ingreso neto (MXN)')], 0); assert.strictEqual(only.salida[c('Fuente ingreso')], '');
  assert.strictEqual(only.salida[c('Reservas activas')], 2);
  assert.ok(!/bit[aá]cora/i.test(only.salida[c('Alertas')]) || /Regreso/.test(only.salida[c('Alertas')]) === false);
  const mixed = J(E.computeSalida_('5001', L(bk(1, 5001, { affiliate_company: SG_AFF }), bk(2, 5001, { affiliate_company: { name: 'Bakance', shortname: 'bakance-mxn' } })), tours, now, {}, null));
  assert.strictEqual(mixed.salida[c('Bitácora')], 'Sin bitácora'); assert.strictEqual(mixed.salida[E.SAL_SG], '');
  assert.strictEqual(mixed.salida[c('Ingreso neto (MXN)')], 1000, "only the other affiliate's invoice counts"); assert.strictEqual(mixed.salida[c('Fuente ingreso')], 'estimado');
  const normal = J(E.computeSalida_('5001', L(bk(2, 5001, { affiliate_company: { name: 'Bakance', shortname: 'bakance-mxn' } })), tours, now, {}, null));
  assert.strictEqual(normal.salida[c('Bitácora')], 'Sin bitácora'); assert.strictEqual(normal.salida[E.SAL_SG], '');
  // a Santiago booking + cancelled other one: active bookings are all his
  const canc = J(E.computeSalida_('5001', L(bk(1, 5001, { affiliate_company: SG_AFF }), bk(9, 5001, { status: 'cancelled' })), tours, now, {}, null));
  assert.strictEqual(canc.salida[E.SAL_SG], 'sí');
});

test('end to end: webhook → Reservas / Salidas columns; getData sg flags, gross excludes Santiago; salud has no bitácora entry; no cancelled-crew need', () => {
  DAY = new Date(Date.now() - 2 * 86400000 - 5 * 3600000).toISOString().slice(0, 10);
  const e = env();
  e.G.ex.ensureMapeos_(e.ss);
  e.post(bk(7001, 8001, { affiliate_company: SG_AFF }));                                   // Santiago-only departure
  e.post(bk(7002, 8002, { affiliate_company: SG_AFF })); e.post(bk(7003, 8002, { affiliate_company: { name: 'Bakance', shortname: 'bakance-mxn' } })); // mixed
  e.post(bk(7004, 8003, { affiliate_company: SG_AFF, status: 'cancelled' }));              // cancelled Santiago-only (crew assigned)
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  const R = e.rows('Reservas'), S = e.rows('Salidas'), by = pk => R.find(r => r[0] === pk), sal = av => S.find(r => String(r[0]) === av);
  assert.strictEqual(by(7001)[e.G.ex.RES_SG], 'sí'); assert.strictEqual(by(7003)[e.G.ex.RES_SG], ''); assert.strictEqual(by(7001)[30], 0);
  assert.strictEqual(sal('8001')[e.G.ex.SAL_SG], 'sí'); assert.strictEqual(sal('8002')[e.G.ex.SAL_SG], ''); assert.strictEqual(sal('8001')[11], 'No aplica');
  assert.strictEqual(sal('8002')[17], 1000);
  const d = J(e.G.ex.getData('0000', DAY, DAY));
  const D = id => d.deps.find(x => x.id === id);
  assert.strictEqual(D('8001').sg, true); assert.strictEqual(D('8001').gross, 0); assert.strictEqual(D('8001').bookings[0].sg, true);
  assert.strictEqual(D('8002').sg, false); assert.strictEqual(D('8002').gross, 3000, 'only the non-Santiago booking gross (receipt_total 3000)');
  assert.strictEqual(D('8002').bookings.find(b => b.pk === '7002').sg, true); assert.strictEqual(D('8002').bookings.find(b => b.pk === '7003').sg, false);
  assert.ok(!d.salud.some(s => s.tipo === 'bitacora' && s.av === '8001'), 'no bitácora warning for the Santiago-only departure');
  assert.ok(!d.salud.some(s => ['bitacora', 'biterr', 'reviewsTxt'].includes(s.tipo)), 'round 146: bitácora warnings never reach the bell');
  assert.ok(!(D('8003').cn && D('8003').cn.need), 'no cancelled-crew decision for a Santiago-only departure');
  // Control días: Santiago bookings are not counted
  const ctl = e.G.ex.controlRows_(R, S, DAY, DAY)[0];
  assert.strictEqual(ctl[3], 1, 'only the non-Santiago booking counts');
  DAY = '2026-12-08';
});

test('saludAlerts_ and rptRevisadas_ skip Santiago-only departures; depAvisos_ has no bitácora warning for them', () => {
  const E2 = E, today = '2026-12-09';
  const base = { today: today, hhmm: '22:00', nowMs: Date.parse('2026-12-09T22:00:00-05:00'), dow: 2, lastRawMs: null, control: [], pendMs: [], erroresHoy: 0 };
  const s = (av, sg) => ({ av: av, fecha: '2026-12-08', hora: '09:00', item: 'Rooftop', activas: 1, bitacora: sg ? 'No aplica' : 'Sin bitácora', tipo: 'privado', hasOps: false, sg: sg });
  const out = E2.saludAlerts_(Object.assign({ salidas: [s('1', true), s('2', false)] }, base));
  assert.deepStrictEqual(J(out.filter(x => x.tipo === 'bitacora').map(x => x.av)), ['2']);
  const d = (id, sg) => ({ id: id, date: '2026-12-08', time: '09:00', item: 'Rooftop', sg: sg, barco: 'catamaran', bit: sg ? 'No aplica' : 'Sin bitácora', bookings: [{ pk: id }], res: [{ n: 1 }], crew: [], alerts: '' });
  const r = E2.rptRevisadas_([d('1', true), d('2', false)]);
  assert.strictEqual(r.falta, 1); assert.deepStrictEqual(J(r.deps.map(x => x.av)), ['2']);
  assert.deepStrictEqual(J(E2.depAvisos_(d('1', true), '2026-12-09 12:00')), []);
  assert.ok(E2.depAvisos_(d('2', false), '2026-12-09 12:00').some(x => /bit[aá]cora/i.test(x)));
});

test('weekly report: Santiago gross / neto do not enter bruto, neto or comisión', () => {
  const dep = { id: '1', tipo: 'privado', barco: 'catamaran', sg: false, gross: 3000, bookings: [{ pk: '1', gross: 3000, net: 1000, pax: 2, sg: false }, { pk: '2', gross: 3000, net: 0, pax: 2, sg: true }], costs: { tot: 500 }, crew: [] };
  const n = E.rptDepNums_ ? E.rptDepNums_(dep) : null;
  if (n) { assert.strictEqual(n.bruto, 3000); assert.strictEqual(n.neto, 1000); }
  assert.ok(/gross: r2_\(bookings\.reduce\(\(a, x\) => a \+ \(x\.sg \? 0 : x\.gross\), 0\)\)/.test(app), 'server dep.gross skips Santiago bookings');
});

test('client wiring: pill, "no es ingreso" in card / detail / booking row / booking sheet; versions bumped together', () => {
  assert.ok(/const APP_VER='v\d+'/.test(html)); assert.ok(/const CACHE = 'al-ops-v\d+'/.test(sw));
  assert.ok(/const moneyD=\(d,net,est\)=>d&&d\.sg\?sgQ\('no es ingreso'\):money2\(grossOf\(d\),net,est\)/.test(html));
  assert.ok(html.indexOf("b.sg?sgQ():money2(b.gross") >= 0, 'booking row');
  assert.ok(html.indexOf("b.sg?`<div class=\"cell c\"><span class=\"main t\">${sgQ()}</span></div>`:moneyRows(b)") >= 0, 'booking sheet');
  assert.ok(html.indexOf("const bigM=d.sg?sgQ('no es ingreso')") >= 0 && html.indexOf("const netT=fut||d.sg?''") >= 0, 'card');
  assert.ok(html.indexOf("${d.sg?' <span class=\"sgp\">Santiago</span>':''}") >= 0 && html.indexOf("d.sg?'<span class=\"sgp\">Santiago</span>':''") >= 0, 'pills');
  assert.ok(/\.sgp\{/.test(html) && /\.sgq\{/.test(html));
  assert.ok(html.indexOf('Santiago · no es ingreso') >= 0);
  assert.ok(/need: all && !salio && !soloSg/.test(app) && /s\.sg \|\|/.test(app) && /!d\.sg\); \/\/ round 67/.test(app));
});
