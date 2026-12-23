// Round 134: one Activos screen (plate, month numbers, four sections) and the inventory of each boat.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { J, test } = require('./lib'), { env } = require('./round101.test.js');
const html = fs.readFileSync(path.join(__dirname, '..', 'docs/index.html'), 'utf8');
const E = require('./lib').loadNew().ex;
const A = (id, nombre, tipo) => ({ id, nombre, tipo, barco: nombre });

test('round134: month numbers per boat — split by people, gasoline by each boat\'s own L/h, only that month and not the future', () => {
  const assets = [A('F', 'La Flaca', 'ponton'), A('R', 'El Rey', 'ponton'), A('M', 'Moto', 'moto')];
  const d = o => Object.assign({ fecha: '2026-12-10', activas: 1, sg: false, dur: 3, neto: 3000, costo: 1300, gasMxn: 300, gasL: 12, names: ['Ponton _ La Flaca', 'Ponton _ El Rey'], res: [{ name: 'Ponton _ La Flaca', n: 10 }, { name: 'Ponton _ El Rey', n: 5 }], hm: [{ barco: 'La Flaca', s: 100, r: 103.5 }, { barco: 'El Rey', s: 50, r: 40 }] }, o);
  const s = J(E.actStats_({ assets, mes: '2026-12', today: '2026-12-23', rate: b => b === 'La Flaca' ? 4 : 2, mant: [{ id: 'F', d: '2026-12-05', v: 200 }, { id: 'M', d: '2026-12-06', v: 90 }, { id: 'F', d: '2026-11-05', v: 999 }],
    deps: [d({}), d({ fecha: '2026-11-30' }), d({ fecha: '2026-12-30' }), d({ sg: true }), d({ activas: 0, neto: 500, costo: 0, gasMxn: 0, gasL: 0, names: ['La Flaca'], res: [], hm: [] })] }));
  assert.strictEqual(s.F.ingreso, 2500, '3000 × 10/15 + money kept of a cancelled one'); assert.strictEqual(s.R.ingreso, 1000);
  assert.deepStrictEqual([s.F.gasMxn, s.R.gasMxn, s.F.gasL], [200, 100, 8]);
  assert.strictEqual(Math.round((s.F.gastos + s.R.gastos) * 100) / 100, 1300, 'nothing lost or counted twice');
  assert.deepStrictEqual([s.F.tours, s.F.pax, s.F.horas, s.F.motor, s.F.mant], [1, 10, 3, 3.5, 200]);
  assert.strictEqual(s.R.motor, null, 'an impossible reading is not counted');
  assert.strictEqual(s.F.efic, Math.round(2500 / (s.F.gastos + 200) * 100) / 100); assert.deepStrictEqual(s.M, { mant: 90 });
});
test('round134: inventory — add, photo, edit, review with something missing, complete again, remove; retries do nothing twice', () => {
  const v = env(), aid = v.api('saveActivo', '0000', { nombre: 'La Flaca', tipo: 'ponton', barco: 'La Flaca', cid: 'a1' }).id, up = [];
  v.G.ctx.DriveApp = { getFoldersByName: () => ({ hasNext: () => true, next: () => ({ createFile: b => { up.push(1); return { getUrl: () => 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWx/view' }; } }) }) };
  const p = { activoId: aid, nombre: 'Chalecos adulto', cantidad: 14, grupo: 'Seguridad', cid: 'c1', img: 'data:image/jpeg;base64,AAAA', mini: 'data:image/jpeg;base64,BBBB' };
  const id = v.api('saveInventario', '1234', p).id; assert.ok(v.api('saveInventario', '1234', p).dup); assert.strictEqual(up.length, 1);
  v.api('saveInventario', '1234', { activoId: aid, nombre: 'Ancla', cantidad: 1, grupo: 'Navegación', cid: 'c2' });
  let d = v.api('getInventario', '1234', aid); assert.strictEqual(d.items.length, 2);
  assert.deepStrictEqual([d.items[0].cant, d.items[0].hay, d.items[0].mini, d.items[0].foto.split('~')[0]], [14, 14, p.mini, id]);
  const rv = { activoId: aid, items: d.items.map(x => ({ id: x.id, hay: x.nombre === 'Ancla' ? 1 : 13 })), cid: 'r1' };
  assert.strictEqual(v.api('revisarInventario', '1234', rv).faltan, 1); assert.ok(v.api('revisarInventario', '1234', rv).dup); assert.strictEqual(v.rows('Inventario revisiones').length, 1);
  d = v.api('getInventario', '1234', aid); assert.deepStrictEqual([d.items[0].hay, d.items[0].falta, d.por], [13, 1, 'Jesús']);
  const inv = v.api('getActivos', '1234').activos.find(a => a.id === aid).inv; assert.deepStrictEqual([inv.n, inv.faltan], [2, [{ nombre: 'Chalecos adulto', n: 1 }]]);
  v.api('saveInventario', '1234', { id, activoId: aid, nombre: 'Chalecos adulto', cantidad: 14, grupo: 'Seguridad', cid: 'c3' }); assert.strictEqual(v.api('getInventario', '1234', aid).items[0].falta, 1, 'editing the name keeps the warning');
  v.api('saveInventario', '1234', { id, activoId: aid, nombre: 'Chalecos adulto', cantidad: 14, grupo: 'Seguridad', completo: true, cid: 'c4' }); assert.strictEqual(v.api('getInventario', '1234', aid).items[0].falta, 0);
  v.api('quitarInventario', '1234', id); assert.strictEqual(v.api('getInventario', '1234', aid).items.length, 1); assert.strictEqual(v.rows('Inventario activos').length, 2, 'the row stays');
  assert.ok(/qué es/.test(v.err('saveInventario', '1234', { activoId: aid, nombre: '', cid: 'x' }))); assert.ok(/entero/.test(v.err('saveInventario', '1234', { activoId: aid, nombre: 'a', cantidad: 1.5, cid: 'y' })));
});
test('round134: new fields (marca, año, casco, año del motor, cantidad); an older app that does not send them erases nothing', () => {
  const v = env(), f = { nombre: 'La Flaca', tipo: 'ponton', marca: 'Bennington', anio: '2019', casco: 'HIN1', motores: [{ modelo: 'Yamaha 115 HP', serie: 'S1', tipo: 'Fuera de borda', anio: '2020' }], cid: 'a1' };
  const id = v.api('saveActivo', '0000', f).id, g = k => v.api('getActivos', '0000').activos.find(a => a.id === (k || id));
  assert.deepStrictEqual([g().marca, g().anio, g().casco, g().motores[0].anio], ['Bennington', '2019', 'HIN1', '2020']);
  v.api('saveActivo', '0000', { id, nombre: 'La Flaca', tipo: 'ponton', motores: f.motores }); assert.strictEqual(g().marca, 'Bennington');
  const k = v.api('saveActivo', '0000', { nombre: 'Tablas', tipo: 'paddle', cantidad: '18', cid: 'a2' }).id; assert.deepStrictEqual([g(k).cantidad, g(k).equipo], [18, true]);
  assert.ok(/entero/.test(v.err('saveActivo', '0000', { nombre: 'X', tipo: 'equipo', cantidad: 'dos', cid: 'a3' })));
});
test('round134: activosStats answers for every active asset and refuses months out of range', () => {
  const v = env(), id = v.api('saveActivo', '0000', { nombre: 'La Flaca', tipo: 'ponton', barco: 'La Flaca', cid: 'a1' }).id, r = v.api('activosStats', '1234', '');
  assert.ok(r.stats[id] && r.stats[id].tours >= 0 && /^\d{4}-\d{2}$/.test(r.mes)); assert.ok(/rango/.test(v.err('activosStats', '1234', '2020-01')));
});
test('round134: client — warnings in order with their section, groups, plate without repeating the top line', () => {
  const src = html.slice(html.indexOf('// ==PURE-BEGIN=='), html.indexOf('// ==PURE-END=='));
  const cut = (a, b) => html.slice(html.indexOf(a), html.indexOf(b, html.indexOf(a)));
  const c = { MON: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'], num: n => String(n), pd: s => { const x = s.split('-'); return new Date(+x[0], x[1] - 1, +x[2]); }, TODAY: '2026-12-23' };
  vm.createContext(c); vm.runInContext(cut('const ACT_TIPO_L=', '// Estado de un documento en palabras') + ';this.U={actWarn,actGrupos,actPlaca,actTop,invTxt}', c); const U = c.U;
  const a = { tipo: 'ponton', marina: 'Yak', matricula: '1', motores: [{ modelo: 'Yamaha 115 HP', tipo: 'Fuera de borda' }], docs: [{ documento: 'Seguro de daños a terceros', corto: 'Seguro daños a terceros', estado: 'por vencer', vence: '2027-01-19', dias: 27 }], inv: { faltan: [{ nombre: 'Chalecos adulto', n: 1 }] } };
  const w = J(U.actWarn(a, { prev: [{ nombre: 'Servicio de motor', estado: 'vencido' }], correctivos: [] }));
  assert.deepStrictEqual(w.map(x => x.k + x.n + ' ' + x.t), ['prevr Servicio de motor: vencido', 'doco Seguro daños a terceros vence 19 ene', 'invo Falta 1 · Chalecos adulto']);
  assert.deepStrictEqual(J(U.actWarn({ docs: [] }, null)), []);
  assert.strictEqual(U.actTop(a), 'Pontón · Yamaha 115 HP · Yak'); assert.ok(!U.actPlaca(a).some(x => /Yamaha|Yak|Pontón/.test(x[1] || '')));
  assert.deepStrictEqual(J(U.actGrupos([{ tipo: 'velero' }, { tipo: 'otro' }, { tipo: 'equipo' }]).map(g => g.l.length)), [1, 1, 0, 0, 1]);
  assert.ok(!/row\('mant','wrench'/.test(html) && !/mantotros/.test(html), 'one screen only');
});
