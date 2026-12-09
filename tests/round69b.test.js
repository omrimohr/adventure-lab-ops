// Round 69b: precioCero_ = what HE owes us is zero (affiliate: invoice price; staff login: total)
const assert = require('assert');
const { loadNew, test } = require('./lib');
const E = loadNew().ex;
const AFF = { name: 'Santiago Perez Grovas', shortname: 'santiagoperezgrovas-mxn', currency: 'MXN' };
test('affiliate: total 8500 / invoice 0 / paid 0 -> Santiago', () => {
  const b = { affiliate_company: AFF, receipt_total: 850000, invoice_price: 0, amount_paid: 0 };
  assert.strictEqual(E.precioCero_(b), true); assert.strictEqual(E.esSantiago_(b), true);
});
test('affiliate: invoice 8500 -> not Santiago', () => {
  const b = { affiliate_company: AFF, receipt_total: 850000, invoice_price: 850000, amount_paid: 0 };
  assert.strictEqual(E.precioCero_(b), false); assert.strictEqual(E.esSantiago_(b), false);
});
test('affiliate: paid > 0 -> not Santiago', () => {
  assert.strictEqual(E.esSantiago_({ affiliate_company: AFF, invoice_price: 0, amount_paid: 100 }), false);
});
test('staff login: total 8500 -> not; total 0 -> yes', () => {
  const bb = { name: 'Santiago Perez Grovas' };
  assert.strictEqual(E.esSantiago_({ booked_by: bb, receipt_total: 850000, amount_paid: 0 }), false);
  assert.strictEqual(E.esSantiago_({ booked_by: bb, receipt_total: 0, amount_paid: 0 }), true);
});
