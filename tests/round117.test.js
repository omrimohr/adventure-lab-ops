// Round 117: no "sin nombre del barco" for tablas / kayak; horómetro "NA" = boat without hour meter.
const assert = require('assert');
const { loadNew, test } = require('./lib');
const E = loadNew().ex;
const M = E.mapeosFromRows_ ? null : null;
test('round117: hmNA_', () => {
  ['NA', 'n/a', 'N / A', 'No aplica', 'no tiene', 'sin horómetro', ' na. '].forEach(v => assert.strictEqual(E.hmNA_(v), true, v));
  ['', '1236.2', 'nada', 'Flaca', null].forEach(v => assert.strictEqual(E.hmNA_(v), false, String(v)));
});
const J = x => JSON.parse(JSON.stringify(x));
const cf = (pk, name, v) => ({ custom_field: { pk: pk, name: name }, value: v, display_value: v });
const cu = (pk, tipo, fields) => ({ pk: pk, customer_type_rate: { customer_type: { pk: tipo, singular: '' } }, custom_field_values: fields });
const bk = (pk, custs) => ({ b: { pk: pk, contact: { name: 'Bitacora' }, customers: custs } });
test('round117: bitFaltantes_ — tablas no boat name, NA horómetro accepted', () => {
  const X = loadNew().ex;
  const M = X.mapeosFromRows_([['1331886', 'OPS · Salida', 'ops salida', '', 'OK'], ['1332005', 'OPS · Regreso', 'ops regreso', '', 'OK']],
    [['2036403', 'Barco', 'barco', '', 'OK'], ['2036483', 'Horómetro salida', 'horometro salida', '', 'OK'], ['2036484', 'Horómetro regreso', 'horometro regreso', '', 'OK']], [], []);
  const sup = bk(1, [cu(11, 1331886, []), cu(12, 1332005, [])]);
  assert.strictEqual(X.bitFaltantes_([sup], M, 'sup', '2026-12-20').sinNombre, 0);
  assert.strictEqual(X.bitFaltantes_([sup], M, 'kayak', '2026-12-20').sinNombre, 0);
  assert.strictEqual(X.bitFaltantes_([sup], M, 'ponton', '2026-12-20').sinNombre, 2, 'boats still need the name');
  assert.strictEqual(X.bitFaltantes_([sup], M, 'hobie', '2026-12-20').sinNombre, 2);
  const na = bk(2, [cu(21, 1331886, [cf(2036403, 'Barco', 'Cormoran'), cf(2036483, 'Horómetro salida', 'NA')]), cu(22, 1332005, [cf(2036403, 'Barco', 'Cormoran'), cf(2036484, 'Horómetro regreso', 'n/a')])]);
  assert.deepStrictEqual(J(X.bitFaltantes_([na], M, 'ponton', '2026-12-21')), { hm: [], sinNombre: 0 });
});
