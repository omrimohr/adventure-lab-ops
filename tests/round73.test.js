// Round 73: boat per OPS customer from a text custom field "Barco" (Uso 'barco'); real shape of availability -50047690 with the field typed
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'docs/index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'docs/sw.js'), 'utf8'), code = fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8');
const E = loadNew().ex;
const cf = (pk, name, value) => ({ custom_field: { pk: pk, name: name }, value: value });
const ctype = (pk, name) => ({ customer_type_rate: { customer_type: { pk: pk, singular: name } } });
const ru = (pk, rpk, name, n) => ({ pk: pk, resource: { pk: rpk, name: name, short_name: name.slice(0, 3) }, use_count: n });
const AV = -50047690, D = '2026-12-08', ST = D + 'T20:30:00Z', EN = D + 'T23:30:00Z', ITEM = 274513;
const guest = (pk, res) => { const p = F.booking({ pk: pk, av: AV, item: ITEM, itemName: 'Shared Sailing Tour', start: ST, end: EN, paid: 100000, customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')] }); p.booking.resource_uses = res; return p; };
const FLD = { cer: [2010715, 2010722, 'Cerveza'], agu: [2010717, 2010724, 'Agua'], ref: [2010718, 2010725, 'Refresco'], fru: [2024635, 2024636, 'Fruta'], hie: [2010719, 2010726, 'Hielo'] };
const BARCO_PK = 2040001;
const vals = (side, o) => Object.keys(o).filter(k => k !== 'barco').map(k => cf(FLD[k][side], FLD[k][2], String(o[k]))).concat(o.barco !== undefined ? [cf(BARCO_PK + side, 'Barco', o.barco)] : []);
/** customers = [[customerPk | null, 0|1 side, {cer:..}]] ; contact name "Bitacora" */
function ops(pk, custs) {
  const p = F.booking({ pk: pk, av: AV, item: ITEM, itemName: 'Shared Sailing Tour', start: ST, end: EN, customers: [] });
  p.booking.contact = { name: 'Bitacora' }; p.booking.affiliate_company = { name: 'OPS · Bitácora' };
  p.booking.customers = custs.map(([cpk, side, v]) => { const c = Object.assign({}, side === 0 ? ctype(1331886, 'OPS · Salida') : ctype(1332005, 'OPS · Regreso'), { custom_field_values: vals(side, v) }); if (cpk !== null) c.pk = cpk; return c; });
  return p;
}
const compute = bookings => { const list = bookings.map((p, i) => ({ b: J(p).booking, row: i + 2 })); return J(E.computeSalida_(String(AV), list, { [ITEM]: { tipo: 'compartido', barco: 'catamaran', fields: [] } }, new Date('2026-12-09T00:00:00Z'), {}, null)); };
const HUR = ru(1, 309945, 'Catamarán _ Huracán', 2), BAR = ru(2, 309946, 'Catamarán _ Barracuda', 2);
const alerts = r => String(r.salida[E.SAL_HEADERS.indexOf('Alertas')]).split(' | ').filter(String);
const status = r => r.salida[E.SAL_HEADERS.indexOf('Bitácora')], txt = r => r.salida[E.SAL_BOATS];
const REAL = () => [guest(7001, [HUR, BAR]),
  ops(395463163, [[1156075158, 0, { cer: 20, agu: 10, ref: 10, fru: 10, hie: 1 }], [1156075159, 0, { cer: 28, agu: 14, ref: 14, fru: 14, hie: 1 }]]),
  ops(395753304, [[1156979303, 1, { cer: 7, agu: 7, ref: 7 }], [1156979304, 1, { cer: 0, agu: 13, ref: 11 }]])];

// client side (pure)
const a0 = html.indexOf('function bitParts('), a1 = html.indexOf('// Dinero: bruto'), b0 = html.indexOf('const bitAlert='), q0 = html.indexOf('const QUIET_RE='), q1 = html.indexOf('const PASE_X');
const U = vm.runInNewContext(html.slice(a0, a1) + '\n' + html.slice(q0, q1) + '\n' + html.slice(b0, q0) + '\n({bitParts,bitAlert})', {});
const LATE = D + ' 18:00';
// same transformation as getData: pairBits_ + si/ri
const dep = r => {
  const bbT = E.boatsFromText_(txt(r)), by = {}; bbT.forEach(x => { if (x.barco) by[x.barco] = 1; });
  const bb = E.pairBits_(bbT).map(x => x.none ? { barco: x.barco, ida: false, reg: false, none: true } : { barco: x.barco, pk: x.pk, pks: x.pks, ida: x.ida, reg: x.reg, si: x.si || 1, ri: x.ri || 1 });
  return { bit: status(r), date: D, time: '14:30', end: D + ' 17:30', bookings: [1], alerts: alerts(r).join(' | '), bb: Object.keys(by).length > 1 ? J(bb) : [], bits: bbT };
};


const MP = E.mapeosFromRows_([], Object.keys(FLD).reduce((a, k) => a.concat([[String(FLD[k][0]), FLD[k][2], 'producto', k, 'OK'], [String(FLD[k][1]), FLD[k][2], 'producto', k, 'OK']]), []), []);
const computeM = bookings => { const list = bookings.map((p, i) => ({ b: J(p).booking, row: i + 2 })); return J(E.computeSalida_(String(AV), list, { [ITEM]: { tipo: 'compartido', barco: 'catamaran', fields: [] } }, new Date('2026-12-09T00:00:00Z'), {}, MP)); };
const HR = () => [guest(7001, [HUR, BAR]),
  ops(395463163, [[1156075158, 0, { barco: 'Barracuda', cer: 20, agu: 10, ref: 10, fru: 10 }], [1156075159, 0, { barco: 'Huracán', cer: 28, agu: 14, ref: 14, fru: 14 }]]),
  ops(395753304, [[1156979303, 1, { barco: 'Barracuda', cer: 7, agu: 7, ref: 7 }], [1156979304, 1, { barco: 'Huracán', cer: 0, agu: 13, ref: 11 }]])];
const barcoCol = r => { const m = {}; r.bit.forEach(x => { m[x[10]] = x[E.BIT_BARCO]; }); return m; };
const bbOf = r => J(E.boatsFromText_(txt(r)));

test('guess: OPS customer field "Barco" → Uso barco; "Barco externo" / costs / non-OPS are not', () => {
  assert.ok(E.USOS_CF.indexOf('barco') >= 0);
  const g = (n, ops) => E.guessFieldUso_(n, 1, { ops: ops }).uso;
  assert.strictEqual(g('Barco', true), 'barco'); assert.strictEqual(g('BARCO ', true), 'barco'); assert.strictEqual(g('Barco de la salida', true), 'barco');
  assert.notStrictEqual(g('Barco externo', true), 'barco'); assert.notStrictEqual(g('Gastos extra barco', true), 'barco');
  assert.strictEqual(g('Barco', false), 'ignorar');
});
test('real case with boats typed: Completa, per-boat entries, no alerts', () => {
  const r = compute(HR());
  assert.strictEqual(status(r), 'Completa'); assert.deepStrictEqual(alerts(r), []);
  assert.strictEqual(txt(r), 'Barracuda#395463163+395753304:SR|Huracán#395463163+395753304:SR');
  const bb = bbOf(r); assert.deepStrictEqual(bb.map(x => [x.barco, x.ida, x.reg, !!x.none]), [['Barracuda', true, true, false], ['Huracán', true, true, false]]);
  assert.deepStrictEqual(bb[0].pks, ['395463163', '395753304']);
});
test('Bitácora Barco column per customer; Texto keeps the typed text', () => {
  const r = compute(HR());
  assert.deepStrictEqual(barcoCol(r), { 1156075158: 'Barracuda', 1156075159: 'Huracán', 1156979303: 'Barracuda', 1156979304: 'Huracán' });
  const t = r.bit.filter(x => x[6] === 'Barco'); assert.strictEqual(t.length, 4); assert.ok(t.every(x => x[8] === '' && x[9] !== ''));
});
test('per-boat product checks: Huracán Cerveza 28 → 0 ok, Agua 14 → 13 ok; Barracuda ok; a bigger regreso is flagged per boat', () => {
  assert.ok(!alerts(computeM(HR())).some(a => /Regreso/.test(a)), alerts(computeM(HR())).join('|'));
  assert.strictEqual(E.bitErroresBarcos_(computeM(HR()).bit, null, MP).length, 0);
  const bad = HR(); bad[2].booking.customers[0].custom_field_values = vals(1, { barco: 'Barracuda', cer: 30, agu: 7, ref: 7 });
  const a = alerts(computeM(bad)); assert.ok(a.some(x => /Regreso mayor que salida: Cerveza 20 → 30 \(Barracuda\)/.test(x)), a.join('|'));
});
test('client bitParts / bitAlert and server rptBitParts_ agree: done', () => {
  const r = compute(HR()), d = dep(r), p = J(U.bitParts(d, LATE));
  assert.deepStrictEqual([p.ida, p.reg, p.n, p.idaN, p.regN], ['done', 'done', 2, 2, 2]);
  assert.strictEqual(U.bitAlert(d, LATE), ''); assert.strictEqual(E.rptBitAlert_(d, LATE), '');
  const q = E.rptBitParts_(d, LATE); assert.deepStrictEqual([q.ida, q.reg], ['done', 'done']);
});
test('missing Huracán regreso: server + client both say Falta ... Huracán', () => {
  const l = HR(); l[2].booking.customers.pop();
  const r = compute(l); assert.strictEqual(status(r), 'Falta regreso');
  const d = dep(r); assert.strictEqual(U.bitAlert(d, LATE), E.rptBitAlert_(d, LATE)); assert.ok(/regreso: Huracán/.test(U.bitAlert(d, LATE)), U.bitAlert(d, LATE));
});
test('aliases typed by staff: flaca → La Flaca, "huracan", cormoran', () => {
  const FL = ru(3, 309947, 'Ponton _ La Flaca', 20);
  const l = [guest(7001, [FL, HUR]), ops(9001, [[1, 0, { barco: 'flaca', agu: 4 }], [2, 0, { barco: 'huracan', agu: 3 }], [3, 1, { barco: 'La  FLACA', agu: 1 }], [4, 1, { barco: ' HURACAN ', agu: 1 }]])];
  const r = compute(l); assert.deepStrictEqual(barcoCol(r), { 1: 'La Flaca', 2: 'Huracán', 3: 'La Flaca', 4: 'Huracán' });
  assert.strictEqual(status(r), 'Completa');
  assert.strictEqual(E.bitBarcoTyped_('el cormoran', []), 'El Cormorán'); assert.strictEqual(E.bitBarcoTyped_('Cormoran', []), E.bitBarcoTyped_('el cormorán', []));
});
test('external unknown boat kept as typed; it does not add an expected bitácora', () => {
  const l = [guest(7001, [HUR]), ops(9002, [[1, 0, { barco: 'Huracán', agu: 4 }], [2, 0, { barco: 'San Ángel', agu: 2 }], [3, 1, { barco: 'huracan', agu: 1 }], [4, 1, { barco: 'San Ángel', agu: 1 }]])];
  const r = compute(l); assert.deepStrictEqual(barcoCol(r), { 1: 'Huracán', 2: 'San Ángel', 3: 'Huracán', 4: 'San Ángel' });
  assert.strictEqual(status(r), 'Completa'); assert.deepStrictEqual(alerts(r), []);
  assert.ok(!bbOf(r).some(x => x.barco === 'San Ángel'));
  assert.strictEqual(E.bitBarcoTyped_('  San   Ángel ', ['Huracán']), 'San Ángel');
});
test('empty field → fallback to round 72 behaviour (contact name / per-booking counting)', () => {
  const l = REAL(); l[1].booking.customers.forEach(c => c.custom_field_values.push(cf(BARCO_PK, 'Barco', '   ')));
  const r = compute(l); assert.strictEqual(status(r), 'Completa'); assert.strictEqual(txt(r), '#395463163:S2|#395753304:R2|Huracán:-|Barracuda:-');
  assert.deepStrictEqual(Object.values(barcoCol(r)).filter(Boolean), []);
});
test('mixed booking: customers with a boat are grouped, the others keep per-booking counting', () => {
  const l = [guest(7001, [HUR, BAR]), ops(9003, [[1, 0, { barco: 'Huracán', agu: 4 }], [2, 0, { agu: 3 }], [3, 1, { barco: 'Huracán', agu: 1 }], [4, 1, { agu: 1 }]])];
  const r = compute(l); assert.deepStrictEqual(barcoCol(r), { 1: 'Huracán', 2: '', 3: 'Huracán', 4: '' });
  assert.strictEqual(status(r), 'Completa'); assert.strictEqual(txt(r), 'Huracán#9003:SR|#9003:SR|Barracuda:-');
});
test('regression: Round 72 payload WITHOUT the field gives identical Salidas / Bitácora output', () => {
  const r = compute(REAL());
  assert.strictEqual(status(r), 'Completa'); assert.strictEqual(txt(r), '#395463163:S2|#395753304:R2|Huracán:-|Barracuda:-'); assert.deepStrictEqual(alerts(r), []);
  assert.ok(r.bit.every(x => x[E.BIT_BARCO] === ''));
  assert.strictEqual(r.salida.length, E.SAL_HEADERS.length);
});
test('old stored strings and wiring', () => {
  assert.deepStrictEqual(J(E.boatsFromText_('Huracán#1:SR|Barracuda:-')).map(x => [x.barco, x.pk, x.pks]), [['Huracán', '1', undefined], ['Barracuda', '', undefined]]);
  assert.deepStrictEqual(J(E.boatsFromText_('Huracán#1+2:S'))[0].pks, ['1', '2']);
  assert.ok(Number(/BITACORA_RULE_V = '(\d+)'/.exec(code)[1]) >= 33);
  { const v = /APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(Number(v.slice(1)) >= 65 && sw.indexOf('al-ops-' + v) >= 0); };
  assert.ok(/\['barco','Barco'\]/.test(html));
  assert.ok(/pairBits_\(bbT\)/.test(fs.readFileSync(path.join(ROOT, 'apps-script/app.gs'), 'utf8')));
});

test('with product mapping: per-boat Regreso en cero uses the boat, not the booking', () => {
  const z = HR(); z[2].booking.customers[1].custom_field_values = vals(1, { barco: 'Huracán', cer: 0, agu: 0, ref: 0 });
  assert.ok(alerts(computeM(z)).some(x => /Regreso en cero: revisar bitácora \(Huracán\)/.test(x)), alerts(computeM(z)).join('|'));
});
