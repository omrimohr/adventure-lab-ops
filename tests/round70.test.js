// Round 70: optional ticket photo on the departure "Costo" sheet (Ajustes salida END column "Ticket", getData aj[].tk, client wiring)
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), app = read('apps-script/app.gs');
const IMG = 'data:image/jpeg;base64,AAAA';
function env(driveFails) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), files = [];
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const p2 = n => String(n).padStart(2, '0');
  fe.Utilities = { formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() - 5 * 3600000), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: {}, computeDigest: (alg, x) => Array.from(require('crypto').createHash('sha1').update(String(x), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    base64Decode: s => Buffer.from(s, 'base64'), newBlob: (b, mt, name) => ({ b, mt, name }) };
  const folder = { createFile: bl => { files.push(bl); return { getUrl: () => 'https://drive.test/' + bl.name }; } };
  fe.DriveApp = driveFails ? { getFoldersByName: () => { throw new Error('Drive caído'); } } : { getFoldersByName: () => ({ hasNext: () => true, next: () => folder }), createFolder: () => folder };
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  const e = { ss, G, rows, files, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
  const crew = [F.crew(F.role(11, 'Capitan', 'Captain'), 'Juan Pérez', 'juan')];
  e.post(F.booking({ pk: 7100, av: 9100, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: '2026-03-10T14:00:00Z', end: '2026-03-10T17:00:00Z', paid: 250000, crew, customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')] }));
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  return e;
}
const N = loadNew(), AJH = J(N.get('AJS_HEADERS'));
test('Ajustes salida: Ticket is the END column after ID cliente', () => {
  assert.strictEqual(AJH[AJH.length - 1], 'Ticket'); assert.strictEqual(AJH[AJH.length - 2], 'ID cliente');
});
test('costo with img: photo stored in Drive as <id>.jpg, URL in the Ticket column; retry with the same cid uploads nothing more', () => {
  const e = env(), G = e.G.ex;
  const r = J(G.addAjusteSalida('0000', { av: '9100', tipo: 'costo', concepto: 'Hielo extra', monto: 90, cid: 'c70', img: IMG }));
  assert.ok(r.ok && !r.dup);
  assert.strictEqual(e.files.length, 1); assert.strictEqual(e.files[0].name, r.id + '.jpg'); assert.strictEqual(e.files[0].mt, 'image/jpeg');
  const row = e.rows('Ajustes salida')[0];
  assert.strictEqual(row[14], 'c70'); assert.strictEqual(row[15], 'https://drive.test/' + r.id + '.jpg');
  assert.ok(J(G.addAjusteSalida('0000', { av: '9100', tipo: 'costo', concepto: 'Hielo extra', monto: 90, cid: 'c70', img: IMG })).dup);
  assert.strictEqual(e.files.length, 1, 'no second upload'); assert.strictEqual(e.rows('Ajustes salida').length, 1);
  const d = J(G.getData('0000', '2026-03-01', '2026-03-31', { nocache: true })).deps.find(x => x.id === '9100');
  assert.strictEqual(d.aj[0].tk, row[15]);
});
test('no img → Ticket empty and tk ""; pago ignores an img', () => {
  const e = env(), G = e.G.ex;
  G.addAjusteSalida('0000', { av: '9100', tipo: 'costo', concepto: 'Hielo extra', monto: 90, cid: 'a' });
  G.addAjusteSalida('0000', { av: '9100', tipo: 'pago', persona: 'Juan Pérez', concepto: 'Bono', monto: 50, cid: 'b', img: IMG });
  const rs = e.rows('Ajustes salida'); assert.strictEqual(rs[0][15], ''); assert.strictEqual(rs[1][15], ''); assert.strictEqual(e.files.length, 0);
  const d = J(G.getData('0000', '2026-03-01', '2026-03-31', { nocache: true })).deps.find(x => x.id === '9100');
  assert.deepStrictEqual(d.aj.map(a => a.tk), ['', '']);
});
test('Drive failure: the adjustment is still saved (no ticket) and an Errores row is logged', () => {
  const e = env(true), G = e.G.ex;
  const r = J(G.addAjusteSalida('0000', { av: '9100', tipo: 'costo', concepto: 'Hielo extra', monto: 90, cid: 'x', img: IMG }));
  assert.ok(r.ok); const row = e.rows('Ajustes salida')[0]; assert.strictEqual(row[7], 'Hielo extra'); assert.strictEqual(row[15], '');
  assert.ok(e.rows('Errores').some(x => /ticket/i.test(x.join(' '))));
});
test('old sheet without the Ticket header: header added on write, old rows read as tk ""', () => {
  const e = env(), G = e.G.ex;
  G.addAjusteSalida('0000', { av: '9100', tipo: 'costo', concepto: 'Hielo extra', monto: 90, cid: 'o1' });
  const sh = e.ss.getSheetByName('Ajustes salida'); sh.getRange(1, 16).setValue(''); // simulate an old sheet
  G.addAjusteSalida('0000', { av: '9100', tipo: 'costo', concepto: 'Gasolina extra', monto: 10, cid: 'o2', img: IMG });
  assert.strictEqual(String(sh.getRange(1, 16).getValue()), 'Ticket'); assert.ok(e.rows('Ajustes salida')[1][15]);
});
test('wiring: Ticket photo row only in the costo sheet, img in payload, size limit, Ver ticket, version bump', () => {
  const o = html.slice(html.indexOf('function openAj('), html.indexOf('function saveAj('));
  assert.ok(/\$\{pago\?'':`<div class="tkrow">/.test(o) && /id="ajFile"/.test(o));
  assert.ok(/shrink\(f,1600,\.8\)/.test(html.slice(html.indexOf('async function ajInput'), html.indexOf('function openAj('))));
  assert.ok(/fbImgOk\(u\)/.test(html.slice(html.indexOf('async function ajInput'), html.indexOf('function openAj('))));
  assert.ok(/if\(t==='costo'&&aj\.img\)p\.img=aj\.img/.test(html) && /data-ajtkrm/.test(html));
  const det = html.slice(html.indexOf('function openAjS'), html.indexOf('function ajAnular'));
  assert.ok(/Ver ticket/.test(det) && /a\.tk/.test(det));
  assert.ok(/tk:p\.img\?'pending':''/.test(html));
  assert.ok(/saveTicket_\(p\.img, id\)/.test(app) && /cidCol_\(AJS_HEADERS\)/.test(app));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(Number(v.slice(1)) >= 62 && sw.indexOf('al-ops-' + v) >= 0);
});
