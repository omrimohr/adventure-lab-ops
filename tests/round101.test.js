// Round 101: mantenimiento preventivo per asset (Servicio de motor every 100 h), bell to the responsable, Marcar hecho.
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

const T = '2026-12-18';
const rule = o => Object.assign({ id: 'PV1', creado: 1, activoId: 'A1', nombre: 'Servicio de motor', cada: 100, unidad: 'horas', avisar: 7, resp: 'Jesús', ultimo: '', activo: true }, o || {});

test('prevEstado_: engine hours (base from Último, then from the latest service done), warning 1 week before by the hours/day rate', () => {
  const { G } = env(), E = G.ctx;
  assert.strictEqual(E.prevEstado_(rule(), [], 1242.4, 2, T).estado, 'sindato');
  let s = E.prevEstado_(rule({ ultimo: 1150 }), [], 1242.4, 2, T);
  assert.strictEqual(s.next, 1250); assert.strictEqual(s.faltan, 7.6); assert.strictEqual(s.dias, 4); assert.strictEqual(s.eta, '2026-12-22'); assert.strictEqual(s.estado, 'pronto');
  assert.strictEqual(E.prevEstado_(rule({ ultimo: 1150 }), [], 1200, 2, T).estado, 'ok');              // 50 h left at 2 h/day = 25 days
  assert.strictEqual(E.prevEstado_(rule({ ultimo: 1150 }), [], 1255, 2, T).estado, 'toca');
  assert.strictEqual(E.prevEstado_(rule({ ultimo: 1150 }), [], 1245, null, T).estado, 'pronto');      // no rate: 10 h or less
  assert.strictEqual(E.prevEstado_(rule({ ultimo: 1150 }), [], 1230, null, T).estado, 'ok');
  assert.strictEqual(E.prevEstado_(rule({ ultimo: 1150, avisar: 0 }), [], 1245, 2, T).estado, 'ok');  // "Al llegar": only when due
  const hs = [{ id: 'H1', reglaId: 'PV1', fecha: '2026-12-17', horometro: 1240, creado: 2, anulado: false }, { id: 'H0', reglaId: 'PV1', fecha: '2026-11-01', horometro: 1100, creado: 1 }];
  s = E.prevEstado_(rule({ ultimo: 1150 }), hs, 1242.4, 2, T);
  assert.strictEqual(s.base, 1240); assert.strictEqual(s.next, 1340); assert.strictEqual(s.estado, 'ok'); assert.strictEqual(s.hechos.length, 2); assert.strictEqual(s.ultFecha, '2026-12-17');
  assert.strictEqual(E.prevEstado_(rule({ ultimo: 1150 }), [Object.assign({}, hs[0], { anulado: true })], 1242.4, 2, T).base, 1150);
  assert.strictEqual(E.prevEstado_(rule({ ultimo: 1150 }), [], null, 2, T).estado, 'ok');            // no hour meter yet: no alert
});
test('prevEstado_: days / months; prevAddMeses_ clamps the day; prevRitmo_ from the last 60 days of readings', () => {
  const { G } = env(), E = G.ctx;
  let s = E.prevEstado_(rule({ unidad: 'meses', cada: 3, ultimo: '2026-10-15' }), [], null, null, T);
  assert.strictEqual(s.next, '2027-01-15'); assert.strictEqual(s.dias, 28); assert.strictEqual(s.estado, 'ok');
  s = E.prevEstado_(rule({ unidad: 'meses', cada: 2, ultimo: '2026-10-22' }), [], null, null, T); assert.strictEqual(s.dias, 4); assert.strictEqual(s.estado, 'pronto');
  s = E.prevEstado_(rule({ unidad: 'dias', cada: 30, ultimo: '2026-11-10' }), [], null, null, T); assert.strictEqual(s.next, '2026-12-10'); assert.strictEqual(s.estado, 'vencido');
  assert.strictEqual(E.prevAddMeses_('2026-01-31', 1), '2026-02-28'); assert.strictEqual(E.prevAddMeses_('2026-11-30', 3), '2027-02-28');
  assert.strictEqual(E.prevRitmo_([{ fecha: '2026-11-18', s: 1100, r: 1103 }, { fecha: '2026-12-17', s: 1160, r: 1163 }], T), 63 / 30);
  assert.strictEqual(E.prevRitmo_([{ fecha: '2026-12-17', s: 1160, r: null }], T), null);
  assert.strictEqual(E.prevRitmo_([{ fecha: '2026-08-01', s: 900, r: 903 }, { fecha: '2026-08-02', s: 903, r: 906 }], T), null); // too old
});
test('prevAvisoTexto_, prevResp_ (linked to active users), normPreventivo_ validation', () => {
  const { G } = env(), E = G.ctx;
  assert.strictEqual(E.prevAvisoTexto_({ nombre: 'Servicio de motor', boat: 'Huracán', unidad: 'horas', faltan: 7.6, next: 1250 }), 'Servicio de motor · Huracán: faltan 7.6 h');
  assert.strictEqual(E.prevAvisoTexto_({ nombre: 'Servicio de motor', boat: 'Huracán', unidad: 'horas', faltan: -3, next: 1250 }), 'Servicio de motor · Huracán: se pasó por 3 h (tocaba a 1,250 h)');
  assert.strictEqual(E.prevAvisoTexto_({ nombre: 'Limpieza', boat: 'El Rey', unidad: 'meses', dias: 0 }), 'Limpieza · El Rey: toca hoy');
  assert.strictEqual(E.prevAvisoTexto_({ nombre: 'Limpieza', boat: 'El Rey', unidad: 'meses', dias: -2 }), 'Limpieza · El Rey: venció hace 2 días');
  assert.strictEqual(E.prevResp_('jesus', ['Omri', 'Jesús']), 'Jesús'); assert.strictEqual(E.prevResp_('Pedro', ['Omri']), '');
  const ok = E.normPreventivo_({ nombre: ' Limpieza de casco ', cada: '3', unidad: 'meses', avisar: '14', responsable: 'carlos', ultimo: '2026-10-15' }, ['Carlos'], true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(ok)), { nombre: 'Limpieza de casco', cada: 3, unidad: 'meses', avisar: 14, resp: 'Carlos', ultimo: '2026-10-15' });
  assert.throws(() => E.normPreventivo_({ nombre: 'x', cada: 100, unidad: 'horas', avisar: 7 }, [], false), /barcos/);
  assert.throws(() => E.normPreventivo_({ nombre: 'x', cada: 0, unidad: 'meses', avisar: 7 }, [], true), /mayor que 0/);
  assert.throws(() => E.normPreventivo_({ nombre: 'x', cada: 1, unidad: 'meses', avisar: 7, responsable: 'Nadie' }, ['Omri'], true), /usuario activo/);
  assert.throws(() => E.normPreventivo_({ nombre: '', cada: 1, unidad: 'meses', avisar: 7 }, [], true), /qué hay que hacer/);
  assert.strictEqual(E.normPreventivo_({ nombre: 'x', cada: 100, unidad: 'horas', avisar: 0, ultimo: '1,150' }, [], true).ultimo, 1150);
});
test('seed: every active boat (Hobie included) gets Servicio de motor cada 100 h for Jesús; idempotent; API save / hecho / quitar; proximos + bell to the responsable only', () => {
  const e = env(), jesus = '1234', carlos = '5555', omri = '0000';
  e.G.ctx.migrateActivosSeed20261211_(e.ss); e.G.ctx.bumpDataVer_();
  const r1 = e.G.ctx.migratePreventivoSeed20261218_(e.ss); assert.ok(r1.added > 0);
  assert.ok(e.G.ctx.migratePreventivoSeed20261218_(e.ss).skipped);
  const rows = e.rows('Preventivo'), assets = e.G.ctx.actFromRows_(e.G.ctx.readTab_(e.ss, 'Activos', e.G.ex.ACT_HEADERS)).filter(a => a.activo && e.G.ex.MANT_BOAT_TIPOS.indexOf(a.tipo) >= 0);
  assert.strictEqual(rows.length, assets.length); assert.ok(assets.some(a => a.tipo === 'hobie'));
  assert.ok(rows.every(r => r[3] === 'Servicio de motor' && Number(r[4]) === 100 && r[5] === 'horas' && Number(r[6]) === 7 && r[7] === 'Jesús'));
  e.G.ctx.bumpDataVer_();
  let m = e.api('getMantenimiento', jesus); const hur = m.boats.find(x => x.nombre === 'Huracán'), pv = hur.prev[0];
  assert.strictEqual(pv.estado, 'sindato'); assert.ok(pv.respOk); assert.ok(Array.isArray(m.usuarios) && m.usuarios.indexOf('Jesús') >= 0);
  // set the last service so it is due: no hour meter in the fixture → horas null → ok; give it the base anyway
  e.api('savePreventivo', jesus, { id: pv.id, activoId: hur.id, nombre: 'Servicio de motor', cada: 100, unidad: 'horas', avisar: 7, responsable: 'Jesús', ultimo: 1150, cid: 'x1' });
  m = e.api('getMantenimiento', jesus); assert.strictEqual(m.boats.find(x => x.id === hur.id).prev[0].next, 1250);
  // a date item that is due → proximos + bell for its responsable (Carlos), not for Jesús; nobody → admins
  const add = e.api('savePreventivo', jesus, { activoId: hur.id, nombre: 'Limpieza de casco', cada: 1, unidad: 'meses', avisar: 7, responsable: 'Carlos', ultimo: '2026-01-01', cid: 'n1' });
  assert.ok(e.api('savePreventivo', jesus, { activoId: hur.id, nombre: 'Limpieza de casco', cada: 1, unidad: 'meses', avisar: 7, responsable: 'Carlos', ultimo: '2026-01-01', cid: 'n1' }).dup);
  m = e.api('getMantenimiento', jesus); assert.ok(m.proximos.some(x => x.rid === add.id && x.estado === 'vencido' && x.boat === 'Huracán'));
  const bell = pin => (e.api('getData', pin, '', '').salud || []).filter(a => a.tipo === 'preventivo');
  assert.strictEqual(bell(carlos).length, 1); assert.strictEqual(bell(jesus).length, 0);
  assert.ok(/^Limpieza de casco · Huracán: venció hace \d+ días$/.test(bell(carlos)[0].texto)); assert.strictEqual(bell(carlos)[0].rid, add.id);
  // Marcar hecho → next counts from it, no more alert
  e.api('hechoPreventivo', jesus, { reglaId: add.id, fecha: e.G.ctx.today_(), costo: '450', nota: 'Casco limpio', cid: 'h1' });
  assert.ok(e.api('hechoPreventivo', jesus, { reglaId: add.id, fecha: e.G.ctx.today_(), cid: 'h1' }).dup);
  assert.ok(/horómetro/.test(e.err('hechoPreventivo', jesus, { reglaId: pv.id, cid: 'h2' })));
  m = e.api('getMantenimiento', jesus); const it = m.boats.find(x => x.id === hur.id).prev.find(x => x.id === add.id);
  assert.strictEqual(it.estado, 'ok'); assert.strictEqual(it.hechos[0].costo, 450); assert.ok(m.boats.find(x => x.id === hur.id).anio >= 450);
  assert.strictEqual(bell(carlos).length, 0);
  // quitar
  e.api('quitarPreventivo', jesus, add.id); assert.ok(e.api('quitarPreventivo', jesus, add.id).dup);
  assert.ok(!e.api('getMantenimiento', jesus).boats.find(x => x.id === hur.id).prev.some(x => x.id === add.id));
  assert.ok(omri);
});
test('wiring: writers in ACT_WRITERS_ and the router, seed from rebuildPrep_, getData shared part, client screens / queue / bell', () => {
  assert.ok(/ACT_WRITERS_ = \{[^}]*savePreventivo: 1, quitarPreventivo: 1, hechoPreventivo: 1/.test(app));
  assert.ok(/savePreventivo: savePreventivo, quitarPreventivo: quitarPreventivo, hechoPreventivo: hechoPreventivo/.test(app));
  assert.ok(/prepAgotado_\(\)\) migratePreventivoSeed20261218_\(ss\)/.test(code));
  assert.ok(/prev: T\('preventivo', \(\) => \{ try \{ return prevAvisosShared_\(ss, today\)/.test(app));
  ['savePreventivo', 'quitarPreventivo', 'hechoPreventivo'].forEach(f => assert.ok(new RegExp('function ' + f + '[\\s\\S]*?bumpDataVer_\\(\\)').test(act), f));
  assert.ok(/function prevGroup\(a\)/.test(html) && /Agregar mantenimiento preventivo/.test(html) && /data-prevhecho/.test(html) && /Quitar este mantenimiento/.test(html));
  assert.ok(/<select id="pvR"/.test(html) && /<select id="pvU"/.test(html) && /<select id="pvA"/.test(html)); // dropdowns, not pills
  assert.ok(/savePreventivo:RC_ACT,quitarPreventivo:RC_ACT,hechoPreventivo:RC_ACT/.test(html));
  assert.ok(/a\.tipo==='preventivo'\?\{t:'prev'/.test(html) && /g\.t==='prev'\)\{prevGo\(g\.aid,g\.rid,true\)/.test(html));
  assert.ok(!/sin plan todavía/.test(html));
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(sw.indexOf("'al-ops-" + v + "'") >= 0);
  assert.ok(/UI DESIGN RULES/.test(claude) && /Round 101/.test(claude));
});

module.exports = { env };
