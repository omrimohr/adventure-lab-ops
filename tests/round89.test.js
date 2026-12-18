// Round 89: boat net income split by people (resource units) instead of equally.
const assert = require('assert');
const { loadNew, J, test } = require('./lib');
const E = loadNew().ex;
const assets = [{ id: 'H', nombre: 'Huracán', tipo: 'catamaran', barco: 'Huracán' }, { id: 'B', nombre: 'Barracuda', tipo: 'catamaran', barco: 'Barracuda' }];
const T = '2026-12-17';
test('round 89: boatShares_ 8/4 -> 2/3 and 1/3; no counts -> equal; one boat -> all', () => {
  const r = E.boatShares_([8, 4]); assert.ok(Math.abs(r[0] - 2 / 3) < 1e-9 && Math.abs(r[1] - 1 / 3) < 1e-9);
  assert.deepStrictEqual(J(E.boatShares_([0, 0])), [0.5, 0.5]);
  assert.deepStrictEqual(J(E.boatShares_([5])), [1]); assert.deepStrictEqual(J(E.boatShares_([0])), [1]);
  assert.deepStrictEqual(J(E.boatShares_([6, 0])), [1, 0]);
});
test('round 89: boatIngreso_ by people from resource units', () => {
  const deps = [{ fecha: '2026-12-02', neto: 1200, names: ['Catamarán _ Huracán', 'Catamarán _ Barracuda'], res: [{ name: 'Catamarán _ Huracán', n: 8 }, { name: 'Catamarán _ Barracuda', n: 4 }] }];
  const r = J(E.boatIngreso_(assets, deps, T)); assert.ok(Math.abs(r.H - 800) < 1e-6 && Math.abs(r.B - 400) < 1e-6);
});
test('round 89: no counts -> equal; bitácora-only boat gets 0 when the other has pax; one boat gets all; window kept', () => {
  let r = J(E.boatIngreso_(assets, [{ fecha: '2026-12-02', neto: 1000, names: ['Huracán', 'Barracuda'], res: [{ name: 'Huracán', n: 0 }, { name: 'Barracuda', n: 0 }] }], T)); assert.deepStrictEqual([r.H, r.B], [500, 500]);
  r = J(E.boatIngreso_(assets, [{ fecha: '2026-12-02', neto: 1000, names: ['Huracán', 'Barracuda'] }], T)); assert.deepStrictEqual([r.H, r.B], [500, 500]);
  r = J(E.boatIngreso_(assets, [{ fecha: '2026-12-02', neto: 1000, names: ['Huracán', 'Barracuda'], res: [{ name: 'Huracán', n: 6 }] }], T)); assert.deepStrictEqual([r.H, r.B || 0], [1000, 0]);
  r = J(E.boatIngreso_(assets, [{ fecha: '2026-12-02', neto: 900, names: ['Huracán'], res: [{ name: 'Huracán', n: 3 }] }, { fecha: '2025-12-10', neto: 500, names: ['Huracán'] }], T)); assert.strictEqual(r.H, 900);
});
