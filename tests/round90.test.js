// Round 90: tab bar sized by tab count, no incident triangle in the top bar (Más row instead), client cache of report screens (stale-while-revalidate), server DATA_VER caches.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib');
const { loadGs, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), app = read('apps-script/app.gs'), act = read('apps-script/activos.gs');
const body = (src, name) => { const i = src.indexOf('function ' + name + '('); assert.ok(i >= 0, name); const j = src.indexOf('\nfunction ', i + 10); return src.slice(i, j < 0 ? undefined : j); };

// ---------- 1. tab bar ----------
test('tab bar: grid sized by the number of tabs (no fixed repeat(5)), Tareas fully hidden', () => {
  assert.ok(!/repeat\(5,1fr\)/.test(html), 'no fixed 5 columns');
  assert.ok(/\.tabbar \.in\{[^}]*grid-auto-flow:column;grid-auto-columns:minmax\(0,1fr\)/.test(html), 'one equal column per tab');
  assert.ok(/const TAREAS_ON=(false|true)/.test(html) && /if\(!TAREAS_ON\)TABS\.splice\(TABS\.findIndex\(t=>t\[0\]==='tareas'\),1\)/.test(html));
  assert.ok(/\$\('tabs'\)\.style\.setProperty\('--ntabs',TABS\.length\)/.test(html));
  // badge lookups tolerate a missing tab
  assert.ok(/const tb=document\.querySelector\('\.tab\[data-tab="tareas"\]'\);\s*if\(tb\)/.test(html));
  assert.ok(/const mb=document\.querySelector\('\.tab\[data-tab="mas"\]'\);\s*if\(mb\)/.test(html));
  // nothing about Tareas is reachable in Más while hidden
  assert.ok(!/<span class="t">Tareas del equipo<\/span>/.test(html), 'round 112: no «Tareas del equipo» row in Más');
  assert.ok(/a\.tipo==='tareas'&&typeof TAREAS_ON!=='undefined'&&!TAREAS_ON\)return/.test(html));
  // simulate: 4 tabs => 4 columns (auto flow), 5 tabs => 5
  const m = html.match(/const TABS=\[[\s\S]*?\];\nif\(!TAREAS_ON\)TABS\.splice[^\n]*/)[0];
  const t4 = vm.runInNewContext('const TAREAS_ON=false;' + m + ';TABS.length', {}), t5 = vm.runInNewContext('const TAREAS_ON=true;' + m + ';TABS.length', {});
  assert.deepStrictEqual([t4, t5], [4, 5]);
});

// ---------- 2. incidents entry point ----------
test('top bar has no incident triangle; Más has "Reportar incidencia" for incPuede only, before the logout group', () => {
  const rb = html.slice(html.indexOf('function roleBar('), html.indexOf('\n', html.indexOf('function roleBar(')));
  assert.ok(!/data-incgen/.test(rb) && !/Registrar incidencia/.test(rb) && !/svgI\('alert'/.test(rb));
  assert.ok(/data-report/.test(rb) && /data-bell/.test(rb), 'report + bell stay');
  const mas = html.slice(html.indexOf('\nmas(){'), html.indexOf('\nconceptos(){'));
  assert.ok(/incPuede\(\)\?`<div class="group"><div class="list"><button type="button" class="cell" data-incgen>[^`]*Reportar incidencia[^`]*svgI\('alert',20\)|incPuede\(\)\?`[^`]*svgI\('alert',20\)[^`]*Reportar incidencia/.test(mas));
  assert.ok(mas.indexOf('Reportar incidencia') > mas.indexOf("grp('Configuración'") && mas.indexOf('Reportar incidencia') < mas.indexOf('data-logout'), 'bottom of the list, above logout');
  assert.ok(/if\(on\('\[data-incgen\]'\)\)\{openInc\(''\);return\}/.test(html), 'opens the sheet without a departure');
  // puesto rule (client)
  const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0], U = vm.runInNewContext(pm + '\n({incPuedeC})', {});
  ['director', 'comercial', 'coordinador'].forEach(p => assert.strictEqual(U.incPuedeC(p), true, p));
  ['asistente', 'administracion', '', undefined].forEach(p => assert.strictEqual(U.incPuedeC(p), false, String(p)));
  assert.ok(/data-incnew/.test(html), 'departure incidents stay inside the departure detail');
});

// ---------- 3. client cache ----------
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({strHash, rcRelated, rcKey, rcFnOf, rcEnvelope, rcUsable, rcShouldSave, rcTrim, RC_READS, RC_MAX_ENTRY, RC_MAX_ENTRIES, CACHE_MAX_AGE})', {});
test('client cache: key per user + fn + args; envelope usable only for this user / version / age', () => {
  assert.notStrictEqual(U.rcKey('0000', 'getActivos', []), U.rcKey('1234', 'getActivos', []));
  assert.notStrictEqual(U.rcKey('0000', 'reporteMensual', ['2026-12']), U.rcKey('0000', 'reporteMensual', ['2026-11']));
  assert.strictEqual(U.rcFnOf(U.rcKey('0000', 'gasolinaReport', ['a', 'b'])), 'gasolinaReport');
  assert.ok(U.rcKey('0000', 'x', []).indexOf('adv_ops_c') === 0, 'logout cacheClear() removes it');
  const now = 1e12, d = { ok: true, activos: [] }, env_ = pin => JSON.parse(U.rcEnvelope(d, pin, 'v81', now, 7e5));
  assert.strictEqual(U.rcUsable(env_('0000'), now + 1000, 'v81', '0000'), true);
  assert.strictEqual(U.rcUsable(env_('0000'), now + 1000, 'v81', '1234'), false, 'another user');
  assert.strictEqual(U.rcUsable(env_('0000'), now + 1000, 'v82', '0000'), false, 'another app version');
  assert.strictEqual(U.rcUsable(env_('0000'), now + U.CACHE_MAX_AGE + 1, 'v81', '0000'), false, 'older than 3 days');
  assert.strictEqual(U.rcUsable(null, now, 'v81', '0000'), false);
  assert.strictEqual(U.rcUsable({ at: now, v: 'v81', k: U.strHash('0000') }, now, 'v81', '0000'), false, 'no data');
  assert.strictEqual(U.rcEnvelope(null, '0', 'v81', 1, 100), null);
  assert.strictEqual(U.rcEnvelope({ x: 'x'.repeat(500) }, '0', 'v81', 1, 100), null, 'size cap');
  assert.ok(JSON.parse(U.rcEnvelope(d, '0', 'v81', 1, 1000, true)).stale === true);
});
test('client cache: stale-on-write mapping', () => {
  const act = ['getMantenimiento', 'getActivos'];
  ['addCorrectivo', 'cerrarCorrectivo', 'anularCorrectivo', 'costoCorrectivo', 'saveActivo', 'addDocumentoActivo', 'anularDocumentoActivo', 'eliminarActivo'].forEach(f => act.forEach(r => assert.ok(U.rcRelated(f).includes(r), f + ' -> ' + r)));
  ['cerrarReporte', 'reabrirReporte', 'guardarReunion'].forEach(f => assert.ok(U.rcRelated(f).includes('reporteSemanal'), f));
  assert.ok(U.rcRelated('cerrarReporte').includes('estimadosReport'));
  assert.deepStrictEqual(Array.from(U.rcRelated('saveUser')), ['listUsers', 'cfgAvGet']);
  // reads never invalidate; unknown writers invalidate EVERYTHING (safe default)
  Object.keys(U.RC_READS).forEach(f => assert.strictEqual(U.rcRelated(f).length, 0, f));
  assert.deepStrictEqual(Array.from(U.rcRelated('addCompra')).sort(), Object.keys(U.RC_READS).sort());
  assert.deepStrictEqual(Array.from(U.rcRelated('getData')), []);
  assert.deepStrictEqual(Array.from(U.rcRelated('cfgAvGet')), [], 'config data is never cached outside memory');
  // an answer requested BEFORE the write is not saved
  assert.strictEqual(U.rcShouldSave(100, { getActivos: 150 }, 'getActivos'), false);
  assert.strictEqual(U.rcShouldSave(200, { getActivos: 150 }, 'getActivos'), true);
  assert.strictEqual(U.rcShouldSave(100, {}, 'getActivos'), true);
  assert.strictEqual(U.rcShouldSave(100, { getMantenimiento: 150 }, 'getActivos'), true);
});
test('client cache: LRU index keeps the newest entries', () => {
  let idx = []; for (let i = 0; i < 40; i++) idx = U.rcTrim(idx, 'k' + i, i).keep;
  assert.strictEqual(idx.length, U.RC_MAX_ENTRIES); assert.strictEqual(idx[0].k, 'k39');
  const t = U.rcTrim(idx, 'k5', 99); assert.ok(t.drop.length === 1 && t.keep[0].k === 'k5');
});
test('client wiring: every report screen paints the saved copy, refreshes in the background, softRender, hint, no config in storage', () => {
  [['stockReport', 'srFetch'], ['eventualesReport', 'evFetch'], ['getMantenimiento', 'mntFetch'], ['getActivos', 'actFetch'], ['estimadosReport', 'estFetch'], ['reporteSemanal', 'rpFetch'], ['reporteMensual', 'rmFetch'], ['gasolinaReport', 'gasFetch'], ['listUsers', 'usersFetch']].forEach(([fn, f]) => {
    const b = body(html.replace(/\nasync function /g, '\nfunction '), f);
    assert.ok(new RegExp("rcGet\\('" + fn + "'").test(b) && new RegExp("srvC\\('" + fn + "'").test(b), f + ' reads cache then refreshes');
    assert.ok(/softRender\(\)/.test(b) && !/window\.scrollTo\(0,y\)/.test(b), f + ' repaints softly');
  });
  // round 95: Configuración avanzada IS stored on the device, but only while the code session is alive (see round95.test.js); never through srvC
  assert.ok(!/srvC\('cfgAvGet'/.test(html) && !/localStorage\.setItem[^;]*cfgAvGet/.test(html) && /function cfgCacheSave\(d\)\{if\(cfgOk\(S\.cfg,Date\.now\(\)\)\)rcPut\('cfgAvGet'/.test(html), 'cfgAvGet only through the guarded cfgCache helpers');
  assert.ok(/async function cfgRefreshBg\(\)/.test(html) && /else cfgRefreshBg\(\);\s*return\}/.test(html), 'config: painted at once, refreshed in the background');
  assert.ok(/agoLabel\(!!S\.updating\|\|\(S\.rcN\|\|0\)>0/.test(html), 'Actualizando… while a cached screen refreshes');
  assert.ok(/const srv=\(fn,\.\.\.args\)=>[^\n]*API\(fn,accCred\(\),\.\.\.args\)\)\.then\(r=>\{rcInvalidate\(fn\);return r\}\)/.test(html), 'direct writes mark related caches stale');
  assert.ok(/Q\.push\(q\);qSave\(\);rcInvalidate\(fn\);/.test(html), 'queued writes mark them stale at once');
  assert.ok(/function logout\(msg\)\{[\s\S]*?cacheClear\(\);docCacheClear\(\);S\.pref=false;S\.act=null;/.test(html), 'logout clears');
  assert.ok(/rcPut\('reporteSemanal',\[d\.lunes\],d,Date\.now\(\)\)/.test(html), 'close / reopen result is stored fresh');
  assert.ok(/if\(S\.mnt&&S\.mnt\.data\)\{try\{await mntFetch\(true\)\}/.test(html), 'after the queue empties Mantenimiento is refreshed too');
  const b = body(html, 'rcPut'); assert.ok(/try\{/.test(b) && /catch\(e\)\{\}/.test(b));
});
test('client prefetch: Activos + Mantenimiento once per session, idle, only with perm activos (round 95: via pfPlan / rcRun)', () => {
  const b = body(html, 'rcPrefetch') + body(html, 'rcRun'), pl = body(html, 'pfPlan');
  assert.ok(/S\.pref/.test(b) && /requestIdleCallback/.test(b) && /srvC\(it\.fn,it\.args,null\)/.test(b) && /activos:can\('activos'\)/.test(b));
  assert.ok(/if\(o\.activos\)\{l\.push\(\{fn:'getActivos',args:\[\]\}\);l\.push\(\{fn:'getMantenimiento',args:\[\]\}\);/.test(pl));
  assert.ok(/if\(d\.stale\)bgFin\(\);\n  rcPrefetch\(\);/.test(html));
});
test('version bumped together', () => {
  const v = html.match(/const APP_VER='(v\d+)'/)[1]; assert.ok(new RegExp("const CACHE = 'al-ops-" + v + "'").test(sw));
});

// ---------- 4. server caches ----------
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), p2 = n => String(n).padStart(2, '0'), store = {}, st = { store, puts: 0, hits: 0 };
  const blob = b => ({ _b: Buffer.from(b), getBytes: () => Array.from(Buffer.from(b)), getDataAsString: () => Buffer.from(b).toString('utf8') });
  fe.CacheService = { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v) => { st.puts++; store[k] = String(v); }, putAll: o => { Object.keys(o).forEach(k => { store[k] = String(o[k]); }); st.puts++; }, getAll: ks => { const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } }) };
  fe.Utilities = { formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() - 5 * 3600000), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' }, computeDigest: (alg, x) => Array.from(require('crypto').createHash('sha1').update(String(x), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)), base64Decode: s => Array.from(Buffer.from(s, 'base64')), base64Encode: b => Buffer.from(b).toString('base64'),
    newBlob: b => blob(typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b)), gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)) };
  fe.DriveApp = { getFoldersByName: () => ({ hasNext: () => false }), createFolder: n => ({ createFile: b => ({ getUrl: () => 'https://drive.example/x' }) }) };
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe);
  G.ex.getData('0000', '2026-12-01', '2026-12-31', { nocache: true });
  ss.getSheetByName('Usuarios')._d.rows.push(['Jesús', '3333', 'op', 'sí']);
  const api = (fn, ...a) => { const r = JSON.parse(G.ex.doPost({ postData: { contents: JSON.stringify({ type: 'api', fn, args: a }) } }).text); if (!r.ok) throw new Error(r.error); return r.result; };
  return { ss, G, fe, st, api, apiRaw: (fn, ...a) => JSON.parse(G.ex.doPost({ postData: { contents: JSON.stringify({ type: 'api', fn, args: a }) } }).text) };
}
const keys = (e, pre) => Object.keys(e.st.store).filter(k => k.indexOf(pre) === 0 && !/:\d+$/.test(k) || false);
test('repKey_: name + DATA_VER + day + dims, no PIN / token', () => {
  const e = env();
  assert.strictEqual(e.G.ex.repKey_('act', '12.ab', '2026-12-17', []), 'rc:act:12.ab:2026-12-17:');
  assert.strictEqual(e.G.ex.repKey_('rpt', '7', '2026-12-14', ['2026-12-14', 1]), 'rc:rpt:7:2026-12-14:2026-12-14:1');
  for (const f of ['getActivosBuild_', 'getMantenimientoBuild_']) assert.ok(!/pin|token/i.test(body(act, f).split('\n')[0]), f);
});
test('repCached_: miss builds + stores under DATA_VER, hit skips the build, new DATA_VER misses, nocache bypasses, failures are not stored', () => {
  const e = env(); let n = 0; const build = () => { n++; return { ok: true, n }; };
  const get = opts => e.G.ex.repCached_('t', ['a'], opts, build);
  assert.strictEqual(get().n, 1); assert.strictEqual(get().n, 1); assert.strictEqual(n, 1, 'second call = hit');
  e.fe.props.DATA_VER = 'changed'; assert.strictEqual(get().n, 2, 'DATA_VER bump = miss');
  assert.strictEqual(get({ nocache: true }).n, 3); assert.strictEqual(get().n, 2, 'nocache did not touch the stored copy');
  const bad = () => { n++; return { ok: false }; }; e.G.ex.repCached_('u', [], null, bad); e.G.ex.repCached_('u', [], null, bad); assert.strictEqual(n, 5, 'ok:false never cached');
});
test('getActivos / getMantenimiento: cached by DATA_VER after auth; a write (saveActivo / addCorrectivo) shows up at once; wrong PIN / no perm never see the cache', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const a1 = e.api('getActivos', '3333'), puts = e.st.puts; assert.ok(a1.ok && a1.activos.length === 17);
  assert.ok(Object.keys(e.st.store).some(k => /^rc:act:/.test(k)), 'stored');
  const a2 = e.api('getActivos', '0000'); assert.deepStrictEqual(a2, a1, 'same payload for every user with the perm'); assert.strictEqual(e.st.puts, puts, 'hit: nothing new stored');
  assert.ok(/PIN/.test(e.apiRaw('getActivos', '9999').error), 'auth first');
  const n = e.api('saveActivo', '3333', { nombre: 'Lancha Nueva', tipo: 'otro' });
  const a3 = e.api('getActivos', '3333'); assert.strictEqual(a3.activos.length, 18, 'write bumped DATA_VER'); assert.ok(a3.activos.some(x => x.id === n.id));
  const m1 = e.api('getMantenimiento', '3333'); assert.ok(m1.ok && Object.keys(e.st.store).some(k => /^rc:mant:/.test(k)));
  const hur = a3.activos.find(x => x.nombre === 'Huracán').id;
  e.api('addCorrectivo', '3333', { activoId: hur, texto: 'Falla motor', fuera: true, desde: '2026-12-16', costo: 1200, cid: 'c90a' });
  const m2 = e.api('getMantenimiento', '3333'), h = m2.boats.find(b => b.id === hur);
  assert.ok(h && JSON.stringify(m2) !== JSON.stringify(m1), 'new correctivo visible after the write');
  assert.strictEqual(JSON.stringify(e.G.ex.getMantenimiento('3333', { nocache: true })), JSON.stringify(m2), 'cached == recomputed');
});
test('estimadosReport / gasolinaReport / reporteSemanal: DATA_VER cache, admin only, nocache path equals the cached one', () => {
  const e = env(), J_ = x => JSON.parse(JSON.stringify(x));
  const s1 = e.api('estimadosReport', '0000'), s2 = e.api('estimadosReport', '0000');
  assert.deepStrictEqual(s2, s1); assert.ok(Object.keys(e.st.store).some(k => /^rc:est:/.test(k)));
  assert.deepStrictEqual(J_(e.G.ex.estimadosReport('0000', { nocache: true })), s1);
  assert.ok(/Solo admin/.test(e.apiRaw('estimadosReport', '3333').error), 'op never gets the cached copy');
  const g1 = e.api('gasolinaReport', '0000', '2026-12-01', '2026-12-31'); assert.ok(Object.keys(e.st.store).some(k => /^rc:gas:/.test(k)));
  assert.deepStrictEqual(e.api('gasolinaReport', '0000', '2026-12-01', '2026-12-31'), g1);
  assert.deepStrictEqual(J_(e.G.ex.gasolinaReport('0000', '2026-12-01', '2026-12-31', { nocache: true })), g1);
  assert.ok(/Solo admin/.test(e.apiRaw('gasolinaReport', '3333', '2026-12-01', '2026-12-31').error));
  const r1 = e.api('reporteSemanal', '3333', ''), rk = Object.keys(e.st.store).filter(k => /^rc:rpt:/.test(k));
  assert.ok(rk.some(k => /^rc:rpt:[^:]*:\d{4}-\d\d-\d\d:\d{4}-\d\d-\d\d:0$/.test(k)), 'op copy keyed by the admin flag (0)');
  const r2 = e.api('reporteSemanal', '0000', ''); assert.strictEqual(r1.admin, false); assert.strictEqual(r2.admin, true, 'admin flag never leaks through the cache');
  assert.deepStrictEqual(J_(e.G.ex.reporteSemanal('3333', '', { nocache: true })), r1);
});
test('server wiring: report writers bump DATA_VER; cached fns authorize before the cache; cerrarSemana bypasses it; no PIN in keys', () => {
  assert.ok(/function getActivos\(pin, opts\) \{\s*auth_\(pin, 'activos'\);\s*return repCached_\('act'/.test(act));
  assert.ok(/function getMantenimiento\(pin, opts\) \{\s*auth_\(pin, 'activos'\);\s*return repCached_\('mant'/.test(act));
  assert.ok(/function reporteSemanal\(pin, lunes, opts\) \{\s*const u = auth_\(pin\), l = rptWeek_\(lunes\);\s*[^\n]*\n\s*return repCached_\('rpt', \[l, u\.rol === 'admin' \? 1 : 0\]/.test(app));
  assert.ok(/estimadosReport\(pin, \{ nocache: true \}\)/.test(app), 'cerrarSemana returns fresh numbers');
  // every writer of what these reports read bumps DATA_VER: ACT_WRITERS_ bump explicitly, the rest through apiResponse_ (not in API_NO_FIN_)
  ['addCorrectivo', 'cerrarCorrectivo', 'anularCorrectivo', 'costoCorrectivo', 'saveActivo', 'eliminarActivo', 'addDocumentoActivo', 'anularDocumentoActivo'].forEach(f => assert.ok(new RegExp('ACT_WRITERS_ = \\{[^}]*' + f + ': 1').test(app), f));
  ['cerrarReporte', 'reabrirReporte', 'guardarReunion', 'cerrarSemana', 'addCompra', 'addAjuste', 'addConteo'].forEach(f => assert.ok(!new RegExp('API_NO_FIN_ = \\{[^}]*\\b' + f + ':').test(app), f + ' bumps DATA_VER'));
  ['getActivos', 'getMantenimiento', 'estimadosReport', 'gasolinaReport'].forEach(f => assert.ok(new RegExp('API_NO_FIN_ = \\{[^}]*\\b' + f + ': 1').test(app), f + ' is a read'));
  for (const f of ['getActivosBuild_', 'getMantenimientoBuild_']) assert.ok(!/cfgAv|CFG_CODE|token/i.test(body(act, f)), f + ' has no config secrets');
  assert.ok(!/repCached_\('[a-z]+', \[[^\]]*pin/i.test(app + act), 'no PIN in cache dims');
});
