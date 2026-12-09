const assert = require('assert');
const { loadNew, J, test } = require('./lib');
test('round 69d: item 694472 always pays the La Ramona rental, also without a resource; Santiago pax excluded', () => {
  const E = loadNew().ex;
  const C = E;
  const res = (pk, av, pax, sg, rec) => { const r = new Array(60).fill(''); r[0] = pk; r[3] = 'sí'; r[6] = av; r[14] = pax; r[C.RES_REC !== undefined ? 50 : 50] = rec || ''; r[51] = sg ? 'sí' : ''; return r; };
  const sal = (av, item, fecha, recs) => { const r = new Array(40).fill(''); r[0] = av; r[1] = item; r[6] = fecha; r[20] = recs || ''; return r; };
  const out = E.ramonaPorSalida_([res(1, 'A', 4, false), res(2, 'B', 3, true), res(3, 'C', 12, false, '310069:La Ramona:16'), res(4, 'D', 5, false)],
    [sal('A', 694472, '2026-12-31'), sal('B', 694472, '2026-12-31'), sal('C', 1, '2026-12-30', '310069:La Ramona:16'), sal('D', 999, '2026-12-30')], {});
  assert.deepStrictEqual(J(out.A), { mxn: 1200, pax: 4 });
  assert.deepStrictEqual(J(out.B), { mxn: 0, pax: 0 });
  assert.deepStrictEqual(J(out.C), { mxn: 2500, pax: 12 });
  assert.strictEqual(out.D, undefined);
});
