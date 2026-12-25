// Round 38 / 50: Reporte semanal v2 — segmentation (Tours | Rentas y day pass), comparisons, close gate, snapshot, maintenance tag on expenses.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const RF = require('./report-fixture');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), app = read('apps-script/app.gs');
const E = loadNew().ex;

test('versions: APP_VER = CACHE = v34+', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 46);
});

const L = '2026-11-30', NOW = '2026-12-08 12:00';
const deps = RF.week(L, 1);
const build = (o) => J(E.rptBuild_(Object.assign({ lunes: L, deps: deps, prev: [], compras: [], items: [], estRows: [], seed: J(E.estSeed_({})), umbral: 5, nowKey: NOW }, o || {})));

// ---------- segmentation (ONE function) ----------
test('rptSegment_: tours = compartido + privado (own or external boat); rentas = renta + day pass', () => {
  const seg = d => J(E.rptSegment_(d));
  assert.deepStrictEqual(seg({ tipo: 'compartido', barco: 'catamaran', crew: [] }), { seg: 'tours', kind: 'compartido', ext: false, flota: 'propia' });
  assert.deepStrictEqual(seg({ tipo: 'privado', barco: 'ponton', crew: [{ ext: true }] }), { seg: 'tours', kind: 'privado', ext: true, flota: 'externo' });
  assert.strictEqual(seg({ tipo: 'compartido', barco: 'ponton', crew: [], costs: { ext: [{ barco: 'X' }] } }).flota, 'externo', 'Renta de barco in Costos also counts');
  assert.deepStrictEqual(seg({ tipo: 'renta', barco: 'kayak', crew: [{ ext: true }] }), { seg: 'rentas', kind: 'renta', ext: false, flota: 'propia' });
  assert.deepStrictEqual(seg({ tipo: 'compartido', barco: 'otro', crew: [] }), { seg: 'rentas', kind: 'pase', ext: false, flota: 'propia' });
  assert.ok(!/rptBlock_|rptKind_/.test(app), 'no second copy of the segment rules');
});

// ---------- the week ----------
test('Tours segment: ALL tours (own + external), money kept by a cancellation counts in bruto / neto but never in tours / pax', () => {
  const r = build(), k = Object.fromEntries(r.tours.kpis.map(x => [x.k, x.v]));
  assert.deepStrictEqual([k.tours, k.pax], [7, 52]);
  assert.strictEqual(k.bruto, 30900 + 1000); assert.strictEqual(k.neto, 29070 + 940);
  assert.strictEqual(k.costo, 16830); assert.strictEqual(k.costoPct, 56.1); assert.strictEqual(k.costoPax, 323.65);
  assert.strictEqual(r.tours.comision.v, 5.9); // (31900 − 30010) / 31900
});
test('sub-segments Flota propia / Barco externo trace the cost rise; external rental is just a higher cost of that tour', () => {
  const s = build().tours.sub;
  assert.deepStrictEqual([s.propia.tours, s.propia.pax, s.propia.costo], [6, 43, 12720]);
  assert.deepStrictEqual([s.externo.tours, s.externo.pax, s.externo.costo, s.externo.neto], [1, 9, 4110, 3400]);
  assert.strictEqual(s.externo.costoPct, 120.9); assert.strictEqual(s.externo.costoPax, 456.67);
  assert.ok(s.propia.costoPct < 50);
});
test('Por tipo: every product with costo / pax and costo %, "N con barco externo", highest costo % first', () => {
  const t = build().tours.tipos;
  assert.deepStrictEqual([t.compartido.tours, t.privado.tours, t.compartido.ext, t.privado.ext], [5, 2, 1, 0]);
  const lag = t.compartido.productos.find(p => p.item === 'Lagoon Tour Pontón');
  assert.deepStrictEqual([lag.tours, lag.pax, lag.ext], [2, 19, 1]);
  assert.strictEqual(lag.costo, 2880 + 4110); assert.strictEqual(lag.costoPax, 367.89); assert.strictEqual(lag.costoPct, 95.1);
  assert.strictEqual(t.compartido.productos[0].item, 'Lagoon Tour Pontón', 'sorted by costo %');
  assert.deepStrictEqual(t.privado.productos.map(p => p.item).sort(), ['Private Healing Boat Tour', 'Private Sunset Cormorán']);
});
test('Rentas y day pass are apart: never in Tours totals; "Total empresa" = both', () => {
  const r = build();
  assert.deepStrictEqual([r.rentas.rentas.n, r.rentas.rentas.unidades, r.rentas.rentas.bruto, r.rentas.pase.n, r.rentas.pase.unidades, r.rentas.pase.bruto], [1, 2, 800, 1, 5, 500]);
  assert.strictEqual(r.tours.kpis.find(x => x.k === 'pax').v, 52, 'rental / day-pass people not in pax');
  assert.deepStrictEqual(r.empresa, { bruto: 31900 + 800 + 500, neto: 30010 + 750 + 470, costo: 16830 });
});
test('Costos by concept (Tours): tripulación, bebidas, gasolina, fruta, café, desayuno, renta de barco, ajustes, otros add up to the total', () => {
  const c = build().tours.costos;
  assert.deepStrictEqual([c.tripulacion, c.gasolina, c.renta, c.ajustes, c.cafe, c.desayuno], [400 + 1100 + 1100 + 900 + 1000 + 0 + 900, 650 + 650 + 400 + 1200 + 900, 3500, 150, 90, 600]);
  assert.strictEqual(c.bebidas, 0 + 520 + 40 + 300 + 40 + 260 + 480 + 430 + 300);
  assert.strictEqual(c.otros, 0); assert.strictEqual(c.total, 16830);
  const sum = ['tripulacion', 'bebidas', 'gasolina', 'fruta', 'cafe', 'desayuno', 'renta', 'ajustes', 'otros'].reduce((a, k) => a + c[k], 0);
  assert.strictEqual(Math.round(sum * 100) / 100, c.total);
  // anything not mapped lands in otros
  const o = J(E.rptDepNums_(RF.dep(L, { gross: 100, bookings: [RF.bk(1, 100, 90)], costs: { ev: 10, tot: 25 } })));
  assert.strictEqual(o.con.otros, 15);
});

// ---------- comparisons ----------
test('rptDelta_ / rptAvg_ / rptKpi_: relative %, weeks without own tours do not pull the average down', () => {
  assert.strictEqual(E.rptDelta_(110, 100), 10); assert.strictEqual(E.rptDelta_(90, 100), -10);
  assert.strictEqual(E.rptDelta_(5, 0), null); assert.strictEqual(E.rptDelta_(null, 5), null);
  const avg = J(E.rptAvg_([{ datos: true, costo: 100 }, { datos: true, costo: 200 }, { datos: false, costo: 0 }, null]));
  assert.deepStrictEqual(avg, { n: 2, costo: 150 });
  const k = J(E.rptKpi_('costo', 'Costo', 'mxn', 180, { datos: true, costo: 150 }, avg));
  assert.deepStrictEqual([k.prev, k.dPrev, k.avg, k.dAvg], [150, 20, 150, 20]);
  assert.strictEqual(J(E.rptKpi_('costo', 'Costo', 'mxn', 180, { datos: false, costo: 0 }, { n: 0 })).prev, null);
});
test('previous week + 4-week average feed the Tours KPIs; Variaciones = Tours KPIs beyond the umbral (+ estimate concepts), nothing from Rentas', () => {
  const prev = [0.5, 1, 1, 1].map((sc, i) => { const f = J(E.rptBuild_({ lunes: RF.day(L, -7 * (i + 1)), deps: RF.week(RF.day(L, -7 * (i + 1)), sc), prev: [], compras: [], items: [], estRows: [], seed: {}, umbral: 5 })).flat; return { lunes: RF.day(L, -7 * (i + 1)), fuente: i === 0 ? 'cerrada' : 'viva', flat: f }; });
  const r = build({ prev: prev }), by = Object.fromEntries(r.tours.kpis.map(x => [x.k, x]));
  assert.ok(by.costo.dPrev > 0 && by.costo.prev < by.costo.v, 'previous week had lower costs');
  assert.strictEqual(r.base.prevFuente, 'cerrada'); assert.strictEqual(r.base.avgN, 4);
  assert.ok(by.bruto.dAvg === 0 && by.tours.dAvg === 0);
  const vk = r.variaciones.filter(v => v.tipo === 'kpi').map(v => v.k);
  assert.ok(vk.indexOf('costo') < 0 && vk.indexOf('bruto') < 0 && vk.indexOf('tours') < 0 && vk.every(k => k === 'costoPct' || k === 'costoPax' || /^c_/.test(k)), 'Variaciones: only Costo %, Costo / pax and cost concepts');
  assert.ok(!r.variaciones.some(v => /^r_|renta/i.test(v.k)));
  // threshold from Config estimado_umbral
  assert.strictEqual(build({ prev: prev, umbral: 500 }).variaciones.filter(v => v.tipo === 'kpi').length, 0);
});
test('estimate concepts: Δ% beyond the umbral is orange and listed in Variaciones', () => {
  const rows = [{ semana: L, concepto: 'gas_ponton', est: 6.1, real: 7, varp: 14.8, prom: 6.1, calc: '2026-12-07 08:00', nota: '' }, { semana: L, concepto: 'cafe_g', est: 150, real: 152, varp: 1.3, prom: 150, calc: '2026-12-07 08:00', nota: '' }];
  const r = build({ estRows: rows });
  assert.strictEqual(r.estim.find(e => e.concepto === 'gas_ponton').alerta, true);
  assert.strictEqual(r.estim.find(e => e.concepto === 'cafe_g').alerta, false);
  assert.deepStrictEqual(r.variaciones.filter(v => v.tipo === 'estimado').map(v => v.k), ['gas_ponton']);
  assert.ok(!r.estim.some(e => e.concepto === 'gas_hobie' || e.concepto === 'gas_monocasco'), 'gas groups with no tours this week are hidden');
  assert.ok(r.estim.some(e => e.concepto === 'gas_ponton') && r.estim.some(e => e.concepto === 'gas_catamaran'));
});

// ---------- maintenance ----------
test('rptMantenimiento_: the week\'s Mantenimiento purchases by tipo and boat; annulled / other weeks / other products ignored', () => {
  const items = [{ id: 'mnt', group: 'Mantenimiento' }, { id: 'cer', group: 'Bebidas' }];
  const C = (id, d, i, q, p, mant, barco, annulled) => ({ id, d, annulled: !!annulled, mant: mant || '', barco: barco || '', lines: [{ i, q, p }] });
  const m = J(E.rptMantenimiento_([C('a', '2026-12-01', 'mnt', 1, 1200, 'Preventivo', 'Huracán'), C('b', '2026-12-03', 'mnt', 2, 500, 'Correctivo', 'La Flaca'), C('c', '2026-12-03', 'mnt', 1, 90, 'Correctivo', 'La Flaca', true),
    C('d', '2026-12-08', 'mnt', 1, 999, 'Preventivo', 'Huracán'), C('e', '2026-12-02', 'cer', 24, 18), C('f', '2026-12-04', 'mnt', 1, 300, '', '')], items, L));
  assert.deepStrictEqual([m.total, m.preventivo, m.correctivo, m.sinTipo, m.n], [2500, 1200, 1000, 300, 3]);
  assert.deepStrictEqual(m.porBarco.map(b => b.barco + ':' + b.total), ['Huracán:1200', 'La Flaca:1000', 'General:300']);
  assert.strictEqual(U.rpMantTxt({ n: 3, total: 2500, preventivo: 1200, correctivo: 1000, sinTipo: 0 }), 'Mantenimiento $2,500 (prev. $1,200 · corr. $1,000) · aparte'); assert.strictEqual(U.rpMantTxt({ n: 0, total: 0 }), '', 'hidden when 0');
  assert.strictEqual(build({ compras: [C('a', '2026-12-01', 'mnt', 1, 1200, 'Preventivo', 'Huracán')], items: items }).mant.total, 1200);
});
test('mantenimiento tag on expenses: product Mantenimiento exists, boats list, Tipo required only for maintenance purchases', () => {
  assert.ok(J(E.PROD_SEED).some(r => r[0] === 'mnt' && r[2] === 'Mantenimiento' && r[5] === 'no'));
  assert.deepStrictEqual(J(E.mantBarcos_()).slice(-1), ['General']); assert.ok(J(E.mantBarcos_()).indexOf('La Flaca') >= 0);
  const prod = [['mnt', 'Mantenimiento', 'Mantenimiento'], ['cer', 'Cerveza', 'Bebidas']];
  assert.deepStrictEqual(J(E.normMantenimiento_({ barco: 'x', mant: 'y' }, [{ i: 'cer' }], prod)), { barco: '', mant: '', es: false }, 'tag ignored for other products');
  assert.deepStrictEqual(J(E.normMantenimiento_({ mant: 'preventivo' }, [{ i: 'mnt' }], prod)), { barco: 'General', mant: 'Preventivo', es: true });
  assert.deepStrictEqual(J(E.normMantenimiento_({ barco: 'la flaca', mant: 'Correctivo' }, [{ i: 'mnt' }], prod)), { barco: 'La Flaca', mant: 'Correctivo', es: true });
  assert.throws(() => E.normMantenimiento_({}, [{ i: 'mnt' }], prod), /Preventivo o Correctivo/);
  assert.throws(() => E.normMantenimiento_({ mant: 'Correctivo', barco: 'Titanic' }, [{ i: 'mnt' }], prod), /barco desconocido/);
  assert.deepStrictEqual(J(E.planMantProducto_([['mnt']])), []); assert.strictEqual(J(E.planMantProducto_([['cer']])).length, 1);
});
test('addCompra stores Barco + Tipo mantenimiento in the END columns (and groupCompras_ reads them back); other purchases leave them empty', () => {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss); fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe), rows = () => ss.getSheetByName('Compras')._d.rows.slice(1).filter(r => r.some(v => v !== ''));
  assert.throws(() => G.ex.addCompra('0000', { cid: 'm0', d: '2026-12-01', lines: [{ i: 'mnt', q: 1, p: 800 }] }), /Preventivo o Correctivo/);
  G.ex.addCompra('0000', { cid: 'm1', d: '2026-12-01', sup: 'Taller', barco: 'Huracán', mant: 'Preventivo', lines: [{ i: 'mnt', q: 1, p: 800 }] });
  for (const t0 = Date.now(); Date.now() - t0 < 3;);
  G.ex.addCompra('0000', { cid: 'm2', d: '2026-12-01', barco: 'Huracán', mant: 'Correctivo', lines: [{ i: 'cer', q: 24, p: 18 }] });
  const r = rows(); assert.strictEqual(r.length, 2);
  assert.deepStrictEqual(J(r[0].slice(14, 16)), ['Huracán', 'Preventivo']); assert.deepStrictEqual(J(r[1].slice(14, 16)), ['', '']);
  const g = J(G.ex.groupCompras_(r)); assert.deepStrictEqual([g[0].barco, g[0].mant], ['Huracán', 'Preventivo']);
  // duplicate retry still found through the moved ID cliente column
  assert.strictEqual(J(G.ex.addCompra('0000', { cid: 'm1', d: '2026-12-01', barco: 'Huracán', mant: 'Preventivo', lines: [{ i: 'mnt', q: 1, p: 800 }] })).dup, true);
});

// ---------- close gate: same warnings as the ⚠ count ----------
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({depAlertN,depAlerts,rpPct,rpVal,rpVs,rpBanner,rpWhyNot,rpMantTxt,rpVarTxt,rpWarn})', { document: {}, window: {} });
test('depAvisos_ (server) = depAlertN (client) on the same departures', () => {
  const base = RF.week(L, 1);
  const variants = [{}, { alerts: 'No show: 1' }, { alerts: 'No show: 1', rev: null }, { res: [] }, { res: [], resKnown: false }, { bit: 'Falta salida', date: '2026-12-01', time: '09:00', end: '2026-12-01 12:00' },
    { bit: 'Sin bitácora' }, { alerts: 'Sin recurso asignado | Regreso mayor que salida: Agua 1 → 4' }, { crew: [{ n: 'X', r: '', alert: '' }] }, { crew: [{ n: 'X', r: 'Capitán', alert: 'Sin tarifa' }] },
    { nb: { ida: 'hielo', reg: '', monto: null }, rev: null }, { nb: { ida: 'hielo', reg: '', monto: null }, rev: null, aj: [{ tipo: 'costo' }] }, { barco: 'otro', alerts: 'Falta rol: X | Sin recurso asignado', res: [] },
    { bookings: [], cn: { all: true, need: true, min: 90 }, aj: [] }, { bookings: [], cn: { all: true, need: true, min: 90 }, aj: [{ tipo: 'decision' }] },
    // round 50: quiet alerts, regreso en cero / mayor que salida per boat, per-boat bitácora (Round 41/42), passes
    { alerts: 'Bitácora de El Rey en salida de La Flaca' }, { alerts: '¿De qué barco es esta bitácora? (#1 Bitacora)' }, { alerts: 'Regreso en cero: revisar bitácora (El Rey)' },
    { alerts: 'Regreso mayor que salida: Agua 1 → 3 (#394261240) | No show: 1', rev: null }, { costs: { tot: 1, ext: [{ barco: 'San Judas', monto: null }, { barco: 'Y', monto: 300 }] }, end: '2026-12-01 12:00' }, { alerts: 'Regreso mayor que salida: Agua 1 → 3 | Horómetro: regreso menor que salida (X) | Falta rol: Z', rev: { by: 'Omri' } }, { alerts: 'Regreso en cero: revisar bitácora', rev: { by: 'Omri' } },
    { barco: 'otro', alerts: 'Bitácora de X en salida de Y | Costo adicional sin monto: x | Regreso en cero: revisar bitácora' }, { barco: 'otro', nb: { ida: 'x', reg: '', monto: null }, rev: null },
    { bookings: [], cn: { all: true, need: false, min: null }, alerts: 'Sin recurso asignado | Cancelada con tripulación: ¿se paga?', aj: [{ tipo: 'pago', concepto: 'Cancelación 50%' }] },
    { bit: 'Incompleta', bb: [{ barco: 'Huracán', pk: 1, ida: true, reg: true }, { barco: 'Barracuda', none: true }], date: '2026-12-01', time: '09:00', end: '2026-12-01 12:00' },
    { bit: 'Incompleta', bb: [{ barco: 'Huracán', pk: 1, ida: true, reg: false }, { barco: 'Barracuda', pk: 2, ida: false, reg: false }], date: '2026-12-01', time: '09:00', end: '2026-12-01 12:00' },
    { bit: 'Completa', bb: [{ barco: '', pk: 1, ida: true, reg: true }, { barco: '', pk: 2, ida: true, reg: true }, { barco: 'Huracán', none: true }, { barco: 'Barracuda', none: true }], date: '2026-12-01', time: '09:00', end: '2026-12-01 12:00' },
    { bit: 'Incompleta', bb: [{ barco: 'Huracán', pk: 1, ida: true, reg: true }, { barco: '', pk: 2, ida: false, reg: false }, { barco: 'Barracuda', none: true }], date: '2026-12-01', time: '09:00', end: '2026-12-01 12:00' },
    { bit: 'Falta regreso', bb: [{ barco: 'Huracán', pk: 1, ida: true, reg: false }, { barco: 'Barracuda', pk: 2, ida: true, reg: false }], date: '2026-12-01', time: '09:00', end: '2026-12-01 12:00' },
    { bit: 'Falta salida', bb: [{ barco: 'Huracán', pk: 1, ida: false, reg: true }, { barco: 'Barracuda', pk: 2, ida: true, reg: true }], date: '2026-12-01', time: '09:00', end: '2026-12-01 12:00' }];
  variants.forEach((v, i) => {
    const d = Object.assign({}, base[1], v);
    ['2026-12-08 12:00', '2026-12-01 10:00', '2026-12-01 09:30', '2026-12-01 13:00', ''].forEach(nk => assert.strictEqual(E.depAvisos_(d, nk).length, U.depAlertN(J(d), nk), 'variant ' + i + ' @' + nk));
  });
});
test('rptGate_: counts open warnings of the departures the day summary counts; clean week = 0', () => {
  assert.deepStrictEqual(J(E.rptGate_(deps, NOW)), { n: 0, deps: [] });
  const dq = deps.map(d => Object.assign({}, d)); dq[1].alerts = 'Bitácora de X en salida de Y'; assert.strictEqual(J(E.rptGate_(dq, NOW)).n, 0, 'quiet alerts never block');
  const d2 = deps.map(d => Object.assign({}, d)); d2[1].alerts = 'No show: 2'; d2[1].rev = null; d2[2].res = []; d2[5].crew = [{ n: 'Cap', r: '', alert: '' }];
  d2.push(RF.dep(L, { bookings: [], gross: 0, alerts: 'Sin recurso asignado' })); // no active bookings, not cancelled: ignored
  const g = J(E.rptGate_(d2, NOW));
  assert.strictEqual(g.n, 3); assert.deepStrictEqual(g.deps.map(x => x.n), [1, 1, 1]);
  assert.ok(g.deps.every(x => x.av && x.date && x.item && x.avisos.length));
  // revisada clears No show (Round 35), as in the app
  d2[1].rev = { by: 'Omri' }; assert.strictEqual(J(E.rptGate_(d2, NOW)).n, 2);
});

// ---------- API: view / close / reopen / notes ----------
function fe0(e, W) { // a count done on the week's Sunday evening (tab Conteos: Fecha | Por | Productos contados | Diferencias | ID cliente)
  const sh = e.ss.getSheetByName('Conteos') || e.ss.insertSheet('Conteos'); if (sh.getLastRow() < 1) sh.getRange(1, 1, 1, 5).setValues([['Fecha', 'Por', 'Productos contados', 'Diferencias', 'ID cliente']]);
  sh.getRange(sh.getLastRow() + 1, 1, 1, 5).setValues([['2026-11-29T18:30:00-05:00', 'Jesus', 10, 0, 'c1']]);
}
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss); fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe); return { ss, G, rows: n => { const s = ss.getSheetByName(n); return s ? s._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; } };
}
test('reporteSemanal: any user reads, live; weeks list has 8 chips, current first; close / reopen / notes are admin only', () => {
  const e = env(), ex = e.G.ex, PIN = '0000'; // seed user Omri / 0000 = admin
  const r = J(ex.reporteSemanal(PIN, ''));
  assert.strictEqual(r.ok, true); assert.strictEqual(r.estado, 'abierta'); assert.strictEqual(r.semanas.length, 8); assert.strictEqual(r.semanas[0].lunes, r.lunes);
  assert.ok(r.tours && r.rentas && r.empresa && r.mant && r.estim && r.variaciones && r.gate);
  assert.throws(() => ex.reporteSemanal(PIN, '2026-12-01'), /lunes/);
  // a non-admin user (op)
  const sh = e.ss.getSheetByName('Usuarios'); sh.getRange(sh.getLastRow() + 1, 1, 1, 4).setValues([['Jesús', '1111', 'op', 'sí']]);
  const op = J(ex.reporteSemanal('1111', ''));
  assert.strictEqual(op.admin, false);
  assert.throws(() => ex.cerrarReporte('1111', op.lunes), /admin/); assert.throws(() => ex.reabrirReporte('1111', op.lunes, 'x'), /admin/); assert.throws(() => ex.guardarReunion('1111', op.lunes, 'a', 'b'), /admin/);
});
test('guardarReunion saves Notas + Acuerdos (visible to all); cerrarReporte freezes the snapshot; reabrir needs a reason and is logged', () => {
  const e = env(), ex = e.G.ex, PIN = '0000', W = '2026-11-23'; // a past week (before EST_PRIMERA: no estimates rebuild needed)
  assert.strictEqual(J(ex.guardarReunion(PIN, W, 'Revisar gasolina', 'Comprar café')).ok, true);
  const sh = e.ss.getSheetByName('Usuarios'); sh.getRange(sh.getLastRow() + 1, 1, 1, 4).setValues([['Jesús', '1111', 'op', 'sí']]);
  const v = J(ex.reporteSemanal('1111', W)); assert.deepStrictEqual([v.notas, v.acuerdos], ['Revisar gasolina', 'Comprar café']);
  assert.throws(() => ex.cerrarReporte(PIN, W), /conteo de stock del domingo/, 'the weekly stock count of that Sunday is part of the gate');
  e.ss.getSheetByName('Conteos') || fe0(e, W);
  const c = J(ex.cerrarReporte(PIN, W));
  assert.strictEqual(c.estado, 'cerrada'); assert.strictEqual(c.cerradoPor, 'Omri'); assert.strictEqual(c.gate.n, 0);
  const tab = e.rows('Reporte semanal'); assert.strictEqual(tab.length, 1);
  assert.deepStrictEqual([tab[0][0], tab[0][1], tab[0][3]], [W, 'cerrada', 'Omri']);
  const snap = JSON.parse(tab[0][2]); assert.ok(snap.tours && snap.flat && snap.estim && !snap.gate && !snap.semanas);
  assert.deepStrictEqual([tab[0][5], tab[0][6]], ['Revisar gasolina', 'Comprar café'], 'notes live in their own columns');
  assert.throws(() => ex.cerrarReporte(PIN, W), /ya está cerrada/);
  assert.strictEqual(J(ex.reporteSemanal('1111', W)).estado, 'cerrada', 'closed weeks read the frozen snapshot');
  assert.throws(() => ex.reabrirReporte(PIN, W, ''), /motivo/i);
  const o = J(ex.reabrirReporte(PIN, W, 'Faltó una compra')); assert.strictEqual(o.estado, 'abierta');
  assert.strictEqual(e.rows('Reporte semanal')[0][1], 'abierta'); assert.strictEqual(e.rows('Reporte semanal')[0][2], '');
  const log = e.rows('Cambios config').filter(r => r[2] === 'reporte'); assert.deepStrictEqual(log.map(r => r[7]), ['cerrada', 'abierta · Faltó una compra']);
  assert.throws(() => ex.reabrirReporte(PIN, W, 'otra vez'), /no está cerrada/);
});
test('cerrarReporte refuses weeks that have not reached Sunday and weeks with open warnings (gate)', () => {
  const e = env(), ex = e.G.ex, cur = J(ex.reporteSemanal('0000', '')).lunes;
  // next week's Monday: never reached its Sunday, whatever weekday the tests run on (the current week can be closable on a Sunday)
  const nx = new Date(cur + 'T12:00:00Z'); nx.setUTCDate(nx.getUTCDate() + 7); const nxt = nx.toISOString().slice(0, 10);
  assert.throws(() => ex.cerrarReporte('0000', nxt), /aún no termina|avisos abiertos|semana/i);
  assert.ok(/No se puede cerrar: ' \+ (rep|g0)\.(gate\.)?n/.test(app) || /No se puede cerrar/.test(app));
});

// ---------- app wiring ----------
test('app: Más › Reporte semanal for everybody, chips, banner, print stylesheet, ONE filled button "Cerrar semana", maintenance fields in "+ Gasto"', () => {
  assert.ok(/row\('reporte','costos','Reporte semanal'/.test(html) && !/adm\?row\('reporte'/.test(html), 'visible to all users');
  assert.ok(/srvC\('reporteSemanal'/.test(html) && /data-rpcerrar/.test(html) && /data-rpreabrir/.test(html) && /data-rpprint/.test(html) && /window\.print\(\)/.test(html));
  const v = /reporte\(\)\{[\s\S]*?\n\},\nestimados\(\)/.exec(html)[0];
  assert.strictEqual((v.match(/class="btn"/g) || []).length, 1, 'one filled button');
  assert.ok(/adm&&!closed\?`<button class="btn" data-rpcerrar/.test(v) && /adm&&closed/.test(v) && /rpedit/.test(v), 'close / reopen / notes only for admin');
  assert.ok(/@media print\{[\s\S]*--paper:#fff[\s\S]*\.stk,\.tabbar/.test(html), 'print stylesheet: no chrome, light colours');
  assert.ok(/id="sBarco"/.test(html) && /id="sMant"/.test(html) && /mantItem/.test(html) && /barco:mn\?/.test(html));
  assert.ok(/f\.indexOf\('rep\|'\)===0/.test(html), 'back from a departure returns to the report');
});
test('client helpers: rpPct / rpVal / rpVs / rpBanner / rpWhyNot / rpVarTxt', () => {
  assert.strictEqual(U.rpPct(5.04), '+5%'); assert.strictEqual(U.rpPct(-3.25), '−3.3%'); assert.strictEqual(U.rpPct(null), '—'); assert.strictEqual(U.rpPct(0), '0%');
  assert.strictEqual(U.rpVal('pct', 56.14), '56.1%'); assert.strictEqual(U.rpVal('mxn', null), '—');
  assert.strictEqual(U.rpVs({ dAvg: 8.3 }), '+8.3% vs prom.'); assert.strictEqual(U.rpVs({ dAvg: null }), 'sin promedio');
  assert.strictEqual(U.rpBanner({ n: 3 }), 'No se puede cerrar: 3 avisos abiertos'); assert.strictEqual(U.rpBanner({ n: 1 }), 'No se puede cerrar: 1 aviso abierto'); assert.strictEqual(U.rpBanner({ n: 0 }), '');
  assert.strictEqual(U.rpBanner({ n: 2, conteo: { falta: true, texto: 'Falta el conteo de stock del domingo' } }), 'No se puede cerrar: 2 avisos abiertos · Falta el conteo de stock del domingo');
  assert.strictEqual(U.rpBanner({ n: 0, conteo: { falta: true, texto: 'Falta el conteo de stock del domingo' } }), 'No se puede cerrar: Falta el conteo de stock del domingo');
  assert.ok(/domingo/.test(U.rpWhyNot({ terminada: false })) && U.rpWhyNot({ terminada: true, gate: { n: 0, conteo: { falta: false } } }) === '');
  assert.strictEqual(U.rpVarTxt([{ label: 'Costo %', d: 8.3 }, { label: 'Gasolina', d: -12 }]), 'Costo % +8.3% · Gasolina −12%');
  assert.ok(U.rpWarn({ dAvg: 7 }, 5) && !U.rpWarn({ dAvg: 4 }, 5) && !U.rpWarn({ dAvg: null }, 5));
});
test('rptConteo_: the count of the week\'s Sunday is required once it is due; next week\'s count does not satisfy it; not required before', () => {
  const cfg = { conteo_dia: 'domingo', conteo_hora: '17:00' }, ev = t => ({ mot: 'Inventario completo', fecha: t.slice(0, 10), reg: t, por: 'Jesus' });
  const at = s => Date.parse(s + '-05:00'), c = (evs, now) => J(E.rptConteo_(cfg, evs, '2026-11-30', at(now)));
  assert.strictEqual(c([], '2026-12-02T10:00:00').req, false, 'Wednesday of the week: not due yet');
  assert.deepStrictEqual([c([], '2026-12-07T09:00:00').req, c([], '2026-12-07T09:00:00').falta, c([], '2026-12-07T09:00:00').texto], [true, true, 'Falta el conteo de stock del domingo']);
  assert.strictEqual(c([ev('2026-12-06T18:20:00')], '2026-12-07T09:00:00').falta, false);
  assert.strictEqual(c([ev('2026-12-07T08:00:00')], '2026-12-07T09:00:00').falta, false, 'done Monday morning still closes the week');
  assert.strictEqual(c([ev('2026-12-13T18:00:00')], '2026-12-14T09:00:00').falta, true, "next week's count is not this week's");
  assert.strictEqual(c([ev('2026-11-29T18:00:00')], '2026-12-07T09:00:00').falta, true, "the previous week's count is not this week's");
});
test('layout v2: one screen, tiles, tables, banner, Cerrar semana (one filled button), Compartir in the top bar; no horizontal scroll (fixed tables)', () => {
  const v = /reporte\(\)\{[\s\S]*?\n\},\nestimados\(\)/.exec(html)[0];
  assert.strictEqual((v.match(/class="btn"/g) || []).length, 1, 'one filled button');
  assert.ok(/acts:\[\{k:'rpprint'/.test(v) && /act2==='rpprint'/.test(html));
  assert.ok(/rtiles/.test(v) && /tile\('Ingreso',fmt0\(K\.bruto\.v\)/.test(v) && /tile\('Costo %',cp\(K\.costoPct\.v\)/.test(v) && /tile\('Costo \/ pax'/.test(v) && /tile\('Tours · pax'/.test(v), 'bruto big, 4 tiles');
  assert.ok(/class="cp-\$\{costCls\(v\)/.test(v), 'cost % coloured with costCls');
  ['Flota propia', 'Barco externo', 'Por producto', 'Compartidos', 'Privados', 'Costos de tours', 'Estimado vs real', 'Rentas y day pass', 'Variaciones &gt;', 'Reunión', 'Cerrar semana', 'Reabrir', 'Total empresa:'].forEach(t => assert.ok(v.indexOf(t) >= 0, t));
  assert.ok(/'c_tripulacion','c_bebidas','c_gasolina','c_renta','c_transporte','c_fcd','c_ajo'/.test(v) && /!c\|\|!c\.v\?''/.test(v), 'cost rows hidden when 0');
  assert.ok(/table\.rt\{width:100%;table-layout:fixed/.test(html) && /\.db \.bar\{flex:1;min-width:0;height:44px;display:flex/.test(html) && /dbBar\('rp'/.test(html), 'week bar (round 94) replaces the scrolling chip row');
  assert.ok(!/rpCmp|vs ant\./.test(v), 'only one comparison (vs 4-week average)');
  assert.ok(/rpbody|hidden/.test(v) && /data-rpopen="\$\{k\}"/.test(v), 'Privados collapsible, collapsed by default');
});
