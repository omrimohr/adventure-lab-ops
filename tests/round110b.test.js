const assert = require('assert'); const fs = require('fs'); const { test } = require('./lib');
test('round110b: FH reader recompute passes the Tours map (not the barco map) and history is recalculated', () => {
  const s = fs.readFileSync(__dirname + '/../apps-script/fhread.gs', 'utf8');
  assert.ok(/tours = loadTours_\(ss\)/.test(s) && /recomputeSalidas_\(ss, Object\.keys\(avs\), tours, /.test(s));
  assert.ok(!/recomputeSalidas_\([^)]*ensureBarco_/.test(s));
  assert.ok(/const BITACORA_RULE_V = '(4\d|[5-9]\d)'/.test(fs.readFileSync(__dirname + '/../apps-script/Code.gs', 'utf8')));
});
