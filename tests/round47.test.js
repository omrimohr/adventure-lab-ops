// Round 47: conteo inicial (Jesús' 5 purchases of 1 Dec 2026 → opening stock count), one-time guarded migration.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
const D = (s) => new Date(s + '-05:00');
const SPEC = [['C1796138010919', 'cer', 301, 15.41, '2026-12-01T10:13:30'], ['C1796138146188', 'agu', 189, 2.728, '2026-12-01T10:15:46'], ['C1796138194499', 'ref', 344, 10.74, '2026-12-01T10:16:34'],
  ['C1796138227208', 'vin', 36, 180, '2026-12-01T10:17:07'], ['C1796138248796', 'gas', 280, 23.99, '2026-12-01T10:17:28']];

function env(opts) {
  opts = opts || {};
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), G = loadNew(fe), g = n => G.get(n);
  const mk = (name, hdr) => { const sh = ss.insertSheet(name); sh.appendRow(g(hdr)); return sh; };
  const shC = mk('Compras', 'COMPRA_HEADERS'), shA = mk('Ajustes', 'AJUSTE_HEADERS'), shS = mk('Salidas', 'SAL_HEADERS'), shB = mk('Bitácora', 'BIT_HEADERS');
  const comp = (id, d, pid, q, p, reg, estado) => shC.appendRow([id, d, 'Prov', pid, q, p, q * p, '', '', '', estado || 'activa', reg, 'Jesus', '']);
  comp('C-old', '2026-11-20', 'cer', 100, 15, D('2026-11-20T09:00:00'));
  comp('C-late', '2026-12-01', 'agu', 50, 3, D('2026-12-01T15:00:00')); // after the count moment: not part of the system stock then
  SPEC.forEach(x => { if (!(opts.skip || []).includes(x[1])) comp(x[0], '2026-12-01', x[1], x[2], x[3], D(x[4])); });
  shA.appendRow(['2026-11-25', 'cer', -20, 'Merma', '', 'Omri', D('2026-11-25T10:00:00'), '']);
  const dep = (av, ini) => { const r = new Array(g('SAL_HEADERS').length).fill(''); r[0] = av; r[2] = 'Tour ' + av; r[6] = new Date(ini); shS.appendRow(r); };
  const bit = (av, tipo, campo, q) => shB.appendRow([av, '2026-11-30', '09:00', 'T', 'bk' + av, tipo, campo, 9000 + campo.length, q, '', '', '']);
  dep('a1', '2026-11-30T14:00:00Z'); bit('a1', 'Salida', 'Cerveza', 10); bit('a1', 'Regreso', 'Cerveza', 4);   // 6 beers before the count
  dep('a2', '2026-12-01T14:00:00Z'); bit('a2', 'Salida', 'Vino (botellas)', 2); bit('a2', 'Regreso', 'Vino (botellas)', 1); // 09:00 Cancún (before 10:13): 1 bottle
  dep('a3', '2026-12-01T16:00:00Z'); bit('a3', 'Salida', 'Coca-Cola', 5); bit('a3', 'Regreso', 'Coca-Cola', 0); // 11:00 Cancún: after the count
  return { ss, fe, G, E: G.ex, shC, shA, shS };
}
const bodyRows = sh => sh._d.rows.slice(1).filter(r => r.some(v => v !== ''));

test('conteoInicialPlan_: counted − system, Motivo Conteo inicial, cid mig-r47-<id>, original Registrado; zero difference writes nothing', () => {
  const E = loadNew().ex;
  const reg = { cer: D('2026-12-01T10:13:30') };
  const r = J(E.conteoInicialPlan_({ cer: 301, agu: 189, ref: 344, vin: 36, gas: 280 }, { cer: -347, agu: -35, ref: -155, vin: -1, gas: -195 }, reg));
  assert.deepStrictEqual(r.map(x => [x[1], x[2]]), [['cer', 648], ['agu', 224], ['ref', 499], ['vin', 37], ['gas', 475]]);
  assert.deepStrictEqual(r[0].slice(0, 5), ['2026-12-01', 'cer', 648, 'Conteo inicial', 'Conteo inicial de Jesus (registrado como compra por error)']);
  assert.strictEqual(r[0][5], 'Jesus'); assert.strictEqual(r[0][7], 'mig-r47-cer'); assert.strictEqual(r[0][6], reg.cer.toISOString());
  assert.deepStrictEqual(J(E.conteoInicialPlan_({ cer: 5 }, { cer: 5 }, {})), [], 'nothing differs');
  assert.strictEqual(J(E.conteoInicialPlan_({ cer: 1.1 }, { cer: 1 }, {}))[0][2], 0.1, 'float noise rounded');
});

test('conteoInicialSistema_: ledger right before 10:13 without the 5 purchases (later purchase, later departure excluded)', () => {
  const e = env();
  const ids = e.E.CI_COMPRAS.map(c => c[0]);
  const s = J(e.E.conteoInicialSistema_(e.ss, ids, new Date('2026-12-01T10:13:00-05:00').getTime()));
  assert.strictEqual(s.cer, 100 - 6 - 20); assert.strictEqual(s.vin, -1); assert.ok(!s.agu && !s.ref && !s.gas, 'nothing before the count');
});

test('migration: 5 purchases annulled like the app, 5 Ajustes rows Conteo inicial, costs, Config, guard; second run changes nothing', () => {
  const e = env(), E = e.E;
  const r = J(E.migrateConteoInicial20261201_(e.ss));
  assert.deepStrictEqual(r, { annulled: 5, ajustes: 5, missing: 0 });
  const comp = bodyRows(e.shC);
  SPEC.forEach(x => { const row = comp.find(c => c[0] === x[0]); assert.strictEqual(row[10], 'anulada'); assert.ok(/^Anulada \d{4}-\d{2}-\d{2}: Round 47: era conteo inicial \(inventario\), no compra$/.test(row[8]), row[8]); });
  assert.strictEqual(comp.find(c => c[0] === 'C-old')[10], 'activa'); assert.strictEqual(comp.find(c => c[0] === 'C-late')[10], 'activa');
  const aj = bodyRows(e.shA).filter(a => a[3] === 'Conteo inicial');
  assert.deepStrictEqual(aj.map(a => [a[1], a[2], a[7]]), [['cer', 301 - 74, 'mig-r47-cer'], ['agu', 189, 'mig-r47-agu'], ['ref', 344, 'mig-r47-ref'], ['vin', 37, 'mig-r47-vin'], ['gas', 280, 'mig-r47-gas']]);
  aj.forEach(a => { assert.strictEqual(a[5], 'Jesus'); assert.strictEqual(a[0], '2026-12-01'); });
  assert.strictEqual(aj[0][6].getTime(), D('2026-12-01T10:13:30').getTime());
  assert.strictEqual(e.ss.getSheetByName('Conteos'), null, 'no Conteos row');
  const prod = {}; bodyRows(e.ss.getSheetByName('Productos')).forEach(p => { prod[p[0]] = p[8]; });
  assert.deepStrictEqual([prod.agu, prod.ref, prod.vin, prod.cer, prod.gas], [2.728, 10.74, 180, 15.41, 23.99]);
  assert.strictEqual(e.G.get('readConfig_')(e.ss).gasolina_precio, '23.99');
  const est = bodyRows(e.ss.getSheetByName('Estimados')).filter(x => x[1] === 'gas_precio');
  assert.ok(est.length === 1 && est[0][2] === 23.99 && est[0][7] === 'manual', JSON.stringify(est));
  const log = bodyRows(e.ss.getSheetByName('Cambios config'));
  assert.ok(log.some(l => l[1] === 'Round 47 (Omri)' && l[3] === 'gasolina_precio' && String(l[7]) === '23.99'));
  assert.strictEqual(e.fe.props.REBUILD_PENDING, '1'); assert.strictEqual(e.fe.props.MIG_R47_CI, '1');
  // second run: guard → nothing
  const snap = () => JSON.stringify(Object.keys(e.ss._sheets).map(n => e.ss._sheets[n]._d.rows));
  const before = snap();
  assert.deepStrictEqual(J(E.migrateConteoInicial20261201_(e.ss)), { skipped: true }); assert.strictEqual(snap(), before);
  // guard lost but data present: still no change to the ledger (annulled skipped, cid dedupe, same costs)
  delete e.fe.props.MIG_R47_CI;
  assert.deepStrictEqual(J(E.migrateConteoInicial20261201_(e.ss)), { annulled: 0, ajustes: 0, missing: 0 });
  assert.strictEqual(bodyRows(e.shA).filter(a => a[3] === 'Conteo inicial').length, 5);
  assert.strictEqual(bodyRows(e.shC).find(c => c[0] === SPEC[0][0])[8].split(' | ').length, 1, 'annulment note not duplicated');
});

test('stock after the migration: Ajustes Conteo inicial is a normal move (system = counted), label "Ajuste · Conteo inicial"', () => {
  const e = env(); e.E.migrateConteoInicial20261201_(e.ss);
  const prodRows = e.G.get('readProdRows_')(e.ss), compras = e.G.get('groupCompras_')(e.G.get('readTab_')(e.ss, 'Compras', e.G.get('COMPRA_HEADERS')));
  const items = e.G.get('buildItems_')(prodRows, e.G.get('lastCostFrom_')(compras));
  const ajustes = e.G.get('readTab_')(e.ss, 'Ajustes', e.G.get('AJUSTE_HEADERS')).filter(r => r[1] !== '');
  const salidas = e.G.get('readTab_')(e.ss, 'Salidas', e.G.get('SAL_HEADERS')).filter(r => r[0] !== '' && r[0] !== 'a3' && r[0] !== 'a2' || r[0] === 'a1');
  const bitBy = {}; e.G.get('readTab_')(e.ss, 'Bitácora', e.G.get('BIT_HEADERS')).forEach(r => { (bitBy[String(r[0])] = bitBy[String(r[0])] || []).push(r); });
  const moves = e.G.get('buildMoves_')({ items, purchases: compras, ajustes, salidas, bitBy, productos: prodRows.filter(r => r[0] !== '').map(r => ({ id: String(r[0]), campo: r[7] })), today: '2026-11-30', M: null });
  const st = J(e.G.get('stockMap_')(moves));
  assert.strictEqual(st.cer, 301, 'counted level = 301 right after the count (departures after it not in this window)');
  assert.ok(moves.some(m => m.t === 'Ajuste · Conteo inicial' && m.i === 'cer'));
});

test('weekly count and café session do not see "Conteo inicial"', () => {
  const e = env(); e.E.migrateConteoInicial20261201_(e.ss);
  const aj = e.G.get('readTab_')(e.ss, 'Ajustes', e.G.get('AJUSTE_HEADERS')).filter(r => r[3] === 'Conteo inicial');
  assert.strictEqual(aj.length, 5);
  // conteoEventos_ / conteoEstado_ (round 40)
  const ev = J(e.G.get('conteoEventos_')(e.G.get('readTab_')(e.ss, 'Ajustes', e.G.get('AJUSTE_HEADERS')), []));
  assert.deepStrictEqual(ev, [], 'no count event');
  const cfg = { conteo_dia: 'domingo', conteo_hora: '17:00', conteo_avisar: 'Jesus' };
  const st = J(e.G.get('conteoEstado_')(cfg, ev, new Date('2026-12-06T23:00:00-05:00')));
  assert.strictEqual(st.done, false);
  // café session (round 39), same mapping rebuildFinanzas_ applies to Ajustes
  const cafeAj = aj.map(a => ({ fecha: a[0], cant: Number(a[2]), mot: String(a[3]), prod: String(a[1]) }));
  assert.deepStrictEqual(J(e.E.cafeConteoFechas_(cafeAj, true)), []); assert.deepStrictEqual(J(e.E.cafeConteoFechas_(cafeAj, false)), []);
});

test('Compra ID not found: that product is skipped, one Errores row (not repeated), guard stays unset; the retry finishes', () => {
  const e = env({ skip: ['vin'] });
  const r = J(e.E.migrateConteoInicial20261201_(e.ss));
  assert.deepStrictEqual(r, { annulled: 4, ajustes: 4, missing: 1 });
  assert.strictEqual(e.fe.props.MIG_R47_CI, undefined);
  assert.ok(!bodyRows(e.shA).some(a => a[1] === 'vin' && a[3] === 'Conteo inicial'));
  const err = () => { const s = e.ss.getSheetByName('Errores'); return s ? bodyRows(s).length : 0; };
  assert.strictEqual(err(), 1);
  e.E.migrateConteoInicial20261201_(e.ss); assert.strictEqual(err(), 1, 'logged once');
  assert.strictEqual(bodyRows(e.shA).filter(a => a[3] === 'Conteo inicial').length, 4, 'retry does not double');
  e.shC.appendRow([SPEC[3][0], '2026-12-01', 'Prov', 'vin', 36, 180, 6480, '', '', '', 'activa', D(SPEC[3][4]), 'Jesus', '']);
  assert.deepStrictEqual(J(e.E.migrateConteoInicial20261201_(e.ss)), { annulled: 1, ajustes: 1, missing: 0 });
  assert.strictEqual(e.fe.props.MIG_R47_CI, '1');
  const vin = bodyRows(e.shA).find(a => a[1] === 'vin' && a[3] === 'Conteo inicial'); assert.strictEqual(vin[2], 37);
});

test('wiring: rebuildPrep_ runs it; weekly real inputs (estCompras / gas / café) filter annulled purchases', () => {
  assert.ok(/function rebuildPrep_[\s\S]*migrateConteoInicial20261201_\(ss\)/.test(code));
  assert.ok(/const compras = needCosts \? readTab_\(ss, 'Compras', COMPRA_HEADERS\)\.filter\(r => r\[0\] !== '' && !\/anul\/i\.test\(String\(r\[10\]\)\)\) : \[\];/.test(code), 'rebuildFinanzas_ compras exclude anulada');
  assert.ok(/const estCompras = compras\.filter/.test(code) && /const cafeCompras = compras\.filter/.test(code) && /gasCompras = compras\.filter/.test(code));
});
