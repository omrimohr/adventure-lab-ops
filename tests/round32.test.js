// Round 32: café (sunrise), desayuno as bitácora checkbox, fruta on SUP departures.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs');
const N = loadNew(), E = N.ex;

test('APP_VER = CACHE (>= v28), BITACORA_RULE_V >= 14', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 28);
  assert.ok(Number(E.BITACORA_RULE_V) >= 14 && E.bitacoraRuleStale_('13'));
});

test('esSunrise_: SUP (not renta) starting before 08:00; 08:00 and later no; other boats no; renta no', () => {
  assert.strictEqual(E.esSunrise_('sup', 'compartido', '06:00'), true);
  assert.strictEqual(E.esSunrise_('sup', 'privado', '07:59'), true);
  assert.strictEqual(E.esSunrise_('sup', 'compartido', '08:00'), false);
  assert.strictEqual(E.esSunrise_('sup', 'compartido', '17:30'), false);
  assert.strictEqual(E.esSunrise_('sup', 'renta', '06:00'), false);
  assert.strictEqual(E.esSunrise_('catamaran', 'compartido', '06:00'), false);
  assert.strictEqual(E.esSunrise_('sup', 'compartido', ''), false);
  assert.strictEqual(E.esSunrise_('', '', '06:00'), false);
});

test('cafeCost_ (round 39): grams/1000 × price per kg when café applies, no pax', () => {
  assert.strictEqual(E.cafeCost_(true, 150, 240), 36);
  assert.strictEqual(E.cafeCost_(true, 150, 0), 0);
  assert.strictEqual(E.cafeCost_(true, 0, 240), 0);
  assert.strictEqual(E.cafeCost_(false, 150, 240), 0);
  assert.strictEqual(E.cafeCost_(true, '100', '12.5'), 1.25);
});

test('cafe_persona config: default 15, number >= 0, comma ok, invalid rejected, bad stored value falls back', () => {
  assert.strictEqual(E.configFromRows_([]).cafe_persona, '15');
  assert.deepStrictEqual(J(E.validateConfig_('cafe_persona', '20')), { key: 'cafe_persona', value: '20' });
  assert.deepStrictEqual(J(E.validateConfig_('cafe_persona', '0')), { key: 'cafe_persona', value: '0' });
  assert.deepStrictEqual(J(E.validateConfig_('cafe_persona', '12,5')), { key: 'cafe_persona', value: '12.5' });
  ['-1', 'abc', '', '5000'].forEach(v => assert.throws(() => E.validateConfig_('cafe_persona', v), /inválido/, v));
  assert.strictEqual(E.configFromRows_([['cafe_persona', 'xx']]).cafe_persona, '15');
  assert.strictEqual(E.configFromRows_([['cafe_persona', '18']]).cafe_persona, '18');
});

// ---- desayuno checkbox ----
const M = E.mapeosFromRows_([], [['3000001', 'Desayuno', 'desayuno', '', 'OK'], ['3000002', 'Otro', 'ignorar', '', 'OK']], []);
const bit = (pk, name, qty, txt) => ['9', 'x', 'y', 'z', 'w', 'Regreso', name, pk, qty, txt];
test('USOS_CF includes desayuno; unknown OPS field named "desayuno" is guessed as desayuno', () => {
  assert.ok(E.USOS_CF.indexOf('desayuno') >= 0);
  assert.strictEqual(E.guessFieldUso_('Desayuno incluido', 1, { ops: true }).uso, 'desayuno');
  assert.strictEqual(E.guessFieldUso_('Desayuno incluido', 1, { ops: false }).uso, 'ignorar');
});
test('desayunoMarcado_: null without a desayuno row; true when ticked (qty > 0 or yes/true/sí/x/1); false when unticked', () => {
  assert.strictEqual(E.desayunoMarcado_([], M), null);
  assert.strictEqual(E.desayunoMarcado_([bit('3000002', 'Otro', 1, '')], M), null);
  ['true', 'Yes', 'sí', 'checked', 'x', '1'].forEach(t => assert.strictEqual(E.desayunoMarcado_([bit('3000001', 'Desayuno', '', t)], M), true, t));
  assert.strictEqual(E.desayunoMarcado_([bit('3000001', 'Desayuno', 2, '')], M), true);
  ['false', 'No', '', 'maybe'].forEach(t => assert.strictEqual(E.desayunoMarcado_([bit('3000001', 'Desayuno', '', t)], M), false, t));
  assert.strictEqual(E.desayunoMarcado_([bit('3000001', 'Desayuno', '', 'false'), bit('3000001', 'Desayuno', '', 'true')], M), true);
});
test('desayunoAplica_: checkbox wins for any tour; no row → default ON only for sunrise', () => {
  const on = [bit('3000001', 'Desayuno', '', 'true')], off = [bit('3000001', 'Desayuno', '', 'false')];
  assert.strictEqual(E.desayunoAplica_([], M, true), true);
  assert.strictEqual(E.desayunoAplica_([], M, false), false);
  assert.strictEqual(E.desayunoAplica_(on, M, false), true);
  assert.strictEqual(E.desayunoAplica_(off, M, true), false);
  assert.strictEqual(E.desayunoAplica_(on, M, true), true);
});

// ---- fruta ----
test('frutaElegible_: boats + SUP (not renta); kayak / otro / SUP renta no', () => {
  ['ponton', 'catamaran', 'monocasco', 'hobie'].forEach(b => assert.strictEqual(E.frutaElegible_(b, 'compartido'), true, b));
  assert.strictEqual(E.frutaElegible_('sup', 'compartido'), true);
  assert.strictEqual(E.frutaElegible_('sup', 'privado'), true);
  assert.strictEqual(E.frutaElegible_('sup', 'renta'), false);
  assert.strictEqual(E.frutaElegible_('kayak', 'compartido'), false);
  assert.strictEqual(E.frutaElegible_('otro', ''), false);
});
test('allocateFruta_: a SUP departure takes part in the spread (pax when no fruta personas)', () => {
  const r = E.allocateFruta_([{ fecha: '2026-03-10', hasta: '2026-03-10', total: 300 }], [{ pk: 'a', fecha: '2026-03-10', fruta: 0, pax: 2 }, { pk: 'b', fecha: '2026-03-10', fruta: 0, pax: 4 }]);
  assert.deepStrictEqual([r.porSalida.a, r.porSalida.b], [100, 200]);
  assert.ok(/frutaElegible_\(barco, tipo\) \? frutaPersonas_/.test(code), 'round 36/37: the cost uses the per-person estimate');
});

// ---- end to end ----
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  fe.Utilities = Object.assign({}, require('./lib').loadGs([''], {}).ctx.Utilities, {});
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
const CH = J(N.get('COSTO_HEADERS'));
const crewE = [F.crew(F.role(11, 'Capitan', 'Captain'), 'Juan Pérez', 'juan')];
const sup = (pk, av, item, start, end, extra) => F.booking({ pk: pk, av: av, item: item, itemName: 'SUP ' + item, start: start, end: end, paid: 100000, crew: crewE,
  customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')].concat(extra || []) });
function built() {
  const e = env();
  const D = F.cfv(3000001, 'Desayuno', 'true'), N0 = F.cfv(3000001, 'Desayuno', 'false');
  // 2026-03-10: A sunrise (06:00 Cancún) no desayuno row · B sunset 15:00 no row · C sunset with ticked checkbox · D sunrise unticked
  e.post(sup(8001, 9201, 244134, '2026-03-10T11:00:00Z', '2026-03-10T13:00:00Z'));
  e.post(sup(8002, 9202, 244135, '2026-03-10T20:00:00Z', '2026-03-10T22:00:00Z'));
  e.post(sup(8003, 9203, 244135, '2026-03-11T20:00:00Z', '2026-03-11T22:00:00Z'));
  e.post(sup(8004, 9203, 244135, '2026-03-11T20:00:00Z', '2026-03-11T22:00:00Z', [F.cust(1332005, 'OPS · Regreso', [D])]));
  e.post(sup(8005, 9204, 244134, '2026-03-12T11:00:00Z', '2026-03-12T13:00:00Z'));
  e.post(sup(8006, 9204, 244134, '2026-03-12T11:00:00Z', '2026-03-12T13:00:00Z', [F.cust(1332005, 'OPS · Regreso', [N0])]));
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  ['244134', '244135'].forEach(pk => e.G.ex.setMapeo('0000', 'item', pk, { tipo: 'compartido', barco: 'sup', bitacora: 'sí', fields: '' }));
  e.G.ex.rebuildAll();
  return e;
}
test('Costos salida: Café column at the END; sunrise gets café + default desayuno; sunset none; checkbox overrides; total follows', () => {
  const e = built(), c = e.rows('Costos salida'), by = pk => c.find(r => String(r[0]) === pk), col = n => CH.indexOf(n);
  assert.deepStrictEqual(CH.slice(-6, -4), ['Café (MXN)', 'Café (g)']);
  const get = (pk, n) => by(pk)[col(n)];
  assert.ok(by('9201'), 'sunrise departure exists');
  assert.deepStrictEqual([get('9201', 'Pax'), get('9201', 'Café (MXN)'), get('9201', 'Desayuno (MXN)')], [2, 36, 200], 'sunrise: 150 g × $240/kg café (round 39), default desayuno 2 × 100');
  assert.deepStrictEqual([get('9202', 'Café (MXN)'), get('9202', 'Desayuno (MXN)')], [0, 0], 'sunset SUP: nothing (was 200 before round 32)');
  assert.deepStrictEqual([get('9203', 'Café (MXN)'), get('9203', 'Desayuno (MXN)')], [0, 200], 'sunset with ticked checkbox: desayuno, no café');
  assert.deepStrictEqual([get('9204', 'Café (MXN)'), get('9204', 'Desayuno (MXN)')], [36, 0], 'sunrise with unticked checkbox: café stays, desayuno 0');
  ['9201', '9204'].forEach(pk => {
    const sum = ['Bebidas (MXN)', 'Hielo (MXN)', 'Gasolina (MXN)', 'Fruta (MXN)', 'Desayuno (MXN)', 'Café (MXN)', 'Tripulación (MXN)', 'Costos adicionales (MXN)', 'Ajustes (MXN)'].reduce((a, n) => a + (Number(get(pk, n)) || 0), 0);
    assert.ok(Math.abs(get(pk, 'Costo total (MXN)') - sum) < 0.02, 'Costo total includes café ' + pk);
  });
});
test('cafe_gramos_salida from config changes the café; getData costs.cafe / costs.cafeG', () => {
  const e = built(); e.G.ex.setConfig('0000', 'cafe_gramos_salida', '200'); e.G.ex.rebuildAll();
  const d = J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31')).deps;
  assert.strictEqual(d.find(x => x.id === '9201').costs.cafe, 48); assert.strictEqual(d.find(x => x.id === '9201').costs.cafeG, 200);
  assert.strictEqual(d.find(x => x.id === '9202').costs.cafe, 0);
});

test('app wiring: Costos line "Café · N g" (round 39), Desayuno chip, config inputs, label', () => {
  assert.ok(/Café\$\{c\.cafeG\?' · '\+num\(c\.cafeG\)\+' g'/.test(html) && /c\.cafe\?/.test(html));
  assert.ok(/\['desayuno','Desayuno'\]/.test(html));
  assert.ok(/cafe_gramos_salida/.test(html) && /MXN por persona/.test(html));
  assert.ok(/cafe_persona: 'Café por persona \(obsoleto\)'/.test(read('apps-script/app.gs')));
});
