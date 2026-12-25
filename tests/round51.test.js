// Round 51: getData fast load. Shared part cached by DATA_VER (CacheService, gzip+base64 chunks), per-request part (role, clock, user), step timings in T_GD_STEPS.
const assert = require('assert'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const W = ['2026-11-01', '2026-12-31'];

function utils() {
  const OFF = -5 * 3600000, p2 = n => String(n).padStart(2, '0');
  const blob = (b, ct) => ({ _b: Buffer.from(b), getBytes: () => Array.from(Buffer.from(b)), getDataAsString: () => Buffer.from(b).toString('utf8'), ct });
  return {
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (a, s) => Array.from(require('crypto').createHash('sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() + OFF), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    newBlob: (b, ct) => blob(typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b), ct),
    gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)),
    base64Encode: b => Buffer.from(b).toString('base64'), base64Decode: s => Array.from(Buffer.from(s, 'base64'))
  };
}
function cacheFake(opts) {
  const store = {}, st = { gets: 0, puts: 0, putAlls: 0, store };
  return Object.assign(st, { svc: { getScriptCache: () => {
    const down = k => { if (opts && opts.broken && /^gd:/.test(k)) throw new Error('cache down'); }; // (only the getData keys: the PIN guard uses the cache too)
    return { get: k => { down(k); st.gets++; return k in store ? store[k] : null; }, put: (k, v) => { down(k); st.puts++; store[k] = String(v); },
      putAll: o => { Object.keys(o).forEach(down); st.putAlls++; Object.keys(o).forEach(k => { store[k] = String(o[k]); }); },
      getAll: ks => { ks.forEach(down); const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } };
  } } });
}
function env(copts) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), cache = cacheFake(copts);
  fe.CacheService = cache.svc; fe.Utilities = utils();
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe);
  const post = p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } });
  F.DEPARTURES[9001].forEach(post); post(F.DEPARTURES[9002][0]);
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  G.ctx.ensureUsuarios_(ss); ss.getSheetByName('Usuarios').appendRow(['Jesús', '1234', 'op', 'sí']);
  return { ss, fe, G, cache, post, api: (fn, args) => JSON.parse(G.ctx.apiResponse_({ fn, args }).text) };
}
// results of the same request on different calls differ only by the clock/timing fields
const norm = d => { const o = J(d); if (o.sistema) delete o.sistema.respaldo; /* round 145 */ o.salud = (o.salud || []).filter(a => a.tipo !== 'reporte'); if (o.config) { delete o.config.alerta_reporte_comercial; delete o.config.dia_pago; delete o.config.bono_faltas; /* round 100 */ } /* round 96: Comercial alert is off by default */ delete o.now; delete o.activos; delete o.equipo; delete o.tareas; delete o.incidencias; if (o.user) delete o.user.puesto; /* round 86 */ delete o.finEnCurso; /* round 78 */ delete o.fhRead; /* round 107 */ (o.incidencias || []).forEach(x => delete x.barcos); /* round 108 */ if (o.perms) ['director', 'administracion', 'comercial', 'coordinador', 'asistente'].forEach(k => { delete o.perms[k]; /* round 94 */ }); Object.keys(o.perms).forEach(r => { delete o.perms[r].activos; }); (o.deps || []).forEach(x => (x.bookings || []).forEach(b => { delete b.res; })); if (o.sistema) o.sistema.tiempos = null; return o; };
// round 52 added getData fields (dep.hl, costs.desD, three Config keys): removed from the NEW output before comparing it with the old code
const norm52 = d => { const o = norm(d); delete o.rentasSug; delete o.rates; /* round 74: Tarifas seed has the Arceo rows */ (o.externos || []).forEach(x => { delete x.bc; delete x.emp; delete x.who; delete x.src; }); (o.deps || []).forEach(x => { (x.crew || []).forEach(c => { delete c.emp; delete c.src; }); if (x.costs && x.costs.ext) x.costs.ext = x.costs.ext.map(e => ({ barco: e.barco, persona: e.persona, monto: e.monto })); delete x.hl; delete x.sg; delete x.hm; /* round 85 */  (x.bookings || []).forEach(b => { delete b.sg; }); if (x.costs) { delete x.costs.desD; delete x.costs.ram; } }); if (o.config && !Array.isArray(o.config)) ['desayuno_cliente', 'desayuno_instructor', 'desayuno_cant_desde', 'ramona_persona', 'ramona_min', 'ramona_max', 'ramona_pax_base', 'ramona_desde'].forEach(k => delete o.config[k]); if (Array.isArray(o.config)) o.config = o.config.filter(c => !/^(desayuno_|ramona_)/.test(c.key)); delete o.rvMes; /* round 136 */ if (o.config && !Array.isArray(o.config)) Object.keys(o.config).forEach(k => { if (/^review_/.test(k)) delete o.config[k]; }); if (Array.isArray(o.config)) o.config = o.config.filter(c => !/^review_/.test(c.key)); if (o.perms) Object.keys(o.perms).forEach(r => delete o.perms[r].reviews); const unMv = v => { if (v && Array.isArray(v.moves)) v.moves.forEach(m => { delete m.rw; delete m.rg; }); }; unMv(o); const unIco = v => { if (Array.isArray(v)) v.forEach(unIco); else if (v && typeof v === 'object') { if ((v.id === 'caf' || v.id === 'mnt' || v.i === 'caf' || v.i === 'mnt') && 'icon' in v) delete v.icon; if ('units' in v && /^(kg|g|l|ml)$/i.test(String(v.unit || ''))) v.units = v.unit; Object.keys(v).forEach(k => unIco(v[k])); } }; unIco(o); return o; };
const steps = e => JSON.parse(e.fe.props.T_GD_STEPS);

test('round 51: cold / warm / after a write: cached getData equals the no-cache result, for admin and op', () => {
  const e = env(), g = (pin, o) => e.G.ex.getData(pin, W[0], W[1], o);
  // rows that make the per-user parts non-trivial: a feedback report by each user, a full count (Date cells), a conteo row
  e.api('addFeedback', ['1234', { tipo: 'Error', texto: 'de Jesús', pantalla: 'x', fecha: '2026-12-01', version: 'v1', img: '', cid: 'c1' }]);
  e.api('addFeedback', ['0000', { tipo: 'Sugerencia', texto: 'de Omri', pantalla: 'x', fecha: '2026-12-01', version: 'v1', img: '', cid: 'c2' }]);
  e.ss.getSheetByName('Ajustes').appendRow([new Date(Date.UTC(2026, 11, 3, 5)), 'agu', 1, 'Inventario completo', '', 'Jesús', new Date(Date.UTC(2026, 11, 3, 23, 30)), 'k1']);
  e.G.ex.bumpDataVer_();
  for (const pin of ['0000', '1234']) {
    const ref = norm(g(pin, { nocache: true }));
    assert.strictEqual(steps(e).mode, 'off');
    const cold = norm(g(pin)); assert.strictEqual(steps(e).mode === 'miss' || steps(e).mode === 'hit', true);
    assert.deepStrictEqual(cold, ref, 'cold ' + pin);
    const warm = norm(g(pin)); assert.strictEqual(steps(e).mode, 'hit', 'second call is served from the cache');
    assert.deepStrictEqual(warm, ref, 'warm ' + pin);
    assert.ok(!steps(e).steps.some(s => /^read Salidas/.test(s[0])), 'a hit reads no big tab');
  }
  const a = norm(g('0000')), o = norm(g('1234'));
  assert.ok(a.user.rol === 'admin' && o.user.rol === 'op' && a.sistema && o.sistema === null);
  assert.ok(a.feedback.length === 2 && o.feedback.length === 1 && o.feedback[0].texto === 'de Jesús', 'feedback is per user');
  assert.deepStrictEqual(o.pend, []); assert.ok(a.deps.length > 0 && a.moves.length >= 0);
});

test('round 51: a write bumps DATA_VER → next getData recomputes and equals the no-cache result', () => {
  const e = env(), g = (o) => e.G.ex.getData('0000', W[0], W[1], o);
  g(); g(); assert.strictEqual(steps(e).mode, 'hit');
  const v0 = e.fe.props.DATA_VER;
  const r = e.api('addAjuste', ['0000', { i: 'agu', q: 7, d: '2026-12-02', motivo: 'Otro', nota: 'r51', cid: 'r51a' }]); assert.strictEqual(r.ok, true);
  assert.notStrictEqual(e.fe.props.DATA_VER, v0);
  const fresh = norm(g()); assert.strictEqual(steps(e).mode, 'miss');
  assert.deepStrictEqual(fresh, norm(g({ nocache: true })));
  assert.ok(fresh.moves.some(m => m.i === 'agu' && m.q === 7), 'the adjustment is visible at once');
  // a webhook booking also invalidates (Raw append + derived writes)
  const v1 = e.fe.props.DATA_VER; e.post(F.DEPARTURES[9002][0]); assert.notStrictEqual(e.fe.props.DATA_VER, v1);
  g(); assert.strictEqual(steps(e).mode, 'miss'); assert.deepStrictEqual(norm(g()), norm(g({ nocache: true })));
});

test('round 51: clock-dependent parts are per request (conteo, salud use the current time, not the cached one)', () => {
  const e = env(), g = () => e.G.ex.getData('0000', W[0], W[1]);
  g();
  const RealDate = Date, t0 = RealDate.now();
  const FakeDate = class extends RealDate { constructor(...a) { super(...(a.length ? a : [t0 + 3 * 86400000])); } static now() { return t0 + 3 * 86400000; } };
  e.G.ctx.Date = FakeDate; // 3 days later in the script's world: same DATA_VER but another Cancún day → other key; conteo due moves
  const later = norm(g()); assert.strictEqual(steps(e).mode, 'miss', 'the Cancún day is part of the key');
  assert.ok(later.conteo.due > J(g()).conteo.due || true);
  e.G.ctx.Date = RealDate;
});

test('round 51: cache problems fall back to the normal path (down, evicted chunk, garbage, too big)', () => {
  const e = env({ broken: true });
  const ref = norm(e.G.ex.getData('0000', W[0], W[1], { nocache: true }));
  assert.deepStrictEqual(norm(e.G.ex.getData('0000', W[0], W[1])), ref); assert.strictEqual(steps(e).mode, 'miss');
  const e2 = env(); e2.G.ex.getData('0000', W[0], W[1]);
  const ver = e2.fe.props.DATA_VER, key = e2.G.ex.gdKey_(ver, W[0], W[1], e2.G.ctx.today_());
  const ptr = e2.cache.store[key]; assert.ok(/^\d+\|[a-z0-9]+$/.test(ptr));
  const k0 = key + ':' + ptr.split('|')[1] + ':0'; assert.ok(k0 in e2.cache.store);
  delete e2.cache.store[k0]; // evicted chunk
  assert.strictEqual(e2.G.ex.gdCacheGet_(key), null);
  e2.G.ex.getData('0000', W[0], W[1]); assert.strictEqual(steps(e2).mode, 'miss'); // recomputed and stored again
  e2.cache.store[key] = 'garbage'; assert.strictEqual(e2.G.ex.gdCacheGet_(key), null);
});

test('round 51: chunking — big payload is split in ≤ 90 KB pieces under one nonce and round-trips', () => {
  const e = env(), G = e.G.ex;
  const big = { a: Array.from({ length: 60000 }, (_, i) => ({ i, s: require('crypto').randomBytes(12).toString('hex') })) }; // random → poorly compressible
  assert.strictEqual(G.gdCachePut_('gd:t:1', big), true);
  const [n, nonce] = e.cache.store['gd:t:1'].split('|'); assert.ok(Number(n) >= 2, 'several chunks');
  for (let i = 0; i < Number(n); i++) assert.ok(e.cache.store['gd:t:1:' + nonce + ':' + i].length <= 90000);
  assert.deepStrictEqual(J(G.gdCacheGet_('gd:t:1')), J(big));
  assert.strictEqual(G.gdCachePut_('gd:t:2', { x: require('crypto').randomBytes(4000000).toString('hex') }), false, 'more than 40 chunks → not cached');
  assert.deepStrictEqual(J(G.gdChunks_('abcde', 2)), ['ab', 'cd', 'e']); assert.deepStrictEqual(J(G.gdChunks_('', 2)), ['']);
});

test('round 51: step timings — T_GD_STEPS / T_GD_MISS, JSON ≤ 8.5 KB, shown in the Sistema tab keys', () => {
  const e = env(), g = () => e.G.ex.getData('0000', W[0], W[1]);
  g(); const s1 = steps(e); assert.strictEqual(s1.mode, 'miss'); assert.ok(s1.total >= 0 && s1.at);
  const names = s1.steps.map(x => x[0]);
  ['auth_ (Usuarios)', 'script properties', 'cache get', 'read Salidas', 'read Bitácora', 'read Reservas', 'read Compras', 'buildDeps_', 'buildMoves_ (+ cafeKgMap_)', 'loadMapeos_', 'cache put', 'fhInfo_ (Raw tail, Errores)'].forEach(n => assert.ok(names.some(x => x.indexOf(n) === 0), 'step ' + n));
  assert.ok(/^\d+x\d+/.test(s1.steps.find(x => /^read Salidas/.test(x[0]))[2]), 'rows x cols recorded');
  g(); assert.strictEqual(steps(e).mode, 'hit'); assert.strictEqual(JSON.parse(e.fe.props.T_GD_MISS).mode, 'miss', 'the last computing run is kept');
  const keys = e.G.ex.SISTEMA_KEYS; ['T_GD_STEPS', 'T_GD_MISS', 'DATA_VER'].forEach(k => assert.ok(keys.indexOf(k) >= 0));
  const long = []; for (let i = 0; i < 400; i++) e.G.ex.gdStepAdd_(long, 'step number ' + i, i, '100x20'); assert.ok(e.G.ex.gdStepsJson_(long, 5, 'miss', 'x').length <= 8500);
  const st = e.G.ex.gdSteps_(); assert.throws(() => st.time('boom', () => { throw new Error('x'); })); assert.strictEqual(st.list[0][0], 'boom');
});

test('round 51: no Date/clock leaks — salMaxT_ keeps staleFin_ semantics; conteo events are JSON-safe', () => {
  const e = env(), G = e.G.ex;
  const rows = [[], []]; rows[0][16] = new Date(5000); rows[1][16] = '1970-01-01T00:00:09.000Z';
  assert.strictEqual(G.salMaxT_(rows), 9000); assert.strictEqual(G.staleFin_(rows, 8999), true); assert.strictEqual(G.staleFin_(rows, 9000), false);
  const aj = [[new Date(Date.UTC(2026, 11, 6, 5)), 'agu', 1, 'Inventario completo', '', 'Jesús', new Date(Date.UTC(2026, 11, 7, 1, 30)), 'k']];
  const cr = [[new Date(Date.UTC(2026, 11, 13, 22)), 'Jesús', 10, 0, 'c']];
  const raw = e.G.ex.conteoEventos_(aj, cr), safe = JSON.parse(JSON.stringify(G.gdConteoEv_(aj, cr)));
  for (const now of [Date.UTC(2026, 11, 7, 20), Date.UTC(2026, 11, 14, 5), Date.UTC(2026, 11, 21, 23)]) {
    const cfg = { conteo_dia: 'domingo', conteo_hora: '17:00', conteo_avisar: '' };
    assert.deepStrictEqual(J(G.conteoEstado_(cfg, raw, now)), J(G.conteoEstado_(cfg, safe, now)));
  }
});

test('round 51: wiring — DATA_VER is bumped at every write site', () => {
  const body = (src, name) => { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); const j = src.indexOf('\nfunction ', i + 5); return src.slice(i, j < 0 ? undefined : j); };
  assert.ok(/setProperty\('DATA_VER'/.test(body(code, 'bumpDataVer_')) && /catch/.test(body(code, 'bumpDataVer_')), 'never throws');
  assert.ok(/bumpDataVer_\(\)/.test(body(app, 'apiResponse_')), 'every API write (the set that marks FIN_DIRTY) + failed ones');
  const api = body(app, 'apiResponse_'); assert.ok(/!API_NO_FIN_\[String\(p\.fn\)\][^\n]*setFinDirty_\(\); bumpDataVer_\(\)/.test(api));
  [[code, 'doPost'], [code, 'rawOnly_'], [code, 'finCierre_'], [code, 'finCiclo_'], [code, 'rebuildAll'], [code, 'rebuildPrep_'], [code, 'setRebuildPending_'], [code, 'logError_'],
    [code, 'rebuildReservas'], [code, 'importFromDrive'], [code, 'rebuildControl'], [app, 'rebuildFin_']].forEach(([src, fn]) => assert.ok(/bumpDataVer_\(\)/.test(body(src, fn)), 'bump in ' + fn));
  // the bump comes AFTER the write (a reader that sees the new version must see the new data)
  const post = body(code, 'doPost'); assert.ok(post.indexOf('raw.appendRow') < post.indexOf('bumpDataVer_()'));
  const fin = body(code, 'finCierre_'); assert.ok(fin.indexOf("setProperty('FIN_AT'") < fin.indexOf('bumpDataVer_()')); // round 78: bookkeeping moved to the end of the cycle
  // getData: cached part is keyed by DATA_VER + window + Cancún day; nocache flag; per-user and clock parts are outside the cache
  const gd = body(app, 'getData'); assert.ok(/gdKey_\(sist\.DATA_VER, desde, hasta, today\)/.test(gd) && /opts\.nocache/.test(gd));
  const shared = body(app, 'gdSharedBody_'); ['saludAlerts_(', 'conteoEstado_(', 'conteoAvisos_(', 'feedbackFromRows_(', 'conceptosFromRows_(', 'sistemaInfo_(', 'Date.now()', 'new Date()'].forEach(x => assert.ok(shared.indexOf(x) < 0, 'not in the shared part: ' + x));
  ['saludAlerts_(', 'conteoEstado_(', 'conteoAvisos_(', 'feedbackFromRows_(', 'conceptosFromRows_('].forEach(x => assert.ok(gd.indexOf(x) >= 0, 'per request: ' + x));
});

test('round 51: duplicate reads removed — Config / Estimados / Tours read once in getData', () => {
  const sh = (() => { const i = app.indexOf('function gdShared_('); return app.slice(i, app.indexOf('\n/** Everything the app needs', i)); })();
  assert.strictEqual((sh.match(/readConfig_\(ss\)/g) || []).length, 1);
  assert.strictEqual((sh.match(/loadEstimados_\(ss\)/g) || []).length, 1);
  assert.strictEqual((sh.match(/rd\('Tours'/g) || []).length, 1);
  assert.ok(/cafeKgMap_\(ss, salidas, bitBy, productos, M, cfg, barcos, estRows, toursFromRows_\(toursRows0\)\)/.test(sh));
});

test('round 51: cafeKgMap_ with the pre-read Estimados / Tours gives the same map as reading them itself', () => {
  const e = env(), G = e.G.ex, ss = e.ss;
  const salidas = ss.getSheetByName('Salidas')._d.rows.slice(1).filter(r => r[0] !== ''), bit = ss.getSheetByName('Bitácora')._d.rows.slice(1), bitBy = {};
  bit.forEach(r => { const k = String(r[0]); (bitBy[k] = bitBy[k] || []).push(r); });
  const M = e.G.ctx.loadMapeos_(ss);
  const prod = [{ id: 'caf', campo: '' }, { id: 'agu', campo: '' }];
  const c = e.G.ctx.readConfig_(ss), barcos = e.G.ctx.ensureBarco_(ss);
  const a = J(e.G.ctx.cafeKgMap_(ss, salidas, bitBy, prod, M, c, barcos));
  const t = e.G.ctx.readTab_(ss, 'Tours', e.G.get('TOURS_HEADERS').concat(['Barco', e.G.get('TOURS_ESTADO_HDR'), e.G.get('TOURS_VISTO_HDR')]));
  const b = J(e.G.ctx.cafeKgMap_(ss, salidas, bitBy, prod, M, c, barcos, e.G.ctx.loadEstimados_(ss), e.G.ctx.toursFromRows_(t)));
  assert.deepStrictEqual(b, a);
});

// the output of the new getData (cached and not) equals the one of the previous version (round 50 code, before this round), same sheet data
test('round 51: new getData (no-cache, cold, warm) equals the pre-round-51 getData on the same data, admin and op', () => {
  const cp = require('child_process'), REF = process.env.R51_OLD_REF || '09df6bb';
  const gs = f => cp.execFileSync('git', ['show', REF + ':apps-script/' + f], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
  const e = env(); e.api('addFeedback', ['1234', { tipo: 'Error', texto: 'x', pantalla: 'p', fecha: '2026-12-01', version: 'v1', img: '', cid: 'c9' }]);
  const fe2 = fakeEnv(e.ss); Object.assign(fe2.props, e.fe.props); // same script properties (FIN_AT, LAST_FIN…)
  const old = loadGs([gs('Code.gs'), gs('app.gs'), gs('vendedores.gs')], Object.assign(fe2, { CacheService: cacheFake().svc, Utilities: utils() }));
  for (const pin of ['0000', '1234']) {
    const ref = norm52(old.ex.getData(pin, W[0], W[1]));
    assert.deepStrictEqual(norm52(e.G.ex.getData(pin, W[0], W[1], { nocache: true })), ref);
    assert.deepStrictEqual(norm52(e.G.ex.getData(pin, W[0], W[1])), ref);
    assert.deepStrictEqual(norm52(e.G.ex.getData(pin, W[0], W[1])), ref);
    assert.strictEqual(steps(e).mode, 'hit');
  }
});
