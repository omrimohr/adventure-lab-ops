// Round 46b: tab Sistema mirrors the status Script Properties.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, test } = require('./lib');
const E = loadNew().ex;
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script/Code.gs'), 'utf8');
test('sistemaRows_: one row per key, missing = empty', () => {
  const r = E.sistemaRows_({ LAST_RUN: '2026-12-03T14:00:00Z', T_FIN: '{"last":18000}' }, '2026-12-03 09:00');
  assert.strictEqual(r.length, E.SISTEMA_KEYS.length);
  assert.strictEqual(JSON.stringify(r[0]), JSON.stringify(['LAST_RUN', '2026-12-03T14:00:00Z', '2026-12-03 09:00']));
  assert.strictEqual(r.find(x => x[0] === 'LAST_FULL')[1], '');
});
test('rebuildFinanzas writes Sistema before the work, sistemaTab_ swallows errors', () => {
  const f = code.slice(code.indexOf('function rebuildFinanzas() {'));
  assert.ok(f.indexOf('sistemaTab_(ss)') < f.indexOf('rebuildPrep_(ss)'));
  const g = code.slice(code.indexOf('function sistemaTab_('), code.indexOf('function sistemaTab_(') + 600);
  assert.ok(/try \{[\s\S]*\} catch \(e\) \{\}/.test(g));
});
test('round 46c: lock-busy rows are waits, not errors', () => {
  const A = require('./lib').loadNew().ex;
  assert.strictEqual(A.esperaErr_('Sin candado: guardado en Raw, se recalcula en el próximo ciclo'), true);
  assert.strictEqual(A.esperaErr_('TypeError: x is undefined'), false);
  const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
  assert.ok(html.indexOf('En espera (aplicados después)') >= 0);
});
