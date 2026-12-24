// Round 140: e-mail titles that are short or lack the author's nick still find the stored review. Everything INVENTED.
const assert = require('assert');
const { loadNew, test } = require('./lib');
const E = loadNew().ex;
test('round140: short titles, nick in the history title, late mail of a bad review', () => {
  const o = x => Object.assign({ id: 'RV1', s: 'TA', ref: '111', f: '2026-12-08', st: '5', au: 'Zed', ti: 'Super', tx: 'long enough text of the review', to: '', orig: 'historia' }, x);
  const b = (row, x) => !!E.rvBuscar_([row], Object.assign({ s: 'TA', ref: '', f: '2026-12-09', st: '5', au: '', ti: 'Súper', tx: '', to: '' }, x));
  assert.ok(b(o())); assert.ok(!b(o(), { f: '2026-12-12' }), 'far apart = another one');
  assert.ok(b(o({ ti: 'nickXT Superbe' }), { ti: 'Superbe' })); assert.ok(!b(o({ ti: 'nickXT Superbe', orig: 'apify' }), { ti: 'Superbe' }));
  assert.ok(!b(o({ ti: '' }), { ti: '' })); assert.ok(b(o({ ti: 'Fantastic boat day' }), { ti: 'Fantastic boat day', f: '2026-12-12' }));
  const g = (st, d) => b(o({ s: 'GY', st, tx: '', ti: '', ref: 'A' }), { s: 'GY', st, ti: '', ref: 'B', f: '2026-12-' + d });
  assert.ok(g('1', '11')); assert.ok(!g('5', '11')); assert.ok(g('5', '09'));
});
