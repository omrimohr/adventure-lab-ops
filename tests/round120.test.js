// Round 120: fruta en la bitácora; estimados recalculados con los litros reales; barcos propios que salen junto a un externo
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8'), code = fs.readFileSync(path.join(__dirname, '..', 'apps-script/Code.gs'), 'utf8');
const { ex } = loadNew();
const H = 3600000, dep = (pk, fecha, o) => Object.assign({ pk, fecha, ini: Date.parse(fecha + 'T15:00:00Z'), fin: Date.parse(fecha + 'T15:00:00Z') + 3 * H, item: 'i', barco: 'ponton', activas: 1, ext: false, own: 0, sal: true, bitG: {}, gb: ['ponton'], fp: 0, cafe: 0 }, o);
test('r120: which departures burn our fuel', () => {
  assert.ok(ex.gasPropia_(dep('a', '2026-12-08')));
  assert.ok(!ex.gasPropia_(dep('a', '2026-12-08', { ext: true })));            // only external boats
  assert.ok(ex.gasPropia_(dep('a', '2026-12-08', { ext: true, own: 1 })));     // ours next to an external one
  assert.ok(ex.gasPropia_(dep('a', '2026-12-08', { activas: 0 })));            // cancelled but it went out
  assert.ok(!ex.gasPropia_(dep('a', '2026-12-08', { activas: 0, sal: false })));
  assert.ok(!ex.gasPropia_(dep('a', '2026-12-08', { barco: 'sup' })));
});
test('r120: a mixed departure costs only our boats (staff captains), not every boat resource', () => {
  const d = [dep('m', '2026-12-08', { ext: true, own: 1, gb: ['ponton', 'ponton', 'ponton'] }), dep('x', '2026-12-08', { ext: true })];
  const g = J(ex.gasolinaEstimada_({ deps: d, rows: [], seed: { gas_ponton: 4, gas_precio: 10 } }));
  assert.strictEqual(g.m.l, 12); assert.strictEqual(g.m.mxn, 120); assert.ok(!g.x);
});
test('r120: next week = litres / hours of 4 weeks together (a week without refuel counts)', () => {
  const d = [dep('a', '2026-12-01', { bitG: { ponton: 30 } }), dep('b', '2026-12-08'), dep('c', '2026-12-15', { bitG: { ponton: 6 } })];
  const r = ex.cierreSemana_({ lunes: '2026-12-14', rows: [], seed: {}, umbral: 5, cut: '2026-12-01', ahora: '2026-12-21 06:00', deps: d, cargas: [], compras: [] });
  assert.strictEqual(r.real.gas_ponton, 2);
  assert.strictEqual(r.rows.find(x => x.semana === '2026-12-21' && x.concepto === 'gas_ponton').est, 4); // 36 L / 9 h
});
test('r120: recalculation uses one real rate for every week; no data = untouched; total litres match', () => {
  const d = [dep('a', '2026-12-01', { bitG: { ponton: 30 } }), dep('b', '2026-12-08', { fp: 5 }), dep('c', '2026-12-15', { bitG: { ponton: 6 } })];
  const old = [{ semana: '2026-11-30', concepto: 'fruta_persona', est: 20, real: null, varp: null, prom: null, calc: '', nota: '' }];
  const r = J(ex.estRecalculo_({ rows: old, deps: d, compras: [{ fecha: '2026-12-07', id: 'gas', cant: 100, precio: 24, total: 2400 }], cargas: [], cut: '2026-12-01', desde: '2026-12-01', hasta: '2026-12-21' }));
  assert.deepStrictEqual(r.vals, { gas_ponton: 4, gas_precio: 24 });
  assert.deepStrictEqual(r.rows.filter(x => x.concepto === 'gas_ponton').map(x => [x.semana, x.est]), [['2026-11-30', 4], ['2026-12-07', 4], ['2026-12-14', 4], ['2026-12-21', 4]]);
  assert.strictEqual(r.rows.find(x => x.concepto === 'fruta_persona').est, 20);
  const g = J(ex.gasolinaEstimada_({ deps: d, rows: r.rows, seed: {} }));
  assert.strictEqual(Object.values(g).reduce((a, x) => a + x.l, 0), 36);
});
test('r120: with real fruit purchases the price per person is recalculated too', () => {
  const r = J(ex.estRecalculo_({ rows: [], deps: [dep('b', '2026-12-08', { fp: 5 })], compras: [{ fecha: '2026-12-07', id: 'fru', cant: 1, precio: 60, total: 60 }], cargas: [], cut: '2026-12-01', desde: '2026-12-01', hasta: '2026-12-21' }));
  assert.strictEqual(r.vals.fruta_persona, 12);
});
test('r120: wiring', () => {
  assert.ok(/MIG_R120_EST/.test(code) && /own: p\.ext\.length/.test(code));
  assert.ok(/const extra=frutaBit\(d\)\+/.test(html));
  const f = new Function('num', 'fmt', html.match(/function frutaBit\(d,fp\)\{[\s\S]*?\n\}/)[0] + ';return frutaBit')(n => n, n => '$' + n);
  assert.ok(/Fruta · 6 pers\./.test(f({ barco: 'ponton', fp: 6, costs: { f: 120 } })) && /\$120/.test(f({ barco: 'ponton', fp: 6, costs: { f: 120 } })));
  assert.ok(/>No</.test(f({ barco: 'ponton', fp: 0 }))); assert.strictEqual(f({ barco: 'kayak', fp: 0 }), '');
});
test('r120: real case 22 Dec: external boats show the typed name, fruta per bitácora, each Capitan Externo his own boat', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script/app.gs'), 'utf8');
  assert.ok(/nom: nom, fp: frutaPersonas_\(mine/.test(app));
  const src = app.match(/const xi = xs \?[^\n]*/)[0], pick = new Function('xs', 'c', src + ' return x;');
  const xs = [['', '', '', '', '', '', 'San Arcangel (Alianza) 3000'], ['', '', '', '', '', '', 'Elizabeth (Alianza) 2700']];
  const c = n => ['', '', '', '', '', '', '', n];
  const list = xs.slice(); assert.strictEqual(pick(list, c('Elizabeth (Alianza) 2700')), xs[1]); assert.strictEqual(pick(list, c('San Arcangel (Alianza) 3000')), xs[0]);
  assert.strictEqual(pick(undefined, c('')), undefined);
  assert.ok(/x\.barco\|\|x\.nom\|\|'#'\+x\.pk/.test(html) && /Barco externo<\/span>/.test(html));
});
