// Round 72: bitácora sides counted per CUSTOMER (real case 8 Dec 2026, availability -50047690, item 274513, Huracán + Barracuda)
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
const vals = (side, o) => Object.keys(o).map(k => cf(FLD[k][side], FLD[k][2], String(o[k])));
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

test('real case 8 Dec: 2 Salida customers + 2 Regreso customers on 2 boats → Completa, no Falta alert', () => {
  const r = compute(REAL());
  assert.strictEqual(status(r), 'Completa');
  assert.deepStrictEqual(alerts(r), []);
  assert.strictEqual(txt(r), '#395463163:S2|#395753304:R2|Huracán:-|Barracuda:-');
});
test('client bitParts / bitAlert: done, no alert (Ida 2/2, Regreso 2/2)', () => {
  const d = dep(compute(REAL())), p = J(U.bitParts(d, LATE));
  assert.deepStrictEqual([p.ida, p.reg, p.n, p.idaN, p.regN], ['done', 'done', 2, 2, 2]);
  assert.strictEqual(U.bitAlert(d, LATE), '');
});
test('server rptBitParts_ / rptBitAlert_ agree (no Falta)', () => {
  const d = dep(compute(REAL())), p = E.rptBitParts_(d, LATE);
  assert.deepStrictEqual([p.ida, p.reg], ['done', 'done']);
  assert.strictEqual(E.rptBitAlert_(d, LATE), '');
});
test('per-boat checks: no false "Regreso mayor que salida" / "Regreso en cero" for this shape', () => {
  const r = compute(REAL());
  assert.ok(!alerts(r).some(a => /Regreso (mayor|en cero|sin)/.test(a)), alerts(r).join('|'));
});
test('old text strings (no counts) still parse; counts only present when > 1', () => {
  assert.deepStrictEqual(J(E.boatsFromText_('#1:SR|Huracán#2:S|Barracuda:-')).map(x => [x.barco, x.pk, x.ida, x.reg, !!x.none, x.si, x.ri]), [['', '1', true, true, false, undefined, undefined], ['Huracán', '2', true, false, false, undefined, undefined], ['Barracuda', '', false, false, true, undefined, undefined]]);
  const x = J(E.boatsFromText_('#1:S2R3'))[0]; assert.deepStrictEqual([x.si, x.ri, x.ida, x.reg], [2, 3, true, true]);
});
test('normal shapes unchanged: one booking per boat with 1 Salida + 1 Regreso customer', () => {
  const r = compute([guest(7001, [HUR, BAR]), ops(7002, [[7002001, 0, { agu: 4 }], [7002002, 1, { agu: 2 }]]), ops(7003, [[7003001, 0, { agu: 3 }], [7003002, 1, { agu: 1 }]])]);
  assert.strictEqual(status(r), 'Completa'); assert.strictEqual(txt(r), '#7002:SR|#7003:SR|Huracán:-|Barracuda:-');
  const r2 = compute([guest(7001, [HUR, BAR]), ops(7002, [[7002001, 0, { agu: 4 }], [7002002, 1, { agu: 2 }]])]);
  assert.strictEqual(status(r2), 'Incompleta'); assert.strictEqual(U.bitAlert(dep(r2), LATE), 'Falta 1 bitácora de ida y regreso');
});
test('booking without customer pks counts 1 per side (fallback)', () => {
  const r = compute([guest(7001, [HUR, BAR]), ops(7002, [[null, 0, { agu: 4 }], [null, 1, { agu: 2 }]]), ops(7003, [[null, 0, { agu: 3 }], [null, 1, { agu: 1 }]])]);
  assert.strictEqual(status(r), 'Completa'); assert.strictEqual(txt(r), '#7002:SR|#7003:SR|Huracán:-|Barracuda:-');
  const r2 = compute([guest(7001, [HUR, BAR]), ops(7002, [[null, 0, { agu: 4 }], [null, 0, { agu: 2 }]])]);
  assert.strictEqual(status(r2), 'Incompleta', 'no pks: two Salida customers = ONE ida (per booking), so 1 of 2 boats and no regreso');
});
test('capped at the number of boats; single-boat and old split shapes unchanged', () => {
  const r = compute([guest(7001, [HUR, BAR]), ops(7002, [[1, 0, { agu: 4 }], [2, 0, { agu: 4 }], [3, 0, { agu: 4 }]])]);
  assert.strictEqual(status(r), 'Falta regreso');
  const one = compute([guest(7001, [HUR]), ops(7002, [[1, 0, { agu: 4 }], [2, 1, { agu: 2 }]])]);
  assert.strictEqual(status(one), 'Completa');
});
test('wiring: rule version 32, APP_VER / CACHE v64 together', () => {
  assert.ok(Number((/BITACORA_RULE_V = '(\d+)'/.exec(code) || [])[1]) >= 32);
  const v = Number((/APP_VER='v(\d+)'/.exec(html) || [])[1]); assert.ok(v >= 64 && new RegExp('al-ops-v' + v).test(sw));
});
