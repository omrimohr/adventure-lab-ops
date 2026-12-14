// Round 78: finanzas in resumable pieces (pay · tour costs · stock + Control días) with a checkpoint, like the Round 54 phases of rebuildAll.
const assert = require('assert'), zlib = require('zlib'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const code = read('apps-script/Code.gs'), app = read('apps-script/app.gs'), html = read('docs/index.html'), sw = read('docs/sw.js'), act = read('apps-script/activos.gs');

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
function cacheFake() {
  const store = {};
  return { svc: { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v) => { store[k] = String(v); },
    putAll: o => { Object.keys(o).forEach(k => { store[k] = String(o[k]); }); }, getAll: ks => { const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } }) } };
}
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = cacheFake().svc; fe.Utilities = utils();
  const G = loadGs([code, app, read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), act], fe);
  const post = p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } });
  F.DEPARTURES[9001].forEach(post); post(F.DEPARTURES[9002][0]);
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  G.ctx.ensureUsuarios_(ss); ss.getSheetByName('Usuarios').appendRow(['Jesús', '1234', 'op', 'sí']);
  G.ctx.bumpMapVer_(); G.ctx.bumpDataVer_();
  const e0 = { ss, fe, G }; // settle: the first trigger runs apply prep migrations / pending flags; leave a clean, idle system
  for (let i = 0; i < 8 && (fe.REBUILD_PENDING || fe.props.REBUILD_PENDING || fe.props.FIN_PHASE || fe.props.FIN_DIRTY); i++) { G.ctx.RUN_T0_ = 0; G.ctx.rebuildFinanzas(); }
  return { ss, fe, G, post, api: (fn, args) => JSON.parse(G.ctx.apiResponse_({ fn, args }).text) };
}
const FIN_TABS = ['Eventuales', 'Resumen semanal', 'Externos', 'Costos salida', 'Stock', 'Control días'];
const dump = (e, tabs) => { const o = {}; (tabs || FIN_TABS.concat(['Estimados'])).forEach(n => { const sh = e.ss.getSheetByName(n); o[n] = sh ? sh._d.rows.map(r => r.map(v => (v instanceof Date ? 'D' : v))) : null; }); return J(o); };
const blank = (e, tabs) => (tabs || FIN_TABS).forEach(n => { const sh = e.ss.getSheetByName(n); if (sh) sh._d.rows = sh._d.rows.slice(0, 1); });
const setVar = (e, name, v) => vm.runInContext(name + ' = ' + v, e.G.ctx);
const run = e => { e.G.ctx.RUN_T0_ = 0; return J(e.G.ctx.rebuildFinanzas()); }; // the trigger entry

test('version: APP_VER = CACHE = v72 or later', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 72);
});

test('pure: finEstado_ / finPuedeIniciar_ / finEnCurso_', () => {
  const X = loadGs([code]).ex;
  assert.deepStrictEqual(J(X.finEstado_({})), { pieza: 1, gen: '', nuevo: true });
  assert.deepStrictEqual(J(X.finEstado_({ FIN_PHASE: '2', FIN_GEN: 'g' })), { pieza: 2, gen: 'g', nuevo: false });
  assert.deepStrictEqual(J(X.finEstado_({ FIN_PHASE: '9' })), { pieza: 1, gen: '', nuevo: true });
  assert.strictEqual(X.finEnCurso_({ FIN_PHASE: '3' }), true); assert.strictEqual(X.finEnCurso_({}), false); assert.strictEqual(X.finEnCurso_({ FIN_PHASE: '' }), false);
  assert.strictEqual(X.finPuedeIniciar_(1, 1e9, true), true, 'the first piece of a run always starts');
  assert.strictEqual(X.finPuedeIniciar_(2, 119000, false), true); assert.strictEqual(X.finPuedeIniciar_(2, 121000, false), false, 'costs (heaviest) need > 120 s of room (round 80)');
  assert.strictEqual(X.finPuedeIniciar_(3, 149000, false), true); assert.strictEqual(X.finPuedeIniciar_(3, 151000, false), false);
});

test('equivalence: the 3 pieces in one go, and one piece per run, write exactly what the one-shot wrote (all finance tabs + Estimados)', () => {
  const a = env(), b = env(), c = env();
  [a, b, c].forEach(e => blank(e));
  a.G.ctx.rebuildFinanzas_(); const ref = dump(a);
  FIN_TABS.slice(0, 4).forEach(n => assert.ok(ref[n].length > 1, n + ' has rows (the fixture exercises the piece)'));
  assert.strictEqual(a.fe.props.FIN_PHASE, undefined);
  const r = J(b.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() })); assert.strictEqual(r.completo, true);
  assert.deepStrictEqual(dump(b), ref, 'pieced cycle in one run == one-shot');
  // one piece per run (no time budget)
  setVar(c, 'FIN_BUDGET_MS', 0);
  const r1 = J(c.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() })); assert.deepStrictEqual([r1.completo, r1.parcial, r1.pieza], [false, true, 2]);
  assert.ok(dump(c).Eventuales.length > 1 && dump(c)['Costos salida'].length === 1 && dump(c).Stock.length === 1, 'only piece 1 tabs written so far');
  const r2 = J(c.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() })); assert.strictEqual(r2.pieza, 3);
  assert.ok(dump(c)['Costos salida'].length > 1 && dump(c).Stock.length === 1);
  const r3 = J(c.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() })); assert.strictEqual(r3.completo, true);
  assert.deepStrictEqual(dump(c), ref, 'piece per run == one-shot');
  ['FIN_PHASE', 'FIN_GEN', 'FIN_ACC'].forEach(k => assert.strictEqual(c.fe.props[k], undefined, k + ' cleared'));
});

test('equivalence with a closed estimate week and a forced close (piece 3 re-reads the Estimados that piece 2 saved)', () => {
  const a = env(), b = env();
  [a, b].forEach(e => blank(e));
  a.G.ctx.rebuildFinanzas_({ forzar: '2026-11-30' }); const ref = dump(a);
  b.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now(), forzar: '2026-11-30' });
  assert.deepStrictEqual(dump(b), ref);
  const c = env(); blank(c); setVar(c, 'FIN_BUDGET_MS', 0);
  for (let i = 0; i < 3; i++) c.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now(), forzar: i === 1 ? '2026-11-30' : undefined });
  assert.deepStrictEqual(dump(c, ['Costos salida', 'Stock', 'Eventuales', 'Resumen semanal', 'Externos', 'Control días']), dump(a, ['Costos salida', 'Stock', 'Eventuales', 'Resumen semanal', 'Externos', 'Control días']), 'one piece per run with a forced close in piece 2');
});

test('bookkeeping: LAST_FIN / FIN_AT / T_FIN only when the cycle completes; T_FIN = whole cycle; T_FIN_STEPS covers every piece; DATA_VER bumped after each piece', () => {
  const e = env(); blank(e); delete e.fe.props.LAST_FIN; delete e.fe.props.FIN_AT; delete e.fe.props.T_FIN; setVar(e, 'FIN_BUDGET_MS', 0);
  let v = e.fe.props.DATA_VER;
  e.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() });
  assert.ok(e.fe.props.DATA_VER !== v, 'bump after piece 1'); v = e.fe.props.DATA_VER;
  assert.strictEqual(e.fe.props.LAST_FIN, undefined); assert.strictEqual(e.fe.props.FIN_AT, undefined); assert.strictEqual(e.fe.props.T_FIN, undefined);
  assert.strictEqual(e.fe.props.FIN_PHASE, '2'); assert.ok(e.fe.props.FIN_GEN && e.fe.props.FIN_ACC !== undefined);
  e.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() }); assert.ok(e.fe.props.DATA_VER !== v); assert.strictEqual(e.fe.props.FIN_PHASE, '3');
  e.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() });
  assert.ok(e.fe.props.LAST_FIN && e.fe.props.FIN_AT && e.fe.props.LAST_FIN_DAY && e.fe.props.T_FIN);
  const st = JSON.parse(e.fe.props.T_FIN_STEPS), names = st.steps.map(x => x[0]);
  assert.ok(names.some(n => /^p1 /.test(n)) && names.some(n => /^p2 /.test(n)) && names.some(n => /^p3 /.test(n)), names.join(','));
  assert.ok(names.indexOf('p1 lecturas') < names.indexOf('p2 lecturas') && names.indexOf('p2 lecturas') < names.indexOf('p3 lecturas'));
  assert.ok(st.total >= 0 && st.cyc);
  assert.ok(JSON.parse(e.fe.props.T_FIN).last >= 0);
  // one-shot keeps its old step names
  const o = env(); o.G.ctx.rebuildFinanzas_(); assert.ok(JSON.parse(o.fe.props.T_FIN_STEPS).steps.some(x => x[0] === 'escribir Costos salida'));
});

test('trigger: a half cycle always continues (new FIN_DIRTY never restarts it); a dirty flag set meanwhile runs ANOTHER cycle afterwards; clean + no cycle = omitido', () => {
  const e = env(); run(e); // first run: whatever is pending
  for (let i = 0; i < 4 && (e.fe.props.REBUILD_PENDING || e.fe.props.FIN_PHASE); i++) run(e);
  assert.deepStrictEqual(run(e), { omitido: true }); setVar(e, 'FIN_BUDGET_MS', 0);
  e.fe.props.FIN_DIRTY = '1';
  let r = run(e); assert.deepStrictEqual([r.parcial, r.pieza], [true, 2]); const gen = e.fe.props.FIN_GEN;
  assert.strictEqual(e.fe.props.FIN_DIRTY, undefined, 'cleared when the cycle STARTED');
  e.post(F.DEPARTURES[9002][0]); // a webhook arrives mid-cycle (non-duplicate)
  e.fe.props.FIN_DIRTY = '1';
  r = run(e); assert.strictEqual(r.pieza, 3); assert.strictEqual(e.fe.props.FIN_GEN, gen, 'same cycle: not restarted');
  r = run(e); assert.strictEqual(r.completo !== false && !r.parcial, true); assert.strictEqual(e.fe.props.FIN_PHASE, undefined);
  assert.strictEqual(e.fe.props.FIN_DIRTY, '1', 'still dirty → ');
  r = run(e); assert.strictEqual(r.parcial, true); assert.notStrictEqual(e.fe.props.FIN_GEN, gen, 'a NEW cycle starts after the first finished');
  assert.strictEqual(e.fe.props.FIN_DIRTY, undefined);
  run(e); run(e); assert.strictEqual(e.fe.props.FIN_PHASE, undefined); assert.deepStrictEqual(run(e), { omitido: true });
});

test('a crash inside a piece leaves the checkpoint on that piece; the next run retries it', () => {
  const e = env(); blank(e); setVar(e, 'FIN_BUDGET_MS', 0);
  e.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() }); // piece 1 ok → next = 2
  const orig = e.G.ctx.rebuildControl; e.G.ctx.rebuildControl = () => { throw new Error('boom'); };
  e.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() }); // piece 2 ok → next = 3
  assert.throws(() => e.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() }), /boom/); // piece 3 dies
  assert.strictEqual(e.fe.props.FIN_PHASE, '3'); assert.strictEqual(e.fe.props.LAST_FIN, e.fe.props.LAST_FIN);
  e.G.ctx.rebuildControl = orig; const r = J(e.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() }));
  assert.strictEqual(r.completo, true); assert.strictEqual(e.fe.props.FIN_PHASE, undefined);
});

test('the one-shot (menu, cerrarReporte) supersedes a half cycle and clears the checkpoint', () => {
  const e = env(); setVar(e, 'FIN_BUDGET_MS', 0);
  e.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() }); assert.strictEqual(e.fe.props.FIN_PHASE, '2');
  e.G.ctx.rebuildFinanzas_(); assert.strictEqual(e.fe.props.FIN_PHASE, undefined); assert.strictEqual(e.fe.props.FIN_GEN, undefined);
});

test('full rebuild (REBUILD_PENDING): phase 3 is pieced and resumable; REBUILD_PHASE stays 3 until the cycle ends; result == one-shot rebuildAll', () => {
  const a = env(), b = env();
  a.G.ex.rebuildAll(); const ref = dump(a);
  b.G.ctx.setRebuildPending_();
  const oneRun = () => { b.G.ctx.RUN_T0_ = Date.now() - 3600000; return J(b.G.ctx.rebuildAll({ fases: true })); }; // an hour 'used': one phase / piece per run
  let r = oneRun(); assert.strictEqual(r.fase, 2); r = oneRun(); assert.strictEqual(r.fase, 3);
  r = oneRun(); assert.deepStrictEqual([r.completo, r.fase], [false, 3], 'phase 3 piece 1 only');
  assert.strictEqual(b.fe.props.REBUILD_PHASE, '3'); assert.strictEqual(b.fe.props.FIN_PHASE, '2'); assert.strictEqual(b.fe.props.REBUILD_PENDING, '1');
  assert.strictEqual(b.G.ctx.rebuildEnCurso_(), true);
  r = oneRun(); assert.strictEqual(r.completo, false); assert.strictEqual(b.fe.props.FIN_PHASE, '3');
  r = oneRun(); assert.strictEqual(r.completo, true);
  assert.strictEqual(b.fe.props.REBUILD_PENDING, undefined); assert.strictEqual(b.fe.props.REBUILD_PHASE, undefined); assert.strictEqual(b.fe.props.FIN_PHASE, undefined);
  assert.ok(b.fe.props.LAST_FULL && b.fe.props.LAST_FIN);
  assert.deepStrictEqual(dump(b), ref, 'same finance tabs as the one-shot rebuild');
  // a half finanzas cycle from before is superseded when a full rebuild starts
  const c = env(); setVar(c, 'FIN_BUDGET_MS', 0); c.G.ctx.rebuildFinanzas_({ ciclo: true, t0: Date.now() }); assert.strictEqual(c.fe.props.FIN_PHASE, '2');
  c.G.ctx.setRebuildPending_(); c.G.ctx.RUN_T0_ = Date.now() - 3600000; c.G.ctx.rebuildAll({ fases: true }); assert.strictEqual(c.fe.props.FIN_PHASE, undefined, 'older-data cycle dropped');
});

test('a webhook during a full rebuild keeps FIN_DIRTY (it is no longer wiped at the end of rebuildAll)', () => {
  const e = env(); e.G.ctx.setRebuildPending_();
  const oneRun = () => { e.G.ctx.RUN_T0_ = Date.now() - 3600000; return J(e.G.ctx.rebuildAll({ fases: true })); };
  oneRun(); oneRun(); oneRun(); // phase 3 piece 1: cycle started (FIN_DIRTY cleared)
  e.fe.props.FIN_DIRTY = '1'; // webhook meanwhile
  let r = oneRun(); for (let i = 0; i < 4 && !r.completo; i++) r = oneRun();
  assert.strictEqual(r.completo, true); assert.strictEqual(e.fe.props.FIN_DIRTY, '1');
});

test('recalcular (Recalcular ahora): pieces within the budget; parcial:true until the cycle is complete (existing toast path)', () => {
  const e = env(); setVar(e, 'FIN_BUDGET_MS', 0); e.fe.props.FIN_DIRTY = '1';
  const r1 = e.api('recalcular', ['0000']).result; assert.deepStrictEqual([r1.ok, r1.full, r1.parcial], [true, false, true]);
  assert.strictEqual(e.fe.props.FIN_PHASE, '2'); assert.strictEqual(e.fe.props.FIN_DIRTY, undefined);
  const r2 = e.api('recalcular', ['0000']).result; assert.strictEqual(r2.parcial, true);
  const r3 = e.api('recalcular', ['0000']).result; assert.strictEqual(r3.parcial, false); assert.strictEqual(e.fe.props.FIN_PHASE, undefined);
  assert.ok(e.fe.props.T_RECALC);
  const g = env(); g.fe.props.FIN_DIRTY = '1'; const rg = g.api('recalcular', ['0000']).result; assert.strictEqual(rg.parcial, false, 'with time: one go');
});

test('app writes (rebuildFin_): finish all pieces when there is time; with no time the checkpoint stays and the trigger continues it', () => {
  const e = env(); e.fe.props.FIN_DIRTY = '1';
  e.api('addAjuste', ['0000', { i: 'agu', q: 3, d: '2026-12-02', motivo: 'Otro', nota: 'w', cid: 'w1' }]);
  assert.strictEqual(e.fe.props.FIN_PHASE, undefined, 'complete, no checkpoint left');
  assert.strictEqual(e.fe.props.FIN_DIRTY, '1', 'a write marks dirty (another cycle later, as before)');
  const s = env(); setVar(s, 'FIN_BUDGET_MS', 0);
  s.api('addAjuste', ['0000', { i: 'agu', q: 3, d: '2026-12-02', motivo: 'Otro', nota: 'w', cid: 'w2' }]);
  assert.strictEqual(s.fe.props.FIN_PHASE, '2', 'half cycle has its checkpoint');
  run(s); run(s); assert.strictEqual(s.fe.props.FIN_PHASE, undefined);
  const st = dump(s); // the stock piece (3) saw the adjustment
  assert.ok(st.Stock.length > 1);
});

test('gate: markPaid and cerrarReporte refuse with a clear message while a cycle (or a phased full rebuild) is half done, re-checked inside the lock', () => {
  const e = env(); const MSG = 'Recalculando costos, intenta en unos minutos';
  e.fe.props.FIN_PHASE = '2'; e.fe.props.FIN_GEN = 'x';
  let r = e.api('markPaid', ['0000', '2026-12-07', 'Juan', 100, 'p1']); assert.strictEqual(r.ok, false); assert.strictEqual(r.error, MSG);
  r = e.api('cerrarReporte', ['0000', '2026-11-30']); assert.strictEqual(r.ok, false); assert.strictEqual(r.error, MSG);
  assert.strictEqual(e.ss.getSheetByName('Pagos').getLastRow(), 1, 'nothing paid');
  delete e.fe.props.FIN_PHASE; delete e.fe.props.FIN_GEN;
  e.fe.props.REBUILD_PENDING = '1'; e.fe.props.REBUILD_PHASE = '2';
  r = e.api('markPaid', ['0000', '2026-12-07', 'Juan', 100, 'p2']); assert.strictEqual(r.error, MSG, 'phased full rebuild half done');
  delete e.fe.props.REBUILD_PENDING; delete e.fe.props.REBUILD_PHASE;
  r = e.api('markPaid', ['0000', '2026-12-07', 'Juan', 100, 'p3']); assert.strictEqual(r.ok, true, JSON.stringify(r));
  // the check is inside withLock_
  const mp = app.slice(app.indexOf('function markPaid('), app.indexOf('function markRev(')), cr = app.slice(app.indexOf('function cerrarReporte('), app.indexOf('function reabrirReporte('));
  assert.ok(/withLock_\(\(\) => \{\s*\n\s*if \(recalcEnCurso_\(\)\) throw new Error\(RECALC_MSG_\)/.test(mp));
  assert.ok(/withLock_\(\(\) => \{\s*\n\s*if \(recalcEnCurso_\(\)\) throw new Error\(RECALC_MSG_\)/.test(cr));
});

test('getData: finEnCurso flag per request (admin and op), also when the shared part comes from the cache; the client shows the "Recalculando…" status', () => {
  const e = env();
  for (const pin of ['0000', '1234']) {
    assert.strictEqual(e.G.ex.getData(pin, '', '').finEnCurso, false);
    e.G.ex.getData(pin, '', ''); // cached now
    e.fe.props.FIN_PHASE = '2'; // property only: DATA_VER untouched, so the shared part is a cache hit
    const d = e.G.ex.getData(pin, '', ''); assert.strictEqual(d.finEnCurso, true, 'flag is not cached');
    assert.strictEqual(JSON.parse(e.fe.props.T_GD_STEPS).mode, 'hit');
    delete e.fe.props.FIN_PHASE;
  }
  assert.ok(/finEnCurso: finEnCurso_\(sist\)/.test(app.slice(app.indexOf('function getData('))));
  assert.ok(/S\.rebuildPending=!!\(d\.rebuildPending\|\|d\.finEnCurso\)/.test(html.slice(html.indexOf('function applyData'))));
});

test('Sistema tab / keys: FIN_PHASE, FIN_GEN, FIN_ACC are listed; ciclo state is readable', () => {
  const X = loadGs([code]).ex;
  ['FIN_PHASE', 'FIN_GEN', 'FIN_ACC'].forEach(k => assert.ok(X.SISTEMA_KEYS.indexOf(k) >= 0, k));
  const rows = J(X.sistemaRows_({ FIN_PHASE: '2' }, 'x')); assert.deepStrictEqual(rows.find(r => r[0] === 'FIN_PHASE'), ['FIN_PHASE', '2', 'x']);
});

test('run budget: prep migrations are skipped once the run used > 90 s; the Monday file import is skipped after 60 s and its time box shrinks; warm-up needs < 120 s (round 61)', () => {
  const e = env();
  e.G.ctx.RUN_T0_ = 0; assert.strictEqual(e.G.ctx.prepAgotado_(), false, 'outside a run: never');
  e.G.ctx.RUN_T0_ = Date.now(); assert.strictEqual(e.G.ctx.prepAgotado_(), false);
  e.G.ctx.RUN_T0_ = Date.now() - 95000; assert.strictEqual(e.G.ctx.prepAgotado_(), true);
  // a pending migration is not run when the budget is gone, and runs on the next (fresh) run
  const props = e.fe.props; delete props.MIG_R63_CAF; const before = JSON.stringify(e.ss.getSheetByName('Config') && e.ss.getSheetByName('Config')._d.rows);
  e.G.ctx.RUN_T0_ = Date.now() - 95000; e.G.ctx.rebuildPrep_(e.ss); assert.strictEqual(props.MIG_R63_CAF, undefined, 'skipped');
  e.G.ctx.RUN_T0_ = Date.now(); e.G.ctx.rebuildPrep_(e.ss);
  const body = code.slice(code.indexOf('function rebuildPrep_('), code.indexOf('// ---- Round 46b'));
  const migs = body.match(/try \{ (if \(!prepAgotado_\(\)\) )?migrate\w+\(ss\)/g) || [];
  assert.ok(migs.length >= 15 && migs.every(m => /prepAgotado_/.test(m)), 'every migration call is gated');
  // Monday import
  const p = e.fe.props; p.MIG_R75_ACT = '1'; delete p.MIG_R76_FILES; p.MONDAY_TOKEN = 't';
  e.G.ctx.RUN_T0_ = Date.now() - 70000; assert.deepStrictEqual(J(e.G.ctx.migrateActivosArchivos20261211_(e.ss)), { aplazado: true });
  assert.ok(/io\.budget|budget: Math\.max\(10000/.test(act));
  assert.strictEqual(e.G.ex.finPuedeIniciar_(1, 0, true), true);
  const rf = code.slice(code.indexOf('function rebuildFinanzas() {'), code.indexOf('function rebuildFinanzasCuerpo_'));
  assert.ok(/r\.aplazado \|\| r\.temporal \|\| r\.parcial/.test(rf), 'no warm-up on a partial run');
});

test('wiring: rebuildFinanzasCuerpo_ continues a half cycle before the dirty check; the cycle clears FIN_DIRTY at its start; transient errors keep the checkpoint', () => {
  const cu = code.slice(code.indexOf('function rebuildFinanzasCuerpo_'), code.indexOf('function rebuildEnCurso_'));
  assert.ok(/!finEnCurso_\(all\) && !finDebeCorrer_\(all, Date\.now\(\)\)/.test(cu));
  assert.ok(!/deleteProperty\('FIN_DIRTY'\)/.test(cu), 'the cycle itself clears it');
  const fc = code.slice(code.indexOf('function finCiclo_('), code.indexOf('function rebuildFinanzas_(opts)'));
  assert.ok(/FIN_PHASE: '1'/.test(fc) && /deleteProperty\('FIN_DIRTY'\)/.test(fc) && /bumpDataVer_\(\)/.test(fc));
  assert.ok(!/finLimpiarCiclo_\(\)/.test(code.slice(code.indexOf('function rebuildFinanzasCuerpo_'), code.indexOf('function rebuildEnCurso_')).replace(/\/\/.*$/gm, '')) , 'no cleanup on the error path');
});
