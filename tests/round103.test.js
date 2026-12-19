// Round 103: cost colours 33/40/80, monthly cost score 33→80, gasolina cargas leave stock on either side
const fs = require('fs'), path = require('path'), assert = require('assert');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '../docs/index.html'), 'utf8');
test('r103 costCls thresholds 33/40/80', () => {
  const m = html.match(/const costCls=[^;]+;/); assert(m);
  const costCls = eval(m[0].replace('const costCls=', '(') .replace(/;$/, ')'));
  assert.strictEqual(costCls(33), 'ok'); assert.strictEqual(costCls(34), ''); assert.strictEqual(costCls(40), '');
  assert.strictEqual(costCls(41), 'warn'); assert.strictEqual(costCls(80), 'warn'); assert.strictEqual(costCls(81), 'bad');
  assert.strictEqual(costCls(null), '');
});
test('r103 gas: Regreso cargas also leave stock', () => {
  const G = loadNew().ex;
  const prods = [{ id: 'gas', nombre: 'Gasolina' }, { id: 'cer', nombre: 'Cerveza' }];
  const M = { field: { '1': { uso: 'producto', prod: 'gas' }, '2': { uso: 'producto', prod: 'cer' } } };
  const row = (tipo, pk, q) => [1, '', '', '', 9, tipo, 'x', pk, q, '', '', ''];
  const out = G.consumoSalida_([row('Salida', 1, 20), row('Regreso', 1, 10), row('Salida', 2, 8), row('Regreso', 2, 3)], prods, M);
  assert.strictEqual(out.gas, 30); assert.strictEqual(out.cer, 5);
});
