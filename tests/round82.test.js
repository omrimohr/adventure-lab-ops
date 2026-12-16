// Round 82: private item booked by an OTA (Viator) as 2 × Adult without the people field → pax 2 (real case #386223734, 244132 Private Boat Tour).
const assert = require('assert');
const { test, loadNew } = require('./lib');
const G = loadNew(); const g = { bookingPax_: G.get('bookingPax_'), PERSONA_TIPO_RE_: G.get('PERSONA_TIPO_RE_') };
const M = { tipos: { '505328': { uso: 'pax' }, '999': { uso: 'pax' } }, campos: {}, roles: {}, res: {}, afil: {} };
const cust = (pk, name) => ({ customer_type_rate: { customer_type: { pk, singular: name } }, custom_field_values: [] });
const tour = { tipo: 'privado', fields: [876388] };
test('private + 2 × Adult, no people field → pax 2, no alert', () => {
  const r = g.bookingPax_({ customers: [cust(505328, 'Adult'), cust(505328, 'Adult')], custom_field_values: [] }, tour, M);
  assert.strictEqual(r.pax, 2); assert.strictEqual(r.alerta, '');
});
test('private + non-person type (boat) without people field → still "Falta # de personas"', () => {
  const r = g.bookingPax_({ customers: [cust(999, 'Boat (up to 10)')], custom_field_values: [] }, tour, M);
  assert.strictEqual(r.pax, ''); assert.strictEqual(r.alerta, 'Falta # de personas');
});
test('custTypeName_ / PERSONA_TIPO_RE_', () => {
  ['Adult', 'Adulto', 'Child', 'Niño', 'Infant', 'Senior'].forEach(n => assert.ok(g.PERSONA_TIPO_RE_.test(n), n));
  ['Boat', 'Private Boat (up to 10)', 'Kayak'].forEach(n => assert.ok(!g.PERSONA_TIPO_RE_.test(n), n));
});
