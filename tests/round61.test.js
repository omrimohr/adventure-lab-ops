// Round 61: runs past the 6-min limit on slow Google days → step timings + tighter warm-up / phase-3 limits
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, test } = require('./lib');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script/Code.gs'), 'utf8');
const E = loadNew().ex;
test('rebuildFinanzas_ records T_FIN_STEPS (and the Sistema tab lists it)', () => {
  const b = code.slice(code.indexOf('function rebuildFinanzas_(opts)'));
  assert.ok(/const fm = finMarks_\(tFin0\)/.test(b) && /fm\('lecturas'\)/.test(b) && /fm\('escribir Costos salida'\)/.test(b) && /fm\(null\)/.test(b));
  assert.ok(E.SISTEMA_KEYS.indexOf('T_FIN_STEPS') >= 0);
});
test('limits: phase 3 only starts in the same run before 90 s; warm-up only before 120 s', () => {
  assert.strictEqual(E.rebuildPuedeIniciar_(3, 89000, false), true); assert.strictEqual(E.rebuildPuedeIniciar_(3, 91000, false), false);
  assert.strictEqual(E.rebuildPuedeIniciar_(3, 300000, true), true, 'first phase of a run always starts');
});
