// Round 111: Tareas redesign (pendientes + responsabilidades, review, subtasks, checklist).
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const E = loadNew().ex;
const dEq = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));
const U = vm.runInNewContext(/\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html)[1] + '\n({tkGrupos,tkResGrupos,tkOcc,tkProg,tkFreq,tkEquipo,optApply,notifBuild})', {});
const NOW = Date.parse('2026-12-20T20:00:00Z'); // Sun 20 Dec 15:00 Cancún
const users = [{ nombre: 'Omri', puesto: 'director', activo: true }, { nombre: 'Jesús', puesto: 'coordinador', activo: true }, { nombre: 'Pedro', puesto: 'asistente', activo: true }];
const row = (id, tipo, nombre, persona, o) => { o = o || {}; const r = [id, tipo, nombre, persona, o.por || 'Jesús', new Date(NOW), o.vence || '', o.rep || '', o.hora || '', o.estado || (tipo === 'tarea' ? 'pendiente' : ''), o.hecha || '', o.hechaPor || '', '', '', 'c' + id, o.det || '', JSON.stringify(o.subs || []), o.aviso || '', o.revisor || '', o.origen || '', o.rev || '', o.nota || '', o.auto || '', '']; return r; };
test('round111: tareaExtra_ — subtasks, aviso needs an active revisor, origen / auto whitelist', () => {
  const x = E.tareaExtra_({ detalles: ' d ', subtareas: [{ t: ' a ', h: true }, { t: '' }, 'b'], aviso: 'revisar', revisor: 'jesus', origen: 'IA', auto: 'x' }, users, 'tarea');
  dEq(x.subtareas, [{ t: 'a', h: true }, { t: 'b', h: false }]);
  assert.strictEqual(x.revisor, 'Jesús'); assert.strictEqual(x.origen, 'ia'); assert.strictEqual(x.auto, '');
  assert.throws(() => E.tareaExtra_({ aviso: 'revisar', revisor: 'Nadie' }, users, 'tarea'), /revisa/);
  const r = E.tareaExtra_({ subtareas: [{ t: 'Foto', foto: true }], auto: 'bitacoras' }, users, 'responsabilidad');
  dEq(r.subtareas, [{ t: 'Foto', foto: true }]); assert.strictEqual(r.auto, 'bitacoras');
});
test('round111: review rule — done by someone else waits; the revisor finishing it approves', () => {
  assert.strictEqual(E.tareaRevAlCompletar_('revisar', 'Jesús', 'Pedro', true), 'revisar');
  assert.strictEqual(E.tareaRevAlCompletar_('revisar', 'Jesús', 'jesus', true), 'aprobada');
  assert.strictEqual(E.tareaRevAlCompletar_('avisar', 'Jesús', 'Pedro', true), '');
  assert.strictEqual(E.tareaRevAlCompletar_('revisar', 'Jesús', 'Pedro', false), '');
});
test('round111: checklist state — latest row wins, complete needs photos', () => {
  const rows = [['T1', '2026-12-14', 0, 'sí', '', 'J', new Date(), 'a'], ['T1', '2026-12-14', 1, 'sí', '', 'J', new Date(), 'b'], ['T1', '2026-12-14', 1, 'no', '', 'J', new Date(), 'c']];
  const st = E.tchkEstado_(rows)['T1|2026-12-14'];
  assert.strictEqual(st[0].h, true); assert.strictEqual(st[1].h, false);
  assert.strictEqual(E.tchkCompleto_([{ t: 'a' }], { 0: { h: true, foto: '' } }), true);
  assert.strictEqual(E.tchkCompleto_([{ t: 'a', foto: true }], { 0: { h: true, foto: '' } }), false);
  assert.strictEqual(E.tchkCompleto_([], {}), false);
});
test('round111: tareasItems_ — new fields, waiting-review stays after its day, checklist of the period', () => {
  const rows = [
    row('A', 'tarea', 'Hielo', 'Pedro', { aviso: 'revisar', revisor: 'Jesús', estado: 'hecha', hecha: new Date(NOW - 3 * 864e5), hechaPor: 'Pedro', rev: 'revisar', subs: [{ t: 'x', h: true }] }),
    row('B', 'tarea', 'Viejo', 'Pedro', { estado: 'hecha', hecha: new Date(NOW - 3 * 864e5) }),
    row('C', 'responsabilidad', 'Muelle', 'Jesús', { rep: 'semanal:domingo', subs: [{ t: 'a' }, { t: 'b', foto: true }] })];
  const it = E.tareasItems_(rows, [], NOW, [], [['C', '2026-12-14', 1, 'sí', 'http://f', 'J', new Date(), 'z']]);
  dEq(it.map(t => t.id), ['A', 'C']);
  assert.strictEqual(it[0].rev, 'revisar'); assert.strictEqual(it[0].revisor, 'Jesús'); assert.strictEqual(it[0].subs[0].h, true);
  dEq(it[1].chk.map(x => [x.h, x.url]), [[false, ''], [true, 'http://f']]);
});
test('round111: equipoAvisos_ — por revisar to the revisor, terminó (solo avisar), regresada to the person', () => {
  const T = (o) => Object.assign({ tipo: 'tarea', nombre: 'X', persona: 'Pedro', done: true, rev: '', aviso: '', revisor: 'Jesús', vencida: false, id: 'i' }, o);
  const a = E.equipoAvisos_({ nombre: 'Jesús', puesto: 'coordinador' }, [T({ rev: 'revisar', aviso: 'revisar' }), T({ aviso: 'avisar', nombre: 'Y' })], []);
  dEq(a.map(x => x.tipo), ['tarearev', 'tareaok']);
  const b = E.equipoAvisos_({ nombre: 'Pedro', puesto: 'asistente' }, [T({ done: false, rev: 'regresada' })], []);
  dEq(b.map(x => x.texto), ['Te regresaron: X']);
});
test('round111: client groups, occurrences, progress, team summary', () => {
  const it = [
    { id: '1', tipo: 'tarea', nombre: 'a', persona: 'Jesús', done: true, rev: 'revisar', revisor: 'Omri', vence: '' },
    { id: '2', tipo: 'tarea', nombre: 'b', persona: 'Pedro', done: true, rev: 'revisar', revisor: 'Jesús', vence: '' },
    { id: '3', tipo: 'tarea', nombre: 'c', persona: 'Jesús', done: false, vence: '2026-12-18' },
    { id: '4', tipo: 'tarea', nombre: 'd', persona: 'Jesús', done: false, vence: '2026-12-20' },
    { id: '5', tipo: 'tarea', nombre: 'e', persona: 'Jesús', done: false, vence: '2026-12-23', subs: [{ t: 'x', h: true }, { t: 'y' }] },
    { id: '6', tipo: 'tarea', nombre: 'f', persona: 'Jesús', done: false, vence: '' },
    { id: '7', tipo: 'tarea', nombre: 'g', persona: 'Pedro', done: false, vence: '2026-12-17' },
    { id: '8', tipo: 'responsabilidad', nombre: 'h', persona: 'Jesús', repetir: 'semanal:domingo', due: '2026-12-20', chk: [{ h: true, foto: true }, { h: false }] }];
  const L = U.tkGrupos(it, 'Jesús', '2026-12-20');
  dEq(['rev', 'late', 'hoy', 'prox', 'sin', 'hechos'].map(k => L[k].map(t => t.id).join(',')), ['2', '3', '4', '5', '6', '1']);
  dEq(U.tkProg(it[4]), { n: 2, d: 1, fotos: 0 });
  dEq(U.tkProg(it[7]), { n: 2, d: 1, fotos: 1 });
  dEq(U.tkOcc(it[7], '2026-12-14', '2026-12-27'), ['2026-12-20', '2026-12-27']);
  assert.strictEqual(U.tkOcc({ tipo: 'responsabilidad', repetir: 'diario' }, '2026-12-14', '2026-12-20').length, 7);
  dEq(U.tkOcc({ tipo: 'responsabilidad', repetir: 'mensual:31' }, '2026-02-01', '2026-02-28'), ['2026-02-28']);
  assert.strictEqual(U.tkFreq(it[7]), 'domingo');
  const T = U.tkEquipo(it, ['Pedro'], '2026-12-20');
  assert.strictEqual(T.nLate, 1); assert.strictEqual(T.per[0].pend, 1); assert.strictEqual(T.per[0].late, 1);
  dEq(U.tkResGrupos(it, 'Jesús').semanal.map(t => t.id), ['8']);
});
test('round111: wiring — Tareas visible, new APIs routed, version bumped', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script/app.gs'), 'utf8');
  assert.ok(/const TAREAS_ON=true/.test(html));
  ['revisarTarea', 'editTarea', 'subTarea', 'checkResp'].forEach(f => { assert.ok(new RegExp(f + ': ' + f).test(app), f); assert.ok(new RegExp(f + ': 1').test(app), f + ' writer'); });
  assert.ok(/'Detalles', 'Subtareas', 'Aviso', 'Revisor', 'Origen', 'Revisión', 'Nota revisión', 'Auto', 'Foto'\]/.test(app));
  assert.ok(/const APP_VER='v(10[3-9]|1[1-9]\d)'/.test(html));
});
