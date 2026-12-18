// Round 46: tiempos del servidor (T_*), tamaños, sistema.tiempos, líneas en la app, refresco automático en segundo plano.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test } = require('./lib');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const E = loadNew().ex;
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({segTxt, tiempoTxt, tiempoCls, tiemposRows, autoRefreshDue, nTxt})', {});

test('round 46: versions APP_VER = CACHE (>= v40)', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 40);
});

test('tiempoUpd_: first, max within 24 h, reset after 24 h, bad input', () => {
  const t0 = '2026-12-03T10:00:00.000Z';
  let r = J(E.tiempoUpd_(null, 2100, t0)); assert.deepStrictEqual(r, { last: 2100, max24: 2100, at: t0 });
  r = J(E.tiempoUpd_(r, 4000, '2026-12-03T12:00:00.000Z')); assert.strictEqual(r.max24, 4000);
  r = J(E.tiempoUpd_(r, 1000, '2026-12-04T09:00:00.000Z')); assert.deepStrictEqual([r.last, r.max24], [1000, 4000]); // 21 h later: still inside
  r = J(E.tiempoUpd_(r, 900, '2026-12-05T10:00:00.000Z')); assert.deepStrictEqual([r.last, r.max24], [900, 900]); // > 24 h: reset
  r = J(E.tiempoUpd_('not json', 500, t0)); assert.strictEqual(r.max24, 500);
  r = J(E.tiempoUpd_(JSON.stringify({ last: 1, max24: 9, at: t0 }), 3, '2026-12-03T10:05:00.000Z')); assert.strictEqual(r.max24, 9); // JSON text accepted
  r = J(E.tiempoUpd_(null, -5, t0)); assert.strictEqual(r.last, 0);
  r = J(E.tiempoUpd_({ last: 1, max24: 'x', at: t0 }, 7, t0)); assert.strictEqual(r.max24, 7);
});
test('sizeUpd_ keeps previous values for absent keys', () => {
  const a = J(E.sizeUpd_(null, { raw: 2853 }, 'T1')); assert.deepStrictEqual(a, { at: 'T1', raw: 2853, res: null, sal: null });
  const b = J(E.sizeUpd_(JSON.stringify(a), { res: 848, sal: 355 }, 'T2')); assert.deepStrictEqual(b, { at: 'T2', raw: 2853, res: 848, sal: 355 });
});
test('tiemposInfo_ / sistemaInfo_ expose tiempos (null when unknown)', () => {
  const none = J(E.sistemaInfo_({})); assert.deepStrictEqual(none.tiempos, { fin: null, full: null, getData: null, post: null, recalc: null, size: null });
  const s = J(E.sistemaInfo_({ T_GETDATA: '{"last":2100,"max24":4000,"at":"x"}', T_FIN: 'garbage', T_SIZE: '{"raw":10,"res":2,"sal":1,"at":"x"}' }));
  assert.strictEqual(s.tiempos.getData.max24, 4000); assert.strictEqual(s.tiempos.fin, null); assert.strictEqual(s.tiempos.size.raw, 10);
  assert.strictEqual(s.pending, false); // old fields intact
});

test('tiempoRec_ / tamanoRec_ never throw (broken PropertiesService)', () => {
  const G = loadNew({ PropertiesService: { getScriptProperties: () => { throw new Error('boom'); } } }).ex;
  G.tiempoRec_('T_FIN', 5); G.tamanoRec_({ raw: 1 }); G.tiempoPost_(5, 1);
});

test('client: tiempoTxt / tiempoCls / tiemposRows', () => {
  assert.strictEqual(U.segTxt(2100), '2.1 s'); assert.strictEqual(U.segTxt(18400), '18 s'); assert.strictEqual(U.segTxt(null), '');
  assert.strictEqual(U.tiempoTxt({ last: 2100, max24: 4000 }), '2.1 s · máx 4.0 s');
  assert.strictEqual(U.tiempoTxt({ last: 18000, max24: 18000 }), '18 s'); assert.strictEqual(U.tiempoTxt(null), '');
  assert.strictEqual(U.tiempoCls('getData', { last: 2000, max24: 8001 }), 'w-orange');
  assert.strictEqual(U.tiempoCls('getData', { last: 8000, max24: 8000 }), '');
  assert.strictEqual(U.tiempoCls('fin', { last: 121000, max24: 121000 }), 'w-orange');
  assert.strictEqual(U.tiempoCls('full', { last: 240000, max24: 240000 }), '');
  assert.strictEqual(U.tiempoCls('full', { last: 241000, max24: 241000 }), 'w-orange');
  assert.strictEqual(U.tiempoCls('post', { last: 99999, max24: 99999 }), '');
  const rows = U.tiemposRows({ getData: { last: 2100, max24: 4000 }, fin: { last: 18000, max24: 18000 }, full: { last: 74000, max24: 74000 }, post: { last: 1200, max24: 1200 }, recalc: null, size: { raw: 2853, res: 848, sal: 355 } });
  assert.deepStrictEqual(Array.from(rows, r => r.txt), ['Cargar datos: 2.1 s · máx 4.0 s', 'Recálculo de costos: 18 s', 'Recálculo completo: 74 s', 'Webhook: 1.2 s', 'Datos: 2,853 eventos · 848 reservas · 355 salidas']);
  assert.deepStrictEqual(Array.from(U.tiemposRows(null)), []);
  assert.deepStrictEqual(Array.from(U.tiemposRows({ getData: null, size: null })), []);
});

test('autoRefreshDue', () => {
  const n = 1e6;
  assert.strictEqual(U.autoRefreshDue(n - 61000, n, true, false, false, false), true);
  assert.strictEqual(U.autoRefreshDue(n - 59000, n, true, false, false, false), false);
  assert.strictEqual(U.autoRefreshDue(n - 600000, n, false, false, false, false), false); // hidden
  assert.strictEqual(U.autoRefreshDue(n - 600000, n, true, true, false, false), false);   // busy
  assert.strictEqual(U.autoRefreshDue(n - 600000, n, true, false, true, false), false);   // sheet open
  assert.strictEqual(U.autoRefreshDue(n - 600000, n, true, false, false, true), false);   // typing
  assert.strictEqual(U.autoRefreshDue(0, n, true, false, false, false), true);
});

test('wiring: server records timings, doPost timing is inside try/catch and after the lock', () => {
  assert.ok(/tiempoRec_\('T_FIN'/.test(code) && /tiempoRec_\('T_FULL'/.test(code));
  assert.ok(/tiempoRec_\('T_GETDATA'/.test(app) && /tiempoRec_\('T_RECALC'/.test(app));
  const dp = code.slice(code.indexOf('function doPost(e)'), code.indexOf('/** One Raw row'));
  assert.ok(/try \{ if \(tPostRaw\) tiempoPost_\(Date\.now\(\) - tPost0, tPostRaw\); \} catch \(e4\) \{\}/.test(dp), 'T_POST write wrapped');
  assert.ok(dp.indexOf('releaseLock') < dp.indexOf('tiempoPost_('));
  assert.ok(/function tiempoRec_[\s\S]*?catch \(e\) \{\}\n\}/.test(code) && /function tiempoPost_[\s\S]*?catch \(e\) \{\}\n\}/.test(code));
  assert.ok(/sistema: u\.rol === 'admin' \? sistemaInfo_\(sist\)/.test(app));
  assert.ok(/res: latest \? Object\.keys\(latest\)\.length : null, sal: salN/.test(code)); // round 54: bookkeeping moved to rebuildCierre_
});
test('wiring: app shows tiempos in the Recálculo group; auto refresh uses autoRefreshDue and refresh(true)', () => {
  assert.ok(/tiemposRows\(S\.sistema\.tiempos\)/.test(html));
  const ar = html.slice(html.indexOf('function autoRefresh()'), html.indexOf("document.addEventListener('visibilitychange'", html.indexOf('function autoRefresh()')));
  assert.ok(/autoRefreshDue\(/.test(ar) && /refresh\(true\)/.test(ar) && /autoBusy/.test(ar));
  assert.ok(/visibilitychange',\(\)=>\{[^}]*autoRefresh\(\)/.test(html) && /setInterval\(autoRefresh,120000\)/.test(html));
  assert.ok(!/toast/.test(ar) && !/setBusy\(1\)/.test(ar));
});
