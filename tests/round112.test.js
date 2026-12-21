// Round 112: custom repeats (server + client parity), quick add bar, editable pendiente page, Más cleanup, empty date fix.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const E = loadNew().ex;
const U = vm.runInNewContext(/\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html)[1] + '\n({repParse,repStr,repOn,repTxt,repGrupo,repNext,tkOcc,dbSum,optApply})', {});
const NOW = Date.parse('2026-12-20T20:00:00Z'); // Sun 20 Dec 15:00 Cancún
test('round112: repetirNorm_ — legacy kept, custom canonical, plain custom = legacy, invalid = ""', () => {
  assert.strictEqual(E.repetirNorm_('cada:1:dia'), 'diario');
  assert.strictEqual(E.repetirNorm_('cada:1:semana:domingo'), 'semanal:domingo');
  assert.strictEqual(E.repetirNorm_('cada:1:mes:20'), 'mensual:20');
  assert.strictEqual(E.repetirNorm_('cada:2:semana:jueves,lunes|desde:2026-12-21'), 'cada:2:semana:lunes,jueves|desde:2026-12-21');
  assert.strictEqual(E.repetirNorm_('cada:1:anio:12-20'), 'cada:1:anio:12-20');
  ['cada:0:dia', 'cada:1:semana:', 'cada:1:dia|hasta:2026-12-01|desde:2026-12-10', 'cada:1:dia|hasta:2027-01-01|veces:3', 'cada:400:dia'].forEach(x => assert.strictEqual(E.repetirNorm_(x), ''));
});
test('round112: tareaPeriodo_ custom — next occurrence, start, count end, Feb 29 clamp', () => {
  assert.strictEqual(E.tareaPeriodo_('cada:1:semana:sabado,domingo', NOW).dueDay, '2026-12-20');
  assert.strictEqual(E.tareaPeriodo_('cada:2:semana:lunes|desde:2026-12-21', NOW + 864e5 * 2).dueDay, '2027-01-04');
  assert.strictEqual(E.tareaPeriodo_('cada:3:dia|desde:2026-12-20|veces:2', NOW + 864e5 * 2).dueDay, '2026-12-23');
  assert.strictEqual(E.tareaPeriodo_('cada:3:dia|desde:2026-12-20|veces:2', NOW + 864e5 * 4), null);
  assert.strictEqual(E.tareaPeriodo_('cada:1:anio:02-29', NOW).dueDay, '2027-02-28');
  assert.strictEqual(E.tareaPeriodo_('diario', NOW).periodo, '2026-12-20'); // legacy unchanged
});
test('round112: validateTarea_ adds today as start to «cada N»', () => {
  const users = [{ nombre: 'Omri', puesto: 'director', activo: true }];
  const f = E.validateTarea_({ tipo: 'responsabilidad', nombre: 'Muelle', repetir: 'cada:2:semana:lunes' }, users, { nombre: 'Omri' });
  assert.ok(/^cada:2:semana:lunes\|desde:\d{4}-\d{2}-\d{2}$/.test(f.repetir));
});
test('round112: client repetition helpers agree with the server', () => {
  const reps = ['diario', 'semanal:domingo', 'mensual:31', 'cada:1:semana:sabado,domingo', 'cada:2:semana:lunes,jueves|desde:2026-12-21', 'cada:3:dia|desde:2026-12-20|veces:4', 'cada:1:anio:02-29', 'cada:2:mes:15|desde:2026-11-15|hasta:2027-06-30'];
  let d = '2026-12-01';
  for (let i = 0; i < 500; i++) {
    reps.forEach(r => assert.strictEqual(U.repOn(r, d), E.repOn_(r, d), r + ' ' + d));
    d = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10);
  }
  reps.forEach(r => assert.strictEqual(U.repStr(U.repParse(r)), E.repetirNorm_(r)));
});
test('round112: client texts and groups', () => {
  assert.strictEqual(U.repTxt('cada:1:semana:sabado,domingo'), 'Cada semana · sáb y dom');
  assert.strictEqual(U.repTxt('cada:1:anio:12-20'), 'Cada año · 20 dic');
  assert.strictEqual(U.repTxt(''), 'No se repite');
  assert.strictEqual(U.repGrupo('cada:1:semana:sabado,domingo'), 'semanal');
  assert.strictEqual(U.repGrupo('cada:2:dia|desde:2026-12-20'), 'otras');
  assert.strictEqual(U.repGrupo('mensual:3'), 'mensual');
});
test('round112: empty day in the date sheet shows «Sin fecha» (was "undefined NaN")', () => {
  assert.strictEqual(U.dbSum('day', '', { today: '2026-12-20' })[0], 'Sin fecha');
});
test('round112: wiring — quick bar, editable page, Enter, Repetir, Más row gone', () => {
  assert.ok(/qaOpen\(x\.dataset\.tnew/.test(html));
  assert.ok(/data-tped="nombre"/.test(html) && /data-tpsi="new"/.test(html));
  assert.ok(/if\(e\.key==='Enter'&&!e\.shiftKey&&tkEnter\(e\)\)return/.test(html));
  assert.ok(/function repOpen\(o\)/.test(html) && /data-tnrep/.test(html));
  assert.ok(!/Tareas del equipo<\/span>/.test(html));
  assert.ok(/visualViewport/.test(html));
});
