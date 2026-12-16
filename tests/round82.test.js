// Round 82: private item booked by an OTA (Viator) as 2 × Adult without the people field → pax 2 (real case #386223734, 244132 Private Boat Tour).
const assert = require('assert');
const { test, loadNew } = require('./lib');
const G = loadNew(); const g = { bookingPax_: G.get('bookingPax_'), PERSONA_TIPO_RE_: G.get('PERSONA_TIPO_RE_'), partySize_: G.get('partySize_'), protoGrupo_: G.get('protoGrupo_') };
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

const rate = (n, pk) => ({ pk: pk || 8763480614, minimum_party_size: n, maximum_party_size: n, customer_type: { pk: 505328, singular: 'Adult' }, customer_prototype: { display_name: n + ' Adults' } });
test('Viator party-size rate (min = max = 2, real #386223734) → pax 2', () => {
  const c = () => ({ customer_type_rate: rate(2), custom_field_values: [] });
  const r = g.bookingPax_({ customers: [c(), c()], custom_field_values: [] }, tour, M);
  assert.strictEqual(r.pax, 2); assert.strictEqual(r.alerta, '');
});
test('party-size rate with ONE customer for 4 people → pax 4 (party size wins over customer count)', () => {
  const r = g.bookingPax_({ customers: [{ customer_type_rate: Object.assign(rate(4), { customer_type: { pk: 999, singular: 'Private boat' } }), custom_field_values: [] }], custom_field_values: [] }, tour, M);
  assert.strictEqual(r.pax, 4);
});
test('partySize_: ranges (min != max) or mixed rates → null', () => {
  assert.strictEqual(g.partySize_([{ customer_type_rate: { pk: 1, minimum_party_size: 1, maximum_party_size: 10 } }]), null);
  assert.strictEqual(g.partySize_([{ customer_type_rate: rate(2, 1) }, { customer_type_rate: rate(3, 2) }]), null);
});

test('protoGrupo_: prototype name "4 Adults" on one customer → 4; no number / mixed numbers → null', () => {
  const pc = name => ({ customer_type_rate: { pk: 1, customer_prototype: { display_name: name } } });
  assert.strictEqual(g.protoGrupo_([pc('4 Adults')]), 4);
  assert.strictEqual(g.protoGrupo_([pc('2 Adults'), pc('2 Adults')]), 2);
  assert.strictEqual(g.protoGrupo_([pc('3 Adultos')]), 3);
  assert.strictEqual(g.protoGrupo_([pc('Adult')]), null);
  assert.strictEqual(g.protoGrupo_([pc('2 Adults'), pc('3 Adults')]), null);
});
test('prototype name wins over min/max party size', () => {
  const r = g.bookingPax_({ customers: [{ customer_type_rate: { pk: 1, minimum_party_size: 1, maximum_party_size: 10, customer_type: { pk: 505328, singular: 'Adult' }, customer_prototype: { display_name: '6 Adults' } }, custom_field_values: [] }], custom_field_values: [] }, tour, M);
  assert.strictEqual(r.pax, 6);
});
