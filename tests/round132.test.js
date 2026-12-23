// Round 132: hour meter line always under Ida / Regreso with its own warning; fruta inside the table
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const f = new Function(/const hmN=.*\n/.exec(html)[0] + /const hmAvisos=.*\n/.exec(html)[0] + /const HM_DESDE=[\s\S]*?\n\}\n/.exec(html)[0] + ';return hmEstado')();
const D = (alerts, o) => Object.assign({ barco: 'ponton', date: '2026-12-22', alerts, crew: [] }, o);
test('real 22 Dec: El Cormorán without reading warns in its own block, El Rey keeps its own', () => {
  const d = D('Falta horómetro de salida y regreso (El Cormorán) | Horómetro: 19 h de motor en un tour de 3 h (El Rey) · ¿faltó el punto? 139.7 → 141.6');
  assert.deepStrictEqual(f(d, 'El Cormorán', undefined, 'done', 'done').warn, ['Falta la lectura de salida y regreso']);
  const r = f(d, 'El Rey', { barco: 'El Rey', s: 1397, r: 1416 }, 'done', 'done');
  assert.deepStrictEqual(r, { txt: '1,397.0 → 1,416.0', hrs: '19.0 h', warn: ['19 h de motor en un tour de 3 h · ¿faltó el punto? 139.7 → 141.6'], ok: [] });
});
test('one side missing, NA, pending, revisada, not applicable', () => {
  assert.deepStrictEqual(f(D('Falta horómetro de regreso'), '', { barco: 'La Flaca', s: 10, r: null }, 'done', 'done'), { txt: '10.0 → —', hrs: '', warn: ['Falta la lectura de regreso'], ok: [] });
  assert.strictEqual(f(D(''), '', null, 'done', 'done').txt, 'NA'); assert.strictEqual(f(D(''), '', null, 'done', 'wait').txt, 'pendiente');
  const v = f(D('Falta horómetro de salida', { rev: {} }), '', null, 'done', 'done'); assert.deepStrictEqual([v.warn, v.ok], [[], ['Falta la lectura de salida']]);
  assert.strictEqual(f(D('', { barco: 'sup' }), '', null, 'done', 'done'), null); assert.strictEqual(f(D('', { date: '2026-12-10' }), '', null, 'done', 'done'), null);
  assert.strictEqual(f(D('', { crew: [{ ext: true }] }), '', null, 'done', 'done'), null);
  assert.ok(/corregir/.test(f(D('', { rev: {} }), '', { barco: 'X', s: 10, r: 9 }, 'done', 'done').warn[0]), 'an impossible reading stays a warning after revisada');
});
test('wiring: line right after Ida / Regreso, before the table', () => {
  const s = html.slice(html.indexOf('function bitSection'), html.indexOf('// Check-in: ícono'));
  assert.ok(s.indexOf('hmRow(d,x.barco') < s.indexOf('if(open)h+=BIT_TH') && !/const extra=frutaBit/.test(s));
});
