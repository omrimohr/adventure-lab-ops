// node tests/build-demo.js → /home/claude/demo/index.html (override with DEMO_OUT): docs/index.html as ONE self-contained file
// with a stubbed fetch (tests/demo-stub.js) answering every API fn from in-memory demo data. No network.
const fs = require('fs'), path = require('path');
const out = process.env.DEMO_OUT || '/home/claude/demo/index.html';
const html = fs.readFileSync(path.join(__dirname, '..', 'docs', 'index.html'), 'utf8');
let stub = fs.readFileSync(path.join(__dirname, 'demo-stub.js'), 'utf8');
// round 38: the weekly report of the demo is produced by the REAL server code (rptBuild_) over a realistic week (tests/report-fixture.js)
{
  const { loadNew, J } = require('./lib'), RF = require('./report-fixture'), E = loadNew().ex;
  const L = E.estLunes_(new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10));
  const prev = [1, 2, 3, 4].map(i => { const l = RF.day(L, -7 * i); return { lunes: l, fuente: i === 1 ? 'cerrada' : 'viva', flat: J(E.rptBuild_({ lunes: l, deps: RF.week(l, i === 1 ? 0.85 : 0.9), prev: [], compras: [], items: [], estRows: [], seed: {}, umbral: 5 })).flat }; });
  const dirty = RF.week(L, 1); dirty[2].alerts = 'No show: 1'; dirty[2].rev = null; dirty[3].res = [];
  const items = [{ id: 'mnt', group: 'Mantenimiento' }], C = (id, d, v, mant, barco) => ({ id, d, annulled: false, mant, barco, lines: [{ i: 'mnt', q: 1, p: v }] });
  const compras = [C('a', RF.day(L, 1), 1800, 'Preventivo', 'Huracán'), C('b', RF.day(L, 3), 950, 'Correctivo', 'La Flaca')];
  const estRows = [{ semana: L, concepto: 'gas_ponton', est: 6.1, real: 6.9, varp: 13.1, prom: 6.1, calc: RF.day(L, 7) + ' 08:00', nota: '' }, { semana: L, concepto: 'fruta_persona', est: 20, real: 21, varp: 5, prom: 20, calc: RF.day(L, 7) + ' 08:00', nota: '' }, { semana: L, concepto: 'cafe_g', est: 150, real: 171, varp: 14, prom: 150, calc: RF.day(L, 7) + ' 08:00', nota: '' }, { semana: L, concepto: 'gas_precio', est: 25, real: 24.4, varp: -2.4, prom: 25, calc: RF.day(L, 7) + ' 08:00', nota: '' }];
  const rep = J(E.rptBuild_({ lunes: L, deps: dirty, prev: prev, compras: compras, items: items, estRows: estRows, seed: J(E.estSeed_({})), umbral: 5, nowKey: RF.day(L, 8) + ' 12:00' }));
  rep.gate = J(E.rptGate_(dirty, RF.day(L, 8) + ' 12:00')); rep.gate.conteo = { req: true, done: false, falta: true, texto: 'Falta el conteo de stock del domingo' }; rep.gate.ok = false;
  stub = 'window.__DEMO_REPORT=' + JSON.stringify(rep) + ';\n' + stub;
}
// round 75: Activos of the demo = the real Monday seed through the real server functions
{
  const { loadNew, J } = require('./lib'), E = loadNew().ex, today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  const plan = E.planActivosSeed_(E.ACT_SEED_MONDAY_, {}, {}, new Date()), assets = E.actFromRows_(plan.activos), vers = E.actVersFromRows_(plan.docs);
  // round 77: demo identification. Boats: the values read from the documents (draft file, if present on this machine); vehicles have no documents, so ONE clearly labeled DEMO value set.
  try { const ID = JSON.parse(fs.readFileSync(process.env.DEMO_IDENT || '/home/claude/work/activos_ident.json', 'utf8')); assets.forEach(a => { const x = ID[a.id]; if (x) { a.matricula = x.matricula || ''; a.motores = x.motores || []; } }); } catch (e) {}
  const mj = assets.find(a => a.nombre === 'Moto Honda Jesús'); if (mj) { mj.placa = 'DEMO (no real)'; mj.vin = 'DEMO-VIN (no real)'; mj.motorNum = 'DEMO-MOTOR (no real)'; }
  const add = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10), win = [add(today, -21), today];
  // round 76: Huracán shows every status colour, a file on the current versions and older versions (collapsed in the document sheet)
  const hid = assets.find(a => a.nombre === 'Huracán').id, DRV = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view';
  vers.forEach(v => { if (v.activoId !== hid) return; if (/Responsabilidad/.test(v.documento)) { v.vence = add(today, 252); v.url = DRV; } if (/Permiso/.test(v.documento)) { v.vence = add(today, 12); v.url = DRV; } if (/Certificado nacional/.test(v.documento)) v.url = DRV; });
  [['Seguro de Responsabilidad Civil', add(today, -113), '2025-08-14'], ['Seguro de Responsabilidad Civil', add(today, -478), '2024-08-12'], ['Certificado nacional de seguridad', add(today, -200), '2025-10-01']].forEach((x, i) => vers.push({ id: 'DAold' + i, activoId: hid, documento: x[0], vence: x[1], noVence: false, url: DRV, impreso: false, subidoMs: Date.parse(x[2] + 'T15:00:00Z'), subido: x[2], por: 'Jesús', anulado: false, motivo: '', mondayId: '', cid: '', archMonday: null, desde: x[2], ix: 900 + i }));
  const docs = E.actDocsPorActivo_(vers);
  const avisos = E.actAvisos_(assets, docs, today).concat([['El Rey', 12], ['La Flaca', 5], ['Barracuda', 20], ['La Ramona', 0]].map(x => ({ aid: assets.find(a => a.nombre === x[0]).id, texto: E.actAvisoTexto_({ nombre: x[0] }, { documento: 'Seguro de Responsabilidad Civil', actual: { vence: add(today, x[1]) } }, today) })));
  stub = 'window.__DEMO_AVISOS=' + JSON.stringify(avisos.map(a => ({ nivel: 'warn', tipo: 'activos', rol: 'todos', texto: a.texto, aid: a.aid }))) + ';\n' + stub;
  const res = E.actResumen_(assets, docs, [], today, win[0], add(today, 7));
  const lista = assets.map(a => J(E.actPerfil_(a, docs[a.id] || [], [], today)));
  lista.forEach(a => { if (a.nombre === 'La Flaca') a.inv = { n: 8, faltan: [{ nombre: 'Chalecos adulto', n: 1 }], fecha: '2026-12-21', por: 'Angelica' }; });
  const L = E.estLunes_(today), k = assets.map(a => E.actKpi_(a, docs[a.id] || [], [], L, add(L, 6), today)), fuera = k.reduce((t, x) => t + x.fuera, 0);
  stub = 'window.__DEMO_ACT=' + JSON.stringify({ ok: true, today: today, activos: lista, tipos: E.ACT_TIPOS, docNombres: ['Seguro de Responsabilidad Civil', 'Permiso náutico'], resumen: {} }) + ';window.__DEMO_ND=' + JSON.stringify({ nd: J(res.nd), hoy: res.hoy }) + ';window.__DEMO_FLOTA=' + JSON.stringify({ fuera: fuera, dias: k.reduce((t, x) => t + x.dias, 0), activos: assets.map((a, i) => ({ nombre: a.nombre, fuera: k[i].fuera })).filter(x => x.fuera) }) + ';\n' + stub;
  // round 85: Mantenimiento of the demo = the real mantResumen_ over the seed assets (demo availability ids 9000/9001 exist in the demo stub)
  {
    const A = n => assets.find(x => x.nombre === n), mon = today.slice(0, 7) + '-', yr = today.slice(0, 4) + '-', dd = n => add(today, n);
    const items = [{ id: 'mnt', group: 'Mantenimiento' }], C = (id, d, v, mant, barco) => ({ id, d, annulled: false, mant, barco, lines: [{ i: 'mnt', q: 1, p: v }] });
    const compras = [C('m1', mon + '03', 1850, 'Preventivo', 'Huracán'), C('m2', mon + '02', 450, 'Preventivo', 'Barracuda'), C('m3', mon + '05', 2100, 'Correctivo', 'La Flaca'), C('m4', mon + '04', 1350, 'Correctivo', 'El Rey'),
      C('m5', mon + '06', 1240, 'Preventivo', 'El Cormorán'), C('m6', mon + '07', 380, 'Preventivo', 'Tiamat'), C('m7', mon + '07', 120, 'Preventivo', 'Hobie Cat'), C('m8', yr + '02-10', 18700, 'Preventivo', 'Huracán')];
    const corr = [
      { id: 'CO1', activoId: A('El Rey').id, texto: 'Falla de la bomba de agua del motor', fuera: true, desde: dd(-2), hasta: '', costo: 1350, resolucion: '', estado: 'abierto', por: 'Jesús', cerradoPor: '', creado: 3, anulado: false },
      { id: 'CO2', activoId: A('Huracán').id, texto: 'Cambio de hélice (golpe en el fondo)', fuera: true, desde: dd(-40), hasta: dd(-37), costo: 4200, resolucion: 'Hélice nueva instalada', estado: 'cerrado', por: 'Omri', cerradoPor: 'Omri', creado: 1, anulado: false },
      { id: 'CO3', activoId: A('Huracán').id, texto: 'Fuga de aceite en la caja reductora', fuera: false, desde: dd(-12), hasta: dd(-10), costo: 2030, resolucion: 'Sello cambiado', estado: 'cerrado', por: 'Jesús', cerradoPor: 'Jesús', creado: 2, anulado: false },
      { id: 'CO4', activoId: A('Barracuda').id, texto: 'Se dañó el cabo de proa', fuera: false, desde: dd(-1), hasta: '', costo: null, resolucion: '', estado: 'abierto', por: 'Jesús', cerradoPor: '', creado: 3, anulado: false, incId: 'IN-demo', faltaCosto: true }];
    const S = (av, n, hh, item, s0, r0) => ({ av: av, fecha: dd(n), hora: hh, item: item, t: Date.parse(dd(n) + 'T' + hh + ':00Z'), neto: 3200, names: ['Huracán'], hm: [{ barco: 'Huracán', s: s0, r: r0, h: r0 === null ? null : Math.round((r0 - s0) * 10) / 10 }] });
    const sal = [S('9000', -1, '09:00', 'Bacalar Lagoon Boat Tour', 1236.2, 1239.8), S('9001', -1, '10:30', 'Shared Sailing Tour', 1239.1, 1242.4), S('8002', -3, '14:30', 'Private Boat Tour', 1233.0, 1236.1), S('8003', -4, '11:00', 'Private Boat Tour', 1226.4, 1229.8), S('8004', -5, '09:30', 'Bacalar Lagoon Boat Tour', 1222.9, 1226.3)];
    // round 101: preventive plan of the demo = the real seed rule on every boat + one extra item on Huracán, through the real prevPlan_
    const usuarios = ['Omri', 'Carlos Navarro', 'Jesús', 'Angelica', 'Pedro Chan', 'Ignacio Arceo'];
    const prev = assets.filter(a => a.activo !== false && E.MANT_BOAT_TIPOS.indexOf(a.tipo) >= 0).map((a, i) => ({ id: 'PVd' + i, creado: i, activoId: a.id, nombre: 'Servicio de motor', cada: 100, unidad: 'horas', avisar: 7, resp: 'Jesús', ultimo: a.nombre === 'Barracuda' ? 900 : '', activo: true, cid: '', meses: null, incluye: '' }));
    { const pl = E.planPreventivoR130_(assets, prev), ds = [-14, -9, -8, -50, -73, -115, -40, -30]; pl.motor.forEach(m => { const r = prev.find(x => x.id === m.id); r.cada = m.cada; r.meses = m.meses; r.incluye = m.incluye; }); // round 130: the owner's plan with sample last dates
      pl.add.forEach((x, i) => { const n = { 'Jarcia completa': -38, 'Velas y trampolines': -33, 'Timones y orza': -17, 'Poleas, mordazas y winches': -17, 'Remolque': -115, 'Tornillería oxidada': -73, 'Limpieza de flotadores': -14, 'Limpieza de viniles': -9, 'Lavado a presión de pisos': -8, 'Lavado y UV de toldos': -50, 'Lavado y UV de velas': -82 }[x[1]] || -60, nm = assets.find(a => a.id === x[0]).nombre, ok = /Flaca|Barracuda/.test(nm); prev.push({ id: 'PVp' + i, creado: 50 + i, activoId: x[0], nombre: x[1], cada: x[2], unidad: x[3], avisar: 0, resp: 'Jesús', ultimo: x[3] === 'horas' || /Hobie/.test(nm) ? '' : dd(ok ? Math.max(n, -5) : n), activo: true, cid: '', meses: x[4] || null, incluye: x[5] }); }); }
    if (0) prev.push({ id: 'PVdx', creado: 99, activoId: A('Huracán').id, nombre: 'Limpieza de casco', cada: 3, unidad: 'meses', avisar: 7, resp: 'Carlos Navarro', ultimo: dd(-80), activo: true, cid: '' });
    const hur = prev.find(r => r.activoId === A('Huracán').id && r.unidad === 'horas');
    const prevH = [{ id: 'PHd1', creado: 2, reglaId: hur.id, activoId: hur.activoId, fecha: dd(-30), horometro: 1150, costo: 2400, nota: 'Cambio de aceite y filtros', por: 'Jesús', anulado: false }, { id: 'PHd0', creado: 1, reglaId: hur.id, activoId: hur.activoId, fecha: dd(-60), horometro: 1050, costo: 2250, nota: '', por: 'Jesús', anulado: false }];
    const m = E.mantResumen_({ assets: assets.filter(a => a.activo !== false), corr: corr, compras: compras, items: items, salidas: sal, today: today, prev: prev, prevH: prevH, usuarios: usuarios });
    stub = 'window.__DEMO_MANT=' + JSON.stringify({ ok: true, today: today, anio: today.slice(0, 4), boats: J(m.boats), otros: J(m.otros), proximos: J(m.proximos), usuarios: usuarios, tiposBarco: E.MANT_BOAT_TIPOS }) + ';\n' + stub;
    // round 87: Reporte mensual of the demo = the real rmBuild_ over realistic month data (departures of tests/report-fixture.js, losses, incidents, tareas, conteos, correctivos)
    {
      const RF = require('./report-fixture'), rep = {}, meses = E.rmMeses_(today), cfg = { conteo_dia: 'domingo', conteo_hora: '17:00' };
      meses.forEach((mes, mi) => {
        const deps = []; E.rmSemanas_(mes).forEach((l, wi) => RF.week(l, 0.42 + 0.04 * ((wi + mi) % 3)).forEach((d, k) => { d.id = 'm' + mi + 'w' + wi + 'd' + k; if ((k + wi) % 6 === 4) d.rev = null; if ((k + wi) % 9 === 7) d.bit = 'Falta regreso'; deps.push(d); }));
        const it = [{ id: 'cer', name: 'Cerveza' }, { id: 'ref', name: 'Refresco' }, { id: 'vin', name: 'Vino' }], mo = mes + '-', L = (d, i, q, c, mot, nc) => ({ aj: true, d: mo + d, i: i, q: q, c: c, mot: mot, nc: nc || '', noStock: false });
        const moves = [L('05', 'cer', -24, 15.4, 'Merma'), L('09', 'ref', -6, 10.7, 'Pérdida'), L('11', 'vin', -2, 180, 'Rotura'), L('06', 'cer', -60, 15.4, 'Merma', 'autorizado'), L('12', 'cer', -12, 15.4, 'Error de conteo'), L('07', 'ref', 10, 10.7, 'Otro')];
        const inc = (d, t) => ['INC' + d, mo + d, 'app', '', mo + d, 'Bacalar Lagoon Boat Tour', t, '[]', 'Jesús', '', '', '', 'pendiente', '', '', '', '', '', 'c' + d, ''];
        const incRows = [inc('03', 'Se perdió un chaleco'), inc('08', 'Cliente se quejó del retraso')];
        const T = (id, nom, rep, creada) => [id, 'responsabilidad', nom, 'Jesús', 'Omri', creada, '', rep, '21:00', 'activa', '', '', '', '', 'c' + id];
        const tareasRows = [T('R1', 'Revisar bitácoras del día', 'diario', mo + '01'), T('R2', 'Limpiar tablas de SUP', 'semanal:viernes', mo + '01'),
          ['T1', 'tarea', 'Renovar permiso de la marina', 'Jesús', 'Omri', mo + '01', mo + '10', '', '', 'hecha', mo + '09 10:00', 'Jesús', '', '', 'cT1'], ['T2', 'tarea', 'Comprar chalecos', 'Jesús', 'Omri', mo + '01', mo + '12', '', '', 'hecha', mo + '14 10:00', 'Jesús', '', '', 'cT2']];
        const hechasRows = []; for (let d = 1; d <= 31; d++) if (d % 6 !== 0) hechasRows.push(['R1', mo + String(d).padStart(2, '0'), mo + String(d).padStart(2, '0') + ' 21:30', 'Jesús', 'h' + d, '', '']);
        E.rmSemanas_(mes).forEach(w => { if (w.slice(0, 7) >= mes) hechasRows.push(['R2', w, w + ' 18:00', 'Jesús', 'hw' + w, '', '']); });
        const dom = d => Date.parse(d + 'T23:00:00Z'), conteoEv = []; E.rmSemanas_(mes).forEach((w, wi) => { const d = RF.day(w, 6); if (wi % 3 !== 2) conteoEv.push({ mot: 'Inventario completo', fecha: d, reg: dom(d), por: 'Jesús' }); });
        const w1 = E.rmSemanas_(mes)[0], semRows = [{ semana: w1, estado: 'cerrada', json: JSON.stringify({ tours: { kpis: [{ k: 'costoPct', v: 31 }, { k: 'tours', v: 12 }] } }) }];
        rep[mes] = J(E.rmBuild_({ mes: mes, today: today, nowMs: Date.now(), deps: deps, compras: [{ id: 'k1', d: mo + '04', annulled: false, mant: 'Preventivo', barco: 'Huracán', lines: [{ i: 'mnt', q: 1, p: 7490 }] }], items: [{ id: 'mnt', group: 'Mantenimiento' }], moves: moves, nombres: { cer: 'Cerveza', ref: 'Refresco', vin: 'Vino' },
          assets: assets.filter(a => a.activo !== false), docs: docs, corr: corr, incRows: incRows, tareasRows: tareasRows, hechasRows: hechasRows, cfg: cfg, conteoEv: conteoEv, semRows: semRows }));
        rep[mes].meses = meses;
      });
      stub = 'window.__DEMO_REPMES=' + JSON.stringify(rep) + ';\n' + stub;
    }
  }
}
const marker = '<script>\n(()=>{\n// ===== Estado.';
if (html.indexOf(marker) < 0) throw new Error('main <script> marker not found in docs/index.html');
const built = html.replace(marker, '<script>\n' + stub + '\n</script>\n' + marker).replace('<title>Adventure Lab Ops</title>', '<title>Adventure Lab Ops · Demo</title>');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, built);
// PWA files next to the demo so the <link>s resolve (no console errors)
for (const f of ['manifest.webmanifest', 'icon-192.png', 'apple-touch-icon.png']) fs.copyFileSync(path.join(__dirname, '..', 'docs', f), path.join(path.dirname(out), f));
console.log('demo written:', out, (built.length / 1024).toFixed(0) + ' KB');
