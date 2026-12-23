// Round 135: gastos of a boat = maintenance only; numbers of the whole year.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { J, test } = require('./lib'), { env } = require('./round101.test.js');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const E = require('./lib').loadNew().ex;
test('round135: the year adds the months, not other years nor the future; tour costs never enter gastos', () => {
  const a = [{ id: 'F', nombre: 'La Flaca', tipo: 'ponton', barco: 'La Flaca' }], d = f => ({ fecha: f, activas: 1, sg: false, dur: 2, neto: 1000, costo: 700, gasMxn: 50, gasL: 2, names: ['La Flaca'], res: [{ name: 'La Flaca', n: 4 }], hm: [] });
  const run = mes => J(E.actStats_({ assets: a, mes, today: '2026-12-23', rate: () => 4, mant: [{ id: 'F', d: '2026-11-05', v: 300 }, { id: 'F', d: '2026-12-05', v: 200 }, { id: 'F', d: '2025-12-05', v: 999 }], deps: [d('2026-11-30'), d('2026-12-01'), d('2026-12-30'), d('2025-12-01')] })).F;
  const y = run('2026'), n = run('2026-11'), m = run('2026-12');
  assert.deepStrictEqual([y.ingreso, y.gastos, y.tours, y.pax, y.efic], [2000, 500, 2, 8, 4]);
  assert.strictEqual(n.gastos + m.gastos, y.gastos); assert.strictEqual(n.ingreso + m.ingreso, y.ingreso);
});
test('round135: API takes a year with data and refuses others', () => {
  const v = env(), hoy = new Date(Date.now() - 5 * 36e5).toISOString().slice(0, 10);
  assert.strictEqual(v.api('activosStats', '0000', hoy.slice(0, 4)).mes, hoy.slice(0, 4)); assert.strictEqual(v.api('activosStats', '0000', hoy.slice(0, 7)).mes, hoy.slice(0, 7));
  assert.throws(() => v.api('activosStats', '0000', '2025'), /Mes fuera de rango/);
});
test('round135: the date sheet offers the whole year', () => { assert.ok(/dbYears\(RM_MIN,TODAY\)/.test(html)); assert.ok(/'gastos mant\.'/.test(html)); });
test('round135: the strip shows the last hour-meter reading, whatever the period', () => { assert.ok(/M\.horas===null\|\|M\.horas===undefined\?'—':h1\(M\.horas\)\):'…','horómetro'/.test(html)); });
