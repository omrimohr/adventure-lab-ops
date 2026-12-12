// Round 77: Activos identification (placa / VIN / número de motor for vehicles, matrícula + motors list for boats) and the one-time migration (empty constant).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { loadNew, loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs');
const E = loadNew().ex;

test('round 77: APP_VER = CACHE (v71 or later)', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 71);
});
test('ACT_HEADERS: cid column stays 12, Round 76b columns kept, new ones appended at the END', () => {
  const h = E.ACT_HEADERS;
  assert.strictEqual(h[11], 'ID cliente'); assert.deepStrictEqual(J(h.slice(12)), ['Motor', 'Tipo de motor', 'Número de serie', 'Placa', 'VIN / chasis', 'Número de motor', 'Matrícula', 'Motores']);
});
const row = o => { const r = new Array(E.ACT_HEADERS.length).fill(''); Object.keys(o).forEach(k => { r[E.ACT_HEADERS.indexOf(k)] = o[k]; }); return r; };
test('actFromRows_: boat with Motores JSON → motors list; empty JSON falls back to the 76b columns as motor #1', () => {
  const [a, b] = E.actFromRows_([row({ ID: 'B1', Nombre: 'Huracán', Tipo: 'velero', Matrícula: '123', Motores: JSON.stringify([{ modelo: 'X', serie: 'S1', tipo: 'fuera de borda' }, { modelo: 'Y', serie: '', tipo: '' }, { modelo: '', serie: '', tipo: '' }]) }),
    row({ ID: 'B2', Nombre: 'El Rey', Tipo: 'ponton', Motor: 'Yamaha 70', 'Tipo de motor': 'fuera de borda', 'Número de serie': 'ZZ9' })]);
  assert.deepStrictEqual(J(a.motores), [{ modelo: 'X', serie: 'S1', tipo: 'fuera de borda' }, { modelo: 'Y', serie: '', tipo: '' }]); assert.strictEqual(a.matricula, '123');
  assert.deepStrictEqual(J(b.motores), [{ modelo: 'Yamaha 70', serie: 'ZZ9', tipo: 'fuera de borda' }]);
});
test('actFromRows_: vehicle uses its own columns, legacy Número de serie / Motor are the fallback; boat fields blank', () => {
  const [v, w] = E.actFromRows_([row({ ID: 'V1', Nombre: 'Moto', Tipo: 'moto', Placa: 'P-1', 'VIN / chasis': 'VIN1', 'Número de motor': 'MN1', Matrícula: 'ignored' }), row({ ID: 'V2', Nombre: 'Auto', Tipo: 'auto', Motor: 'm', 'Número de serie': 's' })]);
  assert.deepStrictEqual([v.placa, v.vin, v.motorNum, v.matricula, v.motores.length], ['P-1', 'VIN1', 'MN1', '', 0]);
  assert.deepStrictEqual([w.vin, w.motorNum, w.placa], ['s', 'm', '']);
});
test('normActivo_: boat keeps matrícula + non-empty motors (max 4), mirrors motor #1 in the legacy columns, drops vehicle fields', () => {
  const f = E.normActivo_({ nombre: 'Huracán', tipo: 'velero', matricula: ' 23063573142 ', placa: 'X', vin: 'Y', motores: [{ modelo: 'Suzuki', serie: 's', tipo: 'fuera de borda' }, { modelo: '', serie: '', tipo: '' }, { modelo: 'B', serie: '', tipo: '' }, { modelo: 'C' }, { modelo: 'D' }, { modelo: 'E' }] });
  assert.strictEqual(f.matricula, '23063573142'); assert.strictEqual(f.placa, ''); assert.strictEqual(f.vin, ''); assert.strictEqual(f.motores.length, 4);
  assert.deepStrictEqual([f.motor, f.tipoMotor, f.serie], ['Suzuki', 'fuera de borda', 's']);
});
test('normActivo_: vehicle keeps placa / VIN / número de motor, drops motors and matrícula, clears the legacy columns', () => {
  const f = E.normActivo_({ nombre: 'Moto Honda', tipo: 'moto', placa: 'ABC-12-34', vin: 'V', motorNum: 'M', matricula: 'm', motores: [{ modelo: 'x' }], barco: 'El Rey' });
  assert.deepStrictEqual([f.placa, f.vin, f.motorNum, f.matricula, f.motores.length, f.motor, f.serie, f.barco], ['ABC-12-34', 'V', 'M', '', 0, '', '', '']);
});
test('normActivo_: an old client (76b payload motor / tipoMotor / serie) still works: boat → motor #1, vehicle → número de motor / VIN', () => {
  const b = E.normActivo_({ nombre: 'A', tipo: 'hobie', motor: 'Suzuki', tipoMotor: 'fb', serie: 'S' }), v = E.normActivo_({ nombre: 'M', tipo: 'moto', motor: 'mm', serie: 'ss' });
  assert.deepStrictEqual(J(b.motores), [{ modelo: 'Suzuki', serie: 'S', tipo: 'fb' }]); assert.deepStrictEqual([v.vin, v.motorNum], ['ss', 'mm']);
});

// ---- end to end with the fake spreadsheet ----
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss), p2 = n => String(n).padStart(2, '0');
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  fe.Utilities = { formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() - 5 * 3600000), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return pt.replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: {}, computeDigest: (alg, x) => Array.from(require('crypto').createHash('sha1').update(String(x), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)), base64Decode: s => Buffer.from(s, 'base64'), newBlob: (b, mt, name) => ({ b, mt, name }) };
  const G = loadGs([read('apps-script/Code.gs'), read('apps-script/app.gs'), read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), read('apps-script/activos.gs')], fe), rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  G.ex.getData('0000', '2026-12-01', '2026-12-31', { nocache: true });
  return { ss, G, fe, rows, api: (fn, ...a) => { const r = JSON.parse(G.ex.doPost({ postData: { contents: JSON.stringify({ type: 'api', fn, args: a }) } }).text); if (!r.ok) throw new Error(r.error); return r.result; } };
}
test('saveActivo + getActivos: boat with 2 motors and a vehicle round-trip, ref for the list row, empty values hidden', () => {
  const e = env();
  e.api('saveActivo', '0000', { cid: 'c1', nombre: 'Barco Demo', tipo: 'velero', matricula: 'MAT-1', motores: [{ modelo: 'M1', serie: 'S1', tipo: 'fuera de borda' }, { modelo: 'M2', serie: '', tipo: '' }] });
  e.api('saveActivo', '0000', { cid: 'c2', nombre: 'Moto Demo', tipo: 'moto', placa: 'PL-1', vin: 'VIN-1', motorNum: 'MN-1', motores: [{ modelo: 'zz' }] });
  e.api('saveActivo', '0000', { cid: 'c3', nombre: 'Sin datos', tipo: 'auto' });
  const L = e.api('getActivos', '0000').activos, by = n => L.find(a => a.nombre === n);
  const b = by('Barco Demo'), m = by('Moto Demo'), s = by('Sin datos');
  assert.strictEqual(b.ref, 'MAT-1'); assert.strictEqual(b.motores.length, 2); assert.strictEqual(b.vehiculo, false);
  assert.deepStrictEqual([m.ref, m.vin, m.motorNum, m.motores.length], ['PL-1', 'VIN-1', 'MN-1', 0]); assert.strictEqual(s.ref, '');
  const sh = e.ss.getSheetByName('Activos')._d.rows, hdr = sh[0], r = sh.find(x => x[1] === 'Barco Demo');
  assert.strictEqual(r[11], 'c1'); assert.strictEqual(r[12], 'M1'); assert.strictEqual(r[hdr.indexOf('Matrícula')], 'MAT-1');
  assert.strictEqual(JSON.parse(r[hdr.indexOf('Motores')]).length, 2);
  // edit: remove the 2nd motor, switch nothing else
  e.api('saveActivo', '0000', { id: b.id, nombre: 'Barco Demo', tipo: 'velero', matricula: 'MAT-1', motores: [{ modelo: 'M1', serie: 'S1', tipo: 'fuera de borda' }] });
  assert.strictEqual(e.api('getActivos', '0000').activos.find(a => a.nombre === 'Barco Demo').motores.length, 1);
});
test('older sheet (15 columns): reading works and saving writes the new headers + values; cid column unchanged', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const sh = e.ss.getSheetByName('Activos'); sh._d.rows[0] = sh._d.rows[0].slice(0, 15); sh._d.rows = sh._d.rows.map(r => r.slice(0, 15));
  sh.getLastColumn = () => 15; // like a real sheet whose content is only 15 columns wide (the fake pads reads)
  const id = e.api('getActivos', '0000').activos.find(a => a.nombre === 'Huracán').id;
  e.api('saveActivo', '0000', { id, nombre: 'Huracán', tipo: 'velero', matricula: 'M-9', motores: [{ modelo: 'Suzuki', serie: 'S', tipo: 'fb' }] });
  assert.strictEqual(sh._d.rows[0].length, E.ACT_HEADERS.length); assert.strictEqual(sh._d.rows[0][19], 'Motores');
  assert.strictEqual(e.api('getActivos', '0000').activos.find(a => a.id === id).matricula, 'M-9');
});

// ---- migration ----
test('ACT_IDENT_20261212_ holds the 9 approved boats (owner 12 Dec); real run fills matrícula + motor of each seeded boat, guard set', () => {
  const C = J(E.ACT_IDENT_20261212_); assert.strictEqual(Object.keys(C).length, 9);
  assert.strictEqual(C['AC-11024041744'].motores[0].serie, '1117F631D');
  assert.ok(Object.values(C).every(v => v.matricula && v.motores.length === 1));
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  e.G.ex.migrateActivosIdent20261212_(e.ss);
  assert.strictEqual(e.fe.props.MIG_R77_ID, '1');
  const A = e.api('getActivos', '0000').activos, hur = A.find(a => a.id === 'AC-11015623333');
  assert.strictEqual(hur.matricula, '23063573142'); assert.strictEqual(hur.motores[0].modelo, 'Suzuki 30 HP (22.37 kW)');
  assert.ok(/migrateActivosIdent20261212_/.test(code.slice(code.indexOf('function rebuildPrep_'), code.indexOf('const SISTEMA_TAB'))), 'called from rebuildPrep_');
});
test('migration with a sample constant: fills only EMPTY cells, never overwrites, bumps DATA_VER, guard set, rerun = skipped', () => {
  const e = env(); e.G.ex.migrateActivosSeed20261211_(e.ss);
  const A = e.api('getActivos', '0000').activos, id = n => A.find(a => a.nombre === n).id;
  // existing values that must survive: Huracán has a matrícula already, El Rey a legacy motor, a moto already has a placa
  e.api('saveActivo', '0000', { id: id('Huracán'), nombre: 'Huracán', tipo: 'velero', matricula: 'KEEP-ME' });
  e.api('saveActivo', '0000', { id: id('El Rey'), nombre: 'El Rey', tipo: 'ponton', motores: [{ modelo: 'Yamaha', serie: '', tipo: '' }] });
  e.api('saveActivo', '0000', { id: id('Moto Honda'), nombre: 'Moto Honda', tipo: 'moto', placa: 'KEEP-PL' });
  const ident = {}; ident[id('Huracán')] = { matricula: 'NEW-1', motores: [{ modelo: 'S', serie: 's1', tipo: 'fb' }], placa: 'wrong-kind' };
  ident[id('El Rey')] = { matricula: 'NEW-2', motores: [{ modelo: 'Other', serie: 'x', tipo: '' }] };
  ident[id('Moto Honda')] = { placa: 'NEW-PL', vin: 'VIN-NEW', motorNum: 'MN-NEW', matricula: 'wrong-kind' };
  ident[id('La Flaca')] = { matricula: 'MAT-F', motores: [{ modelo: 'Yamaha', serie: '', tipo: 'fuera de borda' }, { modelo: 'Yamaha 2', serie: '', tipo: '' }] };
  const dv0 = e.fe.props.DATA_VER;
  const r = J(e.G.ex.migrateActivosIdent20261212_(e.ss, ident));
  const L = e.api('getActivos', '0000').activos, by = n => L.find(a => a.nombre === n);
  assert.strictEqual(by('Huracán').matricula, 'KEEP-ME', 'matrícula not overwritten'); assert.deepStrictEqual(J(by('Huracán').motores), [{ modelo: 'S', serie: 's1', tipo: 'fb' }], 'empty motors filled');
  assert.strictEqual(by('Huracán').placa, '', 'vehicle field ignored for a boat');
  assert.strictEqual(by('El Rey').matricula, 'NEW-2'); assert.deepStrictEqual(J(by('El Rey').motores), [{ modelo: 'Yamaha', serie: '', tipo: '' }], 'existing motor kept (not overwritten)');
  const mh = by('Moto Honda'); assert.deepStrictEqual([mh.placa, mh.vin, mh.motorNum, mh.matricula], ['KEEP-PL', 'VIN-NEW', 'MN-NEW', '']);
  assert.strictEqual(by('La Flaca').motores.length, 2); assert.strictEqual(by('La Flaca').ref, 'MAT-F');
  assert.ok(r.omitidos.some(o => o.campo === 'motores') && r.omitidos.some(o => o.campo === 'placa'));
  assert.notStrictEqual(e.fe.props.DATA_VER, dv0, 'DATA_VER bumped');
  assert.strictEqual(e.fe.props.MIG_R77_ID, '1'); assert.deepStrictEqual(J(e.G.ex.migrateActivosIdent20261212_(e.ss, ident)), { skipped: true });
});
test('migration: an unknown asset id keeps the guard unset (retries) and writes nothing for it; planActivosIdent_ is pure', () => {
  const plan = E.planActivosIdent_([{ id: 'A', tipo: 'velero', row: 2, placa: '', vin: '', motorNum: '', matricula: '', motores: [], motor: '', tipoMotor: '', serie: '', motoresJson: '' }], { A: { matricula: 'm' }, GHOST: { matricula: 'x' } });
  assert.deepStrictEqual(J(plan.writes), [{ row: 2, col: 19, value: 'm' }]); assert.deepStrictEqual(J(plan.sinActivo), ['GHOST']);
});

// ---- client wiring ----
test('client: list row "Moto · placa" / "Velero · matrícula", Detalles with motors, edit sheet with "+ Motor", optimistic row carries the new fields', () => {
  assert.ok(/ACT_TIPO_L\[a\.tipo\]\|\|esc\(a\.tipo\)\}\$\{a\.ref\?` · \$\{esc\(a\.ref\)\}`/.test(html));
  assert.ok(/function actDetalles\(a\)/.test(html) && /data-aemadd/.test(html) && /data-aemrm/.test(html) && /id="aePl"/.test(html) && /id="aeMt"/.test(html));
  const sa = html.slice(html.indexOf('function saveActEdit'), html.indexOf('// ===== Estimados'));
  assert.ok(/motores:ae\.motores/.test(sa) && /placa:\$\('aePl'\)/.test(sa));
  assert.ok(/motores:p\.motores\|\|\[\],ref:/.test(html));
});
test('client pure helpers: actDetalles hides empty values, numbers motors only when there are several', () => {
  const m = /function actDetalles\(a\)\{[\s\S]*?\n\}/.exec(html)[0], ACT_TIPO_L = { velero: 'Velero', moto: 'Moto' };
  const f = new Function('ACT_TIPO_L', m + '; return actDetalles;')(ACT_TIPO_L);
  const one = f({ tipo: 'velero', vehiculo: false, matricula: 'M1', motores: [{ modelo: 'Suzuki', serie: 'S', tipo: '' }] }).filter(x => x[1]).map(x => x[0]);
  assert.deepStrictEqual(one, ['Tipo', 'Matrícula', 'Motor', 'Serie del motor']);
  const two = f({ tipo: 'velero', vehiculo: false, matricula: '', motores: [{ modelo: 'A' }, { modelo: 'B', serie: 'x' }] }).filter(x => x[1]).map(x => x[0]);
  assert.deepStrictEqual(two, ['Tipo', 'Motor 1', 'Motor 2', 'Serie del motor 2']);
  const v = f({ tipo: 'moto', vehiculo: true, placa: 'P', vin: 'V', motorNum: '' }).filter(x => x[1]).map(x => x[0]);
  assert.deepStrictEqual(v, ['Tipo', 'Placa', 'VIN / chasis']);
});
