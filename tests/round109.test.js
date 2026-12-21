// Round 109: missing horómetro / boat name on the bitácora → warnings (horómetro asks before Revisada).
const assert = require('assert');
const fs = require('fs');
const { loadNew, test } = require('./lib');
const J = x => JSON.parse(JSON.stringify(x));
// mapping: customer types 1331886 OPS · Salida / 1332005 OPS · Regreso, fields 2036403 Barco / 2036483 Horómetro salida / 2036484 Horómetro regreso
const M0 = X => X.mapeosFromRows_(
  [['1331886', 'OPS · Salida', 'ops salida', '', 'OK'], ['1332005', 'OPS · Regreso', 'ops regreso', '', 'OK']],
  [['2036403', 'Barco', 'barco', '', 'OK'], ['2036483', 'Horómetro salida', 'horometro salida', '', 'OK'], ['2036484', 'Horómetro regreso', 'horometro regreso', '', 'OK']], [], []);
const cf = (pk, name, v) => ({ custom_field: { pk: pk, name: name }, value: v, display_value: v });
const cu = (pk, tipo, fields) => ({ pk: pk, customer_type_rate: { customer_type: { pk: tipo, singular: tipo === 1331886 ? 'OPS · Salida' : 'OPS · Regreso' } }, custom_field_values: fields });
const bk = (pk, contact, custs) => ({ b: { pk: pk, contact: { name: contact }, customers: custs } });
test('round109: bitFaltantes_ flags missing horómetro (motor boats) and missing boat name, from 20 Dec', () => {
  const X = loadNew().ex, M = M0(X);
  const ok = bk(1, 'Bitacora', [cu(11, 1331886, [cf(2036403, 'Barco', 'Huracán'), cf(2036483, 'Horómetro salida', '1236.2')]), cu(12, 1332005, [cf(2036403, 'Barco', 'Huracán'), cf(2036484, 'Horómetro regreso', '1,239.8')])]);
  assert.deepStrictEqual(J(X.bitFaltantes_([ok], M, 'catamaran', '2026-12-20')), { hm: [], sinNombre: 0 });
  const flaca = bk(2, 'Bitacora', [cu(21, 1331886, [cf(2036403, 'Barco', 'Flaca'), cf(2036483, 'Horómetro salida', 'Flaca')]), cu(22, 1332005, [cf(2036403, 'Barco', 'flaca')])]);
  const f = X.bitFaltantes_([flaca], M, 'ponton', '2026-12-20');
  assert.deepStrictEqual(J(f.hm), [{ barco: 'La Flaca', lado: 'salida' }, { barco: 'La Flaca', lado: 'regreso' }], 'a name typed in the horómetro is not a reading');
  assert.deepStrictEqual(J(X.bitFaltantesAlertas_(f)), ['Falta horómetro de salida y regreso (La Flaca)']);
  const noName = bk(3, 'Bitacora', [cu(31, 1331886, [cf(2036483, 'Horómetro salida', '100')]), cu(32, 1332005, [cf(2036484, 'Horómetro regreso', '103')])]);
  assert.deepStrictEqual(J(X.bitFaltantesAlertas_(X.bitFaltantes_([noName], M, 'ponton', '2026-12-21'))), ['Bitácora sin nombre del barco']);
  assert.deepStrictEqual(J(X.bitFaltantes_([flaca], M, 'ponton', '2026-12-19')), { hm: [], sinNombre: 0 }, 'before the cutoff nothing');
  assert.deepStrictEqual(J(X.bitFaltantes_([flaca], M, 'sup', '2026-12-20').hm), [], 'SUP has no engine');
  const ext = bk(4, 'Bitacora', [cu(41, 1331886, [cf(2036403, 'Barco', 'San Ángel')])]);
  assert.deepStrictEqual(J(X.bitFaltantes_([ext], M, 'ponton', '2026-12-20').hm), [], 'external boat needs no horómetro');
  const hob = bk(5, 'Bitacora', [cu(51, 1331886, [cf(2036403, 'Barco', 'Hobie Cat')])]);
  assert.deepStrictEqual(J(X.bitFaltantes_([hob], M, 'monocasco', '2026-12-20').hm), [], 'Hobie has no engine');
});
test('round109: wiring — stored alert, cleared by Revisada on both sides, horómetro asks before Revisada', () => {
  const code = fs.readFileSync(__dirname + '/../apps-script/Code.gs', 'utf8'), app = fs.readFileSync(__dirname + '/../apps-script/app.gs', 'utf8');
  const html = fs.readFileSync(__dirname + '/../docs/index.html', 'utf8');
  assert.ok(/bitFaltantesAlertas_\(bitFaltantes_\(opsBk, M, tour\.barco, fecha\)\)/.test(code) && /BITACORA_RULE_V = '(39|[4-9]\d)'/.test(code));
  assert.ok(/No show\|Regreso en cero\|Falta horómetro\|Bitácora sin nombre del barco/.test(app));
  assert.ok(/const RCERO_RE=\/\^\(Regreso en cero\|Falta horómetro\|Bitácora sin nombre del barco\)\//.test(html));
  assert.ok(/function doRev\(id,force\)/.test(html) && /HM_RE\.test\(a\)/.test(html) && /data-revforce/.test(html) && /Marcar revisado de todas formas/.test(html));
});
