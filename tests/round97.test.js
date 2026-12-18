// Round 97: gasolina crash, stock bajo arriba de Stock, Regreso en cero se quita con Revisada, reporte se refresca al vaciar la cola
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
test('round 97: gasolina view no longer calls removed gasMonths', () => {
  assert.ok(!/gasMonths\(/.test(html));
});
test('round 97: Stock screen shows the low-stock list (stockLowBox) above the search', () => {
  assert.ok(/stockLowBox\(\)\+`\s*<label class="search">/.test(html));
  assert.ok(/function stockLowBox\(\)\{const a=stkA\(\)/.test(html));
});
test('round 97: queue flush refreshes open weekly / monthly reports', () => {
  assert.ok(/if\(S\.rep&&S\.rep\.data\)\{try\{await rpFetch\(\)\}/.test(html));
  assert.ok(/if\(S\.rm&&S\.rm\.data\)\{try\{await rmFetch\(\)\}/.test(html));
});
test('round 97: server depAvisos_ clears Regreso en cero when revisada, bitErrAlerts_ skips it', () => {
  const A = loadNew().ex;
  const base = { id: '1', date: '2026-12-10', time: '06:30', item: 'x', bookings: [{}], crew: [], aj: [], alerts: 'Regreso en cero: revisar bitácora', bb: [] };
  assert.ok(A.depAvisos_(base, '2026-12-11 00:00').includes('Regreso en cero: revisar bitácora'));
  assert.ok(!A.depAvisos_(Object.assign({}, base, { rev: { by: 'x' } }), '2026-12-11 00:00').includes('Regreso en cero: revisar bitácora'));
  const d = Object.assign({}, base, { rc: true });
  assert.strictEqual(A.bitErrAlerts_([d], '2026-12-11').length, 1);
  assert.strictEqual(A.bitErrAlerts_([Object.assign({}, d, { rev: { by: 'x' } })], '2026-12-11').length, 0);
});
