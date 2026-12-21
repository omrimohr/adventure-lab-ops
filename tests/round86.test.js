// Round 86: puestos + jerarquía, tareas (periodos, vencidas, permisos), incidencias (permisos, sync FareHarbor idempotente), cola optimista, cableado.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test } = require('./lib');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), app = read('apps-script/app.gs');
const E = loadNew().ex;
const U = (r => r)(vm.runInNewContext(/\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html)[1] + '\n({subordinadosC,incPuedeC,incVeC,tareaConteos,tareaListas,tareaSub,incTitulo,incMeses,incGrupos,optApply,optMark,notifBuild,Q_LABEL})', {}));
const users = [
  { nombre: 'Omri', puesto: 'director', reporta: '', activo: true }, { nombre: 'Jesús', puesto: 'coordinador', reporta: 'Omri', activo: true },
  { nombre: 'Carlos Navarro', puesto: 'coordinador', reporta: 'Omri', activo: true }, { nombre: 'Angelica', puesto: 'asistente', reporta: 'Jesús', activo: true },
  { nombre: 'Pedro', puesto: 'asistente', reporta: 'Jesús', activo: true }];  // round 88: fixed hierarchy (every asistente is under every coordinador)
const NOW = Date.parse('2026-12-17T15:00:00Z'); // Thu 17 Dec 10:00 Cancún

test('round 86: hierarchy — director sees everyone, others their subtree (server and client agree)', () => {
  assert.deepStrictEqual(J(E.subordinados_(users, 'Omri').sort()), ['Angelica', 'Carlos Navarro', 'Jesús', 'Pedro']);
  assert.deepStrictEqual(J(E.subordinados_(users, 'Jesus').sort()), ['Angelica', 'Pedro']);
  assert.deepStrictEqual(J(E.subordinados_(users, 'Angelica')), []);
  assert.deepStrictEqual(J(U.subordinadosC(users, 'Jesús').sort()), ['Angelica', 'Pedro']);
  assert.strictEqual(U.subordinadosC(users, 'Omri').length, 4);
});
test('round 86: validateUser_ puesto / reporta (invalid puesto, inactive boss, cycle, self)', () => {
  const rows = users.map((u, i) => [u.nombre, '10' + (10 + i), i === 0 ? 'admin' : 'op', 'sí', u.puesto, u.reporta]);
  const actor = { nombre: 'Omri', rol: 'admin' };
  assert.throws(() => E.validateUser_({ nombre: 'Jesús', rol: 'op', activo: true, original: 'Jesús', puesto: 'rey' }, rows, actor));
  assert.throws(() => E.validateUser_({ nombre: 'Jesús', rol: 'op', activo: true, original: 'Jesús', reporta: 'Jesús' }, rows, actor));
  assert.throws(() => E.validateUser_({ nombre: 'Omri', rol: 'admin', activo: true, original: 'Omri', reporta: 'Angelica' }, rows, actor), 'cycle');
  const ok = E.validateUser_({ nombre: 'Pedro', rol: 'op', activo: true, original: 'Pedro', puesto: 'asistente', reporta: 'Carlos Navarro' }, rows, actor);
  assert.strictEqual(ok.puesto, 'asistente'); assert.strictEqual(ok.reporta, 'Carlos Navarro');
});
test('round 86: puesto migration plan — Omri director, Jesús / Carlos Navarro coordinador reporting to Omri, others untouched', () => {
  const rows = [['Omri', '0', 'admin', 'sí', '', ''], ['Jesus', '1', 'op', 'sí', '', ''], ['Carlos Navarro', '2', 'op', 'sí', '', ''], ['Ana', '3', 'op', 'sí', '', ''], ['Pedro', '4', 'op', 'sí', 'asistente', 'Jesus']];
  const p = J(E.planPuestosR86_(rows));
  assert.deepStrictEqual(p.map(x => [x.i, x.puesto, x.reporta]), [[0, 'director', ''], [1, 'coordinador', 'Omri'], [2, 'coordinador', 'Omri']]);
});
test('round 86: repetir / periods / due moments', () => {
  assert.deepStrictEqual(J(E.repetirParse_('semanal:domingo')), { k: 'semanal', dow: 6 });
  assert.strictEqual(E.repetirNorm_('diario'), 'diario'); assert.strictEqual(E.repetirNorm_('quincenal'), '');
  assert.deepStrictEqual(J(E.tareaPeriodo_('diario', NOW)), { periodo: '2026-12-17', dueDay: '2026-12-17' });
  const w = J(E.tareaPeriodo_('semanal:domingo', NOW)); assert.strictEqual(w.dueDay, '2026-12-20'); assert.strictEqual(w.periodo, '2026-12-14');
  const m = J(E.tareaPeriodo_('mensual:31', NOW)); assert.strictEqual(m.periodo, '2026-12'); assert.strictEqual(m.dueDay, '2026-12-31');
});
const row = (id, tipo, nom, per, vence, rep, hora, est) => [id, tipo, nom, per, 'Omri', new Date(NOW), vence, rep, hora, est || '', '', '', '', '', 'c-' + id];
test('round 86: vencidas — tarea past its date, responsabilidad past its due moment of the CURRENT period; done ones never', () => {
  const rows = [row('T1', 'tarea', 'Vieja', 'Jesús', '2026-12-15', '', '', 'pendiente'), row('T2', 'tarea', 'Futura', 'Jesús', '2026-12-18', '', '', 'pendiente'),
    row('R1', 'responsabilidad', 'Diario 8', 'Jesús', '', 'diario', '08:00'), row('R2', 'responsabilidad', 'Diario 21', 'Jesús', '', 'diario', '21:00'),
    row('R3', 'responsabilidad', 'Hecha', 'Jesús', '', 'diario', '08:00')];
  const hech = [['R3', '2026-12-17', new Date(NOW), 'Jesús', 'c', '', '']];
  const it = E.tareasItems_(rows, hech, NOW, []), g = id => it.find(x => x.id === id);
  assert.strictEqual(g('T1').vencida, true); assert.strictEqual(g('T2').vencida, false);
  assert.strictEqual(g('R1').vencida, true, 'due 08:00 passed'); assert.strictEqual(g('R2').vencida, false);
  assert.strictEqual(g('R3').done, true); assert.strictEqual(g('R3').vencida, false);
  const c = U.tareaConteos(J(it)).Jesús; assert.strictEqual(c.venc, 2); assert.strictEqual(c.rDone, 1); assert.strictEqual(c.rN, 3);
});
test('round 86: Inventario completo is auto-done by a count event in its window', () => {
  const rows = [row('INV', 'responsabilidad', 'Inventario completo', 'Jesús', '', 'semanal:domingo', '17:00')];
  const sun = Date.parse('2026-12-20T22:00:00Z'), NOWS = Date.parse('2026-12-20T23:30:00Z'); // Sun 20 Dec 17:00 / 18:30 Cancún
  const a = E.tareasItems_(rows, [], NOWS, [{ mot: 'Inventario completo', reg: new Date(sun), fecha: '2026-12-20', por: 'Jesús' }])[0];
  assert.strictEqual(a.done, true); assert.strictEqual(a.auto, true);
  assert.strictEqual(E.tareasItems_(rows, [], NOWS, [])[0].done, false);
});
test('round 86: validateTarea_ / tareaPuede_ permissions', () => {
  const act = { nombre: 'Jesús' };
  assert.strictEqual(E.validateTarea_({ tipo: 'tarea', nombre: 'x' }, users, act).persona, 'Jesús');
  assert.strictEqual(E.validateTarea_({ tipo: 'tarea', nombre: 'x', persona: 'Angelica' }, users, act).persona, 'Angelica');
  assert.throws(() => E.validateTarea_({ tipo: 'tarea', nombre: 'x', persona: 'Carlos Navarro' }, users, act), /equipo/);
  assert.strictEqual(E.validateTarea_({ tipo: 'tarea', nombre: 'x', persona: 'Pedro' }, users, { nombre: 'Omri' }).persona, 'Pedro');
  assert.throws(() => E.validateTarea_({ tipo: 'responsabilidad', nombre: 'x' }, users, act), /repite/);
  assert.throws(() => E.validateTarea_({ tipo: 'tarea', nombre: '' }, users, act));
  const t = { persona: 'Angelica', por: 'Jesús' };
  assert.ok(E.tareaPuede_(users, { nombre: 'Angelica' }, t, 'completar')); assert.ok(!E.tareaPuede_(users, { nombre: 'Angelica' }, t, 'anular'));
  assert.ok(E.tareaPuede_(users, { nombre: 'Omri' }, t, 'anular')); assert.ok(E.tareaPuede_(users, { nombre: 'Carlos Navarro' }, t, 'completar'), 'round 88: any coordinador is above every asistente');
});
test('round 86: incidencias — only director / comercial / coordinador create; administración reads; asistente nothing', () => {
  ['director', 'comercial', 'coordinador'].forEach(p => { assert.ok(E.incPuede_({ puesto: p })); assert.ok(U.incPuedeC(p)); });
  ['administracion', 'asistente', ''].forEach(p => { assert.ok(!E.incPuede_({ puesto: p })); assert.ok(!U.incPuedeC(p)); });
  assert.ok(E.incVe_({ puesto: 'administracion' })); assert.ok(!E.incVe_({ puesto: 'asistente' })); assert.ok(U.incVeC('administracion'));
});
test('round 86: FareHarbor incidents — idempotent by booking + field, text updates only while pending, never re-created once annulled', () => {
  const rowsBit = [['111', '2026-12-16', '09:00', 'Tour', '5001', 'x', 'Regreso', '2036485', 'Incidencia', 'Se perdió un remo', '', 'Regreso'], ['111', '2026-12-16', '09:00', 'Tour', '5001', 'x', 'Regreso', '2036485', 'Incidencia', 'Se perdió un remo', '', 'Regreso']];
  const M = { campos: {} }; // uso resolved through bitUso_
  const items = [{ ref: '5001|2036485', av: '111', fecha: '2026-12-16', item: 'Tour', texto: 'Se perdió un remo' }];
  const idn = (() => { let n = 0; return () => 'IN' + (++n); })();
  const p1 = J(E.incidenciasFhPlan_(items, [], 'now', idn)); assert.strictEqual(p1.add.length, 1); assert.strictEqual(p1.add[0][2], 'fareharbor'); assert.strictEqual(p1.add[0][8], 'FareHarbor'); assert.strictEqual(p1.add[0][7], '[]');
  const stored = p1.add[0];
  assert.deepStrictEqual(J(E.incidenciasFhPlan_(items, [stored], 'now', idn)), { add: [], upd: [] }, 'second run does nothing');
  const items2 = [Object.assign({}, items[0], { texto: 'Se perdieron dos remos' })];
  assert.strictEqual(J(E.incidenciasFhPlan_(items2, [stored], 'now', idn)).upd.length, 1);
  const res = stored.slice(); res[12] = 'resuelta'; assert.strictEqual(J(E.incidenciasFhPlan_(items2, [res], 'now', idn)).upd.length, 0, 'resolved untouched');
  const anu = stored.slice(); anu[15] = 'sí'; const pa = J(E.incidenciasFhPlan_(items2, [anu], 'now', idn)); assert.strictEqual(pa.add.length + pa.upd.length, 0, 'annulled never re-created');
  assert.ok(typeof E.incidenciasFhItems_ === 'function');
});
test('round 86: equipoAvisos_ — own overdue count; new FareHarbor incidents (no persons) for director / coordinador only', () => {
  const tareas = [{ vencida: true, persona: 'Jesús' }, { vencida: true, persona: 'Angelica' }, { vencida: false, persona: 'Jesús' }];
  const incs = [{ origen: 'fareharbor', estado: 'pendiente', personas: [], item: 'Tour', id: 'IN1' }, { origen: 'fareharbor', estado: 'pendiente', personas: ['Juan'], item: 'X', id: 'IN2' }];
  const a = J(E.equipoAvisos_({ nombre: 'Jesús', puesto: 'coordinador' }, tareas, incs));
  assert.deepStrictEqual(a.map(x => x.tipo), ['tareas', 'incidencia']); assert.strictEqual(a[0].texto, '1 pendiente atrasado'); assert.strictEqual(a[1].texto, 'Incidencia nueva: Tour');
  assert.deepStrictEqual(J(E.equipoAvisos_({ nombre: 'Angelica', puesto: 'asistente' }, tareas, incs)).map(x => x.tipo), ['tareas']);
});
test('round 86: client helpers — lists, subtitle, incident title, months and groups (por cobrar)', () => {
  const items = [{ persona: 'J', tipo: 'tarea', vencida: true, done: false }, { persona: 'J', tipo: 'responsabilidad', done: true }, { persona: 'J', tipo: 'tarea', done: false }];
  const L = U.tareaListas(items, 'J'); assert.strictEqual(L.venc.length, 1); assert.strictEqual(L.resp.length, 1); assert.strictEqual(L.tareas.length, 1);
  assert.strictEqual(U.tareaSub({ tipo: 'tarea', vence: '2026-12-18' }, '2026-12-17'), 'Vie 18 dic');
  assert.strictEqual(U.tareaSub({ tipo: 'responsabilidad', repetir: 'diario', done: true, doneAt: '2026-12-17 08:05' }, '2026-12-17'), 'Diario · hecha 08:05');
  assert.ok(U.incTitulo('x'.repeat(100) + ' fin').length <= 43);
  const incs = [{ fecha: '2026-12-16', personas: ['Juan'], costo: 450, cobrar: 'Juan' }, { fecha: '2026-12-10', personas: ['Juan', 'Pedro'], costo: 750, cobrar: 'Juan' }, { fecha: '2026-12-11', personas: [], costo: null, cobrar: '' }, { fecha: '2026-11-02', personas: ['Pedro'], costo: null, cobrar: '' }];
  assert.deepStrictEqual(J(U.incMeses(incs, '2026-12-17')), ['2026-12', '2026-11']);
  const g = U.incGrupos(incs, '2026-12'); assert.strictEqual(g[0].persona, 'Juan'); assert.strictEqual(g[0].cobrar, 1200); assert.strictEqual(g[g.length - 1].persona, ''); assert.strictEqual(g.find(x => x.persona === 'Pedro').cobrar, 0);
});
test('round 86: optApply — tareas and incidencias at once, idempotent, undo restores vencida, optMark flips label', () => {
  const ctx = { user: 'Omri', today: '2026-12-17', hm: '10:00' };
  const S = { moves: [], purchases: [], tareas: [{ id: 'T1', persona: 'Omri', tipo: 'tarea', vencida: true, done: false }], incs: [], deps: [{ id: '9', date: '2026-12-16', item: 'Tour' }] };
  const add = { id: 'q1', fn: 'addTarea', args: [{ tipo: 'tarea', nombre: 'Nueva', persona: 'Omri', vence: '2026-12-20' }] };
  U.optApply(S, add, ctx); U.optApply(S, add, ctx); assert.strictEqual(S.tareas.length, 2); assert.ok(S.tareas[1].pend);
  U.optApply(S, { id: 'q2', fn: 'completarTarea', args: [{ id: 'T1', hecho: true }] }, ctx); assert.ok(S.tareas[0].done); assert.strictEqual(S.tareas[0].vencida, false);
  U.optApply(S, { id: 'q3', fn: 'completarTarea', args: [{ id: 'T1', hecho: false }] }, ctx); assert.strictEqual(S.tareas[0].vencida, true);
  U.optApply(S, { id: 'q4', fn: 'anularTarea', args: ['T1', 'x'] }, ctx); assert.strictEqual(S.tareas.length, 1);
  const ai = { id: 'q5', fn: 'addIncidencia', args: [{ av: '9', texto: 'Remo roto', personas: ['Juan'] }] };
  U.optApply(S, ai, ctx); U.optApply(S, ai, ctx); assert.strictEqual(S.incs.length, 1); assert.strictEqual(S.incs[0].item, 'Tour'); assert.strictEqual(S.incs[0].fecha, '2026-12-16');
  const id = S.incs[0].id;
  U.optApply(S, { id: 'q6', fn: 'editIncidencia', args: [{ id, costo: '450', cobrar: 'Juan' }] }, ctx); assert.strictEqual(S.incs[0].costo, 450); assert.strictEqual(S.incs[0].cobrar, 'Juan');
  U.optApply(S, { id: 'q7', fn: 'resolverIncidencia', args: [id] }, ctx); assert.strictEqual(S.incs[0].estado, 'resuelta');
  S.incs[0].pend = 'guardando…'; U.optMark(S, { id: 'q5', fn: 'addIncidencia', fail: true, args: [] }); assert.strictEqual(S.incs[0].pend, 'no se guardó');
  U.optApply(S, { id: 'q8', fn: 'anularIncidencia', args: [id, 'm'] }, ctx); assert.strictEqual(S.incs.length, 0);
  ['addTarea', 'completarTarea', 'anularTarea', 'addIncidencia', 'editIncidencia', 'resolverIncidencia', 'anularIncidencia'].forEach(k => assert.ok(U.Q_LABEL[k], k));
});
test('round 86: bell — tareas and incidencia notifications route to their screens', () => {
  const n = U.notifBuild([{ tipo: 'tareas', texto: '2 tareas vencidas', rol: 'todos' }, { tipo: 'incidencia', texto: 'Incidencia nueva: Tour', rol: 'todos', iid: 'IN1' }], [], 'op', []);
  assert.deepStrictEqual(J(n.map(x => x.go)), [{ t: 'tareas' }, { t: 'inc', id: 'IN1' }]);
});
test('round 86: wiring — five tabs with badge, Más groups, general triangle, departure group, writers, version', () => {
  assert.ok(/\['tareas','Tareas'/.test(html) && /grid-auto-flow:column/.test(html));
  ['Activos y mantenimiento', 'Equipo', 'Revisión', 'Configuración'].forEach(g => assert.ok(html.indexOf("grp('" + g + "'") >= 0, g));
  assert.ok(/data-incgen/.test(html) && /incPuede\(\)\?`<div class="group">[^`]*data-incgen/.test(html) && /h\+=incGroupDep\(d\)/.test(html));
  assert.ok(!/Abiertas/.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), 'never "Abiertas"');
  assert.ok(/ACT_WRITERS_ = \{ addTarea: 1[^}]*addIncidencia: 1/.test(app));
  ['addTarea', 'completarTarea', 'anularTarea', 'addIncidencia', 'editIncidencia', 'resolverIncidencia', 'anularIncidencia'].forEach(k => assert.ok(new RegExp(k + ':').test(app) || new RegExp("'" + k + "'").test(app) || new RegExp('\\b' + k + '\\b').test(app), k));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(/^v\d+$/.test(v)); assert.ok(sw.indexOf("'al-ops-" + v + "'") >= 0);
  assert.ok(!/Edder/.test(read('tests/demo-stub.js')));
});
