// Round 84: fast cost update per departure (FIN_AV_Q + finRapido), Tarifas cleanup (MIG_R84_TAR), owner-only "Eliminar activo".
const assert = require('assert'), zlib = require('zlib'), fs = require('fs'), path = require('path');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const code = read('apps-script/Code.gs'), app = read('apps-script/app.gs'), html = read('docs/index.html'), sw = read('docs/sw.js'), act = read('apps-script/activos.gs'), claude = read('CLAUDE.md');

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
  return { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v) => { store[k] = String(v); }, putAll: o => { Object.keys(o).forEach(k => { store[k] = String(o[k]); }); }, getAll: ks => { const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; } }) };
}
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = cacheFake(); fe.Utilities = utils();
  const G = loadGs([code, app, read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), act], fe);
  const post = p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } });
  F.DEPARTURES[9001].forEach(post); post(F.DEPARTURES[9002][0]);
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  G.ctx.ensureUsuarios_(ss);
  ss.getSheetByName('Usuarios').appendRow(['Jesús', '1234', 'op', 'sí']); ss.getSheetByName('Usuarios').appendRow(['Carlos', '5555', 'admin', 'sí']);
  G.ctx.bumpMapVer_(); G.ctx.bumpDataVer_();
  for (let i = 0; i < 8 && (fe.props.REBUILD_PENDING || fe.props.FIN_PHASE || fe.props.FIN_DIRTY); i++) { G.ctx.RUN_T0_ = 0; G.ctx.rebuildFinanzas(); }
  return { ss, fe, G, post, rows: n => { const sh = ss.getSheetByName(n); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; },
    apiRaw: (fn, pin, ...a) => JSON.parse(G.ctx.apiResponse_({ fn, args: [pin].concat(a) }).text), api: (fn, pin, ...a) => { const r = JSON.parse(G.ctx.apiResponse_({ fn, args: [pin].concat(a) }).text); assert.ok(r.ok, r.error); return r.result; } };
}
const TABS = [['Costos salida', 0], ['Eventuales', 4], ['Externos', 3]];
const cell = v => (v instanceof Date ? 'D' + v.getTime() : v);
const byPk = (e, tab, col) => { const o = {}; e.rows(tab).forEach(r => { const k = String(r[col]); (o[k] = o[k] || []).push(JSON.stringify(r.map(cell))); }); Object.keys(o).forEach(k => o[k].sort()); return o; };
const snap = e => { const o = {}; TABS.forEach(([t, c]) => { o[t] = byPk(e, t, c); }); return o; };
const avs = e => e.rows('Costos salida').map(r => String(r[0]));
const calls = e => { const o = { n: 0 }; const f = e.fe.SpreadsheetApp.getActiveSpreadsheet; e.fe.SpreadsheetApp.getActiveSpreadsheet = () => { o.n++; return f(); }; o.restore = () => { e.fe.SpreadsheetApp.getActiveSpreadsheet = f; }; return o; };

test('version: APP_VER = CACHE = v74 or later', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 74);
});

// ---------- 1. fast cost update ----------
test('pure: finAvCola_ keeps unique strings; finAvEncolar_ appends, dedupes, caps at 200 (newest kept), never throws', () => {
  const e = env(), G = e.G.ctx;
  assert.deepStrictEqual(J(G.finAvCola_('[1,"1",2,"",null]')), ['1', '2', 'null']); assert.deepStrictEqual(J(G.finAvCola_('garbage')), []); assert.deepStrictEqual(J(G.finAvCola_('{"a":1}')), []);
  delete e.fe.props.FIN_AV_Q;
  G.finAvEncolar_('55'); G.finAvEncolar_(55); G.finAvEncolar_('66'); G.finAvEncolar_(''); G.finAvEncolar_(null);
  assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), ['55', '66']);
  for (let i = 0; i < 250; i++) G.finAvEncolar_('x' + i);
  const q = JSON.parse(e.fe.props.FIN_AV_Q); assert.strictEqual(q.length, 200); assert.strictEqual(q[199], 'x249');
  e.fe.PropertiesService = { getScriptProperties: () => { throw new Error('boom'); } }; G.PropertiesService = e.fe.PropertiesService;
  assert.doesNotThrow(() => G.finAvEncolar_('1'));
});

test('doPost: a successful non-duplicate booking queues its availability pk; a duplicate and an invalid body do not', () => {
  const e = env(); delete e.fe.props.FIN_AV_Q;
  const p = F.DEPARTURES[9001][0], av = String(p.booking.availability.pk);
  e.post(p); assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q || '[]'), [], 'exact duplicate payload: nothing queued');
  const p2 = JSON.parse(JSON.stringify(p)); p2.booking.notes = 'cambio ' + Date.now(); e.post(p2);
  assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), [av]);
  e.post(p2); assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), [av]);
  e.G.ex.doPost({ postData: { contents: 'not json' } }); assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), [av]);
  // the queue can never break the webhook
  e.fe.props.FIN_AV_Q = '{broken'; const p3 = JSON.parse(JSON.stringify(p)); p3.booking.notes = 'otro ' + Date.now();
  assert.strictEqual(e.G.ex.doPost({ postData: { contents: JSON.stringify(p3) } }).text, 'ok');
});

test('equivalence: finRapido writes, for each queued departure, EXACTLY the rows of the full cycle (Costos salida, Eventuales, Externos); other rows untouched', () => {
  const e = env(); e.G.ctx.rebuildFinanzas_(); // one-shot = reference
  const ref = snap(e), all = avs(e);
  TABS.slice(0, 2).forEach(([t]) => assert.ok(e.rows(t).length > 0, t + ' has rows (fixture exercises it)'));
  assert.ok(all.length >= 2);
  const pk = all[0], other = all[1];
  // damage the rows of pk (changed cost, deleted pay rows, bogus external row) and the other departure's row (must stay damaged = untouched)
  const cs = e.ss.getSheetByName('Costos salida')._d.rows;
  cs.forEach(r => { if (String(r[0]) === pk) r[14] = 999999; if (String(r[0]) === other) r[8] = 777777; });
  const evS = e.ss.getSheetByName('Eventuales')._d; evS.rows = evS.rows.filter((r, i) => i === 0 || String(r[4]) !== pk);
  e.ss.getSheetByName('Externos').appendRow(['2026-01-01', '09:00', 'X', pk, 'Rol', 'Fantasma', '', '', 1, '', '', '', '']);
  const bad = snap(e); assert.notDeepStrictEqual(bad['Costos salida'][pk], ref['Costos salida'][pk]);
  e.fe.props.FIN_AV_Q = JSON.stringify([pk]); const v0 = e.fe.props.DATA_VER; delete e.fe.props.T_RAPIDO;
  const r = J(e.G.ctx.finRapido());
  assert.strictEqual(r.rapido, true);
  const now = snap(e);
  TABS.forEach(([t]) => {
    assert.deepStrictEqual(now[t][pk], ref[t][pk], t + ': rows of the queued departure == the full cycle');
    Object.keys(bad[t]).filter(k => k !== pk).forEach(k => assert.deepStrictEqual(now[t][k], bad[t][k], t + ': other departure ' + k + ' untouched'));
  });
  assert.strictEqual(e.rows('Costos salida').length, all.length, 'no duplicate rows');
  assert.strictEqual(JSON.parse(e.fe.props.FIN_AV_Q).length, 0, 'queue emptied');
  assert.ok(e.fe.props.DATA_VER !== v0, 'DATA_VER bumped'); assert.ok(JSON.parse(e.fe.props.T_RAPIDO).last >= 0, 'T_RAPIDO recorded');
  // header row intact, Stock / Resumen / Control días / Estimados / FIN_DIRTY untouched by a rapid run
  assert.deepStrictEqual(e.ss.getSheetByName('Costos salida')._d.rows[0], J(e.G.ex.COSTO_HEADERS));
});

test('equivalence (all departures queued): the three tabs hold the same rows as the full cycle, even starting from blank tabs', () => {
  const e = env(); e.G.ctx.rebuildFinanzas_(); const ref = snap(e), all = avs(e);
  TABS.forEach(([t]) => { const sh = e.ss.getSheetByName(t); sh._d.rows = sh._d.rows.slice(0, 1); });
  e.fe.props.FIN_AV_Q = JSON.stringify(all.concat(['not-a-departure']));
  assert.strictEqual(J(e.G.ctx.finRapido()).rapido, true);
  assert.deepStrictEqual(snap(e), ref);
});

test('a rapid run does not do the cycle work: no Stock / Resumen / Control días / Estimados writes, no FIN_DIRTY / LAST_FIN / FIN_PHASE changes', () => {
  const e = env(); e.G.ctx.rebuildFinanzas_();
  const keep = ['Stock', 'Resumen semanal', 'Control días', 'Estimados'], before = {}; keep.forEach(t => { before[t] = JSON.stringify(e.ss.getSheetByName(t) ? e.ss.getSheetByName(t)._d.rows : null); });
  e.fe.props.FIN_DIRTY = '1'; const lf = e.fe.props.LAST_FIN, steps = e.fe.props.T_FIN_STEPS, tf = e.fe.props.T_FIN;
  e.fe.props.FIN_AV_Q = JSON.stringify(avs(e)); e.G.ctx.finRapido();
  keep.forEach(t => assert.strictEqual(JSON.stringify(e.ss.getSheetByName(t) ? e.ss.getSheetByName(t)._d.rows : null), before[t], t));
  assert.strictEqual(e.fe.props.FIN_DIRTY, '1', 'the 15-min cycle still runs'); assert.strictEqual(e.fe.props.LAST_FIN, lf); assert.strictEqual(e.fe.props.T_FIN_STEPS, steps); assert.strictEqual(e.fe.props.T_FIN, tf);
  assert.strictEqual(e.fe.props.FIN_PHASE, undefined);
});

test('empty queue: out after ONE property read, no SpreadsheetApp / lock call at all', () => {
  const e = env(); delete e.fe.props.FIN_AV_Q; const c = calls(e); let locks = 0;
  const ls = e.fe.LockService.getScriptLock; e.fe.LockService.getScriptLock = () => { locks++; return ls(); };
  assert.deepStrictEqual(J(e.G.ctx.finRapido()), { vacia: true }); e.fe.props.FIN_AV_Q = '[]'; assert.deepStrictEqual(J(e.G.ctx.finRapido()), { vacia: true });
  assert.strictEqual(c.n, 0); assert.strictEqual(locks, 0); c.restore();
});

test('lock busy: returns at once, queue untouched (next minute retries)', () => {
  const e = env(); e.fe.props.FIN_AV_Q = JSON.stringify(['1', '2']); e.fe.setLockBusy(true);
  assert.deepStrictEqual(J(e.G.ctx.finRapido()), { ocupado: true }); assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), ['1', '2']); e.fe.setLockBusy(false);
});

test('half-done cycle, phased full rebuild or REBUILD_PENDING: finRapido just returns (the big run covers it), queue untouched, nothing written', () => {
  [{ FIN_PHASE: '2' }, { REBUILD_PENDING: '1' }, { REBUILD_PENDING: '1', REBUILD_PHASE: '2' }].forEach(p => {
    const e = env(); e.G.ctx.rebuildFinanzas_(); const before = JSON.stringify(snap(e)); Object.assign(e.fe.props, p); e.fe.props.FIN_AV_Q = JSON.stringify(avs(e));
    const q0 = e.fe.props.FIN_AV_Q;
    assert.deepStrictEqual(J(e.G.ctx.finRapido()), { omitido: true }, JSON.stringify(p)); assert.strictEqual(e.fe.props.FIN_AV_Q, q0); assert.strictEqual(JSON.stringify(snap(e)), before);
  });
});

test('pks queued while the run is writing stay in the queue; only the processed ones are removed', () => {
  const e = env(); e.G.ctx.rebuildFinanzas_(); const pk = avs(e)[0];
  e.fe.props.FIN_AV_Q = JSON.stringify([pk]);
  const fl = e.fe.SpreadsheetApp.flush; e.fe.SpreadsheetApp.flush = () => { e.G.ctx.finAvEncolar_('LATE'); };
  e.G.ctx.finRapido(); e.fe.SpreadsheetApp.flush = fl;
  assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), ['LATE']);
});

test('transient Google error: ONE Errores row, nothing thrown, queue kept for the next minute; a real error is logged and dropped from the queue (the 15-min cycle covers it)', () => {
  const e = env(); e.G.ctx.rebuildFinanzas_(); const pk = avs(e)[0], n0 = e.rows('Errores').length;
  e.fe.props.FIN_AV_Q = JSON.stringify([pk]);
  const fl = e.fe.SpreadsheetApp.flush; let k = 0; e.fe.SpreadsheetApp.flush = () => { if (k++ === 0) throw new Error('Service Spreadsheets failed while accessing document'); };
  assert.doesNotThrow(() => e.G.ctx.finRapido());
  assert.strictEqual(e.rows('Errores').length, n0 + 1); assert.ok(/finRapido/.test(e.rows('Errores')[n0][1]) && /Error temporal/.test(e.rows('Errores')[n0][2]));
  assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), [pk], 'kept');
  e.fe.SpreadsheetApp.flush = () => { throw new Error('boom real'); };
  assert.doesNotThrow(() => e.G.ctx.finRapido()); assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), [], 'dropped'); e.fe.SpreadsheetApp.flush = fl;
  assert.strictEqual(e.fe.LockService.getScriptLock().tryLock(1), true, 'lock released');
});

test('trigger install: guarded migration in rebuildPrep_, one 5-minute finRapido trigger; an older 1-minute one is deleted and replaced; never duplicated', () => {
  const e = env(), T = e.fe.ScriptApp._triggers;
  assert.strictEqual(T.filter(t => t.fn === 'finRapido').length, 1); assert.strictEqual(T[0].min, 10); assert.strictEqual(e.fe.props.MIG_R84_TRG, '10');
  T.length = 0; T.push({ fn: 'finRapido', min: 1 }); T.push({ fn: 'otra', min: 15 }); e.fe.props.MIG_R84_TRG = '1'; // older install
  e.G.ctx.rebuildPrep_(e.ss);
  assert.deepStrictEqual(T.map(t => t.fn + ':' + t.min).sort(), ['finRapido:10', 'otra:15']); assert.strictEqual(e.fe.props.MIG_R84_TRG, '10');
  e.G.ctx.rebuildPrep_(e.ss); assert.strictEqual(T.filter(t => t.fn === 'finRapido').length, 1, 'guard: no second install');
  T.length = 0; delete e.fe.props.MIG_R84_TRG; assert.strictEqual(J(e.G.ctx.migrateTriggerRapido20261217_(e.ss)).creado, true); assert.strictEqual(T.length, 1);
  T.length = 0; delete e.fe.props.MIG_R84_TRG; const na = e.fe.ScriptApp.newTrigger; e.fe.ScriptApp.newTrigger = () => { throw new Error('auth'); };
  const n0 = e.rows('Errores').length; e.G.ctx.migrateTriggerRapido20261217_(e.ss); e.G.ctx.migrateTriggerRapido20261217_(e.ss);
  assert.strictEqual(e.rows('Errores').length, n0 + 1); assert.strictEqual(e.fe.props.MIG_R84_TRG, undefined); e.fe.ScriptApp.newTrigger = na;
});

test('daily budget: RAPIDO_DIA {day, ms} accumulates each run; over 20 min returns at once for the rest of the day; a new day resets', () => {
  const e = env(); e.G.ctx.rebuildFinanzas_(); const G = e.G.ctx, hoy = G.Utilities.formatDate(new Date(), 'x', 'yyyy-MM-dd');
  assert.deepStrictEqual(J(G.rapidoDia_('{"day":"2020-01-01","ms":5}', hoy)), { day: hoy, ms: 0 }); assert.deepStrictEqual(J(G.rapidoDia_(null, hoy)), { day: hoy, ms: 0 });
  assert.strictEqual(e.G.ex.RAPIDO_BUDGET_MS, 1200000);
  delete e.fe.props.RAPIDO_DIA; e.fe.props.FIN_AV_Q = JSON.stringify([avs(e)[0]]); G.finRapido();
  const d = JSON.parse(e.fe.props.RAPIDO_DIA); assert.strictEqual(d.day, hoy); assert.ok(d.ms >= 0);
  e.fe.props.RAPIDO_DIA = JSON.stringify({ day: hoy, ms: 1200001 }); e.fe.props.FIN_AV_Q = JSON.stringify(['1']); const c = calls(e);
  assert.deepStrictEqual(J(G.finRapido()), { presupuesto: true }); assert.strictEqual(c.n, 0); assert.deepStrictEqual(JSON.parse(e.fe.props.FIN_AV_Q), ['1']); c.restore();
  e.fe.props.RAPIDO_DIA = JSON.stringify({ day: '2020-01-01', ms: 9e9 }); e.fe.props.FIN_AV_Q = JSON.stringify([avs(e)[0]]);
  assert.strictEqual(J(G.finRapido()).rapido, true, 'new day = fresh budget'); assert.strictEqual(JSON.parse(e.fe.props.RAPIDO_DIA).day, hoy);
});

test('skip when the 15-min cycle is imminent: FIN_DIRTY set and LAST_RUN older than 13 min; otherwise it runs', () => {
  const e = env(); e.G.ctx.rebuildFinanzas_(); const G = e.G.ctx, q = JSON.stringify([avs(e)[0]]);
  e.fe.props.FIN_DIRTY = '1'; e.fe.props.LAST_RUN = new Date(Date.now() - 14 * 60000).toISOString(); e.fe.props.FIN_AV_Q = q;
  assert.deepStrictEqual(J(G.finRapido()), { ciclo: true }); assert.strictEqual(e.fe.props.FIN_AV_Q, q);
  e.fe.props.LAST_RUN = new Date(Date.now() - 12 * 60000).toISOString(); assert.strictEqual(J(G.finRapido()).rapido, true, 'cycle not imminent');
  e.fe.props.FIN_AV_Q = q; delete e.fe.props.FIN_DIRTY; e.fe.props.LAST_RUN = new Date(Date.now() - 30 * 60000).toISOString(); assert.strictEqual(J(G.finRapido()).rapido, true, 'not dirty: runs');
});

test('Sistema keys + wiring', () => {
  ['FIN_AV_Q', 'T_RAPIDO', 'MIG_R84_TRG', 'RAPIDO_DIA'].forEach(k => assert.ok(new RegExp("'" + k + "'").test(code.slice(code.indexOf('const SISTEMA_KEYS')).split('\n')[0]), k));
  assert.ok(/finAvEncolar_\(av\.pk\)/.test(code) && /function finRapido\(\)/.test(code) && /opts\.rapido/.test(code));
  assert.ok(!/finPieza_|rebuildFinanzas_|finRapido/.test(code.slice(code.indexOf('function doPost'), code.indexOf('function rawOnly_') > 0 ? code.indexOf('function rawOnly_') : code.indexOf('function doPost') + 6000)), 'doPost does no finance work');
});

// ---------- 3. Tarifas ----------
const tar = e => e.ss.getSheetByName('Tarifas')._d.rows.slice(1).filter(r => r.some(v => v !== ''));
test('TAR_SEED: no marinero·hobie row; Arceo catch-all has Monto 0 and the Round 84 note', () => {
  const T = J(loadGs([code]).ex.TAR_SEED);
  assert.ok(!T.some(r => r[0] === 'marinero' && r[1] === 'hobie')); const a = T.filter(r => r[5] === 'Ignacio Arceo' && r[0] === '*' && r[1] === '*');
  assert.strictEqual(a.length, 1); assert.strictEqual(a[0][6], 0); assert.strictEqual(a[0][8], 'Round 84: sin pago en otros barcos (solo pontón)');
});
test('planTarifasR84_: removes ONLY the plain marinero·hobie row; fills ONLY the blank Arceo catch-all', () => {
  const X = loadGs([code]).ex;
  const rows = [['capitan', 'hobie', '', '', '', '', 600, 'salida', ''], ['marinero', 'hobie', '', '', '', '', 300, 'salida', ''], ['marinero', 'hobie', 3, 99, '', '', 300, 'salida', 'otra'], ['marinero', 'hobie', '', '', '', 'Ana', 300, 'salida', ''],
    ['*', '*', '', '', '', 'Ignacio Arceo', '', 'salida', 'Round 74: otros barcos sin tarifa. Define el monto aquí'], ['*', '*', '', '', '', 'Ignacio Arceo', 150, 'salida', 'Round 74: otros barcos sin tarifa. x'], ['*', '*', '', '', '', 'Ignacio Gomez', '', 'salida', 'Round 74: otros barcos sin tarifa'], ['guia', 'ponton', '', '', '', '', 300, 'salida', '']];
  assert.deepStrictEqual(J(X.planTarifasR84_(rows)), { del: [1], set: [{ i: 4, monto: 0, nota: 'Round 84: sin pago en otros barcos (solo pontón)' }] });
  assert.deepStrictEqual(J(X.planTarifasR84_([])), { del: [], set: [] });
});
test('migrateTarifasR84_: deletes the hobie marinero row, sets the Arceo catch-all to 0, touches nothing else, REBUILD_PENDING, idempotent; findRate_ then has no pending / alert', () => {
  const e = env(); e.G.ctx.rebuildFinanzas_();
  const sh = e.ss.getSheetByName('Tarifas'), W = 9;
  sh.appendRow(['marinero', 'hobie', '', '', '', '', 300, 'salida', 'vieja']);
  const ar = sh._d.rows.findIndex(r => r[5] === 'Ignacio Arceo' && r[0] === '*' && r[1] === '*'); sh._d.rows[ar][6] = ''; sh._d.rows[ar][8] = 'Round 74: otros barcos sin tarifa. Define el monto aquí';
  const before = tar(e).map(r => JSON.stringify(r)).filter(r => !/"hobie"/.test(r) || !/"marinero"/.test(r)).filter(r => !/Round 74: otros|Round 84/.test(r));
  delete e.fe.props.MIG_R84_TAR; delete e.fe.props.REBUILD_PENDING;
  assert.deepStrictEqual(J(e.G.ctx.migrateTarifasR84_(e.ss)), { set: 1, del: 1 });
  assert.ok(!tar(e).some(r => r[0] === 'marinero' && r[1] === 'hobie')); const a = tar(e).find(r => r[5] === 'Ignacio Arceo' && r[0] === '*' && r[1] === '*'); assert.deepStrictEqual([a[6], a[8]], [0, 'Round 84: sin pago en otros barcos (solo pontón)']);
  assert.deepStrictEqual(tar(e).map(r => JSON.stringify(r)).filter(r => !/Round 84/.test(r)), before, 'every other row untouched, order kept');
  assert.strictEqual(e.fe.props.REBUILD_PENDING, '1'); assert.strictEqual(e.fe.props.MIG_R84_TAR, '1');
  assert.deepStrictEqual(J(e.G.ctx.migrateTarifasR84_(e.ss)), { skipped: true });
  const rate = J(e.G.ctx.findRate_(tar(e), 'capitan', 'catamaran', 3, 'x', 'Ignacio Arceo')); assert.strictEqual(rate.monto, 0); assert.strictEqual(rate.pendiente, false);
  // payForSalida_: no "Falta tarifa" alert for Arceo on another boat
  const sal = ['9100', 258806, 'Cat', 'compartido', '2026-03-10', '09:00', '2026-03-10T14:00:00Z', '2026-03-10T17:00:00Z', 1];
  const p = J(e.G.ctx.payForSalida_(sal, [['9100', '', '', '', 'Capitan', 'Ignacio Arceo', 'ignacioarceo', '', '']], [], tar(e), 'catamaran', null, new Date('2026-03-11T00:00:00Z'), 1)).pay[0];
  assert.strictEqual(p[10], 0); assert.strictEqual(p[16], '', 'no alert');
});
test('migrateTarifasR84_ waits without a Tarifas tab (no guard), prep calls it, BITACORA_RULE_V = 36', () => {
  const X = loadGs([code]).ex; assert.ok(Number(X.BITACORA_RULE_V) >= 36);
  assert.ok(/migrateTarifasR84_\(ss\)/.test(code.slice(code.indexOf('function rebuildPrep_'), code.indexOf('const SISTEMA_TAB'))));
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), G = loadGs([code], fe); assert.deepStrictEqual(J(G.ex.migrateTarifasR84_(ss)), { found: false }); assert.strictEqual(fe.props.MIG_R84_TAR, undefined);
});

// ---------- 2. boat identification (already approved values stay) ----------
test('ACT_IDENT_20261212_: every id exists in the Monday seed (no invented ids)', () => {
  const G = loadGs([code, read('apps-script/activos_seed.gs'), act]).ctx, V = x => require('vm').runInContext(x, G), ids = new Set(G.planActivosSeed_(V('ACT_SEED_MONDAY_'), {}, {}, new Date().toISOString()).activos.map(r => r[0]));
  const k = Object.keys(V('ACT_IDENT_20261212_')); assert.ok(k.length >= 9); k.forEach(x => assert.ok(ids.has(x), x));
});

// ---------- 4. eliminar activo ----------
test('eliminarActivo: owner only (Omri admin); others "No disponible"; row kept with Activo = no and a note; hidden everywhere; twice = no-op; bumps DATA_VER, not FIN_DIRTY', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const list = e.api('getActivos', '0000').activos, n0 = list.length, id = list.find(a => a.nombre === 'La Flaca').id, rows0 = e.rows('Activos').length;
  assert.ok(/No disponible/.test(e.apiRaw('eliminarActivo', '1234', id, 'x').error), 'op');
  assert.ok(/No disponible/.test(e.apiRaw('eliminarActivo', '5555', id, 'x').error), 'another admin (not Omri)');
  assert.strictEqual(e.api('getActivos', '0000').activos.length, n0);
  delete e.fe.props.FIN_DIRTY; const v = e.fe.props.DATA_VER;
  const r = e.api('eliminarActivo', '0000', id, 'vendido');
  assert.ok(r.ok); assert.strictEqual(e.rows('Activos').length, rows0, 'row not deleted');
  const row = e.rows('Activos').find(x => x[0] === id); assert.strictEqual(row[8], 'no'); assert.ok(/Eliminado \d{4}-\d\d-\d\d por Omri: vendido$/.test(row[7]), row[7]);
  assert.ok(e.fe.props.DATA_VER !== v && !e.fe.props.FIN_DIRTY);
  assert.strictEqual(e.api('getActivos', '0000').activos.length, n0 - 1); assert.ok(!e.api('getActivos', '0000').activos.some(a => a.id === id));
  assert.ok(e.api('eliminarActivo', '0000', id, 'otra vez').dup); assert.strictEqual(e.rows('Activos').find(x => x[0] === id)[7], row[7], 'note not appended twice');
  assert.ok(/No encontré/.test(e.apiRaw('eliminarActivo', '0000', 'AC-nope').error));
  // motivo is optional and notes are appended to existing ones
  const id2 = e.api('getActivos', '0000').activos.find(a => a.nombre === 'El Rey').id; e.api('eliminarActivo', '0000', id2);
  assert.ok(/Eliminado \d{4}-\d\d-\d\d por Omri: sin motivo$/.test(e.rows('Activos').find(x => x[0] === id2)[7]));
});

test('client: owner-only red text button, confirm sheet with optional Motivo, direct call, toast, back to the list; edit switch removed; versions bumped together', () => {
  assert.ok(/S\.cfgAv&&S\.role==='admin'&&A\)h\+=`<div class="delact"><button type="button" class="link" data-actdel=/.test(html));
  assert.ok(/function openActDel\(id\)/.test(html) && /¿Eliminar \$\{esc\(a\.nombre\)\}\? Desaparece de la lista\./.test(html) && /okLabel:'Eliminar'/.test(html) && /placeholder="Opcional"/.test(html.slice(html.indexOf('function openActDel'))));
  assert.ok(/await srv\('eliminarActivo',adl\.id,/.test(html) && /toast\('Eliminado'\)/.test(html) && /stackView=\{name:'activos'\}/.test(html.slice(html.indexOf('async function saveActDel'))));
  assert.ok(!/data-aeswitch/.test(html) && !/Ya no es nuestro/.test(html));
  assert.ok(/\.delact\{/.test(html) && /color:var\(--red\)/.test(html.slice(html.indexOf('.delact{'), html.indexOf('.delact{') + 120)));
  assert.ok(/eliminarActivo: 1/.test(app) && /eliminarActivo: eliminarActivo/.test(app));
  assert.ok(/## Round 84/.test(claude));
});
