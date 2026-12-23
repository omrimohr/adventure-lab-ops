// Round 133: FareHarbor's daily report is late, so bookings of the last 3 h never make a difference by themselves (real case 22 Dec 22:42)
const assert = require('assert'); const { loadNew, J, test } = require('./lib');
const { ex } = loadNew(), now = Date.parse('2026-12-23T03:42:00Z'), old = '2026-12-20T10:00:00Z';
const R = (st, d, cr, ult) => { const r = Array(52).fill(''); r[2] = st; r[9] = d; r[25] = cr || old; r[26] = new Date(ult || cr || old); return r; };
const C = (n23, n24, res) => J(ex.fhmComparar_([{ availability_start_date: '2026-12-23', booking_count: n23 }, { availability_start_date: '2026-12-24', booking_count: n24 }], res, '2026-12-23', '2026-12-24', now));
test('round133: new booking (22:20) and one moved to another day are not «de más»', () => {
  const res = [R('booked', '2026-12-23'), R('booked', '2026-12-23', '2026-12-23T03:20:19Z'), R('booked', '2026-12-24'), R('booked', '2026-12-24', '2026-12-23T03:29:55Z')];
  assert.deepStrictEqual(C(1, 1, res), []); assert.deepStrictEqual(C(2, 2, res), []);
  assert.deepStrictEqual(C(1, 2, [R('booked', '2026-12-23'), R('booked', '2026-12-24'), R('rebooked', '2026-12-24', old, '2026-12-23T03:30:00Z')]), [], 'just moved away, report still has it');
});
test('round133: real differences still warn, with the full app count', () => {
  const res = [R('booked', '2026-12-23'), R('booked', '2026-12-23'), R('booked', '2026-12-23', '2026-12-23T03:20:19Z'), R('booked', '2026-12-24')];
  assert.deepStrictEqual(C(1, 1, res), [['2026-12-23', 1, 3]]); assert.deepStrictEqual(C(4, 1, res), [['2026-12-23', 4, 3]]);
});
