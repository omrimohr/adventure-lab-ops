// Round 43: base 4 h pay (+100 capitán y marinero), cheap 15-min trigger (FIN_DIRTY), recalcular API, sistema / health warning, client wiring.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const E = loadNew().ex;
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({recalcAgo, healDue, notifBuild})', {});
const PIN = '0000';

test('versions: APP_VER = CACHE (>= v38); BITACORA_RULE_V >= 21', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 38);
  assert.ok(Number(E.BITACORA_RULE_V) >= 21);
});

// ---------- Part A: tarifa base 4 h ----------
// Production Tarifas (before the migration), columns: Rol, Barco, Desde, Hasta, Item contiene, Persona, Monto, Unidad, Notas
const PROD = () => [
  ['*', '*', '', '', '', 'Ignacio Arceo', '', 'salida', ''],
  ['capitan', 'ponton', '', '', '', '', 450, 'salida', ''],
  ['capitan', 'catamaran', 0, 3, '', '', 600, 'salida', ''],
  ['capitan', 'catamaran', 3, 99, '', '', 700, 'salida', ''],
  ['capitan', 'monocasco', '', '', '', '', 600, 'salida', ''],
  ['marinero', 'catamaran', '', '', '', '', 400, 'salida', ''],
  ['marinero', 'monocasco', '', '', '', '', 400, 'salida', ''],
  ['capitan', 'hobie', '', '', '', '', 600, 'salida', 'Hobie = como velero'],
  ['marinero', 'hobie', '', '', '', '', 400, 'salida', ''],
  ['guia', 'ponton', '', '', '', '', 300, 'salida', ''],
  ['hora extra', '*', '', '', '', '', 100, 'hora', '']
];
function applyPlan(rows) { // same bottom-up insertion as the migration
  const out = rows.map(r => r.slice());
  J(E.planTarifas4h_(rows)).inserts.map((x, i) => Object.assign({ i }, x)).sort((a, b) => b.at - a.at || b.i - a.i).forEach(x => out.splice(x.at, 0, x.row));
  return out;
}
const pay = (rules, rol, barco, h) => { const r = J(E.findRate_(rules, rol, barco, h, '', '')); return r ? r.monto : null; };
function checkRates(rules, label) {
  const exp = [['capitan', 'ponton', 450, 550], ['marinero', 'catamaran', 400, 500], ['capitan', 'monocasco', 600, 700], ['marinero', 'monocasco', 400, 500], ['capitan', 'hobie', 600, 700], ['capitan', 'catamaran', 600, 700]];
  exp.forEach(([rol, b, h3, h4]) => {
    assert.strictEqual(pay(rules, rol, b, 3), h3, label + ' ' + rol + ' ' + b + ' 3 h');
    assert.strictEqual(pay(rules, rol, b, 4), h4, label + ' ' + rol + ' ' + b + ' 4 h');
    assert.strictEqual(pay(rules, rol, b, 2), h3, label + ' ' + rol + ' ' + b + ' 2 h');
    assert.strictEqual(pay(rules, rol, b, 5), h4, label + ' ' + rol + ' ' + b + ' 5 h');
  });
  assert.strictEqual(pay(rules, 'marinero', 'hobie', 4), 400, label + ': hobie marinero untouched (none added)');
  assert.strictEqual(pay(rules, 'guia', 'ponton', 4), 300, label + ': guía unchanged');
  assert.strictEqual(pay(rules, 'capitan', 'ponton', null), 550, label + ': unknown duration (null) matches the first row, like the catamaran captain 700');
}
test('migration plan on the production rows: 4 h → new amounts, 3 h → old, catamaran captain unchanged, hobie has no marinero row', () => {
  const rules = applyPlan(PROD());
  checkRates(rules, 'prod');
  assert.strictEqual(rules.length, PROD().length + 5, 'exactly 5 rows added (no catamaran captain, no hobie marinero)');
  assert.ok(!rules.some(r => r[0] === 'marinero' && r[1] === 'hobie' && r[2] === 3));
  assert.ok(!rules.some(r => r[0] === 'marinero' && r[1] === 'hobie' && r[2] === 3));
});
test('plan: inserted ABOVE the generic row; idempotent; only missing rows; user rows never edited or deleted', () => {
  const prod = PROD(), once = applyPlan(prod);
  const iNew = once.findIndex(r => r[0] === 'capitan' && r[1] === 'ponton' && r[2] === 3), iGen = once.findIndex(r => r[0] === 'capitan' && r[1] === 'ponton' && r[2] === '');
  assert.ok(iNew >= 0 && iNew < iGen);
  assert.deepStrictEqual(J(once[iNew]), ['capitan', 'ponton', 3, 99, '', '', 550, 'salida', 'base 4 h (+100)']);
  prod.forEach(r => assert.ok(once.some(x => JSON.stringify(x) === JSON.stringify(r)), 'untouched: ' + r.join('|')));
  assert.deepStrictEqual(J(E.planTarifas4h_(once)).inserts, [], 'second run adds nothing');
  // a user already added capitan·monocasco 3–99 with another amount: left alone, the other four still added
  const mine = PROD(); mine.splice(4, 0, ['capitan', 'monocasco', 3, 99, '', '', 650, 'salida', 'mío']);
  const p = J(E.planTarifas4h_(mine)).inserts; assert.strictEqual(p.length, 4);
  assert.ok(!p.some(x => x.row[0] === 'capitan' && x.row[1] === 'monocasco'));
  assert.strictEqual(pay(applyPlan(mine), 'capitan', 'monocasco', 4), 650);
  // no generic row at all → appended at the end
  assert.strictEqual(J(E.planTarifas4h_([['guia', 'ponton', '', '', '', '', 300, 'salida', '']])).inserts[0].at, 1);
});
test('TAR_SEED (fresh sheets) has the same 4 h behaviour; the plan adds nothing to it', () => {
  const seed = J(E.TAR_SEED);
  const rules = seed.filter(r => !(r[0] === 'capitan' && r[1] === 'hobie')).length ? seed : seed;
  assert.strictEqual(pay(rules, 'capitan', 'ponton', 4), 550); assert.strictEqual(pay(rules, 'capitan', 'ponton', 3), 450);
  assert.strictEqual(pay(rules, 'marinero', 'catamaran', 4), 500); assert.strictEqual(pay(rules, 'marinero', 'catamaran', 3), 400);
  assert.strictEqual(pay(rules, 'capitan', 'monocasco', 4), 700); assert.strictEqual(pay(rules, 'marinero', 'monocasco', 4), 500);
  assert.strictEqual(pay(rules, 'capitan', 'catamaran', 4), 700); assert.strictEqual(pay(rules, 'capitan', 'catamaran', 3), 600);
  assert.strictEqual(pay(rules, 'capitan', 'hobie', 4), 700); assert.strictEqual(pay(rules, 'capitan', 'hobie', 3), 600);
  assert.strictEqual(pay(rules, 'marinero', 'hobie', 4), null, 'no marinero · hobie row');
  assert.deepStrictEqual(J(E.planTarifas4h_(seed)).inserts, []);
});
test('migrateTarifas4h20261202_: sheet run inserts above generics, sets REBUILD_PENDING once, second run is a no-op; waits for the tab', () => {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), G = loadNew(fe).ex;
  assert.deepStrictEqual(J(G.migrateTarifas4h20261202_(ss)), { found: false });
  assert.strictEqual(fe.props.MIG_R43_4H, undefined, 'not marked done while the tab is missing');
  const sh = ss.insertSheet('Tarifas'); sh.getRange(1, 1, 1, 9).setValues([['Rol (FareHarbor)', 'Barco', 'Desde (h)', 'Hasta (h)', 'Item contiene', 'Persona', 'Monto (MXN)', 'Unidad (salida/hora)', 'Notas']]);
  const prod = PROD(); sh.getRange(2, 1, prod.length, 9).setValues(prod);
  assert.deepStrictEqual(J(G.migrateTarifas4h20261202_(ss)), { inserted: 5 });
  assert.strictEqual(fe.props.REBUILD_PENDING, '1'); assert.ok(fe.props.PENDING_SINCE); assert.strictEqual(fe.props.MIG_R43_4H, '1');
  const rows = sh._d.rows.slice(1).filter(r => r.some(v => v !== ''));
  assert.strictEqual(rows.length, prod.length + 5);
  checkRates(rows, 'sheet');
  delete fe.props.REBUILD_PENDING; const before = JSON.stringify(sh._d.rows);
  assert.deepStrictEqual(J(G.migrateTarifas4h20261202_(ss)), { skipped: true });
  assert.strictEqual(JSON.stringify(sh._d.rows), before); assert.strictEqual(fe.props.REBUILD_PENDING, undefined);
  // property reset but rows present: nothing inserted, no pending
  delete fe.props.MIG_R43_4H; assert.deepStrictEqual(J(G.migrateTarifas4h20261202_(ss)), { inserted: 0 }); assert.strictEqual(fe.props.REBUILD_PENDING, undefined);
});
test('rebuildPrep_ runs the 4 h migration (wiring)', () => {
  assert.ok(/function rebuildPrep_[\s\S]*migrateTarifas4h20261202_\(ss\)/.test(code));
});

// ---------- Part B: cheap trigger ----------
const NOW = Date.parse('2026-12-02T15:00:00Z'); // 10:00 Cancún
const iso = ms => new Date(ms).toISOString();
test('finDebeCorrer_: dirty, never run, > 60 min, new Cancún day → run; otherwise skip', () => {
  const f = (p, n) => E.finDebeCorrer_(p, n === undefined ? NOW : n);
  const ok = { LAST_FIN: iso(NOW - 10 * 60000), LAST_FIN_DAY: '2026-12-02' };
  assert.strictEqual(f(ok), false, 'clean, recent, same day → skip');
  assert.strictEqual(f(Object.assign({ FIN_DIRTY: '1' }, ok)), true);
  assert.strictEqual(f({}), true); assert.strictEqual(f(null), true);
  assert.strictEqual(f({ LAST_FIN_DAY: '2026-12-02' }), true, 'no LAST_FIN');
  assert.strictEqual(f(ok, NOW + 49 * 60000), false, '59 min later');
  assert.strictEqual(f(ok, NOW + 51 * 60000), true, '61 min after the last run');
  assert.strictEqual(f({ LAST_FIN: iso(NOW - 5 * 60000), LAST_FIN_DAY: '2026-12-01' }), true, 'Cancún day changed');
  // 04:59Z = 23:59 Cancún of the 2nd; 05:00Z = 00:00 of the 3rd (only 2 minutes after the last run)
  const late = { LAST_FIN: '2026-12-03T04:58:00Z', LAST_FIN_DAY: '2026-12-02' };
  assert.strictEqual(f(late, Date.parse('2026-12-03T04:59:00Z')), false);
  assert.strictEqual(f(late, Date.parse('2026-12-03T05:00:00Z')), true, 'midnight Cancún');
  assert.strictEqual(f({ LAST_FIN: 'basura' }), true);
});
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, rows };
}
test('rebuildFinanzas: records LAST_RUN; skips finanzas when clean, runs when dirty (webhook / write / pending), after 60 min, and clears FIN_DIRTY at the start', () => {
  const e = env(), G = e.G;
  let n = 0; const orig = G.ctx.rebuildFinanzas_; G.ctx.rebuildFinanzas_ = function () { n++; return orig.apply(this, arguments); };
  G.ex.rebuildFinanzas(); // first run: seeds mapping tabs → full rebuild
  assert.ok(e.fe.props.LAST_RUN, 'LAST_RUN'); assert.ok(e.fe.props.LAST_FIN, 'LAST_FIN'); assert.ok(e.fe.props.LAST_FULL, 'LAST_FULL');
  assert.strictEqual(e.fe.props.REBUILD_PENDING, undefined);
  let r = J(G.ex.rebuildFinanzas()); n = 0;
  r = J(G.ex.rebuildFinanzas());
  assert.deepStrictEqual(r, { omitido: true }); assert.strictEqual(n, 0, 'clean: finanzas skipped');
  const last1 = e.fe.props.LAST_RUN;
  assert.ok(Date.parse(last1) > 0);
  // a webhook (non-duplicate) marks dirty
  G.ex.doPost({ postData: { contents: JSON.stringify({ booking: { pk: 91, status: 'booked', availability: { pk: 5, item: { pk: 1, name: 'X' }, start_at: '2026-12-02T14:00:00-0500' }, customers: [] } }) } });
  assert.strictEqual(e.fe.props.FIN_DIRTY, '1');
  G.ex.rebuildFinanzas(); assert.strictEqual(n, 1, 'dirty → ran'); assert.strictEqual(e.fe.props.FIN_DIRTY, undefined, 'cleared');
  G.ex.rebuildFinanzas(); assert.strictEqual(n, 1, 'clean again → skipped');
  // an app write marks dirty (apiResponse_), a read does not
  const out = JSON.parse(G.ctx.apiResponse_({ fn: 'getData', args: [PIN, '', ''] }).text);
  assert.strictEqual(out.ok, true); assert.strictEqual(e.fe.props.FIN_DIRTY, undefined, 'read does not mark');
  const w = JSON.parse(G.ctx.apiResponse_({ fn: 'addComida', args: [PIN, { nombre: 'Pepe', tipo: 'desayuno', cantidad: 1, cid: 'c-43' }] }).text); assert.strictEqual(w.ok, true, JSON.stringify(w));
  assert.strictEqual(e.fe.props.FIN_DIRTY, '1', 'write marks');
  G.ex.rebuildFinanzas(); assert.strictEqual(n, 2);
  // 60 min without a run
  e.fe.props.LAST_FIN = iso(Date.now() - 61 * 60000); G.ex.rebuildFinanzas(); assert.strictEqual(n, 3, '> 60 min → ran');
  // Cancún day changed
  e.fe.props.LAST_FIN_DAY = '2020-01-01'; G.ex.rebuildFinanzas(); assert.strictEqual(n, 4, 'new day → ran');
  // setRebuildPending_ marks dirty and pending since
  delete e.fe.props.FIN_DIRTY; G.ex.rebuildFinanzas(); assert.strictEqual(n, 4);
  G.ctx.setRebuildPending_(); assert.strictEqual(e.fe.props.FIN_DIRTY, '1'); const ps = e.fe.props.PENDING_SINCE; assert.ok(ps);
  G.ctx.setRebuildPending_(); assert.strictEqual(e.fe.props.PENDING_SINCE, ps, 'set only when it goes from unset to set');
  G.ctx.clearRebuildPending_(); assert.strictEqual(e.fe.props.PENDING_SINCE, undefined); assert.strictEqual(e.fe.props.REBUILD_PENDING, undefined);
});
test('migrations / version checks still run on every trigger even when finanzas is skipped', () => {
  const e = env(), G = e.G; G.ex.rebuildFinanzas(); G.ex.rebuildFinanzas();
  e.fe.props.BITACORA_RULE_V = '1'; // stale rule version → must be noticed although nothing is dirty
  const r = J(G.ex.rebuildFinanzas());
  assert.strictEqual(r.reconstruido, true, 'stale version → pending → full rebuild');
  assert.strictEqual(e.fe.props.BITACORA_RULE_V, E.BITACORA_RULE_V);
});

// ---------- recalcular ----------
test('recalcular: admin role only; lock busy → ocupado; pending → full rebuild (clears flag, LAST_FULL); else finanzas only; records LAST_FIN', () => {
  const e = env(), G = e.G.ex; G.rebuildFinanzas(); G.getData(PIN, '', '');
  // non-admin user
  const us = e.ss.getSheetByName('Usuarios'); us._d.rows.push(['Pepe', '1234', 'op', 'sí']);
  assert.throws(() => G.recalcular('1234'), /Solo admin/);
  assert.throws(() => G.recalcular('9999'), /PIN/);
  // busy
  e.fe.setLockBusy(true); assert.deepStrictEqual(J(G.recalcular(PIN)), { ok: false, ocupado: true }); e.fe.setLockBusy(false);
  // not pending → finanzas only
  let full = 0, fin = 0; const o1 = e.G.ctx.rebuildAll, o2 = e.G.ctx.rebuildFinanzas_;
  e.G.ctx.rebuildAll = function () { full++; return o1.apply(this, arguments); }; e.G.ctx.rebuildFinanzas_ = function () { fin++; return o2.apply(this, arguments); };
  e.fe.props.FIN_DIRTY = '1';
  let r = J(G.recalcular(PIN)); assert.strictEqual(r.ok, true); assert.strictEqual(r.full, false); assert.ok(r.ms >= 0); assert.strictEqual(full, 0); assert.strictEqual(fin, 1);
  assert.strictEqual(e.fe.props.FIN_DIRTY, undefined);
  // pending → full
  delete e.fe.props.LAST_FULL; e.G.ctx.setRebuildPending_(); full = 0; fin = 0;
  r = J(G.recalcular(PIN)); assert.strictEqual(r.ok, true); assert.strictEqual(r.full, true); assert.strictEqual(full, 1);
  assert.strictEqual(e.fe.props.REBUILD_PENDING, undefined); assert.ok(e.fe.props.LAST_FULL); assert.ok(e.fe.props.LAST_FIN);
  // lock released afterwards
  assert.strictEqual(J(G.recalcular(PIN)).ok, true);
  // reachable through the API and does not mark dirty by itself
  assert.ok(/recalcular: recalcular/.test(app) && /recalcular: 1/.test(app));
});
test('recalcular picks up a stale BITACORA_RULE_V (the incident: version bumped, trigger never ran)', () => {
  const e = env(), G = e.G.ex; G.rebuildFinanzas(); e.fe.props.BITACORA_RULE_V = '20';
  const r = J(G.recalcular(PIN)); assert.strictEqual(r.full, true); assert.strictEqual(e.fe.props.BITACORA_RULE_V, E.BITACORA_RULE_V);
});

// ---------- sistema + health ----------
test('sistemaInfo_ / recalcAviso_ pure', () => {
  assert.deepStrictEqual(J(E.sistemaInfo_({ LAST_RUN: 'a', LAST_FIN: 'b', LAST_FULL: 'c', REBUILD_PENDING: '1', PENDING_SINCE: 'd' })), Object.assign({ lastRun: 'a', lastFin: 'b', lastFull: 'c', pending: true, pendingSince: 'd', respaldo: '' }, { tiempos: J(E.tiemposInfo_({})) }));
  assert.deepStrictEqual(J(E.sistemaInfo_({ PENDING_SINCE: 'old' })), { lastRun: '', lastFin: '', lastFull: '', pending: false, pendingSince: '', respaldo: '', tiempos: J(E.tiemposInfo_({})) });
  assert.strictEqual(E.recalcAviso_('', NOW), null, 'no record yet: no warning');
  assert.strictEqual(E.recalcAviso_(iso(NOW - 119 * 60000), NOW), null);
  const w = J(E.recalcAviso_(iso(NOW - 5 * 3600000 - 60000), NOW));
  assert.deepStrictEqual(w, { nivel: 'warn', tipo: 'recalculo', texto: 'El recálculo automático no corre desde hace 5 h', rol: 'admin' });
});
test('getData: admin gets sistema (lastRun / lastFin / lastFull / pending / pendingSince); op does not; warning only for admin when lastRun > 2 h', () => {
  const e = env(), G = e.G.ex; G.rebuildFinanzas(); G.getData(PIN, '', '');
  e.ss.getSheetByName('Usuarios')._d.rows.push(['Pepe', '1234', 'op', 'sí']);
  let d = J(G.getData(PIN, '', ''));
  assert.deepStrictEqual(Object.keys(d.sistema).sort(), ['lastFin', 'lastFull', 'lastRun', 'pending', 'pendingSince', 'respaldo', 'tiempos']);
  assert.ok(d.sistema.lastRun && d.sistema.lastFin && d.sistema.lastFull); assert.strictEqual(d.sistema.pending, false);
  assert.ok(!d.salud.some(a => a.tipo === 'recalculo'));
  assert.strictEqual(J(G.getData('1234', '', '')).sistema, null);
  // trigger stopped for 3 h
  e.fe.props.LAST_RUN = iso(Date.now() - 3 * 3600000);
  d = J(G.getData(PIN, '', '')); const w = d.salud.find(a => a.tipo === 'recalculo');
  assert.ok(w && /^El recálculo automático no corre desde hace 3 h$/.test(w.texto));
  assert.ok(!J(G.getData('1234', '', '')).salud.some(a => a.tipo === 'recalculo'), 'op does not see it');
  // pending set before this version (no PENDING_SINCE): starts counting at the first getData
  e.fe.props.REBUILD_PENDING = '1'; delete e.fe.props.PENDING_SINCE;
  d = J(G.getData(PIN, '', '')); assert.strictEqual(d.sistema.pending, true); assert.ok(Date.parse(d.sistema.pendingSince) > Date.now() - 60000);
  assert.strictEqual(d.rebuildPending, true);
});

// ---------- client ----------
test('client: recalcAgo (minutes / hours, late > 60), healDue (pending > 30 min, once per session)', () => {
  const n = NOW;
  assert.deepStrictEqual(J(U.recalcAgo('', n)), { txt: 'sin registro todavía', late: false, min: null });
  assert.strictEqual(U.recalcAgo(iso(n - 5 * 60000), n).txt, 'hace 5 min');
  assert.strictEqual(U.recalcAgo(iso(n - 5 * 60000), n).late, false);
  assert.strictEqual(U.recalcAgo(iso(n - 60 * 60000), n).late, false, 'exactly 60 is not late');
  assert.strictEqual(U.recalcAgo(iso(n - 61 * 60000), n).late, true);
  assert.strictEqual(U.recalcAgo(iso(n - 135 * 60000), n).txt, 'hace 2 h 15 min');
  assert.strictEqual(U.recalcAgo(iso(n - 10 * 1000), n).txt, 'hace un momento');
  const s = (min, p) => ({ pending: p !== false, pendingSince: iso(n - min * 60000) });
  assert.strictEqual(U.healDue(s(31), n, false), true);
  assert.strictEqual(U.healDue(s(30), n, false), false);
  assert.strictEqual(U.healDue(s(45), n, true), false, 'already tried this session');
  assert.strictEqual(U.healDue(s(45, false), n, false), false, 'not pending');
  assert.strictEqual(U.healDue({ pending: true, pendingSince: '' }, n, false), false);
  assert.strictEqual(U.healDue(null, n, false), false);
});
test('client: notification for the health warning goes to Conexión FareHarbor; Más › Conexión shows the line + button (admin) and the click is wired', () => {
  const l = J(U.notifBuild([{ nivel: 'warn', tipo: 'recalculo', texto: 'El recálculo automático no corre desde hace 3 h', rol: 'admin' }], [], 'admin', []));
  assert.strictEqual(l.length, 1); assert.deepStrictEqual(l[0].go, { t: 'fh' });
  assert.deepStrictEqual(J(U.notifBuild([{ tipo: 'recalculo', texto: 'x', rol: 'admin' }], [], 'op', [])), [], 'op never sees it');
  assert.ok(/Último recálculo automático: \$\{esc\(a\.txt\)\}/.test(html) && /w-orange/.test(html.split('function recalcBlock')[1].split('function saludRows')[0]));
  assert.ok(/data-recalc/.test(html) && /Recalcular ahora/.test(html) && /on\('\[data-recalc\]'\)\)\{recalcNow\(false\)/.test(html));
  assert.ok(/Ocupado, intenta en 1 min/.test(html) && /toast\(r&&r\.parcial\?'Recálculo en curso[^']*':'Recalculado'\)/.test(html));
  assert.ok(/srv\('recalcular'\)/.test(html) && /S\.sistema=d\.sistema\|\|null/.test(html));
  assert.ok(/recalcBlock\(\)/.test(html.split('fh(){')[1].split('feedback(){')[0]), 'block is in the fh view');
  assert.ok(/S\.realRole!=='admin'\|\|!S\.sistema/.test(html), 'admin only');
  // auto-heal: in load(), admin only, guarded once per session, background
  const ld = html.split('async function load(from,to){')[1].split('async function recalcNow')[0];
  assert.ok(/S\.realRole==='admin'&&healDue\(S\.sistema,Date\.now\(\),healTried\)\)\{healTried=true;recalcNow\(true\)\}/.test(ld));
  assert.ok(/let healTried=false/.test(html));
});
