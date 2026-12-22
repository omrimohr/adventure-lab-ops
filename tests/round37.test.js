// Round 37: weekly estimates (gasolina L/h × horas × precio, fruta, café) — Estimados tab, weekly close, warnings, report, app.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs');
const N = loadNew(), E = N.ex;

test('versions: APP_VER = CACHE = v33+, BITACORA_RULE_V >= 17', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 33);
  assert.ok(Number(E.BITACORA_RULE_V) >= 17 && E.bitacoraRuleStale_('16'));
});

// ---------- weeks (Monday–Sunday) ----------
test('estLunes_: Monday–Sunday weeks; label', () => {
  assert.deepStrictEqual(['2026-11-30', '2026-12-06', '2026-12-07', '2026-11-29', '2026-11-23', '2027-01-03'].map(E.estLunes_),
    ['2026-11-30', '2026-11-30', '2026-12-07', '2026-11-23', '2026-11-23', '2026-12-28']);
  assert.strictEqual(E.estSemLabel_('2026-11-30'), 'sem 30 nov'); assert.strictEqual(E.estSemLabel_('2026-12-07'), 'sem 7 dic');
});

// ---------- seed / estimate in force ----------
const SEED = J(E.estSeed_({ gasolina_precio: '25', fruta_persona: '20', cafe_persona: '15' }));
const R = (semana, concepto, est, real, varp, calc, nota) => ({ semana, concepto, est: est === undefined ? null : est, real: real === undefined ? null : real, varp: varp === undefined ? null : varp, prom: null, calc: calc || '', nota: nota || '' });
test('estSeed_: fixed L/h per group + the Config values (round 39: cafe_g seed 150 g)', () => {
  assert.deepStrictEqual(SEED, { gas_ponton: 6.1, gas_catamaran: 0.7, gas_monocasco: 0.6, gas_hobie: 0, gas_precio: 25, fruta_persona: 20, cafe_g: 150 });
  assert.strictEqual(J(E.estSeed_({ gasolina_precio: '30', fruta_persona: '12.5', cafe_persona: '0' })).fruta_persona, 12.5);
  assert.strictEqual(J(E.estSeed_({})).gas_precio, 25, 'missing Config → defaults');
});
test('estimadoDe_: its row, else the latest earlier row, else the seed', () => {
  const rows = [R('2026-12-07', 'gas_ponton', 6.5), R('2026-12-21', 'gas_ponton', 7), R('2026-12-14', 'gas_ponton', null, 6.9)];
  const f = w => J(E.estimadoDe_(rows, 'gas_ponton', w, SEED));
  assert.deepStrictEqual(f('2026-12-07'), { v: 6.5, fuente: 'fila', semana: '2026-12-07' });
  assert.deepStrictEqual(f('2026-12-14'), { v: 6.5, fuente: 'fila', semana: '2026-12-07' }, 'a row without Estimado is skipped');
  assert.deepStrictEqual(f('2026-12-28'), { v: 7, fuente: 'fila', semana: '2026-12-21' });
  assert.deepStrictEqual(f('2026-11-23'), { v: 6.1, fuente: 'semilla', semana: '' }, 'earlier weeks use the seed');
  assert.strictEqual(E.estimadosDe_(rows, '2026-12-09', SEED).gas_ponton, 6.5); assert.strictEqual(E.estimadosDe_(rows, '2026-12-09', SEED).fruta_persona, 20);
});

// ---------- gasolina cost per departure ----------
const dep = (pk, fecha, o) => Object.assign({ pk, fecha, ini: Date.parse(fecha + 'T10:00:00Z'), fin: Date.parse(fecha + 'T13:00:00Z'), item: 'T', barco: 'ponton', activas: 1, ext: false, bit: 0, fp: 0, cafe: 0 }, o || {});
test('gasolinaEstimada_: hours × L/h of the boat group × price of ITS week; external / hobie / no bookings', () => {
  const rows = [R('2026-12-07', 'gas_ponton', 5), R('2026-12-07', 'gas_precio', 30)];
  const r = J(E.gasolinaEstimada_({ rows, seed: SEED, deps: [dep('a', '2026-12-06'), dep('b', '2026-12-07'), dep('c', '2026-12-08', { barco: 'catamaran' }), dep('d', '2026-12-08', { barco: 'hobie' }),
    dep('e', '2026-12-08', { ext: true }), dep('f', '2026-12-08', { activas: 0 }), dep('g', '2026-12-08', { barco: 'sup' }), dep('h', '2026-12-08', { ini: null, fin: null })] }));
  assert.deepStrictEqual(r.a, { l: 18.3, mxn: 457.5, src: 'estimado', pe: false, h: 3, sem: '2026-11-30' }, 'Sunday = previous week → seed 6.1 L/h × 25');
  assert.deepStrictEqual([r.b.l, r.b.mxn, r.b.sem], [15, 450, '2026-12-07'], 'Monday = new week: 5 L/h × $30');
  assert.deepStrictEqual([r.c.l, r.c.mxn], [2.1, 63], 'catamarán: seed 0.7 × 3 h, price of the week');
  assert.deepStrictEqual([r.d.l, r.d.mxn], [0, 0]);
  assert.deepStrictEqual(['e', 'f', 'g'].map(k => r[k]), [undefined, undefined, undefined]);
  assert.strictEqual(r.h.h, 3, 'no times → 3 h default (gasHoras_)');
});

// ---------- weekly close ----------
const W = '2026-11-30';
const base = o => Object.assign({ lunes: W, rows: [], seed: SEED, umbral: 5, cut: '2026-11-30', ahora: '2026-12-07 06:00', deps: [], cargas: [], compras: [] }, o || {});
const get = (res, semana, c) => J(res.rows.filter(r => r.semana === semana && r.concepto === c)[0]);
test('cierreSemana_: gas L/h = litres ÷ group tour hours (bitácora from the cutover, Monday before it); price weighted by quantity', () => {
  const res = E.cierreSemana_(base({ cut: '2026-12-01',
    deps: [dep('1', '2026-11-30'), dep('2', '2026-12-01', { bit: 20 }), dep('3', '2026-12-02', { bit: 30 }), dep('4', '2026-12-03', { barco: 'catamaran', bit: 4 }), dep('5', '2026-12-04', { ext: true, bit: 99 }), dep('6', '2026-12-08', { bit: 77 })],
    cargas: [{ fecha: '2026-11-30', grupo: 'ponton', litros: 10 }, { fecha: '2026-12-01', grupo: 'ponton', litros: 500 }, { fecha: '2026-11-30', grupo: 'general', litros: 9 }, { fecha: '2026-11-29', grupo: 'ponton', litros: 40 }],
    compras: [{ fecha: '2026-12-01', id: 'gas', cant: 100, precio: 24, total: 2400 }, { fecha: '2026-12-02', id: 'gas', cant: 50, precio: 27, total: 1350 }, { fecha: '2026-12-09', id: 'gas', cant: 10, precio: 99, total: 990 }] }));
  // pontón: 3 deps × 3 h = 9 h; litres = 20 + 30 (bitácora ≥ cut) + 10 (Monday 30 Nov < cut) = 60 → 6.67 L/h; external and next week ignored
  assert.strictEqual(res.real.gas_ponton, 6.67);
  assert.strictEqual(res.real.gas_catamaran, 1.33, '4 L / 3 h');
  assert.strictEqual(res.real.gas_monocasco, null, 'no hours → empty'); assert.strictEqual(res.real.gas_hobie, null);
  assert.strictEqual(res.real.gas_precio, 25, '(100×24 + 50×27) / 150');
  assert.strictEqual(res.real.fruta_persona, null); assert.strictEqual(res.real.cafe_persona, undefined, 'round 39: café is not closed weekly');
});
test('cierreSemana_: fruta / café = purchases of the week (MXN) ÷ people; no purchases or no people → empty', () => {
  const res = E.cierreSemana_(base({ deps: [dep('1', '2026-11-30', { fp: 4, cafe: 6 }), dep('2', '2026-12-02', { fp: 6, cafe: 4 }), dep('3', '2026-12-09', { fp: 100, cafe: 100 })],
    compras: [{ fecha: '2026-12-01', id: 'fru', cant: 1, precio: 0, total: 300 }, { fecha: '2026-12-03', id: 'caf', cant: 2, precio: 75, total: 0 }, { fecha: '2026-12-08', id: 'fru', cant: 1, precio: 0, total: 9999 }] }));
  assert.strictEqual(res.real.fruta_persona, 30, '300 / 10 people'); assert.strictEqual(res.real.cafe_persona, undefined, 'café purchases are ignored by the weekly close');
  const none = E.cierreSemana_(base({ deps: [dep('1', '2026-11-30')], compras: [{ fecha: '2026-12-01', id: 'fru', cant: 1, precio: 0, total: 300 }] }));
  assert.strictEqual(none.real.fruta_persona, null, '0 people');
});
test('cierreSemana_: Variación % vs seed when no history, Real stored, next week = average of the real weeks; Calculado + Nota', () => {
  const res = E.cierreSemana_(base({ deps: [dep('1', '2026-11-30', { bit: 21.96 })] })); // 21.96 / 3 h = 7.32 L/h → +20% vs 6.1
  const a = get(res, W, 'gas_ponton');
  assert.deepStrictEqual([a.est, a.real, a.varp, a.prom, a.calc, a.nota], [6.1, 7.32, 20, 6.1, '2026-12-07 06:00', 'base: semilla']);
  assert.strictEqual(get(res, '2026-12-07', 'gas_ponton').est, 7.32, 'next week = average of the (one) real week');
  assert.strictEqual(get(res, '2026-12-07', 'gas_ponton').real, null);
  const g = get(res, W, 'gas_hobie'); assert.deepStrictEqual([g.real, g.varp, g.nota], [null, null, 'sin datos']);
  assert.strictEqual(get(res, '2026-12-07', 'gas_hobie').est, 0, 'no real data → the estimate in force is carried');
  assert.strictEqual(get(res, '2026-12-07', 'fruta_persona').est, 20); assert.strictEqual(get(res, '2026-12-07', 'gas_precio').est, 25);
  assert.deepStrictEqual(J(res.avisos.map(x => [x.concepto, x.pct])), [['gas_ponton', 20]]);
});
test('cierreSemana_: 4-week average (older weeks drop out), empty weeks do not move it, baseline excludes the closed week', () => {
  const hist = [R('2026-10-26', 'gas_ponton', 6, 9), R('2026-11-02', 'gas_ponton', 6, 6), R('2026-11-09', 'gas_ponton', 6, 6.2), R('2026-11-16', 'gas_ponton', 6, null), R('2026-11-23', 'gas_ponton', 6, 5.8)];
  const res = E.cierreSemana_(base({ rows: hist, deps: [dep('1', '2026-11-30', { bit: 18 })] })); // real 6.0
  const a = get(res, W, 'gas_ponton');
  assert.strictEqual(a.real, 6); assert.strictEqual(a.prom, 6.75, 'baseline = avg(9, 6, 6.2, 5.8) of the 4 previous REAL weeks (the empty week is skipped)');
  assert.strictEqual(get(res, '2026-12-07', 'gas_ponton').est, 6, 'avg(6.0, 5.8, 6.2, 6.0) = 6.0 — the 9 L/h week fell out of the last 4');
  const empty = E.cierreSemana_(base({ rows: hist, deps: [] }));
  assert.strictEqual(get(empty, W, 'gas_ponton').real, null); assert.strictEqual(get(empty, '2026-12-07', 'gas_ponton').est, 6.75, 'average of the last 4 existing reals (9, 6, 6.2, 5.8) — not moved by the empty week');
});
test('cierreSemana_: threshold — more than umbral % raises an aviso (both signs); exactly umbral does not', () => {
  const hist = [R('2026-11-23', 'gas_ponton', 6, 6)];
  const up = E.cierreSemana_(base({ rows: hist, deps: [dep('1', '2026-11-30', { bit: 18.9 })] })), eq = E.cierreSemana_(base({ rows: hist, deps: [dep('1', '2026-11-30', { bit: 18.9 })], umbral: 5.1 }));
  assert.deepStrictEqual(J(up.avisos), [], '+5% exactly is not over the 5% umbral');
  const over = E.cierreSemana_(base({ rows: hist, deps: [dep('1', '2026-11-30', { bit: 19.8 })] })), under = E.cierreSemana_(base({ rows: hist, deps: [dep('1', '2026-11-30', { bit: 16.2 })] }));
  assert.deepStrictEqual(J(over.avisos.map(x => [x.concepto, x.pct])), [['gas_ponton', 10]]); assert.deepStrictEqual(J(under.avisos.map(x => [x.concepto, x.pct])), [['gas_ponton', -10]]);
  assert.strictEqual(eq.avisos.length, 0);
});
test('cierreSemana_: idempotent (same result twice); a manual or already-closed next-week row is not overwritten', () => {
  const inp = base({ deps: [dep('1', '2026-11-30', { bit: 21.96 })] });
  const r1 = E.cierreSemana_(inp), r2 = E.cierreSemana_(Object.assign({}, inp, { rows: r1.rows }));
  assert.deepStrictEqual(J(r2.rows), J(r1.rows)); assert.deepStrictEqual(J(r2.avisos), J(r1.avisos));
  const man = E.cierreSemana_(base({ rows: [R('2026-12-07', 'gas_ponton', 9, null, null, '', 'manual')], deps: [dep('1', '2026-11-30', { bit: 21.96 })] }));
  assert.deepStrictEqual([get(man, '2026-12-07', 'gas_ponton').est, get(man, '2026-12-07', 'gas_ponton').nota], [9, 'manual']);
  const closed = E.cierreSemana_(base({ rows: [R('2026-12-07', 'gas_ponton', 6.5, 6.4, 1, '2026-12-14 06:00', '')], deps: [dep('1', '2026-11-30', { bit: 21.96 })] }));
  assert.strictEqual(get(closed, '2026-12-07', 'gas_ponton').est, 6.5);
  const man2 = E.cierreSemana_(base({ rows: [R(W, 'gas_ponton', 6.4, null, null, '', 'manual')], deps: [dep('1', '2026-11-30', { bit: 21.96 })] }));
  assert.deepStrictEqual([get(man2, W, 'gas_ponton').est, get(man2, W, 'gas_ponton').nota], [6.4, 'manual'], "this week's manual estimate is kept");
});
test('estSemanasPendientes_: weeks (from 2026-11-30) that ended and were not closed after they ended', () => {
  const p = (rows, today) => J(E.estSemanasPendientes_(rows, today));
  assert.deepStrictEqual(p([], '2026-12-06'), [], 'week 30 nov still running on Sunday');
  assert.deepStrictEqual(p([], '2026-12-07'), ['2026-11-30']);
  assert.deepStrictEqual(p([], '2026-12-15'), ['2026-11-30', '2026-12-07']);
  assert.deepStrictEqual(p([R(W, 'gas_ponton', 6, 6, 0, '2026-12-07 06:00')], '2026-12-08'), [], 'closed once the week was over');
  assert.deepStrictEqual(p([R(W, 'gas_ponton', 6, 6, 0, '2026-12-03 10:00')], '2026-12-08'), [W], 'a manual close of the running week does not count');
  assert.deepStrictEqual(p([], '2026-11-30'), []);
});

// ---------- warnings ----------
test('estAvisos_: admin warnings for closed weeks over the umbral, last 28 days; partial closes ignored', () => {
  const rows = [R(W, 'gas_ponton', 6.1, 6.83, 12, '2026-12-07 06:00'), R(W, 'gas_catamaran', 0.7, 0.7, 3, '2026-12-07 06:00'), R(W, 'cafe_persona', 15, 12, -20, '2026-12-07 06:00'),
    R('2026-12-07', 'fruta_persona', 20, 30, 50, '2026-12-09 10:00'), R('2026-10-05', 'gas_precio', 25, 40, 60, '2026-10-12 06:00')];
  const a = J(E.estAvisos_(rows, 5, '2026-12-09'));
  assert.deepStrictEqual(a.map(x => x.texto), ['Gasolina pontón: +12% vs promedio (sem 30 nov)'], 'retired cafe_persona rows raise nothing');
  assert.deepStrictEqual([a[0].rol, a[0].tipo, a[0].nivel], ['admin', 'estimado', 'warn']);
  assert.strictEqual(E.estAvisos_(rows, 15, '2026-12-09').length, 0, 'umbral 15 → none');
  assert.strictEqual(E.estAvisos_(rows, 5, '2027-01-20').length, 0, 'older than 28 days');
});

// ---------- report ----------
test('estimadosReport_: last weeks (from the first week), Estimado / Real / Δ% / next estimate, alert only when closed and over umbral', () => {
  const rows = [R(W, 'gas_ponton', 6.1, 7.32, 20, '2026-12-07 06:00'), R('2026-12-07', 'gas_ponton', 7.32), R('2026-12-07', 'cafe_persona', 15, 14, -6.7, '2026-12-08 08:00')];
  const rep = J(E.estimadosReport_({ rows, seed: SEED, today: '2026-12-09', umbral: 5, n: 8 }));
  assert.deepStrictEqual(rep.semanas.map(w => [w.lunes, w.cerrada]), [[W, true], ['2026-12-07', false]], 'weeks before 2026-11-30 do not exist; 7 dic only partially closed');
  const g = rep.semanas[0].filas.find(f => f.concepto === 'gas_ponton');
  assert.deepStrictEqual([g.est, g.real, g.varp, g.alerta, g.prox, g.unidad], [6.1, 7.32, 20, true, 7.32, 'L/h']);
  assert.strictEqual(rep.semanas[1].filas.find(f => f.concepto === 'cafe_persona'), undefined, 'café is not in the weekly table'); assert.strictEqual(rep.semanas[1].filas.find(f => f.concepto === 'gas_ponton').alerta, false, 'week not over: no alert');
  assert.strictEqual(rep.semanas[1].filas.length, 7, 'round 39: + Café por salida'); assert.strictEqual(rep.actual, '2026-12-07');
});

// ---------- café product, config ----------
test('café is a stock product (id caf): in the seed, appended once by the guarded migration only when missing', () => {
  assert.ok(E.PROD_SEED.some(r => r[0] === 'caf' && r[2] === 'Consumo directo' && r[5] === 'sí'));
  assert.deepStrictEqual(J(E.planCafeProducto_([['cer'], ['caf']])), []); assert.strictEqual(E.planCafeProducto_([['cer']]).length, 1);
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), G = loadNew(fe);
  G.ex.migrateCafeProducto20261130_(ss); assert.strictEqual(fe.props.MIG_R37_CAF, undefined, 'waits for the Productos tab');
  const sh = ss.insertSheet('Productos'); sh.appendRow(J(E.PROD_HEADERS || ['ID'])); sh.appendRow(['cer', 'Cerveza']);
  G.ex.migrateCafeProducto20261130_(ss); G.ex.migrateCafeProducto20261130_(ss);
  const ids = sh._d.rows.map(r => r[0]); assert.deepStrictEqual(ids.filter(x => x === 'caf').length, 1); assert.strictEqual(fe.props.MIG_R37_CAF, '1');
});
test('config estimado_umbral: default 5, 0–100, comma ok, invalid rejected', () => {
  assert.strictEqual(E.configFromRows_([]).estimado_umbral, '5');
  assert.deepStrictEqual(J(E.validateConfig_('estimado_umbral', '7,5')), { key: 'estimado_umbral', value: '7.5' }); assert.strictEqual(E.validateConfig_('estimado_umbral', '0').value, '0');
  ['-1', '101', 'x', ''].forEach(v => assert.throws(() => E.validateConfig_('estimado_umbral', v), /inválido/, v));
});

// ---------- end to end ----------
const crewE = [F.crew(F.role(11, 'Capitan', 'Captain'), 'Juan Pérez', 'juan')];
const res = (b, n) => { b.booking.resource_uses = [{ pk: 1, resource: { pk: 501, name: n }, use_count: 1 }]; return b; };
const mk = (pk, av, day, cust) => res(F.booking({ pk, av, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: day + 'T15:00:00Z', end: day + 'T18:00:00Z', paid: 250000, crew: crewE, customers: cust }), 'Ponton _ La Flaca');
function env(nowIso) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  fe.Utilities = Object.assign({}, require('./lib').loadGs([''], {}).ctx.Utilities, {});
  const RealDate = Date, T0 = RealDate.parse(nowIso);
  fe.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(T0); } static now() { return T0; } };
  const G = loadNew(fe), rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
function built(nowIso) {
  const e = env(nowIso);
  e.post(mk(7100, 9100, '2026-11-30', [F.cust(100, 'Adult'), F.cust(100, 'Adult')]));
  e.post(mk(7101, 9100, '2026-11-30', [F.cust(1331886, 'OPS · Salida', [F.cfv(2024605, 'Gasolina (litros)', '20')])]));
  e.post(mk(7110, 9101, '2026-12-01', [F.cust(100, 'Adult')]));
  e.post(mk(7111, 9101, '2026-12-01', [F.cust(1331886, 'OPS · Salida', [F.cfv(2024605, 'Gasolina (litros)', '20')])]));
  e.G.ex.ensureMapeos_(e.ss);
  e.G.ex.setConfig('0000', 'gasolina_desde', '2026-11-30');
  e.G.ex.rebuildAll();
  return e;
}
const CH = J(N.get('COSTO_HEADERS'));
test('end to end: week closed on the first rebuild after it ends — Estimados written, costs use the estimate of the week, second rebuild changes nothing', () => {
  const e = built('2026-12-08T15:00:00Z'), est = e.rows('Estimados');
  assert.strictEqual(e.ss.getSheetByName('Estimados')._d.rows[0].join('|'), J(E.EST_HEADERS).join('|'));
  const row = (w, c) => est.find(r => String(r[0]) === w && r[1] === c);
  // 2 pontón departures × 3 h = 6 h, 40 L → 6.67 L/h (+9.3% vs seed 6.1)
  assert.deepStrictEqual([row(W, 'gas_ponton')[2], row(W, 'gas_ponton')[3], row(W, 'gas_ponton')[4], row(W, 'gas_ponton')[5]], [6.1, 6.67, 9.3, 6.1]);
  assert.strictEqual(row('2026-12-07', 'gas_ponton')[2], 6.67, "next week's estimate");
  assert.ok(/^2026-12-08 /.test(String(row(W, 'gas_ponton')[6])), 'Calculado = Cancún time of the close');
  assert.strictEqual(est.length, 16, '7 conceptos + 1 boat (round 120b) × 2 weeks');
  const c = e.rows('Costos salida'), by = pk => c.find(r => String(r[0]) === pk);
  assert.deepStrictEqual([by('9100')[CH.indexOf('Gasolina (L)')], by('9100')[CH.indexOf('Gasolina (MXN)')], by('9100')[CH.indexOf('Gasolina fuente')]], [18.3, 457.5, 'estimado'], 'the week of 30 nov keeps ITS estimate (seed), not the new one');
  const before = JSON.stringify(est); e.G.ex.rebuildAll(); assert.strictEqual(JSON.stringify(e.rows('Estimados')), before, 'idempotent');
  assert.strictEqual(e.G.ex.loadEstimados_(e.ss).length, 16);
  const d = J(e.G.ex.getData('0000', '2026-11-25', '2026-12-10'));
  assert.ok(!d.salud.some(a => a.tipo === 'estimado'), 'round 99: estimate variations are not notifications');
  assert.ok(e.G.ex.estAvisos_(e.G.ex.loadEstimados_(e.ss), 5, '2026-12-10').some(a => /Gasolina pontón: \+9% vs promedio \(sem 30 nov\)/.test(a.texto)), 'still computed (Estimados / report)');
  e.G.ex.saveUser('0000', { nombre: 'Jesús', pinNuevo: '3333', rol: 'op' });
  assert.ok(!J(e.G.ex.getData('3333', '2026-11-25', '2026-12-10')).salud.some(a => a.tipo === 'estimado'), 'admin only');
});
test('end to end: umbral from Config silences the warning; next week costs use the new estimate', () => {
  const e = built('2026-12-08T15:00:00Z');
  e.G.ex.setConfig('0000', 'estimado_umbral', '10');
  assert.ok(!J(e.G.ex.getData('0000', '2026-11-25', '2026-12-10')).salud.some(a => a.tipo === 'estimado'));
  e.post(mk(7120, 9102, '2026-12-08', [F.cust(100, 'Adult')])); e.G.ex.rebuildAll();
  const x = e.rows('Costos salida').find(r => String(r[0]) === '9102');
  assert.deepStrictEqual([x[CH.indexOf('Gasolina (L)')], x[CH.indexOf('Gasolina (MXN)')]], [20.01, 500.25], '3 h × 6.67 L/h × $25');
});
test('cerrarSemana / estimadosReport: admin only; Monday only; range; manual close of the running week; Config price writes a manual row of the current week', () => {
  const e = built('2026-12-03T15:00:00Z'), G = e.G.ex;
  assert.strictEqual(e.rows('Estimados').length, 0, 'week not over: nothing closed automatically');
  G.saveUser('0000', { nombre: 'Jesús', pinNuevo: '3333', rol: 'op' });
  assert.throws(() => G.cerrarSemana('3333', W), /Solo admin/); assert.throws(() => G.estimadosReport('3333'), /Solo admin/);
  assert.throws(() => G.cerrarSemana('0000', '2026-12-01'), /lunes/); assert.throws(() => G.cerrarSemana('0000', '2026-11-23'), /fuera de rango/); assert.throws(() => G.cerrarSemana('0000', '2026-12-07'), /fuera de rango/);
  const rep = J(G.cerrarSemana('0000', W));
  assert.strictEqual(rep.ok, true); assert.strictEqual(rep.semanas[0].cerrada, false, 'partial close of the running week');
  assert.strictEqual(rep.semanas[0].filas.find(f => f.concepto === 'gas_ponton').real, 6.67); assert.strictEqual(rep.semanas[0].filas.find(f => f.concepto === 'gas_ponton').alerta, false);
  assert.ok(!J(G.getData('0000', '2026-11-25', '2026-12-10')).salud.some(a => a.tipo === 'estimado'), 'no warning until the week is over');
  G.setConfig('0000', 'fruta_persona', '25');
  const m = G.loadEstimados_(e.ss).find(r => r.semana === W && r.concepto === 'fruta_persona'); assert.deepStrictEqual([m.est, m.nota], [25, 'manual']);
  assert.strictEqual(J(G.estimadosReport('0000')).semanas[0].filas.find(f => f.concepto === 'fruta_persona').est, 25);
  const e2 = built('2026-12-09T15:00:00Z'); assert.ok(e2.rows('Estimados').length > 0);
});

// ---------- app ----------
test('app wiring: Más › Estimados (admin), view with chips / table / Cerrar semana, notification go, "est." on gasolina / fruta / café, config input, Gasolina link', () => {
  assert.ok(/row\('estimados','sliders','Estimados'/.test(html) && /estimados\(\)\{/.test(html) && /dbBar\('est'/.test(html) && /data-estcerrar/.test(html));
  assert.ok(/srvC\('estimadosReport',\[\]\)/.test(html) && /srv\('cerrarSemana',lunes\)/.test(html) && /a\.tipo==='estimado'\?\{t:'est'\}/.test(html) && /g\.t==='est'/.test(html));
  assert.ok(/Café\$\{c\.cafeG\?[^`]*<span class="est">est\.<\/span>/.test(html) && /g\.src==='estimado'/.test(html));
  assert.ok(/estimado_umbral/.test(html) && /data-view="estimados"/.test(html));
  assert.ok(/estimadosReport: estimadosReport, cerrarSemana: cerrarSemana/.test(read('apps-script/app.gs')));
  assert.ok(!/allocateGasolina_\(\{/.test(code), 'Costos salida no longer allocates refuels');
});
