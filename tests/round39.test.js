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
const dp = (id, time, end, o) => Object.assign({ id: id, date: '2026-12-02', time: time, end: '2026-12-02 ' + end, tipo: 'compartido', bookings: [], cn: null }, o || {});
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

// ---- cafeCiclos_ ----
const dates = (from, n) => Array.from({ length: n }, (_, i) => ({ fecha: new Date(Date.parse(from + 'T12:00:00Z') + i * 86400000).toISOString().slice(0, 10) }));
test('cafeCiclos_: consecutive purchases, irregular gaps, g/salida = kg·1000 ÷ departures in [P_i, P_i+1), Δ% vs configured, alert over threshold; last cycle open', () => {
  const compras = [{ fecha: '2026-01-01', cant: 3 }, { fecha: '2026-02-15', cant: 3 }, { fecha: '2026-04-01', cant: 2 }];
  const deps = dates('2026-01-01', 20).concat(dates('2026-02-15', 15), dates('2026-04-01', 5));
  const r = J(E.cafeCiclos_(compras, deps, 150, 5));
  assert.deepStrictEqual([r.gramos, r.umbral], [150, 5]);
  assert.deepStrictEqual(r.ciclos.map(c => [c.fecha, c.hasta, c.kg, c.salidas, c.g, c.varp, c.alerta, c.abierto]), [
    ['2026-01-01', '2026-02-15', 3, 20, 150, 0, false, false],
    ['2026-02-15', '2026-04-01', 3, 15, 200, 33.3, true, false],
    ['2026-04-01', '', 2, 5, 400, 166.7, false, true]], 'the open cycle never alerts');
});
test('cafeCiclos_: edge cases (same-day purchases added, cycle without departures, one purchase, none, departures before the first purchase ignored, threshold)', () => {
  const r1 = J(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 1 }, { fecha: '2026-03-01', cant: 1 }, { fecha: '2026-03-10', cant: 1 }], dates('2026-03-01', 9), 150, 5));
  assert.deepStrictEqual([r1.ciclos.length, r1.ciclos[0].kg, r1.ciclos[0].salidas], [2, 2, 9], 'two purchases the same day = one of 2 kg');
  const r2 = J(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 1 }, { fecha: '2026-03-10', cant: 1 }], [], 150, 5));
  assert.deepStrictEqual([r2.ciclos[0].g, r2.ciclos[0].varp, r2.ciclos[0].alerta], [null, null, false], 'no departures → no g, no alert');
  const r3 = J(E.cafeCiclos_([{ fecha: '2026-03-05', cant: 1.5 }], dates('2026-03-01', 20), 150, 5));
  assert.deepStrictEqual(r3.ciclos.map(c => [c.salidas, c.abierto]), [[16, true]], 'only departures from the purchase date on');
  assert.deepStrictEqual(J(E.cafeCiclos_([], dates('2026-03-01', 3), 150, 5)).ciclos, []);
  assert.strictEqual(J(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 3 }, { fecha: '2026-04-01', cant: 1 }], dates('2026-03-01', 20), 150, 5)).ciclos[0].alerta, false, '150 g exactly');
  assert.strictEqual(J(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 3.3 }, { fecha: '2026-04-01', cant: 1 }], dates('2026-03-01', 20), 150, 5)).ciclos[0].alerta, true, '165 g = +10%');
  assert.strictEqual(J(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 3.3 }, { fecha: '2026-04-01', cant: 1 }], dates('2026-03-01', 20), 150, 10)).ciclos[0].alerta, false, '+10% is not over a 10% threshold');
  assert.strictEqual(J(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 3.3 }, { fecha: '2026-04-01', cant: 1 }], dates('2026-03-01', 20), 150, 5)).ciclos[0].g, 165);
  assert.strictEqual(J(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 3.3 }], [], 0, 5)).gramos, 150, 'invalid grams → default');
});
test('cafeAvisos_: closed cycles over the threshold closed in the last 60 days → admin warning "Café: 185 g por salida (+23% vs 150 g)"', () => {
  const compras = [{ fecha: '2026-01-01', cant: 3 }, { fecha: '2026-02-15', cant: 3 }, { fecha: '2026-04-01', cant: 2 }];
  const deps = dates('2026-01-01', 20).concat(dates('2026-02-15', 15), dates('2026-04-01', 5));
  const a = J(E.cafeAvisos_(E.cafeCiclos_(compras, deps, 150, 5), '2026-04-10'));
  assert.deepStrictEqual(a.map(x => x.texto), ['Café: 200 g por salida (+33% vs 150 g)']);
  assert.deepStrictEqual([a[0].rol, a[0].tipo, a[0].nivel], ['admin', 'cafe', 'warn']);
  assert.strictEqual(E.cafeAvisos_(E.cafeCiclos_(compras, deps, 150, 5), '2026-07-01').length, 0, 'closed more than 60 days ago');
  const b = J(E.cafeAvisos_(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 3.7 }, { fecha: '2026-04-01', cant: 1 }], dates('2026-03-01', 20), 150, 5), '2026-04-05'));
  assert.deepStrictEqual(b.map(x => x.texto), ['Café: 185 g por salida (+23% vs 150 g)']);
  const c = J(E.cafeAvisos_(E.cafeCiclos_([{ fecha: '2026-03-01', cant: 2.4 }, { fecha: '2026-04-01', cant: 1 }], dates('2026-03-01', 20), 150, 5), '2026-04-05'));
  assert.deepStrictEqual(c.map(x => x.texto), ['Café: 120 g por salida (−20% vs 150 g)']);
  assert.ok(/estAvisos_\(loadEstimados_\(ss\), readConfig_\(ss\)\.estimado_umbral, today\)\)\.concat\(cafeAvisos_\(cafeCiclosFrom_\(ss, readConfig_\(ss\)\), today\)\)/.test(app), 'bell (admin only via rol)');
});

// ---- weekly close no longer includes café ----
test('Estimados: café (cafe_persona) is no longer a weekly concepto; old rows stay in the tab but are ignored everywhere', () => {
  assert.ok(E.EST_CONCEPTOS.every(c => c[0] !== 'cafe_persona') && !E.EST_CFG_KEYS.cafe_persona);
  assert.strictEqual(J(E.estSeed_({ cafe_persona: '15' })).cafe_persona, undefined);
  const SEED = J(E.estSeed_({}));
  const res = E.cierreSemana_({ lunes: '2026-11-30', rows: [{ semana: '2026-11-30', concepto: 'cafe_persona', est: 15, real: 14, varp: -6.7, prom: 15, calc: '2026-12-07 06:00', nota: '' }], seed: SEED, umbral: 5, cut: '2026-12-01', ahora: '2026-12-07 06:00',
    deps: [], cargas: [], compras: [{ fecha: '2026-12-01', id: 'caf', cant: 2, precio: 240, total: 480 }] });
  assert.strictEqual(res.real.cafe_persona, undefined);
  assert.ok(res.rows.some(r => r.concepto === 'cafe_persona'), 'existing rows are kept');
  assert.strictEqual(E.estAvisos_(res.rows, 5, '2026-12-09').filter(x => /cafe|Café/.test(x.texto)).length, 0);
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
  assert.deepStrictEqual(CH.slice(-2), ['Café (MXN)', 'Café (g)']);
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
test('cafeCiclosFrom_ / estimadosReport: purchase cycles from Compras + Costos salida; report carries cafe', () => {
  const e = built([buy('c1', '2026-03-01', 'caf', 1, 240), buy('c2', '2026-03-13', 'caf', 1, 240)]);
  const r = J(e.G.ex.cafeCiclosFrom_(e.ss, { cafe_gramos_salida: '150', estimado_umbral: '5' }));
  // café departures: 03-10, 03-12 (before 03-13) → cycle 1 = 1000/2 = 500 g; open cycle from 03-13: 03-14 → 1 departure
  assert.deepStrictEqual(r.ciclos.map(c => [c.fecha, c.salidas, c.g, c.alerta, c.abierto]), [['2026-03-01', 2, 500, true, false], ['2026-03-13', 1, 1000, false, true]]);
  assert.ok(/rep\.cafe = cafeCiclosFrom_\(ss, cfg\)/.test(app));
  assert.deepStrictEqual(J(e.G.ex.cafeCiclosFrom_(built().ss, { cafe_gramos_salida: '150', estimado_umbral: '5' }).ciclos), [], 'no purchases');
});
test('buildMoves_: café stock moves only from ctx.cafeKg (pure), stock products only', () => {
  const items = [{ id: 'caf', name: 'Café', controlStock: true, price: 240 }, { id: 'x', name: 'X', controlStock: true, price: 1 }];
  const mv = J(E.buildMoves_({ items, purchases: [], ajustes: [], salidas: [['10', '1', 'Tour', '', '', '', new Date('2026-03-10T11:00:00Z')]], bitBy: {}, productos: [], today: '2026-03-20', M: null, cafeKg: { 10: 0.15 } }));
  assert.deepStrictEqual(mv.map(m => [m.i, m.q, m.d]), [['caf', -0.15, '2026-03-10']]);
  assert.strictEqual(E.buildMoves_({ items, purchases: [], ajustes: [], salidas: [['10', '1', 'Tour', '', '', '', new Date('2026-03-10T11:00:00Z')]], bitBy: {}, productos: [], today: '2026-03-20', M: null }).length, 0, 'no cafeKg → nothing');
  assert.strictEqual(E.cafeKg_(true, 150), 0.15); assert.strictEqual(E.cafeKg_(false, 150), 0); assert.strictEqual(E.cafeKg_(true, 0), 0);
});

// ---- app wiring (café) ----
test('app wiring: Costos line "Café · 150 g" + est.; Configuración avanzada inputs for the two keys; Estimados café section', () => {
  assert.ok(/Café\$\{c\.cafeG\?' · '\+num\(c\.cafeG\)\+' g':''\}<\/span><span class="v">\$\{fmt\(c\.cafe\)\} <span class="est">est\.<\/span>/.test(html));
  assert.ok(/\^\(gasolina_\|cafe_\|fruta_persona\|estimado_umbral\)/.test(html) && /Gramos por salida/.test(html) && /MXN por kg/.test(html));
  assert.ok(/c\.key==='cafe_gramos_salida'\?c\.valor\+' g'/.test(html) && /c\.key==='cafe_precio_kg'\?'\$'\+c\.valor\+'\/kg'/.test(html));
  assert.ok(/h\+=cafeCiclosHtml\(d\.cafe\)/.test(html) && /Café \(por compra\)/.test(html) && />g\/salida</.test(html) && />Salidas</.test(html));
});
