// Round 121: numbers on the Tareas tabs = today + late only, mine (or also the team's when shown).
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const U = vm.runInNewContext(/\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html)[1] + '\n({tkNums})', {});
const T = '2026-12-22', P = (persona, vence, o) => Object.assign({ tipo: 'tarea', nombre: 'x', persona, vence }, o), R = (persona, repetir, due, o) => Object.assign({ tipo: 'responsabilidad', nombre: 'r', persona, repetir, due }, o);
const items = [P('Omri', T), P('Omri', '2026-12-20'), P('Omri', '2026-12-25'), P('Omri', ''), P('Omri', T, { done: true }), P('Jesus', T), P('Jesus', '2026-12-21', { done: true, rev: 'revisar', revisor: 'Omri' }),
  R('Omri', 'diario', T + 'T21:00'), R('Omri', 'diario', T + 'T09:00', { vencida: true }), R('Omri', 'semanal:domingo', '2026-12-27T17:00'), R('Omri', 'diario', T + 'T08:00', { done: true }), R('Jesus', 'diario', T + 'T21:00')];
const J = x => JSON.parse(JSON.stringify(x));
test('round121: tab numbers count only today and late', () => {
  assert.deepStrictEqual(J(U.tkNums(items, 'Omri', T, [], t => t.done)), { pen: { hoy: 1, late: 1 }, res: { hoy: 1, late: 1 } });
  assert.deepStrictEqual(J(U.tkNums(items, 'Omri', T, ['Jesus'], t => t.done)), { pen: { hoy: 2, late: 1 }, res: { hoy: 2, late: 1 } });
  assert.ok(!/tkPendCount/.test(html));
});
