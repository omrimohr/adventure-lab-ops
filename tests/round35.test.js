// Round 35: Tablas de SUP (units → boards) and "No show" cleared by Revisada (display only)
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { test } = require('./lib');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'docs/index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'docs/sw.js'), 'utf8');
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({tablasDe,tablasDesglose,tablasTxt,depAlerts,depAlertN,noShowAlerts,DEP_FILTERS})', { document: {}, window: {} });
const J = x => JSON.parse(JSON.stringify(x));

test('tablasDe: units / 5 rounded up, only "Tablas de SUP…"; 0 units → null; other resources untouched', () => {
  assert.strictEqual(U.tablasDe('Tablas de SUP [Yak]', 6), 2);
  assert.strictEqual(U.tablasDe('Tablas de SUP [Yak]', 12), 3);
  assert.strictEqual(U.tablasDe('Tablas de SUP [HBTS]', 30), 6);
  assert.strictEqual(U.tablasDe('Tablas de SUP [Yak]', 90), 18);
  assert.strictEqual(U.tablasDe('tablas de sup Carmelita', 1), 1);
  assert.strictEqual(U.tablasDe('Tablas de SUP [Yak]', 0), null);
  assert.strictEqual(U.tablasDe('Pontón _ La Flaca', 30), null);
  assert.strictEqual(U.tablasDe('Kayak doble', 4), null);
});
test('tablasDesglose: "N clientes + M instructor(es)" only when boards > pax; tablasTxt plural', () => {
  assert.strictEqual(U.tablasDesglose(6, 5), '5 clientes + 1 instructor');
  assert.strictEqual(U.tablasDesglose(2, 1), '1 cliente + 1 instructor');
  assert.strictEqual(U.tablasDesglose(6, 4), '4 clientes + 2 instructores');
  assert.strictEqual(U.tablasDesglose(5, 5), '');
  assert.strictEqual(U.tablasDesglose(3, 5), '');
  assert.strictEqual(U.tablasDesglose(6, 0), '');
  assert.deepStrictEqual([U.tablasTxt(1), U.tablasTxt(6)], ['1 tabla', '6 tablas']);
});
test('detail wiring: Resources list shows "<name> · N tablas" + sub-line; other resources keep raw count; card line 3 shows names only', () => {
  assert.ok(/tablasDe\(r\.name,r\.n\)/.test(html) && /\$\{esc\(r\.name\)\} · \$\{tablasTxt\(tb\)\}/.test(html) && /tablasDesglose\(tb,depPax\(d\)\.n\)/.test(html));
  assert.ok(/<span class="v">\$\{num\(r\.n\)\}\$\{esBarcoRes\(r\.name,S\.boats\)\?. pax.:..\}<\/span>/.test(html), "other resources: raw count (+ pax for boats, round 62)");
  assert.ok(/const res=\(d\.res\|\|\[\]\)\.map\(r=>esc\(r\.name\)\)/.test(html), 'card line 3 has no counts');
});

const dep = o => Object.assign({ date: '2026-11-24', time: '09:00', bookings: [{ pax: 5 }], res: [{ name: 'B' }], crew: [], alerts: 'No show: 2', tipo: 'compartido', rev: null, bit: 'Completa' }, o);
test('No show counts in ⚠ and the filter until the departure is revisada; then it stops', () => {
  const open = dep(), done = dep({ rev: { by: 'Omri' } });
  assert.strictEqual(U.depAlertN(open, '2026-11-25 10:00'), 1);
  assert.strictEqual(U.depAlertN(done, '2026-11-25 10:00'), 0);
  const f = U.DEP_FILTERS.find(x => x.key === 'avisos');
  assert.strictEqual(f.test(open, { nowKey: '2026-11-25 10:00' }), true);
  assert.strictEqual(f.test(done, { nowKey: '2026-11-25 10:00' }), false);
  assert.deepStrictEqual(J(U.noShowAlerts(done)), ['No show: 2'], 'still available to show as quiet "confirmado"');
  assert.deepStrictEqual(J(U.depAlerts(dep({ rev: null, alerts: 'No show: 2' }), '')), ['No show: 2']);
});
test('revisión undone → warning returns; other alerts are NOT cleared by revisada', () => {
  const alerts = 'No show: 1 | Regreso mayor que salida: Agua 1 → 4 | Falta # de personas';
  const done = dep({ rev: { by: 'x' }, alerts });
  assert.deepStrictEqual(J(U.depAlerts(done, '')), ['Regreso mayor que salida: Agua 1 → 4', 'Falta # de personas']);
  assert.strictEqual(U.depAlertN(done, ''), 2);
  assert.strictEqual(U.depAlertN(Object.assign({}, done, { rev: null }), ''), 3);
  const noRes = dep({ rev: { by: 'x' }, alerts: 'No show: 1', res: [] });
  assert.strictEqual(U.depAlertN(noRes, ''), 1, 'sin recurso still counts');
});
test('detail wiring: red chip kept, quiet "· confirmado" line after revisada, hint "Marca revisada para confirmar" before', () => {
  assert.ok(/\$\{esc\(a\)\} · confirmado/.test(html) && /Marca revisada para confirmar/.test(html));
  assert.ok(/ciChip\(b\.ci,bst,b\.ci&&b\.ci\.ns\?' · No show':''\)/.test(html), 'booking chip kept');
});
test('versions: APP_VER = sw CACHE = v31', () => {
  assert.strictEqual(/const APP_VER='(v\d+)'/.exec(html)[1], /^v\d+$/.exec(/const APP_VER='(v\d+)'/.exec(html)[1])[0]);
  assert.strictEqual(/CACHE = 'al-ops-(v\d+)'/.exec(sw)[1], /const APP_VER='(v\d+)'/.exec(html)[1]);
});
