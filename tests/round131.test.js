// Round 131: hour meter warnings (gap, more hours than the tour), booking channel, fixed pax
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test, loadGs, J } = require('./lib');
const rd = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), E = loadGs([rd('apps-script/Code.gs'), rd('apps-script/app.gs')]).ctx, html = rd('docs/index.html');
const D = (av, t, s, r, dur, b) => ({ av, t, dur, lects: [{ barco: b || 'El Rey', s, r }] }), X = l => J(E.horometroCruce_(l));
test('gap: starts above the last regreso; small steps are fine', () => {
  assert.deepStrictEqual(X([D('a', 1, 97, 100, 4), D('b', 2, 101, 103, 4)]), { b: ['Horómetro: salió en 101 h y el último regreso fue 100 h (El Rey)'] });
  assert.deepStrictEqual(X([D('a', 1, 97, 100, 4), D('b', 2, 100.2, 103, 4)]), {});
});
test('more engine hours than the tour (0.5 h margin); decimal point suggestion (real 22 Dec readings)', () => {
  assert.deepStrictEqual(X([D('a', 1, 1381, 1397, 3), D('b', 2, 1397, 1416, 3)]), { a: ['Horómetro: 16 h de motor en un tour de 3 h (El Rey)'], b: ['Horómetro: 19 h de motor en un tour de 3 h (El Rey)'] });
  assert.deepStrictEqual(X([D('a', 1, 345.9, 355, 2)]), { a: ['Horómetro: 9.1 h de motor en un tour de 2 h (El Rey)'] });
  assert.deepStrictEqual(X([D('a', 1, 2273.7, 2277.3, 3)]), { a: ['Horómetro: 3.6 h de motor en un tour de 3 h (El Rey)'] }, 'round 132: margin 0.5 h'); assert.deepStrictEqual(X([D('a', 1, 2273.7, 2277.1, 3)]), {}); assert.deepStrictEqual(X([D('a', 1, 1, 50, 0)]), {});
});
test('an impossible regreso is not the reference of the next departure', () => assert.deepStrictEqual(X([D('a', 1, 754.5, 746, 4), D('b', 2, 754.6, 757, 4)]), {}));
test('client: Revisada asks first and clears only the confirmable ones; channel names; same regex as the server', () => {
  const rx = new Function('return ' + /const CONF_RE=(\/.*?\/);/.exec(html)[1])();
  ['Horómetro: salió en 101 h y el último regreso fue 100 h (X)', 'Horómetro: 16 h de motor en un tour de 3 h (X)', 'Falta horómetro de salida'].forEach(t => assert.ok(rx.test(t), t));
  ['Horómetro: regreso menor que salida (X)', 'Horómetro: salida menor que el regreso anterior (X)'].forEach(t => assert.ok(rx.test(t), t)); // round 146: every hour meter warning is confirmed with Revisado
  assert.strictEqual(/const CONF_RE=(\/.*?\/);/.exec(html)[1], /const CONF_RE_ = (\/.*?\/);/.exec(rd('apps-script/app.gs'))[1]);
  const c = new Function(/const bkCanal=.*\n/.exec(html)[0] + ';return bkCanal')();
  assert.strictEqual(c({ aff: 'GetYourGuide - MXN - API' }), 'GetYourGuide'); assert.strictEqual(c({ aff: 'Adventure Lab - PDV Yak' }), 'Adventure Lab - PDV Yak'); assert.strictEqual(c({ aff: 'Valentin - MX' }), 'Valentin - MX');
  assert.strictEqual(c({ src: 'online' }), 'Página web'); assert.strictEqual(c({ src: 'direct', by: 'Valentin' }), 'Directo · Valentin'); assert.strictEqual(c({ src: 'reseller', by: 'Viator-API' }), 'Viator');
});
test('card mark 6A: colectivo / privado word and class, none for rentals', () => {
  const f = new Function(/const tipoDe=.*\nconst tpW=.*\n/.exec(html)[0] + ';return {tipoDe,tpW}')();
  assert.ok(/tpw"> · Privado/.test(f.tpW({ tipo: 'privado' }))); assert.ok(/tpw"> · Colectivo/.test(f.tpW({ tipo: 'compartido' }))); assert.strictEqual(f.tpW({ tipo: 'renta' }), '');
  assert.ok(html.includes("' tp-'+tipoDe(d)") && !html.includes('<!--T:'));
});
