// Round 116: the responsable edits his own pendiente (name, details, subtasks, date), undo after done, no repaint on same data.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script/app.gs'), 'utf8');
const E = loadNew().ex;
const users = [{ nombre: 'Omri', puesto: 'director', activo: true }, { nombre: 'Jesus', puesto: 'coordinador', activo: true }];
const t = { persona: 'Jesus', por: 'Omri', revisor: 'Omri' };
test('round116: tareaPuede_ — responsable may complete/edit but not the boss fields; creator may all', () => {
  assert.strictEqual(E.tareaPuede_(users, { nombre: 'Jesus' }, t, 'completar'), true);
  assert.strictEqual(E.tareaPuede_(users, { nombre: 'Jesus' }, t, 'jefe'), false);
  assert.strictEqual(E.tareaPuede_(users, { nombre: 'Jesus' }, t, 'anular'), false);
  assert.strictEqual(E.tareaPuede_(users, { nombre: 'Omri' }, t, 'jefe'), true);
});
test('round116: editTarea gate and stripped fields; client wiring', () => {
  assert.ok(/tareaPuede_\(users, u, x\.t, 'completar'\)\) throw new Error\('No puedes cambiar esta tarea'\)/.test(app));
  assert.ok(/'jefe'\)\) \{ p = Object\.assign\(\{\}, p\); \['persona', 'aviso', 'revisor', 'repetir'/.test(app));
  assert.ok(/if\(acc==='jefe'\)return cr\|\|above;/.test(html));
  assert.ok(/else if\(canC&&t\.done\)h\+=/.test(html), 'Deshacer also when aprobada');
  assert.ok(/label:'Deshacer',fn:/.test(html), 'undo toast');
  assert.ok(/render\(true\);window\.scrollTo/.test(html) && /same&&html===lastHtml/.test(html), 'background refresh skips identical repaint');
  const v = /APP_VER='(v\d+)'/.exec(html)[1], sw = fs.readFileSync(path.join(__dirname, '..', 'docs/sw.js'), 'utf8');
  assert.ok(sw.includes("'al-ops-" + v + "'"));
});
