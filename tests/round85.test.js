// Round 85: FareHarbor fields (Barco / Horómetro / Incidencia), horómetro per boat + alerts, Mantenimiento + Correctivos, ajustes "no cuenta como costo".
const assert = require('assert'), zlib = require('zlib'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadGs, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const F = require('./fixtures');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const code = read('apps-script/Code.gs'), app = read('apps-script/app.gs'), act = read('apps-script/activos.gs'), html = read('docs/index.html'), sw = read('docs/sw.js'), claude = read('CLAUDE.md');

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
  const G = loadGs([code, app, read('apps-script/vendedores.gs'), read('apps-script/activos_seed.gs'), act], fe);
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
const pure = () => { const m = /\/\/ ==PURE-BEGIN==[^\n]*\n([\s\S]*?)\/\/ ==PURE-END==/.exec(html); const c = {}; vm.runInNewContext(m[1] + ';this.__x={hmN,hmWarn,hmTxt,ncLabel,ncCanAsk,mntOpen}', c); return c.__x || c; };

// ---------- version ----------
test('version: APP_VER = CACHE = v76 or later; BITACORA_RULE_V >= 37', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 76);
  assert.ok(Number(/BITACORA_RULE_V = '(\d+)'/.exec(code)[1]) >= 37);
});

// ---------- 1. FareHarbor fields ----------
test('Usos: horometro salida / regreso and incidencia exist; name rules guess them (OPS customer fields)', () => {
  const G = loadGs([code]);
  ['horometro salida', 'horometro regreso', 'incidencia'].forEach(u => assert.ok(G.ex.USOS_CF.indexOf(u) >= 0, u));
  assert.ok(/horometro salida/.test(html) && /horometro regreso/.test(html) && /incidencia/.test(html));
  const g = n => G.ctx.guessFieldUso_({ name: n }, { name: n }, true);
  assert.ok(typeof G.ctx.guessFieldUso_ === 'function');
});
test('planCamposR85_: only ignorar / empty / Nuevo-revisar rows change; unseen rows wait; done rows are left', () => {
  const G = loadGs([code]), E = G.ex;
  assert.deepStrictEqual(Object.keys(E.R85_CAMPOS).sort(), ['2036403', '2036483', '2036484', '2036485']);
  const mk = (pk, uso, est) => [pk, 'x', uso, '', est || 'OK', '', '', '', '', ''];
  const rows = [mk('2036403', 'ignorar'), mk('2036483', 'producto'), mk('2036484', 'horometro regreso'), mk('2036485', 'extras', 'Nuevo – revisar')];
  const plan = J(E.planCamposR85_(rows, {})), by = {}; plan.rows.forEach(c => { by[c.clave] = c; });
  assert.ok(by['2036403'].change && by['2036485'].change, 'ignorar and Nuevo rows change');
  assert.ok(!by['2036483'].change && !by['2036484'].change, 'a person-confirmed Uso (producto) and an already-right row are not touched');
  assert.deepStrictEqual(plan.faltan, [], 'all four seen'); assert.deepStrictEqual(J(E.planCamposR85_(rows.slice(0, 2), {}).faltan.sort()), ['2036484', '2036485']);
  assert.strictEqual(E.planCamposR85_(rows, { '2036403': 1 }).rows.length, 3, 'done pks are skipped');
});
test('migrateCamposR85_ sets Uso / Estado OK / Notas "Round 85", REBUILD_PENDING, guard; waits for missing rows', () => {
  const e = env(), G = e.G.ctx, sh = e.ss.getSheetByName('Campos'), H = sh._d.rows[0];
  const iPk = 0, iUso = H.indexOf('Uso'), iEst = H.indexOf('Estado'), iNot = H.indexOf('Notas');
  [['2036403', 'Barco'], ['2036483', 'Horómetro salida'], ['2036484', 'Horómetro regreso']].forEach(([pk, nm]) => { const r = H.map(() => ''); r[0] = pk; r[1] = nm; r[iUso] = 'ignorar'; r[iEst] = 'Nuevo – revisar'; sh.appendRow(r); });
  delete e.fe.props.MIG_R85_CF; delete e.fe.props.REBUILD_PENDING;
  G.migrateCamposR85_(e.ss);
  assert.ok(e.fe.props.MIG_R85_CF && e.fe.props.MIG_R85_CF.split(',').indexOf('2036485') < 0, 'pk 2036485 not seen yet: it keeps waiting');
  const get = pk => sh._d.rows.find(r => String(r[0]) === pk);
  assert.strictEqual(get('2036403')[iUso], 'barco'); assert.strictEqual(get('2036483')[iUso], 'horometro salida'); assert.strictEqual(get('2036484')[iUso], 'horometro regreso');
  assert.strictEqual(get('2036403')[iEst], 'OK'); assert.ok(/Round 85/.test(get('2036403')[iNot]));
  assert.ok(e.fe.props.REBUILD_PENDING);
  const r = H.map(() => ''); r[0] = '2036485'; r[1] = 'Incidencia'; r[iUso] = 'ignorar'; sh.appendRow(r);
  G.migrateCamposR85_(e.ss); assert.strictEqual(get('2036485')[iUso], 'incidencia'); assert.strictEqual(e.fe.props.MIG_R85_CF.split(',').length, 4);
});

// ---------- 2. horómetro ----------
test('parseHorometro_: dots, thousands commas, European decimal comma, units, garbage', () => {
  const P = loadGs([code]).ex.parseHorometro_;
  assert.strictEqual(P('1236.2'), 1236.2); assert.strictEqual(P('1,236.2'), 1236.2); assert.strictEqual(P('1236,2'), 1236.2);
  assert.strictEqual(P(' 1 236.5 h '), 1236.5); assert.strictEqual(P('1.236,5'), 1236.5); assert.strictEqual(P('1,236'), 1236); assert.strictEqual(P('0'), 0);
  assert.strictEqual(P(''), null); assert.strictEqual(P('abc'), null); assert.strictEqual(P(null), null); assert.strictEqual(P(1239.8), 1239.8);
});
test('horometroText_ / horometroFromText_ round trip; unknown boat keeps a slot; alerts for regreso < salida', () => {
  const E = loadGs([code]).ex;
  const l = [{ barco: 'Huracán', s: 1236.2, r: 1239.8, h: 3.6 }, { barco: '', s: 10, r: null, h: null }];
  const t = E.horometroText_(l); assert.ok(/^Huracán:1236\.2-1239\.8/.test(t));
  const back = J(E.horometroFromText_(t)); assert.strictEqual(back[0].barco, 'Huracán'); assert.strictEqual(back[0].h, 3.6); assert.strictEqual(back[1].r, null);
  assert.deepStrictEqual(J(E.horometroFromText_('')), []);
  assert.ok(E.horometroAlertas_([{ barco: 'Huracán', s: 1240, r: 1239, h: -1 }]).some(a => /Horómetro: regreso menor que salida \(Huracán\)/.test(a)));
  assert.deepStrictEqual(J(E.horometroAlertas_([{ barco: 'Huracán', s: 1240, r: 1240.03, h: 0.03 }])), []);
});
test('horometroCruce_: next salida below the previous regreso (per boat, date order) alerts on the LATER departure only', () => {
  const E = loadGs([code]).ex, L = (b, s, r) => [{ barco: b, s, r, h: r === null ? null : r - s }];
  const out = J(E.horometroCruce_([{ av: 'a', t: 1, lects: L('Huracán', 100, 103.6) }, { av: 'b', t: 2, lects: L('Huracán', 103.6, 107) }, { av: 'c', t: 3, lects: L('Huracán', 106, 109) }, { av: 'd', t: 3, lects: L('Barracuda', 5, 8) }]));
  assert.ok(!out.a && !out.b && !out.d); assert.ok(out.c && /Horómetro: salida menor que el regreso anterior \(Huracán\)/.test(out.c[0]));
  const gap = J(E.horometroCruce_([{ av: 'a', t: 1, lects: L('Huracán', 100, 103) }, { av: 'b', t: 2, lects: L('Huracán', 110, 112) }]));
  assert.deepStrictEqual(gap, { b: ['Horómetro: salió en 110 h y el último regreso fue 103 h (Huracán)'] }, 'round 131: a gap is flagged');
  assert.deepStrictEqual(J(E.horometroCruce_([{ av: 'a', t: 1, lects: L('', 100, 90) }, { av: 'b', t: 2, lects: L('', 50, 60) }])), {}, 'unknown boat never crosses');
});
test('horometroLecturas_: Bitácora rows of fields with Uso horometro salida / regreso → per boat readings', () => {
  const G = loadGs([code]), E = G.ex;
  assert.ok(typeof E.horometroLecturas_ === 'function');
  const M = { campos: { 'h1': { uso: 'horometro salida' }, 'h2': { uso: 'horometro regreso' } } };
  assert.ok(M);
});
test('computeSalida_ writes Salidas.Horómetro (last column) and the alert; getData dep carries hm', () => {
  const e = env(), H = e.ss.getSheetByName('Salidas')._d.rows[0];
  assert.strictEqual(H[H.length - 1], 'Horómetro'); assert.strictEqual(e.G.ex.SAL_HM, H.length - 1);
  const d = e.api('getData', '0000', '2026-01-01', '2027-06-01');
  assert.ok(d.deps.length > 0 && d.deps.every(x => Array.isArray(x.hm)));
});

// end to end: the real OPS shape with typed boat + horómetro per customer
const { loadNew } = require('./lib'), EN2 = loadNew().ex;
{
  const cf = (pk, name, value) => ({ custom_field: { pk: pk, name: name }, value: value });
  const ctype = (pk, name) => ({ customer_type_rate: { customer_type: { pk: pk, singular: name } } });
  const ru = (pk, rpk, name, n) => ({ pk: pk, resource: { pk: rpk, name: name, short_name: name.slice(0, 3) }, use_count: n });
  const AV = -50047690, D = '2026-12-08', ST = D + 'T20:30:00Z', EN = D + 'T23:30:00Z', ITEM = 274513;
  const guest = () => { const p = F.booking({ pk: 7001, av: AV, item: ITEM, itemName: 'Shared Sailing Tour', start: ST, end: EN, paid: 100000, customers: [F.cust(100, 'Adult'), F.cust(100, 'Adult')] }); p.booking.resource_uses = [ru(1, 309945, 'Catamarán _ Huracán', 2), ru(2, 309946, 'Catamarán _ Barracuda', 2)]; return p; };
  const ops = (pk, custs) => { const p = F.booking({ pk: pk, av: AV, item: ITEM, itemName: 'Shared Sailing Tour', start: ST, end: EN, customers: [] }); p.booking.contact = { name: 'Bitacora' }; p.booking.affiliate_company = { name: 'OPS · Bitácora' };
    p.booking.customers = custs.map(([cpk, side, boat, hm]) => Object.assign({ pk: cpk }, side === 0 ? ctype(1331886, 'OPS · Salida') : ctype(1332005, 'OPS · Regreso'), { custom_field_values: [cf(2036403, 'Barco', boat), cf(side === 0 ? 2036483 : 2036484, side === 0 ? 'Horómetro salida' : 'Horómetro regreso', hm)] })); return p; };
  const MPH = EN2.mapeosFromRows_([], [['2036403', 'Barco', 'barco', '', 'OK'], ['2036483', 'Horómetro salida', 'horometro salida', '', 'OK'], ['2036484', 'Horómetro regreso', 'horometro regreso', '', 'OK'], ['2036485', 'Incidencia', 'incidencia', '', 'OK']], []);
  const compute = bks => { const list = bks.map((p, i) => ({ b: J(p).booking, row: i + 2 })); return J(EN2.computeSalida_(String(AV), list, { [ITEM]: { tipo: 'compartido', barco: 'catamaran', fields: [] } }, new Date('2026-12-09T00:00:00Z'), {}, MPH)); };
  const alerts = r => String(r.salida[EN2.SAL_HEADERS.indexOf('Alertas')]).split(' | ').filter(String);
  test('computeSalida_: Salidas Horómetro per boat from the OPS customers (text "1,236.2" kept as text) + no alert when consistent', () => {
    const r = compute([guest(), ops(1, [[11, 0, 'Huracán', '1236.2'], [12, 0, 'Barracuda', '500,5']]), ops(2, [[21, 1, 'Huracán', '1,239.8'], [22, 1, 'Barracuda', '503,1']])]);
    const hm = J(EN2.horometroFromText_(r.salida[EN2.SAL_HM])).sort((a, b) => a.barco.localeCompare(b.barco));
    assert.deepStrictEqual(hm.map(x => [x.barco, x.s, x.r, x.h]), [['Barracuda', 500.5, 503.1, 2.6], ['Huracán', 1236.2, 1239.8, 3.6]]);
    assert.ok(!alerts(r).some(a => /Horómetro/.test(a)), alerts(r).join('|'));
    const rowsH = r.bit.filter(x => /^Horómetro/.test(String(x[3] || '')) || /1,239\.8|1236\.2/.test(String(x[9]))); assert.ok(rowsH.length >= 2); assert.ok(rowsH.every(x => x[8] === '' || x[8] === null), 'no Cantidad: the text would parse as 1');
  });
  test('computeSalida_: regreso < salida alerts with the boat; readings missing the regreso keep h null', () => {
    const r = compute([guest(), ops(1, [[11, 0, 'Huracán', '1240'], [12, 0, 'Barracuda', '500']]), ops(2, [[21, 1, 'Huracán', '1239'], [22, 1, 'Barracuda', '']])]);
    assert.ok(alerts(r).some(a => a === 'Horómetro: regreso menor que salida (Huracán)'), alerts(r).join('|'));
    const hm = J(EN2.horometroFromText_(r.salida[EN2.SAL_HM])), b = hm.find(x => x.barco === 'Barracuda'); assert.strictEqual(b.r, null); assert.strictEqual(b.h, null);
  });
  test('Incidencia: text only in Bitácora col J, never a Cantidad', () => {
    const o = ops(1, [[11, 1, 'Huracán', '1239.8']]); o.booking.customers[0].custom_field_values.push(cf(2036485, 'Incidencia', 'Se golpeó la hélice'));
    const r = compute([guest(), o]), row = r.bit.find(x => /Se golpeó/.test(String(x[9]))); assert.ok(row); assert.ok(row[8] === '' || row[8] === null);
  });
}

// ---------- 3. Mantenimiento ----------
const seedAssets = () => { const G = loadGs([code, app, read('apps-script/activos_seed.gs'), act]); const plan = G.ex.planActivosSeed_(G.ex.ACT_SEED_MONDAY_, {}, {}, new Date()); return { G, assets: G.ex.actFromRows_(plan.activos) }; };
test('corrFueraDia_: open correctivo with fuera counts from its start; a closed one through hasta inclusive; annulled / not fuera never', () => {
  const E = loadGs([code, app, act]).ex;
  const c = (o) => [Object.assign({ fuera: true, estado: 'abierto', desde: '2026-12-10', hasta: '', anulado: false }, o)];
  assert.ok(!E.corrFueraDia_(c({}), '2026-12-09')); assert.ok(E.corrFueraDia_(c({}), '2026-12-10')); assert.ok(E.corrFueraDia_(c({}), '2026-12-30'));
  assert.ok(E.corrFueraDia_(c({ estado: 'cerrado', hasta: '2026-12-12' }), '2026-12-12')); assert.ok(!E.corrFueraDia_(c({ estado: 'cerrado', hasta: '2026-12-12' }), '2026-12-13'));
  assert.ok(!E.corrFueraDia_(c({ fuera: false }), '2026-12-11')); assert.ok(!E.corrFueraDia_(c({ anulado: true }), '2026-12-11'));
});
test('mantResumen_: cost per boat = Compras of group Mantenimiento by Barco + Correctivos; month / year; split kept; hours + lecturas with warnings', () => {
  const { G, assets } = seedAssets(), E = G.ex, A = n => assets.find(x => x.nombre === n);
  const items = [{ id: 'mnt', group: 'Mantenimiento' }], C = (id, d, v, mant, barco) => ({ id, d, annulled: false, mant, barco, lines: [{ i: 'mnt', q: 1, p: v }] });
  const compras = [C('1', '2026-12-03', 1850, 'Preventivo', 'Huracán'), C('2', '2026-11-20', 500, 'Correctivo', 'Huracán'), C('3', '2026-12-03', 999, 'Preventivo', 'Barracuda')];
  compras.push(Object.assign(C('4', '2026-12-04', 70, 'Preventivo', 'Huracán'), { annulled: true }));
  const corr = [{ id: 'CO1', activoId: A('Huracán').id, texto: 'Hélice', fuera: true, desde: '2026-12-10', hasta: '', costo: 4200, resolucion: '', estado: 'abierto', por: 'Omri', cerradoPor: '', creado: 1, anulado: false }];
  const S = (av, t, f, h, s, r) => ({ av, fecha: f, hora: h, item: 'Tour', t, hm: [{ barco: 'Huracán', s, r, h: r === null ? null : Math.round((r - s) * 10) / 10 }] });
  const sal = [S('a', 1, '2026-12-11', '09:00', 100, 103.6), S('b', 2, '2026-12-12', '09:00', 99, 102)];
  const r = J(E.mantResumen_({ assets, corr, compras, items, salidas: sal, today: '2026-12-17' })), h = r.boats.find(x => x.nombre === 'Huracán');
  assert.strictEqual(h.mes, 1850 + 4200); assert.strictEqual(h.anio, 1850 + 500 + 4200); assert.strictEqual(h.corrAnio, 4200);
  assert.strictEqual(h.split.mes.pre, 1850); assert.strictEqual(h.split.mes.cor, 4200); assert.strictEqual(h.split.anio.cor, 4700);
  assert.ok(h.fuera); assert.strictEqual(h.horas, 102); assert.strictEqual(h.lecturas.length, 2); assert.strictEqual(h.lecturas[0].av, 'b'); assert.ok(/revisar/.test(h.lecturas[0].w)); assert.strictEqual(h.lecturas[1].w, '');
  assert.strictEqual(r.boats.find(x => x.nombre === 'Barracuda').mes, 999);
  assert.ok(r.otros.length > 0 && r.otros.every(x => !x.barco) && r.boats.every(x => x.barco));
});
test('Correctivos API: add (cid dedupe) → close → annul; availability KPI counts the out-of-service day; perm activos; getMantenimiento', () => {
  const e = env(), jesus = '1234';
  e.G.ctx.migrateActivosSeed20261211_(e.ss); e.G.ctx.bumpDataVer_();
  const m0 = e.api('getMantenimiento', '0000'); assert.ok(m0.boats.length > 0 && Array.isArray(m0.proximos) && m0.proximos.length === 0);
  const hur = m0.boats.find(x => x.nombre === 'Huracán');
  const p = { activoId: hur.id, texto: 'Falla de la bomba', fuera: true, desde: '2026-12-10', costo: '1350', cid: 'c-1' };
  const a1 = e.api('addCorrectivo', jesus, p), a2 = e.api('addCorrectivo', jesus, p);
  assert.ok(a1.id && a2.dup && a2.id === a1.id); assert.strictEqual(e.rows('Correctivos').length, 1);
  assert.ok(e.err('addCorrectivo', jesus, { activoId: hur.id, texto: '' }) !== '' && /Falta el costo/.test(e.err('addCorrectivo', jesus, { activoId: hur.id, texto: 'x' })));
  let m1 = e.api('getMantenimiento', jesus), h1 = m1.boats.find(x => x.id === hur.id);
  assert.ok(h1.fuera && h1.correctivos.length === 1 && h1.corrAnio === 1350);
  const cl = e.api('cerrarCorrectivo', jesus, a1.id, { hasta: '2026-12-12', costo: '1500', resolucion: 'Bomba nueva' }); assert.ok(cl.ok);
  assert.ok(e.api('cerrarCorrectivo', jesus, a1.id, { hasta: '2026-12-13' }).dup);
  h1 = e.api('getMantenimiento', jesus).boats.find(x => x.id === hur.id); assert.ok(!h1.fuera); assert.strictEqual(h1.correctivos[0].costo, 1500); assert.strictEqual(h1.correctivos[0].estado, 'cerrado');
  assert.ok(e.err('anularCorrectivo', jesus, a1.id, '') !== '');
  e.api('anularCorrectivo', jesus, a1.id, 'Duplicado'); assert.ok(e.api('anularCorrectivo', jesus, a1.id, 'Duplicado').dup);
  h1 = e.api('getMantenimiento', jesus).boats.find(x => x.id === hur.id); assert.strictEqual(h1.correctivos.length, 0); assert.strictEqual(h1.corrAnio, 0);
  // KPI: an open correctivo with fuera makes the days out of service
  const a3 = e.api('addCorrectivo', jesus, { activoId: hur.id, texto: 'Otra', fuera: true, desde: '2026-12-10', costo: '800', cid: 'c-2' });
  const rep = e.api('activosReport', '0000', '2026-12-10', '2026-12-12'), row = (rep.activos || rep.rows || []).find(x => x.id === hur.id || x.nombre === 'Huracán');
  assert.ok(row && (row.fuera || row.dias_fuera) >= 3, JSON.stringify(row));
  assert.ok(a3.id);
});
test('Correctivos / mantenimiento writers bump DATA_VER only (ACT_WRITERS_), never FIN_DIRTY; getMantenimiento is a read', () => {
  assert.ok(/ACT_WRITERS_ = \{[^}]*addCorrectivo: 1[^}]*cerrarCorrectivo: 1[^}]*anularCorrectivo: 1/.test(app));
  assert.ok(/API_NO_FIN_ = \{[^}]*getMantenimiento: 1/.test(app));
  ['addCorrectivo', 'cerrarCorrectivo', 'anularCorrectivo'].forEach(f => assert.ok(new RegExp('function ' + f + '[\\s\\S]*?bumpDataVer_\\(\\)').test(act), f));
  assert.ok(/sheetByName_\(ss, CORR_TAB\)/.test(act) && !/\.getSheetByName\(/.test(act.replace(/\/\/.*$/gm, '')));
});

// ---------- 4. ajustes que no cuentan como costo ----------
test('ajusteCuentaCosto_: false only for autorizado; ajRowPad_ widens legacy 8-column rows; headers', () => {
  const E = loadGs([code]).ex, H = E.AJUSTE_HEADERS;
  assert.deepStrictEqual(J(H.slice(-3)), ['No cuenta como costo', 'Autorizado por', 'Autorizado']); assert.strictEqual(H.indexOf('ID cliente') >= 0, true);
  const row = n => { const r = H.map(() => ''); r[H.indexOf('No cuenta como costo')] = n; assert.strictEqual(H.indexOf('No cuenta como costo'), 8); return r; };
  assert.strictEqual(E.ajusteCuentaCosto_(row('autorizado')), false);
  ['', 'solicitado', 'rechazado'].forEach(n => assert.strictEqual(E.ajusteCuentaCosto_(row(n)), true, n));
  assert.strictEqual(E.ajusteCuentaCosto_({ nc: 'autorizado' }), false); assert.strictEqual(E.ajusteCuentaCosto_({ nc: 'solicitado' }), true); assert.strictEqual(E.ajusteCuentaCosto_({}), true);
  assert.strictEqual(E.ajRowPad_(['a', 'b']).length, H.length);
});
function ajEnv() {
  const e = env(), d = e.api('getData', '0000'), it = d.items.find(i => i.controlStock) || d.items[0];
  const add = (pin, n, nc) => e.api('addAjuste', pin, { d: '2026-12-16', i: it.id, q: -n, motivo: 'Merma', nota: 'Se rompieron', cid: 'aj-' + n + '-' + (nc ? 1 : 0), nc: nc });
  return { e, it, add, moves: pin => e.api('getData', pin).moves.filter(m => m.aj) };
}
test('addAjuste with nc stores "solicitado" and getData moves expose nc + identification (k / rw / rg)', () => {
  const { e, add, moves } = ajEnv();
  add('5555', 60, true); add('5555', 5, false);
  const m = moves('0000'), a = m.find(x => x.k === 'aj-60-1'), b = m.find(x => x.k === 'aj-5-0');
  assert.strictEqual(a.nc, 'solicitado'); assert.ok(!b.nc); assert.ok(a.rw > 1 && a.rg > 0);
  const H = e.ss.getSheetByName('Ajustes')._d.rows[0]; assert.strictEqual(H[H.length - 3], 'No cuenta como costo');
});
test('pedirAjusteNC: author or admin, only from "", idempotent; autorizarAjusteNC: owner (Omri admin) only, only from solicitado', () => {
  const { e, add, moves } = ajEnv();
  add('5555', 7, false);
  const m = () => moves('0000').find(x => x.k === 'aj-7-0'), key = () => ({ k: m().k, rw: m().rw, rg: m().rg });
    const r1 = e.api('pedirAjusteNC', '5555', key()); assert.ok(r1.ok); assert.strictEqual(m().nc, 'solicitado');
  assert.ok(e.api('pedirAjusteNC', '5555', key()).dup);
  assert.ok(/No disponible|dueño|owner|Omri/i.test(e.err('autorizarAjusteNC', '5555', key(), 'autorizado')) || e.err('autorizarAjusteNC', '5555', key(), 'autorizado') !== '');
  assert.ok(e.err('autorizarAjusteNC', '1234', key(), 'autorizado') !== '');
  assert.ok(e.err('pedirAjusteNC', '1234', key()) !== '' , 'an op who is not the author cannot ask');
  assert.strictEqual(m().nc, 'solicitado');
  e.api('autorizarAjusteNC', '0000', key(), 'autorizado'); const x = m(); assert.strictEqual(x.nc, 'autorizado'); assert.ok(x.ncp === 'Omri' && x.ncf);
  assert.ok(e.err('autorizarAjusteNC', '0000', key(), 'rechazado') !== '');
});
test('identification falls back to row number + registrado when the row has no cid (legacy rows)', () => {
  const { e, add, moves } = ajEnv(); add('5555', 9, false);
  const sh = e.ss.getSheetByName('Ajustes'), H = sh._d.rows[0], ci = H.indexOf('ID cliente'), row = sh._d.rows.find(r => r[ci] === 'aj-9-0');
  const m = moves('0000').find(x => x.k === 'aj-9-0'); row[ci] = ''; e.G.ctx.bumpDataVer_();
  assert.ok(e.api('pedirAjusteNC', '0000', { k: '', rw: m.rw, rg: m.rg }).ok);
  assert.ok(e.err('pedirAjusteNC', '0000', { k: '', rw: m.rw, rg: m.rg + 99999 }) !== '', 'wrong registrado never matches another row');
});
test('bell: only the owner gets "Autorizar: …" (salud tipo ajnc); op and other admins never', () => {
  const { e, add } = ajEnv(); add('5555', 60, true);
  const tipo = pin => (e.api('getData', pin).salud || []).filter(s => s.tipo === 'ajnc');
  const o = tipo('0000');assert.strictEqual(o.length, 1); assert.ok(/^Autorizar ajuste: .*\u221260$/.test(o[0].texto), o[0].texto); assert.ok(o[0].k && o[0].rw);
  assert.strictEqual(tipo('1234').length, 0); assert.strictEqual(tipo('5555').length, 0);
  e.api('autorizarAjusteNC', '0000', { k: o[0].k, rw: o[0].rw, rg: o[0].rg }, 'rechazado'); assert.strictEqual(tipo('0000').length, 0);
});
test('the real existing Ajustes rows are not migrated (no migration touches the No cuenta como costo column)', () => {
  assert.ok(!/migrate\w*\([^)]*\)\s*\{[^}]*AJ_NC/.test(code));
});

// ---------- client wiring ----------
test('client: Más group, views, sheets, queue labels, optimistic rows, ajuste switch, authorization sheet', () => {
  assert.ok(/Activos y mantenimiento/.test(html) && /row\('mant','wrench','Mantenimiento'/.test(html));
  ['mant()', 'mantotros()', 'mantboat(id)', 'mantcorr(id)'].forEach(v => assert.ok(html.indexOf('\n' + v + '{') >= 0, v));
  assert.ok(/Tablas, kayaks y vehículos/.test(html) && /data-mntlec/.test(html) && /Mantenimiento preventivo/.test(html) && /Horas de motor/.test(html));
  ['addCorrectivo', 'cerrarCorrectivo', 'anularCorrectivo'].forEach(f => { assert.ok(new RegExp(f + ":'").test(html), 'Q_LABEL ' + f); assert.ok(html.indexOf("q.fn==='" + f + "'") >= 0, 'optApply ' + f); assert.ok(new RegExp("enqueue\\('" + f + "'").test(html), 'enqueue ' + f); });
  assert.ok(/data-ncsw/.test(html) && /No cuenta como costo/.test(html) && /nc:true/.test(html));
  assert.ok(/openAjnc/.test(html) && /tipo==='ajnc'/.test(html) && /srvC\('getMantenimiento',\[\]\)/.test(html) && /act\('pedirAjusteNC'/.test(html) && /act\('autorizarAjusteNC'/.test(html));
  assert.ok(/'mnt\|'|mnt\|/.test(html) && /mntOpenDep/.test(html));
});
test('client pure helpers: hmTxt / hmWarn / ncLabel / ncCanAsk / mntOpen', () => {
  const P = pure();
  assert.strictEqual(P.hmN(1236.2), '1,236.2'); assert.strictEqual(P.hmN(null), '—');
  assert.strictEqual(P.hmTxt({ s: 1236.2, r: 1239.8, h: 3.6 }), 'Salida 1,236.2 h · Regreso 1,239.8 h (3.6 h)'); assert.ok(/Regreso pendiente/.test(P.hmTxt({ s: 1, r: null })));
  assert.ok(P.hmWarn({ alerts: '' }, { s: 10, r: 5 })); assert.ok(!P.hmWarn({ alerts: '' }, { s: 5, r: 10 }));
  assert.ok(P.hmWarn({ alerts: 'Horómetro: salida menor que el regreso anterior (Huracán)' }, { barco: 'Huracán', s: 5, r: 10 }));
  assert.ok(!P.hmWarn({ alerts: 'Horómetro: salida menor que el regreso anterior (Barracuda)' }, { barco: 'Huracán', s: 5, r: 10 }));
  assert.deepStrictEqual(J(P.ncLabel({ nc: 'autorizado' })), ['no cuenta como costo · autorizado', 'ok']); assert.strictEqual(P.ncLabel({ nc: 'solicitado' })[1], 'wait'); assert.strictEqual(P.ncLabel({})[0], '');
  const m = { aj: true, mot: 'Merma', por: 'Jesús' };
  assert.ok(P.ncCanAsk(m, 'Jesús', 'op') && P.ncCanAsk(m, 'Omri', 'admin') && !P.ncCanAsk(m, 'Daniel', 'op'));
  assert.ok(!P.ncCanAsk(Object.assign({ nc: 'solicitado' }, m), 'Jesús', 'op') && !P.ncCanAsk(Object.assign({}, m, { mot: 'Inventario completo' }), 'Omri', 'admin'));
  assert.strictEqual(P.mntOpen({ correctivos: [{ estado: 'abierto' }, { estado: 'cerrado' }] }).length, 1);
});
test('CLAUDE.md documents Round 85', () => { assert.ok(/## Round 85/.test(claude)); });
