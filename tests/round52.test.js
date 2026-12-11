// Round 52: titular (availability headline), desayuno por cantidad, reporte de stock para op (+ cache y tiempos)
const assert = require('assert'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const { loadNew, loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const N = loadNew(), E = N.ex;
const CH = J(N.get('COSTO_HEADERS'));

test('versions: APP_VER = CACHE = v47, BITACORA_RULE_V bumped by one (23)', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(Number(v.slice(1)) >= 47); // round 54: generic
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0);
  assert.ok(Number(E.BITACORA_RULE_V) >= 23); assert.ok(E.bitacoraRuleStale_('22')); // round 58: generic
});

// ---------- 1. titular ----------
test('titularDe_: headline of the LATEST active customer booking that has one; empty when none', () => {
  const b = h => ({ b: { availability: h === undefined ? {} : { headline: h } } });
  assert.strictEqual(E.titularDe_([b('Morning Splash · 2 h')]), 'Morning Splash · 2 h');
  assert.strictEqual(E.titularDe_([b('Old'), b('New  ')]), 'New');
  assert.strictEqual(E.titularDe_([b('Kept'), b(undefined), b('')]), 'Kept');
  assert.strictEqual(E.titularDe_([]), ''); assert.strictEqual(E.titularDe_([b(null)]), '');
});
test('Salidas gets Titular as the LAST column (header-stale → one recompute); computeSalida_ fills it; getData dep.hl', () => {
  const H = J(E.SAL_HEADERS); assert.strictEqual(H[H.length - 2], 'Titular'); assert.strictEqual(E.SAL_TITULAR, H.length - 2);
  assert.strictEqual(E.salHeaderStale_(H.slice(0, -1)), true); assert.strictEqual(E.salHeaderStale_(H), false);
  assert.ok(/hl: String\(s\[SAL_TITULAR\] \|\| ''\)/.test(app));
});
function env(copts) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), cache = cacheFake(copts);
  fe.CacheService = cache.svc; fe.Utilities = utils();
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, cache, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }), api: (fn, args) => JSON.parse(G.ctx.apiResponse_({ fn, args }).text) };
}
test('end to end: webhook with availability.headline → Salidas Titular → getData hl; no headline → empty', () => {
  const e = env(), P = F.DEPARTURES[9001].concat([F.DEPARTURES[9002][0]]).map(x => JSON.parse(JSON.stringify(x)));
  P.forEach(x => { if (x.booking.availability.pk === 9001) x.booking.availability.headline = 'Morning Splash · 2 h'; });
  P.forEach(e.post); e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll(); e.G.ctx.ensureUsuarios_(e.ss);
  const sal = e.rows('Salidas'), H = J(e.G.ex.SAL_HEADERS), t = pk => String(sal.find(r => String(r[0]) === pk)[H.indexOf('Titular')]);
  assert.strictEqual(t('9001'), 'Morning Splash · 2 h'); assert.strictEqual(t('9002'), '');
  const d = J(e.G.ex.getData('0000', '2026-11-01', '2026-12-31', { nocache: true })).deps, by = pk => d.find(x => x.id === pk);
  assert.strictEqual(by('9001').hl, 'Morning Splash · 2 h'); assert.strictEqual(by('9002').hl, '');
});
test('app: headline under the serif name (detail), after the name on the card (ellipsis, same height), quiet rows, hidden when empty', () => {
  assert.ok(/sub:d\.hl\|\|''/.test(html) && /\$\{sub\?`<div class="hlt">/.test(html), 'detail: topBar sub');
  assert.ok(/\$\{d\.hl\?`<span class="hl2">\$\{esc\(d\.hl\)\}<\/span>`:''\}/.test(html), 'headline on its own line under the name');
  assert.ok(/\$\{d\.hl\?`<span class="hl2 hlq">\$\{esc\(d\.hl\)\}<\/span>`:''\}<\/button>/.test(html), 'rentals / day pass: headline on its own line');
  assert.ok(/\.hlt\{font-size:12px;color:var\(--ink3\)/.test(html) && /\.drow \.hl2\{[^}]*color:var\(--ink3\)/.test(html));
  assert.ok(/\.drow \.hl2\{display:block;[^}]*text-overflow:ellipsis/.test(html), 'own line, ellipsis');
});

// ---------- 2. desayuno por cantidad ----------
test('USOS_CF has desayuno cliente / instructor; unknown OPS field names are guessed; the checkbox Uso stays', () => {
  ['desayuno', 'desayuno cliente', 'desayuno instructor'].forEach(u => assert.ok(E.USOS_CF.indexOf(u) >= 0, u));
  const g = n => E.guessFieldUso_(n, 1, { ops: true }).uso;
  assert.strictEqual(g('Desayuno instructores'), 'desayuno instructor'); assert.strictEqual(g('Desayuno clientes'), 'desayuno cliente');
  assert.strictEqual(g('Desayuno incluido'), 'desayuno'); assert.strictEqual(E.guessFieldUso_('Desayuno clientes', 1, { ops: false }).uso, 'ignorar');
  assert.ok(/\['desayuno cliente','Desayuno clientes'\],\['desayuno instructor','Desayuno instructores'\]/.test(html), 'Por configurar chips');
  assert.doesNotThrow(() => E.validateMapeo_('campo', { uso: 'desayuno cliente' }));
});
test('config desayuno_cliente 100 / desayuno_instructor 40 / desayuno_cant_desde 2026-12-05: defaults, validation, labels, REBUILD_PENDING, input sheets', () => {
  const c = E.configFromRows_([]); assert.deepStrictEqual([c.desayuno_cliente, c.desayuno_instructor, c.desayuno_cant_desde], ['100', '40', '2026-12-05']);
  assert.deepStrictEqual(J(E.validateConfig_('desayuno_cliente', '95,5')), { key: 'desayuno_cliente', value: '95.5' });
  assert.deepStrictEqual(J(E.validateConfig_('desayuno_instructor', '0')), { key: 'desayuno_instructor', value: '0' });
  ['-1', 'abc', ''].forEach(v => assert.throws(() => E.validateConfig_('desayuno_cliente', v), /inválido/));
  assert.deepStrictEqual(J(E.validateConfig_('desayuno_cant_desde', '2026-12-10')), { key: 'desayuno_cant_desde', value: '2026-12-10' });
  assert.throws(() => E.validateConfig_('desayuno_cant_desde', '2026-13-40'), /inválida/);
  assert.ok(/desayuno_cliente: 'Desayuno por cliente', desayuno_instructor: 'Desayuno por instructor'/.test(app));
  assert.ok(/x\.key === 'desayuno_cliente' \|\| x\.key === 'desayuno_instructor' \|\| x\.key === 'desayuno_cant_desde' \|\| \/\^ramona_\/\.test\(x\.key\)\)\) setRebuildPending_/.test(app));
  assert.ok(/estimado_umbral\|transporte_hotel\|desayuno_\|ramona_\)/.test(html));
});
const M = E.mapeosFromRows_([], [['4000001', 'Desayuno clientes', 'desayuno cliente', '', 'OK'], ['4000002', 'Desayuno instructores', 'desayuno instructor', '', 'OK'], ['3000001', 'Desayuno', 'desayuno', '', 'OK']], []);
const bit = (pk, name, side, qty, txt) => ['9', 'x', 'y', 'z', 'w', side, name, pk, qty, txt === undefined ? '' : txt];
const CFG = { desayuno_cliente: '100', desayuno_instructor: '40', desayuno_cant_desde: '2026-12-05', ramona_persona: '300', ramona_min: '1200', ramona_max: '2500', ramona_desde: '2026-12-01' };
const D = (rows, o) => J(E.desayunoCosto_(rows, M, (o || {}).pax === undefined ? 5 : o.pax, !!(o || {}).sunrise, (o || {}).fecha || '2026-12-06', CFG, 100));
test('desayunoCosto_: quantities cli × 100 + ins × 40; Regreso wins over Salida for the same field (never double); several fields add up', () => {
  assert.deepStrictEqual(D([bit('4000001', 'Desayuno clientes', 'Regreso', 14), bit('4000002', 'Desayuno instructores', 'Regreso', 2)]), { mxn: 1480, cli: 14, ins: 2, src: 'qty' });
  assert.strictEqual(D([bit('4000001', 'c', 'Salida', 10), bit('4000001', 'c', 'Regreso', 8)]).cli, 8, 'both sides filled → Regreso value');
  assert.strictEqual(D([bit('4000001', 'c', 'Salida', 10)]).cli, 10, 'only Salida present');
  assert.strictEqual(D([bit('4000001', 'c', 'Regreso', 6)]).mxn, 600);
  assert.strictEqual(D([bit('4000002', 'i', 'Regreso', 3)]).mxn, 120);
  assert.strictEqual(D([bit('4000001', 'c', 'Salida', 4), bit('4000001', 'c', 'Regreso', 4)]).cli, 4, 'same value on both sides counts once');
  assert.strictEqual(D([bit('4000001', 'c', 'Regreso', 6), bit('4000001', 'c', 'Salida', 6), bit('4000002', 'i', 'Salida', 1)]).mxn, 640);
});
test('desayunoCosto_: quantities empty/0 → 0 (round 58: the old checkbox is never read from the cutover), NO sunrise default from the cutover date', () => {
  assert.deepStrictEqual(D([bit('3000001', 'Desayuno', 'Regreso', '', 'true')], { pax: 5 }), { mxn: 0, cli: 0, ins: 0, src: 'none' });
  assert.strictEqual(D([bit('4000001', 'c', 'Regreso', 0), bit('3000001', 'Desayuno', 'Regreso', '', 'true')], { pax: 3 }).mxn, 0, 'qty 0 + ticked checkbox → 0');
  assert.strictEqual(D([bit('4000001', 'c', 'Regreso', 2), bit('3000001', 'Desayuno', 'Regreso', '', 'true')], { pax: 3 }).src, 'qty', 'quantities win over the checkbox');
  assert.deepStrictEqual(D([], { sunrise: true }), { mxn: 0, cli: 0, ins: 0, src: 'none' });
  assert.strictEqual(D([bit('3000001', 'Desayuno', 'Regreso', '', 'false')], { sunrise: true }).mxn, 0);
  assert.strictEqual(D([bit('4000001', 'c', 'Regreso', '')]).mxn, 0);
});
test('desayunoCosto_: before desayuno_cant_desde = the old logic (checkbox wins, default on for sunrise), quantities ignored', () => {
  const old = (rows, o) => J(E.desayunoCosto_(rows, M, 4, !!o.sunrise, '2026-12-04', CFG, 100));
  assert.deepStrictEqual(old([], { sunrise: true }), { mxn: 400, cli: 0, ins: 0, src: 'old' });
  assert.strictEqual(old([], { sunrise: false }).mxn, 0);
  assert.strictEqual(old([bit('3000001', 'Desayuno', 'Regreso', '', 'false')], { sunrise: true }).mxn, 0);
  assert.strictEqual(old([bit('4000001', 'c', 'Regreso', 9)], { sunrise: false }).mxn, 0, 'quantity fields are not used before the date');
  assert.strictEqual(E.desayunoCosto_([], M, 4, true, '2026-12-05', CFG, 100).src, 'none', 'the date itself already uses the new rule');
  assert.strictEqual(E.desayunoCosto_([], M, 4, true, '2026-12-05', {}, 100).src, 'none', 'missing cfg → defaults');
});
test('desayunoDetalle_: "14 cli + 2 ins" | "tick" | empty', () => {
  assert.strictEqual(E.desayunoDetalle_({ src: 'qty', cli: 14, ins: 2 }), '14 cli + 2 ins');
  assert.strictEqual(E.desayunoDetalle_({ src: 'tick' }), 'tick');
  ['none', 'old'].forEach(s => assert.strictEqual(E.desayunoDetalle_({ src: s }), ''));
});
test('Costos salida: Desayuno detalle is the LAST column; Desayuno (MXN) keeps its column; getData costs.desD; client line text', () => {
  assert.strictEqual(CH[CH.length - 3], 'Desayuno detalle'); assert.strictEqual(CH[CH.indexOf('Desayuno (MXN)')], 'Desayuno (MXN)');
  assert.ok(/desD: String\(k\[25\] \|\| ''\)/.test(app) && /desD = desayunoCosto_\(b, M, paxN, sunrise/.test(code));
  assert.ok(/Desayuno\$\{desTxt\(c\.desD,d\)\}/.test(html));
  const fn = new Function('depPax', html.match(/function desTxt\(t,d\)\{.*\n/)[0] + '; return desTxt;')(() => ({ n: 5 }));
  assert.strictEqual(fn('14 cli + 2 ins'), ' · 14 clientes + 2 instr.'); assert.strictEqual(fn('1 cli + 0 ins'), ' · 1 cliente');
  assert.strictEqual(fn('0 cli + 3 ins'), ' · 3 instr.'); assert.strictEqual(fn('tick', {}), ' · 5 pers.'); assert.strictEqual(fn(''), '');
});
const CSUP = [F.crew(F.role(11, 'Capitan', 'Captain'), 'Juan Pérez', 'juan')];
const sup = (pk, av, item, start, end, extra) => F.booking({ pk, av, item, itemName: 'SUP ' + item, start, end, paid: 100000, crew: CSUP, customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')].concat(extra || []) });
test('end to end: quantities from the bitácora rule from 5 Dec; before it the old default; costo total follows; detail column', () => {
  const e = env(), q = (n, v) => F.cfv(n, n === 4000001 ? 'Desayuno clientes' : 'Desayuno instructores', String(v)), tk = F.cfv(3000001, 'Desayuno', 'true');
  const ops = c => [F.cust(1332005, 'OPS · Regreso', c)];
  // cutover set to 2026-03-11 (Config). 10 mar 06:00 sunrise no fields (old rule: default 2 × 100) · 12 mar 06:00 sunrise no fields (0) · 6 dic 06:00 qty 14 + 2 · 13 mar sunrise checkbox only (2 × 100) · 13 mar sunset with quantities 3 + 0
  e.post(sup(8101, 9401, 244134, '2026-03-10T11:00:00Z', '2026-03-10T13:00:00Z'));
  e.post(sup(8102, 9402, 244134, '2026-03-12T11:00:00Z', '2026-03-12T13:00:00Z'));
  e.post(sup(8103, 9403, 244134, '2026-03-12T11:30:00Z', '2026-03-12T13:30:00Z')); e.post(sup(8104, 9403, 244134, '2026-03-12T11:30:00Z', '2026-03-12T13:30:00Z', ops([q(4000001, 14), q(4000002, 2)])));
  e.post(sup(8105, 9404, 244134, '2026-03-13T11:00:00Z', '2026-03-13T13:00:00Z')); e.post(sup(8106, 9404, 244134, '2026-03-13T11:00:00Z', '2026-03-13T13:00:00Z', ops([tk])));
  e.post(sup(8107, 9405, 244135, '2026-03-13T20:00:00Z', '2026-03-13T22:00:00Z')); e.post(sup(8108, 9405, 244135, '2026-03-13T20:00:00Z', '2026-03-13T22:00:00Z', ops([q(4000001, 3), q(4000002, 0)])));
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll(); e.G.ex.setConfig('0000', 'desayuno_cant_desde', '2026-03-11');
  ['244134', '244135'].forEach(pk => e.G.ex.setMapeo('0000', 'item', pk, { tipo: 'compartido', barco: 'sup', bitacora: 'sí', fields: '' }));
  e.G.ex.setMapeo('0000', 'campo', '4000001', { uso: 'desayuno cliente' }); e.G.ex.setMapeo('0000', 'campo', '4000002', { uso: 'desayuno instructor' }); e.G.ex.setMapeo('0000', 'campo', '3000001', { uso: 'desayuno' });
  e.G.ex.rebuildAll();
  const c = e.rows('Costos salida'), by = pk => c.find(r => String(r[0]) === pk), g = (pk, n) => by(pk)[CH.indexOf(n)];
  assert.deepStrictEqual([g('9401', 'Desayuno (MXN)'), g('9401', 'Desayuno detalle')], [200, ''], 'before the cutover: old default for sunrise');
  assert.deepStrictEqual([g('9402', 'Desayuno (MXN)'), g('9402', 'Desayuno detalle')], [0, ''], 'from the cutover: nothing filled = 0, no sunrise default');
  assert.deepStrictEqual([g('9403', 'Desayuno (MXN)'), g('9403', 'Desayuno detalle')], [1480, '14 cli + 2 ins']);
  assert.deepStrictEqual([g('9404', 'Desayuno (MXN)'), g('9404', 'Desayuno detalle')], [0, ''], 'round 58: ticked old checkbox alone → no breakfast');
  assert.deepStrictEqual([g('9405', 'Desayuno (MXN)'), g('9405', 'Desayuno detalle')], [300, '3 cli + 0 ins'], 'any tour type may fill it');
  ['9403', '9405'].forEach(pk => {
    const sum = ['Bebidas (MXN)', 'Hielo (MXN)', 'Gasolina (MXN)', 'Fruta (MXN)', 'Desayuno (MXN)', 'Café (MXN)', 'Tripulación (MXN)', 'Costos adicionales (MXN)', 'Ajustes (MXN)', 'Transporte (MXN)'].reduce((a, n) => a + (Number(g(pk, n)) || 0), 0);
    assert.ok(Math.abs(g(pk, 'Costo total (MXN)') - sum) < 0.02, 'Costo total includes the quantity desayuno ' + pk);
  });
  const d = J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31', { nocache: true })).deps.find(x => x.id === '9403');
  assert.deepStrictEqual([d.costs.des, d.costs.desD], [1480, '14 cli + 2 ins']);
  // changing a rate recalculates the history
  e.G.ex.setConfig('0000', 'desayuno_cliente', '120'); assert.ok(e.fe.props.REBUILD_PENDING);
  e.G.ex.rebuildAll(); assert.strictEqual(e.rows('Costos salida').find(r => String(r[0]) === '9403')[CH.indexOf('Desayuno (MXN)')], 14 * 120 + 80);
});

// ---------- 3 + 4. stock report for op, cache, timings ----------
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
  const store = {}, st = { gets: 0, puts: 0, store };
  return Object.assign(st, { svc: { getScriptCache: () => {
    const down = k => { if (opts && opts.broken && /^sr:/.test(k)) throw new Error('cache down'); };
    return { get: k => { down(k); st.gets++; return k in store ? store[k] : null; }, put: (k, v) => { down(k); st.puts++; store[k] = String(v); },
      putAll: o => { Object.keys(o).forEach(down); Object.keys(o).forEach(k => { store[k] = String(o[k]); }); },
      getAll: ks => { ks.forEach(down); const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } };
  } } });
}
function stockEnv(copts) {
  const e = env(copts);
  F.DEPARTURES[9001].forEach(e.post); e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll(); e.G.ctx.ensureUsuarios_(e.ss);
  e.ss.getSheetByName('Usuarios').appendRow(['Jesús', '1234', 'op', 'sí']);
  e.api('addCompra', ['0000', { cid: 'u-1', d: '2026-11-20', sup: 'S', lines: [{ i: 'cer', q: 24, p: 18 }] }]);
  return e;
}
test('stockReport: admin AND op may read it; a wrong PIN is refused; same full table for both', () => {
  const e = stockEnv(), G = e.G.ex;
  const a = J(G.stockReport('0000', '2026-11-01', '2026-11-30')), o = J(G.stockReport('1234', '2026-11-01', '2026-11-30'));
  assert.ok(a.ok && o.ok); assert.deepStrictEqual(o, a);
  assert.ok(o.totals && 'compras' in o.totals && 'consumo' in o.totals && 'valor' in o.totals && o.rows.length && 'val' in o.rows[0]);
  assert.throws(() => G.stockReport('9999', '2026-11-01', '2026-11-30'), /PIN/);
  assert.throws(() => G.stockReport('1234', 'x', 'y'), /fechas/);
});
test('stockReport cache: cached = uncached; a hit does not reload the ledger; a write (DATA_VER) or another day/dates is a miss; T_STOCKREP recorded', () => {
  const e = stockEnv(), G = e.G.ex; let loads = 0; const orig = e.G.ctx.loadMoves_; e.G.ctx.loadMoves_ = (...a) => { loads++; return orig(...a); };
  const ref = J(G.stockReport('0000', '2026-11-01', '2026-11-30', { nocache: true })); assert.strictEqual(loads, 1);
  assert.strictEqual(Object.keys(e.cache.store).filter(k => /^sr:/.test(k)).length, 0, 'nocache stores nothing');
  const miss = J(G.stockReport('1234', '2026-11-01', '2026-11-30')); assert.strictEqual(loads, 2); assert.deepStrictEqual(miss, ref);
  const hit = J(G.stockReport('0000', '2026-11-01', '2026-11-30')); assert.strictEqual(loads, 2, 'hit: no recomputation'); assert.deepStrictEqual(hit, ref);
  G.stockReport('0000', '2026-11-01', '2026-11-15'); assert.strictEqual(loads, 3, 'other dates → miss');
  e.api('addCompra', ['0000', { cid: 'u-2', d: '2026-11-21', sup: 'S', lines: [{ i: 'cer', q: 6, p: 18 }] }]); // a write bumps DATA_VER
  const after = J(G.stockReport('0000', '2026-11-01', '2026-11-30')); assert.strictEqual(loads, 4, 'after a write → recomputed');
  assert.deepStrictEqual(after, J(G.stockReport('0000', '2026-11-01', '2026-11-30', { nocache: true })));
  assert.notDeepStrictEqual(after.totals, ref.totals, 'the new purchase shows');
  const t = JSON.parse(e.fe.props.T_STOCKREP); assert.ok(typeof t.last === 'number' && typeof t.max24 === 'number' && t.at);
  assert.ok(E.SISTEMA_KEYS.indexOf('T_STOCKREP') >= 0);
  assert.strictEqual(G.srKey_('v1', 'a', 'b', 'c'), 'sr:v1:a:b:c');
});
test('stockReport cache: any cache problem → normal path, same result', () => {
  const e = stockEnv({ broken: true }), G = e.G.ex;
  const ref = J(G.stockReport('0000', '2026-11-01', '2026-11-30', { nocache: true }));
  assert.deepStrictEqual(J(G.stockReport('0000', '2026-11-01', '2026-11-30')), ref);
  const e2 = stockEnv(); const r = J(e2.G.ex.stockReport('0000', '2026-11-01', '2026-11-30'));
  const key = Object.keys(e2.cache.store).find(k => /^sr:[^:]*:2026-11-01:2026-11-30:\d{4}-\d{2}-\d{2}$/.test(k)); assert.ok(key, 'pointer key');
  e2.cache.store[key] = 'garbage'; assert.deepStrictEqual(J(e2.G.ex.stockReport('0000', '2026-11-01', '2026-11-30')), r);
});
test('stockReport loadMoves_: the mapping tabs are read ONCE (loadMapeos_ shared with cafeKgFor_)', () => {
  const e = stockEnv(); let n = 0; const o = e.G.ctx.loadMapeos_; e.G.ctx.loadMapeos_ = (...a) => { n++; return o(...a); };
  e.G.ex.loadMoves_(e.ss); assert.strictEqual(n, 1);
  assert.ok(/cafeKgFor_\(ss, salidas, bitBy, prodRows, M\)/.test(app));
});
test('app: the stock report row / button is visible and opens for op (admin or op), not for others', () => {
  assert.ok(/acts:\[\(S\.role==='admin'\|\|S\.role==='op'\)&&\{k:'sreport'/.test(html));
  assert.ok(/function openReport\(\)\{\s*if\(S\.role!=='admin'&&S\.role!=='op'\)return;/.test(html));
  assert.ok(/'stockReport'/.test(app) || /stockReport: stockReport/.test(app));
});
