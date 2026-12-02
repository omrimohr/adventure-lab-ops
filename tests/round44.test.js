// Round 44: a bitácora split in two bookings (Ida only + Regreso only) is ONE bitácora (pairBits_).
const assert = require('assert');
const { loadNew, test } = require('./lib');
const E = loadNew().ex;
const P = l => E.pairBits_(l).map(x => (x.none ? '-' + x.barco : (x.barco || '?') + ':' + x.pks.join('+') + ':' + (x.ida ? 'S' : '') + (x.reg ? 'R' : '')));

test('real case 1 Dec: two unnamed halves -> one bitácora with Ida + Regreso', () => {
  assert.deepStrictEqual(P([{ barco: '', pk: '394226046', ida: true, reg: false }, { barco: '', pk: '394261240', ida: false, reg: true }]), ['?:394226046+394261240:SR']);
});
test('unnamed half joins the only named booking with the other side', () => {
  assert.deepStrictEqual(P([{ barco: 'Huracán', pk: '1', ida: true, reg: false }, { barco: '', pk: '2', ida: false, reg: true }, { barco: 'Barracuda', none: true }]), ['Huracán:1+2:SR', '-Barracuda']);
});
test('ambiguous (two named candidates) -> not merged', () => {
  assert.deepStrictEqual(P([{ barco: 'A', pk: '1', ida: true, reg: false }, { barco: 'B', pk: '2', ida: true, reg: false }, { barco: '', pk: '3', ida: false, reg: true }]), ['A:1:S', 'B:2:S', '?:3:R']);
});
test('complete bitácoras untouched; two named halves are never merged', () => {
  assert.deepStrictEqual(P([{ barco: '', pk: '1', ida: true, reg: true }, { barco: 'A', pk: '2', ida: true, reg: false }, { barco: 'B', pk: '3', ida: false, reg: true }]), ['?:1:SR', 'A:2:S', 'B:3:R']);
});
