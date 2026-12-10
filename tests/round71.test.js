// Round 71: external boat rental (Capitán Externo): note "San Ángel (Alianza) $2,700", app value wins (Rentas externas), Externos by empresa, time-cell bug.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), app = read('apps-script/app.gs'), code = read('apps-script/Code.gs');
const N = loadNew(), E = N.ex;

// ---------- A. note parsing ----------
test('externoNota_: new format "San Ángel (Alianza) $2,700" and variants', () => {
  const f = n => J(E.externoNota_(n)), X = (barco, empresa, persona, monto) => ({ barco, empresa, persona, monto });
  assert.deepStrictEqual(f('San Ángel (Alianza) $2,700'), X('San Ángel', 'Alianza', '', 2700));
  assert.deepStrictEqual(f('Barco: San Ángel (Alianza) $2,700'), X('San Ángel', 'Alianza', '', 2700));
  assert.deepStrictEqual(f('San Ángel (Alianza) 2700'), X('San Ángel', 'Alianza', '', 2700));
  assert.deepStrictEqual(f('San Ángel (Alianza) $2.700'), X('San Ángel', 'Alianza', '', 2700));
  assert.deepStrictEqual(f('San Ángel (Alianza) 3500 pesos'), X('San Ángel', 'Alianza', '', 3500));
  assert.deepStrictEqual(f('San Ángel (Alianza) MXN 2,700'), X('San Ángel', 'Alianza', '', 2700));
  assert.deepStrictEqual(f('San Ángel (Alianza) – $2,700'), X('San Ángel', 'Alianza', '', 2700));
  assert.deepStrictEqual(f('San Ángel (Alianza) - 2700'), X('San Ángel', 'Alianza', '', 2700));
  assert.deepStrictEqual(f('San Ángel (Alianza) — $2,700'), X('San Ángel', 'Alianza', '', 2700));
  assert.deepStrictEqual(f('San Ángel (Alianza)'), X('San Ángel', 'Alianza', '', null));
  assert.deepStrictEqual(f('Barco: Lancha 2 (Alianza) $900'), X('Lancha 2', 'Alianza', '', 900), 'digits in the boat name are not money');
});
test('externoNota_: old format keeps working; "(externo)" is never a company', () => {
  const f = n => J(E.externoNota_(n)), X = (barco, empresa, persona, monto) => ({ barco, empresa, persona, monto });
  assert.deepStrictEqual(f('Barco: San Ángel (externo) – Juan Pérez – $3,500'), X('San Ángel', '', 'Juan Pérez', 3500));
  assert.deepStrictEqual(f('Barco: San Ángel (externa) - Juan Pérez - 3500 pesos'), X('San Ángel', '', 'Juan Pérez', 3500));
  assert.deepStrictEqual(f('San Ángel (externo) $2,500'), X('San Ángel', '', '', 2500));
  assert.deepStrictEqual(f('Barco: San Ángel (externo) – Juan Pérez'), X('San Ángel', '', 'Juan Pérez', null));
  assert.deepStrictEqual(f('San Ángel (Alianza) – Juan Pérez – $2,700'), X('San Ángel', 'Alianza', 'Juan Pérez', 2700));
});
test('externoNota_: real old notes "2700" and "Alianza 2600"; empty / null', () => {
  const f = n => J(E.externoNota_(n));
  assert.deepStrictEqual(f('2700'), { barco: '', empresa: '', persona: '', monto: 2700 }, 'a bare number is the amount, never "Se debe a"');
  assert.deepStrictEqual(f('Alianza 2600'), { barco: 'Alianza', empresa: '', persona: '', monto: 2600 });
  assert.deepStrictEqual(f(''), { barco: '', empresa: '', persona: '', monto: null }); assert.deepStrictEqual(f(null), { barco: '', empresa: '', persona: '', monto: null });
});
test('barcoNota_ for staff crew is unchanged', () => {
  assert.strictEqual(E.barcoNota_('Barco: El Cormoran'), 'El Cormoran'); assert.strictEqual(E.barcoNota_('San Ángel (Alianza) $2,700'), '');
});

// ---------- B. pure helpers ----------
test('hhmmCell_: a time-only sheet cell (Date 30 Dec 1899) becomes HH:mm; strings pass through; day fractions work', () => {
  assert.strictEqual(E.hhmmCell_(new Date(1899, 11, 30, 9, 0, 0)), '09:00');
  assert.strictEqual(E.hhmmCell_(new Date(1899, 11, 30, 16, 5, 0)), '16:05');
  assert.strictEqual(E.hhmmCell_('09:30'), '09:30'); assert.strictEqual(E.hhmmCell_(''), ''); assert.strictEqual(E.hhmmCell_(null), '');
  assert.strictEqual(E.hhmmCell_(0.375), '09:00');
});
test('rentaClave_ ignores accents / case / punctuation', () => {
  assert.strictEqual(E.rentaClave_('Capitán  Externo'), 'capitan externo'); assert.strictEqual(E.rentaClave_(''), '');
});
const rr = (id, av, clave, emp, barco, monto, anul) => [id, '2026-03-10 08:00', av, '2026-03-10', 'Tour', clave, emp, barco, monto, 'Omri', anul || '', '', '', 'c' + id];
test('rentasActivas_ / rentasPorSalida_: annulled rows ignored; the LATEST active row per (departure, clave) wins; clave "" = extra rentals', () => {
  const act = J(E.rentasActivas_([rr('A', '9100', 'capitan externo', 'Alianza', 'San Ángel', 2700), rr('B', '9100', 'capitan externo', 'Alianza', 'San Ángel', 3000), rr('C', '9100', 'capitan externo', 'X', 'Y', 1, 'sí'), rr('D', '9100', '', 'Otra', 'Lancha', 800), rr('E', '9100', '', 'Otra', 'Lancha 2', 0), ['', '']]));
  assert.deepStrictEqual(act.map(x => x.id), ['A', 'B', 'D', 'E']);
  const m = J(E.rentasPorSalida_(act));
  assert.strictEqual(m['9100'].by['capitan externo'].id, 'B'); assert.deepStrictEqual(m['9100'].extra.map(x => x.id), ['D', 'E']);
});
test('normRentaExterna_: av required, monto >= 0 (0 allowed), empresa / barco trimmed, clave normalized', () => {
  const n = p => J(E.normRentaExterna_(p));
  assert.deepStrictEqual(n({ av: '9100', clave: 'Capitán Externo', empresa: ' Alianza ', barco: 'San Ángel', monto: '$2,700' }), { av: '9100', clave: 'capitan externo', empresa: 'Alianza', barco: 'San Ángel', monto: 2700 });
  assert.strictEqual(n({ av: '9100', monto: 0 }).monto, 0);
  assert.throws(() => E.normRentaExterna_({ monto: 1 }), /Falta la salida/);
  assert.throws(() => E.normRentaExterna_({ av: '9100', monto: '' }), /monto/); assert.throws(() => E.normRentaExterna_({ av: '9100', monto: -5 }), /monto/);
});
test('EXT_HEADERS: Empresa and Fuente monto are the END columns; Rentas externas tab: ID cliente last', () => {
  const H = J(E.EXT_HEADERS); assert.deepStrictEqual(H.slice(-2), ['Empresa', 'Fuente monto']);
  const R = J(E.RENTAS_HEADERS); assert.strictEqual(R[R.length - 1], 'ID cliente'); assert.strictEqual(R[0], 'ID'); assert.strictEqual(R[5], 'Crew clave'); assert.strictEqual(R[8], 'Monto (MXN)');
  assert.ok(Number(E.BITACORA_RULE_V) >= 31);
});

// ---------- C. payForSalida_ resolution: app > note > bitácora ----------
const sal = ['9100', '', 'Tour', '', '', '', new Date('2026-11-20T15:00:00Z'), new Date('2026-11-20T18:00:00Z'), 5];
const NOW = new Date('2026-11-21T15:00:00Z'), BEFORE = new Date('2026-11-20T15:30:00Z');
const extCrew = note => ['9100', '', '', '', 'Capitan', 'Capitan Externo', 'capitan.externo', note, ''];
const costRow = t => ['9100', '', '', '', '', 'Regreso', 'Costos adicionales', '', '', t, '', '', ''];
const R0 = (by, extra) => ({ by: by || {}, extra: extra || [] });
const app1 = (monto, emp, barco) => ({ id: 'RE1', clave: 'capitan externo', empresa: emp || '', barco: barco || '', monto, cid: 'k1' });
const pay = (crew, bit, rentas, now) => J(E.payForSalida_(sal, crew, bit, [], 'ponton', null, now || NOW, undefined, false, rentas));
test('note with amount → Externos row: barco, empresa, monto, Fuente "nota"; 13 columns', () => {
  const r = pay([extCrew('San Ángel (Alianza) $2,700')], []);
  assert.strictEqual(r.ext[0].length, 13);
  assert.deepStrictEqual([r.ext[0][8], r.ext[0][9], r.ext[0][10], r.ext[0][11], r.ext[0][12], r.ext[0][7]], [2700, 'San Ángel', '', 'Alianza', 'nota', '']); assert.strictEqual(r.extMonto, 2700);
});
test('app value WINS over the note amount, barco and empresa (Fuente "app"); empty app fields fall back to the note', () => {
  const r = pay([extCrew('San Ángel (Alianza) $2,700')], [], R0({ 'capitan externo': app1(3100, 'Bacalar Boats', 'La Reina') }));
  assert.deepStrictEqual([r.ext[0][8], r.ext[0][9], r.ext[0][11], r.ext[0][12]], [3100, 'La Reina', 'Bacalar Boats', 'app']); assert.strictEqual(r.extMonto, 3100);
  const r2 = pay([extCrew('San Ángel (Alianza) $2,700')], [], R0({ 'capitan externo': app1(2000, '', '') }));
  assert.deepStrictEqual([r2.ext[0][8], r2.ext[0][9], r2.ext[0][11]], [2000, 'San Ángel', 'Alianza']);
  assert.strictEqual(pay([extCrew('San Ángel (Alianza) $2,700')], [], R0({ 'capitan externo': app1(0, '', '') })).extMonto, 0, 'an app amount of 0 is a value');
});
test('app value for a note with no amount, and with an EMPTY note (no "Falta nota", no "Falta costo")', () => {
  const r = pay([extCrew('San Ángel (Alianza)')], [], R0({ 'capitan externo': app1(2500) }));
  assert.strictEqual(r.ext[0][8], 2500); assert.strictEqual(r.ext[0][7], '');
  const r2 = pay([extCrew('')], [], R0({ 'capitan externo': app1(2500, 'Alianza', 'San Ángel') }));
  assert.strictEqual(r2.ext[0][7], '', 'the app entry replaces the missing note'); assert.strictEqual(r2.ext[0][9], 'San Ángel');
});
test('no amount: alert only after the departure ended; "Fuente" empty; bitácora fallback still works and is labelled', () => {
  assert.strictEqual(pay([extCrew('San Ángel (Alianza)')], [], undefined, BEFORE).ext[0][7], '');
  assert.strictEqual(pay([extCrew('San Ángel (Alianza)')], [], undefined, NOW).ext[0][7], 'Falta costo en la nota del Capitán Externo');
  const r = pay([extCrew('San Ángel (Alianza)')], [costRow('Barco externo San Ángel: $2,500 · gasolina $300')]);
  assert.deepStrictEqual([r.ext[0][8], r.ext[0][12]], [2500, 'bitacora']); assert.strictEqual(r.extMonto, 2500);
});
test('extra rentals (clave ""): own Externos rows with Rol Renta, counted once in extMonto; no bitácora fallback on top; Santiago-only gets none', () => {
  const extra = [{ id: 'RE2', clave: '', empresa: 'Otra', barco: 'Lancha', monto: 800, cid: 'k2' }];
  const r = pay([], [costRow('Barco externo X: $5,000')], R0({}, extra));
  assert.strictEqual(r.ext.length, 1); assert.deepStrictEqual([r.ext[0][4], r.ext[0][5], r.ext[0][8], r.ext[0][9], r.ext[0][11], r.ext[0][12]], ['Renta', '', 800, 'Lancha', 'Otra', 'app']); assert.strictEqual(r.extMonto, 800);
  const both = pay([extCrew('San Ángel (Alianza) $2,700')], [], R0({}, extra)); assert.strictEqual(both.ext.length, 2); assert.strictEqual(both.extMonto, 3500);
  const sg = J(E.payForSalida_(sal, [extCrew('x $100')], [], [], 'ponton', null, NOW, undefined, true, R0({}, extra))); assert.strictEqual(sg.ext.length, 0); assert.strictEqual(sg.extMonto, 0);
});

// ---------- D. end to end: Sheets, API, getData ----------
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const p2 = n => String(n).padStart(2, '0');
  fe.Utilities = { formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() - 5 * 3600000), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: {}, computeDigest: (alg, x) => Array.from(require('crypto').createHash('sha1').update(String(x), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)), base64Decode: s => Buffer.from(s, 'base64'), newBlob: (b, mt, name) => ({ b, mt, name }) };
  const G = loadNew(fe);
  const rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  const e = { ss, G, rows, post: p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } }) };
  const crew = [F.crew(F.role(11, 'Capitan', 'Captain'), 'Capitan Externo', 'capitan.externo', 'San Ángel (Alianza) $2,700'), F.crew(F.role(12, 'Marinero', 'Sailor'), 'Luis M', 'luis', 'Barco: El Cormoran')];
  e.post(F.booking({ pk: 7100, av: 9100, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: '2026-03-10T14:00:00Z', end: '2026-03-10T17:00:00Z', paid: 250000, crew, customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')] }));
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  return e;
}
const gd = e => J(e.G.ex.getData('0000', '2026-03-01', '2026-03-31', { nocache: true }));
const costoTot = (e, G) => { const H = J(E.COSTO_HEADERS), r = e.rows('Costos salida')[0]; return { tot: r[H.indexOf('Costo total (MXN)') >= 0 ? H.indexOf('Costo total (MXN)') : 14], ad: r[H.indexOf('Costos adicionales (MXN)')] }; };
test('end to end: note → Externos (barco, empresa, Fuente nota) → getData costs.ext / crew; Costos adicionales and total count it once', () => {
  const e = env(), d = gd(e).deps.find(x => x.id === '9100'), ex = e.rows('Externos')[0];
  assert.deepStrictEqual([ex[8], ex[9], ex[11], ex[12]], [2700, 'San Ángel', 'Alianza', 'nota']);
  assert.deepStrictEqual(d.costs.ext, [{ barco: 'San Ángel', empresa: 'Alianza', persona: '', monto: 2700, src: 'nota', clave: 'capitan externo', id: '', cid: '', pend: false }]);
  const c = d.crew.find(x => x.ext); assert.deepStrictEqual([c.bc, c.emp, c.src, c.monto], ['San Ángel', 'Alianza', 'nota', 2700]);
  assert.strictEqual(d.costs.ca, 2700); assert.strictEqual(d.costs.adic, 0);
});
test('addRentaExterna: app value wins, Externos / Costos salida follow, idempotent by cid, perm + validation; anular restores the note', () => {
  const e = env(), G = e.G.ex;
  const r = J(G.addRentaExterna('0000', { av: '9100', clave: 'capitan externo', empresa: 'Bacalar Boats', barco: 'La Reina', monto: 3100, cid: 'r71a' }));
  assert.ok(r.ok && r.id && !r.dup);
  const row = e.rows('Rentas externas')[0];
  assert.deepStrictEqual([row[2], row[3], row[4], row[5], row[6], row[7], row[8], row[9], row[10], row[13]], ['9100', '2026-03-10', 'Bacalar Lagoon Boat Tour', 'capitan externo', 'Bacalar Boats', 'La Reina', 3100, 'Omri', '', 'r71a']);
  const ex = e.rows('Externos')[0]; assert.deepStrictEqual([ex[8], ex[9], ex[11], ex[12]], [3100, 'La Reina', 'Bacalar Boats', 'app']);
  assert.strictEqual(costoTot(e, G).ad, 3100);
  const d = gd(e).deps.find(x => x.id === '9100'); assert.deepStrictEqual([d.costs.ext[0].monto, d.costs.ext[0].src, d.costs.ext[0].id, d.costs.ext[0].cid, d.costs.ext[0].pend], [3100, 'app', r.id, 'r71a', false]);
  assert.ok(J(G.addRentaExterna('0000', { av: '9100', clave: 'capitan externo', monto: 3100, cid: 'r71a' })).dup, 'retry with the same cid'); assert.strictEqual(e.rows('Rentas externas').length, 1);
  assert.throws(() => G.addRentaExterna('0000', { av: '9999', monto: 5, cid: 'z' }), /No encontré la salida/);
  assert.throws(() => G.addRentaExterna('0000', { av: '9100', monto: '', cid: 'z' }), /monto/);
  assert.throws(() => G.addRentaExterna('9876', { av: '9100', monto: 5, cid: 'z2' }));
  // a newer value wins over the older one
  G.addRentaExterna('0000', { av: '9100', clave: 'capitan externo', empresa: 'Bacalar Boats', barco: 'La Reina', monto: 2900, cid: 'r71b' });
  assert.strictEqual(e.rows('Externos')[0][8], 2900);
  // annul the latest → the previous active app value; annul both → the note value again
  assert.throws(() => G.anularRentaExterna('0000', 'x', ''), /motivo/); assert.throws(() => G.anularRentaExterna('0000', 'nope', 'm'), /No encontré/);
  const ids = e.rows('Rentas externas').map(x => x[0]);
  G.anularRentaExterna('0000', ids[1], 'me equivoqué'); assert.strictEqual(e.rows('Externos')[0][8], 3100);
  assert.ok(J(G.anularRentaExterna('0000', ids[1], 'otra vez')).dup);
  const an = e.rows('Rentas externas')[1]; assert.deepStrictEqual([an[10], an[11], an[12]], ['sí', 'me equivoqué', 'Omri']);
  G.anularRentaExterna('0000', ids[0], 'volver a la nota'); const ex2 = e.rows('Externos')[0]; assert.deepStrictEqual([ex2[8], ex2[9], ex2[11], ex2[12]], [2700, 'San Ángel', 'Alianza', 'nota']);
  assert.strictEqual(e.rows('Rentas externas').length, 2, 'nothing is deleted');
});
test('extra rental (clave ""): own Externos row, counted in Costo total once, id in getData; works without an external crew member', () => {
  const e = env(), G = e.G.ex;
  const before = Number(e.rows('Costos salida')[0][14]);
  const r = J(G.addRentaExterna('0000', { av: '9100', clave: '', empresa: 'Otra', barco: 'Lancha', monto: 800, cid: 'x1' }));
  assert.strictEqual(e.rows('Externos').length, 2);
  assert.ok(Math.abs(Number(e.rows('Costos salida')[0][14]) - before - 800) < 0.01, 'Costo total + 800');
  const d = gd(e).deps.find(x => x.id === '9100'); assert.strictEqual(d.costs.ext.length, 2);
  const x = d.costs.ext.find(y => y.clave === ''); assert.deepStrictEqual([x.barco, x.empresa, x.monto, x.id, x.src], ['Lancha', 'Otra', 800, r.id, 'app']);
  assert.strictEqual(d.costs.ext.find(y => y.clave === 'capitan externo').id, '');
});
test('pending (no amount in the note, no app value): costs.ext pend true; getData externos / rentasSug carry empresa and barco', () => {
  const e = env(), G = e.G.ex;
  e.post(F.booking({ pk: 7200, av: 9200, item: 258806, itemName: 'Bacalar Lagoon Boat Tour', start: '2026-03-11T14:00:00Z', end: '2026-03-11T17:00:00Z', paid: 250000, crew: [F.crew(F.role(11, 'Capitan', 'Captain'), 'Capitan Externo', 'capitan.externo', 'Alianza')], customers: [F.cust(100, 'Adult')] }));
  G.rebuildAll();
  const g = gd(e), d = g.deps.find(x => x.id === '9200');
  assert.deepStrictEqual([d.costs.ext[0].pend, d.costs.ext[0].monto, d.costs.ext[0].src, d.costs.ext[0].barco], [true, null, '', 'Alianza']);
  const sug = J(E.rentasSugerencias_(e.rows('Externos'), '2026-03-12', 180)); // (getData uses today; the demo dates are old)
  assert.ok(sug.empresas.indexOf('Alianza') >= 0 && sug.barcos.indexOf('San Ángel') >= 0 && sug.barcos.indexOf('Alianza') >= 0, JSON.stringify(sug));
  assert.deepStrictEqual(J(E.rentasSugerencias_(e.rows('Externos'), '2026-12-10', 180)), { empresas: [], barcos: [] }, 'older than ~180 days is left out');
  assert.ok(g.rentasSug && Array.isArray(g.rentasSug.empresas));
  const ext = g.externos.find(x => x.pk === '9100'); assert.deepStrictEqual([ext.emp, ext.bc, ext.monto, ext.src], ['Alianza', 'San Ángel', 2700, 'nota']);
});
test('BUG: Externos time cell read back as a Date (30 Dec 1899) is shown as HH:mm in getData', () => {
  const e = env(), sh = e.ss.getSheetByName('Externos');
  sh.getRange(2, 2).setValue(new Date(1899, 11, 30, 9, 0, 0));
  const x = gd(e).externos[0]; assert.strictEqual(x.time, '09:00'); assert.ok(!/1899|GMT/.test(JSON.stringify(gd(e).externos)));
  assert.ok(/time: hhmmCell_\(r\[1\]\)/.test(app) && !/time: String\(r\[1\]\)/.test(app));
});
test('wiring: API registered, DATA_VER bumped by rebuildFin_, perm ajustes, never edits Raw', () => {
  assert.ok(/addRentaExterna: addRentaExterna, anularRentaExterna: anularRentaExterna/.test(app));
  const a = app.slice(app.indexOf('function addRentaExterna'), app.indexOf('function anularRentaExterna')); assert.ok(/auth_\(pin, 'ajustes'\)/.test(a) && /rebuildFin_\(\)/.test(a) && !/'Raw'/.test(a));
  assert.ok(!/addRentaExterna|anularRentaExterna/.test(app.slice(0, app.indexOf('const API_NO_FIN_')) + (app.match(/const API_NO_FIN_[^\n]*/) || [''])[0]));
});

// ---------- E. client ----------
const pm = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html);
const U = vm.runInNewContext(pm[1] + '\n({rentaClave,extLabel,rbName,rbBase,rbList,extGrupos,extDebe,optApply,optMark,r2c})', {});
const dep = (ext, extra) => Object.assign({ id: '9100', date: '2026-03-10', time: '09:00', item: 'Tour', crew: [], aj: [], costs: { tot: 1000, ext: ext || [] } }, extra || {});
const E1 = { barco: 'San Ángel', empresa: 'Alianza', persona: '', monto: 2700, src: 'nota', clave: 'capitan externo', id: '', cid: '', pend: false };
const ST = deps => ({ deps, moves: [], items: [], purchases: [], conceptos: [], feedback: [] });
test('client: rentaClave matches the server; crew label "Ext. barco · empresa"', () => {
  ['Capitán Externo', 'capitan.externo', '  Luis  M ', 'Ángel Núñez'].forEach(n => assert.strictEqual(U.rentaClave(n), E.rentaClave_(n), n));
  assert.strictEqual(U.extLabel({ bc: 'San Ángel', emp: 'Alianza' }), 'San Ángel · Alianza'); assert.strictEqual(U.extLabel({ bc: 'San Ángel' }), 'San Ángel'); assert.strictEqual(U.extLabel({}), 'Externo');
  assert.strictEqual(U.rbName({ barco: 'San Ángel', empresa: 'Alianza' }), 'San Ángel (Alianza)'); assert.strictEqual(U.rbName({}), 'Barco externo');
});
test('client optApply addRentaExterna: replaces the note value at once (idempotent by cid), bumps costs.tot; extra rentals append; anular', () => {
  const S = ST([dep([Object.assign({}, E1)])]), q = { id: 'cid1', fn: 'addRentaExterna', args: [{ av: '9100', clave: 'capitan externo', empresa: 'Alianza', barco: 'San Ángel', monto: 3000, cid: 'cid1' }] }, ctx = { today: '2026-03-10', hm: '10:00', user: 'Omri' };
  U.optApply(S, q, ctx); U.optApply(S, q, ctx);
  const l = J(U.rbList(S.deps[0])); assert.strictEqual(l.length, 1); assert.deepStrictEqual([l[0].monto, l[0].src, l[0].q], [3000, 'app', 'guardando…']); assert.strictEqual(S.deps[0].costs.tot, 1300);
  U.optMark(S, Object.assign({}, q, { fail: 'x' })); assert.strictEqual(S.deps[0].rbo[0].pend, 'no se guardó');
  // the server already has it (cid) → nothing more
  const S2 = ST([dep([Object.assign({}, E1, { monto: 3000, src: 'app', id: 'RE1', cid: 'cid1' })])]); U.optApply(S2, q, ctx); assert.strictEqual(S2.deps[0].costs.tot, 1000); assert.strictEqual((S2.deps[0].rbo || []).length, 0);
  // extra
  const S3 = ST([dep([])]); U.optApply(S3, { id: 'c2', fn: 'addRentaExterna', args: [{ av: '9100', clave: '', empresa: 'Otra', barco: 'Lancha', monto: 800, cid: 'c2' }] }, ctx);
  assert.strictEqual(U.rbList(S3.deps[0]).length, 1); assert.strictEqual(S3.deps[0].costs.tot, 1800);
  U.optApply(S3, { id: 'c3', fn: 'anularRentaExterna', args: ['q:c2', 'x'] }, ctx); assert.strictEqual(S3.deps[0].rbo.length, 0); assert.strictEqual(S3.deps[0].costs.tot, 1000);
  // annul an app value of a crew member: marked "anulando…", never invented
  const S4 = ST([dep([Object.assign({}, E1, { src: 'app', id: 'RE9' })])]); U.optApply(S4, { id: 'c4', fn: 'anularRentaExterna', args: ['RE9', 'x'] }, ctx); assert.ok(S4.deps[0].costs.ext[0].anul);
});
test('client rbBase: before the server has costs, the external crew member gives the line (pending without amount)', () => {
  const d = { id: '1', costs: null, crew: [{ n: 'Capitan Externo', ext: true, bc: 'Alianza', emp: '', monto: null }, { n: 'Luis' }] };
  const l = J(U.rbList(d)); assert.strictEqual(l.length, 1); assert.deepStrictEqual([l[0].barco, l[0].pend, l[0].clave], ['Alianza', true, 'capitan externo']);
});
test('client extGrupos: grouped by empresa ("Sin empresa" last), subtotal per company and total; "Se debe a" never a bare number', () => {
  const x = (emp, bc, d, t, m) => ({ emp, bc, d, time: t, item: 'Tour', monto: m });
  const g = J(U.extGrupos([x('Alianza', 'San Ángel', '2026-03-11', '09:00', 2700), x('', 'Lancha', '2026-03-10', '09:00', 800), x('Alianza', 'La Reina', '2026-03-10', '14:00', 3000), x('Bacalar Boats', 'X', '2026-03-12', '09:00', null)]));
  assert.deepStrictEqual(g.groups.map(a => [a.name, a.sub, a.rows.length]), [['Alianza', 5700, 2], ['Bacalar Boats', 0, 1], ['Sin empresa', 800, 1]]); assert.strictEqual(g.total, 6500);
  assert.deepStrictEqual(g.groups[0].rows.map(r => r.bc), ['La Reina', 'San Ángel'], 'sorted by date and time');
  assert.strictEqual(U.extDebe({ who: '2700' }), ''); assert.strictEqual(U.extDebe({ who: '$2,700' }), ''); assert.strictEqual(U.extDebe({ who: 'Juan Pérez' }), 'Juan Pérez'); assert.strictEqual(U.extDebe({}), '');
});
test('client wiring: Costos "+ Renta de barco", Renta de barco sheet with datalist, anular with motivo, queue labels, no config screen, versions', () => {
  ['data-rbnew=', '+ Renta de barco', 'data-rbo=', 'data-rban=', "sheet('Renta de barco'", 'list="rbEL"', 'list="rbBL"', '<datalist', "enqueue('addRentaExterna'", "enqueue('anularRentaExterna'", 'falta costo', 'Motivo (obligatorio)', "can('ajustes')", 'Sin empresa', 'extGroups(ext)', 'incluido en Renta de barco', 'extLabel(x)'].forEach(k => assert.ok(html.indexOf(k) >= 0, k));
  assert.ok(!/srv\('addRentaExterna'|act\('addRentaExterna'/.test(html), 'writes only through the queue');
  assert.ok(!/Se debe a: \$\{esc\(x\.note\)\}/.test(html), 'raw note no longer printed as "Se debe a"');
  assert.ok(!/catálogo|Catálogo de (empresas|barcos)/.test(html.slice(html.indexOf('function openRb'), html.indexOf('function rbAnular'))), 'no catalog / config list');
  const vH = /const APP_VER='(v\d+)'/.exec(html)[1], vS = /const CACHE = 'al-ops-(v\d+)'/.exec(sw)[1]; assert.ok(vH === vS && +vH.slice(1) >= 63);
  assert.ok(/addRentaExterna:'Renta de barco'/.test(html) && /anularRentaExterna:'Anulación de renta'/.test(html));
});
test('docs/index.html main script parses (no duplicate top-level declarations)', () => {
  const m = /<script>\n\(\(\)=>\{[\s\S]*?\n<\/script>/.exec(html); assert.ok(m);
  new vm.Script(m[0].replace(/^<script>\n/, '').replace(/\n<\/script>$/, ''));
});
