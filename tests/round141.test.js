// Round 141: Bonos — rules per month, faults, share between people, who may mark. Everything INVENTED.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test } = require('./lib');
const { env } = require('./round136.test.js');
const E = loadNew().ex, html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const M = 'Mariano Javier Cuevas Suárez', AR = 'Armando Jiménez Rincón';
const C = (() => { const c = vm.createContext({}); vm.runInContext(html.split('// ==BON-BEGIN==')[1].split('// ==BON-END==')[0].replace(/^const /gm, 'var '), c); return c; })();
test('round141: rules follow the previous month until changed', () => {
  const R = J(E.bonReglasDe_([['2027-02', 80, 50, 50, 50, 50, 100, 100], ['2027-04', 40, 50, 50, 50, 30, 100, 100], ['x', 1]]));
  assert.deepStrictEqual(['2027-01', '2027-02', '2027-03', '2027-05'].map(m => E.bonReglaDe_(R, m).TA), [50, 80, 80, 40]);
  assert.strictEqual(E.bonReglaDe_(R, '2027-01', { TA: 60 }).TA, 60); assert.strictEqual(E.bonReglaDe_(R, '2027-04').f1, 30);
});
test('round141: % lost, same on server and phone', () => {
  const g = { TA: 50, f1: 50, f2: 100, fg: 100 }, n = { g: false }, G = { g: true };
  [[[], 0], [[n], 50], [[n, n], 100], [[G], 100], [[n, G], 100]].forEach(([f, p]) => { assert.strictEqual(E.bonPct_(f, g), p); assert.strictEqual(C.bonPct(f, g), p); });
  const d = { mes: '2027-01', regla: g, rows: [{ id: '1', s: 'TA', f: '2027-01-05', per: [M, AR] }, { id: '2', s: 'TA', f: '2027-01-06', per: [M] }], faltas: [] };
  C.bonLocal(d, 'addFalta', { cid: 'a', fecha: '2027-01-08', persona: M, tipo: 'tarde' }); C.bonLocal(d, 'addFalta', { cid: 'a', fecha: '2027-01-08', persona: M, tipo: 'tarde' });
  const l = J(C.bonCalc(d)); assert.deepStrictEqual(l.map(p => [p.n, p.bruto, p.pct, p.mxn]), [[M, 75, 50, 37.5], [AR, 25, 0, 25]]);
  C.bonLocal(d, 'anularFalta', { id: d.faltas[0].id }); assert.strictEqual(C.bonCalc(d)[0].mxn, 75);
});
test('round141: end to end — reviews of the month, faults, permissions, rules behind the code, getData', () => {
  const v = env(), t = v.G.ctx.today_(), m = t.slice(0, 7), c1 = 'cid-invent-1';
  v.G.ex.migrateReviewsHistoria20261223_(v.ss, { datos: [['TA', '1', t, 5, 'Zoe I', 'Great', 'Mariano and Armando were great guides', '', ''], ['GO', '2', t, 4, 'Kim I', '', 'Mariano was fine on the boat', '', ''], ['TA', '3', t, 5, 'Bo I', 'Wow', 'Mariano made our whole day special', '', '']] });
  v.api('addReview', '3333', { st: 5, personas: [M], cid: 'cid-invent-9' });
  let d = v.api('getBonos', '0000', m); assert.deepStrictEqual([d.rows.length, d.puede, d.regla.TA], [2, true, 50], '4 stars and internal ones never pay');
  assert.strictEqual(v.api('getBonos', '3333', m).puede, false, 'a coordinador who is not listed only looks');
  v.fails('getBonos', '1111', m); v.fails('getBonos', '2222', m);
  const f = { persona: M, tipo: 'tarde', fecha: t, av: '502', cid: c1 };
  v.fails('addFalta', '3333', f); v.fails('addFalta', '0000', Object.assign({}, f, { fecha: '2099-01-01' })); v.fails('addFalta', '0000', Object.assign({}, f, { tipo: 'otro' })); v.fails('addFalta', '0000', Object.assign({}, f, { av: '9' }));
  const id = v.api('addFalta', '0000', f).id; assert.ok(v.api('addFalta', '0000', f).dup);
  d = v.api('getBonos', '0000', m); assert.deepStrictEqual([d.faltas.length, d.faltas[0].it, d.faltas[0].p], [1, '10:00 · Shared Sailing Tour', M]);
  assert.strictEqual(JSON.parse(v.props().BON_FALTAS)[m][M], 50);
  const mes = () => J(E.rvMesDe_(JSON.stringify({ [m]: { [M]: { n: 2, s: { TA: 1.5 } } } }), {}, v.props().BON_REGLAS, v.props().BON_FALTAS))[m][M];
  assert.deepStrictEqual(mes(), { n: 2, mxn: 37.5, pct: 50 });
  v.fails('saveBonoRegla', '0000', 'no', m, { TA: 100 });
  v.G.ctx.CacheService.getScriptCache().put('cfgtok:t', 'Omri');
  v.fails('saveBonoRegla', '0000', 't', m, { f1: 101 }); v.fails('saveBonoRegla', '0000', 't', m, { TA: '' });
  v.api('saveBonoRegla', '0000', 't', m, { TA: '100' });
  assert.strictEqual(v.api('getBonos', '0000', m).regla.TA, 100); assert.strictEqual(mes().mxn, 75);
  assert.strictEqual(v.api('getReviews', '0000', m + '-01', t).pagos.TA, 100);
  v.fails('anularFalta', '0000', { id }); v.fails('anularFalta', '3333', { id, motivo: 'x' }); v.api('anularFalta', '0000', { id, motivo: 'error' });
  assert.strictEqual(v.api('getBonos', '0000', m).faltas.length, 0); assert.strictEqual(mes().mxn, 150);
});
test('round142: reviews are also read after a completed full rebuild', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', 'apps-script/Code.gs'), 'utf8');
  assert.ok(/r\.completo && Date\.now\(\) - RUN_T0_ < 150000\) \{ bc_\('reviewsTick_'\)/.test(code));
});
