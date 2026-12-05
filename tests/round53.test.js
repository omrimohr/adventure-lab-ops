// Round 53: stock report speed (Tours barco map read once) and annulled purchases left out of the report
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, test } = require('./lib');
const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8');
const E = loadNew().ex;
test('stockReport_: annulled purchase not in Inicial nor Compras, Final unchanged', () => {
  const items = [{ id: 'cer', name: 'Cerveza', controlStock: true, active: true, price: 15 }];
  const moves = [
    { d: '2026-12-01', i: 'cer', q: 301, c: 15, t: 'Compra', cid: 'C1' },
    { d: '2026-12-03', i: 'cer', q: -301, c: 15, t: 'Compra anulada', cid: 'C1' },
    { d: '2026-11-20', i: 'cer', q: 186, c: 15, t: 'Compra', cid: 'C0' },
    { d: '2026-12-03', i: 'cer', q: -95, c: 15, t: 'Bitácora' }];
  const r = E.stockReport_(items, moves, '2026-12-03', '2026-12-03').rows[0];
  assert.strictEqual(r.ini, 186); assert.strictEqual(r.com, 0); assert.strictEqual(r.con, 95); assert.strictEqual(r.fin, 91);
});
test('cafeKgMap_: Tours barco map read once, not per departure', () => {
  const body = app.slice(app.indexOf('function cafeKgMap_('), app.indexOf('function cafeKgFor_('));
  assert.ok(/bar = bar \|\| ensureBarco_\(ss\)/.test(body) && !/\(barcos \|\| ensureBarco_\(ss\)\)\[/.test(body));
});
