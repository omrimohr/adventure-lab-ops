// Round 80: finanzas "salidas" / "lecturas" must not make Apps Script SERVICE calls per departure / purchase (Utilities.formatDate was ~9 per departure and 2 per
// comparison of the Compras sort: 30-50 ms each on slow Google days → 150 s steps and a run killed by Google). Counting fake services, byte-identical output, new piece limits.
const assert = require('assert'), zlib = require('zlib'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const code = read('apps-script/Code.gs'), app = read('apps-script/app.gs'), act = read('apps-script/activos.gs');

function utils(counter) {
  const OFF = -5 * 3600000, p2 = n => String(n).padStart(2, '0');
  const blob = b => ({ _b: Buffer.from(b), getBytes: () => Array.from(Buffer.from(b)), getDataAsString: () => Buffer.from(b).toString('utf8') });
  return {
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (a, s) => Array.from(require('crypto').createHash('sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    formatDate: (d, tz, pt) => { if (counter) counter(pt); const x = new Date(new Date(d).getTime() + OFF), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    newBlob: b => blob(typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b)),
    gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)),
    base64Encode: b => Buffer.from(b).toString('base64'), base64Decode: s => Array.from(Buffer.from(s, 'base64'))
  };
}
function cacheFake() {
  const store = {};
  return { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v) => { store[k] = String(v); },
    putAll: o => { Object.keys(o).forEach(k => { store[k] = String(o[k]); }); }, getAll: ks => { const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } }) };
}
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = cacheFake(); fe.Utilities = utils();
  const G = loadGs([code, app, read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), act], fe);
  const post = p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } });
  F.DEPARTURES[9001].forEach(post); post(F.DEPARTURES[9002][0]);
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  G.ctx.ensureUsuarios_(ss); ss.getSheetByName('Usuarios').appendRow(['Jesús', '1234', 'op', 'sí']);
  G.ctx.bumpMapVer_(); G.ctx.bumpDataVer_();
  for (let i = 0; i < 8 && (fe.REBUILD_PENDING || fe.props.REBUILD_PENDING || fe.props.FIN_PHASE || fe.props.FIN_DIRTY); i++) { G.ctx.RUN_T0_ = 0; G.ctx.rebuildFinanzas(); }
  return { ss, fe, G };
}
/** n copies of every Salidas / Tripulación / Bitácora row (new availability pks) and m purchases with real Date cells */
function scale(e, n, m) {
  ['Salidas', 'Tripulación', 'Bitácora'].forEach(name => {
    const sh = e.ss.getSheetByName(name), hdr = sh._d.rows[0], body = sh._d.rows.slice(1).filter(r => r[0] !== ''), out = [hdr];
    for (let k = 0; k < n; k++) body.forEach(r => { const c = r.slice(); c[0] = String(r[0]) + '0' + k; out.push(c); });
    sh._d.rows = out;
  });
  const cs = e.ss.getSheetByName('Compras');
  for (let i = 0; i < m; i++) cs.appendRow(['C' + i, new Date(Date.UTC(2026, 10, 1 + (i % 28), 15, 0)), 'Prov', ['agu', 'cer', 'gas', 'caf', 'ref'][i % 5], 10, 5 + (i % 7), 50, '', '', '', 'activa', '', 'Jesus', '']);
}
const SVCS = ['Utilities', 'CacheService', 'PropertiesService', 'LockService', 'DriveApp', 'SpreadsheetApp'];
/** runs one piece with every service counted; returns {loop: calls between "lecturas" and "salidas" marks, lect: calls before "lecturas", total} */
function measure(e, piece) {
  const ctx = e.G.ctx, c = { pre: {}, loop: {}, rest: {} }; let phase = 'pre', inBc = false;
  const origBc = ctx.bc_; ctx.bc_ = function (s) { inBc = true; try { if (/lecturas$/.test(s)) phase = 'loop'; else if (/ salidas \(/.test(s)) phase = 'rest'; return origBc.apply(this, arguments); } finally { inBc = false; } };
  const wrap = (name, obj, p) => new Proxy(obj, { get(t, k) {
    const v = t[k]; if (typeof v !== 'function') return v;
    return function () { if (!inBc) { const key = name + '.' + p + String(k); c[phase][key] = (c[phase][key] || 0) + 1; } const r = v.apply(t, arguments); return (r && typeof r === 'object' && !Array.isArray(r) && !(r instanceof Date)) ? wrap(name, r, p + String(k) + '().') : r; };
  } });
  const saved = {}; SVCS.forEach(n => { saved[n] = ctx[n]; ctx[n] = wrap(n, ctx[n], ''); });
  try { ctx.finPieza_(wrap('ss', e.ss, ''), { pieza: piece }); } finally { SVCS.forEach(n => { ctx[n] = saved[n]; }); ctx.bc_ = origBc; }
  const sum = o => Object.keys(o).reduce((a, k) => a + o[k], 0);
  return { pre: sum(c.pre), loop: sum(c.loop), rest: sum(c.rest), fmt: [c.pre, c.loop, c.rest].reduce((a, o) => a + (o['Utilities.formatDate'] || 0), 0), loopDetail: c.loop, all: c };
}

test('fmtTz_ == Utilities.formatDate in America/Cancun (UTC-5 fixed since 2015-02-01), other cases still use the service', () => {
  const calls = []; const fe = { Utilities: utils(p => calls.push(p)) };
  const G = loadGs([code], fe), X = G.ctx;
  const ref = (t, pt) => { const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Cancun', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)).reduce((a, p) => { a[p.type] = p.value; return a; }, {}); const day = f.year + '-' + f.month + '-' + f.day, hm = f.hour + ':' + f.minute; return pt === 'yyyy-MM-dd' ? day : pt === 'HH:mm' ? hm : day + ' ' + hm; };
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const edges = [Date.UTC(2015, 1, 1, 8), Date.UTC(2015, 1, 1, 7, 59), Date.UTC(2026, 11, 31, 4, 59), Date.UTC(2026, 11, 31, 5, 0), Date.UTC(2027, 0, 1, 4, 59), Date.UTC(2026, 2, 8, 7, 0), Date.UTC(2026, 9, 25, 7, 0), Date.UTC(2040, 1, 29, 3, 0)];
  const ts = edges.concat(Array.from({ length: 3000 }, () => Date.UTC(2015, 1, 1, 8) + Math.floor(rnd() * (Date.UTC(2045, 0, 1) - Date.UTC(2015, 1, 1, 8)))));
  calls.length = 0;
  ts.filter(t => t >= Date.UTC(2015, 1, 1, 8)).forEach(t => ['yyyy-MM-dd', 'HH:mm', 'yyyy-MM-dd HH:mm'].forEach(pt => assert.strictEqual(X.fmtTz_(new Date(t), pt), ref(t, pt), new Date(t).toISOString() + ' ' + pt)));
  assert.strictEqual(calls.length, 0, 'current dates never reach the service');
  // outside the fixed-offset window / other pattern / invalid date → the service (unchanged behaviour)
  X.fmtTz_(new Date(Date.UTC(2014, 5, 1)), 'yyyy-MM-dd'); X.fmtTz_(new Date(Date.UTC(2026, 5, 1)), 'EEE'); assert.strictEqual(calls.length, 2);
  assert.strictEqual(X.fmtCell_(new Date(Date.UTC(2026, 11, 14, 4, 0))), '2026-12-13'); assert.strictEqual(X.fmtCell_('2026-12-01'), '2026-12-01');
  assert.strictEqual(X.fmtDate_('2026-12-14T03:30:00Z', 'HH:mm'), '22:30'); assert.strictEqual(X.fmtDate_('', 'HH:mm'), '');
});

test('service calls: the "salidas" loop makes ZERO calls in every piece, at 10 and at 60 copies of the departures', () => {
  [1, 2, 3].forEach(piece => {
    const small = env(), big = env(); scale(small, 10, 20); scale(big, 60, 400);
    const a = measure(small, piece), b = measure(big, piece);
    assert.strictEqual(a.loop, 0, 'piece ' + piece + ' loop (10 copies): ' + JSON.stringify(a.loopDetail));
    assert.strictEqual(b.loop, 0, 'piece ' + piece + ' loop (60 copies): ' + JSON.stringify(b.loopDetail));
    console.log('       piece ' + piece + ': service calls  reads ' + a.pre + ' → ' + b.pre + ' | loop ' + a.loop + ' → ' + b.loop + ' | after ' + a.rest + ' → ' + b.rest + ' | formatDate total ' + a.fmt + ' → ' + b.fmt + ' (departures x6, compras x20)');
  });
});

test('service calls: reads / config / writes of a piece do not grow with departures or purchases (constant per piece)', () => {
  [1, 2, 3].forEach(piece => {
    const small = env(), big = env(); scale(small, 10, 20); scale(big, 60, 400);
    const a = measure(small, piece), b = measure(big, piece);
    assert.strictEqual(b.fmt, a.fmt, 'piece ' + piece + ' Utilities.formatDate count must not depend on the data size');
    assert.ok(b.fmt <= 4, 'only the few constant "today"-style calls remain: ' + b.fmt);
    ['Utilities', 'CacheService', 'PropertiesService', 'LockService', 'DriveApp'].forEach(svc => {
      const sumSvc = x => Object.keys(x.all.pre).concat(Object.keys(x.all.loop), Object.keys(x.all.rest)).filter(k => k.indexOf(svc + '.') === 0).reduce((n, k) => n + (x.all.pre[k] || 0) + (x.all.loop[k] || 0) + (x.all.rest[k] || 0), 0);
      assert.strictEqual(sumSvc(b), sumSvc(a), 'piece ' + piece + ' ' + svc);
    });
    assert.strictEqual(b.pre, a.pre, 'piece ' + piece + ': the same number of spreadsheet calls before the loop'); // each tab / config read once
    assert.strictEqual(b.rest, a.rest, 'piece ' + piece + ': the same number of spreadsheet calls after the loop');
  });
});

test('piece 1 (pay) does not read Productos / Compras / Ajustes / Tours cache; piece 3 does not read Tarifas / Tripulación / Rentas; Config is read once per piece', () => {
  const names = piece => { const e = env(), seen = []; const ss = e.ss, orig = ss.getSheetByName; ss.getSheetByName = n => { seen.push(n); return orig(n); };
    e.G.ctx.finPieza_(ss, { pieza: piece }); ss.getSheetByName = orig; return seen; };
  const n1 = names(1), n2 = names(2), n3 = names(3);
  ['Compras', 'Ajustes', 'Productos'].forEach(t => assert.ok(n1.indexOf(t) < 0 && n2.indexOf(t) >= 0, t + ' only for the cost / stock pieces'));
  ['Tarifas', 'Tripulación', 'Rentas externas'].forEach(t => assert.ok(n3.indexOf(t) < 0 && n1.indexOf(t) >= 0 && n2.indexOf(t) >= 0, t + ' only for the pay / cost pieces'));
  [n1, n2, n3].forEach((n, i) => { const cfg = n.filter(x => x === 'Config').length; assert.ok(cfg <= 3, 'piece ' + (i + 1) + ' Config lookups ' + cfg); });
  const cfgReads = piece => { const e = env(); let reads = 0; const orig = e.G.ctx.readConfig_; e.G.ctx.readConfig_ = function () { reads++; return orig.apply(this, arguments); }; e.G.ctx.finPieza_(e.ss, { pieza: piece }); return reads; };
  [1, 2, 3].forEach(p => assert.strictEqual(cfgReads(p), 1, 'readConfig_ once in piece ' + p));
});

test('byte-identical: pure-JS dates (fast path) vs the Utilities service path, on a scaled sheet, every finance tab + Estimados', () => {
  const TABS = ['Eventuales', 'Resumen semanal', 'Externos', 'Costos salida', 'Stock', 'Control días', 'Estimados'];
  const dump = e => { const o = {}; TABS.forEach(n => { const sh = e.ss.getSheetByName(n); o[n] = sh ? sh._d.rows.map(r => r.map(v => (v instanceof Date ? 'D' : v))) : null; }); return J(o); };
  const a = env(), b = env(); scale(a, 8, 120); scale(b, 8, 120);
  vm.runInContext('CANCUN_FIJO_DESDE_ = Infinity', b.G.ctx); // forces every date through Utilities.formatDate
  [a, b].forEach(e => TABS.slice(0, 6).forEach(n => { const sh = e.ss.getSheetByName(n); if (sh) sh._d.rows = sh._d.rows.slice(0, 1); }));
  a.G.ctx.rebuildFinanzas_(); b.G.ctx.rebuildFinanzas_();
  const da = dump(a); assert.ok(da['Costos salida'].length > 8 && da.Eventuales.length > 8, 'the scaled fixture exercises the loops');
  assert.deepStrictEqual(da, dump(b));
  const c = env(); scale(c, 8, 120); TABS.slice(0, 6).forEach(n => { const sh = c.ss.getSheetByName(n); if (sh) sh._d.rows = sh._d.rows.slice(0, 1); });
  c.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() });
  assert.deepStrictEqual(dump(c), da, 'pieced cycle == one-shot (also with the reduced reads per piece)');
});

test('piece limits: piece 2 never starts after 120 s of run time, piece 3 not after 150 s; the first piece of a run always starts', () => {
  const X = loadGs([code]).ex;
  assert.strictEqual(vm.runInContext('FIN_BUDGET_MS - FIN_RESERVE_MS[2]', loadGs([code]).ctx), 120000);
  assert.strictEqual(vm.runInContext('FIN_BUDGET_MS - FIN_RESERVE_MS[3]', loadGs([code]).ctx), 150000);
  assert.strictEqual(X.finPuedeIniciar_(2, 119999, false), true); assert.strictEqual(X.finPuedeIniciar_(2, 120000, false), false); assert.strictEqual(X.finPuedeIniciar_(2, 150000, false), false);
  assert.strictEqual(X.finPuedeIniciar_(3, 149999, false), true); assert.strictEqual(X.finPuedeIniciar_(3, 150000, false), false);
  assert.strictEqual(X.finPuedeIniciar_(1, 500000, true), true); assert.strictEqual(X.finPuedeIniciar_(2, 500000, true), true, 'first piece of a run always starts');
});

test('wiring: no Utilities.formatDate and no per-iteration service call inside finPieza_ / payForSalida_', () => {
  const body = name => { const i = code.indexOf('function ' + name + '('); const j = code.indexOf('\nfunction ', i + 10); return code.slice(i, j); };
  ['finPieza_', 'payForSalida_', 'ramonaPorSalida_', 'ajusteEvRows_'].forEach(f => assert.ok(!/Utilities\.formatDate/.test(body(f)) || f === 'finPieza_', f));
  const fp = body('finPieza_'); const loop = fp.slice(fp.indexOf('done.forEach('), fp.indexOf("fm('salidas ("));
  assert.ok(!/Utilities\.|SpreadsheetApp|PropertiesService|CacheService|DriveApp|readTab_\(|readConfig_\(|loadEstimados_\(|new Date\(\)/.test(loop), 'the salidas loop contains no service call and no new Date()');
  assert.ok(/new Date\(c\[1\]\)|ymd_\(a\[1\]\)\.localeCompare/.test(fp) === false, 'the Compras sort no longer formats a date inside the comparator');
  assert.ok(/function fmtDate_[\s\S]*fmtTz_\(d, pattern\)/.test(code) && /function fmtCell_[\s\S]*fmtTz_\(v, 'yyyy-MM-dd'\)/.test(code));
});
