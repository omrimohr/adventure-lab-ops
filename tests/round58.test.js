// Round 58: FareHarbor fields of 6 Dec 2026 (2030239 Desayuno clientes (Yak), 2030240 Desayuno instructores, 2030238 Café) mapped; old checkbox 2027414 never read from the cutover.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test } = require('./lib');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script/Code.gs'), 'utf8');
const E = loadNew().ex;
const row = (pk, uso, est) => [pk, 'n', uso, '', est, '', '', '', ''];
test('planCamposR58_: guessed / ignorar rows → target Uso; confirmed other Uso untouched; missing rows wait', () => {
  const p = J(E.planCamposR58_([row('2030239', 'ignorar', 'Nuevo – revisar'), row('2030240', 'desayuno instructor', 'Nuevo – revisar'), row('9', 'x', 'OK')], {}));
  assert.deepStrictEqual(p.rows.map(x => [x.clave, x.uso, x.change]), [['2030239', 'desayuno cliente', true], ['2030240', 'desayuno instructor', false]]);
  assert.deepStrictEqual(p.faltan, ['2030238']);
  const q = J(E.planCamposR58_([row('2030238', 'personas', 'OK')], {})); assert.strictEqual(q.rows[0].change, false, 'a Uso confirmed by a person is kept');
  const r = J(E.planCamposR58_([row('2030238', 'ignorar', 'OK')], {})); assert.strictEqual(r.rows[0].change, true);
  assert.deepStrictEqual(J(E.planCamposR58_([row('2030239', 'ignorar', '')], { '2030239': 1 })).rows, [], 'done pks are skipped');
  assert.ok(/migrateCamposR58_\(ss\)/.test(code.slice(code.indexOf('function rebuildPrep_'))), 'run from rebuildPrep_');
});
test('desayunoCosto_ from the cutover: the old checkbox alone never adds breakfast', () => {
  assert.ok(!/src: 'tick'/.test(code.slice(code.indexOf('function desayunoCosto_'), code.indexOf('function desayunoDetalle_'))));
});
