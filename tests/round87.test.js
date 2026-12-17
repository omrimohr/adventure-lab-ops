// Round 87: Reporte mensual — scores, month ranges, disponibilidad, mermas (authorized excluded), cumplimiento parts, weeks, wiring.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test } = require('./lib');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), app = read('apps-script/app.gs'), RF = require('./report-fixture');
const E = loadNew().ex;
const U = vm.runInNewContext(/\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html)[1] + '\n({rmMesesC,rmCls,rmWeekLabel,rmRaw})', {});

test('round 87: score functions and colours', () => {
  assert.strictEqual(E.rmScoreCosto_(29), 100); assert.strictEqual(E.rmScoreCosto_(32), 100);
  assert.strictEqual(E.rmScoreCosto_(46), 50); assert.strictEqual(E.rmScoreCosto_(60), 0); assert.strictEqual(E.rmScoreCosto_(75), 0); assert.strictEqual(E.rmScoreCosto_(null), null);
  assert.strictEqual(E.rmScoreInc_(0, 300), 100); assert.strictEqual(E.rmScoreInc_(2, 333), 88); assert.strictEqual(E.rmScoreInc_(10, 100), 0); assert.strictEqual(E.rmScoreInc_(1, 0), null);
  [[100, 'ok'], [80, 'ok'], [79, 'warn'], [60, 'warn'], [59, 'bad'], [0, 'bad'], [null, '']].forEach(([s, c]) => { assert.strictEqual(E.rmColor_(s), c); assert.strictEqual(U.rmCls(s), c); });
});
test('round 87: month list, ranges and weeks', () => {
  assert.deepStrictEqual(J(E.rmMeses_('2026-12-17')), ['2026-12', '2026-11']);
  assert.deepStrictEqual(J(E.rmMeses_('2027-02-03')), ['2027-02', '2027-01', '2026-12', '2026-11']);
  assert.deepStrictEqual(J(U.rmMesesC('2027-02-03')), J(E.rmMeses_('2027-02-03')));
  assert.deepStrictEqual(J(E.rmRango_('2026-12', '2026-12-17')), { desde: '2026-12-01', hasta: '2026-12-31', corte: '2026-12-17', actual: true });
  assert.strictEqual(E.rmRango_('2026-11', '2026-12-17').corte, '2026-11-30'); assert.strictEqual(E.rmRango_('2028-02', '2028-02-29').hasta, '2028-02-29');
  assert.deepStrictEqual(J(E.rmSemanas_('2026-12')), ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  assert.strictEqual(U.rmWeekLabel('2026-12-07'), '7–13 dic'); assert.strictEqual(U.rmWeekLabel('2026-11-30'), '30 nov – 6 dic');
});
test('round 87: mermas count only losses, authorized "no cuenta" excluded, counting reasons never cost', () => {
  const L = (d, q, c, mot, nc) => ({ aj: true, d, i: 'cer', q, c, mot, nc: nc || '', noStock: false });
  const m = E.rmMermas_([L('2026-12-05', -10, 15, 'Merma'), L('2026-12-06', -2, 15, 'Pérdida'), L('2026-12-07', -1, 15, 'Rotura'), L('2026-12-08', -4, 15, 'Otro'), L('2026-12-09', -100, 15, 'Merma', 'autorizado'),
    L('2026-12-09', -3, 15, 'Merma', 'solicitado'), L('2026-12-10', -50, 15, 'Inventario completo'), L('2026-12-10', -50, 15, 'Conteo inicial'), L('2026-12-10', -50, 15, 'Error de conteo'), L('2026-12-11', 5, 15, 'Merma'), L('2027-01-01', -5, 15, 'Merma'),
    { aj: false, d: '2026-12-05', i: 'cer', q: -9, c: 15, mot: 'Merma' }], '2026-12-01', '2026-12-31', { cer: 'Cerveza' });
  assert.strictEqual(m.total, (10 + 2 + 1 + 4 + 3) * 15); assert.strictEqual(m.n, 5); assert.deepStrictEqual(J(m.excl), { n: 1, valor: 1500 }); assert.strictEqual(m.items[0].nombre, 'Cerveza');
});
test('round 87: disponibilidad — own boats only, expired docs and open correctivo count, days after today do not', () => {
  const a = (id, nombre, tipo) => ({ id, nombre, tipo, activo: true }), assets = [a('1', 'El Rey', 'ponton'), a('2', 'Huracán', 'catamaran'), a('3', 'Moto', 'moto'), Object.assign(a('4', 'Vieja', 'ponton'), { activo: false })];
  const docs = { 2: [{ documento: 'Seguro', key: 'seguro', vivas: [{ desde: '0000-00-00', vence: '2026-12-02', noVence: false }], actual: { vence: '2026-12-02', noVence: false } }] };
  const corr = [{ id: 'c', activoId: '1', fuera: true, desde: '2026-12-08', hasta: '', estado: 'abierto', anulado: false }];
  const r = E.rmDisponibilidad_(assets, docs, corr, '2026-12-01', '2026-12-10', '2026-12-10');
  assert.strictEqual(r.dias, 20); assert.strictEqual(r.fuera, 8 + 3); // Huracán 3–10 dic (8 d), El Rey 8–10 dic (3 d)
  assert.strictEqual(r.pct, 45); assert.deepStrictEqual(J(r.por), [{ nombre: 'Huracán', fuera: 8 }, { nombre: 'El Rey', fuera: 3 }]);
  assert.strictEqual(E.rmDisponibilidad_(assets, docs, corr, '2026-12-01', '2026-12-31', '2026-12-10').dias, 20); // corte never after today
});
test('round 87: cumplimiento parts (tareas, conteos) and the mean', () => {
  const NOW = Date.parse('2026-12-17T15:00:00Z'), T = (id, rep, creada, hora) => [id, 'responsabilidad', 'Limpiar', 'Jesús', 'Omri', creada, '', rep, hora || '', 'activa', '', '', '', '', 'c' + id];
  const rows = [T('R1', 'diario', '2026-12-01', '09:00'), T('R2', 'semanal:viernes', '2026-12-01'), T('R3', 'mensual:15', '2026-12-01'), T('R4', 'semanal:domingo', '2026-12-01'),
    ['X', 'responsabilidad', 'Inventario completo', 'Jesús', 'Omri', '2026-12-01', '', 'semanal:domingo', '17:00', 'activa', '', '', '', '', 'cx'],
    ['T1', 'tarea', 'A', 'Jesús', 'Omri', '2026-12-01', '2026-12-10', '', '', 'hecha', '2026-12-09 10:00', 'Jesús', '', '', 'c'], ['T2', 'tarea', 'B', 'Jesús', 'Omri', '2026-12-01', '2026-12-10', '', '', 'hecha', '2026-12-12 10:00', 'Jesús', '', '', 'c'],
    ['T3', 'tarea', 'C', 'Jesús', 'Omri', '2026-12-01', '2026-12-12', '', '', 'pendiente', '', '', '', '', 'c'], ['T4', 'tarea', 'D', 'Jesús', 'Omri', '2026-12-01', '2026-12-30', '', '', 'pendiente', '', '', '', '', 'c'],
    ['T5', 'tarea', 'E', 'Jesús', 'Omri', '2026-12-01', '2026-12-05', '', '', 'pendiente', '', '', 'sí', 'x', 'c']];
  const hech = [['R1', '2026-12-01', '', 'J', 'a', '', ''], ['R1', '2026-12-02', '', 'J', 'b', '', ''], ['R1', '2026-12-03', '', 'J', 'c', 'sí', 'Omri'], ['R2', '2026-12-07', '', 'J', 'd', '', ''], ['R3', '2026-12', '', 'J', 'e', '', '']];
  const r = E.rmTareas_(rows, hech, '2026-12-01', '2026-12-31', NOW);
  // R1 daily 09:00: days 1–17 all due (17 at 09:00 < 10:00 Cancún) = 17, done 1,2 (3 annulled) = 2. R2 Fridays 4, 11 due (18 not yet) = 2, done week of 7 → period 2026-12-07 hit by Friday 11 only? key is the Monday: 4 Dec → Monday 30 Nov, 11 Dec → 7 Dec
  assert.strictEqual(r.resp.n, 17 + 2 + 1 + 2); // R3 mensual:15 due 15 dic, R4 Sundays 6 and 13
  assert.strictEqual(r.resp.ok, 2 + 1 + 1); assert.deepStrictEqual(J(r.tar), { n: 3, ok: 1 }); // T1 on time, T2 late, T3 overdue; T4 not due, T5 annulled
  const cfg = { conteo_dia: 'domingo', conteo_hora: '17:00' }, ev = [{ mot: 'Inventario completo', fecha: '2026-12-06', reg: Date.parse('2026-12-06T23:00:00Z'), por: 'Jesús' }];
  assert.deepStrictEqual(J(E.rmConteos_(cfg, ev, '2026-12-01', '2026-12-31', NOW)), { n: 2, ok: 1 }); // 6 and 13 dic due; 20 and 27 not yet
  assert.deepStrictEqual(J(E.rmConteos_(cfg, ev, '2026-12-01', '2026-12-31', Date.parse('2026-12-06T15:00:00Z'))), { n: 0, ok: 0 }); // 6 dic 10:00 Cancún: not due yet
  const c = E.rmCumplimiento_({ bit: { n: 10, ok: 9 }, rev: { n: 10, ok: 7 }, tareas: { n: 0, ok: 0 }, conteos: { n: 4, ok: 4 } });
  assert.strictEqual(c.score, 87); assert.strictEqual(c.peor.k, 'rev'); assert.strictEqual(c.partes.length, 3);
  assert.strictEqual(E.rmCumplimiento_({}).score, null);
});
function inp(extra) {
  const L = '2026-12-07', deps = RF.week(L, 1).concat(RF.week('2026-11-30', 1).map((d, i) => Object.assign(d, { id: 'o' + i })));
  return Object.assign({ mes: '2026-12', today: '2026-12-17', nowMs: Date.parse('2026-12-17T15:00:00Z'), deps, compras: [{ id: 'k', d: '2026-12-04', annulled: false, mant: 'Preventivo', barco: 'X', lines: [{ i: 'mnt', q: 1, p: 500 }] }], items: [{ id: 'mnt', group: 'Mantenimiento' }],
    moves: [{ aj: true, d: '2026-12-09', i: 'cer', q: -10, c: 15, mot: 'Merma', nc: '', noStock: false }], nombres: { cer: 'Cerveza' }, assets: [], docs: {}, corr: [], incRows: [], tareasRows: [], hechasRows: [], cfg: {}, conteoEv: [], semRows: [] }, extra || {});
}
test('round 87: rmBuild_ — tours only, mermas inside the cost, concept table sums to total, mantenimiento apart, weeks', () => {
  const r = J(E.rmBuild_(inp())), A = E.rptAgg_(RF.week('2026-12-07', 1).map(d => E.rptDepNums_(d)).filter((n, i) => E.rptSegment_(RF.week('2026-12-07', 1)[i]).seg === 'tours'));
  assert.ok(r.resumen.costo > 0); assert.strictEqual(r.kpis.costo.mermas, 150);
  assert.strictEqual(r.costos.rows.reduce((a, x) => a + x.monto, 0).toFixed(2), r.costos.total.monto.toFixed(2));
  assert.strictEqual(r.costos.rows.filter(x => x.k === 'mermas')[0].monto, 150); assert.strictEqual(r.mant.total, 500);
  assert.strictEqual(r.kpis.costo.score, E.rmScoreCosto_(r.kpis.costo.pct));
  assert.deepStrictEqual(r.semanas.map(w => w.lunes), ['2026-11-30', '2026-12-07', '2026-12-14']); // future weeks are not listed
  assert.ok(r.semanas.every(w => w.estado === 'abierta')); assert.strictEqual(r.kpis.sat.score, null === r.kpis.sat.score ? null : 100); assert.strictEqual(r.kpis.sat.n, 0);
  assert.ok(A.tours > 0);
});
test('round 87: closed week uses its snapshot; incidents (annulled out) feed satisfacción; days after today not counted', () => {
  const inc = (f, an) => ['I', '', 'app', '', f, '', 't', '[]', '', '', '', '', 'pendiente', '', '', an || '', '', '', 'c', ''];
  const r = J(E.rmBuild_(inp({ incRows: [inc('2026-12-03'), inc('2026-12-05', 'sí'), inc('2026-12-30')], semRows: [{ semana: '2026-11-30', estado: 'cerrada', json: JSON.stringify({ tours: { kpis: [{ k: 'costoPct', v: 31 }, { k: 'tours', v: 12 }] } }) }] })));
  assert.strictEqual(r.incN, 1); assert.strictEqual(r.kpis.sat.n, 1); assert.strictEqual(r.kpis.sat.score, E.rmScoreInc_(1, r.kpis.sat.pax));
  assert.deepStrictEqual(J(r.semanas[0]), { lunes: '2026-11-30', costoPct: 31, tours: 12, estado: 'cerrada', futura: false });
  const prior = J(E.rmBuild_(inp({ today: '2026-12-17' }))); // departures of 18–31 dic would be excluded: all counted dates <= today
  assert.ok(prior.corte <= '2026-12-17');
});
test('round 87: client raw texts', () => {
  assert.strictEqual(U.rmRaw('costo', { pct: 29 })[0], '29% del neto');
  assert.deepStrictEqual(J(U.rmRaw('disp', { pct: 96, fuera: 4, por: [{ nombre: 'El Rey', fuera: 3 }, { nombre: 'Huracán', fuera: 1 }] })), ['96 % · 4 días fuera (El Rey 3 · Huracán 1)', 'Negados: pendiente']);
  assert.deepStrictEqual(J(U.rmRaw('sat', { n: 2, por100: 0.6 })), ['2 incidencias · 0.6 por 100 pax', 'Reseñas: pendiente']);
  assert.strictEqual(U.rmRaw('orden', { partes: [{ k: 'bit', label: 'Bitácoras', pct: 91, n: 10, ok: 9 }, { k: 'conteos', label: 'Conteos', pct: 100, n: 4, ok: 4 }] })[0], 'Bitácoras 91 % · Conteos 4/4');
});
test('round 87: wiring (API, cache key, menu, back to month, version)', () => {
  assert.ok(/reporteMensual: reporteMensual/.test(app)); assert.ok(/API_NO_FIN_ = \{[^}]*reporteMensual: 1/.test(app));
  assert.strictEqual(E.rmKey_('v1', '2026-12', '2026-12-17'), 'rm:v1:2026-12:2026-12-17');
  assert.ok(/grp\('Revisión',\[row\('repmes'/.test(html)); assert.ok(/backView:S\.repFrom==='mes'\?'repmes'/.test(html)); assert.ok(/data-rmsem/.test(html));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.strictEqual(v, 'v78'); assert.ok(sw.indexOf("'al-ops-" + v + "'") >= 0);
  assert.strictEqual(E.rptMantenimiento_([{ id: 'k', d: '2026-12-08', annulled: false, lines: [{ i: 'mnt', q: 1, p: 100 }] }], [{ id: 'mnt', group: 'Mantenimiento' }], '2026-12-07').total, 100); // weekly unchanged
});
