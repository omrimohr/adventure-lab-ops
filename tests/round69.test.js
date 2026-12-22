// Round 69: Santiago = $0 bookings only; Santiago-only departures cost nothing; rebuildFinanzas leaves nothing to flush after its last guarded flush
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8');
const E = loadNew().ex;
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : null; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
const SG_AFF = { name: 'Santiago Perez Grovas', shortname: 'santiagoperezgrovas-mxn', currency: 'MXN' };
function bk(pk, av, o, paid) {
  const p = F.booking({ pk: pk, av: av, item: 694472, itemName: 'Private Rooftop Catamaran', start: '2026-12-08T15:00:00Z', end: '2026-12-08T18:00:00Z', customers: [F.cust(100, 'Adult')], paid: paid === undefined ? 0 : paid, invoice: 0, crew: [F.CREW[0]] });
  Object.assign(p.booking, o || {});
  if (paid === undefined) { p.booking.receipt_total = 0; p.booking.amount_paid = 0; }
  return p;
}

test('esSantiago_: only a $0 booking is Santiago\'s; a price makes it a normal booking', () => {
  assert.strictEqual(E.esSantiago_({ affiliate_company: SG_AFF, receipt_total: 0, amount_paid: 0 }), true);
  assert.strictEqual(E.esSantiago_({ affiliate_company: SG_AFF }), true, 'absent price = 0');
  assert.strictEqual(E.esSantiago_({ affiliate_company: SG_AFF, receipt_total: 150000, amount_paid: 0, invoice_price: 150000 }), false);
  assert.strictEqual(E.esSantiago_({ affiliate_company: SG_AFF, receipt_total: 0, amount_paid: 50000 }), false);
  assert.strictEqual(E.esSantiago_({ affiliate_company: { name: 'Otro' }, receipt_total: 0 }), false);
});

test('Santiago books with a price → normal booking (income, pax); mixed departure unchanged', () => {
  const e = env(); e.G.ex.ensureMapeos_(e.ss);
  e.post(bk(1, 7001, { affiliate_company: SG_AFF }, 300000));
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  const R = e.rows('Reservas'), S = e.rows('Salidas');
  assert.strictEqual(R.find(r => r[0] === 1)[e.G.ex.RES_SG], '');
  assert.strictEqual(S.find(r => String(r[0]) === '7001')[e.G.ex.SAL_SG], '');
  assert.strictEqual(S.find(r => String(r[0]) === '7001')[10] > 0, true, 'unidades count');
});

test('Santiago-only departure: crew pay 0 ("Santiago (sin costo)"), no costs, no alerts, no bitácora lines', () => {
  const e = env(); e.G.ex.ensureMapeos_(e.ss);
  e.post(bk(1, 7002, { affiliate_company: SG_AFF }));
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  const S = e.rows('Salidas'), s = S.find(r => String(r[0]) === '7002');
  assert.strictEqual(s[e.G.ex.SAL_SG], 'sí'); assert.strictEqual(s[11], 'No aplica'); assert.strictEqual(s[15], '', 'no alerts');
  const ev = e.rows('Eventuales').filter(r => String(r[4]) === '7002');
  assert.ok(ev.length >= 1);
  ev.forEach(r => { assert.strictEqual(Number(r[14]), 0); assert.strictEqual(Number(r[11]), 0); assert.ok(/Santiago \(sin costo\)/.test(r[15])); });
  assert.strictEqual((e.rows('Bitácora') || []).filter(r => String(r[0]) === '7002').length, 0);
  const c = e.rows('Costos salida').find(r => String(r[0]) === '7002');
  assert.ok(c, 'Costos salida row exists');
  assert.strictEqual(Number(c[14]), 0, 'Costo total 0');
  assert.strictEqual(e.rows('Externos').filter(r => String(r[3]) === '7002').length, 0);
});

test('payForSalida_ with sg: tarifa recorded, factor 0, total 0, no externals', () => {
  const sal = ['1', '9', 'Rooftop', 'privado', '2026-12-08', '09:00', '2026-12-08T15:00:00Z', '2026-12-08T18:00:00Z', 1];
  const crew = [['1', '2026-12-08', '09:00', 'Rooftop', 'Capitan', 'Juan', 'juan', '', 'k']];
  const r = E.payForSalida_(sal, crew, [], [['capitan', 'catamaran', '', '', 700]], 'catamaran', {}, new Date(), 4, true);
  r.pay.forEach(x => { assert.strictEqual(x[11], 0); assert.strictEqual(x[14], 0); assert.ok(/Santiago \(sin costo\)/.test(x[15])); });
  assert.strictEqual(r.ext.length, 0); assert.strictEqual(r.extMonto, 0);
});

test('rebuildFinanzas: Errores row of a transient error is flushed inside the guarded path; final flush last and never throws', () => {
  const body = code.slice(code.indexOf('function rebuildFinanzas()'), code.indexOf('function rebuildFinanzasCuerpo_'));
  assert.ok(/errTempRegistrar_\([^\n]*\n\s*try \{ SpreadsheetApp\.flush\(\); \} catch \(e3\) \{\}[^\n]*\n\s*return \{ temporal: true \};/.test(body), 'flush after the Errores row (round 92: errTempRegistrar_), before return');
  const last = body.lastIndexOf('SpreadsheetApp.flush()');
  assert.ok(body.slice(last).indexOf('return r;') > 0 && !/throw eF/.test(body), 'last flush guarded; return r is the only thing after');
  const m = code.match(/function esErrorTemporal_[^]*?\n\}/)[0];
  const f = new Function(m + '; return esErrorTemporal_;')();
  assert.strictEqual(f(new Error("We're sorry, a server error occurred. Please wait a bit and try again.")), true);
  assert.strictEqual(f(new Error('We’re sorry, a server error occurred. Please wait a bit and try again.')), true, 'curly apostrophe');
  assert.strictEqual(f(new Error('Cannot read property x')), false);
});

test('app: Santiago-only departure is a gray quiet card, banner in the detail, no bitácora section, no alerts; versions', () => {
  assert.ok(/function sgCard\(d,sec\)/.test(html) && /Reserva de Santiago · sin costo ni ingreso/.test(html) && /if\(d\.sg\)return sgCard\(d,sec\)/.test(html));
  assert.ok(/Reserva de Santiago: no cuenta \(sin costo, sin bitácora, sin pax\)/.test(html));
  assert.ok(/if\(!pase&&!d\.sg\)\{let bs=bitSection/.test(html));
  assert.ok(/depAlerts=\(d,nowKey\)=>d&&d\.sg\?\[\]/.test(html));
  assert.ok(/if \(d && d\.sg\) return \[\];/.test(app));
  assert.ok(/const APP_VER='v\d+'/.test(html)); assert.ok(/const CACHE = 'al-ops-v\d+'/.test(sw));
  assert.ok(Number(E.BITACORA_RULE_V) >= 30);
});
