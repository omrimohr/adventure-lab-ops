// Round 148: codes through Mailgun only (round 149: never through the owner's Gmail), install button. Invented data only.
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const { test, loadGs, fakeSpreadsheet, fakeEnv } = require('./lib');
const KEY = 'k'.repeat(32) + '-abc12345';
function env(http) {
  const ss = fakeSpreadsheet(), e = fakeEnv(ss), mg = [], store = { 'cfgtok:t': 'Omri' };
  const cache = { get: k => store[k] === undefined ? null : store[k], put: (k, v) => { store[k] = String(v); }, remove: k => { delete store[k]; }, getAll: () => ({}), putAll: () => {} };
  const U = { DigestAlgorithm: { SHA_1: 1, SHA_256: 2 }, Charset: { UTF_8: 1 }, getUuid: () => crypto.randomUUID(), formatDate: d => new Date(d).toISOString().slice(0, 10), base64Encode: s => Buffer.from(s).toString('base64'), computeDigest: (a, s) => Array.from(crypto.createHash(a === 2 ? 'sha256' : 'sha1').update(String(s)).digest()).map(b => b > 127 ? b - 256 : b) };
  const g = loadGs(['Code', 'app', 'activos_seed', 'activos', 'fhread', 'fhmcp', 'reviews', 'respaldo', 'cuentas', 'vendedores'].map(f => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f + '.gs'), 'utf8')), Object.assign({}, e, { Utilities: U, CacheService: { getScriptCache: () => cache }, UrlFetchApp: { fetch: (url, o) => { mg.push({ url, o }); const c = http(); if (c === 0) throw new Error('timeout ' + o.headers.Authorization); return { getResponseCode: () => c, getContentText: () => '{}' }; } } }));
  ss.insertSheet('Usuarios').getRange(1, 1, 3, 6).setValues([['Nombre', 'PIN', 'Rol (admin/op)', 'Activo', 'Puesto', 'Reporta a'], ['Omri', '1111', 'admin', 'sí', 'director', ''], ['Ana', '2222', 'op', 'sí', 'coordinador', '']]);
  g.ex.accGuardar('1111', { nombre: 'Omri', correo: 'omri@example.com' }); g.ex.accGuardar('1111', { nombre: 'Ana', correo: 'ana@example.com' });
  return { ss, x: g.ex, mg, props: e.PropertiesService.getScriptProperties(), err: () => JSON.stringify((ss._sheets.Errores || { _d: { rows: [] } })._d.rows) };
}
test('148: no key = clear error; with a key the code goes out through Mailgun without tracking', () => {
  const v = env(() => 200); assert.throws(() => v.x.accPedirCodigo({ id: 'ana@example.com' }), /No se pudo mandar/); assert.strictEqual(v.mg.length, 0);
  const r = v.x.mgGuardar('1111', 't', KEY); assert.strictEqual(r.correo, 'omri@example.com'); assert.ok(JSON.stringify(r).indexOf(KEY) < 0);
  v.x.accPedirCodigo({ id: 'ana@example.com' }); const m = v.mg[1];
  assert.strictEqual(m.url, 'https://api.mailgun.net/v3/adventurelab.mx/messages'); assert.strictEqual(m.o.payload.to, 'ana@example.com'); assert.strictEqual(m.o.payload['o:tracking'], 'no'); assert.ok(/acceso@adventurelab\.mx/.test(m.o.payload.from));
  assert.strictEqual(v.x.accVerCodigo({ id: 'ana@example.com', codigo: /\d{6}/.exec(m.o.payload.subject)[0] }).nombre, 'Ana');
});
test('149: a hiccup of Mailgun is retried once; a real failure says so, is logged, and the key is never written', () => {
  let n = 0; const r = env(() => (++n === 2 ? 500 : 200)); r.x.mgGuardar('1111', 't', KEY); r.x.accPedirCodigo({ id: 'ana@example.com' }); assert.strictEqual(r.mg.length, 3);
  [[500, 3], [401, 2], [0, 3]].forEach(([c, calls]) => { let code = 200; const v = env(() => code); v.x.mgGuardar('1111', 't', KEY); code = c; assert.throws(() => v.x.accPedirCodigo({ id: 'ana@example.com' }), /No se pudo mandar/);
    assert.strictEqual(v.mg.length, calls); assert.ok(/No salió el correo/.test(v.err())); assert.ok(v.err().indexOf(KEY) < 0 && v.err().indexOf(Buffer.from('api:' + KEY).toString('base64')) < 0); });
});
test('149: no file of the server can send mail from a Google account', () => {
  const d = path.join(__dirname, '..', 'apps-script'); fs.readdirSync(d).forEach(f => assert.ok(!/MailApp|GmailApp/.test(fs.readFileSync(path.join(d, f), 'utf8')), f));
});
test('148: the key is saved only when Mailgun accepts it; owner + code only; it can be removed', () => {
  const v = env(() => 401); assert.throws(() => v.x.mgGuardar('1111', 't', KEY), /no aceptada/); assert.strictEqual(v.x.mgEstado('1111', 't').key, false); assert.throws(() => v.x.mgGuardar('1111', 't', 'corta'), /no parece/);
  assert.throws(() => v.x.mgGuardar('1111', 'x', KEY)); assert.throws(() => v.x.mgGuardar('2222', 't', KEY)); assert.throws(() => v.x.mgEstado('2222', 't'));
  const w = env(() => 200); w.x.mgGuardar('1111', 't', KEY); assert.strictEqual(w.x.mgEstado('1111', 't').key, true); w.x.mgGuardar('1111', 't', ''); assert.strictEqual(w.x.mgEstado('1111', 't').key, false);
});
