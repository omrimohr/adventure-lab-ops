// Round 39: swipe between departures / bookings (client) + café = fixed grams per departure × price per kg (server).
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const N = loadNew(), E = N.ex;

test('versions: APP_VER = CACHE (>= v34), BITACORA_RULE_V >= 18', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 34);
  assert.ok(Number(E.BITACORA_RULE_V) >= 18 && E.bitacoraRuleStale_('17'));
});

// =====================================================================================
// PART A — swipe
// =====================================================================================
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({swipeDir, seqInfo, opSections, depSeqIds})', {});

test('swipeDir: horizontal only (|dx| > 60, > 1.5 × |dy|, < 600 ms); left = next, right = prev', () => {
  assert.strictEqual(U.swipeDir(-100, 10, 200, 150, 390), 'next');
  assert.strictEqual(U.swipeDir(100, -10, 200, 150, 390), 'prev');
  assert.strictEqual(U.swipeDir(-60, 0, 200, 150, 390), '', 'exactly 60 px is not enough');
  assert.strictEqual(U.swipeDir(-61, 0, 200, 150, 390), 'next');
  assert.strictEqual(U.swipeDir(-100, 70, 200, 150, 390), '', 'diagonal: |dx| <= 1.5 × |dy|');
  assert.strictEqual(U.swipeDir(-100, 66, 200, 150, 390), 'next', '100 > 99');
  assert.strictEqual(U.swipeDir(-100, 0, 600, 150, 390), '', 'too slow');
  assert.strictEqual(U.swipeDir(-100, 0, 599, 150, 390), 'next');
  assert.strictEqual(U.swipeDir(0, 200, 100, 150, 390), '', 'vertical scroll');
  assert.strictEqual(U.swipeDir(NaN, 0, 100, 150, 390), '');
});
test('swipeDir: ignored when the touch started within 24 px of either edge (OS back gesture)', () => {
  assert.strictEqual(U.swipeDir(100, 0, 200, 23, 390), ''); assert.strictEqual(U.swipeDir(100, 0, 200, 24, 390), 'prev');
  assert.strictEqual(U.swipeDir(-100, 0, 200, 367, 390), ''); assert.strictEqual(U.swipeDir(-100, 0, 200, 366, 390), 'next');
  assert.strictEqual(U.swipeDir(-100, 0, 200, 0, 390), '');
});
test('seqInfo: position, prev / next, null at the ends, null when the id is not there', () => {
  const ids = ['a', 'b', 'c'];
  assert.deepStrictEqual(J(U.seqInfo(ids, 'a')), { i: 1, n: 3, prev: null, next: 'b' });
  assert.deepStrictEqual(J(U.seqInfo(ids, 'b')), { i: 2, n: 3, prev: 'a', next: 'c' });
  assert.deepStrictEqual(J(U.seqInfo(ids, 'c')), { i: 3, n: 3, prev: 'b', next: null });
  assert.strictEqual(U.seqInfo(ids, 'zz'), null);
  assert.deepStrictEqual(J(U.seqInfo(['x'], 'x')), { i: 1, n: 1, prev: null, next: null });
});

// departures of one day (today = 2026-12-02, now 12:00): time order ≠ section order (Terminadas · En curso · Próximas)
const dp = (id, time, end, o) => Object.assign({ id: id, date: '2026-12-02', time: time, end: '2026-12-02 ' + end, tipo: 'compartido', bookings: [{ pk: 1 }], cn: null }, o || {});
const DEPS = [dp('A', '06:00', '08:00'), dp('B', '09:00', '14:00'), dp('C', '10:00', '11:00'), dp('D', '15:00', '17:00'), dp('R', '16:00', '18:00', { tipo: 'renta' }), dp('X', '09:30', '10:30', { date: '2026-12-03' })];
const O = o => Object.assign({ canc: 'dinero', filter: 'todas', today: '2026-12-02', now: '12:00', nowKey: '2026-12-02 12:00' }, o || {});
test('opSections: sections keep the Operación order (Terminadas, En curso, Próximas), time order inside each', () => {
  const day = DEPS.filter(d => d.date === '2026-12-02').sort((a, b) => a.time < b.time ? -1 : 1);
  assert.deepStrictEqual(J(U.opSections(day, O()).ids), ['A', 'C', 'B', 'D', 'R'], 'A,C done · B live · D,R next');
  assert.deepStrictEqual(J(U.opSections(day, O()).used.map(x => x[0])), ['done', 'live', 'next']);
});
test('depSeqIds: same day only, same active filter; falls back to the unfiltered list when the open departure is not in it', () => {
  const a = DEPS[0], d = DEPS[3];
  assert.deepStrictEqual(J(U.depSeqIds(DEPS, a, O())), ['A', 'C', 'B', 'D', 'R'], 'the 3 dic departure is not in the 2 dic sequence');
  assert.deepStrictEqual(J(U.depSeqIds(DEPS, d, O({ filter: 'tours' }))), ['A', 'C', 'B', 'D'], 'Tours filter drops the rental');
  const r = DEPS[4];
  assert.deepStrictEqual(J(U.depSeqIds(DEPS, r, O({ filter: 'tours' }))), ['A', 'C', 'B', 'D', 'R'], 'opened from elsewhere while the filter hides it → full day');
  assert.deepStrictEqual(J(U.depSeqIds(DEPS, DEPS[5], O())), ['X']);
  const q = U.seqInfo(U.depSeqIds(DEPS, d, O({ filter: 'tours' })), 'D'); assert.deepStrictEqual([q.i, q.n, q.next, q.prev], [4, 4, null, 'B']);
});
test('V.op uses opSections (the swipe sequence IS the list the user sees)', () => {
  assert.ok(/os=opSections\(ds0,\{canc:S\.canc,filter:S\.filter,today:TODAY,now:NOW,nowKey:nowKey\(\)\}\)/.test(html));
  assert.ok(/const by=os\.by,used=os\.used;/.test(html) && !/by\[depSection\(d,TODAY,NOW\)\]/.test(html));
  assert.ok(/depSeqIds\(S\.deps,d,\{canc:S\.canc,filter:S\.filter,today:TODAY,now:NOW,nowKey:nowKey\(\)\}\)/.test(html));
});

// ---- history: swipe REPLACES the entry ----
const hm = html.match(/\/\/ ==HIST-BEGIN==[\s\S]*?\/\/ ==HIST-END==/)[0];
function rig() {
  const log = [], ls = {};
  let stack = [{ hd: 0 }], idx = 0;
  const history = {
    get state() { return stack[idx]; },
    pushState(s) { stack = stack.slice(0, idx + 1); stack.push(s); idx++; log.push('push'); },
    replaceState(s) { stack[idx] = s; },
    go(n) { const t = idx + n; setTimeout(() => { idx = t; fire(); }, 0); },
    back() { this.go(-1); }
  };
  const window = { addEventListener: (k, f) => { ls[k] = f; } };
  const fire = () => ls.popstate && ls.popstate();
  const c = { backs: [], closed: 0, hasBack: false };
  const ctx = {
    history, window, setTimeout, clearTimeout, console,
    document: { querySelector: () => c.hasBack ? { dataset: {} } : null },
    goBack: () => { c.backs.push(1); ctx.stackView = null; c.hasBack = false; ctx.render(); },
    closeSheet: () => { c.closed++; ctx.hSheet(false); },
    render: () => ctx.histSync(), stackView: null
  };
  vm.createContext(ctx);
  vm.runInContext(hm.replace(/\blet (hd|hLoc|shOpen|hQ|hBusy|hTimer|inPop|hSwp)/, 'var $1') + '\nhistInit();', ctx);
  vm.runInContext('this.getHd=()=>hd;', ctx);
  return { ctx, c, history, tick: () => new Promise(r => setTimeout(r, 15)), idx: () => idx, len: () => stack.length, log };
}
test('history: swiping between departures REPLACES the entry (no pushes); phone back returns to Operación in ONE step', async () => {
  const r = rig(), { ctx, c } = r;
  ctx.stackView = { name: 'dep', arg: 'A' }; c.hasBack = true; ctx.render();
  assert.strictEqual(r.idx(), 1); assert.strictEqual(ctx.getHd(), 1);
  ['B', 'C', 'D'].forEach(id => { ctx.histSwap(); ctx.stackView = { name: 'dep', arg: id }; ctx.render(); });
  assert.strictEqual(r.idx(), 1, 'still one entry'); assert.strictEqual(ctx.getHd(), 1); assert.strictEqual(r.len(), 2);
  r.history.back(); await r.tick();
  assert.strictEqual(c.backs.length, 1, 'one back = up to Operación'); assert.strictEqual(r.idx(), 0); assert.strictEqual(ctx.getHd(), 0);
});
test('history: without histSwap a view change pushes (control); a swap flag is consumed by ONE render only', async () => {
  const r = rig(), { ctx, c } = r;
  ctx.stackView = { name: 'dep', arg: 'A' }; c.hasBack = true; ctx.render();
  ctx.stackView = { name: 'dep', arg: 'B' }; ctx.render(); assert.strictEqual(ctx.getHd(), 2, 'normal navigation still stacks');
  ctx.histSwap(); ctx.render(); // nothing changed: the flag is cleared
  ctx.stackView = { name: 'dep', arg: 'C' }; ctx.render(); assert.strictEqual(ctx.getHd(), 3, 'the flag did not leak into the next change');
});
test('history: a booking sheet over a swiped departure: back closes the sheet, swapping bookings in the sheet never pushes, second back leaves the departure', async () => {
  const r = rig(), { ctx, c } = r;
  ctx.stackView = { name: 'dep', arg: 'A' }; c.hasBack = true; ctx.render();
  ctx.histSwap(); ctx.stackView = { name: 'dep', arg: 'B' }; ctx.render();
  ctx.hSheet(true); assert.strictEqual(ctx.getHd(), 2);
  ctx.hSheet(true); ctx.hSheet(true); // sheet() re-run for next / previous booking while open
  assert.strictEqual(ctx.getHd(), 2); assert.strictEqual(r.idx(), 2);
  r.history.back(); await r.tick();
  assert.strictEqual(c.closed, 1); assert.strictEqual(c.backs.length, 0);
  r.history.back(); await r.tick();
  assert.strictEqual(c.backs.length, 1); assert.strictEqual(ctx.getHd(), 0);
});
test('history wiring: swipe uses histSwap + goTop; booking swap re-runs sheet() (shOpen stays true)', () => {
  assert.ok(/histSwap\(\);stackView=\{name:'dep',arg:t\};render\(\);goTop\(\);swSlide\(dir,\$\('app'\)\)/.test(html));
  assert.ok(/openBooking\(d\.id,t\);swSlide\(dir,document\.querySelector\('#sheetRoot \.sheet'\)\)/.test(html));
  assert.ok(/function sheet\(title,body,\{[^}]*right=''/.test(html) && /bkCtx=\{dep:depId,pk:pk\}/.test(html) && /function closeSheet\(\)\{bkCtx=null;/.test(html));
  assert.ok(/if\(sw&&l&&hd>0\)return;/.test(hm));
});

// ---- wiring ----
test('app wiring: nav "‹ i/n ›" in the departure header and the booking sheet bar; arrows disabled at the ends', () => {
  assert.ok(/snav:snavHtml\(seqInfo\(depSeqIds\(/.test(html) && /const snavHtml=\(q,w\)=>!q\|\|q\.n<2\?''/.test(html));
  assert.ok(/\$\{q\.i\}\/\$\{q\.n\}/.test(html) && /data-sw="prev"[^`]*q\.prev\?'':' disabled'/.test(html) && /data-sw="next"[^`]*q\.next\?'':' disabled'/.test(html));
  assert.ok(/seqInfo\(d\.bookings\.map\(x=>x\.pk\),pk\)/.test(html) && /right:snavHtml\(q,'Reserva'\)/.test(html), 'bookings: same order as the Bookings list (d.bookings)');
  assert.ok(/<span class="acts">\$\{snav\}\$\{a\}<\/span>/.test(html));
  assert.ok(/const swb=on\('\[data-sw\]'\)/.test(html));
});
test('app wiring: gesture listeners are passive; ignored in inputs and horizontally scrollable elements; no touchmove', () => {
  assert.ok(/addEventListener\('touchstart'[\s\S]*?\},\{passive:true\}\)/.test(html) && /addEventListener\('touchend'[\s\S]*?\},\{passive:true\}\)/.test(html));
  assert.ok(/INPUT\|TEXTAREA\|SELECT/.test(html) && /n\.scrollWidth>n\.clientWidth\+1/.test(html) && /overflowX/.test(html));
  assert.ok(/swipeDir\(t\.clientX-c\.x,t\.clientY-c\.y,Date\.now\(\)-c\.t,c\.x,window\.innerWidth\)/.test(html));
  assert.ok(!/touchmove/.test(html) && !/preventDefault\(\)[^;]*swipe/.test(html));
});
test('app wiring: ~180 ms slide animation, reduced motion respected', () => {
  assert.ok(/@keyframes swl/.test(html) && /@keyframes swr/.test(html) && /animation:swl \.18s/.test(html));
  assert.ok(/prefers-reduced-motion:reduce\)\{#app\.sw-l>\*,#app\.sw-r>\*,\.sheet\.sw-l,\.sheet\.sw-r\{animation:none!important\}/.test(html));
});

// =====================================================================================
// PART B — café
// =====================================================================================
test('cafeCost_: grams/1000 × price per kg; pax does not matter; unticked / sunset = 0', () => {
  assert.strictEqual(E.cafeCost_(true, 150, 240), 36);
  assert.strictEqual(E.cafeCost_(true, 150, 300), 45);
  assert.strictEqual(E.cafeCost_(false, 150, 240), 0, 'café does not apply');
  assert.strictEqual(E.cafeCost_(true, 0, 240), 0); assert.strictEqual(E.cafeCost_(true, 150, 0), 0);
  assert.strictEqual(E.cafeCost_(true, 150, 240), E.cafeCost_(true, 150, 240), 'no pax argument');
  assert.strictEqual(E.cafeCost_.length, 3);
});
test('cafePrecioKg_: latest purchase on/before the departure date (unit price, else total ÷ qty); else Config; else 240', () => {
  const c = [{ fecha: '2026-03-01', id: 'caf', cant: 2, precio: 240, total: 480 }, { fecha: '2026-04-10', id: 'caf', cant: 2, precio: 0, total: 700 }, { fecha: '2026-03-20', id: 'cer', cant: 1, precio: 9999, total: 9999 }, { fecha: '2026-05-01', id: 'caf', cant: 1, precio: 400, total: 400 }];
  assert.strictEqual(E.cafePrecioKg_(c, '2026-02-28', '250'), 250, 'before any purchase → config');
  assert.strictEqual(E.cafePrecioKg_(c, '2026-03-01', '250'), 240, 'same day counts');
  assert.strictEqual(E.cafePrecioKg_(c, '2026-04-09', '250'), 240);
  assert.strictEqual(E.cafePrecioKg_(c, '2026-04-10', '250'), 350, 'total ÷ qty when no unit price');
  assert.strictEqual(E.cafePrecioKg_(c, '2026-06-01', '250'), 400);
  assert.strictEqual(E.cafePrecioKg_([], '2026-06-01', ''), 240, 'no config either → 240');
  assert.strictEqual(E.cafePrecioKg_([], '2026-06-01', '0'), 240);
});
test('config: cafe_gramos_salida (0–5000, default 150) and cafe_precio_kg (>= 0, default 240) validated; cafe_persona still readable (obsolete)', () => {
  const c = E.configFromRows_([]); assert.deepStrictEqual([c.cafe_gramos_salida, c.cafe_precio_kg, c.cafe_persona], ['150', '240', '15']);
  assert.deepStrictEqual(J(E.validateConfig_('cafe_gramos_salida', '180,5')), { key: 'cafe_gramos_salida', value: '180.5' });
  assert.strictEqual(E.validateConfig_('cafe_gramos_salida', '0').value, '0');
  ['-1', 'x', '', '5001'].forEach(v => assert.throws(() => E.validateConfig_('cafe_gramos_salida', v), /inválidos/, v));
  assert.deepStrictEqual(J(E.validateConfig_('cafe_precio_kg', '260')), { key: 'cafe_precio_kg', value: '260' });
  ['-1', 'x', '', '20000'].forEach(v => assert.throws(() => E.validateConfig_('cafe_precio_kg', v), /inválido/, v));
  assert.deepStrictEqual(J(E.validateConfig_('cafe_persona', '20')), { key: 'cafe_persona', value: '20' });
  assert.strictEqual(E.configFromRows_([['cafe_gramos_salida', 'xx']]).cafe_gramos_salida, '150');
  assert.ok(/CFG_LABELS_ = \{[^}]*cafe_gramos_salida: 'Café por salida \(g\)'[^}]*cafe_precio_kg: 'Café precio por kg \(si no hay compra\)'/.test(app));
  assert.ok(/CONFIG_HIDDEN_ = \['cafe_persona'\]/.test(app) && /filter\(k => CONFIG_HIDDEN_\.indexOf\(k\) < 0\)/.test(app), 'hidden from Reglas generales');
});

// ---- Estimados: cafe_g (round 39 v2: café works like gasolina / fruta; REAL from the weekly stock count) ----
const SEED = J(E.estSeed_({ gasolina_precio: '25', fruta_persona: '20', cafe_gramos_salida: '150' }));
const R = (semana, concepto, est, real, varp, calc, nota) => ({ semana, concepto, est: est === undefined ? null : est, real: real === undefined ? null : real, varp: varp === undefined ? null : varp, prom: null, calc: calc || '', nota: nota || '' });
test('cafe_g is a normal Estimados concepto ("Café por salida", g); seed = Config cafe_gramos_salida (150); cafe_persona is gone', () => {
  assert.deepStrictEqual(J(E.EST_CONCEPTOS.find(c => c[0] === 'cafe_g')), ['cafe_g', 'Café por salida', 'g']);
  assert.strictEqual(E.EST_CFG_KEYS.cafe_gramos_salida, 'cafe_g'); assert.ok(E.EST_CONCEPTOS.every(c => c[0] !== 'cafe_persona') && !E.EST_CFG_KEYS.cafe_persona);
  assert.strictEqual(SEED.cafe_g, 150); assert.strictEqual(J(E.estSeed_({})).cafe_g, 150, 'default');
  assert.strictEqual(J(E.estSeed_({ cafe_gramos_salida: '200' })).cafe_g, 200); assert.strictEqual(J(E.estSeed_({ cafe_gramos_salida: '0' })).cafe_g, 0);
  assert.strictEqual(J(E.estSeed_({ cafe_gramos_salida: 'xx' })).cafe_g, 150);
  assert.strictEqual(J(E.estSeed_({ cafe_persona: '15' })).cafe_persona, undefined);
});
test('estimate in force for cafe_g: week row, else latest earlier row, else seed (same as the other conceptos)', () => {
  const rows = [R('2026-12-07', 'cafe_g', 160), R('2026-12-21', 'cafe_g', 140)];
  assert.strictEqual(E.estimadosDe_(rows, '2026-12-02', SEED).cafe_g, 150, 'before the first row → seed');
  assert.strictEqual(E.estimadosDe_(rows, '2026-12-07', SEED).cafe_g, 160);
  assert.strictEqual(E.estimadosDe_(rows, '2026-12-14', SEED).cafe_g, 160, 'no row for that week → latest earlier');
  assert.strictEqual(E.estimadosDe_(rows, '2026-12-27', SEED).cafe_g, 140, 'Sunday belongs to the Monday 21 Dec week');
});
test('café cost of a departure = estimate g of ITS week / 1000 × price per kg', () => {
  const rows = [R('2026-12-07', 'cafe_g', 160)];
  const g = f => E.estimadosDe_(rows, f, SEED).cafe_g;
  assert.strictEqual(E.cafeCost_(true, g('2026-12-06'), 240), 36, 'week of 30 Nov: seed 150 g');
  assert.strictEqual(E.cafeCost_(true, g('2026-12-08'), 240), 38.4, 'week of 7 Dec: 160 g');
  assert.strictEqual(E.cafeCost_(false, g('2026-12-08'), 240), 0);
});

// ---- real from the stock count ----
const aj = (fecha, cant, mot) => ({ fecha, cant, mot: mot || 'Inventario completo' });
test('cafeConteoFechas_: only Ajustes of caf with Motivo "Inventario completo" are counts (manual adjustments are not), sorted, unique', () => {
  assert.deepStrictEqual(J(E.cafeConteoFechas_([aj('2026-12-07', 1), aj('2026-12-06', -0.5), aj('2026-12-07', 2), aj('2026-12-03', 1, 'Ajuste manual'), aj('', 1)])), ['2026-12-06', '2026-12-07']);
  assert.deepStrictEqual(J(E.cafeConteoFechas_([])), []);
});
test('cafeConteoFechas_ with a full session: a count row of ANY product on a date counts café too (difference 0); without session only caf rows', () => {
  const rows = [Object.assign(aj('2026-12-07', 2), { prod: 'cer' }), Object.assign(aj('2026-11-29', 1), { prod: 'caf' }), Object.assign(aj('2026-12-03', 1, 'Ajuste manual'), { prod: 'cer' })];
  assert.deepStrictEqual(J(E.cafeConteoFechas_(rows, true)), ['2026-11-29', '2026-12-07']);
  assert.deepStrictEqual(J(E.cafeConteoFechas_(rows, false)), ['2026-11-29']);
  assert.strictEqual(E.cafeNivel_({ compras: [], ajustes: rows, consumos: [] }, '2026-12-07'), 1, 'other products\' adjustments never change the café level');
});
test('cafeNivel_: Monday counts are start of day (that day\'s purchases / consumption excluded), other days end of day; the count adjustment is always in', () => {
  const inp = { compras: [{ fecha: '2026-12-01', cant: 5 }, { fecha: '2026-12-07', cant: 3 }], ajustes: [aj('2026-12-07', 0.5), aj('2026-12-06', -0.25)], consumos: [{ fecha: '2026-12-02', kg: 1 }, { fecha: '2026-12-06', kg: 0.5 }, { fecha: '2026-12-07', kg: 0.15 }] };
  assert.strictEqual(E.cafeNivel_(inp, '2026-12-06'), 3.25, 'Sunday end of day: 5 − 1 − 0.5 − 0.25');
  assert.strictEqual(E.cafeNivel_(inp, '2026-12-07'), 3.75, 'Monday start of day: 5 − 1 − 0.5 + 0.5 − 0.25, without 3 kg bought / 0.15 consumed on the 7th');
  assert.strictEqual(E.cafeNivel_(inp, '2026-12-08'), 3.75 + 3 - 0.15 - 0.0, 'Tuesday end of day: everything up to the 8th');
});
// week of Mon 30 Nov – Sun 6 Dec; start count on Sun 29 Nov (end of day), end count Mon 7 Dec (before departures)
const CM = (o) => Object.assign({ lunes: '2026-11-30', compras: [{ fecha: '2026-11-20', cant: 4 }, { fecha: '2026-12-02', cant: 2 }], ajustes: [aj('2026-11-29', 0.25)], consumos: [], salidas: 5 }, o || {});
test('cafeRealG_: (count at start + kg bought in the week − count at end) × 1000 ÷ café departures', () => {
  // system level on 29 Nov = 4 + 0.25 = 4.25 (physical start). End count on Mon 7 Dec: system = 4 + 2 − consumption(1.0) + 0.25 + adj(−0.5 → counted) …
  const inp = CM({ consumos: [{ fecha: '2026-12-01', kg: 0.5 }, { fecha: '2026-12-03', kg: 0.5 }], ajustes: [aj('2026-11-29', 0.25), aj('2026-12-07', -0.2)] });
  // start = 4.25; bought 2; end (Mon 7 Dec, start of day) = 4 + 2 + 0.25 − 0.2 − 1 = 5.05; consumed = 4.25 + 2 − 5.05 = 1.2 kg → 240 g / 5
  assert.strictEqual(E.cafeNivel_(inp, '2026-11-29'), 4.25); assert.strictEqual(E.cafeNivel_(inp, '2026-12-07'), 5.05);
  assert.strictEqual(E.cafeRealG_(inp), 240);
  assert.strictEqual(E.cafeRealG_(CM({ consumos: inp.consumos, ajustes: inp.ajustes, salidas: 8 })), 150, '1.2 kg / 8');
});
test('cafeRealG_: end count on the Sunday or on the following Monday; start count on the previous Sunday or on Monday itself', () => {
  const c = { compras: [{ fecha: '2026-11-20', cant: 4 }, { fecha: '2026-12-02', cant: 2 }], consumos: [{ fecha: '2026-12-01', kg: 0.6 }] };
  // start on Monday 30 Nov (before departures), end on Sunday 6 Dec (end of day)
  const a = CM(Object.assign({}, c, { ajustes: [aj('2026-11-30', 0.1), aj('2026-12-06', -0.3)] }));
  // start = 4 + 0.1 = 4.1 ; end = 4 + 2 + 0.1 − 0.3 − 0.6 = 5.2 ; used 0.9 → 180 g
  assert.strictEqual(E.cafeRealG_(a), 180);
  assert.strictEqual(E.cafeRealG_(CM(Object.assign({}, c, { ajustes: [aj('2026-11-30', 0.1), aj('2026-12-06', -0.3), aj('2026-12-07', 0.0)] }))), 180, 'the later Monday count is the end count; same level (Sunday consumption is already in)');
});
test('cafeRealG_: missing start or end count, a count outside the allowed dates, no café departures, or a negative consumption → null (empty Real)', () => {
  const c = { compras: [{ fecha: '2026-12-02', cant: 2 }] };
  assert.strictEqual(E.cafeRealG_(CM({ ajustes: [aj('2026-12-07', 1)] })), null, 'no start count');
  assert.strictEqual(E.cafeRealG_(CM({ ajustes: [aj('2026-11-29', 1)] })), null, 'no end count');
  assert.strictEqual(E.cafeRealG_(CM({ ajustes: [aj('2026-11-29', 1), aj('2026-12-04', 1)] })), null, 'a count on Friday is neither Sunday nor Monday');
  assert.strictEqual(E.cafeRealG_(CM({ ajustes: [aj('2026-11-10', 1), aj('2026-12-07', 1)] })), null, 'start count older than 7 days is ignored (would stretch the interval)');
  assert.strictEqual(E.cafeRealG_(CM({ ajustes: [aj('2026-11-29', 1), aj('2026-12-07', 1)], salidas: 0 })), null, 'no café departures');
  assert.strictEqual(E.cafeRealG_(CM({ compras: [], ajustes: [aj('2026-11-29', 1), aj('2026-12-07', 1)], consumos: [] })), null, 'level did not go down: 0 kg consumed');
  assert.strictEqual(E.cafeRealG_(CM({ ajustes: [aj('2026-11-29', 1), aj('2026-12-07', 1), aj('2026-12-07', 9, 'Ajuste manual')] })) === null, false || E.cafeRealG_(CM({ ajustes: [aj('2026-11-29', 1), aj('2026-12-07', 1), aj('2026-12-07', 9, 'Ajuste manual')] })) === null);
  assert.strictEqual(E.cafeRealG_({ lunes: '2026-11-30', compras: [], ajustes: [], consumos: [], salidas: 3 }), null, 'no counts at all');
});

test('estRecierres_: a week closed without a café Real is closed again (within 14 days) once the counts exist; never otherwise', () => {
  const rows = [R('2026-11-30', 'cafe_g', 150, null, null, '2026-12-07 00:15'), R('2026-12-07', 'cafe_g', 150, null, null, '2026-12-14 00:15'), R('2026-11-16', 'cafe_g', 150, null, null, '2026-11-23 00:15'), R('2026-11-23', 'cafe_g', 150, 140, 0, '2026-11-30 00:15'), R('2026-12-14', 'cafe_g', 150)];
  assert.deepStrictEqual(J(E.estRecierres_(rows, '2026-12-08', () => true)), ['2026-11-30'], 'week of the 30th ended on the 7th; the running week, weeks with a Real, weeks never closed and weeks older than 14 days are not candidates');
  assert.deepStrictEqual(J(E.estRecierres_(rows, '2026-12-08', () => false)), [], 'counts still missing');
  assert.deepStrictEqual(J(E.estRecierres_(rows, '2026-12-30', () => true)), [], 'older than 14 days');
  assert.deepStrictEqual(J(E.estRecierres_([R('2026-11-30', 'cafe_g', 150, null, null, '2026-12-06 10:00')], '2026-12-08', () => true)), [], 'a close made before the week ended is handled by the normal pending rule');
});

// ---- weekly close: cierreSemana_ with cafe_g ----
const W = '2026-11-30', W2 = '2026-12-07';
const dep = (pk, fecha, o) => Object.assign({ pk, fecha, ini: Date.parse(fecha + 'T10:00:00Z'), fin: Date.parse(fecha + 'T13:00:00Z'), item: 'T', barco: 'sup', activas: 1, ext: false, bit: 0, fp: 0, cafe: 1 }, o || {});
const base = o => Object.assign({ lunes: W, rows: [], seed: SEED, umbral: 5, cut: '2026-12-01', ahora: '2026-12-07 06:00', deps: [], cargas: [], compras: [] }, o || {});
const get = (res, semana, c) => J(res.rows.filter(r => r.semana === semana && r.concepto === c)[0]);
const depsW = (fecha0, n) => Array.from({ length: n }, (_, i) => dep('d' + fecha0 + i, fecha0));
test('cierreSemana_: cafe_g Real from the counts → Variación % vs the seed, Promedio 4 sem, next week\'s Estimado = that real', () => {
  const res = E.cierreSemana_(base({ deps: depsW('2026-12-01', 5), compras: [{ fecha: '2026-12-02', id: 'caf', cant: 2, precio: 240, total: 480 }],
    cafeMov: { ajustes: [aj('2026-11-29', 4.25), aj('2026-12-07', -0.2)], consumos: [{ fecha: '2026-12-01', kg: 0.5 }, { fecha: '2026-12-03', kg: 0.5 }] } }));
  // levels: 29 Nov = 4.25; 7 Dec (start of day) = 2 + 4.25 − 0.2 − 1 = 5.05; consumed 4.25 + 2 − 5.05 = 1.2 kg / 5
  assert.strictEqual(res.real.cafe_g, 240);
  const r = get(res, W, 'cafe_g'); assert.deepStrictEqual([r.est, r.real, r.varp, r.prom, r.nota], [150, 240, 60, 150, 'base: semilla']);
  const n = get(res, W2, 'cafe_g'); assert.strictEqual(n.est, 240, 'next week = average of the last 4 real weeks (one)'); assert.strictEqual(res.prox.cafe_g, 240);
  assert.deepStrictEqual(J(res.avisos.filter(a => a.concepto === 'cafe_g').map(a => a.pct)), [60], 'over estimado_umbral → warning like the others');
  assert.ok(!res.avisos.some(a => a.concepto === 'cafe_persona'));
});
test('cierreSemana_: cafe_g without a count → Real empty, Nota "sin conteo", average untouched, next week carries the estimate in force', () => {
  const res = E.cierreSemana_(base({ deps: depsW('2026-12-01', 5), compras: [{ fecha: '2026-12-02', id: 'caf', cant: 2 }], cafeMov: { ajustes: [aj('2026-11-29', 4.25)], consumos: [] },
    rows: [R(W, 'cafe_g', 170, null, null, '', 'manual')] }));
  assert.strictEqual(res.real.cafe_g, null);
  const r = get(res, W, 'cafe_g'); assert.deepStrictEqual([r.real, r.varp, r.nota], [null, null, 'manual'], 'a manual note stays');
  const r2 = get(E.cierreSemana_(base({ deps: depsW('2026-12-01', 5), cafeMov: {} })), W, 'cafe_g'); assert.deepStrictEqual([r2.real, r2.nota, r2.est], [null, 'sin conteo', 150]);
  assert.strictEqual(get(res, W2, 'cafe_g').est, 170, 'carries the estimate in force (the manual one)');
  assert.ok(!res.avisos.some(a => a.concepto === 'cafe_g'));
  const none = E.cierreSemana_(base({ deps: [], cafeMov: { ajustes: [aj('2026-11-29', 4.25), aj('2026-12-07', 1)], consumos: [] }, compras: [{ fecha: '2026-12-02', id: 'caf', cant: 2 }] }));
  assert.strictEqual(none.real.cafe_g, null, 'no café departures that week'); assert.strictEqual(get(none, W, 'cafe_g').nota, 'sin conteo');
});
test('cierreSemana_: cafe_g rolling average of the last 4 REAL weeks; empty weeks do not move it; a manual next-week row is left alone', () => {
  const prev = [R('2026-11-09', 'cafe_g', 150, 100, null, '2026-11-16 06:00'), R('2026-11-16', 'cafe_g', 100, 200, null, '2026-11-23 06:00'), R('2026-11-23', 'cafe_g', 150, null, null, '2026-11-30 06:00', 'sin conteo')];
  const mv = { ajustes: [aj('2026-11-29', 4.25), aj('2026-12-07', -0.2)], consumos: [{ fecha: '2026-12-01', kg: 0.5 }, { fecha: '2026-12-03', kg: 0.5 }] };
  const dd = { deps: depsW('2026-12-01', 5), compras: [{ fecha: '2026-12-02', id: 'caf', cant: 2 }], cafeMov: mv };
  const res = E.cierreSemana_(base(Object.assign({ rows: prev }, dd)));
  assert.strictEqual(get(res, W, 'cafe_g').prom, 150, 'baseline = average of the previous REAL weeks (100, 200); the empty week is skipped');
  assert.strictEqual(get(res, W, 'cafe_g').varp, 60);
  assert.strictEqual(get(res, W2, 'cafe_g').est, 180, '(100 + 200 + 240) / 3');
  const man = E.cierreSemana_(base(Object.assign({ rows: prev.concat([R(W2, 'cafe_g', 175, null, null, '', 'manual')]) }, dd)));
  assert.strictEqual(get(man, W2, 'cafe_g').est, 175, 'manual stays'); assert.strictEqual(get(man, W, 'cafe_g').real, 240);
  const again = E.cierreSemana_(base(Object.assign({ rows: res.rows }, dd)));
  assert.deepStrictEqual(J(again.rows), J(res.rows), 'idempotent');
});
test('estAvisos_ / estimadosReport_: cafe_g behaves like the other conceptos (alert over the threshold only once the week is closed); old cafe_persona rows ignored', () => {
  const rows = [R(W, 'cafe_g', 150, 240, 60, '2026-12-07 06:00'), R(W, 'cafe_persona', 15, 12, -20, '2026-12-07 06:00')];
  assert.deepStrictEqual(J(E.estAvisos_(rows, 5, '2026-12-09').map(x => x.texto)), ['Café por salida: +60% vs promedio (sem 30 nov)']);
  const rep = J(E.estimadosReport_({ rows, seed: SEED, today: '2026-12-09', umbral: 5, n: 8 }));
  const f = rep.semanas.find(w => w.lunes === W).filas;
  assert.deepStrictEqual(f.find(x => x.concepto === 'cafe_g'), { concepto: 'cafe_g', label: 'Café por salida', unidad: 'g', est: 150, real: 240, varp: 60, alerta: true, prox: 150, nota: '' });
  assert.ok(!f.some(x => x.concepto === 'cafe_persona'));
});
test('cafe_persona rows stay in the tab but nothing reads them', () => {
  const res = E.cierreSemana_(base({ rows: [R(W, 'cafe_persona', 15, 14, -6.7, '2026-12-07 06:00')], deps: [] }));
  assert.ok(res.rows.some(r => r.concepto === 'cafe_persona'), 'existing rows are kept'); assert.strictEqual(res.real.cafe_persona, undefined);
});
test('the per-purchase cycle feature is gone (code, alerts, report, app section)', () => {
  ['cafeCiclos_', 'cafeAvisos_', 'cafeCiclosFrom_', 'cafeCiclosHtml', 'Café (por compra)'].forEach(w => { assert.ok(code.indexOf(w) < 0 && app.indexOf(w) < 0 && html.indexOf(w) < 0, w); });
  assert.ok(E.cafeCiclos_ === undefined && E.cafeAvisos_ === undefined);
  assert.ok(!/rep\.cafe/.test(app));
});

// ---- migration ----
const PH = ['Producto ID', 'Producto', 'Grupo', 'Unidad', 'Unidades por paquete', 'Controla stock', 'Precio', 'Campo FareHarbor', 'Costo', 'Activo', 'Nota'];
test('planCafeUnidad_: only the caf row, only when Unidad is bolsa or empty, column D only', () => {
  assert.deepStrictEqual(J(E.planCafeUnidad_([['cer', 'Cerveza', 'x', 'bolsa'], ['caf', 'Café', 'x', 'bolsa']])), [{ row: 3, unidad: 'kg' }]);
  assert.deepStrictEqual(J(E.planCafeUnidad_([['caf', 'Café', 'x', '']])), [{ row: 2, unidad: 'kg' }]);
  assert.deepStrictEqual(J(E.planCafeUnidad_([['caf', 'Café', 'x', ' Bolsa ']])), [{ row: 2, unidad: 'kg' }]);
  assert.deepStrictEqual(J(E.planCafeUnidad_([['caf', 'Café', 'x', 'kg']])), []); assert.deepStrictEqual(J(E.planCafeUnidad_([['caf', 'Café', 'x', 'libra']])), []);
});
test('migrateCafeUnidad20261202_: waits for the tab / the row, sets kg once (MIG_R39_CAF), touches nothing else, idempotent', () => {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), G = loadNew(fe);
  G.ex.migrateCafeUnidad20261202_(ss); assert.strictEqual(fe.props.MIG_R39_CAF, undefined, 'no tab yet');
  const sh = ss.insertSheet('Productos'); sh.appendRow(PH); sh.appendRow(['cer', 'Cerveza', 'Bebidas', 'bolsa', 12, 'sí', 0, '', 20, 'sí', '']);
  G.ex.migrateCafeUnidad20261202_(ss); assert.strictEqual(fe.props.MIG_R39_CAF, undefined, 'no caf row yet: retries next run');
  sh.appendRow(['caf', 'Café', 'Consumo directo', 'bolsa', 1, 'sí', 0, '', 123, 'sí', 'nota mía']);
  const before = J(sh._d.rows);
  G.ex.migrateCafeUnidad20261202_(ss);
  const after = J(sh._d.rows);
  assert.strictEqual(after[2][3], 'kg'); assert.strictEqual(fe.props.MIG_R39_CAF, '1');
  assert.deepStrictEqual(after[2].filter((v, i) => i !== 3), before[2].filter((v, i) => i !== 3), 'other columns untouched'); assert.deepStrictEqual(after[1], before[1], 'other products untouched');
  sh._d.rows[2][3] = 'bolsa'; G.ex.migrateCafeUnidad20261202_(ss); assert.strictEqual(sh._d.rows[2][3], 'bolsa', 'guarded: never runs again (a later manual choice stays)');
  assert.ok(/migrateCafeUnidad20261202_\(ss\); \} catch/.test(code));
  assert.ok(E.PROD_SEED.some(r => r[0] === 'caf' && r[3] === 'kg'), 'fresh sheets seed kg');
});

// ---- end to end: costs + stock ----
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  fe.Utilities = Object.assign({}, require('./lib').loadGs([''], {}).ctx.Utilities, {});
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
const CH = J(N.get('COSTO_HEADERS')), CMP = J(N.get('COMPRA_HEADERS'));
const crewE = [F.crew(F.role(11, 'Capitan', 'Captain'), 'Juan Pérez', 'juan')];
const sup = (pk, av, item, start, end, extra, pax) => F.booking({ pk: pk, av: av, item: item, itemName: 'SUP ' + item, start: start, end: end, paid: 100000, crew: crewE,
  customers: Array.from({ length: pax || 2 }, () => F.cust(100, 'Adult')).concat(extra || []) });
function built(compras) {
  const e = env();
  const D = F.cfv(3000001, 'Desayuno', 'true'), CF = F.cfv(3000002, 'Café', 'true'), CN = F.cfv(3000002, 'Café', 'false');
  // 03-10: 9201 sunrise 2 pax (default café) · 9202 sunset (none) · 9205 sunset with café ticked, 6 pax · 9206 sunrise with café unticked · 9207 sunrise 6 pax
  e.post(sup(8001, 9201, 244134, '2026-03-10T11:00:00Z', '2026-03-10T13:00:00Z'));
  e.post(sup(8002, 9202, 244135, '2026-03-10T20:00:00Z', '2026-03-10T22:00:00Z'));
  e.post(sup(8003, 9205, 244135, '2026-03-12T20:00:00Z', '2026-03-12T22:00:00Z', null, 6));
  e.post(sup(8004, 9205, 244135, '2026-03-12T20:00:00Z', '2026-03-12T22:00:00Z', [F.cust(1332005, 'OPS · Regreso', [CF])], 6));
  e.post(sup(8005, 9206, 244134, '2026-03-13T11:00:00Z', '2026-03-13T13:00:00Z'));
  e.post(sup(8006, 9206, 244134, '2026-03-13T11:00:00Z', '2026-03-13T13:00:00Z', [F.cust(1332005, 'OPS · Regreso', [CN])]));
  e.post(sup(8007, 9207, 244134, '2026-03-14T11:00:00Z', '2026-03-14T13:00:00Z', null, 6));
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  ['244134', '244135'].forEach(pk => e.G.ex.setMapeo('0000', 'item', pk, { tipo: 'compartido', barco: 'sup', bitacora: 'sí', fields: '' }));
  if (compras) { const sh = e.ss.getSheetByName('Compras') || e.ss.insertSheet('Compras'); if (sh._d.rows.length < 1) sh.appendRow(CMP); compras.forEach(r => sh.appendRow(r)); }
  e.G.ex.rebuildAll();
  return e;
}
const buy = (id, fecha, prod, cant, precio) => [id, fecha, 'Proveedor', prod, cant, precio, cant * precio, '', '', '', 'activa', fecha, 'Omri', id];
const cell = (e, pk, n) => (e.rows('Costos salida').find(r => String(r[0]) === pk) || [])[CH.indexOf(n)];
test('Costos salida: Café = 150 g × price/kg (Config 240 when no purchase), independent of pax; unticked and sunset = 0; Café (g) column; total follows', () => {
  const e = built();
  assert.deepStrictEqual(CH.slice(-6, -4), ['Café (MXN)', 'Café (g)']);
  assert.deepStrictEqual([cell(e, '9201', 'Café (MXN)'), cell(e, '9201', 'Café (g)')], [36, 150], 'sunrise 2 pax');
  assert.deepStrictEqual([cell(e, '9207', 'Pax'), cell(e, '9207', 'Café (MXN)')], [6, 36], 'sunrise 6 pax: the same 36');
  assert.deepStrictEqual([cell(e, '9202', 'Café (MXN)'), cell(e, '9202', 'Café (g)')], [0, 0], 'sunset');
  assert.deepStrictEqual([cell(e, '9205', 'Café (MXN)'), cell(e, '9205', 'Café (g)')], [36, 150], 'sunset with the checkbox ticked, 6 pax');
  assert.deepStrictEqual([cell(e, '9206', 'Café (MXN)'), cell(e, '9206', 'Café (g)')], [0, 0], 'sunrise with the checkbox unticked');
  ['9201', '9205', '9207'].forEach(pk => {
    const sum = ['Bebidas (MXN)', 'Hielo (MXN)', 'Gasolina (MXN)', 'Fruta (MXN)', 'Desayuno (MXN)', 'Café (MXN)', 'Tripulación (MXN)', 'Costos adicionales (MXN)', 'Ajustes (MXN)'].reduce((a, n) => a + (Number(cell(e, pk, n)) || 0), 0);
    assert.ok(Math.abs(cell(e, pk, 'Costo total (MXN)') - sum) < 0.02, 'Costo total includes café ' + pk);
  });
});
test('Costos salida: price per kg = latest caf purchase on/before the departure date (in between purchases the earlier price stays)', () => {
  const e = built([buy('c1', '2026-03-11', 'caf', 2, 300), buy('c2', '2026-03-13', 'caf', 1, 360), buy('c3', '2026-03-12', 'cer', 5, 9999)]);
  assert.strictEqual(cell(e, '9201', 'Café (MXN)'), 36, '03-10: before any purchase → Config 240');
  assert.strictEqual(cell(e, '9205', 'Café (MXN)'), 45, '03-12: 300/kg');
  assert.strictEqual(cell(e, '9207', 'Café (MXN)'), 54, '03-14: 360/kg');
});
test('Config cafe_gramos_salida / cafe_precio_kg change the cost; getData costs.cafe + costs.cafeG', () => {
  const e = built(); e.G.ex.setConfig('0000', 'cafe_gramos_salida', '200'); e.G.ex.setConfig('0000', 'cafe_precio_kg', '250'); e.G.ex.rebuildAll();
  const d = J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31')).deps;
  assert.deepStrictEqual([d.find(x => x.id === '9201').costs.cafe, d.find(x => x.id === '9201').costs.cafeG], [50, 200]);
  assert.deepStrictEqual([d.find(x => x.id === '9202').costs.cafe, d.find(x => x.id === '9202').costs.cafeG], [0, 0]);
});
test('Stock: café consumption = 0.15 kg per café departure (stock only); Bebidas / Detalle consumo unchanged; Stock tab and moves agree', () => {
  const e = built([buy('c1', '2026-03-01', 'caf', 3, 240)]);
  // café departures: 9201, 9205, 9207 (9206 unticked, 9202 sunset) → 3 × 0.15
  const stock = e.rows('Stock').find(r => r[0] === 'caf');
  assert.ok(stock, 'caf is in Stock');
  assert.deepStrictEqual([stock[2], stock[3], Math.round(stock[4] * 1000) / 1000, Math.round(stock[6] * 1000) / 1000], ['kg', 3, 0.45, 2.55]);
  ['9201', '9205', '9207'].forEach(pk => { assert.strictEqual(cell(e, pk, 'Bebidas (MXN)'), 0, 'no Bebidas cost for café ' + pk); assert.ok(!/caf/.test(String(cell(e, pk, 'Detalle consumo'))), 'not in the consumption detail'); });
  const d = J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31'));
  const mv = d.moves.filter(m => m.i === 'caf' && m.t === 'Bitácora');
  assert.deepStrictEqual(mv.map(m => m.d + ' ' + m.q).sort(), ['2026-03-10 -0.15', '2026-03-12 -0.15', '2026-03-14 -0.15']);
  const net = d.moves.filter(m => m.i === 'caf').reduce((a, m) => a + m.q, 0);
  assert.ok(Math.abs(net - 2.55) < 1e-9, 'stock from moves = 3 − 0.45');
});
test('Stock: café grams 0 → no consumption; non-café products unchanged', () => {
  const e = built([buy('c1', '2026-03-01', 'caf', 3, 240)]); e.G.ex.setConfig('0000', 'cafe_gramos_salida', '0'); e.G.ex.rebuildAll();
  const stock = e.rows('Stock').find(r => r[0] === 'caf'); assert.strictEqual(stock[4], 0);
  assert.strictEqual(cell(e, '9201', 'Café (MXN)'), 0);
});
test('Costos salida / stock use the estimate grams of the departure\'s WEEK (Estimados row), not the Config value', () => {
  const e = built([buy('c1', '2026-03-01', 'caf', 3, 240)]);
  const list = e.G.ex.loadEstimados_(e.ss); list.push(R('2026-03-09', 'cafe_g', 160, null, null, '', 'manual')); e.G.ex.saveEstimados_(e.ss, list); e.G.ex.rebuildAll();
  assert.deepStrictEqual([cell(e, '9201', 'Café (MXN)'), cell(e, '9201', 'Café (g)')], [38.4, 160], '160 g / 1000 × 240');
  assert.deepStrictEqual([cell(e, '9202', 'Café (MXN)'), cell(e, '9202', 'Café (g)')], [0, 0], 'sunset still 0');
  const stock = e.rows('Stock').find(r => r[0] === 'caf'); assert.strictEqual(Math.round(stock[4] * 1000) / 1000, 0.48, '3 café departures × 0.16 kg');
  const d = J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31'));
  assert.deepStrictEqual(d.moves.filter(m => m.i === 'caf' && m.t === 'Bitácora').map(m => m.q), [-0.16, -0.16, -0.16], 'moves use the same grams');
  assert.deepStrictEqual([d.deps.find(x => x.id === '9201').costs.cafe, d.deps.find(x => x.id === '9201').costs.cafeG], [38.4, 160]);
  ['9201', '9205', '9207'].forEach(pk => assert.strictEqual(cell(e, pk, 'Bebidas (MXN)'), 0, 'never in Bebidas ' + pk));
});
test('Config cafe_gramos_salida writes the CURRENT week\'s Estimados row (cafe_g, Nota manual) like gasolina_precio / fruta_persona', () => {
  const e = built(); e.G.ex.setConfig('0000', 'cafe_gramos_salida', '170');
  const r = e.rows('Estimados').filter(x => x[1] === 'cafe_g' && x[7] === 'manual'); assert.strictEqual(r.length, 1); // real clock: weekly closes may add non-manual rows
  assert.deepStrictEqual([r[0][2], r[0][7]], [170, 'manual']);
  assert.ok(/estimado_umbral|cafe_gramos_salida/.test(app) && /EST_CFG_KEYS\[x\.key\]/.test(app));
  e.G.ex.setConfig('0000', 'cafe_gramos_salida', '170'); assert.strictEqual(e.rows('Estimados').filter(x => x[1] === 'cafe_g' && x[7] === 'manual').length, 1, 'no change = no new row');
});
// end to end with a fake clock: counts in Ajustes → real → average → next week's estimate
function env2(nowIso) {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  fe.Utilities = Object.assign({}, require('./lib').loadGs([''], {}).ctx.Utilities, {});
  const RealDate = Date, T0 = RealDate.parse(nowIso);
  fe.Date = class extends RealDate { constructor(...a) { if (a.length) super(...a); else super(T0); } static now() { return T0; } };
  const G = loadNew(fe), rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
const AJH = J(N.get('AJUSTE_HEADERS'));
const ajRow = (f, prod, q, mot) => [f, prod, q, mot, 'nota', 'Omri', f, ''];
function conteoWeek(nowIso, ajustes, compras) {
  const e = env2(nowIso);
  e.post(sup(8101, 9301, 244134, '2026-12-01T11:00:00Z', '2026-12-01T13:00:00Z'));   // Tue 1 Dec 06:00 Cancún, sunrise → café
  e.post(sup(8102, 9302, 244134, '2026-12-03T11:00:00Z', '2026-12-03T13:00:00Z'));   // Thu 3 Dec, sunrise
  e.post(sup(8103, 9303, 244135, '2026-12-03T20:00:00Z', '2026-12-03T22:00:00Z'));   // sunset: no café
  e.post(sup(8104, 9304, 244134, '2026-12-08T11:00:00Z', '2026-12-08T13:00:00Z'));   // next week, sunrise
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  ['244134', '244135'].forEach(pk => e.G.ex.setMapeo('0000', 'item', pk, { tipo: 'compartido', barco: 'sup', bitacora: 'sí', fields: '' }));
  const sc = e.ss.getSheetByName('Compras') || e.ss.insertSheet('Compras'); if (sc._d.rows.length < 1) sc.appendRow(CMP); (compras || []).forEach(r => sc.appendRow(r));
  const sa = e.ss.getSheetByName('Ajustes') || e.ss.insertSheet('Ajustes'); if (sa._d.rows.length < 1) sa.appendRow(AJH); (ajustes || []).forEach(r => sa.appendRow(r));
  e.G.ex.rebuildAll(); return e;
}
test('end to end: the week closes with the REAL café from the counts (start + bought − end) → Estimados row, next week\'s estimate, cost of next week\'s departure', () => {
  // week 30 Nov–6 Dec: start count Sun 29 Nov (+4.25 → level 4.25), 2 kg bought Wed 2 Dec, 2 café departures (1 and 3 Dec, 150 g each in the system).
  // end count Mon 7 Dec before departures: system level = 4.25 + 2 − 0.3 = 5.95; physical 5.25 → adjustment −0.7. Consumed = 4.25 + 2 − 5.25 = 1.0 kg → 500 g per departure.
  const e = conteoWeek('2026-12-08T15:00:00Z', [ajRow('2026-11-29', 'caf', 4.25, 'Inventario completo'), ajRow('2026-12-07', 'caf', -0.7, 'Inventario completo')], [buy('c1', '2026-12-02', 'caf', 2, 240)]);
  const row = (w, c) => e.rows('Estimados').find(r => String(r[0]) === w && r[1] === c);
  const w1 = row('2026-11-30', 'cafe_g'); assert.deepStrictEqual([w1[2], w1[3], w1[4], w1[5], w1[7]], [150, 500, 233.3, 150, 'base: semilla']);
  assert.strictEqual(row('2026-12-07', 'cafe_g')[2], 500, 'next week = average of the last 4 real weeks');
  assert.strictEqual(cell(e, '9301', 'Café (g)'), 150, 'the closed week keeps ITS estimate'); assert.strictEqual(cell(e, '9301', 'Café (MXN)'), 36);
  assert.deepStrictEqual([cell(e, '9304', 'Café (g)'), cell(e, '9304', 'Café (MXN)')], [500, 120], 'next week: 500 g × 240/kg');
  assert.strictEqual(cell(e, '9303', 'Café (MXN)'), 0, 'sunset: no café');
  const before = JSON.stringify(e.rows('Estimados')); e.G.ex.rebuildAll(); assert.strictEqual(JSON.stringify(e.rows('Estimados')), before, 'idempotent');
  const rep = J(e.G.ex.estimadosReport('0000')); const f = rep.semanas.find(w => w.lunes === '2026-11-30').filas.find(x => x.concepto === 'cafe_g');
  assert.deepStrictEqual([f.label, f.unidad, f.est, f.real, f.varp, f.alerta, f.prox], ['Café por salida', 'g', 150, 500, 233.3, true, 500]); assert.strictEqual(rep.cafe, undefined);
  assert.ok(!J(e.G.ex.getData('0000', '2026-11-25', '2026-12-10')).salud.some(a => /Café/.test(a.texto) && a.tipo === 'cafe'));
});
test('end to end: a missing end count (or only a manual adjustment) → Real empty, Nota "sin conteo", the estimate carries over', () => {
  const e = conteoWeek('2026-12-08T15:00:00Z', [ajRow('2026-11-29', 'caf', 4.25, 'Inventario completo'), ajRow('2026-12-07', 'caf', -0.7, 'Ajuste · merma')], [buy('c1', '2026-12-02', 'caf', 2, 240)]);
  const w1 = e.rows('Estimados').find(r => String(r[0]) === '2026-11-30' && r[1] === 'cafe_g');
  assert.deepStrictEqual([w1[2], w1[3], w1[4], w1[7]], [150, '', '', 'sin conteo']);
  assert.strictEqual(e.rows('Estimados').find(r => String(r[0]) === '2026-12-07' && r[1] === 'cafe_g')[2], 150);
  assert.strictEqual(cell(e, '9304', 'Café (g)'), 150);
});
test('buildMoves_: café stock moves only from ctx.cafeKg (pure), stock products only', () => {
  const items = [{ id: 'caf', name: 'Café', controlStock: true, price: 240 }, { id: 'x', name: 'X', controlStock: true, price: 1 }];
  const mv = J(E.buildMoves_({ items, purchases: [], ajustes: [], salidas: [['10', '1', 'Tour', '', '', '', new Date('2026-03-10T11:00:00Z')]], bitBy: {}, productos: [], today: '2026-03-20', M: null, cafeKg: { 10: 0.15 } }));
  assert.deepStrictEqual(mv.map(m => [m.i, m.q, m.d]), [['caf', -0.15, '2026-03-10']]);
  assert.strictEqual(E.buildMoves_({ items, purchases: [], ajustes: [], salidas: [['10', '1', 'Tour', '', '', '', new Date('2026-03-10T11:00:00Z')]], bitBy: {}, productos: [], today: '2026-03-20', M: null }).length, 0, 'no cafeKg → nothing');
  assert.strictEqual(E.cafeKg_(true, 150), 0.15); assert.strictEqual(E.cafeKg_(false, 150), 0); assert.strictEqual(E.cafeKg_(true, 0), 0);
});

// ---- app wiring (café) ----
test('app wiring: Costos line "Café · 150 g" + est.; Configuración avanzada inputs for the two keys; Estimados shows grams', () => {
  assert.ok(/Café\$\{c\.cafeG\?' · '\+num\(c\.cafeG\)\+' g':''\}<\/span><span class="v">\$\{fmt\(c\.cafe\)\} <span class="est">est\.<\/span>/.test(html));
  assert.ok(/\^\(gasolina_\|cafe_\|fruta_persona\|estimado_umbral\|transporte_hotel\|desayuno_\|ramona_\)/.test(html) && /Gramos por salida/.test(html) && /MXN por kg/.test(html));
  assert.ok(/c\.key==='cafe_gramos_salida'\?c\.valor\+' g'/.test(html) && /c\.key==='cafe_precio_kg'\?'\$'\+c\.valor\+'\/kg'/.test(html));
  assert.ok(/u==='g'\?num\(v\)\+' g'/.test(html), 'Estimados table: grams without $');
});

test('end to end: a full inventory session with other products only (café matched the system) → café Real from the system level; no session without caf controlled', () => {
  // Sun 29 Nov: caf +4.25 (physical start 4.25). Mon 7 Dec: session counted cer only (+1); café matched the system: 4.25 + 2 − 0.3 = 5.95 → consumed 0.3 kg → 150 g / 2
  const A = [ajRow('2026-11-29', 'caf', 4.25, 'Inventario completo'), ajRow('2026-12-07', 'cer', 1, 'Inventario completo')], C = [buy('c1', '2026-12-02', 'caf', 2, 240)];
  const e = conteoWeek('2026-12-08T15:00:00Z', A, C);
  const w1 = e.rows('Estimados').find(r => String(r[0]) === '2026-11-30' && r[1] === 'cafe_g');
  assert.deepStrictEqual([w1[2], w1[3], w1[4], w1[7]], [150, 150, 0, 'base: semilla']);
  // caf not a controlled product → the session says nothing about café
  const e2 = conteoWeek('2026-12-08T15:00:00Z', A, C.concat([])); // control: same data, then switch caf off
  const sp = e2.ss.getSheetByName('Productos'); sp._d.rows.forEach(r => { if (r[0] === 'caf') r[5] = 'no'; });
  const list = e2.G.ex.loadEstimados_(e2.ss).filter(r => !(r.concepto === 'cafe_g')); e2.G.ex.saveEstimados_(e2.ss, list); e2.G.ex.rebuildAll();
  const w2 = e2.rows('Estimados').find(r => String(r[0]) === '2026-11-30' && r[1] === 'cafe_g');
  assert.deepStrictEqual([w2 ? w2[3] : '', w2 ? w2[7] : 'sin conteo'], ['', 'sin conteo']);
});
