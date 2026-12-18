// Round 94: faster Configuración avanzada (no script lock to verify the code, no lockout, unlock returns the data, cfgAvGet cached by DATA_VER,
// 6 h token kept on the device) + in-app code pad (codePad) for unlock / create / change code.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto'), zlib = require('zlib');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), gs = read('apps-script/app.gs');
const body = (src, name) => { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); const j = src.indexOf('\nfunction ', i + 10); return src.slice(i, j < 0 ? undefined : j); };

function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), store = {}, ttl = {}, st = { locks: 0 };
  const blob = b => ({ _b: Buffer.from(b), getBytes: () => Array.from(Buffer.from(b)), getDataAsString: () => Buffer.from(b).toString('utf8') });
  fe.CacheService = { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v, t) => { store[k] = String(v); ttl[k] = t; }, putAll: o => { Object.keys(o).forEach(k => { store[k] = String(o[k]); }); }, getAll: ks => { const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } }) };
  const lk = fe.LockService.getScriptLock; fe.LockService = { getScriptLock: () => { const l = lk(), w = l.waitLock; l.waitLock = (...a) => { st.locks++; return w(...a); }; return l; } };
  const p2 = n => String(n).padStart(2, '0');
  fe.Utilities = { formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() - 5 * 3600000), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()), ss: p2(x.getUTCSeconds()) }; return pt.replace(/yyyy|MM|dd|HH|mm|ss/g, m => P[m]); },
    DigestAlgorithm: { SHA_256: 'SHA_256', SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (alg, s) => Array.from(crypto.createHash(alg === 'SHA_256' ? 'sha256' : 'sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    getUuid: () => crypto.randomUUID(), base64Encode: b => Buffer.from(b).toString('base64'), base64Decode: s => Array.from(Buffer.from(s, 'base64')),
    newBlob: b => blob(typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b)), gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)) };
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe), ex = G.ex;
  const tab = (name, headers, rows) => { const sh = ss.insertSheet(name); sh.getRange(1, 1, 1 + rows.length, headers.length).setValues([headers].concat(rows)); };
  tab('Tours', G.get('TOURS_HEADERS').concat(['Barco', 'Estado', 'Visto primero']), [['244132', 'Private Boat Tour', 'privado', '1463805', 'sí', '', 'catamaran', 'OK', '']]);
  tab('Tipos de cliente', ex.CT_HEADERS, [['1105001', 'Adult', 'pax', 'OK', '', '', '', '', '']]);
  tab('Campos', ex.CF_HEADERS, [['1889802', 'Number of people', 'personas', '', 'OK', '', '', '4', '', '', '']]);
  tab('Roles', ex.ROL_HEADERS, [['11', 'Capitan', 'Capitán', 'capitan', 'OK', '', '', '', '', '']]);
  const api = (fn, ...a) => JSON.parse(ex.doPost({ postData: { contents: JSON.stringify({ type: 'api', fn, args: a }) } }).text);
  return { ss, fe, G: ex, store, ttl, st, api };
}
const unlock = (e, code) => J(e.G.cfgAvUnlock('0000', code || '123456', code || '123456'));

test('verifying an existing code takes NO script lock; creating / changing it locks only around storing', () => {
  const e = env(), G = e.G;
  assert.strictEqual(e.st.locks, 0);
  unlock(e); assert.ok(e.st.locks >= 1, 'creating the code takes the lock');
  const t = J(G.cfgAvUnlock('0000', '123456')).token;
  e.st.locks = 0;
  for (let i = 0; i < 3; i++) assert.throws(() => G.cfgAvUnlock('0000', '000000'), /Código incorrecto/);
  G.cfgAvUnlock('0000', '123456'); G.cfgAvEstado('0000');
  assert.throws(() => G.cfgAvChangeCode('0000', t, '000000', '654321', '654321'), /Código incorrecto/);
  assert.strictEqual(e.st.locks, 0, 'no lock for any verification');
  G.cfgAvChangeCode('0000', t, '123456', '654321', '654321');
  assert.strictEqual(e.st.locks, 1, 'lock only to store the new code');
  e.fe.setLockBusy(true); // a rebuild holds the script lock: verifying still works
  assert.ok(J(G.cfgAvUnlock('0000', '654321')).ok);
});

test('no lockout after many wrong codes; the old state is gone from the server source', () => {
  const e = env(), G = e.G; unlock(e);
  for (let i = 0; i < 30; i++) assert.throws(() => G.cfgAvUnlock('0000', '111111'), /^Error: Código incorrecto$/);
  assert.ok(J(G.cfgAvUnlock('0000', '123456')).ok);
  assert.strictEqual(J(G.cfgAvEstado('0000')).bloqueado, false);
  assert.ok(!/cfglock|cfgbad|CFG_MAX_TRIES|CFG_LOCK_SECS/.test(gs));
  assert.ok(!/5 intentos|se bloquea 10 minutos|bloqueado:true|Demasiados\//.test(html) && !/Demasiados/.test(body(html, 'cfgPadFull') + body(html, 'cfgLock') + body(html, 'cfgCodeSheet')), 'no lockout UI (the general PIN rule of the login is separate)');
});

test('token lasts 6 h (21600 s) in the response and in the cache TTL', () => {
  const e = env(), r = unlock(e);
  assert.strictEqual(r.segundos, 21600);
  assert.strictEqual(e.ttl['cfgtok:' + r.token], 21600);
  assert.ok(/CFG_TOKEN_SECS = 21600/.test(gs));
});

test('cfgAvUnlock returns the config data under d (same as cfgAvGet); creating also returns it', () => {
  const e = env(), G = e.G, r = unlock(e);
  assert.ok(r.creado && r.d && Array.isArray(r.d.items) && r.d.items.length === 1 && Array.isArray(r.d.config));
  const r2 = J(G.cfgAvUnlock('0000', '123456')), g = J(G.cfgAvGet('0000', r2.token));
  assert.ok(!r2.creado);
  assert.deepStrictEqual(r2.d, g);
  assert.throws(() => G.cfgAvUnlock('0000', '000000'), /Código incorrecto/);
});

test('cfgAvGet body is cached by DATA_VER; rebuildPending is per request; a write through the API shows at once', () => {
  const e = env(), G = e.G, t = unlock(e).token;
  const g1 = J(G.cfgAvGet('0000', t)); assert.strictEqual(g1.rebuildPending, false);
  const keys = Object.keys(e.store).filter(k => /^rc:cfg:/.test(k)); assert.ok(keys.length >= 1, 'cached under rc:cfg:');
  // a change made behind the cache's back (no DATA_VER bump) is not seen: proves it is a hit
  const tours = e.ss.getSheetByName('Tours'); tours._d.rows[1][1] = 'Renamed behind the cache';
  assert.strictEqual(J(G.cfgAvGet('0000', t)).items[0].nombre, 'Private Boat Tour');
  // rebuildPending is not part of the cached body
  e.fe.props.REBUILD_PENDING = '1';
  assert.strictEqual(J(G.cfgAvGet('0000', t)).rebuildPending, true);
  assert.strictEqual(J(G.cfgAvUnlock('0000', '123456')).d.rebuildPending, true);
  delete e.fe.props.REBUILD_PENDING;
  assert.strictEqual(J(G.cfgAvGet('0000', t)).rebuildPending, false);
  // a bump of DATA_VER (what every API write does) recomputes
  G.bumpDataVer_();
  assert.strictEqual(J(G.cfgAvGet('0000', t)).items[0].nombre, 'Renamed behind the cache');
  // nocache option bypasses
  tours._d.rows[1][1] = 'Again';
  assert.strictEqual(J(G.cfgAvGet('0000', t, { nocache: true })).items[0].nombre, 'Again');
});

test('API: setConfigAvanzada through apiResponse_ bumps DATA_VER (next cfgAvGet is fresh); the cfgAv reads do not set FIN_DIRTY nor bump', () => {
  const e = env(), api = e.api, t = unlock(e).token;
  const a = api('cfgAvGet', '0000', t); assert.ok(a.ok && a.result.items[0].barco === 'catamaran');
  const v0 = e.fe.props.DATA_VER;
  api('cfgAvEstado', '0000'); api('cfgAvUnlock', '0000', '123456', ''); api('cfgAvGet', '0000', t);
  assert.strictEqual(e.fe.props.DATA_VER, v0, 'reads never bump');
  assert.strictEqual(e.fe.props.FIN_DIRTY, undefined, 'reads never set FIN_DIRTY');
  const w = api('setConfigAvanzada', '0000', t, 'items', '244132', 'barco', 'ponton'); assert.ok(w.ok, JSON.stringify(w));
  assert.notStrictEqual(e.fe.props.DATA_VER, v0, 'a write bumps');
  assert.strictEqual(api('cfgAvGet', '0000', t).result.items[0].barco, 'ponton');
  const h = api('cfgAvGet', '0000', t).result.historial; assert.ok(h.length >= 1);
  ['cfgAvEstado', 'cfgAvUnlock', 'cfgAvGet'].forEach(f => assert.ok(new RegExp(f + ': 1').test(gs.slice(gs.indexOf('const API_NO_FIN_'), gs.indexOf('\n', gs.indexOf('const API_NO_FIN_')))), f));
  // the other writers whose output cfgAvGet shows are not in API_NO_FIN_ (they bump through apiResponse_)
  const nf = gs.slice(gs.indexOf('const API_NO_FIN_'), gs.indexOf('\n', gs.indexOf('const API_NO_FIN_')));
  ['setConfig', 'saveConcepto', 'saveUser', 'setMapeo', 'setConfigAvanzada', 'cfgAvRevertir', 'cfgAvChangeCode', 'saveTarifa', 'saveProducto'].forEach(f => assert.ok(!new RegExp('\\b' + f + ': 1').test(nf), f + ' bumps'));
});

// ---------- client ----------
function loadPad() {
  const src = body(html, 'codePad');
  const ctx = { CPAD: null, esc: s => String(s), errMsg: e => String((e && e.message) || e), document: { getElementById: () => null }, setTimeout: f => f() };
  vm.createContext(ctx);
  vm.runInContext('var CPAD=null;' + src + ';this.codePad=codePad;this.get=()=>CPAD;', ctx);
  return ctx;
}
test('codePad: 6 dots, auto-submit on the 6th digit, ⌫, taps ignored while checking, fail clears, next advances, re-render keeps the digits', async () => {
  const c = loadPad(), seen = [];
  const onFull = (code, pd) => { seen.push(code); }, p = c.codePad({ id: 'x', title: 'T', onFull });
  assert.ok(/id="cpad"/.test(p.html()) && (p.html().match(/<i/g) || []).length === 6 && /data-cpk="0"/.test(p.html()) && /data-cpk="del"/.test(p.html()));
  '12345'.split('').forEach(k => p.key(k)); assert.deepStrictEqual(seen, []);
  p.key('del'); p.key('5'); assert.deepStrictEqual(seen, [], 'still 5 digits');
  assert.strictEqual((c.codePad({ id: 'x', title: 'T', onFull }).html().match(/class="on"/g) || []).length, 5, 're-render keeps typed digits');
  p.key('6'); assert.deepStrictEqual(seen, ['123456']);
  assert.strictEqual(p.busy, true); p.key('7'); p.key('del'); assert.strictEqual(p.val, '123456', 'taps ignored while checking');
  p.fail('Código incorrecto'); assert.strictEqual(p.val, ''); assert.strictEqual(p.busy, false); assert.strictEqual(p.bad, true); assert.ok(/class="cph bad"/.test(p.html()) && /Código incorrecto/.test(p.html()));
  p.key('1'); assert.strictEqual(p.hint, '', 'error text goes away with the first digit');
  p.next('Repite el código'); assert.strictEqual(p.title, 'Repite el código'); assert.strictEqual(p.val, '');
  ['x', 'a', ' '].forEach(k => p.key(k)); assert.strictEqual(p.val, '', 'only digits');
  const q = c.codePad({ id: 'y', title: 'Z', onFull: () => Promise.reject(new Error('boom')) });
  '123456'.split('').forEach(k => q.key(k)); await new Promise(r => setImmediate(r)); assert.strictEqual(q.hint, 'boom'); assert.strictEqual(q.busy, false);
});

test('pad wiring: lock screen, create (2 steps), change code (3 steps), keyboard, no inputs / OK button / "Entrar", prefetch, token kept', () => {
  const lock = body(html, 'cfgLock'), full = body(html, 'cfgPadFull'), sheetFn = body(html, 'cfgCodeSheet');
  assert.ok(/codePad\(\{id:'cfg'/.test(lock) && !/<input/.test(lock) && !/data-cfgunlock|Entrar/.test(lock));
  assert.ok(/Código de configuración/.test(lock) && /Crea un código de 6 dígitos/.test(lock) && /Repite el código/.test(lock));
  assert.ok(/No coinciden/.test(full) && /srv\('cfgAvUnlock'/.test(full) && /r\.d/.test(full) && /cfgApplyData\(r\.d\)/.test(full), 'unlock result used directly (no extra cfgAvGet)');
  assert.ok(/Código actual/.test(sheetFn) && /Código nuevo/.test(sheetFn) && /Repite el código nuevo/.test(sheetFn) && !/<input|sheetOk|ok:/.test(sheetFn));
  assert.ok(/data-cpk/.test(html) && /const cpk=on\('\[data-cpk\]'\)/.test(html));
  assert.ok(/CPAD\.key\(e\.key\)/.test(html) && /e\.key==='Backspace'[^}]*CPAD\.key\('del'\)/.test(html), 'physical keyboard');
  assert.ok(/\.cpad \.keys button\{touch-action:manipulation/.test(html) && /\.keys\{display:grid;grid-template-columns:repeat\(3,72px\)/.test(html));
  assert.ok(!/id="cfgC1"|id="ccA"|id="ccN"/.test(html) && !/function cfgUnlock\(/.test(html));
  // prefetch of the state after getData
  assert.ok(/rcPrefetch\(\);cfgPrefetch\(\)/.test(html) && /srv\('cfgAvEstado'\)/.test(body(html, 'cfgPrefetch')));
  assert.ok(/if\(!S\.cfg\.est\)\{render\(\);S\.cfg\.est=await srv\('cfgAvEstado'\)\}/.test(html), 'cfgEnter uses the prefetched state');
  // token kept on the device (token + expiry only), cleared on lock / logout / expiry
  assert.ok(/adv_ops_cfgtok:/.test(html) && /JSON\.stringify\(\{tok:S\.cfg\.tok,exp:S\.cfg\.exp\}\)/.test(html));
  assert.ok(/segundos\|\|21600/.test(html));
  assert.ok(/function cfgLockClear\(\)\{[^}]*cfgTokDrop\(\)/.test(html) && /data-cfglockn\]'\)\)\{cfgLockClear\(\)/.test(html) && /cfgLockClear\(\);S\.cfg\.est=\{set:true\};S\.cfg\.pad=null;closeSheet/.test(html));
  assert.ok('adv_ops_cfgtok:'.indexOf('adv_ops_c') === 0, 'cacheClear() on logout removes it');
  assert.ok(/cfgTokLoad\(pin\)/.test(body(html, 'start')) && /cfgTokLoad\(pin\)/.test(html.slice(html.indexOf('S.cfgAv=!!r.cfgAv;'), html.indexOf('S.cfgAv=!!r.cfgAv;') + 200)));
  const m = html.match(/function cfgTokSave[\s\S]{0,200}/)[0]; assert.ok(!/S\.cfg\.d/.test(m), 'data never stored');
  assert.ok(/Se bloquea sola a las 6 horas/.test(html) && !/a los 15 minutos/.test(html));
});

test('APP_VER = CACHE = v84', () => {
  assert.strictEqual(/const APP_VER='(v\d+)'/.exec(html)[1], 'v84'); assert.ok(sw.indexOf("const CACHE = 'al-ops-v84'") >= 0);
});
