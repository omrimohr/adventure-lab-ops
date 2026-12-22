// Round 74: Ignacio Arceo pay (pontón by duration, hora extra 50, other boats pending + alert), migration; Por configurar self-explanatory.
const assert = require('assert'), fs = require('fs'), path = require('path'), vm = require('vm');
const { loadNew, J, test } = require('./lib');
const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('docs/index.html'), sw = read('docs/sw.js'), code = read('apps-script/Code.gs');
const N = loadNew(), E = N.ex;
const TAR = J(N.get('TAR_SEED'));

test('versions: BITACORA_RULE_V >= 34; APP_VER = CACHE >= v66', () => {
  assert.ok(Number(E.BITACORA_RULE_V) >= 34);
  const v = /const APP_VER='(v\d+)'/.exec(html)[1]; assert.ok(Number(v.slice(1)) >= 66 && sw.indexOf("const CACHE = 'al-ops-" + v + "'") >= 0);
});

// ---- rates ----
const isA = r => r[5] === 'Ignacio Arceo';
const ar = (rules, barco, h) => { const r = J(E.findRate_(rules, 'capitan', barco, h, 'x', 'Ignacio Arceo')); return r; };
test('pontón by duration: <=2 h 200, 2.5 h 250, 3 h 300, 4 h 350, then +50 per started hour', () => {
  const exp = [[1, 200], [2, 200], [2.5, 250], [3, 300], [3.5, 350], [4, 350], [4.5, 400], [5, 400], [6, 450], [8, 550], [12, 750]];
  exp.forEach(([h, m]) => assert.strictEqual(ar(TAR, 'ponton', h).monto, m, h + ' h'));
});
test('unknown duration (horas null): ranges ignored, the first row (200) wins', () => { assert.strictEqual(ar(TAR, 'ponton', null).monto, 200); });
test('other boats: Monto 0 (round 84: paid zero, NOT pending), person-specific; over 12 h on pontón stays pending', () => {
  ['catamaran', 'monocasco', 'hobie', 'sup', 'kayak'].forEach(b => { const r = ar(TAR, b, 3); assert.ok(!r.pendiente && r.persona && r.monto === 0, b); });
  assert.strictEqual(ar(TAR, 'ponton', 13).monto, 0); // round 84: > 12 h on pontón falls to the catch-all (0), no longer pending
});
test('Ignacio Gomez (and anyone else) keeps the normal rates', () => {
  const g = J(E.findRate_(TAR, 'capitan', 'ponton', 2, 'x', 'Ignacio Gomez')); assert.strictEqual(g.monto, 450); assert.ok(!g.persona);
  assert.strictEqual(J(E.findRate_(TAR, 'capitan', 'catamaran', 2, 'x', 'Ignacio Gomez')).monto, 600);
});
test('TAR_SEED: Arceo rows first (above generic), his hora extra row above the general one', () => {
  assert.ok(isA(TAR[0]));
  const hxi = TAR.findIndex(r => r[0] === 'hora extra' && isA(r)), hg = TAR.findIndex(r => r[0] === 'hora extra' && !r[5]);
  assert.ok(hxi >= 0 && hxi < hg); assert.strictEqual(TAR[hxi][6], 50);
  assert.strictEqual(E.horaExtraRate_(TAR, 'Ignacio Arceo'), 50); assert.strictEqual(E.horaExtraRate_(TAR, 'Ignacio Gomez'), 100); assert.strictEqual(E.horaExtraRate_([], 'x'), 100);
});

// ---- pay end to end ----
const sal = (a, b) => ['9100', 258806, 'Pontón', 'compartido', '2026-03-10', '09:00', a, b, 1];
const crew = nombre => ['9100', '', '', '', 'Capitan', nombre, nombre.toLowerCase().replace(/ /g, ''), '', ''];
const hx = (q) => ['9100', '', '', '', 1, 'Regreso', 'Hora extra (staff)', '2021180', q, ''];
const M = E.mapeosFromRows_([], [['2021180', 'Hora extra (staff)', 'hora extra', '', 'OK', '', '', '', '', '', '']], []);
const pay = (nombre, barco, hours, bit) => J(E.payForSalida_(sal('2026-03-10T14:00:00Z', new Date(Date.parse('2026-03-10T14:00:00Z') + hours * 3600000).toISOString()), [crew(nombre)], bit || [], TAR, barco, M, new Date('2026-03-11T00:00:00Z'))).pay[0];
test('payForSalida_: Arceo pontón 2 / 2.5 / 3 / 4 / 5 h = 200 / 250 / 300 / 350 / 400, no alert', () => {
  [[2, 200], [2.5, 250], [3, 300], [4, 350], [5, 400]].forEach(([h, m]) => { const p = pay('Ignacio Arceo', 'ponton', h); assert.strictEqual(p[10], m, h + ' h'); assert.strictEqual(p[14], m); assert.strictEqual(p[16], ''); });
});
test('payForSalida_: hora extra for Arceo = 50 per hour; Gomez 100', () => {
  assert.strictEqual(pay('Ignacio Arceo', 'ponton', 2, [hx(1)])[14], 250); assert.strictEqual(pay('Ignacio Arceo', 'ponton', 2, [hx(2)])[13], 100);
  assert.strictEqual(pay('Ignacio Gomez', 'ponton', 2, [hx(1)])[14], 450 + 100);
});
test('payForSalida_: Arceo on a catamaran → 0 and NO "Falta tarifa" alert since round 84 (traslado unchanged)', () => {
  const p = pay('Ignacio Arceo', 'catamaran', 3); assert.strictEqual(p[10], 0); assert.strictEqual(p[14], 0); assert.strictEqual(p[16], '');
  const g = pay('Ignacio Gomez', 'catamaran', 3); assert.strictEqual(g[16], ''); assert.strictEqual(g[10], 600);
  // hora extra on a pending boat still follows the person rate (50), like any pay line
  assert.strictEqual(pay('Ignacio Arceo', 'catamaran', 3, [hx(1)])[13], 50);
});
test('generic pending rate keeps the old text "Tarifa pendiente"', () => {
  const rules = [['guia', 'ponton', '', '', '', '', '', 'salida', '']];
  const p = J(E.payForSalida_(sal('2026-03-10T14:00:00Z', '2026-03-10T17:00:00Z'), [['9100', '', '', '', 'Guia', 'Ana', 'ana', '', '']], [], rules, 'ponton', null, new Date('2026-03-11T00:00:00Z'))).pay[0];
  assert.strictEqual(p[16], 'Tarifa pendiente');
});

// ---- migration ----
const PROD = () => [
  ['*', '*', '', '', '', 'Ignacio Arceo', 150, 'salida', 'Por tour (tiene sueldo fijo)'],
  ['capitan', 'ponton', '', '', '', '', 450, 'salida', ''],
  ['capitan', 'catamaran', 0, 3, '', '', 600, 'salida', ''],
  ['guia', 'ponton', '', '', '', '', 300, 'salida', ''],
  ['hora extra', '*', '', '', '', '', 100, 'hora', ''],
  ['traslado', 'ponton', '', '', '', '', 50, 'salida', '']
];
function apply(rows, ops) {
  const out = rows.map(r => r.slice());
  ops.map((o, i) => Object.assign({ i }, o)).sort((a, b) => b.at - a.at || b.i - a.i).forEach(o => out.splice(o.at, o.del, ...o.rows));
  return out;
}
test('planArceoTarifas_: replaces ONLY the old catch-all row in place, adds his hora extra above the general one; the rest is untouched', () => {
  const rows = PROD(), plan = J(E.planArceoTarifas_(rows)), after = apply(rows, plan.ops);
  const old = rows.slice(1).map(r => JSON.stringify(r));
  assert.deepStrictEqual(after.filter(r => !isA(r) && !(r[0] === 'hora extra' && r[5])).map(r => JSON.stringify(r)), old, 'non-Arceo rows identical and in order');
  assert.ok(!after.some(r => isA(r) && r[0] === '*' && r[1] === '*' && r[6] === 150), 'old 150 row gone');
  assert.ok(isA(after[0]) && after.findIndex(r => r[0] === 'capitan') > after.findLastIndex(r => isA(r) && r[0] === '*'));
  assert.strictEqual(E.findRate_(after, 'capitan', 'ponton', 3, 'x', 'Ignacio Arceo').monto, 300);
  assert.strictEqual(E.horaExtraRate_(after, 'Ignacio Arceo'), 50); assert.strictEqual(E.horaExtraRate_(after, 'Juan'), 100);
  assert.strictEqual(J(E.findRate_(after, 'capitan', 'ponton', 3, 'x', 'Juan')).monto, 450);
});
test('planArceoTarifas_: idempotent; customised Arceo rows are left alone; no old row + none → added on top', () => {
  const rows = PROD(), once = apply(rows, J(E.planArceoTarifas_(rows)).ops);
  assert.deepStrictEqual(J(E.planArceoTarifas_(once)).ops, []);
  assert.deepStrictEqual(J(E.planArceoTarifas_([['*', 'catamaran', '', '', '', 'Ignacio Arceo', 500, 'salida', ''], ['hora extra', '*', '', '', '', '', 100, 'hora', '']])).ops, [], 'own rows (not the catch-all) = hands off');
  const none = apply([['capitan', 'ponton', '', '', '', '', 450, 'salida', '']], J(E.planArceoTarifas_([['capitan', 'ponton', '', '', '', '', 450, 'salida', '']])).ops);
  assert.ok(isA(none[0]));
});
test('migrateArceoTarifas20261211_: guard MIG_R74_IGN, sets REBUILD_PENDING, waits for the Tarifas tab, wired in rebuildPrep_', () => {
  assert.ok(/migrateArceoTarifas20261211_\(ss\)/.test(code.slice(code.indexOf('function rebuildPrep_'))));
  const m = code.slice(code.indexOf('function migrateArceoTarifas20261211_'), code.indexOf('function horaExtraRate_'));
  assert.ok(/MIG_R74_IGN/.test(m) && /setRebuildPending_\(\)/.test(m) && /if \(!sh\) return/.test(m));
});

// ---- Por configurar ----
const grab = n => new RegExp('const ' + n + '=([^\\n]+);').exec(html)[1];
const pendFecha = eval('(' + grab('pendFecha') + ')'), pendEn = eval('(' + grab('pendEn') + ')');
const PEND_MES = eval(grab('PEND_MES')), PEND_KIND = eval('(' + grab('PEND_KIND') + ')');
const pendWhere = eval('(' + grab('pendWhere') + ')'), pendSeen = eval('(' + grab('pendSeen') + ')');
test('Por configurar helpers: where / seen lines, no pk in the row, no "· 4"-style suffixes added by the app', () => {
  const p = { kind: 'campo', name: 'QTY · Boards', pk: '2009997', en: '243654 · Private Paddleboard Tour', ejemplo: '25', visto: '2026-12-09 17:13' };
  assert.strictEqual(pendWhere(p), 'Campo de FareHarbor · Private Paddleboard Tour #243654');
  assert.strictEqual(pendSeen(p), 'Valor de ejemplo: 25 · visto 9 dic');
  assert.strictEqual(pendSeen({ kind: 'rol', visto: '2026-12-01 10:00' }), 'Visto 1 dic');
  assert.strictEqual(pendWhere({ kind: 'item', pk: '99' }), 'Tour nuevo · #99');
  assert.strictEqual(pendWhere({ kind: 'tipo', en: '' }), 'Tipo de cliente');
});
test('Por configurar wiring: "Ahora" pill, new header, no footer, option descriptions for every Uso, sheet context block', () => {
  assert.ok(/Ahora: \$\{esc\(pendLabel\(p\)\)\}/.test(html) && /mientras no lo confirmes se usa lo que dice «Ahora»/.test(html));
  assert.ok(!/Mientras no lo confirmes, la app usa la opción de la derecha/.test(html));
  const T = eval('(' + grab('USO_T_D') + ')'), C = eval('(' + grab('USO_C_D') + ')'), R = eval('(' + grab('ROL_D') + ')'), TP = eval('(' + grab('TIPOS_D') + ')');
  const list = (name) => eval(grab(name));
  list('USO_T').forEach(([k]) => assert.ok(T[k], 'tipo ' + k)); list('USO_C').forEach(([k]) => assert.ok(C[k], 'campo ' + k));
  list('ROL_O').concat([['otro']]).forEach(([k]) => assert.ok(R[k], 'rol ' + k)); list('TIPOS_T').forEach(([k]) => assert.ok(TP[k], 'item ' + k));
  assert.ok(/pcOpts\('main',USO_T/.test(html) && /pcOpts\('main',USO_C\.concat\(prods\)/.test(html) && /pcOpts\('main',ROL_O/.test(html) && /pcOpts\('tipo',TIPOS_T/.test(html));
  assert.ok(/visto por primera vez el/.test(html) && /Ahora se usa:/.test(html));
  assert.ok(/setMapeo/.test(html) && /enqueue\('setMapeo',\[p\.kind,p\.clave,val\]\)/.test(html), 'API untouched');
  assert.ok(!/Customer types|Custom fields|Crew roles/.test(html.slice(html.indexOf('const PEND_GROUPS'), html.indexOf('const PEND_GROUPS') + 300)));
});
