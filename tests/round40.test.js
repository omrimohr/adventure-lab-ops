// Round 40: weekly full stock count reminder (Inventario completo): config, due moment, done detection, no-difference log (tab Conteos), notifications, Stock line, wiring.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test, fakeSpreadsheet, fakeEnv } = require('./lib');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs'), app = read('apps-script/app.gs');
const E = loadNew().ex;
const pm = html.match(/\/\/ ==PURE-BEGIN==[\s\S]*?\/\/ ==PURE-END==/)[0];
const U = vm.runInNewContext(pm + '\n({notifBuild, conteoLine, cfgChanges})', {});

// Cancún = UTC−5. 2026-11-29 is a Sunday.
const L = (ymd, hm) => Date.parse(ymd + 'T' + hm + ':00-05:00');
const CFG = { conteo_dia: 'domingo', conteo_hora: '17:00', conteo_avisar: 'Jesus, Carlos Navarro' };
const ev = (reg, por, mot) => ({ mot: mot || 'Inventario completo', fecha: String(reg).slice(0, 10), reg: new Date(Date.parse(reg)), por: por || 'Jesus' });

test('versions: APP_VER = CACHE (>= v35); BITACORA_RULE_V not bumped (18)', () => {
  const v = /const APP_VER='(v\d+)'/.exec(html)[1];
  assert.ok(sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0 && Number(v.slice(1)) >= 35);
  assert.strictEqual(String(E.BITACORA_RULE_V), '18');
});

// ---------- config ----------
test('config defaults and validation: conteo_dia / conteo_hora / conteo_avisar', () => {
  const d = J(E.configFromRows_([]));
  assert.strictEqual(d.conteo_dia, 'domingo'); assert.strictEqual(d.conteo_hora, '17:00'); assert.strictEqual(d.conteo_avisar, 'Jesus, Carlos Navarro');
  assert.deepStrictEqual(J(E.validateConfig_('conteo_dia', ' Sábado ')), { key: 'conteo_dia', value: 'sabado' });
  assert.deepStrictEqual(J(E.validateConfig_('conteo_dia', 'Miércoles')), { key: 'conteo_dia', value: 'miercoles' });
  assert.throws(() => E.validateConfig_('conteo_dia', 'funday'), /Día de conteo/);
  assert.deepStrictEqual(J(E.validateConfig_('conteo_hora', '9:05')), { key: 'conteo_hora', value: '09:05' });
  assert.deepStrictEqual(J(E.validateConfig_('conteo_hora', '17:00')), { key: 'conteo_hora', value: '17:00' });
  ['24:00', '17:60', '5pm', '', '17'].forEach(v => assert.throws(() => E.validateConfig_('conteo_hora', v), /Hora inválida/, v));
  assert.deepStrictEqual(J(E.validateConfig_('conteo_avisar', ' Jesus ,Carlos  Navarro; jesus ')), { key: 'conteo_avisar', value: 'Jesus, Carlos Navarro' }, 'trimmed, de-duplicated');
  assert.throws(() => E.validateConfig_('conteo_avisar', ' , '), /al menos un usuario/);
  assert.throws(() => E.validateConfig_('conteo_avisar', 'x'.repeat(41)), /largo/);
  // a bad stored row falls back to the default
  assert.strictEqual(J(E.configFromRows_([['conteo_hora', '99:99']])).conteo_hora, '17:00');
  assert.strictEqual(J(E.configFromRows_([['conteo_dia', 'lunes']])).conteo_dia, 'lunes');
});
test('conteoAvisarCheck_: every name must be an ACTIVE user (case / accent insensitive)', () => {
  const rows = [['Omri', '1111', 'admin', 'sí'], ['Jesus', '2222', 'op', 'sí'], ['Carlos Navarro', '3333', 'admin', 'sí'], ['Viejo', '4444', 'op', 'no']];
  assert.strictEqual(E.conteoAvisarCheck_('jesús, carlos navarro', rows), true);
  assert.throws(() => E.conteoAvisarCheck_('Jesus, Angelica', rows), /No hay un usuario activo llamado «Angelica»/);
  assert.throws(() => E.conteoAvisarCheck_('Viejo', rows), /Viejo/);
});

// ---------- due moment ----------
test('conteoDueMs_: most recent conteo_dia at conteo_hora <= now, in Cancún time, across week / day boundaries', () => {
  const due = (cfg, ms) => E.conteoDueMs_(cfg, ms);
  const dom = L('2026-11-29', '17:00');
  assert.strictEqual(due(CFG, dom), dom, 'exactly at the due moment');
  assert.strictEqual(due(CFG, dom - 60000), L('2026-11-22', '17:00'), 'one minute before: last week');
  assert.strictEqual(due(CFG, L('2026-11-29', '23:59')), dom);
  assert.strictEqual(due(CFG, L('2026-11-30', '08:00')), dom, 'Monday morning still Sunday’s due');
  assert.strictEqual(due(CFG, L('2026-12-05', '23:00')), dom, 'Saturday night: still the previous Sunday');
  assert.strictEqual(due(CFG, L('2026-12-06', '16:59')), dom);
  assert.strictEqual(due(CFG, L('2026-12-06', '17:00')), L('2026-12-06', '17:00'));
  // UTC vs Cancún: 02:00 UTC Monday is Sunday 21:00 Cancún
  assert.strictEqual(due(CFG, Date.parse('2026-11-30T02:00:00Z')), dom);
  assert.strictEqual(due(CFG, Date.parse('2026-11-29T21:59:00Z')), L('2026-11-22', '17:00'), '21:59Z = 16:59 Cancún');
  assert.strictEqual(due(CFG, Date.parse('2026-11-29T22:00:00Z')), dom, '22:00Z = 17:00 Cancún');
  // other weekday / hour; year boundary
  assert.strictEqual(due({ conteo_dia: 'miercoles', conteo_hora: '08:30' }, L('2026-12-01', '12:00')), L('2026-11-25', '08:30'));
  assert.strictEqual(due({ conteo_dia: 'sabado', conteo_hora: '23:30' }, L('2027-01-01', '10:00')), L('2026-12-26', '23:30'));
  assert.strictEqual(due({}, L('2026-12-01', '10:00')), dom, 'missing config = defaults (domingo 17:00)');
});

// ---------- estado ----------
test('conteoEstado_: no count at all → not done, late hours counted from the due moment, next = due + 7 d', () => {
  const s = J(E.conteoEstado_(CFG, [], L('2026-11-29', '19:30')));
  assert.strictEqual(s.due, '2026-11-29T17:00:00-05:00'); assert.strictEqual(s.done, false); assert.strictEqual(s.doneAt, '');
  assert.strictEqual(s.lateHours, 2); assert.strictEqual(s.next, '2026-12-06T17:00:00-05:00'); assert.strictEqual(s.last, null);
  assert.strictEqual(J(E.conteoEstado_(CFG, [], L('2026-11-30', '08:30'))).lateHours, 15);
  assert.strictEqual(J(E.conteoEstado_(CFG, [], L('2026-11-29', '17:00'))).lateHours, 0);
});
test('conteoEstado_: a count with differences (Ajustes rows) or a no-difference count (Conteos row) is done; doneAt / por reported', () => {
  const now = L('2026-11-29', '19:00');
  const a = J(E.conteoEstado_(CFG, [ev('2026-11-29T18:20:00-05:00', 'Jesus'), ev('2026-11-29T18:20:00-05:00', 'Jesus')], now));
  assert.strictEqual(a.done, true); assert.strictEqual(a.doneAt, '2026-11-29T18:20:00-05:00'); assert.strictEqual(a.por, 'Jesus'); assert.strictEqual(a.lateHours, 0);
  const b = J(E.conteoEstado_(CFG, E.conteoEventos_([], [[new Date(L('2026-11-29', '18:05')), 'Carlos Navarro', 40, 0, 'k1']]), now));
  assert.strictEqual(b.done, true); assert.strictEqual(b.por, 'Carlos Navarro'); assert.strictEqual(b.doneAt, '2026-11-29T18:05:00-05:00');
  const ajRow = [new Date(L('2026-11-29', '00:00')), 'cer', -3, 'Inventario completo', 'n', 'Jesus', new Date(L('2026-11-29', '18:40')), 'c'];
  assert.strictEqual(J(E.conteoEstado_(CFG, E.conteoEventos_([ajRow], []), now)).doneAt, '2026-11-29T18:40:00-05:00', 'Ajustes: Registrado (not the count date) is the time');
  assert.strictEqual(J(E.conteoEstado_(CFG, E.conteoEventos_([[ajRow[0], 'cer', -3, 'Merma', 'n', 'Jesus', ajRow[6], 'c']], []), now)).done, false, 'other motives are not counts');
});
test('conteoEstado_: a count up to 6 h before the due moment counts (>= 11:00 for 17:00), earlier ones do not', () => {
  const now = L('2026-11-29', '18:00');
  assert.strictEqual(J(E.conteoEstado_(CFG, [ev('2026-11-29T11:00:00-05:00')], now)).done, true, 'exactly due − 6 h');
  assert.strictEqual(J(E.conteoEstado_(CFG, [ev('2026-11-29T10:59:00-05:00')], now)).done, false);
  const s = J(E.conteoEstado_(CFG, [ev('2026-11-22T18:00:00-05:00')], now));
  assert.strictEqual(s.done, false, 'last week’s count does not close this week'); assert.strictEqual(s.last.at, '2026-11-22T18:00:00-05:00');
  // across the boundary: Sunday 16:00 (before due), the previous week's count is done
  assert.strictEqual(J(E.conteoEstado_(CFG, [ev('2026-11-22T18:00:00-05:00')], L('2026-11-29', '16:00'))).done, true);
});
test('conteoEstado_: rows with a date only count when the date is the due date or later', () => {
  const dateOnly = f => ({ mot: 'Inventario completo', fecha: f, reg: '', por: 'X' });
  const now = L('2026-11-30', '09:00');
  assert.strictEqual(J(E.conteoEstado_(CFG, [dateOnly('2026-11-29')], now)).done, true);
  assert.strictEqual(J(E.conteoEstado_(CFG, [dateOnly('2026-11-30')], now)).done, true);
  assert.strictEqual(J(E.conteoEstado_(CFG, [dateOnly('2026-11-28')], now)).done, false);
  assert.strictEqual(J(E.conteoEstado_(CFG, [{ mot: 'Inventario completo', fecha: '', reg: '' }], now)).done, false, 'no date, no time: ignored');
});
test('conteoEstado_: a moved reminder (config) changes the due moment', () => {
  const s = J(E.conteoEstado_({ conteo_dia: 'sabado', conteo_hora: '12:00' }, [], L('2026-11-29', '10:00')));
  assert.strictEqual(s.due, '2026-11-28T12:00:00-05:00'); assert.strictEqual(s.lateHours, 22);
});

// ---------- recipients ----------
test('conteoAvisos_: listed users get "Hoy toca…" from due until done; after 15 h "atrasado" (orange) also for every admin; nobody else; nothing once done', () => {
  const base = now => J(E.conteoEstado_(CFG, [], now));
  const jesus = { nombre: 'Jesus', rol: 'op' }, carlos = { nombre: 'Carlos Navarro', rol: 'admin' }, omri = { nombre: 'Omri', rol: 'admin' }, ana = { nombre: 'Ana', rol: 'op' };
  const t1 = base(L('2026-11-29', '17:30'));
  const a = J(E.conteoAvisos_(t1, CFG, jesus));
  assert.strictEqual(a.length, 1); assert.strictEqual(a[0].texto, 'Hoy toca conteo de stock'); assert.strictEqual(a[0].tipo, 'conteo'); assert.strictEqual(a[0].late, false); assert.strictEqual(a[0].rol, 'todos');
  assert.strictEqual(J(E.conteoAvisos_(t1, CFG, carlos))[0].texto, 'Hoy toca conteo de stock', 'listed admin: the normal reminder');
  assert.deepStrictEqual(J(E.conteoAvisos_(t1, CFG, omri)), [], 'unlisted admin: nothing before it is late');
  assert.deepStrictEqual(J(E.conteoAvisos_(t1, CFG, ana)), []);
  assert.strictEqual(J(E.conteoAvisos_(base(L('2026-11-29', '17:00')), CFG, jesus))[0].texto, 'Hoy toca conteo de stock');
  assert.strictEqual(J(E.conteoAvisos_(base(L('2026-11-30', '07:59')), CFG, jesus))[0].late, false, '14 h: not late yet');
  const t2 = base(L('2026-11-30', '08:10')); // 15 h
  [jesus, carlos, omri].forEach(u => { const x = J(E.conteoAvisos_(t2, CFG, u)); assert.strictEqual(x.length, 1, u.nombre); assert.strictEqual(x[0].texto, 'Conteo de stock atrasado (15 h)'); assert.strictEqual(x[0].late, true); assert.strictEqual(x[0].nivel, 'warn'); });
  assert.deepStrictEqual(J(E.conteoAvisos_(t2, CFG, ana)), [], 'an unlisted op user never sees it');
  assert.strictEqual(J(E.conteoAvisos_(base(L('2026-11-30', '20:00')), CFG, omri))[0].texto, 'Conteo de stock atrasado (27 h)');
  const done = J(E.conteoEstado_(CFG, [ev('2026-11-29T18:20:00-05:00')], L('2026-11-30', '09:00')));
  [jesus, carlos, omri, ana].forEach(u => assert.deepStrictEqual(J(E.conteoAvisos_(done, CFG, u)), []));
  assert.strictEqual(J(E.conteoAvisos_(t1, { conteo_avisar: 'JESÚS' }, jesus)).length, 1, 'accent / case insensitive');
  assert.deepStrictEqual(J(E.conteoAvisos_(null, CFG, jesus)), []);
});

// ---------- no-difference count: tab Conteos ----------
const PIN = '0000';
function env() {
  const ss = fakeSpreadsheet(), fe = fakeEnv(ss);
  fe.CacheService = { getScriptCache: () => ({ get: () => null, put() {} }) };
  const G = loadNew(fe), rows = name => { const sh = ss.getSheetByName(name); return sh ? sh._d.rows.slice(1).filter(r => r.some(v => v !== '')) : []; };
  return { ss, G, rows };
}
test('addConteo: a count where NOTHING differs writes no Ajustes row but one Conteos row (Fecha | Por | Productos contados | Diferencias | ID cliente); retry by cid is a no-op', () => {
  const e = env(), G = e.G.ex; G.getData(PIN, '', '');
  const r1 = J(G.addConteo(PIN, { cid: 'z-1', d: '2026-12-02', counts: {}, nota: 'Sin diferencias' }));
  assert.strictEqual(r1.ok, true); assert.strictEqual(r1.n, 0);
  assert.strictEqual(e.rows('Ajustes').length, 0);
  const c = e.rows('Conteos'); assert.strictEqual(c.length, 1);
  assert.deepStrictEqual(J(e.ss.getSheetByName('Conteos')._d.rows[0]), ['Fecha', 'Por', 'Productos contados', 'Diferencias', 'ID cliente']);
  assert.ok(c[0][0] instanceof Date); assert.strictEqual(c[0][1], 'Omri'); assert.ok(c[0][2] > 0); assert.strictEqual(c[0][3], 0); assert.strictEqual(c[0][4], 'z-1');
  const r2 = J(G.addConteo(PIN, { cid: 'z-1', d: '2026-12-02', counts: {}, nota: 'Sin diferencias' }));
  assert.strictEqual(r2.dup, true); assert.strictEqual(e.rows('Conteos').length, 1, 'written once');
});
test('addConteo: a count WITH differences writes the Ajustes rows AND the Conteos row (Diferencias = n); idempotent; a crash between the two writes is completed by the retry', () => {
  const e = env(), G = e.G.ex; G.getData(PIN, '', '');
  const cnt = { cid: 'z-2', d: '2026-12-02', counts: { cer: 1, agu: 2 }, nota: 'conteo' };
  const n1 = J(G.addConteo(PIN, cnt)); assert.ok(n1.n >= 1);
  assert.strictEqual(e.rows('Conteos').length, 1); assert.strictEqual(e.rows('Conteos')[0][3], n1.n);
  assert.strictEqual(J(G.addConteo(PIN, cnt)).dup, true); assert.strictEqual(e.rows('Conteos').length, 1); assert.strictEqual(e.rows('Ajustes').length, n1.n);
  // simulate the crash: Ajustes written, Conteos row missing
  const sh = e.ss.getSheetByName('Conteos'); sh._d.rows.splice(1, 1);
  const r = J(G.addConteo(PIN, cnt));
  assert.strictEqual(r.ok, true); assert.strictEqual(e.rows('Conteos').length, 1, 'Conteos row restored'); assert.strictEqual(e.rows('Ajustes').length, n1.n, 'Ajustes not duplicated');
});
test('getData().conteo: not done before any count, done (por / doneAt) right after addConteo; the reminder disappears', () => {
  const e = env(), G = e.G.ex;
  const d0 = J(G.getData(PIN, '', ''));
  assert.ok(d0.conteo && /^\d{4}-\d\d-\d\dT17:00:00-05:00$/.test(d0.conteo.due)); assert.strictEqual(d0.conteo.done, false); assert.strictEqual(d0.conteo.last, null);
  const late = d0.conteo.lateHours >= 15; // the only admin (Omri) is not in conteo_avisar: sees it only when late
  assert.strictEqual(d0.salud.filter(a => a.tipo === 'conteo').length, late ? 1 : 0);
  G.addConteo(PIN, { cid: 'z-3', d: '2026-12-02', counts: {} });
  const d1 = J(G.getData(PIN, '', ''));
  assert.strictEqual(d1.conteo.done, true); assert.strictEqual(d1.conteo.por, 'Omri'); assert.strictEqual(d1.conteo.lateHours, 0); assert.strictEqual(d1.salud.filter(a => a.tipo === 'conteo').length, 0);
});
test('setConfig conteo_*: validated; conteo_avisar must name active users', () => {
  const e = env(), G = e.G.ex; G.getData(PIN, '', '');
  assert.strictEqual(J(G.setConfig(PIN, 'conteo_dia', 'Sábado')).config.conteo_dia, 'sabado');
  assert.strictEqual(J(G.setConfig(PIN, 'conteo_hora', '9:30')).config.conteo_hora, '09:30');
  assert.throws(() => G.setConfig(PIN, 'conteo_avisar', 'Omri, Angelica'), /Angelica/);
  assert.strictEqual(J(G.setConfig(PIN, 'conteo_avisar', 'omri')).config.conteo_avisar, 'omri');
  assert.throws(() => G.setConfig(PIN, 'conteo_hora', '25:00'), /Hora inválida/);
});

// ---------- café (round 39) accepts a session date ----------
test('cafeConteoFechas_: a marker {mot: Inventario completo, prod: ""} (full count without differences) is a session date; never a count of its own without sesion', () => {
  const marker = { fecha: '2026-12-06', cant: 0, mot: 'Inventario completo', prod: '' };
  assert.deepStrictEqual(J(E.cafeConteoFechas_([marker], true)), ['2026-12-06']);
  assert.deepStrictEqual(J(E.cafeConteoFechas_([marker], false)), []);
  assert.ok(/CONTEOS_TAB\) \? readTab_\(ss, CONTEOS_TAB, CONTEOS_HEADERS\)/.test(code) && /prod: '' \}\); \}\); \/\/ round 40/.test(code), 'rebuildFinanzas_ feeds the Conteos rows as session markers');
  // the marker does not move the level
  assert.strictEqual(E.cafeNivel_({ compras: [{ fecha: '2026-12-01', cant: 5 }], ajustes: [marker], consumos: [] }, '2026-12-08'), 5);
});

// ---------- client ----------
test('notifBuild: conteo entries → go {t:"conteo"}, late flag; listed after others', () => {
  const l = U.notifBuild([{ tipo: 'conteo', texto: 'Conteo de stock atrasado (16 h)', rol: 'todos', late: true }, { tipo: 'conteo', texto: 'Hoy toca conteo de stock', rol: 'todos', late: false }], [], 'op');
  assert.strictEqual(l.length, 2);
  assert.deepStrictEqual(J(l[0].go), { t: 'conteo' }); assert.strictEqual(l[0].late, true); assert.strictEqual(l[1].late, false); assert.strictEqual(l[1].kind, 'conteo');
});
test('conteoLine: done → "Último conteo completo: dom 29 nov, 18:20 · Jesus"; not done → orange "Sin conteo esta semana"; nothing without data', () => {
  assert.deepStrictEqual(J(U.conteoLine({ done: true, doneAt: '2026-11-29T18:20:00-05:00', por: 'Jesus' })), { txt: 'Último conteo completo: dom 29 nov, 18:20 · Jesus', late: false });
  assert.deepStrictEqual(J(U.conteoLine({ done: false, doneAt: '' })), { txt: 'Sin conteo esta semana', late: true });
  assert.strictEqual(U.conteoLine(null), null);
  assert.ok(!/, 00:00/.test(U.conteoLine({ done: true, doneAt: '2026-11-29T00:00:00-05:00', por: 'X' }).txt), 'date-only rows show no time');
});
test('wiring: Stock line, notification navigation, "all matches" still records the count, optimistic reminder off, config edit sheets', () => {
  assert.ok(/class="cntl\$\{cl\.late\?' late':''\}" id="cntLine"/.test(html) && /\.cntl\.late\{color:var\(--orange\)\}/.test(html));
  assert.ok(/g\.t==='conteo'\)\{tab='stock'[^}]*invStep1\(\)/.test(html), 'bell → Stock + Inventario completo (when allowed)');
  assert.ok(/if\(!diffs\.length\)\{[^\n]{0,120}enqueue\('addConteo'/.test(html), 'nothing differs: the count is still sent');
  assert.ok(/q\.fn==='addConteo'[\s\S]{0,200}S\.conteo=Object\.assign/.test(html) && /x\.tipo!=='conteo'/.test(html));
  assert.ok(/S\.conteo=d\.conteo\|\|null/.test(html));
  assert.ok(/clave==='conteo_dia'/.test(html) && /clave==='conteo_hora'/.test(html) && /clave==='conteo_avisar'/.test(html) && /g==='av'/.test(html));
  assert.ok(/usuarios: usersFromRows_\(readTab_\(ss, 'Usuarios', USR_HEADERS\)\)\.filter\(x => x\.activo\)/.test(app), 'cfgAvGet returns the active user names for the chips');
  assert.ok(/conteoAvisos_\(conteo, cfgNow, u\)\.forEach\(a => salud\.push\(a\)\)/.test(app) && /conteo: conteo,/.test(app), 'getData: reminder + conteo exposed');
  assert.ok(/Día de conteo de stock/.test(app) && /Hora del recordatorio/.test(app) && /Recordatorio para/.test(app));
});
test('cfgChanges on the avisar list: only a real difference enables Guardar', () => {
  assert.strictEqual(U.cfgChanges('config', { valor: 'Jesus, Carlos Navarro' }, { valor: 'Jesus, Carlos Navarro' }).length, 0);
  assert.strictEqual(U.cfgChanges('config', { valor: 'Jesus, Carlos Navarro' }, { valor: 'Jesus' }).length, 1);
});
