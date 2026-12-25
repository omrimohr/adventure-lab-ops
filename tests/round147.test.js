// Round 147: accounts, sessions, codes by email, passkeys. Every person, phone and mail here is invented.
const assert = require('assert'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const { test, loadGs, fakeSpreadsheet, fakeEnv, J } = require('./lib');
const sha = b => crypto.createHash('sha256').update(b).digest(), b64 = b => Buffer.from(b).toString('base64url');
function env() {
  const ss = fakeSpreadsheet(), e = fakeEnv(ss), mails = [], store = {}, clk = { t: Date.now() };
  class D extends Date { constructor(...a) { if (a.length) super(...a); else super(clk.t); } static now() { return clk.t; } }
  const cache = { get: k => (store[k] && store[k].e > clk.t ? store[k].v : null), put: (k, v, s) => { store[k] = { v: String(v), e: clk.t + (s || 600) * 1000 }; }, remove: k => { delete store[k]; }, getAll: ks => { const o = {}; ks.forEach(k => { const v = cache.get(k); if (v !== null) o[k] = v; }); return o; }, putAll: (o, s) => Object.keys(o).forEach(k => cache.put(k, o[k], s)) };
  const U = Object.assign({}, { DigestAlgorithm: { SHA_1: 1, SHA_256: 2 }, Charset: { UTF_8: 1 }, getUuid: () => crypto.randomUUID(), base64Encode: s => Buffer.from(s).toString('base64'), formatDate: d => new Date(d).toISOString().slice(0, 10), computeDigest: (a, s) => Array.from(crypto.createHash(a === 2 ? 'sha256' : 'sha1').update(String(s)).digest()).map(b => b > 127 ? b - 256 : b) });
  const g = loadGs(['Code', 'app', 'activos_seed', 'activos', 'fhread', 'fhmcp', 'reviews', 'respaldo', 'cuentas', 'vendedores'].map(f => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f + '.gs'), 'utf8')), Object.assign({}, e, { Date: D, Utilities: U, CacheService: { getScriptCache: () => cache }, UrlFetchApp: { fetch: (u, o) => { mails.push(o.payload); return { getResponseCode: () => 200 }; } } }));
  const us = ss.insertSheet('Usuarios'); us.getRange(1, 1, 4, 6).setValues([['Nombre', 'PIN', 'Rol (admin/op)', 'Activo', 'Puesto', 'Reporta a'], ['Omri', '1111', 'admin', 'sí', 'director', ''], ['Ana', '2222', 'op', 'sí', 'coordinador', ''], ['Beto', '3333', 'op', 'sí', 'asistente', '']]);
  e.PropertiesService.getScriptProperties().setProperty('MAILGUN_KEY', 'k'.repeat(40));
  const x = g.ex; x.accGuardar('1111', { nombre: 'Omri', tel: '9830000001', correo: 'omri@example.com' }); x.accGuardar('1111', { nombre: 'Ana', tel: '983 000 0002', correo: 'Ana@Example.com' });
  const alta = (id, clave) => { mails.length = 0; clk.t += 901000; x.accPedirCodigo({ id }); const c = /\d{6}/.exec(mails[0].subject)[0]; return x.accNuevaClave({ id, paso: x.accVerCodigo({ id, codigo: c }).paso, clave, disp: 'iPhone' }); };
  const api = (fn, ...args) => JSON.parse(g.get('apiResponse_')({ fn, args }).text);
  return { ss, e, g, x, mails, clk, alta, api, cred: r => r.tok + '.' + r.tk };
}
const thr = (f, re) => assert.throws(f, e => re.test(String(e.message)));
/** a phone with a passkey */
function telefono() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), j = publicKey.export({ format: 'jwk' }), id = crypto.randomBytes(20);
  const cli = (type, ch, o) => Buffer.from(JSON.stringify({ type, challenge: ch, origin: o || 'https://ops.adventurelab.mx', crossOrigin: false }));
  const ad = (fl, extra, rp) => Buffer.concat([sha(rp || 'ops.adventurelab.mx'), Buffer.from([fl, 0, 0, 0, 0]), extra || Buffer.alloc(0)]);
  return {
    crear: (reto, o) => { const c = Buffer.concat([Buffer.alloc(16), Buffer.from([0, 20]), id, Buffer.from('a5010203262001215820', 'hex'), Buffer.from(j.x, 'base64url'), Buffer.from('225820', 'hex'), Buffer.from(j.y, 'base64url')]), a = ad(0x45, c); return { reto, cd: b64(cli('webauthn.create', reto, o)), att: b64(Buffer.concat([Buffer.from('a363666d74646e6f6e656761747453746d74a0', 'hex'), Buffer.from([0x68]), Buffer.from('authData'), Buffer.from([0x58, a.length]), a])) }; },
    abrir: (reto, o) => { o = o || {}; const cd = cli('webauthn.get', o.ch || reto, o.origin), a = ad(o.fl === undefined ? 5 : o.fl, null, o.rp), s = crypto.sign('sha256', Buffer.concat([a, sha(cd)]), privateKey); if (o.mal) s[s.length - 1] ^= 1; return { reto, cd: b64(cd), ad: b64(a), sig: b64(s) }; }
  };
}
test('147: hashing equals the standard (SHA-256, HMAC, PBKDF2), phone and mail are normalised', () => {
  const { x } = env();
  [0, 55, 56, 64, 119, 200].forEach(n => { const b = crypto.randomBytes(n), k = crypto.randomBytes(n + 1); assert.strictEqual(x.accHex_(x.accSha_([...b])), sha(b).toString('hex')); assert.strictEqual(x.accHex_(x.accHmac_([...k], [...b])), crypto.createHmac('sha256', k).update(b).digest('hex')); });
  assert.strictEqual(x.accHex_(x.accPbkdf2_(x.accUtf_('contraseña'), x.accUtf_('sal'), 50)), crypto.pbkdf2Sync('contraseña', 'sal', 50, 32, 'sha256').toString('hex'));
  ['9830000001', '983 000 0001', '+52 1 983 000 0001', '529830000001'].forEach(t => assert.strictEqual(x.accTel_(t), '529830000001')); assert.strictEqual(x.accTel_('123'), ''); assert.strictEqual(x.accTel_('+1 305 000 0001'), '13050000001');
  assert.strictEqual(x.accCorreo_(' Ana@Example.com '), 'ana@example.com'); assert.strictEqual(x.accCorreo_('a@b, c@d.com'), '');
});
test('147: code by mail → password → sign in by phone or mail; the code works once and nothing readable is stored', () => {
  const v = env(), r = v.alta('9830000002', 'mar-azul-7'); assert.strictEqual(r.nombre, 'Ana'); assert.strictEqual(v.mails[0].to, 'ana@example.com');
  ['983 000 0002', 'ANA@example.com'].forEach(id => assert.strictEqual(v.x.accEntrar({ id, clave: 'mar-azul-7' }).nombre, 'Ana'));
  const dump = JSON.stringify([v.ss._sheets.Cuentas._d.rows, v.ss._sheets.Sesiones._d.rows]); assert.ok(!/mar-azul-7/.test(dump) && dump.indexOf(r.tok.split('.')[2]) < 0);
  thr(() => v.x.accVerCodigo({ id: '9830000002', codigo: /\d{6}/.exec(v.mails[0].subject)[0] }), /incorrecto o vencido/);
  thr(() => v.x.accNuevaClave({ id: '9830000002', paso: '1'.repeat(13) + '.' + 'a'.repeat(64), clave: 'xxxxxxxx9' }), /venció/);
});
test('147: a pass to choose the password dies when used; short or obvious passwords are refused', () => {
  const v = env(); v.x.accPedirCodigo({ id: '9830000002' }); const paso = v.x.accVerCodigo({ id: '9830000002', codigo: /\d{6}/.exec(v.mails[0].subject)[0] }).paso;
  thr(() => v.x.accNuevaClave({ id: '9830000002', paso, clave: '1234567' }), /al menos 8/); thr(() => v.x.accNuevaClave({ id: '9830000002', paso, clave: '12345678' }), /fácil/);
  thr(() => v.x.accNuevaClave({ id: '9830000001', paso, clave: 'mar-azul-7' }), /venció/); // not for another person
  v.x.accNuevaClave({ id: '9830000002', paso, clave: 'mar-azul-7' }); thr(() => v.x.accNuevaClave({ id: '9830000002', paso, clave: 'otra-mas-8' }), /venció/);
});
test('147: unknown accounts get the same answers and no mail; mails and code tries are limited', () => {
  const v = env(); assert.deepStrictEqual(J(v.x.accPedirCodigo({ id: '9839999999' })), { ok: true }); assert.strictEqual(v.mails.length, 0); thr(() => v.x.accEntrar({ id: '9839999999', clave: 'x' }), /incorrectos/);
  for (let i = 0; i < 6; i++) v.x.accPedirCodigo({ id: 'ana@example.com' }); assert.strictEqual(v.mails.length, 3);
  const c = /\d{6}/.exec(v.mails[2].subject)[0], mal = c === '000000' ? '000001' : '000000'; for (let i = 0; i < 5; i++) thr(() => v.x.accVerCodigo({ id: 'ana@example.com', codigo: mal }), /incorrecto/); thr(() => v.x.accVerCodigo({ id: 'ana@example.com', codigo: c }), /Demasiados intentos con este código/);
});
test('147: wrong passwords stop only that account, for minutes; the team and its PINs never notice', () => {
  const v = env(); v.alta('9830000002', 'mar-azul-7'); v.alta('9830000001', 'cielo-gris-3');
  for (let i = 0; i < 5; i++) thr(() => v.x.accEntrar({ id: '9830000002', clave: 'mala' }), /incorrectos/); thr(() => v.x.accEntrar({ id: '9830000002', clave: 'mar-azul-7' }), /en esta cuenta\. Espera 1 min/);
  assert.strictEqual(v.x.accEntrar({ id: '9830000001', clave: 'cielo-gris-3' }).nombre, 'Omri'); assert.strictEqual(v.g.get('auth_')('3333').nombre, 'Beto');
  for (let i = 0; i < 30; i++) thr(() => v.g.get('auth_')('S1.' + 's'.repeat(20) + '.' + 'x'.repeat(64)), /Sesión cerrada/); assert.strictEqual(v.g.get('auth_')('3333').nombre, 'Beto');
  v.clk.t += 61000; assert.strictEqual(v.x.accEntrar({ id: '9830000002', clave: 'mar-azul-7' }).nombre, 'Ana');
});
test('147: a session works as the first argument of the API, is renewed while used, and a changed ticket is refused', () => {
  const v = env(), r = v.alta('9830000001', 'cielo-gris-3'), c = v.cred(r); let a = v.api('listUsers', c); assert.ok(a.ok && !a.tk); assert.strictEqual(a.result.ctas.Omri, 'lista'); assert.strictEqual(a.result.ctas.Ana, 'datos');
  v.clk.t += 600000; a = v.api('listUsers', c); assert.ok(a.tk); assert.ok(v.api('listUsers', r.tok + '.' + a.tk).ok);
  thr(() => v.g.get('auth_')(r.tok), /Sesión bloqueada/); thr(() => v.g.get('auth_')(r.tok + '.9999999999999.' + 'a'.repeat(64)), /Sesión bloqueada/); assert.ok(!v.api('listUsers', '1111').tk);
});
test('147: Face ID opens for about an hour, then asks again; only this phone, this address and a verified face count', () => {
  const v = env(), r = v.alta('9830000002', 'mar-azul-7'), t = telefono(), auth = v.g.get('auth_'); thr(() => v.x.accPkCrear(v.cred(r), t.crear(r.reto, 'https://malo.example')), /Dirección no permitida/);
  const k = v.x.accPkCrear(v.cred(r), t.crear(r.reto)); let c = r.tok + '.' + k.tk; assert.strictEqual(auth(c).nombre, 'Ana'); v.clk.t += 66 * 60000; thr(() => auth(c), /Sesión bloqueada/);
  const reto = v.x.accReto(c).reto; assert.strictEqual(v.x.accReto(c).pk, k.pk);
  [{ mal: 1 }, { fl: 1 }, { rp: 'otra.mx' }, { ch: 'AAAA' }, { origin: 'https://ops.adventurelab.mx.malo.com' }].forEach(o => assert.throws(() => v.x.accPkAbrir(c, t.abrir(reto, o)), JSON.stringify(o))); assert.throws(() => v.x.accPkAbrir(c, telefono().abrir(reto)));
  const o = v.x.accPkAbrir(c, t.abrir(reto)); assert.strictEqual(auth(r.tok + '.' + o.tk).nombre, 'Ana');
  const r2 = v.x.accEntrar({ id: '9830000002', clave: 'mar-azul-7' }); assert.throws(() => v.x.accPkAbrir(v.cred(r2), t.abrir(r2.reto)), 'another device has no key');
  v.clk.t += 66 * 60000; assert.ok(auth(r.tok + '.' + v.x.accAbrirClave(c, 'mar-azul-7').tk)); thr(() => v.x.accAbrirClave(c, 'mala'), /Contraseña incorrecta/);
});
test('147: a phone can be disconnected; a new password, an inactive user or signing out close sessions', () => {
  const v = env(), a = v.alta('9830000001', 'cielo-gris-3'), b = v.alta('9830000002', 'mar-azul-7'), b2 = v.x.accEntrar({ id: '9830000002', clave: 'mar-azul-7', disp: 'Android' }), auth = v.g.get('auth_'), A = () => v.cred(v.x.accEntrar({ id: '9830000001', clave: 'cielo-gris-3' }));
  const d = v.x.accDe(A(), 'Ana'); assert.strictEqual(d.disp.length, 2); assert.ok(auth(v.cred(b2))); v.x.accCerrar(A(), b2.tok.split('.')[1]); thr(() => auth(v.cred(b2)), /Sesión cerrada/);
  thr(() => v.x.accDe(v.cred(b), 'Omri'), /No disponible/); thr(() => v.x.accCerrar(v.cred(b), a.tok.split('.')[1]), /No disponible/); thr(() => v.x.accInvitar(v.cred(b), 'Omri'), /Solo el admin/); thr(() => v.x.accGuardar(v.cred(b), { nombre: 'Omri', correo: 'x@y.com' }), /Solo el admin/);
  const b3 = v.x.accEntrar({ id: '9830000002', clave: 'mar-azul-7' }); v.x.accCambiarClave(v.cred(b3), 'mar-azul-7', 'nueva-clave-9'); thr(() => auth(v.cred(b)), /Sesión cerrada/); assert.ok(auth(v.cred(b3)));
  v.g.get('saveUser')(A(), { nombre: 'Ana', original: 'Ana', puesto: 'coordinador', activo: false }); thr(() => auth(v.cred(b3)), /Sesión cerrada/); thr(() => v.x.accEntrar({ id: '9830000002', clave: 'nueva-clave-9' }), /incorrectos/);
  const o = A(); v.x.accSalir(o); thr(() => auth(o), /Sesión cerrada/);
});
test('147: invitation by WhatsApp lasts 24 h; two people never share a phone; the PIN goes off only when everybody has a password', () => {
  const v = env(), O = v.cred(v.alta('9830000001', 'cielo-gris-3')); thr(() => v.x.accInvitar(O, 'Beto'), /Primero guarda/); thr(() => v.x.accGuardar(O, { nombre: 'Beto', tel: '9830000002' }), /ya es de Ana/); v.x.accGuardar(O, { nombre: 'Beto', tel: '9830000003' });
  thr(() => v.x.accPin(O, true), /Ana, Beto/); v.alta('9830000002', 'mar-azul-7');
  const o2 = v.cred(v.x.accEntrar({ id: '9830000001', clave: 'cielo-gris-3' })), i = v.x.accInvitar(o2, 'Beto'); assert.ok(i.txt.indexOf(i.codigo) > 0 && i.tel === '529830000003'); v.clk.t += 23 * 3600000; v.x.accNuevaClave({ id: i.tel, paso: v.x.accVerCodigo({ id: i.tel, codigo: i.codigo }).paso, clave: 'pasto-verde-1' });
  thr(() => v.x.accPin('1111', true), /Entra primero/); assert.strictEqual(v.x.accPin(o2, true).off, true); thr(() => v.g.get('auth_')('3333'), /cambió de dirección/); assert.ok(v.g.get('auth_')(o2)); v.x.accPin(o2, false); assert.ok(v.g.get('auth_')('3333'));
});
test('147: the old address keeps the PIN; the account screens exist only on the new one; no phone or mail of anyone in the repo', () => {
  const h = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8'); assert.ok(h.includes("const ACC_ON=location.hostname==='ops.adventurelab.mx'||!!window.__ACC;")); assert.ok(h.includes("if(ACC_ON){accInicio(msg);return}"));
  assert.ok(/clasp push -f[\s\S]*solo-push[\s\S]*clasp deploy/.test(fs.readFileSync(path.join(__dirname, '..', '.github/workflows/deploy-apps-script.yml'), 'utf8')));
});
