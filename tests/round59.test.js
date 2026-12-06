// Round 59: notifications can be marked as attended (per user, per device); transient Google error after the Raw write = espera
const assert = require('assert'), fs = require('fs'), path = require('path');
const { test } = require('./lib');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8');
function grab(name) { const m = new RegExp('const ' + name + '=([^\\n]+);').exec(html); return m[1]; }
const ND_DIAS = 7;
const notifKey = eval('(' + grab('notifKey') + ')');
const notifPrune = eval('(' + /function notifPrune[^\n]+/.exec(html)[0] + ')');
const notifSplit = eval('(' + grab('notifSplit') + ')');
test('notifKey: kind + text, hour counter ignored; a different text is a different notification', () => {
  assert.strictEqual(notifKey({ kind: 'conteo', text: 'Conteo de stock atrasado (16 h)' }), notifKey({ kind: 'conteo', text: 'Conteo de stock atrasado (19 h)' }));
  assert.notStrictEqual(notifKey({ kind: 'errores', text: '1 error hoy' }), notifKey({ kind: 'errores', text: '2 errores hoy' }));
});
test('notifSplit: attended ones are hidden for 7 days, then come back', () => {
  const l = [{ id: 's0', kind: 'a', text: 'x' }, { id: 's1', kind: 'a', text: 'y' }], now = Date.UTC(2026, 11, 6);
  const nd = { [notifKey(l[0])]: now - 86400000 };
  const r = notifSplit(l, nd, now); assert.deepStrictEqual(r.v.map(n => n.id), ['s1']); assert.deepStrictEqual(r.h.map(n => n.id), ['s0']);
  const old = { [notifKey(l[0])]: now - 8 * 86400000 }; assert.strictEqual(notifSplit(l, old, now).v.length, 2);
});
test('wiring: ✓ per row, mark all, see attended; badge counts visible only; version bump', () => {
  assert.ok(/data-ndis=/.test(html) && /data-nclear/.test(html) && /data-nrest/.test(html) && /Marcar como atendida/.test(html));
  assert.ok(/const notifList=\(\)=>notifSplit\(notifAll\(\),ndGet\(\),Date\.now\(\)\)\.v/.test(html));
  assert.ok(/'adv_ops_nd:'/.test(html), 'key does not start with adv_ops_c (cacheClear on logout keeps it)');
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(Number(v.slice(1)) >= 53 && sw.indexOf("al-ops-" + v) >= 0);
});
test('rawOnly_: a transient Google error after the Raw append is logged as "Error temporal de Google…" (espera, not error)', () => {
  const b = code.slice(code.indexOf('function rawOnly_'), code.indexOf('function bumpDataVer_'));
  assert.ok(/saved = true/.test(b) && /saved && esErrorTemporal_\(err\)/.test(b) && /'Error temporal de Google \(ya guardado en Raw/.test(b));
  assert.ok(/\^Error temporal de Google/.test(app), 'esperaErr_ counts it as an espera');
});
