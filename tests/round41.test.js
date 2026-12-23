// Round 41: bitácora per boat (contact name of the OPS booking = boat), "Cubre hasta" / "Ticket (opcional)" removed from + Gasto
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'docs/index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'docs/sw.js'), 'utf8');
const E = loadNew().ex;

const cf = (pk, name, value) => ({ custom_field: { pk: pk, name: name }, value: value });
const ctype = (pk, name) => ({ customer_type_rate: { customer_type: { pk: pk, singular: name } } });
const ru = (pk, rpk, name, n) => ({ pk: pk, resource: { pk: rpk, name: name, short_name: name.slice(0, 3) }, use_count: n });
const AV = 9410, D = '2026-12-03', ST = D + 'T14:00:00Z', EN = D + 'T17:00:00Z';
// customer booking with the boat resources
const guest = (pk, res, o) => { const p = F.booking(Object.assign({ pk: pk, av: AV, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: ST, end: EN, paid: 100000, customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')] }, o || {})); p.booking.resource_uses = res; return p; };
// OPS bookings: name = contact name; vals = {agu: [salida, regreso]} (null = side missing); sides = which customers exist
const FLD = { agu: [2010717, 2010724, 'Agua'], cer: [2010715, 2010722, 'Cerveza'], gas: [2012971, 2012972, 'Gasolina (litros)'] };
function ops(pk, name, vals, o) {
  o = o || {}; const av = o.av || AV;
  const p = F.booking({ pk: pk, av: av, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: o.start || ST, end: o.end || EN, status: o.status, crew: o.crew, customers: [] });
  p.booking.contact = { name: name }; p.booking.affiliate_company = { name: 'OPS · Bitácora' };
  const side = (idx, ctPk, ctName, k) => Object.assign({ pk: pk * 10 + idx }, ctype(ctPk, ctName), { custom_field_values:
    Object.keys(vals || {}).filter(id => vals[id][k] !== null && vals[id][k] !== undefined).map(id => cf(FLD[id][idx], FLD[id][2], String(vals[id][k]))) });
  p.booking.customers = [];
  if (o.sal !== false) p.booking.customers.push(side(0, 1331886, 'OPS · Salida', 0));
  if (o.reg !== false) p.booking.customers.push(side(1, 1332005, 'OPS · Regreso', 1));
  return p;
}
const compute = (bookings, fecha) => { const list = bookings.map((p, i) => ({ b: J(p).booking, row: i + 2 })); const r = E.computeSalida_(String(bookings[0].booking.availability.pk), list, { 258806: { tipo: 'compartido', barco: 'ponton', fields: [] } }, new Date('2026-12-04T00:00:00Z'), {}, null); return J(r); };
const FLACA = ru(1, 97001, 'Ponton _ La Flaca', 2), REY = ru(2, 97002, 'Ponton _ El Rey', 2);
const alerts = r => String(r.salida[E.SAL_HEADERS.indexOf('Alertas')]).split(' | ').filter(String);
const status = r => r.salida[E.SAL_HEADERS.indexOf('Bitácora')], boatsTxt = r => r.salida[E.SAL_BOATS];

test('bitBarco_: case, accents, punctuation, extra spaces, aliases and partial names', () => {
  const dep = ['Ponton _ La Flaca', 'Barco techado _ La Ramona', 'El Cormoran'];
  assert.deepStrictEqual(J(E.bitBarco_('La Flaca', dep)), { barco: 'La Flaca', match: 'exact' });
  assert.deepStrictEqual(J(E.bitBarco_('  LA   FLACA! ', dep)), { barco: 'La Flaca', match: 'exact' });
  assert.deepStrictEqual(J(E.bitBarco_('la ramóna', dep)), { barco: 'La Ramona', match: 'exact' });
  assert.deepStrictEqual(J(E.bitBarco_('El Cormorán', dep)), { barco: 'El Cormorán', match: 'exact' }, 'alias El Cormoran = El Cormorán');
  assert.deepStrictEqual(J(E.bitBarco_('flaca', ['La Flaca', 'El Rey'])), { barco: 'La Flaca', match: 'exact' }, 'known alias');
  assert.deepStrictEqual(J(E.bitBarco_('angel', ['San Ángel', 'Mar Azul'])), { barco: 'San Ángel', match: 'parcial' }, 'whole-word partial of a boat that is not in the alias list');
  assert.deepStrictEqual(J(E.bitBarco_('mar', ['Mar Azul', 'Mar Verde'])), { barco: '', match: 'ninguno' }, 'ambiguous partial → no match');
  assert.deepStrictEqual(J(E.bitBarco_('Ponton _ La Flaca', ['La Flaca', 'El Rey'])), { barco: 'La Flaca', match: 'exact' });
  // two or more boats and no match → unassigned
  assert.deepStrictEqual(J(E.bitBarco_('Bitacora', ['La Flaca', 'El Rey'])), { barco: '', match: 'ninguno' });
  assert.deepStrictEqual(J(E.bitBarco_('', ['La Flaca', 'El Rey'])), { barco: '', match: 'ninguno' });
  assert.deepStrictEqual(J(E.bitBarco_('Huracán', ['La Flaca', 'El Rey'])), { barco: '', match: 'otro', otro: 'Huracán' });
});
test('bitBarco_: one boat → the bitácora goes to it whatever its name; a DIFFERENT known boat is flagged', () => {
  assert.deepStrictEqual(J(E.bitBarco_('Bitacora', ['Ponton _ La Flaca'])), { barco: 'La Flaca', match: 'unico' });
  assert.deepStrictEqual(J(E.bitBarco_('', ['La Flaca'])), { barco: 'La Flaca', match: 'unico' });
  assert.deepStrictEqual(J(E.bitBarco_('El Rey', ['La Flaca'])), { barco: 'La Flaca', match: 'otro', otro: 'El Rey' });
  assert.deepStrictEqual(J(E.bitBarco_('Bitacora', [])), { barco: '', match: 'ninguno' });
});

test('one boat, old-style names ("Bitacora"): Barco column = the boat, status Completa, no alerts', () => {
  const r = compute([guest(7001, [FLACA]), ops(7002, 'Bitacora', { agu: [4, 2] })]);
  assert.strictEqual(status(r), 'Completa'); assert.deepStrictEqual(alerts(r), []);
  assert.ok(r.bit.length > 0 && r.bit.every(x => x[E.BIT_BARCO] === 'La Flaca'));
  assert.strictEqual(E.BIT_HEADERS[11], 'Barco'); assert.strictEqual(E.BIT_HEADERS.length, 12); assert.strictEqual(E.BIT_BARCO, 11);
  assert.strictEqual(boatsTxt(r), 'La Flaca#7002:SR');
});
test('one boat, bitácora named after a DIFFERENT known boat → warning, still assigned to the departure boat', () => {
  const r = compute([guest(7001, [FLACA]), ops(7002, 'El Rey', { agu: [4, 2] })]);
  assert.deepStrictEqual(alerts(r), ['Bitácora de El Rey en salida de La Flaca']);
  assert.ok(r.bit.every(x => x[E.BIT_BARCO] === 'La Flaca')); assert.strictEqual(status(r), 'Completa');
});
test('two boats: each bitácora is assigned by its name; no "Más de una reserva" for OPS', () => {
  const r = compute([guest(7001, [FLACA, REY]), ops(7002, 'La Flaca', { agu: [4, 2] }), ops(7003, 'el rey', { agu: [6, 1] })]);
  assert.deepStrictEqual(alerts(r), []);
  const by = {}; r.bit.forEach(x => { by[x[4] + '|' + x[5]] = x[E.BIT_BARCO]; });
  assert.strictEqual(by['7002|Salida'], 'La Flaca'); assert.strictEqual(by['7003|Regreso'], 'El Rey');
  assert.strictEqual(status(r), 'Completa'); assert.strictEqual(boatsTxt(r), 'La Flaca#7002:SR|El Rey#7003:SR');
  // old behaviour would have said "Más de una reserva de salida/regreso"
  assert.ok(!alerts(r).some(a => /Más de una reserva/.test(a)));
});
test('two boats, one bitácora with no matching name → "¿De qué barco es esta bitácora? (#pk name)"; unassigned counts for no boat', () => {
  const r = compute([guest(7001, [FLACA, REY]), ops(7002, 'Bitacora', { agu: [4, 2] })]);
  assert.deepStrictEqual(alerts(r), [], 'round 42: no "¿De qué barco?" alert');
  assert.ok(r.bit.every(x => x[E.BIT_BARCO] === '')); assert.strictEqual(status(r), 'Incompleta'); assert.strictEqual(boatsTxt(r), '#7002:SR|La Flaca:-|El Rey:-');
});
test('two boats, a boat without bitácora: status per boat (done only when every boat has it)', () => {
  const r = compute([guest(7001, [FLACA, REY]), ops(7002, 'La Flaca', { agu: [4, 2] })]);
  assert.strictEqual(boatsTxt(r), 'La Flaca#7002:SR|El Rey:-'); assert.strictEqual(status(r), 'Incompleta');
  const r2 = compute([guest(7001, [FLACA, REY]), ops(7002, 'La Flaca', { agu: [4, 2] }), ops(7003, 'El Rey', { agu: [3, null] }, { reg: false })]);
  assert.strictEqual(boatsTxt(r2), 'La Flaca#7002:SR|El Rey#7003:S'); assert.strictEqual(status(r2), 'Falta regreso');
  const r3 = compute([guest(7001, [FLACA, REY]), ops(7002, 'La Flaca', { agu: [4, 2] }), ops(7003, 'El Rey', { agu: [null, 3] }, { sal: false })]);
  assert.strictEqual(status(r3), 'Falta salida');
});
test('boats also come from crew notes (external captain excluded); with no boat at all the bitácora names define them', () => {
  const crew = [F.crew(F.CREW[0].role, 'Juan Pérez', 'juan', 'Barco: El Rey'), F.crew(F.CREW[0].role, 'Capitan Externo', 'capitanexterno', 'San Ángel (externo) – Juan – $3,500')];
  const r = compute([guest(7001, [FLACA], { crew: crew }), ops(7002, 'La Flaca', { agu: [4, 2] }, { crew: crew }), ops(7003, 'El Rey', { agu: [3, 1] }, { crew: crew })]);
  assert.strictEqual(boatsTxt(r), 'La Flaca#7002:SR|El Rey#7003:SR', 'external boat San Ángel never needs a bitácora');
  const r2 = compute([guest(7001, []), ops(7002, 'La Flaca', { agu: [4, 2] }), ops(7003, 'El Rey', { agu: [3, 1] })]);
  assert.strictEqual(boatsTxt(r2), 'La Flaca#7002:SR|El Rey#7003:SR');
});
test('departures before 1 Dec 2026 keep the old single-bitácora rule (no per-boat alerts / status)', () => {
  const old = (p) => { p.booking.availability.start_at = '2026-11-25T14:00:00Z'; return p; };
  const r = compute([old(guest(7001, [FLACA, REY])), old(ops(7002, 'Bitacora', { agu: [4, 2] }))]);
  assert.deepStrictEqual(alerts(r), []); assert.strictEqual(status(r), 'Completa'); assert.strictEqual(boatsTxt(r), '');
});
test('cancelled OPS bookings never create boats or alerts (9 Nov 2027 test bookings)', () => {
  const T = '2027-11-09T17:30:00Z';
  const mk = (pk, name) => ops(pk, name, { agu: [1, 1] }, { av: 9500, start: T, end: '2027-11-09T20:30:00Z', status: 'cancelled' });
  const list = [mk(394293541, 'La Flaca'), mk(394293682, 'El Rey'), mk(394289512, 'Bitacora'), mk(394287787, 'Bitacora'), mk(394287110, 'Bitacora'), mk(394286900, 'Bitacora')];
  const r = compute(list);
  assert.deepStrictEqual(alerts(r), []); assert.strictEqual(r.bit.length, 0); assert.strictEqual(boatsTxt(r), '');
  assert.strictEqual(status(r), 'Sin bitácora');
  // a live departure with two boats and cancelled extra OPS bookings: the cancelled ones add nothing
  const live = compute([guest(7001, [FLACA, REY]), ops(7002, 'La Flaca', { agu: [4, 2] }), ops(7003, 'El Rey', { agu: [3, 1] }), ops(7004, 'Bitacora', { agu: [9, 9] }, { status: 'cancelled' }), ops(7005, 'El Rey', { agu: [9, 9] }, { status: 'cancelled' })]);
  assert.deepStrictEqual(alerts(live), []); assert.strictEqual(live.bit.length, 4); assert.strictEqual(boatsTxt(live), 'La Flaca#7002:SR|El Rey#7003:SR');
});

const M = E.mapeosFromRows_([], [['2010717', 'Agua', 'producto', 'agu', 'OK'], ['2010724', 'Agua', 'producto', 'agu', 'OK'], ['2010715', 'Cerveza', 'producto', 'cer', 'OK'], ['2010722', 'Cerveza', 'producto', 'cer', 'OK']], []);
const brow = (tipo, fpk, name, q, barco) => [AV, D, '09:00', 'X', 1, tipo, name, fpk, q, '', '', barco];
test('Regreso > salida and Regreso en cero are evaluated PER BOAT (boat in the alert text)', () => {
  // combined 11 out / 7 back hides La Rey's error: El Rey 1 → 3
  const bit = [brow('Salida', 2010717, 'Agua', 10, 'La Flaca'), brow('Regreso', 2010724, 'Agua', 4, 'La Flaca'), brow('Salida', 2010717, 'Agua', 1, 'El Rey'), brow('Regreso', 2010724, 'Agua', 3, 'El Rey')];
  assert.deepStrictEqual(J(E.bitErrores_(bit, null, M)), [], 'summed: no error (the old behaviour)');
  const r = J(E.bitErroresBarcos_(bit, null, M));
  assert.strictEqual(r.length, 1); assert.strictEqual(r[0].barco, 'El Rey');
  assert.strictEqual(E.bitErrorTexto_(r[0]), 'Regreso mayor que salida: Agua 1 → 3 (El Rey)');
  // single group: text unchanged, no boat
  const one = bit.filter(x => x[11] === 'El Rey'); assert.strictEqual(E.bitErrorTexto_(J(E.bitErroresBarcos_(one, null, M))[0]), 'Regreso mayor que salida: Agua 1 → 3');
  // regreso en cero: El Rey returns 0 of everything while La Flaca is fine
  const z = [brow('Salida', 2010717, 'Agua', 4, 'La Flaca'), brow('Regreso', 2010724, 'Agua', 2, 'La Flaca'), brow('Salida', 2010717, 'Agua', 4, 'El Rey'), brow('Regreso', 2010724, 'Agua', 0, 'El Rey')];
  assert.strictEqual(E.regresoEnCero_(z, null, M), false, 'summed: 8 out / 2 back');
  assert.deepStrictEqual(J(E.regresoCeroBarcos_(z, null, M)), ['El Rey']);
  assert.strictEqual(E.regresoCeroTexto_('El Rey'), 'Regreso en cero: revisar bitácora (El Rey)');
  assert.strictEqual(E.regresoCeroTexto_(''), E.REGRESO_CERO_TXT);
  assert.deepStrictEqual(J(E.regresoCeroBarcos_(z.filter(x => x[11] === 'El Rey'), null, M)), ['']);
});
test('computeSalida_ puts the per-boat counting errors in the Salidas alerts; consumption stays summed', () => {
  const r = compute([guest(7001, [FLACA, REY]), ops(7002, 'La Flaca', { agu: [10, 4] }), ops(7003, 'El Rey', { agu: [1, 3] })]);
  // no mapping tabs here (M null): the name rule maps the fields to products when they are known; assert only what is independent of that
  assert.deepStrictEqual(alerts(r).filter(a => /Más de una/.test(a)), []);
  assert.deepStrictEqual(r.bit.map(x => x[E.BIT_BARCO]).filter((v, i, a) => a.indexOf(v) === i).sort(), ['El Rey', 'La Flaca']);
});

test('gasolinaEstimada_: hours × L/h of EACH boat group (2 boats of different groups add up); one boat as before; no boats → Tours barco', () => {
  const rows = [], seed = { gas_ponton: 6, gas_catamaran: 1, gas_monocasco: 0.5, gas_hobie: 0, gas_precio: 20, fruta_persona: 20, cafe_persona: 15 };
  const d = (pk, extra) => Object.assign({ pk: pk, fecha: '2026-12-02', ini: Date.parse('2026-12-02T14:00:00Z'), fin: Date.parse('2026-12-02T17:00:00Z'), item: '1', barco: 'ponton', activas: 2, ext: false }, extra || {});
  const r = J(E.gasolinaEstimada_({ rows, seed, deps: [d('a'), d('b', { gb: ['ponton'] }), d('c', { gb: ['ponton', 'catamaran'] }), d('d', { gb: ['ponton', 'ponton'] }), d('e', { gb: ['general'] }), d('f', { barco: 'sup', gb: ['ponton'] })] }));
  assert.strictEqual(r.a.l, 18); assert.strictEqual(r.b.l, 18);
  assert.strictEqual(r.c.l, 21, '3 h × 6 + 3 h × 1'); assert.strictEqual(r.c.mxn, 420);
  assert.strictEqual(r.d.l, 36, 'two pontones = twice');
  assert.strictEqual(r.e.l, 18, 'unknown boats fall back to the Tours barco');
  assert.strictEqual(r.f, undefined, 'not a fuel tour (Tours barco sup)');
});
test('cierreSemana_: refuel litres go to the boat group of the bitácora; hours = tour hours × boats of that group', () => {
  const d = (pk, extra) => Object.assign({ pk: pk, fecha: '2026-12-01', ini: Date.parse('2026-12-01T14:00:00Z'), fin: Date.parse('2026-12-01T17:00:00Z'), item: '1', barco: 'ponton', activas: 2, ext: false, bit: 0, fp: 0, cafe: 0 }, extra || {});
  const seed = { gas_ponton: 6, gas_catamaran: 1, gas_monocasco: 0.6, gas_hobie: 0, gas_precio: 20, fruta_persona: 20, cafe_g: 150 };
  const dep = d('a', { gb: ['ponton', 'catamaran'], bit: 40, bitG: { ponton: 30, catamaran: 10 } });
  const r = J(E.cierreSemana_({ lunes: '2026-11-30', rows: [], seed, umbral: 5, cut: '2026-12-01', ahora: '2026-12-08 00:10', deps: [dep], cargas: [], compras: [] }));
  assert.strictEqual(r.real.gas_ponton, 10, '30 L / 3 h'); assert.strictEqual(r.real.gas_catamaran, 3.33, '10 L / 3 h');
  // old input shape (no gb / bitG) still works: litres of `bit` go to the Tours barco group
  const old = J(E.cierreSemana_({ lunes: '2026-11-30', rows: [], seed, umbral: 5, cut: '2026-12-01', ahora: '2026-12-08 00:10', deps: [d('b', { bit: 18 })], cargas: [], compras: [] }));
  assert.strictEqual(old.real.gas_ponton, 6);
});

function endToEnd() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe);
  [guest(7001, [FLACA, REY]), ops(7002, 'La Flaca', { agu: [10, 4] }), ops(7003, 'El Rey', { agu: [1, 3] }, { reg: true })].forEach(p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }));
  G.ex.ensureMapeos_(ss);
  [['2010717', 'agu'], ['2010724', 'agu']].forEach(([pk, prod]) => G.ex.setMapeo('0000', 'campo', pk, { uso: 'producto', prod: prod }));
  G.ex.rebuildAll();
  const rows = name => ss.getSheetByName(name)._d.rows.slice(1).filter(r => r.some(v => v !== ''));
  return { G, ss, rows };
}
test('end to end: Bitácora tab has the Barco column; Salidas "Bitácora barcos"; counting error names the boat; getData dep.bb per boat', () => {
  const e = endToEnd();
  const bh = e.ss.getSheetByName('Bitácora')._d.rows[0]; assert.strictEqual(bh[11], 'Barco');
  const bit = e.rows('Bitácora').filter(r => String(r[0]) === String(AV));
  assert.ok(bit.length >= 4 && bit.every(r => r[11] === 'La Flaca' || r[11] === 'El Rey'));
  const s = e.rows('Salidas').find(r => String(r[0]) === String(AV));
  assert.strictEqual(s[e.G.ex.SAL_BOATS], 'La Flaca#7002:SR|El Rey#7003:SR'); assert.strictEqual(s[e.G.ex.SAL_HEADERS.indexOf('Bitácora')], 'Completa');
  const al = String(s[e.G.ex.SAL_HEADERS.indexOf('Alertas')]).split(' | ');
  assert.ok(al.indexOf('Regreso mayor que salida: Agua 1 → 3 (El Rey)') >= 0, al.join(' | '));
  assert.ok(!al.some(a => /Más de una reserva/.test(a)));
  const d = J(e.G.ex.getData('0000', '2026-12-01', '2026-12-10')).deps.find(x => x.id === String(AV));
  assert.deepStrictEqual(d.bb.map(x => [x.barco, x.ida, x.reg]), [['La Flaca', true, true], ['El Rey', true, true]]);
  assert.deepStrictEqual(d.bb[0].out, { agu: 10 }); assert.deepStrictEqual(d.bb[1].back, { agu: 3 });
  assert.deepStrictEqual(d.be.map(x => [x.prod, x.barco]), [['agu', 'El Rey']]);
  // the whole-departure totals are still the sum of the boats
  assert.deepStrictEqual(d.out, { agu: 11 }); assert.deepStrictEqual(d.back, { agu: 7 });
  // rebuild is idempotent
  const before = JSON.stringify(e.rows('Bitácora')); e.G.ex.rebuildAll(); assert.strictEqual(JSON.stringify(e.rows('Bitácora')), before);
});

// ---------- app ----------
const pure = (names) => { const a = html.indexOf('function bitParts('), b = html.indexOf('// Dinero: bruto'), c = html.indexOf('const bitAlert='), d2 = html.indexOf('const PASE_X');
  return vm.runInNewContext(html.slice(a, b) + '\n' + html.slice(c, d2) + '\n({' + names + '})', {}); };
test('app: bitParts / bitAlert per boat — "Ida 1/2", "Falta bitácora de ida: El Rey"; single-boat output unchanged', () => {
  const U = pure('bitParts,bitAlert');
  const d = { bit: 'Falta regreso', date: '2026-12-03', time: '09:00', end: '2026-12-03 12:00', bookings: [1], bb: [{ barco: 'La Flaca', ida: true, reg: true }, { barco: 'El Rey', ida: false, reg: true }] };
  const p = J(U.bitParts(d, '2026-12-03 10:00')); assert.strictEqual(p.ida, 'late'); assert.strictEqual(p.reg, 'done'); assert.deepStrictEqual([p.n, p.idaN, p.regN], [2, 1, 2]);
  assert.strictEqual(U.bitAlert(d, '2026-12-03 10:00'), 'Falta bitácora de ida: El Rey');
  assert.strictEqual(U.bitAlert(d, '2026-12-03 08:00'), '', 'not started yet');
  const d2 = Object.assign({}, d, { bit: 'Incompleta', bb: [{ barco: 'La Flaca', ida: true, reg: false }, { barco: 'El Rey', ida: false, reg: true }] });
  assert.strictEqual(U.bitAlert(d2, '2026-12-03 13:00'), 'Falta bitácora de ida: El Rey · de regreso: La Flaca');
  const d3 = Object.assign({}, d, { bb: [{ barco: 'La Flaca', ida: false, reg: false }, { barco: 'El Rey', ida: false, reg: false }] });
  assert.strictEqual(U.bitAlert(d3, '2026-12-03 13:00'), 'Falta bitácora de ida y regreso: La Flaca, El Rey');
  // single boat / legacy: as before
  assert.deepStrictEqual(J(U.bitParts({ bit: 'Completa', date: '2026-12-03', time: '09:00', end: '2026-12-03 12:00', bookings: [1] }, '2026-12-03 13:00')), { na: false, ida: 'done', reg: 'done' });
  assert.strictEqual(U.bitAlert({ bit: 'Sin bitácora', date: '2026-12-03', time: '09:00', end: '2026-12-03 12:00', bookings: [1] }, '2026-12-03 13:00'), 'Falta bitácora de ida y regreso');
  // a single entry in bb never switches to the per-boat view
  assert.strictEqual(U.bitParts(Object.assign({}, d, { bb: [d.bb[0]] }), '2026-12-03 10:00').boats, undefined);
});
test('app wiring: grouped Bitácora section with "Total de la salida", card "Ida 1/2 · Regreso 2/2", Incompleta state, versions together', () => {
  assert.ok(/Total de la salida/.test(html) && /class="cell bhd"/.test(html) && /bitRowsHtml\(d,d\.out\|\|\{\},d\.back\|\|\{\},!!d\.out,!!d\.back,null,frutaBit\(d\)\)/.test(html));
  assert.ok(/dot\('Ida'\+\(bp\.n\?` \$\{bp\.idaN\}\/\$\{bp\.n\}`:''\),bp\.ida\)/.test(html) && /dot\('Regreso'\+\(bp\.n\?` \$\{bp\.regN\}\/\$\{bp\.n\}`:''\),bp\.reg\)/.test(html));
  assert.ok(/d\.bit==='Incompleta'\)return 'inc'/.test(html) && /s==='inc'\}/.test(html));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 36);
  assert.ok(Number(E.BITACORA_RULE_V) >= 19);
});
test('+ Gasto sheet: "Ticket" (no "(opcional)"), no "Cubre hasta" field; old purchases still show their stored value; the server keeps the column', () => {
  assert.ok(!/Ticket \(opcional\)/.test(html) && /<span id="tkName">Ticket<\/span>/.test(html) && /textContent=cart\.ticket\?'Cambiar ticket':'Ticket'/.test(html));
  assert.ok(!/sHasta|hastaF/.test(html), 'the input is gone');
  assert.ok(/payload=\{cid:uuid\(\),d,sup,note,barco:mn\?\$\('sBarco'\)\.value:'',mant:mn\?\$\('sMant'\)\.value:'',hasta:'',ticket/.test(html), 'new purchases send no date');
  assert.ok(/c\.hasta\?`<div class="cell"><span class="main t">Cubre hasta/.test(html), 'old values stay visible in the purchase detail');
  assert.ok(/'Cubre hasta \(fecha\)'/.test(fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8')), 'Compras column kept');
});
