// Round 18: compact Eventuales header (pill + Periodo sheet + one-line summary).
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const m = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html);
const U = vm.runInNewContext(m[1] + '\n({evMode,evPayLine,dbPresets,dbPresetOn,evSummary,addD,isMonthRange,EV_INFO})', {});
const rng = (a, b) => ({ desde: a, hasta: b });
const fm = n => '$' + n.toLocaleString('en-US');

test('round 18: evMode', () => {
  assert.strictEqual(U.evMode(null), 'week');
  assert.strictEqual(U.evMode(rng('2026-11-01', '2026-11-30')), 'month');
  assert.strictEqual(U.evMode(rng('2026-11-01', '2026-11-29')), 'custom');
});
test('round 18: pay line under the week', () => {
  assert.strictEqual(U.evPayLine('2026-11-26'), 'Pago jue 3 dic');
  assert.strictEqual(U.evPayLine('2026-11-23'), 'Pago lun 30 nov');
});
test('round 18 (round 94: unified sheet): period presets and the current one highlighted', () => {
  const t = '2026-11-26', d = 'jueves';
  const o = (evp, ws, keys) => {   // which preset of the range sheet is highlighted for the shown period
    const st = evp ? { a: evp.desde, b: evp.hasta } : { a: ws, b: U.addD(ws, 6) };
    return Array.from(U.dbPresets('range', t, d, keys || ['sem', 'sempas', 'mes', 'mespas'])).map(p => p.k + (U.dbPresetOn('range', p, st) ? '*' : ''));
  };
  assert.deepStrictEqual(o(null, '2026-11-26'), ['sem*', 'sempas', 'mes', 'mespas']);
  assert.deepStrictEqual(o(null, '2026-11-19'), ['sem', 'sempas*', 'mes', 'mespas']);
  assert.deepStrictEqual(o(rng('2026-11-01', '2026-11-30'), '2026-11-26'), ['sem', 'sempas', 'mes*', 'mespas']);
  assert.deepStrictEqual(o(rng('2026-10-01', '2026-10-31'), '2026-11-26'), ['sem', 'sempas', 'mes', 'mespas*']);
  assert.deepStrictEqual(o(rng('2026-11-01', '2026-11-15'), '2026-11-26'), ['sem', 'sempas', 'mes', 'mespas'], 'custom range: nothing highlighted');
  assert.deepStrictEqual(o(null, '2026-11-12'), ['sem', 'sempas', 'mes', 'mespas'], 'older week: nothing highlighted');
  assert.deepStrictEqual(Array.from(U.dbPresets('week', t, d, ['sem', 'sempas'])).map(p => p.l), ['Esta semana', 'Semana pasada'], 'no pagar permission: weeks only');
  assert.deepStrictEqual(Array.from(U.dbPresets('range', t, d, ['sem', 'sempas', 'mes', 'mespas'])).map(p => p.l), ['Esta sem.', 'Sem. pasada', 'Este mes', 'Mes pasado']);
});
test('round 18: one-line summary text', () => {
  const w = U.evSummary('week', { tot: 8650, n: 9, paid: 0 });
  assert.strictEqual(w.big, 8650); assert.deepStrictEqual(Array.from(w.rest).map(r => r.t), ['a pagar', '9 personas', '0 pagados']);
  assert.deepStrictEqual(Array.from(U.evSummary('week', { tot: 1, n: 1, paid: 1 }).rest).map(r => r.t), ['a pagar', '1 persona', '1 pagado']);
  const p = U.evSummary('range', { ganado: 44050, pagado: 43750, pendiente: 300, fmt: fm });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(p.rest)), [{ t: 'ganado' }, { t: 'pagado $43,750' }, { t: 'pendiente $300', c: 'evw' }]);
  const z = U.evSummary('range', { ganado: 100, pagado: 100, pendiente: 0, fmt: fm });
  assert.strictEqual(z.rest[2].c, undefined);
  const n = U.evSummary('range', { ganado: 100, pagado: 150, pendiente: -50, fmt: fm });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(n.rest[2])), { t: 'pagado de más $50', c: 'evm' });
});
test('round 18: old header pieces are gone, new ones wired', () => {
  const c = html.replace(/\/\/[^\n]*/g, '');
  assert.ok(!/Semana de \$\{payDayName/.test(c) && !/Total a pagar/.test(c) && !/function evChips/.test(c) && !/data-evcal/.test(c));
  assert.ok(!/Incluye los días completos\. Lo pagado/.test(c), 'explanation paragraph removed');
  ['dbBar(\'ev\'', 'function evApply', 'data-evinfo', "svgI('down'", "svgI('info'"].forEach(k => assert.ok(c.indexOf(k) >= 0, k));
  assert.ok(/EV_INFO/.test(c) && U.EV_INFO.indexOf('pagado de más') >= 0);
});
test('round 18: APP_VER = sw.js CACHE suffix (bumped together each round; current value checked in round20.test.js)', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8').indexOf("const CACHE = 'al-ops-" + v + "'") >= 0);
});
