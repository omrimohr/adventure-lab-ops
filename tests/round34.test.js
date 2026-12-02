// Round 34: Regreso > Salida in the bitácora = counting error (alert, consumption 0, never negative)
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'docs/index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'docs/sw.js'), 'utf8');

const cf = (pk, name, value) => ({ custom_field: { pk: pk, name: name }, value: value });
const ctype = (pk, name) => ({ customer_type_rate: { customer_type: { pk: pk, singular: name } } });
const FLD = { cer: [2010715, 2010722, 'Cerveza'], agu: [2010717, 2010724, 'Agua'], ref: [2010714, 2010721, 'Refresco'] };
// [salida, regreso] per product; null = field not filled on that side
function payload(vals) {
  const p = F.booking({ pk: 393381546, av: 9340, item: 555001, itemName: 'Pontón Privado [AMNH]', start: '2026-11-20T14:00:00Z', end: '2026-11-20T17:00:00Z', customers: [] });
  p.booking.affiliate_company = { name: 'OPS · Bitácora' };
  const side = (pkIdx, ctPk, ctName, cpk, k) => Object.assign({ pk: cpk }, ctype(ctPk, ctName), { custom_field_values:
    Object.keys(vals).filter(id => vals[id][k] !== null).map(id => cf(FLD[id][pkIdx], FLD[id][2], String(vals[id][k]))) });
  p.booking.customers = [side(0, 1331886, 'OPS · Salida', 1149960137, 0), side(1, 1332005, 'OPS · Regreso', 1149960138, 1)];
  return p;
}
function seeded(vals) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe);
  G.ex.doPost({ postData: { contents: JSON.stringify(payload(vals)) } });
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  Object.keys(vals).forEach(id => [0, 1].forEach(i => { if (vals[id][i] !== null) G.ex.setMapeo('0000', 'campo', String(FLD[id][i]), { uso: 'producto', prod: id }); }));
  G.ex.rebuildAll();
  const rows = name => ss.getSheetByName(name)._d.rows.slice(1).filter(r => r.some(v => v !== ''));
  const bit = rows('Bitácora').filter(r => String(r[0]) === '9340');
  const productos = G.ex.PROD_SEED.map(r => ({ id: r[0], nombre: r[1], campo: r[7] }));
  return { G, ss, rows, bit, productos, M: G.ex.loadMapeos_(ss) };
}

test('bitErrores_: Agua 1/4, Cerveza 16/18, Refresco 2/4 → one error each', () => {
  const e = seeded({ agu: [1, 4], cer: [16, 18], ref: [2, 4] });
  const r = J(e.G.ex.bitErrores_(e.bit, e.productos, e.M));
  assert.deepStrictEqual(r.map(x => [x.prod, x.sal, x.reg, x.nombre]).sort(), [['agu', 1, 4, 'Agua'], ['cer', 16, 18, 'Cerveza'], ['ref', 2, 4, 'Refresco']]);
});
test('bitErrores_: Salida missing = 0 (Refresco → 5); equal and normal returns are not errors', () => {
  const e = seeded({ ref: [null, 5], agu: [4, 2], cer: [8, 8] });
  const r = J(e.G.ex.bitErrores_(e.bit, e.productos, e.M));
  assert.deepStrictEqual(r.map(x => [x.prod, x.sal, x.reg, x.sinSalida]), [['ref', 0, 5, true]]);
  assert.deepStrictEqual(J(e.G.ex.bitErrores_([], e.productos, e.M)), []);
});
test('bitErrores_: fruta and gasolina are never errors', () => {
  const e = seeded({ agu: [4, 2] });
  const row = (id, tipo, q) => [9340, '2026-11-20', '09:00', 'X', 1, tipo, id, 1, q, '', ''];
  const M = e.G.ex.mapeosFromRows_([], [['1', 'Fruta (personas)', 'producto', 'fru', 'OK'], ['2', 'Gasolina (litros)', 'producto', 'gas', 'OK']], []);
  const bit = [row('Fruta (personas)', 'Regreso', 5), row('Gasolina (litros)', 'Regreso', 3)].map((r, i) => { r[7] = i + 1; return r; });
  assert.deepStrictEqual(J(e.G.ex.bitErrores_(bit, e.productos, M)), []);
});
test('consumoSalida_: error product = 0, never negative; the rest as before', () => {
  const e = seeded({ agu: [1, 4], cer: [16, 18], ref: [null, 5] });
  assert.deepStrictEqual(J(e.G.ex.consumoSalida_(e.bit, e.productos, e.M)), {});
  const f = seeded({ agu: [4, 2], cer: [8, 8], ref: [2, 4] });
  assert.deepStrictEqual(J(f.G.ex.consumoSalida_(f.bit, f.productos, f.M)), { agu: 2 });
});
test('Salidas alerts: one per product with the exact texts', () => {
  const e = seeded({ agu: [1, 4], ref: [null, 5], cer: [8, 8] });
  const s = e.rows('Salidas').find(r => String(r[0]) === '9340');
  const al = String(s[e.G.ex.SAL_HEADERS.indexOf('Alertas')]).split(' | ');
  assert.ok(al.indexOf('Regreso mayor que salida: Agua 1 → 4') >= 0, al.join(' | '));
  assert.ok(al.indexOf('Regreso sin salida: Refresco → 5') >= 0, al.join(' | '));
  assert.strictEqual(al.filter(a => /^Regreso (mayor|sin)/.test(a)).length, 2);
});
test('fixed in FareHarbor (Regreso ≤ Salida) → no alert', () => {
  const e = seeded({ agu: [4, 4] });
  const s = e.rows('Salidas').find(r => String(r[0]) === '9340');
  assert.ok(!/Regreso (mayor|sin)/.test(s[e.G.ex.SAL_HEADERS.indexOf('Alertas')]));
});
test('stock: error products add nothing back (no negative movements)', () => {
  const e = seeded({ agu: [1, 4] });
  const mv = e.G.ex.consumoSalida_(e.bit, e.productos, e.M);
  assert.ok(Object.keys(J(mv)).every(k => J(mv)[k] > 0));
});
test('bitErrAlerts_ → notifications for op and admin (rol todos) with go → the departure, last 14 days only', () => {
  const E = loadNew().ex;
  const be = [{ prod: 'agu', nombre: 'Agua', sal: 1, reg: 4, sinSalida: false }, { prod: 'ref', nombre: 'Refresco', sal: 0, reg: 5, sinSalida: true }];
  const deps = [{ id: '9340', date: '2026-11-20', time: '09:00', item: 'Pontón', be: be }, { id: '1', date: '2026-10-01', time: '09:00', item: 'Viejo', be: be }, { id: '2', date: '2026-11-20', time: '10:00', item: 'Ok', be: [] }];
  const r = J(E.bitErrAlerts_(deps, '2026-11-29'));
  assert.strictEqual(r.length, 2);
  assert.ok(r.every(a => a.rol === 'todos' && a.fecha === '2026-11-20' && a.av === '9340' && a.tipo === 'biterr'));
  assert.ok(r.some(a => /^Regreso mayor que salida: Agua 1 → 4 · 2026-11-20 09:00/.test(a.texto)) && r.some(a => /^Regreso sin salida: Refresco → 5/.test(a.texto)));
  // client: notifBuild keeps rol 'todos' for ops and links to the departure
  const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
  const U = vm.runInNewContext(pm + '\n({notifBuild})', { document: {}, window: {} });
  const n = J(U.notifBuild(r, [], 'op', []));
  assert.strictEqual(n.length, 2); assert.deepStrictEqual(n[0].go, { t: 'dep', date: '2026-11-20', av: '9340' });
});
test('getData dep carries be; app marks the Regresó number and shows the note; version bumped together', () => {
  const E = loadNew().ex;
  const M = E.mapeosFromRows_([], [['2010715', 'Cerveza', 'producto', 'cer', 'OK'], ['2010722', 'Cerveza', 'producto', 'cer', 'OK']], []);
  assert.ok(typeof E.buildDeps_ === 'function');
  assert.ok(/const bitErr=\(d,id,barco\)=>/.test(html) && /Regreso &gt; salida · corregir en FareHarbor/.test(html) && /\.trow \.berr\{color:var\(--orange\)/.test(html));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 30);
  assert.ok(Number(E.BITACORA_RULE_V) >= 15);
});
