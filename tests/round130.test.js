// Round 130: one preventive list per boat (toca / vencido), whichever-first rules, the owner's plan
const assert = require('assert'), zlib = require('zlib'), fs = require('fs'), path = require('path');
const { test, loadGs, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const dir = path.join(__dirname, '..', 'apps-script'), rd = f => fs.readFileSync(f, 'utf8');
const files = ['Code.gs', 'app.gs', 'vendedores.gs', 'activos.gs', 'activos_seed.gs'].map(f => rd(path.join(dir, f)));
const E = loadGs(files).ctx, html = rd(path.join(__dirname, '..', 'docs', 'index.html')), J = x => JSON.parse(JSON.stringify(x)), T = '2026-12-22';
const rule = o => Object.assign({ id: 'R', activoId: 'A', nombre: 'x', cada: 7, unidad: 'dias', avisar: 0, resp: 'Jesús', ultimo: '', activo: true, meses: null, incluye: '' }, o);
const hecho = (fecha, hm) => ({ id: 'H', reglaId: 'R', fecha, horometro: hm === undefined ? null : hm, creado: 1, anulado: false });
const est = (r, h, horas, ritmo, turs) => E.prevEstado_(rule(r), h || [], horas === undefined ? null : horas, ritmo || null, T, turs);
function utils() {
  const OFF = -5 * 3600000, p2 = n => String(n).padStart(2, '0');
  const blob = b => ({ _b: Buffer.from(b), getBytes: () => Array.from(Buffer.from(b)), getDataAsString: () => Buffer.from(b).toString('utf8') });
  return {
    DigestAlgorithm: { SHA_1: 'SHA_1' }, Charset: { UTF_8: 'UTF_8' },
    computeDigest: (a, s) => Array.from(require('crypto').createHash('sha1').update(String(s), 'utf8').digest()).map(b => (b > 127 ? b - 256 : b)),
    formatDate: (d, tz, pt) => { const x = new Date(new Date(d).getTime() + OFF), P = { yyyy: x.getUTCFullYear(), MM: p2(x.getUTCMonth() + 1), dd: p2(x.getUTCDate()), HH: p2(x.getUTCHours()), mm: p2(x.getUTCMinutes()) }; return String(pt).replace(/yyyy|MM|dd|HH|mm/g, k => P[k]); },
    newBlob: b => blob(typeof b === 'string' ? Buffer.from(b, 'utf8') : Buffer.from(b)),
    gzip: bl => blob(zlib.gzipSync(bl._b)), ungzip: bl => blob(zlib.gunzipSync(bl._b)),
    base64Encode: b => Buffer.from(b).toString('base64'), base64Decode: s => Array.from(Buffer.from(s, 'base64'))
  };
}
function cacheFake() {
  const store = {};
  return { getScriptCache: () => ({ get: k => (k in store ? store[k] : null), put: (k, v) => { store[k] = String(v); }, putAll: o => { Object.keys(o).forEach(k => { store[k] = String(o[k]); }); }, getAll: ks => { const r = {}; ks.forEach(k => { if (k in store) r[k] = store[k]; }); return r; }, remove: k => { delete store[k]; }, removeAll: ks => ks.forEach(k => delete store[k]) }) };
}
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = cacheFake(); fe.Utilities = utils();
  const G = loadGs(files, fe);
  const post = p => G.ex.doPost({ postData: { contents: JSON.stringify(p) } });
  F.DEPARTURES[9001].forEach(post);
  G.ex.ensureMapeos_(ss); G.ex.rebuildAll();
  G.ctx.ensureUsuarios_(ss);
  ss.getSheetByName('Usuarios').appendRow(['Jesús', '1234', 'op', 'sí']); ss.getSheetByName('Usuarios').appendRow(['Carlos', '5555', 'admin', 'sí']);
  G.ctx.bumpMapVer_(); G.ctx.bumpDataVer_();
  return { ss, fe, G, rows: n => { const sh = ss.getSheetByName(n); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; },
    api: (fn, pin, ...a) => { const r = JSON.parse(G.ctx.apiResponse_({ fn, args: [pin].concat(a) }).text); assert.ok(r.ok !== false && !r.error, fn + ': ' + JSON.stringify(r).slice(0, 200)); return r.result !== undefined ? r.result : r; },
    err: (fn, pin, ...a) => { const r = JSON.parse(G.ctx.apiResponse_({ fn, args: [pin].concat(a) }).text); return String(r.error || r.err || r.message || ''); } };
}
test('dates: toca from the due day for 4 days, vencido after; the bar', () => {
  assert.strictEqual(est({ ultimo: '2026-12-16' }).estado, 'ok');
  assert.strictEqual(est({ ultimo: '2026-12-15' }).estado, 'toca');
  assert.strictEqual(est({ ultimo: '2026-12-11' }).estado, 'toca');
  assert.strictEqual(est({ ultimo: '2026-12-10' }).estado, 'vencido');
  assert.strictEqual(est({ ultimo: '2026-12-19', cada: 6 }).pct, 50);
  assert.strictEqual(est({}).estado, 'sindato');
});
test('hours: margin by rate, whichever comes first, boats without hour meter', () => {
  const h = { cada: 100, unidad: 'horas' };
  assert.strictEqual(est(h, [hecho('2026-11-01', 1000)], 1105, 2).estado, 'toca');
  assert.strictEqual(est(h, [hecho('2026-11-01', 1000)], 1115, 2).estado, 'vencido');
  let s = est(Object.assign({ meses: 6 }, h), [hecho('2026-06-20', 1000)], 1030, 1);
  assert.strictEqual(s.estado, 'toca'); assert.strictEqual(s.via, 'f'); assert.strictEqual(s.next, '2026-12-20');
  s = est(Object.assign({ meses: 6 }, h), [hecho('2026-12-01', 1000)], 1090, 1); assert.ok(!s.via); assert.strictEqual(s.faltan, 10);
  const turs = { first: '2026-12-01', list: [{ f: '2026-12-05', h: 4 }, { f: '2026-12-10', h: 6 }, { f: '2026-12-20', h: 11 }] };
  s = est(h, [hecho('2026-12-08')], undefined, null, turs); assert.strictEqual(s.faltan, 83); assert.ok(s.aprox);
  s = est(h, [hecho('2026-11-10')], undefined, null, turs); assert.strictEqual(s.faltan, 58); // 42 days at 1 h/day
});
test('plan: tasks per kind of boat, small engines 50 h or 6 months, La Ramona only its engine; nothing twice; changed rules respected', () => {
  const A = (id, nombre, tipo) => ({ id, nombre, tipo, activo: true }), as = [A('1', 'El Rey', 'ponton'), A('2', 'Huracán', 'catamaran'), A('3', 'Tiamat', 'velero'), A('4', 'La Ramona', 'catamaran'), A('5', 'Baloo', 'otro'), A('6', 'Moto', 'moto')];
  const rs = as.slice(0, 4).map(a => rule({ id: 'M' + a.id, activoId: a.id, nombre: 'Servicio de motor', cada: 100, unidad: 'horas' }));
  const p = J(E.planPreventivoR130_(as, rs)), n = id => p.add.filter(x => x[0] === id).length;
  assert.deepStrictEqual(['1', '2', '3', '4', '5', '6'].map(n), [7, 8, 8, 0, 2, 0]);
  assert.deepStrictEqual(p.motor.map(m => [m.id, m.cada, m.meses]), [['M1', 100, null], ['M2', 100, null], ['M3', 50, 6]]);
  const all = rs.concat(p.add.map((x, i) => rule({ id: 'N' + i, activoId: x[0], nombre: x[1], cada: x[2], unidad: x[3] })));
  assert.strictEqual(E.planPreventivoR130_(as, all).add.length, 0);
  rs[2].cada = 80; assert.ok(!E.planPreventivoR130_(as, rs).motor.some(m => m.id === 'M3'));
});
test('bell: several jobs of one boat = one entry', () => {
  const g = J(E.prevAgrupa_([{ aid: 'a', boat: 'El Rey', resp: 'J', respOk: true, estado: 'vencido', rid: '1', texto: 'x' }, { aid: 'a', boat: 'El Rey', resp: 'J', respOk: true, estado: 'toca', rid: '2', texto: 'y' }, { aid: 'b', boat: 'B', resp: 'J', respOk: true, estado: 'toca', rid: '3', texto: 'z' }]));
  assert.deepStrictEqual(g.map(x => [x.rid, x.texto]), [['', 'El Rey: 2 mantenimientos por hacer · 1 vencido'], ['3', 'z']]);
  assert.strictEqual(E.prevAvisoTexto_({ nombre: 'Jarcia', boat: 'Huracán', unidad: 'meses', estado: 'toca', dias: -2 }), 'Jarcia · Huracán: ya toca · quedan 2 días');
});
test('client: order, boat summary, date calculation equal to the server, one-tap mark with undo', () => {
  const a = html.indexOf('// ==PURE-BEGIN=='), b = html.indexOf('// ==PURE-END=='), block = html.slice(html.lastIndexOf('// Ronda 130: mantenimiento preventivo en una', b), b);
  assert.ok(a > 0); const C = new Function(block + ';return {prevOrden,prevResumen,prevFechaCalc}')();
  assert.deepStrictEqual(C.prevOrden([{ nombre: 'a', estado: 'sindato' }, { nombre: 'b', estado: 'ok', dias: 3 }, { nombre: 'c', estado: 'toca', dias: 0 }, { nombre: 'd', estado: 'vencido', dias: -9 }]).map(x => x.nombre), ['d', 'c', 'b', 'a']);
  assert.deepStrictEqual(C.prevResumen([{ estado: 'vencido' }, { estado: 'toca' }]), ['1 vencido · 1 toca', 'redc']);
  assert.deepStrictEqual(C.prevResumen([{ estado: 'ok' }]), ['Al día', '']);
  [['dias', 7, '2026-12-14'], ['meses', 1, '2026-11-30'], ['meses', 3, '2026-11-30'], ['meses', 6, '2026-06-10']].forEach(x => { const c = C.prevFechaCalc({ unidad: x[0], cada: x[1] }, x[2], T), s = est({ unidad: x[0], cada: x[1], ultimo: x[2] }); ['next', 'dias', 'pct', 'estado'].forEach(k => assert.strictEqual(c[k], s[k], x + ' ' + k)); });
  assert.ok(/data-prevck/.test(html) && /deshacerPreventivo/.test(html) && /migratePreventivoR130_\(ss\)/.test(files[0]));
});
test('end to end: one-time plan on the real assets, mark hecho with a past date, undo, no hour meter', () => {
  const e = env(), jesus = '1234';
  e.G.ctx.migrateActivosSeed20261211_(e.ss); e.G.ctx.migratePreventivoSeed20261218_(e.ss);
  const r1 = e.G.ctx.migratePreventivoR130_(e.ss); assert.ok(r1.added > 40, JSON.stringify(r1)); assert.ok(e.G.ctx.migratePreventivoR130_(e.ss).skipped);
  let m = e.api('getMantenimiento', jesus); const B = n => m.boats.find(x => x.nombre === n);
  assert.strictEqual(B('El Rey').prev.length, 8); assert.strictEqual(B('La Ramona').prev.length, 1);
  const tm = B('Tiamat').prev.find(x => x.nombre === 'Servicio de motor'); assert.strictEqual(tm.cada, 50); assert.strictEqual(tm.meses, 6); assert.ok(/impulsor/.test(tm.incluye));
  assert.strictEqual((e.api('getData', jesus, '', '').salud || []).filter(a => a.tipo === 'preventivo').length, 0); // no dates yet = no alerts
  const v = B('El Rey').prev.find(x => x.nombre === 'Limpieza de viniles'), hoy = e.G.ctx.today_(), st = () => { m = e.api('getMantenimiento', jesus); return B('El Rey').prev.find(x => x.id === v.id); };
  e.api('hechoPreventivo', jesus, { reglaId: v.id, fecha: new Date(Date.parse(hoy) - 9 * 864e5).toISOString().slice(0, 10), cid: 'a1' }); assert.strictEqual(st().estado, 'toca');
  e.api('hechoPreventivo', jesus, { reglaId: v.id, fecha: hoy, cid: 'a2' }); assert.strictEqual(st().estado, 'ok');
  e.api('deshacerPreventivo', jesus, { cid: 'a2' }); assert.strictEqual(st().estado, 'toca');
  e.api('hechoPreventivo', jesus, { reglaId: tm.id, fecha: hoy, sinHm: true, cid: 'a3' });
  m = e.api('getMantenimiento', jesus); assert.strictEqual(B('Tiamat').prev.find(x => x.id === tm.id).estado, 'ok');
  e.api('savePreventivo', jesus, { id: v.id, activoId: B('El Rey').id, nombre: v.nombre, cada: 10, unidad: 'dias', avisar: 0, responsable: 'Jesús', ultimo: '', incluye: 'nuevo', meses: '', cid: 's1' });
  assert.strictEqual(st().incluye, 'nuevo'); assert.strictEqual(st().cada, 10);
});
