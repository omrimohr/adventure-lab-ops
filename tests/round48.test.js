// Round 48: bitácora table counts everything that went out as used while the Regreso is missing (same as the server cost).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
test('bitRowsHtml: no regreso → used = salida (pend), note shown', () => {
  assert.ok(html.indexOf("const used=!hasO?null:bev?(hasB?Math.max(0,o-bk):o):o;") >= 0);
  assert.ok(html.indexOf('Sin regreso todavía: se cuenta como consumido todo lo que salió.') >= 0);
});
test('no server cost yet → provisional cost block (no placeholder)', () => {
  assert.ok(html.indexOf('El costo se calcula cuando la bitácora tiene salida y regreso.') < 0);
  assert.ok(html.indexOf('function provCost(d)') >= 0 && html.indexOf('Calculando… gasolina, fruta y café se suman en unos minutos.') >= 0);
});
