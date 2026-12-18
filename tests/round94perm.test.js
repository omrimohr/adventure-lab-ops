// Round 94: permisos por puesto (Director · Administración · Comercial · Coordinador · Asistente)
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
const E = loadNew().ex;
// client helpers (const lines outside the PURE block, run in a sandbox)
const cl = /const PERMS=[^\n]*\n/.exec(html)[0] + /const permCount=[^\n]*\nconst permGente=[^\n]*\nconst permKey=[^\n]*\n/.exec(html)[0];
const C = vm.runInNewContext(cl + '\n({PERMS,permCount,permGente,permKey})', {});

function env(rows) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe);
  if (rows) { const sh = ss.insertSheet('Permisos'); sh.getRange(1, 1, rows.length, rows[0].length).setValues(rows); }
  return { ss, fe, G, sh: () => ss.getSheetByName('Permisos') };
}
const OLD = [['Permiso', 'Descripción', 'admin', 'op'], ['compras', 'Agregar compras', 'sí', 'sí'], ['pagar', 'Pagar eventuales', 'sí', 'no'], ['config', 'Configuración', 'sí', 'no'], ['activos', 'Activos', 'sí', 'sí']];
const body = sh => sh._d.rows.slice(1).filter(r => r.some(v => v !== ''));

test('round 94: PERM_HEADERS = old 4 + 5 puesto columns at the END; seed rows are full width', () => {
  assert.deepStrictEqual(J(E.PERM_HEADERS), ['Permiso', 'Descripción', 'admin', 'op', 'Director', 'Administración', 'Comercial', 'Coordinador', 'Asistente']);
  E.PERM_SEED.forEach(r => assert.strictEqual(r.length, 9));
  assert.deepStrictEqual(J(E.permRow_(['x', 'd', 'sí', 'no'])), ['x', 'd', 'sí', 'no', 'sí', 'sí', 'sí', 'no', 'no']);
});
test('round 94: permsFromRows_ returns the 7 groups; empty puesto cell follows its old group; admin / director keep config', () => {
  const p = J(E.permsFromRows_([['compras', '', 'sí', 'no', '', '', '', 'sí', 'no'], ['pagar', '', 'no', 'sí', 'no', 'sí', '', '', ''], ['config', '', 'no', 'no', 'no', 'no', 'no', 'no', 'no']]));
  assert.deepStrictEqual(Object.keys(p).sort(), ['administracion', 'admin', 'asistente', 'comercial', 'coordinador', 'director', 'op'].sort());
  assert.strictEqual(p.director.compras, true, 'empty Director cell follows admin (sí)'); assert.strictEqual(p.coordinador.compras, true); assert.strictEqual(p.asistente.compras, false); assert.strictEqual(p.director.pagar, false, 'explicit no wins');
});
test('round 94: empty puesto cell = old group (admin for director / administración / comercial, op for coordinador / asistente)', () => {
  const p = J(E.permsFromRows_([['a', '', 'sí', 'no'], ['b', '', 'no', 'sí']]));
  assert.deepStrictEqual([p.director.a, p.administracion.a, p.comercial.a, p.coordinador.a, p.asistente.a], [true, true, true, false, false]);
  assert.deepStrictEqual([p.director.b, p.comercial.b, p.coordinador.b, p.asistente.b], [false, false, true, true]);
});
test('round 94: explicit puesto cells win over the group column', () => {
  const p = J(E.permsFromRows_([['pagar', '', 'sí', 'no', 'sí', 'no', 'sí', 'sí', 'no']]));
  assert.deepStrictEqual([p.director.pagar, p.administracion.pagar, p.comercial.pagar, p.coordinador.pagar, p.asistente.pagar], [true, false, true, true, false]);
});
test('round 94: permOk_ — a user with a puesto uses that column; without puesto falls back to rol; plain rol string still works', () => {
  const perms = J(E.permsFromRows_([['pagar', '', 'sí', 'no', 'sí', 'no', 'sí', 'sí', 'no'], ['config', '', 'sí', 'no', 'sí', 'no', 'no', 'no', 'no']]));
  assert.strictEqual(E.permOk_(perms, { rol: 'admin', puesto: 'administracion' }, 'pagar'), false, 'admin rol but the Administración column says no');
  assert.strictEqual(E.permOk_(perms, { rol: 'op', puesto: 'coordinador' }, 'pagar'), true, 'op rol but the Coordinador column says sí');
  assert.strictEqual(E.permOk_(perms, { rol: 'admin', puesto: '' }, 'pagar'), true, 'no puesto: rol admin column');
  assert.strictEqual(E.permOk_(perms, { rol: 'op', puesto: '' }, 'pagar'), false);
  assert.strictEqual(E.permOk_(perms, 'admin', 'pagar'), true); assert.strictEqual(E.permOk_(perms, 'op', 'pagar'), false);
  assert.strictEqual(E.permOk_(perms, { rol: 'admin', puesto: 'comercial' }, 'config'), false, 'comercial has config = no');
});
test('round 94: director always keeps config (even when the cell says no); legacy admin too', () => {
  const perms = J(E.permsFromRows_([['config', '', 'no', 'no', 'no', 'no', 'no', 'no', 'no']]));
  assert.strictEqual(E.permOk_(perms, { rol: 'admin', puesto: 'director' }, 'config'), true);
  assert.strictEqual(perms.director.config, true); assert.strictEqual(E.permOk_(perms, { rol: 'admin', puesto: '' }, 'config'), true);
});
test('round 94: planPermisosR94_ fills only EMPTY puesto cells from the old group column', () => {
  const rows = [['compras', '', 'sí', 'no', 'no', '', '', '', 'sí'], ['', '', '', '']];
  const plan = J(E.planPermisosR94_(rows));
  assert.deepStrictEqual(plan.map(x => [x.i, x.c, x.v]), [[0, 5, 'sí'], [0, 6, 'sí'], [0, 7, 'no']], 'Director (no) and Asistente (sí) are kept; blank row ignored');
});
test('round 94: migration — old sheet gets headers + cells, idempotent, never overwrites, admin / op untouched', () => {
  const e = env(OLD);
  assert.deepStrictEqual(J(e.G.ex.migratePermisosR94_(e.ss)), { set: 20 });
  const sh = e.sh(); assert.deepStrictEqual(J(sh._d.rows[0].slice(0, 9)), J(E.PERM_HEADERS));
  const b = body(sh); assert.deepStrictEqual(b.find(r => r[0] === 'pagar'), ['pagar', 'Pagar eventuales', 'sí', 'no', 'sí', 'sí', 'sí', 'no', 'no']);
  assert.deepStrictEqual(b.find(r => r[0] === 'compras').slice(2, 4), ['sí', 'sí']);
  assert.deepStrictEqual(J(e.G.ex.migratePermisosR94_(e.ss)), { skipped: true }, 'guard');
  // a changed cell survives a forced second run (guard removed): only empty cells are ever written
  sh.getRange(3, 5).setValue('no'); delete e.fe.props.MIG_R94_PERM;
  assert.deepStrictEqual(J(e.G.ex.migratePermisosR94_(e.ss)), { set: 0 });
  assert.strictEqual(body(e.sh()).find(r => r[0] === 'pagar')[4], 'no');
});
test('round 94: loadPerms_ on an old sheet adds the headers and reads empty cells as the old group (works before the migration)', () => {
  const e = env(OLD); const p = J(e.G.ex.loadPerms_(e.ss));
  assert.strictEqual(e.sh()._d.rows[0][4], 'Director');
  assert.strictEqual(p.coordinador.pagar, false); assert.strictEqual(p.director.pagar, true); assert.strictEqual(p.asistente.compras, true);
  assert.ok(p.director.comida !== undefined, 'missing seed permissions (comida, ajustes, inventario…) are appended with all 9 columns');
  assert.ok(body(e.sh()).every(r => r.length >= 9));
});
test('round 94: new sheet is seeded with the 5 columns', () => {
  const e = env(); const p = J(e.G.ex.loadPerms_(e.ss));
  assert.strictEqual(e.sh()._d.rows[0][8], 'Asistente'); assert.strictEqual(p.asistente.pagar, false); assert.strictEqual(p.director.pagar, true);
  assert.deepStrictEqual(J(e.G.ex.migratePermisosR94_(e.ss)), { set: 0 });
});
test('round 94: savePerm accepts the 5 puestos (own column), still admin / op, rejects others and Director config; needs the config permission', () => {
  const e = env(); e.G.ex.loadPerms_(e.ss);
  const col = r => body(e.sh()).find(x => x[0] === 'pagar')[r];
  assert.deepStrictEqual(J(e.G.ex.savePerm('0000', 'coordinador', 'pagar', true)), { ok: true }); assert.strictEqual(col(7), 'sí'); assert.strictEqual(col(3), 'no', 'op column untouched');
  e.G.ex.savePerm('0000', 'asistente', 'pagar', false); e.G.ex.savePerm('0000', 'comercial', 'pagar', false); assert.strictEqual(col(6), 'no'); assert.strictEqual(col(4), 'sí', 'director untouched');
  e.G.ex.savePerm('0000', 'op', 'pagar', true); assert.strictEqual(col(3), 'sí');
  assert.throws(() => e.G.ex.savePerm('0000', 'director', 'config', false), /Director siempre/);
  assert.throws(() => e.G.ex.savePerm('0000', 'jefe', 'pagar', true), /Rol inválido/);
  assert.throws(() => e.G.ex.savePerm('0000', 'coordinador', 'nada', true), /Permiso desconocido/);
  assert.throws(() => e.G.ex.savePerm('9999', 'coordinador', 'pagar', true), /PIN incorrecto/);
});
test('round 94: login returns the puesto', () => {
  const e = env(); const r = J(e.G.ex.login('0000')); assert.strictEqual(r.ok, true); assert.ok('puesto' in r); assert.ok(r.perms.director && r.perms.asistente);
});
test('round 94 client: count only counts the PERMS list (no "10 de 7")', () => {
  const perms = { director: { compras: true, revisar: true, pagar: true, inventario: true, ajuste: true, editar: true, comida: true, ajustes: true, activos: true, config: true, obsoleta: true, otra: true } };
  assert.strictEqual(C.PERMS.length, 10);
  assert.strictEqual(C.permCount(perms, 'director'), 10); assert.ok(C.permCount(perms, 'director') <= C.PERMS.length);
  assert.strictEqual(C.permCount(perms, 'nadie'), 0); assert.strictEqual(C.permCount(null, 'x'), 0);
});
test('round 94 client: people line, permKey (puesto column else rol), wiring', () => {
  const eq = [{ nombre: 'Omri', puesto: 'director' }, { nombre: 'Jesús', puesto: 'coordinador' }, { nombre: 'Carlos Navarro', puesto: 'coordinador' }];
  assert.strictEqual(C.permGente(eq, 'director'), 'Omri'); assert.strictEqual(C.permGente(eq, 'coordinador'), 'Jesús · Carlos Navarro'); assert.strictEqual(C.permGente(eq, 'asistente'), 'Nadie todavía');
  assert.strictEqual(C.permKey({ director: {}, admin: {} }, 'director', 'admin'), 'director'); assert.strictEqual(C.permKey({ admin: {} }, '', 'admin'), 'admin'); assert.strictEqual(C.permKey({ admin: {} }, 'comercial', 'admin'), 'admin');
  assert.ok(/data-roleview/.test(html) && /ROLES=\[\['director','Director'\],\['administracion','Administración'\],\['comercial','Comercial'\],\['coordinador','Coordinador'\],\['asistente','Asistente'\]\]/.test(html));
  assert.ok(/const can=k=>\{const pk=permKey\(S\.perms,S\.puesto,S\.role\)/.test(html) && !/ROLES_SUB/.test(html) && /data-view="usuarios"/.test(html));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.strictEqual(v, 'v85'); assert.ok(sw.indexOf("const CACHE = 'al-ops-v85'") >= 0);
});
test('round 94: wiring — migration from rebuildPrep_, callers pass the user, getData perms stay in the shared (DATA_VER) part', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8'), app = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8');
  assert.ok(/migratePermisosR94_\(ss\)/.test(code)); assert.ok(!/permOk_\([^)]*u\.rol/.test(app));
  assert.ok(/const perms = T\('perms', \(\) => loadPerms_\(ss\)\)/.test(app));
});
