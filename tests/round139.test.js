// Round 139: our own reviews (guest page without PIN + team form), never paid, bad ones ring; real logo; everything here is INVENTED
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, J, test } = require('./lib');
const { env } = require('./round136.test.js');
const E = loadNew().ex, P = x => fs.readFileSync(path.join(__dirname, '..', x), 'utf8');
const pub = (v, p) => JSON.parse(v.G.ctx.apiResponse_({ fn: 'opinionCliente', args: [p] }).text);
const at = s => Date.parse(s + '-05:00'), CID = n => 'cid-invent-' + n;

test('round139: hour written by a guest', () => {
  [['Sailing tour, today at 2:30 pm', ['14:30']], ['14:30', ['14:30']], ['a las 2:30', ['02:30', '14:30']], ['10 am paddle', ['10:00']], ['12 pm', ['12:00']], ['velero de 3 horas', []], ['', []], ['tour 2', []], ['24/12/2026', []]]
    .forEach(([t, h]) => assert.deepStrictEqual(J(E.rvHoras_(t)), h, t));
  const deps = { byDay: { '2026-12-10': [{ av: '1', time: '14:30', kind: 'vela' }, { av: '2', time: '14:30', kind: 'ponton' }], '2026-12-09': [{ av: '3', time: '10:00', kind: 'sup' }] } };
  assert.strictEqual(E.rvTourHora_({ f: '2026-12-10', to: 'Sailing, 2:30 pm' }, deps).av, '1');
  assert.strictEqual(E.rvTourHora_({ f: '2026-12-10', to: 'at 2:30 pm' }, deps), null, 'two fit: ask');
  assert.strictEqual(E.rvTourHora_({ f: '2026-12-10', to: 'yesterday 10 am' }, deps).av, '3');
});
test('round139: guest page → one row, no lock, no PIN; limits, robots, retries; the 15-min run makes the review', () => {
  const v = env(), ver = v.props().DATA_VER;
  const p = { st: 5, tx: '=HYPERLINK("x")', to: 'Sailing tour 10:00', au: '10/10', lang: 'en', cid: CID(1) };
  assert.ok(pub(v, p).ok); assert.ok(pub(v, p).result.dup, 'a retry is not a second review');
  const T = () => v.ss.getSheetByName('Reviews link')._d.rows;
  assert.strictEqual(T().length, 2); assert.ok(T()[1].slice(2, 7).every(x => x[0] === "'"), 'always plain text');
  assert.ok(!pub(v, { st: 9, cid: CID(2) }).ok); assert.ok(!pub(v, { st: 5 }).ok); assert.ok(!pub(v, null).ok);
  assert.ok(pub(v, { st: 5, cid: CID(3), web: 'spam' }).ok); assert.strictEqual(T().length, 2, 'robots write nothing');
  assert.strictEqual(v.props().DATA_VER, ver); assert.ok(!v.props().FIN_DIRTY, 'an open endpoint never triggers recalculations');
  let r; for (let i = 10; i < 80; i++) r = pub(v, { st: 5, cid: CID(i) }); assert.ok(!r.ok); assert.ok(T().length <= 62);
  T().splice(2); T()[1][0] = '2026-12-10 12:00';
  v.G.ctx.reviewsTick_(v.ss, 40000, at('2026-12-10T13:00:00'));
  const o = v.rows()[0];
  assert.deepStrictEqual([o.s, o.st, o.tx, o.au, o.orig, o.f, o.av, o.c], ['IN', '5', '=HYPERLINK("x")', '10/10', 'link', '2026-12-10', '502', '']);
  assert.ok(T()[1][7], 'marked');
  T()[1][7] = ''; v.G.ctx.reviewsTick_(v.ss, 40000, at('2026-12-10T13:15:00')); assert.strictEqual(v.rows().length, 1, 'read twice = still one');
});
test('round139: the team writes one; no money; a bad one rings until corrected', () => {
  const v = env(), today = v.G.ctx.today_(), M = 'Mariano Javier Cuevas Suárez';
  v.fails('addReview', '2222', { st: 5, cid: CID(1) }); v.fails('addReview', '3333', { st: 0, cid: CID(1) }); v.fails('addReview', '3333', { st: 5, av: '999', cid: CID(1) });
  assert.ok(v.api('addReview', '3333', { st: 2, tx: 'Salimos tarde', personas: [M], av: '502', au: 'Tom', cid: CID(1) }).ok);
  assert.ok(v.api('addReview', '3333', { st: 2, tx: 'Salimos tarde', cid: CID(1) }).dup);
  v.api('addReview', '3333', { st: 5, tx: 'Mariano was great', cid: CID(2) });
  const d = v.api('getReviews', '0000', today, today), bad = d.rows.find(r => r.st === '2'), good = d.rows.find(r => r.st === '5');
  assert.deepStrictEqual([bad.per, bad.av, bad.de, bad.c], [[M], '502', 'Coco', '']); assert.deepStrictEqual([good.per, good.c], [[M], '']);
  assert.deepStrictEqual([d.total.n, d.total.malas, d.sitios[0].s], [2, 1, 'IN']);
  assert.deepStrictEqual([d.personas[0].k, d.personas[0].pend, d.personas[0].mxn], [2, 0, 0]);
  assert.strictEqual(v.G.ctx.rvContada_({ s: 'IN', c: 'sí', st: '5' }), false, 'never paid, whatever is marked');
  const av = () => JSON.parse(v.props().RVW_AVISOS);
  assert.deepStrictEqual([av().malas.length, av().marcar], [1, 0]);
  assert.ok(/^Review mala: Interna · /.test(J(E.rvAvisosDe_(JSON.stringify(av()), today, false))[0].texto));
  const row = v.ss.getSheetByName('Reviews')._d.rows.find(r => r[4] === '2'); row[19] = '2026-01-01 00:00'; // created long ago, so the correction below is later
  v.api('editReview', '0000', { id: bad.id, personas: [] }); assert.strictEqual(av().malas.length, 0);
});
test('round139: guest page, logo and wiring', () => {
  const pg = P('docs/opinion/index.html'), app = P('docs/index.html'), sw = P('docs/sw.js');
  assert.ok(/How was your tour\?/.test(pg) && /¿Cómo estuvo tu tour\?/.test(pg)); assert.ok(!/\btrip\b|\bviaje\b/i.test(pg));
  assert.strictEqual(pg.match(/macros\/s\/([\w-]+)/)[1], app.match(/macros\/s\/([\w-]+)/)[1]);
  assert.ok(/opinion/.test(sw), 'never served from the ops cache');
  assert.ok(/data-act|k:'rvnew'/.test(app) && /enqueue\('addReview'/.test(app));
  ['icon.png', 'logo.png', 'qr.png'].forEach(f => assert.ok(fs.existsSync(path.join(__dirname, '..', 'docs/opinion', f))));
});
