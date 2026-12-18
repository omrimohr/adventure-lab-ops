// Round 98: rate alert cleared by a manual pago adjustment for that person; stock low list in the Avisos style
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const m = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html);
const ctx = {}; vm.createContext(ctx); vm.runInContext(m[1] + '\n;this.crewAlert=crewAlert;this.depAlertN=depAlertN;', ctx);
const E = loadNew().ex;
const crew = { n: 'Luis Navarro', r: 'Instructor líder', alert: 'Sin tarifa para Instructor Lider / kayak' };
const base = { id: '1', date: '2026-12-10', time: '09:00', item: 'Kayak', bookings: [{}], crew: [crew], aj: [], alerts: '', bitacora: 'No aplica', bb: [] };
test('round 98: rate alert stays without an adjustment, goes away with a pago adjustment for that person (client = server)', () => {
  assert.strictEqual(ctx.crewAlert(crew, base), crew.alert);
  assert.strictEqual(E.crewAlert_(crew, base), crew.alert);
  const d = Object.assign({}, base, { aj: [{ tipo: 'pago', persona: 'luis navarro ', concepto: 'Otro', monto: 400 }] });
  assert.strictEqual(ctx.crewAlert(crew, d), '');
  assert.strictEqual(E.crewAlert_(crew, d), '');
  assert.ok(!E.depAvisos_(d, '2026-12-11 00:00').some(x => /tarifa/i.test(x)));
  const other = Object.assign({}, base, { aj: [{ tipo: 'pago', persona: 'Otra persona', monto: 400 }] });
  assert.strictEqual(E.crewAlert_(crew, other), crew.alert, 'another person does not clear it');
  const costo = Object.assign({}, base, { aj: [{ tipo: 'costo', persona: 'Luis Navarro', monto: 400 }] });
  assert.strictEqual(E.crewAlert_(crew, costo), crew.alert, 'a costo adjustment does not clear it');
  const mixed = { n: 'Luis Navarro', r: 'x', alert: 'Sin tarifa para A / b | Otra cosa' };
  assert.strictEqual(E.crewAlert_(mixed, d), 'Otra cosa', 'non-rate alerts stay');
});
test('round 98: stock low list uses the Avisos group style', () => {
  assert.ok(/function stockLowBox\(\)\{const a=stkA\(\);if\(!a\.length\)return '';return `<div class="group">\$\{gh\('alert','Avisos'\)\}/.test(html));
  assert.ok(/class="cell w-orange" data-item=/.test(html));
});
