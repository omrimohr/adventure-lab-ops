// Round 146: two kinds of warnings — to fix (block Revisado) and to confirm (asked when marking Revisado); none of the second kind in the bell
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { test } = require('./lib');
const rd = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), html = rd('docs/index.html'), app = rd('apps-script/app.gs');
const U = vm.runInNewContext(html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0] + '\n({depFix,depConf,depConfd,depAlertN})', { document: {}, window: {} });
const J = x => JSON.parse(JSON.stringify(x));
const D = o => Object.assign({ date: '2026-12-24', time: '09:00', end: '2026-12-24 12:00', tipo: 'compartido', barco: 'ponton', bit: 'Completa', bookings: [{}], res: [{ name: 'La Flaca' }], crew: [], aj: [], alerts: '', rev: null }, o);
const NOW = '2026-12-25 10:00';
const CONF = ['No show: 1', 'Regreso mayor que salida: Agua 1 → 4 (El Rey)', 'Regreso sin salida: Refresco → 5', 'Regreso en cero: revisar bitácora', 'Falta horómetro de salida (El Rey)', 'Horómetro: regreso menor que salida (X)', 'Horómetro: salió en 101 h y el último regreso fue 100 h (X)', 'Bitácora sin nombre del barco', '#1 Solo Seats (falta campo personas)'];
test('round146: every bitácora warning is to confirm, and Revisado confirms it', () => {
  const d = D({ alerts: CONF.join(' | ') });
  assert.deepStrictEqual(J(U.depConf(d, NOW)), CONF); assert.deepStrictEqual(J(U.depFix(d, NOW)), []);
  const r = Object.assign({}, d, { rev: { by: 'Jesus' } }); assert.strictEqual(U.depAlertN(r, NOW), 0); assert.deepStrictEqual(J(U.depConfd(r)), CONF);
  assert.deepStrictEqual(J(U.depConf(D({ bit: 'Sin bitácora' }), NOW)), ['Falta bitácora de ida y regreso']);
});
test('round146: to fix = no boat, people, role, rate, external boat without cost; they stay after Revisado', () => {
  const d = D({ res: [], alerts: '#5 Falta # de personas', crew: [{ n: 'Ana', r: '' }, { n: 'Luis', r: 'Capitán', alert: 'Sin tarifa' }], costs: { ext: [{ barco: 'San Judas', monto: null }] } });
  const L = J(U.depFix(d, NOW)); assert.strictEqual(L.length, 5, L.join(' / ')); assert.ok(L.includes('Falta costo de la renta de barco: San Judas') && L.includes('Falta rol: Ana') && L.includes('Luis: Sin tarifa'));
  assert.strictEqual(U.depFix(Object.assign({}, d, { rev: {} }), NOW).length, 5); assert.strictEqual(U.depFix(d, '2026-12-24 10:00').length, 4, 'the cost is asked only after the tour ended');
});
test('round146: same rule on server and client; Revisado blocked by things to fix; bell without bitácora / review without text', () => {
  assert.strictEqual(/const CONF_RE=(\/.*?\/);/.exec(html)[1], /const CONF_RE_ = (\/.*?\/);/.exec(app)[1]);
  const f = html.slice(html.indexOf('function doRev('), html.indexOf('function doPaid('));
  assert.ok(f.indexOf('if(fx.length){') > 0 && f.indexOf('if(fx.length){') < f.indexOf('if(cf.length&&!force)') && f.indexOf('if(cf.length&&!force)') < f.indexOf("enqueue('markRev'"));
  assert.ok(/SIN_CAMPANA_ = \{ bitacora: 1, biterr: 1, reviewsTxt: 1 \}/.test(app) && !/concat\(sh\.bitErrAl\)/.test(app));
});
