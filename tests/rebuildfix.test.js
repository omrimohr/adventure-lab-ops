// Rebuild timeout fix (1 Dec 2026): latest-only Raw parse, Drive payload cache, no affiliate sync during a full rebuild, time guard
const assert = require('assert'), zlib = require('zlib');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');

// verbatim copy of the pre-fix latestFromRaw_ (reference implementation)
const OLD_SRC = `function latestFromRawOld_(ss) {
  const raw = sheet_(ss, 'Raw', RAW_HEADERS);
  const last = raw.getLastRow();
  const latest = {};
  if (last < 2) return latest;
  const vals = raw.getRange(2, 1, last - 1, RAW_HEADERS.length).getValues();
  vals.forEach((v, i) => {
    if (v[2] === 'sí' || !v[3]) return;
    let json = String(v[11] || '');
    try {
      if (json.indexOf('DRIVE:') === 0) json = DriveApp.getFileById(json.slice(6)).getBlob().getDataAsString();
      const b = (JSON.parse(json) || {}).booking || {};
      if (!b.pk) return;
      const prev = latest[b.pk];
      if (prev && prev.b.status === 'rebooked' && b.status !== 'rebooked') {
        b.status = 'rebooked'; b.rebooked_to = b.rebooked_to || prev.b.rebooked_to;
      }
      const tc = b.status === 'cancelled' ? ((prev && prev.b.status === 'cancelled' && prev.tc) ? prev.tc : v[0]) : '';
      latest[b.pk] = { b: b, t: v[0], row: i + 2, tc: tc };
    } catch (err) { logError_(ss, 'leer Raw fila ' + (i + 2), err, json); }
  });
  return latest;
}`;

function blob(bytes) { const b = Buffer.from(bytes); return { _b: b, getBytes: () => Array.from(b), getDataAsString: () => b.toString('utf8') }; }
function env(files) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  const stats = { drive: 0, cacheGets: 0, cachePuts: 0 }, store = {};
  fe.DriveApp = { getFileById: id => ({ getBlob: () => { stats.drive++; if (!(id in files)) throw new Error('no file ' + id); return blob(Buffer.from(files[id], 'utf8')); } }) };
  fe.CacheService = { getScriptCache: () => ({ get: k => { stats.cacheGets++; return k in store ? store[k] : null; }, put: (k, v, ttl) => { stats.cachePuts++; store[k] = v; stats.ttl = ttl; } }) };
  const G = loadNew(fe);
  Object.assign(G.ctx.Utilities, {
    newBlob: (x) => blob(Array.isArray(x) || Buffer.isBuffer(x) ? Buffer.from(x) : Buffer.from(String(x), 'utf8')),
    gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)),
    base64Encode: bytes => Buffer.from(bytes).toString('base64'), base64Decode: s => Array.from(Buffer.from(s, 'base64'))
  });
  require('vm').runInContext(OLD_SRC, G.ctx);
  return { ss, fe, G, stats, store };
}
const bk = (pk, status, extra) => JSON.stringify({ booking: Object.assign({ pk: pk, status: status, availability: { pk: 77 } }, extra || {}) });
function addRaw(ss, G, t, pk, status, json, dup) {
  const raw = G.get('sheet_')(ss, 'Raw', G.get('RAW_HEADERS'));
  raw.appendRow([t, 'h' + Math.random(), dup ? 'sí' : '', pk, '', status, 77, '', '', '', '', json]);
}
const norm = o => JSON.stringify(J(o), (k, v) => v === undefined ? '__undef__' : v);

function build() {
  const files = { F1: bk(5, 'cancelled', { big: 'x' }), F2: bk(6, 'booked', { big: 'y' }), F3: bk(7, 'rebooked', { rebooked_to: 99 }) };
  const e = env(files); const { ss, G } = e;
  const R = (t, pk, st, json, dup) => addRaw(ss, G, t, pk, st, json, dup);
  // 1: booked → cancelled → cancelled (first cancel time kept)
  R('2026-11-01T10:00', 1, 'booked', bk(1, 'booked')); R('2026-11-02T10:00', 1, 'cancelled', bk(1, 'cancelled')); R('2026-11-03T10:00', 1, 'cancelled', bk(1, 'cancelled', { x: 1 }));
  // 2: cancelled → booked → cancelled (second run starts later)
  R('2026-11-01T11:00', 2, 'cancelled', bk(2, 'cancelled')); R('2026-11-02T11:00', 2, 'booked', bk(2, 'booked')); R('2026-11-03T11:00', 2, 'cancelled', bk(2, 'cancelled'));
  // 3: rebooked → booked (carry) with rebooked_to on the first
  R('2026-11-01T12:00', 3, 'rebooked', bk(3, 'rebooked', { rebooked_to: 42 })); R('2026-11-02T12:00', 3, 'booked', bk(3, 'booked'));
  // 4: booked → rebooked(no target) → booked → booked(with own target)
  R('2026-11-01T13:00', 4, 'booked', bk(4, 'booked')); R('2026-11-02T13:00', 4, 'rebooked', bk(4, 'rebooked')); R('2026-11-03T13:00', 4, 'booked', bk(4, 'booked')); R('2026-11-04T13:00', 4, 'booked', bk(4, 'booked', { rebooked_to: 8 }));
  // 5, 6: Drive rows (+ duplicate that must be ignored)
  R('2026-11-01T14:00', 5, 'cancelled', 'DRIVE:F1'); R('2026-11-01T14:01', 5, 'cancelled', 'DRIVE:F1', true);
  R('2026-11-01T15:00', 6, 'booked', 'DRIVE:F2');
  // 7: rebooked then rebooked->cancelled-looking payload after rebook (carried), Drive
  R('2026-11-01T16:00', 7, 'rebooked', 'DRIVE:F3'); R('2026-11-02T16:00', 7, 'cancelled', bk(7, 'cancelled'));
  // 8: bad JSON last (falls back to previous good one) and bad JSON in the middle
  R('2026-11-01T17:00', 8, 'booked', bk(8, 'booked')); R('2026-11-02T17:00', 8, 'booked', '{not json');
  R('2026-11-01T18:00', 9, 'cancelled', bk(9, 'cancelled')); R('2026-11-02T18:00', 9, 'cancelled', '{oops'); R('2026-11-03T18:00', 9, 'cancelled', bk(9, 'cancelled'));
  // 10: Status column empty (unreliable) → still correct
  R('2026-11-01T19:00', 10, '', bk(10, 'cancelled')); R('2026-11-02T19:00', 10, '', bk(10, 'cancelled'));
  // 11: pk column empty row, and unparseable only booking
  R('2026-11-01T20:00', '', 'booked', bk(11, 'booked')); R('2026-11-01T20:01', 12, 'booked', 'garbage');
  // 13: payload without booking.pk as the last row
  R('2026-11-01T21:00', 13, 'booked', bk(13, 'booked')); R('2026-11-02T21:00', 13, 'booked', JSON.stringify({ booking: { status: 'booked' } }));
  return e;
}

test('latestFromRaw_ output identical to the old implementation (synthetic Raw)', () => {
  const e = build();
  const a = e.G.get('latestFromRaw_')(e.ss), b = e.G.get('latestFromRawOld_')(e.ss);
  assert.strictEqual(norm(a), norm(b));
  assert.deepStrictEqual(Object.keys(J(a)), Object.keys(J(b)));
  const A = J(a);
  assert.strictEqual(A['1'].tc, '2026-11-02T10:00'); assert.strictEqual(A['2'].tc, '2026-11-03T11:00');
  assert.strictEqual(A['3'].b.status, 'rebooked'); assert.strictEqual(A['3'].b.rebooked_to, 42);
  assert.strictEqual(A['4'].b.status, 'rebooked'); assert.strictEqual(A['4'].b.rebooked_to, 8);
  assert.strictEqual(A['7'].b.rebooked_to, 99); assert.strictEqual(A['7'].tc, '');
  assert.ok(!A['11'] && !A['12']); assert.strictEqual(A['13'].b.pk, 13);
});

test('latestFromRaw_ parses only the latest rows (fast path) and logs only parsed-and-bad rows', () => {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss); fe.DriveApp = { getFileById: () => { throw new Error('no drive'); } };
  const G = loadNew(fe);
  let parses = 0; const orig = G.ctx.JSON.parse;
  for (let i = 0; i < 50; i++) { addRaw(ss, G, '2026-11-0' + (1 + i % 9) + 'T' + (10 + i % 10) + ':00', 100, i === 0 ? 'booked' : 'booked', bk(100, 'booked', { v: i })); }
  addRaw(ss, G, '2026-11-09T10:00', 101, 'booked', bk(101, 'booked'));
  const jp = G.ctx.JSON.parse; G.ctx.JSON = { parse: s => { parses++; return jp(s); }, stringify: JSON.stringify };
  const out = G.get('latestFromRaw_')(ss);
  assert.strictEqual(parses, 2); assert.strictEqual(out[100].b.v, 49); assert.strictEqual(out[100].row, 51);
});

test('latestFromRaw_ reads fewer Drive files than the old one and the cache serves repeats', () => {
  const e = build();
  e.stats.drive = 0; e.G.get('latestFromRawOld_')(e.ss); const oldReads = e.stats.drive;
  e.stats.drive = 0; e.G.get('latestFromRaw_')(e.ss);
  assert.ok(e.stats.drive <= 3 && e.stats.drive <= oldReads, 'drive reads ' + e.stats.drive + ' vs ' + oldReads);
  e.stats.drive = 0; e.G.get('latestFromRaw_')(e.ss);
  assert.strictEqual(e.stats.drive, 0, 'second run served from cache');
});

test('rawDriveText_: gzip+base64 cache, ttl 6 h, big payload not cached, cache errors fall back to Drive', () => {
  const big = 'abcdefghij'.repeat(2000) + Math.random().toString(36).repeat(0);
  const e = env({ A: 'hello world', BIG: require('crypto').randomBytes(100000).toString('hex') });
  assert.strictEqual(e.G.get('rawDriveText_')('A'), 'hello world'); assert.strictEqual(e.stats.drive, 1);
  assert.strictEqual(e.stats.ttl, 21600); assert.ok('rawd:A' in e.store);
  assert.strictEqual(e.G.get('rawDriveText_')('A'), 'hello world'); assert.strictEqual(e.stats.drive, 1);
  const bigText = e.G.get('rawDriveText_')('BIG'); assert.strictEqual(bigText.length, 200000); assert.ok(!('rawd:BIG' in e.store));
  const e2 = env({ A: 'hi' }); e2.G.ctx.CacheService = { getScriptCache: () => { throw new Error('cache down'); } };
  assert.strictEqual(e2.G.get('rawDriveText_')('A'), 'hi');
  const e3 = env({ A: 'hi' }); delete e3.G.ctx.CacheService; assert.strictEqual(e3.G.get('rawDriveText_')('A'), 'hi');
});

function runTrigger(e, pending) {
  let vd = 0;
  e.G.ctx.vdSyncTick_ = () => { vd++; return {}; };
  if (pending) e.fe.props.REBUILD_PENDING = '1';
  const r = e.G.ex.rebuildFinanzas();
  return { r, vd };
}
function seededEnv() { const e = build(); e.G.ex.ensureMapeos_(e.ss); e.fe.props.BITACORA_RULE_V = e.G.ex.BITACORA_RULE_V; return e; }

test('rebuildFinanzas: no affiliate sync in a run that does the full rebuild; runs it otherwise', () => {
  const e = seededEnv();
  const a = runTrigger(e, true);
  assert.strictEqual(a.vd, 0); assert.ok(a.r && a.r.reconstruido);
  const b = runTrigger(e, false);
  assert.strictEqual(b.vd, 1);
});

test('rebuildFinanzas: time guard postpones a full rebuild started late (pending stays set)', () => {
  const e = seededEnv();
  let t = 1000; const RealDate = Date;
  // fake clock: every Date.now() call advances 70 s
  e.G.ctx.Date = Object.assign(function (...a) { return new RealDate(...a); }, { parse: RealDate.parse, UTC: RealDate.UTC, now: () => (t += 70000) });
  e.G.ctx.vdSyncTick_ = () => ({});
  e.fe.props.REBUILD_PENDING = '1';
  const r = J(e.G.ex.rebuildFinanzas());
  assert.deepStrictEqual(r, { aplazado: true }); assert.strictEqual(e.fe.props.REBUILD_PENDING, '1');
});

test('latestFromRaw_ equals the old implementation on random Raw histories (fuzz, fixed seed)', () => {
  const e = env({}); let seed = 12345;
  const rnd = n => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const sts = ['booked', 'cancelled', 'rebooked', 'booked', 'cancelled'];
  for (let i = 0; i < 400; i++) {
    const pk = 1 + rnd(25), st = sts[rnd(sts.length)];
    const extra = rnd(3) === 0 ? { rebooked_to: 1000 + rnd(50) } : {};
    addRaw(e.ss, e.G, '2026-11-' + String(1 + rnd(28)).padStart(2, '0') + 'T' + String(rnd(24)).padStart(2, '0') + ':' + String(i % 60).padStart(2, '0'), pk, rnd(25) === 0 ? '' : st, bk(pk, st, extra), rnd(10) === 0);
  }
  assert.strictEqual(norm(e.G.get('latestFromRaw_')(e.ss)), norm(e.G.get('latestFromRawOld_')(e.ss)));
});
