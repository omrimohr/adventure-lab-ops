// Round 92: phase 0 "precalentar" (Drive payload cache) of the phased rebuild, chunked rawd cache, bulk prefetch, transient-error logging without queued writes.
const assert = require('assert'), fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const code = read('apps-script/Code.gs');

function utils() {
  const OFF = -5 * 3600000, p2 = n => String(n).padStart(2, '0');
  const blob = b => ({ _b: Buffer.from(b), getBytes: () => Array.from(Buffer.from(b)), getDataAsString: () => Buffer.from(b).toString('utf8') });
  return {
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (a, s) => Array.from(crypto.createHash('sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() + OFF), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    newBlob: b => blob(typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b)),
    gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)),
    base64Encode: b => Buffer.from(b).toString('base64'), base64Decode: s => Array.from(Buffer.from(s, 'base64'))
  };
}
function cacheFake(o) {
  const store = {}, st = { store, puts: 0, gets: 0, getAlls: 0 };
  const down = () => { if (st.broken) throw new Error('cache down'); };
  return Object.assign(st, { svc: { getScriptCache: () => { down(); return {
    get: k => { down(); st.gets++; return k in store ? store[k] : null; }, put: (k, v) => { down(); st.puts++; store[k] = String(v); },
    putAll: obj => { down(); st.puts++; Object.keys(obj).forEach(k => { store[k] = String(obj[k]); }); },
    getAll: ks => { down(); st.getAlls++; const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } }; } } });
}
// fake clock: Date.now() / new Date() follow clock.t, which only moves when a Drive file is read (cost ms per read)
function env(o) {
  o = o || {};
  const clock = { t: Date.now() };
  class FDate extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.t); } static now() { return clock.t; } }
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), cache = cacheFake();
  const files = {}, drive = { reads: 0, ids: [], cost: o.cost || 0, fail: {} };
  fe.CacheService = cache.svc; fe.Utilities = utils(); fe.Date = FDate;
  fe.DriveApp = { getFileById: id => ({ getBlob: () => { drive.reads++; drive.ids.push(id); clock.t += drive.cost; if (drive.fail[id] || !(id in files)) throw new Error('no file ' + id); const b = Buffer.from(files[id], 'utf8'); return { getDataAsString: () => b.toString('utf8') }; } }) };
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe);
  const post = p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } });
  F.DEPARTURES[9001].forEach(post); post(F.DEPARTURES[9002][0]);
  G.ex.ensureMapeos_(ss);
  return { ss, fe, G, cache, files, drive, clock, post };
}
// moves every inline Raw payload of the env into a Drive file ('DRIVE:<id>') — rows stay identical otherwise
function toDrive(e) {
  const raw = e.ss.getSheetByName('Raw'); let n = 0;
  raw._d.rows.forEach((r, i) => { if (i === 0 || !r[11] || String(r[11]).indexOf('DRIVE:') === 0) return; const id = 'F' + (++n); e.files[id] = String(r[11]); r[11] = 'DRIVE:' + id; });
  return n;
}
const bk = (pk, status, extra) => JSON.stringify({ booking: Object.assign({ pk: pk, status: status, availability: { pk: 77 } }, extra || {}) });
function addRaw(e, t, pk, status, id, json, dup) {
  e.files[id] = json;
  e.ss.getSheetByName('Raw').appendRow([t, 'h' + Math.random(), dup ? 'sí' : '', pk, '', status, 77, '', '', '', '', 'DRIVE:' + id]);
}
// 30 extra single-row bookings (inline), so there are enough payloads for the time-box tests
function many(e, n) { const raw = e.ss.getSheetByName('Raw'); for (let i = 0; i < n; i++) raw.appendRow(['2026-11-05T10:' + String(i).padStart(2, '0'), 'hm' + i, '', 700 + i, '', 'booked', 77, '', '', '', '', bk(700 + i, 'booked')]); }
const tabDump = e => {
  const out = {};
  ['Reservas', 'Salidas', 'Bitácora', 'Tripulación', 'Costos salida', 'Externos', 'Eventuales', 'Resumen semanal', 'Control días', 'Stock', 'Estimados'].forEach(n => {
    const sh = e.ss.getSheetByName(n); out[n] = sh ? sh._d.rows.map(r => r.map(v => (v instanceof Date || /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z$/.test(String(v)) ? 'D' : v))) : null;
  });
  return J(out);
};
const run = e => { e.G.ctx.RUN_T0_ = e.clock.t; return J(e.G.ctx.rebuildAll({ fases: true })); };

// ---------- 1. the prewarm list covers what latestFromRaw_ reads ----------
test('rawDriveIds_: superset of every Drive file latestFromRaw_ reads (last rows, rebooked chains, empty Status); duplicates left out', () => {
  const e = env(); toDrive(e);
  // extra bookings of every shape, ALL payloads in Drive
  addRaw(e, '2026-11-01T10:00', 501, 'booked', 'A1', bk(501, 'booked')); addRaw(e, '2026-11-02T10:00', 501, 'cancelled', 'A2', bk(501, 'cancelled')); addRaw(e, '2026-11-03T10:00', 501, 'cancelled', 'A3', bk(501, 'cancelled', { x: 1 }));
  addRaw(e, '2026-11-01T11:00', 502, 'booked', 'B1', bk(502, 'booked')); addRaw(e, '2026-11-02T11:00', 502, 'rebooked', 'B2', bk(502, 'rebooked', { rebooked_to: 9 })); addRaw(e, '2026-11-03T11:00', 502, 'booked', 'B3', bk(502, 'booked'));
  const raw = e.ss.getSheetByName('Raw');
  raw.appendRow(['2026-11-01T12:00', 'h1', '', 503, '', '', 77, '', '', '', '', 'DRIVE:C1']); e.files.C1 = bk(503, 'booked'); // empty Status → old walk reads every row
  raw.appendRow(['2026-11-02T12:00', 'h2', '', 503, '', '', 77, '', '', '', '', 'DRIVE:C2']); e.files.C2 = bk(503, 'booked', { y: 1 });
  addRaw(e, '2026-11-03T12:00', 504, 'booked', 'D1', bk(504, 'booked'), true); // duplicate: ignored by latestFromRaw_ (and not in the list)
  addRaw(e, '2026-11-04T12:00', 504, 'booked', 'D2', bk(504, 'booked'));
  const vals = raw.getRange(2, 1, raw.getLastRow() - 1, 12).getValues();
  const ids = e.G.ctx.rawDriveIds_(vals).slice();
  e.drive.ids.length = 0; // no cache: every row is read through Drive
  const latest = e.G.ctx.latestFromRaw_(e.ss);
  assert.ok(Object.keys(latest).length >= 5);
  const read = Array.from(new Set(e.drive.ids));
  read.forEach(id => assert.ok(ids.indexOf(id) >= 0, id + ' is read by latestFromRaw_ but not in the prewarm list'));
  assert.ok(ids.indexOf('D1') < 0, 'duplicate row not listed');
  ['A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'D2'].forEach(id => assert.ok(ids.indexOf(id) >= 0, id));
  assert.ok(ids.indexOf('A1') < 0 && ids.indexOf('A2') < 0, 'plain bookings: only the last row');
  assert.strictEqual(new Set(ids).size, ids.length, 'unique');
});

// ---------- 2. after the prewarm, phases 1 and 2 read nothing from Drive ----------
test('prewarm then phased rebuild: no Drive read in phase 1/2, output identical to the one-shot', () => {
  const a = env(), b = env();
  a.G.ex.rebuildAll();
  b.G.ex.rebuildAll(); const n = toDrive(b); assert.ok(n > 3);
  b.G.ctx.setRebuildPending_();
  const pw = J(b.G.ctx.rawPrewarm_(b.ss, b.clock.t, 1e12)); assert.strictEqual(pw.pendientes, 0); assert.ok(pw.leidos > 0 && pw.fallidos === 0);
  assert.strictEqual(b.drive.reads, pw.leidos);
  b.drive.reads = 0; b.cache.gets = 0;
  const r = run(b); assert.strictEqual(r.completo, true);
  assert.strictEqual(b.drive.reads, 0, 'phase 1 and phase 2 never touch Drive');
  assert.strictEqual(b.cache.gets, 0, 'payloads come from ONE getAll per batch, not one get per row');
  assert.ok(b.cache.getAlls >= 1);
  assert.deepStrictEqual(tabDump(b), tabDump(a));
  assert.strictEqual(b.fe.props.PREWARM_TRIES, undefined); assert.strictEqual(b.fe.props.PREWARM_MS, undefined);
  assert.strictEqual(typeof a.G.ex.rebuildAll(), 'number', 'one-shot keeps its contract');
});
test('one-shot rebuildAll() has no prewarm (menu / tests behaviour unchanged)', () => {
  const body = code.slice(code.indexOf('function rebuildAll(opts)'), code.indexOf('const p = PropertiesService.getScriptProperties();\n  const t0 = RUN_T0_'));
  assert.ok(!/rebuildPrewarm_|rawPrewarm_/.test(body));
});

// ---------- 3. time box, resume, give up ----------
test('time box: the prewarm stops starting reads at PREWARM_STOP_MS and resumes in the next run; phase 1 waits until it is done', () => {
  const a = env(); many(a, 30); a.G.ex.rebuildAll();
  const c = env({ cost: 20000 }); many(c, 30); c.G.ex.rebuildAll(); toDrive(c); c.G.ctx.setRebuildPending_();
  const total = J(c.G.ctx.rawPrewarm_(c.ss, c.clock.t, 0)).faltaban; assert.ok(total > 8, 'enough files to need several runs: ' + total);
  const runs = []; let r;
  do { r = run(c); runs.push(r); assert.ok(runs.length < 10); } while (!r.completo);
  assert.ok(runs.length >= 2, 'needed more than one run');
  runs.slice(0, -1).forEach(x => { assert.strictEqual(x.completo, false); });
  assert.strictEqual(runs[0].prewarm, true, 'first run: prewarm not finished, phase 1 not started');
  assert.strictEqual(c.fe.props.REBUILD_PHASE, undefined);
  assert.deepStrictEqual(tabDump(c), tabDump(a), 'same tabs as the one-shot');
  assert.ok(c.drive.reads >= total && c.drive.reads <= total + 8, 'each file read about once: ' + c.drive.reads + ' for ' + total);
  assert.strictEqual(c.fe.props.PREWARM_TRIES, undefined, 'cleared when the rebuild ends');
  // reads per run are limited by the box: 150 s / 20 s = 8 files
  assert.ok(runs[0].ms >= 0);
});
test('first runs record PREWARM_TRIES / PROG and a breadcrumb; REBUILD_PENDING stays set meanwhile', () => {
  const c = env({ cost: 20000 }); many(c, 30); c.G.ex.rebuildAll(); toDrive(c); c.G.ctx.setRebuildPending_();
  const r = run(c); assert.strictEqual(r.prewarm, true);
  assert.strictEqual(c.fe.props.PREWARM_TRIES, '1'); assert.ok(/^\d+\/\d+$/.test(c.fe.props.PREWARM_PROG));
  assert.strictEqual(c.fe.props.REBUILD_PENDING, '1');
  assert.strictEqual(c.drive.reads, 8, '150 s box at 20 s per read');
});
test('gives up after PREWARM_MAX_RUNS runs with misses left and proceeds (Errores row, no endless block)', () => {
  const c = env({ cost: 200000 }); many(c, 30); c.G.ex.rebuildAll(); toDrive(c); c.G.ctx.setRebuildPending_();
  const max = c.G.ex.PREWARM_MAX_RUNS; assert.strictEqual(max, 4);
  const res = [];
  for (let i = 0; i < 12; i++) { const r = run(c); res.push(r); if (r.completo) break; }
  assert.strictEqual(res[res.length - 1].completo, true, 'finished');
  assert.deepStrictEqual(res.slice(0, 3).map(x => !!x.prewarm), [true, true, true]);
  assert.strictEqual(!!res[3].prewarm, false, '4th run gives up (and phase 1 waits: the run is out of time)');
  const err = (c.ss.getSheetByName('Errores') || { _d: { rows: [] } })._d.rows.filter(r => /precalentar Raw/.test(String(r[1] || r[2] || '')) || /Se contin/.test(r.join('|')));
  assert.ok(err.length >= 1, 'gave-up row in Errores');
  assert.strictEqual(c.fe.props.PREWARM_TRIES, undefined);
});
test('an unreadable Drive file does not block the prewarm (counted as failed)', () => {
  const c = env(); c.G.ex.rebuildAll(); toDrive(c); c.drive.fail.F1 = true;
  const pw = J(c.G.ctx.rawPrewarm_(c.ss, c.clock.t, 1e12)); assert.ok(pw.fallidos >= 1); assert.strictEqual(pw.pendientes, 0);
});

// ---------- 4. chunked rawd cache ----------
test('rawd: > 95k payload is cached in chunks (pointer written last), round-trips, evicted chunk → Drive; hopeless sizes are not cached', () => {
  const e = env();
  const big = crypto.randomBytes(220000).toString('hex'); // ~440k chars, gzip ≈ 60 % → several 90 KB chunks
  e.files.BIG = big;
  const r1 = e.G.ctx.rawDriveFetch_('BIG'); assert.strictEqual(r1.text, big); assert.strictEqual(r1.cached, true); assert.strictEqual(e.drive.reads, 1);
  const keys = Object.keys(e.cache.store).filter(k => k.indexOf('rawd:BIG') === 0);
  assert.ok(keys.length >= 4, 'pointer + chunks: ' + keys.length); assert.strictEqual(keys[keys.length - 1], 'rawd:BIG', 'pointer written last');
  assert.ok(/^C\|\d+\|[a-z0-9]+$/.test(e.cache.store['rawd:BIG']));
  keys.filter(k => k !== 'rawd:BIG').forEach(k => assert.ok(e.cache.store[k].length <= 90000));
  assert.strictEqual(e.G.ctx.rawDriveText_('BIG'), big); assert.strictEqual(e.drive.reads, 1, 'second read from cache');
  assert.strictEqual(J(e.G.ctx.rawdFaltan_(['BIG', 'NOPE'])).join(), 'NOPE');
  assert.strictEqual(J(e.G.ctx.rawdPrefetch_(['BIG', 'NOPE'])).BIG, big);
  assert.strictEqual(e.G.ctx.rawDriveText_('BIG', J({ BIG: 'mem' })), 'mem', 'mem map wins');
  const ck = keys.find(k => k !== 'rawd:BIG'); delete e.cache.store[ck];
  assert.strictEqual(J(e.G.ctx.rawdFaltan_(['BIG'])).join(), 'BIG', 'evicted chunk = missing');
  assert.strictEqual(J(e.G.ctx.rawdPrefetch_(['BIG'])).BIG, undefined);
  assert.strictEqual(e.G.ctx.rawDriveText_('BIG'), big); assert.strictEqual(e.drive.reads, 2, 'fell back to Drive and re-cached');
  assert.strictEqual(J(e.G.ctx.rawdFaltan_(['BIG'])).length, 0);
  // small payloads keep the old single-key format
  e.files.SM = bk(1, 'booked'); e.G.ctx.rawDriveText_('SM'); assert.ok(!/^C\|/.test(e.cache.store['rawd:SM']));
  // above the chunk cap: read, not cached
  e.files.HUGE = crypto.randomBytes(1700000).toString('hex'); // incompressible enough to pass 12 chunks
  const rh = e.G.ctx.rawDriveFetch_('HUGE'); assert.strictEqual(rh.text.length, 3400000); assert.strictEqual(rh.cached, false);
  assert.strictEqual(Object.keys(e.cache.store).filter(k => k.indexOf('rawd:HUGE') === 0).length, 0, 'nothing partial left behind');
});
test('rawd: cache down → plain Drive reads everywhere (rawDriveText_, prefetch, faltan, prewarm, whole phased rebuild)', () => {
  const a = env(); a.G.ex.rebuildAll();
  const e = env(); e.G.ex.rebuildAll(); toDrive(e); e.cache.broken = true; e.G.ctx.setRebuildPending_();
  e.files.X = 'hello'; assert.strictEqual(e.G.ctx.rawDriveText_('X'), 'hello');
  assert.deepStrictEqual(J(e.G.ctx.rawdPrefetch_(['X'])), {}); assert.strictEqual(e.G.ctx.rawdFaltan_(['X']), null);
  const pw = J(e.G.ctx.rawPrewarm_(e.ss, e.clock.t, 1e12)); assert.strictEqual(pw.cacheOk, false); assert.strictEqual(pw.pendientes, 0);
  const r = run(e); assert.strictEqual(r.completo, true);
  assert.deepStrictEqual(tabDump(e), tabDump(a));
});

// ---------- 5. transient errors without queued writes ----------
test('errTempRegistrar_: service up → Errores row; service down → Script Property only, written to Errores by the next run (bcStart_)', () => {
  const e = env();
  const errRows = () => { const sh = e.ss.getSheetByName('Errores'); return sh ? sh._d.rows.slice(1).filter(r => r.join('|').indexOf('Error temporal') >= 0) : []; };
  assert.strictEqual(e.G.ctx.errTempRegistrar_('Error temporal de Google (se reintenta): x'), 'fila'); assert.strictEqual(errRows().length, 1);
  const real = e.ss.getSheets; e.ss.getSheets = () => { throw new Error('We\'re sorry, a server error occurred. Please wait a bit and try again.'); };
  let appended = 0; const sheets = () => Object.values(e.ss._sheets); sheets().forEach(sh => { const ap = sh.appendRow; sh.appendRow = v => { appended++; return ap(v); }; });
  assert.strictEqual(e.G.ctx.errTempRegistrar_('Error temporal de Google (se reintenta): y'), 'propiedad');
  assert.strictEqual(appended, 0, 'no queued write while the service is failing'); assert.strictEqual(errRows().length, 1);
  assert.ok(/ y$/.test(e.fe.props.ERR_TEMP_PEND));
  e.ss.getSheets = real;
  e.G.ctx.bcStart_();
  assert.strictEqual(e.fe.props.ERR_TEMP_PEND, undefined); assert.strictEqual(errRows().length, 2);
});
test('rebuildFinanzas catch: a transient error goes through errTempRegistrar_ then the guarded flush; SISTEMA_KEYS has the new keys', () => {
  const body = code.slice(code.indexOf('function rebuildFinanzas()'), code.indexOf('function rebuildFinanzasCuerpo_'));
  assert.ok(/errTempRegistrar_\(/.test(body) && body.indexOf('errTempRegistrar_(') < body.indexOf('return { temporal: true }'));
  const e = env();
  ['PREWARM_TRIES', 'PREWARM_MS', 'PREWARM_PROG', 'ERR_TEMP_PEND'].forEach(k => assert.ok(J(e.G.ex.SISTEMA_KEYS).indexOf(k) >= 0, k));
});
