// Round 96: Comercial-report alert off by default (Config alerta_reporte_comercial); low-stock bell notifications + Stock tab badge
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, test, J } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
const m = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html);
const U = vm.runInNewContext(m[1] + '\n({notifBuild,notifKey,notifSplit,stockLowList,stockLowTxt,stockWho,stockAlerts})', {});
const E = loadNew().ex;

const base = { nowMs: Date.UTC(2026, 11, 17, 18), today: '2026-12-17', hhmm: '14:00', dow: 4, lastRawMs: null, salidas: [], pendMs: [], erroresHoy: 0,
  control: [{ d: '2026-12-15', est: 3 }, { d: '2026-12-16', est: 2 }] };
test('round 96: Config alerta_reporte_comercial — default no, validates sí/no, label', () => {
  
  assert.strictEqual(J(E.validateConfig_('alerta_reporte_comercial', 'Sí')).value, 'sí');
  assert.strictEqual(J(E.validateConfig_('alerta_reporte_comercial', 'si')).value, 'sí');
  assert.strictEqual(J(E.validateConfig_('alerta_reporte_comercial', 'NO')).value, 'no');
  assert.throws(() => E.validateConfig_('alerta_reporte_comercial', 'quizá'));
  assert.ok(/alerta_reporte_comercial: 'Avisar si falta el reporte de Comercial'/.test(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8')));
  assert.strictEqual(E.configFromRows_([]).alerta_reporte_comercial, 'no');
  assert.strictEqual(E.configFromRows_([['alerta_reporte_comercial', 'sí']]).alerta_reporte_comercial, 'sí');
});
test('round 96: saludAlerts_ — no "reporte" entry unless the setting is sí', () => {
  const has = o => E.saludAlerts_(Object.assign({}, base, o)).some(a => a.tipo === 'reporte');
  assert.strictEqual(has({}), false, 'no setting = off');
  assert.strictEqual(has({ alertaComercial: 'no' }), false);
  assert.strictEqual(has({ alertaComercial: 'sí' }), true, 'on = old behaviour');
});
test('round 96: getData wires the setting into saludAlerts_', () => {
  assert.ok(/alertaComercial:\s*sh\.cfg\.alerta_reporte_comercial/.test(fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8')));
});

const items = [
  { id: 'cer', name: 'Cerveza', controlStock: true, active: true, min: 60, unit: 'lata', units: 'latas' },
  { id: 'agu', name: 'Agua', controlStock: true, active: true, min: 40, unit: 'botella', units: 'botellas' },
  { id: 'ref', name: 'Refresco', controlStock: true, active: true, min: 30, unit: 'lata', units: 'latas' },
  { id: 'hie', name: 'Hielo', controlStock: false, active: true, min: 10, unit: 'bolsa', units: 'bolsas' },
  { id: 'vin', name: 'Vino', controlStock: true, active: false, min: 5, unit: 'botella', units: 'botellas' },
  { id: 'gas', name: 'Gasolina', controlStock: true, active: true, min: 0, unit: 'litro', units: 'litros' }];
const st = { cer: 40, agu: 1, ref: 40, hie: 0, vin: 0, gas: 0 };
const so = id => st[id];
test('round 96: low stock list — controlled, active, min > 0, stock < min (equal / orange zone / no min: not)', () => {
  assert.deepStrictEqual(U.stockLowList(items, so).map(i => i.id), ['cer', 'agu']);
  assert.strictEqual(U.stockLowList(items, id => id === 'cer' ? 60 : 999).length, 0, 'stock = min is not low');
});
test('round 96: text and plural', () => {
  assert.strictEqual(U.stockLowTxt(items[0], 40), 'Pedir Cerveza: 40 latas (mínimo 60)');
  assert.strictEqual(U.stockLowTxt(items[1], 1), 'Pedir Agua: 1 botella (mínimo 40)');
  assert.strictEqual(U.stockLowTxt(items[0], 0), 'Pedir Cerveza: 0 latas (mínimo 60)');
  assert.strictEqual(U.stockLowTxt(items[0], 12.5), 'Pedir Cerveza: 12.5 latas (mínimo 60)');
});
test('round 96: recipients — admin, or perm compras / inventario; others nothing', () => {
  const can = o => k => !!o[k];
  assert.strictEqual(U.stockAlerts(items, so, 'admin', can({}), '2026-12-17').length, 2);
  assert.strictEqual(U.stockAlerts(items, so, 'op', can({ compras: true }), '2026-12-17').length, 2);
  assert.strictEqual(U.stockAlerts(items, so, 'op', can({ inventario: true }), '2026-12-17').length, 2);
  assert.strictEqual(U.stockAlerts(items, so, 'op', can({ ajuste: true }), '2026-12-17').length, 0);
});
test('round 96: notifBuild adds kind stock → go Stock item; badge count = list length', () => {
  const stk = U.stockAlerts(items, so, 'admin', () => false, '2026-12-17');
  const l = U.notifBuild([], [], 'admin', [], stk);
  assert.deepStrictEqual(J(l.map(n => [n.kind, n.text, n.go])), [['stock', 'Pedir Cerveza: 40 latas (mínimo 60)', { t: 'stock', id: 'cer' }], ['stock', 'Pedir Agua: 1 botella (mínimo 40)', { t: 'stock', id: 'agu' }]]);
  assert.strictEqual(U.notifBuild([], [], 'admin').length, 0, 'old callers unchanged');
});
test('round 96: dismiss key = product + day (survives a change in the stock number, returns next day)', () => {
  const a1 = U.notifBuild([], [], 'admin', [], U.stockAlerts(items, so, 'admin', () => false, '2026-12-17'))[0];
  const nd = {}; nd[U.notifKey(a1)] = Date.parse('2026-12-17T15:00:00Z');
  const now = Date.parse('2026-12-17T18:00:00Z');
  const same = U.notifBuild([], [], 'admin', [], U.stockAlerts(items, id => id === 'cer' ? 35 : id === 'agu' ? 1 : 999, 'admin', () => false, '2026-12-17'));
  assert.strictEqual(U.notifSplit(same, nd, now).h.length, 1, 'stock 40 → 35 same day stays dismissed');
  assert.strictEqual(U.notifSplit(same, nd, now).v.length, 1, 'Agua still visible');
  const next = U.notifBuild([], [], 'admin', [], U.stockAlerts(items, so, 'admin', () => false, '2026-12-18'));
  assert.strictEqual(U.notifSplit(next, nd, now + 86400000).v.length, 2, 'next day both are back');
  // other kinds keep the old key (kind + text)
  assert.strictEqual(U.notifKey({ kind: 'bitacora', text: 'x (5 h)' }), 'bitacora|x');
});
test('round 96: wiring — notifAll, Stock tab badge, notifGo, config sheet, versions', () => {
  assert.ok(/stkA\(\)\);/.test(html) && /data-tab="stock"/.test(html) && /g\.t==='stock'/.test(html));
  assert.ok(/clave==='alerta_reporte_comercial'/.test(html));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("'al-ops-" + v + "'") > 0); assert.strictEqual(v, 'v89');
});
