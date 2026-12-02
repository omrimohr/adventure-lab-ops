// Round 42: bitácora status per bitácora booking; boat assignment is optional (unassigned = quiet note, never red)
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'docs/index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'docs/sw.js'), 'utf8');
const E = loadNew().ex;

const cf = (pk, name, value) => ({ custom_field: { pk: pk, name: name }, value: value });
const ctype = (pk, name) => ({ customer_type_rate: { customer_type: { pk: pk, singular: name } } });
const ru = (pk, rpk, name, n) => ({ pk: pk, resource: { pk: rpk, name: name, short_name: name.slice(0, 3) }, use_count: n });
const AV = 9420, D = '2026-12-01', ST = D + 'T20:30:00Z', EN = D + 'T23:30:00Z';
const guest = (pk, res) => { const p = F.booking({ pk: pk, av: AV, item: 258806, itemName: 'Shared Sailing Tour', start: ST, end: EN, paid: 100000, customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')] }); p.booking.resource_uses = res; return p; };
const FLD = { agu: [2010717, 2010724, 'Agua'] };
function ops(pk, name, vals, o) {
  o = o || {};
  const p = F.booking({ pk: pk, av: AV, item: 258806, itemName: 'Shared Sailing Tour', start: ST, end: EN, customers: [] });
  p.booking.contact = { name: name }; p.booking.affiliate_company = { name: 'OPS · Bitácora' };
  const side = (idx, ctPk, ctName, k) => Object.assign({ pk: pk * 10 + idx }, ctype(ctPk, ctName), { custom_field_values: Object.keys(vals || {}).filter(id => vals[id][k] !== null).map(id => cf(FLD[id][idx], FLD[id][2], String(vals[id][k]))) });
  p.booking.customers = [];
  if (o.sal !== false) p.booking.customers.push(side(0, 1331886, 'OPS · Salida', 0));
  if (o.reg !== false) p.booking.customers.push(side(1, 1332005, 'OPS · Regreso', 1));
  return p;
}
const compute = bookings => { const list = bookings.map((p, i) => ({ b: J(p).booking, row: i + 2 })); return J(E.computeSalida_(String(AV), list, { 258806: { tipo: 'compartido', barco: 'catamaran', fields: [] } }, new Date('2026-12-02T00:00:00Z'), {}, null)); };
const HUR = ru(1, 97101, 'Catamarán _ Huracán', 2), BAR = ru(2, 97102, 'Catamarán _ Barracuda', 2);
const alerts = r => String(r.salida[E.SAL_HEADERS.indexOf('Alertas')]).split(' | ').filter(String);
const status = r => r.salida[E.SAL_HEADERS.indexOf('Bitácora')], txt = r => r.salida[E.SAL_BOATS];

// app side (pure)
const a0 = html.indexOf('function bitParts('), a1 = html.indexOf('// Dinero: bruto'), b0 = html.indexOf('const bitAlert='), b1 = html.indexOf('const PASE_X');
const q0 = html.indexOf('const QUIET_RE='), q1 = html.indexOf('const PASE_X');
const qa = html.indexOf('const quietAlerts='), qb = html.indexOf('\n', qa);
const U = vm.runInNewContext(html.slice(a0, a1) + '\n' + html.slice(q0, q1) + '\n' + html.slice(qa, qb) + '\n' + html.slice(b0, q0) + '\n({bitParts,bitAlert,quietAlerts,QUIET_RE})', {});
const dep = (r, extra) => {
  const bb = E.boatsFromText_(txt(r)), by = {}; bb.forEach(x => { if (x.barco) by[x.barco] = 1; });
  return Object.assign({ bit: status(r), date: D, time: '14:30', end: D + ' 17:30', bookings: [1], alerts: alerts(r).join(' | '), bb: Object.keys(by).length > 1 ? J(bb) : [] }, extra || {});
};
const LATE = D + ' 18:00', EARLY = D + ' 12:00';

test('real case: 2 boats (Huracán + Barracuda), 2 bitácoras both named "Bitacora", ida + regreso filled → Completa, green, no alerts', () => {
  const r = compute([guest(7001, [HUR, BAR]), ops(394226046, 'Bitacora', { agu: [4, 2] }), ops(394261240, 'Bitacora', { agu: [3, 1] })]);
  assert.strictEqual(status(r), 'Completa'); assert.deepStrictEqual(alerts(r), []);
  assert.strictEqual(txt(r), '#394226046:SR|#394261240:SR|Huracán:-|Barracuda:-');
  const d = dep(r), p = J(U.bitParts(d, LATE));
  assert.deepStrictEqual([p.ida, p.reg, p.n, p.idaN, p.regN], ['done', 'done', 2, 2, 2]);
  assert.strictEqual(p.blocks.length, 2, 'no "sin bitácora" blocks for boats while the count is complete');
  assert.ok(p.blocks.every(b => b.barco === '' && !b.none && b.ida === 'done' && b.reg === 'done'));
  assert.strictEqual(U.bitAlert(d, LATE), '');
  // all rows stay unassigned in the Bitácora tab
  assert.ok(r.bit.length > 0 && r.bit.every(x => x[E.BIT_BARCO] === ''));
});
test('2 boats + 1 named bitácora → Incompleta; the missing boat is named', () => {
  const r = compute([guest(7001, [HUR, BAR]), ops(7002, 'Huracán', { agu: [4, 2] })]);
  assert.strictEqual(status(r), 'Incompleta'); assert.strictEqual(txt(r), 'Huracán#7002:SR|Barracuda:-'); assert.deepStrictEqual(alerts(r), []);
  const d = dep(r), p = J(U.bitParts(d, LATE));
  assert.deepStrictEqual([p.idaN, p.regN], [1, 1]);
  assert.strictEqual(U.bitAlert(d, LATE), 'Falta bitácora de ida y regreso: Barracuda');
  assert.strictEqual(U.bitAlert(d, EARLY), '', 'not started');
  assert.deepStrictEqual(p.blocks.map(b => [b.barco, !!b.none, b.ida, b.reg]), [['Huracán', false, 'done', 'done'], ['Barracuda', true, 'late', 'late']]);
});
test('2 boats + 1 unnamed bitácora → "Falta 1 bitácora de ida y regreso" (no boat name); only one anonymous missing block', () => {
  const r = compute([guest(7001, [HUR, BAR]), ops(7002, 'Bitacora', { agu: [4, 2] })]);
  assert.strictEqual(status(r), 'Incompleta');
  const d = dep(r);
  assert.strictEqual(U.bitAlert(d, LATE), 'Falta 1 bitácora de ida y regreso');
  const p = J(U.bitParts(d, LATE)); assert.deepStrictEqual(p.blocks.map(b => [b.barco, !!b.none]), [['', false], ['', true]]);
  // only ida filled: the regreso is what is missing
  const r2 = compute([guest(7001, [HUR, BAR]), ops(7002, 'Bitacora', { agu: [4, null] }, { reg: false }), ops(7003, 'Bitacora', { agu: [3, 1] })]);
  assert.strictEqual(status(r2), 'Falta regreso'); assert.strictEqual(U.bitAlert(dep(r2), LATE), 'Falta 1 bitácora de regreso');
  // 2 unnamed with only Salida in both → Falta regreso for both
  const r3 = compute([guest(7001, [HUR, BAR]), ops(7002, 'Bitacora', { agu: [4, null] }, { reg: false }), ops(7003, 'Bitacora', { agu: [3, null] }, { reg: false })]);
  assert.strictEqual(status(r3), 'Falta regreso'); assert.strictEqual(U.bitAlert(dep(r3), LATE), 'Faltan 2 bitácoras de regreso');
});
test('no bitácora at all, 2 boats: both boats named as missing; mixed named + unnamed complete = done', () => {
  const r = compute([guest(7001, [HUR, BAR])]);
  assert.strictEqual(status(r), 'Sin bitácora'); assert.strictEqual(U.bitAlert(dep(r), LATE), 'Falta bitácora de ida y regreso: Huracán, Barracuda');
  const r2 = compute([guest(7001, [HUR, BAR]), ops(7002, 'Huracán', { agu: [4, 2] }), ops(7003, 'Bitacora', { agu: [3, 1] })]);
  assert.strictEqual(status(r2), 'Completa'); assert.strictEqual(U.bitAlert(dep(r2), LATE), '');
  assert.deepStrictEqual(J(U.bitParts(dep(r2), LATE)).blocks.map(b => b.barco), ['Huracán', '']);
});
test('count is capped at the number of boats (3 bitácoras for 2 boats = 2/2); one boat is unchanged', () => {
  const r = compute([guest(7001, [HUR, BAR]), ops(7002, 'Bitacora', { agu: [1, 1] }), ops(7003, 'Bitacora', { agu: [1, 1] }), ops(7004, 'Bitacora', { agu: [1, 1] })]);
  const p = J(U.bitParts(dep(r), LATE)); assert.deepStrictEqual([p.n, p.idaN, p.regN], [2, 2, 2]); assert.strictEqual(status(r), 'Completa');
  const one = compute([guest(7001, [HUR]), ops(7002, 'Bitacora', { agu: [4, 2] })]);
  assert.strictEqual(status(one), 'Completa'); assert.strictEqual(txt(one), 'Huracán#7002:SR');
  assert.strictEqual(J(U.bitParts(dep(one), LATE)).blocks, undefined, 'single bitácora departures render as before');
});
test('one-boat mismatch alert stays in Salidas but is quiet in the app (not in ⚠ / filters)', () => {
  const r = compute([guest(7001, [HUR]), ops(7002, 'Barracuda', { agu: [4, 2] })]);
  assert.deepStrictEqual(alerts(r), ['Bitácora de Barracuda en salida de Huracán']);
  assert.deepStrictEqual(J(U.quietAlerts(dep(r))), ['Bitácora de Barracuda en salida de Huracán']);
  assert.ok(U.QUIET_RE.test('¿De qué barco es esta bitácora? (#1 x)'), 'old stored rows are hidden too');
  assert.ok(/filter\(a=>a&&!QUIET_RE\.test\(a\)&&!\/\^Sin recurso asignado\|\^Costo adicional sin monto\/\.test\(a\)\)\.concat\(noRes\(d\)/.test(html), 'depAlerts0 strips quiet alerts');
});

const M = E.mapeosFromRows_([], [['2010717', 'Agua', 'producto', 'agu', 'OK'], ['2010724', 'Agua', 'producto', 'agu', 'OK']], []);
const brow = (tipo, fpk, q, barco, pk) => [AV, D, '09:00', 'X', pk, tipo, 'Agua', fpk, q, '', '', barco];
test('Regreso > salida / Regreso en cero are checked per bitácora booking (label = boat or #pk)', () => {
  const bit = [brow('Salida', 2010717, 10, '', 11), brow('Regreso', 2010724, 4, '', 11), brow('Salida', 2010717, 1, '', 22), brow('Regreso', 2010724, 3, '', 22)];
  assert.deepStrictEqual(J(E.bitErrores_(bit, null, M)), [], 'summed: hidden');
  const r = J(E.bitErroresBarcos_(bit, null, M)); assert.strictEqual(r.length, 1); assert.strictEqual(r[0].barco, '#22');
  assert.strictEqual(E.bitErrorTexto_(r[0]), 'Regreso mayor que salida: Agua 1 → 3 (#22)');
  const z = [brow('Salida', 2010717, 4, '', 11), brow('Regreso', 2010724, 2, '', 11), brow('Salida', 2010717, 4, '', 22), brow('Regreso', 2010724, 0, '', 22)];
  assert.deepStrictEqual(J(E.regresoCeroBarcos_(z, null, M)), ['#22']); assert.strictEqual(E.regresoCeroTexto_('#22'), 'Regreso en cero: revisar bitácora (#22)');
  // assigned bookings use the boat name; same boat merged
  const named = bit.map(x => x.slice()); named.forEach(x => { x[11] = x[4] === 11 ? 'Huracán' : 'Barracuda'; });
  assert.strictEqual(J(E.bitErroresBarcos_(named, null, M))[0].barco, 'Barracuda');
  // old split shape (Salida booking + Regreso booking, unnamed): compared together, no false "sin salida"
  const split = [brow('Salida', 2010717, 4, '', 11), brow('Regreso', 2010724, 2, '', 22)];
  assert.deepStrictEqual(J(E.bitErroresBarcos_(split, null, M)), []); assert.strictEqual(E.bitGrupos_(split).length, 1);
  // single bitácora: as before
  assert.strictEqual(E.bitErrorTexto_(J(E.bitErroresBarcos_(bit.slice(2), null, M))[0]), 'Regreso mayor que salida: Agua 1 → 3');
});
test('boatsFromText_ parses assigned, unassigned and missing entries', () => {
  assert.deepStrictEqual(J(E.boatsFromText_('Huracán#7:SR|#8:S|Barracuda:-')), [
    { barco: 'Huracán', pk: '7', ida: true, reg: true, none: false }, { barco: '', pk: '8', ida: true, reg: false, none: false }, { barco: 'Barracuda', pk: '', ida: false, reg: false, none: true }]);
  assert.deepStrictEqual(J(E.boatsFromText_('')), []);
});
test('app wiring: one block per bitácora with its own dots, quiet "Sin barco" note, no "Sin barco asignado" group; gas uses boat resources when a bitácora is unassigned; versions', () => {
  assert.ok(/bp\.blocks\.forEach/.test(html) && /Sin barco · pon el nombre del barco en FareHarbor \(contacto\)/.test(html) && /· sin bitácora/.test(html) && !/Sin barco asignado/.test(html));
  assert.ok(/'Bitácora #'\+esc\(x\.pk\)/.test(html));
  assert.ok(!/¿De qué barco es esta bitácora\? \(#/.test(fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*/g, '')));
  assert.ok(/b\.some\(x => !x\[BIT_BARCO\]\)/.test(fs.readFileSync(path.join(ROOT, 'apps-script/Code.gs'), 'utf8')));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 37);
  assert.ok(Number(E.BITACORA_RULE_V) >= 20);
});
