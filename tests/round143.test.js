// Round 143: names by sound, hour meter without decimal point, count draft kept on the phone
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test, loadNew, J } = require('./lib');
const E = loadNew().ex, html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const L = 'Luis Navarro', JH = 'Jesús Hernández', D = 'Daniel Chuc', crew = [L, JH, D], ap = E.rvApodoMap_(E.rvSeedApodos_(crew));
const P = (t, cerca, au) => J(E.rvPersonas_(t, ap, crew, null, cerca || [], au || ''));
test('round143: same sound = the person when they worked those days, asked otherwise', () => {
  assert.deepStrictEqual(P('Jesus and Louis tour', [L]), { personas: [JH, L], dudas: [] });
  assert.deepStrictEqual(P('Jesus and Louis tour'), { personas: [JH], dudas: [{ palabra: 'Louis', sugerido: L }] });
  ['Luiz', 'Luís'].forEach(w => assert.deepStrictEqual(P('Thanks ' + w, crew).personas, [L], w));
  ['Jezus', 'Hesus', 'Yesus'].forEach(w => assert.deepStrictEqual(P('Thanks ' + w, crew).personas, [JH], w));
  assert.deepStrictEqual(P('Danny was great', crew).personas, [D]);
});
test('round143: other people are asked or ignored, never counted', () => {
  assert.deepStrictEqual(P('Louise loved it', crew).personas, []);
  assert.deepStrictEqual(P('Thanks Lewis', crew), { personas: [], dudas: [{ palabra: 'Lewis', sugerido: L }] });
  assert.deepStrictEqual(P('Louis here, great tour', crew, 'Louis B'), { personas: [], dudas: [] }, 'the author');
  assert.deepStrictEqual(P('Gracias Matias y Victor', crew), { personas: [], dudas: [] });
});
const X = l => { E.horometroPunto_(l); return l.map(d => d.lects[0]).map(x => [x.s, x.r, x.h, !!x.pt]); }, Z = (t, b, s, r, dur) => ({ av: 'a' + t, t, dur, lects: [{ barco: b, s, r, h: 0 }] });
test('round143: El Rey 22-24 Dec is read as tenths; La Flaca is not touched', () => {
  assert.deepStrictEqual(X([Z(1, 'El Rey', 1381, 1397, 3), Z(2, 'El Rey', 1397, 1416, 3), Z(3, 'Rey', 1418, 1460, 8), Z(4, 'Rey', 1462, null, 3)]),
    [[138.1, 139.7, 1.6, true], [139.7, 141.6, 1.9, true], [141.8, 146, 4.2, true], [146.2, null, null, true]]);
  assert.deepStrictEqual(X([Z(1, 'La Flaca', 2277.3, 2296.3, 3), Z(2, 'La Flaca', 2302.6, 2320.2, 2)]).map(x => x[3]), [false, false]);
  assert.deepStrictEqual(X([Z(1, 'Tiamat', 535, 537, 3)])[0], [535, 537, 0, false], 'a real whole number stays');
});
test('round143: «Rey» = El Rey; «no» = no hour meter', () => {
  assert.strictEqual(E.gasBarco_('Rey').barco, 'El Rey');
  ['no', 'No aplicab', 'n/a', 'NA', 'externo'].forEach(v => assert.ok(E.hmNA_(v), v)); assert.ok(!E.hmNA_('norte')); assert.ok(!E.hmNA_(''));
});
test('round143: client keeps a half-done count and never reloads over a form', () => {
  assert.ok(/draftSet\('conteo',counts\)/.test(html) && /draftGet\('barco:'\+id\)/.test(html));
  assert.ok(/controllerchange'[\s\S]{0,260}querySelector\('\.scrim'\)/.test(html));
});
