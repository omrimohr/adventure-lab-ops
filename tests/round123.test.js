// Round 123: «Actualizar» also reads the bitácora and every custom field from the FareHarbor day list.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, fakeSpreadsheet, fakeEnv, test } = require('./lib');
const F = require('./fixtures');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const J = x => JSON.parse(JSON.stringify(x));
// real manifest entries (22 Dec 2026, #397893436, bitácora of La Flaca)
const mf = (pk, value, d) => ({ uri: '/x/', custom_field_uri: '/api/v1/companies/thegaiaexperience/custom-fields/' + pk + '/', custom_field_pk: pk, display_value: d, value: value, pk: 1, transportation_option: null });
const ct = (pk, n) => ({ customer_type_uri: '/api/v1/companies/thegaiaexperience/customer-types/' + pk + '/', customer_type_pk: pk, singular: n });
test('round123: manifest fields → webhook shape (dropdown text kept, checkbox, empty)', () => {
  const E = loadNew().ex;
  assert.deepStrictEqual(J(E.fhCampos_([mf(2010715, 22297721, '18'), mf(2036483, '2268.8', '2268.8'), mf(2024634, null, ''), mf(2026466, false, 'No'), mf(1152503, true, 'Yes')])),
    [[2010715, '22297721', '18'], [2036483, '2268.8', '2268.8'], [2024634, '', ''], [2026466, '', 'No'], [1152503, 'True', 'Yes']]);
  assert.strictEqual(E.fhCampos_(undefined), null);
});
test('round123: laid over the payload by field pk; name and price stay; new filled field added, empty one not; repeated field by position', () => {
  const E = loadNew().ex, p = [{ name: 'Cerveza', value: '1', display_value: '9', total_cost: { total: 500 }, custom_field: { pk: 5, name: 'Cerveza' } }, { value: 'a', display_value: 'a', custom_field: { pk: 6, name: 'X' } }, { value: 'b', display_value: 'b', custom_field: { pk: 6, name: 'X' } }];
  const o = J(E.fhPonerCampos_(p, [[5, '2', '0'], [6, 'c', 'c'], [6, 'd', 'd'], [7, '3', '4'], [8, '', '']], { 7: 'Agua' }));
  assert.deepStrictEqual(o.map(x => [x.custom_field.pk, x.custom_field.name, x.display_value]), [[5, 'Cerveza', '0'], [6, 'X', 'c'], [6, 'X', 'd'], [7, 'Agua', '4']]);
  assert.deepStrictEqual(o[0].total_cost, { total: 500 });
});
test('round123: older reading never wins; overlay without fields (before this round, or too big) keeps the webhook fields', () => {
  const E = loadNew().ex, b = () => ({ customers: [{ pk: 1, custom_field_values: [{ value: '9', display_value: '9', custom_field: { pk: 5 } }] }] });
  const ov = E.fhConv_({ pk: 1, availability: {}, customers: [{ pk: 1, customer_type: ct(1331886, 'OPS · Salida'), custom_field_values: [mf(5, 1, '0')] }] });
  assert.strictEqual(E.fhApply_(b(), ov, 1000, 2000).customers[0].custom_field_values[0].display_value, '9');
  assert.strictEqual(E.fhApply_(b(), ov, 3000, 2000).customers[0].custom_field_values[0].display_value, '0');
  assert.strictEqual(E.fhApply_(b(), { cust: {}, res: null, hl: null }, 3000, 2000).customers[0].custom_field_values[0].display_value, '9');
  const big = Object.assign({}, ov, { cfc: { 1: [[5, 'x'.repeat(60000), '0']] } }), t = E.fhOvTxt_(big);
  assert.ok(t.length < 49000); assert.strictEqual(E.fhApply_(b(), JSON.parse(t), 3000, 2000).customers[0].custom_field_values[0].display_value, '9');
});
test('round123: end to end — bitácora edit, new Regreso customer and private people arrive with Actualizar; survives a full rebuild; a newer webhook wins', () => {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss); fe.CacheService = { getScriptCache: () => ({ get: () => null, getAll: () => ({}), put() {}, putAll() {}, remove() {} }) };
  const G = loadNew(fe), X = G.ex, post = p => X.doPost({ postData: { contents: JSON.stringify(p) } });
  const rows = n => ss.getSheetByName(n)._d.rows.slice(1).filter(r => r.some(v => v !== ''));
  const S = '2026-11-20T14:00:00Z', N = '2026-11-20T17:00:00Z';
  const guest = F.booking({ pk: 7001, av: 9701, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: S, end: N, paid: 100000, customers: [F.cust(100, 'Adult')] });
  const bit = F.booking({ pk: 7002, av: 9701, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: S, end: N, customers: [F.cust(1331886, 'OPS · Salida', [F.cfv(2024635, 'Fruta (personas)', '111', '9'), F.cfv(2010715, 'Cerveza', '112', '18')])] });
  const priv = F.booking({ pk: 7003, av: 9702, item: 244132, itemName: 'Private Boat Tour', start: S, end: N, paid: 300000, customers: [F.cust(200, 'Private Tour', [F.cfv(876388, 'Number of people for Private Boat Tour', '6728490', '1')])] });
  [guest, bit, priv].forEach(post); X.ensureMapeos_(ss); X.rebuildAll();
  const fruta = () => rows('Bitácora').filter(r => String(r[4]) === '7002' && String(r[7]) === '2024635').map(r => [r[5], r[8]]);
  assert.deepStrictEqual(J(fruta()), [['Salida', 9]]);
  const pax0 = rows('Reservas').find(r => r[0] === 7003)[14];
  const c1 = bit.booking.customers[0].pk, c3 = priv.booking.customers[0].pk, av = a => ({ uri: '/api/v1/companies/thegaiaexperience/items/1/availabilities/' + a + '/', start_at: '2026-11-20T09:00:00', headline: '' });
  const man = { bookings: [
    { pk: 7002, availability: av(9701), custom_field_values: [], resource_uses: [], customers: [
      { pk: c1, checkin_status: null, customer_type: ct(1331886, 'OPS · Salida'), custom_field_values: [mf(2024635, 22689519, '0'), mf(2010715, 22297721, '20')] },
      { pk: 999777, checkin_status: null, customer_type: ct(1332005, 'OPS · Regreso'), custom_field_values: [mf(2010715, 22297711, '6')] }] },
    { pk: 7003, availability: av(9702), custom_field_values: [], customers: [{ pk: c3, checkin_status: null, customer_type: ct(200, 'Private Tour'), custom_field_values: [mf(876388, 6728494, '5')] }] }] };
  const io = { call: p => /^manifest/.test(p) ? man : { crew_members: [] }, nowMs: Date.now() + 60000 };
  const r = G.get('fhRefrescarFecha_')(ss, '2026-11-20', io); assert.strictEqual(r.ok, true);
  const chk = () => {
    assert.deepStrictEqual(J(fruta()), [['Salida', 0]]);
    assert.deepStrictEqual(J(rows('Bitácora').filter(x => String(x[4]) === '7002' && String(x[7]) === '2010715').map(x => [x[5], x[8]])), [['Salida', 20], ['Regreso', 6]]);
    assert.strictEqual(rows('Reservas').find(x => x[0] === 7003)[14], 5);
    assert.strictEqual(rows('Salidas').find(x => String(x[0]) === '9702')[9], 5);
    assert.strictEqual(rows('Reservas').filter(x => x[0] === 7001).length, 1);
  };
  assert.strictEqual(pax0, 1); chk(); X.rebuildAll(); chk();
  assert.strictEqual(rows('Raw').length, 3, 'Raw untouched');
  // a later webhook wins again
  const b2 = J(bit); b2.booking.customers[0].custom_field_values[0] = F.cfv(2024635, 'Fruta (personas)', '113', '4'); b2.booking.note = 'x';
  const lect = ss.getSheetByName('FH lecturas')._d.rows; lect.slice(1).forEach(x => { x[3] = new Date(Date.now() - 60000).toISOString(); });
  post(b2); assert.deepStrictEqual(J(fruta()), [['Salida', 4]]);
});
test('round123: the Bitácora section offers Actualizar; the one-time probe is gone', () => {
  assert.ok(/¿Cambiaste la bitácora en FareHarbor\?/.test(html));
  assert.ok(!/fhPruebaCampos/.test(fs.readFileSync(path.join(__dirname, '../apps-script/fhread.gs'), 'utf8') + fs.readFileSync(path.join(__dirname, '../apps-script/Code.gs'), 'utf8')));
});
