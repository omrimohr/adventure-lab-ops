// Round 63 (7 Dec 2026): hints for FareHarbor changes without webhook, bitácora 'No aplica' list, pay week lunes, café 250 g, concepto Consumo barra Yak, close gate "revisadas", PDF de nómina.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');

function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe), E = G.ex;
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, E, rows, post: p => E.doPost({ postData: { contents: JSON.stringify(p) } }) };
}

test('versions: APP_VER = CACHE', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0);
});

// ---------- 1. hints ----------
test('hints: check-in / no show under Bookings, hora / titular under the title; only non-pass, non-cancelled, no-op excluded', () => {
  assert.ok(html.includes('¿Hiciste check-in o no show en FareHarbor? Agrega una nota a una reserva para actualizar.'));
  assert.ok(html.includes('¿Cambiaste la hora o el titular en FareHarbor? Agrega una nota a una reserva para actualizar.'));
  assert.ok(html.includes('const hintOk=!isPase(d)&&!isCanc(d)&&!noOp(d)'));
  assert.ok(/if\(hintOk\)h\+=fhHint\(d,'¿Cambiaste el titular/.test(html)); // round 107: fhHint (reader link or the old text)
  assert.ok(/\$\{hintOk&&d\.bookings\.length\?fhHint\(d,'¿Hiciste check-in/.test(html));
  assert.ok(!/depCard[^]{0,0}crewhint/.test(html), 'cards untouched');
});

// ---------- 2. bitácora no aplica ----------
test('BIT_NO_APLICA_AV: explicit list, availability 2014354328 with the reason; helper is pk-string based', () => {
  assert.strictEqual(E0().BIT_NO_APLICA_AV['2014354328'], 'Item archivado en FareHarbor (27 nov)');
  assert.strictEqual(E0().bitNoAplicaAv_(2014354328), true); assert.strictEqual(E0().bitNoAplicaAv_('5001'), false); assert.strictEqual(E0().bitNoAplicaAv_(''), false);
  assert.strictEqual(Number(E0().BITACORA_RULE_V) >= 25, true);
});
function E0() { return loadNew().ex; }
test('computeSalida_: listed availability → Bitácora "No aplica" (no OPS booking needed); others unchanged; saludAlerts_ skips it', () => {
  const e = env();
  F.DEPARTURES[9001].forEach(p => e.post(p)); e.E.ensureMapeos_(e.ss); e.E.rebuildAll();
  const before = e.rows('Salidas').find(r => String(r[0]) === '9001');
  assert.ok(before && before[11] !== 'No aplica', 'baseline: ' + (before && before[11]));
  e.E.BIT_NO_APLICA_AV['9001'] = 'test';
  e.E.rebuildAll();
  const after = e.rows('Salidas').find(r => String(r[0]) === '9001');
  assert.strictEqual(after[11], 'No aplica');
  delete e.E.BIT_NO_APLICA_AV['9001'];
  const base = { nowMs: Date.parse('2026-12-08T12:00:00-05:00'), today: '2026-12-08', hhmm: '12:00', dow: 2, lastRawMs: Date.parse('2026-12-08T11:00:00-05:00'), control: [], pendMs: [] };
  const sal = av => [{ av: av, fecha: '2026-12-05', hora: '06:00', item: 'Sunrise Kayak Tour', activas: 1, bitacora: 'Sin bitácora', tipo: 'compartido', hasOps: true }];
  const hit = J(e.E.saludAlerts_(Object.assign({ salidas: sal('777') }, base))).filter(a => a.tipo === 'bitacora');
  const skip = J(e.E.saludAlerts_(Object.assign({ salidas: sal('2014354328') }, base))).filter(a => a.tipo === 'bitacora');
  assert.strictEqual(hit.length, 1); assert.strictEqual(skip.length, 0);
});
test('client: status "No aplica" shows no Falta bitácora; report gate does not count it', () => {
  const m = /\/\/ ==PURE-BEGIN==[^]*?\/\/ ==PURE-END==/.exec(html)[0];
  const U = vm.runInNewContext(m + '\n({bitParts})', { document: {}, window: {} });
  const d = { bit: 'No aplica', date: '2026-11-24', time: '06:00', end: '2026-11-24 09:00', bookings: [{}], bb: [] };
  assert.strictEqual(U.bitParts(d, '2026-12-08 12:00').na, true);
  const E = E0();
  const dd = { id: 1, date: '2026-11-24', time: '06:00', end: '2026-11-24 09:00', bookings: [{}], bit: 'No aplica', res: [{}], crew: [], alerts: '', bb: [], aj: [] };
  assert.deepStrictEqual(J(E.rptBitAlert_(dd, '2026-12-08 12:00') || []), []);
  assert.strictEqual(E.depAvisos_(dd, '2026-12-08 12:00').length, 0);
});

// ---------- 3. pay week ----------
test('planPagoSemanaR63_: jueves / absent → apply; owner choice kept', () => {
  const E = E0();
  [undefined, null, '', 'jueves', 'Jueves'].forEach(v => assert.strictEqual(E.planPagoSemanaR63_(v).aplicar, true));
  ['lunes', 'martes', 'viernes'].forEach(v => assert.strictEqual(E.planPagoSemanaR63_(v).aplicar, false));
});
test('migratePagoSemana20261207_: Config semana_pago → lunes via cfgApply_ (Cambios config "Round 63 (Omri)"), REBUILD_PENDING, guard; second run nothing', () => {
  const e = env();
  const r = J(e.E.migratePagoSemana20261207_(e.ss));
  assert.strictEqual(r.changed, true);
  const cfg = e.rows('Config'); assert.deepStrictEqual(cfg.map(x => [x[0], x[1]]), [['semana_pago', 'lunes']]);
  assert.strictEqual(e.E.payDow_(J(e.G.get('readConfig_')(e.ss))), 1);
  const log = e.rows('Cambios config'); assert.strictEqual(log.length, 1);
  assert.strictEqual(log[0][1], 'Round 63 (Omri)'); assert.strictEqual(log[0][3], 'semana_pago'); assert.strictEqual(log[0][6], 'jueves'); assert.strictEqual(log[0][7], 'lunes');
  assert.strictEqual(e.fe.props.REBUILD_PENDING, '1'); assert.strictEqual(e.fe.props.MIG_R63_PAY, '1');
  assert.deepStrictEqual(J(e.E.migratePagoSemana20261207_(e.ss)), { skipped: true }); assert.strictEqual(e.rows('Cambios config').length, 1);
});
test('migratePagoSemana20261207_: a value the owner already chose (martes) is never overwritten, guard still set', () => {
  const e = env();
  const sh = e.ss.insertSheet('Config'); sh.appendRow(['Clave', 'Valor', 'Actualizado', 'Por']); sh.appendRow(['semana_pago', 'martes', new Date(), 'Omri']);
  const r = J(e.E.migratePagoSemana20261207_(e.ss));
  assert.strictEqual(r.changed, false); assert.strictEqual(e.rows('Config')[0][1], 'martes'); assert.strictEqual(e.fe.props.MIG_R63_PAY, '1'); assert.strictEqual(e.rows('Cambios config').length, 0);
});
test('client reacts to a semana_pago change: S.wk re-normalised on every applyData; remapPaid kept', () => {
  assert.ok(/S\.wk=wkStart\(S\.wk\|\|TODAY,S\.config\.semana_pago\)/.test(html)); assert.ok(/function remapPaid\(dia\)/.test(html));
});

// ---------- 4. café ----------
test('migrateCafeGramos20261207_: cafe_gramos_salida 150 → 250 through the config path; current week Estimados cafe_g row Nota manual; second run / already 250 nothing', () => {
  const e = env();
  const r = J(e.E.migrateCafeGramos20261207_(e.ss));
  assert.strictEqual(r.changed, true);
  assert.deepStrictEqual(e.rows('Config').map(x => [x[0], x[1]]), [['cafe_gramos_salida', '250']]);
  const est = e.rows('Estimados').filter(x => x[1] === 'cafe_g'); assert.strictEqual(est.length, 1); assert.strictEqual(est[0][2], 250); assert.strictEqual(est[0][7], 'manual');
  assert.strictEqual(e.rows('Cambios config')[0][1], 'Round 63 (Omri)'); assert.strictEqual(e.fe.props.REBUILD_PENDING, '1'); assert.strictEqual(e.fe.props.MIG_R63_CAF, '1');
  assert.deepStrictEqual(J(e.E.migrateCafeGramos20261207_(e.ss)), { skipped: true });
  const e2 = env(); const sh = e2.ss.insertSheet('Config'); sh.appendRow(['Clave', 'Valor', 'Actualizado', 'Por']); sh.appendRow(['cafe_gramos_salida', '250', new Date(), 'Omri']);
  assert.strictEqual(J(e2.E.migrateCafeGramos20261207_(e2.ss)).changed, false); assert.strictEqual(e2.rows('Cambios config').length, 0); assert.strictEqual(e2.fe.props.MIG_R63_CAF, '1');
});

// ---------- 5. concepto ----------
test('Conceptos: "Consumo barra Yak" (costo, sin monto, activo) in the seed and added once to existing tabs (case / accent-insensitive per tipo)', () => {
  const E = E0();
  assert.deepStrictEqual(J(E.CONC_SEED).filter(r => r[0] === 'Consumo barra Yak'), [['Consumo barra Yak', 'costo', '', 'sí']]);
  assert.strictEqual(E.planConceptoR63_([['Otro', 'costo', '', 'sí']]), true);
  assert.strictEqual(E.planConceptoR63_([['consumo BARRA yak', 'costo', '', 'sí']]), false);
  assert.strictEqual(E.planConceptoR63_([['Consumo barra Yak', 'pago', '', 'sí']]), true, 'per tipo');
  const e = env(); const sh = e.ss.insertSheet('Conceptos'); sh.appendRow(J(E.CONC_HEADERS)); sh.appendRow(['Hielo extra', 'costo', '', 'sí']);
  assert.deepStrictEqual(J(e.E.migrateConceptoBarraYak20261207_(e.ss)), { added: true });
  assert.deepStrictEqual(e.rows('Conceptos').map(r => r[0]), ['Hielo extra', 'Consumo barra Yak']);
  assert.deepStrictEqual(J(e.E.migrateConceptoBarraYak20261207_(e.ss)), { skipped: true }); assert.strictEqual(e.rows('Conceptos').length, 2);
  const e2 = env(); e2.E.migrateConceptoBarraYak20261207_(e2.ss); assert.strictEqual(e2.rows('Conceptos').filter(r => r[0] === 'Consumo barra Yak').length, 1, 'fresh tab: seed row only');
});
test('migrations are called from rebuildPrep_ (guards MIG_R63_*)', () => {
  const p = code.slice(code.indexOf('function rebuildPrep_'));
  ['migratePagoSemana20261207_', 'migrateCafeGramos20261207_', 'migrateConceptoBarraYak20261207_'].forEach(f => assert.ok(p.indexOf(f + '(ss)') > 0, f));
});

// ---------- 6. gate: revisadas ----------
const dep = (id, o) => Object.assign({ id: id, date: '2026-11-30', time: '09:00', item: 'Tour ' + id, barco: 'catamaran', bookings: [{}], cn: null, rev: { by: 'Omri' } }, o || {});
test('rptRevisadas_: departures with active bookings, no day passes, no fully cancelled; falta = not revisadas', () => {
  const E = E0();
  const r = J(E.rptRevisadas_([dep(1), dep(2, { rev: null }), dep(3, { rev: null, date: '2026-11-29', time: '08:00' }), dep(4, { barco: 'otro', rev: null }), dep(5, { bookings: [], rev: null }), dep(6, { cn: { all: true }, rev: null })]));
  assert.deepStrictEqual([r.req, r.total, r.done, r.falta, r.texto], [true, 3, 1, 2, '2 salidas sin revisar']);
  assert.deepStrictEqual(r.deps.map(x => x.av), [3, 2], 'sorted by date and time'); assert.ok(r.deps.every(x => x.date && x.item));
  assert.strictEqual(J(E.rptRevisadas_([dep(2, { rev: null })])).texto, '1 salida sin revisar');
  const ok = J(E.rptRevisadas_([dep(1)])); assert.deepStrictEqual([ok.falta, ok.texto], [0, '']);
});
test('gate wiring: gate.rev in the live report, gate.ok needs rev.falta = 0, cerrarReporte re-checks inside the lock', () => {
  assert.ok(/rep\.gate\.rev = rptRevisadas_\(/.test(app));
  assert.ok(/rep\.gate\.ok = rep\.gate\.n === 0 && !rep\.gate\.conteo\.falta && rep\.gate\.rev\.falta === 0/.test(app));
  const c = app.slice(app.indexOf('function cerrarReporte'), app.indexOf('function reabrirReporte'));
  assert.strictEqual((c.match(/rev\.falta > 0/g) || []).length, 2, 'before and after the estimates close');
});
test('client: banner and "Ver" list include the unreviewed departures; why-not text', () => {
  const m = /\/\/ ==PURE-BEGIN==[^]*?\/\/ ==PURE-END==/.exec(html)[0];
  const U = vm.runInNewContext(m + '\n({rpBanner,rpWhyNot,rpGateList})', { document: {}, window: {} });
  assert.strictEqual(U.rpBanner({ n: 2, rev: { falta: 3, texto: '3 salidas sin revisar' }, conteo: { falta: true, texto: 'Falta el conteo de stock del domingo' } }), 'No se puede cerrar: 2 avisos abiertos · 3 salidas sin revisar · Falta el conteo de stock del domingo');
  assert.strictEqual(U.rpBanner({ n: 0, rev: { falta: 1, texto: '1 salida sin revisar' } }), 'No se puede cerrar: 1 salida sin revisar');
  assert.strictEqual(U.rpBanner({ n: 1, rev: { falta: 0, texto: '' } }), 'No se puede cerrar: 1 aviso abierto');
  assert.ok(/revisadas/.test(U.rpWhyNot({ terminada: true, gate: { n: 0, rev: { falta: 2 }, conteo: { falta: false } } })));
  assert.ok(/pendientes/.test(U.rpWhyNot({ terminada: true, gate: { n: 1, rev: { falta: 2 }, conteo: { falta: false } } })));
  assert.strictEqual(U.rpWhyNot({ terminada: true, gate: { n: 0, rev: { falta: 0 }, conteo: { falta: false } } }), '');
  const g = { deps: [{ av: 2, date: '2026-12-01', time: '09:00', item: 'B', n: 1, avisos: ['x'] }], rev: { deps: [{ av: 2, date: '2026-12-01', time: '09:00', item: 'B' }, { av: 1, date: '2026-11-30', time: '10:00', item: 'A' }] } };
  const l = J(U.rpGateList(g)); assert.deepStrictEqual(l.map(x => [x.av, x.n, x.avisos]), [[1, 1, ['Sin revisar']], [2, 2, ['x', 'Sin revisar']]]);
  assert.ok(/gtL\.length\?` · <button class="link" data-rpver>/.test(html));
});

// ---------- 7. PDF de nómina ----------
test('PDF de nómina: print view per person (tours, adjustments, totals), plain button for admin / pagar, @media print, window.print()', () => {
  const m = /\/\/ ==PURE-BEGIN==[^]*?\/\/ ==PURE-END==/.exec(html)[0];
  const U = vm.runInNewContext(m + '\n({nominaHtml,weekPeopleOf})', { document: {}, window: {} });
  const deps = [{ id: '11', date: '2026-12-01', time: '09:00', end: '2026-12-01 12:00', item: 'Sunset Sailing', barco: 'catamaran', bookings: [{}], aj: [], hx: 1,
    crew: [{ n: 'Ana', r: 'capitan', ext: false, pay: { tot: 700, base: 600, hx: 100, tr: { ida: true, regreso: false, monto: 100, ways: 1 } } }] }];
  const ps = U.weekPeopleOf(deps, '2026-11-30', '2026-12-07');
  assert.ok(ps.length, 'one person');
  const h = U.nominaHtml(ps, 'Semana 30/dic – 6/dic 2026', 'Omri', 'lun 7/dic 2026 10:00');
  assert.ok(h.includes('Nómina eventuales · Semana')); assert.ok(h.includes('<h2>Ana</h2>')); assert.ok(h.includes('Sunset Sailing')); assert.ok(h.includes('Total general')); assert.ok(h.includes('Generado lun 7/dic 2026 10:00 · Omri'));
});
test('PDF de nómina: wiring', () => {
  assert.ok(/ps\.length&&evOk\(\)\)h\+='<div class="stack"><button type="button" class="btn plain" data-nomina>PDF de nómina<\/button>/.test(html));
  assert.ok(/if\(on\('\[data-nomina\]'\)\)\{printNomina\(\);return\}/.test(html));
  const f = html.slice(html.indexOf('function printNomina'), html.indexOf('function evHead'));
  assert.ok(/nominaHtml\(weekPeople\(S\.wk\),wkLabel\(S\.wk\)/.test(f) && /window\.print\(\)/.test(f) && /afterprint/.test(f));
  assert.ok(/body\.pr-nom>\*\{display:none!important\}body\.pr-nom>#nominaPrint\{display:block!important/.test(html));
  assert.ok(html.includes('Nómina eventuales · ${esc(label)}'));
  assert.ok(!/\.btn(?!\.plain)[^"]*data-nomina/.test(html), 'not filled');
});
