// Round 54: warm getData cache, MAP_VER caches (mapeos + Usuarios), client instant open, phased rebuildAll with checkpoint, transient Google errors.
const assert = require('assert'), fs = require('fs'), path = require('path'), zlib = require('zlib'), vm = require('vm');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const code = read('apps-script/Code.gs'), app = read('apps-script/app.gs'), html = read('docs/index.html'), sw = read('docs/sw.js');
const W = ['2026-11-01', '2026-12-31'];

function utils() {
  const OFF = -5 * 3600000, p2 = n => String(n).padStart(2, '0');
  const blob = b => ({ _b: Buffer.from(b), getBytes: () => Array.from(Buffer.from(b)), getDataAsString: () => Buffer.from(b).toString('utf8') });
  return {
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (a, s) => Array.from(require('crypto').createHash('sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() + OFF), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    newBlob: b => blob(typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b)),
    gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)),
    base64Encode: b => Buffer.from(b).toString('base64'), base64Decode: s => Array.from(Buffer.from(s, 'base64'))
  };
}
// brokenAll: every key except the PIN guard throws (cache down); `only` = regexp of keys that throw
function cacheFake(o) {
  const store = {}, st = { store, puts: 0, gets: 0 };
  const down = k => { if (o && o.only && o.only.test(k)) throw new Error('cache down'); if (o && o.brokenAll && k !== 'badpin') throw new Error('cache down'); };
  return Object.assign(st, { svc: { getScriptCache: () => ({
    get: k => { down(k); st.gets++; return k in store ? store[k] : null; }, put: (k, v) => { down(k); st.puts++; store[k] = String(v); },
    putAll: obj => { Object.keys(obj).forEach(down); st.puts++; Object.keys(obj).forEach(k => { store[k] = String(obj[k]); }); },
    getAll: ks => { ks.forEach(down); const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } }) } });
}
function env(copts) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), cache = cacheFake(copts);
  fe.CacheService = cache.svc; fe.Utilities = utils();
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe);
  const post = p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } });
  F.DEPARTURES[9001].forEach(post); post(F.DEPARTURES[9002][0]);
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  G.ctx.ensureUsuarios_(ss); ss.getSheetByName('Usuarios').appendRow(['Jesús', '1234', 'op', 'sí']);
  G.ctx.bumpMapVer_(); G.ctx.bumpDataVer_();
  return { ss, fe, G, cache, post, api: (fn, args) => JSON.parse(G.ctx.apiResponse_({ fn, args }).text) };
}
const norm = d => { const o = J(d); delete o.now; if (o.sistema) { o.sistema.tiempos = null; ['lastRun', 'lastFin', 'lastFull', 'pendingSince'].forEach(k => delete o.sistema[k]); } return o; };
const steps = e => JSON.parse(e.fe.props.T_GD_STEPS);

test('versions: APP_VER = CACHE = v48 or later', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 48);
});

// ---------- 1. warm ----------
test('warm: the 15-min run leaves getData cached for the default window; first open is a hit and equals the no-cache result (admin and op)', () => {
  const e = env();
  e.G.ctx.setRebuildPending_(); // work to do
  const r = e.G.ctx.rebuildFinanzas(); assert.strictEqual(r.reconstruido, true);
  assert.ok(e.fe.props.WARM_VER && e.fe.props.T_WARM, 'warm recorded');
  const t = JSON.parse(e.fe.props.T_WARM); assert.ok(t.last >= 0 && t.at);
  for (const pin of ['0000', '1234']) {
    const hit = norm(e.G.ex.getData(pin, '', '')); assert.strictEqual(steps(e).mode, 'hit', 'first open after the run is a hit (' + pin + ')');
    assert.deepStrictEqual(hit, norm(e.G.ex.getData(pin, '', '', { nocache: true })));
  }
});
test('warm: skipped when nothing changed since the last warm; redone after a write; never from doPost; time-boxed', () => {
  const e = env();
  e.G.ctx.setRebuildPending_(); e.G.ctx.rebuildFinanzas();
  const w0 = e.fe.props.T_WARM, puts = e.cache.puts;
  e.G.ctx.rebuildFinanzas(); // nothing dirty: the prep step no longer bumps DATA_VER, so the warm cache survives the run
  assert.strictEqual(e.fe.props.T_WARM, w0); assert.strictEqual(e.cache.puts, puts, 'no new cache writes');
  assert.strictEqual(J(e.G.ctx.gdWarm_(e.ss, Date.now())).omitido, 'igual');
  e.api('addAjuste', ['0000', { i: 'agu', q: 3, d: '2026-12-02', motivo: 'Otro', nota: 'w', cid: 'w1' }]); // bumps DATA_VER
  e.G.ctx.rebuildFinanzas();
  assert.notStrictEqual(e.fe.props.WARM_VER.split('|')[0], undefined); assert.ok(e.cache.puts > puts, 'warmed again');
  e.G.ex.getData('0000', '', ''); assert.strictEqual(steps(e).mode, 'hit');
  // time box
  const ver = e.fe.props.DATA_VER; e.G.ctx.bumpDataVer_();
  assert.strictEqual(J(e.G.ctx.gdWarm_(e.ss, Date.now() - 5 * 60000)).omitido, 'tiempo');
  assert.strictEqual(e.fe.props.WARM_VER.split('|')[0] === e.fe.props.DATA_VER, false, 'not warmed');
  assert.ok(e.G.ctx.gdWarm_(e.ss, Date.now()).ok);
  assert.strictEqual(e.G.ctx.gdWarmOk_(1000, 1000 + 119000), true); assert.strictEqual(e.G.ctx.gdWarmOk_(1000, 1000 + 121000), false); // round 61: 120 s
  const dp = code.slice(code.indexOf('function doPost(e)'), code.indexOf('/** One Raw row'));
  assert.ok(!/gdWarm_/.test(dp), 'the webhook never warms');
  assert.ok(/gdWarm_\(SpreadsheetApp\.getActiveSpreadsheet\(\), RUN_T0_\)/.test(code) && /gdWarm_\(ss, t0\)/.test(app));
});
test('warm: window = what the app asks on start (getData default), cache error does not break the run', () => {
  const e = env({ brokenAll: true });
  e.G.ctx.setRebuildPending_(); const r = e.G.ctx.rebuildFinanzas(); assert.strictEqual(r.reconstruido, true);
  const w = J(e.G.ctx.gdVentana_('', '', '2026-12-05')); assert.deepStrictEqual(w, ['2026-11-14', '2026-12-12']);
  assert.deepStrictEqual(J(e.G.ctx.gdVentana_('2026-12-10', '2026-12-01', 'x')), ['2026-12-01', '2026-12-10']);
});

// ---------- 2. MAP_VER ----------
test('MAP_VER: rows encode/decode keeps Dates; cached loadMapeos_ equals the plain read (Dates included)', () => {
  const e = env();
  const rows = [[new Date(Date.UTC(2026, 11, 1)), 'a', 5, '', null, new Date(NaN)]];
  const back = e.G.ctx.rowsDec_(e.G.ctx.rowsEnc_(rows));
  assert.strictEqual(Object.prototype.toString.call(back[0][0]), '[object Date]'); assert.strictEqual(back[0][0].getTime(), Date.UTC(2026, 11, 1));
  assert.ok(isNaN(back[0][5].getTime())); assert.strictEqual(back[0][2], 5); assert.strictEqual(back[0][4], null);
  const plain = e.G.ctx.loadMapeos_(e.ss), c1 = e.G.ctx.loadMapeos_(e.ss, { cache: true }), c2 = e.G.ctx.loadMapeos_(e.ss, { cache: true });
  assert.deepStrictEqual(J(c1), J(plain)); assert.deepStrictEqual(J(c2), J(plain));
  const k = Object.keys(plain.field)[0]; assert.strictEqual(Object.prototype.toString.call(c2.field[k].visto), Object.prototype.toString.call(plain.field[k].visto));
  assert.ok(Object.keys(e.cache.store).some(x => /^map:/.test(x)), 'stored under map:<MAP_VER>');
  c2.field[k].uso = 'zzz'; assert.notStrictEqual(e.G.ctx.loadMapeos_(e.ss, { cache: true }).field[k].uso, 'zzz', 'every call gets a fresh object');
});
test('MAP_VER: getData identical with and without these caches (admin and op); cache down = normal read', () => {
  const a = env(), b = env({ brokenAll: true });
  for (const pin of ['0000', '1234']) {
    const x = norm(a.G.ex.getData(pin, W[0], W[1], { nocache: true })), x2 = norm(a.G.ex.getData(pin, W[0], W[1], { nocache: true })), y = norm(b.G.ex.getData(pin, W[0], W[1], { nocache: true }));
    assert.deepStrictEqual(x2, x); assert.deepStrictEqual(x, y, 'pin ' + pin);
  }
  assert.ok(Object.keys(a.cache.store).some(k => /^usr:/.test(k)), 'Usuarios rows cached');
});
test('MAP_VER: PIN check stays exact (wrong PIN, inactive user, numeric cell with lost zeros, user added by hand)', () => {
  const e = env(), g = pin => { try { return e.G.ex.getData(pin, W[0], W[1]).user.nombre; } catch (err) { return 'ERR ' + err.message; } };
  assert.strictEqual(g('0000'), 'Omri'); assert.strictEqual(g('9999'), 'ERR PIN incorrecto'); assert.strictEqual(g('000'), 'ERR PIN incorrecto');
  e.ss.getSheetByName('Usuarios').appendRow(['Lupe', 77, 'op', 'sí']); // PIN typed as a number: leading zeros lost → 0077
  assert.strictEqual(g('0077'), 'Lupe', 'added by hand: the miss re-reads the sheet');
  e.ss.getSheetByName('Usuarios').appendRow(['Baja', '4321', 'op', 'no']); assert.strictEqual(g('4321'), 'ERR PIN incorrecto');
  assert.strictEqual(e.G.ex.login('1234').ok, true); assert.strictEqual(e.G.ex.login('1235').ok, false);
});
test('MAP_VER: saveUser bumps — a new / deactivated user takes effect at once', () => {
  const e = env(); e.G.ex.getData('1234', W[0], W[1]); // fills the cache
  const v0 = e.fe.props.MAP_VER;
  const r = e.api('saveUser', ['0000', { nombre: 'Nuevo', pinNuevo: '5555', rol: 'op', activo: true }]); assert.strictEqual(r.ok, true);
  assert.notStrictEqual(e.fe.props.MAP_VER, v0);
  assert.strictEqual(e.G.ex.login('5555').ok, true);
  const r2 = e.api('saveUser', ['0000', { nombre: 'Jesús', rol: 'op', activo: false, original: 'Jesús' }]); assert.strictEqual(r2.ok, true);
  assert.strictEqual(e.G.ex.login('1234').ok, false, 'deactivated user cannot log in any more');
});
test('MAP_VER: a mapping change is visible in getData at once (setMapeo) and equals the no-cache result', () => {
  const e = env();
  const d0 = e.G.ex.getData('0000', W[0], W[1]); // M cached
  const campo = Object.keys(e.G.ctx.loadMapeos_(e.ss).field)[0];
  const v0 = e.fe.props.MAP_VER;
  const r = e.api('setMapeo', ['0000', 'campo', campo, { uso: 'ignorar' }]); assert.ok(r.ok, JSON.stringify(r));
  assert.notStrictEqual(e.fe.props.MAP_VER, v0);
  assert.strictEqual(e.G.ctx.loadMapeos_(e.ss, { cache: true }).field[campo].uso, 'ignorar');
  assert.deepStrictEqual(norm(e.G.ex.getData('0000', W[0], W[1])), norm(e.G.ex.getData('0000', W[0], W[1], { nocache: true })));
});
test('MAP_VER: wiring — every writer of the mapping tabs / Usuarios bumps it (and never throws)', () => {
  const body = (src, name) => { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); const j = src.indexOf('\nfunction ', i + 5); return src.slice(i, j < 0 ? undefined : j); };
  const bm = body(code, 'bumpMapVer_'); assert.ok(/setProperty\('MAP_VER'/.test(bm) && /catch/.test(bm));
  [[code, 'setRebuildPending_'], [code, 'registerUnknowns_'], [code, 'registerNames_'], [code, 'ensureMapeos_'], [app, 'mapeoWrite_'], [app, 'saveUser'], [app, 'ensureUsuarios_']]
    .forEach(([src, fn]) => assert.ok(/bumpMapVer_\(\)/.test(body(src, fn)), 'bump in ' + fn));
  const reg = body(code, 'registerNames_'); assert.strictEqual((reg.match(/bumpMapVer_\(\)/g) || []).length, 2, 'Afiliados + Recursos');
  assert.ok(/AFIL_TAB[\s\S]*bumpMapVer_\(\)[\s\S]*cfgLog_\(ss, u, 'afiliados'/.test(app), 'cfgApply_ afiliados');
  // the migrations that write Campos / Roles go through setRebuildPending_ (which bumps)
  ['migrateHoraExtra20261126_', 'migratePersonasPrivado20261127_', 'migrateTransporteCampo20261204_', 'migrateTrasladoCampos20261126_'].forEach(fn => assert.ok(/setRebuildPending_\(\)/.test(body(code, fn)), fn));
  const api = body(app, 'apiResponse_'); assert.ok(/MAP_WRITERS_\[String\(p\.fn\)\]\) bumpMapVer_\(\)/.test(api) && (api.match(/bumpMapVer_\(\)/g) || []).length >= 2, 'also when the call throws');
  ['setMapeo', 'setConfigAvanzada', 'cfgAvRevertir', 'saveUser'].forEach(fn => assert.ok(new RegExp(fn + ': true').test(app), fn));
  assert.ok(/loadMapeos_\(ss, \{ cache: true \}\)/.test(body(app, 'gdSharedBody_')), 'only getData reads through the cache');
  assert.ok(!/cache: true/.test(body(code, 'rebuildFinanzas_')) && !/cache: true/.test(body(code, 'doPost')), 'rebuilds and webhook read the tabs');
});

// ---------- 3. client ----------
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({strHash, cacheKey, cacheUsable, cacheEnvelope, agoLabel, CACHE_MAX_AGE})', {});
test('client: cache key per user and window; usable only for this user / version / age', () => {
  assert.notStrictEqual(U.cacheKey('0000', '', ''), U.cacheKey('1234', '', ''));
  assert.notStrictEqual(U.cacheKey('0000', '', ''), U.cacheKey('0000', '2026-11-01', '2026-12-01'));
  const now = 1e12, d = { user: { nombre: 'Omri' }, deps: [] };
  const env_ = pin => JSON.parse(U.cacheEnvelope(d, pin, 'v48', now, 2e6));
  assert.strictEqual(U.cacheUsable(env_('0000'), now + 1000, 'v48', '0000'), true);
  assert.strictEqual(U.cacheUsable(env_('0000'), now + 1000, 'v48', '1234'), false, 'another user');
  assert.strictEqual(U.cacheUsable(env_('0000'), now + 1000, 'v49', '0000'), false, 'another app version');
  assert.strictEqual(U.cacheUsable(env_('0000'), now + U.CACHE_MAX_AGE + 1, 'v48', '0000'), false, 'too old');
  assert.strictEqual(U.cacheUsable({ at: now, v: 'v48', k: U.strHash('0000'), d: {} }, now, 'v48', '0000'), false, 'no user');
  assert.strictEqual(U.cacheUsable(null, now, 'v48', '0000'), false);
});
test('client: size guard (> max → nothing stored), labels Actualizando… / Sin conexión', () => {
  const big = { user: { nombre: 'x' }, blob: 'x'.repeat(3000) };
  assert.strictEqual(U.cacheEnvelope(big, '0', 'v48', 1, 2000), null); assert.ok(U.cacheEnvelope(big, '0', 'v48', 1, 5000));
  assert.strictEqual(U.agoLabel(true, false, 'hace 2 min'), 'Actualizando…'); assert.strictEqual(U.agoLabel(false, true, 'hace 2 min'), 'Sin conexión');
  assert.strictEqual(U.agoLabel(true, true, 'x'), 'Sin conexión'); assert.strictEqual(U.agoLabel(false, false, 'hace 2 min'), 'hace 2 min'); assert.strictEqual(U.agoLabel(false, false, ''), '');
});
test('client wiring: instant open from cache with "Actualizando…", queue overlay kept, cache cleared on logout, try/catch', () => {
  const st = html.slice(html.indexOf('function start()'), html.indexOf('// ===== Render + events'));
  assert.ok(/cacheNewest\(pin\)/.test(st) && /S\.updating=true/.test(st) && /S\.updating=false/.test(st) && /S\.offline=/.test(st));
  assert.ok(/qLoad\(\);\s*\n?\s*const c=cacheNewest/.test(st) || /PIN=pin;qLoad\(\);\n  const c=cacheNewest/.test(st), 'queue loaded before the cached paint (applyData → qOverlay)');
  assert.ok(/function applyData[\s\S]*?qOverlay\(\)/.test(html));
  const lo = html.slice(html.indexOf('function logout('), html.indexOf('async function pinKey'));
  assert.ok(/cacheClear\(\)/.test(lo) && /PIN=''/.test(lo));
  assert.ok(/function cacheSave[\s\S]*?catch\(e\)\{\}/.test(html) && /function cacheRead[\s\S]*?catch\(e\)\{return null\}/.test(html));
  assert.ok(/agoLabel\(!!S\.updating\|\|\(S\.rcN\|\|0\)>0,!!S\.offline/.test(html));
});

// ---------- 4. phased rebuild ----------
const tabDump = e => {
  const out = {};
  ['Reservas', 'Salidas', 'Bitácora', 'Tripulación', 'Costos salida', 'Externos', 'Eventuales', 'Resumen semanal', 'Control días', 'Stock', 'Estimados'].forEach(n => {
    const sh = e.ss.getSheetByName(n); out[n] = sh ? sh._d.rows.map(r => r.map(v => (v instanceof Date || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z$/.test(String(v)) ? 'D' : v))) : null;
  });
  return out;
};
const oneRun = e => { e.G.ctx.RUN_T0_ = Date.now() - 3600000; return J(e.G.ctx.rebuildAll({ fases: true })); }; // an hour "used" → only the first phase of each run
test('pure: rebuildEstado_ resumes only when pending + same generation; puede iniciar by budget and reserve', () => {
  const E = e => J(loadGs([code]).ex.rebuildEstado_(e));
  assert.deepStrictEqual(E({}), { fase: 1, gen: '', reinicio: false });
  assert.deepStrictEqual(E({ REBUILD_PENDING: '1', PENDING_GEN: 'g1', REBUILD_GEN: 'g1', REBUILD_PHASE: '2' }), { fase: 2, gen: 'g1', reinicio: false });
  assert.deepStrictEqual(E({ REBUILD_PENDING: '1', PENDING_GEN: 'g2', REBUILD_GEN: 'g1', REBUILD_PHASE: '3' }), { fase: 1, gen: 'g2', reinicio: true }, 'a new request restarts');
  assert.deepStrictEqual(E({ PENDING_GEN: 'g1', REBUILD_GEN: 'g1', REBUILD_PHASE: '2' }), { fase: 1, gen: 'g1', reinicio: true }, 'pending cleared by hand → fresh');
  const X = loadGs([code]).ex;
  assert.strictEqual(X.rebuildPuedeIniciar_(2, 1e9, true), true, 'the first phase of a run always starts');
  assert.strictEqual(X.rebuildPuedeIniciar_(2, 239000, false), true); assert.strictEqual(X.rebuildPuedeIniciar_(2, 241000, false), false);
  assert.strictEqual(X.rebuildPuedeIniciar_(3, 95000, false), false, 'finanzas starts earlier (reserve, round 61: < 90 s)'); assert.strictEqual(X.rebuildPuedeIniciar_(3, 85000, false), true);
});
test('phased rebuild: 3 runs, checkpoint after each, pending cleared only at the end, result == one-shot rebuildAll', () => {
  const a = env(), b = env();
  a.G.ex.rebuildAll();
  b.G.ctx.setRebuildPending_();
  const r1 = oneRun(b); assert.deepStrictEqual([r1.completo, r1.fase], [false, 2]);
  assert.strictEqual(b.fe.props.REBUILD_PHASE, '2'); assert.strictEqual(b.fe.props.REBUILD_PENDING, '1'); assert.strictEqual(b.G.ctx.rebuildEnCurso_(), true);
  const r2 = oneRun(b); assert.deepStrictEqual([r2.completo, r2.fase], [false, 3]); assert.strictEqual(b.fe.props.REBUILD_PENDING, '1');
  let r3 = oneRun(b); for (let i = 0; i < 6 && !r3.completo; i++) r3 = oneRun(b); // round 78: phase 3 (finanzas) is pieced: with an hour 'used' each run does ONE piece
  assert.strictEqual(r3.completo, true);
  assert.strictEqual(b.fe.props.REBUILD_PENDING, undefined, 'cleared by the last phase'); assert.strictEqual(b.fe.props.REBUILD_PHASE, undefined);
  assert.ok(b.fe.props.LAST_FULL && b.fe.props.T_FULL, 'bookkeeping at the end');
  assert.deepStrictEqual(J(tabDump(b)), J(tabDump(a)), 'same tabs as the one-shot rebuild'); // J: Estimados rows come from each sandbox realm
  // everything in one run when there is time
  const c = env(); c.G.ctx.setRebuildPending_(); c.G.ctx.RUN_T0_ = Date.now(); const rc = J(c.G.ctx.rebuildAll({ fases: true })); assert.strictEqual(rc.completo, true);
  assert.deepStrictEqual(J(tabDump(c)), J(tabDump(a)));
  // one-shot keeps its old contract
  assert.strictEqual(typeof a.G.ex.rebuildAll(), 'number');
});
test('phased rebuild: a new REBUILD_PENDING during the run restarts from phase 1; one set during the last phase stays pending', () => {
  const e = env(); e.G.ctx.setRebuildPending_();
  oneRun(e); assert.strictEqual(e.fe.props.REBUILD_PHASE, '2');
  e.G.ctx.setRebuildPending_(); // a webhook / config change asked for a new rebuild
  assert.strictEqual(J(e.G.ctx.rebuildEstado_(e.G.ctx.PropertiesService.getScriptProperties().getProperties())).fase, 1);
  const r = oneRun(e); assert.deepStrictEqual([r.completo, r.fase], [false, 2], 'restarted: phase 1 again');
  for (let i = 0; i < 8 && e.fe.props.REBUILD_PENDING; i++) oneRun(e); assert.strictEqual(e.fe.props.REBUILD_PENDING, undefined);
  // pending set while the last phase runs (rebuildFinanzas_ calls it, like a migration would)
  const f = env(); f.G.ctx.setRebuildPending_(); const orig = f.G.ctx.rebuildFinanzas_;
  f.G.ctx.rebuildFinanzas_ = function (o) { const x = orig.call(this, o); if (!x || x.completo !== false) f.G.ctx.setRebuildPending_(); return x; };
  let rl = oneRun(f); for (let i = 0; i < 8 && !rl.completo; i++) rl = oneRun(f);
  assert.strictEqual(rl.completo, true); assert.strictEqual(f.fe.props.REBUILD_PENDING, '1', 'not cleared: something new asked meanwhile'); assert.strictEqual(f.fe.props.REBUILD_PHASE, undefined);
});
test('phased rebuild: started without pending (seeded) marks it pending first; recalcular reports parcial', () => {
  const e = env(); assert.strictEqual(e.fe.props.REBUILD_PENDING, undefined);
  oneRun(e); assert.strictEqual(e.fe.props.REBUILD_PENDING, '1'); for (let i = 0; i < 8 && e.fe.props.REBUILD_PENDING; i++) oneRun(e); assert.strictEqual(e.fe.props.REBUILD_PENDING, undefined);
  const g = env(); g.G.ctx.setRebuildPending_(); g.G.ctx.REBUILD_BUDGET_MS; vm.runInContext('REBUILD_BUDGET_MS = 0', g.G.ctx);
  const r1 = g.api('recalcular', ['0000']); assert.strictEqual(r1.ok, true); assert.deepStrictEqual([r1.result.full, r1.result.parcial], [true, true]);
  assert.strictEqual(g.fe.props.REBUILD_PHASE, '2');
  const r2 = g.api('recalcular', ['0000']); const r3 = g.api('recalcular', ['0000']);
  assert.strictEqual(r3.result.parcial, false); assert.strictEqual(g.fe.props.REBUILD_PENDING, undefined);
  assert.throws(() => g.G.ex.recalcular('1234'), /admin/);
});
test('trigger: with no time budget each 15-min run does one phase (REBUILD_PHASE survives), warm only when complete', () => {
  const e = env(); e.G.ctx.setRebuildPending_(); vm.runInContext('REBUILD_BUDGET_MS = 0', e.G.ctx);
  let r = J(e.G.ctx.rebuildFinanzas()); assert.deepStrictEqual([r.reconstruido, r.parcial, r.fase], [false, true, 2]); assert.strictEqual(e.fe.props.WARM_VER, undefined, 'no warm on a partial run');
  r = J(e.G.ctx.rebuildFinanzas()); assert.strictEqual(r.fase, 3);
  r = J(e.G.ctx.rebuildFinanzas()); assert.strictEqual(r.reconstruido, true); assert.ok(e.fe.props.WARM_VER, 'warm after the last phase');
  assert.strictEqual(e.fe.props.REBUILD_PENDING, undefined);
  const body = code.slice(code.indexOf('function rebuildFinanzasCuerpo_'), code.indexOf('/** A phased rebuild'));
  assert.ok(/rebuildAll\(\{ fases: true \}\)/.test(body) && !/clearRebuildPending_\(\)/.test(body.replace(/\/\/.*$/gm, '')), 'the last phase clears the flag, not the trigger');
});

// ---------- 5. transient Google errors ----------
test('transient: esErrorTemporal_ patterns', () => {
  const X = loadGs([code]).ex;
  ['Service Spreadsheets failed while accessing document with id 1vGIH', 'Exception: Service error: Spreadsheets', 'Service timed out: Spreadsheets', 'Server error occurred. Please try again', 'Internal error encountered.'].forEach(m => assert.strictEqual(X.esErrorTemporal_(new Error(m)), true, m));
  ['Cannot read properties of undefined', 'PIN incorrecto', 'Exceeded maximum execution time'].forEach(m => assert.strictEqual(X.esErrorTemporal_(new Error(m)), false, m));
});
test('transient: the trigger logs ONE "Error temporal de Google (se reintenta)" row and ends; the checkpoint is untouched; other errors are re-thrown', () => {
  const e = env(); e.G.ctx.setRebuildPending_(); oneRun(e); const phase = e.fe.props.REBUILD_PHASE; assert.strictEqual(phase, '2');
  const orig = e.G.ctx.rebuildPrep_, errN = () => { const sh = e.ss.getSheetByName('Errores'); return sh ? sh._d.rows.filter(r => /Error temporal de Google \(se reintenta\)/.test(String(r[2]))).length : 0; };
  e.G.ctx.rebuildPrep_ = () => { throw new Error('Service Spreadsheets failed while accessing document with id abc'); };
  const r = J(e.G.ctx.rebuildFinanzas()); assert.deepStrictEqual(r, { temporal: true });
  assert.strictEqual(errN(), 1); assert.strictEqual(e.fe.props.REBUILD_PHASE, phase); assert.strictEqual(e.fe.props.REBUILD_PENDING, '1');
  assert.ok(e.G.ctx.esperaErr_(e.ss.getSheetByName('Errores')._d.rows.slice(-1)[0][2]), 'counted as an espera, not as a webhook error');
  e.G.ctx.rebuildPrep_ = () => { throw new Error('boom: real bug'); };
  assert.throws(() => e.G.ctx.rebuildFinanzas(), /real bug/); assert.strictEqual(errN(), 1, 'real errors are not relabelled');
  e.G.ctx.rebuildPrep_ = orig; e.G.ctx.rebuildFinanzas(); assert.ok(true, 'next run retries');
  const fin = oneRun(e); assert.ok(fin.fase === 3 || fin.completo !== undefined);
});
test('wiring: Sistema tab shows the new keys; T_WARM / MAP_VER in SISTEMA_KEYS', () => {
  const X = loadGs([code]).ex; ['MAP_VER', 'T_WARM', 'WARM_VER', 'REBUILD_PHASE', 'PENDING_GEN', 'REBUILD_GEN'].forEach(k => assert.ok(X.SISTEMA_KEYS.indexOf(k) >= 0, k));
});
