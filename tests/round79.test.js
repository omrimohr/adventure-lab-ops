// Round 79: breadcrumbs of the 15-min trigger run (RUN_BC / RUN_KILLED), killed-run detection, esperaErr_.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const read = f => fs.readFileSync(path.join(__dirname, '..', 'apps-script', f), 'utf8');
function env(patch) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  if (patch) patch(fe);
  const G = loadGs([read('Code.gs'), read('app.gs'), read('vendedores.gs'), read('activos_seed.gs'), read('activos.gs')], fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, rows };
}
const cort = e => e.rows('Errores').filter(r => /^Cortado/.test(r[2]));
// records every RUN_BC value written (in order)
function spy(fe) {
  const seq = [], orig = fe.PropertiesService.getScriptProperties;
  fe.PropertiesService = { getScriptProperties: () => { const p = orig(); return Object.assign({}, p, { setProperty: (k, v) => { if (k === 'RUN_BC') seq.push(JSON.parse(v)); return p.setProperty(k, v); } }); } };
  return seq;
}
test('normal run: breadcrumbs in order, ends with fin (total + slowest stage)', () => {
  let seq; const e = env(fe => { seq = spy(fe); });
  e.G.ex.rebuildFinanzas();
  const steps = seq.map(o => o.step);
  assert.strictEqual(steps[0], 'start');
  const ix = n => steps.indexOf(n);
  ['LAST_RUN', 'ok sistemaTab_', 'rebuildPrep_', 'ok rebuildPrep_'].forEach(n => assert.ok(ix(n) > 0, n));
  assert.ok(ix('LAST_RUN') < ix('ok sistemaTab_') && ix('ok sistemaTab_') < ix('rebuildPrep_') && ix('rebuildPrep_') < ix('ok rebuildPrep_'));
  assert.ok(steps.some(s => /^prep migrate/.test(s)), 'migrations by name');
  assert.ok(steps.some(s => /^rebuildAll fase 1/.test(s)) || steps.some(s => /^p1 start/.test(s)), 'full rebuild phases / finanzas pieces');
  assert.strictEqual(steps[steps.length - 1], 'fin');
  assert.ok(ix('ok flush') < ix('fin'));
  const fin = seq[seq.length - 1];
  assert.ok(fin.total >= 0 && Array.isArray(fin.slow) && typeof fin.slow[0] === 'string' && fin.slow[1] >= 0);
  assert.ok(seq.every(o => o.run === seq[0].run && o.at && typeof o.ms === 'number'));
  assert.strictEqual(e.fe.props.RUN_KILLED, undefined, 'nothing killed');
  assert.strictEqual(cort(e).length, 0);
});
test('finanzas pieces and their sub-steps leave breadcrumbs', () => {
  let seq; const e = env(fe => { seq = spy(fe); });
  e.G.ex.rebuildFinanzas(); e.G.ex.rebuildFinanzas();
  e.fe.props.FIN_DIRTY = '1'; seq.length = 0;
  e.G.ex.rebuildFinanzas();
  const steps = seq.map(o => o.step);
  ['finCiclo_', 'p1 start', 'ok p1 lecturas', 'ok p1 estimados', 'p1 end', 'p2 start', 'p3 start', 'ok p3 Control días', 'p3 end', 'ok finCiclo_'].forEach(n => assert.ok(steps.indexOf(n) >= 0, n + ' in ' + steps.join(' | ')));
});
test('killed run detected on the next run: RUN_KILLED + Errores row, then a clean trail', () => {
  const e = env();
  e.fe.props.RUN_BC = JSON.stringify({ run: '2026-12-13T05:58:00.000Z', at: '2026-12-13T06:03:30.000Z', step: 'p2 start', ms: 330000 });
  e.G.ex.rebuildFinanzas();
  const k = JSON.parse(e.fe.props.RUN_KILLED);
  assert.strictEqual(k.length, 1); assert.strictEqual(k[0].step, 'p2 start'); assert.strictEqual(k[0].ms, 330000);
  const er = cort(e);
  assert.strictEqual(er.length, 1);
  assert.strictEqual(er[0][1], 'rebuildFinanzas');
  assert.ok(/^Cortado por Google en 'p2 start' a los 330 s \(run 2026-12-13 00:58\)/.test(er[0][2]), er[0][2]); // Cancún = UTC-5
  assert.strictEqual(JSON.parse(e.fe.props.RUN_BC).step, 'fin');
  e.G.ex.rebuildFinanzas();
  assert.strictEqual(JSON.parse(e.fe.props.RUN_KILLED).length, 1, 'a normal run is not reported again');
  assert.strictEqual(cort(e).length, 1);
});
test('RUN_KILLED keeps only the last 10', () => {
  const e = env();
  e.fe.props.RUN_KILLED = JSON.stringify(Array.from({ length: 10 }, (_, i) => ({ run: 'r' + i, at: '', step: 's' + i, ms: i })));
  e.fe.props.RUN_BC = JSON.stringify({ run: '2026-12-13T05:58:00.000Z', at: 'x', step: 'newest', ms: 1000 });
  e.G.ex.rebuildFinanzas();
  const k = JSON.parse(e.fe.props.RUN_KILLED);
  assert.strictEqual(k.length, 10); assert.strictEqual(k[9].step, 'newest'); assert.strictEqual(k[0].step, 's1');
});
test('runs that ended (fin / err / temporal) or garbage RUN_BC are not "killed"', () => {
  const e = env(), f = e.G.ctx.bcKilled_;
  assert.strictEqual(f(null), null); assert.strictEqual(f('basura'), null); assert.strictEqual(f('{}'), null);
  ['fin', 'err', 'temporal'].forEach(s => assert.strictEqual(f(JSON.stringify({ step: s })), null));
  assert.strictEqual(J(f(JSON.stringify({ run: 'a', at: 'b', step: 'x', ms: 5 }))).step, 'x');
});
test('never throws when PropertiesService fails', () => {
  const e = env();
  const bad = () => { throw new Error('Service error: Properties'); };
  e.G.ctx.PropertiesService = { getScriptProperties: bad };
  assert.doesNotThrow(() => e.G.ctx.bcStart_());
  assert.doesNotThrow(() => e.G.ctx.bc_('x'));
  assert.doesNotThrow(() => e.G.ctx.bc_('fin'));
  // breadcrumbs off (recalcular / menu): nothing written, no error
  const e2 = env(); e2.G.ctx.bc_('x'); assert.strictEqual(e2.fe.props.RUN_BC, undefined);
});
test('a transient error ends the trail with "temporal"; Errores "Cortado…" counts as espera', () => {
  const e = env();
  e.G.ctx.rebuildFinanzasCuerpo_ = () => { e.G.ctx.bc_('rebuildPrep_'); throw new Error('Service Spreadsheets failed while accessing document'); };
  assert.deepStrictEqual(J(e.G.ex.rebuildFinanzas()), { temporal: true });
  assert.strictEqual(JSON.parse(e.fe.props.RUN_BC).step, 'temporal');
  e.G.ex.rebuildFinanzas = e.G.ex.rebuildFinanzas; // next run is not reported as killed
  assert.strictEqual(e.fe.props.RUN_KILLED, undefined);
  const f = e.G.ctx.esperaErr_;
  assert.ok(f("Cortado por Google en 'p2 start' a los 330 s (run 2026-12-13 00:58)"));
  assert.ok(f('Sin candado: x') && f('Error temporal de Google (se reintenta)'));
  assert.ok(!f('TypeError: x'));
});
test('Sistema tab lists RUN_BC and RUN_KILLED', () => {
  const E = env().G.get('SISTEMA_KEYS'); assert.ok(E.includes('RUN_BC') && E.includes('RUN_KILLED'));
});
