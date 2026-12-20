// Round 105: unpaid / partly paid direct bookings are estimated at the full total; app tag "sin pagar".
const assert = require('assert');
const fs = require('fs');
const { loadNew, test } = require('./lib');
test('round105: direct estimate = full total', () => {
  const E = loadNew().ex;
  assert.strictEqual(E.netEstimate_({ receipt_total: 850000, amount_paid: 0 }, null), 8500);
  assert.strictEqual(E.netEstimate_({ receipt_total: 850000, amount_paid: 300000 }, null), 8500);
  assert.strictEqual(E.netEstimate_({ receipt_total: 850000, amount_paid: 850000 }, null), 8500);
  assert.strictEqual(E.netEstimate_({ amount_paid: 50000 }, null), 500);
  assert.strictEqual(E.netEstimate_({ affiliate_company: { name: 'X' }, invoice_price: 70000, receipt_total: 90000, amount_paid: 0 }, null), 700);
});
test('round105: app sin pagar tag', () => {
  const src = fs.readFileSync(__dirname + '/../docs/index.html', 'utf8');
  const m = src.match(/const sinPagar=([^\n]+);/); assert.ok(m);
  const sinPagar = eval(m[1]);
  assert.strictEqual(sinPagar({ tot: 8500, paid: 0, aff: '' }), true);
  assert.strictEqual(sinPagar({ tot: 8500, paid: 8500, aff: '' }), false);
  assert.strictEqual(sinPagar({ tot: 8500, paid: 0, aff: 'Viator' }), false);
  assert.strictEqual(sinPagar({ tot: 8500, paid: 0, aff: '', sg: true }), false);
  assert.ok(/class="snp">sin pagar/.test(src));
});
