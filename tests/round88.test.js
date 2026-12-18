// Round 88: autorizar ajuste, costo obligatorio del correctivo, incidencia -> correctivo, ingreso neto por barco, roles (un solo Rol), tarea simple.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test } = require('./lib');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js');
const E = loadNew().ex;
const U = vm.runInNewContext(/\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html)[1] + '\n({subordinadosC,tareaCuando})', {});

test('round 88: authorize sheet data (producto, cantidad, valor = qty x costo, motivo, nota, pedido por) + short bell text', () => {
  const r = J(E.ajncSolicitudes_([{ k: 'k1', aj: true, nc: 'solicitado', i: 'cer', q: -60, mot: 'Merma', nota: 'Se rompió una caja', por: 'Jesús', d: '2026-12-12' }], [{ id: 'cer', name: 'Cerveza', units: 'latas', price: 17.5 }]));
  assert.strictEqual(r[0].texto, 'Autorizar ajuste: Cerveza \u221260');
  assert.deepStrictEqual([r[0].nombre, r[0].q, r[0].units, r[0].valor, r[0].mot, r[0].nota, r[0].por, r[0].d], ['Cerveza', -60, 'latas', 1050, 'Merma', 'Se rompió una caja', 'Jesús', '2026-12-12']);
});
test('round 88: correctivo requires a cost (except the one auto-created by an incident)', () => {
  assert.throws(() => E.normCorrectivo_({ activoId: 'A1', texto: 'Falla', desde: '2026-12-10' }, '2026-12-17'), /Falta el costo/);
  assert.throws(() => E.normCorrectivo_({ activoId: 'A1', texto: 'Falla', desde: '2026-12-10', costo: '0' }, '2026-12-17'), /Falta el costo/);
  const ok = E.normCorrectivo_({ activoId: 'A1', texto: 'Falla', desde: '2026-12-10', costo: '800' }, '2026-12-17');
  assert.strictEqual(Number(ok.costo), 800);
  const sin = E.normCorrectivo_({ activoId: 'A1', texto: 'Falla', desde: '2026-12-10' }, '2026-12-17', { sinCosto: true });
  assert.ok(sin.costo === '' || sin.costo === null || sin.costo === undefined || sin.costo === 0);
});
test('round 88: boat net income = last 12 months, split among distinct boats of the departure (equal when no pax counts; by people since round 89)', () => {
  const assets = [{ id: 'H', nombre: 'Huracán', tipo: 'catamaran', barco: 'Huracán' }, { id: 'B', nombre: 'Barracuda', tipo: 'catamaran', barco: 'Barracuda' }, { id: 'M', nombre: 'Moto', tipo: 'moto' }];
  const deps = [{ fecha: '2026-12-01', neto: 1000, names: ['Catamarán _ Huracán'] }, { fecha: '2026-12-02', neto: 1000, names: ['Huracán', 'Barracuda'] }, { fecha: '2025-12-10', neto: 500, names: ['Huracán'] }, { fecha: '2026-12-03', neto: 700, names: ['Otro'] }];
  const r = J(E.boatIngreso_(assets, deps, '2026-12-17'));
  assert.strictEqual(r.H, 1500); assert.strictEqual(r.B, 500); assert.ok(!r.M);
});
test('round 88: roles = one field (puesto) with derived permissions and fixed hierarchy', () => {
  assert.deepStrictEqual(['director', 'administracion', 'comercial', 'coordinador', 'asistente'].map(p => E.rolDePuesto_(p)), ['admin', 'admin', 'admin', 'op', 'op']);
  assert.strictEqual(E.rolEfectivo_('op', 'administracion'), 'admin');
  const us = [{ nombre: 'Omri', puesto: 'director', activo: true }, { nombre: 'Jesús', puesto: 'coordinador', activo: true }, { nombre: 'Ana', puesto: 'asistente', activo: true }, { nombre: 'Lu', puesto: 'comercial', activo: true }];
  assert.deepStrictEqual(J(E.subordinados_(us, 'Jesús')), ['Ana']); assert.deepStrictEqual(J(E.subordinados_(us, 'Lu')), []); assert.strictEqual(E.subordinados_(us, 'Omri').length, 3);
  assert.deepStrictEqual(J(U.subordinadosC(us, 'Jesús')), ['Ana']);
});
test('round 88: roles migration plan (Omri director, Jesús / Carlos coordinador, admin -> administración, op -> coordinador)', () => {
  const rows = [['Omri', '0000', 'admin', 'sí', '', ''], ['Jesús', '1', 'op', 'sí', 'coordinador', 'Omri'], ['Carlos Navarro', '2', 'admin', 'sí', '', ''], ['Marta', '3', 'admin', 'sí', '', ''], ['Pedro', '4', 'op', 'sí', 'asistente', 'Jesús'], ['Raul', '5', 'op', 'sí', '', '']];
  const m = {}; J(E.planRolesR88_(rows)).forEach(x => { m[rows[x.i][0]] = x.puesto; });
  assert.deepStrictEqual(m, { Omri: 'director', 'Carlos Navarro': 'coordinador', Marta: 'administracion', Raul: 'coordinador' });
});
test('round 88: only director / coordinador create responsabilidades', () => {
  const us = [{ nombre: 'Omri', puesto: 'director', activo: true }, { nombre: 'Ana', puesto: 'asistente', activo: true }];
  assert.throws(() => E.validateTarea_({ tipo: 'responsabilidad', nombre: 'Limpiar', persona: 'Ana', repetir: 'diario' }, us, { nombre: 'Ana', rol: 'op', puesto: 'asistente' }), /director o coordinador/);
});
test('round 88: tarea "Cuándo" chips', () => {
  assert.strictEqual(U.tareaCuando('hoy', '2026-12-17', ''), '2026-12-17'); assert.strictEqual(U.tareaCuando('manana', '2026-12-17', ''), '2026-12-18');
  assert.strictEqual(U.tareaCuando('fecha', '2026-12-17', '2026-12-30'), '2026-12-30');
});
test('round 88: wiring (no resolver pill / button, single Rol, Mantenimiento correctivo, versions)', () => {
  assert.ok(!/Marcar resuelta|data-incres/.test(html)); assert.ok(!/Reportar correctivo/.test(html));
  assert.ok(/Autorizar ajuste/.test(html) && /Mantenimiento correctivo/.test(html) && /Se dañó el barco/.test(html) && /Es una responsabilidad que se repite/.test(html));
  const v = /APP_VER\s*=\s*'(v\d+)'/.exec(html)[1]; assert.ok(sw.includes("al-ops-" + v));
});
