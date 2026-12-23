// Round 95: batched getData reads (Advanced Sheets batchGet, verified against getValues), longer map cache, warm-ups, client pre-load / config cache / document file cache.
const assert = require('assert'), fs = require('fs'), path = require('path'), zlib = require('zlib'), cp = require('child_process');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv, fakeSheetsService } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SRC = ['Code.gs', 'app.gs', 'vendedores.gs', 'activos_seed.gs', 'activos.gs'];
const OLD95 = process.env.R95_OLD_REF || '42c97d86a3cf618a6872b3b67d0c3d50f70b1d8d'; // main before round 95 (the old per-tab reads)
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
function cacheFake() {
  const store = {}, st = { store };
  return Object.assign(st, { svc: { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v) => { store[k] = String(v); }, putAll: o => { Object.keys(o).forEach(k => { store[k] = String(o[k]); }); },
    getAll: ks => { const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } }) } });
}
/** counts the "service calls" the code makes on the spreadsheet (each is a round trip to Google in production) */
function instrument(ss, calls) {
  const wrapSheet = sh => {
    if (sh._i95) return sh; sh._i95 = true;
    ['getLastRow', 'getMaxColumns', 'getLastColumn'].forEach(m => { const f = sh[m]; sh[m] = (...a) => { calls.n++; return f(...a); }; });
    const gr = sh.getRange; sh.getRange = (...a) => { const r = gr(...a); ['getValues', 'getValue', 'getDisplayValues'].forEach(m => { const f = r[m]; r[m] = (...b) => { calls.n++; calls.by = calls.by || {}; calls.by[sh.getName()] = (calls.by[sh.getName()] || 0) + 1; return f(...b); }; }); return r; };
    return sh;
  };
  Object.values(ss._sheets).forEach(wrapSheet);
  const g = ss.getSheetByName, is = ss.insertSheet, gs = ss.getSheets;
  ss.getSheetByName = n => { calls.n++; const s = g(n); return s ? wrapSheet(s) : s; };
  ss.insertSheet = n => wrapSheet(is(n));
  ss.getSheets = () => { calls.n++; return gs(); };
}
function env(opts) {
  opts = opts || {};
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), cache = cacheFake(), counter = { n: 0 }, calls = { n: 0 };
  fe.CacheService = cache.svc; fe.Utilities = utils();
  if (opts.sheets !== false) fe.Sheets = fakeSheetsService(ss, counter);
  const srcs = opts.old ? SRC.map(f => cp.execFileSync('git', ['show', OLD95 + ':apps-script/' + f], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 })) : SRC.map(f => read('apps-script/' + f));
  const G = loadGs(srcs, fe);
  const post = p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } });
  F.DEPARTURES[9001].forEach(post); post(F.DEPARTURES[9002][0]);
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  G.ctx.ensureUsuarios_(ss); ss.getSheetByName('Usuarios').appendRow(['Jesús', '1234', 'op', 'sí']);
  return { ss, fe, G, cache, post, counter, calls, api: (fn, args) => JSON.parse(G.ctx.apiResponse_({ fn, args }).text) };
}
const norm = d => { const o = J(d); delete o.now; if (o.sistema) o.sistema.tiempos = null; return o; };
const steps = e => JSON.parse(e.fe.props.T_GD_STEPS);
const get = (e, o) => e.G.ex.getData('0000', W[0], W[1], o);

test('round 95: gdbSerialToDate_ — dates, datetimes and time-only (1899) cells come back as the same instants getValues gives', () => {
  const e = env(), G = e.G.ctx;
  const mk = (...a) => new Date(...a);
  [[2026, 11, 17, 0, 0, 0], [2026, 11, 17, 14, 30, 5], [2026, 0, 1, 23, 59, 59, 999], [1899, 11, 30, 9, 0, 0], [1899, 11, 30, 0, 0, 0], [2015, 5, 1, 12, 0, 0]].forEach(a => {
    const d = mk(...a), serial = (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()) - Date.UTC(1899, 11, 30)) / 86400000;
    assert.strictEqual(G.gdbSerialToDate_(serial).getTime(), d.getTime(), a.join(','));
  });
  assert.strictEqual(G.gdbColLetter_(1), 'A'); assert.strictEqual(G.gdbColLetter_(26), 'Z'); assert.strictEqual(G.gdbColLetter_(27), 'AA'); assert.strictEqual(G.gdbColLetter_(52), 'AZ'); assert.strictEqual(G.gdbColLetter_(53), 'BA');
  const dc = G.gdbDateCols_(['Fecha', 'Hora', 'Desde (h)', 'Cantidad', 'Registrado', 'Creada por', 'Cancelada (hora)', 'Semana (inicio)', 'Fecha pago', 'Autorizado por', 'Autorizado']);
  assert.deepStrictEqual(J(Object.keys(dc).map(Number)), [0, 1, 4, 6, 7, 8, 10]);
  const rows = G.gdbRows_([['a', 46000.5, 3], ['b']], 4, { 1: true });
  assert.ok(rows[0][1] instanceof Date && rows[0][2] === 3 && rows[0][3] === '' && rows[1].length === 4 && rows[1][1] === '');
});

test('round 95: verification marks every tab ok on real fixture data, and getData with the batch read equals the per-tab read (admin and op)', () => {
  const e = env();
  assert.strictEqual(get(e).ok, true);
  const v = e.G.ctx.gdbVerify_(e.ss);
  assert.deepStrictEqual(J(v.bad), {}, JSON.stringify(v.bad));
  ['Salidas', 'Reservas', 'Bitácora', 'Compras', 'Ajustes', 'Eventuales', 'Costos salida', 'Productos', 'Tours', 'Permisos'].forEach(t => assert.ok(v.ok.indexOf(t) >= 0, t));
  assert.ok(/"ver":"r95"/.test(e.fe.props.GD_BATCH));
  for (const pin of ['0000', '1234']) {
    const ref = norm(e.G.ex.getData(pin, W[0], W[1], { nocache: true, nobatch: true }));
    const b = norm(e.G.ex.getData(pin, W[0], W[1], { nocache: true }));
    assert.ok(steps(e).steps.some(s => /^batchGet/.test(s[0]) && /tabs batched/.test(s[2]) && !/^0 tabs/.test(s[2])), 'the batch ran');
    assert.deepStrictEqual(b, ref, 'batch == per-tab for ' + pin);
  }
});

test('round 95: Date cells in every kind of column survive the batch (time-only 1899 cell, datetime, date) — equal to getValues', () => {
  const e = env(); e.G.ctx.gdbVerify_(e.ss);
  const sh = e.ss.getSheetByName('Externos'); // a time-only cell like Sheets stores "09:00" typed into a Hora column
  sh.appendRow([new Date(2026, 11, 3, 0, 0, 0), new Date(1899, 11, 30, 9, 0, 0), 'Test item', '777001', 'Renta', '', 'nota', '', 1500, 'San Ángel', 'Juan', 'Alianza', 'nota']);
  e.G.ctx.bumpDataVer_();
  const v = e.G.ctx.gdbVerify_(e.ss); assert.deepStrictEqual(J(v.bad), {}, JSON.stringify(v.bad));
  const ref = norm(e.G.ex.getData('0000', W[0], W[1], { nocache: true, nobatch: true })), b = norm(e.G.ex.getData('0000', W[0], W[1], { nocache: true }));
  assert.deepStrictEqual(b, ref);
  assert.ok(b.externos.some(x => x.pk === '777001' && x.time === '09:00'), 'the time-only cell still reads 09:00');
});

test('round 95: a tab whose batch read differs (a Date in a column not treated as a date) stays on the old read; the rest is still batched and getData is unchanged', () => {
  const e = env();
  e.ss.getSheetByName('Tarifas').getRange(2, 7).setValue(new Date(2026, 11, 3, 10, 0, 0)); // "Monto (MXN)" holding a Date: the batch would return a number
  const v = e.G.ctx.gdbVerify_(e.ss);
  assert.ok(v.bad['Tarifas'] && /Monto/.test(v.bad['Tarifas']), JSON.stringify(v.bad));
  assert.ok(v.ok.indexOf('Tarifas') < 0 && v.ok.indexOf('Salidas') >= 0);
  const ref = norm(e.G.ex.getData('0000', W[0], W[1], { nocache: true, nobatch: true })), b = norm(e.G.ex.getData('0000', W[0], W[1], { nocache: true }));
  assert.deepStrictEqual(b, ref);
  assert.ok(!/read Tarifas.*batch/.test('')); const st = steps(e).steps.map(s => s[0]);
  assert.ok(st.indexOf('read Tarifas') >= 0 && st.indexOf('read Salidas') >= 0);
});

test('round 95: no Sheets service / service fails / never verified / kill switch → the old per-tab reads, same result', () => {
  const same = e => assert.deepStrictEqual(norm(get(e, { nocache: true })), norm(get(e, { nocache: true, nobatch: true })));
  const none = env({ sheets: false });                                    // advanced service not enabled / not authorized
  const r0 = none.G.ctx.gdbVerify_(none.ss); assert.strictEqual(r0.ok.length, 0); assert.ok(J(r0).err); same(none);
  const fail = env(); fail.G.ctx.gdbVerify_(fail.ss); fail.counter.fail = 'Quota exceeded'; same(fail);  // verified before, now the call fails
  const never = env(); assert.strictEqual(never.counter.n, 0); same(never); assert.strictEqual(never.counter.n, 0, 'a tab is batched only after the verification');
  const off = env(); off.G.ctx.gdbVerify_(off.ss); off.fe.props.GD_BATCH_OFF = '1'; const n0 = off.counter.n; same(off); assert.strictEqual(off.counter.n, n0, 'kill switch');
  const old = env(); old.G.ctx.gdbVerify_(old.ss); old.fe.props.GD_BATCH = old.fe.props.GD_BATCH.replace('"r95"', '"r94"'); const n1 = old.counter.n; same(old); assert.strictEqual(old.counter.n, n1, 'another version = not verified');
});

test('round 95: verification schedule — once per Cancún day, retry in 60 min after a global failure, only inside a trigger run with time left', () => {
  const e = env(), G = e.G.ctx, t = e.G.ctx.today_();
  assert.strictEqual(G.gdbDebeVerificar_('', t, 1e12), true);
  assert.strictEqual(G.gdbDebeVerificar_(JSON.stringify({ ver: 'r95', ok: ['a'], day: t }), t, 1e12), false);
  assert.strictEqual(G.gdbDebeVerificar_(JSON.stringify({ ver: 'r95', ok: ['a'], day: '2000-01-01' }), t, 1e12), true);
  assert.strictEqual(G.gdbDebeVerificar_(JSON.stringify({ ver: 'r94', ok: ['a'], day: t }), t, 1e12), true);
  assert.strictEqual(G.gdbDebeVerificar_(JSON.stringify({ ver: 'r95', ok: [], err: 'x', day: t, atMs: 1e12 - 1000 }), t, 1e12), false);
  assert.strictEqual(G.gdbDebeVerificar_(JSON.stringify({ ver: 'r95', ok: [], err: 'x', day: t, atMs: 1e12 - 3700000 }), t, 1e12), true);
  assert.deepStrictEqual(J(G.gdbOk_(JSON.stringify({ ver: 'r95', ok: ['Salidas'] }), null)), { ok: { Salidas: true } });
  assert.strictEqual(G.gdbOk_(JSON.stringify({ ver: 'r95', ok: ['Salidas'] }), '1'), null);
  const r = G.gdbVerificarSiToca_(e.ss, Date.now()); assert.ok(r.ok > 10 && r.bad === 0);
  assert.strictEqual(G.gdbVerificarSiToca_(e.ss, Date.now()).omitido, 'igual');
  const e2 = env(); assert.strictEqual(e2.G.ctx.gdbVerificarSiToca_(e2.ss, Date.now() - 200000).omitido, 'tiempo');
  // the 15-min trigger verifies BEFORE it warms the cache
  const body = (src, fn) => { const i = src.indexOf('function ' + fn + '('); return src.slice(i, src.indexOf('\nfunction ', i + 10)); };
  const rf = body(read('apps-script/Code.gs'), 'rebuildFinanzas'); assert.ok(rf.indexOf('gdbVerificarSiToca_') > 0 && rf.indexOf('gdbVerificarSiToca_') < rf.indexOf('gdWarm_('));
});

test('round 95: manifest enables the Sheets v4 advanced service; menu + admin API to verify', () => {
  const m = JSON.parse(read('apps-script/appsscript.json'));
  assert.deepStrictEqual(m.dependencies.enabledAdvancedServices, [{ userSymbol: 'Sheets', serviceId: 'sheets', version: 'v4' }]);
  assert.ok(/verificarLecturaBatchMenu/.test(read('apps-script/Code.gs')));
  const e = env(); const r = e.api('verificarLecturaBatch', ['0000']); assert.strictEqual(r.ok, true); assert.ok(r.result.ok.length > 10);
  assert.strictEqual(e.api('verificarLecturaBatch', ['1234']).ok, false, 'admin only');
  assert.ok(/GD_BATCH/.test(e.G.get('SISTEMA_KEYS').join(',')));
});

test('round 95: map / usuarios cache live longer, the warm-up refreshes them, gdWarmDebe_ keeps the 1 h entry from lapsing', () => {
  const e = env(), G = e.G.ctx;
  assert.strictEqual(e.G.get('MAP_TTL'), 21600); assert.strictEqual(e.G.get('USR_TTL'), 1800); assert.strictEqual(e.G.get('GD_WARM_TTL'), 3600);
  assert.strictEqual(G.gdWarmDebe_(true, 1e12, 1e12 + 60000), false); assert.strictEqual(G.gdWarmDebe_(true, 1e12, 1e12 + 41 * 60000), true);
  assert.strictEqual(G.gdWarmDebe_(false, 1e12, 1e12 + 1), true); assert.strictEqual(G.gdWarmDebe_(true, 0, 1e12), true);
  assert.strictEqual(G.gdWarmBarato_({ last: 3000, max24: 6000 }), true); assert.strictEqual(G.gdWarmBarato_({ last: 9000, max24: 9000 }), false); assert.strictEqual(G.gdWarmBarato_(null), false);
  // warm: first call computes, an immediate second is 'igual', after 41 min it refreshes
  const w1 = G.gdWarm_(e.ss, Date.now()); assert.strictEqual(w1.ok, true);
  assert.strictEqual(G.gdWarm_(e.ss, Date.now()).omitido, 'igual');
  e.fe.props.WARM_AT = String(Date.now() - 41 * 60000); assert.strictEqual(G.gdWarm_(e.ss, Date.now()).ok, true);
  // the warm cache is what a normal getData then hits
  e.G.ex.getData('0000', '', ''); assert.strictEqual(steps(e).mode, 'hit');
});

test('round 95: cache-miss getData makes far fewer sheet service calls (simulated 250 ms per call)', () => {
  const MS = 250, miss = (e, o) => { instrument(e.ss, e.calls); e.calls.n = 0; e.counter.n = 0; e.G.ex.getData('0000', W[0], W[1], Object.assign({ nocache: true }, o)); return e.calls.n + e.counter.n; };
  const eo = env({ old: true }), nOld = miss(eo, {});                     // the code before round 95: per-tab reads
  const en = env(); get(en, { nocache: true }); en.G.ctx.gdbVerify_(en.ss); // (a first getData creates the Permisos / Conceptos tabs)
  const nNo = miss(en, { nobatch: true }), nNew = miss(en, {});          // new code, fallback path / batched path
  console.log('       miss getData calls: before ' + nOld + ' (' + nOld * MS + ' ms) · new fallback ' + nNo + ' (' + nNo * MS + ' ms) · new batched ' + nNew + ' (' + nNew * MS + ' ms)');
  assert.ok(nNew * 3 <= nOld, 'batched miss: ' + nNew + ' vs ' + nOld);
  assert.ok(nNo < nOld, 'even the fallback path makes fewer calls (exists map, no duplicate Tours / lastRaw reads)');
  assert.ok(nNew <= 12, 'what is left: ' + nNew);
});

test('round 95: a batched miss reads none of the batched tabs with getValues (widths match every readTab_ call)', () => {
  const e = env(); get(e, { nocache: true }); const v = e.G.ctx.gdbVerify_(e.ss); assert.deepStrictEqual(J(v.bad), {});
  instrument(e.ss, e.calls); e.calls.by = {}; get(e, { nocache: true });
  const leaked = Object.keys(e.calls.by).filter(n => v.ok.indexOf(n) >= 0);
  assert.deepStrictEqual(leaked, [], 'still read tab by tab: ' + leaked.join(', '));
  assert.ok(e.calls.by['Raw'] >= 1, 'the Raw tail is still read directly (only its last 300 rows)');
});

test('round 95: finRapido warms the getData cache after releasing the lock (only with < 60 s used); a write warms only while the warm-up is cheap', () => {
  const e = env(); get(e, { nocache: true });
  for (let i = 0; i < 8 && (e.fe.props.REBUILD_PENDING || e.fe.props.FIN_PHASE || e.fe.props.FIN_DIRTY); i++) { e.G.ctx.RUN_T0_ = 0; e.G.ctx.rebuildFinanzas(); }
  const avs = e.ss.getSheetByName('Costos salida')._d.rows.slice(1).map(r => String(r[0])).filter(Boolean).slice(0, 2);
  e.fe.props.FIN_AV_Q = JSON.stringify(avs); delete e.fe.props.WARM_VER; delete e.fe.props.WARM_AT;
  let lockedAtWarm = null; const gw = e.G.ctx.gdWarm_; e.G.ctx.gdWarm_ = (ss, t0) => { lockedAtWarm = e.fe.LockService.getScriptLock().hasLock(); return gw(ss, t0); };
  const r = J(e.G.ctx.finRapido());
  assert.strictEqual(r.rapido, true); assert.ok(r.warm && r.warm.ok, 'warm ran: ' + JSON.stringify(r.warm));
  assert.strictEqual(e.fe.props.WARM_VER, e.fe.props.DATA_VER + '|' + e.G.ctx.today_()); assert.ok(e.fe.props.WARM_AT);
  e.G.ex.getData('0000', '', ''); assert.strictEqual(steps(e).mode, 'hit', 'the next open is a hit');
  // a write: expensive warm-up (last warm 9 s) → not warmed; cheap → warmed
  e.G.ctx.gdWarm_ = gw;
  e.fe.props.T_WARM = JSON.stringify({ last: 9000, max24: 9000, at: new Date().toISOString() });
  const w0 = e.fe.props.WARM_VER; let r1 = e.api('addAjuste', ['0000', { i: 'agu', q: 1, d: '2026-12-02', motivo: 'Otro', nota: 'r95a', cid: 'r95a' }]); assert.strictEqual(r1.ok, true);
  assert.strictEqual(e.fe.props.WARM_VER, w0, 'expensive → no warm after the write');
  e.fe.props.T_WARM = JSON.stringify({ last: 3000, max24: 4000, at: new Date().toISOString() });
  r1 = e.api('addAjuste', ['0000', { i: 'agu', q: 1, d: '2026-12-02', motivo: 'Otro', nota: 'r95b', cid: 'r95b' }]); assert.strictEqual(r1.ok, true);
  assert.strictEqual(e.fe.props.WARM_VER, e.fe.props.DATA_VER + '|' + e.G.ctx.today_(), 'cheap → warmed after the write');
  e.G.ex.getData('0000', '', ''); assert.strictEqual(steps(e).mode, 'hit');
  // reads never warm; a cycle half done never warms
  const v0 = e.fe.props.WARM_VER; e.api('stockReport', ['0000', '2026-12-01', '2026-12-02']); assert.strictEqual(e.fe.props.WARM_VER, v0);
  e.fe.props.FIN_PHASE = '2'; e.fe.props.T_WARM = JSON.stringify({ last: 3000, max24: 4000 }); assert.strictEqual(J(e.G.ctx.gdWarmTrasEscritura_(e.ss)).omitido, 'ocupado');
});

test('round 95: loadMapeos_ with the batch read gives the same M as the per-tab read; rows of both are cached 6 h', () => {
  const e = env(); get(e, { nocache: true }); e.G.ctx.gdbVerify_(e.ss);
  const a = J(e.G.ctx.loadMapeos_(e.ss));
  const key = 'map:' + e.G.ctx.mapVer_(); Object.keys(e.cache.store).filter(k => k.indexOf('map:') === 0).forEach(k => delete e.cache.store[k]);
  e.G.ex.getData('0000', W[0], W[1], { nocache: true }); assert.ok(key in e.cache.store, 'map rows cached by getData');
  assert.deepStrictEqual(J(e.G.ctx.loadMapeos_(e.ss, { cache: true })), a);
});

// ---------- client (docs/index.html) ----------
const vm = require('vm');
const html = read('docs/index.html'), sw = read('docs/sw.js');
const hbody = (name) => { let i = html.indexOf('async function ' + name + '('); if (i < 0) i = html.indexOf('function ' + name + '('); assert.ok(i >= 0, name); const j = html.indexOf('\nfunction ', i + 10), k = html.indexOf('\nasync function ', i + 10); const e = [j, k].filter(x => x > 0).sort((a, b) => a - b)[0]; return html.slice(i, e); };
const PURE = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];

test('round 95 A: pfPlan — order, permission / role gating, fresh copies skipped, stale or old ones fetched again; slow connections skipped', () => {
  const U = vm.runInNewContext(PURE + '\n({pfPlan, pfConnOk, rcRelated, RC_READS, PF_FRESH_MS})', {});
  const all = { activos: true, stock: true, admin: true, sr: ['2026-12-14', '2026-12-20'] };
  const names = p => J(p).map(x => x.fn + (x.args.length ? '(' + x.args.join(',') + ')' : ''));
  assert.deepStrictEqual(names(U.pfPlan(all, 1e12, null)), ['getActivos', 'getMantenimiento', 'activosStats()', 'reporteSemanal()', 'reporteMensual()', 'stockReport(2026-12-14,2026-12-20)', 'estimadosReport']);
  assert.deepStrictEqual(names(U.pfPlan({ activos: false, stock: false, admin: false, sr: null }, 1e12, null)), ['reporteSemanal()', 'reporteMensual()']);
  assert.deepStrictEqual(names(U.pfPlan({ activos: false, stock: true, admin: false, sr: all.sr }, 1e12, null)).filter(n => /stock|estim|Activos|Mant/.test(n)), ['stockReport(2026-12-14,2026-12-20)']);
  const peek = { getActivos: { at: 1e12 - 1000 }, getMantenimiento: { at: 1e12 - 1000, stale: true }, reporteSemanal: { at: 1e12 - 700000 }, reporteMensual: { at: 1e12 - 599000 } };
  assert.deepStrictEqual(names(U.pfPlan(all, 1e12, k => peek[k.fn] || null)), ['getMantenimiento', 'activosStats()', 'reporteSemanal()', 'stockReport(2026-12-14,2026-12-20)', 'estimadosReport'], 'fresh skipped; stale and > 10 min fetched');
  assert.deepStrictEqual(J(U.pfPlan(all, 1e12, null)).filter(x => x.alt).map(x => x.alt), ['mes', 'lunes', 'mes']);
  [[{ saveData: true }, false], [{ effectiveType: '2g' }, false], [{ effectiveType: 'slow-2g' }, false], [{ effectiveType: '4g' }, true], [{}, true], [undefined, true], [null, true]].forEach(([c, ok]) => assert.strictEqual(U.pfConnOk(c), ok, JSON.stringify(c)));
  const rp = hbody('rcPrefetch') + hbody('rcRun') + hbody('rcRefill');
  assert.ok(/S\.pref/.test(rp) && /requestIdleCallback/.test(rp) && /pfConnOk\(navigator\.connection\)/.test(rp) && /document\.hidden\|\|S\.offline/.test(rp) && /catch\(e\)\{\}/.test(rp), 'idle, online, not hidden, swallowed errors');
  assert.ok(/if\(it\.alt&&d&&d\[it\.alt\]&&d\[it\.alt\]!==it\.args\[0\]\)rcPut\(it\.fn,\[d\[it\.alt\]\],d,Date\.now\(\)\)/.test(rp), 'also stored under the real week / month key like the screen does');
  assert.ok(/rcRefill\(\);softRender\(\);paintStatus\(\)\}/.test(html), 'after the write queue empties the stale ones are fetched again (debounced)');
  assert.ok(/for\(const it of plan\)/.test(rp) && /await srvC\(it\.fn,it\.args,null\)/.test(rp), 'one after another');
});

test('round 95 B: Configuración avanzada saved on the phone only while the code session is alive; deleted on lock / expiry / logout; config writes make it stale', () => {
  const U = vm.runInNewContext(PURE + '\n({rcRelated, rcKey, RC_READS, rcUsable, rcEnvelope})', {});
  assert.strictEqual(U.RC_READS.cfgAvGet, 1); assert.deepStrictEqual(J(U.rcRelated('cfgAvGet')), []);
  ['setConfigAvanzada', 'cfgAvRevertir', 'setMapeo', 'setConfig', 'saveConcepto', 'saveUser', 'saveTarifa'].forEach(fn => assert.ok(U.rcRelated(fn).indexOf('cfgAvGet') >= 0 || U.rcRelated(fn).length >= 9, fn + ' invalidates it'));
  assert.ok(U.rcKey('0000', 'cfgAvGet', []).indexOf('adv_ops_c') === 0, 'logout cacheClear() removes it');
  assert.notStrictEqual(U.rcKey('0000', 'cfgAvGet', []), U.rcKey('1234', 'cfgAvGet', []));
  assert.ok(/function cfgCacheSave\(d\)\{if\(cfgOk\(S\.cfg,Date\.now\(\)\)\)rcPut\('cfgAvGet',cfgCacheArgs,d,Date\.now\(\)\)\}/.test(html), 'saved only with a live token');
  assert.ok(/function cfgCacheLoad\(\)\{if\(!cfgOk\(S\.cfg,Date\.now\(\)\)\)\{cfgCacheDrop\(\);return null\}return rcGet\('cfgAvGet',cfgCacheArgs\)\}/.test(html), 'used only with a live token, else deleted');
  assert.ok(/function cfgLockClear\(\)\{[^}]*cfgCacheDrop\(\)/.test(html), 'Bloquear ahora / vencida delete it');
  assert.ok(/function cfgTokLoad\(pin\)\{[\s\S]*?removeItem\(rcKey\(pin,'cfgAvGet',\[\]\)\)/.test(html), 'no live token at start → deleted');
  const en = hbody('cfgEnter'); assert.ok(/cfgCacheLoad\(\)/.test(en) && /cfgRefreshBg\(\)/.test(en) && /cfgCacheDrop\(\)/.test(en), 'enter: paint saved, refresh in background, drop when locked');
  assert.ok(/cfgCacheSave\(d\)/.test(hbody('cfgApplyData')) && /cfgCacheSave\(d\)/.test(hbody('cfgRefreshBg')));
  assert.ok(!/srvC\('cfgAvGet'/.test(html));
  assert.ok(/cacheClear\(\);docCacheClear\(\)/.test(html) && /function cacheClear\(\)\{[^}]*adv_ops_c/.test(html), 'logout');
  // run the helpers against a fake localStorage
  const store = {}; const ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  const src = [hbody('rcGet'), hbody('rcPut'), hbody('cfgCacheDrop'), hbody('cfgCacheSave'), hbody('cfgCacheLoad')].join('\n') + '\nconst rcIdxKey=()=>"adv_ops_crc:"+strHash(String(PIN))+":idx";\nconst RC_INV={};\n';
  const ctx = vm.createContext({ localStorage: ls, PIN: '0000', APP_VER: 'v88', S: { cfg: { tok: 't', exp: Date.now() + 1e6 } }, Date, JSON });
  vm.runInContext(PURE + '\n' + src, ctx);
  vm.runInContext("cfgCacheSave({items:[1]})", ctx); assert.strictEqual(Object.keys(store).filter(k => /cfgAvGet/.test(k)).length, 1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(vm.runInContext("cfgCacheLoad().d", ctx))), { items: [1] });
  vm.runInContext("S.cfg.exp=Date.now()-1", ctx); assert.strictEqual(vm.runInContext("cfgCacheLoad()", ctx), null); assert.strictEqual(Object.keys(store).filter(k => /cfgAvGet/.test(k)).length, 0, 'expired token → deleted');
  vm.runInContext("cfgCacheSave({items:[2]})", ctx); assert.strictEqual(Object.keys(store).filter(k => /cfgAvGet/.test(k)).length, 0, 'nothing saved without a live token');
  vm.runInContext("S.cfg.exp=Date.now()+1e6;cfgCacheSave({items:[3]})", ctx); assert.strictEqual(Object.keys(store).filter(k => /cfgAvGet/.test(k)).length, 1);
  vm.runInContext("cfgCacheDrop()", ctx); assert.strictEqual(Object.keys(store).filter(k => /cfgAvGet/.test(k)).length, 0, 'Bloquear ahora → deleted');
});

test('round 95 C: document files — Cache Storage al-ops-docs keyed by version id, ~50 MB cap dropping the oldest, second open without the network, cleared on logout, survives version bumps', () => {
  const U = vm.runInNewContext(PURE + '\n({docTrim, DOC_MAX_BYTES, DOC_CACHE})', { URL, location: { href: 'https://x.github.io/app/' } });
  assert.strictEqual(U.DOC_CACHE, 'al-ops-docs'); assert.strictEqual(U.DOC_MAX_BYTES, 50 * 1024 * 1024);
  const MB = 1024 * 1024, mk = (id, mb, at) => ({ id, size: mb * MB, at });
  let t = U.docTrim([mk('a', 20, 1), mk('b', 20, 2)], mk('c', 15, 3), 50 * MB); assert.deepStrictEqual(J(t.drop), ['a'], 'oldest dropped'); assert.deepStrictEqual(J(t.keep).map(x => x.id), ['c', 'b']);
  t = U.docTrim([mk('a', 20, 1)], mk('c', 60, 3), 50 * MB); assert.strictEqual(t.skip, true); assert.strictEqual(t.drop.length, 0, 'one file over the cap: not stored, nothing dropped');
  t = U.docTrim([mk('a', 10, 1), mk('b', 10, 2)], mk('a', 12, 5), 50 * MB); assert.deepStrictEqual(J(t.keep).map(x => x.id + ':' + x.size / MB), ['a:12', 'b:10'], 'same version stored again replaces its entry');
  // sw: activate deletes only al-ops-v<N> (never al-ops-docs / al-vend-*); the recovery in verCheck too
  const ks = ['al-ops-v87', 'al-ops-v88', 'al-ops-docs', 'al-vend-v1', 'other'], keep = ks.filter(k => !(/^al-ops-v\d+$/.test(k) && k !== 'al-ops-v88'));
  assert.deepStrictEqual(keep, ['al-ops-v88', 'al-ops-docs', 'al-vend-v1', 'other']);
  assert.ok(sw.indexOf("/^al-ops-v\\d+$/.test(k) && k !== CACHE") >= 0); assert.ok(/ks\.filter\(function\(k\)\{return \/\^al-ops-v\\d\+\$\/\.test\(k\)\}\)/.test(html), 'verCheck recovery spares al-ops-docs');
  // behaviour with fakes: first open downloads, second open is served from Cache Storage (no srv call), cap enforced, logout clears
  const stores = {}; const store = {}, ls = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
  class Resp { constructor(blob, o) { this.blob = blob; this.h = {}; Object.keys((o && o.headers) || {}).forEach(k => { this.h[k.toLowerCase()] = o.headers[k]; }); this.headers = { get: k => (this.h[k.toLowerCase()] === undefined ? null : this.h[k.toLowerCase()]) }; } blob_() { return Promise.resolve(this.blob); } }
  Resp.prototype.blob = undefined; // (set per instance below)
  const mkResp = (b, o) => { const r = new Resp(b, o); r.blobData = b; r.blob = () => Promise.resolve(b); return r; };
  const fakeCaches = { open: async name => { const m = stores[name] = stores[name] || {}; return { match: async u => m[u] || undefined, put: async (u, r) => { m[u] = r; }, delete: async u => { delete m[u]; } }; }, delete: async name => { delete stores[name]; return true; } };
  class FBlob { constructor(parts, o) { this.size = parts.reduce((a, p) => a + (p.length || p.byteLength || 0), 0); this.type = (o && o.type) || ''; } }
  const calls = []; const ctx = vm.createContext({ caches: fakeCaches, localStorage: ls, Response: function (b, o) { return mkResp(b, o); }, Blob: FBlob, URL, location: { href: 'https://x.github.io/app/' }, Date, JSON, console, encodeURIComponent, decodeURIComponent, Promise });
  vm.runInContext(PURE + '\n' + ['docIdx', 'docCacheGet', 'docCachePut', 'docCacheClear'].map(n => (n === 'docIdx' ? "const DOC_IDX='adv_ops_cdocs';const docIdx=()=>{try{const a=JSON.parse(localStorage.getItem(DOC_IDX)||'[]');return Array.isArray(a)?a:[]}catch(e){return[]}};" : hbody(n))).join('\n'), ctx);
  const MBc = 1024 * 1024, big = (mb) => new FBlob([{ length: mb * MBc }], { type: 'application/pdf' });
  return (async () => {
    assert.strictEqual(await vm.runInContext("docCacheGet('V1')", ctx), null, 'first open: nothing saved');
    await vm.runInContext("docCachePut('V1',{blob:BLOB(20),name:'Seguro RC.pdf',mime:'application/pdf'})", Object.assign(ctx, { BLOB: big }));
    const hit = await vm.runInContext("docCacheGet('V1')", ctx); assert.ok(hit && hit.name === 'Seguro RC.pdf' && hit.mime === 'application/pdf' && hit.blob.size === 20 * MBc, 'second open from the phone');
    assert.ok(stores['al-ops-docs'] && Object.keys(stores['al-ops-docs']).length === 1);
    await vm.runInContext("docCachePut('V2',{blob:BLOB(20),name:'b.pdf',mime:'application/pdf'})", ctx); await vm.runInContext("docCachePut('V3',{blob:BLOB(20),name:'c.pdf',mime:'application/pdf'})", ctx);
    assert.strictEqual(await vm.runInContext("docCacheGet('V1')", ctx), null, 'over 50 MB: the oldest (V1) was dropped');
    assert.ok((await vm.runInContext("docCacheGet('V3')", ctx)) !== null && (await vm.runInContext("docCacheGet('V2')", ctx)) !== null);
    await vm.runInContext("docCachePut('V4',{blob:BLOB(60),name:'huge.pdf',mime:'application/pdf'})", ctx); assert.strictEqual(await vm.runInContext("docCacheGet('V4')", ctx), null, 'a 60 MB file is not stored');
    vm.runInContext("docCacheClear()", ctx); await new Promise(r => setTimeout(r, 5)); assert.ok(!stores['al-ops-docs'] && !('adv_ops_cdocs' in store), 'logout clears the files and the index');
    // cache problems never break opening a file
    const bad = vm.createContext({ caches: { open: async () => { throw new Error('quota'); } }, localStorage: ls, Response, Blob: FBlob, URL, location: { href: 'https://x/' }, Date, JSON, encodeURIComponent, decodeURIComponent });
    vm.runInContext(PURE + '\nconst DOC_IDX="k";const docIdx=()=>[];' + hbody('docCacheGet') + hbody('docCachePut'), bad);
    assert.strictEqual(await vm.runInContext("docCacheGet('V9')", bad), null); await vm.runInContext("docCachePut('V9',{blob:{size:1},name:'x',mime:'a/b'})", bad);
  })().then(() => {
    const av = hbody('actVer'); assert.ok(av.indexOf('docCacheGet(vid)') > 0 && av.indexOf("srv('getArchivoActivo',vid)") > av.indexOf('docCacheGet(vid)') && /await docCachePut\(vid,f\)/.test(av), 'cache first, then the server, then store');
    assert.ok(/cacheClear\(\);docCacheClear\(\)/.test(html));
  });
});

test('round 95: version bumped together (APP_VER = CACHE) and CLAUDE.md documents the round', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 88);
  const md = read('CLAUDE.md'); assert.ok(/## Round 95/.test(md) && /re-authori[sz]e/i.test(md.slice(md.indexOf('## Round 95'))));
});
