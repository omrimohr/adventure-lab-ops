// Round 104: automatic jobs paused 23:00-06:00 Cancún; finRapido every 10 min; the 'no corre' warning ignores the pause.
const assert = require('assert');
const fs = require('fs');
const { loadGs, test } = require('./lib');
const src = ['Code.gs', 'app.gs', 'vendedores.gs', 'activos.gs', 'activos_seed.gs'].map(f => fs.readFileSync(__dirname + '/../apps-script/' + f, 'utf8'));
const L = () => loadGs(src, { KEEP_NOCHE: true });
const at = hhmm => Date.parse('2026-12-20T' + hhmm + ':00-05:00');
test('round104: night window 23:00-06:00 Cancun', () => {
  const E = L().ex;
  assert.ok(E.esNoche_(at('23:00'))); assert.ok(E.esNoche_(at('03:30'))); assert.ok(E.esNoche_(at('05:59')));
  assert.ok(!E.esNoche_(at('06:00'))); assert.ok(!E.esNoche_(at('22:59'))); assert.ok(!E.esNoche_(at('12:00')));
});
test('round104: triggers return at once at night', () => {
  const G = L(); const D = G.ctx.Date; const real = D.now;
  D.now = () => at('02:00');
  try {
    assert.strictEqual(G.ctx.rebuildFinanzas().noche, true);
    assert.strictEqual(G.ctx.finRapido().noche, true);
  } finally { D.now = real; }
});
test('round104: health warning does not count the night pause', () => {
  const E = L().ex;
  const last = new Date(at('22:50')).toISOString();
  assert.strictEqual(E.recalcAviso_(last, Date.parse('2026-12-21T06:20:00-05:00')), null);
  assert.ok(E.recalcAviso_(last, Date.parse('2026-12-21T08:30:00-05:00')));
  assert.ok(E.recalcAviso_(new Date(at('09:00')).toISOString(), at('12:00')));
});
