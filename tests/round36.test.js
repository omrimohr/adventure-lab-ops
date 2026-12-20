// Round 36: café checkbox, fruta estimate per person, bitácora notes (no automatic cost), "Regreso en cero", gasolina cutover 1 Dec, crew hint
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const N = loadNew(), E = N.ex;
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({depAlerts,depAlertN,notaPend,notaTxt,NOTA_TXT,DEP_FILTERS})', { document: {}, window: {} });

test('versions: APP_VER = CACHE = v32, BITACORA_RULE_V >= 16', () => {
  const av = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(Number(av.slice(1)) >= 32); assert.strictEqual(/CACHE = 'al-ops-(v\d+)'/.exec(sw)[1], av);
  assert.ok(Number(E.BITACORA_RULE_V) >= 16); assert.ok(E.bitacoraRuleStale_('15'));
});

// ---- helpers ----
const M = E.mapeosFromRows_([], [['10', 'Cerveza', 'producto', 'cer', 'OK'], ['11', 'Hielo (bolsas)', 'producto', 'hie', 'OK'], ['12', 'Fruta (personas)', 'producto', 'fru', 'OK'],
  ['13', 'Café', 'cafe', '', 'OK'], ['14', 'Extras a bordo', 'extras', '', 'OK'], ['15', 'Gastos extra', 'costo adicional', '', 'OK'], ['16', 'Gasolina', 'producto', 'gas', 'OK']], []);
const PR = [{ id: 'cer', nombre: 'Cerveza' }, { id: 'hie', nombre: 'Hielo' }, { id: 'fru', nombre: 'Fruta' }, { id: 'gas', nombre: 'Gasolina' }];
const row = (tipo, name, pk, num, txt) => ['9100', '2026-03-10', '09:00', 'Item', '1', tipo, name, String(pk), num === undefined ? '' : num, txt === undefined ? '' : txt, ''];

test('USOS_CF has cafe; unknown OPS field names with café/cafe are guessed as cafe (a product name still wins)', () => {
  assert.ok(E.USOS_CF.indexOf('cafe') >= 0);
  assert.strictEqual(E.guessFieldUso_('Café', 1, { ops: true }).uso, 'cafe');
  assert.strictEqual(E.guessFieldUso_('Cafe para el tour', 1, { ops: true }).uso, 'cafe');
  assert.strictEqual(E.guessFieldUso_('Café', 1, { ops: true, campos: { cafe: 'caf' } }).uso, 'producto');
  assert.notStrictEqual(E.guessFieldUso_('Café', 1, { ops: false }).uso, 'cafe');
  assert.deepStrictEqual(J(E.validateMapeo_('campo', { uso: 'cafe' }, {})).uso || 'cafe', 'cafe');
  assert.ok(/\['cafe','Café'\]/.test(html), 'Por configurar chip');
});
test('cafeMarcado_ / cafeAplica_: no row → sunrise default; ticked / unticked follow the checkbox (any tour type)', () => {
  assert.strictEqual(E.cafeMarcado_([row('Regreso', 'Cerveza', 10, 3)], M, PR), null);
  assert.strictEqual(E.cafeAplica_([], M, true, PR), true); assert.strictEqual(E.cafeAplica_([], M, false, PR), false);
  const on = [row('Regreso', 'Café', 13, '', 'true')], off = [row('Regreso', 'Café', 13, '', 'false')], n1 = [row('Salida', 'Café', 13, 1)], n0 = [row('Salida', 'Café', 13, 0)];
  assert.strictEqual(E.cafeAplica_(on, M, false, PR), true, 'ticked on a sunset tour');
  assert.strictEqual(E.cafeAplica_(off, M, true, PR), false, 'unticked on a sunrise tour');
  assert.strictEqual(E.cafeAplica_(n1, M, false, PR), true); assert.strictEqual(E.cafeAplica_(n0, M, true, PR), false);
});

test('frutaPersonas_: Salida and Regreso → max, not the sum; frutaCost_ = personas × fruta_persona on eligible departures only', () => {
  assert.strictEqual(E.frutaPersonas_([row('Salida', 'Fruta (personas)', 12, 5)], M, PR), 5);
  assert.strictEqual(E.frutaPersonas_([row('Salida', 'Fruta (personas)', 12, 5), row('Regreso', 'Fruta (personas)', 12, 6)], M, PR), 6);
  assert.strictEqual(E.frutaPersonas_([row('Regreso', 'Fruta (personas)', 12, 4)], M, PR), 4);
  assert.strictEqual(E.frutaPersonas_([row('Salida', 'Cerveza', 10, 9)], M, PR), 0);
  assert.strictEqual(E.frutaCost_(true, 5, 20), 100); assert.strictEqual(E.frutaCost_(false, 5, 20), 0);
  assert.strictEqual(E.frutaCost_(true, 0, 20), 0); assert.strictEqual(E.frutaCost_(true, 5, 0), 0);
  assert.strictEqual(E.configFromRows_([]).fruta_persona, '20');
  assert.deepStrictEqual(J(E.validateConfig_('fruta_persona', '25')), { key: 'fruta_persona', value: '25' });
  assert.deepStrictEqual(J(E.validateConfig_('fruta_persona', '0')), { key: 'fruta_persona', value: '0' });
  assert.deepStrictEqual(J(E.validateConfig_('fruta_persona', '12,5')), { key: 'fruta_persona', value: '12.5' });
  ['-1', 'abc', '', '5000'].forEach(v => assert.throws(() => E.validateConfig_('fruta_persona', v), /inválido/, v));
  assert.strictEqual(E.configFromRows_([['fruta_persona', '30']]).fruta_persona, '30');
  assert.ok(!/allocateFruta_\(frutaCompras/.test(code), 'Costos salida no longer allocates purchases');
});

test('gasolina_desde default 2026-12-01; a stored Config value wins', () => {
  assert.strictEqual(E.configFromRows_([]).gasolina_desde, '2026-12-01');
  assert.strictEqual(E.configFromRows_([['gasolina_desde', '2026-11-28']]).gasolina_desde, '2026-11-28');
});

test('notasBitacora_: Ida (Salida side) / Regreso text; single amount only when parseCostos_ finds exactly one', () => {
  const r = E.notasBitacora_([row('Salida', 'Extras a bordo', 14, '', 'botellas de vino'), row('Regreso', 'Gastos extra', 15, '', 'hielo extra $300')], M);
  assert.strictEqual(r.ida, 'botellas de vino'); assert.strictEqual(r.reg, 'hielo extra $300');
  const one = E.notasBitacora_([row('Regreso', 'Gastos extra', 15, '', 'hielo extra $300')], M);
  assert.deepStrictEqual([one.ida, one.reg, one.monto], ['', 'hielo extra $300', 300]);
  const two = E.notasBitacora_([row('Regreso', 'Gastos extra', 15, '', 'hielo $300 · gasolina $200')], M);
  assert.strictEqual(two.monto, null);
  const none = E.notasBitacora_([row('Regreso', 'Gastos extra', 15, '', 'lo paga Omri'), row('Salida', 'Cerveza', 10, 3)], M);
  assert.deepStrictEqual([none.ida, none.reg, none.monto], ['', 'lo paga Omri', null]);
  const empty = E.notasBitacora_([row('Salida', 'Cerveza', 10, 3)], M);
  assert.deepStrictEqual(J(empty), { ida: '', reg: '', monto: null });
});

test('regresoEnCero_: Salida > 0, a Regreso exists and every drink is 0 → true; hielo / fruta / gas ignored; blank Regreso, partial, no salida → false', () => {
  const S = row('Salida', 'Cerveza', 10, 6), R0 = row('Regreso', 'Cerveza', 10, 0), R2 = row('Regreso', 'Cerveza', 10, 2);
  assert.strictEqual(E.regresoEnCero_([S, R0], PR, M), true);
  assert.strictEqual(E.regresoEnCero_([S, R2], PR, M), false, 'some came back');
  assert.strictEqual(E.regresoEnCero_([S], PR, M), false, 'no Regreso at all');
  assert.strictEqual(E.regresoEnCero_([S, row('Regreso', 'Cerveza', 10, '')], PR, M), false, 'blank Regreso is not a Regreso');
  assert.strictEqual(E.regresoEnCero_([R0], PR, M), false, 'nothing went out');
  assert.strictEqual(E.regresoEnCero_([row('Salida', 'Hielo (bolsas)', 11, 5), row('Regreso', 'Hielo (bolsas)', 11, 0)], PR, M), false, 'hielo only');
  assert.strictEqual(E.regresoEnCero_([S, R0, row('Salida', 'Hielo (bolsas)', 11, 5), row('Regreso', 'Hielo (bolsas)', 11, 3)], PR, M), true, 'hielo coming back does not count');
  assert.strictEqual(E.regresoEnCero_([row('Salida', 'Fruta (personas)', 12, 5), row('Regreso', 'Fruta (personas)', 12, 0)], PR, M), false);
  assert.strictEqual(E.regresoEnCero_([S, row('Regreso', 'Cerveza', 10, 0), row('Regreso', 'Gasolina', 16, 4)], PR, M), true, 'gas is not a drink');
  assert.strictEqual(E.REGRESO_CERO_TXT, 'Regreso en cero: revisar bitácora');
});

// ---- end to end ----
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  fe.Utilities = Object.assign({}, require('./lib').loadGs([''], {}).ctx.Utilities, {});
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, fe, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
}
const CH = J(N.get('COSTO_HEADERS'));
const crewE = [F.crew(F.role(11, 'Capitan', 'Captain'), 'Juan Pérez', 'juan')];
const bk = (pk, av, item, start, end, extra) => F.booking({ pk: pk, av: av, item: item, itemName: 'Tour ' + item, start: start, end: end, paid: 100000, crew: crewE,
  customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')].concat(extra || []) });
function built() {
  const e = env();
  const cOn = F.cfv(3000002, 'Café', 'true'), cOff = F.cfv(3000002, 'Café', 'false');
  const fru = F.cfv(2024635, 'Fruta (personas)', '3');
  // 9301 sunrise SUP, no café row, no fruta · 9302 sunset SUP with café ticked + fruta 3 (Salida) · 9303 sunrise unticked · 9304 SUP with nota + regreso en cero
  e.post(bk(8301, 9301, 244134, '2026-03-10T11:00:00Z', '2026-03-10T13:00:00Z'));
  e.post(bk(8302, 9302, 244135, '2026-03-10T20:00:00Z', '2026-03-10T22:00:00Z'));
  e.post(bk(8303, 9302, 244135, '2026-03-10T20:00:00Z', '2026-03-10T22:00:00Z', [F.cust(1331886, 'OPS · Salida', [cOn, fru])]));
  e.post(bk(8304, 9303, 244134, '2026-03-11T11:00:00Z', '2026-03-11T13:00:00Z'));
  e.post(bk(8305, 9303, 244134, '2026-03-11T11:00:00Z', '2026-03-11T13:00:00Z', [F.cust(1332005, 'OPS · Regreso', [cOff])]));
  e.post(bk(8306, 9304, 244135, '2026-03-12T20:00:00Z', '2026-03-12T22:00:00Z'));
  e.post(bk(8307, 9304, 244135, '2026-03-12T20:00:00Z', '2026-03-12T22:00:00Z', [F.cust(1331886, 'OPS · Salida', [F.cfv(2024601, 'Cerveza', '10'), F.cfv(2010728, 'Extras a bordo', 'botellas de vino')])]));
  e.post(bk(8308, 9304, 244135, '2026-03-12T20:00:00Z', '2026-03-12T22:00:00Z', [F.cust(1332005, 'OPS · Regreso', [F.cfv(2024601, 'Cerveza', '0'), F.cfv(2010487, 'Gastos extra', 'hielo extra $300')])]));
  e.G.ex.ensureMapeos_(e.ss); e.G.ex.rebuildAll();
  ['244134', '244135'].forEach(pk => e.G.ex.setMapeo('0000', 'item', pk, { tipo: 'compartido', barco: 'sup', bitacora: 'sí', fields: '' }));
  e.G.ex.rebuildAll();
  return e;
}
test('Costos salida: café follows the checkbox (default sunrise), fruta = personas × 20 est., Costos adicionales untouched by bitácora text', () => {
  const e = built(), c = e.rows('Costos salida'), get = (pk, n) => c.find(r => String(r[0]) === pk)[CH.indexOf(n)];
  assert.deepStrictEqual([get('9301', 'Café (MXN)'), get('9301', 'Fruta (MXN)')], [36, 0], 'sunrise default café');
  assert.deepStrictEqual([get('9302', 'Café (MXN)'), get('9302', 'Fruta (MXN)')], [36, 60], 'ticked on a sunset tour; 3 personas × 20');
  assert.strictEqual(get('9303', 'Café (MXN)'), 0, 'sunrise unticked');
  assert.strictEqual(get('9304', 'Costos adicionales (MXN)'), 0, '"hielo extra $300" is not costed');
  assert.ok(!/Costo adicional sin monto/.test(get('9304', 'Alertas')));
  const sum = ['Bebidas (MXN)', 'Hielo (MXN)', 'Gasolina (MXN)', 'Fruta (MXN)', 'Desayuno (MXN)', 'Café (MXN)', 'Tripulación (MXN)', 'Costos adicionales (MXN)', 'Ajustes (MXN)'].reduce((a, n) => a + (Number(get('9302', n)) || 0), 0);
  assert.ok(Math.abs(get('9302', 'Costo total (MXN)') - sum) < 0.02);
});
test('fruta_persona from config changes the estimate; getData carries fp, costs.f', () => {
  const e = built(); e.G.ex.setConfig('0000', 'fruta_persona', '25'); e.G.ex.rebuildAll();
  const d = J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31')).deps.find(x => x.id === '9302');
  assert.strictEqual(d.fp, 3); assert.strictEqual(d.costs.f, 75);
});
test('getData: nb (notas ida / regreso / monto), rc (regreso en cero); Salidas alert; op notification', () => {
  const e = built(), r = J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31')), d = r.deps.find(x => x.id === '9304'), d1 = r.deps.find(x => x.id === '9301');
  assert.deepStrictEqual(d.nb, { ida: 'botellas de vino', reg: 'hielo extra $300', monto: 300 });
  assert.deepStrictEqual(d1.nb, { ida: '', reg: '', monto: null }); assert.strictEqual(d1.rc, false);
  assert.strictEqual(d.rc, true);
  assert.ok(d.alerts.split(' | ').indexOf('Regreso en cero: revisar bitácora') >= 0);
  assert.ok(!/Costo adicional sin monto/.test(d.alerts));
  const al = E.bitErrAlerts_([{ id: '9304', date: '2026-03-12', time: '14:00', item: 'Tour', rc: true, be: [] }], '2026-03-15');
  assert.deepStrictEqual(J(al.map(a => [a.tipo, a.rol, a.av, a.texto])), [['biterr', 'todos', '9304', 'Regreso en cero: revisar bitácora · 2026-03-12 14:00 Tour']]);
  assert.deepStrictEqual(J(E.bitErrAlerts_([{ id: '1', date: '2026-03-12', time: '1', item: 'x', rc: false, be: [] }], '2026-03-15')), []);
});

// ---- client ----
const D0 = { alerts: '', bookings: [{}], crew: [], aj: [], rev: null, nb: { ida: '', reg: 'hielo $300', monto: 300 } };
test('client: "Nota en bitácora: revisar costo" counts in ⚠ until revisada or an active costo Ajuste exists; other alerts are not cleared by revisada', () => {
  assert.strictEqual(U.NOTA_TXT, 'Nota en bitácora: revisar costo');
  const own = (d, k) => J(U.depAlerts(d, k)).filter(a => a !== 'Sin recurso asignado');
  assert.deepStrictEqual(own(D0, '2026-03-12 12:00'), [U.NOTA_TXT]);
  assert.deepStrictEqual(own(Object.assign({}, D0, { rev: { by: 'x' } }), ''), []);
  assert.deepStrictEqual(own(Object.assign({}, D0, { aj: [{ tipo: 'costo', monto: 300 }] }), ''), []);
  assert.strictEqual(own(Object.assign({}, D0, { aj: [{ tipo: 'pago', monto: 50 }] }), '').length, 1, 'a pago adjustment does not clear it');
  assert.deepStrictEqual(own(Object.assign({}, D0, { nb: { ida: '', reg: '', monto: null } }), ''), []);
  const z = Object.assign({}, D0, { alerts: 'Regreso en cero: revisar bitácora', rev: { by: 'x' } });
  assert.deepStrictEqual(own(z, ''), [], 'round 97: revisada clears Regreso en cero');
  const z2 = Object.assign({}, D0, { alerts: 'Regreso mayor que salida: Agua 1 → 3', rev: { by: 'x' } });
  assert.deepStrictEqual(own(z2, ''), ['Regreso mayor que salida: Agua 1 → 3'], 'other alerts are not cleared by revisada');
  assert.strictEqual(U.notaTxt(D0), 'Regreso: hielo $300');
  assert.strictEqual(U.notaTxt({ nb: { ida: 'vino', reg: 'hielo', monto: null } }), 'Ida: vino · Regreso: hielo');
  assert.deepStrictEqual(own({ alerts: 'Costo adicional sin monto: x', bookings: [{}], crew: [], aj: [] }, ''), [], 'old stored alert hidden');
});
test('client wiring: Notas de bitácora block + soft "+ Agregar costo" (prefilled Costo sheet), Costos Fruta/Café lines, crew hint, no caRows in Costos, config input for fruta_persona', () => {
  assert.ok(/Notas de bitácora/.test(html) && /data-ajnew="\$\{esc\(d\.id\)\}\|costo\|\|nota"/.test(html) && /btn plain" data-ajnew/.test(html) && /\+ Agregar costo/.test(html));
  assert.ok(/function openAj\(av,tipo,persona,nota\)/.test(html) && /a\[3\]==='nota'/.test(html) && /d\.nb\.monto/.test(html));
  assert.ok(/Fruta\$\{d\.fp\?' · '\+num\(d\.fp\)\+' pers\.'/.test(html) && /<span class="est">est\.<\/span><\/span><\/div>`:''}\$\{c\.des/.test(html));
  assert.ok(/Café\$\{c\.cafeG\?/.test(html));
  assert.ok(/fhHint\(d,.¿Cambiaste la tripulación en FareHarbor\?.,.¿Cambiaste la tripulación en FareHarbor\? Agrega una nota a una reserva para actualizar\../.test(html) && /\.crewhint\{[^}]*var\(--ink3\)/.test(html) && /\.crewhint\{font-size:12px/.test(html));
  assert.ok(!/\$\{rbRows\(d\)\}\$\{caRows\(d\)\}/.test(html));
  assert.ok(/fruta_persona/.test(html) && /fruta_persona: 'Fruta por persona \(estimado\)'/.test(app));
});
