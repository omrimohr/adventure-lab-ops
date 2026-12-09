// Round 68: renta La Ramona + Santiago fuera de pax
const assert = require('assert'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
const sw = fs.readFileSync(path.join(__dirname, '..', 'docs', 'sw.js'), 'utf8');
const app = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'app.gs'), 'utf8');
const N = loadNew(), E = N.ex;
const CH = J(N.get('COSTO_HEADERS'));

test('ramonaRenta_: 300 × pax, minimum 1,200, maximum 2,500; 0 pax = 0 (no minimum)', () => {
  assert.strictEqual(E.ramonaRenta_(0, {}), 0);
  assert.strictEqual(E.ramonaRenta_(1, {}), 1200);
  assert.strictEqual(E.ramonaRenta_(4, {}), 1200);
  assert.strictEqual(E.ramonaRenta_(5, {}), 1500);
  assert.strictEqual(E.ramonaRenta_(8, {}), 2400);
  assert.strictEqual(E.ramonaRenta_(9, {}), 2500);
  assert.strictEqual(E.ramonaRenta_(30, {}), 2500);
  assert.strictEqual(E.ramonaRenta_(5, { ramona_persona: '400', ramona_min: '100', ramona_max: '1800' }), 1800);
  assert.strictEqual(E.ramonaRenta_(2, { ramona_persona: '400', ramona_min: '100', ramona_max: '1800' }), 800);
  assert.strictEqual(E.ramonaRenta_('x', {}), 0);
});

test('ramonaPax_: per-booking resources, Santiago excluded, fallback to the departure resources', () => {
  const R = '1:Barco techado _ La Ramona:1', B = '2:Catamarán _ Huracán:1';
  assert.deepStrictEqual(J(E.ramonaPax_([{ res: R, pax: 2, sg: false }, { res: R, pax: 3, sg: true }, { res: B, pax: 4, sg: false }], ['Barco techado _ La Ramona', 'Catamarán _ Huracán'])), { pax: 2, usa: true });
  assert.deepStrictEqual(J(E.ramonaPax_([{ res: R, pax: 1, sg: false }, { res: R, pax: 5, sg: false }], [])), { pax: 6, usa: true });
  assert.deepStrictEqual(J(E.ramonaPax_([{ res: R, pax: 3, sg: true }], ['La Ramona'])), { pax: 0, usa: true }, 'Santiago-only: uses the boat, our pax 0');
  // no booking carries resources, the departure does → all non-Santiago pax
  assert.deepStrictEqual(J(E.ramonaPax_([{ res: '', pax: 2, sg: false }, { res: '', pax: 3, sg: true }, { res: '', pax: 1, sg: false }], ['Barco techado _ La Ramona'])), { pax: 3, usa: true });
  // another boat only
  assert.deepStrictEqual(J(E.ramonaPax_([{ res: B, pax: 4, sg: false }], ['Catamarán _ Huracán'])), { pax: 0, usa: false });
  assert.deepStrictEqual(J(E.ramonaPax_([], [])), { pax: 0, usa: false });
});

test('ramonaPorSalida_: cutoff date, only the departures that use La Ramona, Santiago-only = 0', () => {
  const res = (pk, av, pax, rec, sg) => { const r = new Array(E.RES_HEADERS.length).fill(''); r[0] = pk; r[3] = 'sí'; r[6] = av; r[14] = pax; r[E.RES_REC] = rec; r[E.RES_SG] = sg || ''; return r; };
  const sal = (av, fecha, recs) => { const s = new Array(E.SAL_HEADERS.length).fill(''); s[0] = av; s[4] = fecha; s[6] = fecha + 'T09:00:00-05:00'; s[20] = recs || ''; return s; };
  const R = '1:La Ramona:1';
  const out = J(E.ramonaPorSalida_([res(1, 'a', 2, R), res(2, 'a', 4, R, 'sí'), res(3, 'b', 3, R, 'sí'), res(4, 'c', 5, R), res(5, 'd', 2, '9:Huracán:1')],
    [sal('a', '2026-12-05', R), sal('b', '2026-12-05', R), sal('c', '2026-11-30', R), sal('d', '2026-12-05', '9:Huracán:1')], {}));
  assert.deepStrictEqual(out, { a: { mxn: 1200, pax: 2 }, b: { mxn: 0, pax: 0 } });
  const out2 = J(E.ramonaPorSalida_([res(4, 'c', 5, R)], [sal('c', '2026-11-30', R)], { ramona_desde: '2026-11-01' }));
  assert.deepStrictEqual(out2, { c: { mxn: 1500, pax: 5 } });
});

test('config ramona_*: defaults, validation, labels, REBUILD_PENDING, input sheet', () => {
  const c = E.configFromRows_([]);
  assert.deepStrictEqual([c.ramona_persona, c.ramona_min, c.ramona_max, c.ramona_desde], ['300', '1200', '2500', '2026-12-01']);
  assert.deepStrictEqual(J(E.validateConfig_('ramona_persona', '350,5')), { key: 'ramona_persona', value: '350.5' });
  assert.deepStrictEqual(J(E.validateConfig_('ramona_min', '0')), { key: 'ramona_min', value: '0' });
  ['-1', 'abc', ''].forEach(v => ['ramona_persona', 'ramona_min', 'ramona_max'].forEach(k => assert.throws(() => E.validateConfig_(k, v), /inválido/)));
  assert.deepStrictEqual(J(E.validateConfig_('ramona_desde', '2026-12-10')), { key: 'ramona_desde', value: '2026-12-10' });
  assert.throws(() => E.validateConfig_('ramona_desde', '2026-13-40'), /inválida/);
  assert.ok(/ramona_persona: 'La Ramona: renta por persona', ramona_min: 'La Ramona: mínimo por salida', ramona_max: 'La Ramona: máximo por salida', ramona_desde: 'La Ramona: renta desde'/.test(app));
  assert.ok(/\/\^ramona_\/\.test\(x\.key\)\)\) setRebuildPending_/.test(app));
  assert.ok(/gasolina_\|cafe_\|fruta_persona\|estimado_umbral\|transporte_hotel\|desayuno_\|ramona_\)/.test(html) && /clave==='ramona_desde'/.test(html) && /MXN por salida/.test(html));
});

// ---------- end to end ----------
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), store = {};
  fe.CacheService = { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v) => { store[k] = String(v); }, remove: k => { delete store[k]; } }) };
  fe.Utilities = Object.assign({}, require('./lib').loadGs([''], {}).ctx.Utilities, {
    DigestAlgorithm: { SHA_256: 'SHA_256', SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (alg, s) => Array.from(crypto.createHash(alg === 'SHA_256' ? 'sha256' : 'sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)), getUuid: () => crypto.randomUUID() });
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
const SG = { name: 'Santiago Perez Grovas', shortname: 'santiagoperezgrovas-mxn', currency: 'MXN' };
const RAM = { pk: 1, resource: { pk: 777, name: 'Barco techado _ La Ramona', short_name: 'Ramona' }, use_count: 1 };
const HUR = { pk: 2, resource: { pk: 778, name: 'Catamarán _ Huracán', short_name: 'Hur' }, use_count: 1 };
function bk(pk, av, day, n, o) {
  o = o || {};
  const p = F.booking({ pk: pk, av: av, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: day + 'T15:00:00Z', end: day + 'T18:00:00Z', paid: 100000, invoice: 80000, status: o.status,
    customers: Array.from({ length: n }, () => F.cust(100, 'Adult')) });
  p.booking.resource_uses = o.res || [RAM];
  if (o.sg) { p.booking.affiliate_company = SG; p.booking.receipt_total = 0; p.booking.amount_paid = 0; p.booking.invoice_price = 0; } // round 69: Santiago = $0 booking
  return p;
}
function built() {
  const e = env();
  e.post(bk(1, 9801, '2026-12-05', 1)); e.post(bk(2, 9801, '2026-12-05', 2)); e.post(bk(3, 9801, '2026-12-05', 3, { sg: true })); // 3 own pax + 3 Santiago → 1,200 (minimum)
  e.post(bk(4, 9802, '2026-12-06', 6));                                      // 6 → 1,800
  e.post(bk(5, 9803, '2026-12-07', 10));                                     // 10 → 2,500 (maximum)
  e.post(bk(6, 9804, '2026-12-05', 4, { sg: true }));                        // Santiago-only (another time) → 0
  e.post(bk(7, 9805, '2026-11-30', 6));                                      // before ramona_desde → nothing
  e.post(bk(8, 9806, '2026-12-06', 2, { res: [HUR] }));                      // another boat
  e.post(bk(9, 9807, '2026-12-07', 5, { sg: false })); e.post(bk(10, 9807, '2026-12-07', 2, { res: [HUR] })); // mixed boats: only the Ramona booking counts (5)
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  return e;
}
test('end to end: Salidas pax exclude Santiago; Costos salida gets Renta La Ramona (MXN / pax) at the END, total follows; getData costs.ram', () => {
  const e = built(), by = pk => e.rows('Costos salida').find(r => String(r[0]) === pk), col = n => CH.indexOf(n);
  assert.deepStrictEqual(CH.slice(-2), ['Renta La Ramona (MXN)', 'Renta La Ramona (pax)']);
  const sal = pk => e.rows('Salidas').find(r => String(r[0]) === pk), H = J(N.get('SAL_HEADERS'));
  assert.strictEqual(sal('9801')[H.indexOf('Pax')], 3, "Santiago's 3 guests are not in pax"); assert.strictEqual(sal('9801')[H.indexOf('Unidades')], 3);
  assert.strictEqual(sal('9804')[H.indexOf('Pax')], 0);
  const ram = pk => [by(pk)[col('Renta La Ramona (MXN)')], by(pk)[col('Renta La Ramona (pax)')]];
  assert.deepStrictEqual(ram('9801'), [1200, 3]); assert.deepStrictEqual(ram('9802'), [1800, 6]); assert.deepStrictEqual(ram('9803'), [2500, 10]);
  assert.deepStrictEqual(ram('9804'), ['', ''], 'Santiago-only: no cost at all (round 69)');
  assert.deepStrictEqual(ram('9807'), [1500, 5]);
  assert.deepStrictEqual(ram('9806'), ['', ''], 'another boat'); assert.deepStrictEqual(ram('9805'), ['', ''], 'before the cutoff');
  const sum = pk => ['Bebidas (MXN)', 'Hielo (MXN)', 'Gasolina (MXN)', 'Fruta (MXN)', 'Desayuno (MXN)', 'Café (MXN)', 'Tripulación (MXN)', 'Costos adicionales (MXN)', 'Ajustes (MXN)', 'Transporte (MXN)', 'Renta La Ramona (MXN)'].reduce((a, n) => a + (Number(by(pk)[col(n)]) || 0), 0);
  ['9801', '9802', '9803', '9804', '9807'].forEach(pk => assert.ok(Math.abs(sum(pk) - Number(by(pk)[col('Costo total (MXN)')])) < 0.02, pk));
  const d = J(e.G.ex.getData('0000', '2026-11-28', '2026-12-10')), D = id => d.deps.find(x => x.id === id);
  assert.deepStrictEqual(D('9801').costs.ram, { mxn: 1200, pax: 3 }); assert.deepStrictEqual(D('9803').costs.ram, { mxn: 2500, pax: 10 });
  assert.strictEqual(D('9804').costs.ram, null); assert.strictEqual(D('9806').costs.ram, null);
  assert.strictEqual(D('9801').costs.tot, by('9801')[col('Costo total (MXN)')]);
  assert.strictEqual(D('9804').sg, true);
});
test('Config change (ramona_persona) changes the rental after the rebuild; Config date moves the cutoff', () => {
  const e = built();
  const r = J(e.G.ex.setConfig('0000', 'ramona_persona', '500'));
  assert.ok(r.ok !== false);
  e.G.ex.rebuildAll();
  const by = pk => e.rows('Costos salida').find(x => String(x[0]) === pk);
  assert.strictEqual(by('9802')[CH.indexOf('Renta La Ramona (MXN)')], 2500, '6 × 500 = 3000 → max 2500');
  assert.strictEqual(by('9801')[CH.indexOf('Renta La Ramona (MXN)')], 1500, '3 × 500');
});

// ---------- pax exclusion on the client / report ----------
test('weekly report: Santiago pax / Santiago-only departures are not tours; Ramona rental goes into the Renta de barco line; costs still count', () => {
  const dep = { id: '1', tipo: 'compartido', barco: 'catamaran', sg: false, gross: 3000, bookings: [{ pk: '1', gross: 3000, net: 1000, pax: 2, sg: false }, { pk: '2', gross: 0, net: 0, pax: 5, sg: true }], costs: { tot: 1700, ca: 0, ram: { mxn: 1200, pax: 2 }, ev: 500 }, crew: [] };
  const n = J(E.rptDepNums_(dep));
  assert.strictEqual(n.pax, 2); assert.strictEqual(n.tours, 1); assert.strictEqual(n.con.renta, 1200); assert.strictEqual(n.con.otros, 0);
  const only = J(E.rptDepNums_(Object.assign({}, dep, { sg: true, bookings: [{ pk: '2', gross: 0, net: 0, pax: 5, sg: true }], gross: 0, costs: { tot: 500, ev: 500 } })));
  assert.strictEqual(only.pax, 0); assert.strictEqual(only.tours, 0); assert.strictEqual(only.costo, 500, 'costs still included');
});
test('client: bkPax excludes Santiago in depPax / paxOf / dayCounts / ciSplit / dayCi; Santiago-only departures are not tours; Ramona line in Costos; versions', () => {
  assert.ok(/const bkPax=b=>b&&b\.sg\?0:/.test(html));
  assert.ok(/const depPax=d=>\(\{n:\(d\.bookings\|\|\[\]\)\.reduce\(\(a,b\)=>a\+bkPax\(b\),0\)/.test(html));
  assert.ok(/const paxOf=d=>d\.bookings\.reduce\(\(a,b\)=>a\+bkPax\(b\),0\)/.test(html));
  assert.ok(/if\(!bk\.length\|\|isPase\(d\)\|\|d\.sg\)return;const c=isRenta\(d\)/.test(html));
  assert.ok(/if\(!c\|\|!c\.n\|\|b\.sg\)return;/.test(html) && /if\(isPase\(d\)\|\|isCanc\(d\)\|\|d\.sg\)return;/.test(html) && /if\(!c\|\|!c\.n\|\|d\.sg\)return;/.test(html));
  assert.ok(/hasBk\(d\)&&!d\.sg\),c=dayCounts\(act\)/.test(html));
  assert.ok(/\$\{rbRows\(d\)\}\$\{ramRow\(c\)\}\$\{cAj\}/.test(html) && /La Ramona · \$\{personasTxt\(c\.ram\.pax\)\}/.test(html));
  assert.ok(/const APP_VER='v\d+'/.test(html)); assert.ok(/const CACHE = 'al-ops-v\d+'/.test(sw));
  assert.ok(Number(E.BITACORA_RULE_V) >= 27);
});
test('client pure: day summary counts exclude Santiago guests and Santiago-only departures (evaluated from index.html)', () => {
  const src = html.match(/const bkPax=[^\n]*\n/)[0] + html.match(/const depPax=[^\n]*\n/)[0];
  const ctx = {}; new Function('ctx', src + 'ctx.bkPax=bkPax;ctx.depPax=depPax;')(ctx);
  assert.strictEqual(ctx.bkPax({ pax: 3, sg: true }), 0); assert.strictEqual(ctx.bkPax({ pax: 3 }), 3);
  assert.strictEqual(ctx.depPax({ bookings: [{ pax: 2 }, { pax: 4, sg: true }] }).n, 2);
});
