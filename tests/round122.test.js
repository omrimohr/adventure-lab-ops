// Round 122: one-time read of how the FareHarbor dashboard sends custom fields (bitácora bookings only).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, test } = require('./lib');
const R = f => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8');
test('round122: only the asked bookings are kept, wherever they are in the answer', () => {
  const E = loadNew().ex, d = { bookings: [{ pk: 397893436, uuid: 'a', customers: [{ pk: 1 }] }, { pk: 5, uuid: 'guest', customers: [] }], x: { y: [{ pk: 397893677, availability: {} }] } };
  assert.deepStrictEqual(Array.from(E.fhcBuscar_(d, ['397893436', '397893677']), b => b.pk), [397893436, 397893677]);
  assert.strictEqual(E.fhcBuscar_({ pk: 397893436, uuid: 'a' }, ['397893436']).length, 1); assert.strictEqual(E.fhcBuscar_(null, ['1']).length, 0);
});
test('round122: guard set before reading, read-only, wired in rebuildPrep_', () => {
  const s = R('fhread.gs'), f = s.slice(s.indexOf('function fhPruebaCampos20261222_'));
  assert.ok(f.indexOf("setProperty('MIG_R122_FC'") > 0 && f.indexOf("setProperty('MIG_R122_FC'") < f.indexOf("leer('manifest"));
  assert.ok(/typeof fhPruebaCampos20261222_ === 'function'/.test(R('Code.gs')));
});
