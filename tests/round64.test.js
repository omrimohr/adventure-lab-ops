// Round 64: resource per booking (Reservas last column "Recursos", getData booking.res, booking row line in the departure detail)
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
const E = loadNew().ex;
const sleep = ms => { const t = Date.now(); while (Date.now() - t < ms); };
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : null; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
const ru = (pk, name, n) => ({ pk: pk * 10, resource: { pk: pk, name: name }, use_count: n });

test('bookingResText_: unique by pk, use_count summed, separators stripped, OPS / none → ""', () => {
  assert.strictEqual(E.bookingResText_({ resource_uses: [ru(1, 'El Cormoran', 1), ru(1, 'El Cormoran', 2), ru(2, 'Tablas: de|SUP', 10)] }, ''), '1:El Cormoran:3|2:Tablas de SUP:10');
  assert.strictEqual(E.bookingResText_({ resource_uses: [ru(1, 'X', 1)] }, 'Salida'), '');
  assert.strictEqual(E.bookingResText_({}, ''), '');
  assert.strictEqual(E.bookingResText_({ resource_uses: [] }, ''), '');
  assert.deepStrictEqual(J(E.resFromText_('1:El Cormoran:3|2:Tablas de SUP:10')), [{ pk: '1', name: 'El Cormoran', n: 3 }, { pk: '2', name: 'Tablas de SUP', n: 10 }]);
});
test('RES_HEADERS: "Recursos" is the LAST column (RES_REC); stale header triggers the one rebuild', () => {
  const H = E.RES_HEADERS;
  assert.strictEqual(H[H.length - 2], 'Recursos'); assert.strictEqual(E.RES_REC, H.length - 2); assert.strictEqual(H[H.length - 1], 'Santiago'); assert.strictEqual(H[E.RES_TR], 'Transporte (hotel)');
  assert.ok(E.resHeaderStale_(H.slice(0, -1)));
  assert.ok(!E.resHeaderStale_(H));
});
test('reservaRow_: last column = resources of that booking; OPS rows blank', () => {
  const b = F.booking({ pk: 1, av: 1, item: 258806, itemName: 'Tour', start: '2026-12-06T18:30:00Z', end: '2026-12-06T21:30:00Z', customers: [F.cust(100, 'Adult')] }).booking;
  b.resource_uses = [ru(7, 'El Rey', 1)];
  const row = J(E.reservaRow_(b, 'now', 5, { 258806: { tipo: 'compartido', fields: [] } }, {}, null));
  assert.strictEqual(row.length, E.RES_HEADERS.length); assert.strictEqual(row[E.RES_REC], '7:El Rey:1');
  delete b.resource_uses; assert.strictEqual(J(E.reservaRow_(b, 'now', 5, { 258806: { tipo: 'compartido', fields: [] } }, {}, null))[E.RES_REC], '');
});
test('end to end: two boats on one departure; getData booking.res with the CURRENT (renamed) name; bookings without resources → []', () => {
  const e = env();
  const bk = (pk, rn, rpk, stamp) => { const p = F.booking({ pk: pk, av: 9810, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: '2026-11-20T18:30:00Z', end: '2026-11-20T21:30:00Z', customers: [F.cust(100, 'Adult')], crew: [F.CREW[0]] });
    if (rn) p.booking.resource_uses = [ru(rpk, rn, 1)]; return p; };
  e.G.ex.ensureMapeos_(e.ss);
  e.post(bk(8101, 'El Cormoran', 111)); e.post(bk(8102, 'El Rey', 222)); e.post(bk(8103, null));
  const R = e.rows('Reservas'), by = pk => R.find(r => r[0] === pk);
  assert.strictEqual(by(8101)[e.G.ex.RES_REC], '111:El Cormoran:1'); assert.strictEqual(by(8102)[e.G.ex.RES_REC], '222:El Rey:1'); assert.strictEqual(by(8103)[e.G.ex.RES_REC] || '', '');
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll(); delete e.fe.props.REBUILD_PENDING;
  sleep(5);
  const p2 = bk(8104, 'Ramona Nueva', 222); e.post(p2); // same resource pk 222 seen later with another name
  const d = J(e.G.ex.getData('0000', '2026-11-15', '2026-11-30')).deps.find(x => x.id === '9810');
  const bb = pk => d.bookings.find(x => x.pk === String(pk));
  assert.deepStrictEqual(bb(8101).res, [{ pk: '111', n: 1, c: 'El Cormoran' }]);
  assert.deepStrictEqual(bb(8102).res, [{ pk: '222', n: 1, c: 'Ramona Nueva' }]);
  assert.deepStrictEqual(bb(8103).res, []);
});
test('client wiring: bkResTxt, quiet line in Bookings rows, CSS, versions bumped together', () => {
  const TABLAS_RE = eval(/const TABLAS_RE=([^\n]+);/.exec(html)[1]);
  const tablasDe = new Function('TABLAS_RE', 'return ' + /const tablasDe=([^\n]+);/.exec(html)[1])(TABLAS_RE);
  const _x = 0, tablasTxt = eval('(' + /const tablasTxt=([^\n]+);/.exec(html)[1] + ')');
  const g = new Function('tablasDe', 'tablasTxt', 'return ' + /const bkResTxt=([^\n]+);\n/.exec(html)[1].replace(/;$/, ''))(tablasDe, tablasTxt);
  assert.strictEqual(g({ res: [{ pk: '1', n: 1, c: 'El Cormoran' }] }), 'El Cormoran');
  assert.strictEqual(g({ res: [{ pk: '1', n: 1, c: 'El Rey' }, { pk: '2', n: 10, c: 'Tablas de SUP [Yak]' }] }), 'El Rey · Tablas de SUP [Yak] · 2 tablas');
  assert.strictEqual(g({ res: [] }), ''); assert.strictEqual(g({}), '');
  assert.ok(/bkResTxt\(b\)\?`<div class="s bkr">\$\{svgI\('sailboat',14\)\}/.test(html));
  assert.ok(/\.s\.bkr\{[^}]*font-size:12px;color:var\(--ink3\)/.test(html));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(Number(v.slice(1)) >= 56); assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0);
});
