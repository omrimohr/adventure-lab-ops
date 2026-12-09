// Round 49: ground transport per hotel per day (Checkbox Transfer 1984206), affiliate type (billing / referral), Más › Gasolina cargas from the bitácora.
const assert = require('assert'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const N = loadNew(), E = N.ex;

test('versions: APP_VER = CACHE >= v45; BITACORA_RULE_V >= 22 (history recalculated once)', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 45);
  assert.ok(Number(E.BITACORA_RULE_V) >= 22 && E.bitacoraRuleStale_('21'));
});

// ---------- PART A: transport ----------
const bk = (pk, av, fecha, inicio, afiliado) => ({ pk: String(pk), av: String(av), fecha: fecha, inicio: inicio, afiliado: afiliado || '' });
test('transporteAsignar_: per hotel per day, on the earliest departure of the day', () => {
  const T = (o, t) => J(E.transporteAsignar_(o, t === undefined ? 80 : t));
  // same affiliate, 3 bookings, same departure = 80
  assert.deepStrictEqual(T([bk(1, 10, '2026-12-01', '2026-12-01T11:00:00Z', 'Hotel Uno'), bk(2, 10, '2026-12-01', '2026-12-01T11:00:00Z', 'Hotel Uno'), bk(3, 10, '2026-12-01', '2026-12-01T11:00:00Z', 'hotel  uno')]), { 10: { mxn: 80, hoteles: 1 } });
  // same affiliate, two departures same day = 80 on the first (even when listed later)
  assert.deepStrictEqual(T([bk(1, 20, '2026-12-01', '2026-12-01T20:00:00Z', 'Hotel Uno'), bk(2, 10, '2026-12-01', '2026-12-01T11:00:00Z', 'Hotel Uno')]), { 10: { mxn: 80, hoteles: 1 } });
  // two affiliates = 160 (same departure: one entry with 2 hotels)
  assert.deepStrictEqual(T([bk(1, 10, '2026-12-01', '2026-12-01T11:00:00Z', 'Hotel Uno'), bk(2, 10, '2026-12-01', '2026-12-01T11:00:00Z', 'Hotel Dos')]), { 10: { mxn: 160, hoteles: 2 } });
  // two direct bookings = 160 (each its own hotel)
  assert.deepStrictEqual(T([bk(1, 10, '2026-12-01', 'x', ''), bk(2, 10, '2026-12-01', 'x', '')]), { 10: { mxn: 160, hoteles: 2 } });
  // different days are separate
  assert.deepStrictEqual(T([bk(1, 10, '2026-12-01', '2026-12-01T11:00:00Z', 'Hotel Uno'), bk(2, 30, '2026-12-02', '2026-12-02T11:00:00Z', 'Hotel Uno')]), { 10: { mxn: 80, hoteles: 1 }, 30: { mxn: 80, hoteles: 1 } });
  // each hotel goes to its own earliest departure
  assert.deepStrictEqual(T([bk(1, 10, '2026-12-01', '2026-12-01T11:00:00Z', 'A'), bk(2, 20, '2026-12-01', '2026-12-01T20:00:00Z', 'A'), bk(3, 20, '2026-12-01', '2026-12-01T20:00:00Z', 'B')]), { 10: { mxn: 80, hoteles: 1 }, 20: { mxn: 80, hoteles: 1 } });
  // tie on start time → lower availability pk; custom rate; empty
  assert.deepStrictEqual(T([bk(1, 20, '2026-12-01', '2026-12-01T11:00:00Z', 'A'), bk(2, 9, '2026-12-01', '2026-12-01T11:00:00Z', 'A')], 100), { 9: { mxn: 100, hoteles: 1 } });
  assert.deepStrictEqual(T([]), {});
});
test('transporteBookings_: only active (Cuenta sí), non-OPS, ticked bookings; cancelled and unticked ignored', () => {
  const r = (pk, cuenta, ops, tr) => { const x = new Array(E.RES_HEADERS.length).fill(''); x[0] = pk; x[3] = cuenta; x[6] = 77; x[9] = '2026-12-01'; x[11] = '2026-12-01T11:00:00Z'; x[13] = ops; x[18] = 'Hotel Uno'; x[E.RES_TR] = tr; return x; };
  const b = E.transporteBookings_([r(1, 'sí', '', 'sí'), r(2, 'no', '', 'sí'), r(3, 'sí', 'Salida', 'sí'), r(4, 'sí', '', '')]);
  assert.deepStrictEqual(J(b.map(x => x.pk)), ['1']);
  assert.strictEqual(E.RES_HEADERS[E.RES_TR], 'Transporte (hotel)'); assert.ok(E.RES_HEADERS.length >= E.RES_TR + 1);
  assert.strictEqual(E.COSTO_HEADERS[E.COSTO_HEADERS.length - 4], 'Transporte (MXN)');
});
test('cfvTicked_ / Uso transporte / name rule (conservative)', () => {
  [true, 'true', 'Yes', 'sí', 'checked', 'x', '1', 2].forEach(v => assert.strictEqual(E.cfvTicked_({ value: v }), true, String(v)));
  [false, 'false', 'No', '', 0, '0', null, undefined].forEach(v => assert.strictEqual(E.cfvTicked_({ value: v }), false, String(v)));
  assert.strictEqual(E.cfvTicked_({ value: 'x', display_value: 'Yes' }), true);
  assert.ok(E.USOS_CF.indexOf('transporte') >= 0);
  assert.strictEqual(J(E.validateMapeo_('campo', { uso: 'transporte', prod: '' }, {})).uso, 'transporte');
  const g = n => E.fieldUso_ ? E.fieldUso_(null, { custom_field: { pk: 1, name: n } }).uso : '';
  const G = N.get('guessFieldUso_'); const gu = n => J(G(n, '9', {})).uso;
  assert.strictEqual(gu('Checkbox Transfer'), 'transporte'); assert.strictEqual(gu('Transporte al hotel'), 'transporte'); assert.strictEqual(gu('Pick up terrestre'), 'transporte');
  assert.strictEqual(gu('Pick up por agua'), 'ignorar'); assert.strictEqual(gu('Notas'), 'ignorar');
  assert.strictEqual(gu('Traslado ida') === 'ignorar' || gu('Traslado ida') === 'transporte', true);
  assert.deepStrictEqual(J(E.planTransporteCampo_([['1', 'x', 'ignorar'], ['1984206', 'Checkbox Transfer', 'ignorar']])), { found: true, change: true, row: 3 });
  assert.strictEqual(E.planTransporteCampo_([['1984206', 'T', 'personas']]).change, false);
  assert.strictEqual(E.planTransporteCampo_([['5', 'x', 'ignorar']]).found, false);
});
test('config transporte_hotel: default 80, number >= 0, label, wiring in the app', () => {
  assert.strictEqual(E.configFromRows_([]).transporte_hotel, '80');
  assert.deepStrictEqual(J(E.validateConfig_('transporte_hotel', '95,5')), { key: 'transporte_hotel', value: '95.5' });
  assert.deepStrictEqual(J(E.validateConfig_('transporte_hotel', '0')), { key: 'transporte_hotel', value: '0' });
  ['-1', 'abc', ''].forEach(v => assert.throws(() => E.validateConfig_('transporte_hotel', v), /inválido/));
  assert.ok(/transporte_hotel: 'Transporte por hotel'/.test(app));
  assert.ok(/\^\(gasolina_\|cafe_\|fruta_persona\|estimado_umbral\|transporte_hotel\|desayuno_\|ramona_\)/.test(html) && /\['transporte','Transporte'\]/.test(html));
  assert.ok(/Transporte · \$\{c\.tr\.n\}/.test(html));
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
const CH = J(N.get('COSTO_HEADERS'));
const TR = F.cfv(1984206, 'Checkbox Transfer', 'true'), NO = F.cfv(1984206, 'Checkbox Transfer', 'false');
function tbk(pk, av, start, aff, o) {
  o = o || {};
  const p = F.booking({ pk: pk, av: av, item: 244134, itemName: 'Sunrise Paddleboard Tour', start: start, end: start.replace('11:', '13:').replace('12:', '14:'), paid: 50000, invoice: 40000, status: o.status,
    customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')], cfs: [o.no ? NO : TR] });
  if (aff) p.booking.affiliate_company = { name: aff, pk: 1 };
  return p;
}
function built() {
  const e = env();
  e.post(tbk(8101, 9301, '2026-03-10T11:00:00Z', 'Hotel Uno'));
  e.post(tbk(8102, 9301, '2026-03-10T11:00:00Z', 'Hotel Uno'));
  e.post(tbk(8103, 9302, '2026-03-10T20:00:00Z', 'Hotel Uno'));          // same hotel, later departure same day → no extra cost
  e.post(tbk(8104, 9302, '2026-03-10T20:00:00Z', 'Hotel Dos'));          // second hotel → 80 on 9302
  e.post(tbk(8105, 9302, '2026-03-10T20:00:00Z', ''));                   // ticked direct booking = its own hotel → 80 on 9302
  e.post(tbk(8106, 9302, '2026-03-10T20:00:00Z', 'Hotel Tres', { no: true })); // unticked
  e.post(tbk(8107, 9303, '2026-03-10T21:00:00Z', 'Hotel Cuatro', { status: 'cancelled' })); // cancelled
  e.post(tbk(8108, 9304, '2026-03-11T11:00:00Z', 'Hotel Uno'));          // next day: separate
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  return e;
}
test('end to end: Campos guess = transporte, Reservas column, Costos salida Transporte (MXN) per hotel per day, total follows, getData costs.tr', () => {
  const e = built(), by = pk => e.rows('Costos salida').find(r => String(r[0]) === pk), col = n => CH.indexOf(n);
  assert.strictEqual(e.rows('Campos').find(r => String(r[0]) === '1984206')[2], 'transporte');
  const rv = e.rows('Reservas'), rr = pk => rv.find(r => String(r[0]) === pk);
  assert.strictEqual(rr('8101')[E.RES_TR], 'sí'); assert.strictEqual(rr('8106')[E.RES_TR], ''); assert.strictEqual(rr('8107')[E.RES_TR], '');
  assert.strictEqual(by('9301')[col('Transporte (MXN)')], 80);
  assert.strictEqual(by('9302')[col('Transporte (MXN)')], 160);
  assert.strictEqual(by('9304')[col('Transporte (MXN)')], 80);
  const sum = pk => ['Bebidas (MXN)', 'Hielo (MXN)', 'Gasolina (MXN)', 'Fruta (MXN)', 'Desayuno (MXN)', 'Café (MXN)', 'Tripulación (MXN)', 'Costos adicionales (MXN)', 'Ajustes (MXN)', 'Transporte (MXN)'].reduce((a, n) => a + (Number(by(pk)[col(n)]) || 0), 0);
  ['9301', '9302'].forEach(pk => assert.ok(Math.abs(by(pk)[col('Costo total (MXN)')] - sum(pk)) < 0.02, 'Costo total includes transport ' + pk));
  const d = J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31')).deps;
  assert.deepStrictEqual(d.find(x => x.id === '9301').costs.tr, { mxn: 80, n: 1 });
  assert.deepStrictEqual(d.find(x => x.id === '9302').costs.tr, { mxn: 160, n: 2 });
  e.G.ex.setConfig('0000', 'transporte_hotel', '100'); e.G.ex.rebuildAll();
  assert.strictEqual(e.rows('Costos salida').find(r => String(r[0]) === '9302')[col('Transporte (MXN)')], 200);
});
test('migration MIG_R49_TR: ignorar → transporte only; waits when the row is missing; never touches another Uso', () => {
  const e = env(); e.post(tbk(8201, 9310, '2026-03-10T11:00:00Z', 'Hotel Uno')); e.G.ex.ensureMapeos_(e.ss);
  const sh = e.ss.getSheetByName('Campos'), i = sh._d.rows.findIndex(r => String(r[0]) === '1984206');
  sh._d.rows[i][2] = 'ignorar'; delete e.fe.props.MIG_R49_TR;
  const r = J(e.G.ex.migrateTransporteCampo20261204_(e.ss));
  assert.strictEqual(r.changed, true); assert.strictEqual(sh._d.rows[i][2], 'transporte'); assert.ok(/Round 49/.test(sh._d.rows[i][8])); assert.strictEqual(e.fe.props.REBUILD_PENDING, '1'); assert.strictEqual(e.fe.props.MIG_R49_TR, '1');
  assert.strictEqual(J(e.G.ex.migrateTransporteCampo20261204_(e.ss)).skipped, true);
  const e2 = env(); e2.post(tbk(8202, 9311, '2026-03-10T11:00:00Z', 'Hotel Uno')); e2.G.ex.ensureMapeos_(e2.ss);
  const sh2 = e2.ss.getSheetByName('Campos'), j = sh2._d.rows.findIndex(r => String(r[0]) === '1984206'); sh2._d.rows[j][2] = 'personas'; delete e2.fe.props.MIG_R49_TR;
  e2.G.ex.migrateTransporteCampo20261204_(e2.ss); assert.strictEqual(sh2._d.rows[j][2], 'personas', 'another Uso is never changed');
  const e3 = env(); const r3 = J(e3.G.ex.migrateTransporteCampo20261204_(e3.ss)); assert.strictEqual(r3.found, false); assert.strictEqual(e3.fe.props.MIG_R49_TR, undefined, 'retries later');
  assert.ok(/migrateTransporteCampo20261204_\(ss\)/.test(code.slice(code.indexOf('function rebuildPrep_'))), 'run from rebuildPrep_');
});

// ---------- PART B: affiliate type ----------
const bkg = (aff, o) => { const b = { pk: 1, status: 'booked', amount_paid: 100000, invoice_price: 70000, receipt_total: 100000, payments: [] }; if (aff) b.affiliate_company = { name: aff }; return Object.assign(b, o || {}); };
test('netEstimate_: billing (default) unchanged everywhere; referral = amount_paid minus refunds; direct unchanged', () => {
  const M = { afil: { 'hotel uno': { tipo: 'referral' }, 'hotel dos': { tipo: 'billing' } } };
  assert.strictEqual(E.netEstimate_(bkg('Hotel Uno')), 700); assert.strictEqual(E.netEstimate_(bkg('Hotel Uno'), null), 700, 'no M → billing');
  assert.strictEqual(E.netEstimate_(bkg('Hotel Dos'), M), 700); assert.strictEqual(E.netEstimate_(bkg('Otro'), M), 700, 'unknown affiliate = billing');
  assert.strictEqual(E.netEstimate_(bkg(''), M), 1000); assert.strictEqual(E.netEstimate_(bkg('', { invoice_price: 0 }), M), 1000);
  assert.strictEqual(E.netEstimate_(bkg('Hotel Uno'), M), 1000, 'referral: the guest paid us');
  assert.strictEqual(E.netEstimate_(bkg('HOTEL  uno!'), M), 1000, 'name normalised');
  const withRefund = bkg('Hotel Uno', { payments: [{ amount: -20000, type: 'refund' }] });
  const ref = E.reembolsadoTotal_(withRefund); if (ref !== '' && Number(ref) > 0) assert.strictEqual(E.netEstimate_(withRefund, M), 1000 - Number(ref));
  // cancelled: kept stays kept for referral, billing keeps the invoice cap
  assert.strictEqual(E.cancelNetEstimate_(bkg('Hotel Uno'), 400, M), 400); assert.strictEqual(E.cancelNetEstimate_(bkg('Hotel Dos'), 400, M), 400);
  assert.strictEqual(E.cancelNetEstimate_(bkg('Hotel Dos'), 1000, M), 700); assert.strictEqual(E.cancelNetEstimate_(bkg('Hotel Uno'), 1000, M), 1000);
  // Comercial report still wins
  assert.deepStrictEqual(J(E.incomeCells_(Object.assign(bkg('Hotel Uno'), { pk: 5 }), 'booked', '', { 5: 123 }, M)), [123, '']);
  assert.deepStrictEqual(J(E.incomeCells_(bkg('Hotel Uno'), 'booked', '', {}, M)), [1000, 'estimado']);
});
test('Afiliados: names observed → rows appended once (default billing), never overwritten; mapeosFromRows_ reads them', () => {
  const acc = E.observeNames_(null, bkg('Hotel Uno').pk ? { affiliate_company: { name: 'Hotel Uno' }, availability: {} } : {}, '2026-03-10T10:00:00Z');
  E.observeNames_(acc, { affiliate_company: { name: ' hotel  UNO ' }, availability: {} }, '2026-03-09T10:00:00Z');
  assert.deepStrictEqual(Object.keys(J(acc.afil)), ['hotel uno']);
  const n = J(E.afilNuevos_([], acc.afil)); assert.strictEqual(n.length, 1); assert.deepStrictEqual([n[0][0], n[0][1], n[0][2], n[0][4]], ['hotel uno', 'Hotel Uno', 'billing', '']);
  assert.deepStrictEqual(E.afilNuevos_(['hotel uno'], acc.afil), []);
  assert.strictEqual(J(E.observeNames_(null, { availability: {} }, 0)).afil, undefined, 'no affiliate → no key (older shape intact)');
  const M = E.mapeosFromRows_([], [], [], [], [['hotel uno', 'Hotel Uno', 'referral', '', ''], ['x', 'X', 'weird', '', '']]);
  assert.strictEqual(M.afil['hotel uno'].tipo, 'referral'); assert.strictEqual(M.afil.x.tipo, 'billing');
  assert.deepStrictEqual(J(E.AFIL_HEADERS), ['Clave', 'Nombre', 'Tipo', 'Visto primero', 'Notas']);
});
test('end to end: webhook seeds Afiliados; referral changes the estimate in Reservas / Salidas after the rebuild; billing stays the invoice', () => {
  const e = env(); e.G.ex.ensureMapeos_(e.ss);
  e.post(tbk(8301, 9320, '2026-03-10T11:00:00Z', 'Hotel Uno')); e.post(tbk(8302, 9321, '2026-03-10T20:00:00Z', 'Hotel Dos')); e.post(tbk(8303, 9322, '2026-03-11T11:00:00Z', ''));
  const af = e.rows('Afiliados'); assert.deepStrictEqual(af.map(r => [r[0], r[2]]).sort(), [['hotel dos', 'billing'], ['hotel uno', 'billing']]);
  e.post(tbk(8304, 9320, '2026-03-10T11:00:00Z', 'Hotel Uno')); assert.strictEqual(e.rows('Afiliados').length, 2, 'not duplicated');
  const net = pk => Number(e.rows('Reservas').find(r => String(r[0]) === pk)[30]);
  assert.deepStrictEqual([net('8301'), net('8302'), net('8303')], [400, 400, 500], 'billing = invoice; direct = paid');
  const e2 = e, unlock = () => J(e2.G.ex.cfgAvUnlock('0000', '123456', '123456')).token, t = unlock();
  const r = J(e2.G.ex.setConfigAvanzada('0000', t, 'afiliados', 'hotel uno', 'tipo', 'referral'));
  assert.deepStrictEqual([r.ok, r.changed, r.rebuildPending], [true, true, true]);
  assert.strictEqual(J(e2.G.ex.setConfigAvanzada('0000', t, 'afiliados', 'hotel uno', 'tipo', 'referral')).changed, false);
  assert.throws(() => e2.G.ex.setConfigAvanzada('0000', t, 'afiliados', 'hotel uno', 'tipo', 'otro'), /Tipo inválido/);
  assert.throws(() => e2.G.ex.setConfigAvanzada('0000', t, 'afiliados', 'nadie', 'tipo', 'billing'), /No encontré/);
  assert.throws(() => e2.G.ex.setConfigAvanzada('0000', t, 'afiliados', 'hotel uno', 'estado', 'OK'), /Campo inválido/);
  e2.G.ex.rebuildAll();
  assert.deepStrictEqual([net('8301'), net('8302')], [500, 400], 'referral = amount paid; billing unchanged');
  const sal = e2.rows('Salidas').find(x => String(x[0]) === '9320'); assert.strictEqual(Number(sal[17]), 1000, 'both Hotel Uno bookings of the departure');
  const log = e2.rows('Cambios config').find(x => x[2] === 'afiliados'); assert.deepStrictEqual([log[3], log[5], log[6], log[7]], ['hotel uno', 'tipo', 'billing', 'referral']);
  const d = J(e2.G.ex.cfgAvGet('0000', t)); assert.deepStrictEqual(d.afiliados.map(x => [x.clave, x.tipo]), [['hotel dos', 'billing'], ['hotel uno', 'referral']]);
  assert.strictEqual(d.historial.find(h => h.sec === 'afiliados').rev, true);
  const id = d.historial.find(h => h.sec === 'afiliados').id; e2.G.ex.cfgAvRevertir('0000', t, id);
  assert.strictEqual(e2.rows('Afiliados').find(x => x[0] === 'hotel uno')[2], 'billing', 'revert writes billing back');
  e2.G.ex.rebuildAll(); assert.strictEqual(net('8301'), 400);
});
test('app wiring: Configuración avanzada › Afiliados (list, chips Billing / Referral, search, history label)', () => {
  assert.ok(/\['afiliados','Afiliados','tag'\]/.test(html) && /AFIL_T=\[\['billing','Billing'\],\['referral','Referral'\]\]/.test(html));
  assert.ok(/sec==='afiliados'\)body=/.test(html) && /ceChips\('tipo',AFIL_T/.test(html) && /afiliados:'tipo'/.test(html));
  assert.ok(/CFG_SECCIONES = \[[^\]]*'afiliados'/.test(app) && /CFG_REVERTIBLE = \[[^\]]*'afiliados'/.test(app));
});

// ---------- Más › Gasolina: cargas from the bitácora ----------
test('gasolinaReport_: from the cutover refuels come from the bitácora; Monday rows on/after it are ignored; before it Monday only', () => {
  const cargas = [{ fecha: '2026-11-20', emb: 'LA FLACA', litros: 40 }, { fecha: '2026-12-02', emb: 'LA FLACA', litros: 99 }];
  const bit = [{ fecha: '2026-12-02', emb: 'El Rey', litros: 30, grupo: 'ponton' }, { fecha: '2026-12-03', emb: 'La Flaca', litros: 25, grupo: 'ponton' },
    { fecha: '2026-12-03', emb: '', litros: 10, grupo: 'catamaran' }, { fecha: '2026-12-03', emb: '', litros: 7, grupo: '' }, { fecha: '2026-11-25', emb: 'El Rey', litros: 500, grupo: 'ponton' }];
  const r = J(E.gasolinaReport_({ desde: '2026-11-01', hasta: '2026-12-31', cargas: cargas, bitCargas: bit, corte: '2026-12-01', deps: [], costos: {} }));
  const b = n => r.boats.find(x => x.barco === n);
  assert.deepStrictEqual([b('La Flaca').litros, b('La Flaca').cargas], [65, 2], '40 (Monday, before) + 25 (bitácora); Monday 99 after the cutover ignored');
  assert.deepStrictEqual([b('El Rey').litros, b('El Rey').cargas], [30, 1], 'bitácora before the cutover (500 L) ignored');
  assert.deepStrictEqual(J(r.general), { litros: 7, cargas: 1 });
  assert.strictEqual(r.grupos.find(g => g.grupo === 'catamaran').cargas, 1, 'unknown boat: counted in its group');
  assert.strictEqual(r.grupos.find(g => g.grupo === 'ponton').cargas, 3);
  // without a cutover (older callers) nothing changes
  const old = J(E.gasolinaReport_({ desde: '2026-11-01', hasta: '2026-12-31', cargas: cargas, deps: [], costos: {} }));
  assert.strictEqual(old.boats.find(x => x.barco === 'La Flaca').litros, 139);
  // period filter is day inclusive
  assert.strictEqual(J(E.gasolinaReport_({ desde: '2026-12-03', hasta: '2026-12-03', cargas: cargas, bitCargas: bit, corte: '2026-12-01', deps: [], costos: {} })).boats.length, 1);
});
test('gasolinaReport (sheet path): Bitácora rows of product gas, boat column else the departure\'s boat resource', () => {
  assert.ok(/bitCargas/.test(app) && /Number\(x\[8\]\) > 0/.test(app) && /u\.prod !== 'gas'/.test(app) && /corte: cfg\.gasolina_desde/.test(app));
});
